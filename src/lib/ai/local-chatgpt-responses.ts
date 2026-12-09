import "server-only";
import { createHash } from "node:crypto";
import { createParser } from "eventsource-parser";
import { z } from "zod";
import { localChatGptAccessToken, LocalChatGptError, responsesResource } from "./local-chatgpt-auth";
import type { UnifiedChatCompletion, UnifiedMessage, UnifiedTool } from "./external-providers";

const toolNamespace = "workspace";
const modelCatalog = z.object({ models: z.array(z.object({
  slug: z.string().min(1),
  visibility: z.string(),
})) });
const catalogCache = new Map<string, { tokenHash: string; model: string; expiresAt: number }>();

async function describeError(response: Response): Promise<LocalChatGptError> {
  const body = await response.json().catch(() => null);
  if (body?.error?.code === "subscription_sharing_user_not_eligible") {
    return new LocalChatGptError("This ChatGPT account or workspace isn't eligible for plan usage here.", 403);
  }
  if (response.status === 401) return new LocalChatGptError("ChatGPT authorization expired. Reconnect in Profile.", 409);
  if (response.status === 403) return new LocalChatGptError("ChatGPT plan access was denied. Check your connected account in Profile.", 403);
  if (response.status === 429) return new LocalChatGptError("Your ChatGPT plan usage limit was reached. Check your usage in ChatGPT settings.", 429);
  return new LocalChatGptError("ChatGPT could not finish the request. Try again or shorten the message.", 502);
}

async function chooseModel(userId: string, token: string, signal: AbortSignal) {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const cached = catalogCache.get(userId);
  if (cached?.tokenHash === tokenHash && cached.expiresAt > Date.now()) return cached.model;
  const response = await fetch(`${responsesResource}/models`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok) throw await describeError(response);
  const catalog = modelCatalog.parse(await response.json());
  const available = catalog.models.filter((model) => model.visibility === "list");
  const selected = available.find((model) => model.slug === "gpt-6.2-sol") ?? available[0];
  if (!selected) throw new LocalChatGptError("Your ChatGPT account returned no available models. Check the connected plan in Profile.", 403);
  catalogCache.set(userId, { tokenHash, model: selected.slug, expiresAt: Date.now() + 300_000 });
  return selected.slug;
}

function responsesInput(messages: UnifiedMessage[]) {
  const input: Record<string, unknown>[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.tool_call_id, output: message.content });
      continue;
    }
    if (message.content || message.images?.length) {
      const content = message.images?.length && message.role === "user"
        ? [
            { type: "input_text", text: message.content || "See the attached image." },
            ...message.images.map((image) => ({ type: "input_image", image_url: image.dataUrl, detail: "auto" })),
          ]
        : message.content;
      input.push({ role: message.role, content });
    }
    for (const call of message.tool_calls ?? []) {
      input.push({
        type: "function_call", call_id: call.id, name: call.function.name,
        arguments: call.function.arguments, namespace: toolNamespace,
      });
    }
  }
  return input;
}

const toolCallSchema = z.object({
  type: z.literal("function_call"),
  call_id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.string(),
  namespace: z.string().optional(),
});

export async function readLocalChatGptResponse(
  response: Response,
  allowedNames: ReadonlySet<string>,
  onContentDelta?: (delta: string) => void,
): Promise<UnifiedChatCompletion> {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    throw new LocalChatGptError("ChatGPT did not return a response stream. Try again.", 502);
  }
  let text = "";
  let complete = false;
  const calls: NonNullable<UnifiedChatCompletion["choices"][number]["message"]["tool_calls"]> = [];
  const parser = createParser({
    maxBufferSize: 1_000_000,
    onEvent({ data }) {
      const event = JSON.parse(data);
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
        text += event.delta;
        if (text.length > 80_000) throw new LocalChatGptError("The ChatGPT response was too long. Ask for a shorter answer.", 502);
        onContentDelta?.(event.delta);
      }
      if (["response.failed", "response.incomplete", "error"].includes(event.type)) {
        throw new LocalChatGptError("ChatGPT could not finish the reply. Try a shorter prompt.", 502);
      }
      if (event.type !== "response.completed") return;
      for (const item of event.response?.output ?? []) {
        if (item?.type !== "function_call") continue;
        const call = toolCallSchema.parse(item);
        if (!allowedNames.has(call.name) || (call.namespace && call.namespace !== toolNamespace)) {
          throw new LocalChatGptError("ChatGPT requested an unavailable workspace action. Try rephrasing the request.", 502);
        }
        calls.push({
          id: call.call_id, type: "function",
          function: { name: call.name, arguments: call.arguments },
        });
      }
      complete = true;
    },
    onError() { throw new LocalChatGptError("ChatGPT returned an unreadable reply. Try again.", 502); },
  });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    while (!complete) {
      const chunk = await reader.read();
      if (chunk.done) break;
      parser.feed(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!complete || (!text.trim() && !calls.length)) {
    throw new LocalChatGptError("ChatGPT's reply ended early. Try sending the message again.", 502);
  }
  return { choices: [{ message: { role: "assistant", content: text.trim(), tool_calls: calls } }] };
}

export async function runLocalChatGpt(opts: {
  userId: string;
  messages: UnifiedMessage[];
  tools?: UnifiedTool[];
  toolChoice?: "auto" | "required" | "none";
  onContentDelta?: (delta: string) => void;
  signal?: AbortSignal;
}) {
  const limit = AbortSignal.timeout(120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, limit]) : limit;
  try {
    const token = await localChatGptAccessToken(opts.userId);
    const model = await chooseModel(opts.userId, token, signal);
    const tools = opts.tools ?? [];
    const response = await fetch(`${responsesResource}/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      redirect: "error", cache: "no-store", signal,
      body: JSON.stringify({
        model, stream: true, store: false,
        instructions: opts.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n"),
        input: responsesInput(opts.messages),
        ...(tools.length ? {
          tools: [{
            type: "namespace", name: toolNamespace, description: "Read and edit the AccomplishAI reporting workspace.",
            tools: tools.map((tool) => ({ type: "function", ...tool.function, strict: false })),
          }],
          tool_choice: opts.toolChoice ?? "auto",
        } : {}),
      }),
    });
    if (!response.ok) throw await describeError(response);
    const completion = await readLocalChatGptResponse(response, new Set(tools.map((tool) => tool.function.name)), opts.onContentDelta);
    return { completion, model: `chatgpt/${model}` };
  } catch (error) {
    if (error instanceof LocalChatGptError || opts.signal?.aborted) throw error;
    if (limit.aborted) throw new LocalChatGptError("ChatGPT is taking too long. Try the message again.", 504);
    throw new LocalChatGptError("Could not reach ChatGPT. Check your connection and try again.", 502);
  }
}
