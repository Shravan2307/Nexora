import type { CourseAnalysis, CourseStudyPlan } from '../domain/courseAnalysis'
import type { UploadedCourseDocument } from '../domain/courseUpload'
import {
  TOPIC_STUDY_PROMPT_VERSION,
  validateTopicStudyPackage,
  type TopicCheckEvaluation,
  type TopicCheckResponse,
  type TopicStudyPackage,
} from '../domain/topicStudy'
import type {
  DiagnosticQuestionResponse,
  DifficultyLevel,
  ImprovementRecord,
  InterventionRecord,
  KnowledgeProfile,
  LearningGap,
  PersonalizedPath,
  PracticeAttempt,
  TopicDiagnosticResult,
} from '../domain/models'

export type {
  DifficultyLevel,
  ImprovementRecord,
  InterventionRecord,
  KnowledgeProfile,
  LearningGap,
  PersonalizedPath,
  PracticeAttempt,
  TopicDiagnosticResult,
  TopicStudyPackage,
}

export const TOPIC_STUDY_TIMEOUT_MS = 15_000
export const COURSE_ANALYSIS_TIMEOUT_MS = 30_000
export const COURSE_SESSION_STORAGE_KEY = 'Nexora.course.session.v1'

export interface ProxyHealthStatus {
  available: boolean
  reachable?: boolean
  mode?: string
  provider?: string
  model?: string
  liveProviderConnected?: boolean
  sessionLimit?: number
  remainingCalls?: number
  reason?: string
}

export interface TopicStudyRequestPayload {
  topicId: string
  topicTitle: string
  keyTerms: string[]
  sourceText: string
  startLine: number
  endLine: number
  cacheKey: string
}

export type ApiErrorCode =
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'LIMIT_REACHED'
  | 'INVALID_RESPONSE'
  | 'REQUEST_ERROR'
  | 'QUESTION_NOT_FOUND'

export type TopicStudyFetchResult =
  | { ok: true; data: TopicStudyPackage; cacheHit?: boolean }
  | { ok: false; code: ApiErrorCode; message: string }

export interface TopicQuestionResultRecord {
  questionId: string
  outcome: TopicCheckEvaluation['outcome']
  headline: string
  feedback: string
  sourceQuote: string
  selectedOptionId?: string
  selectedReasoningId?: string
  updatedAt: string
}

/**
 * Resolves the absolute API URL for a given path.
 *
 * Development: returns the path as-is so the Vite proxy (/) routes to the local backend.
 * Production: prepends VITE_API_BASE_URL so requests reach the deployed Render backend.
 * VITE_ variables are exposed to the browser; never put GEMINI_API_KEY or other secrets here.
 */
export const getApiUrl = (path: string): string => {
  const base = typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL).replace(/\/$/, '')
    : ''
  return base ? `${base}${path}` : path
}

export interface TopicProgressRecord {
  topicId: string
  questionResults: Record<string, TopicQuestionResultRecord>
  attemptsCount: number
  weakSignals: string[]
  masteryStatus: 'not_started' | 'in_progress' | 'needs_review' | 'mastered'
  recommendedNextStep: string
  updatedAt: string
}

export interface CourseProgressTopicSummary {
  topicId: string
  order: number
  title: string
  masteryStatus: 'not_started' | 'in_progress' | 'needs_review' | 'mastered'
  checksPassed: number
  checksAttempted: number
  weakSignals: string[]
  recommendedNextStep: string
}

export interface CourseProgressReport {
  totalTopics: number
  masteredCount: number
  needsReviewCount: number
  inProgressCount: number
  weakTopics: { topicId: string; title: string; signals: string[] }[]
  overallRecommendation: string
  topics: CourseProgressTopicSummary[]
}

export interface CourseStateResponse {
  course: UploadedCourseDocument | null
  plan: CourseStudyPlan | null
  topicPackages: Record<string, TopicStudyPackage>
  topicProgress: Record<string, TopicProgressRecord>
  report: CourseProgressReport
}

export type FetchLike = typeof fetch

const isAbortError = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: string }).name === 'AbortError')

export const getOrCreateCourseSessionId = (storage?: Pick<Storage, 'getItem' | 'setItem'>): string => {
  const fallback = `session-${Date.now()}`
  if (!storage) return fallback
  try {
    const existing = storage.getItem(COURSE_SESSION_STORAGE_KEY)
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) {
      return existing
    }
    const generated = `cf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    storage.setItem(COURSE_SESSION_STORAGE_KEY, generated)
    return generated
  } catch {
    return fallback
  }
}

const mapErrorResponse = async (
  response: Response,
  fallbackUnavailableMessage: string,
): Promise<{ code: ApiErrorCode; message: string }> => {
  const errBody = (await response.json().catch(() => ({}))) as { error?: string; message?: string }

  if (response.status === 429) {
    return {
      code: 'LIMIT_REACHED',
      message: errBody.message ?? 'Request limit reached. Cached content remains available.',
    }
  }
  if (response.status === 504) {
    return {
      code: 'TIMEOUT',
      message: errBody.message ?? 'Backend request timed out. Please try again.',
    }
  }
  if (response.status === 503 || (response.status >= 500 && !errBody.error)) {
    return {
      code: 'UNAVAILABLE',
      message: errBody.message ?? fallbackUnavailableMessage,
    }
  }
  if (errBody.error === 'QUESTION_NOT_FOUND') {
    return {
      code: 'QUESTION_NOT_FOUND',
      message:
        errBody.message
        ?? 'The server no longer has this topic’s questions (for example after a backend restart). They will be regenerated — please review your answers and submit again.',
    }
  }
  if (errBody.error === 'NO_RETRIEVAL_CONTEXT') {
    return {
      code: 'REQUEST_ERROR',
      message:
        errBody.message
        ?? 'No relevant passages could be retrieved for this topic in your uploaded course. Reopen your plan to verify the topic or upload more detailed notes.',
    }
  }
  if (errBody.error === 'INVALID_PROVIDER_RESPONSE') {
    return {
      code: 'INVALID_RESPONSE',
      message:
        errBody.message
        ?? 'The AI response did not pass source-grounding or question quality verification. No mock content was substituted—please retry.',
    }
  }
  return {
    code: 'REQUEST_ERROR',
    message: errBody.message ?? `Backend request failed with HTTP ${response.status}.`,
  }
}

export const checkAiProxyHealth = async (
  fetchImpl: FetchLike = fetch,
  sessionId = 'local-session',
): Promise<ProxyHealthStatus> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)

  try {
    const response = await fetchImpl(getApiUrl('/api/health'), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
      signal: controller.signal,
    })
    if (!response.ok) {
      const isProxyDown = response.status >= 500
      return {
        available: false,
        reachable: !isProxyDown,
        reason: isProxyDown
          ? 'Backend API server is not running. Start `npm run dev:api` to connect.'
          : `Backend health check returned HTTP ${response.status}.`,
      }
    }
    const payload = (await response.json()) as Partial<ProxyHealthStatus> & { aiAvailable?: boolean }
    return {
      available: Boolean(payload.aiAvailable),
      reachable: true,
      mode: payload.mode,
      provider: payload.provider,
      model: payload.model,
      liveProviderConnected: payload.liveProviderConnected,
      sessionLimit: payload.sessionLimit,
      remainingCalls: payload.remainingCalls,
      reason: payload.reason,
    }
  } catch {
    return {
      available: false,
      reachable: false,
      reason: 'Backend API server is not running. Start `npm run dev:api` to connect, or continue using the Stack vs. Queue demo.',
    }
  } finally {
    clearTimeout(timer)
  }
}

export const analyzeCourseViaApi = async (
  document: UploadedCourseDocument,
  options: {
    fetchImpl?: FetchLike
    sessionId?: string
    timeoutMs?: number
  } = {},
): Promise<
  | { ok: true; analysis: CourseAnalysis; plan: CourseStudyPlan; report: CourseProgressReport; remainingCalls?: number }
  | { ok: false; code: ApiErrorCode; message: string }
> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  const timeoutMs = options.timeoutMs ?? COURSE_ANALYSIS_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetchImpl(getApiUrl('/api/course/analyze'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({
        fileName: document.fileName,
        extension: document.extension,
        sizeBytes: document.sizeBytes,
        text: document.text,
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const mapped = await mapErrorResponse(
        response,
        'Backend API server is unavailable. Start `npm run dev:api` and retry course analysis.',
      )
      return { ok: false, ...mapped }
    }

    const data = (await response.json()) as {
      analysis?: CourseAnalysis
      plan?: CourseStudyPlan
      report?: CourseProgressReport
      remainingCalls?: number
    }
    if (!data?.analysis || !data?.plan || !Array.isArray(data.plan.topics) || !data.report) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Backend returned an invalid course analysis payload.' }
    }

    return {
      ok: true,
      analysis: data.analysis,
      plan: data.plan,
      report: data.report,
      remainingCalls: data.remainingCalls,
    }
  } catch (error) {
    if (isAbortError(error)) {
      return { ok: false, code: 'TIMEOUT', message: `Course analysis timed out after ${Math.round(timeoutMs / 1000)}s.` }
    }
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Backend API server is unavailable. Start `npm run dev:api` and retry course analysis.',
    }
  } finally {
    clearTimeout(timer)
  }
}

export const saveCoursePlanViaApi = async (
  plan: CourseStudyPlan,
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<
  | { ok: true; plan: CourseStudyPlan; report: CourseProgressReport }
  | { ok: false; code: ApiErrorCode; message: string }
> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl('/api/course/plan'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({ plan }),
    })
    if (!response.ok) {
      const mapped = await mapErrorResponse(response, 'Backend API server is unavailable to save study plan.')
      return { ok: false, ...mapped }
    }
    const data = (await response.json()) as { plan?: CourseStudyPlan; report?: CourseProgressReport }
    if (!data?.plan || !data?.report) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Backend returned an invalid study plan response.' }
    }
    return { ok: true, plan: data.plan, report: data.report }
  } catch {
    return { ok: false, code: 'UNAVAILABLE', message: 'Backend API server is unavailable to save study plan.' }
  }
}

export const requestTopicStudyPackage = async (
  payload: TopicStudyRequestPayload,
  options: {
    fetchImpl?: FetchLike
    sessionId?: string
    timeoutMs?: number
  } = {},
): Promise<TopicStudyFetchResult> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  const timeoutMs = options.timeoutMs ?? TOPIC_STUDY_TIMEOUT_MS

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetchImpl(getApiUrl('/api/ai/topic-study'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({
        topicId: payload.topicId,
        topicTitle: payload.topicTitle,
        keyTerms: payload.keyTerms,
        sourceText: payload.sourceText,
        startLine: payload.startLine,
        endLine: payload.endLine,
        cacheKey: payload.cacheKey,
        promptVersion: TOPIC_STUDY_PROMPT_VERSION,
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const mapped = await mapErrorResponse(
        response,
        'Backend API server is unavailable. Start `npm run dev:api` to generate topic lessons.',
      )
      return { ok: false, ...mapped }
    }

    const rawJson = (await response.json()) as Record<string, unknown>
    const validated = validateTopicStudyPackage(rawJson, payload.sourceText, payload.cacheKey, {
      startLine: payload.startLine,
      endLine: payload.endLine,
    })
    if (!validated.ok) {
      return {
        ok: false,
        code: 'INVALID_RESPONSE',
        message: validated.error,
      }
    }

    return { ok: true, data: validated.value, cacheHit: Boolean(rawJson.cacheHit) }
  } catch (error) {
    if (isAbortError(error)) {
      return {
        ok: false,
        code: 'TIMEOUT',
        message: `Study request timed out after ${Math.round(timeoutMs / 1000)}s. You can still review your uploaded source lines below.`,
      }
    }
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Backend API server is unavailable. Start `npm run dev:api` to generate topic lessons, or review your notes directly below.',
    }
  } finally {
    clearTimeout(timer)
  }
}

export const evaluateTopicAnswerViaApi = async (
  input: {
    topicId: string
    questionId: string
    cacheKey: string
    response: TopicCheckResponse
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<
  | {
    ok: true
    evaluation: TopicCheckEvaluation
    topicProgress: TopicProgressRecord
    report: CourseProgressReport
  }
  | { ok: false; code: ApiErrorCode; message: string }
> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl('/api/course/evaluate'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({
        topicId: input.topicId,
        questionId: input.questionId,
        cacheKey: input.cacheKey,
        selectedOptionId: input.response.selectedOptionId,
        selectedReasoningId: input.response.selectedReasoningId,
      }),
    })
    if (!response.ok) {
      const mapped = await mapErrorResponse(response, 'Backend API server is unavailable to evaluate your answer.')
      return { ok: false, ...mapped }
    }
    const data = (await response.json()) as {
      evaluation?: TopicCheckEvaluation
      topicProgress?: TopicProgressRecord
      report?: CourseProgressReport
    }
    if (!data?.evaluation || !data?.topicProgress || !data?.report) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Backend returned an invalid evaluation payload.' }
    }
    return {
      ok: true,
      evaluation: data.evaluation,
      topicProgress: data.topicProgress,
      report: data.report,
    }
  } catch {
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Backend API server is unavailable to evaluate your answer.',
    }
  }
}

export const fetchCourseStateViaApi = async (
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; state: CourseStateResponse } | { ok: false }> => {
  try {
    const response = await fetchImpl(getApiUrl('/api/course/state'), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const state = (await response.json()) as CourseStateResponse
    if (!state || typeof state !== 'object' || !state.report) return { ok: false }
    return { ok: true, state }
  } catch {
    return { ok: false }
  }
}

export const clearCourseStateViaApi = async (
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> => {
  try {
    const response = await fetchImpl(getApiUrl('/api/course/state'), {
      method: 'DELETE',
      headers: { 'x-session-id': sessionId },
    })
    return response.ok
  } catch {
    return false
  }
}

export interface DiagnosticStartResult {
  ok: true
  diagnostic: {
    startedAt: string
    completedAt: string | null
    topicResults: Record<string, unknown>
    isComplete: boolean
  }
  knowledgeProfile: KnowledgeProfile
  topics: Array<{ id: string; title: string }>
}

export interface DiagnosticSubmitResponse {
  ok: true
  evaluation: {
    foundational: TopicCheckEvaluation
    applied: TopicCheckEvaluation
  }
  topicId: string
  diagnosticResult: TopicDiagnosticResult
  knowledgeProfile: KnowledgeProfile
  diagnostic: {
    startedAt: string
    completedAt: string | null
    topicResults: Record<string, unknown>
    isComplete: boolean
  }
  report: CourseProgressReport
}

export const startDiagnosticViaApi = async (
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<
  | DiagnosticStartResult
  | { ok: false; code: ApiErrorCode; message: string }
> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl('/api/course/diagnostic/start'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({}),
    })
    if (!response.ok) {
      const mapped = await mapErrorResponse(response, 'Backend API server is unavailable to start diagnostic.')
      return { ok: false, ...mapped }
    }
    const data = (await response.json()) as DiagnosticStartResult
    if (!data?.diagnostic || !data?.knowledgeProfile) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Backend returned an invalid diagnostic start response.' }
    }
    return { ...data }
  } catch {
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Backend API server is unavailable to start diagnostic.',
    }
  }
}

export const submitDiagnosticViaApi = async (
  input: {
    topicId: string
    foundational: DiagnosticQuestionResponse
    applied: DiagnosticQuestionResponse
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<
  | DiagnosticSubmitResponse
  | { ok: false; code: ApiErrorCode; message: string }
> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl('/api/course/diagnostic/submit'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({
        topicId: input.topicId,
        foundational: input.foundational,
        applied: input.applied,
      }),
    })
    if (!response.ok) {
      const mapped = await mapErrorResponse(response, 'Backend API server is unavailable to submit diagnostic answers.')
      return { ok: false, ...mapped }
    }
    const data = (await response.json()) as DiagnosticSubmitResponse
    if (!data?.evaluation || !data?.diagnosticResult || !data?.knowledgeProfile) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Backend returned an invalid diagnostic submission response.' }
    }
    return { ...data }
  } catch {
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Backend API server is unavailable to submit diagnostic answers.',
    }
  }
}

export const fetchDiagnosticStateViaApi = async (
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; diagnostic: unknown; knowledgeProfile: KnowledgeProfile | null } | { ok: false }> => {
  try {
    const response = await fetchImpl(getApiUrl('/api/course/diagnostic/state'), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { diagnostic?: unknown; knowledgeProfile?: KnowledgeProfile | null }
    return { ok: true, diagnostic: data.diagnostic, knowledgeProfile: data.knowledgeProfile ?? null }
  } catch {
    return { ok: false }
  }
}

export const fetchKnowledgeProfileViaApi = async (
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; knowledgeProfile: KnowledgeProfile | null; diagnostic: unknown | null } | { ok: false }> => {
  try {
    const response = await fetchImpl(getApiUrl('/api/course/knowledge-profile'), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { knowledgeProfile?: KnowledgeProfile | null; diagnostic?: unknown | null }
    return { ok: true, knowledgeProfile: data.knowledgeProfile ?? null, diagnostic: data.diagnostic ?? null }
  } catch {
    return { ok: false }
  }
}

export const fetchRecommendationsViaApi = async (
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; path: PersonalizedPath } | { ok: false; code: ApiErrorCode; message: string }> => {
  try {
    const response = await fetchImpl(getApiUrl('/api/course/recommendations'), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) {
      const mapped = await mapErrorResponse(response, 'Backend API server is unavailable to fetch recommendations.')
      return { ok: false, ...mapped }
    }
    const data = (await response.json()) as { path?: PersonalizedPath }
    if (!data?.path) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Backend returned an invalid recommendations response.' }
    }
    return { ok: true, path: data.path }
  } catch {
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Backend API server is unavailable to fetch recommendations.',
    }
  }
}

export interface AdaptiveLearningGapResponse {
  ok: true
  gap: LearningGap
}

export interface AdaptiveInterventionResponse {
  ok: true
  intervention: InterventionRecord
}

export interface AdaptiveInterventionsListResponse {
  ok: true
  interventions: InterventionRecord[]
}

export interface AdaptivePracticeAttemptResponse {
  ok: true
  attempt: PracticeAttempt
}

export interface AdaptivePracticeAttemptsListResponse {
  ok: true
  attempts: PracticeAttempt[]
}

export interface AdaptiveDifficultyResponse {
  ok: true
  progression: {
    topicId: string
    currentLevel: DifficultyLevel
    previousLevel: DifficultyLevel | null
    reason: string
    foundationalCorrect: boolean
    appliedCorrect: boolean
    reasoningCorrect: boolean
    attemptCount: number
    lastUpdated: string
  }
}

export interface AdaptiveImprovementResponse {
  ok: true
  record: ImprovementRecord
}

const adaptiveFetch = async <T>(
  url: string,
  options: { method?: string; body?: unknown; sessionId?: string; fetchImpl?: FetchLike } = {},
): Promise<T> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl(url), {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
        ...(options.body ? {} : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    })
    if (!response.ok) {
      const errBody = (await response.json().catch(() => ({}))) as { error?: string; message?: string }
      return { ok: false, code: 'REQUEST_ERROR', message: errBody.message ?? `Backend request failed with HTTP ${response.status}.` } as unknown as T
    }
    return (await response.json()) as T
  } catch {
    return { ok: false, code: 'UNAVAILABLE', message: 'Backend API server is unavailable.' } as unknown as T
  }
}

export const recordLearningGapViaApi = async (
  input: {
    topicId: string
    topicTitle: string
    foundationalAnswerCorrect: boolean
    foundationalReasoningCorrect: boolean
    appliedAnswerCorrect: boolean
    appliedReasoningCorrect: boolean
    attemptCount?: number
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptiveLearningGapResponse | { ok: false; code: ApiErrorCode; message: string }> => {
  return adaptiveFetch<AdaptiveLearningGapResponse | { ok: false; code: ApiErrorCode; message: string }>(
    '/api/course/adaptive/learning-gap',
    {
      method: 'POST',
      body: input,
      sessionId: options.sessionId,
      fetchImpl: options.fetchImpl,
    },
  )
}

export const getLearningGapViaApi = async (
  topicId: string,
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<{ ok: true; gap: LearningGap | null } | { ok: false }> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl(`/api/course/adaptive/learning-gap/${topicId}`), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { gap?: LearningGap | null }
    return { ok: true, gap: data.gap ?? null }
  } catch {
    return { ok: false }
  }
}

export const recordInterventionViaApi = async (
  input: {
    topicId: string
    topicTitle?: string
    interventionType: InterventionRecord['interventionType']
    targetConcept?: string
    reason?: string
    recommendedActivity?: string
    expectedOutcome?: string
    id?: string
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptiveInterventionResponse | { ok: false; code: ApiErrorCode; message: string }> => {
  return adaptiveFetch<AdaptiveInterventionResponse | { ok: false; code: ApiErrorCode; message: string }>(
    '/api/course/adaptive/intervention',
    {
      method: 'POST',
      body: input,
      sessionId: options.sessionId,
      fetchImpl: options.fetchImpl,
    },
  )
}

export const getInterventionsViaApi = async (
  topicId: string,
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptiveInterventionsListResponse | { ok: false }> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl(`/api/course/adaptive/interventions/${topicId}`), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { interventions?: InterventionRecord[] }
    return { ok: true, interventions: data.interventions ?? [] }
  } catch {
    return { ok: false }
  }
}

export const completeInterventionViaApi = async (
  input: { topicId: string; interventionId: string },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptiveInterventionResponse | { ok: false; code: ApiErrorCode; message: string }> => {
  return adaptiveFetch<AdaptiveInterventionResponse | { ok: false; code: ApiErrorCode; message: string }>(
    '/api/course/adaptive/intervention/complete',
    {
      method: 'POST',
      body: input,
      sessionId: options.sessionId,
      fetchImpl: options.fetchImpl,
    },
  )
}

export const recordPracticeAttemptViaApi = async (
  input: {
    topicId: string
    questionId: string
    selectedOptionId?: string
    selectedReasoningId?: string
    outcome?: 'both_correct' | 'answer_only' | 'incorrect'
    answerCorrect?: boolean
    reasoningCorrect?: boolean
    gapType?: string
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptivePracticeAttemptResponse | { ok: false; code: ApiErrorCode; message: string }> => {
  return adaptiveFetch<AdaptivePracticeAttemptResponse | { ok: false; code: ApiErrorCode; message: string }>(
    '/api/course/adaptive/practice-attempt',
    {
      method: 'POST',
      body: input,
      sessionId: options.sessionId,
      fetchImpl: options.fetchImpl,
    },
  )
}

export const getPracticeAttemptsViaApi = async (
  topicId: string,
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptivePracticeAttemptsListResponse | { ok: false }> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl(`/api/course/adaptive/practice-attempts/${topicId}`), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { attempts?: PracticeAttempt[] }
    return { ok: true, attempts: data.attempts ?? [] }
  } catch {
    return { ok: false }
  }
}

export const recordDifficultyProgressionViaApi = async (
  input: {
    topicId: string
    foundationalCorrect: boolean
    appliedCorrect: boolean
    reasoningCorrect: boolean
    previousLevel?: DifficultyLevel
    attemptCount?: number
    repeatedMistakes?: number
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptiveDifficultyResponse | { ok: false; code: ApiErrorCode; message: string }> => {
  return adaptiveFetch<AdaptiveDifficultyResponse | { ok: false; code: ApiErrorCode; message: string }>(
    '/api/course/adaptive/difficulty',
    {
      method: 'POST',
      body: input,
      sessionId: options.sessionId,
      fetchImpl: options.fetchImpl,
    },
  )
}

export const getDifficultyProgressionViaApi = async (
  topicId: string,
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<{ ok: true; progression: AdaptiveDifficultyResponse['progression'] | null } | { ok: false }> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl(`/api/course/adaptive/difficulty/${topicId}`), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { progression?: AdaptiveDifficultyResponse['progression'] | null }
    return { ok: true, progression: data.progression ?? null }
  } catch {
    return { ok: false }
  }
}

export const recordImprovementRecordViaApi = async (
  input: {
    topicId: string
    topicTitle?: string
    baselineFoundationalCorrect: boolean
    baselineAppliedCorrect: boolean
    baselineReasoningCorrect: boolean
    currentFoundationalCorrect: boolean
    currentAppliedCorrect: boolean
    currentReasoningCorrect: boolean
    attemptsCount?: number
  },
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<AdaptiveImprovementResponse | { ok: false; code: ApiErrorCode; message: string }> => {
  return adaptiveFetch<AdaptiveImprovementResponse | { ok: false; code: ApiErrorCode; message: string }>(
    '/api/course/adaptive/improvement',
    {
      method: 'POST',
      body: input,
      sessionId: options.sessionId,
      fetchImpl: options.fetchImpl,
    },
  )
}

export const getImprovementRecordViaApi = async (
  topicId: string,
  options: { fetchImpl?: FetchLike; sessionId?: string } = {},
): Promise<{ ok: true; record: ImprovementRecord | null } | { ok: false }> => {
  const fetchImpl = options.fetchImpl ?? fetch
  const sessionId = options.sessionId ?? 'local-session'
  try {
    const response = await fetchImpl(getApiUrl(`/api/course/adaptive/improvement/${topicId}`), {
      method: 'GET',
      headers: { 'x-session-id': sessionId },
    })
    if (!response.ok) return { ok: false }
    const data = (await response.json()) as { record?: ImprovementRecord | null }
    return { ok: true, record: data.record ?? null }
  } catch {
    return { ok: false }
  }
}

export const clearAdaptiveLearningViaApi = async (
  sessionId: string,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> => {
  try {
    const response = await fetchImpl(getApiUrl('/api/course/adaptive/clear'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-id': sessionId,
      },
      body: JSON.stringify({}),
    })
    return response.ok
  } catch {
    return false
  }
}
