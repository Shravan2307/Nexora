export interface PrerequisiteDefinition {
  id: string
  title: string
  description: string
}

// These are existing prerequisite identifiers used by the concept and diagnosis rules,
// not additional selectable DSA lessons.
export const prerequisiteDefinitions: PrerequisiteDefinition[] = [
  {
    id: 'lifo',
    title: 'Last in, first out (LIFO)',
    description: 'A stack removes the newest unremoved item from its top.',
  },
  {
    id: 'fifo',
    title: 'First in, first out (FIFO)',
    description: 'A queue removes the oldest waiting item from its front.',
  },
  {
    id: 'operation-tracing',
    title: 'Operation tracing',
    description: 'Apply each push, pop, enqueue, or dequeue in sequence.',
  },
]
