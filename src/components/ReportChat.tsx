"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  Eraser,
  Send,
  Square,
  X,
} from "@/components/icons/UiIcons";
import { useOnline } from "@/components/ConnectionStatus";
import { AppIcon } from "@/components/icons/AppIcon";
import type { QuotaStatus } from "@/lib/admin";
import { consumeChatSseStream } from "@/lib/ai/chat-stream";
import {
  formatFileSize,
  readChatAttachment,
  type AttachedChatFile,
} from "@/lib/chat-file-reader";
import { parseJsonResponse } from "@/lib/client-json";
import { DAYS, type ReportData, type ReportKey } from "@/lib/report-schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatThinkingBlock } from "./ChatThinkingBlock";
import { ChatListenButton } from "./ChatListenButton";
import { LiveVoiceButton } from "./LiveVoiceButton";
import { StreamingAssistantBubble } from "./StreamingAssistantBubble";

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  imagePreviews?: Array<{ name: string; dataUrl: string }>;
  toolActions?: string[];
  mcpToolsUsed?: string[];
  updatedKeys?: ReportKey[];
}

interface ReportStreamDraft {
  status: string;
  thinking: string;
  content: string;
  toolActions: string[];
}

interface ReportChatProps {
  reportId: string;
  userId: string;
  sessionExpired: boolean;
  data: ReportData;
  quota: QuotaStatus;
  maxChatMessages: number;
  messages: ChatTurn[];
  canUndo: boolean;
  onUndo: () => void;
  onMessagesChange: (next: ChatTurn[]) => void;
  onAiDataUpdate: (next: ReportData) => void;
  onSessionExpired?: () => void;
  onQuotaChange: (next: QuotaStatus) => void;
  onClearChat: () => void;
  onOpenPreview: () => void;
}

function getMissingSummary(data: ReportData): string[] {
  const missing: string[] = [];
  if (!data.intern_name_last_first.trim() || !data.intern_name_first_last.trim()) missing.push("Intern name");
  if (!data.date_from.trim() || !data.date_to.trim()) missing.push("Dates (From–To)");
  if (!DAYS.some((d) => data[`${d}_accomplishments`].trim())) missing.push("Daily tasks (Mon–Fri)");
  if (!data.hours_this_week.trim()) missing.push("Hours this week");
  if (!data.total_hours_worked.trim()) missing.push("Total hours");
  return missing;
}

export function ReportChat({
  reportId,
  userId,
  sessionExpired,
  data,
  quota,
  maxChatMessages,
  messages,
  canUndo,
  onUndo,
  onMessagesChange,
  onAiDataUpdate,
  onQuotaChange,
  onSessionExpired,
  onClearChat,
  onOpenPreview,
}: ReportChatProps) {
  const [input, setInput] = useState("");
  const online = useOnline();
  const composerKey = `accomplish:report-message:${userId}:${reportId}`;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const cached = window.localStorage.getItem(composerKey);
        if (cached) setInput((current) => current || cached);
      } catch {
        // Browser storage may be unavailable.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [composerKey]);
  const [sending, setSending] = useState(false);
  const [reasoningMode, setReasoningMode] = useState<"fast" | "think">("fast");
  const [attachedImages, setAttachedImages] = useState<AttachedChatFile[]>([]);
  const [streamDraft, setStreamDraft] = useState<ReportStreamDraft | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedRetryPayload, setFailedRetryPayload] = useState<{ history: ChatTurn[]; images: AttachedChatFile[] } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const latestDraftRef = useRef<ReportStreamDraft | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending, streamDraft?.content, streamDraft?.thinking]);

  async function handleCopyReply(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Ignore clipboard failures
    }
  }

  const missing = getMissingSummary(data);
  const hasAnyTasks = DAYS.some((d) => data[`${d}_accomplishments`].trim().length > 0);
  const missingReflections =
    !data.new_trainings.trim() && !data.problems_encountered.trim() && !data.solutions_done.trim();

  const quickPrompts: Array<{ label: string; prompt: string }> = [];
  if (hasAnyTasks) {
    quickPrompts.push({
      label: "Polish past tense",
      prompt: "Review my Monday-Friday tasks and polish any grammar or tense into formal past-tense report bullets.",
    });
    if (missingReflections) {
      quickPrompts.push({
        label: "Draft reflections",
        prompt:
          "Based on my daily tasks, draft concise realistic new trainings, problems encountered, and solutions done in the report.",
      });
    }
    if (!data.hours_this_week.trim() || !data.total_hours_worked.trim()) {
      quickPrompts.push({
        label: "Compute hours",
        prompt: "Calculate and fill my hours this week and cumulative total hours worked.",
      });
    }
  } else {
    quickPrompts.push({
      label: "Fill week dates & profile",
      prompt: "Auto-fill my report dates from my internship calendar and profile defaults.",
    });
    quickPrompts.push({
      label: "Check what's missing",
      prompt: "Check which fields are currently missing in this report.",
    });
  }

  const quotaBlocked = quota.isBlocked || (!quota.allowed && !quota.personalGroq);
  const contextCount = messages.length;
  const composerDisabled = sending || quotaBlocked || !online || sessionExpired;
  void maxChatMessages;

  function handleStop() {
    abortRef.current?.abort();
  }

  async function handleImagesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const slots = Math.max(0, 3 - attachedImages.length);
    if (slots === 0) {
      setError("Maximum 3 image attachments per message.");
      return;
    }
    const added: AttachedChatFile[] = [];
    for (const file of Array.from(files).slice(0, slots)) {
      if (!file.type.startsWith("image/") && !/\.(?:png|jpe?g|webp|gif)$/i.test(file.name)) {
        setError(`Only images/screenshots (.png, .jpg, .webp) are supported here.`);
        continue;
      }
      try {
        const read = await readChatAttachment(file);
        if (read.kind === "image" && read.imageDataUrl) {
          added.push(read);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : `Could not attach ${file.name}.`);
      }
    }
    if (added.length > 0) {
      setAttachedImages((prev) => [...prev, ...added].slice(0, 3));
    }
  }

  async function submitHistory(
    nextHistory: ChatTurn[],
    imagesToSend: AttachedChatFile[] = [],
    attempt = 0,
  ): Promise<void> {
    const controller = new AbortController();
    abortRef.current = controller;
    const initialDraft: ReportStreamDraft = {
      status: "Responding…",
      thinking: "",
      content: "",
      toolActions: [],
    };
    latestDraftRef.current = initialDraft;
    setStreamDraft(initialDraft);

    const patchDraft = (fn: (prev: ReportStreamDraft) => ReportStreamDraft) => {
      const next = fn(latestDraftRef.current ?? initialDraft);
      latestDraftRef.current = next;
      setStreamDraft(next);
    };

    try {
      const res = await fetch("/api/chat-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          reportId,
          reasoningMode,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          images: imagesToSend
            .filter((img) => Boolean(img.imageDataUrl))
            .map((img) => ({
              name: img.name,
              dataUrl: img.imageDataUrl!,
              mimeType: img.mimeType || "image/webp",
            })),
          currentData: data,
        }),
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.includes("text/event-stream")) {
        const json = await parseJsonResponse<{
          reply?: string;
          thinking?: string;
          structuredData?: ReportData;
          updatedKeys?: ReportKey[];
          toolActions?: string[];
          mcpToolsUsed?: string[];
          quota?: QuotaStatus;
          retryAfterSeconds?: number;
          error?: string;
        }>(res);
        if (json?.quota) onQuotaChange(json.quota);

        if (res.status === 401) {
          onSessionExpired?.();
          throw new Error("Your session expired. Sign in again to continue.");
        }
        if (res.status === 429 && json?.retryAfterSeconds && attempt < 1) {
          const waitSecs = Math.max(2, Math.min(8, Number(json?.retryAfterSeconds ?? 4)));
          setQueueNotice(`High concurrent traffic — retrying automatically in ${waitSecs}s…`);
          await new Promise((r) => setTimeout(r, waitSecs * 1000));
          controller.signal.throwIfAborted();
          setQueueNotice(null);
          return submitHistory(nextHistory, imagesToSend, attempt + 1);
        }

        if (!res.ok || !json?.reply) {
          throw new Error(json?.error ?? `Could not reach AI assistant (HTTP ${res.status}).`);
        }

        if (
          json.structuredData &&
          ((json.updatedKeys && json.updatedKeys.length > 0) || JSON.stringify(json.structuredData) !== JSON.stringify(data))
        ) {
          onAiDataUpdate(json.structuredData);
        }

        setFailedRetryPayload(null);
        const assistantTurn: ChatTurn = {
          id: `a-${crypto.randomUUID()}`,
          role: "assistant",
          content: json.reply,
          ...(json.thinking ? { thinking: json.thinking } : {}),
          toolActions: json.toolActions,
          mcpToolsUsed: json.mcpToolsUsed,
          updatedKeys: json.updatedKeys,
        };
        onMessagesChange([...nextHistory, assistantTurn]);
      try {
        if (window.localStorage.getItem(composerKey)?.trim() === nextHistory.at(-1)?.content) {
          window.localStorage.removeItem(composerKey);
        }
      } catch {
        // Browser storage may be unavailable.
      }
        return;
      }

      type ReportDonePayload = {
        reply?: string;
        thinking?: string;
        structuredData?: ReportData;
        updatedKeys?: ReportKey[];
        toolActions?: string[];
        mcpToolsUsed?: string[];
        quota?: QuotaStatus;
      };

      const donePayload = await consumeChatSseStream<ReportDonePayload>(res, {
        onStatus: (status) => patchDraft((prev) => ({ ...prev, status })),
        onThinking: (delta) => patchDraft((prev) => ({ ...prev, thinking: prev.thinking + delta })),
        onContent: (delta) => patchDraft((prev) => ({ ...prev, content: prev.content + delta })),
        onToolAction: (action) =>
          patchDraft((prev) =>
            prev.toolActions.includes(action)
              ? prev
              : { ...prev, toolActions: [...prev.toolActions, action] },
          ),
        onReset: (content, thinking) =>
          patchDraft((prev) => ({
            ...prev,
            ...(content !== undefined ? { content } : {}),
            ...(thinking !== undefined ? { thinking } : {}),
          })),
      });

      if (donePayload?.quota) onQuotaChange(donePayload.quota);
      const finalReply = donePayload?.reply || latestDraftRef.current?.content.trim();
      if (!finalReply) {
        throw new Error("The assistant didn’t finish this reply. Retry to send your message again.");
      }

      if (
        donePayload?.structuredData &&
        ((donePayload.updatedKeys && donePayload.updatedKeys.length > 0) ||
          JSON.stringify(donePayload.structuredData) !== JSON.stringify(data))
      ) {
        onAiDataUpdate(donePayload.structuredData);
      }

      setFailedRetryPayload(null);
      const finalThinking = donePayload?.thinking ?? (latestDraftRef.current?.thinking.trim() || undefined);
      const assistantTurn: ChatTurn = {
        id: `a-${crypto.randomUUID()}`,
        role: "assistant",
        content: finalReply,
        ...(finalThinking ? { thinking: finalThinking } : {}),
        toolActions: donePayload?.toolActions ?? latestDraftRef.current?.toolActions,
        mcpToolsUsed: donePayload?.mcpToolsUsed,
        updatedKeys: donePayload?.updatedKeys,
      };
      onMessagesChange([...nextHistory, assistantTurn]);
    } catch (err) {
      setQueueNotice(null);
      if (err instanceof DOMException && err.name === "AbortError") {
        const partial = latestDraftRef.current?.content.trim();
        const partialThink = latestDraftRef.current?.thinking.trim();
        if (partial) {
          onMessagesChange([
            ...nextHistory,
            {
              id: `a-${crypto.randomUUID()}`,
              role: "assistant",
              content: partial,
              ...(partialThink ? { thinking: partialThink } : {}),
              toolActions: latestDraftRef.current?.toolActions,
            },
          ]);
          setFailedRetryPayload(null);
        } else {
          setFailedRetryPayload({ history: nextHistory, images: imagesToSend });
          setError("Generation stopped.");
        }
      } else {
        setFailedRetryPayload({ history: nextHistory, images: imagesToSend });
        setError(err instanceof Error ? err.message : "Failed to send message.");
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      latestDraftRef.current = null;
      setStreamDraft(null);
    }
  }

  async function sendMessage(overrideText?: string) {
    const text = (overrideText ?? input).trim();
    if ((!text && attachedImages.length === 0) || composerDisabled) return;

    setError(null);
    setQueueNotice(null);
    setFailedRetryPayload(null);
    const imagesNow = overrideText ? [] : [...attachedImages];
    const finalText = text || "Extract my work accomplishments and details from the attached image(s) into this report.";
    const userTurn: ChatTurn = {
      id: `u-${crypto.randomUUID()}`,
      role: "user",
      content: finalText,
      ...(imagesNow.length > 0
        ? {
            imagePreviews: imagesNow
              .filter((img) => Boolean(img.imageDataUrl))
              .map((img) => ({ name: img.name, dataUrl: img.imageDataUrl! })),
          }
        : {}),
    };
    const nextHistory = [...messages, userTurn];
    onMessagesChange(nextHistory);
    if (!overrideText) {
      setInput("");
      setAttachedImages([]);
      if (inputRef.current) {
        inputRef.current.style.height = "auto";
        inputRef.current.style.overflowY = "hidden";
      }
    }
    setSending(true);
    try {
      await submitHistory(nextHistory, imagesNow, 0);
    } finally {
      setSending(false);
    }
  }

  async function handleRegenerate() {
    if (sending || !online || sessionExpired || messages.length < 2) return;
    const lastIdx = messages.length - 1;
    const baseHistory = messages[lastIdx]?.role === "assistant" ? messages.slice(0, lastIdx) : messages;
    if (!baseHistory.some((m) => m.role === "user")) return;
    onMessagesChange(baseHistory);
    setError(null);
    setSending(true);
    try {
      await submitHistory(baseHistory, [], 0);
    } finally {
      setSending(false);
    }
  }

  async function retryLastFailed() {
    if (!failedRetryPayload || sending || !online || sessionExpired) return;
    setError(null);
    setQueueNotice(null);
    setSending(true);
    try {
      await submitHistory(failedRetryPayload.history, failedRetryPayload.images, 0);
    } finally {
      setSending(false);
    }
  }

  const lastAssistantIdx = messages.reduce(
    (acc, m, idx) =>
      m.role === "assistant" && m.id !== "welcome" && m.id !== "welcome-existing" && m.id !== "cleared-chat"
        ? idx
        : acc,
    -1,
  );

  return (
    <Card className="overflow-hidden flex flex-col">
      {/* Header */}
      <div className="border-b border-line px-3.5 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 bg-inset">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex size-7 items-center justify-center rounded-lg border border-control bg-white shrink-0">
            <AppIcon name="bot" className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-foreground leading-tight">Report Assistant</h2>
            <p className="text-xs text-secondary-ink truncate">
              {missing.length === 0
                ? "Main sections complete — ask anytime for refinements"
                : "Share notes in English or Tagalog to build your weekly preview"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            title="Full conversation history with automatic sliding context window"
            className="hidden sm:inline font-mono text-xs text-muted-ink tabular-nums pr-0.5"
          >
            {contextCount} msg{contextCount === 1 ? "" : "s"}
          </span>

          {canUndo && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onUndo}
              disabled={sending}
              title="Undo last change made to the report"
            >
              <AppIcon name="undo" className="size-4" />
              <span>Undo</span>
            </Button>
          )}

          {messages.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onClearChat}
              disabled={sending}
              title="Clear chat messages only — keeps your filled .docx document intact"
            >
              <Eraser className="size-3.5 text-secondary-ink" />
              <span className="hidden xs:inline">Clear</span>
            </Button>
          )}
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        aria-label="Accomplish AI conversation"
        className="flex-1 h-[calc(100dvh-17rem)] min-h-[320px] sm:h-[calc(100dvh-16rem)] xl:h-[calc(100dvh-13.5rem)] xl:max-h-[740px] overflow-y-auto px-3 sm:px-4 py-3.5 space-y-4 bg-canvas"
      >
        {messages.map((m, mIdx) => (
          <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
            <div
              className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                m.role === "user"
                  ? "max-w-[88%] bg-foreground text-canvas rounded-br-sm whitespace-pre-wrap shadow-xs"
                  : "w-full max-w-[96%] bg-white border border-line text-foreground rounded-bl-sm shadow-[0_1px_3px_rgba(31,27,22,0.04)]"
              }`}
            >
              {m.role === "assistant" ? (
                <>
                  <ChatThinkingBlock thinking={m.thinking} />
                  <ChatMarkdown content={m.content} />
                </>
              ) : (
                <>
                  {m.imagePreviews && m.imagePreviews.length > 0 && (
                    <div className="mb-1.5 flex flex-wrap gap-1.5">
                      {m.imagePreviews.map((img, iIdx) => (
                        <div key={iIdx} className="overflow-hidden rounded-lg border border-white/20 bg-black/20">
                          <Image
                            src={img.dataUrl}
                            alt={img.name}
                            width={140}
                            height={96}
                            unoptimized
                            className="h-24 w-auto max-w-[160px] object-cover"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <div>{m.content}</div>
                </>
              )}
            </div>
            {m.role === "assistant" && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {Array.from(new Set(m.toolActions ?? [])).map((act, idx) => (
                  <Badge key={idx} variant="success" className="font-medium">
                    <AppIcon name="check" className="size-3.5" />
                    {act}
                  </Badge>
                ))}
                {m.id !== "welcome" && m.id !== "welcome-existing" && m.id !== "cleared-chat" && (
                  <>
                    <ChatListenButton text={m.content} />
                    <button
                      type="button"
                      onClick={() => void handleCopyReply(m.id, m.content)}
                      className="inline-flex items-center gap-1 rounded-md border border-control bg-white px-2 py-0.5 text-xs font-medium text-secondary-ink hover:bg-inset hover:text-foreground transition-colors cursor-pointer"
                      title="Copy reply"
                    >
                      {copiedId === m.id ? <AppIcon name="check" className="size-3.5" /> : <AppIcon name="copy" className="size-3.5" />}
                      <span>{copiedId === m.id ? "Copied" : "Copy"}</span>
                    </button>
                  </>
                )}
                {mIdx === lastAssistantIdx && !sending && (
                  <button
                    type="button"
                    disabled={quotaBlocked}
                    onClick={() => void handleRegenerate()}
                    className="inline-flex items-center gap-1 rounded-md border border-control bg-white px-2 py-0.5 text-xs font-medium text-secondary-ink hover:bg-inset hover:text-foreground transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <AppIcon name="refresh" className="size-3.5" />
                    <span>Regenerate</span>
                  </button>
                )}
                {m.toolActions && m.toolActions.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenPreview}
                    className="xl:hidden inline-flex items-center gap-1 rounded-md bg-foreground px-2.5 py-0.5 text-xs font-medium text-canvas cursor-pointer"
                  >
                    <AppIcon name="eye" className="size-3.5" />
                    <span>View Preview</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ))}

        {sending && streamDraft && (
          <StreamingAssistantBubble
            status={streamDraft.status}
            thinking={streamDraft.thinking}
            content={streamDraft.content}
            toolActions={streamDraft.toolActions}
            queueNotice={queueNotice}
            maxWidthClass="max-w-[92%]"
          />
        )}
      </div>

      {error && (
        <div className="mx-3.5 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-danger flex items-center justify-between gap-2">
          <span>{error}</span>
          {failedRetryPayload && (
            <Button type="button" size="sm" variant="destructive" onClick={() => void retryLastFailed()}>
              Retry
            </Button>
          )}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="border-t border-line bg-white px-3 py-2.5 space-y-2"
      >
        {quickPrompts.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {quickPrompts.slice(0, 3).map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={composerDisabled}
                onClick={() => void sendMessage(item.prompt)}
                className="shrink-0 rounded-lg border border-control bg-canvas px-2.5 py-1 text-xs font-medium text-foreground hover:border-brand-line hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {attachedImages.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attachedImages.map((img) => (
              <span
                key={img.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-control bg-canvas px-2 py-1 text-[11px] font-medium text-foreground"
              >
                {img.imageDataUrl && (
                  <Image
                    src={img.imageDataUrl}
                    alt={img.name}
                    width={24}
                    height={24}
                    unoptimized
                    className="size-5 rounded object-cover shrink-0"
                  />
                )}
                <span className="max-w-28 truncate">{img.name}</span>
                <span className="text-[10px] text-muted-ink tabular-nums">{formatFileSize(img.sizeBytes)}</span>
                <button
                  type="button"
                  onClick={() => setAttachedImages((prev) => prev.filter((a) => a.id !== img.id))}
                  aria-label={`Remove ${img.name}`}
                  className="rounded p-0.5 text-muted-ink hover:bg-inset hover:text-foreground cursor-pointer"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <input
          ref={imageInputRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void handleImagesSelected(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="rounded-2xl border border-control bg-canvas px-3 py-2 focus-within:border-brand focus-within:bg-white transition-colors duration-150">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              try {
                if (e.target.value) window.localStorage.setItem(composerKey, e.target.value);
                else window.localStorage.removeItem(composerKey);
              } catch {
                // Browser storage may be unavailable.
              }
              const el = e.currentTarget;
              el.style.height = "auto";
              const nextH = Math.min(el.scrollHeight, 120);
              el.style.height = `${nextH}px`;
              el.style.overflowY = el.scrollHeight > 120 ? "auto" : "hidden";
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items ?? []);
              const imgs = items
                .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
                .map((item) => item.getAsFile())
                .filter((f): f is File => Boolean(f));
              if (imgs.length > 0) {
                e.preventDefault();
                const dt = new DataTransfer();
                imgs.forEach((f) => dt.items.add(f));
                void handleImagesSelected(dt.files);
              }
            }}
            disabled={sending}
            aria-label="Report message"
            placeholder="Ask AI, paste notes, or paste screenshots"
            className="chat-prompt w-full bg-transparent py-1 text-base sm:text-sm leading-snug text-foreground placeholder:text-muted-ink resize-none overflow-hidden max-h-[120px] disabled:opacity-60"
          />

          <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-line/80 pt-1.5">
            <div className="flex items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                disabled={composerDisabled}
                onClick={() => setReasoningMode((m) => (m === "fast" ? "think" : "fast"))}
                title={
                  reasoningMode === "think"
                    ? "Think mode — model shows reasoning trace"
                    : "Fast mode — direct concise edits with low token usage"
                }
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  reasoningMode === "think"
                    ? "border-brand bg-brand-soft text-brand-strong"
                    : "border-control bg-white text-secondary-ink hover:bg-inset"
                }`}
              >
                <AppIcon name={reasoningMode === "think" ? "assistant" : "goal"} className="size-3.5" />
                <span>{reasoningMode === "think" ? "Think" : "Fast"}</span>
              </button>

              <button
                type="button"
                disabled={composerDisabled || attachedImages.length >= 3}
                onClick={() => imageInputRef.current?.click()}
                title="Attach notes photo or screenshot"
                aria-label="Attach image"
                className="inline-flex size-8 items-center justify-center rounded-lg border border-control bg-white text-secondary-ink hover:bg-inset hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                <AppIcon name="attach" className="size-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <LiveVoiceButton
                disabled={composerDisabled}
                onAppendText={(spoken) =>
                  setInput((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
                }
                onSendLiveNotes={(spoken) => void sendMessage(spoken)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onOpenPreview}
                className="xl:hidden h-8 px-2"
                title="View document preview"
                aria-label="View document preview"
              >
                <AppIcon name="eye" className="size-4" />
              </Button>
              {sending ? (
                <Button type="button" size="sm" variant="destructive" onClick={handleStop} className="h-8 px-3 rounded-lg">
                  <Square className="size-3 fill-current" />
                  <span>Stop</span>
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  variant="accent"
                  disabled={composerDisabled || (!input.trim() && attachedImages.length === 0)}
                  className="h-8 px-3 rounded-lg"
                >
                  <Send className="size-3.5" />
                  <span>Send</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </form>
    </Card>
  );
}
