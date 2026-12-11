import type { View } from '../domain/models'

type DiagnosticIntroductionProps = {
  courseFileName: string
  topicCount: number
  onStart: () => void
  error: string | null
}

export function DiagnosticIntroduction({
  courseFileName,
  topicCount,
  onStart,
  error,
}: DiagnosticIntroductionProps) {
  return (
    <section className="diagnostic-intro-section" aria-labelledby="diagnostic-intro-title">
      <div className="panel diagnostic-intro-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">05</span>
            <div>
              <p className="kicker diagnostic-intro-kicker">INITIAL KNOWLEDGE CHECK</p>
              <h2 id="diagnostic-intro-title">Diagnostic assessment before you start learning</h2>
            </div>
          </div>
          <span className="panel-caption">
            {topicCount} topic{topicCount === 1 ? '' : 's'} in "{courseFileName}"
          </span>
        </div>

        {error && (
          <div className="upload-error" role="alert">
            <strong>Unable to start diagnostic</strong>
            <p>{error}</p>
          </div>
        )}

        <div className="diagnostic-intro-body">
          <div className="diagnostic-intro-card">
            <h3>What this does</h3>
            <p>
              Before teaching you each topic, this short check finds out what you already know. You
              will answer one foundational question and one applied scenario question for every topic
              in your approved study plan.
            </p>
            <h3>Why it helps</h3>
            <p>
              Your results create a baseline knowledge profile. Nexora uses it to recommend which
              topics to study first, which to revisit, and where you can move ahead. Two students
              studying the same course can get different learning paths based on what they already know.
            </p>
            <h3>Important</h3>
            <ul className="diagnostic-notice-list">
              <li>
                <strong>This is not a graded examination.</strong> There is no passing score.
              </li>
              <li>
                Questions are shown before the lesson explanation. Do not expect to know the answers yet.
              </li>
              <li>
                Your answer and your reasoning are evaluated independently by the backend.
              </li>
              <li>
                Your original diagnostic results are preserved forever and never overwritten by later
                learning attempts.
              </li>
              <li>
                No lesson content is generated in the background. Topics are assessed one at a time.
              </li>
            </ul>
          </div>

          <div className="diagnostic-intro-stats">
            <div className="stat-card">
              <span className="stat-number">{topicCount}</span>
              <span className="stat-label">topics to assess</span>
            </div>
            <div className="stat-card">
              <span className="stat-number">{topicCount * 2}</span>
              <span className="stat-label">questions total (2 per topic)</span>
            </div>
            <div className="stat-card">
              <span className="stat-number">0</span>
              <span className="stat-label">minutes to start</span>
            </div>
          </div>

          <div className="diagnostic-intro-actions">
            <button type="button" className="primary-button" onClick={onStart} disabled={Boolean(error)}>
              Start diagnostic assessment <span>→</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
