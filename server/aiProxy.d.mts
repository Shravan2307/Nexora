export interface ProxyConfig {
  port?: number
  provider?: 'mock' | 'gemini' | string
  geminiApiKey?: string
  geminiModel?: string
  geminiEmbeddingModel?: string
  geminiBaseUrl?: string
  maxInputChars?: number
  maxAnalysisChars?: number
  maxOutputTokens?: number
  maxAnalysisOutputTokens?: number
  maxResponseBytes?: number
  maxEmbedResponseBytes?: number
  embedBatchSize?: number
  maxVectorChunks?: number
  maxIndexBytes?: number
  maxSessionCalls?: number
  maxGlobalCalls?: number
  requestTimeoutMs?: number
  storePath?: string
  courseStore?: unknown
  fetchImpl?: typeof fetch
}

export const VERIFIED_GEMINI_MODEL: string
export const VERIFIED_GEMINI_EMBEDDING_MODEL: string
export const DEFAULT_GEMINI_BASE_URL: string
export const MAX_COURSE_UPLOAD_BYTES: number
export const DEFAULT_PROXY_CONFIG: {
  port: number
  provider: string
  geminiApiKey: string
  geminiModel: string
  geminiEmbeddingModel: string
  geminiBaseUrl: string
  maxInputChars: number
  maxAnalysisChars: number
  maxOutputTokens: number
  maxAnalysisOutputTokens: number
  maxResponseBytes: number
  maxEmbedResponseBytes: number
  embedBatchSize: number
  maxVectorChunks: number
  maxIndexBytes: number
  maxSessionCalls: number
  maxGlobalCalls: number
  requestTimeoutMs: number
  storePath: string
}

export const TOPIC_STUDY_RESPONSE_SCHEMA: Record<string, unknown>

export function parseEnvContent(raw: string): Record<string, string>
export function loadServerEnvFile(cwd?: string, fileName?: string): Record<string, string>

export function buildMockTopicPackage(input: {
  topicId: string
  topicTitle: string
  keyTerms?: string[]
  sourceText: string
  startLine?: number
  endLine?: number
}): unknown

export function validateServerTopicPayload(
  pkg: unknown,
  sourceText: string,
  lineBounds?: { startLine: number; endLine: number },
): { ok: boolean; message?: string; reasonCode?: string }

export function callGeminiTopicStudy(
  requestData: {
    topicId: string
    topicTitle: string
    keyTerms: string[]
    sourceText: string
    retrievedContext?: string
    retrievalMode?: string
    startLine: number
    endLine: number
  },
  config: ProxyConfig,
): Promise<
  | { ok: true; data: Record<string, unknown>; usage?: Record<string, unknown> }
  | { ok: false; statusCode: number; error: string; message: string; reasonCode?: string }
>

export function createProxyHandler(
  customConfig?: ProxyConfig,
): (req: unknown, res: unknown) => Promise<void>

export function startProxyServer(customConfig?: ProxyConfig): unknown
