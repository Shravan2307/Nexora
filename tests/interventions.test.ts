import { describe, expect, it } from 'vitest'
import { catalog } from '../src/content/catalog'
import { diagnoseResponses } from '../src/domain/diagnosis'
import { interventions, recordInterventionAttempt, selectIntervention } from '../src/domain/interventions'

describe('personalized learning interventions', () => {
  it('selects authored targeted content by diagnosed misconception ID', () => {
    const diagnosis = diagnoseResponses([{ questionId: 'sq-diagnostic-2', selectedOptionId: '3', selectedReasoningId: 'last-in' }], catalog.misconceptions)
    expect(diagnosis.status).toBe('diagnosed')
    expect(selectIntervention(diagnosis).id).toBe('review-queue-lifo')
  })

  it.each(['ambiguous', 'insufficient_evidence'] as const)('uses neutral clarification for %s results', (status) => {
    const diagnosis = status === 'ambiguous'
      ? diagnoseResponses([
        { questionId: 'sq-diagnostic-1', selectedOptionId: 'a', selectedReasoningId: 'first-in' },
        { questionId: 'sq-diagnostic-3', selectedOptionId: '4', selectedReasoningId: 'oldest' },
      ], catalog.misconceptions)
      : diagnoseResponses([], catalog.misconceptions)
    expect(diagnosis.status).toBe(status)
    expect(selectIntervention(diagnosis).id).toBe('clarify-stack-queue')
  })

  it('records a wrong response without marking completion and supports a correct retry', () => {
    const intervention = interventions.find((item) => item.id === 'review-stack-fifo')!
    const wrong = recordInterventionAttempt(intervention, '2')
    expect(wrong).toMatchObject({ presented: true, attempted: true, responseId: '2', isCorrect: false, completed: false })
    const correct = recordInterventionAttempt(intervention, '7', wrong)
    expect(correct).toMatchObject({ attempted: true, responseId: '7', isCorrect: true, completed: true })
  })

  it('does not grade unrecognized responses as correct', () => {
    const intervention = interventions[0]
    expect(recordInterventionAttempt(intervention, 'not-an-option').isCorrect).toBe(false)
  })
})
