# Nexora

Nexora is a local-first educational diagnostic platform for identifying conceptual misunderstandings in Data Structures and Algorithms.

Its learning loop is:

> Student reasoning â†’ misconception diagnosis â†’ targeted intervention â†’ prerequisite review â†’ unseen mastery check â†’ learning report

## Problem statement

Students upload course material but have no way to turn that material into a structured, personalized learning path that diagnoses what they know, finds what they don't, and guides them through grounded, source-cited lessons with verified understanding checks.

## Solution

Nexora lets a student upload their own course notes (`.txt` or `.md`), analyzes and extracts topics, builds an approvable learning plan, runs a diagnostic assessment, generates source-grounded AI lessons with citations, classifies learning gaps, creates targeted interventions, and tracks improvement â€” all persisted in a file-backed session store, with mock mode available offline.

## Current state

Phases 0â€“5 and the Course-to-Mastery milestones are implemented. The app includes structured diagnostic assessment, deterministic misconception rules, targeted authored interventions, interactive exercises, persisted local progress, a prerequisite concept graph, course upload and outline approval, topic-aware RAG, backend-authoritative topic checks, a knowledge profile, personalized recommendations, and an unseen post-intervention mastery check.

The current concept is Stack vs. Queue behavior. Its graph connects the existing LIFO, FIFO, and operation-tracing prerequisite identifiers. A supported diagnosed misconception can highlight a likely practice focus. Uncertain diagnoses show the relationships without flagging a prerequisite.

For the course workflow, the backend stores the uploaded course, approved plan, validated lesson cache, diagnostic profile, adaptive records, and report in a file-backed JSON session store. The browser holds a non-sensitive session ID. The original Stack vs. Queue progress remains in browser local storage.

Read these files before continuing:

- `ARCHITECTURE.md` â€” system design and content model.
- `PROJECT_STATUS.md` â€” completed work, verification results, and checkpoint.
- `NEXT_STEPS.md` â€” implementation map and next-session handoff.
- `TODO.md` â€” current outcome checklist.
- `DEMO_GUIDE.md` â€” five-topic course demonstration flow and honest live/mock notes.
- `IMPLEMENTATION_AUDIT.md` â€” completion matrix, limitations, and final implementation-pass changes.

## Features

- **Course upload:** UTF-8 `.txt` and `.md` files up to 250 KB, with BOM stripping, line-ending normalization, empty/invalid-file handling, and source line preservation.
- **Course analysis:** Deterministic topic extraction with original line ranges, key terms, subtopics, and inferred (advisory) topic relationships.
- **Learning plan:** Editable topic outline requiring student approval before diagnostics and lessons are available.
- **Diagnostic:** Foundational and applied questions per topic, backend-authoritative grading, baseline persistence, immutable baseline, duplicate-submission handling.
- **RAG engine:** Topic-aware chunking, Gemini embeddings (`gemini-embedding-001`), vector index persistence, hybrid semantic + lexical retrieval, topic isolation, citation validation, grounded quotes, lexical fallback on embedding failure.
- **AI lesson generation:** Seven-section lessons (introduction, concept explanation, terminology, practical example, source references, foundational question, applied question) with grounded citations and validated question schema.
- **Adaptive learning:** Gap classification (foundational/application/reasoning), targeted interventions with stable IDs, duplicate pending prevention, practice attempts, difficulty progression, improvement tracking, baseline preservation.
- **Persistence:** File-backed JSON session store; session creation, restoration, isolation, malformed-JSON recovery, selective reset.
- **API & security:** Backend-authoritative validation and grading, correct HTTP status codes, no credential leakage, no silent mock fallback, request accounting, session isolation. No authentication or production multi-user security.
- **Original demo:** Stack vs. Queue local diagnostic preserved and functional.

## Run locally

```bash
npm install
npm run dev:api # terminal 1
npm run dev     # terminal 2
```

The frontend uses `http://localhost:5173` and the backend uses `http://127.0.0.1:8787`. Copy `.env.example` to `.env.local` for local server configuration. Mock mode is the default and requires no API key. For live Gemini mode, set `AI_PROVIDER=gemini` and a server-only `GEMINI_API_KEY`; never use a `VITE_` prefix for secrets.

The course uploader currently supports UTF-8 `.txt` and `.md` files up to 250 KB. PDF, DOCX, and PPTX are intentionally unsupported because their extraction and source-line preservation are not implemented. Live Gemini behavior requires separate local verification with a user-provided key; the repository does not claim that live calls were run during the implementation pass.

For the original local diagnostic, `npm run dev` is sufficient. The application does not require authentication or an external database.

To start a demo with a fresh local state, open **My report**, choose **Clear local progress**, then return to learning. Progress is stored in this browser only.

## Production Deployment

Nexora is deployed as two independent services:

- **Backend (Node.js):** Render web service with a persistent disk at `/var/data`
- **Frontend (React + Vite):** Vercel with SPA routing

See `DEPLOYMENT.md` for exact dashboard configuration and deployment steps.

### Environment variables

**Backend (Render):**

| Variable | Purpose | Example |
|----------|---------|---------|
| `NODE_ENV` | Production flag | `production` |
| `PORT` | Render-provided port | `10000` |
| `DATA_DIR` | Persistent storage mount | `/var/data` |
| `COURSE_STORE_PATH` | Session store file path | `/var/data/courseStore.json` |
| `AI_PROVIDER` | `mock` (default) or `gemini` | `mock` |
| `AI_SESSION_LIMIT` | Per-session request cap | `10` |
| `AI_GLOBAL_LIMIT` | Global request cap | `30` |
| `GEMINI_MODEL` | Gemini generation model | `gemini-3.5-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | Gemini embedding model | `gemini-embedding-001` |
| `GEMINI_API_KEY` | Server-only, set in Render dashboard | (never in repo) |
| `ALLOWED_ORIGINS` | Comma-separated allowed CORS origins | `https://app.vercel.app` |

**Frontend (Vercel):**

| Variable | Purpose | Example |
|----------|---------|---------|
| `VITE_API_BASE_URL` | Deployed Render backend URL | `https://nexora-api.onrender.com` |

Never prefix secrets with `VITE_`. `GEMINI_API_KEY` is server-only and must never be exposed to the browser.

### Health endpoint

`GET /api/health` returns the backend status, provider mode (`mock` or `live`), remaining session calls, and RAG diagnostics. Use this for Render health checks.

### Mock vs live mode

- **Mock mode** (`AI_PROVIDER=mock`, default): Deterministic grounded lessons, no API key required, safe for demos.
- **Live Gemini mode** (`AI_PROVIDER=gemini` + `GEMINI_API_KEY`): Real Gemini calls with citation validation and grounded-quote enforcement.

### Security notes

- Authentication is not implemented; session isolation is by `x-session-id` header only.
- No production-grade multi-user security.
- All data persists to a file-backed JSON store under `DATA_DIR` (`/var/data` on Render).
- Render free tier uses an ephemeral filesystem; course data will not survive redeploys. A paid service with a persistent disk is required for durable storage.
