import type { PersistentVectorIndex } from './rag/vectorIndex.mjs'

export interface CourseStoreOptions {
  storePath?: string
}

export function buildCourseProgressReport(session: unknown): Record<string, unknown>

export function createCourseStore(options?: CourseStoreOptions): {
  getSessionState(sessionId: string): Record<string, unknown>
  setAnalyzedCourse(sessionId: string, course: unknown, plan: unknown, vectorIndex?: PersistentVectorIndex | null): Record<string, unknown>
  getVectorIndex(sessionId: string): PersistentVectorIndex | null
  saveVectorIndex(sessionId: string, vectorIndex: PersistentVectorIndex | null): Record<string, unknown>
  clearVectorIndex(sessionId: string): Record<string, unknown>
  savePlan(sessionId: string, nextPlan: unknown): Record<string, unknown>
  getTopicPackage(sessionId: string, cacheKey: string): Record<string, unknown> | null
  saveTopicPackage(sessionId: string, cacheKey: string, pkg: unknown): unknown
  recordTopicEvaluation(sessionId: string, topicId: string, questionId: string, evaluation: unknown): Record<string, unknown>
  clearSession(sessionId: string): Record<string, unknown>
}
