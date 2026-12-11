export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'

export interface EmbeddingConfig {
  geminiApiKey?: string
  geminiEmbeddingModel?: string
  geminiBaseUrl?: string
  requestTimeoutMs?: number
  maxEmbedResponseBytes?: number
  embedBatchSize?: number
  expectedDimensions?: number
  fetchImpl?: typeof fetch
}

export interface EmbedInputItem {
  text: string
  taskType?: EmbeddingTaskType
  title?: string
}

export const VERIFIED_GEMINI_EMBEDDING_MODEL: string
export const DEFAULT_GEMINI_BASE_URL: string
export const MAX_GEMINI_EMBED_BATCH_SIZE: number
export const DEFAULT_EMBED_BATCH_SIZE: number
export const DEFAULT_MAX_EMBED_RESPONSE_BYTES: number

export function validateEmbeddingVector(
  values: unknown,
  expectedDimensions?: number,
): { ok: true; vector: number[]; dimensions: number } | { ok: false; message: string }

export function embedSingleContent(
  input: EmbedInputItem,
  config: EmbeddingConfig,
): Promise<
  | { ok: true; vector: number[]; dimensions: number; model: string; requestCount: number }
  | { ok: false; statusCode: number; error: string; message: string; requestCount: number }
>

export function embedBatchContents(
  items: EmbedInputItem[],
  config: EmbeddingConfig,
): Promise<
  | { ok: true; vectors: number[][]; dimensions: number; model: string; requestCount: number }
  | { ok: false; statusCode: number; error: string; message: string; requestCount: number }
>
