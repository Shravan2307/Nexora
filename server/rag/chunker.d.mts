export interface CourseChunk {
  chunkId: string
  sessionId: string
  topicId: string
  topicTitle: string
  startLine: number
  endLine: number
  text: string
  tokenEstimate: number
}

export interface ChunkingOptions {
  minTokens?: number
  maxTokens?: number
  overlapTokens?: number
  maxChunks?: number
}

export interface ChunkingResult {
  chunks: CourseChunk[]
  totalTokens: number
  skippedEmptyTopics: number
  truncatedByLimit: boolean
}

export const DEFAULT_MIN_CHUNK_TOKENS: number
export const DEFAULT_MAX_CHUNK_TOKENS: number
export const DEFAULT_OVERLAP_TOKENS: number
export const DEFAULT_MAX_CHUNKS: number

export function estimateTokens(text: string): number

export function chunkCourseByTopics(
  input: {
    sessionId?: string
    courseText: string
    topics: Array<{
      id: string
      title: string
      sourceSpan?: { startLine: number; endLine: number }
    }>
  },
  options?: ChunkingOptions,
): ChunkingResult

export function createStandaloneTopicChunks(
  input: {
    sessionId?: string
    topicId: string
    topicTitle: string
    sourceText: string
    startLine?: number
  },
  options?: ChunkingOptions,
): ChunkingResult
