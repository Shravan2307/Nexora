export function validateTopicQuestions(
  questions: unknown,
  sourceText: string,
): { ok: true } | { ok: false; message: string; reasonCode?: string }
