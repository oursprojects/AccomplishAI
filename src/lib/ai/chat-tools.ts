import "server-only";
import { parseJsonFromContent } from "./completion-json";
import {
  invokeExternalProvider,
  ProviderHttpError,
  resolveFreeAiProvider,
  streamExternalProvider,
  type StreamCallbacks,
  type UnifiedMessage,
  type UnifiedTool,
} from "./external-providers";

export type { UnifiedMessage, UnifiedTool };

// Keep complete tool calls and results together when trimming older turns.
export function trimMessagesToBudget(messages: UnifiedMessage[], maxChars = 14_000): UnifiedMessage[] {
  const systemMsgs = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");

  let total = messages.reduce((length, message) => length + message.content.length, 0);
  const trimmed = [...rest];

  while (total > maxChars && trimmed.length > 2) {
    // Drop a complete conversation turn so tool results always retain their call.
    const nextUser = trimmed.findIndex((message, index) => index > 0 && message.role === "user");
    if (nextUser < 0) break;
    const removed = trimmed.splice(0, nextUser);
    total -= removed.reduce((length, message) => length + message.content.length, 0);
  }

  return [...systemMsgs, ...trimmed];
}

export async function freeAiChatWithToolsStream(opts: StreamCallbacks & {
  messages: UnifiedMessage[];
  tools?: UnifiedTool[];
  toolChoice?: "auto" | "required" | "none";
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: "low" | "medium" | "high";
  onResetDraft?: () => void;
}) {
  const provider = await resolveFreeAiProvider();
  try {
    const result = await streamExternalProvider({
      provider,
      model: provider.defaultModel,
      messages: trimMessagesToBudget(opts.messages),
      tools: opts.tools,
      toolChoice: opts.toolChoice,
      temperature: opts.temperature ?? 0.35,
      maxTokens: opts.maxTokens ?? 1800,
      reasoningEffort: opts.reasoningEffort,
      signal: opts.signal,
      onContentDelta: opts.onContentDelta,
      onThinkingDelta: opts.onThinkingDelta,
    });
    const message = result.completion.choices[0]?.message;
    if (!message?.content?.trim() && !message?.tool_calls?.length) {
      throw new ProviderHttpError(502, "FreeAI returned an empty reply. Please try again.");
    }
    return {
      completion: result.completion,
      model: `freeai:${provider.defaultModel}`,
    };
  } catch (error) {
    if (!opts.signal?.aborted) opts.onResetDraft?.();
    throw error;
  }
}

export async function freeAiReportDraft(opts: {
  system: string;
  user: string;
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
}) {
  const provider = await resolveFreeAiProvider();
  const reply = await invokeExternalProvider({
    provider,
    model: provider.defaultModel,
    messages: [{ role: "system", content: opts.system }, { role: "user", content: opts.user }],
    jsonMode: true,
    temperature: opts.temperature,
    maxTokens: opts.maxTokens,
    signal: opts.signal,
  });
  const data = parseJsonFromContent<unknown>(reply.choices[0]?.message?.content ?? "");
  if (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length) {
    throw new ProviderHttpError(502, "FreeAI returned an empty draft. Please try again.");
  }
  return { data, usage: reply.usage ?? null, model: `freeai:${provider.defaultModel}` };
}

export function freeAiErrorResponse(error: unknown): { status: number; message: string; retryAfterSeconds?: number } {
  if (error instanceof ProviderHttpError) {
    if (error.status === 429) {
      return { status: 429, message: "FreeAI is busy. Try again in a few seconds.", retryAfterSeconds: 6 };
    }
    if (error.status === 401 || error.status === 403) {
      return { status: 502, message: "FreeAI rejected the connection. Ask an administrator to check the FreeAI token." };
    }
    return { status: error.status === 503 ? 503 : 502, message: error.message };
  }
  return { status: 502, message: "FreeAI couldn’t complete this request. Please try again." };
}
