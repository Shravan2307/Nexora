import { describe, expect, it } from 'vitest'
import {
  extractCourseTextFromBytes,
  extractCourseTextFromFile,
  formatFileSize,
  MAX_COURSE_FILE_BYTES,
  validateCourseFile,
} from '../src/domain/courseUpload'

const encoder = new TextEncoder()

describe('course upload validation and deterministic extraction', () => {
  it('extracts valid .txt content, strips BOM, and normalizes line endings', () => {
    const bytes = encoder.encode('\uFEFFWeek 1: Stacks\r\nPush adds to top.\r\nPop removes from top.')
    const result = extractCourseTextFromBytes('dsa-notes.txt', bytes, {
      loadedAt: '2026-12-09T00:00:00.000Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.document.fileName).toBe('dsa-notes.txt')
    expect(result.document.extension).toBe('.txt')
    expect(result.document.text).toBe('Week 1: Stacks\nPush adds to top.\nPop removes from top.')
    expect(result.document.lineCount).toBe(3)
    expect(result.document.wordCount).toBe(11)
    expect(result.document.characterCount).toBe(result.document.text.length)
    expect(result.document.loadedAt).toBe('2026-12-09T00:00:00.000Z')
  })

  it('extracts valid .md files including uppercase extensions', async () => {
    const file = new File(['# Binary Trees\n\nEach node has at most two children.'], 'TREES.MD', {
      type: 'text/markdown',
    })
    const result = await extractCourseTextFromFile(file)

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.document.extension).toBe('.md')
    expect(result.document.fileName).toBe('TREES.MD')
    expect(result.document.text).toContain('# Binary Trees')
    expect(result.document.lineCount).toBe(3)
    expect(result.document.wordCount).toBe(10)
  })

  it('rejects unsupported file extensions with clear messages', () => {
    const pdfError = validateCourseFile({ name: 'syllabus.pdf', size: 1200 })
    expect(pdfError?.code).toBe('UNSUPPORTED_TYPE')
    expect(pdfError?.message).toContain('.pdf')
    expect(pdfError?.message).toContain('.txt')

    const noExtError = validateCourseFile({ name: 'notes', size: 100 })
    expect(noExtError?.code).toBe('UNSUPPORTED_TYPE')
    expect(noExtError?.message).toContain('missing extension')
  })

  it('rejects zero-byte and whitespace-only files', async () => {
    const zeroByteFile = new File([], 'empty.txt', { type: 'text/plain' })
    const zeroResult = await extractCourseTextFromFile(zeroByteFile)
    expect(zeroResult.ok).toBe(false)
    if (!zeroResult.ok) {
      expect(zeroResult.error.code).toBe('EMPTY_FILE')
      expect(zeroResult.error.message).toContain('0 bytes')
    }

    const whitespaceBytes = encoder.encode('   \r\n\t  \n ')
    const whitespaceResult = extractCourseTextFromBytes('blank.md', whitespaceBytes)
    expect(whitespaceResult.ok).toBe(false)
    if (!whitespaceResult.ok) {
      expect(whitespaceResult.error.code).toBe('EMPTY_FILE')
      expect(whitespaceResult.error.message).toContain('whitespace')
    }
  })

  it('enforces the default 250 KB limit and supports an adjustable limit', () => {
    expect(MAX_COURSE_FILE_BYTES).toBe(250 * 1024)
    expect(formatFileSize(MAX_COURSE_FILE_BYTES)).toBe('250 KB')

    const atLimit = validateCourseFile({ name: 'ok.txt', size: MAX_COURSE_FILE_BYTES })
    expect(atLimit).toBeNull()

    const overLimit = validateCourseFile({ name: 'huge.txt', size: MAX_COURSE_FILE_BYTES + 1 })
    expect(overLimit?.code).toBe('OVERSIZED_FILE')
    expect(overLimit?.message).toContain('250 KB')

    const customOverLimit = validateCourseFile({ name: 'small.md', size: 1025 }, { maxBytes: 1024 })
    expect(customOverLimit?.code).toBe('OVERSIZED_FILE')
    expect(customOverLimit?.message).toContain('1 KB')
  })

  it('rejects invalid UTF-8 byte sequences and binary control bytes', async () => {
    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd])
    const utf8Result = extractCourseTextFromBytes('corrupt.txt', invalidUtf8)
    expect(utf8Result.ok).toBe(false)
    if (!utf8Result.ok) {
      expect(utf8Result.error.code).toBe('INVALID_UTF8')
      expect(utf8Result.error.message).toContain('UTF-8')
    }

    const binaryWithNull = new Uint8Array([0x48, 0x69, 0x00, 0x21])
    const binaryResult = extractCourseTextFromBytes('fake.md', binaryWithNull)
    expect(binaryResult.ok).toBe(false)
    if (!binaryResult.ok) {
      expect(binaryResult.error.code).toBe('INVALID_UTF8')
      expect(binaryResult.error.message).toContain('binary')
    }
  })

  it('handles file read failures gracefully without crashing', async () => {
    const failingFile = {
      name: 'broken.txt',
      size: 64,
      arrayBuffer: () => Promise.reject(new Error('Disk read failure')),
    } as unknown as File

    const result = await extractCourseTextFromFile(failingFile)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('READ_ERROR')
    }
  })
})
