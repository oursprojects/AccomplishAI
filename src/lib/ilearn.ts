import { getReportWeekMondayIso, parseDisplayDate } from "./internship-calendar";

export const ILEARN_COURSE = "https://ilearn.downstreamtech.net/course/view.php?id=407";

export type IlearnCheck = {
  student: string;
  studentId: number;
  assignmentId: number;
  moduleId: number;
  title: string;
  due: number;
  files: { filename: string; filesize?: number }[];
  modified: number | null;
  state: "ready" | "existing" | "draft" | "manual" | "savedDraft" | "submitted" | "verify";
};

// The course sometimes starts on Tuesday or ends on Saturday. Require both endpoints in the same week.
export function matchesCourseWeek(title: string, week: number, monday: string) {
  const match = title
    .trim()
    .match(
      /^W(?:eek\s*)?0*(\d+)\s+Accomplishment Report\s*\(\s*([a-z]+)\.?\s+(\d+)\s*[-–—]\s*(?:([a-z]+)\.?\s+)?(\d+),?\s+(\d{4})\s*\)$/i,
    );
  if (!match || Number(match[1]) !== week) return false;
  const [, , month, start, otherMonth, end, year] = match;
  return (
    reportMonday(month + " " + start + ", " + year, (otherMonth || month) + " " + end + ", " + year) === monday
  );
}

// Offline fallback links verified on course 407. New assignments come from iLearn.
const published: Record<string, [number, number]> = {
  "2026-11-09": [1, 7021],
  "2026-11-16": [2, 7022],
  "2026-11-23": [3, 7023],
  "2026-11-30": [4, 7024],
  "2026-12-07": [5, 7025],
};

export function courseLink(week: number, monday: string) {
  const item = published[monday];
  return item && item[0] === week
    ? "https://ilearn.downstreamtech.net/mod/assign/view.php?id=" + item[1]
    : ILEARN_COURSE;
}

// Only pass a school page to the official Android package. Authentication stays in iLearn.
export function androidIlearnLink(page: string) {
  const site = "https://ilearn.downstreamtech.net";
  const target = /^https:\/\/ilearn\.downstreamtech\.net\/mod\/assign\/view\.php\?id=[1-9]\d*$/.test(page)
    ? page
    : ILEARN_COURSE;
  const redirect = encodeURIComponent(target.slice(site.length));
  const fallback = encodeURIComponent(target);
  return `intent://${site}?redirect=${redirect}#Intent;scheme=ilearn;package=net.hardrick.ilearn;S.browser_fallback_url=${fallback};end`;
}

export function reportMonday(from?: string, to?: string) {
  const first = parseDisplayDate(from);
  const last = parseDisplayDate(to);
  if (!first || !last || last < first) return null;
  const monday = getReportWeekMondayIso(from);
  return monday === getReportWeekMondayIso(to) ? monday : null;
}

export function courseNamePart(header: string) {
  const [surname, given] = header.trim().split(",");
  if (!surname || !given) return "";
  const family = surname
    .toLowerCase()
    .replace(/(^|[\s’'-])\p{L}/gu, (s) => s.toUpperCase())
    .replace(/[^\p{L}\p{M}’'-]/gu, "");
  const names = given
    .trim()
    .split(/\s+/)
    .filter((s) => !/^(?:jr|sr|ii|iii|iv)\.?$/i.test(s));
  // Report headers normally end in a middle initial, excluded from First Name Initials.
  if (names.length > 1 && /^\p{L}\.?$/u.test(names.at(-1)!)) names.pop();
  const initials = names
    .map((s) => s.match(/\p{L}/u)?.[0] ?? "")
    .join("")
    .toUpperCase();
  return family && initials ? family + initials : "";
}

export function validCourseName(value: string) {
  return /^[\p{L}][\p{L}\p{M}’'-]{0,77}[\p{Lu}]$/u.test(value);
}
