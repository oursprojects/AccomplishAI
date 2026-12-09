"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ClipboardPaste,
  Loader2,
  RotateCcw,
  Save,
  X,
} from "lucide-react";
import { emptyReport, DAYS, reportDataStrictSchema, type ReportData } from "@/lib/report-schema";
import { parseJsonResponse } from "@/lib/client-json";
import { parseHoursNumber, type CalendarDay } from "@/lib/internship-calendar";
import type { Profile } from "@/lib/supabase/database.types";
import type { TemplateReview } from "@/lib/templates/pipeline";
import type { QuotaStatus } from "@/lib/admin";
import { AnimatedCheckIcon } from "@/components/icons/AnimatedIcons";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { RequestProgress, useOnline } from "@/components/ConnectionStatus";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { ReportChat, type ChatTurn } from "./ReportChat";
import { TemplateScannerCard } from "./TemplateScannerCard";
import { ReportEditor } from "./ReportEditor";
import { DocxPreviewPanel } from "./DocxPreviewPanel";

interface WorkspaceClientProps {
  userId: string;
  profile: Pick<
    Profile,
    "name_last_first" | "name_first_last" | "office" | "default_verifier" | "default_daily_hours" | "internship_start_date"
  >;
  holidayMondays?: string[];
  calendarDays?: CalendarDay[];
  previousTotalHours?: string;
  initialReview: TemplateReview | null;
  initialReport: {
    id: string;
    title: string;
    raw_notes: string;
    structured_data: ReportData;
    chat_messages: ChatTurn[];
  };
  initialQuota: QuotaStatus;
  maxChatMessages?: number;
}

type WorkspaceTab = "chat" | "edit" | "preview";

function seedReportData(
  profile: WorkspaceClientProps["profile"],
  report: WorkspaceClientProps["initialReport"],
): ReportData {
  return {
    ...emptyReport(),
    ...report.structured_data,
    intern_name_last_first: report.structured_data.intern_name_last_first || profile.name_last_first || "",
    intern_name_first_last: report.structured_data.intern_name_first_last || profile.name_first_last || "",
    office: report.structured_data.office || profile.office || "DNX",
  };
}

function buildWelcomeMessage(profile: WorkspaceClientProps["profile"]): ChatTurn {
  const intro = profile.name_first_last
    ? `${profile.name_first_last} · Profile defaults (${profile.office || "DNX"}) ready.`
    : `Share what you accomplished this week (English or Tagalog) and I will structure and fill this report.`;

  return {
    id: "welcome",
    role: "assistant",
    content: `${intro}\n\nShare only what you have — each entry updates the live preview and can be refined or undone anytime.`,
  };
}

function formSnapshotOf(title: string, data: ReportData): string {
  return JSON.stringify({ title: title.trim(), data });
}

export function WorkspaceClient({
  userId,
  profile,
  holidayMondays = [],
  calendarDays = [],
  previousTotalHours = "",
  initialReview,
  initialReport,
  initialQuota,
  maxChatMessages = 16,
}: WorkspaceClientProps) {
  const [review, setReview] = useState<TemplateReview | null>(initialReview);
  const [quota, setQuota] = useState<QuotaStatus>(initialQuota);

  const initialSeeded = useMemo(() => seedReportData(profile, initialReport), [profile, initialReport]);
  const [title, setTitle] = useState<string>(() => initialReport.title ?? "");
  const [data, setData] = useState<ReportData>(() => initialSeeded);
  const [undoStack, setUndoStack] = useState<Array<{ title: string; data: ReportData }>>([]);

  const savedStateRef = useRef<{ title: string; data: ReportData }>({
    title: initialReport.title ?? "",
    data: initialSeeded,
  });
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    formSnapshotOf(initialReport.title ?? "", initialSeeded),
  );

  const [messages, setMessages] = useState<ChatTurn[]>(() =>
    initialReport.chat_messages.length ? initialReport.chat_messages : [buildWelcomeMessage(profile)],
  );

  const currentSnapshot = useMemo(() => formSnapshotOf(title, data), [title, data]);
  const hasChanges = currentSnapshot !== savedSnapshot;

  // Keep live preview synced ONLY when server props genuinely refresh from SSR (never revert local AI updates)
  const serverSnapshot = useMemo(
    () => formSnapshotOf(initialReport.title ?? "", initialSeeded),
    [initialReport.title, initialSeeded],
  );
  const originalServerSnapshotRef = useRef(serverSnapshot);
  const lastServerSnapshotRef = useRef(serverSnapshot);
  useEffect(() => {
    if (serverSnapshot === lastServerSnapshotRef.current) return;
    lastServerSnapshotRef.current = serverSnapshot;
    if (currentSnapshot !== savedSnapshot) return;
    const id = window.requestAnimationFrame(() => {
      savedStateRef.current = { title: initialReport.title ?? "", data: initialSeeded };
      setSavedSnapshot(serverSnapshot);
      setTitle(initialReport.title ?? "");
      setData(initialSeeded);
    });
    return () => window.cancelAnimationFrame(id);
  }, [serverSnapshot, savedSnapshot, currentSnapshot, initialReport.title, initialSeeded]);

  // Apply instant live updates when Overall AI edits this currently open report
  useEffect(() => {
    const onGlobalReportUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; structuredData?: ReportData }>).detail;
      if (!detail || detail.id !== initialReport.id || !detail.structuredData) return;
      setUndoStack((prev) => [...prev.slice(-24), { title, data }]);
      setData(detail.structuredData);
      savedStateRef.current = { title, data: detail.structuredData };
      setSavedSnapshot(formSnapshotOf(title, detail.structuredData));
    };
    window.addEventListener("accomplish:report-updated", onGlobalReportUpdated);
    return () => window.removeEventListener("accomplish:report-updated", onGlobalReportUpdated);
  }, [initialReport.id, title, data]);

  const [tab, setTab] = useState<WorkspaceTab>("preview");
  const [desktopLeftMode, setDesktopLeftMode] = useState<"chat" | "edit">("chat");

  const online = useOnline();
  const [saving, setSaving] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [needsDraftReview, setNeedsDraftReview] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [draftStored, setDraftStored] = useState(false);
  const saveInFlight = useRef(false);
  const draftKey = `accomplish:report-draft:${userId}:${initialReport.id}`;
  const [confirming, setConfirming] = useState(false);
  const [quickNotesOpen, setQuickNotesOpen] = useState(false);
  const [quickNotesText, setQuickNotesText] = useState("");
  const [generatingFromNotes, setGeneratingFromNotes] = useState(false);

  async function handleQuickFillNotes(e: React.FormEvent) {
    e.preventDefault();
    if (!quickNotesText.trim() || generatingFromNotes || !online || sessionExpired) return;
    setGeneratingFromNotes(true);
    try {
      const res = await fetch("/api/generate-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawNotes: quickNotesText.trim(),
          templateId: review?.template.id,
        }),
      });
      const json = await parseJsonResponse<{
        structuredData?: ReportData;
        quota?: QuotaStatus;
        error?: string;
      }>(res);
      if (json?.quota) setQuota(json.quota);
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (!res.ok || !json?.structuredData) {
        throw new Error(json?.error ?? `Failed to fill report from notes (HTTP ${res.status}).`);
      }
      pushUndoSnapshot(title, data);
      const merged: ReportData = {
        ...json.structuredData,
        date_from: json.structuredData.date_from || data.date_from,
        date_to: json.structuredData.date_to || data.date_to,
      };
      if (!merged.total_hours_worked.trim() && merged.hours_this_week.trim()) {
        const weekNum = parseHoursNumber(merged.hours_this_week);
        const prevNum = parseHoursNumber(previousTotalHours) ?? 0;
        if (weekNum !== null) {
          merged.total_hours_worked = String(prevNum + weekNum);
        }
      }
      if (profile.default_verifier?.trim()) {
        const upperVerifier = profile.default_verifier.trim().toUpperCase();
        for (const d of DAYS) {
          if (merged[`${d}_accomplishments`].trim() && !merged[`${d}_verified_by`].trim()) {
            merged[`${d}_verified_by`] = upperVerifier;
          }
        }
      }
      setData(merged);
      setQuickNotesOpen(false);
      setQuickNotesText("");
      toast.success("Filled report from your raw notes — review the live preview or click Undo anytime.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not process raw notes.");
    } finally {
      setGeneratingFromNotes(false);
    }
  }

  function pushUndoSnapshot(prevTitle: string, prevData: ReportData) {
    setUndoStack((prev) => [...prev.slice(-24), { title: prevTitle, data: prevData }]);
  }

  function handleDataChange(next: ReportData) {
    pushUndoSnapshot(title, data);
    setSaveError(null);
    setData(next);
  }

  function handleTitleChange(nextTitle: string) {
    setSaveError(null);
    setTitle(nextTitle);
  }

  function handleAiDataUpdate(next: ReportData) {
    pushUndoSnapshot(title, data);
    setData(next);
    // AI route already persisted structuredData to DB, keep saved snapshot in sync
    const lastSavedTitle = savedStateRef.current.title;
    savedStateRef.current = { title: lastSavedTitle, data: next };
    setSavedSnapshot(formSnapshotOf(lastSavedTitle, next));
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((stack) => stack.slice(0, -1));
    setTitle(prev.title);
    setData(prev.data);
    toast.info("Reverted the last change.");
    setSaveError(null);
  }

  function handleCancelChanges() {
    const baseline = savedStateRef.current;
    pushUndoSnapshot(title, data);
    setTitle(baseline.title);
    setData(baseline.data);
    setSaveError(null);
    setNeedsDraftReview(false);
    toast.info("Cancelled unsaved edits and restored last saved version.");
  }

  async function handleQuickConfirm() {
    if (!review) return;
    setConfirming(true);
    try {
      const res = await fetch("/api/scan-template", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: review.template.id,
          assignments: review.fields.map((f) => ({
            candidateId: f.candidateId,
            key: f.key,
            label: f.label,
          })),
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await parseJsonResponse<{ review?: TemplateReview; error?: string }>(res);
      if (!res.ok || !json?.review) {
        throw new Error(json?.error ?? `Could not confirm template (HTTP ${res.status}).`);
      }
      setReview(json.review);
      toast.success("Template confirmed and saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not confirm template.");
    } finally {
      setConfirming(false);
    }
  }

  const saveReport = useCallback(async (manual: boolean) => {
    if (!hasChanges || saveInFlight.current || !online || sessionExpired) return;
    saveInFlight.current = true;
    setSaveError(null);
    setSaving(true);
    try {
      const notes = messages.filter((message) => message.role === "user").map((message) => message.content).join("\n");
      const res = await fetch(`/api/reports/${initialReport.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          title: title.trim(),
          structuredData: data,
          ...(manual ? {
            rawNotes: notes || initialReport.raw_notes || "",
            chatMessages: messages.map(({ id, role, content, toolActions, mcpToolsUsed }) => ({ id, role, content, toolActions, mcpToolsUsed })),
          } : {}),
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const json = await parseJsonResponse<{ report?: { id: string }; error?: string }>(res);
      if (!res.ok || !json?.report) {
        setSaveError(res.status === 403 || res.status === 404
          ? "You no longer have access to save this report. Return to My Reports or ask your administrator."
          : json?.error ?? "We couldn’t save this report. Try again.");
        return;
      }
      savedStateRef.current = { title: title.trim(), data };
      setNeedsDraftReview(false);
      setSavedSnapshot(formSnapshotOf(title, data));
      if (manual) toast.success("Report saved. Open Document to preview or download it.");
    } catch {
      setSaveError("The connection was interrupted before the save finished. Try again when you’re connected.");
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }, [data, hasChanges, initialReport.id, initialReport.raw_notes, messages, online, sessionExpired, title]);

  function handleSave() {
    void saveReport(true);
  }

  /** Clears ONLY chat messages while keeping all filled report fields intact. */
  function handleClearChat() {
    const freshMsgs: ChatTurn[] = [
      {
        id: "cleared-chat",
        role: "assistant",
        content:
          "Conversation cleared. **All filled fields in your report document were kept intact.** Send more updates anytime.",
      },
    ];
    setMessages(freshMsgs);
    toast.info("Conversation cleared. Your document fields remain intact.");
    void fetch(`/api/reports/${initialReport.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatMessages: freshMsgs }),
    }).then((res) => {
      if (res.status === 401) setSessionExpired(true);
      else if (!res.ok) toast.error("Could not sync the cleared chat. Try again.");
    }).catch(() => toast.error("Could not sync the cleared chat. Try again."));
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const cached = window.localStorage.getItem(draftKey);
        if (cached) {
          const draft = JSON.parse(cached);
          const parsed = reportDataStrictSchema.safeParse(draft?.data);
          if (parsed.success && typeof draft?.title === "string") {
            setTitle(draft.title.slice(0, 120));
            setData(parsed.data);
            setDraftStored(true);
            if (draft.base !== originalServerSnapshotRef.current && formSnapshotOf(draft.title, parsed.data) !== originalServerSnapshotRef.current) {
              setNeedsDraftReview(true);
            } else {
              toast.info("Recovered your report draft from this device.");
            }
          }
          if (typeof draft?.notes === "string" && draft.notes.trim()) {
            setQuickNotesText(draft.notes.slice(0, 8000));
            setQuickNotesOpen(true);
          }
        }
      } catch {
        // The browser may block storage, or an old draft may be unreadable.
      } finally {
        setDraftReady(true);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [draftKey]);

  useEffect(() => {
    if (!draftReady) return;
    const persistDraft = () => {
      try {
        if (hasChanges || quickNotesText.trim()) {
          window.localStorage.setItem(draftKey, JSON.stringify({
            title, data, notes: quickNotesText, base: savedSnapshot,
          }));
          return true;
        }
        window.localStorage.removeItem(draftKey);
      } catch {
        // Server saving remains available when device storage is blocked.
      }
      return false;
    };
    const frame = window.requestAnimationFrame(() => setDraftStored(persistDraft()));
    window.addEventListener("pagehide", persistDraft);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pagehide", persistDraft);
      persistDraft();
    };
  }, [draftReady, draftKey, title, data, hasChanges, savedSnapshot, quickNotesText]);

  useEffect(() => {
    const retryOnReconnect = () => setSaveError(null);
    window.addEventListener("online", retryOnReconnect);
    return () => window.removeEventListener("online", retryOnReconnect);
  }, []);

  useEffect(() => {
    if (!draftReady || !hasChanges || saving || !online || sessionExpired || saveError || needsDraftReview) return;
    const timer = window.setTimeout(() => void saveReport(false), 1400);
    return () => window.clearTimeout(timer);
  }, [draftReady, hasChanges, saving, online, sessionExpired, saveError, needsDraftReview, saveReport]);

  if (!review) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="rounded-2xl border border-[#1D4ED8]/25 bg-[#EFF4FF] p-4 text-sm text-[#1F1B16]">
          <p className="font-medium">Template Setup</p>
          <p className="mt-1 text-xs sm:text-sm text-[#5E554A]">
            Click <strong className="font-medium text-[#1F1B16]">Auto-Scan 2026 Template</strong> to initialize your personal{" "}
            <code className="font-mono text-xs">2026-Weekly-Accomplishment-Report.docx</code>
          </p>
        </div>
        <TemplateScannerCard initialReview={null} onConfirmed={(confirmed) => setReview(confirmed)} />
      </div>
    );
  }

  const profileMissingName = !profile.name_last_first || !profile.name_first_last;
  const fallbackTitle = [data.date_from, data.date_to].filter(Boolean).join(" – ") || "Untitled Weekly Report";

  const workspaceBusy = saving || confirming || generatingFromNotes;

  return (
    <div className="space-y-4 pb-8">
      {/* Top report bar showing exact report being edited + Undo / Cancel / Save */}
      <div className="workspace-surface flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center lg:justify-between lg:p-4">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Link
            href="/"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#D9D2C5] bg-[#F7F4EE] px-2.5 text-xs font-medium text-[#5E554A] hover:bg-[#EFE9DF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/45 active:scale-[0.98] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Reports</span>
          </Link>

          <Icons8Icon name="document" className="size-4 text-[#1D4ED8]" />
          <div className="min-w-0 flex-1">
            <input
              type="text"
              maxLength={120}
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder={fallbackTitle}
              aria-label="Report title"
              className="w-full max-w-md bg-transparent text-base sm:text-sm font-medium text-[#1F1B16] placeholder:text-[#7B7266] border-b border-transparent focus:border-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/25 rounded-xs py-0.5 transition-colors duration-150"
            />
          </div>

          <span className="inline-flex items-center gap-1.5 text-xs text-[#5E554A] shrink-0 whitespace-nowrap">
            <span
              className={`size-1.5 rounded-full ${hasChanges ? "bg-amber-600" : "bg-emerald-600"}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{saving ? "Syncing…" : hasChanges ? draftStored ? "Local draft" : "Unsaved edits" : "Synced"}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!quota.allowed || workspaceBusy || !online || sessionExpired}
            onClick={() => setQuickNotesOpen(true)}
            title="Paste a whole week of raw notes and fill the report in 1 prompt"
          >
            <Icons8Icon name="paste" className="size-4" />
            <span>Paste Notes</span>
          </Button>
          {undoStack.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={handleUndo} disabled={workspaceBusy}>
              <Icons8Icon name="undo" className="size-4" />
              <span>Undo</span>
            </Button>
          )}
          {hasChanges && (
            <Button type="button" size="sm" variant="outline" onClick={handleCancelChanges} disabled={workspaceBusy}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </Button>
          )}
          <Button type="button" size="sm" onClick={handleSave} disabled={workspaceBusy || !hasChanges || !online || sessionExpired}>
            {hasChanges ? <Save className="size-3.5" /> : <AnimatedCheckIcon className="h-3.5 w-3.5" />}
            <span>{saving ? "Saving..." : !hasChanges ? "Saved" : "Save"}</span>
          </Button>
        </div>
      </div>

      {sessionExpired && (
        <Alert variant="warning" role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
          <div>
            <p className="font-semibold">Your session expired</p>
            <p className="mt-1 text-sm">{draftStored ? "Your report draft is saved on this device." : "Keep this tab open while you sign in again."} Sign in to reconnect your report.</p>
          </div>
          <Button asChild>
            <Link href={`/login?notice=session_expired&next=${encodeURIComponent(`/reports/${initialReport.id}`)}`}
              target={draftStored ? undefined : "_blank"} rel={draftStored ? undefined : "noopener"}>Sign in again</Link>
          </Button>
        </Alert>
      )}
      {(saveError || needsDraftReview) && !sessionExpired && (
        <Alert variant="destructive" role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-4">
          <div>
            <p className="font-semibold">Report needs your attention</p>
            <p className="mt-1 text-sm">{saveError ?? "This report changed since your local draft was saved. Review your recovered edits before saving."} {draftStored ? "Your draft is saved on this device." : ""}</p>
          </div>
          <Button type="button" variant="outline" onClick={handleSave} disabled={saving || !online || !hasChanges}>Save report</Button>
        </Alert>
      )}
      {!online && hasChanges && !sessionExpired && <p role="status" className="text-sm text-[#5E554A]">{draftStored ? "Your edits are saved on this device. We’ll try to sync when you reconnect." : "Keep this tab open to protect your edits until you reconnect."}</p>}
      {saving && <RequestProgress label="Syncing report changes…" slowLabel="Sync is taking longer than usual. You can keep editing." />}

      {review.template.status === "pending_review" && (
        <Alert variant="accent" className="flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
          <span className="inline-flex items-center gap-2 text-xs sm:text-sm">
            <Icons8Icon name="approval" className="size-4.5 shrink-0" />
            <span>
              Auto-detected <strong className="font-medium">{review.fields.length} fields</strong> from{" "}
              <code className="font-mono text-xs">{review.template.name}</code> — original design preserved
            </span>
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <Link href="/template" className="text-xs sm:text-sm font-medium underline underline-offset-4 text-[#1E40AF]">
              Review Fields
            </Link>
            <Button type="button" size="sm" variant="accent" disabled={confirming} onClick={handleQuickConfirm}>
              {confirming ? "Saving..." : "Looks Good"}
            </Button>
          </div>
        </Alert>
      )}

      {profileMissingName && (
        <Alert variant="warning" className="flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
          <AlertDescription className="text-xs sm:text-sm text-amber-900 opacity-100">
            Set your default intern name and verifier in Profile so new reports pre-fill automatically
          </AlertDescription>
          <Link href="/profile" className="text-xs sm:text-sm font-medium underline underline-offset-4 text-amber-950">
            Open Profile
          </Link>
        </Alert>
      )}

      {/* Mobile, tablet & compact laptop tab bar — aligned cleanly under AppShell sticky headers */}
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as WorkspaceTab)}
        className="xl:hidden sticky top-[61px] md:top-[56px] z-20"
      >
        <TabsList className="grid w-full grid-cols-3 gap-1 rounded-xl bg-white/95 backdrop-blur p-1 h-auto">
          <TabsTrigger value="preview" className="min-h-[40px] rounded-lg py-2 font-medium">
            <Icons8Icon name="eye" className="size-3.5" />
            <span>Document</span>
          </TabsTrigger>
          <TabsTrigger value="chat" className="min-h-[40px] rounded-lg py-2 font-medium">
            <Icons8Icon name="chat" className="size-3.5" />
            <span>AI Chat</span>
          </TabsTrigger>
          <TabsTrigger value="edit" className="min-h-[40px] rounded-lg py-2 font-medium">
            <Icons8Icon name="edit" className="size-3.5" />
            <span>Edit Fields</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Main Focus Column: Live 1-Page DOCX Preview */}
        <div
          className={`${tab === "preview" ? "block" : "hidden xl:block"
            } min-w-0 xl:order-2 xl:sticky xl:top-[4.5rem]`}
        >
          <DocxPreviewPanel
            templateId={review.template.id}
            templateVersion={review.template.updated_at}
            fields={review.fields}
            data={data}
            reportTitle={title}
          />
        </div>

        {/* Interactive Chat + Manual Edit Column */}
        <div className="min-w-0 xl:order-1 space-y-3.5">
          <Tabs
            value={desktopLeftMode}
            onValueChange={(value) => setDesktopLeftMode(value as "chat" | "edit")}
            className="hidden xl:block"
          >
            <TabsList className="grid w-full grid-cols-2 rounded-xl bg-white p-1 h-auto">
              <TabsTrigger value="chat" className="gap-2 rounded-lg py-2 font-medium">
                <Icons8Icon name="chat" className="size-3.5" />
                <span>AI Assistant</span>
              </TabsTrigger>
              <TabsTrigger value="edit" className="gap-2 rounded-lg py-2 font-medium">
                <Icons8Icon name="edit" className="size-3.5" />
                <span>Manual Edit</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div
            className={`${tab === "chat" ? "block" : "hidden"} ${desktopLeftMode === "chat" ? "xl:block" : "xl:hidden"
              }`}
          >
            <ReportChat
              reportId={initialReport.id}
              userId={userId}
              sessionExpired={sessionExpired}
              data={data}
              quota={quota}
              maxChatMessages={maxChatMessages}
              messages={messages}
              canUndo={undoStack.length > 0}
              onUndo={handleUndo}
              onMessagesChange={setMessages}
              onAiDataUpdate={handleAiDataUpdate}
              onQuotaChange={setQuota}
              onSessionExpired={() => setSessionExpired(true)}
              onClearChat={handleClearChat}
              onOpenPreview={() => setTab("preview")}
            />
          </div>

          <div
            className={`${tab === "edit" ? "block" : "hidden"} ${desktopLeftMode === "edit" ? "xl:block" : "xl:hidden"
              }`}
          >
            <ReportEditor
              title={title}
              onTitleChange={handleTitleChange}
              data={data}
              onChange={handleDataChange}
              onSave={handleSave}
              onCancelChanges={handleCancelChanges}
              saving={saving}
              hasChanges={hasChanges}
              defaultVerifier={profile.default_verifier}
              defaultDailyHours={profile.default_daily_hours}
              previousTotalHours={previousTotalHours}
              internshipStartDate={profile.internship_start_date ?? null}
              holidayMondays={holidayMondays}
              calendarDays={calendarDays}
            />
          </div>
        </div>
      </div>

      {/* 1-Click Batch Paste Notes Modal */}
      <Dialog open={quickNotesOpen} onOpenChange={setQuickNotesOpen}>
        <DialogContent className="max-w-lg">
          <form onSubmit={handleQuickFillNotes}>
            <DialogHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <DialogTitle>1-Click Fill from Raw Weekly Notes</DialogTitle>
                  <DialogDescription>
                    Paste your Monday–Friday notes (English or Tagalog) to convert everything into past-tense tasks in a
                    single AI prompt.
                  </DialogDescription>
                </div>
                <Button type="button" size="icon" variant="ghost" onClick={() => setQuickNotesOpen(false)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </DialogHeader>
            <div className="px-5 py-2">
              <Textarea
                rows={7}
                autoFocus
                required
                value={quickNotesText}
                onChange={(e) => setQuickNotesText(e.target.value)}
                placeholder="Paste your Monday to Friday notes here..."
                className="resize-y"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={generatingFromNotes}
                onClick={() => setQuickNotesOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={generatingFromNotes || !quickNotesText.trim()}>
                {generatingFromNotes ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardPaste className="size-3.5" />
                )}
                <span>{generatingFromNotes ? "Filling Report..." : "Fill Report"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
