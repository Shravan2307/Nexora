import {
  isQuoteGroundedInSource,
  isValidLineRange,
  normalizeCitationText,
} from '../shared/citationValidation.mjs'
import { MAX_STUDY_PLAN_TOPICS } from '../shared/topicLimits.mjs'

export { MAX_STUDY_PLAN_TOPICS }

const STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'almost', 'alone', 'along', 'already', 'also',
  'although', 'always', 'among', 'another', 'around', 'because', 'before', 'being', 'below',
  'between', 'both', 'could', 'course', 'does', 'doing', 'during', 'each', 'either', 'enough',
  'every', 'example', 'examples', 'first', 'following', 'from', 'further', 'have', 'having',
  'here', 'however', 'into', 'itself', 'just', 'known', 'later', 'least', 'less', 'like',
  'makes', 'many', 'more', 'most', 'much', 'must', 'near', 'need', 'next', 'note', 'notes',
  'often', 'only', 'order', 'other', 'others', 'over', 'part', 'section', 'several', 'should',
  'since', 'some', 'such', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they',
  'this', 'those', 'though', 'through', 'thus', 'under', 'until', 'used', 'using', 'very',
  'well', 'were', 'what', 'when', 'where', 'which', 'while', 'will', 'with', 'within', 'without',
  'would', 'your',
])

const MARKDOWN_HEADING_RE = /^(#{1,3})\s+(.+?)\s*#*\s*$/
const LABELED_SECTION_RE = /^(?:chapter|module|unit|week|lesson|part|topic|section)\s+\d+(?:\.\d+)*\s*[:.\-\u2013\u2014]?\s+(.+)$/i
const NUMBERED_SECTION_RE = /^(\d+(?:\.\d+)*)[.)]\s+([A-Za-z0-9][^\n]{2,80})$/
const COLON_HEADER_RE = /^([A-Z][A-Za-z0-9 &/+()-]{2,55}):\s*$/

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0
const isFenceLine = (line) => /^(?:```|~~~)/.test(line.trim())

// Gemini reports an invalid API key as HTTP 400 with reason API_KEY_INVALID
// (not 401/403), so auth failures must be detected from the error body too.
const isInvalidApiKeyErrorBody = (text) => /API_KEY_INVALID|API key not valid/i.test(typeof text === 'string' ? text : '')

const readErrorBodyText = async (response) => {
  if (!response || typeof response.text !== 'function') return ''
  return response.text().catch(() => '')
}

// Headings that label in-topic material (worked examples, check questions,
// key-point lists, ...) rather than introducing a new study topic. Treating
// them as topics inflated a five-topic course to 20+ "topics".
const NON_TOPIC_LABELS = new Set([
  'example', 'examples', 'worked example', 'worked examples',
  'check your understanding', 'check for understanding', 'understanding check',
  'questions', 'practice questions', 'review questions', 'discussion questions',
  'key points', 'key point', 'summary', 'recap',
  'note', 'notes', 'definition', 'definitions',
  'exercise', 'exercises', 'practice', 'try it', 'activity',
  'solution', 'solutions', 'answer', 'answers', 'step', 'steps',
])

const normalizeHeadingTitle = (title) => title
  .trim()
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .replace(/[:.\-–—]+$/, '')
  .trim()

const isNonTopicHeadingTitle = (title) => {
  const normalized = normalizeHeadingTitle(title)
  if (!normalized || NON_TOPIC_LABELS.has(normalized)) return true
  // Prefixed variants such as "Example: pushing onto a stack" or
  // "Check your understanding: question 2" label a section's contents.
  return /^(example|worked example|check your understanding|check for understanding|understanding check|practice questions?|review questions?|key points?|exercise|exercises)\s*[:\-–—]/.test(normalized)
}

// Numbered lines are headings only when they look like short noun-phrase
// titles. Numbered questions ("1. What happens when...?"), interrogative
// list items, and long explanatory list items are body text, not topics.
const QUESTION_WORD_RE = /^(what|why|how|when|where|which|who|whom|whose|is|are|does|do|did|can|could|would|should|will)\b/i

const isLikelyNumberedHeading = (numberPart, title, rawLine) => {
  const trimmedTitle = title.trim()
  if (!trimmedTitle) return false
  if (rawLine.trim().endsWith('?') || trimmedTitle.endsWith('?')) return false
  if (trimmedTitle.endsWith(',') || trimmedTitle.endsWith(';')) return false
  if (QUESTION_WORD_RE.test(trimmedTitle)) return false
  const isDecimal = numberPart.includes('.')
  if (!isDecimal && trimmedTitle.split(/\s+/).filter(Boolean).length > 8) return false
  return true
}

const truncateText = (text, maxLength = 150) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLength) return clean
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`
}

const slugify = (value, fallbackIndex) => {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug ? `${slug}-${fallbackIndex}` : `topic-${fallbackIndex}`
}

const extractKeyTerms = (title, bodyLines) => {
  const text = `${title}\n${bodyLines.join('\n')}`
  const explicit = new Map()

  const addTerm = (raw, weight) => {
    const cleaned = raw.trim().replace(/^["'`*]+|["'`*:.,;!?]+$/g, '')
    if (cleaned.length < 2 || cleaned.length > 42) return
    const key = cleaned.toLowerCase()
    if (STOPWORDS.has(key)) return
    explicit.set(key, (explicit.get(key) || 0) + weight)
  }

  for (const match of text.matchAll(/\*\*([^*]{2,40})\*\*/g)) addTerm(match[1], 4)
  for (const match of text.matchAll(/`([^`\n]{2,35})`/g)) addTerm(match[1], 3)
  for (const line of bodyLines) {
    const defMatch = line.match(/^\s*[-*]?\s*([A-Z][A-Za-z0-9 /-]{2,35}):\s+\S/)
    if (defMatch) addTerm(defMatch[1], 4)
  }

  const wordCounts = new Map()
  const tokens = text.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) || []
  tokens.forEach((token) => {
    if (STOPWORDS.has(token)) return
    wordCounts.set(token, (wordCounts.get(token) || 0) + 1)
  })

  for (const [token, count] of wordCounts.entries()) {
    if (count >= 2 || explicit.size < 4) {
      explicit.set(token, (explicit.get(token) || 0) + count)
    }
  }

  return [...explicit.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([term]) => term)
}

const recomputeHeuristicRelationships = (topics) => {
  const normalized = topics.map((topic, index) => ({ ...topic, order: index + 1 }))
  return normalized.map((topic, index) => {
    const topicText = `${topic.title} ${topic.subtopics.join(' ')} ${topic.sourceSpan.excerpt}`.toLowerCase()
    const topicTerms = new Set(topic.keyTerms.map((term) => term.toLowerCase()))
    const relationships = []

    normalized.forEach((other, otherIndex) => {
      if (other.id === topic.id) return
      const sharedTerms = other.keyTerms.filter((term) => {
        const lower = term.toLowerCase()
        return topicTerms.has(lower) || topicText.includes(lower)
      })
      if (sharedTerms.length === 0) return
      const isEarlier = otherIndex < index
      relationships.push({
        targetTopicId: other.id,
        targetTitle: other.title,
        kind: isEarlier ? 'earlier_term_heuristic' : 'shared_terms_heuristic',
        sharedTerms,
        label: isEarlier
          ? `Heuristic: references terms from earlier topic "${other.title}" (${sharedTerms.join(', ')}) — not a confirmed prerequisite`
          : `Heuristic: shares key terms with "${other.title}" (${sharedTerms.join(', ')})`,
      })
    })

    return { ...topic, relationships }
  })
}

export const analyzeCourseTextDeterministic = ({ fileName, text, analyzedAt = new Date().toISOString() }) => {
  const lines = text.split('\n')

  const extractMarkdown = () => {
    const hits = []
    let inFence = false
    lines.forEach((line, index) => {
      if (isFenceLine(line)) {
        inFence = !inFence
        return
      }
      if (inFence) return
      const match = line.match(MARKDOWN_HEADING_RE)
      if (match) hits.push({ lineIndex: index, level: match[1].length, title: match[2].trim() })
    })
    if (hits.length === 0) return null

    const hasH2 = hits.some((h) => h.level === 2)
    const h1Hits = hits.filter((h) => h.level === 1)
    const firstH2Index = hits.findIndex((h) => h.level === 2)
    const skipLoneDocH1 =
      hasH2
      && h1Hits.length === 1
      && hits[0].level === 1
      && firstH2Index > 0
      && lines.slice(hits[0].lineIndex + 1, hits[firstH2Index].lineIndex).filter((l) => l.trim().length > 0).length <= 2

    const mainTopicLevel = skipLoneDocH1 ? 2 : hasH2 ? 2 : 1
    // Example / check-your-understanding headings (at any level) are part of
    // the current topic's body, not separate topics. Filtering them out here
    // also merges their lines into the surrounding topic's source span.
    const keptHits = hits.filter((hit, idx) => {
      if (skipLoneDocH1 && idx === 0) return false
      return !isNonTopicHeadingTitle(hit.title)
    })
    if (keptHits.length === 0) return null
    const sections = []
    keptHits.forEach((hit, idx) => {
      const nextHitLine = idx + 1 < keptHits.length ? keptHits[idx + 1].lineIndex : lines.length
      const slice = lines.slice(hit.lineIndex + 1, nextHitLine)
      if (hit.level <= mainTopicLevel || sections.length === 0) {
        sections.push({
          title: hit.title,
          subtopics: [],
          startLine: hit.lineIndex + 1,
          endLine: nextHitLine,
          bodyLines: slice,
        })
      } else {
        const current = sections[sections.length - 1]
        current.subtopics.push(hit.title)
        current.endLine = nextHitLine
        current.bodyLines.push(...slice)
      }
    })
    return sections.length > 0 ? sections : null
  }

  const extractStructured = () => {
    const hits = []
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim()
      if (!trimmed) continue
      const nextLine = lines[i + 1]
      if (nextLine && /^={3,}\s*$/.test(nextLine.trim()) && trimmed.length <= 80) {
        if (!isNonTopicHeadingTitle(trimmed)) {
          hits.push({ lineIndex: i, title: trimmed, bodyStart: i + 2, kind: 'setext' })
        }
        i += 1
      } else if (LABELED_SECTION_RE.test(trimmed)) {
        hits.push({ lineIndex: i, title: trimmed.replace(/\s+/g, ' '), bodyStart: i + 1, kind: 'labeled' })
      } else {
        const numbered = trimmed.match(NUMBERED_SECTION_RE)
        if (numbered && !trimmed.endsWith('.')) {
          if (isLikelyNumberedHeading(numbered[1], numbered[2], trimmed)) {
            hits.push({ lineIndex: i, title: numbered[2].trim(), bodyStart: i + 1, kind: 'numbered' })
          }
        } else {
          const colon = trimmed.match(COLON_HEADER_RE)
          if (colon && !isNonTopicHeadingTitle(colon[1])) {
            hits.push({ lineIndex: i, title: colon[1].trim(), bodyStart: i + 1, kind: 'colon' })
          }
        }
      }
    }
    if (hits.length === 0) return null
    // When the course uses explicit "Topic/Chapter/Module N:" headings, those
    // define the topic structure; numbered lists, colon labels, and questions
    // inside them are body content, not additional topics.
    const labeledHits = hits.filter((hit) => hit.kind === 'labeled')
    const effectiveHits = labeledHits.length >= 2
      ? hits.filter((hit) => hit.kind === 'labeled' || hit.kind === 'setext')
      : hits
    return effectiveHits.map((hit, idx) => {
      const nextLine = idx + 1 < effectiveHits.length ? effectiveHits[idx + 1].lineIndex : lines.length
      return {
        title: hit.title,
        subtopics: [],
        startLine: hit.lineIndex + 1,
        endLine: nextLine,
        bodyLines: lines.slice(hit.bodyStart, nextLine),
      }
    })
  }

  const extractParagraphs = () => {
    const blocks = []
    let current = []
    let startLine = 1
    lines.forEach((line, idx) => {
      if (line.trim() === '') {
        if (current.length > 0) {
          blocks.push({ startLine, endLine: idx, lines: current })
          current = []
        }
      } else {
        if (current.length === 0) startLine = idx + 1
        current.push(line)
      }
    })
    if (current.length > 0) blocks.push({ startLine, endLine: lines.length, lines: current })

    return blocks.map((block, index) => {
      const firstSentence = (block.lines.join(' ').trim().split(/(?<=[.!?])\s+/)[0] || '')
      const words = firstSentence.split(/\s+/).filter(Boolean).slice(0, 7).join(' ')
      return {
        title: words.replace(/[:;,.!?]+$/, '') || `Section ${index + 1}`,
        subtopics: [],
        startLine: block.startLine,
        endLine: block.endLine,
        bodyLines: block.lines,
      }
    })
  }

  let extractionMode = 'paragraph_blocks'
  let rawSections = extractMarkdown()
  if (rawSections) {
    extractionMode = 'markdown_headings'
  } else {
    rawSections = extractStructured()
    if (rawSections) extractionMode = 'numbered_sections'
    else rawSections = extractParagraphs()
  }

  const baseTopics = rawSections.map((section, index) => {
    const firstBody = section.bodyLines.find((l) => l.trim().length > 0 && !isFenceLine(l))
    return {
      id: slugify(section.title, index + 1),
      order: index + 1,
      title: section.title,
      subtopics: section.subtopics,
      keyTerms: extractKeyTerms(section.title, section.bodyLines),
      sourceSpan: {
        startLine: section.startLine,
        endLine: Math.max(section.startLine, section.endLine),
        excerpt: truncateText(firstBody || section.title),
      },
      relationships: [],
      origin: 'extracted',
    }
  })

  const topics = recomputeHeuristicRelationships(baseTopics)
  const limitations = [
    'Mock / deterministic analysis relies on headings, explicit definitions, and shared terms; it may miss implicit topics or true conceptual prerequisites.',
  ]
  if (extractionMode === 'paragraph_blocks') {
    limitations.push('No clear headings or numbered sections were detected, so topics were segmented by paragraph breaks.')
  }
  if (topics.length > MAX_STUDY_PLAN_TOPICS) {
    limitations.push(`Found ${topics.length} candidate topics, which exceeds the supported maximum of ${MAX_STUDY_PLAN_TOPICS} topics per study plan. Remove or merge topics in the outline editor before approving — nothing has been discarded.`)
  }

  return {
    fileName,
    mode: 'mock',
    provider: 'mock',
    model: 'deterministic-mock',
    extractionMode,
    topics,
    limitations,
    analyzedAt,
  }
}

export const COURSE_ANALYSIS_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['topics'],
  properties: {
    topics: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['title', 'subtopics', 'keyTerms', 'startLine', 'endLine', 'excerpt', 'prerequisiteHints'],
        properties: {
          title: { type: 'STRING' },
          subtopics: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          keyTerms: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          startLine: { type: 'INTEGER' },
          endLine: { type: 'INTEGER' },
          excerpt: { type: 'STRING' },
          prerequisiteHints: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['targetTitle', 'reason'],
              properties: {
                targetTitle: { type: 'STRING' },
                reason: { type: 'STRING' },
              },
            },
          },
        },
      },
    },
  },
}

export const validateGeminiCourseAnalysis = (raw, text, fileName, model) => {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.topics) || raw.topics.length === 0) {
    return { ok: false, message: 'AI course analysis returned no topics.' }
  }

  const lines = text.split('\n')
  const lineCount = lines.length
  const courseBounds = { startLine: 1, endLine: lineCount }
  // Never silently truncate: more topics than the supported maximum is a
  // loud validation failure so the learner can narrow the course instead
  // of losing topics without knowing.
  if (raw.topics.length > MAX_STUDY_PLAN_TOPICS) {
    return {
      ok: false,
      message: `AI course analysis returned ${raw.topics.length} topics, exceeding the supported maximum of ${MAX_STUDY_PLAN_TOPICS} topics per study plan. Narrow the course or split it into smaller files and try again.`,
    }
  }
  const sanitized = []

  for (let i = 0; i < raw.topics.length; i += 1) {
    const item = raw.topics[i]
    if (!item || typeof item !== 'object' || !isNonEmptyString(item.title) || !isNonEmptyString(item.excerpt)) {
      return { ok: false, message: 'AI course analysis returned a topic without a title or verbatim excerpt.' }
    }

    const startLine = Number(item.startLine)
    const endLine = Number(item.endLine)
    if (
      !Number.isInteger(startLine)
      || !Number.isInteger(endLine)
      || !isValidLineRange(`${startLine}-${endLine}`, courseBounds)
    ) {
      return { ok: false, message: `AI course analysis returned an invalid line span (${item.startLine}–${item.endLine}) for "${item.title}".` }
    }

    const declaredSlice = lines.slice(startLine - 1, endLine).join('\n')
    if (!isQuoteGroundedInSource(item.excerpt, text) || !isQuoteGroundedInSource(item.excerpt, declaredSlice)) {
      return { ok: false, message: `AI course analysis excerpt for "${item.title}" could not be verified in the declared source lines.` }
    }

    const subtopics = Array.isArray(item.subtopics)
      ? item.subtopics.filter(isNonEmptyString).slice(0, 8)
      : []
    const keyTerms = Array.isArray(item.keyTerms)
      ? item.keyTerms.filter(isNonEmptyString).slice(0, 6)
      : []
    const hints = Array.isArray(item.prerequisiteHints) ? item.prerequisiteHints : []

    sanitized.push({
      id: slugify(item.title, i + 1),
      order: i + 1,
      title: item.title.trim(),
      subtopics,
      keyTerms,
      sourceSpan: {
        startLine,
        endLine,
        excerpt: item.excerpt.trim(),
      },
      rawHints: hints,
      relationships: [],
      origin: 'extracted',
    })
  }

  const topics = sanitized.map((topic) => {
    const relationships = []
    for (const hint of topic.rawHints) {
      if (!hint || !isNonEmptyString(hint.targetTitle) || !isNonEmptyString(hint.reason)) continue
      const target = sanitized.find(
        (candidate) =>
          candidate.id !== topic.id
          && normalizeCitationText(candidate.title) === normalizeCitationText(hint.targetTitle),
      )
      if (!target) continue
      relationships.push({
        targetTopicId: target.id,
        targetTitle: target.title,
        kind: target.order < topic.order ? 'earlier_term_heuristic' : 'shared_terms_heuristic',
        sharedTerms: topic.keyTerms.filter((term) => target.keyTerms.includes(term)),
        label: `AI-inferred relationship (not a verified prerequisite) to "${target.title}": ${hint.reason.trim()}`,
      })
    }
    const { rawHints: _raw, ...cleanTopic } = topic
    return { ...cleanTopic, relationships }
  })

  return {
    ok: true,
    analysis: {
      fileName,
      mode: 'live',
      provider: 'gemini',
      model,
      extractionMode: 'ai_gemini',
      topics,
      limitations: [
        `Topics and relationships were proposed by Gemini (${model}) from your uploaded notes and verified against line spans. Review and approve before studying.`,
      ],
      analyzedAt: new Date().toISOString(),
    },
  }
}

export const callGeminiCourseAnalysis = async ({ fileName, text }, config) => {
  const fetchImpl = config.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    return { ok: false, statusCode: 502, error: 'PROVIDER_UNAVAILABLE', message: 'Fetch client is unavailable.' }
  }

  const lines = text.split('\n')
  const maxAnalysisChars = config.maxAnalysisChars || 30000
  const numberedLines = []
  let charCount = 0
  for (let i = 0; i < lines.length; i += 1) {
    const entry = `L${i + 1}: ${lines[i]}`
    if (charCount + entry.length + 1 > maxAnalysisChars) break
    numberedLines.push(entry)
    charCount += entry.length + 1
  }

  const endpoint = `${config.geminiBaseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(config.geminiModel)}:generateContent`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs)

  const systemPrompt = [
    'You are Nexora analyzing uploaded course notes to propose an ordered study plan.',
    'Identify 1 to 10 logical study topics ordered from foundational to advanced.',
    'For each topic provide: title, subtopics (up to 6), keyTerms (up to 6), exact 1-based startLine and endLine from the numbered lines, a short verbatim excerpt copied character-for-character from those lines (without line-number prefixes), and prerequisiteHints pointing to other topic titles in your list.',
    'Do not invent content outside the uploaded notes.',
  ].join(' ')

  let response
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.geminiApiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: `Course file: ${fileName}\n\n${numberedLines.join('\n')}` }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: COURSE_ANALYSIS_RESPONSE_SCHEMA,
          maxOutputTokens: config.maxAnalysisOutputTokens || 2048,
        },
      }),
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      return {
        ok: false,
        statusCode: 504,
        error: 'PROVIDER_TIMEOUT',
        message: `Live AI course analysis timed out after ${Math.round(config.requestTimeoutMs / 1000)}s.`,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      error: 'PROVIDER_UNAVAILABLE',
      message: 'Could not reach the Gemini API endpoint for course analysis.',
    }
  }

  try {
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        statusCode: 502,
        error: 'PROVIDER_AUTH_ERROR',
        message: 'Live AI provider authentication failed. Check server API key configuration.',
      }
    }
    if (response.status === 429) {
      return {
        ok: false,
        statusCode: 429,
        error: 'PROVIDER_RATE_LIMITED',
        message: 'Live AI provider rate limit reached. Wait a moment and retry.',
      }
    }
    if (response.status === 400 && isInvalidApiKeyErrorBody(await readErrorBodyText(response))) {
      return {
        ok: false,
        statusCode: 502,
        error: 'PROVIDER_AUTH_ERROR',
        message: 'Live AI provider authentication failed. Check server API key configuration.',
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        statusCode: 502,
        error: 'PROVIDER_ERROR',
        message: `Live AI provider returned HTTP ${response.status} during course analysis.`,
      }
    }

    const rawText = await response.text()
    if (Buffer.byteLength(rawText, 'utf8') > (config.maxResponseBytes || 32768)) {
      return {
        ok: false,
        statusCode: 502,
        error: 'RESPONSE_TOO_LARGE',
        message: 'Provider course analysis response exceeded the byte limit.',
      }
    }

    let envelope
    try {
      envelope = JSON.parse(rawText)
    } catch {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        message: 'Provider returned invalid JSON during course analysis.',
      }
    }

    const jsonText = envelope?.candidates?.[0]?.content?.parts?.find((part) => typeof part?.text === 'string')?.text
    if (!isNonEmptyString(jsonText)) {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        message: 'Provider returned an empty course analysis response.',
      }
    }

    let parsed
    try {
      parsed = JSON.parse(jsonText)
    } catch {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        message: 'Provider course analysis could not be parsed as structured JSON.',
      }
    }

    const validated = validateGeminiCourseAnalysis(parsed, text, fileName, config.geminiModel)
    if (!validated.ok) {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        message: validated.message,
      }
    }

    return {
      ok: true,
      analysis: validated.analysis,
      usage: envelope?.usageMetadata
        ? {
          promptTokenCount: envelope.usageMetadata.promptTokenCount,
          candidatesTokenCount: envelope.usageMetadata.candidatesTokenCount,
          totalTokenCount: envelope.usageMetadata.totalTokenCount,
        }
        : undefined,
    }
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      return {
        ok: false,
        statusCode: 504,
        error: 'PROVIDER_TIMEOUT',
        message: `Live AI course analysis timed out after ${Math.round(config.requestTimeoutMs / 1000)}s.`,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      error: 'PROVIDER_UNAVAILABLE',
      message: 'Failed while reading course analysis from live AI provider.',
    }
  } finally {
    clearTimeout(timer)
  }
}
