import { useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import type { ProxyHealthStatus } from '../api/topicStudyClient'
import {
  formatFileSize,
  MAX_COURSE_FILE_BYTES,
  type CourseUploadError,
  type UploadedCourseDocument,
} from '../domain/courseUpload'

type CourseUploadPanelProps = {
  document: UploadedCourseDocument | null
  error: CourseUploadError | null
  analysisError: string | null
  isReading: boolean
  isAnalyzing: boolean
  proxyHealth: ProxyHealthStatus | null
  maxBytes?: number
  onFileSelected: (file: File) => void
  onRetryAnalysis: () => void
  onClear: () => void
}

const getHealthBadgeText = (health: ProxyHealthStatus | null, maxBytes: number): string => {
  const limitLabel = `.txt / .md · max ${formatFileSize(maxBytes)}`
  if (!health) return limitLabel
  if (health.available && health.mode === 'live') {
    return `Live Gemini (${health.model ?? 'gemini'}) · ${limitLabel}`
  }
  if (health.available) {
    return `Mock backend (no live AI) · ${limitLabel}`
  }
  return `Backend unavailable · ${limitLabel}`
}

export function CourseUploadPanel({
  document,
  error,
  analysisError,
  isReading,
  isAnalyzing,
  proxyHealth,
  maxBytes = MAX_COURSE_FILE_BYTES,
  onFileSelected,
  onRetryAnalysis,
  onClear,
}: CourseUploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [isDragOver, setIsDragOver] = useState(false)

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) {
      onFileSelected(file)
    }
    event.target.value = ''
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (!isReading && !isAnalyzing) setIsDragOver(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragOver(false)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragOver(false)
    const file = event.dataTransfer.files?.[0]
    if (file && !isReading && !isAnalyzing) {
      onFileSelected(file)
    }
  }

  const handleClear = () => {
    if (inputRef.current) {
      inputRef.current.value = ''
    }
    onClear()
  }

  const isLiveMode = Boolean(proxyHealth?.available && proxyHealth?.mode === 'live')

  return (
    <section className="course-upload-section" aria-labelledby="course-upload-title">
      <div className="panel course-upload-panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">03</span>
            <div>
              <p className="kicker course-upload-kicker">
                {isLiveMode ? 'LEARN FROM MY COURSE · LIVE GEMINI BACKEND' : 'LEARN FROM MY COURSE · BACKEND CONNECTED'}
              </p>
              <h2 id="course-upload-title">Upload plain-text course notes</h2>
            </div>
          </div>
          <span className="panel-caption">{getHealthBadgeText(proxyHealth, maxBytes)}</span>
        </div>

        <p className="course-upload-copy">
          Load a UTF-8 <code>.txt</code> or <code>.md</code> file (up to {formatFileSize(maxBytes)}) to extract text and analyze course structure via the backend API.{' '}
          {isLiveMode
            ? 'Live Gemini mode is active: uploading a valid file triggers 1 course-analysis API call on the server.'
            : 'Mock mode is active: course analysis uses deterministic server logic with zero live AI calls.'}
        </p>

        {proxyHealth && !proxyHealth.available && (
          <div className="outline-limitations" role="note">
            <strong>Backend status notice</strong>
            <p className="fallback-copy">{proxyHealth.reason}</p>
          </div>
        )}

        <div
          className={`dropzone${isDragOver ? ' drag-over' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <h3>Drag and drop your course notes here</h3>
          <p>Only <code>.txt</code> and <code>.md</code> files are supported (PDF/DOCX are not accepted).</p>
          <div className="course-upload-controls" style={{ justifyContent: 'center' }}>
            <label className="file-input-label" htmlFor="course-file-input">
              Choose .txt or .md file
            </label>
            <input
              ref={inputRef}
              id="course-file-input"
              className="file-input-control"
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              onChange={handleChange}
              disabled={isReading || isAnalyzing}
            />
            <button
              type="button"
              className="secondary-button"
              onClick={() => inputRef.current?.click()}
              disabled={isReading || isAnalyzing}
            >
              Browse files
            </button>
            {document && (
              <>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => inputRef.current?.click()}
                  disabled={isAnalyzing}
                >
                  Replace
                </button>
                <button type="button" className="secondary-button" onClick={handleClear} disabled={isAnalyzing}>
                  Remove
                </button>
              </>
            )}
          </div>
        </div>

        {(isReading || isAnalyzing) && (
          <p className="upload-status" role="status">
            {isReading
              ? 'Extracting text locally…'
              : isLiveMode
                ? 'Analyzing course structure with live Gemini…'
                : 'Analyzing course structure via backend…'}
          </p>
        )}

        {error && (
          <div className="upload-error" role="alert">
            <strong>Unable to load file</strong>
            <p>{error.message}</p>
          </div>
        )}

        {analysisError && (
          <div className="upload-error" role="alert">
            <strong>Course analysis failed</strong>
            <p>{analysisError}</p>
            {document && (
              <div className="error-retry-row">
                <button
                  type="button"
                  className="secondary-button compact-btn"
                  onClick={onRetryAnalysis}
                  disabled={isAnalyzing}
                >
                  Retry course analysis
                </button>
              </div>
            )}
          </div>
        )}

        {document && (
          <div className="extracted-course-box">
            <div className="extracted-meta" role="status">
              <strong>{document.fileName}</strong>
              <span>
                {formatFileSize(document.sizeBytes)} · {document.lineCount} lines · {document.wordCount} words · {document.characterCount} chars
              </span>
            </div>
            <pre
              className="extracted-text-preview"
              tabIndex={0}
              aria-label={`Extracted text from ${document.fileName}`}
            >
              {document.text}
            </pre>
          </div>
        )}
      </div>
    </section>
  )
}
