import type { AttemptRecord, ProgressStore } from '../domain/models'

export const PROGRESS_STORAGE_KEY = 'Nexora.progress.v1'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const emptyProgress = (): ProgressStore => ({ version: 1, attempts: [] })

export const readProgress = (storage?: StorageLike): ProgressStore => {
  if (!storage) return emptyProgress()

  try {
    const raw = storage.getItem(PROGRESS_STORAGE_KEY)
    if (!raw) return emptyProgress()
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return emptyProgress()
    const candidate = parsed as Partial<ProgressStore>
    if (candidate.version !== 1 || !Array.isArray(candidate.attempts)) return emptyProgress()
    return { version: 1, attempts: candidate.attempts as AttemptRecord[] }
  } catch {
    return emptyProgress()
  }
}

export const saveProgress = (progress: ProgressStore, storage?: StorageLike) => {
  storage?.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress))
}

export const appendAttempt = (progress: ProgressStore, attempt: AttemptRecord): ProgressStore => ({
  version: 1,
  attempts: [...progress.attempts, attempt],
})

export const clearProgress = (storage?: StorageLike) => {
  storage?.removeItem(PROGRESS_STORAGE_KEY)
}
