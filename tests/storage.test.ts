import { describe, expect, it } from 'vitest'
import { appendAttempt, emptyProgress, PROGRESS_STORAGE_KEY, readProgress, saveProgress } from '../src/storage/progress'

describe('progress storage', () => {
  const createStorage = (initial?: string) => {
    let value = initial ?? null
    return {
      getItem: (_key: string) => value,
      setItem: (_key: string, next: string) => { value = next },
      removeItem: () => { value = null },
    }
  }

  it('returns an empty progress state when storage is absent or malformed', () => {
    expect(readProgress(createStorage())).toEqual(emptyProgress())
    expect(readProgress(createStorage('{not-json'))).toEqual(emptyProgress())
    expect(readProgress(createStorage(JSON.stringify({ version: 99, attempts: [] })))).toEqual(emptyProgress())
  })

  it('serializes and restores attempts using the versioned key', () => {
    const storage = createStorage()
    const attempt = { id: 'attempt-1', conceptId: 'stack-queue-behavior', startedAt: '2026-01-01', completedAt: '2026-01-01', questionResults: [], correctCount: 0, totalQuestions: 0, interventionProgress: { interventionId: 'review-stack-fifo', presented: true, attempted: true, responseId: '7', isCorrect: true, completed: true }, masteryResult: { status: 'passed' as const, questionResults: [{ questionId: 'sq-mastery-1', selectedOptionId: '8', selectedReasoningId: 'lifo-trace', isCorrect: true }], correctCount: 1, totalQuestions: 1, completedAt: '2026-01-01T00:02:00.000Z' } }
    const progress = appendAttempt(emptyProgress(), attempt)
    saveProgress(progress, storage)
    expect(storage.getItem(PROGRESS_STORAGE_KEY)).toContain('attempt-1')
    expect(readProgress(storage)).toEqual(progress)
  })

  it('continues to read older attempts without intervention fields', () => {
    const storage = createStorage(JSON.stringify({ version: 1, attempts: [{ id: 'legacy-attempt' }] }))
    expect(readProgress(storage).attempts[0]).toEqual({ id: 'legacy-attempt' })
    expect(readProgress(storage).attempts[0].interventionProgress).toBeUndefined()
    expect(readProgress(storage).attempts[0].masteryResult).toBeUndefined()
  })
})
