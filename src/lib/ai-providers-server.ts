import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import {
  AI_PROVIDER_PRESETS,
  type AiProviderConnection,
  type AiProviderKind,
  type AiProvidersRuntimeConfig,
  type AiRoutingMode,
  maskSecretKey,
  normalizeEndpointUrl,
  stripProvidersSecrets,
  validateProviderInput,
} from "@/lib/ai-providers-shared";

interface CachedConfig {
  loadedAt: number;
  config: AiProvidersRuntimeConfig;
}

const CACHE_TTL_MS = 30_000;
const globalCache = globalThis as unknown as { __accomplishAiProvidersCache?: CachedConfig };

export function invalidateAiProvidersCache(): void {
  globalCache.__accomplishAiProvidersCache = undefined;
}

function normalizeProvider(raw: unknown): AiProviderConnection | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = (typeof r.kind === "string" && r.kind in AI_PROVIDER_PRESETS
    ? r.kind
    : "custom") as AiProviderKind;
  const preset = AI_PROVIDER_PRESETS[kind];
  const apiKey = typeof r.apiKey === "string" ? r.apiKey.trim() : "";
  const apiFormat =
    r.apiFormat === "anthropic_messages" || r.apiFormat === "openai_compatible"
      ? r.apiFormat
      : preset.format;

  const fallbackModels = Array.isArray(r.fallbackModels)
    ? r.fallbackModels.map((m) => String(m).trim()).filter(Boolean)
    : [];

  return {
    id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : `prov-${crypto.randomUUID()}`,
    kind,
    apiFormat,
    label: typeof r.label === "string" && r.label.trim() ? r.label.trim() : preset.name,
    endpointUrl:
      typeof r.endpointUrl === "string" && r.endpointUrl.trim()
        ? normalizeEndpointUrl(r.endpointUrl)
        : preset.defaultEndpoint,
    apiKey: apiKey || undefined,
    hasApiKey: Boolean(apiKey),
    maskedApiKey: apiKey ? maskSecretKey(apiKey) : "",
    defaultModel:
      typeof r.defaultModel === "string" && r.defaultModel.trim()
        ? r.defaultModel.trim()
        : preset.defaultModel,
    fallbackModels,
    autoChooseModel: Boolean(r.autoChooseModel),
    tokenSaver: r.tokenSaver !== false,
    fallbackProviderId:
      typeof r.fallbackProviderId === "string" && r.fallbackProviderId.trim()
        ? r.fallbackProviderId.trim()
        : null,
    priority: typeof r.priority === "number" && Number.isFinite(r.priority) ? r.priority : 10,
    enabled: r.enabled !== false,
    temperature:
      typeof r.temperature === "number" && Number.isFinite(r.temperature) ? r.temperature : null,
    timeoutSeconds:
      typeof r.timeoutSeconds === "number" && Number.isFinite(r.timeoutSeconds)
        ? r.timeoutSeconds
        : null,
    organizationId: typeof r.organizationId === "string" ? r.organizationId.trim() : "",
    customHeadersJson: typeof r.customHeadersJson === "string" ? r.customHeadersJson.trim() : "",
    lastStatus:
      r.lastStatus === "connected" || r.lastStatus === "error" ? r.lastStatus : "untested",
    lastTestedAt: typeof r.lastTestedAt === "string" ? r.lastTestedAt : null,
    lastError: typeof r.lastError === "string" ? r.lastError : null,
  };
}

export async function getAiProvidersConfig(
  supabase: SupabaseClient<Database>,
  opts?: { sanitizeForClient?: boolean; skipCache?: boolean },
): Promise<AiProvidersRuntimeConfig> {
  const now = Date.now();
  if (!opts?.skipCache && globalCache.__accomplishAiProvidersCache) {
    const cached = globalCache.__accomplishAiProvidersCache;
    if (now - cached.loadedAt < CACHE_TTL_MS) {
      return opts?.sanitizeForClient
        ? { ...cached.config, providers: stripProvidersSecrets(cached.config.providers) }
        : cached.config;
    }
  }

  const { data, error } = await supabase
    .from("ai_provider_settings")
    .select("ai_routing_mode, ai_providers_json")
    .eq("id", 1)
    .maybeSingle();

  if (error || !data) {
    // Graceful fallback if the provider settings table is unavailable
    const fallback: AiProvidersRuntimeConfig = {
      routingMode: "manual",
      providers: [],
      schemaReady: false,
    };
    return fallback;
  }

  const routingMode: AiRoutingMode = data?.ai_routing_mode === "auto" ? "auto" : "manual";
  const rawList = Array.isArray(data?.ai_providers_json) ? data.ai_providers_json : [];
  const providers = rawList
    .map(normalizeProvider)
    .filter((p): p is AiProviderConnection => p !== null)
    .sort((a, b) => a.priority - b.priority);

  const fullConfig: AiProvidersRuntimeConfig = {
    routingMode,
    providers,
    schemaReady: true,
  };

  globalCache.__accomplishAiProvidersCache = { loadedAt: now, config: fullConfig };

  return opts?.sanitizeForClient
    ? { ...fullConfig, providers: stripProvidersSecrets(fullConfig.providers) }
    : fullConfig;
}

export async function saveAiProvidersConfig(
  supabase: SupabaseClient<Database>,
  input: {
    routingMode: AiRoutingMode;
    providers: Array<Partial<AiProviderConnection>>;
  },
): Promise<{ ok: true; config: AiProvidersRuntimeConfig } | { ok: false; error: string }> {
  const existing = await getAiProvidersConfig(supabase, { sanitizeForClient: false, skipCache: true });
  if (!existing.schemaReady) {
    return {
      ok: false,
      error: "Database migration 0021_private_ai_providers.sql must be applied before saving AI provider connections.",
    };
  }

  const existingById = new Map(existing.providers.map((p) => [p.id, p]));
  const merged: AiProviderConnection[] = [];

  for (let idx = 0; idx < input.providers.length; idx++) {
    const raw = input.providers[idx];
    const prev = raw.id ? existingById.get(raw.id) : undefined;
    if (prev && prev.kind !== raw.kind && !raw.apiKey?.trim()) {
      return { ok: false, error: "Enter a new API key when changing providers." };
    }
    const nextKey = raw.apiKey?.trim() || prev?.apiKey || "";

    const candidate: Partial<AiProviderConnection> = {
      ...raw,
      apiKey: nextKey,
    };
    const validationErr = validateProviderInput(candidate, !prev);
    if (validationErr) {
      return { ok: false, error: `Provider "${raw.label || `#${idx + 1}`}": ${validationErr}` };
    }

    const normalized = normalizeProvider({
      ...prev,
      ...candidate,
      id: raw.id || prev?.id || `prov-${crypto.randomUUID()}`,
      apiKey: nextKey,
      priority: typeof raw.priority === "number" ? raw.priority : (idx + 1) * 10,
    });
    if (normalized) merged.push(normalized);
  }

  merged.sort((a, b) => a.priority - b.priority);

  const routingMode: AiRoutingMode = input.routingMode === "auto" ? "auto" : "manual";

  const { error } = await supabase
    .from("ai_provider_settings")
    .update({
      ai_routing_mode: routingMode,
      ai_providers_json: merged as unknown as Json,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);

  if (error) {
    return { ok: false, error: error.message };
  }

  invalidateAiProvidersCache();
  const saved = await getAiProvidersConfig(supabase, { sanitizeForClient: true, skipCache: true });
  return { ok: true, config: saved };
}
