import {
  addDays, formatLongDate, getMondayOfWeek, getNonWorkingWeekMondays, getReportWeekMondayIso, parseHoursNumber, parseIsoDate, toIsoDate,
  type CalendarDay,
} from "@/lib/internship-calendar";
import { DAYS, type ReportData } from "@/lib/report-schema";

type ProgressReport = { id: string; structured_data: Partial<ReportData>; updated_at: string };
export type OjtWeek = {
  mondayIso: string;
  weekNumber: number;
  fromText: string;
  toText: string;
  status: "missing" | "current" | "ready" | "draft";
  hours: number | null;
  reportId?: string;
};

export function isReportReady(data: Partial<ReportData>) {
  return Boolean(data.date_from?.trim() && data.date_to?.trim() &&
    DAYS.some((day) => data[`${day}_accomplishments`]?.trim()) && parseHoursNumber(data.hours_this_week) !== null);
}

export function weekTrackerCsv(weeks: OjtWeek[]) {
  return ["Week,Monday,Status,Hours", ...weeks.map(({ weekNumber, mondayIso, status, hours }) =>
    [weekNumber, mondayIso, status, hours ?? ""].join(",")
  )].join("\r\n");
}

function advanceWeekdays(first: Date, count: number): Date {
  const elapsed = count - 1;
  return addDays(first, elapsed + 2 * Math.floor((first.getDay() - 1 + elapsed) / 5));
}

function forecastFinish(first: Date, shiftCount: number, holidays: Set<string>): string | null {
  if (!Number.isSafeInteger(shiftCount) || shiftCount < 1) return null;
  const weekday = first.getDay();
  const begin = weekday === 0 ? addDays(first, 1) : weekday === 6 ? addDays(first, 2) : first;
  let finish = advanceWeekdays(begin, shiftCount);
  if (!Number.isFinite(finish.getTime()) || finish.getFullYear() > 9999) return null;
  for (const date of [...holidays].sort()) {
    if (date < toIsoDate(begin)) continue;
    if (date > toIsoDate(finish)) break;
    const holiday = parseIsoDate(date);
    if (holiday && holiday.getDay() >= 1 && holiday.getDay() <= 5) finish = advanceWeekdays(finish, 2);
  }
  return finish.getFullYear() <= 9999 ? toIsoDate(finish) : null;
}

export function calculateOjtProgress({ startIso, todayIso, reports, holidayMondays, calendarDays, target, dailyHours }: {
  startIso?: string | null;
  todayIso: string;
  reports: readonly ProgressReport[];
  holidayMondays: readonly string[];
  calendarDays: readonly CalendarDay[];
  target: number;
  dailyHours: number;
}) {
  const today = parseIsoDate(todayIso);
  const start = parseIsoDate(startIso);
  const currentMonday = today ? toIsoDate(getMondayOfWeek(today)) : "";
  const breakWeeks = new Set(getNonWorkingWeekMondays(holidayMondays, [...calendarDays]));
  const holidays = new Set(calendarDays.filter(({ kind }) => kind === "holiday").map(({ date }) => date));
  const workingDay = (date: Date) => date.getDay() >= 1 && date.getDay() <= 5 &&
    !holidays.has(toIsoDate(date)) && !breakWeeks.has(toIsoDate(getMondayOfWeek(date)));
  const requiredHours = Number.isFinite(target) && target > 0 ? target : 486;
  const hoursPerDay = Number.isFinite(dailyHours) && dailyHours > 0 ? dailyHours : null;
  const dated = new Map<string, ProgressReport>();
  const undated: ProgressReport[] = [];
  for (const report of reports) {
    const data = report.structured_data;
    const week = getReportWeekMondayIso(data.date_from, data.date_to);
    if (!week) {
      undated.push(report);
    } else if ((!today || week <= currentMonday) && (!dated.has(week) || dated.get(week)!.updated_at < report.updated_at)) {
      dated.set(week, report);
    }
  }

  const ordered = [...dated.entries()].sort(([a], [b]) => a.localeCompare(b));
  let weeklySum = 0;
  let cumulative = 0;
  let earnedWeek: string | undefined;
  for (const [week, { structured_data: data }] of ordered) {
    weeklySum += parseHoursNumber(data.hours_this_week) ?? 0;
    cumulative = Math.max(cumulative, parseHoursNumber(data.total_hours_worked) ?? 0);
    if (!earnedWeek && Math.max(weeklySum, cumulative) >= requiredHours - 0.000001) earnedWeek = week;
  }
  for (const { structured_data: data } of undated) {
    weeklySum += parseHoursNumber(data.hours_this_week) ?? 0;
    cumulative = Math.max(cumulative, parseHoursNumber(data.total_hours_worked) ?? 0);
  }
  const completedHours = Math.round(Math.max(weeklySum, cumulative) * 100) / 100;
  const remainingHours = Math.round(Math.max(0, requiredHours - completedHours) * 100) / 100;
  const weeks: OjtWeek[] = [];

  if (today && start && start <= today) {
    const lastWeek = earnedWeek && earnedWeek < currentMonday ? earnedWeek : currentMonday;
    let weekNumber = 0;
    for (let monday = getMondayOfWeek(start); toIsoDate(monday) <= lastWeek; monday = addDays(monday, 7)) {
      const mondayIso = toIsoDate(monday);
      if (breakWeeks.has(mondayIso)) continue;
      weekNumber++;
      const friday = addDays(monday, 4);
      const working = DAYS.map((_, index) => addDays(monday, index)).filter((date) => date >= start && workingDay(date));
      const lastWorkday = working.at(-1);
      if (!lastWorkday) continue;
      const report = dated.get(mondayIso);
      const data = report?.structured_data;
      const ready = data && isReportReady(data);
      weeks.push({
        mondayIso, weekNumber,
        fromText: formatLongDate(monday < start ? start : monday), toText: formatLongDate(friday),
        status: report ? (ready ? "ready" : "draft") : toIsoDate(lastWorkday) < todayIso ? "missing" : "current",
        hours: parseHoursNumber(data?.hours_this_week),
        reportId: report?.id,
      });
    }
  }

  function estimateFinish(pace: number) {
    if (!today || !start || !Number.isFinite(pace) || pace <= 0 || remainingHours <= 0) return null;
    const tomorrow = addDays(today, 1);
    const first = start > tomorrow ? start : tomorrow;
    const forecastHolidays = new Set(holidays);
    for (const week of breakWeeks) {
      const monday = parseIsoDate(week);
      if (monday) DAYS.forEach((_, offset) => forecastHolidays.add(toIsoDate(addDays(monday, offset))));
    }
    const days = Math.max(1, Math.ceil(remainingHours / pace - 1e-8));
    const iso = forecastFinish(first, days, forecastHolidays);
    return iso ? { iso, days } : null;
  }

  const finishIso = estimateFinish(hoursPerDay ?? 0)?.iso ?? null;
  const percent = remainingHours === 0 ? 100 : Math.min(99, Math.round(completedHours * 100 / requiredHours));
  return { completedHours, remainingHours, requiredHours, hoursPerDay, finishIso, estimateFinish, percent, weeks };
}
