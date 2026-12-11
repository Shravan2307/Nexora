import type { CourseStudyPlan } from '../domain/courseAnalysis'
import type { KnowledgeProfile, PersonalizedPath, TopicRecommendation } from '../domain/models'

type PersonalizedPathPanelProps = {
  path: PersonalizedPath | null
  profile: KnowledgeProfile | null
  plan: CourseStudyPlan
  onStartTopic: (topicId: string) => void
  onBackToResults: () => void
}

const ACTION_LABELS: Record<TopicRecommendation['action'], string> = {
  start: 'Start this topic',
  revisit: 'Revisit this topic',
  continue: 'Continue to next',
  mastered: 'Mastered',
  not_assessed: 'Not yet assessed',
}

const ACTION_VARIANTS: Record<TopicRecommendation['action'], string> = {
  start: 'start',
  revisit: 'revisit',
  continue: 'continue',
  mastered: 'mastered',
  not_assessed: 'not-assessed',
}

export function PersonalizedPathPanel({
  path,
  profile,
  plan,
  onStartTopic,
  onBackToResults,
}: PersonalizedPathPanelProps) {
  const topics = plan.topics
  const assessedCount = profile?.topicsAssessed.length ?? 0
  const totalCount = topics.length

  return (
    <section className="personalized-path-section" aria-labelledby="personalized-path-title">
      <div className="panel personalized-path-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">07</span>
            <div>
              <p className="kicker personalized-path-kicker">PERSONALIZED LEARNING PATH</p>
              <h2 id="personalized-path-title">Your recommended learning path</h2>
            </div>
          </div>
          <span className="panel-caption">
            Diagnostic {path?.diagnosticProgress ?? 0}% · Mastery {path?.masteryProgress ?? 0}%
          </span>
        </div>

        <button
          type="button"
          className="back-to-results"
          onClick={onBackToResults}
        >
          ← Back to diagnostic results
        </button>

        {path?.recommendedNextTopic && (
          <div className="path-recommendation-card">
            <div className="recommendation-header">
              <span className="recommendation-kicker">RECOMMENDED NEXT</span>
              <span className={`priority-badge priority-${path!.recommendedNextTopic!.priority}`}>
                {path!.recommendedNextTopic!.priority} priority
              </span>
            </div>
            <h3>{path!.recommendedNextTopic!.topicTitle}</h3>
            <p className="recommendation-reason">{path!.recommendedNextTopic!.reason}</p>
            <div className="recommendation-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => onStartTopic(path!.recommendedNextTopic!.topicId)}
                disabled={
                  path!.recommendedNextTopic!.prerequisiteStatus === 'needs_practice' &&
                  path!.recommendedNextTopic!.dependsOnPrerequisites
                }
              >
                {ACTION_LABELS[path!.recommendedNextTopic!.action]} <span>→</span>
              </button>
              {path!.recommendedNextTopic!.dependsOnPrerequisites && (
                <span className="prerequisite-note">
                  {path!.recommendedNextTopic!.prerequisiteStatus === 'needs_practice'
                    ? 'Prerequisite topics need practice first.'
                    : 'Prerequisites satisfied.'}
                </span>
              )}
            </div>
          </div>
        )}

        {path && (
          <div className="path-sections">
            {path.topicsNeedingRevision.length > 0 && (
              <div className="path-section">
                <h3 className="section-title">Topics needing revision</h3>
                <div className="topic-card-list">
                  {path.topicsNeedingRevision.map((rec) => (
                    <div key={rec.topicId} className={`topic-card ${ACTION_VARIANTS[rec.action]}`}>
                      <div className="topic-card-info">
                        <strong>{rec.topicTitle}</strong>
                        <span className={`rec-badge rec-${rec.action}`}>{rec.action}</span>
                      </div>
                      <p className="topic-card-reason">{rec.reason}</p>
                      <button
                        type="button"
                        className="secondary-button compact-btn"
                        onClick={() => onStartTopic(rec.topicId)}
                        disabled={rec.prerequisiteStatus === 'needs_practice' && rec.dependsOnPrerequisites}
                      >
                        {ACTION_LABELS[rec.action]}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {path.topicsReadyToStudy.length > 0 && (
              <div className="path-section">
                <h3 className="section-title">Topics ready to study</h3>
                <div className="topic-card-list">
                  {path.topicsReadyToStudy.map((rec) => (
                    <div key={rec.topicId} className={`topic-card ${ACTION_VARIANTS[rec.action]}`}>
                      <div className="topic-card-info">
                        <strong>{rec.topicTitle}</strong>
                        <span className={`rec-badge rec-${rec.action}`}>{rec.action}</span>
                      </div>
                      <p className="topic-card-reason">{rec.reason}</p>
                      <button
                        type="button"
                        className="secondary-button compact-btn"
                        onClick={() => onStartTopic(rec.topicId)}
                      >
                        {ACTION_LABELS[rec.action]}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {path.topicsMastered.length > 0 && (
              <div className="path-section">
                <h3 className="section-title">Topics already mastered</h3>
                <div className="topic-card-list">
                  {path.topicsMastered.map((rec) => (
                    <div key={rec.topicId} className="topic-card mastered">
                      <div className="topic-card-info">
                        <strong>{rec.topicTitle}</strong>
                        <span className="rec-badge rec-mastered">Mastered</span>
                      </div>
                      <p className="topic-card-reason">{rec.reason}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {path.topicsNotAssessed.length > 0 && (
              <div className="path-section">
                <h3 className="section-title">Topics not yet assessed</h3>
                <div className="topic-card-list">
                  {path.topicsNotAssessed.map((rec) => (
                    <div key={rec.topicId} className="topic-card not-assessed">
                      <div className="topic-card-info">
                        <strong>{rec.topicTitle}</strong>
                        <span className="rec-badge rec-not-assessed">Not assessed</span>
                      </div>
                      <p className="topic-card-reason">{rec.reason}</p>
                      <button
                        type="button"
                        className="secondary-button compact-btn"
                        onClick={() => onStartTopic(rec.topicId)}
                      >
                        Start assessment
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {!path && topics.length > 0 && (
          <div className="empty-state">
            <p>No recommendations available yet. Complete the diagnostic to receive a personalized path.</p>
          </div>
        )}
      </div>
    </section>
  )
}
