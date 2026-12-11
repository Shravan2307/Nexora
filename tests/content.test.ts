import { describe, expect, it } from 'vitest'
import { catalog, getQuestionsForConcept } from '../src/content/catalog'

describe('sample content catalog', () => {
  it('exposes the DSA subject and initial concept', () => {
    expect(catalog.subjects).toHaveLength(1)
    expect(catalog.subjects[0].name).toContain('Data Structures')
    expect(catalog.concepts[0].id).toBe('stack-queue-behavior')
  })

  it('loads three diagnostic questions for the concept', () => {
    const questions = getQuestionsForConcept('stack-queue-behavior')
    expect(questions).toHaveLength(3)
    expect(questions.every((question) => question.phase === 'diagnostic')).toBe(true)
    expect(questions.every((question) => question.reasoningOptions.length > 1)).toBe(true)
  })
})
