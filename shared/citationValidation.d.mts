export interface LineRangeBounds {
  startLine: number
  endLine: number
}

export function normalizeCitationText(text: string): string
export function isQuoteGroundedInSource(quote: string, sourceText: string): boolean
export function parseLineRange(lineRange: string): LineRangeBounds | null
export function isValidLineRange(lineRange: string, expectedBounds?: LineRangeBounds): boolean
