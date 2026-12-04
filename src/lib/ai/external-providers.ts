import "server-only";
import type { AiProviderConnection } from "@/lib/ai-providers-shared";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getAiProvidersConfig } from "@/lib/ai-providers-server";
import {
  applyTokenSaverToMessages,
  isCompactGemmaModel,
  isThinkingCapableModel,
  modelSupportsTools,
  stripThinkingTags,
} from "./token-saver";
import { ThinkingStreamSplitter } from "./thinking-stream";

export interface StreamCallbacks {
  onThinkingDelta?: (delta: string) => void;
  onContentDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

function linkTimeoutAndSignal(timeoutMs: number, external?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("AI request timed out.")), timeoutMs);
  const onExternalAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) {
      controller.abort(external.reason);
    } else {
      external.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener("abort", onExternalAbort);
    },
  };
}

export interface UnifiedMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: Array<{ dataUrl: string; mimeType: string; name?: string }>;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

export interface UnifiedTool {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface UnifiedChatCompletion {
  choices: Array<{
    message: {
      role: string;
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

function parseCustomHeaders(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string" && k.trim()) out[k.trim()] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export class ProviderHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function resolveOpenAiEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

function resolveAnthropicEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/messages")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

interface InvokeProviderOpts {
  provider: AiProviderConnection;
  model: string;
  messages: UnifiedMessage[];
  tools?: UnifiedTool[];
  toolChoice?: "auto" | "required" | "none";
  temperature: number;
  maxTokens: number;
  jsonMode?: boolean;
  reasoningEffort?: "low" | "medium" | "high";
  signal?: AbortSignal;
}

async function fetchOpenAiResponse(opts: InvokeProviderOpts, stream: boolean): Promise<{ res: Response; cleanup: () => void }> {
  const apiKey = opts.provider.apiKey?.trim();
  if (!apiKey) throw new ProviderHttpError(401, `Provider "${opts.provider.label}" has no API key configured.`);

  const url = resolveOpenAiEndpoint(opts.provider.endpointUrl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    ...(opts.provider.organizationId?.trim()
      ? { "OpenAI-Organization": opts.provider.organizationId.trim() }
      : {}),
    ...parseCustomHeaders(opts.provider.customHeadersJson),
  };

  const tokenSaverOn = opts.provider.tokenSaver !== false;
  const budgetedMessages = applyTokenSaverToMessages(opts.messages, opts.model, tokenSaverOn);
  const cappedMaxTokens = isCompactGemmaModel(opts.model)
    ? Math.min(opts.maxTokens, 1400)
    : tokenSaverOn
      ? Math.min(opts.maxTokens, 2000)
      : opts.maxTokens;

  const formattedMessages = budgetedMessages.map((m) => {
    if (m.role === "tool") {
      return { role: "tool", tool_call_id: m.tool_call_id, content: m.content };
    }
    if (m.role === "assistant" && m.tool_calls?.length) {
      return { role: "assistant", content: m.content || null, tool_calls: m.tool_calls };
    }
    if (m.role === "user" && m.images && m.images.length > 0) {
      return {
        role: "user",
        content: [
          ...(m.content ? [{ type: "text", text: m.content }] : []),
          ...m.images.map((img) => ({
            type: "image_url",
            image_url: { url: img.dataUrl },
          })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });

  const supportsReasoningEffort = isThinkingCapableModel(opts.model);

  const buildPayload = (allowResponseFormat: boolean, allowReasoningEffort: boolean) => {
    const payload: Record<string, unknown> = {
      model: opts.model,
      messages: formattedMessages,
      temperature: opts.provider.temperature ?? opts.temperature,
      max_tokens: cappedMaxTokens,
      ...(stream ? { stream: true } : {}),
    };

    if (allowReasoningEffort) {
      payload.reasoning_effort = opts.reasoningEffort ?? "low";
    }

    if (opts.tools && opts.tools.length > 0) {
      payload.tools = opts.tools;
      payload.tool_choice = opts.toolChoice ?? "auto";
    } else if (allowResponseFormat && opts.jsonMode) {
      payload.response_format = { type: "json_object" };
    }
    return payload;
  };

  const timeoutMs = Math.max(8000, (opts.provider.timeoutSeconds ?? 35) * 1000);
  const linked = linkTimeoutAndSignal(timeoutMs, opts.signal);

  const fetchPayload = (allowResponseFormat: boolean, allowReasoningEffort: boolean) =>
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(buildPayload(allowResponseFormat, allowReasoningEffort)),
      signal: linked.signal,
    });

  let res: Response;
  try {
    res = await fetchPayload(true, supportsReasoningEffort);

    // Some providers/models reject `reasoning_effort` or strict `response_format=json_object` with HTTP 400; retry without them
    if (res.status === 400 && supportsReasoningEffort) {
      res = await fetchPayload(true, false);
    }
    if (res.status === 400 && opts.jsonMode && !(opts.tools && opts.tools.length > 0)) {
      res = await fetchPayload(false, false);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 429 || res.status === 413 || res.status === 503) {
        const retryRaw = res.headers.get("retry-after");
        const retrySec = retryRaw && Number.isFinite(Number(retryRaw)) ? Math.max(10, Math.min(60, Number(retryRaw))) : 25;
        markExternalModelCooldown(opts.provider.id, opts.model, retrySec * 1000);
      }
      throw new ProviderHttpError(
        res.status,
        `${opts.provider.label} (${opts.model}) HTTP ${res.status}: ${errText.slice(0, 240)}`,
      );
    }
  } catch (err) {
    linked.cleanup();
    throw err;
  }

  return { res, cleanup: linked.cleanup };
}

async function callOpenAiCompatible(opts: InvokeProviderOpts): Promise<UnifiedChatCompletion> {
  const { res, cleanup } = await fetchOpenAiResponse(opts, false);
  try {
    const data = (await res.json()) as UnifiedChatCompletion;
    if (typeof data.choices?.[0]?.message?.content === "string") {
      data.choices[0].message.content = stripThinkingTags(data.choices[0].message.content);
    }
    return data;
  } finally {
    cleanup();
  }
}

async function callOpenAiCompatibleStream(
  opts: InvokeProviderOpts & StreamCallbacks,
): Promise<{ completion: UnifiedChatCompletion; thinking: string }> {
  const { res, cleanup } = await fetchOpenAiResponse(opts, true);
  try {
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream") || !res.body) {
      const data = (await res.json()) as UnifiedChatCompletion;
      const raw = data.choices?.[0]?.message?.content ?? "";
      const clean = stripThinkingTags(raw);
      if (data.choices?.[0]?.message) {
        data.choices[0].message.content = clean;
      }
      if (clean) opts.onContentDelta?.(clean);
      return { completion: data, thinking: "" };
    }

    let contentBuf = "";
    let thinkingBuf = "";
    const toolCallsByIndex = new Map<number, { id: string; type: "function"; function: { name: string; arguments: string } }>();
    let usage: UnifiedChatCompletion["usage"];

    const splitter = new ThinkingStreamSplitter({
      onContent: (delta) => {
        contentBuf += delta;
        opts.onContentDelta?.(delta);
      },
      onThinking: (delta) => {
        thinkingBuf += delta;
        opts.onThinkingDelta?.(delta);
      },
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") return;

      let chunk: {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning?: string | null;
            reasoning_content?: string | null;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              type?: "function";
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: UnifiedChatCompletion["usage"];
      };
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }

      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) return;

      const reasoningChunk = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoningChunk === "string" && reasoningChunk.length > 0) {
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
    };

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        sseBuffer += decoder.decode(value, { stream: true });
        let nl = sseBuffer.indexOf("\n");
        while (nl !== -1) {
          handleLine(sseBuffer.slice(0, nl));
          sseBuffer = sseBuffer.slice(nl + 1);
          nl = sseBuffer.indexOf("\n");
        }
      }
      if (done) break;
    }
    if (sseBuffer.trim()) handleLine(sseBuffer);
    splitter.flush();

    const orderedTools = Array.from(toolCallsByIndex.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => tc);

    return {
      thinking: thinkingBuf.trim(),
      completion: {
        choices: [
          {
            message: {
              role: "assistant",
              content: contentBuf.trim(),
              ...(orderedTools.length > 0 ? { tool_calls: orderedTools } : {}),
            },
          },
        ],
        ...(usage ? { usage } : {}),
      },
    };
  } finally {
    cleanup();
  }
}

async function fetchAnthropicResponse(
  opts: Omit<InvokeProviderOpts, "jsonMode">,
  stream: boolean,
): Promise<{ res: Response; cleanup: () => void }> {
  const apiKey = opts.provider.apiKey?.trim();
  if (!apiKey) throw new ProviderHttpError(401, `Provider "${opts.provider.label}" has no API key configured.`);

  const systemParts: string[] = [];
  const anthropicMessages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

  for (const m of opts.messages) {
    if (m.role === "system") {
      if (m.content.trim()) systemParts.push(m.content.trim());
      continue;
    }
    if (m.role === "assistant") {
      if (m.tool_calls?.length) {
        const blocks: unknown[] = [];
        if (m.content?.trim()) blocks.push({ type: "text", text: m.content });
        for (const tc of m.tool_calls) {
          let parsedInput: Record<string, unknown> = {};
          try {
            parsedInput = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
          } catch {
            parsedInput = {};
          }
          blocks.push({
            type: "tool_use",
            id: tc.id,
            name: tc.function.name,
            input: parsedInput,
          });
        }
        anthropicMessages.push({ role: "assistant", content: blocks });
      } else {
        anthropicMessages.push({ role: "assistant", content: m.content || " " });
      }
      continue;
    }
    if (m.role === "tool") {
      const toolResultBlock = {
        type: "tool_result",
        tool_use_id: m.tool_call_id || "tool",
        content: m.content,
      };
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        prev.content.push(toolResultBlock);
      } else {
        anthropicMessages.push({ role: "user", content: [toolResultBlock] });
      }
      continue;
    }
    if (m.role === "user" && m.images && m.images.length > 0) {
      const blocks: unknown[] = [
        ...m.images.map((img) => ({
          type: "image",
          source: {
            type: "base64",
            media_type: img.mimeType || "image/webp",
            data: img.dataUrl.replace(/^data:[^;]+;base64,/, ""),
          },
        })),
        { type: "text", text: m.content || "Analyze the attached image." },
      ];
      anthropicMessages.push({ role: "user", content: blocks });
      continue;
    }
    anthropicMessages.push({ role: "user", content: m.content || " " });
  }

  const body: Record<string, unknown> = {
    model: opts.model,
    max_tokens: opts.maxTokens,
    temperature: opts.provider.temperature ?? opts.temperature,
    messages: anthropicMessages,
    ...(stream ? { stream: true } : {}),
  };
  if (systemParts.length > 0) {
    body.system = systemParts.join("\n\n");
  }
  if (opts.tools && opts.tools.length > 0) {
    body.tools = opts.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description ?? "",
      input_schema: t.function.parameters ?? { type: "object", properties: {} },
    }));
    if (opts.toolChoice === "required") {
      body.tool_choice = { type: "any" };
    } else if (opts.toolChoice === "auto") {
      body.tool_choice = { type: "auto" };
    }
  }

  const timeoutMs = Math.max(8000, (opts.provider.timeoutSeconds ?? 35) * 1000);
  const linked = linkTimeoutAndSignal(timeoutMs, opts.signal);
  try {
    const res = await fetch(resolveAnthropicEndpoint(opts.provider.endpointUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        ...parseCustomHeaders(opts.provider.customHeadersJson),
      },
      body: JSON.stringify(body),
      signal: linked.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new ProviderHttpError(
        res.status,
        `${opts.provider.label} (${opts.model}) HTTP ${res.status}: ${errText.slice(0, 240)}`,
      );
    }

    return { res, cleanup: linked.cleanup };
  } catch (err) {
    linked.cleanup();
    throw err;
  }
}

async function callAnthropicMessages(opts: Omit<InvokeProviderOpts, "jsonMode">): Promise<UnifiedChatCompletion> {
  const { res, cleanup } = await fetchAnthropicResponse(opts, false);
  try {
    const json = (await res.json()) as {
      content?: Array<
        | { type: "text"; text?: string }
        | { type: "tool_use"; id: string; name: string; input?: unknown }
      >;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const textParts: string[] = [];
    const toolCalls: NonNullable<UnifiedChatCompletion["choices"][0]["message"]["tool_calls"]> = [];

    for (const block of json.content ?? []) {
      if (block.type === "text" && block.text) {
        textParts.push(block.text);
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: {
            name: block.name,
            arguments: JSON.stringify(block.input ?? {}),
          },
        });
      }
    }

    return {
      choices: [
        {
          message: {
            role: "assistant",
            content: stripThinkingTags(textParts.join("\n")),
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          },
        },
      ],
      usage: {
        prompt_tokens: json.usage?.input_tokens ?? 0,
        completion_tokens: json.usage?.output_tokens ?? 0,
        total_tokens: (json.usage?.input_tokens ?? 0) + (json.usage?.output_tokens ?? 0),
      },
    };
  } finally {
    cleanup();
  }
}

async function callAnthropicMessagesStream(
  opts: Omit<InvokeProviderOpts, "jsonMode"> & StreamCallbacks,
): Promise<{ completion: UnifiedChatCompletion; thinking: string }> {
  const { res, cleanup } = await fetchAnthropicResponse(opts, true);
  try {
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream") || !res.body) {
      const completion = await callAnthropicMessages(opts);
      const text = completion.choices[0]?.message?.content ?? "";
      if (text) opts.onContentDelta?.(text);
      return { completion, thinking: "" };
    }

    let contentBuf = "";
    let thinkingBuf = "";
    const toolBlocks = new Map<number, { id: string; type: "function"; function: { name: string; arguments: string } }>();
    let inputTokens = 0;
    let outputTokens = 0;

    const splitter = new ThinkingStreamSplitter({
      onContent: (delta) => {
        contentBuf += delta;
        opts.onContentDelta?.(delta);
      },
      onThinking: (delta) => {
        thinkingBuf += delta;
        opts.onThinkingDelta?.(delta);
      },
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (!payload) return;

      let evt: {
        type?: string;
        index?: number;
        message?: { usage?: { input_tokens?: number } };
        usage?: { output_tokens?: number };
        content_block?: { type?: string; id?: string; name?: string };
        delta?: { type?: string; text?: string; thinking?: string; partial_json?: string };
      };
      try {
        evt = JSON.parse(payload);
      } catch {
        return;
      }

      if (evt.type === "message_start" && evt.message?.usage?.input_tokens) {
        inputTokens = evt.message.usage.input_tokens;
      } else if (evt.type === "message_delta" && evt.usage?.output_tokens) {
        outputTokens = evt.usage.output_tokens;
      } else if (evt.type === "content_block_start" && evt.content_block?.type === "tool_use") {
        toolBlocks.set(evt.index ?? 0, {
          id: evt.content_block.id || `tool_${evt.index ?? 0}`,
          type: "function",
          function: { name: evt.content_block.name || "", arguments: "" },
        });
      } else if (evt.type === "content_block_delta" && evt.delta) {
        if (evt.delta.type === "thinking_delta" && evt.delta.thinking) {
          thinkingBuf += evt.delta.thinking;
          opts.onThinkingDelta?.(evt.delta.thinking);
        } else if (evt.delta.type === "text_delta" && evt.delta.text) {
          splitter.push(evt.delta.text);
        } else if (evt.delta.type === "input_json_delta" && evt.delta.partial_json) {
          const tb = toolBlocks.get(evt.index ?? 0);
          if (tb) tb.function.arguments += evt.delta.partial_json;
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        sseBuffer += decoder.decode(value, { stream: true });
        let nl = sseBuffer.indexOf("\n");
        while (nl !== -1) {
          handleLine(sseBuffer.slice(0, nl));
          sseBuffer = sseBuffer.slice(nl + 1);
          nl = sseBuffer.indexOf("\n");
        }
      }
      if (done) break;
    }
    if (sseBuffer.trim()) handleLine(sseBuffer);
    splitter.flush();

    const orderedTools = Array.from(toolBlocks.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => tc);

    return {
      thinking: thinkingBuf.trim(),
      completion: {
        choices: [
          {
            message: {
              role: "assistant",
              content: contentBuf.trim(),
              ...(orderedTools.length > 0 ? { tool_calls: orderedTools } : {}),
            },
          },
        ],
        usage: {
          prompt_tokens: inputTokens,
          completion_tokens: outputTokens,
          total_tokens: inputTokens + outputTokens,
        },
      },
    };
  } finally {
    cleanup();
  }
}

export async function invokeExternalProvider(opts: InvokeProviderOpts): Promise<UnifiedChatCompletion> {
  if (opts.provider.apiFormat === "anthropic_messages" || opts.provider.kind === "claude") {
    return callAnthropicMessages(opts);
  }
  return callOpenAiCompatible(opts);
}

export async function streamExternalProvider(
  opts: InvokeProviderOpts & StreamCallbacks,
): Promise<{ completion: UnifiedChatCompletion; thinking: string }> {
  if (opts.provider.apiFormat === "anthropic_messages" || opts.provider.kind === "claude") {
    return callAnthropicMessagesStream(opts);
  }
  return callOpenAiCompatibleStream(opts);
}

const providerCursorMap = new Map<string, number>();
const externalCooldownMap = new Map<string, number>();

export function markExternalModelCooldown(providerId: string, model: string, ms = 25_000): void {
  externalCooldownMap.set(`${providerId}:${model}`, Date.now() + ms);
}

export function buildProviderModelCandidates(
  provider: AiProviderConnection,
  requiresTools = false,
): string[] {
  const unique = Array.from(
    new Set([provider.defaultModel, ...(provider.fallbackModels ?? [])].map((m) => m.trim()).filter(Boolean)),
  );
  if (unique.length === 0) return [];

  // When strict OpenAI tool-calling is required, filter out Gemma unless it's the only model listed
  const toolFiltered = requiresTools
    ? unique.filter((m) => modelSupportsTools(m))
    : unique;
  const pool = toolFiltered.length > 0 ? toolFiltered : unique;

  const now = Date.now();
  const healthy = pool.filter((m) => (externalCooldownMap.get(`${provider.id}:${m}`) ?? 0) <= now);
  const cooling = pool.filter((m) => (externalCooldownMap.get(`${provider.id}:${m}`) ?? 0) > now);

  if (healthy.length > 1 && provider.autoChooseModel) {
    // Rotate starting model across healthy free tiers to distribute RPM/RPD smoothly
    const cursor = providerCursorMap.get(provider.id) ?? 0;
    const startIdx = cursor % healthy.length;
    providerCursorMap.set(provider.id, cursor + 1);
    return [...healthy.slice(startIdx), ...healthy.slice(0, startIdx), ...cooling];
  }

  return [...healthy, ...cooling];
}

export async function resolveConnectedGeminiApiKey(): Promise<string | null> {
  try {
    const supabase = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
      ? createAdminClient()
      : await createClient();
    const cfg = await getAiProvidersConfig(supabase, { sanitizeForClient: false });
    const enabledGemini = cfg.providers.find(
      (p) => p.enabled && p.kind === "gemini" && p.apiKey?.trim(),
    );
    if (enabledGemini?.apiKey?.trim()) return enabledGemini.apiKey.trim();

    const anyGemini = cfg.providers.find((p) => p.kind === "gemini" && p.apiKey?.trim());
    if (anyGemini?.apiKey?.trim()) return anyGemini.apiKey.trim();
  } catch {
    // Ignore DB lookup failures and fall back to env key if present
  }
  return process.env.GEMINI_API_KEY?.trim() || null;
}

export function orderExternalProviders(
  providers: AiProviderConnection[],
  routingMode: "manual" | "auto",
): AiProviderConnection[] {
  const enabled = providers.filter((p) => p.enabled && p.hasApiKey);
  if (enabled.length === 0) return [];

  const byId = new Map(enabled.map((p) => [p.id, p]));
  const ordered: AiProviderConnection[] = [];
  const seen = new Set<string>();

  const sorted = [...enabled].sort((a, b) => a.priority - b.priority);
  if (routingMode === "auto" && sorted.length > 1) {
    // Prefer healthy connected providers first, then round-robin among equally prioritized ones
    sorted.sort((a, b) => {
      const aErr = a.lastStatus === "error" ? 1 : 0;
      const bErr = b.lastStatus === "error" ? 1 : 0;
      if (aErr !== bErr) return aErr - bErr;
      return a.priority - b.priority;
    });
  }

  for (const base of sorted) {
    let curr: AiProviderConnection | undefined = base;
    while (curr && !seen.has(curr.id)) {
      ordered.push(curr);
      seen.add(curr.id);
      curr = curr.fallbackProviderId ? byId.get(curr.fallbackProviderId) : undefined;
    }
  }

  return ordered;
}

export async function getActiveExternalProvidersPlan(): Promise<{
  routingMode: "manual" | "auto";
  orderedProviders: AiProviderConnection[];
}> {
  try {
    const supabase = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
      ? createAdminClient()
      : await createClient();
    const cfg = await getAiProvidersConfig(supabase, { sanitizeForClient: false });
    return {
      routingMode: cfg.routingMode,
      orderedProviders: orderExternalProviders(cfg.providers, cfg.routingMode),
    };
  } catch {
    return { routingMode: "manual", orderedProviders: [] };
  }
}

export async function pingAiProvider(
  provider: AiProviderConnection,
): Promise<{ ok: true; latencyMs: number; modelUsed: string } | { ok: false; error: string }> {
  const start = Date.now();
  try {
    await invokeExternalProvider({
      provider,
      model: provider.defaultModel,
      messages: [{ role: "user", content: "Reply with OK." }],
      temperature: 0,
      maxTokens: 12,
    });
    return { ok: true, latencyMs: Date.now() - start, modelUsed: provider.defaultModel };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Connection test failed.",
    };
  }
}
