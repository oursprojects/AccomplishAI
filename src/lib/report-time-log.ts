import { DAYS, type ReportData, type Day } from "@/lib/report-schema";
import { addDays, getReportWeekMondayIso, parseDisplayDate, parseHoursNumber, parseIsoDate, toIsoDate, type CalendarDay } from "@/lib/internship-calendar";

export interface ReportShift {
  start: string;
  end: string;
  breakMinutes: string;
  nextDay: boolean;
}

export type ReportShiftLog = Partial<Record<Day, ReportShift>>;
export const emptyShift: ReportShift = { start: "", end: "", breakMinutes: "", nextDay: false };

function clockMinutes(value: string): number {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
}

export function measureReportShift(shift: ReportShift) {
  if (!shift.start && !shift.end && !shift.breakMinutes && !shift.nextDay) return { status: "empty" } as const;
  const start = clockMinutes(shift.start);
  const end = clockMinutes(shift.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { status: "invalid", message: "Enter both shift times." } as const;
  const duration = end - start + (shift.nextDay ? 1440 : 0);
  if (duration <= 0 || duration >= 1440) {
    return { status: "invalid", message: shift.nextDay ? "Use an end time earlier than the start for an overnight shift." : "End time must be later, or marked as the next day." } as const;
  }
  const breakMinutes = Number(shift.breakMinutes);
  if ((shift.breakMinutes && !/^\d+$/.test(shift.breakMinutes)) || breakMinutes >= duration) {
    return { status: "invalid", message: "Enter whole break minutes shorter than the shift." } as const;
  }
  return { status: "valid", minutes: duration - breakMinutes } as const;
}

export function formatShiftMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function applyReportShiftMinutes(minutes: number, currentWeek: string, currentTotal: string, previousTotal: string) {
  const week = parseHoursNumber(currentWeek);
  const total = parseHoursNumber(currentTotal);
  const carried = week !== null && total !== null && total >= week ? total - week : parseHoursNumber(previousTotal) ?? 0;
  const hours = minutes / 60;
  const asDecimal = (value: number) => String(Math.round(value * 100) / 100);
  return {
    hours_this_week: asDecimal(hours),
    total_hours_worked: asDecimal(carried + hours),
  };
}

export function readReportShifts(raw: string | null): ReportShiftLog {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const result: ReportShiftLog = {};
    for (const day of ["mon", "tue", "wed", "thu", "fri"] as const) {
      const value = (data as Record<string, unknown>)[day];
      if (!value || typeof value !== "object") continue;
      const { start, end, breakMinutes, nextDay } = value as Partial<ReportShift>;
      if (typeof start === "string" && typeof end === "string" && typeof breakMinutes === "string" && typeof nextDay === "boolean") {
        result[day] = { start, end, breakMinutes, nextDay };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function reportWorkdays(data: Partial<ReportData>, holidayMondays: string[], calendarDays: CalendarDay[]) {
  const monday = parseIsoDate(getReportWeekMondayIso(data.date_from, data.date_to));
  const start = parseDisplayDate(data.date_from);
  const end = parseDisplayDate(data.date_to);
  if (!start || !end || !monday || start > end) return [];
  const weekOff = holidayMondays.includes(toIsoDate(monday));
  return DAYS.flatMap((key, i) => {
    const day = addDays(monday, i);
    if (day < start || day > end) return [];
    const date = toIsoDate(day);
    const holiday = calendarDays.find((entry) => entry.date === date && entry.kind === "holiday");
    const notes = data[`${key}_accomplishments`]?.trim();
    return [{ key, date, holiday: holiday?.label || (holiday || weekOff ? "Holiday" : undefined),
      worked: !holiday && !weekOff && Boolean(notes) }];
  });
}
