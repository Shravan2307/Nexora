import type {
  DifficultyLevel,
  DifficultyProgression,
} from './models'

const LEVEL_ORDER: Record<DifficultyLevel, number> = {
  foundation: 0,
  developing: 1,
  applied: 2,
  advanced: 3,
}

const levelLabel: Record<DifficultyLevel, string> = {
  foundation: 'Foundation',
  developing: 'Developing',
  applied: 'Applied',
  advanced: 'Advanced',
}

const shouldIncreaseDifficulty = (
  foundationalCorrect: boolean,
  appliedCorrect: boolean,
  reasoningCorrect: boolean,
  currentLevel: DifficultyLevel,
  attemptCount: number,
): boolean => {
  if (currentLevel === 'advanced') return false
  if (attemptCount < 2) return false
  if (!foundationalCorrect || !appliedCorrect || !reasoningCorrect) return false
  return true
}

const shouldDecreaseDifficulty = (
  foundationalCorrect: boolean,
  appliedCorrect: boolean,
  reasoningCorrect: boolean,
  currentLevel: DifficultyLevel,
  repeatedMistakes: number,
): DifficultyLevel | null => {
  if (currentLevel === 'foundation') return null
  if (!foundationalCorrect || !appliedCorrect || !reasoningCorrect) {
    if (repeatedMistakes >= 2) {
      const currentIdx = LEVEL_ORDER[currentLevel]
      return Object.entries(LEVEL_ORDER)
        .find(([, v]) => v === currentIdx - 1)?.[0] as DifficultyLevel | null
    }
  }
  return null
}

export const computeDifficultyProgression = (
  topicId: string,
  foundationalCorrect: boolean,
  appliedCorrect: boolean,
  reasoningCorrect: boolean,
  previous: DifficultyProgression | null,
  attemptCount: number,
  repeatedMistakes: number,
): DifficultyProgression => {
  const currentLevel = previous?.currentLevel ?? 'foundation'
  let nextLevel: DifficultyLevel = currentLevel
  let reason: string

  const increased = shouldIncreaseDifficulty(
    foundationalCorrect,
    appliedCorrect,
    reasoningCorrect,
    currentLevel,
    attemptCount,
  )

  const decreased = shouldDecreaseDifficulty(
    foundationalCorrect,
    appliedCorrect,
    reasoningCorrect,
    currentLevel,
    repeatedMistakes,
  )

  if (increased) {
    const currentIdx = LEVEL_ORDER[currentLevel]
    const next = Object.entries(LEVEL_ORDER)
      .find(([, v]) => v === currentIdx + 1)?.[0] as DifficultyLevel | null
    nextLevel = next ?? currentLevel
    reason = `Consistent correct answers and reasoning across ${attemptCount} attempts. Advanced to ${levelLabel[nextLevel]}.`
  } else if (decreased) {
    nextLevel = decreased
    reason = `Repeated mistakes detected. Adjusted to ${levelLabel[nextLevel]} for focused practice.`
  } else if (currentLevel === 'foundation' && foundationalCorrect && appliedCorrect && reasoningCorrect && attemptCount >= 2) {
    nextLevel = 'developing'
    reason = 'Demonstrated foundational understanding. Moved to Developing level.'
  } else if (!foundationalCorrect || !appliedCorrect || !reasoningCorrect) {
    reason = 'Performance indicates current level needs continued practice before advancement.'
  } else {
    reason = `Maintaining ${levelLabel[currentLevel]} level. Continue targeted practice.`
  }

  return {
    topicId,
    currentLevel: nextLevel,
    previousLevel: previous?.currentLevel ?? null,
    reason,
    foundationalCorrect,
    appliedCorrect,
    reasoningCorrect,
    attemptCount,
    lastUpdated: new Date().toISOString(),
  }
}

export const difficultyLabel = (level: DifficultyLevel): string => levelLabel[level]
