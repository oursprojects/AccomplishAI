"use client";

import { useMemo, useState, useTransition } from "react";
import Link, { useLinkStatus } from "next/link";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
} from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { BlurFade } from "@/components/magicui/blur-fade";
import { NumberTicker } from "@/components/magicui/number-ticker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { QuotaStatus } from "@/lib/admin";
import {
  buildInternshipWeeks,
  getReportWeekMondayIso,
  inferNextWeekRange,
  normalizeDateToLongFormat,
  parseHoursNumber,
  resolveWeekCategory,
} from "@/lib/internship-calendar";
import { DAYS, type ReportData } from "@/lib/report-schema";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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

function isReady(d: Partial<ReportData>): boolean {
  const hasDates = Boolean(d.date_from?.trim() && d.date_to?.trim());
  const hasTasks = DAYS.some((day) => Boolean(d[`${day}_accomplishments`]?.trim()));
  const hasHours = Boolean(d.hours_this_week?.trim());
  return hasDates && hasTasks && hasHours;
}

function OpenLinkButtonLabel() {
  const { pending } = useLinkStatus();
  return (
    <>
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
      <span>{pending ? "Opening..." : "Open & Chat"}</span>
    </>
  );
}

export function DashboardClient({
  reports,
  profile,
  holidayMondays = [],
  quota,
  templateStatus,
  templateName,
}: DashboardClientProps) {
  const router = useRouter();
  const online = useOnline();
  const [creating, setCreating] = useState(false);
  const [creatingTarget, setCreatingTarget] = useState<string | null>(null);
  const [isNavPending, startNavTransition] = useTransition();
  const isBusy = creating || isNavPending;

  const stats = useMemo(() => {
    let maxTotal = 0;
    let sumWeekly = 0;
    let readyCount = 0;

    for (const r of reports) {
      if (isReady(r.structured_data)) readyCount += 1;
      const t = parseHoursNumber(r.structured_data.total_hours_worked);
      const w = parseHoursNumber(r.structured_data.hours_this_week);
      if (t !== null && t > maxTotal) maxTotal = t;
      if (w !== null) sumWeekly += w;
    }

    const completedHours = Math.max(maxTotal, sumWeekly);
    const target = Math.max(40, profile.target_ojt_hours || 486);
    const ojtPct = Math.min(100, Math.round((completedHours / target) * 100));
    const remainingHours = Math.max(0, target - completedHours);
    const avgPerWeek =
      reports.length > 0 && sumWeekly > 0
        ? sumWeekly / reports.length
        : Math.max(8, (profile.default_daily_hours || 8) * 5);
    const estWeeksLeft = remainingHours > 0 ? Math.ceil(remainingHours / Math.max(8, avgPerWeek)) : 0;

    return {
      completedHours,
      target,
      ojtPct,
      remainingHours,
      estWeeksLeft,
      readyCount,
      draftCount: reports.length - readyCount,
    };
  }, [reports, profile.target_ojt_hours, profile.default_daily_hours]);

  const reportByMondayIso = useMemo(() => {
    const map = new Map<string, DashboardReportSummary>();
    for (const r of reports) {
      const monIso = getReportWeekMondayIso(r.structured_data.date_from, r.structured_data.date_to);
      if (monIso && !map.has(monIso)) map.set(monIso, r);
    }
    return map;
  }, [reports]);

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
    const items = reports.map((r) => {
      const cat = resolveWeekCategory({
        dateFrom: r.structured_data.date_from,
        dateTo: r.structured_data.date_to,
        startDateIso: profile.internship_start_date,
        holidayMondays,
      });
      const hours = parseHoursNumber(r.structured_data.hours_this_week) ?? 0;
      return {
        id: r.id,
        sortKey: cat.mondayIso ?? r.created_at,
        label: cat.weekNumber !== null ? `W${cat.weekNumber}` : cat.shortLabel,
        fullLabel: cat.label,
        hours,
        ready: isReady(r.structured_data),
      };
    });
    return items.sort((a, b) => a.sortKey.localeCompare(b.sortKey)).slice(-10);
  }, [reports, profile.internship_start_date, holidayMondays]);

  const maxChartHours = Math.max(40, ...weeklyChartItems.map((i) => i.hours));
  const scheduleWeeks = useMemo(
    () => buildInternshipWeeks(profile.internship_start_date, 8, holidayMondays),
    [profile.internship_start_date, holidayMondays],
  );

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

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      {/* Page header & primary action */}
      <div className="workspace-surface flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 sm:p-6">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1F1B16] text-balance">
            Internship Overview
          </h1>
          <p className="mt-1 text-sm text-[#5E554A] text-pretty">
            {displayName}
            {profile.office ? ` · ${profile.office}` : ""}
            {profile.internship_start_date
              ? ` · Week 1 began ${normalizeDateToLongFormat(profile.internship_start_date)}`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            asChild
            variant="outline"
            className={isBusy ? "pointer-events-none opacity-50" : undefined}
          >
            <Link href="/" aria-disabled={isBusy}>
              <Icons8Icon name="document" className="size-4.5" />
              <span>My Reports</span>
            </Link>
          </Button>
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
        </div>
      </div>

      {isBusy && <RequestProgress label="Preparing your report…" slowLabel="Still preparing your report. Keep this page open while it loads." />}

      {/* Setup attention callouts */}
      {(needsProfileSetup || templateStatus !== "confirmed") && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {needsProfileSetup && (
            <Alert variant="warning" className="items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <Icons8Icon name="user" className="size-5 shrink-0" />
                <div className="min-w-0">
                  <AlertTitle className="text-xs font-medium text-[#1F1B16]">
                    Complete Intern Profile
                  </AlertTitle>
                  <AlertDescription className="text-xs text-[#6B4E16] truncate opacity-100">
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
                <Icons8Icon name="template" className="size-5 shrink-0" />
                <div className="min-w-0">
                  <AlertTitle className="text-xs font-medium text-[#1F1B16]">
                    {templateStatus === "pending_review" ? "Confirm Word Template" : "Scan Word Template"}
                  </AlertTitle>
                  <AlertDescription className="text-xs text-[#5E554A] truncate opacity-100">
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

      {/* 4 KPI cards (numbers, labels, and clear reference comparisons) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <BlurFade delay={0.02}>
          <Card className="p-5 space-y-2 h-full">
            <div className="flex items-center justify-between text-xs font-medium text-[#5E554A]">
              <span>OJT Hours Completed</span>
              <Icons8Icon name="goal" className="size-5" />
            </div>
            <p className="text-3xl font-medium leading-none tracking-tight text-[#1F1B16] tabular-nums">
              <NumberTicker value={stats.completedHours} />{" "}
              <span className="text-xs font-normal text-[#7B7266]">/ {stats.target} hrs</span>
            </p>
            <p className="text-xs text-[#5E554A] tabular-nums pt-0.5">
              {stats.remainingHours === 0
                ? "Target hours completed"
                : `${stats.ojtPct}% · ${stats.remainingHours} hrs left (~${stats.estWeeksLeft} wk${stats.estWeeksLeft === 1 ? "" : "s"})`}
            </p>
          </Card>
        </BlurFade>

        <BlurFade delay={0.06}>
          <Card className="p-5 space-y-2 h-full">
            <div className="flex items-center justify-between text-xs font-medium text-[#5E554A]">
              <span>Saved Reports</span>
              <Icons8Icon name="document" className="size-5" />
            </div>
            <p className="text-3xl font-medium leading-none tracking-tight text-[#1F1B16] tabular-nums">
              <NumberTicker value={reports.length} />
              {quota.maxReports !== null && (
                <span className="text-xs font-normal text-[#7B7266]"> / {quota.maxReports}</span>
              )}
            </p>
            <p className="text-xs text-[#5E554A] tabular-nums pt-0.5">
              <span className="text-[#14532D] font-medium">{stats.readyCount} ready</span>
              {" · "}
              <span className="text-[#6B4E16] font-medium">{stats.draftCount} draft</span>
            </p>
          </Card>
        </BlurFade>

        <BlurFade delay={0.1}>
          <Card className="p-5 space-y-2 h-full">
            <div className="flex items-center justify-between text-xs font-medium text-[#5E554A]">
              <span>AI Prompts Today</span>
              <Icons8Icon name="analytics" className="size-5" />
            </div>
            <p className="text-3xl font-medium leading-none tracking-tight text-[#1F1B16] tabular-nums">
              {quota.isAdmin ? "Unlimited" : <NumberTicker value={quota.remaining} />}
              {!quota.isAdmin && (
                <span className="text-xs font-normal text-[#7B7266]"> / {quota.dailyLimit}</span>
              )}
            </p>
            <p className="text-xs text-[#5E554A] pt-0.5 tabular-nums">
              {quota.isBlocked
                ? "AI access paused by admin"
                : quota.isAdmin
                  ? "Admin unlimited access"
                  : `${quota.usedToday} used today · resets 12 AM Manila`}
            </p>
          </Card>
        </BlurFade>

        <BlurFade delay={0.14}>
          <Card className="p-5 space-y-2 h-full">
            <div className="flex items-center justify-between text-xs font-medium text-[#5E554A]">
              <span>Next Report Week</span>
              <Icons8Icon name="calendar" className="size-5" />
            </div>
            {nextWeekPreview ? (
              <>
                <p className="text-2xl font-medium leading-none tracking-tight text-[#1F1B16] tabular-nums">
                  Week {nextWeekPreview.weekNumber}
                </p>
                <p className="text-xs text-[#5E554A] pt-0.5 tabular-nums">
                  {nextWeekPreview.fromText} – {nextWeekPreview.toText}
                </p>
              </>
            ) : (
              <>
                <p className="text-lg font-medium text-[#1F1B16]">No start date set</p>
                <Link href="/profile" className="inline-block text-xs font-medium text-[#1E40AF] hover:underline">
                  Set Week 1 date in Profile →
                </Link>
              </>
            )}
          </Card>
        </BlurFade>
      </div>

      {/* Main data section: two-thirds Weekly Hours chart + one-third Week Tracker list */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8 p-5 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-[#1F1B16]">Weekly Hours Logged</h2>
              <p className="text-xs text-[#5E554A]">Click a week column to open its report</p>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#5E554A] tabular-nums">
              <Icons8Icon name="clock" className="size-4" />
              <span>Total {stats.completedHours} hrs</span>
            </span>
          </div>

          {weeklyChartItems.length === 0 ? (
            <div className="h-56 rounded-xl border border-dashed border-[#D9D2C5] bg-[#F7F4EE] flex flex-col items-center justify-center text-center p-5">
              <p className="text-sm font-medium text-[#1F1B16]">No weekly hours logged yet</p>
              <p className="mt-1 text-xs text-[#5E554A]">
                Create a Weekly Accomplishment Report to see weekly hours charted here
              </p>
            </div>
          ) : (
            <div
              className={`relative flex items-end gap-2 sm:gap-3 h-56 pt-6 pb-1 px-2 border-b border-[#E6DFD3] overflow-x-auto ${isBusy ? "pointer-events-none opacity-60" : ""}`}
            >
              {weeklyChartItems.map((item, idx) => {
                const heightPct = Math.max(10, Math.round((item.hours / maxChartHours) * 100));
                const isLatestWeek = idx === weeklyChartItems.length - 1;
                return (
                  <Link
                    key={item.id}
                    href={`/reports/${item.id}`}
                    title={`${item.fullLabel}: ${item.hours} hrs`}
                    className="group flex-1 min-w-[44px] h-full flex flex-col items-center gap-2"
                  >
                    <span className="text-xs font-mono text-[#5E554A] group-hover:text-[#1F1B16] tabular-nums">
                      {item.hours}h
                    </span>
                    <div className="w-full flex-1 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[44px] rounded-t-md transition-[height,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isLatestWeek
                            ? "bg-[#1D4ED8] group-hover:bg-[#1E40AF]"
                            : item.ready
                              ? "bg-[#CFC7B9] group-hover:bg-[#A69C8B]"
                              : "bg-[#E6DFD3] group-hover:bg-[#CFC7B9]"
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-xs font-mono text-[#5E554A] group-hover:text-[#1E40AF] truncate max-w-full">
                      {item.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-4 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium text-[#1F1B16]">Week Tracker</h2>
              <p className="text-xs text-[#5E554A]">One sheet per Monday–Friday week</p>
            </div>
            <Link href="/" className="text-xs font-medium text-[#1E40AF] hover:underline shrink-0">
              Calendar
            </Link>
          </div>

          {scheduleWeeks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D9D2C5] bg-[#F7F4EE] p-4 space-y-2">
              <p className="text-xs font-medium text-[#1F1B16]">Set internship start date</p>
              <p className="text-xs text-[#5E554A]">
                Pick Week 1 Monday in Profile so weekly ranges calculate automatically
              </p>
              <Link
                href="/profile"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1E40AF] hover:underline"
              >
                <span>Open Profile</span>
                <ArrowRight className="size-3.5" />
              </Link>
            </div>
          ) : (
            <div className={`space-y-1.5 max-h-60 overflow-y-auto pr-1 ${isBusy ? "pointer-events-none opacity-60" : ""}`}>
              {scheduleWeeks.map((wk) => {
                const existing = reportByMondayIso.get(wk.mondayIso);
                const weekKey = `week-${wk.weekNumber}`;
                const creatingThisWeek = isBusy && creatingTarget === weekKey;
                return existing ? (
                  <Link
                    key={wk.weekNumber}
                    href={`/reports/${existing.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#E6DFD3] bg-[#F7F4EE] px-3 py-2 text-xs hover:bg-white hover:border-[#D9D2C5] transition-colors"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-[#16A34A] shrink-0" />
                      <span className="font-medium text-[#1F1B16] shrink-0 tabular-nums">W{wk.weekNumber}</span>
                      <span className="text-[#5E554A] truncate tabular-nums">
                        {wk.fromText} – {wk.toText}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] shrink-0">
                      <CheckCircle2 className="size-3.5" />
                      <span>Open</span>
                    </span>
                  </Link>
                ) : (
                  <div
                    key={wk.weekNumber}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#EFE9DF] bg-[#FDFBF7] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-[#1D4ED8]/60 shrink-0" />
                      <span className="font-medium text-[#1F1B16] shrink-0 tabular-nums">W{wk.weekNumber}</span>
                      <span className="text-[#7B7266] truncate tabular-nums">
                        {wk.fromText} – {wk.toText}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={!quota.canCreateReport || isBusy || !online}
                      onClick={() =>
                        void handleCreateWeekReport({
                          weekStartDate: wk.fromText,
                          weekEndDate: wk.toText,
                          title: `Week ${wk.weekNumber}`,
                          sourceKey: weekKey,
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1E40AF] hover:underline cursor-pointer disabled:pointer-events-none disabled:opacity-50 shrink-0"
                    >
                      {creatingThisWeek && <Loader2 className="size-3 animate-spin" />}
                      <span>{creatingThisWeek ? "Creating…" : "Create"}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Recent Reports */}
      <Card className="overflow-hidden">
        <div className="border-b border-[#E6DFD3] px-5 py-3.5 flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-[#1F1B16]">Recent Reports</h2>
          <Link href="/" className="text-xs font-medium text-[#1E40AF] hover:underline">
            View all ({reports.length}) →
          </Link>
        </div>

        {reports.length === 0 ? (
          <div className="p-6 text-center space-y-1.5">
            <p className="text-sm font-medium text-[#1F1B16]">No reports created yet</p>
            <p className="text-xs text-[#5E554A]">Click New Week 1 above to start your first report</p>
          </div>
        ) : (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            {reports.slice(0, 4).map((r) => {
              const d = r.structured_data;
              const cat = resolveWeekCategory({
                dateFrom: d.date_from,
                dateTo: d.date_to,
                startDateIso: profile.internship_start_date,
              });
              const ready = isReady(d);
              const titleText = r.title.trim() || (cat.weekNumber !== null ? `Week ${cat.weekNumber}` : cat.rangeText);
              const showWeekInMeta =
                cat.weekNumber !== null && !titleText.toLowerCase().includes(`week ${cat.weekNumber}`);
              const showRangeLine = titleText !== cat.rangeText;

              return (
                <div
                  key={r.id}
                  className="rounded-xl border border-[#E6DFD3] bg-[#F7F4EE]/60 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:border-[#D9D2C5] hover:bg-white transition-colors duration-150"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`size-1.5 rounded-full shrink-0 ${ready ? "bg-[#16A34A]" : "bg-[#1D4ED8]"}`}
                      />
                      <span className="text-sm font-medium text-[#1F1B16] truncate">{titleText}</span>
                      <span className="font-mono text-xs text-[#7B7266] tabular-nums">
                        {showWeekInMeta ? `Week ${cat.weekNumber} · ` : ""}
                        {ready ? "Ready" : "Draft"}
                        {d.hours_this_week ? ` · ${d.hours_this_week}h` : ""}
                      </span>
                    </div>
                    {showRangeLine && (
                      <p className="inline-flex items-center gap-1.5 text-xs text-[#5E554A] pl-3.5">
                        <Calendar className="size-3.5 text-[#7B7266] shrink-0" />
                        <span className="truncate">{cat.rangeText}</span>
                      </p>
                    )}
                  </div>

                  <Button asChild size="sm" variant="default" className="self-start sm:self-center shrink-0">
                    <Link href={`/reports/${r.id}`}>
                      <OpenLinkButtonLabel />
                    </Link>
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
