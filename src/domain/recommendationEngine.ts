import type {
  KnowledgeProfile,
  PersonalizedPath,
  TopicRecommendation,
  TopicDiagnosticResult,
  TopicKnowledgeProfile,
} from './models'

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

interface TopicWithRelationships {
  id: string
  title: string
  order: number
  relationships?: Array<{
    targetTopicId: string
    targetTitle: string
    kind: string
    sharedTerms: string[]
    label: string
  }>
}

const diagnosticCaseReason = (
  foundationalCorrect: boolean,
  appliedCorrect: boolean,
  reasoningOnlyIncorrect: boolean,
  repeatedMisconception: boolean,
): string => {
  if (repeatedMisconception) {
    return 'Revisit this concept before progressing. Your previous attempts show that this area needs more practice.'
  }
  if (!foundationalCorrect && !appliedCorrect) {
    return 'Start with the fundamentals of this topic before moving to advanced applications.'
  }
  if (foundationalCorrect && !appliedCorrect) {
    return 'You understand the basic concept. Practice applying it to unfamiliar scenarios.'
  }
  if ((foundationalCorrect || appliedCorrect) && reasoningOnlyIncorrect) {
    return 'Your answer is correct, but your reasoning needs improvement. Review why this concept works.'
  }
  return 'You have demonstrated a good understanding. Continue to the next recommended topic.'
}

const casePriority = (
  foundationalCorrect: boolean,
  appliedCorrect: boolean,
  repeatedMisconception: boolean,
): 'high' | 'medium' | 'low' => {
  if (repeatedMisconception || (!foundationalCorrect && !appliedCorrect)) return 'high'
  if (!foundationalCorrect || !appliedCorrect) return 'medium'
  return 'low'
}

const caseAction = (
  foundationalCorrect: boolean,
  appliedCorrect: boolean,
  reasoningOnlyIncorrect: boolean,
  repeatedMisconception: boolean,
): TopicRecommendation['action'] => {
  if (repeatedMisconception || (!foundationalCorrect && !appliedCorrect)) return 'start'
  if (foundationalCorrect && !appliedCorrect) return 'start'
  if ((foundationalCorrect || appliedCorrect) && reasoningOnlyIncorrect) return 'revisit'
  return 'continue'
}

export const buildRecommendations = (
  profile: KnowledgeProfile,
  planTopics: TopicWithRelationships[],
  topicDiagnosticResults: Record<string, TopicDiagnosticResult>,
): TopicRecommendation[] => {
  const recommendations: TopicRecommendation[] = []

  for (const topic of planTopics) {
    const topicProfile = profile.topicProfiles[topic.id]
    const diagnosticResult = topicDiagnosticResults[topic.id]

    const isAssessed = Boolean(diagnosticResult || topicProfile?.latestDiagnosticResult)
    const result = diagnosticResult || topicProfile?.latestDiagnosticResult

    if (!isAssessed || !result) {
      recommendations.push({
        topicId: topic.id,
        topicTitle: topic.title,
        priority: 'low',
        reason: 'Not yet assessed. Complete the diagnostic to receive a personalized recommendation.',
        action: 'not_assessed',
        dependsOnPrerequisites: false,
        prerequisiteStatus: 'not_assessed',
        baselineResult: 'not_assessed',
      })
      continue
    }

    const summary = {
      foundationalCorrect: result.foundational.answerCorrect && result.foundational.reasoningCorrect,
      appliedCorrect: result.applied.answerCorrect && result.applied.reasoningCorrect,
      reasoningOnlyIncorrect:
        (result.foundational.answerCorrect && !result.foundational.reasoningCorrect) ||
        (result.applied.answerCorrect && !result.applied.reasoningCorrect),
    }

    const repeatedMisconception =
      topicProfile?.repeatedMisconceptions.length > 0 ||
      (existingMisconceptionSignals(topicProfile) > 0)

    const priority = casePriority(
      summary.foundationalCorrect,
      summary.appliedCorrect,
      repeatedMisconception,
    )
    const action = caseAction(
      summary.foundationalCorrect,
      summary.appliedCorrect,
      summary.reasoningOnlyIncorrect,
      repeatedMisconception,
    )
    const reason = diagnosticCaseReason(
      summary.foundationalCorrect,
      summary.appliedCorrect,
      summary.reasoningOnlyIncorrect,
      repeatedMisconception,
    )

    const prerequisiteStatus = computePrerequisiteStatus(
      topic,
      planTopics,
      profile,
    )

    recommendations.push({
      topicId: topic.id,
      topicTitle: topic.title,
      priority,
      reason,
      action,
      dependsOnPrerequisites: false,
      prerequisiteStatus,
      baselineResult: (summary.foundationalCorrect && summary.appliedCorrect)
        ? 'correct'
        : 'incorrect',
    })
  }

  return recommendations.sort((a, b) => {
    const priorityOrder = { high: 0, medium: 1, low: 2 }
    const pDiff = priorityOrder[a.priority] - priorityOrder[b.priority]
    if (pDiff !== 0) return pDiff
    return a.topicTitle.localeCompare(b.topicTitle)
  })
}

const computePrerequisiteStatus = (
  topic: TopicWithRelationships,
  allTopics: TopicWithRelationships[],
  profile: KnowledgeProfile,
): TopicRecommendation['prerequisiteStatus'] => {
  const earlierRels = (topic.relationships || []).filter(
    (rel) => rel.kind === 'earlier_term_heuristic',
  )

  if (earlierRels.length === 0) return 'satisfied'

  const unsatisfied = earlierRels.some((rel) => {
    const prereqTopic = allTopics.find((t) => t.id === rel.targetTopicId)
    if (!prereqTopic) return false
    const prereqProfile = profile.topicProfiles[rel.targetTopicId]
    if (!prereqProfile) return true
    return prereqProfile.baselineFoundationalResult !== 'correct'
  })

  return unsatisfied ? 'needs_practice' : 'satisfied'
}

const existingMisconceptionSignals = (topicProfile: TopicKnowledgeProfile | undefined): number => {
  if (!topicProfile) return 0
  return topicProfile.repeatedMisconceptions.length + topicProfile.weakConcepts.length
}

export const buildPersonalizedPath = (
  profile: KnowledgeProfile,
  planTopics: TopicWithRelationships[],
  topicDiagnosticResults: Record<string, TopicDiagnosticResult>,
  currentMastery: Record<string, 'not_started' | 'in_progress' | 'mastered' | 'needs_review'>,
): PersonalizedPath => {
  const recommendations = buildRecommendations(profile, planTopics, topicDiagnosticResults)

  const topicsNeedingRevision: TopicRecommendation[] = []
  const topicsReadyToStudy: TopicRecommendation[] = []
  const topicsMastered: TopicRecommendation[] = []
  const topicsNotAssessed: TopicRecommendation[] = []

  for (const rec of recommendations) {
    const mastery = currentMastery[rec.topicId] || 'not_started'

    if (rec.action === 'not_assessed') {
      topicsNotAssessed.push(rec)
    } else if (mastery === 'mastered') {
      topicsMastered.push(rec)
    } else if (rec.action === 'start' || rec.action === 'revisit') {
      topicsNeedingRevision.push(rec)
    } else {
      topicsReadyToStudy.push(rec)
    }
  }

  const recommendedNextTopic =
    topicsNeedingRevision[0] ||
    topicsReadyToStudy[0] ||
    recommendations.find((r) => r.action === 'not_assessed') ||
    null

  const totalTopics = planTopics.length
  const assessedCount = profile.topicsAssessed.length
  const masteredCount = topicsMastered.length

  return {
    recommendedNextTopic,
    topicsNeedingRevision,
    topicsReadyToStudy,
    topicsMastered,
    topicsNotAssessed,
    diagnosticProgress: computeCompletionPercentage(totalTopics, assessedCount),
    masteryProgress: totalTopics > 0 ? Math.round((masteredCount / totalTopics) * 100) : 0,
  }
}

export const computeCompletionPercentage = (
  totalTopics: number,
  assessedCount: number,
): number => {
  if (totalTopics === 0) return 0
  return Math.round((assessedCount / totalTopics) * 100)
}
