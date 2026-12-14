"use client";

import { Sticker } from "./Sticker";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link, { useLinkStatus } from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { saveAs } from "file-saver";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  Loader2,
  Trash2,
  X,
} from "@/components/icons/UiIcons";
import { AppIcon } from "@/components/icons/AppIcon";
import { fetchCachedTemplateBytes } from "@/lib/docx/client-cache";
import dynamic from "next/dynamic";
import type { ReportArchiveFormat } from "@/lib/docx/report-archive";
import { resolveTemplateTexts, type DetectedField } from "@/lib/docx/types";
import {
  addDays,
  formatWeekRangeFromMondayIso,
  getReportWeekMondayIso,
  inferNextWeekRange,
  normalizeDateToLongFormat,
  parseDisplayDate,
  parseIsoDate,
  resolveWeekCategory,
  resolveWeekNumber,
  toIsoDate,
  type ReportWeekCategory,
} from "@/lib/internship-calendar";
import { applySavedReport, listenForReports } from "@/lib/report-updates";
import { InternshipProgress } from "./InternshipProgress";
import { calculateOjtProgress, isReportReady } from "@/lib/ojt-progress";
import { DAYS, type ReportData } from "@/lib/report-schema";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { PwaInstallButton } from "@/components/PwaInstall";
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
import { ReportIntegrityButton } from "./ReportIntegrityButton";

const IlearnDialog = dynamic(() => import("./IlearnDialog").then(m => m.IlearnDialog));
const QuickDocxPreviewModal = dynamic(() => import("./QuickDocxPreviewModal").then(m => m.QuickDocxPreviewModal), {
  loading: () => <p role="status">Opening preview…</p>,
});


export interface ReportSummary {
  id: string;
  title: string;
  raw_notes: string;
  structured_data: Partial<ReportData>;
  created_at: string;
  updated_at: string;
}

type SortMode = "updated" | "newest" | "oldest" | "week_asc";
type StatusFilter = "all" | "ready" | "draft";

async function fetchAllReportsForArchive(signal: AbortSignal) {
  type ExportReport = Pick<ReportSummary, "title" | "structured_data">;
  const reports: ExportReport[] = [];
  const params = new URLSearchParams({ view: "archive" });
  for (;;) {
    const response = await fetch(`/api/reports?${params}`, { cache: "no-store", signal });
    const result = await response.json() as { reports?: ExportReport[]; next?: string | null; error?: string };
    if (!response.ok || !result.reports) throw new Error(result.error ?? "Could not load all saved reports.");
    reports.push(...result.reports);
    if (!result.next) return reports;
    params.set("after", result.next);
  }
}

const periodDates = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

function reportPeriod(range: string) {
  const dates = /^(\d{4}-\d\d-\d\d)\s*[–-]\s*(\d{4}-\d\d-\d\d)$/.exec(range);
  if (!dates) return range;
  const from = Date.parse(dates[1]);
  const to = Date.parse(dates[2]);
  return Number.isFinite(from) && to >= from ? periodDates.formatRange(from, to) : range;
}

function OpenReportIcon() {
  const { pending } = useLinkStatus();
  return pending
    ? <Loader2 aria-label="Opening report" role="status" className="size-4 shrink-0 animate-spin" />
    : <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-brand" strokeWidth={1.8} />;
}

export function HistoryClient({
  initialIlearnId,
  todayIso,
  initialReports,
  archiveNeedsMoreReports = false,
  canCreateReport,
  initialStartDate = null,
  initialHolidayMondays = [],
  initialCalendarDays = [],
  targetOjtHours = 486,
  exportTemplate = null,
  profileSnapshot,
}: {
  initialIlearnId?:string;
  todayIso: string;
  initialReports: ReportSummary[];
  archiveNeedsMoreReports?: boolean;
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
  const [ilearnId, setIlearnId] = useState<string | null>(initialIlearnId??null);
  const [previewReport, setPreviewReport] = useState<ReportSummary | null>(null);
  const [reports, setReports] = useState<ReportSummary[]>(initialReports);
  useEffect(() => listenForReports((update) => {
    setReports((rows) => applySavedReport(rows, update));
    setPreviewReport((row) => row ? applySavedReport([row], update)[0] : null);
  }), []);
  const ilearnReport = ilearnId ? reports.find(row => row.id === ilearnId) : undefined;
  const [serverReports, setServerReports] = useState(initialReports);
  if (serverReports !== initialReports) {
    setServerReports(initialReports);
    setReports(initialReports);
  }
  const [startDate, setStartDate] = useState<string | null>(initialStartDate);
  const [legacyHolidays, setLegacyHolidays] = useState(initialHolidayMondays);
  const [calendarDays, setCalendarDays] = useState(initialCalendarDays);
  const holidayMondays = useMemo(() => getNonWorkingWeekMondays(legacyHolidays, calendarDays), [legacyHolidays, calendarDays]);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [savingAnchor, setSavingAnchor] = useState(false);

  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [weekFilter, setWeekFilter] = useState<string>("all");
  const [filteredZip, setFilteredZip] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveProgress, setArchiveProgress] = useState<{ format: ReportArchiveFormat; completed: number; total: number } | null>(null);
  const archiveController = useRef<AbortController | null>(null);

  const [creating, setCreating] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [isNavPending, startNavTransition] = useTransition();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [cachedTemplateBytes, setCachedTemplateBytes] = useState<ArrayBuffer | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  const isCreatingReport = creating || Boolean(duplicatingId) || isNavPending;
  const isBusy =
    isCreatingReport ||
    archiveProgress !== null ||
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

  const periodLabel = nextWeekPreview && nextWeekPreview.fridayIso < todayIso
    ? "Earliest missing week"
    : nextWeekPreview && nextWeekPreview.mondayIso <= todayIso
      ? "This reporting week"
      : "Next reporting week";

  useEffect(() => () => archiveController.current?.abort(), []);

  const progress = useMemo(() => calculateOjtProgress({
    startIso: startDate, todayIso, reports, holidayMondays, calendarDays,
    target: targetOjtHours, dailyHours: profileSnapshot?.default_daily_hours ?? 8,
  }), [startDate, todayIso, reports, holidayMondays, calendarDays, targetOjtHours, profileSnapshot?.default_daily_hours]);
  const resume = reports.filter((r) => !isReportReady(r.structured_data)).sort((a,b) => b.updated_at.localeCompare(a.updated_at))[0];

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
        d.new_trainings, d.problems_encountered, d.solutions_done,
        ...DAYS.map((day) => d[`${day}_accomplishments`]),
        resolveWeekCategory({ dateFrom: d.date_from, dateTo: d.date_to, startDateIso: startDate, holidayMondays }).label,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });

    if (sortMode === "updated") return list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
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
      const { defaultReportFileName, DOCX_MIME, fillTemplate } = await import("@/lib/docx/fill");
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

  async function makePdfOptions(report: ReportSummary, reportTitle: string) {
    if (!exportTemplate) throw new Error("Choose a report template before exporting.");
    const [bytes, {fillTemplate}] = await Promise.all([loadTemplateBytes(), import("@/lib/docx/fill")]);
    const customTexts = resolveTemplateTexts(exportTemplate.fields);
    const filledBytes = fillTemplate(bytes, report.structured_data, exportTemplate.fields, customTexts);
    return {filledBytes, customTexts, data:report.structured_data, reportTitle};
  }

  async function handleQuickDownloadPdf(report: ReportSummary, displayTitle: string) {
    if (!exportTemplate || isBusy) return;
    setDownloadingPdfId(report.id);
    try {
      const [options, { exportReportPdf }] = await Promise.all([
        makePdfOptions(report, displayTitle), import("@/lib/docx/export-pdf"),
      ]);
      const savedName = await exportReportPdf(options);
      toast.success(`Downloaded single-page PDF ${savedName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export PDF.");
    } finally {
      setDownloadingPdfId(null);
    }
  }

  async function handleExportAllZip(format: ReportArchiveFormat) {
    if (!exportTemplate || reports.length === 0 || isBusy || archiveController.current) return;
    const controller = new AbortController();
    archiveController.current = controller;
    setArchiveProgress({ format, completed: 0, total: 0 });
    try {
      const [{ fillTemplate }, templateBytes, { buildReportArchive }, pdf, archiveReports] = await Promise.all([
        import("@/lib/docx/fill"),
        loadTemplateBytes(),
        import("@/lib/docx/report-archive"),
        format === "pdf" ? import("@/lib/docx/export-pdf") : null,
        filteredZip ? visibleReports : archiveNeedsMoreReports ? fetchAllReportsForArchive(controller.signal) : reports,
      ]);
      controller.signal.throwIfAborted();
      const total = archiveReports.length;
      if (!total) throw new Error("There are no saved reports to download.");
      setArchiveProgress({ format, completed: 0, total });
      const customTexts = resolveTemplateTexts(exportTemplate.fields);
      const zip = await buildReportArchive({
        reports: archiveReports,
        format,
        signal: controller.signal,
        onProgress: (completed) => setArchiveProgress({ format, completed, total }),
        render: async (report) => {
          // Give the progress display and cancel button a turn before each document render.
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          controller.signal.throwIfAborted();
          const data = report.structured_data;
          const filledBytes = fillTemplate(templateBytes, data, exportTemplate.fields, customTexts);
          return pdf
            ? pdf.renderReportPdf({ filledBytes, customTexts, data, reportTitle: report.title.trim() || undefined })
            : filledBytes;
        },
      });
      controller.signal.throwIfAborted();
      saveAs(zip, `AccomplishAI-Weekly-Reports-${format.toUpperCase()}.zip`);
      setArchiveOpen(false);
      toast.success(`Downloaded ${total} ${format === "pdf" ? "PDF" : "Word"} report${total === 1 ? "" : "s"} in one ZIP.`);
    } catch (err) {
      if (!controller.signal.aborted) toast.error(err instanceof Error ? err.message : "Could not prepare the ZIP.");
    } finally {
      archiveController.current = null;
      setArchiveProgress(null);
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
    <div className="reports-page">
      <div className="reports-masthead">
        <header className="reports-intro">
          <h1 className="page-title">My Reports</h1>
          <p>{nextWeekPreview
            ? `${periodLabel} · ${formatWeekRangeFromMondayIso(nextWeekPreview.mondayIso)?.shortRange ?? nextWeekPreview.fromText}`
            : "Create, review, and export your weekly accomplishment reports."}</p>
          <div className="reports-primary-actions">
            <Button
              type="button"
              disabled={!canCreateReport || isBusy || !online}
              onClick={() => void handleCreateReport()}
            >
              {isCreatingReport ? <Loader2 className="size-4 animate-spin" /> : <AppIcon name="add-file" className="size-4" />}
              {isCreatingReport ? "Preparing report…" : nextWeekPreview ? `Start Week ${nextWeekPreview.weekNumber}` : "New report"}
            </Button>
            {resume && <Button asChild variant="outline"><Link href={`/reports/${resume.id}`}><AppIcon name="edit" /> Resume draft</Link></Button>}
            <PwaInstallButton className="text-brand-strong" />
          </div>
          {!canCreateReport && <p className="text-sm">Report limit reached. Ask your admin for more space.</p>}
        </header>

        <InternshipProgress progress={progress} compact />
      </div>

      {isCreatingReport && <RequestProgress label="Preparing your report…" slowLabel="Still preparing your report. Keep this page open while it loads." />}

      <section className="reports-schedule" aria-label="Internship schedule">
        <div className="reports-schedule-heading">
          <button
            type="button"
            className="report-link-button"
            aria-expanded={calendarOpen}
            aria-controls="report-calendar"
            onClick={() => setCalendarOpen((open) => !open)}
          >
            <AppIcon name="calendar" className="size-5 text-brand" />
            Internship calendar
            <ChevronDown className="report-caret" aria-hidden="true" strokeWidth={1.8} />
          </button>
          <span className="text-sm text-secondary-ink">
            {startDate ? `Week 1 began ${normalizeDateToLongFormat(startDate)}` : "Set your Week 1 start date"}
          </span>
        </div>
        <div id="report-calendar" hidden={!calendarOpen}>
          {calendarOpen && (
            <div className="interface-enter border-t border-line py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-4 space-y-2.5">
                <label htmlFor="history-start-date" className="block text-xs font-medium text-secondary-ink">
                  Week 1 Start Date
                </label>
                <Input
                  id="history-start-date"
                  type="date"
                  value={startDate ?? ""}
                  disabled={isBusy}
                  onChange={(e) => void saveAnchorDate(e.target.value)}
                  className="field-compact"
                />
                {savingAnchor && <RequestProgress label="Saving calendar…" slowLabel="Waiting for your calendar to sync." />}
                <p className="text-xs text-secondary-ink leading-relaxed">
                  {startDate
                    ? `Week 1 starts ${normalizeDateToLongFormat(startDate)}. Click any calendar week to open or create its sheet.`
                    : "Pick your Week 1 Monday to auto-label Week 1, Week 2, and working hours."}
                </p>
              </div>

              <div className={`lg:col-span-8 min-w-0 ${isBusy ? "pointer-events-none opacity-60" : ""}`}>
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
        </div>
      </section>

      <section className="reports-library" aria-labelledby="reports-list-title">
        <header className="reports-library-heading">
          <div>
            <h2 id="reports-list-title">Weekly record</h2>
            {reports.length > 0 && (
              <p aria-live="polite" className="text-sm text-secondary-ink">
                {visibleReports.length === reports.length ? `${reports.length} saved report${reports.length === 1 ? "" : "s"}` : `Showing ${visibleReports.length} of ${reports.length} reports`}
              </p>
            )}
          </div>
          {exportTemplate && reports.length > 0 && (
            <Button type="button" variant="outline" aria-haspopup="dialog" disabled={isBusy} onClick={() => { setFilteredZip(visibleReports.length > 0 && visibleReports.length < reports.length); setArchiveOpen(true); }}>
              <AppIcon name="archive" className="size-4" />
              Download ZIP
            </Button>
          )}
        </header>

        {reports.length > 0 && (
          <div className="reports-tools">
            <div className="reports-search relative min-w-0">
              <AppIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-secondary-ink" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search titles, weeks, notes and accomplishments"
                placeholder="Search your reports"
                className="min-h-11 pl-9"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              className="report-filter-toggle"
              aria-controls="report-sort-options"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <AppIcon name="settings" />
              {weekFilter !== "all" || sortMode !== "newest" ? "Filters on" : "Filters"}
            </Button>
            <div id="report-sort-options" data-expanded={filtersOpen} className="reports-selects">
              {weekCategories.length > 1 && (
                <select
                  aria-label="Filter reports by week"
                  value={weekFilter}
                  onChange={(event) => setWeekFilter(event.target.value)}
                  className="ui-field min-h-11 cursor-pointer text-sm"
                >
                  <option value="all">All weeks</option>
                  {weekCategories.map(({ meta }) => <option key={meta.key} value={meta.key}>{meta.label}</option>)}
                </select>
              )}
              <select
                aria-label="Sort reports"
                value={sortMode}
                onChange={(event) => setSortMode(event.target.value as SortMode)}
                className="ui-field min-h-11 cursor-pointer text-sm"
              >
                <option value="newest">Newest first</option>
                <option value="updated">Recently edited</option>
                <option value="oldest">Oldest first</option>
                <option value="week_asc">By report week</option>
              </select>
            </div>

            <div role="group" aria-label="Report status" className="reports-status-filter">
              {(["all", "ready", "draft"] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={statusFilter === status}
                  onClick={() => setStatusFilter(status)}
                >
                  {status === "all" ? "All reports" : status === "ready" ? "Ready" : "Drafts"}
                </button>
              ))}
              {(query || statusFilter !== "all" || weekFilter !== "all") && (
                <button type="button" onClick={() => { setQuery(""); setStatusFilter("all"); setWeekFilter("all"); }}>Clear filters</button>
              )}
            </div>
          </div>
        )}

        {reports.length === 0 ? (
          <div className="reports-empty-first">
            <div className="space-y-3">
              <h3>No weekly reports yet</h3>
              <p>Start a report to record the work and hours from your first week.</p>
              <Button type="button" disabled={!canCreateReport || isBusy || !online} onClick={() => void handleCreateReport()}>
                <AppIcon name="add-file" className="size-4" />
                New report
              </Button>
            </div>
            <Image src="/reports-first-week.webp" width={648} height={432} alt="" unoptimized />
          </div>
        ) : visibleReports.length === 0 ? (
          <div className="reports-empty" role="status">
            <Sticker design="folder" />
            <div>
              <h3>No matching reports</h3>
              <p>Try a shorter search or clear your filters.</p>
            </div>
            <Button type="button" variant="outline" onClick={() => {
              setQuery("");
              setStatusFilter("all");
              setWeekFilter("all");
            }}>Clear search and filters</Button>
          </div>
        ) : (
          <div className="reports-ledger" aria-busy={isBusy}>
            {groupedVisibleReports.map((group) => (
              <section key={group.meta.key} className="report-week">
                <div className="report-week-label">
                  <h3><AppIcon name="document" className="size-4" />{group.meta.shortLabel}</h3>
                  {(group.meta.weekNumber !== null || !group.meta.mondayIso) && <p>{reportPeriod(group.meta.rangeText)}</p>}
                </div>

                <div className="report-week-entries">
                  {group.items.map((report) => {
                    const d = report.structured_data;
                    const wkNum = resolveWeekNumber(startDate, d.date_from ?? "", holidayMondays);
                    const dateFallback = [d.date_from, d.date_to].filter(Boolean).join(" – ") || "Untitled Weekly Report";
                    const displayTitle = report.title.trim() || (wkNum !== null ? `Week ${wkNum}` : dateFallback);
                    const ready = isReportReady(d);
                    const firstTask = DAYS.map((day) => d[`${day}_accomplishments`]?.trim()).find(Boolean)?.split("\n")[0];
                    const rowLabel = displayTitle.toLowerCase() === group.meta.shortLabel.toLowerCase()
                      ? firstTask || "Add accomplishments" : displayTitle;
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
                    return (
                      <article key={report.id} className="report-entry">
                        <div className="report-entry-main">
                          {isRenaming ? (
                            <form
                              onSubmit={(event) => {
                                event.preventDefault();
                                void saveRename(report.id);
                              }}
                              className="flex min-w-0 flex-wrap items-center gap-2"
                            >
                              <Input
                                type="text"
                                aria-label="Report title"
                                value={renameValue}
                                onChange={(event) => setRenameValue(event.target.value)}
                                maxLength={120}
                                autoFocus
                                className="min-h-11"
                              />
                              <Button type="submit" disabled={savingRename || !renameValue.trim() || renameValue.trim() === displayTitle}>
                                <Check className="size-4" aria-hidden="true" /> Save
                              </Button>
                              <Button type="button" variant="ghost" onClick={() => setRenamingId(null)}>Cancel</Button>
                            </form>
                          ) : (
                            <h4 className="report-entry-title">
                              <Link href={`/reports/${report.id}`} aria-label={rowLabel === displayTitle ? `Open ${displayTitle}` : `Open ${displayTitle} · ${rowLabel}`}>
                                <span className="line-clamp-2">{rowLabel}</span>
                                <OpenReportIcon />
                              </Link>
                            </h4>
                          )}
                          <div className="report-entry-meta">
                            <span className={ready ? "report-ready" : "report-draft"}>{ready ? "Ready" : "Draft"}</span>
                            {d.hours_this_week && <span>{d.hours_this_week} h</span>}
                          </div>
                          <button
                            type="button"
                            aria-label={`${isDetailsOpen ? "Hide" : "Show"} details and actions for ${displayTitle}`}
                            aria-expanded={isDetailsOpen}
                            aria-controls={`report-detail-${report.id}`}
                            onClick={() => setExpandedIds((previous) => ({ ...previous, [report.id]: !isDetailsOpen }))}
                            className="report-link-button"
                          >
                            Details
                            <ChevronDown className="report-caret" aria-hidden="true" strokeWidth={1.8} />
                          </button>
                        </div>

                        <div id={`report-detail-${report.id}`} hidden={!isDetailsOpen}>
                          {isDetailsOpen && (
                            <div className="report-entry-detail interface-enter">
                              <p className="flex flex-wrap items-center gap-2 text-sm text-secondary-ink">
                                <span>Created {created}</span>
                                {d.office && <span>· {d.office}</span>}
                                {d.intern_name_last_first && <span>· {d.intern_name_last_first}</span>}
                                {d.total_hours_worked && <span>· {d.total_hours_worked} total hrs</span>}
                              </p>
                              {report.raw_notes && <p className="mt-2 max-w-prose text-sm text-foreground line-clamp-3">{report.raw_notes}</p>}
                              <ReportIntegrityButton reportId={report.id} />
                              <div className="report-entry-actions">
                                <Button type="button" variant="ghost" disabled={isBusy || !online} onClick={() => startRename(report)}>
                                  <AppIcon name="edit" className="size-4" /> Rename
                                </Button>

                                {exportTemplate && (
                                  <>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={isBusy}
                                      onClick={() => setPreviewReport(report)}
                                      title="Preview Word document"
                                    >
                                      <AppIcon name="eye" className="size-4" />
                                      <span>Preview</span>
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={isBusy}
                                      onClick={() => void handleQuickDownload(report, displayTitle)}
                                      title="Download .docx"
                                    >
                                      {downloadingId === report.id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                      <AppIcon name="word" className="size-4" />
                                      )}
                                      <span>{downloadingId === report.id ? "Saving…" : "Word"}</span>
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={isBusy}
                                      onClick={() => void handleQuickDownloadPdf(report, displayTitle)}
                                      title="Download Letter PDF"
                                    >
                                      {downloadingPdfId === report.id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <AppIcon name="pdf" className="size-4" />
                                      )}
                                      <span>{downloadingPdfId === report.id ? "Preparing PDF…" : "PDF"}</span>
                                    </Button>
                                    <Button type="button" variant="ghost" disabled={isBusy} onClick={() => setIlearnId(report.id)}>
                                      <AppIcon name="send" className="size-4" /> Send to iLearn
                                    </Button>
                                  </>
                                )}

                                {!nextExisting && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={!canCreateReport || isBusy || !online}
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
                                      <CopyPlus className="size-3.5 text-brand" />
                                    )}
                                    <span>
                                      {duplicatingId === report.id
                                        ? "Creating…"
                                        : nextWkNum
                                          ? `+ Week ${nextWkNum}`
                                          : "Duplicate"}
                                    </span>
                                  </Button>
                                )}

                                <Button
                                  type="button"
                                  variant="ghost"
                                  disabled={isBusy || !online}
                                  onClick={() => setConfirmDelete({ id: report.id, title: displayTitle })}
                                  aria-label={`Delete ${displayTitle}`}
                                  className="text-danger hover:text-danger hover:bg-danger-soft"
                                >
                                  <Trash2 className="size-4" aria-hidden="true" strokeWidth={1.8} />
                                  {deletingId === report.id ? "Deleting…" : "Delete"}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>

      <Dialog open={archiveOpen} onOpenChange={(open) => { if (!archiveProgress) setArchiveOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Download reports</DialogTitle>
            <DialogDescription>
              Choose a format to download your reports in one ZIP file.
            </DialogDescription>
          </DialogHeader>
          {!archiveProgress && visibleReports.length > 0 && visibleReports.length < reports.length && (
            <fieldset className="flex flex-wrap gap-x-5 px-5 text-sm">
              <legend className="sr-only">Reports to include</legend>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="scope" checked={filteredZip} onChange={() => setFilteredZip(true)} /> Filtered ({visibleReports.length})</label>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="scope" checked={!filteredZip} onChange={() => setFilteredZip(false)} /> All reports</label>
            </fieldset>
          )}
          {archiveProgress ? (
            <div className="space-y-3 px-5 pb-4" role="status">
              <p className="text-sm text-secondary-ink">
                {archiveProgress.total === 0
                  ? "Loading reports and template…"
                  : archiveProgress.completed === archiveProgress.total
                    ? "Preparing ZIP…"
                    : `Preparing ${archiveProgress.format === "pdf" ? "PDFs" : "Word files"} · ${archiveProgress.completed} of ${archiveProgress.total}`}
              </p>
              {archiveProgress.total > 0 && <Progress aria-label="Reports prepared" value={archiveProgress.completed} max={archiveProgress.total} />}
            </div>
          ) : (
            <div className="divide-y divide-line px-5">
              <button type="button" className="archive-choice" onClick={() => void handleExportAllZip("docx")}>
                <AppIcon name="word" className="size-6" />
                <span><strong>Word documents</strong><small>Editable .docx reports</small></span>
                <AppIcon name="download" className="size-4" />
              </button>
              <button type="button" className="archive-choice" onClick={() => void handleExportAllZip("pdf")}>
                <AppIcon name="pdf" className="size-6" />
                <span><strong>PDF documents</strong><small>Print-ready .pdf reports</small></span>
                <AppIcon name="download" className="size-4" />
              </button>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => {
              if (archiveController.current) archiveController.current.abort();
              else setArchiveOpen(false);
            }}>{archiveProgress ? "Cancel export" : "Close"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {ilearnReport && exportTemplate && (
        <IlearnDialog key={ilearnReport.id + ilearnReport.updated_at} report={ilearnReport}
          week={resolveWeekNumber(startDate, ilearnReport.structured_data.date_from ?? "", holidayMondays)}
          header={profileSnapshot?.name_last_first ?? ""}
          renderPdf={async () => {
            const [options, {renderReportPdf}] = await Promise.all([
              makePdfOptions(ilearnReport, ilearnReport.title), import("@/lib/docx/export-pdf"),
            ]);
            return renderReportPdf(options);
          }}
          close={() => setIlearnId(null)} />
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
                <AppIcon name="trash" className="size-6 shrink-0" />
                <div>
                  <DialogTitle>Delete Weekly Report?</DialogTitle>
                  <DialogDescription>
                    This permanently deletes{" "}
                    <strong className="font-medium text-foreground">{confirmDelete?.title}</strong> and its AI conversation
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
