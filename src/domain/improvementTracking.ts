import type { ImprovementRecord } from './models'

export const buildImprovementRecord = (
  topicId: string,
  topicTitle: string,
  baselineFoundationalCorrect: boolean,
  baselineAppliedCorrect: boolean,
  baselineReasoningCorrect: boolean,
  currentFoundationalCorrect: boolean,
  currentAppliedCorrect: boolean,
  currentReasoningCorrect: boolean,
  attemptsCount: number,
): ImprovementRecord => {
  const improved =
    (currentFoundationalCorrect && !baselineFoundationalCorrect) ||
    (currentAppliedCorrect && !baselineAppliedCorrect) ||
    (currentReasoningCorrect && !baselineReasoningCorrect)

  return {
    topicId,
    topicTitle,
    baselineFoundationalCorrect,
    baselineAppliedCorrect,
    baselineReasoningCorrect,
    currentFoundationalCorrect,
    currentAppliedCorrect,
    currentReasoningCorrect,
    attemptsCount,
    improved,
    lastStudiedAt: new Date().toISOString(),
  }
}

export const formatImprovementDescription = (
  record: ImprovementRecord,
): string => {
  const parts: string[] = []

  if (!record.baselineFoundationalCorrect && record.currentFoundationalCorrect) {
    parts.push('foundational understanding improved from incorrect to correct')
  }
  if (!record.baselineAppliedCorrect && record.currentAppliedCorrect) {
    parts.push('applied understanding improved from incorrect to correct')
  }
  if (!record.baselineReasoningCorrect && record.currentReasoningCorrect) {
    parts.push('reasoning improved from incorrect to correct')
  }

  if (parts.length === 0) {
    if (record.improved) {
      return 'Performance maintained or improved across attempts.'
    }
    return 'No measurable improvement yet; continue targeted practice.'
  }

  return `Improvement: ${parts.join(', ')} across ${record.attemptsCount} attempt${record.attemptsCount === 1 ? '' : 's'}.`
}
