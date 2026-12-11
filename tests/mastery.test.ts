import { describe, expect, it } from 'vitest'
import { getMasteryQuestionsForConcept, getQuestionsForConcept } from '../src/content/catalog'
import { buildAttemptRecord } from '../src/domain/assessment'
import { buildMasteryResult, canStartMasteryCheck, recordMasteryResult } from '../src/domain/mastery'
import type { AttemptRecord } from '../src/domain/models'

const masteryQuestions = getMasteryQuestionsForConcept('stack-queue-behavior')
const correctResponses = masteryQuestions.map((question) => ({
  questionId: question.id,
  selectedOptionId: question.correctOptionId,
  selectedReasoningId: question.correctReasoningId,
}))
const completedIntervention: AttemptRecord = {
  id: 'attempt-test',
  conceptId: 'stack-queue-behavior',
  startedAt: '2026-01-01T00:00:00.000Z',
  completedAt: '2026-01-01T00:01:00.000Z',
  questionResults: [],
  correctCount: 1,
  totalQuestions: 3,
  diagnosis: { status: 'ambiguous', confidence: 'low', candidates: [] },
  interventionProgress: { interventionId: 'review-stack-fifo', presented: true, attempted: true, responseId: 'correct', isCorrect: true, completed: true },
}

describe('post-intervention mastery check', () => {
  it('authors at least two distinct questions that do not repeat diagnostic IDs', () => {
    const diagnosticIds = new Set(getQuestionsForConcept('stack-queue-behavior').map((question) => question.id))
    expect(masteryQuestions).toHaveLength(2)
    expect(masteryQuestions.every((question) => question.phase === 'mastery')).toBe(true)
    expect(masteryQuestions.every((question) => !diagnosticIds.has(question.id))).toBe(true)
  })

  it('requires a correctly completed intervention and does not start a second check on the same attempt', () => {
    expect(canStartMasteryCheck(completedIntervention, masteryQuestions)).toBe(true)
    expect(canStartMasteryCheck({ ...completedIntervention, interventionProgress: { ...completedIntervention.interventionProgress!, completed: false } }, masteryQuestions)).toBe(false)
    expect(canStartMasteryCheck({ ...completedIntervention, masteryResult: buildMasteryResult(masteryQuestions, correctResponses) }, masteryQuestions)).toBe(false)
  })

  it('passes only when both new answers and structured reasoning are correct', () => {
    const result = buildMasteryResult(masteryQuestions, correctResponses, '2026-01-01T00:02:00.000Z')
    expect(result).toMatchObject({ status: 'passed', correctCount: 2, totalQuestions: 2, completedAt: '2026-01-01T00:02:00.000Z' })
    expect(result.questionResults.every((item) => item.isCorrect)).toBe(true)
  })

  it('does not pass when an answer is correct but its reasoning is not', () => {
    const responses = correctResponses.map((response, index) => index === 0 ? { ...response, selectedReasoningId: 'wrong-reason' } : response)
    const result = buildMasteryResult(masteryQuestions, responses)
    expect(result.status).toBe('needs_practice')
    expect(result.correctCount).toBe(1)
  })

  it('reports insufficient evidence for missing responses or too few authored items', () => {
    expect(buildMasteryResult(masteryQuestions, correctResponses.slice(0, 1)).status).toBe('insufficient_evidence')
    expect(buildMasteryResult(masteryQuestions, [{ ...correctResponses[0], selectedReasoningId: '' }]).status).toBe('insufficient_evidence')
    expect(buildMasteryResult(masteryQuestions.slice(0, 1), correctResponses.slice(0, 1)).status).toBe('insufficient_evidence')
  })

  it('stores mastery outcomes without changing earlier diagnostic, intervention, or graph-driving attempt data', () => {
    const diagnosticQuestions = getQuestionsForConcept('stack-queue-behavior')
    const original = buildAttemptRecord('stack-queue-behavior', '2026-01-01T00:00:00.000Z', diagnosticQuestions, diagnosticQuestions.map((question) => ({ questionId: question.id, selectedOptionId: question.correctOptionId, selectedReasoningId: question.correctReasoningId })), completedIntervention.diagnosis)
    original.interventionProgress = completedIntervention.interventionProgress
    const result = buildMasteryResult(masteryQuestions, correctResponses)
    const updated = recordMasteryResult(original, result)
    expect(updated.masteryResult).toEqual(result)
    expect(updated.diagnosis).toEqual(original.diagnosis)
    expect(updated.interventionProgress).toEqual(original.interventionProgress)
    expect(updated.questionResults).toEqual(original.questionResults)
    expect(updated.correctCount).toBe(original.correctCount)
  })
})
