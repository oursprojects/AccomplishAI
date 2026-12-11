"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AppIcon } from "@/components/icons/AppIcon";
import { ChevronDown } from "@/components/icons/UiIcons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseDisplayDate, toIsoDate } from "@/lib/internship-calendar";
import type { ReportData } from "@/lib/report-schema";
import { PH_INDICATORS, reportSourceRequestSchema, type ReportSourceReply } from "@/lib/report-sources-shared";
import { RequestProgress, useOnline } from "./ConnectionStatus";

const sources = {
  github: { label: "GitHub evidence", detail: "Browse a public repository’s commits for the report dates, or look up a specific commit, issue, or pull request.", action: "Find GitHub evidence" },
  weather: { label: "Fieldwork weather", detail: "Estimated rainfall and temperature for the report dates.", action: "Find weather" },
  research: { label: "Research references", detail: "Find a publication using a public title, topic, or DOI.", action: "Find references" },
  statistics: { label: "Philippine statistics", detail: "Find the latest annual figure available for the report year.", action: "Find statistic" },
  earthquakes: { label: "Earthquake records", detail: "Find cataloged earthquakes within 100 km of a Philippine city during the report dates.", action: "Find earthquake records" },
} as const;
type SourceKind = keyof typeof sources;

const sections = {
  new_trainings: "New training",
  problems_encountered: "Problems encountered",
  solutions_done: "Solutions done",
} as const;
const dailySections = {
  mon_accomplishments: "Monday accomplishments",
  tue_accomplishments: "Tuesday accomplishments",
  wed_accomplishments: "Wednesday accomplishments",
  thu_accomplishments: "Thursday accomplishments",
  fri_accomplishments: "Friday accomplishments",
} as const;
const githubSections = { ...sections, ...dailySections };
type ReportSection = keyof typeof githubSections;

type LookupState =
  | { status: "idle" | "loading" }
  | { status: "ready"; result: ReportSourceReply }
  | { status: "error"; message: string };

const selectClass = "min-h-11 w-full min-w-0 rounded-md border border-control bg-white px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

export function ReportSources({ data, onAdd }: { data: ReportData; onAdd: (section: ReportSection, note: string) => void }) {
  const id = useId();
  const online = useOnline();
  const [kind, setKind] = useState<SourceKind>("weather");
  const [city, setCity] = useState("");
  const [query, setQuery] = useState("");
  const [githubUrl, setGitHubUrl] = useState("");
  const [indicator, setIndicator] = useState<keyof typeof PH_INDICATORS>("IT.NET.USER.ZS");
  const [section, setSection] = useState<ReportSection>("problems_encountered");
  const [state, setState] = useState<LookupState>({ status: "idle" });
  const [added, setAdded] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  const from = parseDisplayDate(data.date_from);
  const to = parseDisplayDate(data.date_to);
  const loading = state.status === "loading";
  const destinations = kind === "github" ? githubSections : sections;
  const usesCity = kind === "weather" || kind === "earthquakes";

  useEffect(() => () => requestRef.current?.abort(), []);

  function selectSource(key: SourceKind) {
    if (key === kind) return;
    requestRef.current?.abort();
    setKind(key);
    setSection(key === "github" ? "solutions_done" : key === "weather" || key === "earthquakes" ? "problems_encountered" : "new_trainings");
    setState({ status: "idle" });
    setAdded("");
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || loading) return;
    const period = { from: from ? toIsoDate(from) : undefined, to: to ? toIsoDate(to) : undefined };
    const input = usesCity ? { kind, city, ...period }
      : kind === "github" ? { kind, githubUrl, ...period }
        : kind === "research" ? { kind, query } : { kind, indicator, year: to?.getFullYear() };
    const parsed = reportSourceRequestSchema.safeParse(input);
    if (!parsed.success) {
      setState({ status: "error", message: usesCity && (!from || !to)
        ? "Set both report dates above before looking up records."
        : parsed.error.issues[0]?.message ?? "Check the lookup fields and try again." });
      return;
    }

    const controller = new AbortController();
    requestRef.current = controller;
    setAdded("");
    setState({ status: "loading" });
    try {
      const response = await fetch("/api/report-sources", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16_000)]),
      });
      const body = await response.json() as ReportSourceReply & { error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setState({ status: "error", message: body.error ?? "Could not complete this lookup. Try again." });
        return;
      }
      setState({ status: "ready", result: body });
    } catch {
      if (!controller.signal.aborted) setState({ status: "error", message: "The lookup did not finish. Check your connection and try again." });
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }

  return (
    <details className="group border-y border-line bg-canvas px-3 sm:px-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2"><AppIcon name="search" className="size-4 text-brand" /> Find report sources</span>
        <ChevronDown className="size-4 shrink-0 text-secondary-ink group-open:rotate-180" />
      </summary>
      <div className="space-y-3 pb-4">
        <div role="group" aria-label="Source type" className="flex flex-wrap gap-x-3 border-b border-line text-sm">
          {(Object.keys(sources) as SourceKind[]).map((key) => (
            <button type="button" key={key} aria-pressed={kind === key} onClick={() => selectSource(key)}
              className={`min-h-11 cursor-pointer border-b-2 px-1 text-left focus-visible:outline-2 focus-visible:outline-brand ${kind === key ? "border-brand font-semibold text-brand-strong" : "border-transparent text-secondary-ink hover:text-foreground"}`}>
              {sources[key].label}
            </button>
          ))}
        </div>
        <p className="text-sm text-secondary-ink">{sources[kind].detail}</p>
        <form onSubmit={search} className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="min-w-0 flex-[1_1_14rem]">
            {usesCity && <>
              <label htmlFor={`${id}-city`} className="mb-1 block text-sm font-medium">Philippine city or municipality</label>
              <Input id={`${id}-city`} value={city} onChange={(event) => setCity(event.target.value)} maxLength={80}
                placeholder="Gonzaga" className="min-h-11" required />
            </>}
            {kind === "github" && <>
              <label htmlFor={`${id}-github`} className="mb-1 block text-sm font-medium">Public GitHub link</label>
              <Input id={`${id}-github`} type="url" value={githubUrl} onChange={(event) => setGitHubUrl(event.target.value)} maxLength={350}
                placeholder="https://github.com/owner/repository" className="min-h-11" required />
            </>}
            {kind === "research" && <>
              <label htmlFor={`${id}-query`} className="mb-1 block text-sm font-medium">Publication title, topic, or DOI</label>
              <Input id={`${id}-query`} type="search" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={160}
                placeholder="Digital records management" className="min-h-11" required />
            </>}
            {kind === "statistics" && <>
              <label htmlFor={`${id}-indicator`} className="mb-1 block text-sm font-medium">Indicator</label>
              <select id={`${id}-indicator`} className={selectClass} value={indicator}
                onChange={(event) => setIndicator(event.target.value as keyof typeof PH_INDICATORS)}>
                {Object.entries(PH_INDICATORS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </>}
          </div>
          <Button type="submit" size="sm" className="min-h-11" disabled={!online || loading}>{loading ? "Looking up…" : sources[kind].action}</Button>
        </form>

        {!online && <p role="status" className="text-sm text-secondary-ink">You’re offline. Existing edits are still available. Reconnect to look up sources.</p>}
        {loading && <RequestProgress label="Looking up public data…" slowLabel="This source is responding slowly. You can keep editing while it loads." />}
        {state.status === "error" && <p role="alert" className="text-sm text-danger">{state.message}</p>}
        {state.status === "ready" && <>
          {state.result.notice && <p role="status" className="text-sm text-secondary-ink">{state.result.notice}</p>}
          {state.result.items.length > 0 && <>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={`${id}-section`} className="text-sm font-medium">Add to</label>
              <select id={`${id}-section`} className={`${selectClass} w-auto max-w-full`} value={section}
                onChange={(event) => { setSection(event.target.value as ReportSection); setAdded(""); }}>
                {Object.entries(destinations).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </div>
            {kind === "github" && <p className="text-sm text-secondary-ink">Choose a day only when the record documents your work.</p>}
            <ul aria-label="Lookup results" className="divide-y divide-line border-y border-line">
              {state.result.items.map((item) => {
                const included = data[section].split("\n").some((line) => line.trim() === item.note);
                return <li key={item.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-[1_1_13rem] break-words">
                    <p className="text-sm font-semibold text-foreground">{item.title}</p>
                    <p className="mt-0.5 text-sm tabular-nums text-secondary-ink">{item.details}</p>
                    <a href={item.href} target="_blank" rel="noreferrer" className="report-text-link inline-flex min-h-8 items-center gap-1 text-xs">
                      {item.source} <AppIcon name="external-link" className="size-3" />
                    </a>
                  </div>
                  <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={included}
                    aria-label={included ? `Already added ${item.title}` : `Add ${item.title} to ${githubSections[section]}`}
                    onClick={() => { onAdd(section, item.note); setAdded(`Source added to ${githubSections[section]}. Save the report to keep it.`); }}>
                    <AppIcon name={included ? "check" : "plus"} className="size-4" /> {included ? "Added" : "Add"}
                  </Button>
                </li>;
              })}
            </ul>
          </>}
        </>}
        {added && <p role="status" className="text-sm text-positive">{added}</p>}
      </div>
    </details>
  );
}
