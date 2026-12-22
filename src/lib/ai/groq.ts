import "server-only";
import Groq from "groq-sdk";
import { PoolBusyError, runWithGroqLoadBalancer, shouldTryNextModel } from "./rate-limiter";
import {
  getActiveExternalProvidersPlan,
  invokeExternalProvider,
  ProviderHttpError,
  streamExternalProvider,
  type StreamCallbacks,
  type UnifiedMessage,
  type UnifiedTool,
} from "./external-providers";
import { buildProviderModelCandidates } from "./provider-model-pool";
import type { AiProviderConnection } from "@/lib/ai-providers-shared";
import { stripThinkingTags } from "./token-saver";
import { ThinkingStreamSplitter } from "./thinking-stream";
import { LocalChatGptError } from "./local-chatgpt-auth";
import { runLocalChatGpt } from "./local-chatgpt-responses";
import { PersonalGroqError, personalGroqFailure } from "./personal-groq";

export { stripThinkingTags };

export const GROQ_TEXT_MODEL = "openai/gpt-oss-120b";
export const GROQ_TEXT_FALLBACK_MODELS = ["openai/gpt-oss-20b", "qwen/qwen3.8-27b"] as const;
export const GROQ_VISION_MODEL = "qwen/qwen3.8-27b";
export const GROQ_STT_MODEL = "whisper-large-v3-turbo";
export const GROQ_STT_FALLBACK_MODEL = "whisper-large-v3";

class EmptyChatCompletionError extends Error {
  readonly status = 502;
  constructor() {
    super("The AI model returned no reply.");
  }
}

let _groq: Groq | null = null;
export function getGroq(): Groq {
  if (_groq) return _groq;
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new MissingGroqKeyError();
  // Disable internal SDK backoff retries so multi-model failover switches instantaneously
  _groq = new Groq({ apiKey, maxRetries: 0, timeout: 12_000 });
  return _groq;
}

export class MissingGroqKeyError extends Error {
  constructor() {
    super("GROQ_API_KEY is not set in environment variables.");
  }
}

export type ReasoningEffort = "low" | "medium" | "high";

function parseJsonFromContent<T>(raw: string): T {
  const cleaned = stripThinkingTags(raw)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    const firstBracket = cleaned.indexOf("[");
    const lastBracket = cleaned.lastIndexOf("]");
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      return JSON.parse(cleaned.slice(firstBracket, lastBracket + 1)) as T;
    }
    throw new SyntaxError("Model output did not contain valid JSON.");
  }
}

function toUnifiedMessages(messages: GroqMessage[]): UnifiedMessage[] {
  return messages.map((m) => {
    const rec = m as unknown as Record<string, unknown>;
    let content = "";
    const images: Array<{ dataUrl: string; mimeType: string }> = [];

    if (typeof rec.content === "string") {
      content = rec.content;
    } else if (Array.isArray(rec.content)) {
      const textParts: string[] = [];
      for (const p of rec.content) {
        if (!p || typeof p !== "object") continue;
        const part = p as Record<string, unknown>;
        if (part.type === "text" && typeof part.text === "string") {
          textParts.push(part.text);
        } else if (part.type === "image_url" && part.image_url && typeof part.image_url === "object") {
          const url = String((part.image_url as { url?: unknown }).url ?? "");
          if (url.startsWith("data:image/")) {
            const mimeMatch = url.match(/^data:(image\/[a-z0-9.+-]+);base64,/i);
            images.push({ dataUrl: url, mimeType: mimeMatch?.[1] ?? "image/webp" });
          }
        }
      }
      content = textParts.join("\n");
    }

    return {
      role: (rec.role as UnifiedMessage["role"]) || "user",
      content,
      ...(images.length > 0 ? { images } : {}),
      ...(typeof rec.tool_call_id === "string" ? { tool_call_id: rec.tool_call_id } : {}),
      ...(Array.isArray(rec.tool_calls)
        ? { tool_calls: rec.tool_calls as UnifiedMessage["tool_calls"] }
        : {}),
    };
  });
}

function toUnifiedTools(tools?: GroqTool[]): UnifiedTool[] | undefined {
  if (!tools?.length) return undefined;
  const out: UnifiedTool[] = [];
  for (const t of tools) {
    if (t.type === "function" && "function" in t && t.function) {
      out.push({
        type: "function",
        function: {
          name: t.function.name,
          description: t.function.description,
          parameters: (t.function.parameters as Record<string, unknown> | undefined) ?? {},
        },
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

async function tryExternalProvidersJson<T>(
  providers: AiProviderConnection[],
  opts: {
    messages: { role: "system" | "user" | "assistant"; content: string }[];
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
  },
): Promise<{
  data: T;
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
  model: string;
} | null> {
  for (const provider of providers) {
    const models = buildProviderModelCandidates(provider, false);
    for (const candidateModel of models) {
      try {
        const res = await invokeExternalProvider({
          provider,
          model: candidateModel,
          messages: opts.messages,
          temperature: opts.temperature ?? 0.25,
          maxTokens: opts.maxTokens ?? 3000,
          jsonMode: true,
          signal: opts.signal,
        });
        const content = res.choices[0]?.message?.content;
        if (!content?.trim()) throw new EmptyChatCompletionError();
        const data = parseJsonFromContent<T>(content);
        return {
          data,
          usage: res.usage ?? null,
          model: `${provider.kind}:${candidateModel}`,
        };
      } catch (err) {
        opts.signal?.throwIfAborted();
        console.warn(`[ai-router] ${provider.label} (${candidateModel}) JSON call failed:`, err);
      }
    }
  }
  return null;
}

async function tryExternalProvidersChat(
  providers: AiProviderConnection[],
  opts: {
    messages: GroqMessage[];
    tools?: GroqTool[];
    toolChoice?: "auto" | "required" | "none";
    temperature?: number;
    maxTokens?: number;
  },
): Promise<{
  completion: Groq.Chat.Completions.ChatCompletion;
  model: string;
} | null> {
  const unifiedMessages = toUnifiedMessages(opts.messages);
  const unifiedTools = toUnifiedTools(opts.tools);

  for (const provider of providers) {
    const hasTools = Boolean(opts.tools?.length);
    const models = buildProviderModelCandidates(provider, hasTools);
    for (const candidateModel of models) {
      try {
        const res = await invokeExternalProvider({
          provider,
          model: candidateModel,
          messages: unifiedMessages,
          tools: unifiedTools,
          toolChoice: opts.toolChoice,
          temperature: opts.temperature ?? 0.35,
          maxTokens: opts.maxTokens ?? 2400,
        });
        const firstMsg = res.choices[0]?.message;
        const hasContent = typeof firstMsg?.content === "string" && firstMsg.content.trim().length > 0;
        const hasToolsInReply = Boolean(firstMsg?.tool_calls && firstMsg.tool_calls.length > 0);
        if (!hasContent && !hasToolsInReply) {
          throw new Error(`Model ${candidateModel} returned empty output after reasoning strip.`);
        }
        return {
          completion: res as unknown as Groq.Chat.Completions.ChatCompletion,
          model: `${provider.kind}:${candidateModel}`,
        };
      } catch (err) {
        console.warn(`[ai-router] ${provider.label} (${candidateModel}) chat call failed:`, err);
      }
    }
  }
  return null;
}

async function tryExternalProvidersChatStream(
  providers: AiProviderConnection[],
  opts: {
    messages: GroqMessage[];
    tools?: GroqTool[];
    toolChoice?: "auto" | "required" | "none";
    temperature?: number;
    maxTokens?: number;
    reasoningEffort?: ReasoningEffort;
    continuation?: { model: string; providerId?: string };
    onResetDraft?: () => void;
    onStatus?: (status: string) => void;
  } & StreamCallbacks,
): Promise<{
  completion: Groq.Chat.Completions.ChatCompletion;
  model: string;
  thinking: string;
  providerId: string;
} | null> {
  const unifiedMessages = toUnifiedMessages(trimMessagesToBudget(opts.messages));
  const unifiedTools = toUnifiedTools(opts.tools);

  for (const provider of providers) {
    const hasTools = Boolean(opts.tools?.length);
    const preferred = opts.continuation?.providerId === provider.id
      ? opts.continuation.model.slice(provider.kind.length + 1)
      : undefined;
    const models = buildProviderModelCandidates(provider, hasTools, preferred);
    for (const candidateModel of models) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException("Aborted", "AbortError");
      let emittedAnything = false;
      try {
        const res = await streamExternalProvider({
          provider,
          model: candidateModel,
          messages: unifiedMessages,
          tools: unifiedTools,
          toolChoice: opts.toolChoice,
          temperature: opts.temperature ?? 0.35,
          maxTokens: opts.maxTokens ?? 1800,
          reasoningEffort: opts.reasoningEffort,
          signal: opts.signal,
          onThinkingDelta: (delta) => {
            emittedAnything = true;
            opts.onThinkingDelta?.(delta);
          },
          onContentDelta: (delta) => {
            emittedAnything = true;
            opts.onContentDelta?.(delta);
          },
        });
        const firstMsg = res.completion.choices[0]?.message;
        const hasContent = typeof firstMsg?.content === "string" && firstMsg.content.trim().length > 0;
        const hasToolsInReply = Boolean(firstMsg?.tool_calls && firstMsg.tool_calls.length > 0);
        if (!hasContent && !hasToolsInReply) {
          throw new Error(`Model ${candidateModel} returned empty output after reasoning strip.`);
        }
        return {
          completion: res.completion as unknown as Groq.Chat.Completions.ChatCompletion,
          model: `${provider.kind}:${candidateModel}`,
          thinking: res.thinking,
          providerId: provider.id,
        };
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        if (emittedAnything) {
          opts.onResetDraft?.();
        }
        opts.onStatus?.("Trying another AI connection…");
        console.warn(`[ai-router] ${provider.label} (${candidateModel}) stream failed:`, err);
      }
    }
  }
  return null;
}

export async function groqJson<T = unknown>(opts: {
  messages?: { role: "system" | "user" | "assistant"; content: string }[];
  system?: string;
  user?: string;
  temperature?: number;
  maxTokens?: number;
  preferredModel?: string;
  reasoningEffort?: ReasoningEffort;
  personalGroq?: Groq | null;
  localChatGptUserId?: string;
  signal?: AbortSignal;
}): Promise<{ data: T; usage: Groq.Completions.CompletionUsage | null; model: string }> {
  const resolvedMessages: { role: "system" | "user" | "assistant"; content: string }[] = opts.messages ?? [
    ...(opts.system ? [{ role: "system" as const, content: opts.system }] : []),
    ...(opts.user ? [{ role: "user" as const, content: opts.user }] : []),
  ];

  if (!opts.personalGroq && opts.localChatGptUserId) {
    const { completion, model } = await runLocalChatGpt({
      userId: opts.localChatGptUserId, messages: resolvedMessages, signal: opts.signal,
    });
    try {
      return { data: parseJsonFromContent<T>(completion.choices[0]?.message.content ?? ""), usage: null, model };
    } catch {
      throw new LocalChatGptError("ChatGPT returned an incomplete report draft. Try again with shorter notes.", 502);
    }
  }

  const plan = opts.personalGroq ? { routingMode: "manual", orderedProviders: [] } : await getActiveExternalProvidersPlan();
  const primaryExternal =
    plan.routingMode === "auto"
      ? plan.orderedProviders
      : plan.orderedProviders.filter((p) => p.priority < 50);
  const secondaryExternal =
    plan.routingMode === "auto"
      ? []
      : plan.orderedProviders.filter((p) => p.priority >= 50);

  if (primaryExternal.length > 0) {
    const ext = await tryExternalProvidersJson<T>(primaryExternal, {
      messages: resolvedMessages,
      signal: opts.signal,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
    });
    if (ext) {
      return {
        data: ext.data,
        usage: ext.usage as Groq.Completions.CompletionUsage | null,
        model: ext.model,
      };
    }
  }

  const all = [GROQ_TEXT_MODEL, ...GROQ_TEXT_FALLBACK_MODELS];
  const models = opts.preferredModel ? [opts.preferredModel, ...all.filter((m) => m !== opts.preferredModel)] : all;

  try {
    if (!opts.personalGroq && !process.env.GROQ_API_KEY?.trim() && plan.orderedProviders.length) {
      throw new EmptyChatCompletionError();
    }
    const execute = (activeModel: string) => {
      const isReasoningModel = activeModel.includes("gpt-oss") || activeModel.includes("qwen3");
      const effort: ReasoningEffort = opts.reasoningEffort ?? "low";
      return (opts.personalGroq ?? getGroq()).chat.completions.create({
        model: activeModel,
        messages: resolvedMessages,
        temperature: opts.temperature ?? 0.25,
        max_tokens: opts.maxTokens ?? 3000,
        response_format: { type: "json_object" },
        ...(isReasoningModel ? { reasoning_effort: effort } : {}),
      }, { signal: opts.signal });
    };
    const { result, model } = opts.personalGroq
      ? { result: await execute(models[0]), model: models[0] }
      : await runWithGroqLoadBalancer({ models, preferredModel: opts.preferredModel, execute });

    const content = result.choices[0]?.message?.content ?? "{}";
    const data = parseJsonFromContent<T>(content);
    return { data, usage: result.usage ?? null, model };
  } catch (err) {
    if (opts.personalGroq) throw personalGroqFailure(err);
    if (secondaryExternal.length > 0) {
      const ext = await tryExternalProvidersJson<T>(secondaryExternal, {
        messages: resolvedMessages,
        signal: opts.signal,
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
      });
      if (ext) {
        return {
          data: ext.data,
          usage: ext.usage as Groq.Completions.CompletionUsage | null,
          model: ext.model,
        };
      }
    }
    throw err;
  }
}

export type GroqMessage = Groq.Chat.Completions.ChatCompletionMessageParam;
export type GroqTool = Groq.Chat.Completions.ChatCompletionTool;

function messageCharLength(m: GroqMessage): number {
  const c = m.content;
  if (typeof c === "string") return c.length;
  if (Array.isArray(c)) {
    return c.reduce((sum, part) => sum + ("text" in part && typeof part.text === "string" ? part.text.length : 0), 0);
  }
  return 0;
}

/**
 * Trims conversation history from the oldest non-system turns forward so long threads
 * stay well under Groq's free-tier per-request TPM ceiling (6K–12K tokens).
 */
export function trimMessagesToBudget(messages: GroqMessage[], maxChars = 14_000): GroqMessage[] {
  const systemMsgs = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");

  let total = systemMsgs.reduce((s, m) => s + messageCharLength(m), 0) + rest.reduce((s, m) => s + messageCharLength(m), 0);
  const trimmed = [...rest];

  while (total > maxChars && trimmed.length > 2) {
    // Drop a complete conversation turn so tool results always retain their call.
    const nextUser = trimmed.findIndex((message, index) => index > 0 && message.role === "user");
    if (nextUser < 0) break;
    const removed = trimmed.splice(0, nextUser);
    total -= removed.reduce((length, message) => length + messageCharLength(message), 0);
  }

  return [...systemMsgs, ...trimmed];
}

export async function groqChatWithTools(opts: {
  messages: GroqMessage[];
  tools?: GroqTool[];
  toolChoice?: "auto" | "required" | "none";
  temperature?: number;
  maxTokens?: number;
  preferredModel?: string;
  reasoningEffort?: ReasoningEffort;
}): Promise<{ completion: Groq.Chat.Completions.ChatCompletion; model: string }> {
  const plan = await getActiveExternalProvidersPlan();
  const primaryExternal =
    plan.routingMode === "auto"
      ? plan.orderedProviders
      : plan.orderedProviders.filter((p) => p.priority < 50);
  const secondaryExternal =
    plan.routingMode === "auto"
      ? []
      : plan.orderedProviders.filter((p) => p.priority >= 50);

  if (primaryExternal.length > 0) {
    const ext = await tryExternalProvidersChat(primaryExternal, opts);
    if (ext) return ext;
  }

  const all = [GROQ_TEXT_MODEL, ...GROQ_TEXT_FALLBACK_MODELS];
  const models = opts.preferredModel ? [opts.preferredModel, ...all.filter((m) => m !== opts.preferredModel)] : all;

  const trimmedMessages = trimMessagesToBudget(opts.messages);

  try {
    if (!process.env.GROQ_API_KEY?.trim() && plan.orderedProviders.length) {
      throw new EmptyChatCompletionError();
    }
    const { result, model } = await runWithGroqLoadBalancer({
      models,
      preferredModel: opts.preferredModel,
      execute: (activeModel) => {
        const isReasoningModel = activeModel.includes("gpt-oss") || activeModel.includes("qwen3");
        const effort: ReasoningEffort = opts.reasoningEffort ?? "low";
        return getGroq().chat.completions.create({
          model: activeModel,
          messages: trimmedMessages,
          ...(opts.tools && opts.tools.length > 0 ? { tools: opts.tools, tool_choice: opts.toolChoice ?? "auto" } : {}),
          temperature: opts.temperature ?? 0.35,
          max_tokens: opts.maxTokens ?? 2400,
          ...(isReasoningModel ? { reasoning_effort: effort } : {}),
        });
      },
    });

    if (typeof result.choices[0]?.message?.content === "string") {
      result.choices[0].message.content = stripThinkingTags(result.choices[0].message.content);
    }

    return { completion: result, model };
  } catch (err) {
    if (secondaryExternal.length > 0) {
      const ext = await tryExternalProvidersChat(secondaryExternal, opts);
      if (ext) return ext;
    }
    throw err;
  }
}

export async function groqChatWithToolsStream(opts: {
  messages: GroqMessage[];
  tools?: GroqTool[];
  toolChoice?: "auto" | "required" | "none";
  temperature?: number;
  maxTokens?: number;
  preferredModel?: string;
  continuation?: { model: string; providerId?: string };
  reasoningEffort?: ReasoningEffort;
  onThinkingDelta?: (delta: string) => void;
  onContentDelta?: (delta: string) => void;
  onResetDraft?: () => void;
  onStatus?: (status: string) => void;
  signal?: AbortSignal;
  personalGroq?: Groq | null;
  localChatGptUserId?: string;
}): Promise<{ completion: Groq.Chat.Completions.ChatCompletion; model: string; thinking: string; providerId?: string }> {
  if (!opts.personalGroq && opts.localChatGptUserId) {
    opts.onStatus?.("Responding with ChatGPT…");
    const { completion, model } = await runLocalChatGpt({
      userId: opts.localChatGptUserId,
      messages: toUnifiedMessages(trimMessagesToBudget(opts.messages)),
      tools: toUnifiedTools(opts.tools),
      toolChoice: opts.toolChoice,
      onContentDelta: opts.onContentDelta,
      signal: opts.signal,
    });
    return { completion: completion as unknown as Groq.Chat.Completions.ChatCompletion, model, thinking: "" };
  }
  const plan = opts.personalGroq ? { routingMode: "manual", orderedProviders: [] } : await getActiveExternalProvidersPlan();
  const continuingGroq = Boolean(opts.continuation && !opts.continuation.providerId);
  const previousProvider = plan.orderedProviders.find((p) => p.id === opts.continuation?.providerId);
  const remainingProviders = plan.orderedProviders.filter((p) => p.id !== previousProvider?.id);
  const primaryExternal = continuingGroq ? [] : remainingProviders.filter((p) => plan.routingMode === "auto" || p.priority < 50);
  if (previousProvider) primaryExternal.unshift(previousProvider);
  const secondaryExternal = remainingProviders.filter((p) => continuingGroq || (plan.routingMode === "manual" && p.priority >= 50));

  if (primaryExternal.length > 0) {
    const ext = await tryExternalProvidersChatStream(primaryExternal, opts);
    if (ext) return ext;
  }

  const hasImages = opts.messages.some((m) => Array.isArray(m.content));
  const all = hasImages ? [GROQ_VISION_MODEL] : [GROQ_TEXT_MODEL, ...GROQ_TEXT_FALLBACK_MODELS];
  const preferredModel = continuingGroq ? opts.continuation?.model : opts.preferredModel;
  const models =
    !hasImages && preferredModel && !preferredModel.includes(":")
      ? [preferredModel, ...all.filter((m) => m !== preferredModel)]
      : all;
  const trimmedMessages = trimMessagesToBudget(opts.messages);

  const execute = async (activeModel: string) => {
    if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException("Aborted", "AbortError");
    const isReasoningModel = activeModel.includes("gpt-oss") || activeModel.includes("qwen3");
    const effort: ReasoningEffort = opts.reasoningEffort ?? "low";
    let emittedAnything = false;

    try {
      const stream = await (opts.personalGroq ?? getGroq()).chat.completions.create(
        {
          model: activeModel,
          messages: trimmedMessages,
          ...(opts.tools && opts.tools.length > 0
            ? { tools: opts.tools, tool_choice: opts.toolChoice ?? "auto" }
            : {}),
          temperature: opts.temperature ?? 0.35,
          max_completion_tokens: isReasoningModel ? (opts.maxTokens ?? 1800) + (effort === "low" ? 700 : 1400) : opts.maxTokens ?? 1800,
          ...(isReasoningModel ? { reasoning_effort: effort } : {}),
          stream: true,
        },
        opts.signal ? { signal: opts.signal } : undefined,
      );

      let contentBuf = "";
      let thinkingBuf = "";
      const toolCallsByIndex = new Map<
        number,
        { id: string; type: "function"; function: { name: string; arguments: string } }
      >();

      const splitter = new ThinkingStreamSplitter({
        onContent: (delta) => {
          emittedAnything = true;
          contentBuf += delta;
          opts.onContentDelta?.(delta);
        },
        onThinking: (delta) => {
          emittedAnything = true;
          thinkingBuf += delta;
          opts.onThinkingDelta?.(delta);
        },
      });

      for await (const chunk of stream) {
        opts.signal?.throwIfAborted();
        const delta = chunk.choices?.[0]?.delta as
          | {
              content?: string | null;
              reasoning?: string | null;
              reasoning_content?: string | null;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                type?: "function";
                function?: { name?: string; arguments?: string };
              }>;
            }
          | undefined;
        if (!delta) continue;

        const reasoningChunk = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoningChunk === "string" && reasoningChunk.length > 0) {
          emittedAnything = true;
          thinkingBuf += reasoningChunk;
          opts.onThinkingDelta?.(reasoningChunk);
        }

        if (typeof delta.content === "string" && delta.content.length > 0) {
          splitter.push(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const existing = toolCallsByIndex.get(idx) ?? {
              id: tc.id || `call_${idx}`,
              type: "function" as const,
              function: { name: "", arguments: "" },
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.function.name += tc.function.name;
            if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
            toolCallsByIndex.set(idx, existing);
          }
        }
      }
      splitter.flush();
      opts.signal?.throwIfAborted();

      const orderedTools = Array.from(toolCallsByIndex.entries())
        .sort(([a], [b]) => a - b)
        .map(([, tc]) => tc);

      const cleanContent = contentBuf.trim();
      if (!cleanContent && orderedTools.length === 0) {
        throw new EmptyChatCompletionError();
      }

      return {
        thinking: thinkingBuf.trim(),
        completion: {
          id: `groq-stream-${Date.now()}`,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: activeModel,
          choices: [
            {
              index: 0,
              finish_reason: orderedTools.length > 0 ? "tool_calls" : "stop",
              logprobs: null,
              message: {
                role: "assistant",
                content: cleanContent,
                ...(orderedTools.length > 0 ? { tool_calls: orderedTools } : {}),
              },
            },
          ],
        } as unknown as Groq.Chat.Completions.ChatCompletion,
      };
    } catch (err) {
      if (emittedAnything && !opts.signal?.aborted) {
        opts.onResetDraft?.();
      }
      throw err;
    }
  };

  try {
    if (opts.personalGroq) {
      let lastError: unknown;
      for (const model of (hasImages ? models.slice(0, 1) : models.slice(0, 3))) {
        try {
          const result = await execute(model);
          return { ...result, model };
        } catch (error) {
          opts.signal?.throwIfAborted();
          if ((error instanceof Groq.APIError && error.status === 429) || !shouldTryNextModel(error)) throw error;
          lastError = error;
          if (!hasImages) opts.onStatus?.("Trying another model with your Groq key…");
        }
      }
      throw lastError;
    }
    if (!process.env.GROQ_API_KEY?.trim() && plan.orderedProviders.length > 0) {
      throw new EmptyChatCompletionError();
    }
    const { result, model } = await runWithGroqLoadBalancer({ models, preferredModel, execute });

    return { completion: result.completion, model, thinking: result.thinking };
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    if (opts.personalGroq) throw personalGroqFailure(err);
    if (secondaryExternal.length > 0) {
      opts.onStatus?.("Trying another AI connection…");
      const ext = await tryExternalProvidersChatStream(secondaryExternal, opts);
      if (ext) return ext;
    }
    throw err;
  }
}

export function groqErrorResponse(err: unknown): { status: number; message: string; retryAfterSeconds?: number } {
  if (err instanceof EmptyChatCompletionError || err instanceof Groq.APIConnectionError) {
    return { status: 502, message: "The assistant couldn’t finish this reply. Your message is still here. Try again." };
  }
  if (err instanceof LocalChatGptError || err instanceof PersonalGroqError) {
    return { status: err.status, message: err.message };
  }
  if (err instanceof MissingGroqKeyError) return { status: 500, message: err.message };
  if (err instanceof ProviderHttpError) {
    return { status: err.status >= 400 && err.status < 600 ? err.status : 502, message: err.message };
  }
  if (err instanceof PoolBusyError) {
    return {
      status: 429,
      message: err.message,
      retryAfterSeconds: err.retryAfterSeconds,
    };
  }
  if (err instanceof Groq.APIError) {
    if (err.status === 429) {
      return {
        status: 429,
        message: "AI rate limit reached across active models. Please retry in a few seconds.",
        retryAfterSeconds: 6,
      };
    }
    if (err.status === 401) {
      return { status: 502, message: "Invalid API key on server." };
    }
    if (err.status === 413) {
      return { status: 413, message: "Message was too large for this model. Try shortening your prompt or clearing old chat turns." };
    }
    return { status: err.status ?? 502, message: `AI API error: ${err.message}` };
  }
  return {
    status: 500,
    message: err instanceof Error ? err.message : "Unknown AI request error.",
  };
}
