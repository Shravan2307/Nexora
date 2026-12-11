export const MAX_COURSE_FILE_BYTES = 250 * 1024

export const SUPPORTED_COURSE_EXTENSIONS = ['.txt', '.md'] as const

export type CourseFileExtension = (typeof SUPPORTED_COURSE_EXTENSIONS)[number]

export type CourseUploadErrorCode =
  | 'UNSUPPORTED_TYPE'
  | 'EMPTY_FILE'
  | 'OVERSIZED_FILE'
  | 'INVALID_UTF8'
  | 'READ_ERROR'

export interface CourseUploadError {
  code: CourseUploadErrorCode
  message: string
}

export interface UploadedCourseDocument {
  fileName: string
  extension: CourseFileExtension
  sizeBytes: number
  text: string
  lineCount: number
  wordCount: number
  characterCount: number
  loadedAt: string
}

export interface CourseUploadOptions {
  maxBytes?: number
  loadedAt?: string
}

export type CourseExtractionResult =
  | { ok: true; document: UploadedCourseDocument }
  | { ok: false; error: CourseUploadError }

const CONTROL_CHARS_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/

export const getCourseFileExtension = (fileName: string): string => {
  const trimmed = fileName.trim()
  const dotIndex = trimmed.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === trimmed.length - 1) return ''
  return trimmed.slice(dotIndex).toLowerCase()
}

export const isSupportedCourseExtension = (extension: string): extension is CourseFileExtension =>
  (SUPPORTED_COURSE_EXTENSIONS as readonly string[]).includes(extension)

export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Number((bytes / 1024).toFixed(1))} KB`
  return `${Number((bytes / (1024 * 1024)).toFixed(2))} MB`
}

export const validateCourseFile = (
  file: Pick<File, 'name' | 'size'>,
  options: CourseUploadOptions = {},
): CourseUploadError | null => {
  const maxBytes = options.maxBytes ?? MAX_COURSE_FILE_BYTES
  const extension = getCourseFileExtension(file.name)

  if (!isSupportedCourseExtension(extension)) {
    if (extension === '.pdf') {
      return {
        code: 'UNSUPPORTED_TYPE',
        message: 'Unsupported file type (.pdf). This milestone accepts plain-text .txt and .md files only.',
      }
    }
    const label = extension ? `(${extension})` : '(missing extension)'
    return {
      code: 'UNSUPPORTED_TYPE',
      message: `Unsupported file type ${label}. Choose a plain-text .txt or .md file.`,
    }
  }

  if (file.size <= 0) {
    return {
      code: 'EMPTY_FILE',
      message: 'The selected file is empty (0 bytes). Choose a .txt or .md file with course notes.',
    }
  }

  if (file.size > maxBytes) {
    return {
      code: 'OVERSIZED_FILE',
      message: `File is too large (${formatFileSize(file.size)}). Maximum allowed size is ${formatFileSize(maxBytes)}.`,
    }
  }

  return null
}

const normalizeLineEndings = (raw: string): string => {
  const withoutBom = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
  return withoutBom.replace(/\r\n?/g, '\n')
}

export const extractCourseTextFromBytes = (
  fileName: string,
  bytes: Uint8Array,
  options: CourseUploadOptions = {},
): CourseExtractionResult => {
  const metadataError = validateCourseFile({ name: fileName, size: bytes.byteLength }, options)
  if (metadataError) {
    return { ok: false, error: metadataError }
  }

  let decoded: string
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return {
      ok: false,
      error: {
        code: 'INVALID_UTF8',
        message: 'The file could not be decoded as valid UTF-8 text. Ensure it is a plain-text .txt or .md file.',
      },
    }
  }

  if (CONTROL_CHARS_PATTERN.test(decoded)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_UTF8',
        message: 'The file contains binary or control characters and cannot be loaded as plain text.',
      },
    }
  }

  const normalized = normalizeLineEndings(decoded)
  if (normalized.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_FILE',
        message: 'The file contains only whitespace and no readable course text.',
      },
    }
  }

  const extension = getCourseFileExtension(fileName) as CourseFileExtension
  const lineCount = normalized.split('\n').length
  const wordCount = normalized.trim().split(/\s+/).filter(Boolean).length

  return {
    ok: true,
    document: {
      fileName: fileName.trim(),
      extension,
      sizeBytes: bytes.byteLength,
      text: normalized,
      lineCount,
      wordCount,
      characterCount: normalized.length,
      loadedAt: options.loadedAt ?? new Date().toISOString(),
    },
  }
}

const readFileBytes = async (file: File): Promise<Uint8Array> => {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer())
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result))
      } else {
        reject(new Error('Unexpected file reader result'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read file'))
    reader.readAsArrayBuffer(file)
  })
}

export const extractCourseTextFromFile = async (
  file: File,
  options: CourseUploadOptions = {},
): Promise<CourseExtractionResult> => {
  const metadataError = validateCourseFile(file, options)
  if (metadataError) {
    return { ok: false, error: metadataError }
  }

  try {
    const bytes = await readFileBytes(file)
    return extractCourseTextFromBytes(file.name, bytes, options)
  } catch {
    return {
      ok: false,
      error: {
        code: 'READ_ERROR',
        message: 'Could not read the selected file from your device. Please try again.',
      },
    }
  }
}
