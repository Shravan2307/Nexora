import type { CourseStudyPlan } from '../domain/courseAnalysis'
import type { KnowledgeProfile, TopicDiagnosticResult } from '../domain/models'

type KnowledgeProfilePanelProps = {
  profile: KnowledgeProfile | null
  diagnosticResults: Record<string, TopicDiagnosticResult>
  plan: CourseStudyPlan
  onViewPath: () => void
  onRestart: () => void
}

const topicResultStatus = (result: TopicDiagnosticResult) => {
  const fCorrect = result.foundational.answerCorrect && result.foundational.reasoningCorrect
  const aCorrect = result.applied.answerCorrect && result.applied.reasoningCorrect
  if (fCorrect && aCorrect) return { label: 'Strong', variant: 'strong' as const }
  if (fCorrect || aCorrect) return { label: 'Partial', variant: 'partial' as const }
  return { label: 'Needs work', variant: 'needs-work' as const }
}

export function KnowledgeProfilePanel({
  profile,
  diagnosticResults,
  plan,
  onViewPath,
  onRestart,
}: KnowledgeProfilePanelProps) {
  const topics = plan.topics
  const assessedCount = profile?.topicsAssessed.length ?? 0
  const totalCount = topics.length
  const completionPct = totalCount > 0 ? Math.round((assessedCount / totalCount) * 100) : 0

  const foundationalPct =
    profile && profile.overallFoundationalTotal > 0
      ? Math.round((profile.overallFoundationalCorrect / profile.overallFoundationalTotal) * 100)
      : 0
  const appliedPct =
    profile && profile.overallAppliedTotal > 0
      ? Math.round((profile.overallAppliedCorrect / profile.overallAppliedTotal) * 100)
      : 0

  const weakTopics = topics
    .map((topic) => {
      const result = diagnosticResults[topic.id]
      const topicProfile = profile?.topicProfiles[topic.id]
      if (!result) return null
      const status = topicResultStatus(result)
      return {
        topic,
        status,
        weakConcepts: topicProfile?.weakConcepts ?? [],
        repeatedMisconceptions: topicProfile?.repeatedMisconceptions ?? [],
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .filter((item) => item.status.variant === 'needs-work' || item.status.variant === 'partial')

  const allAssessed = totalCount > 0 && assessedCount >= totalCount

  return (
    <section className="knowledge-profile-section" aria-labelledby="knowledge-profile-title">
      <div className="panel knowledge-profile-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">06</span>
            <div>
              <p className="kicker knowledge-profile-kicker">BASELINE KNOWLEDGE PROFILE</p>
              <h2 id="knowledge-profile-title">Your diagnostic results</h2>
            </div>
          </div>
          <span className="panel-caption">
            {assessedCount} of {totalCount} topics assessed · {completionPct}% complete
          </span>
        </div>

        {allAssessed && (
          <div className="diagnostic-complete-card" role="status">
            <div className="complete-badge">✓ Diagnostic complete</div>
            <p>
              All {totalCount} topics assessed. Foundational understanding:{' '}
              {profile?.overallFoundationalCorrect} of {profile?.overallFoundationalTotal} · Applied
              understanding: {profile?.overallAppliedCorrect} of {profile?.overallAppliedTotal} ·
              Correct answers: {profile?.totalCorrectAnswers} · Correct reasoning:{' '}
              {profile?.totalCorrectReasoning}. Your personalized learning path below is generated
              from these results.
            </p>
          </div>
        )}

        <div className="knowledge-profile-summary">
          <div className="summary-card">
            <div className="summary-label">Diagnostic completion</div>
            <div className="summary-value">{completionPct}%</div>
            <div className="summary-detail">{assessedCount} of {totalCount} topics assessed</div>
          </div>
          <div className="summary-card">
            <div className="summary-label">Foundational understanding</div>
            <div className="summary-value">{foundationalPct}%</div>
            <div className="summary-detail">
              {profile?.overallFoundationalCorrect} of {profile?.overallFoundationalTotal} correct
            </div>
          </div>
          <div className="summary-card">
            <div className="summary-label">Applied understanding</div>
            <div className="summary-value">{appliedPct}%</div>
            <div className="summary-detail">
              {profile?.overallAppliedCorrect} of {profile?.overallAppliedTotal} correct
            </div>
          </div>
          <div className="summary-card">
            <div className="summary-label">Answer + reasoning</div>
            <div className="summary-value">
              {profile?.totalCorrectAnswers}/{profile?.totalCorrectReasoning}
            </div>
            <div className="summary-detail">correct answers · correct reasoning</div>
          </div>
        </div>

        <div className="knowledge-profile-topics">
          <h3 className="profile-section-title">Topic-level results</h3>
          <div className="topic-result-list">
            {topics.map((topic) => {
              const result = diagnosticResults[topic.id]
              const topicProfile = profile?.topicProfiles[topic.id]
              if (!result) {
                return (
                  <div key={topic.id} className="topic-result-item not-assessed">
                    <div className="topic-result-info">
                      <strong>{topic.title}</strong>
                      <span className="topic-result-status not-assessed-badge">Not assessed</span>
                    </div>
                    <div className="topic-result-actions">
                      <button
                        type="button"
                        className="secondary-button compact-btn"
                        onClick={onViewPath}
                      >
                        Start assessment
                      </button>
                    </div>
                  </div>
                )
              }
              const status = topicResultStatus(result)
              return (
                <div key={topic.id} className="topic-result-item">
                  <div className="topic-result-info">
                    <strong>{topic.title}</strong>
                    <span className={`topic-result-status ${status.variant}-badge`}>{status.label}</span>
                  </div>
                  <div className="topic-result-detail">
                    Foundational: {result.foundational.outcome} ·
                    Applied: {result.applied.outcome}
                  </div>
                  {topicProfile?.weakConcepts && topicProfile.weakConcepts.length > 0 && (
                    <div className="topic-weak-concepts">
                      <span className="weak-label">Weak concepts:</span>
                      {topicProfile.weakConcepts.map((c) => (
                        <span key={c} className="weak-chip">{c}</span>
                      ))}
                    </div>
                  )}
                  {topicProfile?.repeatedMisconceptions && topicProfile.repeatedMisconceptions.length > 0 && (
                    <div className="topic-weak-concepts">
                      <span className="weak-label">Repeated misconceptions:</span>
                      {topicProfile.repeatedMisconceptions.map((c) => (
                        <span key={c} className="weak-chip">{c}</span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {weakTopics.length > 0 && (
          <div className="knowledge-profile-attention">
            <h3 className="profile-section-title">Topics needing attention</h3>
            <p>
              {weakTopics.length} topic{weakTopics.length === 1 ? '' : 's'} showed mixed or weak
              diagnostic results. Consider revisiting these before advancing.
            </p>
            <ul className="attention-list">
              {weakTopics.map((item) => (
                <li key={item.topic.id}>
                  <strong>{item.topic.title}</strong> — {item.status.label}
                  {item.weakConcepts.length > 0 && (
                    <span className="weak-concepts-note"> ({item.weakConcepts.join(', ')})</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="knowledge-profile-actions">
          <button type="button" className="primary-button" onClick={onViewPath}>
            View personalized learning path <span>→</span>
          </button>
          <button type="button" className="secondary-button" onClick={onRestart}>
            Restart diagnostic
          </button>
        </div>
      </div>
    </section>
  )
}
