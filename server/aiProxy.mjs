import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isQuoteGroundedInSource,
  isValidLineRange,
} from '../shared/citationValidation.mjs'
import { validateTopicQuestions } from '../shared/topicQuestionValidation.mjs'
import { MAX_STUDY_PLAN_TOPICS } from '../shared/topicLimits.mjs'
import {
  analyzeCourseTextDeterministic,
  callGeminiCourseAnalysis,
} from './courseAnalysisServer.mjs'
import { createCourseStore } from './courseStore.mjs'
import { chunkCourseByTopics, createStandaloneTopicChunks, DEFAULT_MAX_CHUNKS } from './rag/chunker.mjs'
import {
  DEFAULT_EMBED_BATCH_SIZE,
  DEFAULT_MAX_EMBED_RESPONSE_BYTES,
  embedSingleContent,
  VERIFIED_GEMINI_EMBEDDING_MODEL,
} from './rag/embeddings.mjs'
import {
  buildTopicRetrievalQuery,
  formatRetrievedContextPrompt,
  retrieveRelevantChunks,
} from './rag/retriever.mjs'
import {
  buildSessionVectorIndex,
  DEFAULT_MAX_INDEX_BYTES,
  ensureTopicQueryEmbeddings,
  isVectorIndexValid,
  summarizeVectorIndexDiagnostics,
} from './rag/vectorIndex.mjs'

export const VERIFIED_GEMINI_MODEL = 'gemini-3.5-flash-lite'
export const DEFAULT_TOPIC_STUDY_PROMPT_VERSION = 'v2-rag-grounded'
export { VERIFIED_GEMINI_EMBEDDING_MODEL }
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
export const MAX_COURSE_UPLOAD_BYTES = 250 * 1024

export const DEFAULT_PROXY_CONFIG = {
  port: Number(process.env.PORT || process.env.AI_PROXY_PORT || 8787),
  host: process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1',
  provider: (process.env.AI_PROVIDER || 'mock').toLowerCase(),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || VERIFIED_GEMINI_MODEL,
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL || VERIFIED_GEMINI_EMBEDDING_MODEL,
  geminiBaseUrl: process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL,
  dataDir: process.env.DATA_DIR || 'server/data',
  maxInputChars: 6000,
  maxAnalysisChars: 30000,
  maxOutputTokens: 1600,
  maxAnalysisOutputTokens: 2048,
  maxResponseBytes: 32768,
  maxEmbedResponseBytes: DEFAULT_MAX_EMBED_RESPONSE_BYTES,
  embedBatchSize: DEFAULT_EMBED_BATCH_SIZE,
  maxVectorChunks: DEFAULT_MAX_CHUNKS,
  maxIndexBytes: DEFAULT_MAX_INDEX_BYTES,
  maxSessionCalls: Number(process.env.AI_SESSION_LIMIT || 10),
  maxGlobalCalls: Number(process.env.AI_GLOBAL_LIMIT || 30),
  requestTimeoutMs: 15000,
  storePath: process.env.COURSE_STORE_PATH || (process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'courseStore.json') : ''),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
}

export const parseEnvContent = (raw) => {
  const parsed = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIndex = trimmed.indexOf('=')
    if (eqIndex <= 0) continue
    const key = trimmed.slice(0, eqIndex).trim()
    let value = trimmed.slice(eqIndex + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (key && !key.startsWith('VITE_')) {
      parsed[key] = value
    }
  }
  return parsed
}

export const loadServerEnvFile = (cwd = process.cwd(), fileName = '.env.local') => {
  const envPath = path.join(cwd, fileName)
  if (!fs.existsSync(envPath)) return {}
  try {
    return parseEnvContent(fs.readFileSync(envPath, 'utf8'))
  } catch {
    return {}
  }
}

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

// Gemini reports an invalid API key as HTTP 400 with reason API_KEY_INVALID
// (not 401/403), so auth failures must be detected from the error body too.
const isInvalidApiKeyErrorBody = (text) => /API_KEY_INVALID|API key not valid/i.test(typeof text === 'string' ? text : '')

const readErrorBodyText = async (response) => {
  if (!response || typeof response.text !== 'function') return ''
  return response.text().catch(() => '')
}

const isSafeTopicId = (value) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,127}$/.test(String(value || '').trim())

const findApprovedPlanTopic = (sessionState, topicId) => {
  if (!sessionState?.plan?.approved || !Array.isArray(sessionState.plan.topics)) return null
  return sessionState.plan.topics.find((topic) => topic?.id === topicId) || null
}

const sanitizeSessionId = (raw) => {
  const candidate = String(raw || '').trim()
  return /^[a-zA-Z0-9_-]{4,64}$/.test(candidate) ? candidate : 'default'
}

export const TOPIC_STUDY_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['topicIntroduction', 'explanation', 'practicalExample', 'keyTerminology', 'sourceCitations', 'questions'],
  properties: {
    topicIntroduction: { type: 'STRING' },
    explanation: { type: 'STRING' },
    practicalExample: { type: 'STRING' },
    keyTerminology: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    sourceCitations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['lineRange', 'quote'],
        properties: {
          lineRange: { type: 'STRING' },
          quote: { type: 'STRING' },
        },
      },
    },
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: [
          'id',
          'difficulty',
          'prompt',
          'options',
          'correctOptionId',
          'reasoningPrompt',
          'reasoningOptions',
          'correctReasoningId',
          'perOptionFeedback',
          'perReasoningFeedback',
          'sourceQuote',
        ],
        properties: {
          id: { type: 'STRING' },
          difficulty: { type: 'STRING', enum: ['foundational', 'applied'] },
          prompt: { type: 'STRING' },
          options: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['id', 'label', 'text'],
              properties: {
                id: { type: 'STRING', enum: ['a', 'b', 'c'] },
                label: { type: 'STRING', enum: ['A', 'B', 'C'] },
                text: { type: 'STRING' },
              },
            },
          },
          correctOptionId: { type: 'STRING', enum: ['a', 'b', 'c'] },
          reasoningPrompt: { type: 'STRING' },
          reasoningOptions: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['id', 'label', 'text'],
              properties: {
                id: { type: 'STRING', enum: ['r1', 'r2', 'r3'] },
                label: { type: 'STRING' },
                text: { type: 'STRING' },
              },
            },
          },
          correctReasoningId: { type: 'STRING', enum: ['r1', 'r2', 'r3'] },
          perOptionFeedback: {
            type: 'OBJECT',
            required: ['a', 'b', 'c'],
            properties: {
              a: { type: 'STRING' },
              b: { type: 'STRING' },
              c: { type: 'STRING' },
            },
          },
          perReasoningFeedback: {
            type: 'OBJECT',
            required: ['r1', 'r2', 'r3'],
            properties: {
              r1: { type: 'STRING' },
              r2: { type: 'STRING' },
              r3: { type: 'STRING' },
            },
          },
          sourceQuote: { type: 'STRING' },
        },
      },
    },
  },
}

const pickVerbatimQuotes = (sourceText) => {
  const lines = sourceText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 12 && !line.startsWith('#'))

  const pool = lines.length > 0
    ? lines
    : sourceText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)

  const first = (pool[0] || sourceText.trim()).slice(0, 140).trim()
  const second = (pool[1] || pool[0] || sourceText.trim()).slice(0, 140).trim()
  return [first, second]
}

export const buildMockTopicPackage = ({
  topicId,
  topicTitle,
  keyTerms = [],
  sourceText,
  startLine = 1,
  endLine = 1,
}) => {
  const [quote1, quote2] = pickVerbatimQuotes(sourceText)
  const primaryTerm = keyTerms[0] || topicTitle
  const secondaryTerm = keyTerms[1] || 'step-by-step reasoning'

  return {
    topicId,
    mode: 'mock',
    provider: 'mock',
    model: 'deterministic-mock',
    promptVersion: DEFAULT_TOPIC_STUDY_PROMPT_VERSION,
    maxOutputTokensUsed: Math.min(DEFAULT_PROXY_CONFIG.maxOutputTokens, 720),
    topicIntroduction: `This lesson introduces "${topicTitle}" using your uploaded course section (lines ${startLine}–${endLine}).`,
    keyTerminology: keyTerms.length > 0 ? keyTerms.slice(0, 5) : [primaryTerm, secondaryTerm],
    explanation:
      `Mocked grounded summary for "${topicTitle}" (lines ${startLine}–${endLine}): `
      + `Your notes center on ${primaryTerm} and connect it to ${secondaryTerm}. `
      + `Focus on what the source explicitly states: "${quote1}".`,
    practicalExample: `Practical walkthrough based on your notes: "${quote2}".`,
    sourceCitations: [
      {
        lineRange: `L${startLine}–L${endLine}`,
        quote: quote1,
      },
    ],
    questions: [
      {
        id: `${topicId}-q1`,
        difficulty: 'foundational',
        prompt: `Based on your uploaded notes for "${topicTitle}", which statement best matches the source text?`,
        options: [
          {
            id: 'a',
            label: 'A',
            text: `It directly aligns with "${quote1}".`,
          },
          {
            id: 'b',
            label: 'B',
            text: `It claims ${primaryTerm} works identically in every unrelated context without constraints.`,
          },
          {
            id: 'c',
            label: 'C',
            text: `It states that ${primaryTerm} is never used in this topic.`,
          },
        ],
        correctOptionId: 'a',
        reasoningPrompt: 'Why does that answer hold according to your notes?',
        reasoningOptions: [
          {
            id: 'r1',
            label: 'Directly stated in source slice',
            text: `The uploaded notes explicitly support "${quote1}".`,
          },
          {
            id: 'r2',
            label: 'Overgeneralized rule',
            text: 'I assumed a universal rule even though the notes state specific behavior.',
          },
          {
            id: 'r3',
            label: 'Keyword guess',
            text: 'I picked an option only because it repeated a familiar word.',
          },
        ],
        correctReasoningId: 'r1',
        perOptionFeedback: {
          a: 'Correct—this choice stays faithful to the uploaded excerpt.',
          b: 'Not quite. Avoid stretching the claim beyond what your notes actually state.',
          c: 'Not quite. Re-read the cited lines to see how the concept is actually introduced.',
        },
        perReasoningFeedback: {
          r1: 'Sound reasoning: you tied your answer back to the cited source text.',
          r2: 'Right or wrong answer, generalizing beyond the notes can hide a gap. Check the exact constraint in the excerpt.',
          r3: 'Keyword matching is not enough—verify the relationship described in the source lines.',
        },
        sourceQuote: quote1,
      },
      {
        id: `${topicId}-q2`,
        difficulty: 'applied',
        prompt: `When applying "${topicTitle}" (${secondaryTerm}), what should you verify first from your notes?`,
        options: [
          {
            id: 'a',
            label: 'A',
            text: 'Skip the conditions in the notes and jump straight to memorizing the title.',
          },
          {
            id: 'b',
            label: 'B',
            text: `Verify the mechanism or rule described in "${quote2}".`,
          },
          {
            id: 'c',
            label: 'C',
            text: 'Treat all key terms in the section as interchangeable synonyms.',
          },
        ],
        correctOptionId: 'b',
        reasoningPrompt: 'Which reasoning step supports checking understanding on this topic?',
        reasoningOptions: [
          {
            id: 'r1',
            label: 'Verify mechanism against source',
            text: `Checking how "${quote2}" applies prevents surface-level guessing.`,
          },
          {
            id: 'r2',
            label: 'Treat terms as identical',
            text: 'All terms in one section mean the exact same thing.',
          },
          {
            id: 'r3',
            label: 'Memorize label only',
            text: 'Recognizing the heading name proves mastery.',
          },
        ],
        correctReasoningId: 'r1',
        perOptionFeedback: {
          a: 'Skipping the underlying rule makes it easy to miss edge cases.',
          b: 'Correct—checking the stated mechanism ensures your understanding matches the notes.',
          c: 'Related terms in a section still play distinct roles; check how the excerpt separates them.',
        },
        perReasoningFeedback: {
          r1: 'Strong reasoning: verifying the mechanism against the cited excerpt builds transferable understanding.',
          r2: 'Careful: shared context does not mean terms are interchangeable.',
          r3: 'Recognizing a heading is familiarity, not proof of understanding.',
        },
        sourceQuote: quote2,
      },
    ],
  }
}

export const validateServerTopicPayload = (pkg, sourceText, lineBounds) => {
  if (!isNonEmptyString(sourceText)) {
    return { ok: false, reasonCode: 'INVALID_TOPIC_SOURCE', message: 'Topic source slice is missing or empty.' }
  }
  if (
    lineBounds
    && (
      !Number.isInteger(Number(lineBounds.startLine))
      || !Number.isInteger(Number(lineBounds.endLine))
      || Number(lineBounds.startLine) < 1
      || Number(lineBounds.endLine) < Number(lineBounds.startLine)
    )
  ) {
    return { ok: false, reasonCode: 'INVALID_TOPIC_SOURCE', message: 'Topic line bounds are invalid.' }
  }
  if (!pkg || typeof pkg !== 'object') {
    return { ok: false, reasonCode: 'INVALID_EXPLANATION_CITATION', message: 'Generated payload is not a JSON object.' }
  }
  if (!isNonEmptyString(pkg.explanation) || pkg.explanation.length > 2000) {
    return { ok: false, reasonCode: 'INVALID_EXPLANATION_CITATION', message: 'Generated explanation is missing or exceeds length bounds.' }
  }

  if (!Array.isArray(pkg.sourceCitations) || pkg.sourceCitations.length === 0) {
    return { ok: false, reasonCode: 'INVALID_EXPLANATION_CITATION', message: 'Generated output must include at least one source citation.' }
  }

  for (const citation of pkg.sourceCitations) {
    if (!citation || !isNonEmptyString(citation.lineRange) || !isValidLineRange(citation.lineRange, lineBounds)) {
      return {
        ok: false,
        reasonCode: 'INVALID_LINE_RANGE',
        message: 'Generated explanation citation returned an invalid or out-of-range lineRange.',
      }
    }
    if (!isNonEmptyString(citation.quote) || !isQuoteGroundedInSource(citation.quote, sourceText)) {
      return {
        ok: false,
        reasonCode: 'INVALID_EXPLANATION_CITATION',
        message: 'Generated explanation citation could not be verified in the source slice.',
      }
    }
  }

  const questionsCheck = validateTopicQuestions(pkg.questions, sourceText)
  if (!questionsCheck.ok) {
    return {
      ok: false,
      reasonCode: questionsCheck.reasonCode || 'UNGROUNDED_SOURCE_QUOTE',
      message: questionsCheck.message,
    }
  }

  return { ok: true }
}

const evaluateQuestionServerSide = (question, selectedOptionId, selectedReasoningId) => {
  const answerCorrect = selectedOptionId === question.correctOptionId
  const reasoningCorrect = selectedReasoningId === question.correctReasoningId

  if (answerCorrect && reasoningCorrect) {
    return {
      outcome: 'both_correct',
      canAdvance: true,
      selectedOptionId,
      selectedReasoningId,
      headline: 'Answer and reasoning match your notes',
      feedback:
        question.perReasoningFeedback?.[selectedReasoningId]
        ?? question.perOptionFeedback?.[selectedOptionId]
        ?? 'Both your answer and reasoning align with the cited excerpt.',
      sourceQuote: question.sourceQuote,
    }
  }

  if (answerCorrect && !reasoningCorrect) {
    return {
      outcome: 'answer_only',
      canAdvance: false,
      selectedOptionId,
      selectedReasoningId,
      headline: 'Right answer, shaky reasoning',
      feedback:
        question.perReasoningFeedback?.[selectedReasoningId]
        ?? 'Your answer matches, but the selected reasoning does not follow the cited evidence. Adjust your reasoning and retry.',
      sourceQuote: question.sourceQuote,
    }
  }

  return {
    outcome: 'incorrect',
    canAdvance: false,
    selectedOptionId,
    selectedReasoningId,
    headline: 'Revisit the cited excerpt and try again',
    feedback:
      question.perOptionFeedback?.[selectedOptionId]
      ?? 'That choice does not match the uploaded notes. Check the source quote below and retry.',
    sourceQuote: question.sourceQuote,
  }
}

const buildGeminiRequestBody = ({
  topicId,
  topicTitle,
  keyTerms,
  sourceText,
  retrievedContext,
  retrievalMode,
  startLine,
  endLine,
  maxOutputTokens,
}) => {
  const hasRagContext = isNonEmptyString(retrievedContext)
  const systemPrompt = [
    'You are Nexora generating a strictly source-grounded micro-lesson.',
    hasRagContext
      ? 'Explain ONLY what the retrieved course context supports. Do NOT invent external facts or contradict the retrieved material.'
      : 'Use ONLY facts, rules, and mechanisms present in the provided uploaded course excerpt. Do NOT invent external facts or contradict the excerpt.',
    'Return JSON matching the schema with:',
    '- topicIntroduction: 1 to 2 concise sentences introducing the topic and why it matters based on the retrieved context.',
    '- explanation: 1 concise explanation (under 160 words) explaining the core concept and mechanisms grounded in the retrieved passages.',
    '- practicalExample: 1 clear concrete example consistent with the source material illustrating how the concept works in practice.',
    '- keyTerminology: 2 to 5 important terms directly appearing in the source context.',
    hasRagContext
      ? '- sourceCitations: copy verbatim quote(s) directly from the [PRIMARY TOPIC] lines. Each retrieved line is prefixed with its original uploaded document line number [L<number>] — use ONLY those original document line numbers for lineRange (e.g. "L3-L9" or "L6"). NEVER renumber lines starting at L1 and NEVER invent a line range.'
      : '- sourceCitations: verbatim quote(s) copied from the excerpt with exact lineRange.',
    '- If an exact supporting quotation cannot be found in the [PRIMARY TOPIC] source lines, do NOT fabricate or paraphrase a quote.',
    '- questions: EXACTLY 2 checks: [1] difficulty "foundational" testing understanding of the core concept or mechanism; [2] difficulty "applied" introducing a NEW realistic scenario (e.g., retrieving the 20th array item or inserting a song after the current track) that is NOT copied verbatim from any Example in the excerpt, yet is completely answerable using the rules in the retrieved context without inventing unsupported facts.',
    '- Never use reading-comprehension framing such as "According to the text", "Based on the text", "As stated in the excerpt", or "The excerpt explicitly states..." in question prompts or reasoningOptions; reason about the underlying mechanism instead and put verbatim evidence in sourceQuote.',
    '- Each question must have 3 distinct options (ids a, b, c; labels A, B, C) with 1 correctOptionId, 3 distinct reasoningOptions (ids r1, r2, r3) with 1 correctReasoningId, clear perOptionFeedback for all 3 options, clear perReasoningFeedback for all 3 reasoningOptions, and a verbatim sourceQuote substring copied from the [PRIMARY TOPIC] lines (never invent quotes).',
  ].join(' ')

  const userPrompt = hasRagContext
    ? JSON.stringify({
      topicId,
      topicTitle,
      keyTerms: keyTerms.slice(0, 6),
      lineRange: `L${startLine}-L${endLine}`,
      retrievalMode: retrievalMode || 'hybrid',
      retrievedContext,
    })
    : JSON.stringify({
      topicId,
      topicTitle,
      keyTerms: keyTerms.slice(0, 6),
      lineRange: `L${startLine}-L${endLine}`,
      sourceText,
    })

  return {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: TOPIC_STUDY_RESPONSE_SCHEMA,
      maxOutputTokens,
    },
  }
}

export const callGeminiTopicStudy = async (requestData, config) => {
  const fetchImpl = config.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      statusCode: 502,
      error: 'PROVIDER_UNAVAILABLE',
      message: 'Fetch client is unavailable in this Node runtime.',
    }
  }

  const endpoint = `${config.geminiBaseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(config.geminiModel)}:generateContent`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.requestTimeoutMs)

  let response
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.geminiApiKey,
      },
      body: JSON.stringify(
        buildGeminiRequestBody({
          ...requestData,
          maxOutputTokens: config.maxOutputTokens,
        }),
      ),
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      return {
        ok: false,
        statusCode: 504,
        error: 'PROVIDER_TIMEOUT',
        message: `Live AI provider timed out after ${Math.round(config.requestTimeoutMs / 1000)}s.`,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      error: 'PROVIDER_UNAVAILABLE',
      message: 'Could not reach the Gemini API endpoint.',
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
        message: 'Live AI provider rate limit reached. Try again shortly or switch to mock mode.',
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
        message: `Live AI provider returned HTTP ${response.status}.`,
      }
    }

    const rawText = await response.text()
    if (Buffer.byteLength(rawText, 'utf8') > config.maxResponseBytes) {
      return {
        ok: false,
        statusCode: 502,
        error: 'RESPONSE_TOO_LARGE',
        message: `Provider response exceeded the ${config.maxResponseBytes}-byte safety limit.`,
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
        message: 'Provider returned invalid JSON.',
      }
    }

    const candidate = envelope?.candidates?.[0]
    const jsonText = candidate?.content?.parts?.find((part) => typeof part?.text === 'string')?.text
    if (!isNonEmptyString(jsonText)) {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        message: 'Provider returned an empty candidate payload.',
      }
    }

    let parsedPayload
    try {
      parsedPayload = JSON.parse(jsonText)
    } catch {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        message: 'Provider structured output could not be parsed as JSON.',
      }
    }

    const normalizedPackage = {
      ...parsedPayload,
      topicId: requestData.topicId,
      mode: 'live',
      provider: 'gemini',
      model: config.geminiModel,
    }

    const grounded = validateServerTopicPayload(normalizedPackage, requestData.sourceText, {
      startLine: requestData.startLine,
      endLine: requestData.endLine,
    })
    if (!grounded.ok) {
      return {
        ok: false,
        statusCode: 502,
        error: 'INVALID_PROVIDER_RESPONSE',
        reasonCode: grounded.reasonCode,
        message: grounded.message,
      }
    }

    return {
      ok: true,
      data: normalizedPackage,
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
        message: `Live AI provider timed out after ${Math.round(config.requestTimeoutMs / 1000)}s.`,
      }
    }
    return {
      ok: false,
      statusCode: 502,
      error: 'PROVIDER_UNAVAILABLE',
      message: 'Failed while reading response from the live AI provider.',
    }
  } finally {
    clearTimeout(timer)
  }
}

const readJsonBody = async (req, maxBytes) => {
  let rawBody = ''
  for await (const chunk of req) {
    rawBody += chunk.toString('utf8')
    if (Buffer.byteLength(rawBody, 'utf8') > maxBytes) {
      return { ok: false, statusCode: 400, error: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds allowed size.' }
    }
  }
  try {
    return { ok: true, body: JSON.parse(rawBody || '{}') }
  } catch {
    return { ok: false, statusCode: 400, error: 'INVALID_JSON', message: 'Request body must be valid JSON.' }
  }
}

const logOperationalMetadata = (entry) => {
  if (process.env.VITEST) return
  const parts = Object.entries(entry)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}`)
  console.info(`[aiProxy] ${parts.join(' ')}`)
}

export const createProxyHandler = (customConfig = {}) => {
  const config = {
    ...DEFAULT_PROXY_CONFIG,
    ...customConfig,
  }
  const provider = String(config.provider || 'mock').toLowerCase()
  const isGemini = provider === 'gemini'
  const hasGeminiKey = isNonEmptyString(config.geminiApiKey)
  const store = customConfig.courseStore || createCourseStore({ storePath: config.storePath })
  const sessionCounts = new Map()
  const embeddingRequestCounts = new Map()
  const lastRetrievalMeta = new Map()
  const validationFailureCounts = new Map()
  const ipCounts = new Map()
  let globalCalls = 0

  const addEmbeddingRequests = (sid, count) => {
    if (!count || count <= 0) return
    embeddingRequestCounts.set(sid, (embeddingRequestCounts.get(sid) || 0) + count)
  }

  const recordValidationFailure = (sid, code) => {
    if (!code) return
    const current = validationFailureCounts.get(sid) || {}
    validationFailureCounts.set(sid, {
      ...current,
      [code]: (current[code] || 0) + 1,
    })
  }

  const buildRagDiagnostics = (sid, override = {}) => {
    const indexSummary = summarizeVectorIndexDiagnostics(
      store.getVectorIndex(sid),
      config.geminiEmbeddingModel,
    )
    const last = lastRetrievalMeta.get(sid) || null
    const failures = validationFailureCounts.get(sid) || {}
    return {
      ...indexSummary,
      embeddingRequestCount: embeddingRequestCounts.get(sid) || 0,
      lessonGenerationRequestCount: sessionCounts.get(sid) || 0,
      retrievalMode:
        override.retrievalMode
        || last?.retrievalMode
        || (indexSummary.vectorIndexExists ? 'hybrid' : 'lexical_fallback'),
      retrievalLatencyMs: override.retrievalLatencyMs ?? last?.retrievalLatencyMs ?? null,
      retrievedChunkCount: override.retrievedChunkCount ?? last?.retrievedChunkCount ?? 0,
      indexedChunkCount: override.indexedChunkCount ?? indexSummary.indexedChunkCount,
      validationFailureCounts: failures,
      ...(override.validationCode ? { lastValidationCode: override.validationCode } : {}),
      ...(override.chunks ? { retrievedChunks: override.chunks } : {}),
    }
  }

  return async (req, res) => {
    const corsHeaders = () => {
      const origin = req.headers?.origin || ''
      const allowed = config.allowedOrigins.length > 0
        ? config.allowedOrigins.includes(origin)
        : true
      if (!allowed) return {}
      return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, x-session-id',
        'Access-Control-Max-Age': '86400',
      }
    }

    const sendJson = (statusCode, payload, extraHeaders = {}) => {
      res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders(),
        ...extraHeaders,
      })
      res.end(JSON.stringify(payload))
    }

    // Handle CORS preflight requests.
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...corsHeaders(),
        'Content-Length': '0',
      })
      res.end()
      return
    }

    const urlPath = (req.url || '/').split('?')[0]
    const sessionId = sanitizeSessionId(req.headers?.['x-session-id'])
    const clientIp = String(req.socket?.remoteAddress || 'local')

    const checkAndConsumeQuota = () => {
      const sessionUsed = sessionCounts.get(sessionId) || 0
      const ipUsed = ipCounts.get(clientIp) || 0
      const ipLimit = Math.max(config.maxSessionCalls * 2, config.maxGlobalCalls)

      if (globalCalls >= config.maxGlobalCalls) {
        return {
          ok: false,
          error: 'GLOBAL_LIMIT_REACHED',
          message: `Server API budget (${config.maxGlobalCalls} calls) reached. Cached content remains available.`,
        }
      }
      if (sessionUsed >= config.maxSessionCalls || ipUsed >= ipLimit) {
        return {
          ok: false,
          error: 'SESSION_LIMIT_REACHED',
          message: `Session request limit (${config.maxSessionCalls}) reached. Cached topics remain available with 0 requests.`,
        }
      }

      globalCalls += 1
      sessionCounts.set(sessionId, sessionUsed + 1)
      ipCounts.set(clientIp, ipUsed + 1)
      return {
        ok: true,
        remainingCalls: Math.max(0, config.maxSessionCalls - (sessionUsed + 1)),
      }
    }

    if (req.method === 'GET' && urlPath === '/api/health') {
      const used = sessionCounts.get(sessionId) || 0
      const aiAvailable = isGemini ? hasGeminiKey : true

      sendJson(200, {
        ok: true,
        mode: isGemini ? 'live' : 'mock',
        provider: isGemini ? 'gemini' : 'mock',
        model: isGemini ? config.geminiModel : 'deterministic-mock',
        aiAvailable,
        liveProviderConnected: isGemini && hasGeminiKey,
        sessionLimit: config.maxSessionCalls,
        remainingCalls: Math.max(0, config.maxSessionCalls - used),
        ragDiagnostics: buildRagDiagnostics(sessionId),
        reason: isGemini && !hasGeminiKey
          ? 'Gemini provider is selected, but GEMINI_API_KEY is not configured on the server.'
          : undefined,
      })
      return
    }

    if (req.method === 'GET' && (urlPath === '/api/course/state' || urlPath === '/api/course/progress')) {
      const state = store.getSessionState(sessionId)
      sendJson(
        200,
        urlPath === '/api/course/progress'
          ? { topicProgress: state.topicProgress, report: state.report }
          : { ...state, ragDiagnostics: buildRagDiagnostics(sessionId) },
      )
      return
    }

    if (req.method === 'DELETE' && urlPath === '/api/course/state') {
      lastRetrievalMeta.delete(sessionId)
      const cleared = store.clearSession(sessionId)
      sendJson(200, { ...cleared, ragDiagnostics: buildRagDiagnostics(sessionId) })
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/analyze') {
      if (isGemini && !hasGeminiKey) {
        sendJson(503, {
          error: 'PROVIDER_NOT_CONFIGURED',
          message: 'Gemini provider is selected, but GEMINI_API_KEY is not configured on the server.',
        })
        return
      }

      const parsedBody = await readJsonBody(req, MAX_COURSE_UPLOAD_BYTES + 16384)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }

      const { fileName, extension, sizeBytes, text } = parsedBody.body
      if (!isNonEmptyString(fileName) || !isNonEmptyString(text)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'fileName and non-empty text are required.' })
        return
      }
      if (extension !== '.txt' && extension !== '.md') {
        sendJson(400, { error: 'UNSUPPORTED_TYPE', message: 'Only .txt and .md course files are supported.' })
        return
      }
      if (Buffer.byteLength(text, 'utf8') > MAX_COURSE_UPLOAD_BYTES) {
        sendJson(400, { error: 'OVERSIZED_FILE', message: 'Uploaded course text exceeds the 250 KB limit.' })
        return
      }

      const quota = checkAndConsumeQuota()
      if (!quota.ok) {
        sendJson(429, { error: quota.error, message: quota.message })
        return
      }

      const cleanDoc = {
        fileName: fileName.trim(),
        extension,
        sizeBytes: Number(sizeBytes) || Buffer.byteLength(text, 'utf8'),
        text,
        lineCount: text.split('\n').length,
        wordCount: text.trim().split(/\s+/).filter(Boolean).length,
        characterCount: text.length,
        loadedAt: new Date().toISOString(),
      }

      let analysis
      let usage
      if (isGemini) {
        const result = await callGeminiCourseAnalysis({ fileName: cleanDoc.fileName, text }, config)
        if (!result.ok) {
          logOperationalMetadata({
            action: 'course_analyze',
            provider: 'gemini',
            model: config.geminiModel,
            status: result.statusCode,
            error: result.error,
          })
          sendJson(result.statusCode, {
            error: result.error,
            message: result.message,
            remainingCalls: quota.remainingCalls,
          })
          return
        }
        analysis = result.analysis
        usage = result.usage
      } else {
        analysis = analyzeCourseTextDeterministic({ fileName: cleanDoc.fileName, text })
      }

      const plan = {
        sourceFileName: analysis.fileName,
        mode: analysis.mode,
        provider: analysis.provider,
        model: analysis.model,
        extractionMode: analysis.extractionMode,
        topics: analysis.topics,
        limitations: analysis.limitations,
        approved: false,
      }

      const saved = store.setAnalyzedCourse(sessionId, cleanDoc, plan)
      lastRetrievalMeta.delete(sessionId)

      let ragOverride = {}
      if (isGemini && hasGeminiKey) {
        const indexResult = await buildSessionVectorIndex(
          { sessionId, courseText: cleanDoc.text, topics: plan.topics },
          config,
        )
        addEmbeddingRequests(sessionId, indexResult.embeddingRequestCount || 0)
        if (indexResult.ok) {
          store.saveVectorIndex(sessionId, indexResult.vectorIndex)
          ragOverride = { retrievalMode: 'hybrid', indexedChunkCount: indexResult.vectorIndex.chunks.length }
          logOperationalMetadata({
            action: 'rag_index',
            embeddingModel: config.geminiEmbeddingModel,
            dimensions: indexResult.vectorIndex.dimensions,
            chunksCount: indexResult.vectorIndex.chunks.length,
            embeddingRequests: indexResult.embeddingRequestCount,
          })
        } else {
          ragOverride = { retrievalMode: 'lexical_fallback', indexedChunkCount: indexResult.chunkCount || 0 }
          lastRetrievalMeta.set(sessionId, ragOverride)
          logOperationalMetadata({
            action: 'rag_index_fallback',
            embeddingModel: config.geminiEmbeddingModel,
            error: indexResult.error,
            embeddingRequests: indexResult.embeddingRequestCount,
          })
        }
      } else {
        const deterministicChunks = chunkCourseByTopics(
          { sessionId, courseText: cleanDoc.text, topics: plan.topics },
          { maxChunks: config.maxVectorChunks },
        )
        ragOverride = { retrievalMode: 'lexical_fallback', indexedChunkCount: deterministicChunks.chunks.length }
        lastRetrievalMeta.set(sessionId, ragOverride)
      }

      logOperationalMetadata({
        action: 'course_analyze',
        provider: isGemini ? 'gemini' : 'mock',
        model: analysis.model,
        status: 200,
        topicsCount: analysis.topics.length,
        usage,
      })

      sendJson(200, {
        analysis,
        plan: saved.plan,
        report: saved.report,
        remainingCalls: quota.remainingCalls,
        usage,
        ragDiagnostics: buildRagDiagnostics(sessionId, ragOverride),
      })
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/plan') {
      const parsedBody = await readJsonBody(req, 128 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }

      const candidatePlan = parsedBody.body?.plan
      if (!candidatePlan || typeof candidatePlan !== 'object' || !Array.isArray(candidatePlan.topics)) {
        sendJson(400, { error: 'INVALID_PLAN', message: 'A valid plan object with topics is required.' })
        return
      }
      const currentState = store.getSessionState(sessionId)
      if (!currentState.course) {
        sendJson(409, { error: 'COURSE_NOT_FOUND', message: 'Upload and analyze a course before saving a study plan.' })
        return
      }
      if (candidatePlan.approved && candidatePlan.topics.length === 0) {
        sendJson(400, { error: 'EMPTY_PLAN', message: 'Cannot approve an empty study plan.' })
        return
      }
      if (candidatePlan.topics.length > MAX_STUDY_PLAN_TOPICS) {
        sendJson(400, {
          error: 'TOO_MANY_TOPICS',
          message: `A study plan may contain at most ${MAX_STUDY_PLAN_TOPICS} topics (received ${candidatePlan.topics.length}). Remove or merge topics in the outline editor before saving — no topics were discarded.`,
        })
        return
      }
      const topicIds = new Set()
      if (candidatePlan.topics.some((topic) => {
        if (!topic || !isSafeTopicId(topic.id) || !isNonEmptyString(topic.title) || topic.title.trim().length > 160) return true
        if (topicIds.has(topic.id)) return true
        topicIds.add(topic.id)
        return false
      })) {
        sendJson(400, { error: 'INVALID_TOPICS', message: 'Each topic in the plan must include an id and non-empty title.' })
        return
      }
      if (candidatePlan.sourceFileName !== currentState.course.fileName) {
        sendJson(409, { error: 'COURSE_MISMATCH', message: 'The study plan does not belong to the currently uploaded course.' })
        return
      }

      const saved = store.savePlan(sessionId, candidatePlan)
      const existingIndex = store.getVectorIndex(sessionId)
      const currentCourseText = saved.course?.text
      if (
        isGemini
        && hasGeminiKey
        && existingIndex
        && currentCourseText
        && isVectorIndexValid(existingIndex, {
          sessionId,
          courseText: currentCourseText,
          embeddingModel: config.geminiEmbeddingModel,
        })
      ) {
        const querySync = await ensureTopicQueryEmbeddings(existingIndex, saved.plan.topics, config)
        addEmbeddingRequests(sessionId, querySync.embeddingRequestCount || 0)
        if (querySync.ok && querySync.updatedCount > 0) {
          store.saveVectorIndex(sessionId, querySync.vectorIndex)
        }
      }

      sendJson(200, {
        plan: saved.plan,
        report: saved.report,
        ragDiagnostics: buildRagDiagnostics(sessionId),
      })
      return
    }

    if (req.method === 'POST' && urlPath === '/api/ai/topic-study') {
      const parsedBody = await readJsonBody(req, config.maxInputChars + 4096)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }

      const body = parsedBody.body
      const sourceText = typeof body.sourceText === 'string' ? body.sourceText.trim() : ''
      const topicTitle = typeof body.topicTitle === 'string' ? body.topicTitle.trim() : ''
      const topicId = typeof body.topicId === 'string' ? body.topicId.trim() : ''
      const cacheKey = typeof body.cacheKey === 'string' ? body.cacheKey.trim() : ''
      const requestedPromptVersion = isNonEmptyString(body.promptVersion)
        ? body.promptVersion.trim()
        : DEFAULT_TOPIC_STUDY_PROMPT_VERSION
      const customQueryText = typeof body.queryText === 'string' ? body.queryText.trim() : ''

      if (!topicId || !topicTitle || !sourceText) {
        sendJson(400, {
          error: 'MISSING_FIELDS',
          message: 'topicId, topicTitle, and sourceText are required.',
        })
        return
      }

      if (sourceText.length > config.maxInputChars) {
        sendJson(400, {
          error: 'SOURCE_TOO_LARGE',
          message: `Topic source exceeds the ${config.maxInputChars}-character limit.`,
        })
        return
      }

      const sessionState = store.getSessionState(sessionId)
      const approvedTopic = findApprovedPlanTopic(sessionState, topicId)
      if (sessionState.course && !approvedTopic) {
        sendJson(409, {
          error: 'TOPIC_NOT_APPROVED',
          message: 'Approve the current study plan before generating a lesson for this topic.',
        })
        return
      }

      if (cacheKey) {
        const cached = store.getTopicPackage(sessionId, cacheKey)
        const cachedPromptVersion = typeof cached?.promptVersion === 'string' ? cached.promptVersion : ''
        const versionMatches = cachedPromptVersion === requestedPromptVersion
        const preCacheSessionState = store.getSessionState(sessionId)
        const preCacheIndex = isGemini ? store.getVectorIndex(sessionId) : null
        const hybridNowAvailable = Boolean(
          isGemini
          && typeof preCacheSessionState.course?.text === 'string'
          && preCacheIndex
          && isVectorIndexValid(preCacheIndex, {
            sessionId,
            courseText: preCacheSessionState.course.text,
            embeddingModel: config.geminiEmbeddingModel,
          }),
        )
        const fallbackNeedsUpgrade = cached?.retrievalMode === 'lexical_fallback' && hybridNowAvailable

        if (cached && (!isGemini || cached.mode === 'live') && versionMatches && !fallbackNeedsUpgrade) {
          const used = sessionCounts.get(sessionId) || 0
          sendJson(200, {
            ...cached,
            cacheHit: true,
            remainingCalls: Math.max(0, config.maxSessionCalls - used),
            ragDiagnostics: buildRagDiagnostics(sessionId),
          })
          return
        }
      }

      if (isGemini && !hasGeminiKey) {
        sendJson(503, {
          error: 'PROVIDER_NOT_CONFIGURED',
          message: 'Gemini provider is selected, but GEMINI_API_KEY is not configured on the server.',
        })
        return
      }

      const requestData = {
        topicId,
        topicTitle,
        keyTerms: Array.isArray(body.keyTerms)
          ? body.keyTerms.filter((item) => typeof item === 'string').slice(0, 6)
          : [],
        sourceText,
        startLine: Number(body.startLine) || 1,
        endLine: Number(body.endLine) || 1,
      }

      const sessionCourseText = typeof sessionState.course?.text === 'string' ? sessionState.course.text : ''
      const planTopic = Array.isArray(sessionState.plan?.topics)
        ? sessionState.plan.topics.find((item) => item?.id === topicId)
        : null
      const selectedTopic = planTopic || {
        id: topicId,
        title: topicTitle,
        keyTerms: requestData.keyTerms,
        subtopics: [],
        relationships: [],
        sourceSpan: { startLine: requestData.startLine, endLine: requestData.endLine },
      }

      const retrievalQuery = customQueryText || buildTopicRetrievalQuery(selectedTopic)
      let candidateChunks = []
      let queryVector = null
      let targetRetrievalMode = 'lexical_fallback'

      if (sessionCourseText) {
        let activeIndex = store.getVectorIndex(sessionId)
        let indexReady = isVectorIndexValid(activeIndex, {
          sessionId,
          courseText: sessionCourseText,
          embeddingModel: config.geminiEmbeddingModel,
        })

        if (!indexReady && isGemini && hasGeminiKey) {
          const indexTopics = Array.isArray(sessionState.plan?.topics) && sessionState.plan.topics.length > 0
            ? sessionState.plan.topics
            : [selectedTopic]
          const rebuilt = await buildSessionVectorIndex(
            { sessionId, courseText: sessionCourseText, topics: indexTopics },
            config,
          )
          addEmbeddingRequests(sessionId, rebuilt.embeddingRequestCount || 0)
          if (rebuilt.ok) {
            store.saveVectorIndex(sessionId, rebuilt.vectorIndex)
            activeIndex = rebuilt.vectorIndex
            indexReady = true
          }
        }

        if (indexReady && activeIndex) {
          candidateChunks = activeIndex.chunks
          if (customQueryText && isGemini && hasGeminiKey) {
            const embeddedQuery = await embedSingleContent(
              { text: customQueryText, taskType: 'RETRIEVAL_QUERY' },
              config,
            )
            addEmbeddingRequests(sessionId, embeddedQuery.requestCount || 0)
            if (embeddedQuery.ok) {
              queryVector = embeddedQuery.vector
              targetRetrievalMode = 'hybrid'
            }
          } else {
            const cachedQuery = activeIndex.topicQueries?.[topicId]
            if (cachedQuery && cachedQuery.queryText === retrievalQuery && Array.isArray(cachedQuery.embedding)) {
              queryVector = cachedQuery.embedding
              targetRetrievalMode = 'hybrid'
            } else if (isGemini && hasGeminiKey) {
              const querySync = await ensureTopicQueryEmbeddings(activeIndex, [selectedTopic], config)
              addEmbeddingRequests(sessionId, querySync.embeddingRequestCount || 0)
              if (querySync.ok) {
                store.saveVectorIndex(sessionId, querySync.vectorIndex)
                queryVector = querySync.vectorIndex.topicQueries?.[topicId]?.embedding || null
                if (queryVector) targetRetrievalMode = 'hybrid'
              }
            }
          }
        } else {
          const planTopics = Array.isArray(sessionState.plan?.topics) && sessionState.plan.topics.length > 0
            ? sessionState.plan.topics
            : [selectedTopic]
          const hasMatchingPlanChunk = planTopics.some((t) => t?.id === topicId)
          candidateChunks = hasMatchingPlanChunk
            ? chunkCourseByTopics(
              { sessionId, courseText: sessionCourseText, topics: planTopics },
              { maxChunks: config.maxVectorChunks },
            ).chunks
            : createStandaloneTopicChunks({
              sessionId,
              topicId,
              topicTitle,
              sourceText,
              startLine: requestData.startLine,
            }).chunks
        }
      } else {
        candidateChunks = createStandaloneTopicChunks({
          sessionId,
          topicId,
          topicTitle,
          sourceText,
          startLine: requestData.startLine,
        }).chunks
      }

      const retrieval = retrieveRelevantChunks({
        chunks: candidateChunks,
        selectedTopic,
        queryText: retrievalQuery,
        queryVector,
        retrievalMode: targetRetrievalMode,
      })

      if (!retrieval.ok || retrieval.chunks.length === 0) {
        lastRetrievalMeta.set(sessionId, {
          retrievalMode: retrieval.retrievalMode || 'lexical_fallback',
          retrievalLatencyMs: retrieval.latencyMs,
          retrievedChunkCount: 0,
          indexedChunkCount: retrieval.indexedChunkCount,
        })
        sendJson(422, {
          error: 'NO_RETRIEVAL_CONTEXT',
          message: retrieval.message || 'No grounded context could be retrieved for this topic.',
          ragDiagnostics: buildRagDiagnostics(sessionId),
        })
        return
      }

      const retrievalSummaryChunks = retrieval.chunks.map((chunk) => ({
        chunkId: chunk.chunkId,
        topicId: chunk.topicId,
        topicTitle: chunk.topicTitle,
        isPrimaryTopic: chunk.isPrimaryTopic,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        semanticScore: chunk.semanticScore,
        lexicalScore: chunk.lexicalScore,
        hybridScore: chunk.hybridScore,
      }))
      const ragMeta = {
        retrievalMode: retrieval.retrievalMode,
        retrievalLatencyMs: retrieval.latencyMs,
        retrievedChunkCount: retrieval.retrievedChunkCount,
        indexedChunkCount: retrieval.indexedChunkCount,
        chunks: retrievalSummaryChunks,
      }
      lastRetrievalMeta.set(sessionId, ragMeta)

      const quota = checkAndConsumeQuota()
      if (!quota.ok) {
        sendJson(429, { error: quota.error, message: quota.message })
        return
      }

      const retrievedContext = formatRetrievedContextPrompt(retrieval.chunks)
      const ragDiagnostics = buildRagDiagnostics(sessionId, ragMeta)

      if (isGemini) {
        const result = await callGeminiTopicStudy(
          {
            ...requestData,
            retrievedContext,
            retrievalMode: retrieval.retrievalMode,
          },
          config,
        )
        if (!result.ok) {
          if (result.reasonCode) {
            recordValidationFailure(sessionId, result.reasonCode)
          }
          logOperationalMetadata({
            action: 'topic_study',
            provider: 'gemini',
            model: config.geminiModel,
            status: result.statusCode,
            error: result.error,
            reasonCode: result.reasonCode,
            retrievalMode: retrieval.retrievalMode,
          })
          sendJson(result.statusCode, {
            error: result.error,
            ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}),
            message: result.message,
            remainingCalls: quota.remainingCalls,
            ragDiagnostics: buildRagDiagnostics(sessionId, {
              ...ragMeta,
              ...(result.reasonCode ? { validationCode: result.reasonCode } : {}),
            }),
          })
          return
        }

        // Preserve authoritative course grounding: retrieved context can never loosen original-course checks.
        if (sessionCourseText) {
          const citationsInCourse = result.data.sourceCitations.every((citation) =>
            isQuoteGroundedInSource(citation.quote, sessionCourseText),
          )
          const questionsInCourse = result.data.questions.every((question) =>
            isQuoteGroundedInSource(question.sourceQuote, sessionCourseText),
          )
          if (!citationsInCourse || !questionsInCourse) {
            const code = !citationsInCourse ? 'INVALID_EXPLANATION_CITATION' : 'UNGROUNDED_SOURCE_QUOTE'
            recordValidationFailure(sessionId, code)
            logOperationalMetadata({
              action: 'topic_study',
              provider: 'gemini',
              model: config.geminiModel,
              status: 502,
              error: 'INVALID_PROVIDER_RESPONSE',
              reasonCode: code,
              retrievalMode: retrieval.retrievalMode,
            })
            sendJson(502, {
              error: 'INVALID_PROVIDER_RESPONSE',
              reasonCode: code,
              message: 'Generated citations could not be verified against the original uploaded course.',
              remainingCalls: quota.remainingCalls,
              ragDiagnostics: buildRagDiagnostics(sessionId, {
                ...ragMeta,
                validationCode: code,
              }),
            })
            return
          }
        }

        const packageToSave = {
          ...result.data,
          promptVersion: requestedPromptVersion,
          retrievalMode: retrieval.retrievalMode,
        }

        if (cacheKey) {
          store.saveTopicPackage(sessionId, cacheKey, packageToSave)
        }
        logOperationalMetadata({
          action: 'topic_study',
          provider: 'gemini',
          model: config.geminiModel,
          status: 200,
          usage: result.usage,
          retrievalMode: retrieval.retrievalMode,
          retrievedChunks: retrieval.retrievedChunkCount,
        })

        sendJson(200, {
          ...packageToSave,
          cacheHit: false,
          remainingCalls: quota.remainingCalls,
          usage: result.usage,
          ragDiagnostics: buildRagDiagnostics(sessionId, ragMeta),
        })
        return
      }

      const pkg = {
        ...buildMockTopicPackage(requestData),
        promptVersion: requestedPromptVersion,
        retrievalMode: retrieval.retrievalMode,
      }
      const grounded = validateServerTopicPayload(pkg, sourceText, {
        startLine: requestData.startLine,
        endLine: requestData.endLine,
      })
      if (!grounded.ok) {
        sendJson(500, { error: 'GROUNDING_FAILED', message: grounded.message })
        return
      }

      if (cacheKey) {
        store.saveTopicPackage(sessionId, cacheKey, pkg)
      }
      logOperationalMetadata({
        action: 'topic_study',
        provider: 'mock',
        model: 'deterministic-mock',
        status: 200,
        retrievalMode: retrieval.retrievalMode,
        retrievedChunks: retrieval.retrievedChunkCount,
      })

      sendJson(200, {
        ...pkg,
        cacheHit: false,
        remainingCalls: quota.remainingCalls,
        ragDiagnostics: buildRagDiagnostics(sessionId, ragMeta),
      })
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/evaluate') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }

      const { topicId, questionId, selectedOptionId, selectedReasoningId, cacheKey } = parsedBody.body
      if (
        !isNonEmptyString(topicId)
        || !isNonEmptyString(questionId)
        || !isNonEmptyString(selectedOptionId)
        || !isNonEmptyString(selectedReasoningId)
      ) {
        sendJson(400, {
          error: 'MISSING_FIELDS',
          message: 'topicId, questionId, selectedOptionId, and selectedReasoningId are required.',
        })
        return
      }

      const state = store.getSessionState(sessionId)
      if (state.course && !findApprovedPlanTopic(state, topicId)) {
        sendJson(409, {
          error: 'TOPIC_NOT_APPROVED',
          message: 'Only topics in the approved study plan can be evaluated.',
        })
        return
      }
      let question = null
      if (isNonEmptyString(cacheKey) && state.topicPackages?.[cacheKey]) {
        question = state.topicPackages[cacheKey].questions?.find((item) => item.id === questionId) || null
      }
      if (!question && state.topicPackages) {
        for (const pkg of Object.values(state.topicPackages)) {
          if (pkg?.topicId === topicId) {
            const match = pkg.questions?.find((item) => item.id === questionId)
            if (match) {
              question = match
              break
            }
          }
        }
      }

      if (!question) {
        sendJson(404, {
          error: 'QUESTION_NOT_FOUND',
          message: 'No cached topic-study question found on the server for evaluation.',
        })
        return
      }

      const evaluation = evaluateQuestionServerSide(question, selectedOptionId, selectedReasoningId)
      const persisted = store.recordTopicEvaluation(sessionId, topicId, questionId, evaluation)
      sendJson(200, {
        evaluation,
        topicProgress: persisted.topicProgress,
        report: persisted.report,
      })
      return
    }

    if (req.method === 'GET' && urlPath === '/api/course/diagnostic/state') {
      const state = store.getSessionState(sessionId)
      sendJson(200, {
        ok: true,
        diagnostic: state.diagnostic,
        knowledgeProfile: state.knowledgeProfile,
        ragDiagnostics: buildRagDiagnostics(sessionId),
      })
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/diagnostic/start') {
      const state = store.getSessionState(sessionId)
      if (!state.plan?.approved || !Array.isArray(state.plan.topics) || state.plan.topics.length === 0) {
        sendJson(400, {
          error: 'NO_APPROVED_PLAN',
          message: 'No approved study plan found. Approve your study plan before starting the diagnostic.',
        })
        return
      }
      const result = store.startDiagnostic(sessionId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/diagnostic/submit') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }

      const { topicId, foundational, applied } = parsedBody.body
      if (!isNonEmptyString(topicId) || !foundational || !applied) {
        sendJson(400, {
          error: 'MISSING_FIELDS',
          message: 'topicId, foundational, and applied are required.',
        })
        return
      }

      const validateDiagnosticResponse = (resp) => {
        return (
          isNonEmptyString(resp?.questionId)
          && isNonEmptyString(resp?.selectedOptionId)
          && isNonEmptyString(resp?.selectedReasoningId)
        )
      }

      if (!validateDiagnosticResponse(foundational) || !validateDiagnosticResponse(applied)) {
        sendJson(400, {
          error: 'MISSING_FIELDS',
          message: 'Each diagnostic response must include questionId, selectedOptionId, and selectedReasoningId.',
        })
        return
      }

      const state = store.getSessionState(sessionId)
      if (!findApprovedPlanTopic(state, topicId)) {
        sendJson(409, {
          error: 'TOPIC_NOT_APPROVED',
          message: 'The submitted topic is not part of the approved study plan.',
        })
        return
      }
      if (!state.diagnostic) {
        sendJson(400, {
          error: 'DIAGNOSTIC_NOT_STARTED',
          message: 'Diagnostic has not been started for this session.',
        })
        return
      }

      let topicTitle = ''
      const planTopic = Array.isArray(state.plan?.topics)
        ? state.plan.topics.find((t) => t.id === topicId)
        : null
      topicTitle = planTopic?.title || topicId

      let foundationalQuestion = null
      let appliedQuestion = null
      if (state.topicPackages) {
        for (const pkg of Object.values(state.topicPackages)) {
          if (pkg?.topicId === topicId) {
            if (!foundationalQuestion) {
              foundationalQuestion = pkg.questions?.find((q) => q.id === foundational.questionId) || null
            }
            if (!appliedQuestion) {
              appliedQuestion = pkg.questions?.find((q) => q.id === applied.questionId) || null
            }
            if (foundationalQuestion && appliedQuestion) break
          }
        }
      }

      if (!foundationalQuestion || !appliedQuestion) {
        sendJson(404, {
          error: 'QUESTION_NOT_FOUND',
          message: 'Cached topic-study questions not found for this topic on the server.',
        })
        return
      }

      const foundationalEvaluation = evaluateQuestionServerSide(
        foundationalQuestion,
        foundational.selectedOptionId,
        foundational.selectedReasoningId,
      )
      const appliedEvaluation = evaluateQuestionServerSide(
        appliedQuestion,
        applied.selectedOptionId,
        applied.selectedReasoningId,
      )

      const diagnosticResult = {
        topicId,
        topicTitle,
        foundational: {
          questionId: foundationalQuestion.id,
          selectedOptionId: foundational.selectedOptionId,
          selectedReasoningId: foundational.selectedReasoningId,
          outcome: foundationalEvaluation.outcome,
          answerCorrect: foundational.selectedOptionId === foundationalQuestion.correctOptionId,
          reasoningCorrect: foundational.selectedReasoningId === foundationalQuestion.correctReasoningId,
        },
        applied: {
          questionId: appliedQuestion.id,
          selectedOptionId: applied.selectedOptionId,
          selectedReasoningId: applied.selectedReasoningId,
          outcome: appliedEvaluation.outcome,
          answerCorrect: applied.selectedOptionId === appliedQuestion.correctOptionId,
          reasoningCorrect: applied.selectedReasoningId === appliedQuestion.correctReasoningId,
        },
      }

      const persisted = store.recordDiagnosticResult(sessionId, topicId, diagnosticResult)

      sendJson(200, {
        evaluation: {
          foundational: foundationalEvaluation,
          applied: appliedEvaluation,
        },
        topicId,
        diagnosticResult,
        knowledgeProfile: persisted.knowledgeProfile,
        diagnostic: persisted.diagnostic,
        report: persisted.report,
        ragDiagnostics: buildRagDiagnostics(sessionId),
      })
      return
    }

    if (req.method === 'GET' && urlPath === '/api/course/knowledge-profile') {
      const result = store.getKnowledgeProfile(sessionId)
      sendJson(200, result)
      return
    }

    if (req.method === 'GET' && urlPath === '/api/course/recommendations') {
      const result = store.getRecommendations(sessionId)
      sendJson(200, result)
      return
    }

    // Adaptive learning endpoints

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/learning-gap') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }
      const { topicId, topicTitle, foundationalAnswerCorrect, foundationalReasoningCorrect, appliedAnswerCorrect, appliedReasoningCorrect, attemptCount } = parsedBody.body
      if (!isNonEmptyString(topicId) || !isNonEmptyString(topicTitle)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'topicId and topicTitle are required.' })
        return
      }
      const state = store.getSessionState(sessionId)
      const topicProfile = state.knowledgeProfile?.topicProfiles?.[topicId] || null
      const gap = {
        topicId,
        topicTitle,
        foundationalAnswerCorrect: Boolean(foundationalAnswerCorrect),
        foundationalReasoningCorrect: Boolean(foundationalReasoningCorrect),
        appliedAnswerCorrect: Boolean(appliedAnswerCorrect),
        appliedReasoningCorrect: Boolean(appliedReasoningCorrect),
        attemptCount: Number(attemptCount) || 1,
      }
      const result = store.recordLearningGap(sessionId, topicId, gap)
      sendJson(200, result)
      return
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/course/adaptive/learning-gap/')) {
      const topicId = urlPath.split('/').pop()
      const result = store.getLearningGap(sessionId, topicId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/intervention') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }
      const { topicId, topicTitle, interventionType, targetConcept, reason, recommendedActivity, expectedOutcome } = parsedBody.body
      if (!isNonEmptyString(topicId) || !isNonEmptyString(interventionType)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'topicId and interventionType are required.' })
        return
      }
      const result = store.recordIntervention(sessionId, topicId, {
        topicId,
        topicTitle: topicTitle || '',
        interventionType,
        targetConcept: targetConcept || '',
        reason: reason || '',
        recommendedActivity: recommendedActivity || '',
        expectedOutcome: expectedOutcome || '',
      })
      sendJson(200, result)
      return
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/course/adaptive/interventions/')) {
      const topicId = urlPath.split('/').pop()
      const result = store.getInterventions(sessionId, topicId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/intervention/complete') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }
      const { topicId, interventionId } = parsedBody.body
      if (!isNonEmptyString(topicId) || !isNonEmptyString(interventionId)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'topicId and interventionId are required.' })
        return
      }
      const result = store.completeIntervention(sessionId, topicId, interventionId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/practice-attempt') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }
      const { topicId, questionId, selectedOptionId, selectedReasoningId, outcome, answerCorrect, reasoningCorrect, gapType } = parsedBody.body
      if (!isNonEmptyString(topicId) || !isNonEmptyString(questionId)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'topicId and questionId are required.' })
        return
      }
      const result = store.recordPracticeAttempt(sessionId, topicId, {
        topicId,
        questionId,
        selectedOptionId: selectedOptionId || '',
        selectedReasoningId: selectedReasoningId || '',
        outcome: outcome || 'incorrect',
        answerCorrect: Boolean(answerCorrect),
        reasoningCorrect: Boolean(reasoningCorrect),
        gapType: gapType || 'demonstrated_understanding',
      })
      sendJson(200, result)
      return
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/course/adaptive/practice-attempts/')) {
      const topicId = urlPath.split('/').pop()
      const result = store.getPracticeAttempts(sessionId, topicId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/difficulty') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }
      const { topicId, foundationalCorrect, appliedCorrect, reasoningCorrect, previousLevel, attemptCount, repeatedMistakes } = parsedBody.body
      if (!isNonEmptyString(topicId)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'topicId is required.' })
        return
      }
      const previous = previousLevel ? { currentLevel: previousLevel } : null
      const progression = store.recordDifficultyProgression(sessionId, topicId, {
        topicId,
        currentLevel: previousLevel || 'foundation',
        previousLevel: null,
        reason: '',
        foundationalCorrect: Boolean(foundationalCorrect),
        appliedCorrect: Boolean(appliedCorrect),
        reasoningCorrect: Boolean(reasoningCorrect),
        attemptCount: Number(attemptCount) || 1,
        lastUpdated: new Date().toISOString(),
      })
      sendJson(200, progression)
      return
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/course/adaptive/difficulty/')) {
      const topicId = urlPath.split('/').pop()
      const result = store.getDifficultyProgression(sessionId, topicId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/improvement') {
      const parsedBody = await readJsonBody(req, 16 * 1024)
      if (!parsedBody.ok) {
        sendJson(parsedBody.statusCode, { error: parsedBody.error, message: parsedBody.message })
        return
      }
      const { topicId, topicTitle, baselineFoundationalCorrect, baselineAppliedCorrect, baselineReasoningCorrect, currentFoundationalCorrect, currentAppliedCorrect, currentReasoningCorrect, attemptsCount } = parsedBody.body
      if (!isNonEmptyString(topicId)) {
        sendJson(400, { error: 'MISSING_FIELDS', message: 'topicId is required.' })
        return
      }
      const result = store.recordImprovementRecord(sessionId, topicId, {
        topicId,
        topicTitle: topicTitle || '',
        baselineFoundationalCorrect: Boolean(baselineFoundationalCorrect),
        baselineAppliedCorrect: Boolean(baselineAppliedCorrect),
        baselineReasoningCorrect: Boolean(baselineReasoningCorrect),
        currentFoundationalCorrect: Boolean(currentFoundationalCorrect),
        currentAppliedCorrect: Boolean(currentAppliedCorrect),
        currentReasoningCorrect: Boolean(currentReasoningCorrect),
        attemptsCount: Number(attemptsCount) || 0,
      })
      sendJson(200, result)
      return
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/course/adaptive/improvement/')) {
      const topicId = urlPath.split('/').pop()
      const result = store.getImprovementRecord(sessionId, topicId)
      sendJson(200, result)
      return
    }

    if (req.method === 'POST' && urlPath === '/api/course/adaptive/clear') {
      const result = store.clearAdaptiveLearning(sessionId)
      sendJson(200, result)
      return
    }

    sendJson(404, { error: 'NOT_FOUND', message: 'Endpoint not found.' })
  }
}

export const startProxyServer = (customConfig = {}) => {
  const fileEnv = loadServerEnvFile()
  const mergedConfig = {
    ...DEFAULT_PROXY_CONFIG,
    port: Number(process.env.PORT || process.env.AI_PROXY_PORT || fileEnv.AI_PROXY_PORT || DEFAULT_PROXY_CONFIG.port),
    host: process.env.NODE_ENV === 'production' ? '0.0.0.0' : (fileEnv.HOST || DEFAULT_PROXY_CONFIG.host),
    provider: (process.env.AI_PROVIDER || fileEnv.AI_PROVIDER || DEFAULT_PROXY_CONFIG.provider).toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY || fileEnv.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL || DEFAULT_PROXY_CONFIG.geminiModel,
    geminiEmbeddingModel:
      process.env.GEMINI_EMBEDDING_MODEL
      || fileEnv.GEMINI_EMBEDDING_MODEL
      || DEFAULT_PROXY_CONFIG.geminiEmbeddingModel,
    geminiBaseUrl: process.env.GEMINI_BASE_URL || fileEnv.GEMINI_BASE_URL || DEFAULT_PROXY_CONFIG.geminiBaseUrl,
    dataDir: process.env.DATA_DIR || fileEnv.DATA_DIR || DEFAULT_PROXY_CONFIG.dataDir,
    maxSessionCalls: Number(process.env.AI_SESSION_LIMIT || fileEnv.AI_SESSION_LIMIT || DEFAULT_PROXY_CONFIG.maxSessionCalls),
    maxGlobalCalls: Number(process.env.AI_GLOBAL_LIMIT || fileEnv.AI_GLOBAL_LIMIT || DEFAULT_PROXY_CONFIG.maxGlobalCalls),
    storePath: process.env.COURSE_STORE_PATH || fileEnv.COURSE_STORE_PATH || DEFAULT_PROXY_CONFIG.storePath,
    allowedOrigins: (process.env.ALLOWED_ORIGINS || fileEnv.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
    ...customConfig,
  }

  const handler = createProxyHandler(mergedConfig)
  const server = http.createServer(handler)
  server.requestTimeout = mergedConfig.requestTimeoutMs
  server.listen(mergedConfig.port, mergedConfig.host, () => {
    const statusLabel = mergedConfig.provider === 'gemini'
      ? `gemini mode (model: ${mergedConfig.geminiModel}, key configured: ${isNonEmptyString(mergedConfig.geminiApiKey)})`
      : 'mock mode (no live API key used)'
    console.log(`Nexora backend listening on http://${mergedConfig.host}:${mergedConfig.port} [${statusLabel}]`)
  })
  return server
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  startProxyServer()
}
