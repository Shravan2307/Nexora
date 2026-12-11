import { isResponseComplete, scoreResponse } from './assessment'
import type { AttemptRecord, MasteryResult, Question, QuestionResponse } from './models'

export const MINIMUM_MASTERY_QUESTIONS = 2

export const canStartMasteryCheck = (attempt: AttemptRecord | undefined, questions: Question[]): boolean =>
  Boolean(attempt?.interventionProgress?.completed)
  && !attempt?.masteryResult
  && questions.length >= MINIMUM_MASTERY_QUESTIONS

/** A pass requires complete answer and reasoning signals on two unseen items. */
export const buildMasteryResult = (
  questions: Question[],
  responses: QuestionResponse[],
  completedAt = new Date().toISOString(),
): MasteryResult => {
  const questionResults = questions.flatMap((question) => {
    const response = responses.find((item) => item.questionId === question.id)
    return response && isResponseComplete(response) ? [scoreResponse(question, response)] : []
  })
  const enoughQuestions = questions.length >= MINIMUM_MASTERY_QUESTIONS
  const complete = enoughQuestions && questions.every((question) =>
    isResponseComplete(responses.find((item) => item.questionId === question.id)),
  )
  const correctCount = questionResults.filter((result) => result.isCorrect).length
  const status: MasteryResult['status'] = !complete
    ? 'insufficient_evidence'
    : questionResults.length >= MINIMUM_MASTERY_QUESTIONS && questionResults.every((result) => result.isCorrect)
      ? 'passed'
      : 'needs_practice'

  return { status, questionResults, correctCount, totalQuestions: questions.length, completedAt }
}

export const recordMasteryResult = (attempt: AttemptRecord, masteryResult: MasteryResult): AttemptRecord => ({
  ...attempt,
  masteryResult,
})
