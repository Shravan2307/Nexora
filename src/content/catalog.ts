import type { ContentCatalog, MisconceptionRule } from '../domain/models'

export const misconceptionRules: MisconceptionRule[] = [
  {
    id: 'stack-is-fifo',
    label: 'Treating a stack like a queue',
    description: 'You are applying first-in, first-out reasoning to a stack. A stack removes the newest item first.',
    prerequisiteIds: ['lifo'],
    threshold: 3,
    evidence: [
      { questionId: 'sq-diagnostic-1', selectedOptionId: 'a', selectedReasoningId: 'first-in', weight: 3, explanation: 'You removed A and named first-in, first-out for a stack.' },
      { questionId: 'sq-diagnostic-3', selectedReasoningId: 'oldest', weight: 2, explanation: 'You treated the earliest pushed value as the stack top.' },
    ],
  },
  {
    id: 'queue-is-lifo',
    label: 'Treating a queue like a stack',
    description: 'You are applying last-in, first-out reasoning to a queue. A queue removes the oldest waiting item first.',
    prerequisiteIds: ['fifo'],
    threshold: 3,
    evidence: [
      { questionId: 'sq-diagnostic-2', selectedOptionId: '3', selectedReasoningId: 'last-in', weight: 3, explanation: 'You removed 3 and named last-in, first-out for a queue.' },
      { questionId: 'sq-diagnostic-2', selectedReasoningId: 'last-in', weight: 1, explanation: 'You described the queue with last-in, first-out language.' },
    ],
  },
  {
    id: 'top-is-oldest',
    label: 'Assuming the oldest item stays on top',
    description: 'You are tracking insertion age instead of the top position. The top is the most recently pushed item that has not been removed.',
    prerequisiteIds: ['lifo'],
    threshold: 3,
    evidence: [
      { questionId: 'sq-diagnostic-1', selectedOptionId: 'a', weight: 2, explanation: 'You selected the oldest pushed value as the item removed from the top.' },
      { questionId: 'sq-diagnostic-3', selectedOptionId: '4', selectedReasoningId: 'oldest', weight: 3, explanation: 'You kept the oldest value on top after the operations.' },
    ],
  },
  {
    id: 'operation-order-ignored',
    label: 'Skipping an operation while tracing',
    description: 'You are predicting the structure without applying every operation in sequence. Each push and pop changes the next state.',
    prerequisiteIds: ['operation-tracing'],
    threshold: 3,
    evidence: [
      { questionId: 'sq-diagnostic-3', selectedOptionId: '6', selectedReasoningId: 'ignore-pop', weight: 3, explanation: 'You kept 6 on top after the pop that removes it.' },
      { questionId: 'sq-diagnostic-3', selectedReasoningId: 'ignore-pop', weight: 1, explanation: 'You explicitly separated the pop from the final state.' },
    ],
  },
]

export const catalog: ContentCatalog = {
  misconceptions: misconceptionRules,
  subjects: [
    {
      id: 'dsa',
      name: 'Data Structures & Algorithms',
      description: 'Build the mental models behind common structures and operations.',
      conceptIds: ['stack-queue-behavior'],
    },
  ],
  concepts: [
    {
      id: 'stack-queue-behavior',
      subjectId: 'dsa',
      title: 'Stack vs. queue behavior',
      eyebrow: 'Foundations · 01',
      summary: 'Tell the difference between LIFO and FIFO by tracing operations in order.',
      estimatedMinutes: 8,
      prerequisiteIds: ['lifo', 'fifo', 'operation-tracing'],
      diagnosticQuestionIds: ['sq-diagnostic-1', 'sq-diagnostic-2', 'sq-diagnostic-3'],
      masteryQuestionIds: ['sq-mastery-1', 'sq-mastery-2'],
    },
  ],
  questions: [
    {
      id: 'sq-diagnostic-1',
      conceptId: 'stack-queue-behavior',
      phase: 'diagnostic',
      prompt: 'A stack starts empty. You push A, then B, then pop once. Which value is removed?',
      context: 'Trace the operations from left to right. The newest item is at the top.',
      options: [
        { id: 'a', label: 'A', text: 'A' },
        { id: 'b', label: 'B', text: 'B' },
        { id: 'none', label: '∅', text: 'Nothing is removed' },
      ],
      reasoningPrompt: 'What rule did you use to choose your answer?',
      reasoningOptions: [
        { id: 'last-in', label: 'Last in, first out', text: 'The newest item leaves first.' },
        { id: 'first-in', label: 'First in, first out', text: 'The oldest item leaves first.' },
        { id: 'position', label: 'Position guess', text: 'I chose the item based on its position in the prompt.' },
      ],
      correctOptionId: 'b',
      correctReasoningId: 'last-in',
      explanation: 'A stack is LIFO: last in, first out. B was pushed after A, so B is on top and is removed first.',
      misconceptionSignals: ['stack-is-fifo', 'top-is-oldest'],
    },
    {
      id: 'sq-diagnostic-2',
      conceptId: 'stack-queue-behavior',
      phase: 'diagnostic',
      prompt: 'A queue receives 1, then 2, then 3. One dequeue operation is performed. Which value leaves?',
      context: 'A queue keeps the earliest waiting item at the front.',
      options: [
        { id: '1', label: '1', text: '1' },
        { id: '2', label: '2', text: '2' },
        { id: '3', label: '3', text: '3' },
      ],
      reasoningPrompt: 'What rule did you use to choose your answer?',
      reasoningOptions: [
        { id: 'first-in', label: 'First in, first out', text: 'The oldest waiting item leaves first.' },
        { id: 'last-in', label: 'Last in, first out', text: 'The newest item leaves first.' },
        { id: 'front-unclear', label: 'Front is unclear', text: 'I am not sure how the front is selected.' },
      ],
      correctOptionId: '1',
      correctReasoningId: 'first-in',
      explanation: 'A queue is FIFO: first in, first out. The 1 entered first, so it is at the front and leaves first.',
      misconceptionSignals: ['queue-is-lifo'],
    },
    {
      id: 'sq-diagnostic-3',
      conceptId: 'stack-queue-behavior',
      phase: 'diagnostic',
      prompt: 'A stack performs push 4, push 6, pop, then push 9. What value is on top now?',
      context: 'Apply each operation before moving to the next one.',
      options: [
        { id: '4', label: '4', text: '4' },
        { id: '6', label: '6', text: '6' },
        { id: '9', label: '9', text: '9' },
      ],
      reasoningPrompt: 'What rule did you use to choose your answer?',
      reasoningOptions: [
        { id: 'sequence', label: 'Trace the sequence', text: 'I applied each operation in order.' },
        { id: 'ignore-pop', label: 'Ignore pop', text: 'I treated pop as separate from the final top value.' },
        { id: 'oldest', label: 'Oldest remains top', text: 'The earliest pushed value stays on top.' },
      ],
      correctOptionId: '9',
      correctReasoningId: 'sequence',
      explanation: 'After 4 and 6 are pushed, 6 is popped. The stack contains 4, then 9 is pushed, so 9 is on top.',
      misconceptionSignals: ['operation-order-ignored'],
    },
    {
      id: 'sq-mastery-1',
      conceptId: 'stack-queue-behavior',
      phase: 'mastery',
      prompt: 'A stack contains 2. Push 5, pop once, then push 8. What value does the next pop remove?',
      context: 'Use the top of the stack after every operation.',
      options: [
        { id: '2', label: '2', text: '2' },
        { id: '5', label: '5', text: '5' },
        { id: '8', label: '8', text: '8' },
      ],
      reasoningPrompt: 'Which rule supports your answer?',
      reasoningOptions: [
        { id: 'lifo-trace', label: 'LIFO, traced in order', text: 'Each pop removes the current top; the most recently pushed remaining item leaves first.' },
        { id: 'fifo-trace', label: 'FIFO order', text: 'The earliest item always leaves first.' },
        { id: 'skip-prior-pop', label: 'Earlier pop does not change the stack', text: 'I only consider the last push.' },
      ],
      correctOptionId: '8',
      correctReasoningId: 'lifo-trace',
      explanation: 'The first pop removes 5 and exposes 2. Pushing 8 makes it the top, so the next pop removes 8.',
      misconceptionSignals: [],
    },
    {
      id: 'sq-mastery-2',
      conceptId: 'stack-queue-behavior',
      phase: 'mastery',
      prompt: 'A queue holds P, Q, R. Dequeue once, enqueue S, then dequeue again. Which item leaves on the second dequeue?',
      context: 'Track the front and back as the queue changes.',
      options: [
        { id: 'P', label: 'P', text: 'P' },
        { id: 'Q', label: 'Q', text: 'Q' },
        { id: 'S', label: 'S', text: 'S' },
      ],
      reasoningPrompt: 'Which rule supports your answer?',
      reasoningOptions: [
        { id: 'fifo-update', label: 'FIFO, updating the front', text: 'Each dequeue removes the oldest item still waiting.' },
        { id: 'lifo-update', label: 'Newest item leaves first', text: 'The latest enqueue is removed first.' },
        { id: 'front-stays', label: 'The front never changes', text: 'The first value remains at the front after dequeue.' },
      ],
      correctOptionId: 'Q',
      correctReasoningId: 'fifo-update',
      explanation: 'The first dequeue removes P. Q is now the oldest waiting item; adding S at the back does not change that, so the next dequeue removes Q.',
      misconceptionSignals: [],
    },
  ],
}

export const getConcept = (conceptId: string) => catalog.concepts.find((concept) => concept.id === conceptId)

export const getQuestionsForConcept = (conceptId: string) => {
  const concept = getConcept(conceptId)
  if (!concept) return []
  return concept.diagnosticQuestionIds
    .map((questionId) => catalog.questions.find((question) => question.id === questionId))
    .filter((question): question is NonNullable<typeof question> => Boolean(question))
}

export const getMasteryQuestionsForConcept = (conceptId: string) => {
  const concept = getConcept(conceptId)
  if (!concept) return []
  return concept.masteryQuestionIds
    .map((questionId) => catalog.questions.find((question) => question.id === questionId && question.phase === 'mastery'))
    .filter((question): question is NonNullable<typeof question> => Boolean(question))
}
