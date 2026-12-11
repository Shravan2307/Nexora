import { describe, expect, it } from 'vitest'
import { hashForSection, sectionFromHash } from '../src/components/AppLayout'
import type { AppSection } from '../src/domain/models'

const SECTIONS: AppSection[] = [
  'landing',
  'overview',
  'courses',
  'diagnostic',
  'profile',
  'path',
  'lesson',
  'adaptive',
  'demo',
  'report',
]

describe('AppSection hash routing', () => {
  it('round-trips every section through its hash', () => {
    for (const section of SECTIONS) {
      expect(sectionFromHash(hashForSection(section))).toBe(section)
    }
  })

  it('ignores empty hashes and plain in-page anchors', () => {
    expect(sectionFromHash('')).toBeNull()
    expect(sectionFromHash('#')).toBeNull()
    expect(sectionFromHash('#landing-how')).toBeNull()
    expect(sectionFromHash('#landing-try')).toBeNull()
    expect(sectionFromHash('#lesson-explanation')).toBeNull()
  })

  it('ignores unknown section hashes', () => {
    expect(sectionFromHash('#/nope')).toBeNull()
    expect(sectionFromHash('#/overview/extra')).toBeNull()
  })

  it('maps the bare root hash to the landing section', () => {
    expect(sectionFromHash('#/')).toBe('landing')
    expect(hashForSection('landing')).toBe('#/')
  })
})
