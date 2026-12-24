type DateRange = { startDate: string; endDate: string }

function dateParts(value: unknown) {
  if (typeof value !== "string") return undefined
  const match = value.trim().match(/^(?:(\d{4})\s*(?:[-/.]|년)\s*)?(\d{1,2})\s*(?:[-/.]|월)\s*(\d{1,2})(?:\s*[일.])?$/)
  if (!match) return undefined
  return { year: Number(match[1]) || 0, month: Number(match[2]), day: Number(match[3]) }
}

type DateParts = NonNullable<ReturnType<typeof dateParts>>

function ordinal(date: DateParts, defaultYear?: number) {
  const year = defaultYear === undefined ? 0 : date.year || defaultYear
  return year * 10000 + date.month * 100 + date.day
}

export function normalizeQueryDateRange(range?: DateRange, currentYear = new Date().getFullYear()) {
  const start = dateParts(range?.startDate)
  const end = dateParts(range?.endDate)
  if (!start || !end) return undefined

  // Weekly queries include years. Month-only callers keep their recurring calendar window.
  const defaultYear = start.year && end.year ? currentYear : undefined
  // Firestore compares strings. Keep the lower bound compatible with both "MM월 dd일"
  // and ISO dates, then apply the precise interval check to the returned documents.
  const includeJanuary = start.year < currentYear && end.year >= currentYear
  const endDateLowerBound = includeJanuary
    ? "01월 01일"
    : `${String(start.month).padStart(2, "0")}월 ${String(start.day).padStart(2, "0")}일`
  return { start: ordinal(start, defaultYear), end: ordinal(end, defaultYear), defaultYear, endDateLowerBound }
}

export function taskOverlapsQueryDateRange(
  task: Record<string, unknown>,
  range: ReturnType<typeof normalizeQueryDateRange>,
) {
  if (!range) return true
  const start = dateParts(task.startDate || task.endDate)
  const end = dateParts(task.endDate || task.startDate)
  if (!start || !end) return false
  const from = ordinal(start, range.defaultYear)
  const to = ordinal(end, range.defaultYear)
  if (range.start > range.end) return from <= range.end || to >= range.start
  return from <= range.end && to >= range.start
}
