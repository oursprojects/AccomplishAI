import assert from "node:assert/strict";
import { test } from "node:test";
import { reportWorkdays } from "@/lib/report-time-log";
import { calculateOjtProgress, weekTrackerCsv, isReportReady } from "@/lib/ojt-progress";

const report = (id: string, from: string, to: string, hours: string, total: string, updated_at = from) => ({
  id, updated_at, structured_data: { date_from: from, date_to: to, hours_this_week: hours, total_hours_worked: total, mon_accomplishments: "Reviewed files" },
});

test("the tracker finds overdue weeks beyond the old eight-week view and retains partial holiday weeks", () => {
  const result = calculateOjtProgress({
    startIso: "2026-09-07", todayIso: "2026-12-11", target: 486, dailyHours: 8, holidayMondays: ["2026-11-09"],
    calendarDays: [{ date: "2026-11-20", kind: "holiday", label: "Office closed" }],
    reports: [report("ready", "2026-11-23", "2026-11-27", "32", "32")],
  });
  assert.ok(result.weeks.length > 8);
  assert.equal(result.weeks.find((week) => week.mondayIso === "2026-11-09"), undefined);
  assert.equal(result.weeks.find((week) => week.mondayIso === "2026-11-16")?.status, "missing");
  assert.equal(result.weeks.find((week) => week.mondayIso === "2026-11-23")?.status, "ready");
  assert.equal(result.weeks.at(-1)?.status, "current");
  assert.equal(result.remainingHours, 454);
});

test("a finish estimate uses actual workdays and skips saved holidays and breaks", () => {
  const input = {
    startIso: "2026-12-07", todayIso: "2026-12-11", dailyHours: 8, target: 64,
    holidayMondays: ["2026-12-21"], calendarDays: [
      { date: "2026-12-14", kind: "holiday", label: "Holiday" },
      { date: "2026-12-16", kind: "event", label: "Training" },
    ] as const,
    reports: [report("one", "2026-12-07", "2026-12-11", "24", "24")],
  };
  assert.equal(calculateOjtProgress(input).finishIso, "2026-12-28");
  assert.equal(calculateOjtProgress({ ...input, dailyHours: 0 }).finishIso, null);
  assert.equal(calculateOjtProgress({ ...input, startIso: null }).finishIso, null);
});

test("duplicate and future reports do not increase completed OJT hours", () => {
  const result = calculateOjtProgress({
    startIso: "2026-12-07", todayIso: "2026-12-20", target: 40, dailyHours: 8, holidayMondays: [], calendarDays: [],
    reports: [
      report("first", "2026-12-07", "2026-12-11", "40", "40", "2026-12-11"),
      report("duplicate", "2026-12-07", "2026-12-11", "48", "48", "2026-12-09"),
      report("future", "2026-12-21", "2026-12-25", "40", "80"),
    ],
  });
  assert.equal(result.completedHours, 40);
  assert.equal(result.remainingHours, 0);
  assert.equal(result.finishIso, null);
  assert.deepEqual(result.weeks.map((week) => week.reportId), ["first"]);
});

test("comparing a different schedule leaves the profile estimate intact and exports every week", () => {
  const progress = calculateOjtProgress({
    startIso: "2026-12-07", todayIso: "2026-12-20", dailyHours: 8, target: 40, holidayMondays: [],
    calendarDays: [{ date: "2026-12-22", kind: "holiday", label: "Closed" }],
    reports: [report("first", "2026-12-07", "2026-12-11", "24", "24")],
  });
  assert.deepEqual(progress.estimateFinish(4), { days: 4, iso: "2026-12-25" });
  assert.equal(progress.estimateFinish(0), null);
  assert.equal(progress.finishIso, "2026-12-23");
  assert.equal(progress.percent, 60);
  assert.equal(weekTrackerCsv(progress.weeks), "Week,Monday,Status,Hours\r\n1,2026-12-07,ready,24\r\n2,2026-12-14,missing,");
});

test("automatic hours count actual workday entries and skip holidays and out-of-range notes", () => {
  const data = {
    date_from: "2026-12-08", date_to: "2026-12-11", mon_accomplishments: "Outside range",
    tue_accomplishments: "Holiday", wed_accomplishments: "Training", thu_accomplishments: "Review",
  };
  const days = reportWorkdays(data, [], [
    { date: "2026-12-08", kind: "holiday", label: "Closed" },
    { date: "2026-12-09", kind: "event", label: "Workshop" },
  ]);
  assert.deepEqual(days.map((d) => d.key), ["tue", "wed", "thu", "fri"]);
  assert.deepEqual(days.filter((d) => d.worked).map((d) => d.key), ["wed", "thu"]);
  assert.equal(reportWorkdays(data, ["2026-12-07"], []).some((d) => d.worked), false);
  assert.equal(isReportReady({ ...data, hours_this_week: "invalid" }), false);
});
