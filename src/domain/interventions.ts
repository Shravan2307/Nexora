import type {
  DiagnosticResult,
  InterventionRecord,
  LearningGap,
} from './models'

export interface Intervention {
  id: string
  visual: 'stack' | 'queue' | 'trace'
  title: string
  misconceptionId?: string
  misconception: string
  whyIncorrect: string
  correctUnderstanding: string
  example: string
  exercise: {
    prompt: string
    options: Array<{ id: string; label: string; text: string }>
    correctFeedback: string
    incorrectFeedback: string
  }
}

export const interventions: Intervention[] = [
  {
    id: 'review-stack-fifo',
    visual: 'stack',
    misconceptionId: 'stack-is-fifo',
    title: 'Stack: last in, first out',
    misconception: 'You treated the stack like a queue, removing the oldest item first.',
    whyIncorrect: 'A stack is LIFO. The most recently pushed item is on top and is removed first.',
    correctUnderstanding: 'Push adds to the top; pop removes from the top. Track the top after every operation.',
    example: 'Push A, push B, pop → B leaves. The stack now contains only A.',
    exercise: {
      prompt: 'A stack starts empty. Push X, push Y, pop once. What is removed?',
      options: [
        { id: 'x', label: 'X', text: 'X' },
        { id: 'y', label: 'Y', text: 'Y' },
        { id: 'none', label: '∅', text: 'Nothing' },
      ],
      correctFeedback: 'Correct. Y was pushed last and is on top, so pop removes Y.',
      incorrectFeedback: 'Not quite. Remember: a stack removes the newest item first.',
    },
  },
  {
    id: 'review-queue-lifo',
    visual: 'queue',
    misconceptionId: 'queue-is-lifo',
    title: 'Queue: first in, first out',
    misconception: 'You treated the queue like a stack, removing the newest item first.',
    whyIncorrect: 'A queue is FIFO. The item that has been waiting longest is at the front and leaves first.',
    correctUnderstanding: 'Enqueue adds to the back; dequeue removes from the front. Track the front after every operation.',
    example: 'Enqueue 1, enqueue 2, enqueue 3, dequeue → 1 leaves. The queue now holds 2, 3.',
    exercise: {
      prompt: 'A queue receives 10, then 20, then 30. One dequeue occurs. What leaves?',
      options: [
        { id: '10', label: '10', text: '10' },
        { id: '20', label: '20', text: '20' },
        { id: '30', label: '30', text: '30' },
      ],
      correctFeedback: 'Correct. 10 entered first and is at the front, so dequeue removes 10.',
      incorrectFeedback: 'Not quite. A queue removes the item that has been waiting the longest.',
    },
  },
  {
    id: 'clarify-stack-queue',
    visual: 'trace',
    title: 'Stack vs. queue: trace each operation',
    misconception: 'Unclear which structure behavior applies.',
    whyIncorrect: 'The answers do not consistently point to either LIFO or FIFO reasoning.',
    correctUnderstanding: 'Apply each operation in order. Stacks remove the newest item; queues remove the oldest waiting item.',
    example: 'Stack: push 4, push 6, pop → 6 removed, 4 remains. Queue: enqueue 4, enqueue 6, dequeue → 4 removed, 6 remains.',
    exercise: {
      prompt: 'Which structure removes the item that was added most recently?',
      options: [
        { id: 'stack', label: 'Stack', text: 'Stack' },
        { id: 'queue', label: 'Queue', text: 'Queue' },
        { id: 'both', label: 'Both', text: 'Both' },
      ],
      correctFeedback: 'Correct. A stack uses LIFO: the most recently added item is removed first.',
      incorrectFeedback: 'Not quite. A stack removes the newest item (LIFO); a queue removes the oldest (FIFO).',
    },
  },
]

const CORRECT_RESPONSE_IDS: Record<string, string> = {
  'review-stack-fifo': '7',
  'review-queue-lifo': '10',
  'clarify-stack-queue': 'stack',
}

export const recordInterventionAttempt = (
  intervention: Intervention,
  responseId: string,
  previousProgress?: { responseId?: string; isCorrect?: boolean; completed?: boolean },
): { interventionId: string; presented: boolean; attempted: boolean; responseId: string; isCorrect: boolean; completed: boolean } => {
  const correctResponseId = CORRECT_RESPONSE_IDS[intervention.id]
  const isResponseCorrect = responseId === correctResponseId

  return {
    interventionId: intervention.id,
    presented: true,
    attempted: true,
    responseId,
    isCorrect: isResponseCorrect,
    completed: isResponseCorrect || Boolean(previousProgress?.completed),
  }
}

export const selectIntervention = (diagnosis: DiagnosticResult): Intervention => {
  if (diagnosis.status === 'diagnosed' && diagnosis.primary) {
    const misconceptionId = diagnosis.primary.misconceptionId
    if (misconceptionId === 'queue-is-lifo') {
      return interventions.find((item) => item.id === 'review-queue-lifo')!
    }
    if (misconceptionId === 'stack-is-fifo') {
      return interventions.find((item) => item.id === 'review-stack-fifo')!
    }
  }
  return interventions.find((item) => item.id === 'clarify-stack-queue')!
}

// Phase 3 adaptive intervention engine

const makeInterventionId = (topicId: string, interventionType: string, timestamp: string): string => {
  return `int_${topicId}_${interventionType}_${timestamp}`
}

export const buildInterventionFromGap = (
  gap: LearningGap,
  existingInterventions: InterventionRecord[] = [],
): InterventionRecord => {
  const interventionType = gapInterventionType(gap)

  const hasPendingForSameGap = existingInterventions.some(
    (int) => int.interventionType === interventionType && int.completionStatus === 'pending',
  )

  if (hasPendingForSameGap) {
    return existingInterventions.find(
      (int) => int.interventionType === interventionType && int.completionStatus === 'pending',
    )!
  }

  const intervention: InterventionRecord = {
    id: makeInterventionId(gap.topicId, interventionType, new Date().toISOString()),
    topicId: gap.topicId,
    topicTitle: gap.topicTitle,
    interventionType,
    targetConcept: gap.topicTitle,
    reason: gap.reason,
    recommendedActivity: '',
    expectedOutcome: '',
    completionStatus: 'pending',
    completedAt: null,
  }

  switch (gap.gapType) {
    case 'foundational_gap':
      intervention.recommendedActivity = 'Review the concept explanation and cited source lines for this topic.'
      intervention.expectedOutcome = 'Foundational understanding demonstrates both answer and reasoning correctness.'
      break
    case 'application_gap':
      intervention.recommendedActivity = 'Practice with a new scenario-based question applying the concept.'
      intervention.expectedOutcome = 'Applied understanding demonstrates correct answer and reasoning in an unfamiliar scenario.'
      break
    case 'reasoning_gap':
      intervention.recommendedActivity = 'Explain why the correct answer works using the cited source evidence.'
      intervention.expectedOutcome = 'Reasoning selection correctly explains the underlying principle.'
      break
    case 'repeated_misconception':
      intervention.recommendedActivity = 'Targeted correction: review the misconception and complete corrected practice.'
      intervention.expectedOutcome = 'Repeated misconception resolved; both checks pass on retry.'
      break
    case 'demonstrated_understanding':
      intervention.recommendedActivity = 'Progress to the next suitable topic in your learning path.'
      intervention.expectedOutcome = 'Ready to advance to the next topic.'
      break
  }

  return intervention
}

export const markInterventionComplete = (
  intervention: InterventionRecord,
): InterventionRecord => ({
  ...intervention,
  completionStatus: 'completed',
  completedAt: new Date().toISOString(),
})

export const markInterventionSkipped = (
  intervention: InterventionRecord,
): InterventionRecord => ({
  ...intervention,
  completionStatus: 'skipped',
  completedAt: new Date().toISOString(),
})

const gapInterventionType = (gap: LearningGap): InterventionRecord['interventionType'] => {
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
