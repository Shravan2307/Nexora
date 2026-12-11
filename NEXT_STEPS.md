# Next steps and roadmap closure

## Current boundary

The planned local/demo implementation is complete in code. This includes Phases 0–5, Course-to-Mastery Milestones 1–4, backend persistence, topic-aware RAG, optional Gemini integration, course diagnostics, knowledge profiles, recommendations, and the original Stack vs Queue experience.

The final completion matrix is in `IMPLEMENTATION_AUDIT.md`. `DEMO_GUIDE.md` contains the five-topic demonstration flow and the honest mock/live provider notes.

## Manual validation still required

The remaining validation task is local and user-controlled. Copy `.env.example` to `.env.local`, keep `AI_PROVIDER=mock` for an offline run, or set `AI_PROVIDER=gemini` with a server-only `GEMINI_API_KEY` for live verification. Start `npm run dev:api` and `npm run dev` in separate terminals. Upload a small UTF-8 `.txt` or `.md` course, review and approve the outline, complete the diagnostic, generate one topic lesson, complete both checks, refresh the browser, and verify that the course session is restored.

Live Gemini validation should confirm course analysis, embeddings, grounded lesson generation, citation validation, provider-error messaging, and cache reuse. It must be performed with the user’s own key and is not claimed as completed by this repository.

## Intentionally deferred production work

Authentication, multi-user authorization, cross-device synchronization, educator dashboards, analytics, payments, external database migration, deployment, and a dedicated adaptive-history dashboard remain future work. PDF, DOCX, and PPTX support remains intentionally deferred because the current uploader does not implement reliable source-line-preserving extraction for those formats.

## Validation constraint for this closure pass

No tests, TypeScript checks, production builds, browser QA, deployment, or live Gemini calls were performed during the final roadmap-closure implementation pass. Earlier checkpoint results remain historical evidence only and should not be treated as validation of the latest edits.
