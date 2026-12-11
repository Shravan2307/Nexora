import type { CourseChunk } from './chunker.mjs'
import type { EmbeddingConfig } from './embeddings.mjs'

export const VECTOR_INDEX_VERSION: number
export const DEFAULT_MAX_INDEX_BYTES: number

export interface IndexedCourseChunk extends CourseChunk {
  embedding: number[]
  createdAt: string
}

export interface PersistentVectorIndex {
  version: number
  sessionId: string
  embeddingModel: string
  dimensions: number
  sourceHash: string
  createdAt: string
  chunks: IndexedCourseChunk[]
  topicQueries: Record<string, { queryText: string; embedding: number[]; createdAt: string }>
}

export interface VectorIndexBuildConfig extends EmbeddingConfig {
  chunkMinTokens?: number
  chunkMaxTokens?: number
  chunkOverlapTokens?: number
  maxVectorChunks?: number
  maxIndexBytes?: number
}

export function computeSourceHash(courseText: string): string

export function isVectorIndexValid(
  index: unknown,
  expected: { sessionId?: string; courseText?: string; embeddingModel?: string },
): boolean

export function buildSessionVectorIndex(
  input: {
    sessionId: string
    courseText: string
    topics: Array<{ id: string; title: string; subtopics?: string[]; keyTerms?: string[]; sourceSpan?: { startLine: number; endLine: number } }>
  },
  config?: VectorIndexBuildConfig,
): Promise<
  | { ok: true; vectorIndex: PersistentVectorIndex; embeddingRequestCount: number }
  | { ok: false; error: string; message: string; embeddingRequestCount: number; chunkCount: number }
>

export function ensureTopicQueryEmbeddings(
  vectorIndex: PersistentVectorIndex,
  topics: Array<{ id: string; title: string; subtopics?: string[]; keyTerms?: string[] }>,
  config?: EmbeddingConfig,
): Promise<
  | { ok: true; vectorIndex: PersistentVectorIndex; embeddingRequestCount: number; updatedCount: number }
  | { ok: false; error: string; message: string; embeddingRequestCount: number }
>

export function summarizeVectorIndexDiagnostics(
  vectorIndex: unknown,
  fallbackEmbeddingModel?: string,
): {
  vectorIndexExists: boolean
  indexVersion: number
  embeddingModel: string
  dimensions: number
  indexedChunkCount: number
  precomputedTopicQueries: number
  createdAt: string | null
}
