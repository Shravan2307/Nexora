import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createProxyHandler } from '../server/aiProxy.mjs'
import { submitDiagnosticViaApi } from '../src/api/topicStudyClient'

/**
 * Diagnostic progression regression coverage.
 *
 * Production symptom: the diagnostic appeared stuck after selecting an
 * answer and reasoning. Root causes in CourseDiagnosticPanel were a
 * never-reset `submitted` flag (permanent "Recording…" after any failure),
 * a blank screen with no retry when question generation failed, a dead
 * Continue button, and silent submit-button disabling. These tests pin the
 * frontend/backend contract plus the panel behaviours that fixed them.
 * (No DOM test library is installed, so panel behaviour is asserted at the
 * API/handler level plus targeted source guards against reintroducing the
 * exact defects.)
 */

const courseText = [
  '# Computer Science Fundamentals',
  '',
  '## 1. Arrays and Indexed Access',
  'An array stores elements in contiguous memory locations.',
  'Each element can be accessed directly by its index in constant time.',
  '',
  '## 2. Linked Lists',
  'A linked list stores elements in separate nodes connected by pointers.',
  'Each node holds a value and a reference to the next node.',
  '',
  '## 3. Stacks and LIFO',
  'A stack follows last-in, first-out ordering.',
  'Push adds an item to the top; pop removes the top item.',
  '',
  '## 4. Queues and FIFO',
  'A queue follows first-in, first-out ordering.',
  'Enqueue adds to the back; dequeue removes from the front.',
  '',
  '## 5. Trees and Traversal',
  'A tree has a root node with hierarchical children.',
  'Traversal visits nodes in a defined order.',
].join('\n')

type HandlerResponse = { statusCode: number; json: Record<string, never> & Record<string, unknown> }

const invoke = async (
  handler: ReturnType<typeof createProxyHandler>,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<HandlerResponse> => {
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
    writeHead: (code: number) => { statusCode = code },
    end: (chunk = '') => { rawResponse = chunk },
  }
  await handler(req, res)
  return { statusCode, json: JSON.parse(rawResponse || '{}') }
}

const setupApprovedCourse = async (handler: ReturnType<typeof createProxyHandler>, sessionId: string) => {
  const headers = { 'x-session-id': sessionId }
  const analyzed = await invoke(handler, 'POST', '/api/course/analyze', {
    fileName: 'cs-fundamentals.md',
    extension: '.md',
    sizeBytes: courseText.length,
    text: courseText,
  }, headers)
  expect(analyzed.statusCode).toBe(200)
  const plan = analyzed.json.plan as { topics: { id: string; title: string; keyTerms: string[]; sourceSpan: { startLine: number; endLine: number } }[] }
  const approved = await invoke(handler, 'POST', '/api/course/plan', {
    plan: { ...(analyzed.json.plan as object), approved: true },
  }, headers)
  expect(approved.statusCode).toBe(200)
  return { headers, plan }
}

const loadPackage = async (
  handler: ReturnType<typeof createProxyHandler>,
  headers: Record<string, string>,
  topic: { id: string; title: string; keyTerms: string[]; sourceSpan: { startLine: number; endLine: number } },
) => {
  const slice = courseText.split('\n').slice(topic.sourceSpan.startLine - 1, topic.sourceSpan.endLine).join('\n')
  const study = await invoke(handler, 'POST', '/api/ai/topic-study', {
    topicId: topic.id,
    topicTitle: topic.title,
    keyTerms: topic.keyTerms,
    sourceText: slice,
    startLine: topic.sourceSpan.startLine,
    endLine: topic.sourceSpan.endLine,
    cacheKey: `diag-test-${topic.id}`,
  }, headers)
  expect(study.statusCode).toBe(200)
  return study.json as unknown as {
    questions: {
      id: string
      difficulty: string
      prompt: string
      options: { id: string }[]
      reasoningOptions: { id: string }[]
      correctOptionId: string
      correctReasoningId: string
    }[]
  }
}

const correctPayload = (topicId: string, pkg: Awaited<ReturnType<typeof loadPackage>>) => {
  const foundational = pkg.questions.find((q) => q.difficulty === 'foundational')!
  const applied = pkg.questions.find((q) => q.difficulty === 'applied')!
  return {
    topicId,
    foundational: { questionId: foundational.id, selectedOptionId: foundational.correctOptionId, selectedReasoningId: foundational.correctReasoningId },
    applied: { questionId: applied.id, selectedOptionId: applied.correctOptionId, selectedReasoningId: applied.correctReasoningId },
  }
}

describe('diagnostic flow progression (backend contract)', () => {
  it('initialization requires an approved plan, then starts all five topics', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const headers = { 'x-session-id': 'diag-init' }

    const tooEarly = await invoke(handler, 'POST', '/api/course/diagnostic/start', {}, headers)
    expect(tooEarly.statusCode).toBe(400)

    await setupApprovedCourse(handler, 'diag-init')
    const started = await invoke(handler, 'POST', '/api/course/diagnostic/start', {}, headers)
    expect(started.statusCode).toBe(200)
    expect((started.json.topics as unknown[]).length).toBe(5)
  })

  it('rejects submissions missing reasoning, then a valid retry succeeds and advances progress', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const { headers, plan } = await setupApprovedCourse(handler, 'diag-retry')
    await invoke(handler, 'POST', '/api/course/diagnostic/start', {}, headers)
    const topic = plan.topics[0]
    const pkg = await loadPackage(handler, headers, topic)

    // Question rendering contract: both checks expose answer + reasoning options.
    const foundational = pkg.questions.find((q) => q.difficulty === 'foundational')!
    expect(foundational.options.length).toBeGreaterThan(1)
    expect(foundational.reasoningOptions.length).toBeGreaterThan(1)

    const payload = correctPayload(topic.id, pkg)
    const missingReasoning = await invoke(handler, 'POST', '/api/course/diagnostic/submit', {
      ...payload,
      foundational: { ...payload.foundational, selectedReasoningId: '' },
    }, headers)
    expect(missingReasoning.statusCode).toBe(400)

    const ok = await invoke(handler, 'POST', '/api/course/diagnostic/submit', payload, headers)
    expect(ok.statusCode).toBe(200)

    const profile = await invoke(handler, 'GET', '/api/course/knowledge-profile', undefined, headers)
    const knowledgeProfile = profile.json.knowledgeProfile as { topicsAssessed: string[] }
    expect(knowledgeProfile.topicsAssessed).toHaveLength(1)
  })

  it('failed submit (questions not cached) records nothing and can be retried after regeneration', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const { headers, plan } = await setupApprovedCourse(handler, 'diag-failure')
    await invoke(handler, 'POST', '/api/course/diagnostic/start', {}, headers)
    const topic = plan.topics[0]

    const failed = await invoke(handler, 'POST', '/api/course/diagnostic/submit', {
      topicId: topic.id,
      foundational: { questionId: 'missing-f', selectedOptionId: 'a', selectedReasoningId: 'r' },
      applied: { questionId: 'missing-a', selectedOptionId: 'a', selectedReasoningId: 'r' },
    }, headers)
    expect(failed.statusCode).toBe(404)
    expect(failed.json.error).toBe('QUESTION_NOT_FOUND')

    const profileAfterFailure = await invoke(handler, 'GET', '/api/course/knowledge-profile', undefined, headers)
    expect(((profileAfterFailure.json.knowledgeProfile as { topicsAssessed: string[] }).topicsAssessed)).toHaveLength(0)

    const pkg = await loadPackage(handler, headers, topic)
    const retried = await invoke(handler, 'POST', '/api/course/diagnostic/submit', correctPayload(topic.id, pkg), headers)
    expect(retried.statusCode).toBe(200)
  })

  it('completes all five topics: progress increments, duplicates do not inflate, profile and path generate', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const { headers, plan } = await setupApprovedCourse(handler, 'diag-full')
    await invoke(handler, 'POST', '/api/course/diagnostic/start', {}, headers)

    let firstPayload: ReturnType<typeof correctPayload> | null = null
    for (let i = 0; i < plan.topics.length; i += 1) {
      const topic = plan.topics[i]
      const pkg = await loadPackage(handler, headers, topic)
      const payload = correctPayload(topic.id, pkg)
      if (i === 0) firstPayload = payload
      const submitted = await invoke(handler, 'POST', '/api/course/diagnostic/submit', payload, headers)
      expect(submitted.statusCode).toBe(200)

      const profile = await invoke(handler, 'GET', '/api/course/knowledge-profile', undefined, headers)
      const knowledgeProfile = profile.json.knowledgeProfile as { topicsAssessed: string[]; totalCorrectAnswers: number }
      expect(knowledgeProfile.topicsAssessed).toHaveLength(i + 1)

      if (i === 0 && firstPayload) {
        const duplicate = await invoke(handler, 'POST', '/api/course/diagnostic/submit', firstPayload, headers)
        expect(duplicate.statusCode).toBe(200)
        const afterDuplicate = await invoke(handler, 'GET', '/api/course/knowledge-profile', undefined, headers)
        expect((afterDuplicate.json.knowledgeProfile as { totalCorrectAnswers: number }).totalCorrectAnswers).toBe(2)
      }
    }

    const finalProfile = await invoke(handler, 'GET', '/api/course/knowledge-profile', undefined, headers)
    const knowledgeProfile = finalProfile.json.knowledgeProfile as {
      topicsAssessed: string[]
      completionPercentage: number
      overallFoundationalCorrect: number
      overallFoundationalTotal: number
      overallAppliedCorrect: number
      overallAppliedTotal: number
      totalCorrectReasoning: number
    }
    expect(knowledgeProfile.topicsAssessed).toHaveLength(5)
    expect(knowledgeProfile.completionPercentage).toBe(100)
    expect(knowledgeProfile.overallFoundationalCorrect).toBe(knowledgeProfile.overallFoundationalTotal)
    expect(knowledgeProfile.overallAppliedCorrect).toBe(knowledgeProfile.overallAppliedTotal)
    expect(knowledgeProfile.totalCorrectReasoning).toBe(10)

    const recommendations = await invoke(handler, 'GET', '/api/course/recommendations', undefined, headers)
    expect(recommendations.statusCode).toBe(200)
    const path = recommendations.json.path as {
      topicsNeedingRevision: { dependsOnPrerequisites: boolean }[]
      topicsReadyToStudy: { dependsOnPrerequisites: boolean }[]
      topicsMastered: { dependsOnPrerequisites: boolean }[]
      topicsNotAssessed: { dependsOnPrerequisites: boolean }[]
    }
    const all = [
      ...path.topicsNeedingRevision,
      ...path.topicsReadyToStudy,
      ...path.topicsMastered,
      ...path.topicsNotAssessed,
    ]
    expect(all).toHaveLength(5)
    expect(all.every((item) => item.dependsOnPrerequisites === false)).toBe(true)
  })

  it('preserves diagnostic state across later requests and isolates sessions', async () => {
    const handler = createProxyHandler({ provider: 'mock', storePath: '' })
    const { headers, plan } = await setupApprovedCourse(handler, 'diag-preserve')
    await invoke(handler, 'POST', '/api/course/diagnostic/start', {}, headers)
    const pkg = await loadPackage(handler, headers, plan.topics[0])
    const submitted = await invoke(handler, 'POST', '/api/course/diagnostic/submit', correctPayload(plan.topics[0].id, pkg), headers)
    expect(submitted.statusCode).toBe(200)

    // A fresh state request (as after navigating away and back) still sees the result.
    const state = await invoke(handler, 'GET', '/api/course/diagnostic/state', undefined, headers)
    expect(state.statusCode).toBe(200)
    const diagnostic = state.json.diagnostic as { topicResults?: Record<string, unknown> } | null
    expect(Object.keys(diagnostic?.topicResults ?? {})).toHaveLength(1)

    const otherHeaders = { 'x-session-id': 'diag-other-student' }
    const otherState = await invoke(handler, 'GET', '/api/course/diagnostic/state', undefined, otherHeaders)
    const otherDiagnostic = otherState.json.diagnostic as { topicResults?: Record<string, unknown> } | null
    expect(Object.keys(otherDiagnostic?.topicResults ?? {})).toHaveLength(0)
    const otherSubmit = await invoke(handler, 'POST', '/api/course/diagnostic/submit', correctPayload(plan.topics[0].id, pkg), otherHeaders)
    expect(otherSubmit.statusCode).toBe(409)
  })
})

describe('diagnostic client error mapping', () => {
  it('maps QUESTION_NOT_FOUND distinctly so the UI can regenerate and retry', async () => {
    const fakeFetch = (async () => ({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      json: async () => ({ error: 'QUESTION_NOT_FOUND', message: 'Cached topic-study questions not found for this topic on the server.' }),
    })) as unknown as typeof fetch

    const result = await submitDiagnosticViaApi(
      {
        topicId: 'topic-1',
        foundational: { questionId: 'q1', selectedOptionId: 'a', selectedReasoningId: 'r1' },
        applied: { questionId: 'q2', selectedOptionId: 'b', selectedReasoningId: 'r2' },
      },
      { fetchImpl: fakeFetch, sessionId: 'diag-client' },
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('QUESTION_NOT_FOUND')
      expect(result.message).toContain('Cached topic-study questions not found')
    }
  })
})

describe('CourseDiagnosticPanel regression guards (source-level)', () => {
  const panelSource = readFileSync(path.join(process.cwd(), 'src/components/CourseDiagnosticPanel.tsx'), 'utf8')
  const appSource = readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8')

  it('never leaves a permanent submitted flag or a dead Continue button', () => {
    expect(panelSource).not.toContain('setSubmitted(true)')
    expect(panelSource).not.toContain('Recording…')
    expect(panelSource).not.toContain('onClick={() => {}}')
    expect(panelSource).toContain('submittingRef')
    expect(panelSource).toContain('onContinue')
  })

  it('shows loading and retry states instead of a blank panel while generating', () => {
    expect(panelSource).toContain('Preparing questions for')
    expect(panelSource).toContain('Retry loading questions')
    expect(panelSource).not.toContain('if (!currentTopic || !foundationalQuestion || !appliedQuestion) return null')
  })

  it('explains missing parts before submit and advances only on parent success', () => {
    expect(panelSource).toContain('Still needed:')
    expect(panelSource).toContain('await onSubmit')
    expect(appSource).toContain('onContinue={advanceDiagnosticTopic}')
    expect(appSource).toContain("result.code === 'QUESTION_NOT_FOUND'")
  })
})
