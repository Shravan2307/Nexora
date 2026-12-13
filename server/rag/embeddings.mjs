export const VERIFIED_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001'
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
export const MAX_GEMINI_EMBED_BATCH_SIZE = 100
export const DEFAULT_EMBED_BATCH_SIZE = 50
export const DEFAULT_MAX_EMBED_RESPONSE_BYTES = 8 * 1024 * 1024

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

// Gemini reports an invalid API key as HTTP 400 with reason API_KEY_INVALID
// (not 401/403), so auth failures must be detected from the error body too.
const isInvalidApiKeyErrorBody = (text) => /API_KEY_INVALID|API key not valid/i.test(typeof text === 'string' ? text : '')

const readErrorBodyText = async (response) => {
  if (!response || typeof response.text !== 'function') return ''
  return response.text().catch(() => '')
}

export const validateEmbeddingVector = (values, expectedDimensions = 0) => {
  if (!Array.isArray(values) || values.length === 0) {
    return { ok: false, message: 'Embedding vector is missing or empty.' }
  }
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i]
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { ok: false, message: `Embedding vector contains non-finite value at index ${i}.` }
    }
  }
  if (expectedDimensions > 0 && values.length !== expectedDimensions) {
    return {
      ok: false,
      message: `Embedding vector dimension mismatch (expected ${expectedDimensions}, received ${values.length}).`,
    }
  }
  return { ok: true, vector: values, dimensions: values.length }
}

const buildEmbedRequestItem = ({ text, taskType = 'RETRIEVAL_DOCUMENT', title }, model) => {
  const payload = {
    model: `models/${model}`,
    taskType,
    content: {
      parts: [{ text: String(text) }],
    },
  }
  if (taskType === 'RETRIEVAL_DOCUMENT' && isNonEmptyString(title)) {
    payload.title = title.trim().slice(0, 120)
  }
  return payload
}

const executeEmbedFetch = async (endpoint, bodyPayload, config) => {
  const fetchImpl = config.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      statusCode: 502,
      error: 'EMBEDDING_PROVIDER_UNAVAILABLE',
      message: 'Fetch client is unavailable for embeddings.',
      requestCount: 0,
    }
  }
  if (!isNonEmptyString(config.geminiApiKey)) {
    return {
      ok: false,
      statusCode: 503,
      error: 'EMBEDDING_NOT_CONFIGURED',
      message: 'GEMINI_API_KEY is not configured for embeddings.',
      requestCount: 0,
    }
  }

  const timeoutMs = Number(config.requestTimeoutMs || 15000)
  const maxBytes = Number(config.maxEmbedResponseBytes || DEFAULT_MAX_EMBED_RESPONSE_BYTES)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  let response
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.geminiApiKey,
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      return {
        ok: false,
        statusCode: 504,
        error: 'EMBEDDING_TIMEOUT',
        message: `Embedding request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        requestCount: 1,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      error: 'EMBEDDING_PROVIDER_UNAVAILABLE',
      message: 'Could not reach the Gemini embedding endpoint.',
      requestCount: 1,
    }
  }

  try {
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        statusCode: 502,
        error: 'EMBEDDING_AUTH_ERROR',
        message: 'Gemini embedding authentication failed. Check server API key configuration.',
        requestCount: 1,
      }
    }
    if (response.status === 429) {
      return {
        ok: false,
        statusCode: 429,
        error: 'EMBEDDING_RATE_LIMITED',
        message: 'Gemini embedding rate limit reached.',
        requestCount: 1,
      }
    }
    if (response.status === 400 && isInvalidApiKeyErrorBody(await readErrorBodyText(response))) {
      return {
        ok: false,
        statusCode: 502,
        error: 'EMBEDDING_AUTH_ERROR',
        message: 'Gemini embedding authentication failed. Check server API key configuration.',
        requestCount: 1,
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        statusCode: 502,
        error: 'EMBEDDING_PROVIDER_ERROR',
        message: `Gemini embedding endpoint returned HTTP ${response.status}.`,
        requestCount: 1,
      }
    }

    const rawText = await response.text()
    if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
      return {
        ok: false,
        statusCode: 502,
        error: 'EMBEDDING_RESPONSE_TOO_LARGE',
        message: `Embedding response exceeded the ${maxBytes}-byte safety limit.`,
        requestCount: 1,
      }
    }

    let json
    try {
      json = JSON.parse(rawText)
    } catch {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_EMBEDDING_RESPONSE',
        message: 'Embedding endpoint returned invalid JSON.',
        requestCount: 1,
      }
    }

    return { ok: true, json, requestCount: 1 }
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      return {
        ok: false,
        statusCode: 504,
        error: 'EMBEDDING_TIMEOUT',
        message: `Embedding request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        requestCount: 1,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      error: 'EMBEDDING_PROVIDER_UNAVAILABLE',
      message: 'Failed while reading embedding provider response.',
      requestCount: 1,
    }
  } finally {
    clearTimeout(timer)
  }
}

export const embedSingleContent = async ({ text, taskType = 'RETRIEVAL_QUERY', title }, config) => {
  if (!isNonEmptyString(text)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'EMPTY_EMBEDDING_INPUT',
      message: 'Cannot embed empty text.',
      requestCount: 0,
    }
  }

  const model = config.geminiEmbeddingModel || VERIFIED_GEMINI_EMBEDDING_MODEL
  const baseUrl = (config.geminiBaseUrl || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '')
  const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:embedContent`
  const payload = buildEmbedRequestItem({ text, taskType, title }, model)

  const res = await executeEmbedFetch(endpoint, payload, config)
  if (!res.ok) return res

  const values = res.json?.embedding?.values
  const validated = validateEmbeddingVector(values, Number(config.expectedDimensions || 0))
  if (!validated.ok) {
    return {
      ok: false,
      statusCode: 502,
      error: 'INVALID_EMBEDDING_RESPONSE',
      message: validated.message,
      requestCount: res.requestCount,
    }
  }

  return {
    ok: true,
    vector: validated.vector,
    dimensions: validated.dimensions,
    model,
    requestCount: res.requestCount,
  }
}

export const embedBatchContents = async (items, config) => {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      ok: true,
      vectors: [],
      dimensions: 0,
      model: config.geminiEmbeddingModel || VERIFIED_GEMINI_EMBEDDING_MODEL,
      requestCount: 0,
    }
  }

  for (let i = 0; i < items.length; i += 1) {
    if (!items[i] || !isNonEmptyString(items[i].text)) {
      return {
        ok: false,
        statusCode: 400,
        error: 'EMPTY_EMBEDDING_INPUT',
        message: `Embedding item at index ${i} has empty text.`,
        requestCount: 0,
      }
    }
  }

  const model = config.geminiEmbeddingModel || VERIFIED_GEMINI_EMBEDDING_MODEL
  const baseUrl = (config.geminiBaseUrl || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '')
  const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:batchEmbedContents`
  const batchSize = Math.min(
    MAX_GEMINI_EMBED_BATCH_SIZE,
    Math.max(1, Number(config.embedBatchSize || DEFAULT_EMBED_BATCH_SIZE)),
  )

  const allVectors = []
  let dimensions = Number(config.expectedDimensions || 0)
  let totalRequests = 0

  for (let start = 0; start < items.length; start += batchSize) {
    const slice = items.slice(start, start + batchSize)
    const body = {
      requests: slice.map((item) => buildEmbedRequestItem(item, model)),
    }

    const res = await executeEmbedFetch(endpoint, body, config)
    totalRequests += res.requestCount
    if (!res.ok) {
      return { ...res, requestCount: totalRequests }
    }

    const embeddings = res.json?.embeddings
    if (!Array.isArray(embeddings) || embeddings.length !== slice.length) {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_EMBEDDING_RESPONSE',
        message: `Batch embedding response count mismatch (expected ${slice.length}, received ${Array.isArray(embeddings) ? embeddings.length : 0}).`,
        requestCount: totalRequests,
      }
    }

    for (let j = 0; j < embeddings.length; j += 1) {
      const validated = validateEmbeddingVector(embeddings[j]?.values, dimensions)
      if (!validated.ok) {
        return {
          ok: false,
          statusCode: 502,
          error: 'INVALID_EMBEDDING_RESPONSE',
          message: validated.message,
          requestCount: totalRequests,
        }
      }
      if (dimensions === 0) {
        dimensions = validated.dimensions
      }
      allVectors.push(validated.vector)
    }
  }

  return {
    ok: true,
    vectors: allVectors,
    dimensions,
    model,
    requestCount: totalRequests,
  }
}
