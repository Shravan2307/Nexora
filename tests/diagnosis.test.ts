import { describe, expect, it } from 'vitest'
import { catalog, getQuestionsForConcept } from '../src/content/catalog'
import { diagnoseResponses } from '../src/domain/diagnosis'

const questions = getQuestionsForConcept('stack-queue-behavior')
const response = (questionId: string, selectedOptionId: string, selectedReasoningId: string) => ({ questionId, selectedOptionId, selectedReasoningId })

describe('deterministic misconception diagnosis', () => {
  it('does not invent a misconception when all answers and reasoning are correct', () => {
    const result = diagnoseResponses(questions.map((question) => response(question.id, question.correctOptionId, question.correctReasoningId)), catalog.misconceptions)
    expect(result.status).toBe('insufficient_evidence')
    expect(result.primary).toBeUndefined()
  })

  it('identifies the stack-as-FIFO misconception from a wrong answer and reasoning', () => {
    const result = diagnoseResponses([response('sq-diagnostic-1', 'a', 'first-in')], catalog.misconceptions)
    expect(result.status).toBe('diagnosed')
    expect(result.primary?.misconceptionId).toBe('stack-is-fifo')
    expect(result.primary?.confidence).toBe('low')
    expect(result.primary?.prerequisiteIds).toEqual(['lifo'])
  })

  it('identifies the queue-as-LIFO misconception from an incorrect queue trace', () => {
    const result = diagnoseResponses([response('sq-diagnostic-2', '3', 'last-in')], catalog.misconceptions)
    expect(result.status).toBe('diagnosed')
    expect(result.primary?.misconceptionId).toBe('queue-is-lifo')
    expect(result.primary?.evidence.length).toBe(2)
  })

  it('identifies operation-order errors even when the final answer is wrong', () => {
    const result = diagnoseResponses([response('sq-diagnostic-3', '6', 'ignore-pop')], catalog.misconceptions)
    expect(result.status).toBe('diagnosed')
    expect(result.primary?.misconceptionId).toBe('operation-order-ignored')
  })

  it('returns insufficient evidence when reasoning is missing', () => {
    const result = diagnoseResponses([response('sq-diagnostic-1', 'a', '')], catalog.misconceptions)
    expect(result.status).toBe('insufficient_evidence')
    expect(result.candidates).toHaveLength(0)
  })

  it('reports ambiguity when two authored explanations have equal support', () => {
    const result = diagnoseResponses([
      response('sq-diagnostic-1', 'a', 'first-in'),
      response('sq-diagnostic-3', '4', 'oldest'),
    ], catalog.misconceptions)
    expect(result.status).toBe('ambiguous')
    expect(result.primary).toBeUndefined()
    expect(result.candidates.map((candidate) => candidate.misconceptionId)).toEqual(['stack-is-fifo', 'top-is-oldest'])
  })
})
