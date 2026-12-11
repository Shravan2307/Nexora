# Nexora demo guide

## Demo course

Use a plain-text or Markdown file containing five Data Structures topics, for example:

1. Arrays and indexed access
2. Linked lists
3. Stacks and LIFO
4. Queues and FIFO
5. Trees and traversal

Include headings and a few explanatory lines under each heading so the deterministic extractor can preserve useful source line ranges. The current uploader supports UTF-8 `.txt` and `.md` files only, up to 250 KB. PDF, DOCX, and PPTX extraction are intentionally not claimed.

## Three-minute demonstration flow

1. Start the backend with `npm run dev:api` and the frontend with `npm run dev`.
2. Confirm the status badge says either **Mock backend (no live AI)** or **Live Gemini**. In mock mode, no provider calls are made.
3. Point out the two home entry points: **Start built-in diagnostic** preserves the original Stack vs. Queue experience, while **Upload course notes** starts the Course-to-Mastery workflow.
4. Upload the five-topic `.txt` or `.md` course file.
5. Review the extracted text and generated outline. Rename, reorder, or remove topics if needed, then approve the plan.
6. Start the initial knowledge check. For each topic, answer both the foundational and applied question and select a reasoning explanation.
7. Review the knowledge profile and the personalized path. The original diagnostic is a baseline and is not overwritten by later practice.
8. Open the recommended topic, generate its grounded lesson, inspect source citations, and complete both answer-and-reasoning checks.
9. Return home to show the course dashboard, its topic statuses, and the **Resume learning** action. Refresh the browser to demonstrate session persistence.

## What to emphasize

Nexora separates source-grounded teaching from deterministic evaluation. Lessons use the uploaded course and retain original line references. The backend evaluates answers and reasoning from the cached lesson package rather than trusting frontend grading. Recommendations explain whether a learner is not assessed, needs foundational practice, needs application practice, or should review reasoning.

AI-inferred topic relationships are labeled as inferred and are not presented as verified prerequisites. The outline must be approved before diagnostic and topic study flows are available.

## Mock-mode fallback

Mock mode uses deterministic outline extraction and a deterministic grounded lesson package. It is the safest demo path when no Gemini key is available and does not silently substitute mock content after a live-provider failure. If the backend is unavailable, the original Stack vs. Queue local diagnostic remains available, but course-to-mastery features require the backend.

## Honest live-AI status

Live Gemini mode requires a server-only `GEMINI_API_KEY` in `.env.local` and `AI_PROVIDER=gemini`. The server keeps the key out of the browser, applies request limits, validates structured responses, validates citations against the original upload, and caches only validated lesson packages. A live call should be demonstrated only after local verification with the user’s own key; this repository does not claim that live calls were executed during the implementation phase.

## Reset

Use **Clear course session** to remove the uploaded course, approved plan, lesson cache, diagnostic profile, adaptive records, and server-side session data for the current browser session. The action asks for confirmation because it is destructive. The separate **Clear local progress** action resets the original Stack vs. Queue diagnostic history stored in browser local storage.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| Backend won't start on port 8787 | Another process is using 8787 | Set `AI_PROXY_PORT=8788` (or another free port) and run `npm run dev:api`. Do not terminate the unrelated process. |
| Frontend can't reach the backend | Vite proxy target mismatch | Set `API_PROXY_TARGET=http://127.0.0.1:<backend-port>` and restart the frontend with `npm run dev`. |
| "Backend unavailable" / course features missing | Backend not running | Start the backend with `npm run dev:api` in a separate terminal before using course upload/learning. |
| Mock mode shown when expecting live Gemini | `AI_PROVIDER` not set to `gemini` or no key | Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY` in `.env.local`, then restart the backend. |
| "Unauthorized" / missing session | No `x-session-id` | The browser generates and sends a session ID automatically; ensure cookies/local storage are enabled. |
| Lesson generation returns 502 | Ungrounded or fabricated AI output | This is expected behavior: the backend rejects non-grounded citations and invalid question schemas. |
| Port already in use on Windows | 8787 occupied | Use `AI_PROXY_PORT=8788 npm run dev:api` and `API_PROXY_TARGET=http://127.0.0.1:8788 npm run dev`. |
