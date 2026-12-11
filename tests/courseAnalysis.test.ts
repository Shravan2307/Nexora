import { describe, expect, it } from 'vitest'
import {
  addPlanTopic,
  analyzeCourseDocument,
  approveCoursePlan,
  createStudyPlan,
  movePlanTopic,
  removePlanTopic,
  renamePlanTopic,
  reopenCoursePlan,
} from '../src/domain/courseAnalysis'
import type { UploadedCourseDocument } from '../src/domain/courseUpload'

const makeDoc = (fileName: string, text: string): UploadedCourseDocument => ({
  fileName,
  extension: fileName.endsWith('.md') ? '.md' : '.txt',
  sizeBytes: text.length,
  text,
  lineCount: text.split('\n').length,
  wordCount: text.trim().split(/\s+/).filter(Boolean).length,
  characterCount: text.length,
  loadedAt: '2026-12-09T00:00:00.000Z',
})

describe('deterministic course analysis and study plan approval', () => {
  it('extracts markdown topics, subtopics, key terms, and line spans while ignoring code-fence comments', () => {
    const markdown = [
      '# Data Structures Notes',
      '',
      '## Arrays and Indexing',
      '**Contiguous memory** stores elements side by side.',
      '```python',
      '# This comment is not a heading',
      'arr = [10, 20]',
      '```',
      '### Static Size',
      'Fixed capacity requires resizing on overflow.',
      '',
      '## Linked Lists',
      'Node: stores value and pointer to the next element in contiguous memory or heap.',
      'Pointer traversal visits nodes sequentially.',
    ].join('\n')

    const analysis = analyzeCourseDocument(makeDoc('dsa.md', markdown), '2026-12-09T00:00:00.000Z')

    expect(analysis.extractionMode).toBe('markdown_headings')
    expect(analysis.topics).toHaveLength(2)
    expect(analysis.topics[0].title).toBe('Arrays and Indexing')
    expect(analysis.topics[0].subtopics).toEqual(['Static Size'])
    expect(analysis.topics[0].sourceSpan.startLine).toBe(3)
    expect(analysis.topics[0].sourceSpan.endLine).toBe(11)
    expect(analysis.topics[0].keyTerms).toContain('contiguous memory')

    expect(analysis.topics[1].title).toBe('Linked Lists')
    expect(analysis.topics[1].keyTerms).toContain('node')
    expect(analysis.limitations[0]).toContain('may miss implicit topics')
  })

  it('extracts structured plain-text sections from .txt notes', () => {
    const notes = [
      'Module 1: Process States',
      'Ready: waiting for CPU scheduling.',
      'Running: executing instructions on a core.',
      '',
      'Module 2: CPU Scheduling',
      'Scheduler selects a ready process using round-robin or FIFO.',
    ].join('\n')

    const analysis = analyzeCourseDocument(makeDoc('os-notes.txt', notes))

    expect(analysis.extractionMode).toBe('numbered_sections')
    expect(analysis.topics.map((topic) => topic.title)).toEqual([
      'Module 1: Process States',
      'Module 2: CPU Scheduling',
    ])
    expect(analysis.topics[1].relationships.some((rel) =>
      rel.kind === 'earlier_term_heuristic' && rel.label.includes('not a confirmed prerequisite'),
    )).toBe(true)
  })

  it('falls back to paragraph blocks and includes an explicit limitation when no headings exist', () => {
    const plain = [
      'Recursion solves a problem by reducing it to smaller subproblems with a base case.',
      '',
      'Dynamic programming caches overlapping subproblem results in a table.',
    ].join('\n')

    const analysis = analyzeCourseDocument(makeDoc('unheaded.txt', plain))

    expect(analysis.extractionMode).toBe('paragraph_blocks')
    expect(analysis.topics).toHaveLength(2)
    expect(analysis.limitations.some((note) => note.includes('No clear headings'))).toBe(true)
  })

  it('supports editing, reordering, adding, removing, and requiring approval of the study plan', () => {
    const doc = makeDoc('plan.md', [
      '## Stack Basics',
      '**LIFO** removes the top item.',
      '## Queue Basics',
      '**FIFO** removes the front item and contrasts with LIFO.',
    ].join('\n'))

    let plan = createStudyPlan(analyzeCourseDocument(doc))
    expect(plan.approved).toBe(false)
    expect(plan.topics.map((topic) => topic.order)).toEqual([1, 2])

    plan = renamePlanTopic(plan, plan.topics[0].id, 'Stack Fundamentals')
    expect(plan.topics[0].title).toBe('Stack Fundamentals')

    plan = movePlanTopic(plan, plan.topics[1].id, 'up')
    expect(plan.topics.map((topic) => topic.title)).toEqual(['Queue Basics', 'Stack Fundamentals'])
    expect(plan.topics.map((topic) => topic.order)).toEqual([1, 2])

    plan = addPlanTopic(plan, 'Deque Operations', ['deque'])
    expect(plan.topics).toHaveLength(3)
    expect(plan.topics[2].origin).toBe('learner_added')

    plan = approveCoursePlan(plan, '2026-12-09T01:00:00.000Z')
    expect(plan.approved).toBe(true)
    expect(plan.approvedAt).toBe('2026-12-09T01:00:00.000Z')

    plan = reopenCoursePlan(plan)
    expect(plan.approved).toBe(false)

    // Removing all topics prevents approval.
    for (const topic of [...plan.topics]) {
      plan = removePlanTopic(plan, topic.id)
    }
    expect(plan.topics).toHaveLength(0)
    expect(approveCoursePlan(plan).approved).toBe(false)
  })
})
