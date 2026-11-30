"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import { emptyReport, DAYS, type ReportData } from "@/lib/report-schema";
import { parseJsonResponse } from "@/lib/client-json";
import { parseHoursNumber } from "@/lib/internship-calendar";
import type { Profile } from "@/lib/supabase/database.types";
import type { TemplateReview } from "@/lib/templates/pipeline";
import type { QuotaStatus } from "@/lib/admin";
import { AnimatedCheckIcon } from "@/components/icons/AnimatedIcons";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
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
  profile,
  holidayMondays = [],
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

  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [quickNotesOpen, setQuickNotesOpen] = useState(false);
  const [quickNotesText, setQuickNotesText] = useState("");
  const [generatingFromNotes, setGeneratingFromNotes] = useState(false);

  async function handleQuickFillNotes(e: React.FormEvent) {
    e.preventDefault();
    if (!quickNotesText.trim() || generatingFromNotes) return;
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
    setData(next);
  }

  function handleTitleChange(nextTitle: string) {
    setTitle(nextTitle);
  }

  function handleAiDataUpdate(next: ReportData) {
    pushUndoSnapshot(title, data);
    setData(next);
    // AI route already persisted structuredData to DB, keep saved snapshot in sync
    savedStateRef.current = { title, data: next };
    setSavedSnapshot(formSnapshotOf(title, next));
  }

  async function persistReportPatch(nextTitle: string, nextData: ReportData, nextMsgs?: ChatTurn[]) {
    const serialized = nextMsgs?.map(({ id, role, content, toolActions, mcpToolsUsed }) => ({
      id,
      role,
      content,
      ...(toolActions ? { toolActions } : {}),
      ...(mcpToolsUsed ? { mcpToolsUsed } : {}),
    }));
    await fetch(`/api/reports/${initialReport.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: nextTitle.trim(),
        structuredData: nextData,
        ...(serialized ? { chatMessages: serialized } : {}),
      }),
    }).catch(() => { });
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((stack) => stack.slice(0, -1));
    setTitle(prev.title);
    setData(prev.data);
    toast.info("Reverted the last change.");
    void persistReportPatch(prev.title, prev.data);
  }

  function handleCancelChanges() {
    const baseline = savedStateRef.current;
    pushUndoSnapshot(title, data);
    setTitle(baseline.title);
    setData(baseline.data);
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

  async function handleSave() {
    if (!hasChanges || saving) return;
    setSaving(true);
    try {
      const userNotes = messages
        .filter((m) => m.role === "user")
        .map((m) => m.content)
        .join("\n");
      const rawNotes = userNotes || initialReport.raw_notes || "";
      const serializedMsgs = messages.map(({ id, role, content, toolActions, mcpToolsUsed }) => ({
        id,
        role,
        content,
        ...(toolActions ? { toolActions } : {}),
        ...(mcpToolsUsed ? { mcpToolsUsed } : {}),
      }));

      const res = await fetch(`/api/reports/${initialReport.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          rawNotes,
          structuredData: data,
          chatMessages: serializedMsgs,
        }),
      });
      const json = await parseJsonResponse<{ report?: { id: string }; error?: string }>(res);
      if (!res.ok || !json?.report) {
        throw new Error(json?.error ?? `Could not save report (HTTP ${res.status}).`);
      }

      savedStateRef.current = { title: title.trim(), data };
      setSavedSnapshot(formSnapshotOf(title.trim(), data));
      toast.success("Saved changes to this report.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save report.");
    } finally {
      setSaving(false);
    }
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
    void persistReportPatch(title, data, freshMsgs);
  }

  const latestDraftRef = useRef({ title, data, hasChanges });
  const offlineWarnedRef = useRef(false);
  useEffect(() => {
    latestDraftRef.current = { title, data, hasChanges };
  }, [title, data, hasChanges]);

  // Guard against closing tab before unsaved edits sync, and keepalive-flush on pagehide + retry when online
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!latestDraftRef.current.hasChanges) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onPageHide = () => {
      const snap = latestDraftRef.current;
      if (!snap.hasChanges) return;
      void fetch(`/api/reports/${initialReport.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          title: snap.title.trim(),
          structuredData: snap.data,
        }),
      }).catch(() => {});
    };
    const onOnline = () => {
      const snap = latestDraftRef.current;
      if (!snap.hasChanges) return;
      offlineWarnedRef.current = false;
      void fetch(`/api/reports/${initialReport.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: snap.title.trim(),
          structuredData: snap.data,
        }),
      })
        .then((r) => {
          if (r.ok) {
            savedStateRef.current = { title: snap.title.trim(), data: snap.data };
            setSavedSnapshot(formSnapshotOf(snap.title.trim(), snap.data));
            toast.success("Back online — synced pending report edits.");
          }
        })
        .catch(() => {});
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", onOnline);
    };
  }, [initialReport.id]);

  // Auto-save debounced edits for this specific report
  useEffect(() => {
    if (!hasChanges) return;
    const timer = window.setTimeout(() => {
      void fetch(`/api/reports/${initialReport.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          structuredData: data,
        }),
      })
        .then(async (r) => {
          if (r.ok) {
            offlineWarnedRef.current = false;
            savedStateRef.current = { title: title.trim(), data };
            setSavedSnapshot(formSnapshotOf(title.trim(), data));
          } else {
            const j = await parseJsonResponse<{ error?: string }>(r);
            if (j?.error) toast.error(j.error);
          }
        })
        .catch(() => {
          if (!offlineWarnedRef.current) {
            offlineWarnedRef.current = true;
            toast.error("Network offline or interrupted — edits will sync when connection returns.");
          }
        });
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [initialReport.id, title, data, hasChanges]);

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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-2xl border border-[#E6DFD3] bg-white px-3.5 sm:px-4 py-2.5">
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
            <span className="hidden xs:inline">{hasChanges ? "Unsaved edits" : "Synced"}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!quota.allowed || workspaceBusy}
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
          <Button type="button" size="sm" onClick={handleSave} disabled={workspaceBusy || !hasChanges}>
            {hasChanges ? (
              <span className="inline-flex size-4.5 items-center justify-center rounded bg-white/95">
                <Icons8Icon name="save" className="size-3.5" />
              </span>
            ) : (
              <AnimatedCheckIcon className="h-3.5 w-3.5" />
            )}
            <span>{saving ? "Saving..." : !hasChanges ? "Saved" : "Save"}</span>
          </Button>
        </div>
      </div>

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

      {/* Mobile, tablet & compact laptop tab bar — full-width panes below xl (1280px) */}
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as WorkspaceTab)}
        className="xl:hidden sticky top-[53px] md:top-16 z-20"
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Main Focus Column: Live 1-Page DOCX Preview */}
        <div
          className={`${tab === "preview" ? "block" : "hidden xl:block"
            } xl:col-span-7 xl:order-2 xl:sticky xl:top-[4.5rem]`}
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
        <div className="xl:col-span-5 xl:order-1 space-y-3.5">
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
              data={data}
              quota={quota}
              maxChatMessages={maxChatMessages}
              messages={messages}
              canUndo={undoStack.length > 0}
              onUndo={handleUndo}
              onMessagesChange={setMessages}
              onAiDataUpdate={handleAiDataUpdate}
              onQuotaChange={setQuota}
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
              onUndo={handleUndo}
              onCancelChanges={handleCancelChanges}
              canUndo={undoStack.length > 0}
              saving={saving}
              hasChanges={hasChanges}
              defaultVerifier={profile.default_verifier}
              defaultDailyHours={profile.default_daily_hours}
              previousTotalHours={previousTotalHours}
              internshipStartDate={profile.internship_start_date ?? null}
              holidayMondays={holidayMondays}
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
                  <span className="inline-flex size-4 items-center justify-center rounded bg-white/95">
                    <Icons8Icon name="paste" className="size-3.5" />
                  </span>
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
