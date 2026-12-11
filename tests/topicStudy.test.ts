import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import {
  buildMockTopicPackage,
  createProxyHandler,
  DEFAULT_PROXY_CONFIG,
  parseEnvContent,
  validateServerTopicPayload,
  VERIFIED_GEMINI_MODEL,
} from '../server/aiProxy.mjs'
import { checkAiProxyHealth, requestTopicStudyPackage } from '../src/api/topicStudyClient'
import { analyzeCourseDocument, addPlanTopic, createStudyPlan } from '../src/domain/courseAnalysis'
import type { UploadedCourseDocument } from '../src/domain/courseUpload'
import {
  buildTopicCacheKey,
  evaluateTopicQuestion,
  extractTopicSourceSlice,
  validateTopicStudyPackage,
} from '../src/domain/topicStudy'

const makeDoc = (text: string, fileName = 'notes.md'): UploadedCourseDocument => ({
  fileName,
  extension: '.md',
  sizeBytes: text.length,
  text,
  lineCount: text.split('\n').length,
  wordCount: text.trim().split(/\s+/).filter(Boolean).length,
  characterCount: text.length,
  loadedAt: '2026-12-09T00:00:00.000Z',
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
    [Symbol.asyncIterator]: () => AsyncIterator<Buffer>
  }
  req.method = method
  req.url = url
  req.headers = headers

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

describe('topic study slicing, grounding validation, mocked proxy, and evaluation', () => {
  const sampleMarkdown = [
    '# Course Notes',
    '',
    '## Stack Operations',
    'A stack stores elements in last-in, first-out (LIFO) order so the newest item is on top.',
    'Push places an item onto the top, while pop removes and returns the current top item.',
    '',
    '## Too Brief',
    'Short note.',
  ].join('\n')

  it('extracts grounded topic slices, enforces maxChars, and flags thin or unmatched topics', () => {
    const doc = makeDoc(sampleMarkdown)
    const plan = createStudyPlan(analyzeCourseDocument(doc))

    const stackSlice = extractTopicSourceSlice(doc, plan.topics[0])
    expect(stackSlice.sufficient).toBe(true)
    expect(stackSlice.truncated).toBe(false)
    expect(stackSlice.sourceText).toContain('last-in, first-out')

    const truncatedSlice = extractTopicSourceSlice(doc, plan.topics[0], 70)
    expect(truncatedSlice.truncated).toBe(true)
    expect(truncatedSlice.sourceText.length).toBeLessThanOrEqual(70)

    const thinSlice = extractTopicSourceSlice(doc, plan.topics[1])
    expect(thinSlice.sufficient).toBe(false)
    expect(thinSlice.insufficiencyReason).toContain('too brief')

    const withUnmatched = addPlanTopic(plan, 'Quantum Cryptography', ['qubit'])
    const unmatchedSlice = extractTopicSourceSlice(doc, withUnmatched.topics[2])
    expect(unmatchedSlice.sufficient).toBe(false)
    expect(unmatchedSlice.insufficiencyReason).toContain('No matching text')
  })

  it('runs mocked proxy within input and session limits and passes grounding validation', async () => {
    const doc = makeDoc(sampleMarkdown)
    const topic = analyzeCourseDocument(doc).topics[0]
    const slice = extractTopicSourceSlice(doc, topic)
    const cacheKey = buildTopicCacheKey(doc.fileName, topic, slice)
    const handler = createProxyHandler({ maxInputChars: 500, maxSessionCalls: 2 })

    const health = await invokeProxy(handler, 'GET', '/api/health', undefined, { 'x-session-id': 's1' })
    expect(health.statusCode).toBe(200)
    expect(health.json.mode).toBe('mock')
    expect(health.json.liveProviderConnected).toBe(false)
    expect(health.json.remainingCalls).toBe(2)

    const first = await invokeProxy(
      handler,
      'POST',
      '/api/ai/topic-study',
      {
        topicId: topic.id,
        topicTitle: topic.title,
        keyTerms: topic.keyTerms,
        sourceText: slice.sourceText,
        startLine: slice.startLine,
        endLine: slice.endLine,
      },
      { 'x-session-id': 's1' },
    )
    expect(first.statusCode).toBe(200)
    expect(first.json.remainingCalls).toBe(1)

    const validated = validateTopicStudyPackage(first.json, slice.sourceText, cacheKey)
    expect(validated.ok).toBe(true)
    if (validated.ok) {
      expect(validated.value.questions).toHaveLength(2)
      expect(validated.value.cacheKey).toBe(cacheKey)
    }

    const oversized = await invokeProxy(
      handler,
      'POST',
      '/api/ai/topic-study',
      {
        topicId: topic.id,
        topicTitle: topic.title,
        sourceText: 'x'.repeat(501),
      },
      { 'x-session-id': 's1' },
    )
    expect(oversized.statusCode).toBe(400)
    expect(oversized.json.error).toBe('SOURCE_TOO_LARGE')

    // Second valid call consumes the remaining call (2 of 2).
    const second = await invokeProxy(
      handler,
      'POST',
      '/api/ai/topic-study',
      {
        topicId: topic.id,
        topicTitle: topic.title,
        sourceText: slice.sourceText,
        startLine: slice.startLine,
        endLine: slice.endLine,
      },
      { 'x-session-id': 's1' },
    )
    expect(second.statusCode).toBe(200)

    // Third call hits session limit.
    const blocked = await invokeProxy(
      handler,
      'POST',
      '/api/ai/topic-study',
      {
        topicId: topic.id,
        topicTitle: topic.title,
        sourceText: slice.sourceText,
      },
      { 'x-session-id': 's1' },
    )
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json.error).toBe('SESSION_LIMIT_REACHED')
  })

  it('rejects ungrounded citations or wrong question counts before display', async () => {
    const doc = makeDoc(sampleMarkdown)
    const topic = analyzeCourseDocument(doc).topics[0]
    const slice = extractTopicSourceSlice(doc, topic)
    const cacheKey = buildTopicCacheKey(doc.fileName, topic, slice)
    const handler = createProxyHandler()

    const response = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
      startLine: slice.startLine,
      endLine: slice.endLine,
    })

    const badCitation = {
      ...response.json,
      questions: [
        { ...response.json.questions[0], sourceQuote: 'This quote does not exist anywhere in the notes.' },
        response.json.questions[1],
      ],
    }
    expect(validateTopicStudyPackage(badCitation, slice.sourceText, cacheKey).ok).toBe(false)

    const wrongCount = {
      ...response.json,
      questions: [response.json.questions[0]],
    }
    expect(validateTopicStudyPackage(wrongCount, slice.sourceText, cacheKey).ok).toBe(false)
  })

  it('evaluates answers and reasoning deterministically for advance vs retry feedback', async () => {
    const doc = makeDoc(sampleMarkdown)
    const topic = analyzeCourseDocument(doc).topics[0]
    const slice = extractTopicSourceSlice(doc, topic)
    const cacheKey = buildTopicCacheKey(doc.fileName, topic, slice)
    const handler = createProxyHandler()

    const response = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
      startLine: slice.startLine,
      endLine: slice.endLine,
    })
    const validated = validateTopicStudyPackage(response.json, slice.sourceText, cacheKey)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return

    const q1 = validated.value.questions[0]

    const bothRight = evaluateTopicQuestion(q1, {
      selectedOptionId: q1.correctOptionId,
      selectedReasoningId: q1.correctReasoningId,
    })
    expect(bothRight.outcome).toBe('both_correct')
    expect(bothRight.canAdvance).toBe(true)

    const shakyReasoning = evaluateTopicQuestion(q1, {
      selectedOptionId: q1.correctOptionId,
      selectedReasoningId: 'r2',
    })
    expect(shakyReasoning.outcome).toBe('answer_only')
    expect(shakyReasoning.canAdvance).toBe(false)
    expect(shakyReasoning.headline).toContain('shaky reasoning')

    const wrongAnswer = evaluateTopicQuestion(q1, {
      selectedOptionId: 'b',
      selectedReasoningId: 'r2',
    })
    expect(wrongAnswer.outcome).toBe('incorrect')
    expect(wrongAnswer.canAdvance).toBe(false)
    expect(wrongAnswer.sourceQuote).toBe(q1.sourceQuote)
  })

  it('reports unavailable and timeout states cleanly via the typed client without crashing', async () => {
    const offlineFetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))
    const health = await checkAiProxyHealth(offlineFetch as unknown as typeof fetch)
    expect(health.available).toBe(false)
    expect(health.reason).toContain('not running')

    const unavailableResult = await requestTopicStudyPackage(
      {
        topicId: 'stack-1',
        topicTitle: 'Stack Operations',
        keyTerms: ['stack'],
        sourceText: 'A stack is LIFO.',
        startLine: 1,
        endLine: 2,
        cacheKey: 'k1',
      },
      { fetchImpl: offlineFetch as unknown as typeof fetch },
    )
    expect(unavailableResult.ok).toBe(false)
    if (!unavailableResult.ok) {
      expect(unavailableResult.code).toBe('UNAVAILABLE')
    }

    const abortError = new DOMException('Aborted', 'AbortError')
    const timeoutFetch = vi.fn().mockRejectedValue(abortError)
    const timeoutResult = await requestTopicStudyPackage(
      {
        topicId: 'stack-1',
        topicTitle: 'Stack Operations',
        keyTerms: ['stack'],
        sourceText: 'A stack is LIFO.',
        startLine: 1,
        endLine: 2,
        cacheKey: 'k1',
      },
      { fetchImpl: timeoutFetch as unknown as typeof fetch, timeoutMs: 25 },
    )
    expect(timeoutResult.ok).toBe(false)
    if (!timeoutResult.ok) {
      expect(timeoutResult.code).toBe('TIMEOUT')
    }
  })

  it('defaults to mock mode, strips VITE_ vars from server env parsing, and fails closed without a Gemini key', async () => {
    expect(DEFAULT_PROXY_CONFIG.provider).toBe('mock')
    expect(VERIFIED_GEMINI_MODEL).toBe('gemini-3.5-flash-lite')

    const parsedEnv = parseEnvContent([
      '# comment',
      'AI_PROVIDER=gemini',
      'GEMINI_API_KEY="dummy-local-key"',
      'VITE_SECRET=should-be-ignored',
    ].join('\n'))
    expect(parsedEnv).toEqual({
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'dummy-local-key',
    })

    const neverCalledFetch = vi.fn()
    const handler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: '',
      fetchImpl: neverCalledFetch as unknown as typeof fetch,
    })

    const health = await invokeProxy(handler, 'GET', '/api/health')
    expect(health.statusCode).toBe(200)
    expect(health.json.aiAvailable).toBe(false)
    expect(health.json.liveProviderConnected).toBe(false)

    const blocked = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
      topicId: 'stack-1',
      topicTitle: 'Stack Operations',
      sourceText: 'A stack stores elements in LIFO order.',
    })
    expect(blocked.statusCode).toBe(503)
    expect(blocked.json.error).toBe('PROVIDER_NOT_CONFIGURED')
    expect(neverCalledFetch).not.toHaveBeenCalled()
  })

  it('calls Gemini adapter with mocked fetch, strict schema, server-only key header, and validates grounded output', async () => {
    const doc = makeDoc(sampleMarkdown)
    const topic = analyzeCourseDocument(doc).topics[0]
    const slice = extractTopicSourceSlice(doc, topic)
    const cacheKey = buildTopicCacheKey(doc.fileName, topic, slice)
    const validInner = buildMockTopicPackage({
      topicId: topic.id,
      topicTitle: topic.title,
      keyTerms: topic.keyTerms,
      sourceText: slice.sourceText,
      startLine: slice.startLine,
      endLine: slice.endLine,
    })

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(validInner) }],
              },
            },
          ],
        }),
    })

    const handler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'test-only-dummy-key',
      geminiModel: 'gemini-3.5-flash-lite',
      fetchImpl: mockFetch as unknown as typeof fetch,
    })

    const res = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      keyTerms: topic.keyTerms,
      sourceText: slice.sourceText,
      startLine: slice.startLine,
      endLine: slice.endLine,
    })

    expect(res.statusCode).toBe(200)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    const [calledUrl, calledInit] = mockFetch.mock.calls[0]
    expect(calledUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(calledUrl).not.toContain('test-only-dummy-key')
    expect(calledInit.headers['x-goog-api-key']).toBe('test-only-dummy-key')

    const sentBody = JSON.parse(calledInit.body)
    expect(sentBody.generationConfig.responseMimeType).toBe('application/json')
    expect(sentBody.generationConfig.maxOutputTokens).toBe(1600)
    expect(sentBody.generationConfig.temperature).toBeUndefined()

    const validated = validateTopicStudyPackage(res.json, slice.sourceText, cacheKey)
    expect(validated.ok).toBe(true)
    if (validated.ok) {
      expect(validated.value.mode).toBe('live')
      expect(validated.value.provider).toBe('gemini')
      expect(validated.value.model).toBe('gemini-3.5-flash-lite')
    }
  })

  it('maps mocked Gemini auth, rate-limit, timeout, response-size, and ungrounded failures safely', async () => {
    const doc = makeDoc(sampleMarkdown)
    const topic = analyzeCourseDocument(doc).topics[0]
    const slice = extractTopicSourceSlice(doc, topic)
    const dummySecret = 'secret-never-leak-token'

    const authHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: dummySecret,
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 401 }) as unknown as typeof fetch,
    })
    const authRes = await invokeProxy(authHandler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
    })
    expect(authRes.statusCode).toBe(502)
    expect(authRes.json.error).toBe('PROVIDER_AUTH_ERROR')
    expect(JSON.stringify(authRes.json)).not.toContain(dummySecret)

    const rateHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: dummySecret,
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 429 }) as unknown as typeof fetch,
    })
    const rateRes = await invokeProxy(rateHandler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
    })
    expect(rateRes.statusCode).toBe(429)
    expect(rateRes.json.error).toBe('PROVIDER_RATE_LIMITED')

    const timeoutHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: dummySecret,
      fetchImpl: vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')) as unknown as typeof fetch,
    })
    const timeoutRes = await invokeProxy(timeoutHandler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
    })
    expect(timeoutRes.statusCode).toBe(504)
    expect(timeoutRes.json.error).toBe('PROVIDER_TIMEOUT')

    const hugeHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: dummySecret,
      maxResponseBytes: 100,
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => 'x'.repeat(200),
      }) as unknown as typeof fetch,
    })
    const hugeRes = await invokeProxy(hugeHandler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
    })
    expect(hugeRes.statusCode).toBe(502)
    expect(hugeRes.json.error).toBe('RESPONSE_TOO_LARGE')

    const baseInner = buildMockTopicPackage({
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
    }) as { questions: { sourceQuote: string }[] }
    const ungroundedInner = {
      ...baseInner,
      questions: [
        { ...baseInner.questions[0], sourceQuote: 'Fabricated quote absent from slice' },
        baseInner.questions[1],
      ],
    }
    const ungroundedHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: dummySecret,
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(ungroundedInner) }] } }],
          }),
      }) as unknown as typeof fetch,
    })
    const ungroundedRes = await invokeProxy(ungroundedHandler, 'POST', '/api/ai/topic-study', {
      topicId: topic.id,
      topicTitle: topic.title,
      sourceText: slice.sourceText,
    })
    expect(ungroundedRes.statusCode).toBe(502)
    expect(ungroundedRes.json.error).toBe('INVALID_PROVIDER_RESPONSE')
  })

  it('validates Markdown-aware citations on both server and client while rejecting fabrications, changed values, bad ranges, and out-of-slice quotes', () => {
    const fullDocText = [
      '# Core Data Structures',
      '',
      '## 1. Arrays',
      'An **array** stores elements in __contiguous__ memory locations.',
      '### Key Operations and Tradeoffs',
      'Random access takes O(1) time via index `arr[i]` and lookup `[72, 75]`.',
      '',
      '## 2. Linked Lists',
      'A linked list uses nodes with pointers and takes O(k) sequential traversal.',
    ].join('\n')

    const arraysSliceText = fullDocText.split('\n').slice(2, 6).join('\n')
    const bounds = { startLine: 3, endLine: 6 }
    const basePkg = buildMockTopicPackage({
      topicId: 'arrays-1',
      topicTitle: '1. Arrays',
      sourceText: arraysSliceText,
      startLine: bounds.startLine,
      endLine: bounds.endLine,
    }) as {
      topicId: string
      mode: 'live'
      explanation: string
      sourceCitations: { lineRange: string; quote: string }[]
      questions: {
        id: string
        difficulty: 'foundational' | 'applied'
        prompt: string
        options: { id: string; label: string; text: string }[]
        correctOptionId: string
        reasoningPrompt: string
        reasoningOptions: { id: string; label: string; text: string }[]
        correctReasoningId: string
        perOptionFeedback: Record<string, string>
        perReasoningFeedback: Record<string, string>
        sourceQuote: string
      }[]
    }

    const withCitations = (
      citationQuote: string,
      lineRange: string,
      q1Quote: string,
      q2Quote = q1Quote,
    ) => ({
      ...basePkg,
      sourceCitations: [{ lineRange, quote: citationQuote }],
      questions: [
        { ...basePkg.questions[0], sourceQuote: q1Quote },
        { ...basePkg.questions[1], sourceQuote: q2Quote },
      ],
    })

    // 1. Bold Markdown (** and __) stripped by Gemini -> passes
    const boldStripped = withCitations(
      'An array stores elements in contiguous memory locations.',
      'L3-L6',
      'An array stores elements in contiguous memory locations.',
    )
    expect(validateServerTopicPayload(boldStripped, arraysSliceText, bounds).ok).toBe(true)
    expect(validateTopicStudyPackage(boldStripped, arraysSliceText, 'k', bounds).ok).toBe(true)

    // 2. Inline code delimiters stripped (`arr[i]` and `[72, 75]`) -> passes
    const codeStripped = withCitations(
      'Random access takes O(1) time via index arr[i] and lookup [72, 75].',
      'L6',
      'Random access takes O(1) time via index arr[i] and lookup [72, 75].',
    )
    expect(validateServerTopicPayload(codeStripped, arraysSliceText, bounds).ok).toBe(true)
    expect(validateTopicStudyPackage(codeStripped, arraysSliceText, 'k', bounds).ok).toBe(true)

    // 3. Heading prefixes (### ) omitted -> passes
    const headingStripped = withCitations(
      'Key Operations and Tradeoffs Random access takes O(1) time via index arr[i]',
      'L5-L6',
      'Key Operations and Tradeoffs',
    )
    expect(validateServerTopicPayload(headingStripped, arraysSliceText, bounds).ok).toBe(true)
    expect(validateTopicStudyPackage(headingStripped, arraysSliceText, 'k', bounds).ok).toBe(true)

    // 4 & 5. Different whitespace and capitalization -> passes
    const whitespaceAndCase = withCitations(
      'AN ARRAY   STORES ELEMENTS\nIN CONTIGUOUS MEMORY LOCATIONS.',
      'Lines 4-5',
      'random access takes o(1) time via index arr[i]',
    )
    expect(validateServerTopicPayload(whitespaceAndCase, arraysSliceText, bounds).ok).toBe(true)
    expect(validateTopicStudyPackage(whitespaceAndCase, arraysSliceText, 'k', bounds).ok).toBe(true)

    // 6. Fabricated words -> fails
    const fabricated = withCitations(
      'An array stores dynamic hashed elements in contiguous memory locations.',
      'L4',
      'An array stores elements in contiguous memory locations.',
    )
    expect(validateServerTopicPayload(fabricated, arraysSliceText, bounds).ok).toBe(false)
    expect(validateTopicStudyPackage(fabricated, arraysSliceText, 'k', bounds).ok).toBe(false)

    // 7. Changed technical values (O(1) -> O(n)) -> fails
    const changedComplexity = withCitations(
      'Random access takes O(n) time via index arr[i] and lookup [72, 75].',
      'L6',
      'Random access takes O(n) time via index arr[i] and lookup [72, 75].',
    )
    expect(validateServerTopicPayload(changedComplexity, arraysSliceText, bounds).ok).toBe(false)
    expect(validateTopicStudyPackage(changedComplexity, arraysSliceText, 'k', bounds).ok).toBe(false)

    // 8. Incorrect source line range (outside 3..6 or unparseable) -> fails
    const badRange = withCitations(
      'An array stores elements in contiguous memory locations.',
      'L1-L2',
      'An array stores elements in contiguous memory locations.',
    )
    expect(validateServerTopicPayload(badRange, arraysSliceText, bounds).ok).toBe(false)
    expect(validateTopicStudyPackage(badRange, arraysSliceText, 'k', bounds).ok).toBe(false)

    const unparseableRange = withCitations(
      'An array stores elements in contiguous memory locations.',
      'Lines unknown',
      'An array stores elements in contiguous memory locations.',
    )
    expect(validateServerTopicPayload(unparseableRange, arraysSliceText, bounds).ok).toBe(false)
    expect(validateTopicStudyPackage(unparseableRange, arraysSliceText, 'k', bounds).ok).toBe(false)

    // 9. Quote from outside the approved topic source slice (from Linked Lists topic) -> fails
    const outOfSlice = withCitations(
      'A linked list uses nodes with pointers and takes O(k) sequential traversal.',
      'L4',
      'An array stores elements in contiguous memory locations.',
    )
    expect(validateServerTopicPayload(outOfSlice, arraysSliceText, bounds).ok).toBe(false)
    expect(validateTopicStudyPackage(outOfSlice, arraysSliceText, 'k', bounds).ok).toBe(false)

    // 10. Existing plain-text citations continue passing
    const plainText = 'A stack stores elements in LIFO order.'
    const plainPkg = buildMockTopicPackage({
      topicId: 'plain-1',
      topicTitle: 'Plain Topic',
      sourceText: plainText,
      startLine: 1,
      endLine: 1,
    })
    expect(validateServerTopicPayload(plainPkg, plainText, { startLine: 1, endLine: 1 }).ok).toBe(true)
    expect(validateTopicStudyPackage(plainPkg, plainText, 'k', { startLine: 1, endLine: 1 }).ok).toBe(true)
  })

  it('guides Gemini toward scenario-based applied questions and accepts valid grounded Arrays & Linked Lists lessons while rejecting reading-comprehension and malformed questions', async () => {
    const arraysSliceText = [
      '## 1. Arrays',
      'An **array** stores elements of the same type in contiguous memory locations.',
      'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
      'Inserting or deleting in the middle requires shifting subsequent elements, taking O(n) time.',
      'Example: Storing a fixed-size weekly temperature table `[72, 75, 70, 68, 74, 79, 81]` allows instant lookup of Wednesday via index 2.',
    ].join('\n')

    const linkedListsSliceText = [
      '## 2. Linked Lists',
      'A **linked list** stores elements in separate nodes connected by pointers rather than contiguous memory.',
      'Each node holds a value and a `next` reference. Inserting at the head takes O(1) time by updating pointers, without shifting elements.',
      'However, accessing the k-th element requires O(k) sequential traversal from the head, unlike O(1) array indexing.',
      'Example: A music playlist queue where inserting a song right after the current track only relinks two node pointers.',
    ].join('\n')

    const arraysPayload = {
      topicId: 'arrays-1',
      mode: 'live' as const,
      explanation:
        'Arrays place typed elements side by side in contiguous memory, enabling O(1) direct index addressing via base pointer plus offset while middle edits cost O(n) due to shifting.',
      keyTerminology: ['array', 'contiguous memory', 'O(1)', 'O(n)'],
      sourceCitations: [
        {
          lineRange: 'L1-L5',
          quote: 'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
        },
      ],
      questions: [
        {
          id: 'arrays-q1',
          difficulty: 'foundational' as const,
          prompt: 'Why can an array read any indexed position in O(1) time without scanning earlier slots?',
          options: [
            { id: 'a', label: 'A', text: 'Its address is computed directly from the base pointer and offset in contiguous memory.' },
            { id: 'b', label: 'B', text: 'Each slot stores a pointer that skips directly to the midpoint.' },
            { id: 'c', label: 'C', text: 'It sorts elements automatically on every read.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Which structural property explains that constant-time access?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Contiguous memory layout lets the index offset compute the exact element address immediately.' },
            { id: 'r2', label: 'R2', text: 'Array elements are scattered across separate heap nodes linked by references.' },
            { id: 'r3', label: 'R3', text: 'Constant time requires binary search on sorted values.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—direct address arithmetic gives O(1) random access.',
            b: 'Pointers between nodes belong to linked lists, not contiguous arrays.',
            c: 'Arrays do not auto-sort on read, and sorting is unrelated to index offset math.',
          },
          perReasoningFeedback: {
            r1: 'Sound reasoning: contiguous storage enables base-plus-offset addressing.',
            r2: 'Separate pointer-linked nodes require sequential traversal, not O(1) indexing.',
            r3: 'Binary search takes O(log n), whereas array index calculation is O(1).',
          },
          sourceQuote: 'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
        },
        {
          id: 'arrays-q2',
          difficulty: 'applied' as const,
          prompt: 'A student needs to retrieve the 20th element from an array of 10,000 sensor readings. Which operation and runtime apply?',
          options: [
            { id: 'a', label: 'A', text: 'Direct random access by index in O(1) time.' },
            { id: 'b', label: 'B', text: 'Sequential traversal from index 0 in O(20) time, just like a linked list.' },
            { id: 'c', label: 'C', text: 'Shifting 9,980 elements first in O(n) time before reading index 19.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Why is this operation valid for retrieving the 20th reading?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Knowing the index lets the array jump straight to the element address via base pointer and offset without shifting.' },
            { id: 'r2', label: 'R2', text: 'Reading an element always shifts subsequent items in memory.' },
            { id: 'r3', label: 'R3', text: 'The 20th slot can only be reached by following 19 next pointers.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—reading at a known index uses O(1) random access.',
            b: 'Sequential k-step traversal applies to pointer chains, not contiguous arrays.',
            c: 'Shifting is only required when inserting or deleting in the middle, not when reading.',
          },
          perReasoningFeedback: {
            r1: 'Accurate mechanism: base pointer + offset gives instant O(1) lookup for any valid index.',
            r2: 'Shifting occurs on middle insertions or deletions, not read lookups.',
            r3: 'Arrays store elements contiguously rather than chaining next references.',
          },
          sourceQuote: 'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
        },
      ],
    }

    const linkedListsPayload = {
      topicId: 'linked-lists-2',
      mode: 'live' as const,
      explanation:
        'Linked lists link individual value-and-pointer nodes rather than packing items contiguously, trading O(1) pointer updates at a known node for O(k) sequential traversal to reach index k.',
      keyTerminology: ['linked list', 'node', 'next reference', 'sequential traversal'],
      sourceCitations: [
        {
          lineRange: 'L1-L5',
          quote: 'A linked list stores elements in separate nodes connected by pointers rather than contiguous memory.',
        },
      ],
      questions: [
        {
          id: 'll-q1',
          difficulty: 'foundational' as const,
          prompt: 'Why is locating the k-th element slower in a singly linked list than in an array?',
          options: [
            { id: 'a', label: 'A', text: 'It must walk pointers sequentially from the head in O(k) time.' },
            { id: 'b', label: 'B', text: 'Every node shifts in memory after each read.' },
            { id: 'c', label: 'C', text: 'Head insertion takes O(n) time before traversal starts.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Which property of linked-list nodes forces that traversal?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Nodes live in non-contiguous memory and only expose a next reference from one node to the next.' },
            { id: 'r2', label: 'R2', text: 'Nodes are stored contiguously so the base pointer can compute every offset.' },
            { id: 'r3', label: 'R3', text: 'Linked lists forbid accessing any item past the head.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—reaching position k requires O(k) sequential pointer hops.',
            b: 'Linked lists avoid shifting elements; pointers connect separate nodes.',
            c: 'Head insertion is O(1), not O(n), and does not block traversal.',
          },
          perReasoningFeedback: {
            r1: 'Sound reasoning: without contiguous addresses, traversal must follow next pointers step by step.',
            r2: 'Contiguous offset addressing describes arrays, not linked lists.',
            r3: 'The k-th node is reachable, just in O(k) sequential time.',
          },
          sourceQuote: 'However, accessing the k-th element requires O(k) sequential traversal from the head, unlike O(1) array indexing.',
        },
        {
          id: 'll-q2',
          difficulty: 'applied' as const,
          prompt: 'In an undo history built as a linked list, you hold a reference to node C and need to splice a new action node N right after C without touching later nodes. What changes?',
          options: [
            { id: 'a', label: 'A', text: 'Update N.next to point to C.next and point C.next to N, leaving later items unshifted.' },
            { id: 'b', label: 'B', text: 'Shift every node after C one slot to the right in contiguous memory.' },
            { id: 'c', label: 'C', text: 'Recompute the array base pointer and offset for every remaining action.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Why can this splice avoid shifting all following actions?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Order is maintained by node pointers, so relinking pointers updates the chain without moving nodes in memory.' },
            { id: 'r2', label: 'R2', text: 'Linked lists pack all nodes contiguously after node C is allocated.' },
            { id: 'r3', label: 'R3', text: 'Inserting at any position automatically traverses all k elements in O(1) time.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—relinking pointers splices node N immediately without shifting other nodes.',
            b: 'Contiguous memory shifting applies to arrays, not pointer-linked nodes.',
            c: 'Linked lists do not use contiguous base-pointer-plus-offset indexing.',
          },
          perReasoningFeedback: {
            r1: 'Strong reasoning: separate nodes connected by next pointers only need pointer updates to insert.',
            r2: 'Linked list nodes are separate in memory rather than contiguous.',
            r3: 'Sequential k-th lookup takes O(k), whereas pointer updates at a known node avoid element shifting.',
          },
          sourceQuote: 'Each node holds a value and a `next` reference. Inserting at the head takes O(1) time by updating pointers, without shifting elements.',
        },
      ],
    }

    // 1. Verify mocked Gemini adapter prompt guides applied scenarios & rejects bad responses, while accepting Arrays + Linked Lists.
    const capturedPrompts: string[] = []
    const scenarioMockFetch = vi
      .fn()
      .mockImplementation(async (_url: string, init: { body: string }) => {
        const parsedReq = JSON.parse(init.body)
        capturedPrompts.push(parsedReq.systemInstruction.parts[0].text)
        const payload = capturedPrompts.length === 1 ? arraysPayload : linkedListsPayload
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
        }
      })

    const handler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'test-only-dummy-key',
      fetchImpl: scenarioMockFetch as unknown as typeof fetch,
    })

    const arraysRes = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
      topicId: 'arrays-1',
      topicTitle: '1. Arrays',
      keyTerms: ['array', 'O(1)', 'O(n)'],
      sourceText: arraysSliceText,
      startLine: 1,
      endLine: 5,
    })
    expect(arraysRes.statusCode).toBe(200)
    expect(validateTopicStudyPackage(arraysRes.json, arraysSliceText, 'arrays-cache', { startLine: 1, endLine: 5 }).ok).toBe(true)

    const llRes = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
      topicId: 'linked-lists-2',
      topicTitle: '2. Linked Lists',
      keyTerms: ['linked list', 'node'],
      sourceText: linkedListsSliceText,
      startLine: 1,
      endLine: 5,
    })
    expect(llRes.statusCode).toBe(200)
    expect(validateTopicStudyPackage(llRes.json, linkedListsSliceText, 'll-cache', { startLine: 1, endLine: 5 }).ok).toBe(true)

    // System prompt explicitly enforces realistic applied scenario, forbids reading-comprehension framing, and requires 3 options + feedback.
    expect(capturedPrompts[0]).toContain('NEW realistic scenario')
    expect(capturedPrompts[0]).toContain('According to the text')
    expect(capturedPrompts[0]).toContain('3 distinct options')

    // Deterministic evaluation continues working cleanly on the scenario-based applied questions.
    const appliedEval = evaluateTopicQuestion(arraysRes.json.questions[1], {
      selectedOptionId: 'a',
      selectedReasoningId: 'r1',
    })
    expect(appliedEval.outcome).toBe('both_correct')
    expect(appliedEval.canAdvance).toBe(true)

    // 2. Reject applied question using reading-comprehension framing ("According to the example provided in the text...").
    const readingCompPromptPkg = {
      ...linkedListsPayload,
      questions: [
        linkedListsPayload.questions[0],
        {
          ...linkedListsPayload.questions[1],
          prompt: 'According to the example provided in the text, what happens in a playlist?',
        },
      ],
    }
    expect(validateServerTopicPayload(readingCompPromptPkg, linkedListsSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(readingCompPromptPkg, linkedListsSliceText, 'll-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)

    // Also verify proxy converts reading-comprehension Gemini output into HTTP 502 INVALID_PROVIDER_RESPONSE without falling back to mock.
    const badAppliedHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'test-only-dummy-key',
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(readingCompPromptPkg) }] } }] }),
      }) as unknown as typeof fetch,
    })
    const badAppliedProxyRes = await invokeProxy(badAppliedHandler, 'POST', '/api/ai/topic-study', {
      topicId: 'linked-lists-2',
      topicTitle: '2. Linked Lists',
      sourceText: linkedListsSliceText,
      startLine: 1,
      endLine: 5,
    })
    expect(badAppliedProxyRes.statusCode).toBe(502)
    expect(badAppliedProxyRes.json.error).toBe('INVALID_PROVIDER_RESPONSE')

    // 3. Reject applied reasoning options that rely on "The excerpt explicitly states/gives..." meta-comprehension.
    const readingCompReasoningPkg = {
      ...arraysPayload,
      questions: [
        arraysPayload.questions[0],
        {
          ...arraysPayload.questions[1],
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'The excerpt explicitly states random access takes O(1) time.' },
            arraysPayload.questions[1].reasoningOptions[1],
            arraysPayload.questions[1].reasoningOptions[2],
          ],
        },
      ],
    }
    expect(validateServerTopicPayload(readingCompReasoningPkg, arraysSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(readingCompReasoningPkg, arraysSliceText, 'arrays-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)

    // 4. Reject applied question that copies the uploaded Example verbatim.
    const copiedExamplePkg = {
      ...linkedListsPayload,
      questions: [
        linkedListsPayload.questions[0],
        {
          ...linkedListsPayload.questions[1],
          prompt: 'Explain a music playlist queue where inserting a song right after the current track only relinks two node pointers.',
        },
      ],
    }
    expect(validateServerTopicPayload(copiedExamplePkg, linkedListsSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(copiedExamplePkg, linkedListsSliceText, 'll-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)

    // 5. Reject missing foundational+applied pair, fewer than 3 options, or missing per-option feedback.
    const twoFoundationalPkg = {
      ...arraysPayload,
      questions: [
        arraysPayload.questions[0],
        { ...arraysPayload.questions[1], difficulty: 'foundational' as const },
      ],
    }
    expect(validateServerTopicPayload(twoFoundationalPkg, arraysSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(twoFoundationalPkg, arraysSliceText, 'arrays-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)

    const twoOptionsOnlyPkg = {
      ...arraysPayload,
      questions: [
        arraysPayload.questions[0],
        { ...arraysPayload.questions[1], options: arraysPayload.questions[1].options.slice(0, 2) },
      ],
    }
    expect(validateServerTopicPayload(twoOptionsOnlyPkg, arraysSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(twoOptionsOnlyPkg, arraysSliceText, 'arrays-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)

    const missingFeedbackPkg = {
      ...arraysPayload,
      questions: [
        arraysPayload.questions[0],
        {
          ...arraysPayload.questions[1],
          perOptionFeedback: { a: 'Only A has feedback.', b: 'Only B has feedback.', c: '' },
        },
      ],
    }
    expect(validateServerTopicPayload(missingFeedbackPkg, arraysSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(missingFeedbackPkg, arraysSliceText, 'arrays-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)

    // 6. Reject fabricated/ungrounded sourceQuote even when the applied scenario looks realistic.
    const fabricatedQuotePkg = {
      ...arraysPayload,
      questions: [
        arraysPayload.questions[0],
        { ...arraysPayload.questions[1], sourceQuote: 'Arrays traverse nodes sequentially in O(1) time via next pointers.' },
      ],
    }
    expect(validateServerTopicPayload(fabricatedQuotePkg, arraysSliceText, { startLine: 1, endLine: 5 }).ok).toBe(false)
    expect(validateTopicStudyPackage(fabricatedQuotePkg, arraysSliceText, 'arrays-cache', { startLine: 1, endLine: 5 }).ok).toBe(false)
  })
})
