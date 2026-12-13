/**
 * Single source of truth for the maximum number of topics in a study plan.
 * The deterministic analyzer, the live Gemini validator, the outline editor,
 * and the save/approve API all enforce this one limit. The frontend mirror
 * lives in `src/domain/courseAnalysis.ts` (MAX_STUDY_PLAN_TOPICS); a test
 * asserts the two values stay equal.
 */
export const MAX_STUDY_PLAN_TOPICS = 15
