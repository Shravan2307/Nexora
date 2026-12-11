export function analyzeCourseTextDeterministic(input: {
  fileName: string
  text: string
  analyzedAt?: string
}): Record<string, unknown>

export const COURSE_ANALYSIS_RESPONSE_SCHEMA: Record<string, unknown>

export function validateGeminiCourseAnalysis(
  raw: unknown,
  text: string,
  fileName: string,
  model: string,
): { ok: true; analysis: Record<string, unknown> } | { ok: false; message: string }

export function callGeminiCourseAnalysis(
  input: { fileName: string; text: string },
  config: Record<string, unknown>,
): Promise<
  | { ok: true; analysis: Record<string, unknown>; usage?: Record<string, unknown> }
  | { ok: false; statusCode: number; error: string; message: string }
>
