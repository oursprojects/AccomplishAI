import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getNonWorkingWeekMondays,
  inferNextWeekRange,
  normalizeCalendarDays,
  resolveWeekNumber,
  updateCalendarDay,
} from "../src/lib/internship-calendar";

const start = "2026-11-16";

test("a single holiday and a workday event leave the report week active", () => {
  const days = normalizeCalendarDays([
    { date: "2026-11-18", kind: "holiday", label: "Office closure" },
    { date: "2026-11-19", kind: "event", label: "Orientation" },
  ]);
  const holidayMondays = getNonWorkingWeekMondays([], days);
  assert.deepEqual(holidayMondays, []);
  assert.equal(resolveWeekNumber(start, "November 23, 2026", holidayMondays), 2);
  assert.equal(inferNextWeekRange({ startIso: start, existingReports: [], holidayMondays })?.mondayIso, start);
});

test("a full set of weekday holidays and legacy breaks both skip a report week", () => {
  const days = normalizeCalendarDays([16, 17, 18, 19, 20].map((date) => ({
    date: `2026-11-${date}`,
    kind: "holiday",
  })));
  assert.deepEqual(getNonWorkingWeekMondays(["2026-11-23"], days), [start, "2026-11-23"]);
  const edited = updateCalendarDay(days, "2026-11-18", { date: "2026-11-18", kind: "event", label: "Training" });
  assert.deepEqual(getNonWorkingWeekMondays(["2026-11-23"], edited), ["2026-11-23"]);
});

test("date edits preserve adjacent dates and reject impossible dates", () => {
  const days = normalizeCalendarDays([
    { date: "2026-11-31", kind: "holiday" },
    { date: "2026-12-01", kind: "event", label: "  Training  " },
    { date: "2026-12-02", kind: "holiday" },
  ]);
  assert.deepEqual(updateCalendarDay(days, "2026-12-02", null), [
    { date: "2026-12-01", kind: "event", label: "Training" },
  ]);
});
