import { normalizeCitationText } from '../../shared/citationValidation.mjs'

export const DEFAULT_RETRIEVAL_TOP_K = 4
export const DEFAULT_SEMANTIC_WEIGHT = 0.65
export const DEFAULT_LEXICAL_WEIGHT = 0.35
export const DEFAULT_RELATED_TOPIC_PENALTY = 0.7
export const DEFAULT_MIN_RELATED_SCORE = 0.2
export const DEFAULT_MAX_RELATED_CHUNKS = 1

const LEXICAL_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'are', 'was',
  'were', 'what', 'when', 'where', 'which', 'how', 'why', 'using', 'used', 'such',
])

export const buildTopicRetrievalQuery = (topic, intent = 'lesson_and_applied_questions') => {
  if (!topic || typeof topic !== 'object') return ''
  const parts = [String(topic.title || '').trim()]
  if (Array.isArray(topic.subtopics) && topic.subtopics.length > 0) {
    parts.push(`Subtopics: ${topic.subtopics.join(', ')}`)
  }
  if (Array.isArray(topic.keyTerms) && topic.keyTerms.length > 0) {
    parts.push(`Key concepts: ${topic.keyTerms.join(', ')}`)
  }
  if (intent === 'lesson_and_applied_questions') {
    parts.push('Core mechanism, tradeoffs, concrete example, and practical scenario')
  } else if (typeof intent === 'string' && intent.trim()) {
    parts.push(intent.trim())
  }
  return parts.filter(Boolean).join('. ')
}

export const cosineSimilarity = (vecA, vecB) => {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0
  }
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < vecA.length; i += 1) {
    const a = vecA[i]
    const b = vecB[i]
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) {
      return 0
    }
    dot += a * b
    normA += a * a
    normB += b * b
  }
  if (normA <= 0 || normB <= 0) return 0
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB))
  return Math.max(-1, Math.min(1, raw))
}

export const tokenizeForLexical = (text) => {
  const normalized = normalizeCitationText(text)
  const matches = normalized.match(/[a-z0-9]+(?:\([a-z0-9+\s]+\)|[+#_-][a-z0-9]+)*/g) || []
  return matches.filter((token) => token.length >= 2 && !LEXICAL_STOPWORDS.has(token))
}

/**
 * Computes deterministic BM25-inspired lexical similarity normalized to [0, 1]
 * across the candidate chunk pool.
 */
export const computeLexicalScores = (chunks, queryText) => {
  const scores = new Map()
  const queryTokens = [...new Set(tokenizeForLexical(queryText))]
  if (queryTokens.length === 0 || !Array.isArray(chunks) || chunks.length === 0) {
    for (const chunk of chunks || []) scores.set(chunk.chunkId, 0)
    return scores
  }

  const chunkTokenLists = chunks.map((chunk) => ({
    chunkId: chunk.chunkId,
    tokens: tokenizeForLexical(`${chunk.topicTitle || ''} ${chunk.text || ''}`),
  }))

  const docCount = chunkTokenLists.length
  const dfMap = new Map()
  for (const term of queryTokens) {
    let df = 0
    for (const item of chunkTokenLists) {
      if (item.tokens.includes(term)) df += 1
    }
    dfMap.set(term, df)
  }

  let maxRawScore = 0
  const rawScores = new Map()
  for (const item of chunkTokenLists) {
    const tfMap = new Map()
    for (const token of item.tokens) {
      tfMap.set(token, (tfMap.get(token) || 0) + 1)
    }

    let raw = 0
    for (const term of queryTokens) {
      const tf = tfMap.get(term) || 0
      if (tf === 0) continue
      const df = dfMap.get(term) || 0
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5))
      const tfWeight = (tf * 1.5) / (tf + 0.5)
      raw += idf * tfWeight
    }
    rawScores.set(item.chunkId, raw)
    if (raw > maxRawScore) maxRawScore = raw
  }

  for (const chunk of chunks) {
    const raw = rawScores.get(chunk.chunkId) || 0
    scores.set(chunk.chunkId, maxRawScore > 0 ? Number((raw / maxRawScore).toFixed(4)) : 0)
  }
  return scores
}

const lineOverlapRatio = (a, b) => {
  const overlapStart = Math.max(a.startLine, b.startLine)
  const overlapEnd = Math.min(a.endLine, b.endLine)
  if (overlapEnd < overlapStart) return 0
  const overlapLines = overlapEnd - overlapStart + 1
  const minLength = Math.max(1, Math.min(a.endLine - a.startLine + 1, b.endLine - b.startLine + 1))
  return overlapLines / minLength
}

export const deduplicateRetrievedChunks = (rankedChunks, overlapThreshold = 0.85) => {
  const kept = []
  const seenNormalizedText = new Set()

  for (const chunk of rankedChunks) {
    const normText = normalizeCitationText(chunk.text)
    if (!normText || seenNormalizedText.has(normText)) continue

    const duplicatesSameSpan = kept.some(
      (existing) =>
        existing.topicId === chunk.topicId
        && lineOverlapRatio(existing, chunk) >= overlapThreshold
        && (existing.endLine - existing.startLine) >= (chunk.endLine - chunk.startLine),
    )
    if (duplicatesSameSpan) continue

    seenNormalizedText.add(normText)
    kept.push(chunk)
  }
  return kept
}

export const retrieveRelevantChunks = ({
  chunks = [],
  selectedTopic,
  queryText,
  queryVector = null,
  retrievalMode = 'hybrid',
  options = {},
}) => {
  const startedAt = Date.now()
  if (!selectedTopic || !selectedTopic.id || !Array.isArray(chunks) || chunks.length === 0) {
    return {
      ok: false,
      retrievalMode,
      chunks: [],
      indexedChunkCount: Array.isArray(chunks) ? chunks.length : 0,
      retrievedChunkCount: 0,
      latencyMs: Date.now() - startedAt,
      message: 'No indexed course chunks are available for retrieval.',
    }
  }

  const topK = Math.min(5, Math.max(1, Number(options.topK || DEFAULT_RETRIEVAL_TOP_K)))
  const semanticWeight = Number(options.semanticWeight ?? DEFAULT_SEMANTIC_WEIGHT)
  const lexicalWeight = Number(options.lexicalWeight ?? DEFAULT_LEXICAL_WEIGHT)
  const relatedPenalty = Number(options.relatedTopicPenalty ?? DEFAULT_RELATED_TOPIC_PENALTY)
  const minRelatedScore = Number(options.minRelatedScore ?? DEFAULT_MIN_RELATED_SCORE)
  const maxRelatedChunks = Math.max(0, Number(options.maxRelatedChunks ?? DEFAULT_MAX_RELATED_CHUNKS))

  const effectiveQuery = queryText || buildTopicRetrievalQuery(selectedTopic)
  const relatedTopicIds = new Set(
    Array.isArray(selectedTopic.relationships)
      ? selectedTopic.relationships
          .map((rel) => rel?.targetTopicId)
          .filter((id) => typeof id === 'string' && id !== selectedTopic.id)
      : [],
  )

  const scopedChunks = chunks.filter(
    (chunk) => chunk && (chunk.topicId === selectedTopic.id || relatedTopicIds.has(chunk.topicId)),
  )

  if (scopedChunks.length === 0) {
    return {
      ok: false,
      retrievalMode,
      chunks: [],
      indexedChunkCount: chunks.length,
      retrievedChunkCount: 0,
      latencyMs: Date.now() - startedAt,
      message: `No relevant course chunks matched topic "${selectedTopic.title}".`,
    }
  }

  const hasValidQueryVec =
    retrievalMode === 'hybrid'
    && Array.isArray(queryVector)
    && queryVector.length > 0
    && scopedChunks.some((chunk) => Array.isArray(chunk.embedding) && chunk.embedding.length === queryVector.length)

  const actualMode = hasValidQueryVec ? 'hybrid' : 'lexical_fallback'
  const lexicalScores = computeLexicalScores(scopedChunks, effectiveQuery)

  const scoredPrimary = []
  const scoredRelated = []

  for (const chunk of scopedChunks) {
    const isPrimaryTopic = chunk.topicId === selectedTopic.id
    const lexicalScore = lexicalScores.get(chunk.chunkId) || 0
    const rawCosine = hasValidQueryVec ? cosineSimilarity(queryVector, chunk.embedding) : 0
    const semanticScore = hasValidQueryVec ? Number(Math.max(0, rawCosine).toFixed(4)) : 0

    const combinedBase =
      actualMode === 'hybrid'
        ? semanticWeight * semanticScore + lexicalWeight * lexicalScore
        : lexicalScore

    const hybridScore = Number((isPrimaryTopic ? combinedBase : combinedBase * relatedPenalty).toFixed(4))
    const scoredItem = {
      chunkId: chunk.chunkId,
      topicId: chunk.topicId,
      topicTitle: chunk.topicTitle,
      isPrimaryTopic,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      text: chunk.text,
      semanticScore,
      lexicalScore,
      hybridScore,
    }

    if (isPrimaryTopic) {
      scoredPrimary.push(scoredItem)
    } else if (hybridScore >= minRelatedScore) {
      scoredRelated.push(scoredItem)
    }
  }

  scoredPrimary.sort((a, b) => b.hybridScore - a.hybridScore || a.startLine - b.startLine)
  scoredRelated.sort((a, b) => b.hybridScore - a.hybridScore || a.startLine - b.startLine)

  const dedupedPrimary = deduplicateRetrievedChunks(scoredPrimary)
  const dedupedRelated = deduplicateRetrievedChunks(scoredRelated)

  // Always reserve primary-topic slots first; allow at most maxRelatedChunks only if primary count leaves room.
  const primaryCap =
    dedupedPrimary.length > 0 && dedupedRelated.length > 0 && maxRelatedChunks > 0
      ? Math.max(1, topK - Math.min(maxRelatedChunks, dedupedRelated.length))
      : topK
  const chosenPrimary = dedupedPrimary.slice(0, primaryCap)
  const remainingSlots = Math.max(0, topK - chosenPrimary.length)
  const chosenRelated =
    chosenPrimary.length > 0
      ? dedupedRelated.slice(0, Math.min(maxRelatedChunks, remainingSlots))
      : dedupedRelated.slice(0, topK)

  const selected = [...chosenPrimary, ...chosenRelated]
  if (selected.length === 0) {
    return {
      ok: false,
      retrievalMode: actualMode,
      chunks: [],
      indexedChunkCount: chunks.length,
      retrievedChunkCount: 0,
      latencyMs: Date.now() - startedAt,
      message: `Retrieval found zero usable chunks for "${selectedTopic.title}".`,
    }
  }

  return {
    ok: true,
    retrievalMode: actualMode,
    chunks: selected,
    indexedChunkCount: chunks.length,
    retrievedChunkCount: selected.length,
    latencyMs: Date.now() - startedAt,
  }
}

export const formatRetrievedContextPrompt = (retrievedChunks) => {
  if (!Array.isArray(retrievedChunks) || retrievedChunks.length === 0) return ''
  return retrievedChunks
    .map((chunk) => {
      const startLine = Math.max(1, Number(chunk.startLine) || 1)
      const roleHeader = chunk.isPrimaryTopic
        ? `[PRIMARY TOPIC | ${chunk.topicTitle}]`
        : `[RELATED CONTEXT | ${chunk.topicTitle} — background context only; cite PRIMARY TOPIC lines for sourceCitations and sourceQuote]`
      const numberedLines = String(chunk.text ?? '')
        .split('\n')
        .map((line, idx) => `[L${startLine + idx}] ${line}`)
        .join('\n')
      return `${roleHeader}\n${numberedLines}`
    })
    .join('\n\n')
}
