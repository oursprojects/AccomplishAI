"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ExternalLink,
  History,
  Maximize2,
  Minimize2,
  Paperclip,
  Send,
  Slash,
  Square,
  X,
} from "@/components/icons/UiIcons";
import type { QuotaStatus } from "@/lib/admin";
import { consumeChatSseStream } from "@/lib/ai/chat-stream";
import { Dialog } from "./ui/dialog";
import type { SavedReportUpdate } from "@/lib/report-updates";
import { Sticker } from "./Sticker";
import { AppIcon, type AppIconName } from "@/components/icons/AppIcon";
import { LiveVoiceButton } from "@/components/LiveVoiceButton";
import {
  ACCEPTED_CHAT_FILE_EXTENSIONS,
  formatFileSize,
  readChatAttachment,
  type AttachedChatFile,
} from "@/lib/chat-file-reader";
import { parseJsonResponse } from "@/lib/client-json";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatThinkingBlock } from "./ChatThinkingBlock";
import { ChatListenButton } from "./ChatListenButton";
import { StreamingAssistantBubble } from "./StreamingAssistantBubble";

interface StreamDraftState {
  status: string;
  thinking: string;
  content: string;
  toolActions: string[];
}

interface ChatAttachmentMeta {
  name: string;
  sizeBytes: number;
  kind?: "text" | "image";
  previewDataUrl?: string;
}

interface WebSource {
  title: string;
  url: string;
}

interface GlobalChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  sources?: WebSource[];
  attachments?: ChatAttachmentMeta[];
  toolActions?: string[];
  mcpToolsUsed?: string[];
  createdReportId?: string;
  model?: string;
}

interface SavedThread {
  id: string;
  title: string;
  updatedAt: string;
  messages: GlobalChatTurn[];
}

const STARTER_PROMPTS: [AppIconName, string][] = [
  ["analytics", "Chart my weekly and cumulative OJT hours"],
  ["calendar", "Find missing weeks in my reports"],
  ["search", "Summarize the skills I practiced across my reports"],
  ["flowchart", "Draw a flowchart of my OJT workflow"],
];

const SLASH_COMMANDS: ReadonlyArray<{
  cmd: string;
  label: string;
  desc: string;
  template: string;
  iconName: AppIconName;
}> = [
    {
      cmd: "/analytics",
      label: "OJT Analytics & Forecast",
      desc: "Compute pace, projected finish date & progress chart",
      template: "Analyze my OJT analytics, projected completion date, and chart my weekly & cumulative hours.",
      iconName: "analytics",
    },
    {
      cmd: "/chart",
      label: "Interactive Chart",
      desc: "Generate a Bar, Line, or Pie chart",
      template: "Create an interactive bar/line chart of ",
      iconName: "chart",
    },
    {
      cmd: "/mermaid",
      label: "Mermaid Diagram",
      desc: "Flowchart, Sequence, ERD, Timeline, or Mindmap",
      template: "Create a Mermaid diagram for ",
      iconName: "flowchart",
    },
    {
      cmd: "/excel",
      label: "Excel Workbook (.xlsx)",
      desc: "Export tables or OJT hours into Excel",
      template: "Generate a downloadable Excel (.xlsx) workbook of ",
      iconName: "excel",
    },
    {
      cmd: "/pdf",
      label: "PDF Document (.pdf)",
      desc: "Generate a formatted PDF summary or report",
      template: "Generate a downloadable PDF report of ",
      iconName: "pdf",
    },
    {
      cmd: "/docx",
      label: "Word Document (.docx)",
      desc: "Generate a formatted .docx document or letter",
      template: "Generate a downloadable Word (.docx) document for ",
      iconName: "document",
    },
    {
      cmd: "/search",
      label: "Search All Reports",
      desc: "Find keywords, trainings, or problems across weeks",
      template: "Search across all my saved weekly reports for ",
      iconName: "search",
    },
    {
      cmd: "/web",
      label: "Web Search",
      desc: "Search the live web with source citations",
      template: "Search the web for: ",
      iconName: "globe",
    },
  ];

const INITIAL_WELCOME: GlobalChatTurn = {
  id: "global-welcome",
  role: "assistant",
  content: "How can I help with your reports?",
};

function makeEmptyThread(): SavedThread {
  return {
    id: `thr-${crypto.randomUUID()}`,
    title: "New Chat",
    updatedAt: new Date().toISOString(),
    messages: [INITIAL_WELCOME],
  };
}

interface GlobalAssistantDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userEmail: string;
  quota?: QuotaStatus;
}

export function GlobalAssistantDrawer({
  open,
  onOpenChange,
  userEmail,
  quota,
}: GlobalAssistantDrawerProps) {
  const pathname = usePathname();
  const router = useRouter();
  const threadsStorageKey = `accomplish-global-threads:${userEmail || "user"}`;
  const legacySessionKey = `accomplish-global-ai:${userEmail || "user"}`;

  const [threads, setThreads] = useState<SavedThread[]>(() => [makeEmptyThread()]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<AttachedChatFile[]>([]);
  const [draggingFile, setDraggingFile] = useState(false);
  const [sending, setSending] = useState(false);
  const [reasoningMode, setReasoningMode] = useState<"fast" | "think">("fast");
  const [webSearch, setWebSearch] = useState(false);
  const [wideMode, setWideMode] = useState(false);
  const [searchChats, setSearchChats] = useState("");
  const following = useRef(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [streamDraft, setStreamDraft] = useState<StreamDraftState | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastAttachments = useRef<{ turnId: string; files: AttachedChatFile[] } | null>(null);
  const latestDraftRef = useRef<StreamDraftState | null>(null);

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0];
  const messages = useMemo(() => activeThread?.messages ?? [INITIAL_WELCOME], [activeThread]);

  function updateActiveMessages(updater: (prev: GlobalChatTurn[]) => GlobalChatTurn[], titleCandidate?: string) {
    setThreads((prevThreads) => {
      const targetId = activeThread?.id ?? prevThreads[0]?.id;
      return prevThreads.map((t) => {
        if (t.id !== targetId) return t;
        const nextMsgs = updater(t.messages);
        const nextTitle =
          t.title === "New Chat" && titleCandidate
            ? titleCandidate.trim().slice(0, 46) || "New Chat"
            : t.title;
        return {
          ...t,
          title: nextTitle,
          updatedAt: new Date().toISOString(),
          messages: nextMsgs.slice(-200),
        };
      });
    });
  }

  // Hydrate saved multi-thread history cleanly from localStorage (migrating legacy sessionStorage if present)
  useEffect(() => {
    if (hydratedKey === threadsStorageKey) return;
    let restored: SavedThread[] | null = null;
    try {
      const raw = window.localStorage.getItem(threadsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedThread[];
        if (Array.isArray(parsed) && parsed.length > 0) restored = parsed;
      } else {
        const legacyRaw = window.sessionStorage.getItem(legacySessionKey);
        if (legacyRaw) {
          const legacyMsgs = JSON.parse(legacyRaw) as GlobalChatTurn[];
          if (Array.isArray(legacyMsgs) && legacyMsgs.length > 1) {
            const firstUser = legacyMsgs.find((m) => m.role === "user");
            restored = [
              {
                id: `thr-${crypto.randomUUID()}`,
                title: firstUser?.content.slice(0, 46) || "Previous Chat",
                updatedAt: new Date().toISOString(),
                messages: legacyMsgs,
              },
            ];
          }
        }
      }
    } catch {
      // Ignore storage errors
    }

    const id = window.requestAnimationFrame(() => {
      if (restored && restored.length > 0) {
        setThreads(restored);
        setActiveThreadId(restored[0].id);
      } else {
        setThreads((prev) => {
          setActiveThreadId(prev[0]?.id ?? "");
          return prev;
        });
      }
      setHydratedKey(threadsStorageKey);
    });
    return () => window.cancelAnimationFrame(id);
  }, [threadsStorageKey, legacySessionKey, hydratedKey]);

  useEffect(() => {
    if (hydratedKey !== threadsStorageKey) return;
    try {
      window.localStorage.setItem(threadsStorageKey, JSON.stringify(threads.slice(0, 20)));
    } catch {
      // Ignore storage quota errors
    }
  }, [threads, threadsStorageKey, hydratedKey]);

  useEffect(() => {
    if (!open) return;
    const panel = scrollRef.current;
    if (panel && following.current && messages.length > 1) panel.scrollTop = panel.scrollHeight;
  }, [messages, sending, streamDraft?.content, streamDraft?.thinking, open]);

  async function runChatTurn(
    historyToSend: GlobalChatTurn[],
    attachedFiles: AttachedChatFile[] = [],
    attempt = 0,
  ): Promise<void> {
    if (historyToSend.length === 0) return;
    if ((historyToSend.at(-1)?.content.length ?? 0) > 6000) {
      setError("Shorten your message to 6,000 characters or attach the text as a file.");
      return;
    }

    const turnId = historyToSend.at(-1)?.id;
    if (turnId && attachedFiles.length) lastAttachments.current = { turnId, files: attachedFiles };
    const retryAttachments = lastAttachments.current;
    const filesForTurn = attachedFiles.length > 0 ? attachedFiles
      : retryAttachments?.turnId === turnId ? retryAttachments?.files ?? []
      : [];

    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setQueueNotice(null);
    const initialDraft: StreamDraftState = {
      status: "Responding…",
      thinking: "",
      content: "",
      toolActions: [],
    };
    latestDraftRef.current = initialDraft;
    setStreamDraft(initialDraft);
    following.current = true;
    setSending(true);

    const patchDraft = (fn: (prev: StreamDraftState) => StreamDraftState) => {
      const next = fn(latestDraftRef.current ?? initialDraft);
      latestDraftRef.current = next;
      setStreamDraft(next);
    };

    let receivedSave = false;
    try {
      const textAttachments = filesForTurn
        .filter((a) => a.kind !== "image" && a.textContent)
        .map((a) => ({ name: a.name, textContent: a.textContent! }));
      const imageAttachments = filesForTurn
        .filter((a) => a.kind === "image" && a.imageDataUrl)
        .map((a) => ({
          name: a.name,
          dataUrl: a.imageDataUrl!,
          mimeType: a.mimeType || "image/webp",
        }));
      const useWeb =
        webSearch ||
        /^search the web for:/i.test(historyToSend[historyToSend.length - 1]?.content ?? "");

      const res = await fetch("/api/chat-global", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          currentPath: pathname,
          reasoningMode,
          webSearch: useWeb,
          messages: historyToSend.filter(m => m.id !== "global-welcome").slice(-60).map((m) => ({ role: m.role, content: m.content.slice(0, 6000) })),
          attachments: textAttachments,
          images: imageAttachments,
        }),
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.includes("text/event-stream")) {
        const json = await parseJsonResponse<{
          reply?: string;
          thinking?: string;
          sources?: WebSource[];
          toolActions?: string[];
          mcpToolsUsed?: string[];
          createdReportId?: string;
          updatedReport?: SavedReportUpdate;
          mutated?: boolean;
          model?: string;
          retryAfterSeconds?: number;
          error?: string;
        }>(res);

        if (res.status === 429 && json?.retryAfterSeconds && attempt < 1) {
          const waitSecs = Math.max(2, Math.min(8, Number(json?.retryAfterSeconds ?? 4)));
          setQueueNotice(`High concurrent traffic — retrying automatically in ${waitSecs}s…`);
          await new Promise((r) => setTimeout(r, waitSecs * 1000));
          controller.signal.throwIfAborted();
          setQueueNotice(null);
          return runChatTurn(historyToSend, attachedFiles, attempt + 1);
        }

        if (!res.ok || !json?.reply) {
          throw new Error(json?.error ?? `Could not reach Overall AI (HTTP ${res.status}).`);
        }

        const assistantTurn: GlobalChatTurn = {
          id: `a-${crypto.randomUUID()}`,
          role: "assistant",
          content: json.reply,
          ...(json.thinking ? { thinking: json.thinking } : {}),
          ...(json.sources?.length ? { sources: json.sources } : {}),
          toolActions: json.toolActions,
          mcpToolsUsed: json.mcpToolsUsed,
          createdReportId: json.createdReportId,
          model: json.model,
        };
        updateActiveMessages(() => [...historyToSend, assistantTurn]);

        if (json.updatedReport) {
          window.dispatchEvent(new CustomEvent("accomplish:report-updated", { detail: json.updatedReport }));
        }
        if (json.mutated || json.createdReportId) {
          router.refresh();
        }
        return;
      }

      type GlobalDonePayload = {
        reply?: string;
        thinking?: string;
        sources?: WebSource[];
        toolActions?: string[];
        mcpToolsUsed?: string[];
        createdReportId?: string;
        updatedReport?: SavedReportUpdate;
        mutated?: boolean;
        model?: string;
      };

      const donePayload = await consumeChatSseStream<GlobalDonePayload>(res, {
        onReportSaved: (detail) => {
          receivedSave = true;
          window.dispatchEvent(new CustomEvent("accomplish:report-updated", { detail }));
          patchDraft((prev) => ({ ...prev, status: "Report saved" }));
        },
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

      const finalReply = donePayload?.reply || latestDraftRef.current?.content.trim();
      if (!finalReply) {
        throw new Error("The assistant didn’t finish this reply. Retry to send your message again.");
      }

      const finalThinking = donePayload?.thinking ?? (latestDraftRef.current?.thinking.trim() || undefined);
      const assistantTurn: GlobalChatTurn = {
        id: `a-${crypto.randomUUID()}`,
        role: "assistant",
        content: finalReply,
        ...(finalThinking ? { thinking: finalThinking } : {}),
        ...(donePayload?.sources?.length ? { sources: donePayload.sources } : {}),
        toolActions: donePayload?.toolActions ?? latestDraftRef.current?.toolActions,
        mcpToolsUsed: donePayload?.mcpToolsUsed,
        createdReportId: donePayload?.createdReportId,
        model: donePayload?.model,
      };
      updateActiveMessages(() => [...historyToSend, assistantTurn]);

      if (!receivedSave && donePayload?.updatedReport) {
        window.dispatchEvent(new CustomEvent("accomplish:report-updated", { detail: donePayload.updatedReport }));
      }
      if (donePayload?.mutated || donePayload?.createdReportId) {
        router.refresh();
      }
    } catch (err) {
      setQueueNotice(null);
      if (receivedSave) {
        router.refresh();
        setError("Report changes were saved, but the reply stopped. Check the updated weeks before retrying.");
      } else if (err instanceof DOMException && err.name === "AbortError") {
        const partial = latestDraftRef.current?.content.trim();
        const partialThink = latestDraftRef.current?.thinking.trim();
        if (partial) {
          updateActiveMessages(() => [
            ...historyToSend,
            {
              id: `a-${crypto.randomUUID()}`,
              role: "assistant",
              content: partial,
              ...(partialThink ? { thinking: partialThink } : {}),
              toolActions: latestDraftRef.current?.toolActions,
            },
          ]);
        } else {
          setError("Generation stopped.");
        }
      } else {
        setError(err instanceof Error ? err.message : "Failed to send message.");
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      latestDraftRef.current = null;
      setStreamDraft(null);
      setSending(false);
    }
  }

  async function submitPrompt(promptText: string) {
    const trimmed = promptText.trim();
    if ((!trimmed && attachments.length === 0) || sending) return;

    if (trimmed.length > 6000) {
      setError("Shorten your message to 6,000 characters or attach the text as a file.");
      return;
    }
    const finalText =
      trimmed ||
      (attachments.some((a) => a.kind === "image")
        ? "Analyze the attached image(s)."
        : `Please analyze the attached file${attachments.length > 1 ? "s" : ""}.`);
    const attachedNow = [...attachments];
    const userTurn: GlobalChatTurn = {
      id: `u-${crypto.randomUUID()}`,
      role: "user",
      content: finalText,
      ...(attachedNow.length > 0
        ? {
            attachments: attachedNow.map((a) => ({
              name: a.name,
              sizeBytes: a.sizeBytes,
              kind: a.kind,
              ...(a.imageDataUrl ? { previewDataUrl: a.imageDataUrl } : {}),
            })),
          }
        : {}),
    };

    const baseHistory = [...messages, userTurn];
    updateActiveMessages(() => baseHistory, finalText);
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.overflowY = "hidden";
    }
    setAttachments([]);
    await runChatTurn(baseHistory, attachedNow);
  }

  async function handleSaveEdit(msgId: string) {
    const trimmed = editingText.trim();
    if (!trimmed || sending) return;
    if (trimmed.length > 6000) {
      setError("Shorten your message to 6,000 characters or attach the text as a file.");
      return;
    }
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx === -1) return;

    const truncated = messages.slice(0, idx + 1).map((m, i) => (i === idx ? { ...m, content: trimmed } : m));
    setEditingId(null);
    setEditingText("");
    updateActiveMessages(() => truncated, idx <= 1 ? trimmed : undefined);
    await runChatTurn(truncated);
  }

  async function handleRegenerate() {
    if (sending || messages.length === 0) return;
    const lastIdx = messages.length - 1;
    const baseHistory = messages[lastIdx]?.role === "assistant" ? messages.slice(0, lastIdx) : messages;
    if (!baseHistory.some((m) => m.role === "user")) return;
    updateActiveMessages(() => baseHistory);
    await runChatTurn(baseHistory);
  }

  function handleStop() {
    abortRef.current?.abort();
  }

  function handleNewChat() {
    if (sending) return;
    lastAttachments.current = null;
    const fresh = makeEmptyThread();
    setThreads((prev) => [fresh, ...prev].slice(0, 20));
    setActiveThreadId(fresh.id);
    setHistoryOpen(false);
    setError(null);
    setEditingId(null);
    setAttachments([]);
  }

  function handleDeleteThread(id: string) {
    if (sending) return;
    setThreads((prev) => {
      const remaining = prev.filter((t) => t.id !== id);
      if (remaining.length === 0) {
        const fresh = makeEmptyThread();
        setActiveThreadId(fresh.id);
        return [fresh];
      }
      if (id === activeThread?.id) {
        setActiveThreadId(remaining[0].id);
      }
      return remaining;
    });
  }

  async function handleFilesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const slots = Math.max(0, 3 - attachments.length);
    if (slots === 0) {
      setError("Maximum 3 file attachments per message.");
      return;
    }

    const added: AttachedChatFile[] = [];
    for (const file of Array.from(files).slice(0, slots)) {
      try {
        added.push(await readChatAttachment(file));
      } catch (err) {
        setError(err instanceof Error ? err.message : `Could not attach ${file.name}.`);
      }
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, 3));
    }
  }

  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((p) => (p === id ? null : p)), 1500);
    } catch {
      // Ignore clipboard failure
    }
  }

  if (!open) return null;
  const reportOpen = /^\/reports\/[0-9a-f-]{36}/i.test(pathname);
  const prompts: [AppIconName, string][] = reportOpen
    ? [["checklist", "Review my open report for missing entries"], ...STARTER_PROMPTS.slice(0, 3)]
    : STARTER_PROMPTS;
  const term = searchChats.trim().toLowerCase();
  const results = !term ? threads : threads.filter(t => t.title.toLowerCase().includes(term)
    || t.messages.some(m => m.id !== "global-welcome" && m.content.toLowerCase().includes(term)));

  const blocked = quota ? quota.isBlocked || (!quota.allowed && !quota.personalGroq) : false;
  const lastAssistantIdx = messages.reduce(
    (acc, m, idx) => (m.role === "assistant" && m.id !== "global-welcome" ? idx : acc),
    -1,
  );
  const slashQuery = input.startsWith("/") && !input.includes("\n") ? input.toLowerCase() : null;
  const filteredCommands =
    slashQuery !== null
      ? SLASH_COMMANDS.filter((c) => c.cmd.startsWith(slashQuery) || c.label.toLowerCase().includes(slashQuery.slice(1)))
      : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange} placement="end">
      <aside
        role="dialog"
        tabIndex={-1}
        data-app-dialog
        aria-modal="true"
        aria-label="Workspace assistant"
        onKeyDown={event => {
          if (historyOpen && event.key === "Escape") {
            event.preventDefault();
            setHistoryOpen(false);
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingFile(true);
        }}
        onDragLeave={() => setDraggingFile(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingFile(false);
          void handleFilesSelected(e.dataTransfer.files);
        }}
        className={`assistant-sheet focus:outline-none relative z-10 flex h-dvh w-full flex-col border-l border-line bg-white shadow-[0_8px_24px_rgba(31,27,22,0.1)] transition-[max-width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${wideMode ? "max-w-3xl" : "max-w-lg"
          }`}
      >
        {/* Drag overlay */}
        {draggingFile && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-brand/10 border-2 border-dashed border-brand m-2 rounded-xl">
            <div className="inline-flex items-center gap-2 rounded-lg bg-white border border-line px-4 py-2.5 text-xs font-medium text-foreground shadow-md">
              <AppIcon name="attach" className="size-4" />
              <span>Drop image, .docx, .csv, .json, .txt, or code file</span>
            </div>
          </div>
        )}

        {/* Header */}
        <div className="assistant-bar flex items-center justify-between gap-2 border-b border-line bg-white px-3.5 sm:px-4 py-2.5 sm:py-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <AppIcon name="assistant" className="size-6 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-medium text-foreground truncate"><span className="hidden min-[390px]:inline">Workspace </span>Assistant</h2>
              <p className="text-xs text-secondary-ink truncate">
                {reportOpen ? "Open report and saved weeks" : "All your saved weeks"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0 relative">
            <Button
              type="button"
              size="sm"
              variant={historyOpen ? "accent" : "outline"}
              onClick={() => {
                setHistoryOpen((v) => !v);
              }}
              title="Saved chat history" aria-label="Saved chat history" aria-expanded={historyOpen}
            >
              {historyOpen ? <History className="size-3.5" /> : <AppIcon name="history" className="size-4" />}
              <span className="hidden sm:inline text-xs tabular-nums">{threads.length}</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={sending}
              onClick={handleNewChat}
              title="Start new chat thread" aria-label="Start new chat thread"
            >
              <AppIcon name="add-file" className="size-4" />
              <span className="hidden sm:inline text-xs">New</span>
            </Button>

            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => setWideMode((v) => !v)}
              title={wideMode ? "Compact drawer view" : "Expand wide view"}
              aria-label={wideMode ? "Compact drawer view" : "Expand wide view"}
              className="hidden sm:inline-flex"
            >
              {wideMode ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              aria-label="Close assistant"
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* Saved Threads Switcher Panel */}
        {historyOpen && (
          <div className="border-b border-line bg-inset px-4 py-2.5 space-y-2 max-h-56 overflow-y-auto shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-secondary-ink">
                Saved Conversations ({threads.length})
              </span>
              <button
                type="button"
                disabled={sending}
                onClick={handleNewChat}
                className="text-xs font-medium text-brand-strong hover:underline cursor-pointer"
              >
                + New Chat
              </button>
            </div>
            <div className="space-y-1">
              <input type="search" aria-label="Search conversations" placeholder="Search titles and messages" value={searchChats}
                onChange={event => setSearchChats(event.target.value)}
                className="w-full rounded-md border border-control bg-white px-3 py-2 text-base sm:text-sm" />
              {!results.length && <p className="text-sm py-2">No conversations found. Try a week number or a shorter phrase.</p>}
              {results.map((t) => {
                const isActive = t.id === activeThread?.id;
                return (
                  <div
                    key={t.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${isActive ? "border-brand bg-white" : "border-line bg-white/80 hover:bg-white"
                      }`}
                  >
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => {
                        following.current = true;
                        setActiveThreadId(t.id);
                        setHistoryOpen(false);
                        setError(null);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span className="block font-medium text-foreground truncate">{t.title}</span>
                      <span className="block font-mono text-xs text-muted-ink tabular-nums">
                        {t.messages.length - 1} msg{t.messages.length - 1 === 1 ? "" : "s"} ·{" "}
                        {new Date(t.updatedAt).toLocaleDateString()}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => handleDeleteThread(t.id)}
                      title="Delete conversation"
                      aria-label="Delete conversation"
                      className="rounded-md p-1.5 text-muted-ink hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 cursor-pointer disabled:opacity-40"
                    >
                      <AppIcon name="trash" className="size-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {blocked && <p className="border-b border-line bg-inset px-4 py-3 text-sm" role="status">
          {quota?.isBlocked ? "Assistant access is paused. Contact your administrator to restore access."
            : "Daily limit reached. Try again after midnight Manila time or connect your Groq key in Profile."}
        </p>}
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4"
          onScroll={({currentTarget: el}) => { following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72; }}>
          <div className={`mx-auto w-full space-y-4 ${wideMode ? "max-w-2xl" : ""}`}>
          {messages.length === 1 && !sending && (
            <section className="assistant-start mx-auto max-w-md py-2 sm:py-6">
              <Sticker design="coffee" size={78} />
              <h3 className="mt-3 text-2xl font-semibold tracking-tight">What are you working on?</h3>
              <p className="mt-2 mb-5 text-sm text-secondary-ink">Ask about a week, attach a document or type / for shortcuts.</p>
              <div className="divide-y divide-line border-y border-line">
                {prompts.map(([icon, q]) => (
                  <button key={q} type="button" disabled={sending || blocked} onClick={() => void submitPrompt(q)}
                    className="flex w-full items-center gap-3 py-3.5 text-left text-sm hover:text-brand-strong disabled:opacity-50">
                    <AppIcon name={icon} className="size-5 text-brand shrink-0" />{q}
                  </button>
                ))}
              </div>
            </section>
          )}
          {messages.map((m, mIdx) => m.id === "global-welcome" ? null : (
            <div key={m.id} className={`group flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
              {m.role === "user" && editingId === m.id ? (
                <div className="w-full max-w-[90%] rounded-2xl border border-brand bg-white p-2.5 space-y-2">
                  <textarea
                    rows={3}
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    aria-label="Edit message"
                    className="w-full bg-canvas rounded-lg border border-control p-2 text-base sm:text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus:border-brand"
                  />
                  <div className="flex justify-end gap-1.5">
                    <Button type="button" size="sm" variant="outline" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="accent"
                      disabled={sending || !editingText.trim()}
                      onClick={() => void handleSaveEdit(m.id)}
                    >
                      Save &amp; Resend
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  className={`text-sm leading-relaxed ${m.role === "user"
                    ? "rounded-2xl px-4 py-2.5 max-w-[85%] bg-foreground text-canvas rounded-br-sm whitespace-pre-wrap wrap-anywhere shadow-xs"
                    : "w-full min-w-0 text-foreground"
                    }`}
                >
                  {m.role === "assistant" ? (
                    <>
                      <ChatThinkingBlock thinking={m.thinking} />
                      <ChatMarkdown content={m.content} />
                    </>
                  ) : (
                    <>
                      {m.attachments && m.attachments.length > 0 && (
                        <div className="mb-1.5 flex flex-wrap gap-1.5">
                          {m.attachments.map((att, aIdx) =>
                            att.kind === "image" && att.previewDataUrl ? (
                              <div key={aIdx} className="overflow-hidden rounded-lg border border-white/20 bg-black/20">
                                <Image
                                  src={att.previewDataUrl}
                                  alt={att.name}
                                  width={140}
                                  height={96}
                                  unoptimized
                                  className="h-24 w-auto max-w-[160px] object-cover"
                                />
                              </div>
                            ) : (
                              <span
                                key={aIdx}
                                className="inline-flex items-center gap-1 rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium text-canvas"
                              >
                                <Paperclip className="size-3" />
                                <span>{att.name}</span>
                                <span className="opacity-70">({formatFileSize(att.sizeBytes)})</span>
                              </span>
                            ),
                          )}
                        </div>
                      )}
                      <div>{m.content}</div>
                    </>
                  )}
                </div>
              )}

              {m.role === "user" && editingId !== m.id && !sending && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(m.id);
                    setEditingText(m.content);
                  }}
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-ink hover:text-foreground opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-150 cursor-pointer"
                >
                  <AppIcon name="pencil" className="size-3" />
                  <span>Edit</span>
                </button>
              )}

              {m.role === "assistant" && (
                <div className="mt-1.5 space-y-1.5">
                  {m.sources && m.sources.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-ink">
                        Sources:
                      </span>
                      {m.sources.map((src, sIdx) => (
                        <a
                          key={sIdx}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-brand-line bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand-strong hover:bg-brand-line max-w-48 truncate"
                        >
                          <AppIcon name="globe" className="size-3 shrink-0" />
                          <span className="truncate">{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Array.from(new Set(m.toolActions ?? [])).map((act, idx) => (
                      <Badge key={idx} variant="success" className="font-medium">
                        <AppIcon name="check" className="size-3.5" />
                        {act}
                      </Badge>
                    ))}
                    {m.createdReportId && (
                      <Link
                        href={`/reports/${m.createdReportId}`}
                        onClick={() => onOpenChange(false)}
                        className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-brand-strong transition-colors duration-150"
                      >
                        <span>Open Report</span>
                        <ExternalLink className="size-3" />
                      </Link>
                    )}
                    {m.id !== "global-welcome" && (
                      <>
                        <ChatListenButton text={m.content} />
                        <button
                          type="button"
                          onClick={() => void handleCopy(m.id, m.content)}
                          className="inline-flex items-center gap-1 rounded-md border border-control bg-white px-2 py-0.5 text-[11px] font-medium text-secondary-ink hover:bg-inset cursor-pointer"
                        >
                          {copiedId === m.id ? (
                            <AppIcon name="check" className="size-3.5" />
                          ) : (
                            <AppIcon name="copy" className="size-3.5" />
                          )}
                          <span>{copiedId === m.id ? "Copied" : "Copy"}</span>
                        </button>
                      </>
                    )}
                    {mIdx === lastAssistantIdx && !sending && (
                      <button
                        type="button"
                        disabled={blocked}
                        onClick={() => void handleRegenerate()}
                        className="inline-flex items-center gap-1 rounded-md border border-control bg-white px-2 py-0.5 text-[11px] font-medium text-secondary-ink hover:bg-inset cursor-pointer disabled:opacity-50"
                      >
                        <AppIcon name="refresh" className="size-3.5" />
                        <span>Regenerate</span>
                      </button>
                    )}
                    {m.model && <span className="text-[11px] font-mono text-muted-ink px-1">{m.model}</span>}
                  </div>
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
              maxWidthClass="max-w-[96%]"
            />
          )}
          </div>
        </div>

        {error && (
          <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <span>{error}</span>
            {!sending && messages[messages.length - 1]?.role === "user" && (
              <button
                type="button"
                onClick={() => void runChatTurn(messages)}
                className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-100 shrink-0 cursor-pointer"
              >
                <AppIcon name="refresh" className="size-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt(input);
          }}
          className="relative border-t border-line bg-white px-3 sm:px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 space-y-2"
        >
          {/* Slash command popover */}
          {filteredCommands.length > 0 && (
            <div className="absolute bottom-full left-3 right-3 mb-2 z-20 rounded-xl border border-line bg-white p-1.5 shadow-xl max-h-60 overflow-y-auto">
              <p className="px-2.5 py-1 text-[11px] font-medium text-muted-ink">
                Quick Commands
              </p>
              {filteredCommands.map((item) => (
                <button
                  key={item.cmd}
                  type="button"
                  onClick={() => {
                    setInput(item.template);
                    textareaRef.current?.focus();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 transition-colors cursor-pointer"
                >
                  <span className="flex size-7 items-center justify-center rounded-md bg-canvas border border-line shrink-0">
                    <AppIcon name={item.iconName} className="size-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-medium text-foreground">{item.cmd}</span>
                      <span className="text-xs font-medium text-secondary-ink truncate">{item.label}</span>
                    </div>
                    <p className="text-[11px] text-muted-ink truncate">{item.desc}</p>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Staged Attachments */}
          {attachments.length > 0 && (
            <div className="mx-auto w-full max-w-2xl flex flex-wrap gap-1.5">
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-control bg-canvas px-2 py-1 text-[11px] font-medium text-foreground"
                >
                  {att.kind === "image" && att.imageDataUrl ? (
                    <Image
                      src={att.imageDataUrl}
                      alt={att.name}
                      width={24}
                      height={24}
                      unoptimized
                      className="size-5 rounded object-cover shrink-0"
                    />
                  ) : (
                    <AppIcon name="attach" className="size-3.5" />
                  )}
                  <span className="max-w-32 truncate">{att.name}</span>
                  <span className="text-[10px] text-muted-ink tabular-nums">{formatFileSize(att.sizeBytes)}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                    aria-label={`Remove ${att.name}`}
                    className="rounded p-0.5 text-muted-ink hover:bg-inset hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 cursor-pointer"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_CHAT_FILE_EXTENSIONS}
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = "";
            }}
          />

          <div
            className={`mx-auto w-full rounded-2xl border border-control bg-canvas px-3 py-2 focus-within:border-brand focus-within:bg-white transition-colors duration-150 ${
              wideMode ? "max-w-2xl" : ""
            }`}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                const el = e.currentTarget;
                el.style.height = "auto";
                const nextH = Math.min(el.scrollHeight, 144);
                el.style.height = `${nextH}px`;
                el.style.overflowY = el.scrollHeight > 144 ? "auto" : "hidden";
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submitPrompt(input);
                }
              }}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const imageFiles = items
                  .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
                  .map((item) => item.getAsFile())
                  .filter((f): f is File => Boolean(f));
                if (imageFiles.length > 0) {
                  e.preventDefault();
                  const dt = new DataTransfer();
                  imageFiles.forEach((f) => dt.items.add(f));
                  void handleFilesSelected(dt.files);
                }
              }}
              disabled={sending || blocked}
              placeholder={
                blocked
                  ? "Assistant unavailable"
                  : "Ask anything, paste a screenshot, or type /"
              }
              aria-label="Assistant message"
              className="chat-prompt w-full bg-transparent py-1 text-base sm:text-sm leading-snug text-foreground placeholder:text-muted-ink resize-none overflow-y-auto max-h-36 disabled:opacity-60"
            />

            <div className="composer-tools mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/80 pt-1.5">
              <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  disabled={sending || blocked}
                  onClick={() => setReasoningMode((m) => (m === "fast" ? "think" : "fast"))}
                  title={
                    reasoningMode === "think"
                      ? "Think mode — shows step-by-step reasoning"
                      : "Fast mode — direct answers with minimal token burn"
                  }
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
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
                  disabled={sending || blocked}
                  onClick={() => setWebSearch((v) => !v)}
                  title="Ground answers with live Google Web Search & citations"
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                    webSearch
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-control bg-white text-secondary-ink hover:bg-inset"
                  }`}
                >
                  <AppIcon name="globe" className="size-3.5" />
                  <span>Web</span>
                </button>

                <button
                  type="button"
                  disabled={sending || blocked || attachments.length >= 3}
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach images, screenshots, .docx, .csv, .json, .txt, or code"
                  aria-label="Attach image or file"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-control bg-white text-secondary-ink hover:bg-inset hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <AppIcon name="attach" className="size-4" />
                </button>

                <button
                  type="button"
                  disabled={sending || blocked}
                  onClick={() => {
                    setInput((prev) => (prev.startsWith("/") ? "" : "/"));
                    textareaRef.current?.focus();
                  }}
                  title="Slash commands (/chart, /mermaid, /excel, /pdf, /docx, /web)"
                  aria-label="Slash commands"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-control bg-white text-secondary-ink hover:bg-inset hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Slash className="size-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <LiveVoiceButton
                  disabled={sending || blocked}
                  onAppendText={(spoken) =>
                    setInput((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
                  }
                  onSendLiveNotes={(spoken) => void submitPrompt(spoken)}
                />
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
                    disabled={blocked || (!input.trim() && attachments.length === 0)}
                    className="h-8 px-3 rounded-lg"
                  >
                    <Send className="size-3.5" />
                    <span>Ask</span>
                  </Button>
                )}
              </div>
            </div>
          </div>

          <p className="hidden sm:block text-center text-[11px] text-muted-ink">
            Type <kbd className="font-mono">/</kbd> for shortcuts · Paste screenshots (<kbd className="font-mono">Ctrl+V</kbd>) or drop{" "}
            <span className="font-medium text-foreground">images, .docx, .csv, .json, .txt</span>
          </p>
        </form>
      </aside>
    </Dialog>
  );
}
