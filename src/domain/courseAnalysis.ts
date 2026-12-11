import type { UploadedCourseDocument } from './courseUpload'

export type CourseExtractionMode = 'markdown_headings' | 'numbered_sections' | 'paragraph_blocks' | 'ai_gemini'

export interface TopicSourceSpan {
  startLine: number
  endLine: number
  excerpt: string
}

export interface TopicRelationshipHint {
  targetTopicId: string
  targetTitle: string
  kind: 'earlier_term_heuristic' | 'shared_terms_heuristic'
  sharedTerms: string[]
  label: string
}

export interface CourseTopic {
  id: string
  order: number
  title: string
  subtopics: string[]
  keyTerms: string[]
  sourceSpan: TopicSourceSpan
  relationships: TopicRelationshipHint[]
  origin: 'extracted' | 'learner_added'
}

export interface CourseAnalysis {
  fileName: string
  mode?: 'mock' | 'live'
  provider?: string
  model?: string
  extractionMode: CourseExtractionMode
  topics: CourseTopic[]
  limitations: string[]
  analyzedAt: string
}

export interface CourseStudyPlan {
  sourceFileName: string
  mode?: 'mock' | 'live'
  provider?: string
  model?: string
  extractionMode: CourseExtractionMode
  topics: CourseTopic[]
  limitations: string[]
  approved: boolean
  approvedAt?: string
}

interface RawSection {
  title: string
  subtopics: string[]
  startLine: number
  endLine: number
  bodyLines: string[]
}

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

const truncateText = (text: string, maxLength = 150): string => {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLength) return clean
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`
}

const slugify = (value: string, fallbackIndex: number): string => {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug ? `${slug}-${fallbackIndex}` : `topic-${fallbackIndex}`
}

const isFenceLine = (line: string): boolean => /^(?:```|~~~)/.test(line.trim())

const extractMarkdownSections = (lines: string[]): RawSection[] | null => {
  interface HeadingHit {
    lineIndex: number
    level: number
    title: string
  }

  const hits: HeadingHit[] = []
  let inFence = false

  lines.forEach((line, index) => {
    if (isFenceLine(line)) {
      inFence = !inFence
      return
    }
    if (inFence) return

    const match = line.match(MARKDOWN_HEADING_RE)
    if (match) {
      hits.push({
        lineIndex: index,
        level: match[1].length,
        title: match[2].trim(),
      })
    }
  })

  if (hits.length === 0) return null

  const hasH2 = hits.some((hit) => hit.level === 2)
  const h1Hits = hits.filter((hit) => hit.level === 1)
  // Treat a lone top-level `# Course Title` followed by `##` sections as a wrapper title if it has little/no body.
  const firstH2Index = hits.findIndex((hit) => hit.level === 2)
  const skipLoneDocH1 =
    hasH2
    && h1Hits.length === 1
    && hits[0].level === 1
    && firstH2Index > 0
    && lines
      .slice(hits[0].lineIndex + 1, hits[firstH2Index].lineIndex)
      .filter((line) => line.trim().length > 0).length <= 2

  const mainTopicLevel = skipLoneDocH1 ? 2 : hasH2 ? 2 : 1
  const sections: RawSection[] = []

  hits.forEach((hit, idx) => {
    if (skipLoneDocH1 && idx === 0) return

    const nextHitLine = idx + 1 < hits.length ? hits[idx + 1].lineIndex : lines.length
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

const matchPlainTextHeading = (line: string, nextLine?: string): { title: string; consumeNext: boolean } | null => {
  const trimmed = line.trim()
  if (!trimmed) return null

  if (nextLine && /^={3,}\s*$/.test(nextLine.trim()) && trimmed.length <= 80) {
    return { title: trimmed, consumeNext: true }
  }

  const labeled = trimmed.match(LABELED_SECTION_RE)
  if (labeled) {
    return { title: trimmed.replace(/\s+/g, ' '), consumeNext: false }
  }

  const numbered = trimmed.match(NUMBERED_SECTION_RE)
  if (numbered && !trimmed.endsWith('.')) {
    return { title: numbered[2].trim(), consumeNext: false }
  }

  const colonHeader = trimmed.match(COLON_HEADER_RE)
  if (colonHeader) {
    return { title: colonHeader[1].trim(), consumeNext: false }
  }

  return null
}

const extractStructuredTextSections = (lines: string[]): RawSection[] | null => {
  const hits: { lineIndex: number; title: string; bodyStart: number }[] = []

  for (let i = 0; i < lines.length; i += 1) {
    const match = matchPlainTextHeading(lines[i], lines[i + 1])
    if (match) {
      hits.push({
        lineIndex: i,
        title: match.title,
        bodyStart: match.consumeNext ? i + 2 : i + 1,
      })
      if (match.consumeNext) i += 1
    }
  }

  if (hits.length === 0) return null

  return hits.map((hit, idx) => {
    const nextLine = idx + 1 < hits.length ? hits[idx + 1].lineIndex : lines.length
    return {
      title: hit.title,
      subtopics: [],
      startLine: hit.lineIndex + 1,
      endLine: nextLine,
      bodyLines: lines.slice(hit.bodyStart, nextLine),
    }
  })
}

const extractParagraphSections = (lines: string[]): RawSection[] => {
  const blocks: { startLine: number; endLine: number; lines: string[] }[] = []
  let current: string[] = []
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
  if (current.length > 0) {
    blocks.push({ startLine, endLine: lines.length, lines: current })
  }

  return blocks.map((block, index) => {
    const firstSentence = block.lines.join(' ').trim().split(/(?<=[.!?])\s+/)[0] ?? ''
    const words = firstSentence.split(/\s+/).filter(Boolean).slice(0, 7).join(' ')
    const cleanTitle = words.replace(/[:;,.!?]+$/, '') || `Section ${index + 1}`
    return {
      title: cleanTitle,
      subtopics: [],
      startLine: block.startLine,
      endLine: block.endLine,
      bodyLines: block.lines,
    }
  })
}

const extractKeyTerms = (title: string, bodyLines: string[]): string[] => {
  const text = `${title}\n${bodyLines.join('\n')}`
  const explicit = new Map<string, number>()

  const addTerm = (raw: string, weight: number) => {
    const cleaned = raw.trim().replace(/^["'`*]+|["'`*:.,;!?]+$/g, '')
    if (cleaned.length < 2 || cleaned.length > 42) return
    const key = cleaned.toLowerCase()
    if (STOPWORDS.has(key)) return
    explicit.set(key, (explicit.get(key) ?? 0) + weight)
  }

  for (const match of text.matchAll(/\*\*([^*]{2,40})\*\*/g)) {
    addTerm(match[1], 4)
  }
  for (const match of text.matchAll(/`([^`\n]{2,35})`/g)) {
    addTerm(match[1], 3)
  }
  for (const line of bodyLines) {
    const defMatch = line.match(/^\s*[-*]?\s*([A-Z][A-Za-z0-9 /-]{2,35}):\s+\S/)
    if (defMatch) addTerm(defMatch[1], 4)
  }

  const wordCounts = new Map<string, number>()
  const tokens = text.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []
  tokens.forEach((token) => {
    if (STOPWORDS.has(token)) return
    wordCounts.set(token, (wordCounts.get(token) ?? 0) + 1)
  })

  for (const [token, count] of wordCounts.entries()) {
    if (count >= 2 || explicit.size < 4) {
      explicit.set(token, (explicit.get(token) ?? 0) + count)
    }
  }

  return [...explicit.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([term]) => term)
}

const buildExcerpt = (title: string, bodyLines: string[]): string => {
  const firstBody = bodyLines.find((line) => line.trim().length > 0 && !isFenceLine(line))
  return truncateText(firstBody ?? title)
}

export const recomputeHeuristicRelationships = (topics: CourseTopic[]): CourseTopic[] => {
  const normalizedTopics = topics.map((topic, index) => ({
    ...topic,
    order: index + 1,
  }))

  return normalizedTopics.map((topic, index) => {
    const topicText = `${topic.title} ${topic.subtopics.join(' ')} ${topic.sourceSpan.excerpt}`.toLowerCase()
    const topicTerms = new Set(topic.keyTerms.map((term) => term.toLowerCase()))
    const relationships: TopicRelationshipHint[] = []

    normalizedTopics.forEach((other, otherIndex) => {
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

    return {
      ...topic,
      relationships,
    }
  })
}

export const analyzeCourseDocument = (
  document: UploadedCourseDocument,
  analyzedAt = new Date().toISOString(),
): CourseAnalysis => {
  const lines = document.text.split('\n')

  let extractionMode: CourseExtractionMode = 'paragraph_blocks'
  let rawSections = extractMarkdownSections(lines)
  if (rawSections) {
    extractionMode = 'markdown_headings'
  } else {
    rawSections = extractStructuredTextSections(lines)
    if (rawSections) {
      extractionMode = 'numbered_sections'
    } else {
      rawSections = extractParagraphSections(lines)
      extractionMode = 'paragraph_blocks'
    }
  }

  const baseTopics: CourseTopic[] = rawSections.map((section, index) => ({
    id: slugify(section.title, index + 1),
    order: index + 1,
    title: section.title,
    subtopics: section.subtopics,
    keyTerms: extractKeyTerms(section.title, section.bodyLines),
    sourceSpan: {
      startLine: section.startLine,
      endLine: Math.max(section.startLine, section.endLine),
      excerpt: buildExcerpt(section.title, section.bodyLines),
    },
    relationships: [],
    origin: 'extracted',
  }))

  const topics = recomputeHeuristicRelationships(baseTopics)

  const limitations = [
    'Deterministic analysis relies on headings, explicit definitions, and repeated terms; it may miss implicit topics or true conceptual prerequisites.',
  ]
  if (extractionMode === 'paragraph_blocks') {
    limitations.push('No clear headings or numbered sections were detected, so topics were segmented by paragraph breaks and should be reviewed.')
  }
  if (topics.length <= 1) {
    limitations.push('Only one candidate topic was detected. Consider splitting or adding topics before approving your study plan.')
  }

  return {
    fileName: document.fileName,
    extractionMode,
    topics,
    limitations,
    analyzedAt,
  }
}

export const createStudyPlan = (analysis: CourseAnalysis): CourseStudyPlan => ({
  sourceFileName: analysis.fileName,
  mode: analysis.mode,
  provider: analysis.provider,
  model: analysis.model,
  extractionMode: analysis.extractionMode,
  topics: recomputeHeuristicRelationships(analysis.topics),
  limitations: analysis.limitations,
  approved: false,
})

export const renamePlanTopic = (
  plan: CourseStudyPlan,
  topicId: string,
  nextTitle: string,
): CourseStudyPlan => {
  const trimmed = nextTitle.trim()
  if (!trimmed) return plan
  const topics = recomputeHeuristicRelationships(
    plan.topics.map((topic) => (topic.id === topicId ? { ...topic, title: trimmed } : topic)),
  )
  return { ...plan, topics, approved: false, approvedAt: undefined }
}

export const movePlanTopic = (
  plan: CourseStudyPlan,
  topicId: string,
  direction: 'up' | 'down',
): CourseStudyPlan => {
  const index = plan.topics.findIndex((topic) => topic.id === topicId)
  if (index === -1) return plan
  const targetIndex = direction === 'up' ? index - 1 : index + 1
  if (targetIndex < 0 || targetIndex >= plan.topics.length) return plan

  const reordered = [...plan.topics]
  const [moved] = reordered.splice(index, 1)
  reordered.splice(targetIndex, 0, moved)

  return {
    ...plan,
    topics: recomputeHeuristicRelationships(reordered),
    approved: false,
    approvedAt: undefined,
  }
}

export const removePlanTopic = (plan: CourseStudyPlan, topicId: string): CourseStudyPlan => {
  const remaining = plan.topics.filter((topic) => topic.id !== topicId)
  if (remaining.length === plan.topics.length) return plan
  return {
    ...plan,
    topics: recomputeHeuristicRelationships(remaining),
    approved: false,
    approvedAt: undefined,
  }
}

export const addPlanTopic = (
  plan: CourseStudyPlan,
  title: string,
  keyTerms: string[] = [],
): CourseStudyPlan => {
  const trimmed = title.trim()
  if (!trimmed) return plan
  const nextIndex = plan.topics.length + 1
  const cleanTerms = keyTerms.map((term) => term.trim().toLowerCase()).filter(Boolean)
  const newTopic: CourseTopic = {
    id: `${slugify(trimmed, nextIndex)}-custom-${Date.now()}`,
    order: nextIndex,
    title: trimmed,
    subtopics: [],
    keyTerms: cleanTerms,
    sourceSpan: {
      startLine: 1,
      endLine: 1,
      excerpt: 'Added manually by learner during study-plan review.',
    },
    relationships: [],
    origin: 'learner_added',
  }
  return {
    ...plan,
    topics: recomputeHeuristicRelationships([...plan.topics, newTopic]),
    approved: false,
    approvedAt: undefined,
  }
}

export const approveCoursePlan = (
  plan: CourseStudyPlan,
  approvedAt = new Date().toISOString(),
): CourseStudyPlan => {
  if (plan.topics.length === 0 || plan.topics.some((topic) => topic.title.trim().length === 0)) {
    return plan
  }
  return {
    ...plan,
    approved: true,
    approvedAt,
  }
}

export const reopenCoursePlan = (plan: CourseStudyPlan): CourseStudyPlan => ({
  ...plan,
  approved: false,
  approvedAt: undefined,
})
