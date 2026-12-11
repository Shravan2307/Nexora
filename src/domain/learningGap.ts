import type {
  InterventionRecord,
  LearningGap,
  LearningGapType,
  TopicDiagnosticResult,
  TopicKnowledgeProfile,
} from './models'

const countPriorIncorrectAttempts = (
  topicProfile: TopicKnowledgeProfile | null | undefined,
): number => {
  if (!topicProfile) return 0
  return topicProfile.diagnosticAttempts
}

const hasRepeatedMisconception = (
  topicProfile: TopicKnowledgeProfile | null | undefined,
): boolean => {
  if (!topicProfile) return false
  return topicProfile.repeatedMisconceptions.length > 0
}

export const classifyLearningGap = (
  topicId: string,
  topicTitle: string,
  foundationalAnswerCorrect: boolean,
  foundationalReasoningCorrect: boolean,
  appliedAnswerCorrect: boolean,
  appliedReasoningCorrect: boolean,
  topicProfile: TopicKnowledgeProfile | null | undefined,
  attemptCount: number,
): LearningGap => {
  const foundationalCorrect = foundationalAnswerCorrect && foundationalReasoningCorrect
  const appliedCorrect = appliedAnswerCorrect && appliedReasoningCorrect
  const reasoningCorrect = foundationalReasoningCorrect && appliedReasoningCorrect
  const repeatedMisconception = hasRepeatedMisconception(topicProfile)

  let gapType: LearningGapType
  let reason: string

  if (!foundationalCorrect) {
    gapType = 'foundational_gap'
    reason = 'Foundational understanding needs work. Revisit the core concept and cited excerpt before attempting applications.'
  } else if (!appliedCorrect) {
    gapType = 'application_gap'
    reason = 'You understand the basic concept but struggle to apply it to new scenarios. Practice with targeted application questions.'
  } else if (!reasoningCorrect) {
    gapType = 'reasoning_gap'
    reason = 'Your answer is correct but your reasoning needs improvement. Review why the concept works.'
  } else if (repeatedMisconception) {
    gapType = 'repeated_misconception'
    reason = 'This concept has appeared as a repeated misconception across attempts. Targeted correction and practice are recommended.'
  } else {
    gapType = 'demonstrated_understanding'
    reason = 'Both foundational and applied checks pass. You can progress to the next suitable topic.'
  }

  return {
    topicId,
    topicTitle,
    gapType,
    reason,
    foundationalCorrect,
    appliedCorrect,
    reasoningCorrect,
    repeatedMisconception,
    attemptCount,
    identifiedAt: new Date().toISOString(),
  }
}

export const classifyFromDiagnosticResult = (
  topicId: string,
  topicTitle: string,
  result: TopicDiagnosticResult,
  topicProfile: TopicKnowledgeProfile | null | undefined,
): LearningGap => {
  return classifyLearningGap(
    topicId,
    topicTitle,
    result.foundational.answerCorrect,
    result.foundational.reasoningCorrect,
    result.applied.answerCorrect,
    result.applied.reasoningCorrect,
    topicProfile,
    result.attemptCount,
  )
}

export const gapNeedsIntervention = (gap: LearningGap): boolean => {
  return gap.gapType !== 'demonstrated_understanding'
}

export const gapInterventionType = (gap: LearningGap): InterventionRecord['interventionType'] => {
  switch (gap.gapType) {
    case 'foundational_gap':
      return 'review_concept'
    case 'application_gap':
      return 'practice_application'
    case 'reasoning_gap':
      return 'explain_reasoning'
    case 'repeated_misconception':
      return 'targeted_misconception'
    case 'demonstrated_understanding':
      return 'progress_to_next'
    default:
      return 'review_concept'
  }
}
