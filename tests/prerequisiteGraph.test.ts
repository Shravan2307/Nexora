import { describe, expect, it } from 'vitest'
import { catalog } from '../src/content/catalog'
import { diagnoseResponses } from '../src/domain/diagnosis'
import { buildConceptGraph } from '../src/domain/prerequisiteGraph'

const diagnose = (questionId: string, optionId: string, reasoningId: string) =>
  diagnoseResponses([{ questionId, selectedOptionId: optionId, selectedReasoningId: reasoningId }], catalog.misconceptions)

describe('prerequisite concept graph', () => {
  it('represents all declared prerequisites as nodes connected to the existing concept', () => {
    const graph = buildConceptGraph()
    const concept = catalog.concepts.find((item) => item.id === 'stack-queue-behavior')!
    expect(graph.prerequisites.map((node) => node.id)).toEqual(concept.prerequisiteIds)
    expect(graph.edges).toEqual(concept.prerequisiteIds.map((id) => ({ prerequisiteId: id, conceptId: concept.id })))
    expect(graph.prerequisites.map((node) => node.id)).toEqual(['lifo', 'fifo', 'operation-tracing'])
  })

  it.each([
    ['stack-as-FIFO maps to LIFO', 'sq-diagnostic-1', 'a', 'first-in', ['lifo']],
    ['queue-as-LIFO maps to FIFO', 'sq-diagnostic-2', '3', 'last-in', ['fifo']],
    ['oldest-on-top maps to LIFO', 'sq-diagnostic-3', '4', 'oldest', ['lifo']],
    ['skipped operation maps to tracing', 'sq-diagnostic-3', '6', 'ignore-pop', ['operation-tracing']],
  ])('%s', (_name, questionId, optionId, reasoningId, expected) => {
    const graph = buildConceptGraph(diagnose(questionId, optionId, reasoningId))
    expect(graph.focusedPrerequisiteIds).toEqual(expected)
    expect(graph.prerequisites.filter((node) => node.needsPractice).map((node) => node.id)).toEqual(expected)
    expect(graph.message).toContain('Likely practice focus')
  })

  it('does not flag prerequisites for an insufficient-evidence diagnosis', () => {
    const graph = buildConceptGraph(diagnoseResponses([], catalog.misconceptions))
    expect(graph.focusedPrerequisiteIds).toEqual([])
    expect(graph.prerequisites.some((node) => node.needsPractice)).toBe(false)
    expect(graph.message).toContain('Diagnosis is uncertain')
  })

  it('does not present competing ambiguous candidates as a confirmed prerequisite need', () => {
    const diagnosis = diagnoseResponses([
      { questionId: 'sq-diagnostic-1', selectedOptionId: 'a', selectedReasoningId: 'first-in' },
      { questionId: 'sq-diagnostic-3', selectedOptionId: '4', selectedReasoningId: 'oldest' },
    ], catalog.misconceptions)
    expect(diagnosis.status).toBe('ambiguous')
    const graph = buildConceptGraph(diagnosis)
    expect(graph.focusedPrerequisiteIds).toEqual([])
    expect(graph.prerequisites.some((node) => node.needsPractice)).toBe(false)
    expect(graph.message).toContain('Diagnosis is uncertain')
  })
})
