import { useEffect, useMemo, useRef, useState } from 'react'
import {
  requestTopicStudyPackage,
  type TopicStudyPackage,
} from '../api/topicStudyClient'
import type { CourseStudyPlan } from '../domain/courseAnalysis'
import type { UploadedCourseDocument } from '../domain/courseUpload'
import {
  buildTopicCacheKey,
  extractTopicSourceSlice,
} from '../domain/topicStudy'
import type { DiagnosticQuestionResponse, TopicDiagnosticResult } from '../domain/models'

type CourseDiagnosticPanelProps = {
  plan: CourseStudyPlan
  document: UploadedCourseDocument
  sessionId: string
  currentTopicIndex: number
  topicResults: Record<string, TopicDiagnosticResult>
  packageCache: Record<string, TopicStudyPackage>
  onPackageCached: (cacheKey: string, pkg: TopicStudyPackage) => void
  onSubmit: (
    topicId: string,
    foundational: DiagnosticQuestionResponse,
    applied: DiagnosticQuestionResponse,
  ) => Promise<boolean>
  onContinue?: () => void
  isLoading: boolean
  error: string | null
}

const TOPIC_LABELS: Record<'foundational' | 'applied', string> = {
  foundational: 'Foundational check',
  applied: 'Applied scenario',
}

export function CourseDiagnosticPanel({
  plan,
  document,
  sessionId,
  currentTopicIndex,
  topicResults,
  packageCache,
  onPackageCached,
  onSubmit,
  onContinue,
  isLoading,
  error,
}: CourseDiagnosticPanelProps) {
  const topics = plan.topics
  const currentTopic = topics[currentTopicIndex]
  const [isGenerating, setIsGenerating] = useState(false)
  const [genError, setGenError] = useState<string | null>(null)
  const [genRetry, setGenRetry] = useState(0)
  const [responses, setResponses] = useState<Record<string, DiagnosticQuestionResponse>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [lastCacheHit, setLastCacheHit] = useState(false)

  const sourceSlice = useMemo(
    () => (currentTopic ? extractTopicSourceSlice(document, currentTopic) : null),
    [document, currentTopic],
  )

  const cacheKey = useMemo(
    () => (currentTopic && sourceSlice ? buildTopicCacheKey(document.fileName, currentTopic, sourceSlice) : ''),
    [document.fileName, currentTopic, sourceSlice],
  )

  const cachedPackage = cacheKey ? packageCache[cacheKey] : undefined
  const existingResult = currentTopic ? topicResults[currentTopic.id] : undefined

  const foundationalQuestion = cachedPackage?.questions?.find(
    (q: { difficulty: string; id: string; prompt: string }) => q.difficulty === 'foundational',
  )
  const appliedQuestion = cachedPackage?.questions?.find(
    (q: { difficulty: string; id: string; prompt: string }) => q.difficulty === 'applied',
  )

  const isComplete = Boolean(existingResult?.foundational && existingResult?.applied)

  const currentFoundationalResponse = responses[foundationalQuestion?.id ?? '']
  const currentAppliedResponse = responses[appliedQuestion?.id ?? '']

  const bothAnswered = Boolean(
    foundationalQuestion &&
    appliedQuestion &&
    currentFoundationalResponse?.selectedOptionId &&
    currentFoundationalResponse?.selectedReasoningId &&
    currentAppliedResponse?.selectedOptionId &&
    currentAppliedResponse?.selectedReasoningId,
  )

  const missingParts: string[] = []
  if (foundationalQuestion) {
    if (!currentFoundationalResponse?.selectedOptionId) missingParts.push('foundational answer')
    if (!currentFoundationalResponse?.selectedReasoningId) missingParts.push('foundational reasoning')
  }
  if (appliedQuestion) {
    if (!currentAppliedResponse?.selectedOptionId) missingParts.push('applied answer')
    if (!currentAppliedResponse?.selectedReasoningId) missingParts.push('applied reasoning')
  }

  const completedCount = topics.filter((topic) => topicResults[topic.id]).length
  const progressPct = topics.length > 0 ? Math.round((completedCount / topics.length) * 100) : 0

  useEffect(() => {
    if (!currentTopic || !sourceSlice || !sourceSlice.sufficient || !cacheKey || cachedPackage) return
    if (isGenerating) return

    const loadPackage = async () => {
      setIsGenerating(true)
      setGenError(null)
      const result = await requestTopicStudyPackage(
        {
          topicId: currentTopic.id,
          topicTitle: currentTopic.title,
          keyTerms: currentTopic.keyTerms,
          sourceText: sourceSlice.sourceText,
          startLine: sourceSlice.startLine,
          endLine: sourceSlice.endLine,
          cacheKey,
        },
        { sessionId },
      )
      setIsGenerating(false)
      if (result.ok) {
        setLastCacheHit(Boolean(result.cacheHit))
        onPackageCached(cacheKey, result.data)
      } else {
        setGenError(result.message)
      }
    }
    void loadPackage()
    // genRetry re-runs generation when the student retries after a failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTopic, sourceSlice, cacheKey, cachedPackage, isGenerating, sessionId, onPackageCached, genRetry])

  // A new topic (or a fresh diagnostic attempt) starts with a clean submit state.
  useEffect(() => {
    setIsSubmitting(false)
    submittingRef.current = false
  }, [currentTopic?.id])

  if (!currentTopic) return null

  const updateResponse = (questionId: string, patch: Partial<DiagnosticQuestionResponse>) => {
    setResponses((prev) => {
      const existing = prev[questionId] ?? { questionId, selectedOptionId: '', selectedReasoningId: '' }
      return { ...prev, [questionId]: { ...existing, ...patch } }
    })
  }

  const handleSubmit = async () => {
    if (submittingRef.current || !foundationalQuestion || !appliedQuestion || !bothAnswered) return
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      // Advance only on a validated successful response: the parent returns
      // false on API failure, leaving the student's answers intact for retry.
      await onSubmit(currentTopic.id, currentFoundationalResponse, currentAppliedResponse)
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <section className="course-diagnostic-panel" aria-labelledby="course-diagnostic-title">
      <div className="panel diagnostic-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">05</span>
            <div>
              <p className="kicker diagnostic-panel-kicker">INITIAL KNOWLEDGE CHECK</p>
              <h2 id="course-diagnostic-title">Topic {currentTopicIndex + 1} of {topics.length}</h2>
            </div>
          </div>
          <span className="panel-caption">{currentTopic.title}</span>
        </div>

        {error && (
          <div className="upload-error" role="alert">
            <strong>Diagnostic error</strong>
            <p>{error}</p>
          </div>
        )}

        <div className="diagnostic-progress">
          <div className="progress-label">
            <span>Topic {currentTopicIndex + 1} of {topics.length} Â· {completedCount} of {topics.length} topics assessed</span>
            <span>{progressPct}% complete</span>
          </div>
          <div className="progress-bar" role="progressbar" aria-valuenow={completedCount} aria-valuemin={0} aria-valuemax={topics.length} aria-label="Diagnostic progress">
            <span style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        {!foundationalQuestion || !appliedQuestion ? (
          genError ? (
            <div className="diagnostic-complete-card" role="alert">
              <strong>Unable to load questions for "{currentTopic.title}"</strong>
              <p>{genError}</p>
              <button
                type="button"
                className="primary-button"
                disabled={isGenerating}
                onClick={() => { setGenError(null); setGenRetry((n) => n + 1) }}
              >
                {isGenerating ? 'Retryingâ€¦' : 'Retry loading questions'}
              </button>
            </div>
          ) : (
            <div className="diagnostic-complete-card" role="status" aria-live="polite">
              <strong>Preparing questions for "{currentTopic.title}"...</strong>
              <p>Generating your foundational and applied diagnostic questions from your course material.</p>
            </div>
          )
        ) : isComplete ? (
          <div className="diagnostic-complete-card">
            <div className="complete-badge">âœ“ Assessed</div>
            <p>
              You already completed the diagnostic for "{currentTopic.title}". Foundational:
              {existingResult?.foundational.outcome ?? 'pending'}. Applied: {existingResult?.applied.outcome ?? 'pending'}.
            </p>
            <button
              type="button"
              className="primary-button"
              onClick={() => onContinue?.()}
              disabled={!onContinue}
            >
              {currentTopicIndex < topics.length - 1 ? 'Continue to next topic' : 'View diagnostic results'} <span>â†’</span>
            </button>
          </div>
        ) : (
          <>
            <div className="diagnostic-instructions">
              <p>
                Answer both checks below. Your answer and reasoning are evaluated independently.
                This is a diagnostic, not a graded examinationâ€”there is no passing score.
              </p>
            </div>

            <div className="diagnostic-question-card">
              <h3>{TOPIC_LABELS.foundational}</h3>
              <p className="diagnostic-question-prompt">{foundationalQuestion?.prompt}</p>
              <fieldset>
                <legend>Choose an answer</legend>
                <div className="answer-list">
                  {foundationalQuestion?.options.map((option: { id: string; label: string; text: string }) => (
                    <label
                      key={option.id}
                      className={
                        currentFoundationalResponse?.selectedOptionId === option.id
                          ? 'answer-option selected'
                          : 'answer-option'
                      }
                    >
                      <input
                        type="radio"
                        name={`foundational-answer-${currentTopic.id}`}
                        checked={currentFoundationalResponse?.selectedOptionId === option.id}
                        disabled={isSubmitting}
                        onChange={() => updateResponse(foundationalQuestion.id, { selectedOptionId: option.id })}
                      />
                      <span className="answer-letter">{option.label}</span>
                      <span>{option.text}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="reasoning-fieldset">
                <legend>{foundationalQuestion.reasoningPrompt}</legend>
                <div className="reasoning-list">
                  {foundationalQuestion.reasoningOptions.map((option: { id: string; label: string; text: string }) => (
                    <label
                      key={option.id}
                      className={
                        currentFoundationalResponse?.selectedReasoningId === option.id
                          ? 'reasoning-option selected'
                          : 'reasoning-option'
                      }
                    >
                      <input
                        type="radio"
                        name={`foundational-reasoning-${currentTopic.id}`}
                        checked={currentFoundationalResponse?.selectedReasoningId === option.id}
                        disabled={isSubmitting}
                        onChange={() => updateResponse(foundationalQuestion.id, { selectedReasoningId: option.id })}
                      />
                      <span><strong>{option.label}</strong><small>{option.text}</small></span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            <div className="diagnostic-question-card">
              <h3>{TOPIC_LABELS.applied}</h3>
              <p className="diagnostic-question-prompt">{appliedQuestion?.prompt}</p>
              <fieldset>
                <legend>Choose an answer</legend>
                <div className="answer-list">
                  {appliedQuestion.options.map((option: { id: string; label: string; text: string }) => (
                    <label
                      key={option.id}
                      className={
                        currentAppliedResponse?.selectedOptionId === option.id
                          ? 'answer-option selected'
                          : 'answer-option'
                      }
                    >
                      <input
                        type="radio"
                        name={`applied-answer-${currentTopic.id}`}
                        checked={currentAppliedResponse?.selectedOptionId === option.id}
                        disabled={isSubmitting}
                        onChange={() => updateResponse(appliedQuestion.id, { selectedOptionId: option.id })}
                      />
                      <span className="answer-letter">{option.label}</span>
                      <span>{option.text}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="reasoning-fieldset">
                <legend>{appliedQuestion.reasoningPrompt}</legend>
                <div className="reasoning-list">
                  {appliedQuestion.reasoningOptions.map((option: { id: string; label: string; text: string }) => (
                    <label
                      key={option.id}
                      className={
                        currentAppliedResponse?.selectedReasoningId === option.id
                          ? 'reasoning-option selected'
                          : 'reasoning-option'
                      }
                    >
                      <input
                        type="radio"
                        name={`applied-reasoning-${currentTopic.id}`}
                        checked={currentAppliedResponse?.selectedReasoningId === option.id}
                        disabled={isSubmitting}
                        onChange={() => updateResponse(appliedQuestion.id, { selectedReasoningId: option.id })}
                      />
                      <span><strong>{option.label}</strong><small>{option.text}</small></span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            <div className="diagnostic-actions">
              <button
                type="button"
                className="primary-button"
                onClick={handleSubmit}
                disabled={!bothAnswered || isGenerating || isLoading || isSubmitting}
                aria-describedby={!bothAnswered ? 'diagnostic-submit-hint' : undefined}
              >
                {isSubmitting || isLoading
                  ? 'Submittingâ€¦'
                  : error
                    ? 'Retry submission <span>â†’</span>'
                    : 'Submit diagnostic answers <span>â†’</span>'}
              </button>
              {!bothAnswered && missingParts.length > 0 && (
                <p className="diagnostic-submit-hint" id="diagnostic-submit-hint" role="status">
                  Choose an answer <strong>and</strong> reasoning for both checks.
                  Still needed: {missingParts.join(', ')}.
                </p>
              )}
              {bothAnswered && !isSubmitting && !error && currentTopicIndex < topics.length - 1 && (
                <p className="diagnostic-submit-hint" role="status">
                  Ready â€” submitting advances to topic {currentTopicIndex + 2} of {topics.length}.
                </p>
              )}
            </div>
          </>
        )}

        {currentTopicIndex < topics.length - 1 && !isComplete && !isSubmitting && (
          <div className="diagnostic-nav-hint">
            After submitting, you will continue to topic {currentTopicIndex + 2} of {topics.length}.
          </div>
        )}
      </div>
    </section>
  )
}
