"use client";

import { useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "@/components/icons/UiIcons";
import { PublicHolidaySuggestions } from "./PublicHolidaySuggestions";
import { AppIcon } from "@/components/icons/AppIcon";
import {
  addDays,
  buildInternshipWeeks,
  formatLongDate,
  formatShortDate,
  getMondayOfWeek,
  getNonWorkingWeekMondays,
  makeLocalDate,
  normalizeHolidayMondays,
  parseDisplayDate,
  parseIsoDate,
  resolveWeekNumber,
  toIsoDate,
  type CalendarWeek,
  type CalendarDay,
} from "@/lib/internship-calendar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const WEEKDAY_HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

interface InternshipCalendarProps {
  /** Week 1 anchor date in ISO YYYY-MM-DD (e.g. "2026-11-09") */
  startDateIso?: string | null;
  /** "anchor": pick start date; "week": pick a report week or custom dates */
  mode: "anchor" | "week";
  /** Currently selected report date_from display text (used when mode="week") */
  selectedFromText?: string;
  /** Currently selected report date_to display text (used for custom date editing) */
  selectedToText?: string;
  /** Optional list of already created report date_from values to mark on calendar */
  coveredFromTexts?: string[];
  /** List of Monday ISO dates ("YYYY-MM-DD") marked as holiday/break weeks */
  holidayMondays?: string[];
  onRemoveHolidayWeek?: (mondayIso: string) => void;
  onSaveHolidayWeek?: (mondayIso: string) => boolean | Promise<boolean>;
  calendarDays?: CalendarDay[];
  onChangeDay?: (date: string, entry: CalendarDay | null) => boolean | Promise<boolean>;
  saving?: boolean;
  /** Enable custom non-Mon–Fri date selection inside "week" mode */
  allowCustomRange?: boolean;
  onSelectAnchor?: (isoDate: string) => void;
  onSelectWeek?: (week: {
    fromText: string;
    toText: string;
    mondayIso: string;
    fridayIso: string;
    weekNumber: number | null;
    isCustom?: boolean;
  }) => void;
}

export function InternshipCalendar({
  startDateIso,
  mode,
  selectedFromText,
  selectedToText,
  coveredFromTexts = [],
  holidayMondays = [],
  onRemoveHolidayWeek,
  onSaveHolidayWeek,
  calendarDays = [],
  onChangeDay,
  saving = false,
  allowCustomRange = true,
  onSelectAnchor,
  onSelectWeek,
}: InternshipCalendarProps) {
  const initialFocus = useMemo(
    () => parseDisplayDate(selectedFromText) ?? parseIsoDate(startDateIso) ?? new Date(),
    [selectedFromText, startDateIso],
  );

  const [viewYear, setViewYear] = useState(initialFocus.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialFocus.getMonth());
  const [editingHolidays, setEditingHolidays] = useState(false);
  const [draftDay, setDraftDay] = useState<CalendarDay | null>(null);
  const [customRangeOpen, setCustomRangeOpen] = useState(false);

  const defaultFromIso = useMemo(() => {
    const parsed = parseDisplayDate(selectedFromText);
    return parsed ? toIsoDate(parsed) : toIsoDate(getMondayOfWeek(initialFocus));
  }, [selectedFromText, initialFocus]);

  const defaultToIso = useMemo(() => {
    const parsed = parseDisplayDate(selectedToText);
    if (parsed) return toIsoDate(parsed);
    const fromD = parseIsoDate(defaultFromIso);
    return fromD ? toIsoDate(addDays(fromD, 4)) : "";
  }, [selectedToText, defaultFromIso]);

  const customRangeId = useId();
  const [customFromIso, setCustomFromIso] = useState(defaultFromIso);
  const [customToIso, setCustomToIso] = useState(defaultToIso);

  const todayIso = toIsoDate(new Date());
  const normalizedHolidays = useMemo(() => normalizeHolidayMondays(holidayMondays), [holidayMondays]);
  const dayByDate = new Map(calendarDays.map((entry) => [entry.date, entry]));
  const nonWorkingWeeks = useMemo(() => getNonWorkingWeekMondays(normalizedHolidays, calendarDays), [normalizedHolidays, calendarDays]);
  const holidaySet = new Set(normalizedHolidays);

  const selectedMondayIso = useMemo(() => {
    const parsed = parseDisplayDate(selectedFromText);
    return parsed ? toIsoDate(getMondayOfWeek(parsed)) : null;
  }, [selectedFromText]);

  const anchorMondayIso = useMemo(() => {
    const parsed = parseIsoDate(startDateIso);
    return parsed ? toIsoDate(getMondayOfWeek(parsed)) : null;
  }, [startDateIso]);

  const coveredMondaySet = useMemo(() => {
    const set = new Set<string>();
    for (const t of coveredFromTexts) {
      const d = parseDisplayDate(t);
      if (d) set.add(toIsoDate(getMondayOfWeek(d)));
    }
    return set;
  }, [coveredFromTexts]);

  const internshipWeeks = useMemo(
    () => buildInternshipWeeks(startDateIso, 20, nonWorkingWeeks),
    [startDateIso, nonWorkingWeeks],
  );
  const weekByMondayIso = useMemo(
    () => new Map<string, CalendarWeek>(internshipWeeks.map((w) => [w.mondayIso, w])),
    [internshipWeeks],
  );

  // Build Monday-first 6-row (or 5-row) calendar grid for current month
  const gridDays = useMemo(() => {
    const firstOfMonth = makeLocalDate(viewYear, viewMonth, 1);
    const startMonday = getMondayOfWeek(firstOfMonth);
    const days: Date[] = [];
    for (let i = 0; i < 42; i++) {
      days.push(addDays(startMonday, i));
    }
    const lastWeekInNextMonth = days.slice(35).every((d) => d.getMonth() !== viewMonth);
    return lastWeekInNextMonth ? days.slice(0, 35) : days;
  }, [viewYear, viewMonth]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function handlePickDay(d: Date) {
    const iso = toIsoDate(d);
    const mon = getMondayOfWeek(d);
    const monIso = toIsoDate(mon);

    if (editingHolidays && onChangeDay) {
      setDraftDay(dayByDate.get(iso) ?? { date: iso, kind: "holiday", label: "" });
      return;
    }

    if (mode === "anchor") {
      onSelectAnchor?.(iso);
      return;
    }

    if (customRangeOpen) {
      setCustomFromIso(iso);
      if (!customToIso || customToIso < iso) {
        const fri = addDays(mon, 4);
        setCustomToIso(toIsoDate(fri) >= iso ? toIsoDate(fri) : iso);
      }
      return;
    }

    const fri = addDays(mon, 4);
    const known = weekByMondayIso.get(monIso);
    onSelectWeek?.({
      fromText: formatLongDate(mon),
      toText: formatLongDate(fri),
      mondayIso: monIso,
      fridayIso: toIsoDate(fri),
      weekNumber: known?.weekNumber ?? null,
    });
  }

  function handleApplyCustomRange() {
    const fromD = parseIsoDate(customFromIso);
    const toD = parseIsoDate(customToIso);
    if (!fromD || !toD) return;
    const orderedFrom = fromD.getTime() <= toD.getTime() ? fromD : toD;
    const orderedTo = fromD.getTime() <= toD.getTime() ? toD : fromD;
    const mon = getMondayOfWeek(orderedFrom);
    const fri = addDays(mon, 4);
    const monIso = toIsoDate(mon);
    const wkNum = resolveWeekNumber(startDateIso, formatLongDate(orderedFrom), nonWorkingWeeks);
    onSelectWeek?.({
      fromText: formatLongDate(orderedFrom),
      toText: formatLongDate(orderedTo),
      mondayIso: monIso,
      fridayIso: toIsoDate(fri),
      weekNumber: wkNum,
      isCustom: true,
    });
  }

  const monthTitle = makeLocalDate(viewYear, viewMonth, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const draftMonday = draftDay ? toIsoDate(getMondayOfWeek(parseIsoDate(draftDay.date)!)) : null;
  const monthPrefix = toIsoDate(makeLocalDate(viewYear, viewMonth, 1)).slice(0, 7);
  const visibleEntries = calendarDays.filter(({ date }) => date.startsWith(monthPrefix));
  const anchorPreview = startDateIso ? weekByMondayIso.get(anchorMondayIso ?? "") ?? null : null;

  return (
    <div className="space-y-3">
      {/* Calendar Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AppIcon name="calendar" className="size-4.5" />
          <span aria-live="polite" className="text-base font-semibold text-foreground">{monthTitle}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" disabled={saving} onClick={prevMonth} aria-label="Previous month">
            <ChevronLeft className="size-4" />
          </Button>
          <Button type="button" size="icon" variant="outline" disabled={saving} onClick={nextMonth} aria-label="Next month">
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      {/* Mode / Holiday Controls */}
      {(onChangeDay || (mode === "week" && allowCustomRange)) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {mode === "week" && allowCustomRange && (
            <button
              type="button"
              onClick={() => {
                setEditingHolidays(false);
                setCustomRangeOpen((v) => !v);
              }}
              className={`inline-flex items-center min-h-10 gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${customRangeOpen && !editingHolidays
                ? "border-foreground bg-foreground text-canvas"
                : "border-control bg-white text-secondary-ink hover:bg-inset"
                }`}
            >
              <AppIcon name="calendar" className="size-4" />
              <span>Custom</span>
            </button>
          )}

          {onChangeDay && (
            <button
              type="button"
              onClick={() => {
                setCustomRangeOpen(false);
                setEditingHolidays((v) => !v);
                setDraftDay(null);
              }}
              className={`inline-flex items-center min-h-10 gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${editingHolidays
                ? "border-warning-line bg-warning-soft text-warning"
                : "border-control bg-white text-secondary-ink hover:bg-inset"
                }`}
            >
              <AppIcon name="warning" className="size-4" />
              <span>{editingHolidays ? "Done" : "Holidays & events"}</span>
            </button>
          )}
        </div>
      )}

      {editingHolidays && (
        <div className="rounded-xl border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning">
          Select a date to add a holiday or event. Holidays are days off. Events keep the day on your work schedule.
        </div>
      )}

      {editingHolidays && onChangeDay && !draftDay && (
        <PublicHolidaySuggestions key={viewYear} year={viewYear} month={monthPrefix} existing={calendarDays} onSelect={setDraftDay} />
      )}

      {customRangeOpen && !editingHolidays && mode === "week" && (
        <div className="rounded-xl border border-line bg-canvas p-3 space-y-2">
          <p className="text-xs font-medium text-secondary-ink">
            Select custom From and To dates for partial or holiday-adjusted weeks
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label htmlFor={`${customRangeId}-from`} className="block text-sm font-semibold text-secondary-ink mb-1">From date</label>
              <Input
                type="date"
                id={`${customRangeId}-from`}
                value={customFromIso}
                onChange={(e) => setCustomFromIso(e.target.value)}
                className="h-8 bg-white text-xs"
              />
            </div>
            <div>
              <label htmlFor={`${customRangeId}-to`} className="block text-sm font-semibold text-secondary-ink mb-1">To date</label>
              <Input
                type="date"
                id={`${customRangeId}-to`}
                value={customToIso}
                onChange={(e) => setCustomToIso(e.target.value)}
                className="h-8 bg-white text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="accent"
              disabled={!customFromIso || !customToIso}
              onClick={handleApplyCustomRange}
            >
              Use Custom Dates
            </Button>
          </div>
        </div>
      )}

      {draftDay && editingHolidays && onChangeDay && (
        <div className="rounded-xl border border-brand-line bg-white p-3 sm:p-4">
          <p className="font-semibold text-foreground">{formatLongDate(parseIsoDate(draftDay.date)!)}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <label className="text-xs font-medium text-secondary-ink">
              Type
              <select className="ui-field mt-1 min-h-10 text-base sm:text-sm"
                value={draftDay.kind} disabled={saving}
                onChange={(e) => setDraftDay({ ...draftDay, kind: e.target.value === "event" ? "event" : "holiday" })}>
                <option value="holiday">Holiday / day off</option>
                <option value="event">Event / workday</option>
              </select>
            </label>
            <label className="text-xs font-medium text-secondary-ink">
              Name (optional)
              <Input className="mt-1 bg-white" value={draftDay.label} maxLength={80} disabled={saving}
                placeholder={draftDay.kind === "holiday" ? "Public holiday" : "Team orientation"}
                onChange={(e) => setDraftDay({ ...draftDay, label: e.target.value })}
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {dayByDate.has(draftDay.date) && (
              <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={async () => {
                if (await onChangeDay(draftDay.date, null)) setDraftDay(null);
              }}>Remove</Button>
            )}
            {draftDay.kind === "holiday" && onSaveHolidayWeek && draftMonday && !holidaySet.has(draftMonday) && (
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={async () => {
                if (await onSaveHolidayWeek(draftMonday)) setDraftDay(null);
              }}>Mark Mon–Fri off</Button>
            )}
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => setDraftDay(null)}>Cancel</Button>
            <Button type="button" size="sm" disabled={saving} onClick={async () => {
              if (await onChangeDay(draftDay.date, draftDay)) setDraftDay(null);
            }}>{saving ? "Saving…" : "Apply date"}</Button>
          </div>
        </div>
      )}

      {/* Weekday columns */}
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-secondary-ink">
        {WEEKDAY_HEADERS.map((h, i) => (
          <div key={h} className={i >= 5 ? "text-muted-ink" : ""}>
            {h}
          </div>
        ))}
      </div>

      {/* Calendar grid */}
      <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
        {gridDays.map((d) => {
          const iso = toIsoDate(d);
          const monIso = toIsoDate(getMondayOfWeek(d));
          const inCurrentMonth = d.getMonth() === viewMonth;
          const isWeekend = d.getDay() === 0 || d.getDay() === 6;
          const isWorkday = !isWeekend;
          const weekMeta = weekByMondayIso.get(monIso);
          const isHolidayWeek = holidaySet.has(monIso);
          const entry = dayByDate.get(iso);
          const isDayOff = entry?.kind === "holiday" || (isHolidayWeek && isWorkday);
          const accessibleDate = [formatLongDate(d), entry?.label || (entry?.kind === "event" ? "Event" : ""), isDayOff ? "Holiday" : ""].filter(Boolean).join(", ");

          const isSelectedDay = mode === "anchor" && !editingHolidays && startDateIso === iso;
          const isSelectedWorkweek =
            !editingHolidays &&
            (mode === "week" ? selectedMondayIso === monIso && isWorkday : anchorMondayIso === monIso && isWorkday);
          const isCoveredWorkweek = coveredMondaySet.has(monIso) && isWorkday && !isSelectedWorkweek;
          const isToday = iso === todayIso;

          return (
            <button
              key={iso}
              type="button"
              onClick={() => handlePickDay(d)}
              disabled={saving}
              aria-label={accessibleDate}
              aria-current={isToday ? "date" : undefined}
              aria-pressed={editingHolidays ? draftDay?.date === iso : undefined}
              title={accessibleDate}
              className={`relative flex flex-col items-center justify-center min-w-0 min-h-11 rounded-md py-1 text-sm transition-colors cursor-pointer aria-pressed:ring-2 aria-pressed:ring-brand disabled:opacity-60 ${isSelectedDay
                ? "bg-brand text-white font-medium"
                : isDayOff
                  ? "bg-warning-soft text-warning border border-dashed border-warning-line font-medium"
                  : entry?.kind === "event"
                    ? "bg-brand-soft text-brand-strong border border-brand-line"
                    : isSelectedWorkweek
                    ? "bg-brand-soft text-brand-strong font-medium border border-brand-line"
                    : isCoveredWorkweek
                      ? "bg-positive-soft text-positive border border-positive-line font-medium"
                      : isWeekend
                        ? "text-muted-ink hover:bg-inset/60"
                        : inCurrentMonth
                          ? "text-foreground hover:bg-inset"
                          : "text-muted-ink/70 hover:bg-inset/60"
                }`}
            >
              <span className="tabular-nums">{d.getDate()}</span>
              {entry ? (
                <span className="text-[9px] leading-tight">{entry.kind === "holiday" ? "Off" : "Event"}</span>
              ) : d.getDay() === 1 && isHolidayWeek ? (
                <span className="font-mono text-[10px] leading-none font-medium text-warning">Hol</span>
              ) : d.getDay() === 1 && weekMeta ? (
                <span className="font-mono text-[10px] leading-none font-medium text-brand-strong">W{weekMeta.weekNumber}</span>
              ) : null}
              {isToday && !isSelectedDay && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-brand" />
              )}
            </button>
          );
        })}
      </div>

      {visibleEntries.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {visibleEntries.map((entry) => (
            <li key={entry.date} className="flex items-center justify-between gap-2 py-2 text-xs">
              <span className="min-w-0 break-words"><strong>{formatShortDate(parseIsoDate(entry.date)!)}</strong> · {entry.label || (entry.kind === "holiday" ? "Holiday" : "Event")}</span>
              {onChangeDay && <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => { setEditingHolidays(true); setDraftDay(entry); }}>Edit<span className="sr-only"> {entry.date}</span></Button>}
            </li>
          ))}
        </ul>
      )}

      {/* Holiday summary chips */}
      {normalizedHolidays.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-xs font-medium text-warning">Holiday weeks:</span>
          {normalizedHolidays.map((monIso) => {
            const monD = parseIsoDate(monIso);
            const label = monD ? `${formatShortDate(monD)}–${formatShortDate(addDays(monD, 4))}` : monIso;
            return (
              <span
                key={monIso}
                className="inline-flex items-center gap-1 rounded-md border border-warning-line bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning"
              >
                <span>{label}</span>
                {onRemoveHolidayWeek && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onRemoveHolidayWeek(monIso)}
                    className="ml-0.5 font-medium hover:text-danger cursor-pointer"
                    aria-label={`Remove holiday week ${label}`}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* Helpful legend + quick week pills */}
      {mode === "anchor" ? (
        <div className="rounded-xl bg-canvas border border-line px-3 py-2 text-xs text-secondary-ink">
          {anchorPreview ? (
            <span>
              <strong className="font-medium text-foreground">Week 1 (Mon–Fri):</strong> {anchorPreview.fromText} – {anchorPreview.toText}
            </span>
          ) : (
            <span>Select the date your internship began</span>
          )}
        </div>
      ) : (
        internshipWeeks.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs font-medium text-secondary-ink">Active schedule quick pick (holidays skipped)</p>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
              {internshipWeeks.slice(0, 10).map((wk) => {
                const active = selectedMondayIso === wk.mondayIso;
                const covered = coveredMondaySet.has(wk.mondayIso);
                return (
                  <button
                    key={wk.weekNumber}
                    type="button"
                    onClick={() => {
                      const d = parseIsoDate(wk.mondayIso);
                      if (d) {
                        setViewYear(d.getFullYear());
                        setViewMonth(d.getMonth());
                      }
                      onSelectWeek?.({
                        fromText: wk.fromText,
                        toText: wk.toText,
                        mondayIso: wk.mondayIso,
                        fridayIso: wk.fridayIso,
                        weekNumber: wk.weekNumber,
                      });
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer tabular-nums ${active
                      ? "bg-brand text-white border-brand"
                      : covered
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100/70"
                        : "bg-white text-secondary-ink border-control hover:bg-inset"
                      }`}
                  >
                    <span>W{wk.weekNumber}:</span>
                    <span>
                      {formatShortDate(parseIsoDate(wk.mondayIso)!)}–{formatShortDate(parseIsoDate(wk.fridayIso)!)}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Badge variant="success" className="text-[10px]">Green = created</Badge>
              <Badge variant="accent" className="text-[10px]">Cobalt = selected</Badge>
              <Badge variant="warning" className="text-[10px]">Dashed Amber = Holiday/Break</Badge>
            </div>
          </div>
        )
      )}
    </div>
  );
}
