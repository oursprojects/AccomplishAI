import "server-only";
import { FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { AI_PROVIDER_PRESETS, type AiProviderConnection } from "@/lib/ai-providers-shared";
import { getAiProvidersConfig } from "@/lib/ai-providers-server";
import {
  applyTokenSaverToMessages,
  isCompactGemmaModel,
  isThinkingCapableModel,
  stripThinkingTags,
} from "./token-saver";
import { markExternalModelCooldown } from "./provider-model-pool";
import { ThinkingStreamSplitter } from "./thinking-stream";

export interface StreamCallbacks {
  onThinkingDelta?: (delta: string) => void;
  onContentDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

const unsupportedOpenAiReasoning = new Set<string>();
const unsupportedOpenAiFormat = new Set<string>();
const unsupportedGeminiThinking = new Set<string>();
const geminiClientByKey = new Map<string, GoogleGenAI>();
const thoughtSignatureByCallId = new Map<string, string>();

function getGeminiClient(apiKey: string): GoogleGenAI {
  let client = geminiClientByKey.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({ apiKey });
    geminiClientByKey.set(apiKey, client);
  }
  return client;
}

function isGoogleGeminiHost(endpointUrl: string): boolean {
  return /generativelanguage\.googleapis\.com/i.test(endpointUrl);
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

function linkStreamTimeouts(
  ttfbMs: number,
  totalMs: number,
  external?: AbortSignal,
): { signal: AbortSignal; markFirstByte: () => void; cleanup: () => void } {
  const controller = new AbortController();
  let gotFirstByte = false;
  let ttfbTimer: ReturnType<typeof setTimeout> | null = setTimeout(
    () => controller.abort(new Error("AI model stalled before first token.")),
    ttfbMs,
  );
  const totalTimer = setTimeout(() => controller.abort(new Error("AI stream timed out.")), totalMs);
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
    markFirstByte: () => {
      if (gotFirstByte) return;
      gotFirstByte = true;
      if (ttfbTimer) {
        clearTimeout(ttfbTimer);
        ttfbTimer = null;
      }
    },
    cleanup: () => {
      if (ttfbTimer) clearTimeout(ttfbTimer);
      clearTimeout(totalTimer);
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
    finish_reason?: string | null;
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
  disableReasoning?: boolean;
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

  const modelCacheKey = `${opts.provider.id}:${opts.model}`;
  const supportsReasoningEffort =
    (isThinkingCapableModel(opts.model) || (opts.provider.kind === "freeai" && opts.model === "auto/reasoning:free")) &&
    !unsupportedOpenAiReasoning.has(modelCacheKey);
  const supportsJsonFormat = !unsupportedOpenAiFormat.has(modelCacheKey);

  const buildPayload = (allowResponseFormat: boolean, allowReasoningEffort: boolean) => {
    const payload: Record<string, unknown> = {
      model: opts.model,
      messages: formattedMessages,
      temperature: opts.provider.temperature ?? opts.temperature,
      // FreeAI counts hidden reasoning against the same limit as the visible answer.
      max_tokens: opts.provider.kind === "freeai" && !opts.disableReasoning ? cappedMaxTokens + 3072 : cappedMaxTokens,
      ...(stream ? { stream: true } : {}),
    };

    if (opts.provider.kind === "freeai" && opts.disableReasoning) {
      payload.reasoning = { enabled: false };
    } else if (allowReasoningEffort) {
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

  const timeoutMs = Math.max(10_000, (opts.provider.timeoutSeconds ?? 30) * 1000);
  const linked = linkStreamTimeouts(stream && opts.model !== "auto/reasoning:free" ? 7500 : timeoutMs, timeoutMs, opts.signal);

  const fetchPayload = (allowResponseFormat: boolean, allowReasoningEffort: boolean) =>
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(buildPayload(allowResponseFormat, allowReasoningEffort)),
      signal: linked.signal,
    });

  let res: Response;
  try {
    res = await fetchPayload(supportsJsonFormat, supportsReasoningEffort);

    // Some providers/models reject `reasoning_effort` or strict `response_format=json_object` with HTTP 400; remember & retry
    if (res.status === 400 && supportsReasoningEffort) {
      unsupportedOpenAiReasoning.add(modelCacheKey);
      res = await fetchPayload(supportsJsonFormat, false);
    }
    if (res.status === 400 && supportsJsonFormat && opts.jsonMode && !(opts.tools && opts.tools.length > 0)) {
      unsupportedOpenAiFormat.add(modelCacheKey);
      res = await fetchPayload(false, false);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 429 || res.status === 413 || res.status === 503) {
        const retryRaw = res.headers.get("retry-after");
        const retrySec = retryRaw && Number.isFinite(Number(retryRaw)) ? Math.max(10, Math.min(60, Number(retryRaw))) : 25;
        markExternalModelCooldown(opts.provider.id, opts.model, retrySec * 1000);
      }
      if (opts.provider.kind === "freeai") {
        const hint = res.status === 401 || res.status === 403
          ? "Check or replace the API token."
          : res.status === 400 ? "Check the model and request options." : "Try again later.";
        throw new ProviderHttpError(res.status, `FreeAI returned HTTP ${res.status}. ${hint}`);
      }
      throw new ProviderHttpError(
        res.status,
        `${opts.provider.label} (${opts.model}) HTTP ${res.status}: ${errText.slice(0, 240)}`,
      );
    }
    linked.markFirstByte();
  } catch (err) {
    if (err instanceof Error && /stalled/i.test(err.message)) {
      markExternalModelCooldown(opts.provider.id, opts.model, 25_000);
    }
    linked.cleanup();
    throw err;
  }

  return { res, cleanup: linked.cleanup };
}

function checkFreeAiFinish(provider: AiProviderConnection, reason?: string | null) {
  if (provider.kind === "freeai" && reason === "length") {
    throw new ProviderHttpError(502, "FreeAI reached the output limit. Try a shorter request.");
  }
}

async function readOpenAiCompletion(res: Response, provider: AiProviderConnection): Promise<UnifiedChatCompletion> {
  const data = await res.json() as UnifiedChatCompletion & { error?: unknown };
  if (data.error || !data.choices?.[0]?.message) {
    throw new ProviderHttpError(502, "The AI provider returned no completion. Try again.");
  }
  checkFreeAiFinish(provider, data.choices[0].finish_reason);
  return data;
}

async function callOpenAiCompatible(opts: InvokeProviderOpts): Promise<UnifiedChatCompletion> {
  const { res, cleanup } = await fetchOpenAiResponse(opts, false);
  try {
    const data = await readOpenAiCompletion(res, opts.provider);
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
      const data = await readOpenAiCompletion(res, opts.provider);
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
    let receivedDone = false;

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (!payload) return;
      if (payload === "[DONE]") {
        receivedDone = true;
        return;
      }

      let chunk: {
        error?: unknown;
        choices?: Array<{
          finish_reason?: string | null;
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

      if (chunk.error) {
        throw new ProviderHttpError(502, "The AI provider interrupted the reply. Please retry.");
      }
      checkFreeAiFinish(opts.provider, chunk.choices?.[0]?.finish_reason);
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

    try {
      while (!receivedDone) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        let nl = sseBuffer.indexOf("\n");
        while (!receivedDone && nl !== -1) {
          handleLine(sseBuffer.slice(0, nl));
          sseBuffer = sseBuffer.slice(nl + 1);
          nl = sseBuffer.indexOf("\n");
        }
      }
      if (!receivedDone && sseBuffer.trim()) handleLine(sseBuffer);
      if (!receivedDone && opts.provider.kind === "freeai") {
        throw new ProviderHttpError(502, "FreeAI disconnected before finishing the reply. Please retry.");
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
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

async function callGeminiNativeStream(
  opts: InvokeProviderOpts & StreamCallbacks,
): Promise<{ completion: UnifiedChatCompletion; thinking: string }> {
  const apiKey = opts.provider.apiKey?.trim();
  if (!apiKey) throw new ProviderHttpError(401, `Provider "${opts.provider.label}" has no API key configured.`);

  const tokenSaverOn = opts.provider.tokenSaver !== false;
  const budgetedMessages = applyTokenSaverToMessages(opts.messages, opts.model, tokenSaverOn);
  const cappedMaxTokens = isCompactGemmaModel(opts.model)
    ? Math.min(opts.maxTokens, 1400)
    : tokenSaverOn
      ? Math.min(opts.maxTokens, 2000)
      : opts.maxTokens;

  const systemParts: string[] = [];
  const callIdToName = new Map<string, string>();
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

  const pushTurn = (role: "user" | "model", parts: Array<Record<string, unknown>>) => {
    if (parts.length === 0) return;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  };

  for (const m of budgetedMessages) {
    if (m.role === "system") {
      if (m.content.trim()) systemParts.push(m.content.trim());
      continue;
    }
    if (m.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content?.trim()) parts.push({ text: m.content });
      if (m.tool_calls?.length) {
        for (const tc of m.tool_calls) {
          callIdToName.set(tc.id, tc.function.name);
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
          const sig = thoughtSignatureByCallId.get(tc.id);
          parts.push({
            functionCall: { id: tc.id, name: tc.function.name, args: parsedArgs },
            ...(sig ? { thoughtSignature: sig } : {}),
          });
        }
      }
      pushTurn("model", parts);
      continue;
    }
    if (m.role === "tool") {
      const name = callIdToName.get(m.tool_call_id ?? "") ?? "tool";
      let output: unknown = m.content;
      try {
        output = JSON.parse(m.content);
      } catch {
        output = m.content;
      }
      const responseObj =
        output && typeof output === "object" && !Array.isArray(output)
          ? (output as Record<string, unknown>)
          : { output };
      pushTurn("user", [
        {
          functionResponse: {
            id: m.tool_call_id,
            name,
            response: responseObj,
          },
        },
      ]);
      continue;
    }

    const userParts: Array<Record<string, unknown>> = [];
    if (m.content) userParts.push({ text: m.content });
    if (m.images?.length) {
      for (const img of m.images) {
        userParts.push({
          inlineData: {
            data: img.dataUrl.replace(/^data:[^;]+;base64,/, ""),
            mimeType: img.mimeType || "image/webp",
          },
        });
      }
    }
    pushTurn("user", userParts);
  }

  const ai = getGeminiClient(apiKey);
  const timeoutMs = Math.max(10_000, (opts.provider.timeoutSeconds ?? 30) * 1000);
  const linked = linkStreamTimeouts(7500, timeoutMs, opts.signal);
  const modelCacheKey = `${opts.provider.id}:${opts.model}`;
  const isThinkMode = opts.reasoningEffort === "medium" || opts.reasoningEffort === "high";

  const buildConfig = (allowThinkingConfig: boolean) => {
    const cfg: Record<string, unknown> = {
      maxOutputTokens: cappedMaxTokens,
      temperature: opts.provider.temperature ?? opts.temperature,
      abortSignal: linked.signal,
    };
    if (systemParts.length > 0) {
      cfg.systemInstruction = systemParts.join("\n\n");
    }
    if (opts.tools && opts.tools.length > 0) {
      cfg.tools = [
        {
          functionDeclarations: opts.tools.map((t) => ({
            name: t.function.name,
            description: t.function.description ?? "",
            parametersJsonSchema: t.function.parameters ?? { type: "object", properties: {} },
          })),
        },
      ];
      cfg.toolConfig = {
        functionCallingConfig: {
          mode:
            opts.toolChoice === "required"
              ? FunctionCallingConfigMode.ANY
              : opts.toolChoice === "none"
                ? FunctionCallingConfigMode.NONE
                : FunctionCallingConfigMode.AUTO,
        },
      };
    }
    if (
      allowThinkingConfig &&
      !isCompactGemmaModel(opts.model) &&
      !unsupportedGeminiThinking.has(modelCacheKey)
    ) {
      if (/^gemini-2\.5/i.test(opts.model)) {
        cfg.thinkingConfig = {
          thinkingBudget: isThinkMode ? 1024 : 0,
          includeThoughts: isThinkMode,
        };
      } else {
        cfg.thinkingConfig = {
          thinkingLevel: isThinkMode ? ThinkingLevel.MEDIUM : ThinkingLevel.MINIMAL,
          includeThoughts: isThinkMode,
        };
      }
    }
    return cfg;
  };

  try {
    let stream;
    try {
      stream = await ai.models.generateContentStream({
        model: opts.model,
        contents: contents as never,
        config: buildConfig(true) as never,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = (err as { status?: number })?.status;
      if ((status === 400 || /\b400\b|thinking/i.test(msg)) && !unsupportedGeminiThinking.has(modelCacheKey)) {
        unsupportedGeminiThinking.add(modelCacheKey);
        stream = await ai.models.generateContentStream({
          model: opts.model,
          contents: contents as never,
          config: buildConfig(false) as never,
        });
      } else {
        throw err;
      }
    }

    let contentBuf = "";
    let thinkingBuf = "";
    const toolCalls: NonNullable<UnifiedChatCompletion["choices"][0]["message"]["tool_calls"]> = [];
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

    for await (const chunk of stream) {
      linked.markFirstByte();
      if (opts.signal?.aborted) break;

      if (chunk.usageMetadata) {
        usage = {
          prompt_tokens: chunk.usageMetadata.promptTokenCount ?? 0,
          completion_tokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
          total_tokens: chunk.usageMetadata.totalTokenCount ?? 0,
        };
      }

      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.thought && typeof part.text === "string" && part.text.length > 0) {
          thinkingBuf += part.text;
          opts.onThinkingDelta?.(part.text);
        } else if (typeof part.text === "string" && part.text.length > 0) {
          splitter.push(part.text);
        }
        if (part.functionCall?.name) {
          const callId = part.functionCall.id || `call_${toolCalls.length}_${Date.now()}`;
          if (part.thoughtSignature) {
            thoughtSignatureByCallId.set(callId, part.thoughtSignature);
          }
          toolCalls.push({
            id: callId,
            type: "function",
            function: {
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            },
          });
        }
      }
    }
    splitter.flush();

    return {
      thinking: thinkingBuf.trim(),
      completion: {
        choices: [
          {
            message: {
              role: "assistant",
              content: contentBuf.trim(),
              ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            },
          },
        ],
        ...(usage ? { usage } : {}),
      },
    };
  } catch (err) {
    const status = (err as { status?: number })?.status;
    const msg = err instanceof Error ? err.message : String(err);
    if (
      status === 429 ||
      status === 503 ||
      status === 413 ||
      /\b(?:429|503|413|RESOURCE_EXHAUSTED|stalled)\b/i.test(msg)
    ) {
      markExternalModelCooldown(opts.provider.id, opts.model, 25_000);
    }
    throw err;
  } finally {
    linked.cleanup();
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
  if (opts.provider.kind === "gemini" && isGoogleGeminiHost(opts.provider.endpointUrl)) {
    return callGeminiNativeStream(opts);
  }
  return callOpenAiCompatibleStream(opts);
}

async function readWorkspaceProviders() {
  const { createAdminClient } = await import("@/lib/supabase/server");
  return getAiProvidersConfig(createAdminClient(), { sanitizeForClient: false });
}

export async function resolveConnectedGeminiApiKey(): Promise<string | null> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return process.env.GEMINI_API_KEY?.trim() || null;
  try {
    const cfg = await readWorkspaceProviders();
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

// Keep the environment token separate from editable, database-backed connections.
export function serverFreeAiProvider(): AiProviderConnection | null {
  const apiKey = process.env.FREEAI_API_KEY?.trim();
  if (!apiKey) return null;
  const preset = AI_PROVIDER_PRESETS.freeai;
  return {
    id: "server-freeai",
    kind: preset.kind,
    label: preset.name,
    endpointUrl: preset.defaultEndpoint,
    apiFormat: preset.format,
    defaultModel: preset.defaultModel,
    apiKey,
    hasApiKey: true,
    maskedApiKey: "",
    enabled: true,
    priority: 0,
    autoChooseModel: false,
    tokenSaver: false,
    fallbackModels: [],
    fallbackProviderId: null,
    timeoutSeconds: 35,
  };
}

// Chat and drafts must never traverse the template scanner's provider fallback chain.
export async function resolveFreeAiProvider(): Promise<AiProviderConnection> {
  const server = serverFreeAiProvider();
  if (server) return server;
  if (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    const { providers } = await readWorkspaceProviders();
    const preset = AI_PROVIDER_PRESETS.freeai;
    const saved = providers.find((p) =>
      p.kind === "freeai" && p.enabled && p.apiKey?.trim() &&
      p.endpointUrl === preset.defaultEndpoint && p.apiFormat === preset.format
    );
    if (saved) return saved;
  }
  throw new ProviderHttpError(503, "FreeAI is not configured. Ask an administrator to connect FreeAI.");
}

export async function getActiveExternalProvidersPlan(): Promise<{
  routingMode: "manual" | "auto";
  orderedProviders: AiProviderConnection[];
}> {
  const freeai = serverFreeAiProvider();
  const first = freeai ? [freeai] : [];
  if (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    try {
      const cfg = await readWorkspaceProviders();
      const others = orderExternalProviders(cfg.providers, cfg.routingMode).filter(
        (p) => !freeai || p.kind !== "freeai" || p.apiKey !== freeai.apiKey || p.defaultModel !== freeai.defaultModel,
      );
      return { routingMode: cfg.routingMode, orderedProviders: [...first, ...others] };
    } catch {
      // Environment connections can still serve requests while settings are unavailable.
    }
  }
  return { routingMode: "manual", orderedProviders: first };
}

export async function pingAiProvider(
  provider: AiProviderConnection,
): Promise<{ ok: true; latencyMs: number; modelUsed: string } | { ok: false; error: string }> {
  const start = Date.now();
  try {
    const reply = await invokeExternalProvider({
      provider,
      model: provider.defaultModel,
      messages: [{ role: "user", content: "Reply with OK." }],
      temperature: 0,
      maxTokens: provider.kind === "freeai" ? 128 : 12,
    });
    if (!reply.choices[0]?.message.content?.trim()) {
      return { ok: false, error: "No text received. Retry or select another model." };
    }
    return { ok: true, latencyMs: Date.now() - start, modelUsed: provider.defaultModel };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Connection test failed.",
    };
  }
}
