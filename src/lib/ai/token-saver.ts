/**
 * Token Saver utilities shared across server AI endpoints and external provider routers:
 * - Strips empty string / null / empty array fields from serialized workspace snapshots (~45% fewer tokens)
 * - Compresses redundant blank lines and trailing spaces in chat turns
 * - Enforces tighter TPM ceilings on 16K-TPM Gemma 4 models while preserving system + latest user turns
 * - Skips heavy MCP tool schemas on pure non-workspace global chat turns
 */

export interface CompactableMessage {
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

export function isCompactGemmaModel(modelId: string): boolean {
  return /(?:^|[/:])gemma-/i.test(modelId);
}

export function isThinkingCapableModel(modelId: string): boolean {
  if (isCompactGemmaModel(modelId)) return false;
  return /(?:^|[/:])(?:gemini-(?:2\.5|3|4)|gpt-oss|qwen3|o[134](?:-|$)|deepseek-r)/i.test(modelId);
}

/**
 * Removes closed, orphaned-prefix, or truncated thinking/reasoning tags
 * (`<think>`, `<thought>`, `<reasoning>`, `<scratchpad>`, `<internal_thought>`).
 */
export function stripThinkingTags(text: string): string {
  return text
    .replace(/<(think|thought|reasoning|scratchpad|internal_thought)>[\s\S]*?<\/\1>/gi, "")
    .replace(/^[\s\S]*?<\/(?:think|thought|reasoning|scratchpad|internal_thought)>/gi, "")
    .replace(/<(?:think|thought|reasoning|scratchpad|internal_thought)>[\s\S]*$/gi, "")
    .trim();
}

export function modelSupportsTools(modelId: string): boolean {
  // Gemma instruct weights are weaker / rate-capped on multi-turn OpenAI tool-call loops compared to Gemini Flash/4
  return !isCompactGemmaModel(modelId);
}

export function compactTextWhitespace(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Recursively removes empty strings, null/undefined values, and empty objects/arrays
 * so serialized report/profile snapshots don't burn free TPM & RPD tokens on `""` fields.
 */
export function compactJsonValue(input: unknown): unknown {
  if (input === null || input === undefined) return undefined;
  if (typeof input === "string") {
    const trimmed = input.trim();
    return trimmed === "" ? undefined : trimmed;
  }
  if (Array.isArray(input)) {
    const mapped = input.map(compactJsonValue).filter((v) => v !== undefined);
    return mapped.length > 0 ? mapped : undefined;
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const compacted = compactJsonValue(v);
      if (compacted !== undefined) {
        out[k] = compacted;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return input;
}

export function compactJsonString(input: unknown, fallback = "{}"): string {
  const cleaned = compactJsonValue(input);
  return JSON.stringify(cleaned ?? (fallback === "[]" ? [] : {}));
}

/**
 * Determines whether a Global Assistant chat turn actually needs the 11 workspace MCP tools.
 * Pure coding, writing, study, math, or general Q&A runs with zero tool schema overhead (~1,800 tokens saved).
 */
export function needsWorkspaceTools(
  recentUserMessages: Array<{ role: string; content: string }>,
  currentPath: string,
): boolean {
  const tail = recentUserMessages
    .filter((m) => m.role === "user")
    .slice(-2)
    .map((m) => m.content)
    .join("\n")
    .toLowerCase();

  if (!tail.trim()) return false;

  if (
    /\b(?:reports?|ojt|weeks?|wk\s*\d+|hours?|accomplish|accomplishments?|holidays?|templates?|profile|verifier|supervisor|intern|monday|tuesday|wednesday|thursday|friday|november|december|january|february|march|april|may|june|july|august|september|october|log|add to|fill|update|clear|delete|create report|forecast|quota|dnx)\b/i.test(
      tail,
    )
  ) {
    return true;
  }

  // Only if actively inside a report workspace AND asking about fields/editing
  if (/^\/reports\//i.test(currentPath) && /\b(?:this|here|field|edit|fix|save|check|review|missing)\b/i.test(tail)) {
    return true;
  }

  return false;
}

/**
 * Applies token-saving trimming tailored to the target model's TPM ceiling:
 * - Standard (Gemini/Groq/OpenAI/Claude): max 10 non-system turns / ~11,000 chars
 * - Gemma 4 (16K TPM): max 6 non-system turns / ~5,600 chars
 */
export function applyTokenSaverToMessages<T extends CompactableMessage>(
  messages: T[],
  modelId: string,
  tokenSaverEnabled = true,
): T[] {
  const isGemma = isCompactGemmaModel(modelId);
  const maxChars = !tokenSaverEnabled ? 18_000 : isGemma ? 5_600 : 11_000;
  const maxHistoryTurns = !tokenSaverEnabled ? 20 : isGemma ? 6 : 10;

  const systemMsgs = messages
    .filter((m) => m.role === "system")
    .map((m) => ({
      ...m,
      content: tokenSaverEnabled ? compactTextWhitespace(m.content) : m.content,
    }));

  let nonSystem = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      ...m,
      content: tokenSaverEnabled && m.content ? compactTextWhitespace(m.content) : m.content,
    }));

  if (nonSystem.length > maxHistoryTurns) {
    nonSystem = nonSystem.slice(-maxHistoryTurns);
  }

  const msgLen = (m: CompactableMessage) =>
    (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0);

  let totalChars =
    systemMsgs.reduce((s, m) => s + msgLen(m), 0) +
    nonSystem.reduce((s, m) => s + msgLen(m), 0);

  while (totalChars > maxChars && nonSystem.length > 1) {
    const removed = nonSystem.shift();
    if (!removed) break;
    totalChars -= msgLen(removed);
  }

  return [...systemMsgs, ...nonSystem];
}
