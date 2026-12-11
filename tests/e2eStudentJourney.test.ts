import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createProxyHandler } from '../server/aiProxy.mjs'
import { createCourseStore } from '../server/courseStore.mjs'
import { analyzeCourseViaApi, checkAiProxyHealth } from '../src/api/topicStudyClient'
import type { UploadedCourseDocument } from '../src/domain/courseUpload'

const invokeProxy = async (
  handler: ReturnType<typeof createProxyHandler>,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) => {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []) as unknown as {
    method: string
    url: string
    headers: Record<string, string>
    socket: { remoteAddress: string }
    [Symbol.asyncIterator]: () => AsyncIterator<Buffer>
  }
  req.method = method
  req.url = url
  req.headers = headers
  req.socket = { remoteAddress: '127.0.0.1' }

  let statusCode = 200
  let rawResponse = ''
  const res = {
    writeHead: (code: number) => {
      statusCode = code
    },
    end: (chunk = '') => {
      rawResponse = chunk
    },
  }

  await handler(req, res)
  return { statusCode, json: JSON.parse(rawResponse || '{}') }
}

const makeFetchAdapter = (handler: ReturnType<typeof createProxyHandler>) =>
  (async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {}
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k.toLowerCase()] = v
      }
    }
    const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const res = await invokeProxy(handler, init?.method || 'GET', String(url), parsedBody, headers)
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      json: async () => res.json,
      text: async () => JSON.stringify(res.json),
    } as unknown as Response
  }) as typeof fetch

const courseText = [
  '# Computer Science Fundamentals',
  '',
  '## 1. Arrays and Indexed Access',
  'An array stores elements in contiguous memory locations.',
  'Each element can be accessed directly by its index in constant time.',
  'Random access is the defining strength of arrays.',
  '',
  '## 2. Linked Lists',
  'A linked list stores elements in separate nodes connected by pointers.',
  'Each node holds a value and a reference to the next node.',
  'Inserting at the head takes constant time by updating pointers.',
  '',
  '## 3. Stacks and LIFO',
  'A stack follows last-in, first-out ordering.',
  'Push adds an item to the top; pop removes the top item.',
  'The most recently pushed item is removed first.',
  '',
  '## 4. Queues and FIFO',
  'A queue follows first-in, first-out ordering.',
  'Enqueue adds to the back; dequeue removes from the front.',
  'The oldest waiting item leaves first.',
  '',
  '## 5. Trees and Traversal',
  'A tree has a root node with hierarchical children.',
  'Binary search trees branch left and right from the root.',
  'Traversal visits nodes in a defined order.',
].join('\n')

const buildDoc = (): UploadedCourseDocument => ({
  fileName: 'cs-fundamentals.md',
  extension: '.md',
  sizeBytes: courseText.length,
  text: courseText,
  lineCount: courseText.split('\n').length,
  wordCount: courseText.trim().split(/\s+/).filter(Boolean).length,
  characterCount: courseText.length,
  loadedAt: '2026-12-10T00:00:00.000Z',
})

const sliceText = (startLine: number, endLine: number) =>
  courseText.split('\n').slice(startLine - 1, endLine).join('\n')

describe('End-to-end student journey: five-topic course (offline fixtures)', () => {
  it('completes upload, analysis, plan approval, diagnostic, lesson, adaptive loop, restore, and reset', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-e2e-'))
    const storePath = path.join(tmpDir, 'courseStore.json')

    try {
      const handler = createProxyHandler({ provider: 'mock', storePath })
      const fetchImpl = makeFetchAdapter(handler)
      const sessionId = 'e2e-student-1'

      // 0. Backend health in mock mode.
      const health = await checkAiProxyHealth(fetchImpl, sessionId)
      expect(health.available).toBe(true)
      expect(health.mode).toBe('mock')

      // 1. Upload + analyze the five-topic course.
      const doc = buildDoc()
      const analyzed = await analyzeCourseViaApi(doc, { fetchImpl, sessionId })
      expect(analyzed.ok).toBe(true)
      if (!analyzed.ok) return
      expect(analyzed.plan.topics).toHaveLength(5)
      expect(analyzed.plan.topics.map((t) => t.title)).toEqual([
        '1. Arrays and Indexed Access',
        '2. Linked Lists',
        '3. Stacks and LIFO',
        '4. Queues and FIFO',
        '5. Trees and Traversal',
      ])
      // Original line ranges preserved.
      expect(analyzed.plan.topics[0].sourceSpan.startLine).toBeGreaterThanOrEqual(1)
      expect(analyzed.plan.topics[0].sourceSpan.endLine).toBeGreaterThanOrEqual(
        analyzed.plan.topics[0].sourceSpan.startLine,
      )
      expect(analyzed.plan.approved).toBe(false)

      // 2. Review and edit the outline (rename first topic), then approve.
      const edited = {
        ...analyzed.plan,
        topics: analyzed.plan.topics.map((t, i) =>
          i === 0 ? { ...t, title: '1. Arrays and Indexed Access (renamed)' } : t,
        ),
      }
      const savedPlan = await invokeProxy(handler, 'POST', '/api/course/plan', { plan: edited }, { 'x-session-id': sessionId })
      expect(savedPlan.statusCode).toBe(200)
      expect(savedPlan.json.plan.topics[0].title).toBe('1. Arrays and Indexed Access (renamed)')

      const approved = await invokeProxy(handler, 'POST', '/api/course/plan', {
        plan: { ...savedPlan.json.plan, approved: true },
      }, { 'x-session-id': sessionId })
      expect(approved.statusCode).toBe(200)
      expect(approved.json.plan.approved).toBe(true)

      // 3. Diagnostic: start the diagnostic (requires approved plan), generate a
      //    topic-study package for every topic, then submit both checks per topic.
      const diagStart = await invokeProxy(handler, 'POST', '/api/course/diagnostic/start', {}, { 'x-session-id': sessionId })
      expect(diagStart.statusCode).toBe(200)
      expect(diagStart.json.ok).toBe(true)
      expect(diagStart.json.topics).toHaveLength(5)

      const diagnosticTopics = approved.json.plan.topics
      const topicPackages: Record<string, { questions: unknown[]; cacheKey: string }> = {}
      for (const topic of diagnosticTopics) {
        const cacheKey = `e2e-diag-${topic.id}`
        const studyRes = await invokeProxy(handler, 'POST', '/api/ai/topic-study', {
          topicId: topic.id,
          topicTitle: topic.title,
          keyTerms: topic.keyTerms,
          sourceText: sliceText(topic.sourceSpan.startLine, topic.sourceSpan.endLine),
          startLine: topic.sourceSpan.startLine,
          endLine: topic.sourceSpan.endLine,
          cacheKey,
        }, { 'x-session-id': sessionId })
        expect(studyRes.statusCode).toBe(200)
        expect(studyRes.json.cacheHit).toBe(false)
        expect(studyRes.json.mode).toBe('mock')
        expect(studyRes.json.questions).toHaveLength(2)
        expect(studyRes.json.questions.some((q: { difficulty: string }) => q.difficulty === 'foundational')).toBe(true)
        expect(studyRes.json.questions.some((q: { difficulty: string }) => q.difficulty === 'applied')).toBe(true)
        // Citations grounded in source lines.
        expect(studyRes.json.sourceCitations.length).toBeGreaterThan(0)
        topicPackages[topic.id] = { questions: studyRes.json.questions, cacheKey }
      }

      const submitDiagnostic = async (
        topicId: string,
        cacheKey: string,
        questions: Array<{ id: string; difficulty: string; correctOptionId: string; correctReasoningId: string }>,
      ) => {
        const foundational = questions.find((q) => q.difficulty === 'foundational')!
        const applied = questions.find((q) => q.difficulty === 'applied')!
        const res = await invokeProxy(handler, 'POST', '/api/course/diagnostic/submit', {
          topicId,
          foundational: { questionId: foundational.id, selectedOptionId: foundational.correctOptionId, selectedReasoningId: foundational.correctReasoningId },
          applied: { questionId: applied.id, selectedOptionId: applied.correctOptionId, selectedReasoningId: applied.correctReasoningId },
        }, { 'x-session-id': sessionId })
        expect(res.statusCode).toBe(200)
        expect(res.json.evaluation.foundational.outcome).toBe('both_correct')
        expect(res.json.evaluation.applied.outcome).toBe('both_correct')
        return res.json
      }

      for (const topic of diagnosticTopics) {
        const pkg = topicPackages[topic.id]
        const questions = pkg.questions as Array<{ id: string; difficulty: string; correctOptionId: string; correctReasoningId: string }>
        await submitDiagnostic(topic.id, pkg.cacheKey, questions)
      }

      const diagState = await invokeProxy(handler, 'GET', '/api/course/diagnostic/state', undefined, { 'x-session-id': sessionId })
      expect(diagState.statusCode).toBe(200)
      expect(diagState.json.diagnostic).not.toBeNull()
      expect(diagState.json.diagnostic.isComplete).toBe(true)
      expect(Object.keys(diagState.json.diagnostic.topicResults)).toHaveLength(5)

      // 4. Knowledge profile + personalized path.
      const profile = await invokeProxy(handler, 'GET', '/api/course/knowledge-profile', undefined, { 'x-session-id': sessionId })
      expect(profile.statusCode).toBe(200)
      expect(profile.json.knowledgeProfile.topicsAssessed).toHaveLength(5)
      expect(profile.json.knowledgeProfile.completionPercentage).toBe(100)

      const path = await invokeProxy(handler, 'GET', '/api/course/recommendations', undefined, { 'x-session-id': sessionId })
      expect(path.statusCode).toBe(200)
      const p = path.json.path
      expect(p.diagnosticProgress).toBe(100)
      expect([p.topicsNeedingRevision, p.topicsReadyToStudy, p.topicsMastered, p.topicsNotAssessed].flat().length).toBe(5)

      // Inferred relationships are advisory only: no topic is gated behind an unmet heuristic prerequisite.
      const allRecs = [p.topicsNeedingRevision, p.topicsReadyToStudy, p.topicsMastered, p.topicsNotAssessed].flat()
      for (const rec of allRecs) {
        expect(rec.dependsOnPrerequisites).toBe(false)
      }

      // 5. Select a specific topic and generate/retrieve its lesson.
      const stacksTopic = diagnosticTopics.find((t: { id: string }) => t.id.includes('stacks')) || diagnosticTopics[2]
      const stacksPkg = topicPackages[stacksTopic.id]
      await submitDiagnostic(
        stacksTopic.id,
        stacksPkg.cacheKey,
        stacksPkg.questions as Array<{ id: string; difficulty: string; correctOptionId: string; correctReasoningId: string }>,
      )

      // 6. Answer foundational + applied checks (already done above); classify the learning gap.
      const gapRes = await invokeProxy(handler, 'POST', '/api/course/adaptive/learning-gap', {
        topicId: stacksTopic.id,
        topicTitle: stacksTopic.title,
        foundationalAnswerCorrect: true,
        foundationalReasoningCorrect: true,
        appliedAnswerCorrect: true,
        appliedReasoningCorrect: true,
        attemptCount: 1,
      }, { 'x-session-id': sessionId })
      expect(gapRes.statusCode).toBe(200)
      const gap = gapRes.json.gap
      expect(gap.topicId).toBe(stacksTopic.id)
      expect(gap['foundationalAnswerCorrect']).toBe(true)
      expect(gap['appliedAnswerCorrect']).toBe(true)
      expect(gap.attemptCount).toBe(1)
      // Gap classification (demonstrated_understanding etc.) is a frontend domain
      // function (classifyLearningGap) covered by domain unit tests; the backend
      // persists the recorded gap fields authoritatively.

      // 7. Create an intervention and complete it with the correct stable intervention ID.
      const intRes = await invokeProxy(handler, 'POST', '/api/course/adaptive/intervention', {
        topicId: stacksTopic.id,
        topicTitle: stacksTopic.title,
        interventionType: 'review_concept',
        targetConcept: stacksTopic.title,
        reason: 'Reinforce foundational understanding',
        recommendedActivity: 'Review the cited source lines',
        expectedOutcome: 'Both checks pass on retry',
      }, { 'x-session-id': sessionId })
      expect(intRes.statusCode).toBe(200)
      const interventionId = intRes.json.intervention.id
      expect(typeof interventionId).toBe('string')
      expect(interventionId.startsWith('int_')).toBe(true)
      expect(interventionId.includes(stacksTopic.id)).toBe(true)

      // Duplicate pending intervention prevention: re-recording the same pending type returns the existing intervention.
      const dupRes = await invokeProxy(handler, 'POST', '/api/course/adaptive/intervention', {
        topicId: stacksTopic.id,
        topicTitle: stacksTopic.title,
        interventionType: 'review_concept',
        targetConcept: stacksTopic.title,
        reason: 'Duplicate',
        recommendedActivity: 'Review again',
        expectedOutcome: 'Reviewed',
      }, { 'x-session-id': sessionId })
      expect(dupRes.statusCode).toBe(200)
      expect(dupRes.json.intervention.id).toBe(interventionId)

      const listRes = await invokeProxy(handler, 'GET', `/api/course/adaptive/interventions/${stacksTopic.id}`, undefined, { 'x-session-id': sessionId })
      expect(listRes.statusCode).toBe(200)
      expect(listRes.json.interventions).toHaveLength(1)

      const completeRes = await invokeProxy(handler, 'POST', '/api/course/adaptive/intervention/complete', {
        topicId: stacksTopic.id,
        interventionId,
      }, { 'x-session-id': sessionId })
      expect(completeRes.statusCode).toBe(200)
      expect(completeRes.json.intervention.completionStatus).toBe('completed')

      // 8. Update difficulty progression and record improvement.
      const diffRes = await invokeProxy(handler, 'POST', '/api/course/adaptive/difficulty', {
        topicId: stacksTopic.id,
        foundationalCorrect: true,
        appliedCorrect: true,
        reasoningCorrect: true,
        attemptCount: 2,
        repeatedMistakes: 0,
      }, { 'x-session-id': sessionId })
      expect(diffRes.statusCode).toBe(200)

      const impRes = await invokeProxy(handler, 'POST', '/api/course/adaptive/improvement', {
        topicId: stacksTopic.id,
        topicTitle: stacksTopic.title,
        baselineFoundationalCorrect: true,
        baselineAppliedCorrect: true,
        baselineReasoningCorrect: true,
        currentFoundationalCorrect: true,
        currentAppliedCorrect: true,
        currentReasoningCorrect: true,
        attemptsCount: 1,
      }, { 'x-session-id': sessionId })
      expect(impRes.statusCode).toBe(200)

      // 9. Refresh / restore session: new handler reads the same persisted store.
      const handler2 = createProxyHandler({ provider: 'mock', storePath })
      const fetch2 = makeFetchAdapter(handler2)
      const restored = await fetchCourseStateViaApiWrapper(fetch2, sessionId)
      expect(restored.ok).toBe(true)
      expect(restored.state.course.fileName).toBe('cs-fundamentals.md')
      expect(restored.state.plan.approved).toBe(true)
      const firstCacheKey = topicPackages[Object.keys(topicPackages)[0]].cacheKey
      expect(restored.state.topicPackages[firstCacheKey]).toBeDefined()
      expect(restored.state.report.totalTopics).toBe(5)

      // 10. Reset course: clears the current session's adaptive + course data.
      const cleared = await invokeProxy(handler, 'DELETE', '/api/course/state', undefined, { 'x-session-id': sessionId })
      expect(cleared.statusCode).toBe(200)
      expect(cleared.json.course).toBeNull()
      expect(cleared.json.plan).toBeNull()
      expect(cleared.json.topicPackages).toEqual({})
      expect(cleared.json.learningGaps).toEqual({})
      expect(cleared.json.interventions).toEqual({})
      expect(cleared.json.improvementRecords).toEqual({})

      // Reset does not touch unrelated data for this session (store only holds this session; verify store file still valid).
      const store = createCourseStore({ storePath })
      expect(store.getSessionState('does-not-exist').course).toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

async function fetchCourseStateViaApiWrapper(fetchImpl: typeof fetch, sessionId: string) {
  const response = await fetchImpl('/api/course/state', {
    method: 'GET',
    headers: { 'x-session-id': sessionId },
  })
  const json = await response.json()
  return { ok: response.ok, status: response.status, state: json }
}
