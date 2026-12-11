import fs from 'node:fs'
import path from 'node:path'
import { summarizeVectorIndexDiagnostics } from './rag/vectorIndex.mjs'

const EMPTY_STORE = () => ({ version: 1, sessions: {} })

const emptySessionState = () => ({
  course: null,
  plan: null,
  topicPackages: {},
  topicProgress: {},
  vectorIndex: null,
  diagnostic: null,
  knowledgeProfile: null,
  learningGaps: {},
  interventions: {},
  practiceAttempts: {},
  difficultyProgressions: {},
  improvementRecords: {},
  updatedAt: new Date().toISOString(),
})

const toPublicSessionState = (session) => {
  const safe = session || emptySessionState()
  const { vectorIndex, ...publicFields } = safe
  return {
    ...publicFields,
    ragDiagnostics: summarizeVectorIndexDiagnostics(vectorIndex),
    report: buildCourseProgressReport(safe),
  }
}

export const buildCourseProgressReport = (session) => {
  const topics = Array.isArray(session?.plan?.topics) ? session.plan.topics : []
  const progressMap = session?.topicProgress || {}

  const topicSummaries = topics.map((topic) => {
    const entry = progressMap[topic.id]
    const checksPassed = entry
      ? Object.values(entry.questionResults || {}).filter((item) => item?.outcome === 'both_correct').length
      : 0
    const checksAttempted = entry ? Object.keys(entry.questionResults || {}).length : 0
    return {
      topicId: topic.id,
      order: topic.order,
      title: topic.title,
      masteryStatus: entry?.masteryStatus || 'not_started',
      checksPassed,
      checksAttempted,
      weakSignals: entry?.weakSignals || [],
      recommendedNextStep:
        entry?.recommendedNextStep
        || (session?.plan?.approved
          ? 'Open this topic to generate a grounded lesson and complete both checks.'
          : 'Approve your study plan first.'),
    }
  })

  const masteredCount = topicSummaries.filter((item) => item.masteryStatus === 'mastered').length
  const needsReviewCount = topicSummaries.filter((item) => item.masteryStatus === 'needs_review').length
  const inProgressCount = topicSummaries.filter((item) => item.masteryStatus === 'in_progress').length
  const weakTopics = topicSummaries
    .filter(
      (item) =>
        item.masteryStatus !== 'mastered'
        && (item.masteryStatus === 'needs_review' || item.weakSignals.length > 0),
    )
    .map((item) => ({ topicId: item.topicId, title: item.title, signals: item.weakSignals }))

  let overallRecommendation = 'Upload a course file and approve your study plan to begin.'
  if (session?.plan?.approved && topicSummaries.length > 0) {
    const needsReview = topicSummaries.find((item) => item.masteryStatus === 'needs_review')
    const nextUnmastered = topicSummaries.find((item) => item.masteryStatus !== 'mastered')
    if (needsReview) {
      overallRecommendation = `Revisit "${needsReview.title}" using its cited excerpt before advancing.`
    } else if (nextUnmastered) {
      overallRecommendation = `Continue with Step ${nextUnmastered.order}: "${nextUnmastered.title}".`
    } else {
      overallRecommendation = 'All approved topics passed both grounded answer-and-reasoning checks.'
    }
  } else if (session?.plan && !session.plan.approved) {
    overallRecommendation = 'Review and approve the course outline before generating topic lessons.'
  }

  return {
    totalTopics: topicSummaries.length,
    masteredCount,
    needsReviewCount,
    inProgressCount,
    weakTopics,
    overallRecommendation,
    topics: topicSummaries,
  }
}

export const createCourseStore = (options = {}) => {
  const persistToDisk = Boolean(options.storePath)
  const storePath = options.storePath ? path.resolve(options.storePath) : ''
  let state = EMPTY_STORE()

  const loadFromDisk = () => {
    if (!persistToDisk || !fs.existsSync(storePath)) return EMPTY_STORE()
    try {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 1 || typeof parsed.sessions !== 'object') {
        return EMPTY_STORE()
      }
      return parsed
    } catch {
      return EMPTY_STORE()
    }
  }

  const saveToDisk = () => {
    if (!persistToDisk) return
    const dir = path.dirname(storePath)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(storePath, JSON.stringify(state, null, 2), 'utf8')
  }

  if (persistToDisk) {
    state = loadFromDisk()
  }

  const ensureSession = (sessionId) => {
    if (!state.sessions[sessionId]) {
      state.sessions[sessionId] = emptySessionState()
    }
    return state.sessions[sessionId]
  }

  return {
    getSessionState: (sessionId) => {
      const session = state.sessions[sessionId]
      if (!session) {
        return toPublicSessionState(emptySessionState())
      }
      return toPublicSessionState(session)
    },

    setAnalyzedCourse: (sessionId, course, plan, vectorIndex = null) => {
      const session = {
        course,
        plan,
        topicPackages: {},
        topicProgress: {},
        vectorIndex: vectorIndex || null,
        diagnostic: null,
        knowledgeProfile: null,
        learningGaps: {},
        interventions: {},
        practiceAttempts: {},
        difficultyProgressions: {},
        improvementRecords: {},
        updatedAt: new Date().toISOString(),
      }
      state.sessions[sessionId] = session
      saveToDisk()
      return toPublicSessionState(session)
    },

    getVectorIndex: (sessionId) => state.sessions[sessionId]?.vectorIndex || null,

    saveVectorIndex: (sessionId, vectorIndex) => {
      const session = ensureSession(sessionId)
      session.vectorIndex = vectorIndex || null
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return summarizeVectorIndexDiagnostics(session.vectorIndex)
    },

    clearVectorIndex: (sessionId) => {
      const session = state.sessions[sessionId]
      if (!session) return summarizeVectorIndexDiagnostics(null)
      session.vectorIndex = null
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return summarizeVectorIndexDiagnostics(null)
    },

    savePlan: (sessionId, nextPlan) => {
      const session = ensureSession(sessionId)
      const prevTopics = JSON.stringify(session.plan?.topics || [])
      const nextTopics = JSON.stringify(nextPlan?.topics || [])
      const structureChanged = prevTopics !== nextTopics || (!nextPlan.approved && session.plan?.approved)

      session.plan = nextPlan
      if (structureChanged) {
        session.topicPackages = {}
        session.topicProgress = {}
        session.diagnostic = null
        session.knowledgeProfile = null
      }
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return toPublicSessionState(session)
    },

    getTopicPackage: (sessionId, cacheKey) => {
      const session = state.sessions[sessionId]
      return session?.topicPackages?.[cacheKey] || null
    },

    saveTopicPackage: (sessionId, cacheKey, pkg) => {
      const session = ensureSession(sessionId)
      session.topicPackages[cacheKey] = pkg
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return pkg
    },

    recordTopicEvaluation: (sessionId, topicId, questionId, evaluation) => {
      const session = ensureSession(sessionId)
      const existing = session.topicProgress[topicId] || {
        topicId,
        questionResults: {},
        attemptsCount: 0,
        weakSignals: [],
        masteryStatus: 'not_started',
        recommendedNextStep: '',
        updatedAt: new Date().toISOString(),
      }

      const questionResults = {
        ...existing.questionResults,
        [questionId]: {
          questionId,
          outcome: evaluation.outcome,
          headline: evaluation.headline,
          feedback: evaluation.feedback,
          sourceQuote: evaluation.sourceQuote,
          ...(evaluation.selectedOptionId ? { selectedOptionId: evaluation.selectedOptionId } : {}),
          ...(evaluation.selectedReasoningId ? { selectedReasoningId: evaluation.selectedReasoningId } : {}),
          updatedAt: new Date().toISOString(),
        },
      }

      const weakSignals = new Set(existing.weakSignals || [])
      if (evaluation.outcome === 'answer_only') {
        weakSignals.add('Right answer, shaky reasoning — verify the cited evidence')
      } else if (evaluation.outcome === 'incorrect') {
        weakSignals.add(`Needs review around: "${evaluation.sourceQuote.slice(0, 90)}"`)
      }

      const values = Object.values(questionResults)
      const passedCount = values.filter((item) => item.outcome === 'both_correct').length
      const hasFailure = values.some((item) => item.outcome !== 'both_correct')

      let masteryStatus = 'in_progress'
      if (passedCount >= 2 && !hasFailure) {
        masteryStatus = 'mastered'
      } else if (hasFailure) {
        masteryStatus = 'needs_review'
      }

      const topics = Array.isArray(session.plan?.topics) ? session.plan.topics : []
      const currentIdx = topics.findIndex((item) => item.id === topicId)
      const nextTopic = currentIdx >= 0 && currentIdx + 1 < topics.length ? topics[currentIdx + 1] : null
      const currentTopic = currentIdx >= 0 ? topics[currentIdx] : null

      let recommendedNextStep = 'Complete both answer-and-reasoning checks for this topic.'
      if (masteryStatus === 'mastered') {
        recommendedNextStep = nextTopic
          ? `Topic mastered. Advance to Step ${nextTopic.order}: "${nextTopic.title}".`
          : 'Topic mastered. Review your course progress summary below.'
      } else if (masteryStatus === 'needs_review') {
        const earlierRel = currentTopic?.relationships?.find((rel) => rel.kind === 'earlier_term_heuristic')
        recommendedNextStep = earlierRel
          ? `Retry this check after reviewing the cited excerpt and related earlier topic "${earlierRel.targetTitle}".`
          : 'Re-read the cited source quote and retry this check before moving on.'
      }

      const updatedTopicProgress = {
        topicId,
        questionResults,
        attemptsCount: existing.attemptsCount + 1,
        weakSignals: [...weakSignals],
        masteryStatus,
        recommendedNextStep,
        updatedAt: new Date().toISOString(),
      }

      session.topicProgress[topicId] = updatedTopicProgress
      session.updatedAt = new Date().toISOString()
      saveToDisk()

      return {
        topicProgress: updatedTopicProgress,
        report: buildCourseProgressReport(session),
      }
    },

    startDiagnostic: (sessionId) => {
      const session = ensureSession(sessionId)
      const plan = session.plan
      if (!plan?.approved || !Array.isArray(plan.topics) || plan.topics.length === 0) {
        return { ok: false, error: 'NO_APPROVED_PLAN', message: 'No approved study plan found.' }
      }

      const knowledgeProfile = {
        sessionId,
        courseFileName: session.course?.fileName || '',
        diagnosticStartedAt: new Date().toISOString(),
        diagnosticCompletedAt: null,
        completionPercentage: 0,
        topicsAssessed: [],
        topicsNotAssessed: plan.topics.map((t) => t.id),
        overallFoundationalCorrect: 0,
        overallFoundationalTotal: 0,
        overallAppliedCorrect: 0,
        overallAppliedTotal: 0,
        totalCorrectAnswers: 0,
        totalCorrectReasoning: 0,
        topicProfiles: {},
      }

      session.diagnostic = {
        startedAt: new Date().toISOString(),
        completedAt: null,
        topicResults: {},
        isComplete: false,
      }
      session.knowledgeProfile = knowledgeProfile
      session.updatedAt = new Date().toISOString()
      saveToDisk()

      return {
        ok: true,
        diagnostic: session.diagnostic,
        knowledgeProfile,
        topics: plan.topics.map((t) => ({ id: t.id, title: t.title })),
      }
    },

    recordDiagnosticResult: (sessionId, topicId, result) => {
      const session = ensureSession(sessionId)
      if (!session.diagnostic) {
        return { ok: false, error: 'DIAGNOSTIC_NOT_STARTED', message: 'Diagnostic has not been started.' }
      }

      const existingResult = session.diagnostic.topicResults[topicId]
      const isReassessment = Boolean(existingResult)
      const attemptCount = existingResult ? existingResult.attemptCount + 1 : 1

      const diagnosticResult = {
        ...result,
        attemptCount,
        completedAt: new Date().toISOString(),
      }

      session.diagnostic.topicResults[topicId] = diagnosticResult
      session.diagnostic.isComplete = Object.keys(session.diagnostic.topicResults).length >=
        (Array.isArray(session.plan?.topics) ? session.plan.topics.length : 0)
      if (session.diagnostic.isComplete) {
        session.diagnostic.completedAt = new Date().toISOString()
      }

      let knowledgeProfile = session.knowledgeProfile || {
        sessionId,
        courseFileName: session.course?.fileName || '',
        diagnosticStartedAt: session.diagnostic.startedAt,
        diagnosticCompletedAt: null,
        completionPercentage: 0,
        topicsAssessed: [],
        topicsNotAssessed: Array.isArray(session.plan?.topics)
          ? session.plan.topics.map((t) => t.id)
          : [],
        overallFoundationalCorrect: 0,
        overallFoundationalTotal: 0,
        overallAppliedCorrect: 0,
        overallAppliedTotal: 0,
        totalCorrectAnswers: 0,
        totalCorrectReasoning: 0,
        topicProfiles: {},
      }

      const { foundational, applied } = diagnosticResult
      const existingTopicProfile = knowledgeProfile.topicProfiles[topicId]

      const topicProfile = {
        topicId,
        topicTitle: result.topicTitle,
        baselineFoundationalResult: existingTopicProfile?.baselineFoundationalResult ?? (foundational.answerCorrect && foundational.reasoningCorrect
          ? 'correct'
          : 'incorrect'),
        baselineAppliedResult: existingTopicProfile?.baselineAppliedResult ?? (applied.answerCorrect && applied.reasoningCorrect
          ? 'correct'
          : 'incorrect'),
        baselineAnswerCorrect: foundational.answerCorrect || applied.answerCorrect,
        baselineReasoningCorrect: foundational.reasoningCorrect || applied.reasoningCorrect,
        weakConcepts: existingTopicProfile?.weakConcepts || [],
        repeatedMisconceptions: existingTopicProfile?.repeatedMisconceptions || [],
        diagnosticAttempts: (existingTopicProfile?.diagnosticAttempts || 0) + 1,
        latestDiagnosticResult: diagnosticResult,
        postLearningMastery: existingTopicProfile?.postLearningMastery || 'not_started',
        lastStudiedAt: new Date().toISOString(),
      }

      const assessed = new Set(knowledgeProfile.topicsAssessed)
      assessed.add(topicId)

      const notAssessed = knowledgeProfile.topicsNotAssessed.filter((id) => id !== topicId)

      const foundationalIncrement = isReassessment ? 0 : (foundational.answerCorrect && foundational.reasoningCorrect ? 1 : 0)
      const appliedIncrement = isReassessment ? 0 : (applied.answerCorrect && applied.reasoningCorrect ? 1 : 0)
      const foundationalCorrect =
        knowledgeProfile.overallFoundationalCorrect + foundationalIncrement
      const appliedCorrect =
        knowledgeProfile.overallAppliedCorrect + appliedIncrement

      const totalTopics = assessed.size + notAssessed.length
      const completionPercentage = totalTopics > 0 ? Math.round((assessed.size / totalTopics) * 100) : 0

      knowledgeProfile = {
        ...knowledgeProfile,
        diagnosticStartedAt: knowledgeProfile.diagnosticStartedAt || session.diagnostic.startedAt,
        diagnosticCompletedAt:
          assessed.size === totalTopics && totalTopics > 0
            ? new Date().toISOString()
            : knowledgeProfile.diagnosticCompletedAt,
        completionPercentage,
        topicsAssessed: [...assessed],
        topicsNotAssessed: notAssessed,
        overallFoundationalCorrect: foundationalCorrect,
        overallFoundationalTotal: knowledgeProfile.overallFoundationalTotal + (isReassessment ? 0 : 1),
        overallAppliedCorrect: appliedCorrect,
        overallAppliedTotal: knowledgeProfile.overallAppliedTotal + (isReassessment ? 0 : 1),
        totalCorrectAnswers:
          knowledgeProfile.totalCorrectAnswers + (isReassessment ? 0 : (foundational.answerCorrect ? 1 : 0) + (applied.answerCorrect ? 1 : 0)),
        totalCorrectReasoning:
          knowledgeProfile.totalCorrectReasoning + (isReassessment ? 0 : (foundational.reasoningCorrect ? 1 : 0) + (applied.reasoningCorrect ? 1 : 0)),
        topicProfiles: {
          ...knowledgeProfile.topicProfiles,
          [topicId]: topicProfile,
        },
      }

      session.knowledgeProfile = knowledgeProfile
      session.updatedAt = new Date().toISOString()
      saveToDisk()

      return {
        ok: true,
        diagnosticResult,
        topicProgress: session.topicProgress[topicId] || null,
        knowledgeProfile,
        report: buildCourseProgressReport(session),
      }
    },

    completeDiagnostic: (sessionId) => {
      const session = ensureSession(sessionId)
      if (!session.diagnostic) {
        return { ok: false, error: 'DIAGNOSTIC_NOT_STARTED', message: 'Diagnostic has not been started.' }
      }
      session.diagnostic.completedAt = new Date().toISOString()
      session.diagnostic.isComplete = true
      if (session.knowledgeProfile) {
        session.knowledgeProfile.diagnosticCompletedAt = new Date().toISOString()
      }
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return {
        ok: true,
        diagnostic: session.diagnostic,
        knowledgeProfile: session.knowledgeProfile,
      }
    },

    getKnowledgeProfile: (sessionId) => {
      const session = ensureSession(sessionId)
      return {
        ok: true,
        knowledgeProfile: session.knowledgeProfile || null,
        diagnostic: session.diagnostic || null,
      }
    },

    getRecommendations: (sessionId) => {
      const session = ensureSession(sessionId)
      const plan = session.plan
      const profile = session.knowledgeProfile
      const diagnostic = session.diagnostic

      if (!plan || !Array.isArray(plan.topics)) {
        return { ok: false, error: 'NO_PLAN', message: 'No study plan found.' }
      }

      const topicResults = diagnostic?.topicResults || {}
      const currentMastery = {}
      for (const topicId of Object.keys(session.topicProgress || {})) {
        const entry = session.topicProgress[topicId]
        currentMastery[topicId] = entry?.masteryStatus || 'not_started'
      }

      const recommendations = plan.topics.map((topic) => {
        const result = topicResults[topic.id]
        const topicProfile = profile?.topicProfiles[topic.id]
        const isAssessed = Boolean(result || topicProfile?.latestDiagnosticResult)

        if (!isAssessed) {
          return {
            topicId: topic.id,
            topicTitle: topic.title,
            priority: 'low',
            reason: 'Not yet assessed. Complete the diagnostic to receive a personalized recommendation.',
            action: 'not_assessed',
            dependsOnPrerequisites: false,
            prerequisiteStatus: 'not_assessed',
            baselineResult: 'not_assessed',
          }
        }

        const res = result || topicProfile.latestDiagnosticResult
        const foundationalCorrect = res.foundational.answerCorrect && res.foundational.reasoningCorrect
        const appliedCorrect = res.applied.answerCorrect && res.applied.reasoningCorrect
        const reasoningOnlyIncorrect =
          (res.foundational.answerCorrect && !res.foundational.reasoningCorrect) ||
          (res.applied.answerCorrect && !res.applied.reasoningCorrect)
        const repeatedMisconception =
          topicProfile?.repeatedMisconceptions.length > 0 ||
          topicProfile?.weakConcepts.length > 0

        let priority, action, reason
        if (repeatedMisconception || (!foundationalCorrect && !appliedCorrect)) {
          priority = 'high'
          action = 'start'
          reason = 'Revisit this concept before progressing. Your previous attempts show that this area needs more practice.'
        } else if (foundationalCorrect && !appliedCorrect) {
          priority = 'medium'
          action = 'start'
          reason = 'You understand the basic concept. Practice applying it to unfamiliar scenarios.'
        } else if ((foundationalCorrect || appliedCorrect) && reasoningOnlyIncorrect) {
          priority = 'medium'
          action = 'revisit'
          reason = 'Your answer is correct, but your reasoning needs improvement. Review why this concept works.'
        } else {
          priority = 'low'
          action = 'continue'
          reason = 'You have demonstrated a good understanding. Continue to the next recommended topic.'
        }

        const earlierRels = (topic.relationships || []).filter(
          (rel) => rel.kind === 'earlier_term_heuristic',
        )
        // AI-inferred topic relationships are advisory labels only. They are
        // shown to the learner but never enforced as prerequisites and never
        // gate access to a topic.
        const prerequisiteStatus = 'satisfied'
        let dependsOnPrerequisites = false

        return {
          topicId: topic.id,
          topicTitle: topic.title,
          priority,
          reason,
          action,
          dependsOnPrerequisites,
          prerequisiteStatus,
          baselineResult: (foundationalCorrect && appliedCorrect) ? 'correct' : 'incorrect',
        }
      })

      recommendations.sort((a, b) => {
        const priorityOrder = { high: 0, medium: 1, low: 2 }
        const pDiff = priorityOrder[a.priority] - priorityOrder[b.priority]
        if (pDiff !== 0) return pDiff
        return a.topicTitle.localeCompare(b.topicTitle)
      })

      const topicsNeedingRevision = recommendations.filter(
        (r) => r.action === 'start' || r.action === 'revisit',
      )
      const topicsReadyToStudy = recommendations.filter((r) => r.action === 'continue')
      const topicsMastered = recommendations.filter(
        (r) => currentMastery[r.topicId] === 'mastered',
      )
      const topicsNotAssessed = recommendations.filter((r) => r.action === 'not_assessed')

      const recommendedNextTopic =
        topicsNeedingRevision[0] ||
        topicsReadyToStudy[0] ||
        topicsNotAssessed[0] ||
        null

      const totalTopics = plan.topics.length
      const assessedCount = profile?.topicsAssessed.length || 0
      const masteredCount = topicsMastered.length

      return {
        ok: true,
        path: {
          recommendedNextTopic,
          topicsNeedingRevision,
          topicsReadyToStudy,
          topicsMastered,
          topicsNotAssessed,
          diagnosticProgress: totalTopics > 0 ? Math.round((assessedCount / totalTopics) * 100) : 0,
          masteryProgress: totalTopics > 0 ? Math.round((masteredCount / totalTopics) * 100) : 0,
        },
      }
    },

    clearDiagnostic: (sessionId) => {
      const session = ensureSession(sessionId)
      session.diagnostic = null
      session.knowledgeProfile = null
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true }
    },

    recordLearningGap: (sessionId, topicId, gap) => {
      const session = ensureSession(sessionId)
      if (!session.learningGaps) session.learningGaps = {}
      session.learningGaps[topicId] = {
        ...gap,
        identifiedAt: gap.identifiedAt || new Date().toISOString(),
      }
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true, gap: session.learningGaps[topicId] }
    },

    getLearningGap: (sessionId, topicId) => {
      const session = ensureSession(sessionId)
      return { ok: true, gap: session.learningGaps?.[topicId] || null }
    },

    recordIntervention: (sessionId, topicId, intervention) => {
      const session = ensureSession(sessionId)
      if (!session.interventions) session.interventions = {}
      if (!session.interventions[topicId]) session.interventions[topicId] = []

      const interventionWithId = {
        ...intervention,
        id: intervention.id || `int_${topicId}_${intervention.interventionType}_${new Date().toISOString()}`,
        completionStatus: intervention.completionStatus || 'pending',
      }

      const existingPending = session.interventions[topicId].find(
        (int) => int.interventionType === intervention.interventionType && int.completionStatus === 'pending',
      )
      if (existingPending) {
        return { ok: true, intervention: existingPending }
      }

      session.interventions[topicId].push(interventionWithId)
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true, intervention: interventionWithId }
    },

    getInterventions: (sessionId, topicId) => {
      const session = ensureSession(sessionId)
      return { ok: true, interventions: session.interventions?.[topicId] || [] }
    },

    completeIntervention: (sessionId, topicId, interventionId) => {
      const session = ensureSession(sessionId)
      const interventions = session.interventions?.[topicId]
      if (!interventions) {
        return { ok: false, error: 'INTERVENTIONS_NOT_FOUND' }
      }
      const targetIndex = interventions.findIndex((int) => int.id === interventionId)
      if (targetIndex === -1) {
        return { ok: false, error: 'INTERVENTION_NOT_FOUND' }
      }
      interventions[targetIndex].completionStatus = 'completed'
      interventions[targetIndex].completedAt = new Date().toISOString()
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true, intervention: interventions[targetIndex] }
    },

    recordPracticeAttempt: (sessionId, topicId, attempt) => {
      const session = ensureSession(sessionId)
      if (!session.practiceAttempts) session.practiceAttempts = {}
      if (!session.practiceAttempts[topicId]) session.practiceAttempts[topicId] = []
      session.practiceAttempts[topicId].push({
        ...attempt,
        completedAt: attempt.completedAt || new Date().toISOString(),
      })
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true, attempt: session.practiceAttempts[topicId][session.practiceAttempts[topicId].length - 1] }
    },

    getPracticeAttempts: (sessionId, topicId) => {
      const session = ensureSession(sessionId)
      return { ok: true, attempts: session.practiceAttempts?.[topicId] || [] }
    },

    recordDifficultyProgression: (sessionId, topicId, progression) => {
      const session = ensureSession(sessionId)
      if (!session.difficultyProgressions) session.difficultyProgressions = {}
      session.difficultyProgressions[topicId] = {
        ...progression,
        lastUpdated: progression.lastUpdated || new Date().toISOString(),
      }
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true, progression: session.difficultyProgressions[topicId] }
    },

    getDifficultyProgression: (sessionId, topicId) => {
      const session = ensureSession(sessionId)
      return { ok: true, progression: session.difficultyProgressions?.[topicId] || null }
    },

    recordImprovementRecord: (sessionId, topicId, record) => {
      const session = ensureSession(sessionId)
      if (!session.improvementRecords) session.improvementRecords = {}
      session.improvementRecords[topicId] = {
        ...record,
        lastStudiedAt: record.lastStudiedAt || new Date().toISOString(),
      }
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true, record: session.improvementRecords[topicId] }
    },

    getImprovementRecord: (sessionId, topicId) => {
      const session = ensureSession(sessionId)
      return { ok: true, record: session.improvementRecords?.[topicId] || null }
    },

    clearAdaptiveLearning: (sessionId) => {
      const session = ensureSession(sessionId)
      session.learningGaps = {}
      session.interventions = {}
      session.practiceAttempts = {}
      session.difficultyProgressions = {}
      session.improvementRecords = {}
      session.updatedAt = new Date().toISOString()
      saveToDisk()
      return { ok: true }
    },

    clearSession: (sessionId) => {
      delete state.sessions[sessionId]
      saveToDisk()
      return toPublicSessionState(emptySessionState())
    },
  }
}
