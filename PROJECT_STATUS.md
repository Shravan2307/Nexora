# Project status

Project: Nexora

## Current state

Nexora includes the original Stack vs Queue diagnostic learning loop and the Course-to-Mastery workflow: upload, source-preserving analysis, editable outline approval, topic-aware retrieval, grounded lessons, backend-authoritative checks, knowledge profiles, recommendations, persistence, and course reporting.

The previous implementation pass also hardened backend boundaries. Study plans must belong to the current uploaded course; topic identifiers are validated; lessons and evaluations require an approved plan topic; diagnostic start and submission require an approved plan; and clearing a course asks for confirmation before deleting its associated session data.

The app remains zero-new-dependency. The original Stack vs Queue progress uses `Nexora.progress.v1` in browser local storage. Course sessions use the file-backed JSON store configured by `COURSE_STORE_PATH`, keyed by the browser session identifier `Nexora.course.session.v1`.

## Completed implementation areas

- Phases 0–5 — complete.
- Course-to-Mastery Milestones 1–4 — complete in code.
- Deterministic upload validation and source-line-preserving extraction — complete.
- Deterministic and Gemini-backed course analysis with structured response and citation validation — implemented; live provider execution awaits manual validation.
- Editable learner-approved study plans — complete.
- Topic-aware chunking, lexical fallback, optional Gemini embeddings, persisted vector index, stale-index checks, and scoped retrieval — implemented in `server/rag/` and `server/aiProxy.mjs`.
- Grounded topic lessons, structured foundational/applied questions, cached valid packages, and backend-authoritative evaluation — implemented.
- Knowledge profile, personalized path, adaptive persistence records, and course report — implemented; the main UI emphasizes the integrated diagnostic and topic-check journey rather than a separate adaptive-history dashboard.
- Home entry points and course resume overview — implemented in the existing shell: the home view clearly separates the built-in Stack vs Queue diagnostic from course upload, and a persisted-course dashboard summarizes plan approval, diagnostic coverage, topic status, and the next action.
- Portable demo and audit documentation — complete.

## Closure-pass files

Created or maintained:

- `DEMO_GUIDE.md`
- `IMPLEMENTATION_AUDIT.md`

The prior code hardening changes remain in:

- `server/aiProxy.mjs`
- `server/courseStore.mjs`
- `src/App.tsx`

The source-of-truth documents were aligned during this closure pass:

- `ARCHITECTURE.md`
- `PROJECT_STATUS.md`
- `NEXT_STEPS.md`
- `TODO.md`

## Validation boundary

Earlier checkpoint validation reported passing automated tests, a production build, and mock-mode browser QA. Those results predate the most recent implementation changes. During this closure pass, no tests, TypeScript checks, production builds, browser QA, deployment, or live Gemini calls were performed.

Live Gemini analysis, embeddings, and lesson generation require a server-only `GEMINI_API_KEY` and manual local verification. Mock mode remains deterministic and does not silently replace a failed live response.

## Intentional limitations and future production work

- Only UTF-8 `.txt` and `.md` uploads up to 250 KB are supported. PDF, DOCX, and PPTX are not claimed.
- Browser session IDs are not authentication. Multi-user authorization, account identity, and cross-device sync remain future production work.
- The JSON store is appropriate for the local/demo architecture; PostgreSQL or another service is not required for this milestone.
- Adaptive records are persisted through backend endpoints, but a dedicated full adaptive-history dashboard is future UI work.
- Educator tools, analytics, payments, and production deployment remain out of scope.

Stack vs Queue functionality and the Course-to-Mastery workflow were preserved.
