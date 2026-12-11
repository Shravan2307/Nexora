const MARKDOWN_HEADING_PREFIX_RE = /^[ \t]*#{1,6}[ \t]+/gm
const LINE_RANGE_RE = /^(?:lines?\s*|l)?(\d+)(?:\s*[-\u2013\u2014]\s*(?:lines?\s*|l)?(\d+))?$/i

/**
 * Normalizes text for deterministic source-citation matching by stripping common
 * Markdown syntax (heading prefixes, bold markers `**`/`__`, inline code backticks)
 * while preserving words, numbers, operators, and technical punctuation.
 */
export const normalizeCitationText = (text) =>
  String(text)
    .replace(/\r\n?/g, '\n')
    .replace(MARKDOWN_HEADING_PREFIX_RE, '')
    .replace(/\*\*|__/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

export const isQuoteGroundedInSource = (quote, sourceText) => {
  const normalizedQuote = normalizeCitationText(quote)
  if (!normalizedQuote) return false
  const normalizedSource = normalizeCitationText(sourceText)
  return normalizedSource.includes(normalizedQuote)
}

export const parseLineRange = (lineRange) => {
  if (typeof lineRange !== 'string') return null
  const trimmed = lineRange.trim()
  const match = trimmed.match(LINE_RANGE_RE)
  if (!match) return null
  const startLine = Number(match[1])
  const endLine = match[2] ? Number(match[2]) : startLine
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) {
    return null
  }
  return { startLine, endLine }
}

export const isValidLineRange = (lineRange, expectedBounds) => {
  const parsed = parseLineRange(lineRange)
  if (!parsed) return false
  if (!expectedBounds) return true
  const minLine = Number(expectedBounds.startLine)
  const maxLine = Number(expectedBounds.endLine)
  if (!Number.isInteger(minLine) || !Number.isInteger(maxLine) || minLine < 1 || maxLine < minLine) {
    return true
  }
  return parsed.startLine >= minLine && parsed.endLine <= maxLine
}
