import type { CourseChunk } from './chunker.mjs'

export type RetrievalMode = 'hybrid' | 'lexical_fallback'

export interface RetrievedChunk {
  chunkId: string
  topicId: string
  topicTitle: string
  isPrimaryTopic: boolean
  startLine: number
  endLine: number
  text: string
  semanticScore: number
  lexicalScore: number
  hybridScore: number
}

export interface RetrievalOptions {
  topK?: number
  semanticWeight?: number
  lexicalWeight?: number
  relatedTopicPenalty?: number
  minRelatedScore?: number
  maxRelatedChunks?: number
}

export interface RetrievalResult {
  ok: boolean
  retrievalMode: RetrievalMode
  chunks: RetrievedChunk[]
  indexedChunkCount: number
  retrievedChunkCount: number
  latencyMs: number
  message?: string
}

export const DEFAULT_RETRIEVAL_TOP_K: number
export const DEFAULT_SEMANTIC_WEIGHT: number
export const DEFAULT_LEXICAL_WEIGHT: number
export const DEFAULT_RELATED_TOPIC_PENALTY: number
export const DEFAULT_MIN_RELATED_SCORE: number
export const DEFAULT_MAX_RELATED_CHUNKS: number

export function buildTopicRetrievalQuery(
  topic: { id: string; title: string; subtopics?: string[]; keyTerms?: string[] },
  intent?: string,
): string

export function cosineSimilarity(vecA: number[], vecB: number[]): number
export function tokenizeForLexical(text: string): string[]
export function computeLexicalScores(chunks: CourseChunk[], queryText: string): Map<string, number>
export function deduplicateRetrievedChunks(
  rankedChunks: RetrievedChunk[],
  overlapThreshold?: number,
): RetrievedChunk[]

export function retrieveRelevantChunks(input: {
  chunks: Array<CourseChunk & { embedding?: number[] }>
  selectedTopic: {
    id: string
    title: string
    subtopics?: string[]
    keyTerms?: string[]
    relationships?: Array<{ targetTopicId?: string }>
  }
  queryText?: string
  queryVector?: number[] | null
  retrievalMode?: RetrievalMode
  options?: RetrievalOptions
}): RetrievalResult

export function formatRetrievedContextPrompt(retrievedChunks: RetrievedChunk[]): string
