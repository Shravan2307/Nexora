# Nexora architecture

## Scope

Phase 0 defines a locally runnable MVP for the ConstructEd 2026 hackathon. The first content set covers a small number of Data Structures and Algorithms concepts. The first demonstrable learning loop should use one concept end to end before additional concepts are added.

The MVP must distinguish three things:

- deterministic diagnosis implemented in application code;
- authored educational content and rules;
- optional AI functionality, which is out of scope for the initial implementation.

## 1. Frontend and backend architecture

Use a single Vite React TypeScript application. This is the simplest architecture that supports a usable interactive demo without a paid service, hosted backend, or API key.

The application is organized into four layers:

1. **Presentation:** React pages and components for concept selection, diagnostic questions, diagnosis, intervention, mastery check, and progress report.
2. **Application state:** a small typed session store using React state and context. It holds the current attempt, answers, diagnosis, intervention status, mastery result, and report data.
3. **Domain logic:** pure TypeScript functions for validation, scoring, misconception classification, prerequisite mapping, intervention selection, mastery evaluation, and report generation.
4. **Content and persistence:** versioned JSON or TypeScript data for concepts, questions, misconception rules, interventions, and local progress records.

There is no backend server in the first implementation. A backend can be introduced later when accounts, educator dashboards, multi-device progress, or server-side AI calls become necessary. The domain logic should remain independent of the UI so it can later be moved behind an API without changing the learning flow.

Recommended initial stack:

- React and TypeScript
- Vite
- Tailwind CSS or a small CSS module layer
- Vitest and React Testing Library
- ESLint and the project formatter selected by the scaffold
- Browser `localStorage` for progress persistence

Do not add authentication, a hosted database, analytics, payments, or an AI provider in the MVP.

## 2. Storage approach

Use `localStorage` with a versioned storage key such as `Nexora.progress.v1`.

Persist only the data needed to restore a learner's report:

```text
ProgressStore
  version: number
  attempts: AttemptRecord[]

AttemptRecord
  id: string
  conceptId: string
  startedAt: string
  completedAt?: string
  diagnosisId?: string
  masteryStatus: "passed" | "needs_practice" | "in_progress"
  misconceptionIds: string[]
  prerequisiteIds: string[]
  questionResults: QuestionResult[]
```

The storage adapter must handle missing, malformed, or older data by returning an empty store rather than crashing the application. A `clearProgress()` function is required for demo reset and tests. No sensitive personal data should be collected.

## 3. Diagnostic engine design

The diagnostic engine is a pure function. It receives a concept definition and a completed diagnostic attempt, then returns a typed result.

```text
 diagnose(concept, responses) -> DiagnosticResult
```

Each diagnostic question contains:

- a prompt;
- the expected concept or invariant;
- answer options when useful;
- a reasoning prompt;
- a set of observable response signals;
- the misconception rules that can be triggered;
- an explanation of the correct reasoning.

The engine uses weighted evidence rather than a single answer check:

1. score the selected answer;
2. inspect reasoning tags or structured reasoning choices;
3. compare the response with misconception rules;
4. aggregate evidence across questions;
5. select the highest-confidence misconception when evidence passes its threshold;
6. attach prerequisite concepts when the rule declares them;
7. return an `insufficient_evidence` result when no diagnosis meets the threshold.

The first implementation may use structured reasoning options instead of unrestricted natural-language analysis. A free-text reasoning field can be captured for the learner report, but it must not be falsely presented as AI-analyzed. This keeps diagnosis deterministic and testable.

## 4. Misconception detection approach

Represent misconceptions as authored rules in content data. Each rule has:

```text
MisconceptionRule
  id: string
  label: string
  description: string
  prerequisiteIds: string[]
  evidence: EvidenceCondition[]
  interventionId: string
  threshold: number
```

An evidence condition can match a selected option, a reasoning tag, or a combination of both. Each match contributes a documented weight. The engine records evidence so the report can explain why a diagnosis was made.

Example DSA misconception rules:

- `stack-is-fifo`: the learner treats a stack as first-in-first-out instead of last-in-first-out.
- `queue-is-lifo`: the learner treats a queue as last-in-first-out instead of first-in-first-out.
- `top-is-oldest`: the learner assumes the top of a stack is the oldest inserted item.
- `operation-order-ignored`: the learner predicts a final structure without applying operations in sequence.

A diagnosis must include a confidence level, matched evidence, misconception description, and prerequisite concepts. The UI should say “likely misconception” when the evidence is incomplete and should not claim certainty from one weak signal.

## 5. Sample educational content structure

Keep content separate from UI components. The initial content model should support adding concepts without changing engine code.

```text
ContentCatalog
  concepts: Concept[]
  questions: Question[]
  misconceptions: MisconceptionRule[]
  interventions: Intervention[]

Concept
  id: string
  subject: string
  title: string
  summary: string
  prerequisiteIds: string[]
  diagnosticQuestionIds: string[]
  masteryQuestionIds: string[]

Question
  id: string
  conceptId: string
  phase: "diagnostic" | "mastery"
  prompt: string
  options: Option[]
  reasoningOptions: ReasoningOption[]
  correctOptionId: string
  explanation: string
  misconceptionSignals: Signal[]

Intervention
  id: string
  title: string
  explanationBlocks: ExplanationBlock[]
  guidedExercises: Exercise[]
  successCriteria: string[]
```

The first content pack should include:

- stack versus queue behavior;
- LIFO and FIFO prerequisite concepts;
- at least three diagnostic questions with reasoning choices;
- at least two unseen mastery questions;
- at least three misconception rules;
- one targeted intervention per initial misconception;
- one insufficient-evidence path.

Content should be authored as readable fixtures, not generated at runtime.

## 6. Testing strategy

Use unit tests for all pure domain functions:

- answer validation and question scoring;
- each misconception rule with positive and negative examples;
- evidence weighting and confidence thresholds;
- prerequisite mapping;
- intervention selection;
- mastery scoring;
- report generation;
- storage serialization, malformed data recovery, and clear/reset behavior.

Use component tests for the main flow:

1. select the sample concept;
2. complete diagnostic questions;
3. view a diagnosis and intervention;
4. complete the unseen mastery question;
5. view the report;
6. reload and confirm progress remains available.

The acceptance suite should include at least one happy path, one known misconception path, one insufficient-evidence path, and one failed mastery path. Tests must run without network access or API keys.

## 7. Next-phase implementation tasks

Phase 1 should implement the smallest vertical slice:

1. Scaffold the Vite React TypeScript application and install only required dependencies.
2. Add the project scripts for development, build, lint, and tests.
3. Create typed domain models and the initial content catalog.
4. Implement the application shell and routes or view states for concept selection, diagnostic assessment, and a placeholder report.
5. Implement local session state and the versioned `localStorage` adapter.
6. Add the first stack-versus-queue question set and render structured reasoning choices.
7. Add baseline tests for content loading, question state transitions, and storage recovery.
8. Verify the app starts locally, builds successfully, and runs the test suite.

Phase 1 must not implement optional AI integration, authentication, educator tools, additional subjects, payments, analytics, or a hosted backend.

## Phase 0 acceptance criteria

Phase 0 is complete when:

- the architecture selects one local-first implementation path;
- the frontend, domain, and persistence boundaries are defined;
- the storage schema and failure behavior are defined;
- deterministic diagnosis and misconception evidence are defined;
- sample content entities and the first content pack are specified;
- the testing strategy covers the end-to-end learning loop;
- Phase 1 tasks are ordered and bounded;
- `README.md`, `PROJECT_STATUS.md`, and `NEXT_STEPS.md` are present;
- the checkpoint ZIP exists and its contents are verified;
- no application feature code has been implemented in Phase 0.


## Current implementation note — Phase 5 mastery check

The initial mastery loop uses two authored items with IDs separate from the diagnostic set. The application unlocks the check only when the current attempt's targeted intervention is completed correctly. A pure domain evaluator requires at least two complete answer-and-reasoning responses; both must be correct to return `passed`. A complete check with an error returns `needs_practice`; missing or insufficient item evidence returns `insufficient_evidence`. The UI keeps the learner on the check until every response is complete, while the evaluator remains conservative for malformed or partial evidence.

The outcome and the mastery `QuestionResult[]` are stored as an optional `masteryResult` on the existing `AttemptRecord`. The `Nexora.progress.v1` key and version remain unchanged so older attempts without this field continue to load. Mastery does not modify the diagnostic result or the Phase 4 prerequisite graph inputs. The report presents the two outcomes separately and retains an explicit uncertainty note when the earlier diagnosis was not diagnosed.

## Current implementation superseding the original MVP boundary

The earlier sections describe the original local-only MVP decision. The current repository extends that MVP with an optional Node backend for the Course-to-Mastery workflow while preserving the deterministic Stack vs Queue loop and its browser-local storage.

The current flow is:

```text
browser upload
  -> server-side course session and deterministic/Gemini outline analysis
  -> learner edits and approves the outline
  -> topic-aware lexical or hybrid RAG retrieval
  -> optional Gemini grounded lesson generation
  -> server validation of citations and question structure
  -> backend-authoritative answer/reasoning evaluation
  -> file-backed topic progress, knowledge profile, recommendations, and report
```

The backend implementation is in `server/aiProxy.mjs` and `server/courseAnalysisServer.mjs`. Session persistence is in `server/courseStore.mjs`. RAG chunking, embeddings, vector-index persistence, and retrieval are in `server/rag/`. Shared citation and question validation are in `shared/`. The browser API boundary is `src/api/topicStudyClient.ts`, and the course presentation is in `src/components/`.

Gemini is optional and configured only on the server through `.env.local`; secrets are never prefixed with `VITE_`. Mock mode is deterministic and source-grounded. The backend does not silently substitute mock content after a live-provider failure. Course sessions are isolated by a browser-generated session identifier, but this is not authentication or production multi-user authorization.

The uploader intentionally supports only UTF-8 `.txt` and `.md` files up to 250 KB. PDF, DOCX, and PPTX support is deferred because accurate original-source line preservation is not implemented for those formats.
