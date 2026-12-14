"use client";

import type { CalendarDay } from "@/lib/internship-calendar";
import { useState } from "react";
import {
  Check,
  RotateCcw,
  Save,
  X,
} from "@/components/icons/UiIcons";
import { AppIcon } from "@/components/icons/AppIcon";
import {
  addDays, getReportWeekMondayIso, normalizeDateToLongFormat, parseDisplayDate, parseHoursNumber, parseIsoDate, toIsoDate,
} from "@/lib/internship-calendar";
import { DAYS, type ReportData, type ReportKey } from "@/lib/report-schema";
import { applyReportShiftMinutes, reportWorkdays } from "@/lib/report-time-log";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { InternshipCalendar } from "./InternshipCalendar";
import { ReportSources } from "./ReportSources";
import { ReportWritingTools } from "./ReportWritingTools";
import { ReportTimeLog } from "./ReportTimeLog";

const DAY_LABELS: Record<(typeof DAYS)[number], { short: string; full: string }> = {
  mon: { short: "M", full: "Monday" },
  tue: { short: "Tu", full: "Tuesday" },
  wed: { short: "W", full: "Wednesday" },
  thu: { short: "Th", full: "Thursday" },
  fri: { short: "F", full: "Friday" },
};
const workdayDateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

function formatLongDate(d: Date): string {
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function getWorkweekDates(offsetWeeks = 0): { from: string; to: string } {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = (day === 0 ? -6 : 1 - day) + offsetWeeks * 7;
  const mon = new Date(now);
  mon.setDate(now.getDate() + diffToMonday);
  const fri = new Date(mon);
  fri.setDate(mon.getDate() + 4);
  return { from: formatLongDate(mon), to: formatLongDate(fri) };
}

interface ReportEditorProps {
  reportScope: string;
  title: string;
  onTitleChange: (title: string) => void;
  data: ReportData;
  onChange: (next: ReportData) => void;
  onSave: () => void;
  onCancelChanges: () => void;
  saving: boolean;
  hasChanges: boolean;
  defaultVerifier?: string;
  defaultDailyHours?: number;
  previousTotalHours?: string;
  internshipStartDate?: string | null;
  holidayMondays?: string[];
  calendarDays?: CalendarDay[];
}

export function ReportEditor({
  reportScope,
  title,
  onTitleChange,
  data,
  onChange,
  onSave,
  onCancelChanges,
  saving,
  hasChanges,
  defaultVerifier = "",
  defaultDailyHours = 8,
  previousTotalHours = "",
  internshipStartDate = null,
  holidayMondays = [],
  calendarDays = [],
}: ReportEditorProps) {
  const [calendarOpen, setCalendarOpen] = useState(false);

  function setField(key: ReportKey, value: string) {
    if (key === "intern_name_last_first" || key === "intern_name_first_last" || key.endsWith("_verified_by")) {
      onChange({ ...data, [key]: value.toUpperCase() });
      return;
    }
    if (key === "hours_this_week") {
      const weekNum = parseHoursNumber(value);
      const prevNum = parseHoursNumber(previousTotalHours) ?? 0;
      if (weekNum !== null) {
        onChange({
          ...data,
          hours_this_week: value,
          total_hours_worked: String(Math.round((prevNum + weekNum) * 100) / 100),
        });
        return;
      }
    }
    onChange({ ...data, [key]: value });
  }

  function applyWeek(offsetWeeks: number) {
    const { from, to } = getWorkweekDates(offsetWeeks);
    onChange({ ...data, date_from: from, date_to: to });
  }

  function applyVerifierToWorkedDays() {
    const existingVerifier =
      DAYS.map((d) => data[`${d}_verified_by`].trim()).find(Boolean) || defaultVerifier.trim();
    if (!existingVerifier) return;
    const next = { ...data };
    for (const { key: d, worked } of timeLogDays) {
      if (worked && next[`${d}_accomplishments`].trim() && !next[`${d}_verified_by`].trim()) {
        next[`${d}_verified_by`] = existingVerifier;
      }
    }
    onChange(next);
  }

  function autoCalcHours() {
    const hoursPerDay = Number(defaultDailyHours) > 0 ? Number(defaultDailyHours) : 8;
    onChange({
      ...data,
      ...applyReportShiftMinutes(workedDaysCount * hoursPerDay * 60, data.hours_this_week, data.total_hours_worked, previousTotalHours),
    });
  }

  function fillNoneReflections() {
    onChange({
      ...data,
      new_trainings: data.new_trainings.trim() ? data.new_trainings : "None",
      problems_encountered: data.problems_encountered.trim() ? data.problems_encountered : "None",
      solutions_done: data.solutions_done.trim() ? data.solutions_done : "None",
    });
  }


  const mondayIso = getReportWeekMondayIso(data.date_from, data.date_to);
  const monday = mondayIso ? parseIsoDate(mondayIso) : null;
  const weekOff = mondayIso ? holidayMondays.includes(mondayIso) : false;
  const start = parseDisplayDate(data.date_from);
  const end = parseDisplayDate(data.date_to);
  const startIso = start ? toIsoDate(start) : "";
  const endIso = end ? toIsoDate(end) : "";
  const timeLogKey = `accomplish:time-log:v1:${reportScope}:${startIso}:${endIso}`;
  const timeLogDays = reportWorkdays(data, holidayMondays, calendarDays).map((day) => ({ ...day, name: DAY_LABELS[day.key].full }));
  const workedDaysCount = timeLogDays.filter(({ worked }) => worked).length;
  const nextBlank = timeLogDays.find(({ worked, holiday }) => !worked && !holiday);
  const periodError = (data.date_from && !start) || (data.date_to && !end)
    ? "Enter dates like November 9, 2026."
    : start && end && start > end ? "The end date must be on or after the start date." : "";
  const tasks = DAYS.reduce((total, day) => total + data[`${day}_accomplishments`].split("\n").filter((line) => line.trim()).length, 0);
  function jumpTo(field: string) {
    const input = document.getElementById(field);
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "center" });
  }
  const reviewItems = [
    { label: "Intern name", field: "editor-intern-name", done: Boolean(data.intern_name_last_first.trim()) },
    { label: "Office", field: "editor-office", done: Boolean(data.office.trim()) },
    { label: "Reporting dates", field: !start ? "editor-period-start" : "editor-period-end", done: Boolean(start && end && !periodError) },
    { label: "Accomplishments", field: nextBlank ? `editor-${nextBlank.key}-notes` : "editor-mon-notes", done: tasks > 0 },
    { label: "Weekly and total hours", field: parseHoursNumber(data.hours_this_week) === null ? "editor-week-hours" : "editor-total-hours", done: parseHoursNumber(data.hours_this_week) !== null && parseHoursNumber(data.total_hours_worked) !== null },
    { label: "Prepared by", field: "editor-prepared-by", done: Boolean(data.intern_name_first_last.trim()) },
  ];
  const completedSections = reviewItems.filter((item) => item.done).length;

  const canFillVerifier = Boolean(
    defaultVerifier.trim() || DAYS.some((d) => data[`${d}_verified_by`].trim().length > 0),
  );

  return (
    <div className="editor-journal space-y-4">
      <nav aria-label="Jump to report field" className="editor-jumps">
        {DAYS.map((day) => {
          const item = timeLogDays.find((d) => d.key === day);
          return <button key={day} type="button" onClick={() => jumpTo(`editor-${day}-notes`)}
            data-done={Boolean(item?.worked)} data-off={Boolean(item?.holiday)}
            aria-label={`${DAY_LABELS[day].full}${item?.holiday ? ", holiday" : item?.worked ? ", logged" : ""}`}>
            {DAY_LABELS[day].full.slice(0, 3)}
          </button>;
        })}
        <button type="button" className="px-2" onClick={() => jumpTo("editor-week-hours")}>Hours</button>
        <button type="button" className="flex items-center gap-1.5 px-2" onClick={() => jumpTo(reviewItems.find((item) => !item.done)?.field ?? "editor-prepared-by")}>
          <AppIcon name="checklist" /> {completedSections === reviewItems.length ? "Review signature" : "Next missing field"}
        </button>
      </nav>
      {/* Header metadata */}
      <section className="workspace-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="workspace-section-heading"><AppIcon name="document" /> Report details</h2>
            <span className="font-mono text-xs text-muted-ink tabular-nums">
              {completedSections}/{reviewItems.length} complete · {tasks} {tasks === 1 ? "task" : "tasks"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" onClick={() => setCalendarOpen(true)}>
              <AppIcon name="calendar" className="size-4" />
              <span>Calendar</span>
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => applyWeek(0)}>
              <span>This Week</span>
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => applyWeek(-1)}>
              <span>Last Week</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="editor-intern-name" className="block text-sm font-medium text-secondary-ink mb-1">
              Student intern (LASTNAME, FIRSTNAME MI.)
            </label>
            <Input
              id="editor-intern-name"
              type="text"
              value={data.intern_name_last_first}
              onChange={(e) => setField("intern_name_last_first", e.target.value)}
              placeholder="DELA CRUZ, JUAN A."
            />
          </div>
          <div>
            <label htmlFor="editor-office" className="block text-sm font-medium text-secondary-ink mb-1">Office</label>
            <Input
              id="editor-office"
              type="text"
              value={data.office}
              onChange={(e) => setField("office", e.target.value)}
              placeholder="DNX"
              className="field-compact"
            />
          </div>
          <div>
            <label htmlFor="editor-period-start" className="block text-sm font-medium text-secondary-ink mb-1">Period from</label>
            <Input
              id="editor-period-start" aria-invalid={Boolean(data.date_from && !start)} aria-describedby={periodError ? "period-error" : undefined}
              type="text"
              value={data.date_from}
              onChange={(e) => setField("date_from", e.target.value)}
              onBlur={() => {
                const norm = normalizeDateToLongFormat(data.date_from);
                if (norm !== data.date_from) setField("date_from", norm);
              }}
              placeholder="November 9, 2026"
              className="field-compact"
            />
          </div>
          <div>
            <label htmlFor="editor-period-end" className="block text-sm font-medium text-secondary-ink mb-1">Period to</label>
            <Input
              id="editor-period-end" aria-invalid={Boolean((data.date_to && !end) || (start && end && start > end))} aria-describedby={periodError ? "period-error" : undefined}
              type="text"
              value={data.date_to}
              onChange={(e) => setField("date_to", e.target.value)}
              onBlur={() => {
                const norm = normalizeDateToLongFormat(data.date_to);
                if (norm !== data.date_to) setField("date_to", norm);
              }}
              placeholder="November 13, 2026"
              className="field-compact"
            />
          </div>
        </div>
        {periodError && <p id="period-error" role="alert" className="text-sm text-danger">{periodError}</p>}
      </section>

      <ReportSources data={data} onAdd={(section, note) => {
        const current = data[section].trim();
        if (current.split("\n").some((line) => line.trim() === note)) return;
        setField(section, !current || /^none\.?$/i.test(current) ? note : `${current}\n${note}`);
      }} />

      <ReportWritingTools data={data} onChange={onChange} />

      {/* Daily M-F accomplishments */}
      <section className="workspace-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="workspace-section-heading"><AppIcon name="calendar" /> Daily accomplishments</h2>
            <p className="text-xs text-secondary-ink mt-0.5">
              One accomplished task per line — each line renders as a Word bullet
            </p>
          </div>
          {nextBlank && <Button type="button" size="sm" variant="outline" onClick={() => jumpTo(`editor-${nextBlank.key}-notes`)}>Go to {nextBlank.name}</Button>}
          {canFillVerifier && workedDaysCount > 0 && (
            <Button type="button" size="sm" variant="secondary" onClick={applyVerifierToWorkedDays}>
              <AppIcon name="user" className="size-3.5" />
              <span>Fill Verifiers</span>
            </Button>
          )}
        </div>

        <div className="day-ledger">
          {DAYS.map((day, index) => {
            const accKey = `${day}_accomplishments` as ReportKey;
            const verKey = `${day}_verified_by` as ReportKey;
            const date = monday ? addDays(monday, index) : null;
            const entry = date ? calendarDays.find((day) => day.date === toIsoDate(date)) : undefined;
            const status = weekOff ? "holiday" : entry?.kind;
            const dayName = DAY_LABELS[day].full;
            const hasTasks = Boolean(data[accKey].trim());
            return (
              <article key={day} className="day-ledger-entry space-y-2">
                <span className="day-ledger-marker" data-complete={hasTasks} aria-hidden="true">
                  {hasTasks ? <AppIcon name="check" className="size-4" /> : DAY_LABELS[day].short}
                </span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label htmlFor={`editor-${day}-notes`} className="text-sm font-semibold">{dayName}</label>
                  {date && <time dateTime={toIsoDate(date)} className="text-xs text-secondary-ink">{workdayDateFormat.format(date)}</time>}
                  {status && <span className={status === "holiday" ? "text-xs font-semibold text-warning" : "text-xs font-semibold text-brand-strong"}>
                    {status === "holiday" ? "Holiday" : "Event"}{entry?.label && ` · ${entry.label}`}
                  </span>}
                </div>
                <Textarea
                  id={`editor-${day}-notes`}
                  rows={2}
                  value={data[accKey]}
                  onChange={(e) => setField(accKey, e.target.value)}
                  placeholder="Add one task per line"
                  className="resize-y"
                />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label htmlFor={`editor-${day}-verifier`} className="text-xs font-medium text-secondary-ink">Verified by</label>
                  <Input
                    id={`editor-${day}-verifier`}
                    type="text"
                    value={data[verKey]}
                    onChange={(e) => setField(verKey, e.target.value)}
                    placeholder="Optional"
                    className="field-compact"
                  />
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Hours & reflections */}
      <section className="workspace-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="workspace-section-heading"><AppIcon name="clock" /> Hours, reflections &amp; signature</h2>
            {previousTotalHours && (
              <p className="text-xs text-secondary-ink">
                Previous cumulative total: <strong className="font-medium text-foreground">{previousTotalHours} hrs</strong> (automatically added to this week)
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {workedDaysCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={autoCalcHours}
                title={`Calculate ${workedDaysCount} worked day(s) × ${defaultDailyHours} hrs/day + previous total`}
              >
                <AppIcon name="clock" className="size-3.5" />
                <span>Calculate {workedDaysCount} × {defaultDailyHours}h</span>
              </Button>
            )}
            <Button type="button" size="sm" variant="secondary" onClick={fillNoneReflections}>
              <AppIcon name="check" className="size-3.5" />
              <span>Fill &ldquo;None&rdquo;</span>
            </Button>
          </div>
        </div>

        {timeLogDays.some((day) => day.holiday) && <p className="text-sm text-secondary-ink">Automatic hours skip holidays. Use the time log for shifts you worked on a day off.</p>}
        <ReportTimeLog key={timeLogKey} storageKey={timeLogKey} days={timeLogDays} weeklyHours={data.hours_this_week}
          onApply={(minutes) => onChange({ ...data, ...applyReportShiftMinutes(minutes, data.hours_this_week, data.total_hours_worked, previousTotalHours) })} />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="editor-week-hours" className="block text-sm font-medium text-secondary-ink mb-1">Hours this week</label>
            <Input
              id="editor-week-hours"
              inputMode="decimal"
              type="text"
              value={data.hours_this_week}
              onChange={(e) => setField("hours_this_week", e.target.value)}
              placeholder="40"
              className="field-number"
            />
          </div>
          <div>
            <label htmlFor="editor-total-hours" className="block text-sm font-medium text-secondary-ink mb-1">Total hours</label>
            <Input
              id="editor-total-hours"
              inputMode="decimal"
              type="text"
              value={data.total_hours_worked}
              onChange={(e) => setField("total_hours_worked", e.target.value)}
              placeholder={previousTotalHours ? `${previousTotalHours} + week` : "40"}
              className="field-number"
            />
          </div>
        </div>

        <div>
          <label htmlFor="editor-training" className="block text-sm font-medium text-secondary-ink mb-1">Training this week</label>
          <Textarea id="editor-training"
            rows={2}
            value={data.new_trainings}
            onChange={(e) => setField("new_trainings", e.target.value)}
            placeholder="One item per line (or None)"
            className="resize-y"
          />
        </div>

        <div>
          <label htmlFor="editor-problems" className="block text-sm font-medium text-secondary-ink mb-1">Problems encountered</label>
          <Textarea id="editor-problems"
            rows={2}
            value={data.problems_encountered}
            onChange={(e) => setField("problems_encountered", e.target.value)}
            placeholder="One item per line (or None)"
            className="resize-y"
          />
        </div>

        <div>
          <label htmlFor="editor-solutions" className="block text-sm font-medium text-secondary-ink mb-1">How you addressed them</label>
          <Textarea id="editor-solutions"
            rows={2}
            value={data.solutions_done}
            onChange={(e) => setField("solutions_done", e.target.value)}
            placeholder="One item per line (or None)"
            className="resize-y"
          />
        </div>

        <div>
          <label htmlFor="editor-prepared-by" className="block text-sm font-medium text-secondary-ink mb-1">
            Prepared by (FIRSTNAME MI. LASTNAME)
          </label>
          <Input
            id="editor-prepared-by"
            type="text"
            value={data.intern_name_first_last}
            onChange={(e) => setField("intern_name_first_last", e.target.value)}
            placeholder="JUAN A. DELA CRUZ"
            className="field-name"
          />
          <p className="mt-1 text-xs text-muted-ink">
            Noted by (NIÑO R. GUILLERMO) and the wet-ink Date line remain untouched on the official form
          </p>
        </div>

        <details className="workspace-section">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-brand-strong">
            Report checklist <span className="ml-1 text-xs text-secondary-ink">{completedSections}/{reviewItems.length} complete</span>
          </summary>
          <ul className="divide-y divide-line">
            {reviewItems.map(({ label, field, done }) => (
              <li key={field} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <a className="report-text-link py-1" href={`#${field}`}>{label}</a>
                <span className={done ? "text-positive" : "text-warning"}>{done ? "Complete" : "Missing"}</span>
              </li>
            ))}
          </ul>
        </details>

        <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
          {hasChanges && (
            <Button type="button" variant="outline" onClick={onCancelChanges} disabled={saving}>
              <RotateCcw className="h-4 w-4" />
              <span>Cancel</span>
            </Button>
          )}
          <Button type="button" onClick={onSave} disabled={saving || !hasChanges}>
            {hasChanges ? <Save className="size-4" /> : <Check className="size-4" />}
            <span>{saving ? "Saving..." : !hasChanges ? "Saved" : "Save"}</span>
          </Button>
        </div>
      </section>

      {/* Week / Custom Range Calendar Picker Modal */}
      <Dialog open={calendarOpen} onOpenChange={setCalendarOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <div className="flex items-start justify-between gap-2">
              <div>
                <DialogTitle>Edit Report Dates &amp; Schedule</DialogTitle>
                <DialogDescription>
                  Pick a Monday–Friday week or switch to Custom Dates for partial or holiday weeks.
                </DialogDescription>
              </div>
              <Button type="button" size="icon" variant="ghost" onClick={() => setCalendarOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>
          <div className="px-5 py-2">
            <InternshipCalendar
              mode="week"
              startDateIso={internshipStartDate}
              selectedFromText={data.date_from}
              selectedToText={data.date_to}
              holidayMondays={holidayMondays}
              calendarDays={calendarDays}
              onSelectWeek={(wk) => {
                onChange({ ...data, date_from: wk.fromText, date_to: wk.toText });
                if (wk.weekNumber && (!title.trim() || /^Week \d+$/i.test(title.trim()))) {
                  onTitleChange(`Week ${wk.weekNumber}`);
                }
                setCalendarOpen(false);
              }}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCalendarOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
