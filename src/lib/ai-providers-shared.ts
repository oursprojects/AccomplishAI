export type AiProviderKind = "freeai" | "groq" | "gemini" | "claude" | "openai" | "openrouter" | "custom";
export type AiRoutingMode = "manual" | "auto";
export type AiApiFormat = "openai_compatible" | "anthropic_messages";

export interface GeminiCatalogModel {
  id: string;
  label: string;
  category: "text" | "gemma" | "live_voice" | "live_transcribe" | "batch_transcribe";
  rpm: string;
  tpm: string;
  rpd: string;
  supportsTools: boolean;
  notes: string;
}

/**
 * Verified active free-tier Gemini / Gemma / Live models matching a single Google AI Studio API key.
 * Zero-quota / paid-only / deprecated models (2.5-flash, 2.5-pro, 2.0-flash, 3.1-pro, 4-carbon/neon/argon) are excluded.
 */
export const GEMINI_FREE_MODEL_CATALOG: readonly GeminiCatalogModel[] = [
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    category: "text",
    rpm: "15 RPM",
    tpm: "250K TPM",
    rpd: "500 RPD",
    supportsTools: true,
    notes: "Primary free chat & report model — highest Flash daily quota (500 RPD).",
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash Lite",
    category: "text",
    rpm: "15 RPM",
    tpm: "250K TPM",
    rpd: "500 RPD",
    supportsTools: true,
    notes: "Fast fallback — adds another 500 RPD + 250K TPM pool.",
  },
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    category: "text",
    rpm: "5 RPM",
    tpm: "250K TPM",
    rpd: "20 RPD",
    supportsTools: true,
    notes: "Gemini 4 balanced reasoning fallback for complex drafts & charts.",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    category: "text",
    rpm: "5 RPM",
    tpm: "250K TPM",
    rpd: "20 RPD",
    supportsTools: true,
    notes: "High-accuracy Flash fallback tier.",
  },
  {
    id: "gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    category: "text",
    rpm: "5 RPM",
    tpm: "250K TPM",
    rpd: "20 RPD",
    supportsTools: true,
    notes: "Extra 250K TPM Flash fallback tier.",
  },
  {
    id: "gemini-3-flash",
    label: "Gemini 3 Flash",
    category: "text",
    rpm: "5 RPM",
    tpm: "250K TPM",
    rpd: "20 RPD",
    supportsTools: true,
    notes: "Extra 250K TPM Flash fallback tier.",
  },
  {
    id: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash Lite",
    category: "text",
    rpm: "10 RPM",
    tpm: "250K TPM",
    rpd: "20 RPD",
    supportsTools: true,
    notes: "Legacy lightweight overflow tier.",
  },
  {
    id: "gemma-4-31b-it",
    label: "Gemma 4 31B",
    category: "gemma",
    rpm: "30 RPM",
    tpm: "16K TPM",
    rpd: "14.4K RPD",
    supportsTools: false,
    notes: "Massive 14.4K RPD free overflow for non-tool chat & quick summaries (Token Saver keeps prompt <=16K TPM).",
  },
  {
    id: "gemma-4-26b-a4b-it",
    label: "Gemma 4 26B",
    category: "gemma",
    rpm: "30 RPM",
    tpm: "16K TPM",
    rpd: "14.4K RPD",
    supportsTools: false,
    notes: "Fast 14.4K RPD MoE overflow for compact general chat & structured drafting.",
  },
  {
    id: "gemini-3.8-live",
    label: "Gemini 3.8 Live",
    category: "live_voice",
    rpm: "Unlimited",
    tpm: "65K TPM",
    rpd: "Unlimited RPD",
    supportsTools: true,
    notes: "Real-time bidirectional voice + text Live API session over WebSockets.",
  },
  {
    id: "gemini-4-live",
    label: "Gemini 4 Live",
    category: "live_voice",
    rpm: "Unlimited",
    tpm: "65K TPM",
    rpd: "Unlimited RPD",
    supportsTools: true,
    notes: "Latest Gemini 4 Live conversational WebSocket voice assistant.",
  },
  {
    id: "gemini-3.5-transcribe-live",
    label: "Gemini 3.5 Transcribe Live",
    category: "live_transcribe",
    rpm: "Unlimited",
    tpm: "20K TPM",
    rpd: "Unlimited RPD",
    supportsTools: false,
    notes: "Unlimited live mic dictation into report tasks & chat (Hybrid VAD + smart mode).",
  },
  {
    id: "gemini-3.5-transcribe",
    label: "Gemini 3.5 Transcribe",
    category: "batch_transcribe",
    rpm: "3 RPM",
    tpm: "10K TPM",
    rpd: "25 RPD",
    supportsTools: false,
    notes: "Batch recorded audio upload speech-to-text.",
  },
] as const;

export const GEMINI_FREE_CHAT_MODELS = GEMINI_FREE_MODEL_CATALOG.filter(
  (m) => m.category === "text" || m.category === "gemma",
).map((m) => m.id);

export interface AiProviderPreset {
  kind: AiProviderKind;
  name: string;
  format: AiApiFormat;
  defaultEndpoint: string;
  defaultModel: string;
  suggestedModels: string[];
  keyPlaceholder: string;
  notes: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderKind, AiProviderPreset> = {
  freeai: {
    kind: "freeai",
    name: "FreeAI",
    format: "openai_compatible",
    defaultEndpoint: "https://www.freeai.com/api/v1",
    defaultModel: "auto/coding:free",
    suggestedModels: ["auto/coding:free"],
    keyPlaceholder: "FreeAI API token",
    notes: "FreeAI routes prompts and report data to model providers. Some may use inputs for training. Avoid confidential information.",
  },
  gemini: {
    kind: "gemini",
    name: "Google Gemini (Free Pool + Live)",
    format: "openai_compatible",
    defaultEndpoint: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-3.5-flash-lite",
    suggestedModels: GEMINI_FREE_CHAT_MODELS,
    keyPlaceholder: "AIzaSy...",
    notes:
      "Uses ONE Gemini API key for all active free Flash, Gemma (14.4K RPD), Live Voice (Unlimited RPD), and Live Transcribe (Unlimited RPD) models.",
  },
  claude: {
    kind: "claude",
    name: "Anthropic Claude",
    format: "anthropic_messages",
    defaultEndpoint: "https://api.anthropic.com/v1/messages",
    defaultModel: "claude-sonnet-4-20250514",
    suggestedModels: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
    keyPlaceholder: "sk-ant-api03-...",
    notes: "Uses Anthropic Messages API (/v1/messages) with x-api-key header.",
  },
  groq: {
    kind: "groq",
    name: "Groq Cloud",
    format: "openai_compatible",
    defaultEndpoint: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    suggestedModels: [
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "qwen/qwen3-32b",
      "llama-3.3-70b-versatile",
    ],
    keyPlaceholder: "gsk_...",
    notes: "Connect an additional or dedicated Groq API key & endpoint.",
  },
  openai: {
    kind: "openai",
    name: "OpenAI",
    format: "openai_compatible",
    defaultEndpoint: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o", "o4-mini"],
    keyPlaceholder: "sk-proj-...",
    notes: "Standard OpenAI Chat Completions endpoint.",
  },
  openrouter: {
    kind: "openrouter",
    name: "OpenRouter",
    format: "openai_compatible",
    defaultEndpoint: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/free",
    suggestedModels: ["openrouter/free"],
    keyPlaceholder: "sk-or-v1-...",
    notes: "The default routes to available free models. OpenRouter account limits apply.",
  },
  custom: {
    kind: "custom",
    name: "Custom API Service",
    format: "openai_compatible",
    defaultEndpoint: "https://api.example.com/v1",
    defaultModel: "model-name",
    suggestedModels: [],
    keyPlaceholder: "Bearer token or API key",
    notes: "Any OpenAI-compatible gateway, vLLM, Ollama proxy, or Anthropic-compatible endpoint.",
  },
};

export interface AiProviderConnection {
  id: string;
  kind: AiProviderKind;
  apiFormat: AiApiFormat;
  label: string;
  endpointUrl: string;
  /** Stored only on server; empty string when sanitized for client responses */
  apiKey?: string;
  hasApiKey: boolean;
  maskedApiKey: string;
  defaultModel: string;
  fallbackModels: string[];
  autoChooseModel: boolean;
  /** Compact prompts, strip empty JSON keys & cap Gemma 16K TPM budgets */
  tokenSaver?: boolean;
  fallbackProviderId: string | null;
  priority: number;
  enabled: boolean;
  temperature?: number | null;
  timeoutSeconds?: number | null;
  organizationId?: string;
  customHeadersJson?: string;
  lastStatus?: "connected" | "error" | "untested";
  lastTestedAt?: string | null;
  lastError?: string | null;
}

export interface AiProvidersRuntimeConfig {
  routingMode: AiRoutingMode;
  providers: AiProviderConnection[];
  schemaReady: boolean;
}

export function maskSecretKey(rawKey: string | undefined | null): string {
  const k = (rawKey ?? "").trim();
  if (!k) return "";
  if (k.length <= 8) return "••••••••";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

export function stripProviderSecrets(provider: AiProviderConnection): AiProviderConnection {
  const key = (provider.apiKey ?? "").trim();
  const hasKey = Boolean(key) || Boolean(provider.hasApiKey);
  return {
    ...provider,
    apiKey: undefined,
    hasApiKey: hasKey,
    maskedApiKey: key ? maskSecretKey(key) : provider.maskedApiKey || (hasKey ? "••••••••" : ""),
  };
}

export function stripProvidersSecrets(providers: AiProviderConnection[]): AiProviderConnection[] {
  return providers.map(stripProviderSecrets);
}

export function normalizeEndpointUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function validateProviderInput(p: Partial<AiProviderConnection>, requireKey: boolean): string | null {
  if (p.kind === "freeai" && (normalizeEndpointUrl(p.endpointUrl ?? "") !== AI_PROVIDER_PRESETS.freeai.defaultEndpoint ||
    (p.apiFormat && p.apiFormat !== AI_PROVIDER_PRESETS.freeai.format))) {
    return "Use the official FreeAI endpoint and OpenAI-compatible format.";
  }
  if (!p.label?.trim()) return "Connection label is required.";
  if (!p.endpointUrl?.trim()) return "Endpoint URL is required.";
  try {
    const parsed = new URL(p.endpointUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "Endpoint URL must start with https:// or http://.";
    }
  } catch {
    return "Endpoint URL must be a valid URL.";
  }
  if (!p.defaultModel?.trim()) return "Primary / default model is required.";
  if (requireKey && !p.apiKey?.trim()) return "API key is required for a new connection.";
  if (p.customHeadersJson?.trim()) {
    try {
      const obj = JSON.parse(p.customHeadersJson);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return "Custom headers must be a JSON object (e.g. {\"X-Custom\": \"value\"}).";
      }
    } catch {
      return "Custom headers JSON is invalid.";
    }
  }
  return null;
}
