import {
  isQuoteGroundedInSource,
  isValidLineRange,
  type LineRangeBounds,
} from '../../shared/citationValidation.mjs'
import { validateTopicQuestions } from '../../shared/topicQuestionValidation.mjs'
import type { CourseTopic } from './courseAnalysis'
import type { UploadedCourseDocument } from './courseUpload'

export const MAX_TOPIC_SOURCE_CHARS = 6000
export const REQUIRED_TOPIC_QUESTION_COUNT = 2
export const MIN_SUFFICIENT_BODY_CHARS = 80
export const MIN_SUFFICIENT_BODY_WORDS = 12
export const TOPIC_STUDY_PROMPT_VERSION = 'v2-rag-grounded'

export interface TopicSourceSlice {
  topicId: string
  startLine: number
  endLine: number
  sourceText: string
  truncated: boolean
  sufficient: boolean
  insufficiencyReason?: string
}

export interface TopicCitation {
  lineRange: string
  quote: string
}

export interface TopicStudyOption {
  id: string
  label: string
  text: string
}

export interface TopicStudyQuestion {
  id: string
  difficulty: 'foundational' | 'applied'
  prompt: string
  options: TopicStudyOption[]
  correctOptionId: string
  reasoningPrompt: string
  reasoningOptions: TopicStudyOption[]
  correctReasoningId: string
  perOptionFeedback: Record<string, string>
  perReasoningFeedback: Record<string, string>
  sourceQuote: string
}

export interface TopicStudyPackage {
  topicId: string
  mode: 'mock' | 'live'
  provider?: string
  model?: string
  promptVersion?: string
  topicIntroduction?: string
  explanation: string
  practicalExample?: string
  keyTerminology?: string[]
  sourceCitations: TopicCitation[]
  questions: TopicStudyQuestion[]
  cacheKey: string
  remainingCalls?: number
}

export interface TopicCheckResponse {
  selectedOptionId: string
  selectedReasoningId: string
}

export interface TopicCheckEvaluation {
  outcome: 'both_correct' | 'answer_only' | 'incorrect'
  canAdvance: boolean
  headline: string
  feedback: string
  sourceQuote: string
}

const countWords = (value: string): number => value.trim().split(/\s+/).filter(Boolean).length

const simpleHash = (input: string): string => {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

const truncateLinesToLimit = (lines: string[], maxChars: number): { text: string; truncated: boolean } => {
  const joined = lines.join('\n').trim()
  if (joined.length <= maxChars) {
    return { text: joined, truncated: false }
  }

  const kept: string[] = []
  let length = 0
  for (const line of lines) {
    const nextLength = length + (kept.length > 0 ? 1 : 0) + line.length
    if (nextLength > maxChars) break
    kept.push(line)
    length = nextLength
  }

  if (kept.length === 0) {
    return { text: joined.slice(0, maxChars).trimEnd(), truncated: true }
  }
  return { text: kept.join('\n').trim(), truncated: true }
}

const findMatchingParagraphsForAddedTopic = (
  documentText: string,
  topic: CourseTopic,
): { text: string; startLine: number; endLine: number } | null => {
  const terms = [
    ...topic.keyTerms.map((term) => term.toLowerCase()),
    ...topic.title.toLowerCase().split(/\s+/).filter((word) => word.length >= 4),
  ]
  if (terms.length === 0) return null

  const lines = documentText.split('\n')
  const blocks: { startLine: number; endLine: number; lines: string[] }[] = []
  let current: string[] = []
  let start = 1

  lines.forEach((line, idx) => {
    if (line.trim() === '') {
      if (current.length > 0) {
        blocks.push({ startLine: start, endLine: idx, lines: current })
        current = []
      }
    } else {
      if (current.length === 0) start = idx + 1
      current.push(line)
    }
  })
  if (current.length > 0) {
    blocks.push({ startLine: start, endLine: lines.length, lines: current })
  }

  const matched = blocks.filter((block) => {
    const lower = block.lines.join(' ').toLowerCase()
    return terms.some((term) => lower.includes(term))
  })

  if (matched.length === 0) return null

  return {
    text: matched.map((block) => block.lines.join('\n')).join('\n\n'),
    startLine: matched[0].startLine,
    endLine: matched[matched.length - 1].endLine,
  }
}

export const extractTopicSourceSlice = (
  document: UploadedCourseDocument,
  topic: CourseTopic,
  maxChars = MAX_TOPIC_SOURCE_CHARS,
): TopicSourceSlice => {
  if (topic.origin === 'learner_added') {
    const matched = findMatchingParagraphsForAddedTopic(document.text, topic)
    if (!matched) {
      return {
        topicId: topic.id,
        startLine: topic.sourceSpan.startLine,
        endLine: topic.sourceSpan.endLine,
        sourceText: '',
        truncated: false,
        sufficient: false,
        insufficiencyReason:
          `No matching text was found in "${document.fileName}" for the learner-added topic "${topic.title}". Rename it to match terms in your notes or upload notes covering this topic.`,
      }
    }

    const bounded = truncateLinesToLimit(matched.text.split('\n'), maxChars)
    const sufficient = bounded.text.length >= MIN_SUFFICIENT_BODY_CHARS && countWords(bounded.text) >= MIN_SUFFICIENT_BODY_WORDS
    return {
      topicId: topic.id,
      startLine: matched.startLine,
      endLine: matched.endLine,
      sourceText: bounded.text,
      truncated: bounded.truncated,
      sufficient,
      insufficiencyReason: sufficient
        ? undefined
        : `Matching notes for "${topic.title}" are too brief (${countWords(bounded.text)} words) for grounded lesson generation.`,
    }
  }

  const allLines = document.text.split('\n')
  const startIdx = Math.max(0, topic.sourceSpan.startLine - 1)
  const endIdx = Math.min(allLines.length, topic.sourceSpan.endLine)
  const rawLines = allLines.slice(startIdx, endIdx)
  const bounded = truncateLinesToLimit(rawLines, maxChars)

  // Exclude an initial markdown heading line if present when measuring content length.
  const startsWithHeading = /^#{1,3}\s+/.test(rawLines[0]?.trim() ?? '')
  const bodyCandidate = startsWithHeading && rawLines.length > 1 ? rawLines.slice(1).join('\n').trim() : bounded.text
  const bodyToMeasure = bodyCandidate.length > 0 ? bodyCandidate : bounded.text
  const wordCount = countWords(bodyToMeasure)
  const sufficient = bodyToMeasure.length >= MIN_SUFFICIENT_BODY_CHARS && wordCount >= MIN_SUFFICIENT_BODY_WORDS

  return {
    topicId: topic.id,
    startLine: topic.sourceSpan.startLine,
    endLine: topic.sourceSpan.endLine,
    sourceText: bounded.text,
    truncated: bounded.truncated,
    sufficient,
    insufficiencyReason: sufficient
      ? undefined
      : `Lines ${topic.sourceSpan.startLine}–${topic.sourceSpan.endLine} contain only ${wordCount} words (${bodyToMeasure.length} chars), which is too brief to ground an explanation and two distinct checks without inventing details.`,
  }
}

export const buildTopicCacheKey = (
  fileName: string,
  topic: CourseTopic,
  slice: TopicSourceSlice,
): string => `${fileName}::${topic.id}::${slice.startLine}-${slice.endLine}::${TOPIC_STUDY_PROMPT_VERSION}::${simpleHash(slice.sourceText)}`

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

export const validateTopicStudyPackage = (
  raw: unknown,
  sourceText: string,
  cacheKey: string,
  lineBounds?: LineRangeBounds,
): { ok: true; value: TopicStudyPackage } | { ok: false; error: string } => {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Topic study payload is not an object.' }
  }

  const candidate = raw as Partial<TopicStudyPackage>
  if (!isNonEmptyString(candidate.topicId) || !isNonEmptyString(candidate.explanation)) {
    return { ok: false, error: 'Topic study payload is missing topicId or explanation.' }
  }
  const keyTerminology = Array.isArray(candidate.keyTerminology)
    ? candidate.keyTerminology.filter(isNonEmptyString).slice(0, 6)
    : undefined

  if (!Array.isArray(candidate.sourceCitations) || candidate.sourceCitations.length === 0) {
    return { ok: false, error: 'Topic study explanation must include at least one source citation.' }
  }

  const citationsGrounded = candidate.sourceCitations.every(
    (citation) =>
      Boolean(citation)
      && typeof citation === 'object'
      && isNonEmptyString(citation.lineRange)
      && isValidLineRange(citation.lineRange, lineBounds)
      && isNonEmptyString(citation.quote)
      && isQuoteGroundedInSource(citation.quote, sourceText),
  )
  if (!citationsGrounded) {
    return { ok: false, error: 'Explanation citation could not be verified against the uploaded source slice.' }
  }

  const questionsCheck = validateTopicQuestions(candidate.questions, sourceText)
  if (!questionsCheck.ok) {
    return {
      ok: false,
      error: questionsCheck.message,
    }
  }

  return {
    ok: true,
    value: {
      topicId: candidate.topicId,
      mode: candidate.mode === 'live' ? 'live' : 'mock',
      provider: isNonEmptyString(candidate.provider) ? candidate.provider : undefined,
      model: isNonEmptyString(candidate.model) ? candidate.model : undefined,
      promptVersion: isNonEmptyString(candidate.promptVersion) ? candidate.promptVersion : undefined,
      topicIntroduction: isNonEmptyString(candidate.topicIntroduction) ? candidate.topicIntroduction.trim() : undefined,
      explanation: candidate.explanation.trim(),
      practicalExample: isNonEmptyString(candidate.practicalExample) ? candidate.practicalExample.trim() : undefined,
      keyTerminology,
      sourceCitations: candidate.sourceCitations,
      questions: candidate.questions as TopicStudyQuestion[],
      cacheKey,
      remainingCalls: typeof candidate.remainingCalls === 'number' ? candidate.remainingCalls : undefined,
    },
  }
}

export const evaluateTopicQuestion = (
  question: TopicStudyQuestion,
  response: TopicCheckResponse,
): TopicCheckEvaluation => {
  const answerCorrect = response.selectedOptionId === question.correctOptionId
  const reasoningCorrect = response.selectedReasoningId === question.correctReasoningId

  if (answerCorrect && reasoningCorrect) {
    return {
      outcome: 'both_correct',
      canAdvance: true,
      headline: 'Answer and reasoning match your notes',
      feedback:
        question.perReasoningFeedback[response.selectedReasoningId]
        ?? question.perOptionFeedback[response.selectedOptionId]
        ?? 'Both your answer and reasoning align with the cited excerpt.',
      sourceQuote: question.sourceQuote,
    }
  }

  if (answerCorrect && !reasoningCorrect) {
    return {
      outcome: 'answer_only',
      canAdvance: false,
      headline: 'Right answer, shaky reasoning',
      feedback:
        question.perReasoningFeedback[response.selectedReasoningId]
        ?? 'Your answer matches, but the selected reasoning does not follow the cited evidence. Adjust your reasoning and retry.',
      sourceQuote: question.sourceQuote,
    }
  }

  return {
    outcome: 'incorrect',
    canAdvance: false,
    headline: 'Revisit the cited excerpt and try again',
    feedback:
      question.perOptionFeedback[response.selectedOptionId]
      ?? 'That choice does not match the uploaded notes. Check the source quote below and retry.',
    sourceQuote: question.sourceQuote,
  }
}
