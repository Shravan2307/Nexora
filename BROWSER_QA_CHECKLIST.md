# Nexora â€” Human Browser QA Checklist

This checklist covers manual browser verification steps that automation could not run (no Playwright/Cypress installed; backend port 8787 occupied by an unrelated process). Run these against a locally started backend (`npm run dev:api`) and frontend (`npm run dev`) in **mock mode** (no `GEMINI_API_KEY`, `AI_PROVIDER=mock`).

**Prerequisites:** Backend on `http://127.0.0.1:8787` (or the port set via `AI_PROXY_PORT`), frontend on `http://localhost:5173` (or the port set via `API_PROXY_TARGET`). Mock mode is the default; no API key needed.

Use a five-topic `.txt` or `.md` course file containing: Arrays, Linked Lists, Stacks, Queues, Trees.

---

## 1. Startup

| # | Step | Expected result |
|---|------|-------------|
| 1.1 | Run `npm run dev:api` (terminal 1) | Backend logs: `Nexora backend listening on http://127.0.0.1:8787 [mock mode (no live API key used)]` |
| 1.2 | Run `npm run dev` (terminal 2) | Vite starts, frontend available on `http://localhost:5173` |
| 1.3 | Open frontend in browser | Home page loads, no blank screen, no console errors |
| 1.4 | Check status badge | Shows **Mock backend (no live AI)** â€” not "Live Gemini" |

## 2. Course upload

| # | Step | Expected result |
|---|------|-------------|
| 2.1 | Click **Upload course notes** | Upload area appears |
| 2.2 | Upload a valid `.txt` five-topic course | File accepted, text extracted, preview shown |
| 2.3 | Upload a valid `.md` five-topic course | File accepted, markdown headings parsed |
| 2.4 | Upload a `.pdf` (unsupported) | Rejected with clear message (`.txt`/`.md` only) |
| 2.5 | Upload an empty `.txt` | Rejected with "empty file" error |
| 2.6 | Upload a file over 250 KB | Rejected with size-limit error |
| 2.7 | View uploaded content preview | Text shown with original line numbers preserved |
| 2.8 | Clear uploaded content | Content removed, returns to empty state |

## 3. Course analysis

| # | Step | Expected result |
|---|------|-------------|
| 3.1 | Trigger analysis | Five topics extracted (Arrays, Linked Lists, Stacks, Queues, Trees) |
| 3.2 | Check topic titles | Match source headings |
| 3.3 | Check line ranges | Original source line numbers preserved (not reset to L1) |
| 3.4 | Check topic descriptions | Present for each topic |
| 3.5 | Mode/badge | Shows **mock** / **deterministic-mock**, not live Gemini |

## 4. Learning plan editing & approval

| # | Step | Expected result |
|---|------|-------------|
| 4.1 | Open learning plan outline | Five topics listed with order 1â€“5 |
| 4.2 | Rename a topic | Title updates in the list |
| 4.3 | Reorder a topic (move up/down) | Order numbers update accordingly |
| 4.4 | Add a new topic | Appears as `learner_added`, can be approved |
| 4.5 | Remove all topics | Approve button disabled / plan not approvable |
| 4.6 | Approve the plan | `approved: true`, plan persists |
| 4.7 | Reopen the plan | `approved: false`, editable again |

## 5. Diagnostic

| # | Step | Expected result |
|---|------|-------------|
| 5.1 | Start diagnostic (requires approved plan) | Diagnostic introduction shown |
| 5.2 | Answer foundational + applied question for a topic | Both answer + reasoning selected |
| 5.3 | Submit answers | Evaluation returned: `both_correct` / `answer_only` / `incorrect` |
| 5.4 | Complete all five topics | Diagnostic marked complete |
| 5.5 | Re-submit same topic (duplicate) | Baseline unchanged; totals not inflated |
| 5.6 | View knowledge profile | Shows 100% completion, strengths/weaknesses |

## 6. Personalized path

| # | Step | Expected result |
|---|------|-------------|
| 6.1 | View personalized recommendations | Topics grouped: needs revision / ready / mastered / not assessed |
| 6.2 | Select a recommended topic | Opens the exact topic (correct topic ID) |
| 6.3 | Revisit a completed topic | Accessible, lesson retrievable from cache |
| 6.4 | Check an unfinished topic | Remains accessible |
| 6.5 | Inferred relationships | Labeled as inferred/advisory, NOT enforced as prerequisites (no topic gated) |

## 7. Topic lesson

| # | Step | Expected result |
|---|------|-------------|
| 7.1 | Generate a topic lesson | Seven sections present: introduction, concept, terminology, example, source references, foundational question, applied question |
| 7.2 | Inspect citations | Source citations reference original line numbers (e.g., L3â€“L6) |
| 7.3 | Check quotes | Quotes grounded in uploaded material (not fabricated) |
| 7.4 | Check question structure | Three answer options + three reasoning options per question |
| 7.5 | Check per-option feedback | Feedback present for each option |
| 7.6 | Applied question | Uses a new scenario, not a reading-comprehension repeat |
| 7.7 | Mode badge | Shows **mock** (deterministic grounded lesson) |

## 8. Practice questions (foundational + applied)

| # | Step | Expected result |
|---|------|-------------|
| 8.1 | Select an answer + reasoning | Submission accepted |
| 8.2 | View evaluation | Backend-authoritative outcome (`both_correct`, `answer_only`, `incorrect`, `reasoning_only`) |
| 8.3 | Check feedback | Per-option and per-reasoning feedback shown |
| 8.4 | Wrong answer then correct | Mastery status transitions appropriately |

## 9. Learning gaps & interventions

| # | Step | Expected result |
|---|------|-------------|
| 9.1 | View classified gap | Gap type shown (foundational / application / reasoning / demonstrated_understanding) |
| 9.2 | Create an intervention | Intervention created with stable ID (e.g., `int_<topicId>_<type>_<ts>`) |
| 9.3 | Re-create same pending intervention | Returns the existing intervention (duplicate prevention) |
| 9.4 | Complete the intervention | Status changes to `completed` |
| 9.5 | View intervention list | Shows pending + completed interventions for the topic |

## 10. Improvement tracking

| # | Step | Expected result |
|---|------|-------------|
| 10.1 | View improvement history | Baseline vs current correctness shown per topic |
| 10.2 | Check difficulty status | Progresses with justified attempts; no one-answer jump |
| 10.3 | Baseline preserved | Original diagnostic baseline not overwritten by later practice |

## 11. Refresh & session restoration

| # | Step | Expected result |
|---|------|-------------|
| 11.1 | Refresh the browser | Session restored: course, approved plan, lesson cache, diagnostic, progress all present |
| 11.2 | Revisit a cached topic | `cacheHit: true`, no re-generation |

## 12. Course reset

| # | Step | Expected result |
|---|------|-------------|
| 12.1 | Click **Clear course session** (confirm) | Course, plan, packages, gaps, interventions, improvements cleared for this session |
| 12.2 | Verify unrelated data | Other sessions' data unaffected (store only holds current session) |

## 13. Stack vs Queue (original demo)

| # | Step | Expected result |
|---|------|-------------|
| 13.1 | Start built-in diagnostic | Original Stack vs. Queue experience loads |
| 13.2 | Complete diagnostic | Diagnosis shown, LIFO/FIFO/operation-tracing prerequisites connected |
| 13.3 | Complete intervention/mastery | Mastery check unlocks, report generated |

## 14. Layouts

| # | Step | Expected result |
|---|------|-------------|
| 14.1 | Desktop view | Layout correct, no overlapping elements |
| 14.2 | Mobile view (resize or device) | Layout adapts, navigation accessible, buttons usable |

## 15. Error states

| # | Step | Expected result |
|---|------|-------------|
| 15.1 | Stop the backend, try course analysis | Error state shown (backend unavailable), no crash |
| 15.2 | Restart the backend | Recovers, session restoration works |

## Notes

- **Do not** terminate the unrelated process occupying port 8787. Use `AI_PROXY_PORT=8788` for the backend and `API_PROXY_TARGET=http://127.0.0.1:8788` for the frontend instead.
- **Do not** present mock results as live AI results. Mock mode is clearly labeled.
- All checks above must pass in mock mode without any `GEMINI_API_KEY`.

## 16. Final integration pass (2026-12-11) — automated evidence

The following were verified programmatically (mock mode, no Gemini key configured locally).
Visual browser interaction was **not** performed in this pass — items in sections 1-15 still
require a human/browser pass before a public release claim.

| Check | Result |
|-------|--------|
| Backend `/api/health` (real HTTP server, mock) | PASS — mode/provider reported correctly |
| Full journey over HTTP: analyze (5 topics, source lines) ? approve plan ? diagnostic start ? topic-study x5 ? diagnostic submit x5 ? knowledge profile 100% ? recommendations (none gated) | PASS (16/16 scripted checks) |
| Duplicate diagnostic submission | PASS — totals unchanged (10 ? 10) |
| Adaptive gap/intervention/difficulty + duplicate-intervention prevention | PASS |
| Session isolation (second session sees no course) | PASS |
| Empty course text rejected (HTTP 400, no fabricated plan) | PASS |
| Persistence across backend restart (same `COURSE_STORE_PATH` file) | PASS — course, approved plan, packages, profile restored |
| Frontend loads; Vite `/api` proxy reaches backend | PASS (HTTP 200) |
| Hash routing (#/overview, #/demo, ...) + Back/Forward | Implemented + unit-tested (`tests/appSectionHash.test.ts`); manual browser check still required |
| In-progress diagnostic/lesson/demo state across section navigation | Preserved (panels stay mounted while hidden); manual browser check still required |
| Responsive breakpoints 1440 / 768 / 390 / 320 | Static CSS audit only in this pass; narrow-screen hardening added (summary grids stack at =600px, drawer 240px at =380px) |

### Live Gemini status

- No `GEMINI_API_KEY` is configured in this environment (`.env.local` absent), so **no live
  generation/embedding calls were made** in this pass. All results above are mock-mode.
- Before claiming live verification: set `AI_PROVIDER=gemini` and a server-only
  `GEMINI_API_KEY`, then re-run sections 2-8 and confirm lessons are labelled live (not mock)
  and citations still resolve to the uploaded source lines.
