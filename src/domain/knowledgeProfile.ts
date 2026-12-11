import type { KnowledgeProfile, TopicKnowledgeProfile, TopicDiagnosticResult } from './models'

export const emptyKnowledgeProfile = (
  sessionId: string,
  courseFileName: string,
): KnowledgeProfile => ({
  sessionId,
  courseFileName,
  diagnosticStartedAt: null,
  diagnosticCompletedAt: null,
  completionPercentage: 0,
  topicsAssessed: [],
  topicsNotAssessed: [],
  overallFoundationalCorrect: 0,
  overallFoundationalTotal: 0,
  overallAppliedCorrect: 0,
  overallAppliedTotal: 0,
  totalCorrectAnswers: 0,
  totalCorrectReasoning: 0,
  topicProfiles: {},
})

export const startDiagnostic = (
  profile: KnowledgeProfile,
  courseFileName: string,
): KnowledgeProfile => ({
  ...profile,
  courseFileName,
  diagnosticStartedAt: new Date().toISOString(),
  diagnosticCompletedAt: null,
})

export const recordDiagnosticResult = (
  profile: KnowledgeProfile,
  result: TopicDiagnosticResult,
): KnowledgeProfile => {
  const { foundational, applied } = result
  const existing = profile.topicProfiles[result.topicId]

  const topicProfile: TopicKnowledgeProfile = {
    topicId: result.topicId,
    topicTitle: result.topicTitle,
    baselineFoundationalResult: foundational.answerCorrect && foundational.reasoningCorrect
      ? 'correct'
      : 'incorrect',
    baselineAppliedResult: applied.answerCorrect && applied.reasoningCorrect
      ? 'correct'
      : 'incorrect',
    baselineAnswerCorrect: foundational.answerCorrect || applied.answerCorrect,
    baselineReasoningCorrect: foundational.reasoningCorrect || applied.reasoningCorrect,
    weakConcepts: existing?.weakConcepts || [],
    repeatedMisconceptions: existing?.repeatedMisconceptions || [],
    diagnosticAttempts: (existing?.diagnosticAttempts || 0) + 1,
    latestDiagnosticResult: result,
    postLearningMastery: existing?.postLearningMastery || 'not_started',
    lastStudiedAt: new Date().toISOString(),
  }

  const assessed = new Set(profile.topicsAssessed)
  assessed.add(result.topicId)

  const notAssessed = profile.topicsNotAssessed.filter((id) => id !== result.topicId)

  const foundationalCorrect =
    profile.overallFoundationalCorrect +
    (foundational.answerCorrect && foundational.reasoningCorrect ? 1 : 0)
  const appliedCorrect =
    profile.overallAppliedCorrect + (applied.answerCorrect && applied.reasoningCorrect ? 1 : 0)

  const totalTopics = assessed.size + notAssessed.length
  const completionPercentage =
    totalTopics > 0 ? Math.round((assessed.size / totalTopics) * 100) : 0

  return {
    ...profile,
    courseFileName: profile.courseFileName,
    diagnosticStartedAt: profile.diagnosticStartedAt || new Date().toISOString(),
    diagnosticCompletedAt:
      assessed.size === totalTopics && totalTopics > 0
        ? new Date().toISOString()
        : profile.diagnosticCompletedAt,
    completionPercentage,
    topicsAssessed: [...assessed],
    topicsNotAssessed: notAssessed,
    overallFoundationalCorrect: foundationalCorrect,
    overallFoundationalTotal: profile.overallFoundationalTotal + 1,
    overallAppliedCorrect: appliedCorrect,
    overallAppliedTotal: profile.overallAppliedTotal + 1,
    totalCorrectAnswers:
      profile.totalCorrectAnswers +
      (foundational.answerCorrect ? 1 : 0) +
      (applied.answerCorrect ? 1 : 0),
    totalCorrectReasoning:
      profile.totalCorrectReasoning +
      (foundational.reasoningCorrect ? 1 : 0) +
      (applied.reasoningCorrect ? 1 : 0),
    topicProfiles: {
      ...profile.topicProfiles,
      [result.topicId]: topicProfile,
    },
  }
}

export const markDiagnosticComplete = (profile: KnowledgeProfile): KnowledgeProfile => ({
  ...profile,
  diagnosticCompletedAt: new Date().toISOString(),
})

export const resetKnowledgeProfile = (sessionId: string): KnowledgeProfile =>
  emptyKnowledgeProfile(sessionId, '')

export const computeCompletionPercentage = (
  totalTopics: number,
  assessedCount: number,
): number => {
  if (totalTopics === 0) return 0
  return Math.round((assessedCount / totalTopics) * 100)
}

export const topicWeakConcepts = (profile: KnowledgeProfile, topicId: string): string[] => {
  const topicProfile = profile.topicProfiles[topicId]
  return topicProfile ? [...topicProfile.weakConcepts] : []
}
