import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { createProxyHandler, validateServerTopicPayload, VERIFIED_GEMINI_MODEL } from '../server/aiProxy.mjs'
import { createCourseStore } from '../server/courseStore.mjs'
import { chunkCourseByTopics } from '../server/rag/chunker.mjs'
import {
  embedBatchContents,
  embedSingleContent,
  validateEmbeddingVector,
  VERIFIED_GEMINI_EMBEDDING_MODEL,
} from '../server/rag/embeddings.mjs'
import {
  buildTopicRetrievalQuery,
  cosineSimilarity,
  deduplicateRetrievedChunks,
  formatRetrievedContextPrompt,
  retrieveRelevantChunks,
} from '../server/rag/retriever.mjs'
import {
  buildSessionVectorIndex,
  isVectorIndexValid,
} from '../server/rag/vectorIndex.mjs'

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

const textToTestVector = (text: string): number[] => {
  const lower = text.toLowerCase()
  const arrayWeight = (lower.match(/array|index|contiguous|offset|pointer|o\(1\)/g) || []).length
  const linkedWeight = (lower.match(/linked|node|next|traversal|head|relink|o\(k\)/g) || []).length
  const treeWeight = (lower.match(/tree|root|binary|bst|traversal|leaf/g) || []).length
  const fallback = 0.05
  return [arrayWeight + fallback, linkedWeight + fallback, treeWeight + fallback, 0.25]
}

describe('Hybrid RAG: chunking, Gemini embeddings, retrieval, vector store persistence, and grounded generation', () => {
  it('A. Chunks topics deterministically preserving line ranges, headings, code blocks, overlap, and short topics', () => {
    const longParagraphA = Array.from({ length: 12 }, (_, idx) =>
      `Sentence A${idx + 1} explains contiguous array indexing with base pointers and constant-time arithmetic offsets.`,
    ).join('\n')
    const longParagraphB = Array.from({ length: 12 }, (_, idx) =>
      `Sentence B${idx + 1} examines middle-element shifting costs and linear-time reallocation trade-offs in arrays.`,
    ).join('\n')

    const courseLines = [
      '# Algorithms Notes',
      '',
      '## 1. Arrays Deep Dive',
      '### Core Addressing',
      longParagraphA,
      '',
      '### Code Pattern',
      '```ts',
      'function getAt(arr: number[], index: number): number {',
      '  return arr[index];',
      '}',
      '```',
      '',
      '### Mutation Costs',
      longParagraphB,
      '',
      '## 2. Short Stack Note',
      'A stack is LIFO with push and pop at the top.',
      '',
      '## 3. Empty Topic',
      '   ',
    ]
    const courseText = courseLines.join('\n')
    const actualLines = courseText.split('\n')
    const arraysStart = actualLines.indexOf('## 1. Arrays Deep Dive') + 1
    const stacksStart = actualLines.indexOf('## 2. Short Stack Note') + 1
    const emptyLine = actualLines.length
    const topics = [
      { id: 'arrays-1', title: '1. Arrays Deep Dive', sourceSpan: { startLine: arraysStart, endLine: stacksStart - 2 } },
      { id: 'stacks-2', title: '2. Short Stack Note', sourceSpan: { startLine: stacksStart, endLine: stacksStart + 1 } },
      { id: 'empty-3', title: '3. Empty Topic', sourceSpan: { startLine: emptyLine, endLine: emptyLine } },
    ]

    const result = chunkCourseByTopics(
      { sessionId: 'sess-chunk', courseText, topics },
      { minTokens: 150, maxTokens: 250, overlapTokens: 55 },
    )

    expect(result.skippedEmptyTopics).toBe(1)
    const arrayChunks = result.chunks.filter((c) => c.topicId === 'arrays-1')
    const stackChunks = result.chunks.filter((c) => c.topicId === 'stacks-2')
    const emptyChunks = result.chunks.filter((c) => c.topicId === 'empty-3')

    expect(arrayChunks.length).toBeGreaterThanOrEqual(2)
    expect(stackChunks).toHaveLength(1)
    expect(emptyChunks).toHaveLength(0)

    // Verify exact line range reconstruction and overlap between adjacent topic chunks.
    for (const chunk of result.chunks) {
      const exactSlice = actualLines.slice(chunk.startLine - 1, chunk.endLine).join('\n')
      expect(chunk.text).toBe(exactSlice)
      expect(chunk.sessionId).toBe('sess-chunk')
      expect(chunk.text.trim().length).toBeGreaterThan(0)
    }

    // Overlap check: chunk 2 starts at or before chunk 1 ends.
    expect(arrayChunks[1].startLine).toBeLessThanOrEqual(arrayChunks[0].endLine)

    // Code block must remain completely unbroken in whichever chunk holds it.
    const codeChunk = arrayChunks.find((c) => c.text.includes('function getAt'))
    expect(codeChunk).toBeDefined()
    expect(codeChunk?.text).toContain('```ts\nfunction getAt')
    expect(codeChunk?.text).toContain('  return arr[index];\n}')
  })

  it('B. Validates Gemini embedContent & batchEmbedContents payloads, rejects NaN/Infinity/dimension mismatch, batches <= 100, and hides keys', async () => {
    expect(VERIFIED_GEMINI_EMBEDDING_MODEL).toBe('gemini-embedding-001')
    expect(validateEmbeddingVector([]).ok).toBe(false)
    expect(validateEmbeddingVector([0.1, Number.NaN]).ok).toBe(false)
    expect(validateEmbeddingVector([0.1, Number.POSITIVE_INFINITY]).ok).toBe(false)
    expect(validateEmbeddingVector([0.1, 0.2], 3).ok).toBe(false)
    expect(validateEmbeddingVector([0.1, 0.2], 2).ok).toBe(true)

    const dummyKey = 'super-secret-embed-key-never-expose'

    // 1. Valid single RETRIEVAL_QUERY request & batching across 105 items (100 + 5 -> 2 batch requests).
    const singleFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ embedding: { values: [0.1, 0.2, 0.3, 0.4] } }),
    })
    const singleRes = await embedSingleContent(
      { text: 'Array random access O(1)', taskType: 'RETRIEVAL_QUERY' },
      { geminiApiKey: dummyKey, fetchImpl: singleFetch as unknown as typeof fetch },
    )
    expect(singleRes.ok).toBe(true)
    if (singleRes.ok) {
      expect(singleRes.dimensions).toBe(4)
      expect(singleRes.requestCount).toBe(1)
    }
    const [singleUrl, singleInit] = singleFetch.mock.calls[0]
    expect(singleUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent')
    expect(singleUrl).not.toContain(dummyKey)
    expect((singleInit.headers as Record<string, string>)['x-goog-api-key']).toBe(dummyKey)
    const sentSingleBody = JSON.parse(singleInit.body as string)
    expect(sentSingleBody.model).toBe('models/gemini-embedding-001')
    expect(sentSingleBody.taskType).toBe('RETRIEVAL_QUERY')

    const batchSizes: number[] = []
    const batchFetch = vi.fn().mockImplementation(async (_url: string, init: { body: string }) => {
      const parsed = JSON.parse(init.body)
      batchSizes.push(parsed.requests.length)
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            embeddings: parsed.requests.map(() => ({ values: [0.5, 0.1, 0.2, 0.3] })),
          }),
      }
    })
    const items105 = Array.from({ length: 105 }, (_, idx) => ({
      text: `Document chunk ${idx + 1}`,
      taskType: 'RETRIEVAL_DOCUMENT' as const,
      title: 'Course Topic',
    }))
    const batchRes = await embedBatchContents(items105, {
      geminiApiKey: dummyKey,
      embedBatchSize: 100,
      fetchImpl: batchFetch as unknown as typeof fetch,
    })
    expect(batchRes.ok).toBe(true)
    expect(batchSizes).toEqual([100, 5])
    if (batchRes.ok) {
      expect(batchRes.vectors).toHaveLength(105)
      expect(batchRes.requestCount).toBe(2)
    }

    // 2. NaN / Dimension mismatch / HTTP error / Timeout rejections without leaking API key.
    const nanFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ embeddings: [{ values: [0.1, null] }] }),
    })
    const nanRes = await embedBatchContents(
      [{ text: 'Chunk', taskType: 'RETRIEVAL_DOCUMENT' }],
      { geminiApiKey: dummyKey, fetchImpl: nanFetch as unknown as typeof fetch },
    )
    expect(nanRes.ok).toBe(false)
    expect(JSON.stringify(nanRes)).not.toContain(dummyKey)

    const dimMismatchFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          embeddings: [{ values: [0.1, 0.2, 0.3] }, { values: [0.1, 0.2] }],
        }),
    })
    const dimRes = await embedBatchContents(
      [
        { text: 'Chunk 1', taskType: 'RETRIEVAL_DOCUMENT' },
        { text: 'Chunk 2', taskType: 'RETRIEVAL_DOCUMENT' },
      ],
      { geminiApiKey: dummyKey, fetchImpl: dimMismatchFetch as unknown as typeof fetch },
    )
    expect(dimRes.ok).toBe(false)
    if (!dimRes.ok) {
      expect(dimRes.error).toBe('INVALID_EMBEDDING_RESPONSE')
    }

    const authErrFetch = vi.fn().mockResolvedValue({ ok: false, status: 401 })
    const authRes = await embedSingleContent(
      { text: 'Query', taskType: 'RETRIEVAL_QUERY' },
      { geminiApiKey: dummyKey, fetchImpl: authErrFetch as unknown as typeof fetch },
    )
    expect(authRes.ok).toBe(false)
    if (!authRes.ok) {
      expect(authRes.error).toBe('EMBEDDING_AUTH_ERROR')
      expect(JSON.stringify(authRes)).not.toContain(dummyKey)
    }

    const timeoutFetch = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'))
    const timeoutRes = await embedSingleContent(
      { text: 'Query', taskType: 'RETRIEVAL_QUERY' },
      { geminiApiKey: dummyKey, fetchImpl: timeoutFetch as unknown as typeof fetch },
    )
    expect(timeoutRes.ok).toBe(false)
    if (!timeoutRes.ok) {
      expect(timeoutRes.error).toBe('EMBEDDING_TIMEOUT')
    }
  })

  it('C. Performs hybrid cosine + lexical retrieval with zero-vector guard, deduplication, topic isolation, and limited related context', () => {
    expect(cosineSimilarity([0, 0, 0], [1, 2, 3])).toBe(0)
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0)
    expect(cosineSimilarity([1, 1], [1, 1])).toBeCloseTo(1, 5)

    const deduped = deduplicateRetrievedChunks([
      {
        chunkId: 'c1',
        topicId: 'arrays',
        topicTitle: 'Arrays',
        isPrimaryTopic: true,
        startLine: 1,
        endLine: 6,
        text: 'Array lookup takes O(1) time via contiguous index arithmetic.',
        semanticScore: 0.9,
        lexicalScore: 0.9,
        hybridScore: 0.9,
      },
      {
        chunkId: 'c2',
        topicId: 'arrays',
        topicTitle: 'Arrays',
        isPrimaryTopic: true,
        startLine: 1,
        endLine: 5,
        text: 'Array lookup takes O(1) time via contiguous index arithmetic shorter',
        semanticScore: 0.85,
        lexicalScore: 0.8,
        hybridScore: 0.83,
      },
    ], 0.8)
    expect(deduped).toHaveLength(1)

    const chunks = [
      {
        chunkId: 'll-1',
        sessionId: 's',
        topicId: 'linked-lists',
        topicTitle: 'Linked Lists',
        startLine: 10,
        endLine: 16,
        text: 'A linked list connects nodes using next pointers and inserts at head in O(1).',
        tokenEstimate: 20,
        embedding: [0.1, 0.98, 0.05, 0.1],
      },
      {
        chunkId: 'arrays-1',
        sessionId: 's',
        topicId: 'arrays',
        topicTitle: 'Arrays',
        startLine: 3,
        endLine: 8,
        text: 'Contiguous memory arrays support O(1) index lookup, contrasting pointer traversal.',
        tokenEstimate: 18,
        embedding: [0.8, 0.35, 0.05, 0.1],
      },
      {
        chunkId: 'trees-1',
        sessionId: 's',
        topicId: 'trees',
        topicTitle: 'Trees',
        startLine: 20,
        endLine: 25,
        text: 'Binary search trees branch left and right from a root node.',
        tokenEstimate: 15,
        embedding: [0.05, 0.1, 0.99, 0.1],
      },
    ]

    const queryBuilt = buildTopicRetrievalQuery({
      id: 'linked-lists',
      title: 'Linked Lists',
      subtopics: ['Nodes and next pointers'],
      keyTerms: ['linked list', 'node'],
    })
    expect(queryBuilt).toContain('Linked Lists')
    expect(queryBuilt).toContain('Nodes and next pointers')

    const retrieval = retrieveRelevantChunks({
      chunks,
      selectedTopic: {
        id: 'linked-lists',
        title: 'Linked Lists',
        subtopics: ['Nodes and next pointers'],
        keyTerms: ['linked list', 'node', 'next'],
        relationships: [{ targetTopicId: 'arrays' }],
      },
      queryText: 'linked list node next pointer traversal',
      queryVector: [0.25, 0.95, 0.05, 0.1],
      retrievalMode: 'hybrid',
      options: { topK: 4, maxRelatedChunks: 1, minRelatedScore: 0.15 },
    })

    expect(retrieval.ok).toBe(true)
    expect(retrieval.retrievalMode).toBe('hybrid')
    // Primary topic chunk ranks first, related Arrays chunk is secondary, unrelated Trees chunk is excluded.
    expect(retrieval.chunks.map((c) => c.topicId)).toEqual(['linked-lists', 'arrays'])
    expect(retrieval.chunks[0].isPrimaryTopic).toBe(true)
    expect(retrieval.chunks[1].isPrimaryTopic).toBe(false)
    expect(retrieval.chunks[0].hybridScore).toBeGreaterThan(retrieval.chunks[1].hybridScore)
  })

  it('D. Persists vector index across disk reloads, reuses unchanged index, invalidates on source/model change, and isolates clearSession', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rag-store-'))
    const storePath = path.join(tmpDir, 'courseStore.json')

    try {
      const courseV1 = [
        '# Data Structures',
        '## Arrays',
        'An array stores items contiguously with O(1) index lookup.',
        '## Linked Lists',
        'A linked list links nodes with next references.',
      ].join('\n')
      const topicsV1 = [
        { id: 'arrays', title: 'Arrays', keyTerms: ['array'], sourceSpan: { startLine: 2, endLine: 3 } },
        { id: 'linked-lists', title: 'Linked Lists', keyTerms: ['node'], sourceSpan: { startLine: 4, endLine: 5 } },
      ]

      const mockEmbedFetch = vi.fn().mockImplementation(async (_url: string, init: { body: string }) => {
        const parsed = JSON.parse(init.body)
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              embeddings: parsed.requests.map((r: { content: { parts: { text: string }[] } }) => ({
                values: textToTestVector(r.content.parts[0].text),
              })),
            }),
        }
      })

      const buildRes = await buildSessionVectorIndex(
        { sessionId: 'sess-A', courseText: courseV1, topics: topicsV1 },
        {
          geminiApiKey: 'dummy-key',
          geminiEmbeddingModel: 'gemini-embedding-001',
          fetchImpl: mockEmbedFetch as unknown as typeof fetch,
        },
      )
      expect(buildRes.ok).toBe(true)
      if (!buildRes.ok) return

      const store1 = createCourseStore({ storePath })
      store1.setAnalyzedCourse('sess-A', { fileName: 'ds.md', text: courseV1 }, { topics: topicsV1 }, buildRes.vectorIndex)
      store1.setAnalyzedCourse('sess-B', { fileName: 'other.md', text: courseV1 }, { topics: topicsV1 }, {
        ...buildRes.vectorIndex,
        sessionId: 'sess-B',
      })

      // Public session state MUST NOT expose raw embedding vectors.
      const publicA = store1.getSessionState('sess-A')
      expect((publicA as { vectorIndex?: unknown }).vectorIndex).toBeUndefined()
      expect((publicA.ragDiagnostics as { vectorIndexExists: boolean; indexedChunkCount: number }).vectorIndexExists).toBe(true)
      expect(JSON.stringify(publicA)).not.toContain('"embedding"')

      // Reload from disk -> index reused for unchanged source + model, invalidated on source or model change.
      const store2 = createCourseStore({ storePath })
      const reloadedIdx = store2.getVectorIndex('sess-A')
      expect(isVectorIndexValid(reloadedIdx, {
        sessionId: 'sess-A',
        courseText: courseV1,
        embeddingModel: 'gemini-embedding-001',
      })).toBe(true)
      expect(isVectorIndexValid(reloadedIdx, {
        sessionId: 'sess-A',
        courseText: `${courseV1}\nExtra line changed.`,
        embeddingModel: 'gemini-embedding-001',
      })).toBe(false)
      expect(isVectorIndexValid(reloadedIdx, {
        sessionId: 'sess-A',
        courseText: courseV1,
        embeddingModel: 'gemini-embedding-other',
      })).toBe(false)

      // Clearing sess-A removes only sess-A index; sess-B survives intact.
      store2.clearSession('sess-A')
      expect(store2.getVectorIndex('sess-A')).toBeNull()
      expect(store2.getVectorIndex('sess-B')).not.toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('E. Connects Hybrid RAG end-to-end with mocked Gemini API, separates usage counters, enforces citations, and degrades to lexical_fallback safely', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rag-e2e-'))
    const storePath = path.join(tmpDir, 'courseStore.json')

    const courseText = [
      '# Core Data Structures',
      '',
      '## 1. Arrays',
      'An **array** stores elements in contiguous memory locations.',
      'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
      'Inserting or deleting in the middle requires shifting subsequent elements, taking O(n) time.',
      '',
      '## 2. Linked Lists',
      'A **linked list** stores elements in separate nodes connected by pointers rather than contiguous memory.',
      'Each node holds a value and a `next` reference. Inserting at the head takes O(1) time by updating pointers.',
      'Accessing the k-th element requires O(k) sequential traversal from the head.',
    ].join('\n')

    const geminiCourseAnalysis = {
      topics: [
        {
          title: 'Arrays',
          subtopics: ['Contiguous storage', 'Random access'],
          keyTerms: ['array', 'O(1)', 'O(n)'],
          startLine: 3,
          endLine: 6,
          excerpt: 'An **array** stores elements in contiguous memory locations.\nRandom access by index takes O(1) time because the address is computed from the base pointer and offset.',
          prerequisiteHints: [],
        },
        {
          title: 'Linked Lists',
          subtopics: ['Nodes and pointers', 'Traversal'],
          keyTerms: ['linked list', 'node', 'next'],
          startLine: 8,
          endLine: 11,
          excerpt: 'A **linked list** stores elements in separate nodes connected by pointers rather than contiguous memory.',
          prerequisiteHints: [{ targetTitle: 'Arrays', reason: 'Contrasts pointer traversal with contiguous indexing.' }],
        },
      ],
    }

    const arraysTopicPayload = {
      explanation:
        'Arrays hold typed elements in contiguous slots, letting index lookups run in O(1) via base pointer arithmetic while middle insertions require shifting elements in O(n) time.',
      keyTerminology: ['array', 'contiguous memory', 'O(1)', 'O(n)'],
      sourceCitations: [
        {
          lineRange: 'L3-L6',
          quote: 'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
        },
      ],
      questions: [
        {
          id: 'q1',
          difficulty: 'foundational',
          prompt: 'Why does reading an element at a known array index run in O(1) time?',
          options: [
            { id: 'a', label: 'A', text: 'Its memory address is calculated directly from the base pointer and offset.' },
            { id: 'b', label: 'B', text: 'Each read walks from element zero through next pointers.' },
            { id: 'c', label: 'C', text: 'Subsequent elements are shifted during read lookups.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Which memory property makes direct index calculation possible?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Elements sit in contiguous memory locations so offset math reaches any index directly.' },
            { id: 'r2', label: 'R2', text: 'Nodes occupy scattered memory addresses without indices.' },
            { id: 'r3', label: 'R3', text: 'Shifting elements optimizes repeated lookups.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—direct base-plus-offset arithmetic runs in O(1).',
            b: 'Walking next pointers happens in linked lists, not contiguous arrays.',
            c: 'Shifting happens during middle insertions or deletions, not reads.',
          },
          perReasoningFeedback: {
            r1: 'Sound reasoning: contiguous storage enables O(1) index calculation.',
            r2: 'Separate non-contiguous nodes belong to linked lists.',
            r3: 'Shifting is an O(n) write cost, not a read optimization.',
          },
          sourceQuote: 'Random access by index takes O(1) time because the address is computed from the base pointer and offset.',
        },
        {
          id: 'q2',
          difficulty: 'applied',
          prompt: 'A telemetry log holds 5,000 sensor readings in an array and must retrieve reading #20. Which complexity applies?',
          options: [
            { id: 'a', label: 'A', text: 'O(1) time via direct indexed random access.' },
            { id: 'b', label: 'B', text: 'O(n) time because later elements must shift right.' },
            { id: 'c', label: 'C', text: 'O(k) sequential pointer hopping from index 0.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Why is this complexity accurate for reading slot 20?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Reading a known index computes base pointer + offset immediately without shifting elements.' },
            { id: 'r2', label: 'R2', text: 'Any access in the middle requires shifting subsequent items.' },
            { id: 'r3', label: 'R3', text: 'Arrays connect slots only via next pointers.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—reading a specific index uses O(1) random access.',
            b: 'Shifting applies only to inserting or deleting in the middle.',
            c: 'Pointer hopping applies to linked lists.',
          },
          perReasoningFeedback: {
            r1: 'Accurate mechanism: base pointer + offset lookup avoids traversal or shifting.',
            r2: 'Reads leave element positions untouched.',
            r3: 'Arrays use contiguous memory rather than next pointers.',
          },
          sourceQuote: 'Inserting or deleting in the middle requires shifting subsequent elements, taking O(n) time.',
        },
      ],
    }

    try {
      const capturedGenerationRequests: { userPrompt: Record<string, unknown>; systemPrompt: string }[] = []
      const smartFetch = vi.fn().mockImplementation(async (url: string, init: { body: string }) => {
        const parsed = JSON.parse(init.body)
        if (url.endsWith(':batchEmbedContents')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                embeddings: parsed.requests.map((r: { content: { parts: { text: string }[] } }) => ({
                  values: textToTestVector(r.content.parts[0].text),
                })),
              }),
          }
        }
        if (url.endsWith(`/${VERIFIED_GEMINI_MODEL}:generateContent`)) {
          const isTopicStudyCall = Boolean(parsed?.generationConfig?.responseSchema?.properties?.questions)
          if (isTopicStudyCall) {
            const userPrompt = JSON.parse(parsed.contents[0].parts[0].text)
            capturedGenerationRequests.push({
              userPrompt,
              systemPrompt: parsed.systemInstruction.parts[0].text,
            })
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  candidates: [{ content: { parts: [{ text: JSON.stringify(arraysTopicPayload) }] } }],
                  usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 420, totalTokenCount: 630 },
                }),
            }
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                candidates: [{ content: { parts: [{ text: JSON.stringify(geminiCourseAnalysis) }] } }],
                usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 250, totalTokenCount: 550 },
              }),
          }
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      })

      const handler = createProxyHandler({
        provider: 'gemini',
        geminiApiKey: 'dummy-live-key',
        maxSessionCalls: 3,
        storePath,
        fetchImpl: smartFetch as unknown as typeof fetch,
      })

      // Step 1: Course analysis + automatic RAG indexing (1 generation call + 2 embedding batch calls).
      const analyzeRes = await invokeProxy(
        handler,
        'POST',
        '/api/course/analyze',
        { fileName: 'ds.md', extension: '.md', sizeBytes: courseText.length, text: courseText },
        { 'x-session-id': 'rag-sess-1' },
      )
      expect(analyzeRes.statusCode).toBe(200)
      expect(analyzeRes.json.remainingCalls).toBe(2) // Embedding calls did NOT deduct from generation quota!
      expect(analyzeRes.json.ragDiagnostics.vectorIndexExists).toBe(true)
      expect(analyzeRes.json.ragDiagnostics.embeddingModel).toBe('gemini-embedding-001')
      expect(analyzeRes.json.ragDiagnostics.embeddingRequestCount).toBe(2)
      expect(analyzeRes.json.ragDiagnostics.lessonGenerationRequestCount).toBe(1)

      // Step 2: Approve plan -> zero embedding calls needed when topics unchanged.
      const planRes = await invokeProxy(
        handler,
        'POST',
        '/api/course/plan',
        { plan: { ...analyzeRes.json.plan, approved: true } },
        { 'x-session-id': 'rag-sess-1' },
      )
      expect(planRes.statusCode).toBe(200)
      expect(planRes.json.ragDiagnostics.embeddingRequestCount).toBe(2)

      // Step 3: Topic study for Arrays -> uses precomputed vector index (0 extra embedding calls!), passes retrievedContext.
      const arraysTopic = analyzeRes.json.plan.topics[0]
      const arraysSliceText = courseText.split('\n').slice(2, 6).join('\n')
      const studyRes = await invokeProxy(
        handler,
        'POST',
        '/api/ai/topic-study',
        {
          topicId: arraysTopic.id,
          topicTitle: arraysTopic.title,
          keyTerms: arraysTopic.keyTerms,
          sourceText: arraysSliceText,
          startLine: 3,
          endLine: 6,
          cacheKey: 'rag-cache-arrays',
        },
        { 'x-session-id': 'rag-sess-1' },
      )
      expect(studyRes.statusCode).toBe(200)
      expect(studyRes.json.cacheHit).toBe(false)
      expect(studyRes.json.remainingCalls).toBe(1)
      expect(studyRes.json.ragDiagnostics.retrievalMode).toBe('hybrid')
      expect(studyRes.json.ragDiagnostics.retrievedChunkCount).toBeGreaterThanOrEqual(1)
      expect(studyRes.json.ragDiagnostics.embeddingRequestCount).toBe(2) // Still 2! Precomputed topic query reused.
      expect(studyRes.json.ragDiagnostics.lessonGenerationRequestCount).toBe(2)
      expect(capturedGenerationRequests).toHaveLength(1)
      expect(String(capturedGenerationRequests[0].userPrompt.retrievedContext)).toContain('[PRIMARY TOPIC | Arrays]')
      expect(String(capturedGenerationRequests[0].userPrompt.retrievedContext)).toContain('[L3] ## 1. Arrays')
      expect(String(capturedGenerationRequests[0].userPrompt.retrievedContext)).toContain('[L5] Random access by index takes O(1) time')
      expect(capturedGenerationRequests[0].systemPrompt).toContain('Explain ONLY what the retrieved course context supports')
      expect(capturedGenerationRequests[0].systemPrompt).toContain('NEVER renumber lines starting at L1')

      // Revisit -> cached hit, 0 generation calls, 0 embedding calls.
      const revisitRes = await invokeProxy(
        handler,
        'POST',
        '/api/ai/topic-study',
        {
          topicId: arraysTopic.id,
          topicTitle: arraysTopic.title,
          sourceText: arraysSliceText,
          startLine: 3,
          endLine: 6,
          cacheKey: 'rag-cache-arrays',
        },
        { 'x-session-id': 'rag-sess-1' },
      )
      expect(revisitRes.statusCode).toBe(200)
      expect(revisitRes.json.cacheHit).toBe(true)
      expect(revisitRes.json.ragDiagnostics.lessonGenerationRequestCount).toBe(2)

      // Existing deterministic evaluation keeps working seamlessly.
      const evalRes = await invokeProxy(
        handler,
        'POST',
        '/api/course/evaluate',
        {
          topicId: arraysTopic.id,
          questionId: 'q2',
          cacheKey: 'rag-cache-arrays',
          selectedOptionId: 'a',
          selectedReasoningId: 'r1',
        },
        { 'x-session-id': 'rag-sess-1' },
      )
      expect(evalRes.statusCode).toBe(200)
      expect(evalRes.json.evaluation.outcome).toBe('both_correct')

      // Public /api/course/state never exposes vectors or API key.
      const stateRes = await invokeProxy(handler, 'GET', '/api/course/state', undefined, { 'x-session-id': 'rag-sess-1' })
      expect(stateRes.statusCode).toBe(200)
      expect(stateRes.json.ragDiagnostics.vectorIndexExists).toBe(true)
      expect(JSON.stringify(stateRes.json)).not.toContain('"embedding"')
      expect(JSON.stringify(stateRes.json)).not.toContain('dummy-live-key')

      // Step 4: Embedding failure triggers explicit lexical_fallback (never fabricates vectors or silently switches to mock generation).
      const embedFailFetch = vi.fn().mockImplementation(async (url: string, init: { body: string }) => {
        if (url.endsWith(':batchEmbedContents')) {
          return { ok: false, status: 503 }
        }
        const parsed = JSON.parse(init.body)
        const isTopicStudyCall = Boolean(parsed?.generationConfig?.responseSchema?.properties?.questions)
        const payload = isTopicStudyCall ? arraysTopicPayload : geminiCourseAnalysis
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
        }
      })

      const fallbackHandler = createProxyHandler({
        provider: 'gemini',
        geminiApiKey: 'dummy-live-key',
        fetchImpl: embedFailFetch as unknown as typeof fetch,
      })
      const fbAnalyze = await invokeProxy(
        fallbackHandler,
        'POST',
        '/api/course/analyze',
        { fileName: 'ds.md', extension: '.md', sizeBytes: courseText.length, text: courseText },
        { 'x-session-id': 'fb-sess' },
      )
      expect(fbAnalyze.statusCode).toBe(200)
      expect(fbAnalyze.json.ragDiagnostics.vectorIndexExists).toBe(false)
      expect(fbAnalyze.json.ragDiagnostics.retrievalMode).toBe('lexical_fallback')

      // Topic study requires an approved plan topic; approve before generating the fallback lesson.
      const fbPlanRes = await invokeProxy(
        fallbackHandler,
        'POST',
        '/api/course/plan',
        { plan: { ...fbAnalyze.json.plan, approved: true } },
        { 'x-session-id': 'fb-sess' },
      )
      expect(fbPlanRes.statusCode).toBe(200)

      const fbStudy = await invokeProxy(
        fallbackHandler,
        'POST',
        '/api/ai/topic-study',
        {
          topicId: fbAnalyze.json.plan.topics[0].id,
          topicTitle: 'Arrays',
          keyTerms: ['array'],
          sourceText: arraysSliceText,
          startLine: 3,
          endLine: 6,
        },
        { 'x-session-id': 'fb-sess' },
      )
      expect(fbStudy.statusCode).toBe(200)
      expect(fbStudy.json.mode).toBe('live') // Real Gemini generation still used, never silent mock.
      expect(fbStudy.json.ragDiagnostics.retrievalMode).toBe('lexical_fallback')
      expect(fbStudy.json.ragDiagnostics.vectorIndexExists).toBe(false)

      // Step 5: Fabricated quotes and reading-comprehension applied questions remain strictly rejected (502) in RAG flow.
      const rejectBadOutput = async (mutatedPayload: unknown) => {
        const badFetch = vi.fn().mockImplementation(async (url: string, init: { body: string }) => {
          if (url.endsWith(':batchEmbedContents')) {
            const parsed = JSON.parse(init.body)
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  embeddings: parsed.requests.map((r: { content: { parts: { text: string }[] } }) => ({
                    values: textToTestVector(r.content.parts[0].text),
                  })),
                }),
            }
          }
          const parsed = JSON.parse(init.body)
          const isTopicStudyCall = Boolean(parsed?.generationConfig?.responseSchema?.properties?.questions)
          const payload = isTopicStudyCall ? mutatedPayload : geminiCourseAnalysis
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
          }
        })
        const h = createProxyHandler({
          provider: 'gemini',
          geminiApiKey: 'dummy-live-key',
          fetchImpl: badFetch as unknown as typeof fetch,
        })
        const a = await invokeProxy(
          h,
          'POST',
          '/api/course/analyze',
          { fileName: 'ds.md', extension: '.md', sizeBytes: courseText.length, text: courseText },
          { 'x-session-id': 'reject-sess' },
        )
        await invokeProxy(
          h,
          'POST',
          '/api/course/plan',
          { plan: { ...a.json.plan, approved: true } },
          { 'x-session-id': 'reject-sess' },
        )
        return invokeProxy(
          h,
          'POST',
          '/api/ai/topic-study',
          {
            topicId: a.json.plan.topics[0].id,
            topicTitle: 'Arrays',
            keyTerms: ['array'],
            sourceText: arraysSliceText,
            startLine: 3,
            endLine: 6,
          },
          { 'x-session-id': 'reject-sess' },
        )
      }

      const fabricatedRes = await rejectBadOutput({
        ...arraysTopicPayload,
        questions: [
          arraysTopicPayload.questions[0],
          { ...arraysTopicPayload.questions[1], sourceQuote: 'Fabricated sentence absent from course.' },
        ],
      })
      expect(fabricatedRes.statusCode).toBe(502)
      expect(fabricatedRes.json.error).toBe('INVALID_PROVIDER_RESPONSE')

      const readingCompRes = await rejectBadOutput({
        ...arraysTopicPayload,
        questions: [
          arraysTopicPayload.questions[0],
          { ...arraysTopicPayload.questions[1], prompt: 'According to the text, what happens for item 20?' },
        ],
      })
      expect(readingCompRes.statusCode).toBe(502)
      expect(readingCompRes.json.error).toBe('INVALID_PROVIDER_RESPONSE')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('F. Preserves absolute document line numbers in retrieved context and distinguishes citation validation failure codes cleanly', async () => {
    const courseLines = [
      '# Core Data Structures',
      '',
      '## 1. Arrays',
      'An **array** stores elements in contiguous memory.',
      '',
      '```ts',
      'const first = arr[0];',
      '```',
      '',
      '## 2. Linked Lists',
      'A **linked list** connects nodes with `next` pointers.',
      '### Traversal vs Head Insertion',
      'Head insertion takes O(1) time by updating pointers.',
      'Accessing the k-th element requires O(k) traversal.',
      '',
      '## 3. Trees',
      'A tree has a root node with hierarchical children.',
    ]
    const courseText = courseLines.join('\n')
    const arraysText = courseLines.slice(2, 8).join('\n')
    const linkedListsText = courseLines.slice(10, 14).join('\n')

    // 1 & 2. Absolute line numbers survive formatting (including blank lines, headings, code blocks, and L11+ chunks never reset to L1).
    const formatted = formatRetrievedContextPrompt([
      {
        chunkId: 'll-1',
        topicId: 'linked-lists-2',
        topicTitle: 'Linked Lists',
        isPrimaryTopic: true,
        startLine: 11,
        endLine: 14,
        text: linkedListsText,
        semanticScore: 0.9,
        lexicalScore: 0.9,
        hybridScore: 0.9,
      },
      {
        chunkId: 'arr-1',
        topicId: 'arrays-1',
        topicTitle: 'Arrays',
        isPrimaryTopic: false,
        startLine: 3,
        endLine: 8,
        text: arraysText,
        semanticScore: 0.7,
        lexicalScore: 0.4,
        hybridScore: 0.42,
      },
    ])

    expect(formatted).toContain('[PRIMARY TOPIC | Linked Lists]')
    expect(formatted).toContain('[L11] A **linked list** connects nodes with `next` pointers.')
    expect(formatted).toContain('[L12] ### Traversal vs Head Insertion')
    expect(formatted).toContain('[L13] Head insertion takes O(1) time by updating pointers.')
    expect(formatted).toContain('[L14] Accessing the k-th element requires O(k) traversal.')
    expect(formatted).not.toContain('[L1] A **linked list**')
    expect(formatted).toContain('[RELATED CONTEXT | Arrays')
    expect(formatted).toContain('[L3] ## 1. Arrays')
    expect(formatted).toContain('[L5] ')
    expect(formatted).toContain('[L6] ```ts')
    expect(formatted).toContain('[L7] const first = arr[0];')

    const makeValidLinkedListsPayload = () => ({
      explanation:
        'Linked lists store values in separate nodes linked by next pointers, supporting O(1) head updates while requiring O(k) traversal to reach node k.',
      keyTerminology: ['linked list', 'next pointer', 'O(1)'],
      sourceCitations: [
        {
          lineRange: 'L11-L14',
          quote: 'A linked list connects nodes with next pointers. Traversal vs Head Insertion Head insertion takes O(1) time by updating pointers.',
        },
      ],
      questions: [
        {
          id: 'll-q1',
          difficulty: 'foundational',
          prompt: 'How fast is inserting a node at the head of a linked list?',
          options: [
            { id: 'a', label: 'A', text: 'O(1) time by updating pointers.' },
            { id: 'b', label: 'B', text: 'O(n) time due to contiguous element shifting.' },
            { id: 'c', label: 'C', text: 'O(log n) tree traversal.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Why does head insertion avoid shifting?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Only the head pointer and new node next pointer need updating.' },
            { id: 'r2', label: 'R2', text: 'All later nodes occupy contiguous slots.' },
            { id: 'r3', label: 'R3', text: 'It walks k nodes from the tail.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—head insertion updates pointers in O(1).',
            b: 'Shifting applies to contiguous arrays, not linked lists.',
            c: 'Tree traversal applies to hierarchical trees.',
          },
          perReasoningFeedback: {
            r1: 'Sound reasoning: pointer relinking runs in constant time.',
            r2: 'Linked nodes do not rely on contiguous slots.',
            r3: 'Singly linked lists insert at the head directly.',
          },
          sourceQuote: 'Head insertion takes O(1) time by updating pointers.',
        },
        {
          id: 'll-q2',
          difficulty: 'applied',
          prompt: 'A leaderboard tracks recent scores as linked nodes and needs to inspect the 25th score from the start. What runtime applies?',
          options: [
            { id: 'a', label: 'A', text: 'O(k) sequential traversal from the head.' },
            { id: 'b', label: 'B', text: 'O(1) base-pointer index arithmetic.' },
            { id: 'c', label: 'C', text: 'O(n) shifting of subsequent nodes.' },
          ],
          correctOptionId: 'a',
          reasoningPrompt: 'Why is sequential traversal necessary to reach score 25?',
          reasoningOptions: [
            { id: 'r1', label: 'R1', text: 'Linked nodes lack contiguous addresses so reaching element k requires stepping through k next references.' },
            { id: 'r2', label: 'R2', text: 'Reading a node must shift earlier scores.' },
            { id: 'r3', label: 'R3', text: 'Every node is stored in contiguous memory.' },
          ],
          correctReasoningId: 'r1',
          perOptionFeedback: {
            a: 'Correct—reaching the k-th node takes O(k) traversal.',
            b: 'Base-pointer indexing applies to arrays, not linked lists.',
            c: 'Traversal follows pointers without shifting elements.',
          },
          perReasoningFeedback: {
            r1: 'Accurate mechanism: non-contiguous pointer chains require O(k) hops.',
            r2: 'Reads never shift nodes.',
            r3: 'Contiguous memory belongs to arrays.',
          },
          sourceQuote: 'Accessing the k-th element requires O(k) traversal.',
        },
      ],
    })

    // 3 & 6. Markdown headings, bold, and inline code grounded in L11-L14 pass cleanly.
    const validRes = validateServerTopicPayload(makeValidLinkedListsPayload(), linkedListsText, {
      startLine: 11,
      endLine: 14,
    })
    expect(validRes.ok).toBe(true)

    // 4. Fabricated quote is rejected with safe diagnostic codes (INVALID_EXPLANATION_CITATION / UNGROUNDED_SOURCE_QUOTE).
    const badExplanationQuote = makeValidLinkedListsPayload()
    badExplanationQuote.sourceCitations = [{ lineRange: 'L11-L14', quote: 'Linked lists use contiguous CPU caches.' }]
    const expQuoteCheck = validateServerTopicPayload(badExplanationQuote, linkedListsText, {
      startLine: 11,
      endLine: 14,
    })
    expect(expQuoteCheck.ok).toBe(false)
    expect(expQuoteCheck.reasonCode).toBe('INVALID_EXPLANATION_CITATION')

    const badQuestionQuote = makeValidLinkedListsPayload()
    badQuestionQuote.questions[1].sourceQuote = 'Completely fabricated linked list sentence.'
    const qQuoteCheck = validateServerTopicPayload(badQuestionQuote, linkedListsText, {
      startLine: 11,
      endLine: 14,
    })
    expect(qQuoteCheck.ok).toBe(false)
    expect(qQuoteCheck.reasonCode).toBe('UNGROUNDED_SOURCE_QUOTE')

    // 5. Out-of-range or chunk-relative L1-L4 lineRange is rejected with INVALID_LINE_RANGE.
    const outOfRangePayload = makeValidLinkedListsPayload()
    outOfRangePayload.sourceCitations = [{ lineRange: 'L1-L4', quote: 'A linked list connects nodes with next pointers.' }]
    const rangeCheck = validateServerTopicPayload(outOfRangePayload, linkedListsText, {
      startLine: 11,
      endLine: 14,
    })
    expect(rangeCheck.ok).toBe(false)
    expect(rangeCheck.reasonCode).toBe('INVALID_LINE_RANGE')

    // 7. Quote from an unrelated topic (Trees / Arrays outside topic slice) is rejected when scoped to Linked Lists.
    const unrelatedTopicPayload = makeValidLinkedListsPayload()
    unrelatedTopicPayload.sourceCitations = [
      { lineRange: 'L11-L14', quote: 'A tree has a root node with hierarchical children.' },
    ]
    const unrelatedCheck = validateServerTopicPayload(unrelatedTopicPayload, linkedListsText, {
      startLine: 11,
      endLine: 14,
    })
    expect(unrelatedCheck.ok).toBe(false)
    expect(unrelatedCheck.reasonCode).toBe('INVALID_EXPLANATION_CITATION')

    // Invalid / empty topic source reports INVALID_TOPIC_SOURCE.
    expect(validateServerTopicPayload(makeValidLinkedListsPayload(), '   ', { startLine: 11, endLine: 14 }).reasonCode).toBe(
      'INVALID_TOPIC_SOURCE',
    )

    // Mocked end-to-end proxy test confirms safe diagnostic codes & counts without leaking secrets or course text.
    const outOfRangeHandler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'secret-never-log-me',
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(outOfRangePayload) }] } }],
          }),
      }) as unknown as typeof fetch,
    })
    const proxyRangeRes = await invokeProxy(
      outOfRangeHandler,
      'POST',
      '/api/ai/topic-study',
      {
        topicId: 'linked-lists-2',
        topicTitle: 'Linked Lists',
        keyTerms: ['linked list'],
        sourceText: linkedListsText,
        startLine: 11,
        endLine: 14,
      },
      { 'x-session-id': 'diag-sess' },
    )
    expect(proxyRangeRes.statusCode).toBe(502)
    expect(proxyRangeRes.json.error).toBe('INVALID_PROVIDER_RESPONSE')
    expect(proxyRangeRes.json.reasonCode).toBe('INVALID_LINE_RANGE')
    expect(proxyRangeRes.json.ragDiagnostics.lastValidationCode).toBe('INVALID_LINE_RANGE')
    expect(proxyRangeRes.json.ragDiagnostics.validationFailureCounts.INVALID_LINE_RANGE).toBe(1)
    expect(JSON.stringify(proxyRangeRes.json)).not.toContain('secret-never-log-me')
  })
})
