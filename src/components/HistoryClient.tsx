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
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { fetchCachedTemplateBytes, prefetchTemplatePreview } from "@/lib/docx/client-cache";
import { exportReportToSinglePagePdf } from "@/lib/docx/export-pdf";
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
import { getNonWorkingWeekMondays, updateCalendarDay, type CalendarDay } from "@/lib/internship-calendar";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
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
      <span>{pending ? "Opening..." : "Open"}</span>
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
  canCreateReport,
  initialStartDate = null,
  initialHolidayMondays = [],
  initialCalendarDays = [],
  targetOjtHours = 486,
  exportTemplate = null,
  profileSnapshot,
}: {
  initialReports: ReportSummary[];
  maxReports?: number | null;
  canCreateReport: boolean;
  initialStartDate?: string | null;
  initialHolidayMondays?: string[];
  initialCalendarDays?: CalendarDay[];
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
  const online = useOnline();
  const [reports, setReports] = useState<ReportSummary[]>(initialReports);
  const [startDate, setStartDate] = useState<string | null>(initialStartDate);
  const [legacyHolidays, setLegacyHolidays] = useState(initialHolidayMondays);
  const [calendarDays, setCalendarDays] = useState(initialCalendarDays);
  const holidayMondays = useMemo(() => getNonWorkingWeekMondays(legacyHolidays, calendarDays), [legacyHolidays, calendarDays]);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [weeksBarOpen, setWeeksBarOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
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
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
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
    Boolean(downloadingPdfId) ||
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

  async function persistCalendarDefaults(nextStartIso: string | null, nextHolidays: string[], nextDays: CalendarDay[]) {
    if (savingAnchor || !online) return false;
    setSavingAnchor(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          internship_start_date: nextStartIso,
          holiday_mondays: nextHolidays,
          calendar_days: nextDays,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Could not update your calendar. Please try again.");
      }
      setStartDate(nextStartIso);
      setLegacyHolidays(nextHolidays);
      setCalendarDays(nextDays);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save calendar. Please try again.");
      return false;
    } finally {
      setSavingAnchor(false);
    }
  }

  async function saveAnchorDate(isoDate: string) {
    if (await persistCalendarDefaults(isoDate || null, legacyHolidays, calendarDays)) {
      toast.success("Internship start date updated.");
    }
  }

  async function saveHolidayWeek(mondayIso: string) {
    const saved = await persistCalendarDefaults(startDate, [...legacyHolidays, mondayIso].sort(), calendarDays);
    if (saved) toast.success("Monday through Friday marked as days off.");
    return saved;
  }

  async function removeHolidayWeek(mondayIso: string) {
    if (await persistCalendarDefaults(startDate, legacyHolidays.filter((date) => date !== mondayIso), calendarDays)) {
      toast.success("Holiday week removed.");
    }
  }

  async function saveCalendarDay(date: string, entry: CalendarDay | null) {
    const saved = await persistCalendarDefaults(startDate, legacyHolidays, updateCalendarDay(calendarDays, date, entry));
    if (saved) toast.success(entry ? "Calendar date saved." : "Calendar entry removed.");
    return saved;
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

  async function handleQuickDownloadPdf(report: ReportSummary, displayTitle: string) {
    if (!exportTemplate || isBusy) return;
    setDownloadingPdfId(report.id);
    try {
      const bytes = await loadTemplateBytes();
      const customTexts = resolveTemplateTexts(exportTemplate.fields);
      const filled = fillTemplate(bytes, report.structured_data, exportTemplate.fields, customTexts);
      const savedName = await exportReportToSinglePagePdf({
        filledBytes: filled,
        customTexts,
        data: report.structured_data,
        reportTitle: displayTitle,
      });
      toast.success(`Downloaded single-page PDF ${savedName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export PDF.");
    } finally {
      setDownloadingPdfId(null);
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
    if (!canCreateReport || creating || duplicatingId || !online) return;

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
        signal: AbortSignal.timeout(20000),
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
      toast.success("Report created. Add your notes or edit the fields.");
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
      <div className="workspace-surface flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 sm:p-6">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1F1B16]">
            My Weekly Reports
          </h1>
          <p className="mt-1 text-sm text-[#5E554A]">
            Open a sheet to draft with AI, edit entries, or export to Word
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
              {exportingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icons8Icon name="archive" className="size-4" />}
              <span>{exportingAll ? "Bundling..." : "Export .zip"}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="accent"
            disabled={!canCreateReport || isBusy || !online}
            onClick={() => void handleCreateReport()}
            title={
              nextWeekPreview
                ? `Create Week ${nextWeekPreview.weekNumber} (${nextWeekPreview.fromText} – ${nextWeekPreview.toText})`
                : "Create a brand-new Weekly Report"
            }
          >
            {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            <span>
              {isCreatingReport
                ? "Creating..."
                : nextWeekPreview
                  ? `New Week ${nextWeekPreview.weekNumber}`
                  : "New Report"}
            </span>
          </Button>
        </div>
      </div>

      {isCreatingReport && <RequestProgress label="Preparing your report…" slowLabel="Still preparing your report. Keep this page open while it loads." />}

      {/* Compact OJT Progress + Collapsible Schedule Bar */}
      <Card className="p-3.5 sm:px-5 sm:py-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex-1 min-w-0 flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1F1B16] shrink-0">
              <Icons8Icon name="goal" className="size-4.5" />
              <span className="font-mono tabular-nums">
                <NumberTicker value={ojtStats.completed} /> / {targetOjtHours}h ({ojtStats.pct}%)
              </span>
            </span>
            <Progress value={ojtStats.pct} className="h-1.5 flex-1 min-w-[110px] max-w-xs" />
            <span className="text-xs text-[#5E554A] tabular-nums hidden sm:inline">
              {ojtStats.remaining === 0
                ? "Target reached"
                : `${ojtStats.remaining}h left · ~${ojtStats.estWeeksLeft} wk${ojtStats.estWeeksLeft === 1 ? "" : "s"}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link href="/profile" className="text-xs font-medium text-[#1E40AF] hover:underline px-1">
              Target
            </Link>
            <Button
              type="button"
              size="sm"
              variant={calendarOpen ? "secondary" : "outline"}
              aria-expanded={calendarOpen}
              aria-controls="report-calendar"
              onClick={() => setCalendarOpen((v) => !v)}
            >
              <Icons8Icon name="calendar" className="size-4" />
              <span>
                {calendarOpen ? "Hide Calendar" : "Internship Calendar"}
              </span>
              {calendarOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </Button>
          </div>
        </div>

        {/* Expandable Internship Calendar Drawer */}
        {calendarOpen && (
          <div id="report-calendar" className="pt-3 border-t border-[#E6DFD3] grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-4 space-y-2.5">
              <label htmlFor="history-start-date" className="block text-xs font-medium text-[#5E554A]">
                Week 1 Start Date
              </label>
              <Input
                id="history-start-date"
                type="date"
                value={startDate ?? ""}
                disabled={isBusy}
                onChange={(e) => void saveAnchorDate(e.target.value)}
                className="bg-[#F7F4EE] focus:bg-white"
              />
              {savingAnchor && <RequestProgress label="Saving calendar…" slowLabel="Waiting for your calendar to sync." />}
              <p className="text-xs text-[#5E554A] leading-relaxed">
                {startDate
                  ? `Week 1 starts ${normalizeDateToLongFormat(startDate)}. Click any calendar week to open or create its sheet.`
                  : "Pick your Week 1 Monday to auto-label Week 1, Week 2, and working hours."}
              </p>
            </div>

            <div className={`lg:col-span-8 rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] p-3 ${isBusy ? "pointer-events-none opacity-60" : ""}`}>
              <InternshipCalendar
                mode={startDate ? "week" : "anchor"}
                startDateIso={startDate}
                coveredFromTexts={coveredFromTexts}
                holidayMondays={legacyHolidays}
                calendarDays={calendarDays}
                saving={savingAnchor || !online}
                onChangeDay={saveCalendarDay}
                onSaveHolidayWeek={saveHolidayWeek}
                onRemoveHolidayWeek={(monIso) => void removeHolidayWeek(monIso)}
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
        )}
      </Card>

      {reports.length > 0 && (
        <div className="space-y-2.5">
          {/* Compact Search + Filter Strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="relative flex-1 min-w-0 sm:max-w-sm">
              <Icons8Icon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4" />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search reports or notes"
                placeholder="Search reports or notes"
                className="bg-white pl-9 h-9"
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
                      : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#EFE9DF]"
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
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="week_asc">By Week</option>
              </select>

              {weekCategories.length > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant={weeksBarOpen || weekFilter !== "all" ? "secondary" : "outline"}
                  onClick={() => setWeeksBarOpen((v) => !v)}
                >
                  <span>{weekFilter === "all" ? "Weeks" : "Week Filter"}</span>
                  {weeksBarOpen || weekFilter !== "all" ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                </Button>
              )}
            </div>
          </div>

          {/* Collapsible Week filter strip */}
          {(weeksBarOpen || weekFilter !== "all") && weekCategories.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap sm:overflow-visible">
              <button
                type="button"
                onClick={() => setWeekFilter("all")}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${weekFilter === "all"
                  ? "border-[#1D4ED8] bg-[#EEF4FF] text-[#1E40AF]"
                  : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#EFE9DF]"
                  }`}
              >
                <span>All</span>
                <span className="font-mono text-xs text-[#7B7266] tabular-nums">{reports.length}</span>
              </button>
              {weekCategories.map(({ meta }) => {
                const active = weekFilter === meta.key;
                return (
                  <button
                    key={meta.key}
                    type="button"
                    onClick={() => setWeekFilter(active ? "all" : meta.key)}
                    title={meta.rangeText}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${active
                      ? "border-[#1D4ED8] bg-[#EEF4FF] text-[#1E40AF]"
                      : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#EFE9DF]"
                      }`}
                  >
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {reports.length === 0 ? (
        <Card className="border-dashed border-[#D9D2C5] p-10 text-center space-y-3">
          <Icons8Icon name="document" className="mx-auto size-10" />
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
              {isCreatingReport ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              <span>{isCreatingReport ? "Creating…" : "New Report"}</span>
            </Button>
          </div>
        </Card>
      ) : visibleReports.length === 0 ? (
        <Card className="border-dashed border-[#D9D2C5] p-8 text-center">
          <p className="text-base font-semibold text-[#1F1B16]">No matching reports</p>
          <p className="mt-1 text-sm text-[#5E554A]">Try a shorter search or reset the filters to see all reports.</p>
          <Button className="mt-4" type="button" variant="outline" onClick={() => {
            setQuery("");
            setStatusFilter("all");
            setWeekFilter("all");
          }}>Clear search and filters</Button>
        </Card>
      ) : (
        <div
          aria-busy={isBusy}
          className={`space-y-4 transition-opacity ${isCreatingReport ? "pointer-events-none opacity-70" : ""}`}
        >
          {groupedVisibleReports.map((group) => (
            <section key={group.meta.key} className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1.5">
                  <Icons8Icon name="calendar" className="size-4" />
                  <h2 className="text-xs font-medium text-[#1F1B16]">
                    {group.meta.shortLabel}
                  </h2>
                </div>
                <span className="font-mono text-xs text-[#7B7266] tabular-nums">{group.meta.rangeText}</span>
              </div>

              <div className="space-y-2">
                {group.items.map((report) => {
                  const d = report.structured_data;
                  const wkNum = resolveWeekNumber(startDate, d.date_from ?? "", holidayMondays);
                  const dateFallback = [d.date_from, d.date_to].filter(Boolean).join(" – ") || "Untitled Weekly Report";
                  const displayTitle = report.title.trim() || (wkNum !== null ? `Week ${wkNum}` : dateFallback);
                  const ready = isReportReady(d);
                  const isDetailsOpen = Boolean(expandedIds[report.id]);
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
                  const hasExtraDetails = Boolean(report.raw_notes || d.intern_name_last_first || d.office);

                  return (
                    <Card
                      key={report.id}
                      className="p-3.5 sm:p-4 space-y-2.5 hover:border-[#D9CFC0] transition-colors"
                    >
                      {/* Clean Title + Single Summary Line */}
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
                          <div className="flex flex-wrap items-center justify-between gap-2">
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
                                className="inline-flex shrink-0 items-center justify-center rounded-md p-1 text-[#7B7266] hover:bg-[#EFE9DF] hover:text-[#1F1B16] transition-colors cursor-pointer"
                                title="Rename report"
                                aria-label="Rename report"
                              >
                                <Icons8Icon name="edit" className="size-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-xs text-[#5E554A] tabular-nums">
                                <span className={ready ? "text-[#14532D] font-medium" : "text-[#6B4E16]"}>
                                  {ready ? "Ready" : "Draft"}
                                </span>
                                {d.hours_this_week ? ` · ${d.hours_this_week}h` : ""}
                              </span>

                              {hasExtraDetails && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedIds((prev) => ({ ...prev, [report.id]: !prev[report.id] }))
                                  }
                                  className="inline-flex items-center gap-0.5 rounded-md border border-[#E6DFD3] bg-[#F7F4EE] px-2 py-0.5 text-[11px] font-medium text-[#5E554A] hover:bg-[#EFE9DF] cursor-pointer"
                                >
                                  <span>{isDetailsOpen ? "Hide" : "Details"}</span>
                                  {isDetailsOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {isDetailsOpen && (
                          <div className="rounded-lg bg-[#F7F4EE] border border-[#E6DFD3] px-3 py-2 space-y-1 text-xs text-[#5E554A]">
                            <p className="flex flex-wrap items-center gap-1.5">
                              <span>Created {created}</span>
                              {d.office ? <span>· {d.office}</span> : null}
                              {d.intern_name_last_first ? <span>· {d.intern_name_last_first}</span> : null}
                              {d.total_hours_worked ? <span>· {d.total_hours_worked} total hrs</span> : null}
                            </p>
                            {report.raw_notes && (
                              <p className="text-[#1F1B16] line-clamp-3">{report.raw_notes}</p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Concise Action Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E6DFD3]">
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
                                title="Preview Word document"
                              >
                                <Icons8Icon name="eye" className="size-4" />
                                <span>Preview</span>
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void handleQuickDownload(report, displayTitle)}
                                title="Download .docx"
                              >
                                {downloadingId === report.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Icons8Icon name="download" className="size-4" />
                                )}
                                <span>{downloadingId === report.id ? "Saving..." : ".docx"}</span>
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void handleQuickDownloadPdf(report, displayTitle)}
                                title="Export 1-page Letter PDF"
                              >
                                {downloadingPdfId === report.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Icons8Icon name="pdf" className="size-4" />
                                )}
                                <span>{downloadingPdfId === report.id ? "PDF..." : ".pdf"}</span>
                              </Button>
                            </>
                          )}

                          {!nextExisting && (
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
                              title="Duplicate defaults into next week"
                            >
                              {duplicatingId === report.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CopyPlus className="size-3.5 text-[#1D4ED8]" />
                              )}
                              <span>
                                {duplicatingId === report.id
                                  ? "Creating..."
                                  : nextWkNum
                                    ? `+ Week ${nextWkNum}`
                                    : "Duplicate"}
                              </span>
                            </Button>
                          )}
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDelete({ id: report.id, title: displayTitle })}
                          disabled={isBusy}
                          aria-label={`Delete ${displayTitle}`}
                          title="Delete report"
                          className="ml-auto text-[#7B7266] hover:text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="size-3.5" />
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
                <Icons8Icon name="trash" className="size-6 shrink-0" />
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
              {deletingId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              <span>{deletingId ? "Deleting..." : "Delete"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
