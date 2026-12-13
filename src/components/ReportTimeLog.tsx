"use client";

import { useEffect, useId, useState } from "react";
import { AppIcon } from "@/components/icons/AppIcon";
import { ChevronDown } from "@/components/icons/UiIcons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Day } from "@/lib/report-schema";
import { emptyShift, formatShiftMinutes, measureReportShift, readReportShifts, type ReportShift, type ReportShiftLog } from "@/lib/report-time-log";

type TimeLogDay = { key: Day; name: string; date: string; holiday?: string };

export function ReportTimeLog({ storageKey, days, weeklyHours, onApply }: {
  storageKey: string; days: TimeLogDay[]; weeklyHours: string; onApply: (minutes: number) => void;
}) {
  const id = useId();
  const [log, setLog] = useState<ReportShiftLog>({});
  const [ready, setReady] = useState(false);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [applied, setApplied] = useState<number | null>(null);

  useEffect(() => {
    const restore = () => {
      try {
        setLog(readReportShifts(window.localStorage.getItem(storageKey)));
      } catch {
        setStorageUnavailable(true);
      }
      setReady(true);
    };
    const frame = requestAnimationFrame(restore);
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey) setLog(readReportShifts(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("storage", onStorage);
    };
  }, [storageKey]);

  function update(day: Day, changes: Partial<ReportShift>) {
    setApplied(null);
    const withChanges = (current: ReportShiftLog) => ({ ...current, [day]: { ...(current[day] ?? emptyShift), ...changes } });
    let next = withChanges(log);
    try {
      if (!storageUnavailable) next = withChanges(readReportShifts(window.localStorage.getItem(storageKey)));
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageUnavailable(false);
    } catch {
      setStorageUnavailable(true);
    }
    setLog(next);
  }

  const rows = days.map((day) => ({ ...day, shift: log[day.key] ?? emptyShift, result: measureReportShift(log[day.key] ?? emptyShift) }));
  const minutes = rows.reduce((total, { result }) => total + (result.status === "valid" ? result.minutes : 0), 0);
  const invalid = rows.some(({ result }) => result.status === "invalid");

  return (
    <details className="group border-y border-line bg-canvas px-3 sm:px-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2"><AppIcon name="clock" className="size-4 text-brand" /> Weekly time log</span>
        <span className="flex items-center gap-2 text-secondary-ink">
          {minutes > 0 && <span className="font-medium tabular-nums">{formatShiftMinutes(minutes)}</span>}
          <ChevronDown className="size-4 shrink-0 group-open:rotate-180" />
        </span>
      </summary>
      <div className="space-y-3 pb-4">
        <p className="text-sm text-secondary-ink">Enter your actual shifts and unpaid breaks. Shift details stay in this browser. Apply the total to save it with the report.</p>
        {days.length === 0 && <p className="text-sm text-warning">Set the report dates to log weekday shifts.</p>}
        {days.length > 0 && !ready && <p role="status" className="text-sm text-secondary-ink">Opening your time log…</p>}
        {ready && rows.length > 0 && <div className="divide-y divide-line border-y border-line">
          {rows.map(({ key, name, date, holiday, shift, result }) => (
            <fieldset key={key} aria-describedby={result.status === "invalid" ? `${id}-${key}-error` : undefined} className="min-w-0 space-y-2 py-2.5">
              <legend className="sr-only">{name}</legend>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold">{name} <time dateTime={date} className="ml-1 text-xs font-normal text-secondary-ink">{date}</time></span>
                <span className="flex items-center gap-2 text-xs text-secondary-ink">
                  {holiday && <span className="text-warning">{holiday}</span>}
                  {result.status === "valid" && <span className="font-semibold tabular-nums">{formatShiftMinutes(result.minutes)}</span>}
                </span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
                <label className="min-w-0 space-y-1 text-xs font-medium">Start time
                  <Input type="time" value={shift.start} onChange={(event) => update(key, { start: event.target.value })} className="block min-w-0" />
                </label>
                <label className="min-w-0 space-y-1 text-xs font-medium">End time
                  <Input type="time" value={shift.end} onChange={(event) => update(key, { end: event.target.value })} className="block min-w-0" />
                </label>
                <label className="min-w-0 space-y-1 text-xs font-medium">Break minutes
                  <Input type="number" min={0} step={1} inputMode="numeric" placeholder="0" value={shift.breakMinutes}
                    onChange={(event) => update(key, { breakMinutes: event.target.value })} className="block min-w-0" />
                </label>
                <label className="flex min-h-10 items-center gap-2 text-xs text-secondary-ink col-span-full">
                  <input type="checkbox" checked={shift.nextDay} onChange={(event) => update(key, { nextDay: event.target.checked })} className="size-4 accent-brand" />
                  Ends next day
                </label>
              </div>
              {result.status === "invalid" && <p id={`${id}-${key}-error`} className="break-words text-xs text-danger">{result.message}</p>}
            </fieldset>
          ))}
        </div>}
        {storageUnavailable && <p role="status" className="text-sm text-warning">This browser is blocking local storage. Apply your hours before leaving the editor.</p>}
        {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-secondary-ink">Logged this week <strong className="text-foreground tabular-nums">{formatShiftMinutes(minutes)}</strong>
            {weeklyHours.trim() && <span className="ml-2">· In report {weeklyHours.trim()}</span>}
          </p>
          <Button type="button" size="sm" className="min-h-11" disabled={!ready || invalid || !minutes} onClick={() => { onApply(minutes); setApplied(minutes); }}>Apply logged hours</Button>
        </div>}
        {applied === minutes && !invalid && <p role="status" className="text-sm text-positive">Logged hours added to the report draft.</p>}
      </div>
    </details>
  );
}
