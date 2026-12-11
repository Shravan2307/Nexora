import { describe, expect, it } from 'vitest'
import { getQuestionsForConcept } from '../src/content/catalog'
import { buildAttemptRecord, isAttemptComplete, isResponseComplete, scoreResponse } from '../src/domain/assessment'

describe('assessment flow', () => {
  const questions = getQuestionsForConcept('stack-queue-behavior')

  it('requires both an answer and a reasoning signal', () => {
    expect(isResponseComplete(undefined)).toBe(false)
    expect(isResponseComplete({ questionId: questions[0].id, selectedOptionId: 'b', selectedReasoningId: '' })).toBe(false)
    expect(isResponseComplete({ questionId: questions[0].id, selectedOptionId: 'b', selectedReasoningId: 'last-in' })).toBe(true)
  })

  it('blocks completion until every question has a response', () => {
    const oneResponse = [{ questionId: questions[0].id, selectedOptionId: 'b', selectedReasoningId: 'last-in' }]
    const allResponses = questions.map((question) => ({ questionId: question.id, selectedOptionId: question.correctOptionId, selectedReasoningId: question.correctReasoningId }))
    expect(isAttemptComplete(questions, oneResponse)).toBe(false)
    expect(isAttemptComplete(questions, allResponses)).toBe(true)
  })

  it('scores the answer and reasoning together', () => {
    const result = scoreResponse(questions[0], { questionId: questions[0].id, selectedOptionId: 'b', selectedReasoningId: 'last-in' })
    expect(result.isCorrect).toBe(true)
    const attempt = buildAttemptRecord('stack-queue-behavior', new Date().toISOString(), questions, questions.map((question) => ({ questionId: question.id, selectedOptionId: question.correctOptionId, selectedReasoningId: question.correctReasoningId })))
    expect(attempt.correctCount).toBe(3)
    expect(attempt.totalQuestions).toBe(3)
  })
})
