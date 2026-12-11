import assert from "node:assert/strict";
import { test } from "node:test";
import { appendDraftBullets, buildDraftBullet, sortNotesByDay } from "@/lib/report-writing-tools";
import { applyReportShiftMinutes, emptyShift, measureReportShift, readReportShifts } from "@/lib/report-time-log";

test("sorting recognizes English and Filipino day headings while keeping unassigned notes available", () => {
  const parsed = sortNotesByDay("Update for supervisor\r\nMonday:\r\n- update 12 records\r\nMartes - review the checklist\r\nMon: document the follow-up\r\nSaturday: Personal notes\r\nCheck again");
  assert.deepEqual(parsed.days.mon, ["Updated 12 records", "Documented the follow-up"]);
  assert.deepEqual(parsed.days.tue, ["Reviewed the checklist"]);
  assert.deepEqual(parsed.days.fri, []);
  assert.deepEqual(parsed.unassigned, ["Update for supervisor", "Saturday: Personal notes", "Check again"]);
});

test("writing tools keep existing report text and skip repeat imports", () => {
  const original = "- Reviewed the checklist.\nReconciled 24 units";
  const result = appendDraftBullets(original, ["reviewed the checklist", "Reconciled 24 units", "Documented the follow-up"]);
  assert.equal(result, `${original}\nDocumented the follow-up`);
  assert.equal(appendDraftBullets(result, ["Documented the follow-up."]), result);
  assert.equal(buildDraftBullet("Tested", "the backup restore", "all 24 records loaded"), "Tested the backup restore. All 24 records loaded.");
  assert.equal(buildDraftBullet("Tested", "the backup restore", ""), "Tested the backup restore.");
});

test("the time log subtracts breaks and requires overnight work to be marked explicitly", () => {
  assert.deepEqual(measureReportShift(emptyShift), { status: "empty" });
  assert.deepEqual(measureReportShift({ start: "08:00", end: "17:15", breakMinutes: "60", nextDay: false }), { status: "valid", minutes: 495 });
  assert.deepEqual(measureReportShift({ start: "22:00", end: "06:00", breakMinutes: "30", nextDay: true }), { status: "valid", minutes: 450 });
  assert.equal(measureReportShift({ start: "22:00", end: "06:00", breakMinutes: "30", nextDay: false }).status, "invalid");
  assert.equal(measureReportShift({ start: "14:15", end: "15:15", breakMinutes: "60", nextDay: false }).status, "invalid");
  assert.equal(measureReportShift({ start: "14:15", end: "", breakMinutes: "", nextDay: false }).status, "invalid");
});

test("applying shift minutes keeps the existing hours carried forward and is safe to repeat", () => {
  const applied = applyReportShiftMinutes(2350, "40", "180", "160");
  assert.deepEqual(applied, { hours_this_week: "39.17", total_hours_worked: "179.17" });
  assert.deepEqual(applyReportShiftMinutes(2350, applied.hours_this_week, applied.total_hours_worked, "160"), applied);
  assert.deepEqual(applyReportShiftMinutes(510, "", "", "80 hrs"), { hours_this_week: "8.5", total_hours_worked: "88.5" });
  const saved = { mon: { start: "08:00", end: "17:00", breakMinutes: "60", nextDay: false } };
  assert.deepEqual(readReportShifts(JSON.stringify(saved)), saved);
  assert.deepEqual(readReportShifts("corrupt browser draft"), {});
});
