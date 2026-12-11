import type { AttemptRecord, DiagnosticResult, Question, QuestionResponse, QuestionResult } from './models'

export const isResponseComplete = (response?: QuestionResponse) => Boolean(
  response?.selectedOptionId && response.selectedReasoningId,
)

export const isAttemptComplete = (questions: Question[], responses: QuestionResponse[]) =>
  questions.every((question) => isResponseComplete(responses.find((response) => response.questionId === question.id)))

export const scoreResponse = (question: Question, response: QuestionResponse): QuestionResult => ({
  ...response,
  isCorrect: response.selectedOptionId === question.correctOptionId
    && response.selectedReasoningId === question.correctReasoningId,
})

export const buildAttemptRecord = (
  conceptId: string,
  startedAt: string,
  questions: Question[],
  responses: QuestionResponse[],
  diagnosis?: DiagnosticResult,
): AttemptRecord => {
  const questionResults = questions.map((question) => {
    const response = responses.find((candidate) => candidate.questionId === question.id)
    if (!response) throw new Error(`Missing response for ${question.id}`)
    return scoreResponse(question, response)
  })

  return {
    id: `attempt-${Date.now()}`,
    conceptId,
    startedAt,
    completedAt: new Date().toISOString(),
    questionResults,
    correctCount: questionResults.filter((result) => result.isCorrect).length,
    totalQuestions: questionResults.length,
    diagnosis,
  }
}
