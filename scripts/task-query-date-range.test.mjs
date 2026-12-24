import assert from "node:assert/strict"
import { test } from "node:test"
import { normalizeQueryDateRange, taskOverlapsQueryDateRange } from "../lib/task-query-date-range.ts"

const dates = (startDate, endDate) => ({ startDate, endDate })
const week = (start, end, year = 2026) => normalizeQueryDateRange(dates(start, end), year)
const newYear = week("2026-12-28", "2027-01-03")

test("ICT task spanning New Year is returned for all five overlapping weeks only", () => {
  const task = dates("2026-12-29", "2027-01-29")
  for (const range of [
    newYear,
    week("2027-01-04", "2027-01-10"),
    week("2027-01-11", "2027-01-17"),
    week("2027-01-18", "2027-01-24"),
    week("2027-01-25", "2027-01-31"),
  ]) {
    assert.ok(task.endDate >= range.endDateLowerBound)
    assert.equal(taskOverlapsQueryDateRange(task, range), true)
  }
  assert.equal(taskOverlapsQueryDateRange(task, week("2026-12-21", "2026-12-27")), false)
  assert.equal(taskOverlapsQueryDateRange(task, week("2027-02-01", "2027-02-07")), false)
})

test("both week boundaries are inclusive and same dates in other years are excluded", () => {
  assert.equal(taskOverlapsQueryDateRange(dates("2026-12-15", "2026-12-28"), newYear), true)
  assert.equal(taskOverlapsQueryDateRange(dates("2027-01-03", "2027-01-15"), newYear), true)
  assert.equal(taskOverlapsQueryDateRange(dates("2026-01-01", "2026-01-03"), newYear), false)
  assert.equal(taskOverlapsQueryDateRange(dates("2027-12-28", "2027-12-31"), newYear), false)
})

test("legacy month/day tasks use the current year, including January after rollover", () => {
  const january = dates("01월 01일", "01월 02일")
  const afterRollover = week("2026-12-28", "2027-01-03", 2027)
  assert.equal(newYear.endDateLowerBound, "12월 28일")
  assert.equal(taskOverlapsQueryDateRange(dates("12월 28일", "12월 30일"), newYear), true)
  assert.equal(taskOverlapsQueryDateRange(january, newYear), false)
  assert.ok(january.endDate >= afterRollover.endDateLowerBound)
  assert.equal(taskOverlapsQueryDateRange(january, afterRollover), true)
})

test("month-only filters still wrap, and missing or malformed dates are handled", () => {
  const range = week("12월 01일", "01월 31일")
  assert.equal(taskOverlapsQueryDateRange(dates("2027-01-15", "2027-01-16"), range), true)
  assert.equal(taskOverlapsQueryDateRange(dates("03월 01일", "03월 02일"), range), false)
  assert.equal(taskOverlapsQueryDateRange({ endDate: "2027년 1월 2일" }, newYear), true)
  assert.equal(taskOverlapsQueryDateRange({ startDate: "invalid" }, newYear), false)
  assert.equal(taskOverlapsQueryDateRange({}, undefined), true)
})
