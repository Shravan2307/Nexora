import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createProxyHandler } from '../server/aiProxy.mjs'
import { createCourseStore } from '../server/courseStore.mjs'

/**
 * Regression coverage for the Render Free deployment crash:
 * `EACCES: permission denied, mkdir '/var/data'` when saving an analyzed
 * course. On Render Free there is no persistent disk, so DATA_DIR and
 * COURSE_STORE_PATH are absent and the backend must run its in-memory
 * session store instead of attempting any filesystem writes.
 */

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
    writeHead: (code: number) => {
      statusCode = code
    },
    end: (chunk = '') => {
      rawResponse = chunk
    },
  }

  await handler(req, res)
  return { statusCode, json: JSON.parse(rawResponse || '{}') }
}

const courseText = [
  '# Data Structures',
  '',
  '## Stack Operations',
  'A stack stores items in last-in, first-out (LIFO) order.',
  'Push places an item on top; pop removes the top item.',
  '',
  '## Queue Operations',
  'A queue stores items in first-in, first-out (FIFO) order.',
  'Enqueue adds to the back; dequeue removes from the front.',
].join('\n')

describe('no-disk (in-memory) persistence mode — Render Free safety', () => {
  it('analyzes and approves a course with storePath explicitly empty (no filesystem writes)', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const sessionId = 'no-disk-student'
    const headers = { 'x-session-id': sessionId }

    const analyzed = await invokeProxy(handler, 'POST', '/api/course/analyze', {
      fileName: 'data-structures.md',
      extension: '.md',
      sizeBytes: courseText.length,
      text: courseText,
      lineCount: courseText.split('\n').length,
      wordCount: courseText.trim().split(/\s+/).filter(Boolean).length,
      characterCount: courseText.length,
    }, headers)
    expect(analyzed.statusCode).toBe(200)
    expect(analyzed.json.plan.topics.length).toBeGreaterThan(0)
    expect(analyzed.json.plan.approved).toBe(false)

    const approved = await invokeProxy(handler, 'POST', '/api/course/plan', {
      plan: { ...analyzed.json.plan, approved: true },
    }, headers)
    expect(approved.statusCode).toBe(200)
    expect(approved.json.plan.approved).toBe(true)

    // State is retained in memory for the life of the process.
    const state = await invokeProxy(handler, 'GET', '/api/course/state', undefined, headers)
    expect(state.statusCode).toBe(200)
    expect(state.json.course.fileName).toBe('data-structures.md')
    expect(state.json.plan.approved).toBe(true)
  })

  it('course store without a storePath saves nothing to disk and does not throw', () => {
    const store = createCourseStore({})
    const plan = {
      fileName: 'data-structures.md',
      topics: [],
      approved: false,
    } as never
    // Saving analyzed-course data is exactly where the EACCES crash occurred;
    // in-memory mode must complete without touching the filesystem.
    expect(() => store.setAnalyzedCourse('no-disk-student', {
      fileName: 'data-structures.md',
      extension: '.md',
      sizeBytes: courseText.length,
      text: courseText,
      lineCount: courseText.split('\n').length,
      wordCount: courseText.trim().split(/\s+/).filter(Boolean).length,
      characterCount: courseText.length,
      loadedAt: '2026-12-12T00:00:00.000Z',
    }, plan)).not.toThrow()
    expect(() => store.savePlan('no-disk-student', plan)).not.toThrow()
    const state = store.getSessionState('no-disk-student') as unknown as { course?: { fileName?: string } }
    expect(state.course?.fileName).toBe('data-structures.md')
  })
})
