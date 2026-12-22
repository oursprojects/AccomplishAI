import "server-only";
import Groq from "groq-sdk";
import { runWithGroqLoadBalancer } from "./rate-limiter";
import {
  getActiveExternalProvidersPlan,
  invokeExternalProvider,
} from "./external-providers";
import { buildProviderModelCandidates } from "./provider-model-pool";
import type { AiProviderConnection } from "@/lib/ai-providers-shared";
import { parseJsonFromContent } from "./completion-json";

export const GROQ_TEXT_MODEL = "openai/gpt-oss-120b";
export const GROQ_TEXT_FALLBACK_MODELS = ["openai/gpt-oss-20b", "qwen/qwen3.8-27b"] as const;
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

export async function templateJson<T = unknown>(opts: {
  messages?: { role: "system" | "user" | "assistant"; content: string }[];
  system?: string;
  user?: string;
  temperature?: number;
  maxTokens?: number;
  preferredModel?: string;
  reasoningEffort?: ReasoningEffort;
  signal?: AbortSignal;
}): Promise<{ data: T; usage: Groq.Completions.CompletionUsage | null; model: string }> {
  const resolvedMessages: { role: "system" | "user" | "assistant"; content: string }[] = opts.messages ?? [
    ...(opts.system ? [{ role: "system" as const, content: opts.system }] : []),
    ...(opts.user ? [{ role: "user" as const, content: opts.user }] : []),
  ];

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
    if (!process.env.GROQ_API_KEY?.trim() && plan.orderedProviders.length) {
      throw new EmptyChatCompletionError();
    }
    const execute = (activeModel: string) => {
      const isReasoningModel = activeModel.includes("gpt-oss") || activeModel.includes("qwen3");
      const effort: ReasoningEffort = opts.reasoningEffort ?? "low";
      return getGroq().chat.completions.create({
        model: activeModel,
        messages: resolvedMessages,
        temperature: opts.temperature ?? 0.25,
        max_tokens: opts.maxTokens ?? 3000,
        response_format: { type: "json_object" },
        ...(isReasoningModel ? { reasoning_effort: effort } : {}),
      }, { signal: opts.signal });
    };
    const { result, model } = await runWithGroqLoadBalancer({ models, preferredModel: opts.preferredModel, execute });

    const content = result.choices[0]?.message?.content ?? "{}";
    const data = parseJsonFromContent<T>(content);
    return { data, usage: result.usage ?? null, model };
  } catch (err) {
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
