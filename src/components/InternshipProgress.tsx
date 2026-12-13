"use client";

import { Sticker } from "./Sticker";
import { useState } from "react";
import Link from "next/link";
import { AppIcon } from "./icons/AppIcon";
import { Progress } from "./ui/progress";
import { Input } from "./ui/input";
import { normalizeDateToLongFormat } from "@/lib/internship-calendar";
import type { calculateOjtProgress } from "@/lib/ojt-progress";

type ProgressSummary = ReturnType<typeof calculateOjtProgress>;

export function InternshipProgress({ progress, compact = false }: { progress: ProgressSummary; compact?: boolean }) {
  const { hoursPerDay, completedHours, requiredHours, remainingHours, finishIso, percent } = progress;
  const [pace, setPace] = useState(String(hoursPerDay ?? 8));
  const estimate = Number(pace) >= 0.01 && Number(pace) <= 24 ? progress.estimateFinish(Number(pace)) : null;
  const missing = progress.weeks.filter((week) => week.status === "missing").length;
  return (
    <section className={compact ? "hours-summary" : "hours-landscape"} aria-label="Internship progress">
      <div className="hours-copy">
        <h2 className="flex flex-wrap items-baseline gap-x-2 font-medium tabular-nums">
          <strong className="font-heading text-3xl leading-tight font-semibold tracking-tight">{completedHours}</strong>
          <span className="text-sm">of {requiredHours} OJT hours</span>
        </h2>
        <div className="flex items-center gap-3">
          <Progress value={percent} aria-label="Internship hours completed" className="h-2 bg-brand-line" />
          <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">{percent}%</span>
        </div>
        <div className="text-sm leading-relaxed">
          {!remainingHours ? <strong className="inline-flex items-center gap-1.5 text-positive"><Sticker design="summit" size={40} /> OJT target reached</strong> :
            <><strong>{remainingHours} hours left</strong>{finishIso && <> · Estimated finish <time dateTime={finishIso}>{normalizeDateToLongFormat(finishIso)}</time></>}</>}
        </div>
        {compact ? (
          <Link href="/dashboard#weeks" className="report-text-link justify-self-start py-1">
            {missing ? `Review ${missing} missing report${missing === 1 ? "" : "s"}` : "View week tracker"}
          </Link>
        ) : <div className="flex flex-wrap items-center gap-x-5 text-sm">
          {finishIso && <details className="pace-planner">
            <summary className="flex min-h-10 cursor-pointer items-center gap-1.5 font-semibold text-brand-strong">
              <AppIcon name="pace" /> Compare schedules
            </summary>
            <div className="interface-enter space-y-2 pb-2">
              <label className="flex flex-wrap items-center gap-2">
                Hours per workday
                <Input type="number" inputMode="decimal" min="0.01" max="24" step="any" value={pace}
                  aria-invalid={!estimate} className="max-w-24" onChange={(event) => setPace(event.target.value)} />
              </label>
              <p role="status" className="font-semibold">
                {estimate ? `${estimate.days} workday${estimate.days === 1 ? "" : "s"} · Finish ${normalizeDateToLongFormat(estimate.iso)}` : "Enter 0.01 to 24 hours."}
              </p>
              <p className="text-xs leading-relaxed">Estimates start on your next workday and skip weekends and saved holidays. Trying a different pace here leaves your profile unchanged.</p>
            </div>
          </details>}
          <Link className="report-text-link inline-flex min-h-10 items-center" href="/profile">{finishIso || !remainingHours ? "Edit target" : "Set your schedule"}</Link>
        </div>}
      </div>
    </section>
  );
}
