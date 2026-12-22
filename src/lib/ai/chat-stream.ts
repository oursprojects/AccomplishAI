/**
 * Shared Server-Sent Events (SSE) protocol for /api/chat-global and /api/chat-report.
 * Allows both routes and both client UIs to stream status, public activity captions, and
 * live output tokens without duplicating SSE parsing logic.
 */

import { createTextPacer } from "./text-pacer";
import type { SavedReportUpdate } from "../report-updates";

export type ChatStreamEvent<TDone = Record<string, unknown>> =
  | { type: "status"; status: string }
  | { type: "activity"; label: string }
  | { type: "content"; delta: string }
  | { type: "report_saved"; report: SavedReportUpdate }
  | { type: "tool_action"; action: string }
  | { type: "reset"; content?: string }
  | { type: "done"; payload: TDone }
  | { type: "error"; error: string; retryAfterSeconds?: number };

export function encodeSseEvent<TDone>(event: ChatStreamEvent<TDone>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

export function sseResponseHeaders(): HeadersInit {
  return {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  };
}

export async function consumeChatSseStream<TDone>(
  res: Response,
  handlers: {
    signal?: AbortSignal;
    onStatus?: (status: string) => void;
    onActivity?: (label: string) => void;
    onContent?: (delta: string) => void;
    onReportSaved?: (report: SavedReportUpdate) => void;
    onToolAction?: (action: string) => void;
    onReset?: (content?: string) => void;
    onDone?: (payload: TDone) => void;
    onError?: (error: string, retryAfterSeconds?: number) => void;
  },
): Promise<TDone | null> {
  if (!res.body) {
    throw new Error("The assistant didn’t send a reply. Try again.");
  }

  const reader = res.body.getReader();
  const pacer = createTextPacer((chunk) => handlers.onContent?.(chunk));
  handlers.signal?.addEventListener("abort", pacer.reset, { once: true });
  const decoder = new TextDecoder();
  let buffer = "";
  let finalPayload: TDone | null = null;

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;

    const raw = dataLines.join("\n").trim();
    if (!raw || raw === "[DONE]") return;

    let evt: ChatStreamEvent<TDone>;
    try {
      evt = JSON.parse(raw) as ChatStreamEvent<TDone>;
    } catch {
      return;
    }

    switch (evt.type) {
      case "status":
        handlers.onStatus?.(evt.status);
        break;
      case "activity":
        handlers.onActivity?.(evt.label);
        break;
      case "content":
        pacer.push(evt.delta);
        break;
      case "report_saved":
        handlers.onReportSaved?.(evt.report);
        break;
      case "tool_action":
        handlers.onToolAction?.(evt.action);
        break;
      case "reset":
        pacer.reset();
        handlers.onReset?.(evt.content);
        break;
      case "done":
        finalPayload = evt.payload;
        break;
      case "error":
        handlers.onError?.(evt.error, evt.retryAfterSeconds);
        throw new Error(evt.error);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        processBlock(block);
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
      if (done) break;
    }

    if (buffer.trim()) processBlock(buffer);
    await pacer.finish();
    if (finalPayload !== null) handlers.onDone?.(finalPayload);
    return finalPayload;
  } finally {
    handlers.signal?.removeEventListener("abort", pacer.reset);
    pacer.reset();
    reader.releaseLock();
  }
}

export function friendlyToolStatus(toolName: string): string {
  switch (toolName) {
    case "set_report_fields":
      return "Updating report fields…";
    case "clear_report_fields":
      return "Clearing report fields…";
    case "get_report_fields":
      return "Reading report fields…";
    case "create_weekly_report":
      return "Creating weekly report…";
    case "list_reports":
      return "Checking your reports…";
    case "search_reports":
      return "Searching across reports…";
    case "get_ojt_hours_summary":
    case "get_internship_calendar":
      return "Checking OJT hours & calendar…";
    case "save_profile_defaults":
      return "Updating profile defaults…";
    case "manage_holiday_weeks":
      return "Updating holiday weeks…";
    case "search_web":
      return "Searching the web…";
    default:
      return "Running workspace action…";
  }
}
