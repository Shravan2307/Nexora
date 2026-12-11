import { useCallback, useEffect, useMemo, useState } from 'react'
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
  ) => void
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
  isLoading,
  error,
}: CourseDiagnosticPanelProps) {
  const topics = plan.topics
  const currentTopic = topics[currentTopicIndex]
  const [isGenerating, setIsGenerating] = useState(false)
  const [genError, setGenError] = useState<string | null>(null)
  const [responses, setResponses] = useState<Record<string, DiagnosticQuestionResponse>>({})
  const [submitted, setSubmitted] = useState(false)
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
  const existingResult = topicResults[currentTopic.id]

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

  const handleNextTopic = () => {
    // The parent handles advancement via submission; this is a no-op safeguard
  }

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
  }, [currentTopic, sourceSlice, cacheKey, cachedPackage, isGenerating, sessionId, onPackageCached])

  if (!currentTopic || !foundationalQuestion || !appliedQuestion) return null

  const updateResponse = (questionId: string, patch: Partial<DiagnosticQuestionResponse>) => {
    setResponses((prev) => {
      const existing = prev[questionId] ?? { questionId, selectedOptionId: '', selectedReasoningId: '' }
      return { ...prev, [questionId]: { ...existing, ...patch } }
    })
  }

  const handleSubmit = async () => {
    if (!foundationalQuestion || !appliedQuestion || !bothAnswered) return
    setSubmitted(true)
    onSubmit(currentTopic.id, currentFoundationalResponse, currentAppliedResponse)
  }

  const progressPct = topics.length > 0 ? Math.round(((currentTopicIndex + 1) / topics.length) * 100) : 0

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

        {genError && (
          <div className="upload-error" role="alert">
            <strong>Unable to load topic questions</strong>
            <p>{genError}</p>
          </div>
        )}

        <div className="diagnostic-progress">
          <div className="progress-label">
            <span>Assessing topic {currentTopicIndex + 1} of {topics.length}</span>
            <span>{progressPct}% complete</span>
          </div>
          <div className="progress-bar" role="progressbar" aria-valuenow={currentTopicIndex + 1} aria-valuemin={1} aria-valuemax={topics.length}>
            <span style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        {isComplete ? (
          <div className="diagnostic-complete-card">
            <div className="complete-badge">✓ Assessed</div>
            <p>
              You already completed the diagnostic for "{currentTopic.title}". Foundational:
              {existingResult.foundational.outcome}. Applied: {existingResult.applied.outcome}.
            </p>
            <button type="button" className="primary-button" onClick={() => {}}>Continue to next topic</button>
          </div>
        ) : (
          <>
            <div className="diagnostic-instructions">
              <p>
                Answer both checks below. Your answer and reasoning are evaluated independently.
                This is a diagnostic, not a graded examination—there is no passing score.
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
                disabled={!bothAnswered || isGenerating || isLoading}
              >
                {submitted ? 'Recording…' : 'Submit diagnostic answers <span>→</span>'}
              </button>
            </div>
          </>
        )}

        {currentTopicIndex < topics.length - 1 && !isComplete && !submitted && (
          <div className="diagnostic-nav-hint">
            After submitting, you will continue to topic {currentTopicIndex + 2} of {topics.length}.
          </div>
        )}
      </div>
    </section>
  )
}
