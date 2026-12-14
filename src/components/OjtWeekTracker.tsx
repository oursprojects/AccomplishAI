"use client";

import { useState } from "react";
import Link from "next/link";
import { AppIcon } from "@/components/icons/AppIcon";
import { Button } from "@/components/ui/button";
import { saveAs } from "file-saver";
import { weekTrackerCsv, type OjtWeek } from "@/lib/ojt-progress";

const labels = { missing: "Missing", current: "In progress", draft: "Draft", ready: "Ready" } as const;

export function OjtWeekTracker({ weeks, hasStartDate, busy, creatingTarget, canCreate, online, onCreate }: {
  weeks: OjtWeek[];
  hasStartDate: boolean;
  busy: boolean;
  creatingTarget: string | null;
  canCreate: boolean;
  online: boolean;
  onCreate: (week: OjtWeek) => void;
}) {
  const missing = weeks.filter(({ status }) => status === "missing");
  const drafts = weeks.filter(({ status }) => status === "draft");
  const [filter, setFilter] = useState<"missing" | "all" | "draft">(() => missing.length ? "missing" : "all");
  const rows = filter === "missing" ? missing : filter === "draft" ? drafts : [...weeks].reverse();

  return (
    <section id="weeks" className="workspace-section min-w-0 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="workspace-section-heading"><AppIcon name="calendar" /> Week tracker</h2>
        {weeks.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => saveAs(new Blob([weekTrackerCsv(weeks)], { type: "text/csv;charset=utf-8" }), "OJT-week-tracker.csv")}>
          <AppIcon name="download" className="size-4" /> All weeks CSV
        </Button>}
      </div>
      {!hasStartDate ? <div className="space-y-2">
        <p className="text-sm text-secondary-ink">Set your internship start date to see which weeks need a report.</p>
        <Button asChild variant="outline" size="sm"><Link href="/profile">Open Profile</Link></Button>
      </div> : weeks.length === 0 ? <p className="text-sm text-secondary-ink">Your first reporting week hasn’t started.</p> : <>
        <div role="group" aria-label="Filter internship weeks" className="flex flex-wrap items-center gap-x-3 border-b border-line text-sm">
          {([ ["missing", `Missing (${missing.length})`], ["draft", `Drafts (${drafts.length})`], ["all", "All weeks"] ] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
              className={`min-h-11 cursor-pointer border-b-2 px-1 focus-visible:outline-2 focus-visible:outline-brand ${filter === key ? "border-brand font-semibold text-brand-strong" : "border-transparent text-secondary-ink hover:text-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        {rows.length === 0 && <p role="status" className="text-sm text-secondary-ink">{filter === "draft" ? "No unfinished drafts in these weeks." : "Every finished workweek has a report."}</p>}
        {rows.length > 0 && <ul className="max-h-80 divide-y divide-line overflow-y-auto pr-1" aria-label={filter === "missing" ? "Missing reports" : "Internship report weeks"}>
          {rows.map((week) => (
            <li key={week.mondayIso} className="tracker-week flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
              <div className="min-w-0 flex-[1_1_9rem] space-y-0.5">
                <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span className="text-sm font-semibold">Week {week.weekNumber}</span>
                  <span className={week.status === "missing" ? "font-semibold text-danger" : week.status === "ready" ? "text-positive" : "text-secondary-ink"}>
                    {labels[week.status]}{week.hours !== null && ` · ${week.hours}h`}
                  </span>
                </div>
                <p className="text-xs text-secondary-ink">{week.fromText} – {week.toText}</p>
              </div>
              {week.reportId
                ? <Button asChild variant="ghost" size="sm" className="min-h-10"><Link href={`/reports/${week.reportId}`} aria-label={`Open Week ${week.weekNumber} report`}>Open</Link></Button>
                : <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={!canCreate || busy || !online}
                  aria-label={`Create Week ${week.weekNumber} report`} onClick={() => onCreate(week)}>
                  {busy && creatingTarget === `week-${week.weekNumber}` ? "Creating…" : "Create"}
                </Button>}
            </li>
          ))}
        </ul>}
        {!online && rows.some((week) => !week.reportId) && <p className="text-xs text-secondary-ink">Reconnect to create a report.</p>}
      </>}
    </section>
  );
}
