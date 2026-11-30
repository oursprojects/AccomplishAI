"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import PizZip from "pizzip";
import { saveAs } from "file-saver";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  ExternalLink,
  Loader2,
  X,
} from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { fetchCachedTemplateBytes, prefetchTemplatePreview } from "@/lib/docx/client-cache";
import { defaultReportFileName, DOCX_MIME, fillTemplate } from "@/lib/docx/fill";
import { resolveTemplateTexts, type DetectedField } from "@/lib/docx/types";
import {
  addDays,
  formatWeekRangeFromMondayIso,
  getReportWeekMondayIso,
  inferNextWeekRange,
  normalizeDateToLongFormat,
  parseDisplayDate,
  parseHoursNumber,
  parseIsoDate,
  resolveWeekCategory,
  resolveWeekNumber,
  toIsoDate,
  type ReportWeekCategory,
} from "@/lib/internship-calendar";
import { DAYS, type ReportData } from "@/lib/report-schema";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { NumberTicker } from "@/components/magicui/number-ticker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { InternshipCalendar } from "./InternshipCalendar";
import { QuickDocxPreviewModal } from "./QuickDocxPreviewModal";

export interface ReportSummary {
  id: string;
  title: string;
  raw_notes: string;
  structured_data: Partial<ReportData>;
  created_at: string;
  updated_at: string;
}

type SortMode = "newest" | "oldest" | "week_asc";
type StatusFilter = "all" | "ready" | "draft";

function OpenLinkContent() {
  const { pending } = useLinkStatus();
  return (
    <>
      {pending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <ExternalLink className="h-3.5 w-3.5" />
      )}
      <span>{pending ? "Opening..." : "Open & Chat"}</span>
    </>
  );
}

function isReportReady(d: Partial<ReportData>): boolean {
  const hasDates = Boolean(d.date_from?.trim() && d.date_to?.trim());
  const hasTasks = DAYS.some((day) => Boolean(d[`${day}_accomplishments`]?.trim()));
  const hasHours = Boolean(d.hours_this_week?.trim());
  return hasDates && hasTasks && hasHours;
}

export function HistoryClient({
  initialReports,
  maxReports,
  canCreateReport,
  initialStartDate = null,
  initialHolidayMondays = [],
  targetOjtHours = 486,
  exportTemplate = null,
  profileSnapshot,
}: {
  initialReports: ReportSummary[];
  maxReports: number | null;
  canCreateReport: boolean;
  initialStartDate?: string | null;
  initialHolidayMondays?: string[];
  targetOjtHours?: number;
  exportTemplate?: {
    templateId: string;
    templateVersion?: string;
    fields: Pick<DetectedField, "key" | "kind" | "customTexts">[];
  } | null;
  profileSnapshot?: {
    name_last_first: string;
    name_first_last: string;
    office: string;
    default_verifier: string;
    default_daily_hours: number;
    target_ojt_hours: number;
  };
}) {
  const router = useRouter();
  const [reports, setReports] = useState<ReportSummary[]>(initialReports);
  const [startDate, setStartDate] = useState<string | null>(initialStartDate);
  const [holidayMondays, setHolidayMondays] = useState<string[]>(initialHolidayMondays);
  const [calendarOpen, setCalendarOpen] = useState(!initialStartDate);
  const [savingAnchor, setSavingAnchor] = useState(false);

  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [weekFilter, setWeekFilter] = useState<string>("all");
  const [exportingAll, setExportingAll] = useState(false);

  const [creating, setCreating] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [isNavPending, startNavTransition] = useTransition();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [previewReport, setPreviewReport] = useState<ReportSummary | null>(null);
  const [cachedTemplateBytes, setCachedTemplateBytes] = useState<ArrayBuffer | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  const isCreatingReport = creating || Boolean(duplicatingId) || isNavPending;
  const isBusy =
    isCreatingReport ||
    exportingAll ||
    Boolean(deletingId) ||
    Boolean(downloadingId) ||
    savingAnchor ||
    savingRename;

  const reportByMondayIso = useMemo(() => {
    const map = new Map<string, ReportSummary>();
    for (const r of reports) {
      const monIso = getReportWeekMondayIso(r.structured_data.date_from, r.structured_data.date_to);
      if (monIso && !map.has(monIso)) {
        map.set(monIso, r);
      }
    }
    return map;
  }, [reports]);

  const weekCategories = useMemo(() => {
    const map = new Map<string, { meta: ReportWeekCategory; count: number }>();
    for (const r of reports) {
      const meta = resolveWeekCategory({
        dateFrom: r.structured_data.date_from,
        dateTo: r.structured_data.date_to,
        startDateIso: startDate,
        holidayMondays,
      });
      const existing = map.get(meta.key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(meta.key, { meta, count: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.meta.key === "unscheduled") return 1;
      if (b.meta.key === "unscheduled") return -1;
      return a.meta.key.localeCompare(b.meta.key);
    });
  }, [reports, startDate, holidayMondays]);

  const coveredFromTexts = reports
    .map((r) => r.structured_data.date_from)
    .filter((v): v is string => Boolean(v && v.trim()));

  const nextWeekPreview = inferNextWeekRange({
    startIso: startDate,
    holidayMondays,
    existingReports: reports.map((r) => ({
      date_from: r.structured_data.date_from,
      date_to: r.structured_data.date_to,
    })),
  });

  useEffect(() => {
    if (exportTemplate) {
      prefetchTemplatePreview(exportTemplate.templateId, exportTemplate.templateVersion);
    }
  }, [exportTemplate]);

  // Compute OJT cumulative hours progress cleanly across reports
  const ojtStats = useMemo(() => {
    let maxTotal = 0;
    let sumWeekly = 0;
    for (const r of reports) {
      const t = parseHoursNumber(r.structured_data.total_hours_worked);
      const w = parseHoursNumber(r.structured_data.hours_this_week);
      if (t !== null && t > maxTotal) maxTotal = t;
      if (w !== null) sumWeekly += w;
    }
    const completed = Math.max(maxTotal, sumWeekly);
    const pct = Math.min(100, Math.round((completed / Math.max(1, targetOjtHours)) * 100));
    const remaining = Math.max(0, targetOjtHours - completed);
    const avgPerWeek = reports.length > 0 && sumWeekly > 0 ? sumWeekly / reports.length : profileSnapshot?.default_daily_hours ? profileSnapshot.default_daily_hours * 5 : 40;
    const estWeeksLeft = remaining > 0 ? Math.ceil(remaining / Math.max(8, avgPerWeek)) : 0;
    return { completed, pct, remaining, estWeeksLeft };
  }, [reports, targetOjtHours, profileSnapshot]);

  const visibleReports = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const list = reports.filter((r) => {
      if (statusFilter === "ready" && !isReportReady(r.structured_data)) return false;
      if (statusFilter === "draft" && isReportReady(r.structured_data)) return false;
      if (weekFilter !== "all") {
        const cat = resolveWeekCategory({
          dateFrom: r.structured_data.date_from,
          dateTo: r.structured_data.date_to,
          startDateIso: startDate,
          holidayMondays,
        });
        if (cat.key !== weekFilter) return false;
      }
      if (!normalizedQuery) return true;
      const d = r.structured_data;
      const haystack = [
        r.title,
        d.date_from,
        d.date_to,
        d.office,
        d.intern_name_last_first,
        r.raw_notes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });

    if (sortMode === "oldest") {
      return [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
    }
    if (sortMode === "week_asc") {
      return [...list].sort((a, b) => {
        const da = parseDisplayDate(a.structured_data.date_from)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const db = parseDisplayDate(b.structured_data.date_from)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return da - db;
      });
    }
    return list;
  }, [reports, query, sortMode, statusFilter, weekFilter, startDate, holidayMondays]);

  const groupedVisibleReports = useMemo(() => {
    const groups = new Map<string, { meta: ReportWeekCategory; items: ReportSummary[] }>();
    for (const r of visibleReports) {
      const meta = resolveWeekCategory({
        dateFrom: r.structured_data.date_from,
        dateTo: r.structured_data.date_to,
        startDateIso: startDate,
        holidayMondays,
      });
      const bucket = groups.get(meta.key);
      if (bucket) {
        bucket.items.push(r);
      } else {
        groups.set(meta.key, { meta, items: [r] });
      }
    }
    return Array.from(groups.values());
  }, [visibleReports, startDate, holidayMondays]);

  async function persistCalendarDefaults(nextStartIso: string | null, nextHolidays: string[]) {
    setSavingAnchor(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name_last_first: profileSnapshot?.name_last_first ?? "",
          name_first_last: profileSnapshot?.name_first_last ?? "",
          office: profileSnapshot?.office || "DNX",
          default_verifier: profileSnapshot?.default_verifier ?? "",
          default_daily_hours: profileSnapshot?.default_daily_hours ?? 8,
          target_ojt_hours: profileSnapshot?.target_ojt_hours ?? targetOjtHours,
          internship_start_date: nextStartIso || null,
          holiday_mondays: nextHolidays,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "Could not update internship calendar.");
      }
      setStartDate(nextStartIso || null);
      setHolidayMondays(nextHolidays);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save calendar.");
    } finally {
      setSavingAnchor(false);
    }
  }

  async function saveAnchorDate(isoDate: string) {
    await persistCalendarDefaults(isoDate || null, holidayMondays);
    toast.success("Internship Week 1 start date updated.");
  }

  async function toggleHolidayWeek(mondayIso: string) {
    const exists = holidayMondays.includes(mondayIso);
    const nextHolidays = exists
      ? holidayMondays.filter((m) => m !== mondayIso)
      : [...holidayMondays, mondayIso].sort();
    await persistCalendarDefaults(startDate, nextHolidays);
    toast.success(exists ? "Removed holiday/break week." : "Marked week as Holiday / Break.");
  }

  async function loadTemplateBytes(): Promise<ArrayBuffer> {
    if (cachedTemplateBytes) return cachedTemplateBytes;
    if (!exportTemplate) throw new Error("No active Word template configured.");
    const bytes = await fetchCachedTemplateBytes(exportTemplate.templateId, exportTemplate.templateVersion);
    setCachedTemplateBytes(bytes);
    return bytes;
  }

  async function handleQuickDownload(report: ReportSummary, displayTitle: string) {
    if (!exportTemplate || isBusy) return;
    setDownloadingId(report.id);
    try {
      const bytes = await loadTemplateBytes();
      const customTexts = resolveTemplateTexts(exportTemplate.fields);
      const filled = fillTemplate(bytes, report.structured_data, exportTemplate.fields, customTexts);
      const fileName = `${defaultReportFileName(report.structured_data, displayTitle)}.docx`;
      const copy = new Uint8Array(filled);
      saveAs(new Blob([copy], { type: DOCX_MIME }), fileName);
      toast.success(`Downloaded ${fileName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not download report.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleExportAllZip() {
    if (!exportTemplate || reports.length === 0 || exportingAll) return;
    setExportingAll(true);
    try {
      const templateBytes = await loadTemplateBytes();
      const customTexts = resolveTemplateTexts(exportTemplate.fields);

      const zip = new PizZip();
      const usedNames = new Map<string, number>();

      for (const r of reports) {
        const d = r.structured_data;
        const rawLabel = (r.title.trim() || [d.date_from, d.date_to].filter(Boolean).join("_to_") || r.id.slice(0, 8))
          .replace(/[^a-zA-Z0-9 _-]+/g, "")
          .replace(/\s+/g, "-");
        const count = (usedNames.get(rawLabel) ?? 0) + 1;
        usedNames.set(rawLabel, count);
        const fileName = `${count > 1 ? `${rawLabel}-${count}` : rawLabel}.docx`;
        const filled = fillTemplate(templateBytes, d, exportTemplate.fields, customTexts);
        zip.file(fileName, filled);
      }

      const blob = zip.generate({ type: "blob", mimeType: "application/zip" });
      if (!(blob instanceof Blob)) {
        saveAs(new Blob([blob as ArrayBuffer], { type: "application/zip" }), "AccomplishAI-Weekly-Reports.zip");
      } else {
        saveAs(blob, "AccomplishAI-Weekly-Reports.zip");
      }
      toast.success(`Exported ${reports.length} report${reports.length === 1 ? "" : "s"} to .zip`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to export .zip (${DOCX_MIME}).`);
    } finally {
      setExportingAll(false);
    }
  }

  async function handleCreateReport(opts?: {
    duplicateFromId?: string;
    weekStartDate?: string;
    weekEndDate?: string;
    title?: string;
  }) {
    if (!canCreateReport || creating || duplicatingId) return;

    // Client-side guard: only 1 report allowed per accomplishment report week
    if (opts?.weekStartDate || opts?.weekEndDate) {
      const targetMonIso = getReportWeekMondayIso(opts.weekStartDate, opts.weekEndDate);
      const existing = targetMonIso ? reportByMondayIso.get(targetMonIso) : undefined;
      if (existing) {
        startNavTransition(() => {
          router.push(`/reports/${existing.id}`);
        });
        return;
      }
    }

    if (opts?.duplicateFromId) setDuplicatingId(opts.duplicateFromId);
    else setCreating(true);

    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(opts ?? {}),
      });
      const json = (await res.json()) as {
        report?: { id: string };
        error?: string;
        existingReportId?: string;
        existingReportTitle?: string;
      };
      if (!res.ok || !json.report) {
        if (res.status === 409 && json.existingReportId) {
          toast.error(json.error ?? "A report for this week already exists.", {
            action: {
              label: `Open ${json.existingReportTitle || "existing report"}`,
              href: `/reports/${json.existingReportId}`,
            },
          });
          return;
        }
        throw new Error(json.error ?? "Could not create report.");
      }
      startNavTransition(() => {
        router.push(`/reports/${json.report!.id}`);
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create report.");
    } finally {
      setCreating(false);
      setDuplicatingId(null);
    }
  }

  function startRename(report: ReportSummary) {
    const d = report.structured_data;
    const fallback = [d.date_from, d.date_to].filter(Boolean).join(" – ") || "Untitled Weekly Report";
    setRenamingId(report.id);
    setRenameValue(report.title.trim() || fallback);
  }

  async function saveRename(id: string) {
    const nextTitle = renameValue.trim();
    if (!nextTitle) return;
    setSavingRename(true);
    try {
      const res = await fetch(`/api/reports/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: nextTitle }),
      });
      const json = (await res.json()) as { report?: { title?: string }; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Could not rename report.");
      setReports((prev) => prev.map((r) => (r.id === id ? { ...r, title: json.report?.title ?? nextTitle } : r)));
      setRenamingId(null);
      toast.success("Report renamed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rename failed.");
    } finally {
      setSavingRename(false);
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDelete || deletingId) return;
    const targetId = confirmDelete.id;
    const targetTitle = confirmDelete.title;
    setDeletingId(targetId);
    try {
      const res = await fetch(`/api/reports/${targetId}`, { method: "DELETE" });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "Could not delete report.");
      }
      setReports((prev) => prev.filter((r) => r.id !== targetId));
      setConfirmDelete(null);
      toast.success(`Deleted "${targetTitle}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
      setConfirmDelete(null);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-8">
      {/* Unified Editorial Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-xs text-[#7B7266]">Weekly Reports</span>
            <span className="font-mono text-xs text-[#7B7266] tabular-nums">
              · {reports.length} {maxReports === null ? "saved" : `/ ${maxReports} max`}
            </span>
          </div>
          <h1 className="mt-1 text-2xl sm:text-3xl font-medium tracking-tight text-[#1F1B16]">
            My Weekly Reports
          </h1>
          <p className="mt-1 text-sm text-[#5E554A]">
            Open any sheet to refine entries with Accomplish AI, edit directly, and export to Word
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {exportTemplate && reports.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={() => void handleExportAllZip()}
              title="Download all saved Weekly Accomplishment Reports bundled in a single .zip"
            >
              {exportingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icons8Icon name="archive" className="size-3.5 text-[#1D4ED8]" />}
              <span>{exportingAll ? "Bundling..." : "Export All (.zip)"}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="accent"
            disabled={!canCreateReport || isBusy}
            onClick={() => void handleCreateReport()}
            title={
              nextWeekPreview
                ? `Create Week ${nextWeekPreview.weekNumber} (${nextWeekPreview.fromText} – ${nextWeekPreview.toText})`
                : "Create a brand-new Weekly Report"
            }
          >
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icons8Icon name="add-file" className="size-4" />}
            <span>
              {isCreatingReport
                ? "Creating..."
                : nextWeekPreview
                  ? `New Week ${nextWeekPreview.weekNumber} Report`
                  : "New Report"}
            </span>
          </Button>
        </div>
      </div>

      {/* Top Workspace Strip: OJT Progress + Schedule / Quick Next Week */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <Card className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-[#5E554A]">
              <Icons8Icon name="goal" className="size-4 text-[#7B7266]" />
              <span>OJT Hours Progress</span>
            </span>
            <span className="text-xs font-mono font-medium text-[#1F1B16] tabular-nums">
              <NumberTicker value={ojtStats.completed} /> / {targetOjtHours} hrs ({ojtStats.pct}%)
            </span>
          </div>
          <Progress value={ojtStats.pct} className="h-2" />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5E554A] tabular-nums">
            <span>
              {ojtStats.remaining === 0
                ? "Target OJT hours reached"
                : `${ojtStats.remaining} hrs remaining (~${ojtStats.estWeeksLeft} week${ojtStats.estWeeksLeft === 1 ? "" : "s"} left)`}
            </span>
            <Link href="/profile" className="font-medium text-[#1E40AF] hover:underline">
              Adjust target
            </Link>
          </div>
        </Card>

        <Card className="lg:col-span-5 p-4 sm:p-5 flex flex-col justify-between gap-3 bg-[#F7F4EE]">
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#5E554A]">
                <Icons8Icon name="calendar" className="size-4 text-[#7B7266]" />
                <span>Internship Calendar (Mon–Fri)</span>
              </div>
              <p className="mt-1 text-xs text-[#5E554A] line-clamp-2">
                {startDate
                  ? nextWeekPreview
                    ? `Week 1 started ${normalizeDateToLongFormat(startDate)} · Next up: Week ${nextWeekPreview.weekNumber}`
                    : `Week 1 started ${normalizeDateToLongFormat(startDate)}`
                  : "Pick the date your internship began to auto-calculate Week 1, Week 2, and hours"}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCalendarOpen((v) => !v)}
              className="shrink-0 bg-white"
            >
              {calendarOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              <span>{calendarOpen ? "Hide" : "Calendar"}</span>
            </Button>
          </div>

          {nextWeekPreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E6DFD3]">
              <span className="font-mono text-xs text-[#1F1B16] tabular-nums truncate">
                {nextWeekPreview.fromText} – {nextWeekPreview.toText}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!canCreateReport || isBusy}
                onClick={() =>
                  void handleCreateReport({
                    weekStartDate: nextWeekPreview.fromText,
                    weekEndDate: nextWeekPreview.toText,
                    title: `Week ${nextWeekPreview.weekNumber}`,
                  })
                }
                className="bg-white border border-[#D9D2C5]"
              >
                <Icons8Icon name="add-file" className="size-3.5 text-[#1D4ED8]" />
                <span>Create Week {nextWeekPreview.weekNumber}</span>
              </Button>
            </div>
          )}
        </Card>
      </div>

      {/* Expandable Internship Calendar Drawer Card */}
      {calendarOpen && (
        <Card className="overflow-hidden">
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5E554A] mb-1">
                  Week 1 Start Date
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    type="date"
                    value={startDate ?? ""}
                    disabled={isBusy}
                    onChange={(e) => void saveAnchorDate(e.target.value)}
                    className="bg-white"
                  />
                </div>
                <p className="mt-1.5 text-xs text-[#5E554A]">
                  If you began Monday <strong className="font-medium text-[#1F1B16]">November 9</strong>, Week 1 is{" "}
                  <strong className="font-medium text-[#1F1B16]">Nov 9 – Nov 13</strong> and Week 2 is{" "}
                  <strong className="font-medium text-[#1F1B16]">Nov 16 – Nov 20</strong>
                </p>
              </div>

              {nextWeekPreview && (
                <div className="rounded-xl border border-[#C7D7FE] bg-[#EFF4FF] p-3 space-y-2">
                  <p className="text-xs font-medium text-[#1E40AF]">
                    Next Report: Week {nextWeekPreview.weekNumber}
                  </p>
                  <p className="text-xs text-[#1F1B16] tabular-nums">
                    {nextWeekPreview.fromText} – {nextWeekPreview.toText}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="accent"
                    disabled={!canCreateReport || isBusy}
                    onClick={() =>
                      void handleCreateReport({
                        weekStartDate: nextWeekPreview.fromText,
                        weekEndDate: nextWeekPreview.toText,
                        title: `Week ${nextWeekPreview.weekNumber}`,
                      })
                    }
                    className="w-full"
                  >
                    {isCreatingReport ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <span className="inline-flex size-4.5 items-center justify-center rounded bg-white/95">
                        <Icons8Icon name="add-file" className="size-3.5" />
                      </span>
                    )}
                    <span>{isCreatingReport ? "Creating..." : `Create Week ${nextWeekPreview.weekNumber} Report`}</span>
                  </Button>
                </div>
              )}
            </div>

            <div className={`lg:col-span-7 rounded-xl border border-[#E6DFD3] bg-white p-3.5 ${isBusy ? "pointer-events-none opacity-60" : ""}`}>
              <InternshipCalendar
                mode={startDate ? "week" : "anchor"}
                startDateIso={startDate}
                coveredFromTexts={coveredFromTexts}
                holidayMondays={holidayMondays}
                onToggleHolidayWeek={(monIso) => void toggleHolidayWeek(monIso)}
                onSelectAnchor={(iso) => void saveAnchorDate(iso)}
                onSelectWeek={(wk) => {
                  const existing = !wk.isCustom ? reportByMondayIso.get(wk.mondayIso) : undefined;
                  if (existing) {
                    startNavTransition(() => {
                      router.push(`/reports/${existing.id}`);
                    });
                    return;
                  }
                  void handleCreateReport({
                    weekStartDate: wk.fromText,
                    weekEndDate: wk.toText,
                    title: wk.weekNumber ? `Week ${wk.weekNumber}` : undefined,
                  });
                }}
              />
            </div>
          </div>
        </Card>
      )}

      {reports.length > 0 && (
        <Card className="p-3.5 sm:p-4 space-y-3">
          {/* Top toolbar: Search + Status + Sort */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-0 sm:max-w-md">
              <Icons8Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-[#7B7266]" />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search reports, dates, or notes"
                className="bg-[#F7F4EE] focus:bg-white pl-10 h-9"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5">
              <div className="flex items-center gap-1">
                {(["all", "ready", "draft"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium capitalize cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors ${statusFilter === st
                      ? "border-[#1F1B16] bg-[#1F1B16] text-[#F7F4EE]"
                      : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#F3EFE7]"
                      }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <select
                aria-label="Sort reports"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="h-9 sm:h-8 rounded-lg border border-[#D9D2C5] bg-white px-2.5 text-xs font-medium text-[#1F1B16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] cursor-pointer"
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="week_asc">By Week Date</option>
              </select>
            </div>
          </div>

          {/* Week filter strip: horizontal scroll on phones, tidy wrap on tablets/desktops */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap sm:overflow-visible pt-2.5 border-t border-[#E6DFD3]">
            <span className="text-xs font-medium text-[#7B7266] mr-0.5 shrink-0">
              Week:
            </span>
            <button
              type="button"
              onClick={() => setWeekFilter("all")}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors ${weekFilter === "all"
                ? "border-[#1D4ED8] bg-[#EEF4FF] text-[#1E40AF]"
                : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#F3EFE7]"
                }`}
            >
              <span>All weeks</span>
              <span className="font-mono text-xs text-[#7B7266] tabular-nums">{reports.length}</span>
            </button>
            {weekCategories.map(({ meta, count }) => {
              const active = weekFilter === meta.key;
              return (
                <button
                  key={meta.key}
                  type="button"
                  onClick={() => setWeekFilter(active ? "all" : meta.key)}
                  title={`${meta.rangeText} (${count} report${count === 1 ? "" : "s"})`}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors ${active
                    ? "border-[#1D4ED8] bg-[#EEF4FF] text-[#1E40AF]"
                    : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#F3EFE7]"
                    }`}
                >
                  <Icons8Icon name="calendar" className="size-3.5 text-[#7B7266]" />
                  <span>{meta.label}</span>
                  {meta.mondayIso !== null && (
                    <span className="font-mono text-xs text-[#14532D] tabular-nums">1/1</span>
                  )}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {reports.length === 0 ? (
        <Card className="border-dashed border-[#D9D2C5] p-10 text-center space-y-3">
          <div className="mx-auto flex size-13 items-center justify-center rounded-xl bg-[#EFE9DF]">
            <Icons8Icon name="document" className="size-8" />
          </div>
          <div>
            <p className="text-sm font-medium text-[#1F1B16]">No reports created yet</p>
            <p className="mt-1 text-xs text-[#5E554A]">
              Create your first Weekly Accomplishment Report to draft tasks with AI and export to Word
            </p>
          </div>
          <div>
            <Button
              type="button"
              variant="accent"
              disabled={!canCreateReport || isBusy}
              onClick={() => void handleCreateReport()}
            >
              {isCreatingReport ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <span className="inline-flex size-5 items-center justify-center rounded bg-white/95">
                  <Icons8Icon name="add-file" className="size-4" />
                </span>
              )}
              <span>{isCreatingReport ? "Creating…" : "Create First Report"}</span>
            </Button>
          </div>
        </Card>
      ) : visibleReports.length === 0 ? (
        <Card className="border-dashed border-[#D9D2C5] p-8 text-center">
          <p className="text-sm font-medium text-[#1F1B16]">No matching reports found</p>
        </Card>
      ) : (
        <div
          aria-busy={isBusy}
          className={`space-y-5 transition-opacity ${isCreatingReport ? "pointer-events-none opacity-70" : ""}`}
        >
          {groupedVisibleReports.map((group) => (
            <section key={group.meta.key} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DFD3] pb-1.5">
                <div className="flex items-center gap-2">
                  <Icons8Icon name="calendar" className="size-4 text-[#7B7266]" />
                  <h2 className="text-xs font-medium text-[#1F1B16]">
                    {group.meta.label}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[#7B7266] hidden sm:inline tabular-nums">{group.meta.rangeText}</span>
                  <span
                    className={`font-mono text-xs tabular-nums ${group.meta.mondayIso ? "text-[#14532D]" : "text-[#6B4E16]"}`}
                  >
                    {group.meta.mondayIso
                      ? `${group.items.length}/1 week`
                      : `${group.items.length} unscheduled`}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5">
                {group.items.map((report) => {
                  const d = report.structured_data;
                  const dateFallback = [d.date_from, d.date_to].filter(Boolean).join(" – ") || "Untitled Weekly Report";
                  const displayTitle = report.title.trim() || dateFallback;
                  const wkNum = resolveWeekNumber(startDate, d.date_from ?? "", holidayMondays);
                  const ready = isReportReady(d);
                  const created = new Date(report.created_at).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  });
                  const isRenaming = renamingId === report.id;

                  // Resolve immediate next non-holiday week to avoid duplicate creation per week
                  const currentMonIso = getReportWeekMondayIso(d.date_from, d.date_to);
                  let nextMonDate = currentMonIso ? parseIsoDate(currentMonIso) : null;
                  if (nextMonDate) {
                    const holSet = new Set(holidayMondays);
                    for (let step = 1; step <= 26; step++) {
                      const candidate = addDays(nextMonDate, step * 7);
                      if (!holSet.has(toIsoDate(candidate))) {
                        nextMonDate = candidate;
                        break;
                      }
                    }
                  }
                  const nextMonIso = nextMonDate ? toIsoDate(nextMonDate) : null;
                  const nextRange = nextMonIso ? formatWeekRangeFromMondayIso(nextMonIso) : null;
                  const nextExisting = nextMonIso ? reportByMondayIso.get(nextMonIso) : undefined;
                  const nextWkNum = nextRange ? resolveWeekNumber(startDate, nextRange.fromText, holidayMondays) : null;

                  return (
                    <Card
                      key={report.id}
                      className="p-4 sm:p-4.5 space-y-3 hover:border-[#D9CFC0] transition-colors"
                    >
                      {/* Top Header & Metadata */}
                      <div className="min-w-0 space-y-1.5">
                        {isRenaming ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void saveRename(report.id);
                            }}
                            className="flex flex-wrap items-center gap-1.5"
                          >
                            <Input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              maxLength={120}
                              autoFocus
                              placeholder="Enter report title..."
                              className="h-8 max-w-sm border-[#1D4ED8]"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              disabled={savingRename || !renameValue.trim() || renameValue.trim() === displayTitle}
                              title="Save title"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Save</span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setRenamingId(null)}
                              title="Cancel"
                            >
                              <X className="h-3.5 w-3.5" />
                              <span>Cancel</span>
                            </Button>
                          </form>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`size-1.5 rounded-full shrink-0 ${ready ? "bg-[#16A34A]" : "bg-[#1D4ED8]"}`}
                              />
                              <Link
                                href={`/reports/${report.id}`}
                                className="text-sm sm:text-base font-medium text-[#1F1B16] hover:text-[#1E40AF] transition-colors truncate"
                              >
                                {displayTitle}
                              </Link>
                              <button
                                type="button"
                                onClick={() => startRename(report)}
                                className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-[#7B7266] hover:bg-[#EFE9DF] hover:text-[#1F1B16] transition-colors cursor-pointer"
                                title="Rename report"
                              >
                                <Icons8Icon name="edit" className="size-3" />
                                <span className="sr-only sm:not-sr-only">Rename</span>
                              </button>
                            </div>

                            <span className="font-mono text-xs text-[#7B7266] tabular-nums pl-3.5 sm:pl-0 shrink-0">
                              {wkNum !== null ? `Week ${wkNum} · ` : ""}
                              {ready ? "Ready" : "Draft"}
                              {d.office ? ` · ${d.office}` : ""}
                              {d.hours_this_week
                                ? ` · ${d.hours_this_week} hrs${d.total_hours_worked ? ` (${d.total_hours_worked} total)` : ""}`
                                : ""}
                            </span>
                          </div>
                        )}

                        <p className="inline-flex flex-wrap items-center gap-1.5 text-xs text-[#5E554A] pl-3.5">
                          <Icons8Icon name="calendar" className="size-3.5 text-[#7B7266]" />
                          <span>Created {created}</span>
                          {d.intern_name_last_first ? <span>· {d.intern_name_last_first}</span> : null}
                          {[d.date_from, d.date_to].filter(Boolean).length > 0 ? (
                            <span>· {[d.date_from, d.date_to].filter(Boolean).join(" – ")}</span>
                          ) : null}
                        </p>
                        {report.raw_notes && (
                          <p className="text-xs text-[#5E554A] line-clamp-2 pl-3.5">{report.raw_notes}</p>
                        )}
                      </div>

                      {/* Responsive Two-Group Action Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#E6DFD3]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/reports/${report.id}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1F1B16] px-3 text-xs font-medium text-[#F7F4EE] hover:bg-[#352F27] active:scale-[0.98] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                          >
                            <OpenLinkContent />
                          </Link>

                          {exportTemplate && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => setPreviewReport(report)}
                                title="Preview 1-page Word document without leaving My Reports"
                              >
                                <Icons8Icon name="eye" className="size-3.5 text-[#1D4ED8]" />
                                <span>Preview</span>
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void handleQuickDownload(report, displayTitle)}
                                title="Download filled .docx file directly"
                              >
                                {downloadingId === report.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Icons8Icon name="download" className="size-3.5 text-[#5E554A]" />
                                )}
                                <span>{downloadingId === report.id ? "Saving..." : "Download"}</span>
                              </Button>
                            </>
                          )}

                          {nextExisting ? (
                            <Link
                              href={`/reports/${nextExisting.id}`}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D9D2C5] bg-white px-3 text-xs font-medium text-[#5E554A] hover:bg-[#EFE9DF] active:scale-[0.98] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                              title="Only 1 report per week — open the existing next week's report"
                            >
                              <ExternalLink className="h-3.5 w-3.5 text-[#7B7266]" />
                              <span>{nextWkNum ? `Open Week ${nextWkNum}` : "Next Week Exists"}</span>
                            </Link>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={!canCreateReport || isBusy}
                              onClick={() =>
                                void handleCreateReport({
                                  duplicateFromId: report.id,
                                  ...(nextRange
                                    ? {
                                      weekStartDate: nextRange.fromText,
                                      weekEndDate: nextRange.toText,
                                      title: nextWkNum ? `Week ${nextWkNum}` : undefined,
                                    }
                                    : {}),
                                })
                              }
                              title="Create next week's report keeping your name and office defaults"
                            >
                              {duplicatingId === report.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CopyPlus className="h-3.5 w-3.5 text-[#1D4ED8]" />
                              )}
                              <span>
                                {duplicatingId === report.id
                                  ? "Creating..."
                                  : nextWkNum
                                    ? `Create Week ${nextWkNum}`
                                    : "Next Week"}
                              </span>
                            </Button>
                          )}
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          onClick={() => setConfirmDelete({ id: report.id, title: displayTitle })}
                          disabled={isBusy}
                          className="ml-auto"
                        >
                          <Icons8Icon name="trash" className="size-3.5" />
                          <span className="hidden sm:inline">{deletingId === report.id ? "Deleting..." : "Delete"}</span>
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Quick Document Preview Modal directly from My Reports */}
      {exportTemplate && previewReport && (
        <QuickDocxPreviewModal
          open={previewReport !== null}
          onOpenChange={(open) => {
            if (!open) setPreviewReport(null);
          }}
          templateId={exportTemplate.templateId}
          templateVersion={exportTemplate.templateVersion}
          fields={exportTemplate.fields}
          data={previewReport.structured_data}
          reportTitle={previewReport.title.trim() || undefined}
          cachedTemplateBytes={cachedTemplateBytes}
          onTemplateBytesLoaded={setCachedTemplateBytes}
        />
      )}

      {/* System Delete Confirmation Modal (replaces native browser confirm) */}
      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deletingId) setConfirmDelete(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-200">
                  <Icons8Icon name="trash" className="size-4" />
                </span>
                <div>
                  <DialogTitle>Delete Weekly Report?</DialogTitle>
                  <DialogDescription>
                    This permanently deletes{" "}
                    <strong className="font-medium text-[#1F1B16]">{confirmDelete?.title}</strong> and its AI conversation
                  </DialogDescription>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDelete(null)}
                aria-label="Close confirmation"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(deletingId)}
              onClick={() => setConfirmDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(deletingId)}
              onClick={() => void handleConfirmDelete()}
              className="bg-red-600 text-white border-red-600 hover:bg-red-700"
            >
              {deletingId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icons8Icon name="trash" className="size-3.5" />}
              <span>{deletingId ? "Deleting..." : "Delete Report"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
