import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  completeInterventionViaApi,
  evaluateTopicAnswerViaApi,
  getDifficultyProgressionViaApi,
  getImprovementRecordViaApi,
  getInterventionsViaApi,
  getLearningGapViaApi,
  recordDifficultyProgressionViaApi,
  recordImprovementRecordViaApi,
  recordInterventionViaApi,
  recordLearningGapViaApi,
  recordPracticeAttemptViaApi,
  requestTopicStudyPackage,
  type CourseProgressReport,
  type DifficultyLevel,
  type ImprovementRecord,
  type InterventionRecord,
  type LearningGap,
  type PracticeAttempt,
  type ProxyHealthStatus,
  type TopicProgressRecord,
} from '../api/topicStudyClient'
import type { CourseStudyPlan } from '../domain/courseAnalysis'
import type { UploadedCourseDocument } from '../domain/courseUpload'
import { buildImprovementRecord, formatImprovementDescription } from '../domain/improvementTracking'
import { buildInterventionFromGap } from '../domain/interventions'
import { classifyLearningGap } from '../domain/learningGap'
import { computeDifficultyProgression, difficultyLabel } from '../domain/difficultyProgression'
import {
  buildTopicCacheKey,
  extractTopicSourceSlice,
  type TopicCheckEvaluation,
  type TopicCheckResponse,
  type TopicStudyPackage,
} from '../domain/topicStudy'

type TopicStudyPanelProps = {
  document: UploadedCourseDocument
  plan: CourseStudyPlan
  sessionId: string
  proxyHealth: ProxyHealthStatus | null
  packageCache: Record<string, TopicStudyPackage>
  topicProgressMap: Record<string, TopicProgressRecord>
  courseReport: CourseProgressReport | null
  knowledgeProfile: import('../domain/models').KnowledgeProfile | null
  initialTopicId?: string
  onProxyHealthUpdate: (next: ProxyHealthStatus) => void
  onPackageCached: (cacheKey: string, pkg: TopicStudyPackage) => void
  onProgressUpdated: (topicProgress: TopicProgressRecord, report: CourseProgressReport) => void
  onReturnToPath?: () => void
  onReturnToResults?: () => void
}

const MASTERY_LABELS: Record<TopicProgressRecord['masteryStatus'], string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  needs_review: 'Needs review',
  mastered: 'Mastered',
}

export function TopicStudyPanel({
  document,
  plan,
  sessionId,
  proxyHealth,
  packageCache,
  topicProgressMap,
  courseReport,
  knowledgeProfile,
  initialTopicId,
  onProxyHealthUpdate,
  onPackageCached,
  onProgressUpdated,
  onReturnToPath,
  onReturnToResults,
}: TopicStudyPanelProps) {
  const [selectedTopicId, setSelectedTopicId] = useState(
    initialTopicId && plan.topics.some((topic) => topic.id === initialTopicId)
      ? initialTopicId
      : plan.topics[0]?.id ?? '',
  )
  const [isLoading, setIsLoading] = useState(false)
  const [isEvaluating, setIsEvaluating] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [evalError, setEvalError] = useState<string | null>(null)
  const [lastCacheHit, setLastCacheHit] = useState(false)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [responsesByQuestion, setResponsesByQuestion] = useState<Record<string, TopicCheckResponse>>({})
  const [evaluationsByQuestion, setEvaluationsByQuestion] = useState<Record<string, TopicCheckEvaluation>>({})
  const [learningGap, setLearningGap] = useState<LearningGap | null>(null)
  const [intervention, setIntervention] = useState<InterventionRecord | null>(null)
  const [difficulty, setDifficulty] = useState<{
    topicId: string
    currentLevel: DifficultyLevel
    previousLevel: DifficultyLevel | null
    reason: string
    foundationalCorrect: boolean
    appliedCorrect: boolean
    reasoningCorrect: boolean
    attemptCount: number
    lastUpdated: string
  } | null>(null)
  const [improvement, setImprovement] = useState<ImprovementRecord | null>(null)
  const [adaptiveLoading, setAdaptiveLoading] = useState(false)

  useEffect(() => {
    if (!plan.topics.some((topic) => topic.id === selectedTopicId)) {
      setSelectedTopicId(plan.topics[0]?.id ?? '')
    }
  }, [plan.topics, selectedTopicId])

  useEffect(() => {
    let active = true
    const restoreAdaptiveState = async () => {
      if (!selectedTopicId) return
      setAdaptiveLoading(true)
      const [gapRes, diffRes, impRes, intRes] = await Promise.all([
        getLearningGapViaApi(selectedTopicId, { sessionId }),
        getDifficultyProgressionViaApi(selectedTopicId, { sessionId }),
        getImprovementRecordViaApi(selectedTopicId, { sessionId }),
        getInterventionsViaApi(selectedTopicId, { sessionId }),
      ])
      if (!active) return
      setAdaptiveLoading(false)
      if (gapRes.ok) setLearningGap(gapRes.gap)
      if (diffRes.ok) setDifficulty(diffRes.progression)
      if (impRes.ok) setImprovement(impRes.record)
      if (intRes.ok && intRes.interventions.length > 0) {
        setIntervention(intRes.interventions[intRes.interventions.length - 1])
      }
    }
    void restoreAdaptiveState()
    return () => {
      active = false
    }
  }, [selectedTopicId, sessionId])

  const selectedTopic = plan.topics.find((topic) => topic.id === selectedTopicId) ?? plan.topics[0]

  const sourceSlice = useMemo(
    () => (selectedTopic ? extractTopicSourceSlice(document, selectedTopic) : null),
    [document, selectedTopic],
  )

  const cacheKey = useMemo(
    () =>
      selectedTopic && sourceSlice
        ? buildTopicCacheKey(document.fileName, selectedTopic, sourceSlice)
        : '',
    [document.fileName, selectedTopic, sourceSlice],
  )

  const cachedPackage = cacheKey ? packageCache[cacheKey] : undefined
  const activeQuestions = cachedPackage?.questions ?? []
  const currentQuestion = activeQuestions[questionIndex]
  const currentResponse = currentQuestion
    ? responsesByQuestion[currentQuestion.id] ?? { selectedOptionId: '', selectedReasoningId: '' }
    : undefined

  const persistedTopicProgress = selectedTopic ? topicProgressMap[selectedTopic.id] : undefined
  const persistedEval =
    currentQuestion && persistedTopicProgress?.questionResults?.[currentQuestion.id]
      ? {
          outcome: persistedTopicProgress.questionResults[currentQuestion.id].outcome,
          canAdvance: persistedTopicProgress.questionResults[currentQuestion.id].outcome === 'both_correct',
          headline: persistedTopicProgress.questionResults[currentQuestion.id].headline,
          feedback: persistedTopicProgress.questionResults[currentQuestion.id].feedback,
          sourceQuote: persistedTopicProgress.questionResults[currentQuestion.id].sourceQuote,
        }
      : undefined
  const currentEvaluation = currentQuestion
    ? evaluationsByQuestion[currentQuestion.id] ?? persistedEval
    : undefined

  const isLiveMode = Boolean(proxyHealth?.available && proxyHealth?.mode === 'live')

  const handleSelectTopic = (topicId: string) => {
    setSelectedTopicId(topicId)
    setQuestionIndex(0)
    setLoadError(null)
    setEvalError(null)
    setLastCacheHit(false)
  }

  const handleLoadTopicStudy = async () => {
    if (!selectedTopic || !sourceSlice || !sourceSlice.sufficient || !cacheKey) return
    if (packageCache[cacheKey]) return

    setIsLoading(true)
    setLoadError(null)
    const result = await requestTopicStudyPackage(
      {
        topicId: selectedTopic.id,
        topicTitle: selectedTopic.title,
        keyTerms: selectedTopic.keyTerms,
        sourceText: sourceSlice.sourceText,
        startLine: sourceSlice.startLine,
        endLine: sourceSlice.endLine,
        cacheKey,
      },
      { sessionId },
    )
    setIsLoading(false)

    if (result.ok) {
      setLastCacheHit(Boolean(result.cacheHit))
      onPackageCached(cacheKey, result.data)
      setQuestionIndex(0)
      onProxyHealthUpdate({
        available: true,
        reachable: true,
        mode: result.data.mode,
        provider: result.data.provider,
        model: result.data.model,
        liveProviderConnected: result.data.mode === 'live',
        sessionLimit: proxyHealth?.sessionLimit,
        remainingCalls: result.data.remainingCalls ?? proxyHealth?.remainingCalls,
      })
    } else {
      setLoadError(result.message)
      if (result.code === 'UNAVAILABLE') {
        onProxyHealthUpdate({
          available: false,
          reachable: false,
          mode: proxyHealth?.mode,
          provider: proxyHealth?.provider,
          model: proxyHealth?.model,
          reason: result.message,
        })
      }
    }
  }

  const updateCurrentResponse = (patch: Partial<TopicCheckResponse>) => {
    if (!currentQuestion) return
    setEvalError(null)
    setResponsesByQuestion((prev) => {
      const existing = prev[currentQuestion.id] ?? { selectedOptionId: '', selectedReasoningId: '' }
      return {
        ...prev,
        [currentQuestion.id]: { ...existing, ...patch },
      }
    })
    setEvaluationsByQuestion((prev) => {
      if (!prev[currentQuestion.id]) return prev
      const next = { ...prev }
      delete next[currentQuestion.id]
      return next
    })
  }

  const handleCheckAnswer = async () => {
    if (!selectedTopic || !currentQuestion || !currentResponse || !cacheKey) return
    if (!currentResponse.selectedOptionId || !currentResponse.selectedReasoningId) return

    setIsEvaluating(true)
    setEvalError(null)
    const result = await evaluateTopicAnswerViaApi(
      {
        topicId: selectedTopic.id,
        questionId: currentQuestion.id,
        cacheKey,
        response: currentResponse,
      },
      { sessionId },
    )
    setIsEvaluating(false)

    if (!result.ok) {
      setEvalError(result.message)
      return
    }

    setEvaluationsByQuestion((prev) => ({
      ...prev,
      [currentQuestion.id]: result.evaluation,
    }))
    onProgressUpdated(result.topicProgress, result.report)

    const topicProfile = knowledgeProfile?.topicProfiles?.[selectedTopic.id] || null
    const evalResult = result.evaluation
    const foundationalCorrect = evalResult.outcome === 'both_correct' || evalResult.outcome === 'answer_only'
    const appliedCorrect = evalResult.outcome === 'both_correct'
    const reasoningCorrect = evalResult.outcome === 'both_correct'

    const gap = classifyLearningGap(
      selectedTopic.id,
      selectedTopic.title,
      foundationalCorrect,
      evalResult.outcome !== 'incorrect',
      appliedCorrect,
      reasoningCorrect,
      topicProfile,
      persistedTopicProgress?.attemptsCount || 1,
    )

    setLearningGap(gap)

    const intervention = buildInterventionFromGap(gap)
    setIntervention(intervention)

    const prevDifficulty = difficulty
    const nextDifficulty = computeDifficultyProgression(
      selectedTopic.id,
      foundationalCorrect,
      appliedCorrect,
      reasoningCorrect,
      prevDifficulty ? {
        topicId: prevDifficulty.topicId,
        currentLevel: prevDifficulty.currentLevel,
        previousLevel: prevDifficulty.previousLevel,
        reason: prevDifficulty.reason,
        foundationalCorrect: prevDifficulty.foundationalCorrect,
        appliedCorrect: prevDifficulty.appliedCorrect,
        reasoningCorrect: prevDifficulty.reasoningCorrect,
        attemptCount: prevDifficulty.attemptCount,
        lastUpdated: prevDifficulty.lastUpdated,
      } : null,
      persistedTopicProgress?.attemptsCount || 1,
      persistedTopicProgress?.weakSignals.length || 0,
    )
    setDifficulty(nextDifficulty)

    const baseline = knowledgeProfile?.topicProfiles?.[selectedTopic.id]
    const improvementRecord = buildImprovementRecord(
      selectedTopic.id,
      selectedTopic.title,
      baseline?.baselineFoundationalResult === 'correct',
      baseline?.baselineAppliedResult === 'correct',
      baseline?.baselineReasoningCorrect ?? false,
      foundationalCorrect,
      appliedCorrect,
      reasoningCorrect,
      persistedTopicProgress?.attemptsCount || 1,
    )
    setImprovement(improvementRecord)

    void recordLearningGapViaApi(
      {
        topicId: selectedTopic.id,
        topicTitle: selectedTopic.title,
        foundationalAnswerCorrect: foundationalCorrect,
        foundationalReasoningCorrect: evalResult.outcome === 'both_correct',
        appliedAnswerCorrect: appliedCorrect,
        appliedReasoningCorrect: evalResult.outcome === 'both_correct',
        attemptCount: persistedTopicProgress?.attemptsCount || 1,
      },
      { sessionId },
    )

    void recordInterventionViaApi(
      {
        topicId: selectedTopic.id,
        topicTitle: selectedTopic.title,
        interventionType: intervention.interventionType,
        targetConcept: intervention.targetConcept,
        reason: intervention.reason,
        recommendedActivity: intervention.recommendedActivity,
        expectedOutcome: intervention.expectedOutcome,
        id: intervention.id,
      },
      { sessionId },
    )

    void recordDifficultyProgressionViaApi(
      {
        topicId: selectedTopic.id,
        foundationalCorrect,
        appliedCorrect,
        reasoningCorrect,
        previousLevel: prevDifficulty?.currentLevel,
        attemptCount: persistedTopicProgress?.attemptsCount || 1,
        repeatedMistakes: persistedTopicProgress?.weakSignals.length || 0,
      },
      { sessionId },
    )

    void recordImprovementRecordViaApi(
      {
        topicId: selectedTopic.id,
        topicTitle: selectedTopic.title,
        baselineFoundationalCorrect: baseline?.baselineFoundationalResult === 'correct',
        baselineAppliedCorrect: baseline?.baselineAppliedResult === 'correct',
        baselineReasoningCorrect: baseline?.baselineReasoningCorrect ?? false,
        currentFoundationalCorrect: foundationalCorrect,
        currentAppliedCorrect: appliedCorrect,
        currentReasoningCorrect: reasoningCorrect,
        attemptsCount: persistedTopicProgress?.attemptsCount || 1,
      },
      { sessionId },
    )
  }

  const completeIntervention = async () => {
    if (!intervention) return
    setAdaptiveLoading(true)
    const result = await completeInterventionViaApi(
      { topicId: selectedTopic.id, interventionId: intervention.id },
      { sessionId },
    )
    setAdaptiveLoading(false)
    if (result.ok) {
      setIntervention((prev: InterventionRecord | null) => (prev ? { ...prev, completionStatus: 'completed', completedAt: new Date().toISOString() } : null))
    }
  }

  if (!selectedTopic || !sourceSlice) return null

  return (
    <section className="topic-study-section" aria-labelledby="topic-study-title">
      <div className="panel topic-study-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">05</span>
            <div>
              <p className="kicker course-upload-kicker">
                {isLiveMode ? 'TOPIC STUDY · LIVE GEMINI GROUNDED LOOP' : 'TOPIC STUDY · MOCKED GROUNDED LOOP (NOT LIVE AI)'}
              </p>
              <h2 id="topic-study-title">Study one approved topic</h2>
            </div>
          </div>
          <span className="panel-caption">
            {proxyHealth?.available
              ? `${isLiveMode ? `Live (${proxyHealth.model ?? 'gemini'})` : 'Mock proxy (no live AI)'} ready${typeof proxyHealth.remainingCalls === 'number' ? ` · ${proxyHealth.remainingCalls} calls left` : ''}`
              : 'Backend unavailable'}
          </span>
        </div>

        <div className="topic-study-picker">
          <label className="file-input-label" htmlFor="study-topic-select">
            Approved topic
          </label>
          <select
            id="study-topic-select"
            className="outline-text-input"
            value={selectedTopic.id}
            onChange={(event) => handleSelectTopic(event.target.value)}
          >
            {plan.topics.map((topic) => {
              const status = topicProgressMap[topic.id]?.masteryStatus ?? 'not_started'
              return (
                <option key={topic.id} value={topic.id}>
                  Step {topic.order}: {topic.title} ({MASTERY_LABELS[status]})
                </option>
              )
            })}
          </select>
        </div>

        {(onReturnToPath || onReturnToResults) && (
          <div className="topic-study-nav" style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {onReturnToResults && (
              <button type="button" className="secondary-button compact-btn" onClick={onReturnToResults}>
                Back to diagnostic results
              </button>
            )}
            {onReturnToPath && (
              <button type="button" className="secondary-button compact-btn" onClick={onReturnToPath}>
                Back to learning path
              </button>
            )}
          </div>
        )}

        <div className="source-slice-box">
          <div className="extracted-meta">
            <strong>
              From your notes · Lines {sourceSlice.startLine}–{sourceSlice.endLine}
            </strong>
            <span>
              {sourceSlice.sourceText.length} chars{sourceSlice.truncated ? ' (truncated to 6,000-char bound)' : ''}
            </span>
          </div>
          {sourceSlice.sourceText ? (
            <pre className="extracted-text-preview" tabIndex={0} aria-label="Topic source slice">
              {sourceSlice.sourceText}
            </pre>
          ) : (
            <p className="empty-state">No source slice matched for this topic.</p>
          )}
        </div>

        {!sourceSlice.sufficient ? (
          <div className="upload-error" role="alert">
            <strong>Insufficient source text for grounded generation</strong>
            <p>{sourceSlice.insufficiencyReason}</p>
          </div>
        ) : (
          <div className="topic-study-actions">
            {!cachedPackage ? (
              <>
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleLoadTopicStudy}
                  disabled={isLoading}
                >
                  {isLoading
                    ? isLiveMode
                      ? 'Generating live Gemini lesson…'
                      : 'Generating mocked lesson…'
                    : isLiveMode
                      ? 'Generate grounded lesson & 2 checks (Live Gemini)'
                      : 'Generate grounded lesson & 2 checks (Mock)'}
                </button>
                {isLiveMode && (
                  <span className="live-call-notice">
                    Triggers 1 live Gemini call using only this topic slice ({sourceSlice.sourceText.length} chars).
                  </span>
                )}
              </>
            ) : (
              <div className="cache-status-badge" role="status">
                {lastCacheHit
                  ? 'Loaded from backend cache · 0 Gemini calls used'
                  : 'Cached in memory & backend · revisiting this topic uses 0 requests'}
              </div>
            )}
          </div>
        )}

        {loadError && (
          <div className="upload-error" role="alert">
            <strong>Topic study request failed</strong>
            <p>{loadError}</p>
            <div className="error-retry-row">
              <button
                type="button"
                className="secondary-button compact-btn"
                onClick={handleLoadTopicStudy}
                disabled={isLoading}
              >
                Retry generation
              </button>
            </div>
          </div>
        )}

        {!cachedPackage && proxyHealth && !proxyHealth.available && !loadError && sourceSlice.sufficient && (
          <div className="outline-limitations" role="note">
            <strong>Backend unavailable</strong>
            <p className="fallback-copy">{proxyHealth.reason}</p>
          </div>
        )}

        {cachedPackage && (
          <div className="topic-package-container">
            <nav className="lesson-nav" aria-label="Lesson sections">
              {cachedPackage.topicIntroduction && <a href="#lesson-introduction">Introduction</a>}
              <a href="#lesson-explanation">Explanation</a>
              {cachedPackage.keyTerminology && cachedPackage.keyTerminology.length > 0 && <a href="#lesson-terminology">Terminology</a>}
              {cachedPackage.practicalExample && <a href="#lesson-example">Practical example</a>}
              <a href="#lesson-sources">Source references</a>
              <a href="#lesson-check">Understanding check</a>
            </nav>
            <article className="ai-explanation-card">
              <div className="diagnosis-card-heading">
                <span className="section-index">
                  {cachedPackage.mode === 'live'
                    ? `LIVE GEMINI EXPLANATION (${cachedPackage.model ?? 'gemini'})`
                    : 'MOCKED TOPIC EXPLANATION (SIMULATED · NOT LIVE AI)'}
                </span>
                <span>Verify against your notes</span>
              </div>

              {cachedPackage.topicIntroduction && (
                <>
                  <h3 className="lesson-section-title" id="lesson-introduction">Topic Introduction</h3>
                  <p>{cachedPackage.topicIntroduction}</p>
                </>
              )}

              <h3 className="lesson-section-title" id="lesson-explanation">Concept Explanation</h3>
              <p>{cachedPackage.explanation}</p>

              {cachedPackage.keyTerminology && cachedPackage.keyTerminology.length > 0 && (
                <>
                  <h3 className="lesson-section-title" id="lesson-terminology">Important Terminology</h3>
                  <div className="outline-term-list" aria-label="Important terminology">
                    {cachedPackage.keyTerminology.map((term) => (
                      <span className="outline-term-chip" key={term}>
                        {term}
                      </span>
                    ))}
                  </div>
                </>
              )}

              {cachedPackage.practicalExample && (
                <>
                  <h3 className="lesson-section-title" id="lesson-example">Practical Example</h3>
                  <p>{cachedPackage.practicalExample}</p>
                </>
              )}

              <h3 className="lesson-section-title" id="lesson-sources">Source References</h3>
              <div className="citation-list">
                {cachedPackage.sourceCitations.map((citation) => (
                  <details className="citation-quote" key={`${citation.lineRange}-${citation.quote}`}>
                    <summary>Inspect source {citation.lineRange}</summary>
                    <span>Cited {citation.lineRange}:</span> “{citation.quote}”
                  </details>
                ))}
              </div>
            </article>

            {currentQuestion && currentResponse && (
              <div className="question-card topic-check-card" id="lesson-check">
                <div className="question-meta">
                  <span>
                    UNDERSTANDING CHECK {questionIndex + 1} / {activeQuestions.length}
                  </span>
                  <span>{currentQuestion.difficulty.toUpperCase()}</span>
                </div>
                <h3>{currentQuestion.prompt}</h3>

                <fieldset>
                  <legend>Choose an answer</legend>
                  <div className="answer-list">
                    {currentQuestion.options.map((option) => (
                      <label
                        key={option.id}
                        className={
                          currentResponse.selectedOptionId === option.id
                            ? 'answer-option selected'
                            : 'answer-option'
                        }
                      >
                        <input
                          type="radio"
                          name={`topic-answer-${currentQuestion.id}`}
                          checked={currentResponse.selectedOptionId === option.id}
                          onChange={() => updateCurrentResponse({ selectedOptionId: option.id })}
                        />
                        <span className="answer-letter">{option.label}</span>
                        <span>{option.text}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="reasoning-fieldset">
                  <legend>{currentQuestion.reasoningPrompt}</legend>
                  <div className="reasoning-list">
                    {currentQuestion.reasoningOptions.map((option) => (
                      <label
                        key={option.id}
                        className={
                          currentResponse.selectedReasoningId === option.id
                            ? 'reasoning-option selected'
                            : 'reasoning-option'
                        }
                      >
                        <input
                          type="radio"
                          name={`topic-reasoning-${currentQuestion.id}`}
                          checked={currentResponse.selectedReasoningId === option.id}
                          onChange={() => updateCurrentResponse({ selectedReasoningId: option.id })}
                        />
                        <span>
                          <strong>{option.label}</strong>
                          <small>{option.text}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                {evalError && (
                  <div className="upload-error" role="alert">
                    <strong>Could not evaluate answer on backend</strong>
                    <p>{evalError}</p>
                  </div>
                )}

                {currentEvaluation && (
                  <div
                    className={
                      currentEvaluation.canAdvance
                        ? 'exercise-feedback correct'
                        : 'exercise-feedback'
                    }
                    role="status"
                  >
                    <strong>{currentEvaluation.headline}: </strong>
                    <span>{currentEvaluation.feedback}</span>
                    <div className="feedback-source-quote">Source check: “{currentEvaluation.sourceQuote}”</div>
                  </div>
                )}

                <div className="question-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={questionIndex === 0}
                    onClick={() => setQuestionIndex((idx) => Math.max(0, idx - 1))}
                  >
                    Previous check
                  </button>

                  {!currentEvaluation?.canAdvance ? (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={isEvaluating || !currentResponse.selectedOptionId || !currentResponse.selectedReasoningId}
                      onClick={handleCheckAnswer}
                    >
                      {isEvaluating
                        ? 'Evaluating…'
                        : currentEvaluation
                          ? 'Retry check'
                          : 'Check answer & reasoning'}
                    </button>
                  ) : questionIndex < activeQuestions.length - 1 ? (
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => setQuestionIndex((idx) => Math.min(activeQuestions.length - 1, idx + 1))}
                    >
                      Continue to check 2 <span>→</span>
                    </button>
                  ) : (
                    <span className="cache-status-badge" role="status">
                      {persistedTopicProgress?.masteryStatus === 'mastered'
                        ? 'Topic mastered (both checks passed)'
                        : 'Check 2 passed'}
                    </span>
                  )}
                </div>
              </div>
            )}

            {persistedTopicProgress && (
              <div className="outline-limitations" role="status">
                <strong>
                  Topic status: {MASTERY_LABELS[persistedTopicProgress.masteryStatus]}
                </strong>
                <p className="fallback-copy">{persistedTopicProgress.recommendedNextStep}</p>
              </div>
            )}

            {(learningGap || intervention || difficulty || improvement) && (
              <div className="adaptive-learning-section" aria-labelledby="adaptive-learning-title">
                <div className="panel-heading compact">
                  <div>
                    <span className="section-index">06</span>
                    <h3 id="adaptive-learning-title">Adaptive learning status</h3>
                  </div>
                  <span className="panel-caption">
                    {difficulty?.currentLevel ? difficultyLabel(difficulty.currentLevel) : 'Initializing…'}
                  </span>
                </div>

                {learningGap && (
                  <div className="adaptive-gap-card">
                    <h4 className="adaptive-subtitle">Identified learning gap</h4>
                    <span className={`gap-badge gap-${learningGap.gapType}`}>
                      {learningGap.gapType.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())}
                    </span>
                    <p className="gap-reason">{learningGap.reason}</p>
                  </div>
                )}

                {intervention && (
                  <div className="adaptive-intervention-card">
                    <h4 className="adaptive-subtitle">Recommended intervention</h4>
                    <p className="intervention-reason">{intervention.reason}</p>
                    <p className="intervention-activity">
                      <strong>Activity:</strong> {intervention.recommendedActivity}
                    </p>
                    <p className="intervention-outcome">
                      <strong>Expected outcome:</strong> {intervention.expectedOutcome}
                    </p>
                    <div className="intervention-actions">
                      <button
                        type="button"
                        className="secondary-button compact-btn"
                        disabled={adaptiveLoading || intervention.completionStatus === 'completed'}
                        onClick={completeIntervention}
                      >
                        {adaptiveLoading ? 'Marking complete…' : intervention.completionStatus === 'completed' ? 'Completed' : 'Mark intervention complete'}
                      </button>
                    </div>
                  </div>
                )}

                {difficulty && (
                  <div className="adaptive-difficulty-card">
                    <h4 className="adaptive-subtitle">Difficulty level</h4>
                    <div className="difficulty-row">
                      <span className="difficulty-badge">{difficultyLabel(difficulty.currentLevel)}</span>
                      <span className="difficulty-reason">{difficulty.reason}</span>
                    </div>
                    {difficulty.previousLevel && difficulty.previousLevel !== difficulty.currentLevel && (
                      <p className="difficulty-change">
                        Changed from {difficultyLabel(difficulty.previousLevel)} → {difficultyLabel(difficulty.currentLevel)}
                      </p>
                    )}
                  </div>
                )}

                {improvement && (
                  <div className="adaptive-improvement-card">
                    <h4 className="adaptive-subtitle">Improvement from baseline</h4>
                    <p className="improvement-description">
                      {formatImprovementDescription(improvement)}
                    </p>
                    <div className="improvement-comparison">
                      <span>
                        Foundational: {improvement.baselineFoundationalCorrect ? '✓' : '✗'} → {improvement.currentFoundationalCorrect ? '✓' : '✗'}
                      </span>
                      <span>
                        Applied: {improvement.baselineAppliedCorrect ? '✓' : '✗'} → {improvement.currentAppliedCorrect ? '✓' : '✗'}
                      </span>
                      <span>
                        Reasoning: {improvement.baselineReasoningCorrect ? '✓' : '✗'} → {improvement.currentReasoningCorrect ? '✓' : '✗'}
                      </span>
                    </div>
                  </div>
                )}

                {adaptiveLoading && (
                  <p className="adaptive-loading">Updating adaptive learning records…</p>
                )}
              </div>
            )}
          </div>
        )}

        {courseReport && courseReport.topics.length > 0 && (
          <div className="course-progress-card" aria-labelledby="course-progress-title">
            <div className="panel-heading compact">
              <div>
                <span className="section-index">06</span>
                <h3 id="course-progress-title">Course progress &amp; next steps</h3>
              </div>
              <span className="panel-caption">
                {courseReport.masteredCount}/{courseReport.totalTopics} topics mastered
              </span>
            </div>
            <p className="course-recommendation">{courseReport.overallRecommendation}</p>
            {courseReport.weakTopics.length > 0 && (
              <div className="weak-topics-banner" role="status">
                <strong>Weak topics needing review:</strong>{' '}
                {courseReport.weakTopics.map((item) => item.title).join(', ')}
              </div>
            )}
            <ul className="course-progress-list">
              {courseReport.topics.map((item) => (
                <li className={`course-progress-item ${item.masteryStatus}`} key={item.topicId}>
                  <div>
                    <strong>
                      Step {item.order}: {item.title}
                    </strong>
                    <small>{item.recommendedNextStep}</small>
                  </div>
                  <span className="course-progress-status">
                    {MASTERY_LABELS[item.masteryStatus]} · {item.checksPassed}/2 checks
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
