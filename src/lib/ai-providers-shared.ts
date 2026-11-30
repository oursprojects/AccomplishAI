export type AiProviderKind = "groq" | "gemini" | "claude" | "openai" | "openrouter" | "custom";
export type AiRoutingMode = "manual" | "auto";
export type AiApiFormat = "openai_compatible" | "anthropic_messages";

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
  gemini: {
    kind: "gemini",
    name: "Google Gemini",
    format: "openai_compatible",
    defaultEndpoint: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    suggestedModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    keyPlaceholder: "AIzaSy...",
    notes: "Uses Gemini's OpenAI-compatible chat completions endpoint.",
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
    defaultModel: "google/gemini-2.5-flash",
    suggestedModels: ["google/gemini-2.5-flash", "anthropic/claude-sonnet-4", "openai/gpt-4o-mini"],
    keyPlaceholder: "sk-or-v1-...",
    notes: "Access multiple frontier models behind one unified OpenAI-compatible endpoint.",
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
