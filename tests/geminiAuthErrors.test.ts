import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { callGeminiCourseAnalysis } from '../server/courseAnalysisServer.mjs'
import { embedSingleContent } from '../server/rag/embeddings.mjs'
import { createProxyHandler } from '../server/aiProxy.mjs'

/**
 * Gemini reports an invalid API key as HTTP 400 with reason API_KEY_INVALID
 * (verified against the live Google endpoint), not 401/403. Every Gemini
 * call site must map that to a clear authentication error — never a generic
 * provider error, and never a silent mock fallback.
 */

const invalidKeyBody = JSON.stringify({
  error: {
    code: 400,
    message: 'API key not valid. Please pass a valid API key.',
    status: 'INVALID_ARGUMENT',
    details: [{ reason: 'API_KEY_INVALID' }],
  },
})

const fakeInvalidKeyFetch = (async () => ({
  status: 400,
  ok: false,
  text: async () => invalidKeyBody,
})) as unknown as typeof fetch

const geminiConfig = {
  fetchImpl: fakeInvalidKeyFetch,
  geminiApiKey: 'test-key-not-real',
  geminiModel: 'gemini-test-model',
  geminiEmbeddingModel: 'gemini-embedding-001',
  geminiBaseUrl: 'https://example.invalid/v1beta',
  requestTimeoutMs: 5000,
  maxResponseBytes: 32768,
  maxAnalysisChars: 30000,
  maxAnalysisOutputTokens: 2048,
}

describe('Gemini invalid-API-key (HTTP 400 API_KEY_INVALID) error mapping', () => {
  it('course analysis maps 400 API_KEY_INVALID to PROVIDER_AUTH_ERROR', async () => {
    const result = await callGeminiCourseAnalysis(
      { fileName: 'ds.md', text: '## Stacks\nA stack is LIFO.' },
      geminiConfig,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('PROVIDER_AUTH_ERROR')
      expect(result.message).toContain('authentication failed')
    }
  })

  it('embeddings map 400 API_KEY_INVALID to EMBEDDING_AUTH_ERROR', async () => {
    const result = await embedSingleContent({ text: 'hello', taskType: 'RETRIEVAL_QUERY' }, geminiConfig)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('EMBEDDING_AUTH_ERROR')
      expect(result.message).toContain('authentication failed')
    }
  })

  it('topic-study generation maps 400 API_KEY_INVALID to PROVIDER_AUTH_ERROR (no mock lesson)', async () => {
    const handler = createProxyHandler({
      provider: 'gemini',
      geminiApiKey: 'test-key-not-real',
      geminiModel: 'gemini-test-model',
      geminiBaseUrl: 'https://example.invalid/v1beta',
      fetchImpl: fakeInvalidKeyFetch,
      storePath: '',
    } as never)

    const invoke = async (method: string, url: string, body: unknown, headers: Record<string, string>) => {
      const payload = JSON.stringify(body)
      const req = Readable.from([Buffer.from(payload, 'utf8')]) as unknown as {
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

    const analyzed = await invoke('POST', '/api/course/analyze', {
      fileName: 'ds.md',
      extension: '.md',
      sizeBytes: 40,
      text: '## Stacks\nA stack is LIFO and push adds on top.',
    }, { 'x-session-id': 'auth-error-student' })
    expect(analyzed.statusCode).toBe(502)
    expect(analyzed.json.error).toBe('PROVIDER_AUTH_ERROR')
    expect(analyzed.json.plan).toBeUndefined()
  })

  it('non-auth HTTP 400 bodies are not mislabeled as auth errors', async () => {
    const otherBadRequestFetch = (async () => ({
      status: 400,
      ok: false,
      text: async () => JSON.stringify({ error: { message: 'Request payload was invalid.', status: 'INVALID_ARGUMENT' } }),
    })) as unknown as typeof fetch
    const result = await callGeminiCourseAnalysis(
      { fileName: 'ds.md', text: '## Stacks\nA stack is LIFO.' },
      { ...geminiConfig, fetchImpl: otherBadRequestFetch },
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('PROVIDER_ERROR')
    }
  })
})
