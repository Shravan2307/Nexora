import { useState, type FormEvent } from 'react'
import { MAX_STUDY_PLAN_TOPICS, type CourseExtractionMode, type CourseStudyPlan, type CourseTopic } from '../domain/courseAnalysis'

type CourseOutlinePanelProps = {
  plan: CourseStudyPlan
  isSaving?: boolean
  saveError?: string | null
  onRenameTopic: (topicId: string, nextTitle: string) => void
  onMoveTopic: (topicId: string, direction: 'up' | 'down') => void
  onRemoveTopic: (topicId: string) => void
  onAddTopic: (title: string) => void
  onApprovePlan: () => void
  onReopenPlan: () => void
}

const MODE_LABELS: Record<CourseExtractionMode, string> = {
  markdown_headings: 'Markdown headings (Mock)',
  numbered_sections: 'Structured headers (Mock)',
  paragraph_blocks: 'Paragraph-block fallback (Mock)',
  ai_gemini: 'Live Gemini outline',
}

export function CourseOutlinePanel({
  plan,
  isSaving = false,
  saveError = null,
  onRenameTopic,
  onMoveTopic,
  onRemoveTopic,
  onAddTopic,
  onApprovePlan,
  onReopenPlan,
}: CourseOutlinePanelProps) {
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [newTopicTitle, setNewTopicTitle] = useState('')

  const startEdit = (topic: CourseTopic) => {
    setEditingTopicId(topic.id)
    setDraftTitle(topic.title)
  }

  const commitEdit = (topicId: string) => {
    if (draftTitle.trim()) {
      onRenameTopic(topicId, draftTitle)
    }
    setEditingTopicId(null)
    setDraftTitle('')
  }

  const handleAddTopic = (event: FormEvent) => {
    event.preventDefault()
    if (!newTopicTitle.trim()) return
    onAddTopic(newTopicTitle)
    setNewTopicTitle('')
  }

  const isLiveOutline = plan.mode === 'live'
  const exceedsTopicLimit = plan.topics.length > MAX_STUDY_PLAN_TOPICS
  const atTopicLimit = plan.topics.length >= MAX_STUDY_PLAN_TOPICS

  return (
    <section className="course-outline-section" aria-labelledby="course-outline-title">
      <div className="panel course-outline-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">04</span>
            <div>
              <p className="kicker course-upload-kicker">
                {isLiveOutline
                  ? `LEARN FROM MY COURSE · LIVE GEMINI (${(plan.model ?? 'gemini').toUpperCase()})`
                  : 'LEARN FROM MY COURSE · MOCK DETERMINISTIC OUTLINE (NOT LIVE AI)'}
              </p>
              <h2 id="course-outline-title">Review and approve your study plan</h2>
            </div>
          </div>
          <span className="panel-caption">
            {MODE_LABELS[plan.extractionMode]} · {plan.topics.length} topic{plan.topics.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="outline-limitations" role="note">
          <strong>{isLiveOutline ? 'AI-generated outline notice' : 'Deterministic extraction limits'}</strong>
          <ul>
            {plan.limitations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        {exceedsTopicLimit && (
          <div className="upload-error" role="alert" id="outline-topic-limit-warning">
            <strong>Too many topics to save</strong>
            <p>
              This outline has {plan.topics.length} topics; a study plan may contain at most {MAX_STUDY_PLAN_TOPICS}.
              Remove or merge topics below before approving. Edits are kept locally and save automatically
              once the count is within the limit — no topics have been discarded.
            </p>
          </div>
        )}

        {saveError && (
          <div className="upload-error" role="alert">
            <strong>Could not save outline change</strong>
            <p>{saveError}</p>
          </div>
        )}

        {plan.topics.length === 0 ? (
          <div className="empty-state" role="status">
            No topics remain in this study plan. Add a topic below before approving.
          </div>
        ) : (
          <ol className="outline-topic-list">
            {plan.topics.map((topic, index) => {
              const isEditing = editingTopicId === topic.id
              return (
                <li className="outline-topic-card" key={topic.id}>
                  <div className="outline-topic-header">
                    <span className="outline-topic-step">STEP {String(topic.order).padStart(2, '0')}</span>
                    <span className="outline-topic-source">
                      {topic.origin === 'learner_added'
                        ? 'Added by learner'
                        : `Lines ${topic.sourceSpan.startLine}–${topic.sourceSpan.endLine}`}
                    </span>
                  </div>

                  {isEditing ? (
                    <div className="outline-edit-row">
                      <label className="sr-label" htmlFor={`edit-topic-${topic.id}`}>
                        Topic title
                      </label>
                      <input
                        id={`edit-topic-${topic.id}`}
                        className="outline-text-input"
                        type="text"
                        value={draftTitle}
                        onChange={(event) => setDraftTitle(event.target.value)}
                      />
                      <button type="button" className="primary-button compact-btn" onClick={() => commitEdit(topic.id)}>
                        Save
                      </button>
                      <button
                        type="button"
                        className="secondary-button compact-btn"
                        onClick={() => setEditingTopicId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <h3>{topic.title}</h3>
                  )}

                  <p className="outline-excerpt">{topic.sourceSpan.excerpt}</p>

                  {topic.subtopics.length > 0 && (
                    <div className="outline-meta-row">
                      <span className="outline-meta-label">Subtopics:</span>
                      <span>{topic.subtopics.join(' · ')}</span>
                    </div>
                  )}

                  {topic.keyTerms.length > 0 && (
                    <div className="outline-term-list" aria-label={`Key terms for ${topic.title}`}>
                      {topic.keyTerms.map((term) => (
                        <span className="outline-term-chip" key={term}>
                          {term}
                        </span>
                      ))}
                    </div>
                  )}

                  {topic.relationships.length > 0 && (
                    <ul className="outline-relationships">
                      {topic.relationships.map((rel) => (
                        <li key={`${topic.id}-${rel.targetTopicId}`}>{rel.label}</li>
                      ))}
                    </ul>
                  )}

                  <div className="outline-topic-actions">
                    <button
                      type="button"
                      className="secondary-button compact-btn"
                      onClick={() => startEdit(topic)}
                      disabled={plan.approved || isSaving}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="secondary-button compact-btn"
                      onClick={() => onMoveTopic(topic.id, 'up')}
                      disabled={plan.approved || isSaving || index === 0}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      className="secondary-button compact-btn"
                      onClick={() => onMoveTopic(topic.id, 'down')}
                      disabled={plan.approved || isSaving || index === plan.topics.length - 1}
                    >
                      Move down
                    </button>
                    <button
                      type="button"
                      className="text-button danger"
                      onClick={() => onRemoveTopic(topic.id)}
                      disabled={plan.approved || isSaving}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}

        {!plan.approved && (
          <form className="outline-add-form" onSubmit={handleAddTopic}>
            <label className="file-input-label" htmlFor="add-topic-input">
              Add missing topic
            </label>
            <input
              id="add-topic-input"
              className="outline-text-input"
              type="text"
              placeholder="e.g. Recursion base cases"
              value={newTopicTitle}
              onChange={(event) => setNewTopicTitle(event.target.value)}
            />
            <button type="submit" className="secondary-button compact-btn" disabled={!newTopicTitle.trim() || isSaving || atTopicLimit}>
              Add topic
            </button>
            {atTopicLimit && (
              <span role="status" style={{ fontSize: 13, color: 'var(--muted)' }}>
                Topic limit ({MAX_STUDY_PLAN_TOPICS}) reached — remove a topic before adding another.
              </span>
            )}
          </form>
        )}

        <div className="outline-approval-bar">
          {plan.approved ? (
            <>
              <div className="outline-approved-status" role="status">
                <strong>Study plan approved &amp; saved</strong>
                <span>
                  {plan.topics.length} topic{plan.topics.length === 1 ? '' : 's'} locked and persisted on the backend. Study one approved topic below.
                </span>
              </div>
              <button type="button" className="secondary-button" onClick={onReopenPlan} disabled={isSaving}>
                Reopen plan to edit
              </button>
            </>
          ) : (
            <>
              <p className="outline-pending-note">
                Review the proposed topics and order, edit if needed, then approve before generating topic explanations and checks.
              </p>
              <button
                type="button"
                className="primary-button"
                disabled={plan.topics.length === 0 || exceedsTopicLimit || isSaving}
                aria-describedby={exceedsTopicLimit ? 'outline-topic-limit-warning' : undefined}
                onClick={onApprovePlan}
              >
                {isSaving ? 'Saving plan…' : 'Approve learning path'} <span>→</span>
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
