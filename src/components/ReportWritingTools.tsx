"use client";

import { useId, useMemo, useState } from "react";
import { AppIcon } from "@/components/icons/AppIcon";
import { ChevronDown } from "@/components/icons/UiIcons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DAYS, REPORT_FIELD_META, type Day, type ReportData } from "@/lib/report-schema";
import { appendDraftBullets, buildDraftBullet, sortNotesByDay } from "@/lib/report-writing-tools";

const actions = ["Completed", "Created", "Documented", "Reviewed", "Tested", "Resolved", "Organized", "Assisted with", "Attended"];
const dayName = (day: Day) => REPORT_FIELD_META[`${day}_accomplishments`].label.replace(" accomplishments", "");

export function ReportWritingTools({ data, onChange }: { data: ReportData; onChange: (next: ReportData) => void }) {
  const id = useId();
  const [mode, setMode] = useState<"sort" | "bullet">("sort");
  const [raw, setRaw] = useState("");
  const [day, setDay] = useState<Day>("mon");
  const [action, setAction] = useState(actions[0]);
  const [task, setTask] = useState("");
  const [outcome, setOutcome] = useState("");
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const sorted = useMemo(() => sortNotesByDay(raw), [raw]);
  const recognized = DAYS.filter((key) => sorted.days[key].length > 0);
  const draftBullet = buildDraftBullet(action, task, outcome);

  function add(entries: Partial<Record<Day, readonly string[]>>) {
    const next = { ...data };
    let changed = 0;
    for (const key of DAYS) {
      const field = `${key}_accomplishments` as const;
      const value = appendDraftBullets(data[field], entries[key] ?? []);
      if (value === data[field]) continue;
      if (value.length > 8000) {
        setFeedback({ message: `${dayName(key)} is too long. Shorten its notes before adding more.`, error: true });
        return;
      }
      next[field] = value;
      changed++;
    }
    if (changed) onChange(next);
    setFeedback({ message: changed ? `Updated ${changed} ${changed === 1 ? "day" : "days"} in this draft.` : "Those bullets are already in the draft." });
  }

  return (
    <details className="group border-y border-line bg-canvas px-3 sm:px-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2"><AppIcon name="edit" className="size-4 text-brand" /> Writing tools</span>
        <ChevronDown className="size-4 shrink-0 text-secondary-ink group-open:rotate-180" />
      </summary>
      <div className="space-y-3 pb-4">
        <div role="group" aria-label="Writing tool" className="flex flex-wrap gap-x-4 border-b border-line">
          {([ ["sort", "Sort pasted notes"], ["bullet", "Build a bullet"] ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => { setMode(value); setFeedback(null); }}
              className={`min-h-11 cursor-pointer border-b-2 px-1 text-sm focus-visible:outline-2 focus-visible:outline-brand ${mode === value ? "border-brand font-semibold text-brand-strong" : "border-transparent text-secondary-ink hover:text-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        {mode === "sort" ? <>
          <label htmlFor={`${id}-notes`} className="block text-sm font-medium">Weekly notes</label>
          <Textarea id={`${id}-notes`} rows={5} maxLength={8000} value={raw} onChange={(event) => { setRaw(event.target.value); setFeedback(null); }}
            placeholder={"Monday:\nUpdate the equipment inventory\nTuesday:\nReview the forms with the supervisor"} />
          <p className="text-xs text-secondary-ink">Use weekday headings and put one task on each line. English and Filipino weekday names work.</p>
          {recognized.length > 0 && <dl aria-label="Notes preview" className="divide-y divide-line border-y border-line text-sm">
            {recognized.map((key) => <div key={key} className="grid gap-1 py-2 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
              <dt className="font-semibold">{dayName(key)}</dt>
              <dd><ul className="list-disc space-y-0.5 break-words pl-4 text-secondary-ink">{sorted.days[key].map((line, index) => <li key={index}>{line}</li>)}</ul></dd>
            </div>)}
          </dl>}
          {sorted.unassigned.length > 0 && <p className="text-sm text-warning" role="status">
            {sorted.unassigned.length} {sorted.unassigned.length === 1 ? "line needs" : "lines need"} a Monday–Friday heading. Check the pasted text before adding.
          </p>}
          <Button type="button" size="sm" className="min-h-11" disabled={!recognized.length} onClick={() => add(sorted.days)}>Add sorted notes to draft</Button>
        </> : <>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium">Report day
              <select className="ui-field block w-full" value={day} onChange={(event) => { setDay(event.target.value as Day); setFeedback(null); }}>
                {DAYS.map((key) => <option key={key} value={key}>{dayName(key)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">Action
              <select className="ui-field block w-full" value={action} onChange={(event) => { setAction(event.target.value); setFeedback(null); }}>
                {actions.map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
          </div>
          <label className="block space-y-1 text-sm font-medium">What did you work on?
            <Input value={task} onChange={(event) => { setTask(event.target.value); setFeedback(null); }} maxLength={200} placeholder="the equipment inventory" />
          </label>
          <label className="block space-y-1 text-sm font-medium">Result <span className="font-normal text-secondary-ink">(optional)</span>
            <Input value={outcome} onChange={(event) => { setOutcome(event.target.value); setFeedback(null); }} maxLength={240} placeholder="All 24 units were reconciled" />
          </label>
          {draftBullet && <p className="break-words border-y border-line py-2 text-sm text-foreground">{draftBullet}</p>}
          <Button type="button" size="sm" className="min-h-11" disabled={!draftBullet} onClick={() => add({ [day]: [draftBullet] })}>Add bullet to {dayName(day)}</Button>
        </>}
        {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-sm text-danger" : "text-sm text-positive"}>{feedback.message}</p>}
      </div>
    </details>
  );
}
