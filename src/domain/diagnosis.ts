import type {
  DiagnosticCandidate,
  DiagnosticConfidence,
  DiagnosticEvidence,
  DiagnosticResult,
  MisconceptionRule,
  QuestionResponse,
} from './models'

const confidenceFor = (score: number, threshold: number): DiagnosticConfidence => {
  if (score >= threshold + 2) return 'high'
  if (score >= threshold + 1) return 'medium'
  return 'low'
}

const matchesCondition = (response: QuestionResponse, condition: MisconceptionRule['evidence'][number]) =>
  response.questionId === condition.questionId
  && (condition.selectedOptionId === undefined || response.selectedOptionId === condition.selectedOptionId)
  && (condition.selectedReasoningId === undefined || response.selectedReasoningId === condition.selectedReasoningId)

const isUsableResponse = (response: QuestionResponse) => Boolean(
  response.selectedOptionId && response.selectedReasoningId,
)

export const diagnoseResponses = (
  responses: QuestionResponse[],
  rules: MisconceptionRule[],
): DiagnosticResult => {
  const usableResponses = responses.filter(isUsableResponse)
  const candidates: DiagnosticCandidate[] = rules
    .map((rule) => {
      const evidence: DiagnosticEvidence[] = rule.evidence
        .filter((condition) => usableResponses.some((response) => matchesCondition(response, condition)))
        .map((condition) => ({
          misconceptionId: rule.id,
          questionId: condition.questionId,
          weight: condition.weight,
          explanation: condition.explanation,
        }))
      const score = evidence.reduce((total, item) => total + item.weight, 0)
      return {
        misconceptionId: rule.id,
        label: rule.label,
        description: rule.description,
        prerequisiteIds: rule.prerequisiteIds,
        score,
        confidence: confidenceFor(score, rule.threshold),
        evidence,
        threshold: rule.threshold,
      }
    })
    .filter((candidate) => candidate.score >= candidate.threshold)
    .sort((left, right) => right.score - left.score)
    .map(({ threshold: _threshold, ...candidate }) => candidate)

  if (candidates.length === 0) {
    return { status: 'insufficient_evidence', confidence: 'low', candidates: [] }
  }

  const [primary, second] = candidates
  if (second && primary.score - second.score <= 1) {
    return {
      status: 'ambiguous',
      confidence: 'low',
      candidates,
    }
  }

  return {
    status: 'diagnosed',
    confidence: primary.confidence,
    candidates,
    primary,
  }
}
