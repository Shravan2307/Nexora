import { catalog } from '../content/catalog'
import { prerequisiteDefinitions } from '../content/prerequisites'
import type { DiagnosticResult } from './models'

export interface ConceptGraphNode {
  id: string
  title: string
  description: string
  kind: 'concept' | 'prerequisite'
  needsPractice: boolean
}

export interface ConceptGraphEdge {
  prerequisiteId: string
  conceptId: string
}

export interface ConceptGraph {
  concept?: ConceptGraphNode
  prerequisites: ConceptGraphNode[]
  edges: ConceptGraphEdge[]
  diagnosisStatus: DiagnosticResult['status'] | 'not_available'
  focusedPrerequisiteIds: string[]
  message: string
}

/**
 * Builds a local, authored prerequisite graph. A prerequisite is highlighted only
 * when a single diagnosed primary candidate explicitly names it. Ambiguous and
 * insufficient-evidence results retain the graph but do not claim a practice need.
 */
export const buildConceptGraph = (
  diagnosis?: DiagnosticResult,
  conceptId = 'stack-queue-behavior',
): ConceptGraph => {
  const concept = catalog.concepts.find((item) => item.id === conceptId)
  if (!concept) {
    return {
      prerequisites: [],
      edges: [],
      diagnosisStatus: diagnosis?.status ?? 'not_available',
      focusedPrerequisiteIds: [],
      message: 'No authored prerequisite map is available for this concept.',
    }
  }

  const knownPrerequisites = new Map(prerequisiteDefinitions.map((item) => [item.id, item]))
  const prerequisites = concept.prerequisiteIds
    .map((id) => knownPrerequisites.get(id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))

  const primary = diagnosis?.status === 'diagnosed' ? diagnosis.primary : undefined
  const availableIds = new Set(prerequisites.map((item) => item.id))
  const focusedPrerequisiteIds = primary
    ? [...new Set(primary.prerequisiteIds)].filter((id) => availableIds.has(id))
    : []
  const focusedIds = new Set(focusedPrerequisiteIds)

  const conceptNode: ConceptGraphNode = {
    id: concept.id,
    title: concept.title,
    description: concept.summary,
    kind: 'concept',
    needsPractice: false,
  }
  const prerequisiteNodes: ConceptGraphNode[] = prerequisites.map((item) => ({
    ...item,
    kind: 'prerequisite',
    needsPractice: focusedIds.has(item.id),
  }))

  const diagnosisStatus = diagnosis?.status ?? 'not_available'
  const message = primary && focusedPrerequisiteIds.length > 0
    ? `Likely practice focus from “${primary.label}”: ${prerequisiteNodes.filter((node) => node.needsPractice).map((node) => node.title).join(', ')}.`
    : diagnosisStatus === 'ambiguous' || diagnosisStatus === 'insufficient_evidence'
      ? 'Diagnosis is uncertain; no prerequisite is singled out for extra practice.'
      : diagnosisStatus === 'diagnosed'
        ? 'The diagnosed pattern has no matching prerequisite in this concept map.'
        : 'Prerequisites for this concept. Complete a diagnostic to identify a possible practice focus.'

  return {
    concept: conceptNode,
    prerequisites: prerequisiteNodes,
    edges: prerequisiteNodes.map((node) => ({ prerequisiteId: node.id, conceptId: concept.id })),
    diagnosisStatus,
    focusedPrerequisiteIds,
    message,
  }
}
