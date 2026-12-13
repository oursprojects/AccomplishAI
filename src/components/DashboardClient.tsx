"use client";

import { Sticker } from "./Sticker";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link, { useLinkStatus } from "next/link";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  ExternalLink,
  Loader2,
  Plus,
} from "@/components/icons/UiIcons";
import { AppIcon } from "@/components/icons/AppIcon";
import { PageHeading } from "@/components/ui/page-heading";
import { applySavedReport, listenForReports } from "@/lib/report-updates";
import { InternshipProgress } from "./InternshipProgress";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { OjtWeekTracker } from "@/components/OjtWeekTracker";
import type { QuotaStatus } from "@/lib/admin";
import { calculateOjtProgress, isReportReady as isReady } from "@/lib/ojt-progress";
import {
  getReportWeekMondayIso,
  inferNextWeekRange,
  normalizeDateToLongFormat,
  parseHoursNumber,
  resolveWeekCategory,
  type CalendarDay,
} from "@/lib/internship-calendar";
import type { ReportData } from "@/lib/report-schema";
import { Button } from "@/components/ui/button";

import { toast } from "@/components/ui/toast";

export interface DashboardReportSummary {
  id: string;
  title: string;
  raw_notes?: string;
  structured_data: Partial<ReportData>;
  created_at: string;
  updated_at: string;
}

interface DashboardClientProps {
  reports: DashboardReportSummary[];
  todayIso: string;
  calendarDays: CalendarDay[];
  profile: {
    name_last_first: string;
    name_first_last: string;
    office: string;
    default_daily_hours: number;
    internship_start_date: string | null;
    target_ojt_hours: number;
  };
  holidayMondays?: string[];
  quota: QuotaStatus;
  templateStatus: "missing" | "pending_review" | "confirmed";
  templateName?: string;
}

function OpenLinkButtonLabel() {
  const { pending } = useLinkStatus();
  return (
    <>
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
      <span>{pending ? "Opening..." : "Open report"}</span>
    </>
  );
}

export function DashboardClient({
  reports: serverReports,
  todayIso,
  calendarDays,
  profile,
  holidayMondays = [],
  quota,
  templateStatus,
  templateName,
}: DashboardClientProps) {
  const router = useRouter();
  const [reports, setReports] = useState(serverReports);
  const [previous, setPrevious] = useState(serverReports);
  if (previous !== serverReports) {
    setPrevious(serverReports);
    setReports(serverReports);
  }
  useEffect(() => listenForReports((update) => setReports((rows) => applySavedReport(rows, update))), []);
  const online = useOnline();
  const [creating, setCreating] = useState(false);
  const [creatingTarget, setCreatingTarget] = useState<string | null>(null);
  const [isNavPending, startNavTransition] = useTransition();
  const isBusy = creating || isNavPending;

  const ojt = useMemo(() => calculateOjtProgress({
    reports, todayIso, calendarDays, holidayMondays, startIso: profile.internship_start_date,
    target: profile.target_ojt_hours, dailyHours: profile.default_daily_hours,
  }), [reports, todayIso, calendarDays, holidayMondays, profile.internship_start_date, profile.target_ojt_hours, profile.default_daily_hours]);
  const recent = useMemo(() => [...reports].sort((a, b) => b.updated_at.localeCompare(a.updated_at)), [reports]);
  const upcoming = calendarDays.filter((entry) => entry.date >= todayIso).slice(0, 3);

  const reportByMondayIso = useMemo(() => {
    const map = new Map<string, DashboardReportSummary>();
    for (const r of recent) {
      const monIso = getReportWeekMondayIso(r.structured_data.date_from, r.structured_data.date_to);
      if (monIso && !map.has(monIso)) map.set(monIso, r);
    }
    return map;
  }, [recent]);

  const nextWeekPreview = useMemo(
    () =>
      inferNextWeekRange({
        startIso: profile.internship_start_date,
        holidayMondays,
        existingReports: reports.map((r) => ({
          date_from: r.structured_data.date_from,
          date_to: r.structured_data.date_to,
        })),
      }),
    [profile.internship_start_date, holidayMondays, reports],
  );

  // Chronological bar chart items (sorted earliest week -> latest, up to 10 weeks)
  const weeklyChartItems = useMemo(() => {
    const items = [...reportByMondayIso.entries()].filter(([iso]) => iso <= todayIso).map(([iso, r]) => {
      const cat = resolveWeekCategory({
        dateFrom: r.structured_data.date_from,
        dateTo: r.structured_data.date_to,
        startDateIso: profile.internship_start_date,
        holidayMondays,
      });
      const hours = parseHoursNumber(r.structured_data.hours_this_week) ?? 0;
      return {
        id: r.id,
        sortKey: iso,
        label: cat.weekNumber !== null ? `W${cat.weekNumber}` : cat.shortLabel,
        fullLabel: cat.label,
        hours,
        ready: isReady(r.structured_data),
      };
    });
    return items.sort((a, b) => a.sortKey.localeCompare(b.sortKey)).slice(-10);
  }, [reportByMondayIso, profile.internship_start_date, holidayMondays, todayIso]);

  const maxChartHours = Math.max(40, ...weeklyChartItems.map((i) => i.hours));

  async function handleCreateWeekReport(opts?: {
    weekStartDate?: string;
    weekEndDate?: string;
    title?: string;
    sourceKey?: string;
  }) {
    if (!quota.canCreateReport || isBusy || !online) return;
    if (opts?.weekStartDate || opts?.weekEndDate) {
      const targetMon = getReportWeekMondayIso(opts.weekStartDate, opts.weekEndDate);
      const existing = targetMon ? reportByMondayIso.get(targetMon) : undefined;
      if (existing) {
        startNavTransition(() => router.push(`/reports/${existing.id}`));
        return;
      }
    }

    setCreating(true);
    setCreatingTarget(opts?.sourceKey ?? "primary");
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(opts?.weekStartDate ? { weekStartDate: opts.weekStartDate } : {}),
          ...(opts?.weekEndDate ? { weekEndDate: opts.weekEndDate } : {}),
          ...(opts?.title ? { title: opts.title } : {}),
        }),
      });
      const json = (await res.json()) as {
        report?: { id: string };
        error?: string;
        existingReportId?: string;
      };
      if (res.status === 409 && json.existingReportId) {
        startNavTransition(() => router.push(`/reports/${json.existingReportId}`));
        return;
      }
      if (!res.ok || !json.report) throw new Error(json.error ?? "Could not create report.");
      toast.success("Report created. Add your notes or edit the fields.");
      startNavTransition(() => router.push(`/reports/${json.report!.id}`));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create report.");
    } finally {
      setCreating(false);
      setCreatingTarget(null);
    }
  }

  const displayName = profile.name_first_last?.trim() || "Intern";
  const needsProfileSetup = !profile.name_last_first?.trim() || !profile.name_first_last?.trim();
  const latestDraft = recent.find((report) => !isReady(report.structured_data));

  return (
    <div className="workspace-page">
      <PageHeading
        title="Internship overview"
        description={[
          displayName,
          profile.office,
          profile.internship_start_date ? `Week 1 began ${normalizeDateToLongFormat(profile.internship_start_date)}` : null,
        ].filter(Boolean).join(" · ")}
        actions={<>
          {latestDraft && (
            <Button asChild variant="ghost">
              <Link href={`/reports/${latestDraft.id}`}><AppIcon name="edit" className="size-4" /> Continue draft</Link>
            </Button>
          )}
          <Button
            type="button"
            variant="accent"
            disabled={!quota.canCreateReport || isBusy || !online}
            onClick={() =>
              void handleCreateWeekReport(
                nextWeekPreview
                  ? {
                    weekStartDate: nextWeekPreview.fromText,
                    weekEndDate: nextWeekPreview.toText,
                    title: `Week ${nextWeekPreview.weekNumber}`,
                    sourceKey: "primary",
                  }
                  : { sourceKey: "primary" },
              )
            }
          >
            {isBusy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Plus className="size-4" />
            )}
            <span>
              {isBusy
                ? "Creating…"
                : nextWeekPreview
                  ? `New Week ${nextWeekPreview.weekNumber}`
                  : "New Report"}
            </span>
          </Button>
        </>}
      />

      {isBusy && <RequestProgress label="Preparing your report…" slowLabel="Still preparing your report. Keep this page open while it loads." />}

      <InternshipProgress progress={ojt} />
      {!quota.canCreateReport && <p className="text-sm text-warning">Your saved report limit has been reached. Ask your admin to increase it or continue editing an existing report.</p>}
      {/* Setup attention callouts */}
      {(needsProfileSetup || templateStatus !== "confirmed") && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3">
          {needsProfileSetup && (
            <Alert variant="warning" className="items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <AppIcon name="user" className="size-5 shrink-0" />
                <div className="min-w-0">
                  <AlertTitle className="text-xs font-medium text-foreground">
                    Complete Intern Profile
                  </AlertTitle>
                  <AlertDescription className="text-xs text-warning wrap-anywhere opacity-100">
                    Save your full name &amp; verifier to prefill weekly sheets
                  </AlertDescription>
                </div>
              </div>
              <Button asChild size="sm" variant="default" className="shrink-0">
                <Link href="/profile">
                  <span>Setup</span>
                  <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            </Alert>
          )}

          {templateStatus !== "confirmed" && (
            <Alert variant="accent" className="items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <AppIcon name="template" className="size-5 shrink-0" />
                <div className="min-w-0">
                  <AlertTitle className="text-xs font-medium text-foreground">
                    {templateStatus === "pending_review" ? "Confirm Word Template" : "Scan Word Template"}
                  </AlertTitle>
                  <AlertDescription className="text-xs text-secondary-ink wrap-anywhere opacity-100">
                    {templateName ?? "2026-Weekly-Accomplishment-Report.docx"}
                  </AlertDescription>
                </div>
              </div>
              <Button asChild size="sm" variant="accent" className="shrink-0">
                <Link href="/template">
                  <span>Review</span>
                  <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            </Alert>
          )}
        </div>
      )}

      <div className="dashboard-work">
        <section className="workspace-section min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="workspace-section-heading"><AppIcon name="clock" /> Weekly hours</h2>
              <p className="text-xs text-secondary-ink">Select a week to open its report.</p>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-secondary-ink tabular-nums">
              {weeklyChartItems.length > 0 && <span>Last {weeklyChartItems.length} reported {weeklyChartItems.length === 1 ? "week" : "weeks"}</span>}
            </span>
          </div>

          {weeklyChartItems.length === 0 ? (
            <div className="workspace-record">
              <Sticker design="graph" size={80} />
              <p className="text-sm font-medium text-foreground">No weekly hours logged yet</p>
              <p className="mt-1 text-xs text-secondary-ink">
                Add dates and hours to a report to see your progress through this week.
              </p>
            </div>
          ) : (
            <div
              className={`weekly-plot ${isBusy ? "pointer-events-none opacity-60" : ""}`}
            >
              {weeklyChartItems.map((item, idx) => {
                const heightPct = Math.max(0, Math.round((item.hours / maxChartHours) * 100));
                const isLatestWeek = idx === weeklyChartItems.length - 1;
                return (
                  <Link
                    key={item.id}
                    href={`/reports/${item.id}`}
                    aria-label={`Open ${item.fullLabel}, ${item.hours} hours`}
                    title={`${item.fullLabel}: ${item.hours} hrs`}
                    className="group flex-1 flex flex-col items-center justify-end gap-1.5 h-full"
                  >
                    <span className="max-w-full truncate text-xs font-semibold text-secondary-ink tabular-nums">
                      {item.hours}h
                    </span>
                    <div className="w-full h-2/3 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[36px] rounded-t-sm transition-[height,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isLatestWeek
                            ? "bg-brand group-hover:bg-brand-strong"
                            : item.ready
                              ? "bg-[#7497d6] group-hover:bg-brand-strong"
                              : "bg-brand-line group-hover:bg-brand-strong"
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-xs font-mono text-secondary-ink group-hover:text-brand-strong truncate max-w-full">
                      {item.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
          {upcoming.length > 0 && <div className="border-t border-line pt-3">
            <h3 className="text-sm font-semibold">Coming up</h3>
            <ul className="mt-1 text-sm">
              {upcoming.map((entry) => <li key={entry.date} className="flex flex-wrap gap-x-3 py-1.5">
                <time dateTime={entry.date} className="text-secondary-ink">{normalizeDateToLongFormat(entry.date)}</time>
                <span className="wrap-anywhere">{entry.label || (entry.kind === "holiday" ? "Holiday" : "Event")}</span>
              </li>)}
            </ul>
          </div>}
        </section>

        <OjtWeekTracker
          weeks={ojt.weeks}
          hasStartDate={Boolean(profile.internship_start_date)}
          busy={isBusy}
          creatingTarget={creatingTarget}
          canCreate={quota.canCreateReport}
          online={online}
          onCreate={(week) => void handleCreateWeekReport({
            weekStartDate: week.fromText,
            weekEndDate: week.toText,
            title: `Week ${week.weekNumber}`,
            sourceKey: `week-${week.weekNumber}`,
          })}
        />
      </div>

      {/* Recent Reports */}
      <section className="workspace-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="workspace-section-heading"><AppIcon name="document" /> Recent reports</h2>
          <Link href="/" className="text-xs font-medium text-brand-strong hover:underline">
            My Reports ({reports.length}{quota.maxReports !== null && ` / ${quota.maxReports}`})
          </Link>
        </div>

        {reports.length === 0 ? (
          <div className="p-6 text-center space-y-1.5">
            <p className="text-sm font-medium text-foreground">No reports created yet</p>
            <p className="text-xs text-secondary-ink">Start a report above to log your first workweek.</p>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {recent.slice(0, 4).map((r) => {
              const d = r.structured_data;
              const cat = resolveWeekCategory({
                dateFrom: d.date_from,
                dateTo: d.date_to,
                startDateIso: profile.internship_start_date,
                holidayMondays,
              });
              const ready = isReady(d);
              const titleText = r.title.trim() || (cat.weekNumber !== null ? `Week ${cat.weekNumber}` : cat.rangeText);
              const showWeekInMeta =
                cat.weekNumber !== null && !titleText.toLowerCase().includes(`week ${cat.weekNumber}`);
              const showRangeLine = titleText !== cat.rangeText;

              return (
                <div
                  key={r.id}
                  className="workspace-record flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`size-1.5 rounded-full shrink-0 ${ready ? "bg-positive" : "bg-brand"}`}
                      />
                      <span className="text-sm font-medium text-foreground truncate">{titleText}</span>
                      <span className="font-mono text-xs text-muted-ink tabular-nums">
                        {showWeekInMeta ? `Week ${cat.weekNumber} · ` : ""}
                        {ready ? "Ready" : "Draft"}
                        {d.hours_this_week ? ` · ${d.hours_this_week}h` : ""}
                      </span>
                    </div>
                    {showRangeLine && (
                      <p className="inline-flex items-center gap-1.5 text-xs text-secondary-ink pl-3.5">
                        <Calendar className="size-3.5 text-muted-ink shrink-0" />
                        <span className="truncate">{cat.rangeText}</span>
                      </p>
                    )}
                  </div>

                  <Button asChild size="sm" variant="ghost">
                    <Link href={`/reports/${r.id}`}>
                      <OpenLinkButtonLabel />
                    </Link>
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
