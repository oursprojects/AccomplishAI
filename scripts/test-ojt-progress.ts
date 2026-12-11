import assert from "node:assert/strict";
import { test } from "node:test";
import { FOCUS_ALBUM, readFocusTracks } from "@/lib/focus-music";
import { calculateOjtProgress } from "@/lib/ojt-progress";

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

test("the music list accepts only public, verified CC0 MP3 files from the selected album", () => {
  const payload = {
    metadata: { identifier: FOCUS_ALBUM.id, creator: FOCUS_ALBUM.artist, licenseurl: FOCUS_ALBUM.license.replace("https:", "http:") },
    files: [
      { name: "Two.mp3", title: "Variation 1", track: "2" },
      { name: "One.mp3", title: "Aria", track: "1" },
      { name: "document.pdf", title: "Booklet", track: "3" },
      { name: "Hidden.mp3", title: "Private", track: "4", private: "true" },
      { name: "../Other.mp3", title: "Invalid", track: "5" },
    ],
  };
  assert.deepEqual(readFocusTracks(payload).map((track) => track.title), ["Aria", "Variation 1"]);
  assert.deepEqual(readFocusTracks({ ...payload, metadata: { ...payload.metadata, licenseurl: "https://example.com/rights" } }), []);
});
