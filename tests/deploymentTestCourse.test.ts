import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { MAX_STUDY_PLAN_TOPICS as SHARED_MAX_STUDY_PLAN_TOPICS } from '../shared/topicLimits.mjs'
import {
  analyzeCourseTextDeterministic,
  validateGeminiCourseAnalysis,
} from '../server/courseAnalysisServer.mjs'
import { createProxyHandler } from '../server/aiProxy.mjs'
import {
  MAX_STUDY_PLAN_TOPICS,
  addPlanTopic,
  analyzeCourseDocument,
  approveCoursePlan,
  createStudyPlan,
} from '../src/domain/courseAnalysis'
import type { UploadedCourseDocument } from '../src/domain/courseUpload'

/**
 * Regression coverage for the production topic-count inconsistency where a
 * five-topic course was analyzed as 20+ topics (every "Example:",
 * "Check your understanding:", and numbered question became a topic) and
 * the study-plan save then rejected the outline for exceeding the maximum.
 *
 * No course file ships in the repo, so the deployment test course is
 * reconstructed here from the reported structure: five genuine labeled
 * topics, each followed by worked-example text, a check-your-understanding
 * block with numbered questions, and (for topic 1) key points.
 */

const deploymentTestCourse = (() => {
  const topic = (n: number, title: string, body: string, extra: string[]) => [
    `Topic ${n}: ${title}`,
    body,
    'Example:',
    'Worked example: push A, then push B, then pop.',
    'Check your understanding:',
    '1. What happens when the top item is popped?',
    '2. Why does the order matter here?',
    ...extra,
    '',
  ].join('\n')

  return [
    topic(1, 'Arrays and Indexed Access', 'An array stores elements in contiguous memory and supports constant-time indexed access.', [
      'Key points:',
      '- Contiguous storage enables random access.',
    ]),
    topic(2, 'Linked Lists', 'A linked list connects nodes with pointers so insertion updates references.', []),
    topic(3, 'Stacks and LIFO', 'A stack removes the most recently pushed item first.', []),
    topic(4, 'Queues and FIFO', 'A queue removes the oldest waiting item first.', []),
    topic(5, 'Trees and Traversal', 'A tree organizes nodes hierarchically from a root.', []),
  ].join('\n')
})()

const EXPECTED_TITLES = [
  'Topic 1: Arrays and Indexed Access',
  'Topic 2: Linked Lists',
  'Topic 3: Stacks and LIFO',
  'Topic 4: Queues and FIFO',
  'Topic 5: Trees and Traversal',
]

const makeDoc = (fileName: string, text: string): UploadedCourseDocument => ({
  fileName,
  extension: fileName.endsWith('.md') ? '.md' : '.txt',
  sizeBytes: text.length,
  text,
  lineCount: text.split('\n').length,
  wordCount: text.trim().split(/\s+/).filter(Boolean).length,
  characterCount: text.length,
  loadedAt: '2026-12-12T00:00:00.000Z',
})

const invokeProxy = async (
  handler: ReturnType<typeof createProxyHandler>,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) => {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []) as unknown as {
    method: string
    url: string
    headers: Record<string, string>
    socket: { remoteAddress: string }
    [Symbol.asyncIterator]: () => AsyncIterator<Buffer>
  }
  req.method = method
  req.url = url
  req.headers = headers
  req.socket = { remoteAddress: '127.0.0.1' }

  let statusCode = 200
  let rawResponse = ''
  const res = {
    writeHead: (code: number) => { statusCode = code },
    end: (chunk = '') => { rawResponse = chunk },
  }
  await handler(req, res)
  return { statusCode, json: JSON.parse(rawResponse || '{}') }
}

describe('five-topic deployment test course topic extraction', () => {
  it('frontend deterministic analyzer returns exactly the five genuine topics with source spans', () => {
    const analysis = analyzeCourseDocument(makeDoc('deployment-test-course.txt', deploymentTestCourse))

    expect(analysis.topics.map((topic) => topic.title)).toEqual(EXPECTED_TITLES)
    expect(analysis.topics.map((topic) => topic.sourceSpan.startLine)).toEqual([1, 11, 19, 27, 35])
    // Example/question lines belong to the surrounding genuine topic's span.
    expect(analysis.topics[0].sourceSpan.endLine).toBe(10)
    expect(analysis.topics[4].sourceSpan.endLine).toBe(deploymentTestCourse.split('\n').length)
    expect(analysis.topics[0].sourceSpan.excerpt).toContain('contiguous memory')
  })

  it('server deterministic analyzer returns exactly the five genuine topics', () => {
    const analysis = analyzeCourseTextDeterministic({
      fileName: 'deployment-test-course.txt',
      text: deploymentTestCourse,
    }) as unknown as {
      topics: { title: string; sourceSpan: { startLine: number; endLine: number } }[]
      limitations: string[]
    }

    expect(analysis.topics.map((topic) => topic.title)).toEqual(EXPECTED_TITLES)
    expect(analysis.topics.map((topic) => topic.sourceSpan.startLine)).toEqual([1, 11, 19, 27, 35])
  })

  it('markdown example/check headings are not separate topics either', () => {
    const markdown = [
      '# Deployment Test Course',
      '',
      '## Arrays and Indexed Access',
      'An array stores elements in contiguous memory.',
      '## Example',
      'Worked example text that belongs to arrays.',
      '## Check your understanding',
      '1. What is stored at index zero?',
      '## Stacks and LIFO',
      'A stack removes the newest item first.',
      '## Example',
      'Push A, then push B.',
      '## Queues and FIFO',
      'A queue removes the oldest item first.',
    ].join('\n')

    const analysis = analyzeCourseDocument(makeDoc('deployment-test-course.md', markdown))
    expect(analysis.topics.map((topic) => topic.title)).toEqual([
      'Arrays and Indexed Access',
      'Stacks and LIFO',
      'Queues and FIFO',
    ])
    // The second Example block is inside the Stacks span (lines 9-12; the
    // Queues heading is line 13).
    const stacks = analysis.topics[1]
    expect(stacks.sourceSpan.startLine).toBe(9)
    expect(stacks.sourceSpan.endLine).toBe(12)
  })

  it('backend analyze -> approve plan succeeds for the five-topic course (no more save rejection)', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const headers = { 'x-session-id': 'deployment-test-student' }

    const analyzed = await invokeProxy(handler, 'POST', '/api/course/analyze', {
      fileName: 'deployment-test-course.txt',
      extension: '.txt',
      sizeBytes: deploymentTestCourse.length,
      text: deploymentTestCourse,
    }, headers)
    expect(analyzed.statusCode).toBe(200)
    expect(analyzed.json.plan.topics).toHaveLength(5)

    const approved = await invokeProxy(handler, 'POST', '/api/course/plan', {
      plan: { ...analyzed.json.plan, approved: true },
    }, headers)
    expect(approved.statusCode).toBe(200)
    expect(approved.json.plan.approved).toBe(true)
    expect(approved.json.plan.topics).toHaveLength(5)
  })
})

describe('one consistent maximum topic limit', () => {
  const sixteenTopicMarkdown = Array.from({ length: 16 }, (_, i) => [
    `## Topic ${i + 1}`,
    `Body text for topic ${i + 1} with enough content to stand alone.`,
    '',
  ].join('\n')).join('\n')

  it('frontend and shared backend limits agree', () => {
    expect(MAX_STUDY_PLAN_TOPICS).toBe(15)
    expect(SHARED_MAX_STUDY_PLAN_TOPICS).toBe(MAX_STUDY_PLAN_TOPICS)
  })

  it('over-limit courses are kept whole (not silently truncated) with a clear limitation message', () => {
    const frontend = analyzeCourseDocument(makeDoc('many-topics.md', sixteenTopicMarkdown))
    expect(frontend.topics).toHaveLength(16)
    expect(frontend.limitations.some((note) =>
      note.includes('16') && note.includes('maximum of 15') && note.includes('nothing has been discarded'),
    )).toBe(true)

    const server = analyzeCourseTextDeterministic({ fileName: 'many-topics.md', text: sixteenTopicMarkdown }) as unknown as {
      topics: unknown[]
      limitations: string[]
    }
    expect(server.topics).toHaveLength(16)
    expect(server.limitations.some((note) => note.includes('maximum of 15'))).toBe(true)
  })

  it('save API rejects over-limit plans with the count and limit in the message', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const headers = { 'x-session-id': 'over-limit-student' }

    const analyzed = await invokeProxy(handler, 'POST', '/api/course/analyze', {
      fileName: 'deployment-test-course.txt',
      extension: '.txt',
      sizeBytes: deploymentTestCourse.length,
      text: deploymentTestCourse,
    }, headers)
    expect(analyzed.statusCode).toBe(200)

    const sixteenTopics = Array.from({ length: 16 }, (_, i) => ({
      id: `topic-${i + 1}`,
      order: i + 1,
      title: `Topic ${i + 1}`,
      subtopics: [],
      keyTerms: [],
      sourceSpan: { startLine: 1, endLine: 1, excerpt: 'x' },
      relationships: [],
      origin: 'extracted',
    }))
    const rejected = await invokeProxy(handler, 'POST', '/api/course/plan', {
      plan: { ...analyzed.json.plan, topics: sixteenTopics, approved: true },
    }, headers)
    expect(rejected.statusCode).toBe(400)
    expect(rejected.json.error).toBe('TOO_MANY_TOPICS')
    expect(rejected.json.message).toContain('at most 15 topics')
    expect(rejected.json.message).toContain('received 16')
  })

  it('approval and add-topic guards refuse to exceed the limit in the frontend domain', () => {
    const analysis = analyzeCourseDocument(makeDoc('many-topics.md', sixteenTopicMarkdown))
    const plan = createStudyPlan(analysis)
    expect(plan.topics).toHaveLength(16)
    expect(approveCoursePlan(plan).approved).toBe(false)

    const fifteenMarkdown = Array.from({ length: 15 }, (_, i) => `## Topic ${i + 1}\nBody ${i + 1}.\n`).join('\n')
    const plan15 = createStudyPlan(analyzeCourseDocument(makeDoc('fifteen.md', fifteenMarkdown)))
    expect(plan15.topics).toHaveLength(15)
    expect(addPlanTopic(plan15, 'One too many').topics).toHaveLength(15)
    expect(approveCoursePlan(plan15).approved).toBe(true)
  })

  it('live Gemini validation fails loudly instead of silently truncating over-limit topics', () => {
    const raw = {
      topics: Array.from({ length: 16 }, (_, i) => ({
        title: `Topic ${i + 1}`,
        subtopics: [],
        keyTerms: [],
        startLine: 1,
        endLine: 1,
        excerpt: 'x',
        prerequisiteHints: [],
      })),
    }
    const result = validateGeminiCourseAnalysis(raw, deploymentTestCourse, 'deployment-test-course.txt', 'gemini-test')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toContain('16 topics')
      expect(result.message).toContain('maximum of 15')
    }
  })
})
