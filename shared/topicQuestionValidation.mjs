import {
  isQuoteGroundedInSource,
  normalizeCitationText,
} from './citationValidation.mjs'

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

const META_READING_COMP_PATTERNS = [
  /\b(?:according to|based on|as (?:stated|described|mentioned|noted|shown|given) in)\s+the\s+(?:provided\s+|uploaded\s+)?(?:text|excerpt|passage|source|notes|material|example(?:\s+provided)?)\b/i,
  /\bthe\s+(?:text|excerpt|passage|source|notes|material)\s+(?:explicitly\s+)?(?:states|says|gives|mentions|notes|shows|explains)\b/i,
  /\bwhat\s+does\s+the\s+(?:text|excerpt|passage|source|example)\s+(?:say|state|mention|give|show)\b/i,
]

const EXAMPLE_LINE_RE = /^(?:[-*]\s*)?(?:example|e\.g\.)\s*[:\-]\s*(.+)$/i
const MIN_COPIED_EXAMPLE_CHARS = 35

const hasReadingComprehensionFraming = (text) =>
  META_READING_COMP_PATTERNS.some((pattern) => pattern.test(String(text || '')))

const extractNormalizedExampleBodies = (sourceText) =>
  String(sourceText || '')
    .split(/\r?\n/)
    .map((line) => line.trim().match(EXAMPLE_LINE_RE)?.[1])
    .filter(Boolean)
    .map((body) => normalizeCitationText(body))
    .filter((normalized) => normalized.length >= MIN_COPIED_EXAMPLE_CHARS)

const copiesSourceExampleVerbatim = (promptText, normalizedExamples) => {
  if (normalizedExamples.length === 0) return false
  const normalizedPrompt = normalizeCitationText(promptText)
  return normalizedExamples.some((example) => normalizedPrompt.includes(example))
}

const hasThreeDistinctValidItems = (items) => {
  if (!Array.isArray(items) || items.length !== 3) return false
  const seenIds = new Set()
  for (const item of items) {
    if (
      !item
      || typeof item !== 'object'
      || !isNonEmptyString(item.id)
      || !isNonEmptyString(item.label)
      || !isNonEmptyString(item.text)
    ) {
      return false
    }
    if (seenIds.has(item.id)) return false
    seenIds.add(item.id)
  }
  return true
}

const hasFeedbackForAllIds = (feedbackMap, items) => {
  if (!feedbackMap || typeof feedbackMap !== 'object') return false
  return items.every((item) => isNonEmptyString(feedbackMap[item.id]))
}

export const validateTopicQuestions = (questions, sourceText) => {
  if (!Array.isArray(questions) || questions.length !== 2) {
    return { ok: false, message: 'Generated output must contain exactly 2 questions.' }
  }

  const hasFoundational = questions.some((q) => q?.difficulty === 'foundational')
  const hasApplied = questions.some((q) => q?.difficulty === 'applied')
  if (!hasFoundational || !hasApplied) {
    return {
      ok: false,
      message: 'Generated output must contain one foundational question and one applied question.',
    }
  }

  const normalizedExamples = extractNormalizedExampleBodies(sourceText)

  for (const question of questions) {
    if (
      !question
      || typeof question !== 'object'
      || !isNonEmptyString(question.id)
      || (question.difficulty !== 'foundational' && question.difficulty !== 'applied')
      || !isNonEmptyString(question.prompt)
      || !isNonEmptyString(question.reasoningPrompt)
      || !hasThreeDistinctValidItems(question.options)
      || !hasThreeDistinctValidItems(question.reasoningOptions)
      || !question.options.some((opt) => opt.id === question.correctOptionId)
      || !question.reasoningOptions.some((opt) => opt.id === question.correctReasoningId)
      || !hasFeedbackForAllIds(question.perOptionFeedback, question.options)
      || !hasFeedbackForAllIds(question.perReasoningFeedback, question.reasoningOptions)
    ) {
      return {
        ok: false,
        message: 'Generated question must include 3 answer options, 3 reasoning options, and feedback for every option.',
      }
    }

    if (!isNonEmptyString(question.sourceQuote) || !isQuoteGroundedInSource(question.sourceQuote, sourceText)) {
      return {
        ok: false,
        reasonCode: 'UNGROUNDED_SOURCE_QUOTE',
        message: 'Generated question failed source-quote grounding verification.',
      }
    }

    if (question.difficulty === 'applied') {
      if (
        hasReadingComprehensionFraming(question.prompt)
        || question.reasoningOptions.some((opt) => hasReadingComprehensionFraming(opt.text))
      ) {
        return {
          ok: false,
          message: 'Applied question must test a practical scenario rather than reading-comprehension phrasing.',
        }
      }

      if (copiesSourceExampleVerbatim(question.prompt, normalizedExamples)) {
        return {
          ok: false,
          message: 'Applied question must present a new scenario rather than copying the source example verbatim.',
        }
      }
    }
  }

  return { ok: true }
}
