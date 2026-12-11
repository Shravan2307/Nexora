import type { CourseStudyPlan } from '../domain/courseAnalysis'
import type { KnowledgeProfile, PersonalizedPath } from '../domain/models'
import type { CourseProgressReport } from '../api/topicStudyClient'

type AdaptiveLearningPanelProps = {
  plan: CourseStudyPlan | null
  knowledgeProfile: KnowledgeProfile | null
  personalizedPath: PersonalizedPath | null
  courseReport: CourseProgressReport | null
  builtInSummary: {
    attemptCount: number
    latestCorrect: string | null
    diagnosisLabel: string | null
    interventionCompleted: boolean
    interventionState: string
  }
  onOpenLesson: (topicId: string) => void
  onGoDiagnostic: () => void
  onGoReport: () => void
  onGoDemo: () => void
}

const GAP_LABELS: Record<string, string> = {
  foundational_gap: 'Foundational gap',
  application_gap: 'Application gap',
  reasoning_gap: 'Reasoning gap',
  repeated_misconception: 'Repeated misconception',
  demonstrated_understanding: 'Demonstrated understanding',
}

export function AdaptiveLearningPanel({
  plan,
  knowledgeProfile,
  personalizedPath,
  courseReport,
  builtInSummary,
  onOpenLesson,
  onGoDiagnostic,
  onGoReport,
  onGoDemo,
}: AdaptiveLearningPanelProps) {
  const topicProfiles = knowledgeProfile ? Object.values(knowledgeProfile.topicProfiles) : []
  const assessed = topicProfiles.filter((topic) => topic.latestDiagnosticResult)
  const needsAttention = assessed.filter(
    (topic) => topic.weakConcepts.length > 0 || topic.repeatedMisconceptions.length > 0 || topic.postLearningMastery === 'needs_review',
  )
  const recommended = personalizedPath?.recommendedNextTopic ?? null
  const diagnosed = assessed.length > 0 || builtInSummary.attemptCount > 0

  const steps = [
    { num: '01', title: 'Diagnostic captured', text: diagnosed ? 'Reasoning signals recorded.' : 'Not yet recorded.', state: diagnosed ? 'done' : 'active' },
    { num: '02', title: 'Gap identified', text: needsAttention.length ? `${needsAttention.length} topic(s) need attention.` : diagnosed ? 'No gap flagged yet.' : 'Waiting for diagnostic.', state: needsAttention.length ? 'active' : diagnosed ? 'done' : '' },
    { num: '03', title: 'Intervention recommended', text: recommended ? recommended.topicTitle : 'Open a lesson to see its intervention.', state: recommended ? 'active' : '' },
    { num: '04', title: 'Guided practice', text: 'Complete the check + reasoning in the lesson.', state: '' },
    { num: '05', title: 'Improvement tracked', text: courseReport ? `${courseReport.masteredCount} of ${courseReport.totalTopics} topics mastered.` : 'Tracked after lesson checks.', state: courseReport && courseReport.masteredCount > 0 ? 'done' : '' },
  ]

  return (
    <div>
      <div className="journey-steps" aria-label="Adaptive intervention journey">
        {steps.map((step) => (
          <article key={step.num} className={`journey-step ${step.state}`}>
            <span className="num">{step.num}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </article>
        ))}
      </div>

      {builtInSummary.attemptCount > 0 && (
        <section className="info-panel" style={{ marginBottom: 16 }} aria-labelledby="adaptive-builtin-title">
          <h2 id="adaptive-builtin-title">Built-in diagnostic intervention</h2>
          <ul>
            {builtInSummary.latestCorrect && <li>Latest diagnostic: {builtInSummary.latestCorrect}</li>}
            {builtInSummary.diagnosisLabel && <li>Diagnosis: {builtInSummary.diagnosisLabel}</li>}
            <li>Intervention: {builtInSummary.interventionState}</li>
          </ul>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
            <button type="button" className="primary-button" onClick={onGoReport}>Open my report →</button>
            <button type="button" className="secondary-button" onClick={onGoDemo}>Open the Stack vs. Queue demo</button>
          </div>
        </section>
      )}

      {!plan && (
        <div className="empty-state-card" role="status">
          <h2>No course intervention yet</h2>
          <p>Upload course notes, approve the learning plan, and complete the diagnostic. Identified gaps will appear here with a targeted intervention in the lesson.</p>
          <div className="row">
            <button type="button" className="primary-button" onClick={onGoDiagnostic}>Go to Diagnostic →</button>
          </div>
        </div>
      )}

      {plan && !knowledgeProfile && (
        <div className="empty-state-card" role="status">
          <h2>Diagnostic not completed yet</h2>
          <p>Your plan “{plan.topics.length} topics” is ready. Complete the diagnostic so Nexora can classify gaps and recommend interventions per topic.</p>
          <div className="row">
            <button type="button" className="primary-button" onClick={onGoDiagnostic}>Begin diagnostic →</button>
          </div>
        </div>
      )}

      {plan && knowledgeProfile && (
        <section className="info-panel" aria-labelledby="adaptive-topics-title">
          <h2 id="adaptive-topics-title">Gap classification by topic</h2>
          {assessed.length === 0 ? (
            <p className="muted-copy">No topics have diagnostic results yet. Begin the diagnostic to identify learning gaps.</p>
          ) : (
            <div className="course-progress-list">
              {assessed.map((topic) => {
                const rec = personalizedPath?.topicsNeedingRevision.find((item) => item.topicId === topic.topicId)
                const gapLabel = topic.repeatedMisconceptions.length > 0
                  ? GAP_LABELS.repeated_misconception
                  : topic.weakConcepts.length > 0
                    ? GAP_LABELS.reasoning_gap
                    : GAP_LABELS.demonstrated_understanding
                return (
                  <div className="course-progress-item" key={topic.topicId}>
                    <div>
                      <strong>{topic.topicTitle}</strong>
                      <small>
                        {gapLabel}
                        {topic.weakConcepts.length > 0 && ` · Weak concepts: ${topic.weakConcepts.join(', ')}`}
                        {topic.repeatedMisconceptions.length > 0 && ` · Repeated: ${topic.repeatedMisconceptions.join(', ')}`}
                      </small>
                      {rec && <small style={{ display: 'block', marginTop: 4 }}>{rec.reason}</small>}
                    </div>
                    <button type="button" className="secondary-button compact-btn" onClick={() => onOpenLesson(topic.topicId)}>
                      Open guided intervention lesson →
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          {recommended && (
            <p className="muted-copy" style={{ marginTop: 14 }}>
              Recommended next: <strong>{recommended.topicTitle}</strong>. {recommended.reason}
            </p>
          )}
        </section>
      )}
    </div>
  )
}
