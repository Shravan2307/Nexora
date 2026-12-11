import crypto from 'node:crypto'
import { chunkCourseByTopics } from './chunker.mjs'
import {
  embedBatchContents,
  validateEmbeddingVector,
  VERIFIED_GEMINI_EMBEDDING_MODEL,
} from './embeddings.mjs'
import { buildTopicRetrievalQuery } from './retriever.mjs'

export const VECTOR_INDEX_VERSION = 1
export const DEFAULT_MAX_INDEX_BYTES = 16 * 1024 * 1024

export const computeSourceHash = (courseText) =>
  crypto.createHash('sha256').update(String(courseText || ''), 'utf8').digest('hex')

export const isVectorIndexValid = (index, { sessionId, courseText, embeddingModel }) => {
  if (!index || typeof index !== 'object') return false
  if (index.version !== VECTOR_INDEX_VERSION) return false
  if (sessionId && index.sessionId !== sessionId) return false
  if (courseText !== undefined && index.sourceHash !== computeSourceHash(courseText)) return false
  if (embeddingModel && index.embeddingModel !== embeddingModel) return false
  if (!Number.isInteger(index.dimensions) || index.dimensions <= 0) return false
  if (!Array.isArray(index.chunks) || index.chunks.length === 0) return false

  return index.chunks.every(
    (chunk) =>
      Boolean(chunk)
      && typeof chunk.text === 'string'
      && chunk.text.trim().length > 0
      && validateEmbeddingVector(chunk.embedding, index.dimensions).ok,
  )
}

export const buildSessionVectorIndex = async ({ sessionId, courseText, topics }, config = {}) => {
  const embeddingModel = config.geminiEmbeddingModel || VERIFIED_GEMINI_EMBEDDING_MODEL
  const chunking = chunkCourseByTopics(
    { sessionId, courseText, topics },
    {
      minTokens: config.chunkMinTokens,
      maxTokens: config.chunkMaxTokens,
      overlapTokens: config.chunkOverlapTokens,
      maxChunks: config.maxVectorChunks,
    },
  )

  if (chunking.truncatedByLimit) {
    return {
      ok: false,
      error: 'TOO_MANY_CHUNKS',
      message: 'Course produced more chunks than allowed for indexing.',
      embeddingRequestCount: 0,
      chunkCount: chunking.chunks.length,
    }
  }

  if (chunking.chunks.length === 0) {
    return {
      ok: false,
      error: 'NO_CHUNKS',
      message: 'Course produced no non-empty chunks to index.',
      embeddingRequestCount: 0,
      chunkCount: 0,
    }
  }

  const chunkItems = chunking.chunks.map((chunk) => ({
    text: chunk.text,
    taskType: 'RETRIEVAL_DOCUMENT',
    title: chunk.topicTitle,
  }))

  const chunkEmbedRes = await embedBatchContents(chunkItems, {
    ...config,
    geminiEmbeddingModel: embeddingModel,
  })
  let totalEmbeddingRequests = chunkEmbedRes.requestCount || 0

  if (!chunkEmbedRes.ok) {
    return {
      ok: false,
      error: chunkEmbedRes.error,
      message: chunkEmbedRes.message,
      embeddingRequestCount: totalEmbeddingRequests,
      chunkCount: chunking.chunks.length,
    }
  }

  const validTopics = Array.isArray(topics)
    ? topics.filter((topic) => topic && typeof topic.id === 'string' && typeof topic.title === 'string' && topic.title.trim())
    : []
  const queryItems = validTopics.map((topic) => ({
    text: buildTopicRetrievalQuery(topic),
    taskType: 'RETRIEVAL_QUERY',
  }))

  let queryVectors = []
  if (queryItems.length > 0) {
    const queryEmbedRes = await embedBatchContents(queryItems, {
      ...config,
      geminiEmbeddingModel: embeddingModel,
      expectedDimensions: chunkEmbedRes.dimensions,
    })
    totalEmbeddingRequests += queryEmbedRes.requestCount || 0
    if (!queryEmbedRes.ok) {
      return {
        ok: false,
        error: queryEmbedRes.error,
        message: queryEmbedRes.message,
        embeddingRequestCount: totalEmbeddingRequests,
        chunkCount: chunking.chunks.length,
      }
    }
    queryVectors = queryEmbedRes.vectors
  }

  const now = new Date().toISOString()
  const indexedChunks = chunking.chunks.map((chunk, idx) => ({
    ...chunk,
    embedding: chunkEmbedRes.vectors[idx],
    createdAt: now,
  }))

  const topicQueries = {}
  validTopics.forEach((topic, idx) => {
    if (Array.isArray(queryVectors[idx])) {
      topicQueries[topic.id] = {
        queryText: queryItems[idx].text,
        embedding: queryVectors[idx],
        createdAt: now,
      }
    }
  })

  const vectorIndex = {
    version: VECTOR_INDEX_VERSION,
    sessionId,
    embeddingModel,
    dimensions: chunkEmbedRes.dimensions,
    sourceHash: computeSourceHash(courseText),
    createdAt: now,
    chunks: indexedChunks,
    topicQueries,
  }

  const maxIndexBytes = Number(config.maxIndexBytes || DEFAULT_MAX_INDEX_BYTES)
  if (Buffer.byteLength(JSON.stringify(vectorIndex), 'utf8') > maxIndexBytes) {
    return {
      ok: false,
      error: 'INDEX_TOO_LARGE',
      message: `Serialized vector index exceeds the ${maxIndexBytes}-byte storage limit.`,
      embeddingRequestCount: totalEmbeddingRequests,
      chunkCount: indexedChunks.length,
    }
  }

  return {
    ok: true,
    vectorIndex,
    embeddingRequestCount: totalEmbeddingRequests,
  }
}

export const ensureTopicQueryEmbeddings = async (vectorIndex, topics = [], config = {}) => {
  if (!vectorIndex || !Array.isArray(topics) || topics.length === 0) {
    return { ok: true, vectorIndex, embeddingRequestCount: 0, updatedCount: 0 }
  }

  const existingQueries = vectorIndex.topicQueries || {}
  const missing = []
  for (const topic of topics) {
    if (!topic || !topic.id || !topic.title) continue
    const queryText = buildTopicRetrievalQuery(topic)
    const cached = existingQueries[topic.id]
    if (
      cached
      && cached.queryText === queryText
      && validateEmbeddingVector(cached.embedding, vectorIndex.dimensions).ok
    ) {
      continue
    }
    missing.push({ topicId: topic.id, queryText })
  }

  if (missing.length === 0) {
    return { ok: true, vectorIndex, embeddingRequestCount: 0, updatedCount: 0 }
  }

  const res = await embedBatchContents(
    missing.map((item) => ({ text: item.queryText, taskType: 'RETRIEVAL_QUERY' })),
    {
      ...config,
      geminiEmbeddingModel: vectorIndex.embeddingModel,
      expectedDimensions: vectorIndex.dimensions,
    },
  )
  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      message: res.message,
      embeddingRequestCount: res.requestCount || 0,
    }
  }

  const now = new Date().toISOString()
  const nextTopicQueries = { ...existingQueries }
  missing.forEach((item, idx) => {
    nextTopicQueries[item.topicId] = {
      queryText: item.queryText,
      embedding: res.vectors[idx],
      createdAt: now,
    }
  })

  return {
    ok: true,
    vectorIndex: {
      ...vectorIndex,
      topicQueries: nextTopicQueries,
    },
    embeddingRequestCount: res.requestCount || 0,
    updatedCount: missing.length,
  }
}

export const summarizeVectorIndexDiagnostics = (
  vectorIndex,
  fallbackEmbeddingModel = VERIFIED_GEMINI_EMBEDDING_MODEL,
) => {
  const valid = Boolean(
    vectorIndex
    && typeof vectorIndex === 'object'
    && vectorIndex.version === VECTOR_INDEX_VERSION
    && Array.isArray(vectorIndex.chunks)
    && vectorIndex.chunks.length > 0
    && Number.isInteger(vectorIndex.dimensions)
    && vectorIndex.dimensions > 0,
  )

  return {
    vectorIndexExists: valid,
    indexVersion: valid ? vectorIndex.version : VECTOR_INDEX_VERSION,
    embeddingModel: valid ? vectorIndex.embeddingModel : fallbackEmbeddingModel,
    dimensions: valid ? vectorIndex.dimensions : 0,
    indexedChunkCount: valid ? vectorIndex.chunks.length : 0,
    precomputedTopicQueries: valid ? Object.keys(vectorIndex.topicQueries || {}).length : 0,
    createdAt: valid ? vectorIndex.createdAt : null,
  }
}
