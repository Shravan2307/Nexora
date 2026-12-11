import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { createProxyHandler } from '../server/aiProxy.mjs'
import { validateGeminiCourseAnalysis } from '../server/courseAnalysisServer.mjs'
import { buildCourseProgressReport, createCourseStore } from '../server/courseStore.mjs'
import {
  analyzeCourseViaApi,
  checkAiProxyHealth,
  clearCourseStateViaApi,
  evaluateTopicAnswerViaApi,
  fetchCourseStateViaApi,
  getOrCreateCourseSessionId,
  requestTopicStudyPackage,
  saveCoursePlanViaApi,
} from '../src/api/topicStudyClient'
import type { CourseStudyPlan } from '../src/domain/courseAnalysis'
import type { UploadedCourseDocument } from '../src/domain/courseUpload'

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
  return { statusCode, json: JSON.parse(rawResponse) }
}

const makeFetchAdapter = (handler: ReturnType<typeof createProxyHandler>) =>
  (async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {}
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k.toLowerCase()] = v
      }
    }
    const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const res = await invokeProxy(handler, init?.method || 'GET', String(url), parsedBody, headers)
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      json: async () => res.json,
      text: async () => JSON.stringify(res.json),
    } as unknown as Response
  }) as typeof fetch

describe('complete backend API, Gemini course analysis, persistence, and client flow', () => {
  const sampleText = [
    '# Data Structures',
    '',
    '## Stack Operations',
    'A stack stores items in last-in, first-out (LIFO) order so push places an item on top.',
    'Pop removes the most recently pushed item from the top of the stack.',
    '',
    '## Queue Operations',
    'A queue stores items in first-in, first-out (FIFO) order so enqueue adds to the back.',
    'Dequeue removes the oldest waiting item from the front of the queue.',
  ].join('\n')

  const sampleDoc: UploadedCourseDocument = {
    fileName: 'dsa.md',
    extension: '.md',
    sizeBytes: sampleText.length,
    text: sampleText,
    lineCount: sampleText.split('\n').length,
    wordCount: sampleText.trim().split(/\s+/).length,
    characterCount: sampleText.length,
    loadedAt: '2026-12-10T00:00:00.000Z',
  }

  it('completes upload -> analyze -> approve -> topic study -> evaluate -> disk reload in mock mode with 0 live calls', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-store-'))
    const storePath = path.join(tmpDir, 'courseStore.json')

    try {
      const handler1 = createProxyHandler({ provider: 'mock', storePath })
      const fetch1 = makeFetchAdapter(handler1)
      const sessionId = 'sess_persist_1'

      const health = await checkAiProxyHealth(fetch1, sessionId)
      expect(health.available).toBe(true)
      expect(health.mode).toBe('mock')

      const analyzed = await analyzeCourseViaApi(sampleDoc, { fetchImpl: fetch1, sessionId })
      expect(analyzed.ok).toBe(true)
      if (!analyzed.ok) return
      expect(analyzed.plan.approved).toBe(false)
      expect(analyzed.plan.mode).toBe('mock')
      expect(analyzed.plan.provider).toBe('mock')
      expect(analyzed.plan.model).toBe('deterministic-mock')
      expect(analyzed.plan.topics).toHaveLength(2)

      const approvedPlan: CourseStudyPlan = {
        ...analyzed.plan,
        approved: true,
        approvedAt: '2026-12-10T01:00:00.000Z',
      }
      const savedPlan = await saveCoursePlanViaApi(approvedPlan, { fetchImpl: fetch1, sessionId })
      expect(savedPlan.ok).toBe(true)

      const topic1 = approvedPlan.topics[0]
      const topicSliceText = sampleText.split('\n').slice(topic1.sourceSpan.startLine - 1, topic1.sourceSpan.endLine).join('\n')
      const studyRes = await requestTopicStudyPackage(
        {
          topicId: topic1.id,
          topicTitle: topic1.title,
          keyTerms: topic1.keyTerms,
          sourceText: topicSliceText,
          startLine: topic1.sourceSpan.startLine,
          endLine: topic1.sourceSpan.endLine,
          cacheKey: 'cache-topic-1',
        },
        { fetchImpl: fetch1, sessionId },
      )
      expect(studyRes.ok).toBe(true)
      if (!studyRes.ok) return
      expect(studyRes.cacheHit).toBe(false)

      // Evaluate Q1 wrong -> needs_review, then both correct, then Q2 both correct -> mastered.
      const q1 = studyRes.data.questions[0]
      const q2 = studyRes.data.questions[1]

      const badEval = await evaluateTopicAnswerViaApi(
        {
          topicId: topic1.id,
          questionId: q1.id,
          cacheKey: 'cache-topic-1',
          response: { selectedOptionId: q1.correctOptionId, selectedReasoningId: 'r2' },
        },
        { fetchImpl: fetch1, sessionId },
      )
      expect(badEval.ok).toBe(true)
      if (!badEval.ok) return
      expect(badEval.evaluation.outcome).toBe('answer_only')
      expect(badEval.topicProgress.masteryStatus).toBe('needs_review')
      expect(badEval.report.weakTopics.map((item) => item.topicId)).toContain(topic1.id)

      await evaluateTopicAnswerViaApi(
        {
          topicId: topic1.id,
          questionId: q1.id,
          cacheKey: 'cache-topic-1',
          response: { selectedOptionId: q1.correctOptionId, selectedReasoningId: q1.correctReasoningId },
        },
        { fetchImpl: fetch1, sessionId },
      )
      const passQ2 = await evaluateTopicAnswerViaApi(
        {
          topicId: topic1.id,
          questionId: q2.id,
          cacheKey: 'cache-topic-1',
          response: { selectedOptionId: q2.correctOptionId, selectedReasoningId: q2.correctReasoningId },
        },
        { fetchImpl: fetch1, sessionId },
      )
      expect(passQ2.ok).toBe(true)
      if (!passQ2.ok) return
      expect(passQ2.topicProgress.masteryStatus).toBe('mastered')
      expect(passQ2.topicProgress.weakSignals.length).toBeGreaterThan(0)
      expect(passQ2.report.weakTopics).toEqual([])
      expect(passQ2.report.masteredCount).toBe(1)
      expect(passQ2.report.overallRecommendation).toContain('Queue Operations')

      // Simulate backend restart & browser refresh: new handler reads persisted storePath.
      const handler2 = createProxyHandler({ provider: 'mock', storePath })
      const fetch2 = makeFetchAdapter(handler2)

      const restored = await fetchCourseStateViaApi(sessionId, fetch2)
      expect(restored.ok).toBe(true)
      if (!restored.ok) return
      expect(restored.state.course?.fileName).toBe('dsa.md')
      expect(restored.state.plan?.approved).toBe(true)
      expect(restored.state.topicPackages['cache-topic-1']).toBeDefined()
      expect(restored.state.report.masteredCount).toBe(1)

      // Revisiting cached topic returns cacheHit=true and does not consume session quota.
      const revisit = await requestTopicStudyPackage(
        {
          topicId: topic1.id,
          topicTitle: topic1.title,
          keyTerms: topic1.keyTerms,
          sourceText: topicSliceText,
          startLine: topic1.sourceSpan.startLine,
          endLine: topic1.sourceSpan.endLine,
          cacheKey: 'cache-topic-1',
        },
        { fetchImpl: fetch2, sessionId },
      )
      expect(revisit.ok).toBe(true)
      if (revisit.ok) {
        expect(revisit.cacheHit).toBe(true)
      }

      const cleared = await clearCourseStateViaApi(sessionId, fetch2)
      expect(cleared).toBe(true)
      const afterClear = await fetchCourseStateViaApi(sessionId, fetch2)
      expect(afterClear.ok).toBe(true)
      if (afterClear.ok) {
        expect(afterClear.state.course).toBeNull()
        expect(afterClear.state.plan).toBeNull()
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('calls Gemini course analysis with mocked fetch, validates line spans/excerpts, and never falls back to mock on failure', async () => {
    const geminiAnalysisPayload = {
      topics: [
        {
          title: 'Stack Operations',
          subtopics: ['Push', 'Pop'],
          keyTerms: ['stack', 'LIFO'],
          startLine: 3,
          endLine: 5,
          excerpt: 'A stack stores items in last-in, first-out (LIFO) order so push places an item on top.',
          prerequisiteHints: [],
        },
        {
          title: 'Queue Operations',
          subtopics: ['Enqueue', 'Dequeue'],
          keyTerms: ['queue', 'FIFO'],
          startLine: 7,
          endLine: 9,
          excerpt: 'A queue stores items in first-in, first-out (FIFO) order so enqueue adds to the back.',
          prerequisiteHints: [
            { targetTitle: 'Stack Operations', reason: 'Contrasts LIFO with FIFO ordering.' },
          ],
        },
      ],
    }

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(geminiAnalysisPayload) }] } }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 120, totalTokenCount: 270 },
        }),
    })

    const handler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'dummy-gemini-key',
      geminiModel: 'gemini-3.5-flash-lite',
      fetchImpl: mockFetch as unknown as typeof fetch,
    })

    const res = await invokeProxy(handler, 'POST', '/api/course/analyze', {
      fileName: 'dsa.md',
      extension: '.md',
      sizeBytes: sampleText.length,
      text: sampleText,
    })
    expect(res.statusCode).toBe(200)
    expect(res.json.analysis.mode).toBe('live')
    expect(res.json.analysis.provider).toBe('gemini')
    expect(res.json.plan.mode).toBe('live')
    expect(res.json.plan.provider).toBe('gemini')
    expect(res.json.plan.model).toBe('gemini-3.5-flash-lite')
    expect(res.json.plan.topics).toHaveLength(2)
    expect(res.json.usage.totalTokenCount).toBe(270)

    const persistedState = await invokeProxy(handler, 'GET', '/api/course/state')
    expect(persistedState.statusCode).toBe(200)
    expect(persistedState.json.plan.mode).toBe('live')
    expect(persistedState.json.plan.provider).toBe('gemini')
    expect(persistedState.json.plan.model).toBe('gemini-3.5-flash-lite')

    // Ungrounded excerpt from Gemini must return 502, NOT silent mock fallback.
    const badFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      topics: [
                        {
                          ...geminiAnalysisPayload.topics[0],
                          excerpt: 'Completely hallucinated line not in uploaded notes.',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
    })
    const badHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'dummy-gemini-key',
      fetchImpl: badFetch as unknown as typeof fetch,
    })
    const badRes = await invokeProxy(badHandler, 'POST', '/api/course/analyze', {
      fileName: 'dsa.md',
      extension: '.md',
      sizeBytes: sampleText.length,
      text: sampleText,
    })
    expect(badRes.statusCode).toBe(502)
    expect(badRes.json.error).toBe('INVALID_PROVIDER_RESPONSE')
  })

  it('enforces global server budget across rotating session IDs and validates course inputs', async () => {
    const handler = createProxyHandler({
      provider: 'mock',
      maxSessionCalls: 10,
      maxGlobalCalls: 2,
    })

    const badExt = await invokeProxy(handler, 'POST', '/api/course/analyze', {
      fileName: 'notes.pdf',
      extension: '.pdf',
      text: 'hello',
    })
    expect(badExt.statusCode).toBe(400)
    expect(badExt.json.error).toBe('UNSUPPORTED_TYPE')

    const call1 = await invokeProxy(
      handler,
      'POST',
      '/api/course/analyze',
      { fileName: 'a.txt', extension: '.txt', text: sampleText },
      { 'x-session-id': 'session-alpha' },
    )
    expect(call1.statusCode).toBe(200)

    const call2 = await invokeProxy(
      handler,
      'POST',
      '/api/course/analyze',
      { fileName: 'b.txt', extension: '.txt', text: sampleText },
      { 'x-session-id': 'session-beta' },
    )
    expect(call2.statusCode).toBe(200)

    const call3 = await invokeProxy(
      handler,
      'POST',
      '/api/course/analyze',
      { fileName: 'c.txt', extension: '.txt', text: sampleText },
      { 'x-session-id': 'session-gamma' },
    )
    expect(call3.statusCode).toBe(429)
    expect(call3.json.error).toBe('GLOBAL_LIMIT_REACHED')
  })

  it('treats non-JSON HTTP 500 Vite proxy errors as UNAVAILABLE and recovers corrupt store files safely', async () => {
    const viteDownFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new SyntaxError('Unexpected token')
      },
    })

    const health = await checkAiProxyHealth(viteDownFetch as unknown as typeof fetch)
    expect(health.available).toBe(false)
    expect(health.reachable).toBe(false)
    expect(health.reason).toContain('not running')

    const analyzeDown = await analyzeCourseViaApi(sampleDoc, { fetchImpl: viteDownFetch as unknown as typeof fetch })
    expect(analyzeDown.ok).toBe(false)
    if (!analyzeDown.ok) {
      expect(analyzeDown.code).toBe('UNAVAILABLE')
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-corrupt-'))
    const corruptPath = path.join(tmpDir, 'courseStore.json')
    fs.writeFileSync(corruptPath, '{corrupt-json', 'utf8')
    try {
      const store = createCourseStore({ storePath: corruptPath })
      expect(store.getSessionState('any').course).toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    const memStorage = (() => {
      const map = new Map<string, string>()
      return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v)
        },
      }
    })()
    const id1 = getOrCreateCourseSessionId(memStorage)
    const id2 = getOrCreateCourseSessionId(memStorage)
    expect(id1).toBe(id2)
  })

  it('excludes mastered topics with historical weakSignals from weakTopics while retaining needs_review topics', () => {
    const report = buildCourseProgressReport({
      plan: {
        approved: true,
        topics: [
          { id: 't1', order: 1, title: 'Stacks' },
          { id: 't2', order: 2, title: 'Queues' },
        ],
      },
      topicProgress: {
        t1: {
          topicId: 't1',
          masteryStatus: 'mastered',
          weakSignals: ['Historical retry signal'],
          questionResults: {
            q1: { outcome: 'both_correct' },
            q2: { outcome: 'both_correct' },
          },
          recommendedNextStep: 'Topic mastered.',
        },
        t2: {
          topicId: 't2',
          masteryStatus: 'needs_review',
          weakSignals: ['Needs review around FIFO'],
          questionResults: {
            q1: { outcome: 'incorrect' },
          },
          recommendedNextStep: 'Retry check.',
        },
      },
    }) as {
      masteredCount: number
      needsReviewCount: number
      weakTopics: { topicId: string; title: string; signals: string[] }[]
    }

    expect(report.masteredCount).toBe(1)
    expect(report.needsReviewCount).toBe(1)
    expect(report.weakTopics).toEqual([
      {
        topicId: 't2',
        title: 'Queues',
        signals: ['Needs review around FIFO'],
      },
    ])
  })

  it('validates course-analysis excerpts with shared Markdown-aware normalization while enforcing strict grounding and line ranges', () => {
    const markdownCourse = [
      '# Data Structures',
      '### Core Operations',
      'An **array** stores elements in __contiguous__ memory with `O(1)` index lookup.',
      'Stacks enforce LIFO order using push and pop.',
      '### Queue Overview',
      'A **queue** uses `enqueue` at the rear and `dequeue` at the front in FIFO order.',
    ].join('\n')

    const makeTopic = (overrides: Record<string, unknown> = {}) => ({
      title: 'Arrays',
      summary: 'Contiguous indexed storage.',
      subtopics: ['Indexed lookup'],
      keyConcepts: ['array', 'O(1)'],
      startLine: 2,
      endLine: 3,
      excerpt: 'An **array** stores elements in __contiguous__ memory with `O(1)` index lookup.',
      ...overrides,
    })

    // 1. Bold Markdown (** / __) stripped -> pass
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              excerpt: 'An array stores elements in contiguous memory with `O(1)` index lookup.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(true)

    // 2. Inline code delimiters stripped -> pass
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              title: 'Queues',
              startLine: 5,
              endLine: 6,
              excerpt: 'A queue uses enqueue at the rear and dequeue at the front in FIFO order.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(true)

    // 3. Heading prefix omitted -> pass
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              excerpt: 'Core Operations',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(true)

    // 4. Whitespace differences -> pass
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              excerpt: 'An   array   stores\nelements   in contiguous memory with O(1) index lookup.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(true)

    // 5. Case differences -> pass
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              excerpt: 'an ARRAY stores ELEMENTS in CONTIGUOUS memory with o(1) index lookup.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(true)

    // 6. Fabricated words -> reject
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              excerpt: 'An array stores elements in scattered heap memory with O(1) index lookup.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ),
    ).toEqual({
      ok: false,
      message: 'AI course analysis excerpt for "Arrays" could not be verified in the declared source lines.',
    })

    // 7. Changed technical values -> reject
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              excerpt: 'An array stores elements in contiguous memory with O(n) index lookup.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ),
    ).toEqual({
      ok: false,
      message: 'AI course analysis excerpt for "Arrays" could not be verified in the declared source lines.',
    })

    // 8. Incorrect line ranges (out of bounds and inverted) -> reject
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [makeTopic({ startLine: 2, endLine: 99 })],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(false)
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [makeTopic({ startLine: 4, endLine: 2 })],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(false)

    // 9. Excerpt from another topic's section outside declared startLine..endLine slice -> reject
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              title: 'Arrays',
              startLine: 2,
              endLine: 3,
              excerpt: 'A queue uses enqueue at the rear and dequeue at the front in FIFO order.',
            }),
          ],
          relationships: [],
        },
        markdownCourse,
        'ds.md',
        'gemini-3.5-flash-lite',
      ),
    ).toEqual({
      ok: false,
      message: 'AI course analysis excerpt for "Arrays" could not be verified in the declared source lines.',
    })

    // 10. Existing plain-text course excerpts -> pass
    const plainCourse = [
      'Topic 1: Stacks',
      'A stack follows LIFO ordering with push and pop operations.',
    ].join('\n')
    expect(
      validateGeminiCourseAnalysis(
        {
          topics: [
            makeTopic({
              title: 'Stacks',
              startLine: 1,
              endLine: 2,
              excerpt: 'A stack follows LIFO ordering with push and pop operations.',
            }),
          ],
          relationships: [],
        },
        plainCourse,
        'notes.txt',
        'gemini-3.5-flash-lite',
      ).ok,
    ).toBe(true)
  })
})
