"use client";

import { useEffect, useState } from "react";
import { AppIcon } from "@/components/icons/AppIcon";
import { Button } from "@/components/ui/button";
import type { CalendarDay } from "@/lib/internship-calendar";

export function PublicHolidaySuggestions({ year, month, existing, onSelect }: {
  year: number;
  month: string;
  existing: CalendarDay[];
  onSelect: (day: CalendarDay) => void;
}) {
  const [result, setResult] = useState<{ holidays?: { date: string; name: string }[]; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/public-holidays?year=${year}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((data) => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ error: "Could not load public holidays. Check your connection." });
      });
    return () => controller.abort();
  }, [year, attempt]);
  const choices = result?.holidays?.filter((day) => day.date.startsWith(month) && !existing.some((entry) => entry.date === day.date));

  return (
    <section aria-label="Philippine public holiday suggestions" className="workspace-section interface-enter space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><AppIcon name="calendar" /> Philippine public holidays</h3>
      {!result && <p role="status" className="text-sm text-secondary-ink">Loading public holidays…</p>}
      {result?.error && <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        <p>{result.error}</p>
        <Button type="button" variant="ghost" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>Retry</Button>
      </div>}
      {choices?.length === 0 && <p className="text-sm text-secondary-ink">No new public holidays this month.</p>}
      {!!choices?.length && <ul className="divide-y divide-line">
        {choices.map(({ date, name }) => <li key={date} className="flex flex-wrap items-center justify-between gap-x-4 py-1.5">
          <p className="text-sm"><time dateTime={date} className="mr-2 tabular-nums text-secondary-ink">{Number(date.slice(-2))}</time>{name}</p>
          <Button type="button" variant="ghost" size="sm" aria-label={`Review ${name}`} onClick={() => onSelect({ date, kind: "holiday", label: name })}>
            Review date
          </Button>
        </li>)}
      </ul>}
    </section>
  );
}
