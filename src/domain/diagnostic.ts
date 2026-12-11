import {
  evaluateTopicQuestion,
  type TopicCheckEvaluation,
  type TopicCheckResponse,
  type TopicStudyQuestion,
} from './topicStudy'
import type { TopicDiagnosticQuestionResult, TopicDiagnosticResult } from './models'

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

export const evaluateDiagnosticQuestion = (
  question: TopicStudyQuestion,
  response: TopicCheckResponse,
): TopicDiagnosticQuestionResult => {
  const evaluation = evaluateTopicQuestion(question, response)
  return {
    questionId: question.id,
    selectedOptionId: response.selectedOptionId,
    selectedReasoningId: response.selectedReasoningId,
    outcome: evaluation.outcome,
    answerCorrect: response.selectedOptionId === question.correctOptionId,
    reasoningCorrect: response.selectedReasoningId === question.correctReasoningId,
  }
}

export const buildTopicDiagnosticResult = (
  topicId: string,
  topicTitle: string,
  foundationalQuestion: TopicStudyQuestion,
  foundationalResponse: TopicCheckResponse,
  appliedQuestion: TopicStudyQuestion,
  appliedResponse: TopicCheckResponse,
  attemptCount = 1,
): TopicDiagnosticResult => {
  return {
    topicId,
    topicTitle,
    foundational: evaluateDiagnosticQuestion(foundationalQuestion, foundationalResponse),
    applied: evaluateDiagnosticQuestion(appliedQuestion, appliedResponse),
    completedAt: new Date().toISOString(),
    attemptCount,
  }
}

export const isTopicDiagnosticComplete = (
  result: TopicDiagnosticResult | null | undefined,
): boolean => Boolean(result && result.foundational && result.applied)

export const topicDiagnosticSummary = (result: TopicDiagnosticResult) => {
  const bothCorrect =
    result.foundational.outcome === 'both_correct' && result.applied.outcome === 'both_correct'
  const answerOnly =
    result.foundational.outcome === 'answer_only' || result.applied.outcome === 'answer_only'
  const anyIncorrect =
    result.foundational.outcome === 'incorrect' || result.applied.outcome === 'incorrect'

  return {
    bothCorrect,
    answerOnly,
    anyIncorrect,
    foundationalCorrect: result.foundational.answerCorrect && result.foundational.reasoningCorrect,
    appliedCorrect: result.applied.answerCorrect && result.applied.reasoningCorrect,
    foundationalAnswerCorrect: result.foundational.answerCorrect,
    foundationalReasoningCorrect: result.foundational.reasoningCorrect,
    appliedAnswerCorrect: result.applied.answerCorrect,
    appliedReasoningCorrect: result.applied.reasoningCorrect,
  }
}