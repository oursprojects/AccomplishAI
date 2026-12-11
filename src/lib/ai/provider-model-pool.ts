import "server-only";
import type { AiProviderConnection } from "@/lib/ai-providers-shared";
import { modelSupportsTools } from "./token-saver";

const providerCursors = new Map<string, number>();
const modelCooldowns = new Map<string, number>();

export function markExternalModelCooldown(providerId: string, model: string, durationMs = 25_000) {
  modelCooldowns.set(`${providerId}:${model}`, Date.now() + durationMs);
}

export function buildProviderModelCandidates(
  provider: AiProviderConnection,
  requiresTools = false,
  preferredHealthyModel?: string,
): string[] {
  const unique = [...new Set([provider.defaultModel, ...(provider.fallbackModels ?? [])].map((model) => model.trim()).filter(Boolean))];
  const toolModels = requiresTools ? unique.filter(modelSupportsTools) : unique;
  const pool = toolModels.length ? toolModels : unique;
  const now = Date.now();
  const healthy = pool.filter((model) => (modelCooldowns.get(`${provider.id}:${model}`) ?? 0) <= now);

  if (preferredHealthyModel && healthy.includes(preferredHealthyModel)) {
    return [preferredHealthyModel, ...healthy.filter((model) => model !== preferredHealthyModel)];
  }
  if (healthy.length > 1 && provider.autoChooseModel) {
    const cursor = providerCursors.get(provider.id) ?? 0;
    const start = cursor % healthy.length;
    providerCursors.set(provider.id, cursor + 1);
    return [...healthy.slice(start), ...healthy.slice(0, start)];
  }
  return healthy;
}
