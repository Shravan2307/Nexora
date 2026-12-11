export const DEFAULT_MIN_CHUNK_TOKENS = 300
export const DEFAULT_MAX_CHUNK_TOKENS = 400
export const DEFAULT_OVERLAP_TOKENS = 60
export const DEFAULT_MAX_CHUNKS = 200

const FENCE_RE = /^(?:```|~~~)/
const HEADING_RE = /^#{1,6}\s+/

export const estimateTokens = (text) => {
  const trimmed = String(text || '').trim()
  if (!trimmed) return 0
  const words = trimmed.split(/\s+/).filter(Boolean).length
  return Math.max(words, Math.ceil(trimmed.length / 4))
}

const trimEmptyEdgeLines = (lines, baseStartLine) => {
  let first = 0
  while (first < lines.length && lines[first].trim() === '') first += 1
  let last = lines.length - 1
  while (last >= first && lines[last].trim() === '') last -= 1
  if (first > last) return null
  return {
    lines: lines.slice(first, last + 1),
    startLine: baseStartLine + first,
    endLine: baseStartLine + last,
  }
}

/**
 * Groups slice lines into logical units (keeping fenced code blocks whole and
 * keeping Markdown headings attached to the body block immediately beneath them).
 */
const splitLinesIntoLogicalBlocks = (lines, baseStartLine) => {
  const rawBlocks = []
  let buffer = []
  let blockStartLine = baseStartLine
  let inFence = false

  const flushBuffer = (endIdx) => {
    const trimmed = trimEmptyEdgeLines(buffer, blockStartLine)
    if (trimmed) {
      rawBlocks.push(trimmed)
    }
    buffer = []
    blockStartLine = baseStartLine + endIdx + 1
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmedLine = line.trim()

    if (FENCE_RE.test(trimmedLine)) {
      if (!inFence && buffer.length > 0 && !HEADING_RE.test(buffer[buffer.length - 1].trim())) {
        flushBuffer(i - 1)
        blockStartLine = baseStartLine + i
      }
      if (buffer.length === 0) blockStartLine = baseStartLine + i
      buffer.push(line)
      inFence = !inFence
      continue
    }

    if (inFence) {
      buffer.push(line)
      continue
    }

    if (trimmedLine === '') {
      if (buffer.length > 0) {
        // Keep a heading attached to its following paragraph when separated by a single blank line.
        const isOnlyHeading = buffer.every((entry) => HEADING_RE.test(entry.trim()))
        if (!isOnlyHeading) {
          flushBuffer(i - 1)
        } else {
          buffer.push(line)
        }
      } else {
        blockStartLine = baseStartLine + i + 1
      }
      continue
    }

    if (HEADING_RE.test(trimmedLine) && buffer.length > 0) {
      const hasBody = buffer.some((entry) => entry.trim() !== '' && !HEADING_RE.test(entry.trim()))
      if (hasBody) {
        flushBuffer(i - 1)
        blockStartLine = baseStartLine + i
      }
    }

    if (buffer.length === 0) {
      blockStartLine = baseStartLine + i
    }
    buffer.push(line)
  }

  if (buffer.length > 0) {
    flushBuffer(lines.length - 1)
  }

  return rawBlocks
}

/**
 * Splits an oversized non-code block along line boundaries so chunks stay bounded
 * while preserving exact original lines and line numbers.
 */
const expandOversizedBlock = (block, maxTokens) => {
  const joined = block.lines.join('\n')
  if (estimateTokens(joined) <= maxTokens || block.lines.length <= 1) {
    return [block]
  }
  const hasFence = block.lines.some((line) => FENCE_RE.test(line.trim()))
  if (hasFence) {
    return [block]
  }

  const pieces = []
  let startIdx = 0
  while (startIdx < block.lines.length) {
    let endIdx = startIdx
    while (endIdx + 1 < block.lines.length) {
      const candidate = block.lines.slice(startIdx, endIdx + 2).join('\n')
      if (estimateTokens(candidate) > maxTokens) break
      endIdx += 1
    }
    const piece = trimEmptyEdgeLines(block.lines.slice(startIdx, endIdx + 1), block.startLine + startIdx)
    if (piece) pieces.push(piece)
    startIdx = endIdx + 1
  }
  return pieces.length > 0 ? pieces : [block]
}

const buildChunkRecord = ({ sessionId, topicId, topicTitle, chunkIndex, allLines, startLine, endLine }) => {
  const text = allLines.slice(startLine - 1, endLine).join('\n')
  if (!text.trim()) return null
  return {
    chunkId: `${topicId}::c${chunkIndex}::L${startLine}-L${endLine}`,
    sessionId,
    topicId,
    topicTitle,
    startLine,
    endLine,
    text,
    tokenEstimate: estimateTokens(text),
  }
}

const computeOverlapStartLine = (allLines, prevStartLine, prevEndLine, overlapTokens) => {
  if (overlapTokens <= 0 || prevEndLine <= prevStartLine) return prevEndLine + 1
  let cursor = prevEndLine
  let accTokens = 0
  while (cursor > prevStartLine) {
    const candidateText = allLines.slice(cursor - 1, prevEndLine).join('\n')
    accTokens = estimateTokens(candidateText)
    if (accTokens >= overlapTokens) break
    cursor -= 1
  }
  // Never overlap the entire previous chunk, ensuring forward progress.
  if (cursor <= prevStartLine) {
    return Math.min(prevEndLine, prevStartLine + 1)
  }
  return cursor
}

export const chunkCourseByTopics = (
  { sessionId = 'default', courseText, topics = [] },
  options = {},
) => {
  const minTokens = Math.max(50, Number(options.minTokens || DEFAULT_MIN_CHUNK_TOKENS))
  const maxTokens = Math.max(minTokens, Number(options.maxTokens || DEFAULT_MAX_CHUNK_TOKENS))
  const overlapTokens = Math.max(0, Number(options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS))
  const maxChunks = Math.max(1, Number(options.maxChunks || DEFAULT_MAX_CHUNKS))

  const text = String(courseText || '')
  if (!text.trim() || !Array.isArray(topics) || topics.length === 0) {
    return { chunks: [], totalTokens: 0, skippedEmptyTopics: topics.length || 0, truncatedByLimit: false }
  }

  const allLines = text.split('\n')
  const lineCount = allLines.length
  const chunks = []
  let skippedEmptyTopics = 0
  let truncatedByLimit = false

  for (const topic of topics) {
    if (!topic || !topic.id || !topic.title) {
      skippedEmptyTopics += 1
      continue
    }

    const rawStart = Number(topic.sourceSpan?.startLine || 1)
    const rawEnd = Number(topic.sourceSpan?.endLine || lineCount)
    const startLine = Math.max(1, Math.min(lineCount, rawStart))
    const endLine = Math.max(startLine, Math.min(lineCount, rawEnd))

    const topicSliceTrimmed = trimEmptyEdgeLines(allLines.slice(startLine - 1, endLine), startLine)
    if (!topicSliceTrimmed) {
      skippedEmptyTopics += 1
      continue
    }

    const wholeText = allLines.slice(topicSliceTrimmed.startLine - 1, topicSliceTrimmed.endLine).join('\n')
    if (estimateTokens(wholeText) <= maxTokens) {
      if (chunks.length >= maxChunks) {
        truncatedByLimit = true
        break
      }
      const chunk = buildChunkRecord({
        sessionId,
        topicId: topic.id,
        topicTitle: topic.title,
        chunkIndex: 1,
        allLines,
        startLine: topicSliceTrimmed.startLine,
        endLine: topicSliceTrimmed.endLine,
      })
      if (chunk) chunks.push(chunk)
      continue
    }

    const logicalBlocks = splitLinesIntoLogicalBlocks(topicSliceTrimmed.lines, topicSliceTrimmed.startLine)
      .flatMap((block) => expandOversizedBlock(block, maxTokens))

    let topicChunkCount = 0
    let blockIdx = 0
    let pendingOverlapStartLine = null

    while (blockIdx < logicalBlocks.length) {
      if (chunks.length >= maxChunks) {
        truncatedByLimit = true
        break
      }

      const firstBlock = logicalBlocks[blockIdx]
      const windowStartLine =
        pendingOverlapStartLine !== null && pendingOverlapStartLine < firstBlock.startLine
          ? pendingOverlapStartLine
          : firstBlock.startLine
      let windowEndLine = firstBlock.endLine
      let nextIdx = blockIdx + 1

      while (nextIdx < logicalBlocks.length) {
        const candidateBlock = logicalBlocks[nextIdx]
        const candidateText = allLines.slice(windowStartLine - 1, candidateBlock.endLine).join('\n')
        const candidateTokens = estimateTokens(candidateText)
        const currentTokens = estimateTokens(allLines.slice(windowStartLine - 1, windowEndLine).join('\n'))
        if (candidateTokens > maxTokens && currentTokens >= Math.min(minTokens, maxTokens * 0.5)) {
          break
        }
        if (candidateTokens > maxTokens && currentTokens > 0) {
          break
        }
        windowEndLine = candidateBlock.endLine
        nextIdx += 1
      }

      topicChunkCount += 1
      const chunk = buildChunkRecord({
        sessionId,
        topicId: topic.id,
        topicTitle: topic.title,
        chunkIndex: topicChunkCount,
        allLines,
        startLine: windowStartLine,
        endLine: windowEndLine,
      })
      if (chunk) chunks.push(chunk)

      if (nextIdx >= logicalBlocks.length) break

      pendingOverlapStartLine = computeOverlapStartLine(
        allLines,
        windowStartLine,
        windowEndLine,
        overlapTokens,
      )
      blockIdx = nextIdx
    }

    if (truncatedByLimit) break
  }

  const totalTokens = chunks.reduce((sum, item) => sum + item.tokenEstimate, 0)
  return { chunks, totalTokens, skippedEmptyTopics, truncatedByLimit }
}

export const createStandaloneTopicChunks = (
  { sessionId = 'default', topicId, topicTitle, sourceText, startLine = 1 },
  options = {},
) => {
  const lines = String(sourceText || '').split('\n')
  const syntheticEndLine = startLine + lines.length - 1
  const prefixEmpty = Array.from({ length: Math.max(0, startLine - 1) }, () => '')
  const paddedCourseText = [...prefixEmpty, ...lines].join('\n')
  return chunkCourseByTopics(
    {
      sessionId,
      courseText: paddedCourseText,
      topics: [
        {
          id: topicId,
          title: topicTitle,
          sourceSpan: { startLine, endLine: syntheticEndLine },
        },
      ],
    },
    options,
  )
}
