# Nexora ToDo

## Phase 1 — local assessment shell

- [x] Local install, dev server, production build, and offline-capable tests.
- [x] Concept selection, diagnostic navigation, structured answers, and versioned local progress storage.
- [x] Malformed or absent storage recovery.

## Phase 2 — deterministic diagnosis

- [x] Weighted diagnosis with evidence details and supported misconception rules.
- [x] Diagnosed, ambiguous, and insufficient-evidence outcomes.

## Phase 3 — personalized learning interventions

- [x] Authored explanations and examples selected by diagnosed misconception.
- [x] Lightweight stack, queue, and tracing visuals.
- [x] Interactive exercises with feedback, retries, and persisted results.
- [x] Neutral clarification path for uncertain diagnoses.

## Phase 4 — prerequisite concept graph

- [x] Existing LIFO, FIFO, and operation-tracing prerequisite IDs are represented.
- [x] Relationships connect each prerequisite to the existing Stack vs. Queue concept.
- [x] Supported misconception diagnoses map to authored prerequisite focus nodes.
- [x] Uncertain diagnoses display relationships without unsupported focus claims.
- [x] Responsive graph appears in the learning report.
- [x] Unit tests and production build pass in the earlier checkpoint validation.

## Phase 5 — unseen mastery check

- [x] Two unseen structured-reasoning questions follow successful intervention completion.
- [x] Conservative evaluator distinguishes passed, needs-practice, and insufficient-evidence outcomes.
- [x] Mastery responses and outcomes persist on existing attempts without changing storage version 1.
- [x] Report surfaces mastery while preserving diagnosis and prerequisite graph semantics.
- [x] Tests cover pass, non-mastery, insufficient evidence, eligibility, unseen IDs, and persistence compatibility in the earlier checkpoint validation.

## Course-to-Mastery closure

- [x] Course upload, source-preserving extraction, and explicit unsupported-format messaging.
- [x] Editable outline approval gate and backend session persistence.
- [x] Topic-aware RAG with lexical fallback, optional embeddings, stale-index checks, and citation validation.
- [x] Backend-authoritative diagnostic and lesson-check evaluation.
- [x] Knowledge profile, recommendations, course progress report, and adaptive persistence endpoints.
- [x] Backend approval/topic boundary hardening and destructive course-reset confirmation.
- [x] README, architecture notes, project status, next steps, demo guide, and completion matrix aligned.

## Manual validation and future production work

- [ ] User-run live Gemini verification with a server-only `GEMINI_API_KEY`.
- [ ] Authentication, multi-user authorization, and cross-device synchronization.
- [ ] PDF, DOCX, or PPTX extraction with reliable source citations.
- [ ] Dedicated adaptive-history dashboard and educator-facing tools.
