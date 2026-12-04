"use client";

import { useEffect, useRef, useState } from "react";
import {
  Eraser,
  Loader2,
  Send,
  Square,
} from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import type { QuotaStatus } from "@/lib/admin";
import { consumeChatSseStream } from "@/lib/ai/chat-stream";
import { parseJsonResponse } from "@/lib/client-json";
import { DAYS, type ReportData, type ReportKey } from "@/lib/report-schema";
import { AnimatedCheckIcon } from "@/components/icons/AnimatedIcons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatThinkingBlock } from "./ChatThinkingBlock";
import { LiveVoiceButton } from "./LiveVoiceButton";

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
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
  data: ReportData;
  quota: QuotaStatus;
  maxChatMessages: number;
  messages: ChatTurn[];
  canUndo: boolean;
  onUndo: () => void;
  onMessagesChange: (next: ChatTurn[]) => void;
  onAiDataUpdate: (next: ReportData) => void;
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
  data,
  quota,
  maxChatMessages,
  messages,
  canUndo,
  onUndo,
  onMessagesChange,
  onAiDataUpdate,
  onQuotaChange,
  onClearChat,
  onOpenPreview,
}: ReportChatProps) {
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [streamDraft, setStreamDraft] = useState<ReportStreamDraft | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedRetryPayload, setFailedRetryPayload] = useState<ChatTurn[] | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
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

  const quotaBlocked = !quota.allowed;
  const contextCount = messages.length;
  const composerDisabled = sending || quotaBlocked;
  void maxChatMessages;

  function handleStop() {
    abortRef.current?.abort();
  }

  async function submitHistory(nextHistory: ChatTurn[], attempt = 0): Promise<void> {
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
      setStreamDraft((prev) => {
        const next = fn(prev ?? initialDraft);
        latestDraftRef.current = next;
        return next;
      });
    };

    try {
      const res = await fetch("/api/chat-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          reportId,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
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

        if (res.status === 429 && attempt < 1) {
          const waitSecs = Math.max(2, Math.min(8, Number(json?.retryAfterSeconds ?? 4)));
          setQueueNotice(`High concurrent traffic — retrying automatically in ${waitSecs}s…`);
          await new Promise((r) => setTimeout(r, waitSecs * 1000));
          setQueueNotice(null);
          return submitHistory(nextHistory, attempt + 1);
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
        throw new Error("Could not reach AI assistant.");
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
          setFailedRetryPayload(nextHistory);
          setError("Generation stopped.");
        }
      } else {
        setFailedRetryPayload(nextHistory);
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
    if (!text || composerDisabled) return;

    setError(null);
    setQueueNotice(null);
    setFailedRetryPayload(null);
    const userTurn: ChatTurn = { id: `u-${crypto.randomUUID()}`, role: "user", content: text };
    const nextHistory = [...messages, userTurn];
    onMessagesChange(nextHistory);
    if (!overrideText) {
      setInput("");
      if (inputRef.current) {
        inputRef.current.style.height = "auto";
        inputRef.current.style.overflowY = "hidden";
      }
    }
    setSending(true);
    try {
      await submitHistory(nextHistory, 0);
    } finally {
      setSending(false);
    }
  }

  async function retryLastFailed() {
    if (!failedRetryPayload || sending) return;
    setError(null);
    setQueueNotice(null);
    setSending(true);
    try {
      await submitHistory(failedRetryPayload, 0);
    } finally {
      setSending(false);
    }
  }

  return (
    <Card className="overflow-hidden flex flex-col">
      {/* Header */}
      <div className="border-b border-[#E6DFD3] px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-[#EFE9DF]">
        <div className="flex items-center gap-2.5 min-w-0">
          <Icons8Icon name="bot" className="size-6 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-[#1F1B16] leading-tight">Report Assistant</h2>
            <p className="text-xs text-[#5E554A] truncate">
              {missing.length === 0
                ? "Main sections complete — ask anytime for refinements"
                : "Share notes in English or Tagalog to build your weekly preview"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            title="Full conversation history with automatic sliding context window"
            className="font-mono text-xs text-[#7B7266] tabular-nums"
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
              <Icons8Icon name="undo" className="size-4" />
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
              <Eraser className="size-3.5 text-[#5E554A]" />
              <span>Clear Chat</span>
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
        className="flex-1 h-[54dvh] min-h-[280px] sm:h-[58dvh] xl:h-[calc(100dvh-19.5rem)] xl:max-h-[660px] overflow-y-auto px-4 py-3.5 space-y-3 bg-[#F7F4EE]"
      >
        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
            <div
              className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                m.role === "user"
                  ? "bg-[#1F1B16] text-[#F7F4EE] rounded-br-xs whitespace-pre-wrap"
                  : "bg-white border border-[#E6DFD3] text-[#1F1B16] rounded-bl-xs"
              }`}
            >
              {m.role === "assistant" ? (
                <>
                  <ChatThinkingBlock thinking={m.thinking} />
                  <ChatMarkdown content={m.content} />
                </>
              ) : (
                m.content
              )}
            </div>
            {m.role === "assistant" && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {Array.from(new Set(m.toolActions ?? [])).map((act, idx) => (
                  <Badge key={idx} variant="success" className="font-medium">
                    <AnimatedCheckIcon className="size-3" />
                    {act}
                  </Badge>
                ))}
                {m.id !== "welcome" && m.id !== "welcome-existing" && m.id !== "cleared-chat" && (
                  <button
                    type="button"
                    onClick={() => void handleCopyReply(m.id, m.content)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#D9D2C5] bg-white px-2 py-0.5 text-xs font-medium text-[#5E554A] hover:bg-[#EFE9DF] hover:text-[#1F1B16] transition-colors cursor-pointer"
                    title="Copy reply"
                  >
                    {copiedId === m.id ? <Icons8Icon name="check" className="size-3.5" /> : <Icons8Icon name="copy" className="size-3.5" />}
                    <span>{copiedId === m.id ? "Copied" : "Copy"}</span>
                  </button>
                )}
                {m.toolActions && m.toolActions.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenPreview}
                    className="xl:hidden inline-flex items-center gap-1 rounded-md bg-[#1F1B16] px-2.5 py-0.5 text-xs font-medium text-[#F7F4EE] cursor-pointer"
                  >
                    <Icons8Icon name="eye" className="size-3.5" />
                    <span>View Preview</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ))}

        {sending && streamDraft && (
          <div className="flex flex-col items-start">
            <div className="max-w-[92%] rounded-xl rounded-bl-xs border border-[#E6DFD3] bg-white px-3.5 py-2.5 text-sm leading-relaxed text-[#1F1B16]">
              <ChatThinkingBlock
                thinking={streamDraft.thinking}
                isActiveThinking={Boolean(streamDraft.thinking.trim()) && !streamDraft.content}
              />
              {streamDraft.content ? (
                <div>
                  <ChatMarkdown content={streamDraft.content} streaming />
                  <span
                    aria-hidden="true"
                    className="inline-block ml-0.5 h-3.5 w-1.5 align-middle rounded-xs bg-[#1D4ED8] animate-pulse"
                  />
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 text-xs text-[#5E554A]">
                  <Loader2 className="size-3.5 animate-spin text-[#1D4ED8]" />
                  <span className="font-medium">{queueNotice ?? streamDraft.status}</span>
                </div>
              )}
            </div>
            {streamDraft.toolActions.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {streamDraft.toolActions.map((act, idx) => (
                  <Badge key={idx} variant="success" className="font-medium">
                    <AnimatedCheckIcon className="size-3" />
                    {act}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="mx-3.5 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B] flex items-center justify-between gap-2">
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
        className="border-t border-[#E6DFD3] bg-white p-2.5 space-y-2"
      >
        {quickPrompts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {quickPrompts.slice(0, 3).map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={composerDisabled}
                onClick={() => void sendMessage(item.prompt)}
                className="rounded-md border border-[#D9D2C5] bg-[#F7F4EE] px-2.5 py-1 text-xs font-medium text-[#1F1B16] hover:border-[#C7D7FE] hover:bg-[#EEF4FF] hover:text-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 transition-colors cursor-pointer disabled:opacity-50"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2 rounded-lg border border-[#D9D2C5] bg-[#F7F4EE] px-2.5 py-1.5 focus-within:border-[#1D4ED8] focus-within:bg-white transition-colors duration-150">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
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
            disabled={composerDisabled}
            placeholder="Ask AI or paste weekly notes"
            className="flex-1 bg-transparent py-1.5 text-base sm:text-sm leading-snug text-[#1F1B16] placeholder:text-[#7B7266] outline-none resize-none overflow-hidden max-h-[120px] disabled:opacity-60"
          />

          <div className="flex items-center gap-1.5 shrink-0 pb-0.5">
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
              className="xl:hidden h-9 w-9 p-0 sm:h-8 sm:w-auto sm:px-2.5"
              title="View document preview"
              aria-label="View document preview"
            >
              <Icons8Icon name="eye" className="size-4" />
            </Button>
            {sending ? (
              <Button type="button" size="sm" variant="destructive" onClick={handleStop} className="h-9 sm:h-8 px-3">
                <Square className="size-3 fill-current" />
                <span>Stop</span>
              </Button>
            ) : (
              <Button
                type="submit"
                size="sm"
                variant="accent"
                disabled={composerDisabled || !input.trim()}
                className="h-9 sm:h-8 px-3"
              >
                <Send className="size-3.5" />
                <span>Send</span>
              </Button>
            )}
          </div>
        </div>
      </form>
    </Card>
  );
}
