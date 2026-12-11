import type { CourseProgressReport, KnowledgeProfile, PersonalizedPath } from '../api/topicStudyClient'
import type { CourseStudyPlan } from '../domain/courseAnalysis'
import type { UploadedCourseDocument } from '../domain/courseUpload'

type CourseDashboardPanelProps = {
  document: UploadedCourseDocument
  plan: CourseStudyPlan | null
  report: CourseProgressReport | null
  profile: KnowledgeProfile | null
  path: PersonalizedPath | null
  onResume: () => void
}

const STATUS_LABELS: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  needs_review: 'Needs review',
  mastered: 'Mastered',
}

export function CourseDashboardPanel({ document, plan, report, profile, path, onResume }: CourseDashboardPanelProps) {
  const approved = Boolean(plan?.approved)
  const assessedCount = profile?.topicsAssessed.length ?? 0
  const topicCount = plan?.topics.length ?? report?.totalTopics ?? 0
  const recommended = path?.recommendedNextTopic?.topicTitle
    ?? report?.topics.find((topic) => topic.masteryStatus !== 'mastered')?.title
    ?? null
  const nextAction = !plan
    ? 'Review the generated outline when analysis finishes.'
    : !approved
      ? 'Review and approve the learning plan below.'
      : recommended
        ? `Continue with ${recommended}.`
        : 'Review your completed course report.'

  return (
    <section className="course-dashboard-section" aria-labelledby="course-dashboard-title">
      <div className="panel course-dashboard-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">04</span>
            <div>
              <p className="kicker course-upload-kicker">MY COURSE DASHBOARD</p>
              <h2 id="course-dashboard-title">Continue your course learning</h2>
            </div>
          </div>
          <span className="panel-caption">{approved ? 'Approved plan' : 'Plan review pending'}</span>
        </div>

        <div className="course-dashboard-overview">
          <div>
            <strong>{document.fileName}</strong>
            <span>{document.lineCount} lines · {document.wordCount} words · UTF-8 {document.extension}</span>
          </div>
          <div>
            <strong>{topicCount} topics</strong>
            <span>{assessedCount} diagnostically assessed</span>
          </div>
          <div>
            <strong>{report?.masteredCount ?? 0} mastered</strong>
            <span>{report?.needsReviewCount ?? 0} need review</span>
          </div>
        </div>

        <div className="course-dashboard-next" role="status">
          <div>
            <span className="summary-label">NEXT RECOMMENDED ACTION</span>
            <strong>{nextAction}</strong>
          </div>
          {approved && <button type="button" className="primary-button compact-btn" onClick={onResume}>Resume learning <span>→</span></button>}
        </div>

        {report && report.topics.length > 0 && (
          <div className="course-dashboard-topics">
            <h3 className="profile-section-title">Learning plan progress</h3>
            <ul className="course-dashboard-topic-list">
              {report.topics.map((topic) => (
                <li key={topic.topicId}>
                  <span><strong>Step {topic.order}: {topic.title}</strong><small>{topic.checksPassed}/2 checks passed</small></span>
                  <span className={`course-progress-status ${topic.masteryStatus}`}>{STATUS_LABELS[topic.masteryStatus] ?? topic.masteryStatus}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
