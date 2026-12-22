import assert from "node:assert/strict";
import test, { beforeEach, afterEach } from "node:test";
import {
  getActiveExternalProvidersPlan,
  pingAiProvider,
  serverFreeAiProvider,
  streamExternalProvider,
} from "../src/lib/ai/external-providers";
import { startChatActivity, freeAiChatWithToolsStream, freeAiReportDraft, freeAiErrorResponse } from "../src/lib/ai/chat-tools";
import { mapCandidatesWithAI } from "../src/lib/ai/field-mapper";
import { stripProviderSecrets, validateProviderInput } from "../src/lib/ai-providers-shared";

const originalEnv = process.env;
const originalFetch = globalThis.fetch;
const messages = [{ role: "user" as const, content: "Summarize Monday" }];
const model = "auto/coding:free";
const endpoint = "https://www.freeai.com/api/v1/chat/completions";

beforeEach(() => {
  process.env = { ...originalEnv, FREEAI_API_KEY: "  fake-token  " };
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch = async () => { throw new Error("Unexpected network call"); };
});

afterEach(() => {
  process.env = originalEnv;
  globalThis.fetch = originalFetch;
});

function stream(...events: unknown[]) {
  const body = events.map((event) => "data: " + (event === "[DONE]" ? event : JSON.stringify(event)));
  return new Response(": heartbeat\n\n" + body.join("\n\n") + "\n\n", {
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("FreeAI works without saved connections and is absent when its token is blank", async () => {
  const { orderedProviders } = await getActiveExternalProvidersPlan();
  assert.equal(orderedProviders.length, 1);
  const provider = orderedProviders[0];
  assert.equal(provider.kind, "freeai");
  assert.ok(provider.priority < 50);
  assert.equal(validateProviderInput(provider, true), null);
  assert.ok(validateProviderInput({ ...provider, endpointUrl: "https://example.org" }, true));
  assert.equal(stripProviderSecrets(provider).apiKey, undefined);
  process.env.FREEAI_API_KEY = "  ";
  assert.deepEqual((await getActiveExternalProvidersPlan()).orderedProviders, []);
});

test("report drafts use the specified FreeAI model, endpoint, JSON mode and usage", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), endpoint);
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fake-token");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, model);
    assert.equal(body.response_format.type, "json_object");
    assert.ok(body.max_tokens > 2048, "reserve tokens for FreeAI reasoning before the report");
    assert.deepEqual(body.messages, [{ role: "system", content: "Return JSON" }, ...messages]);
    return Response.json({
      choices: [{ message: { content: '{"hours_this_week":"8"}' } }],
      usage: { total_tokens: 32 },
    });
  };
  const result = await freeAiReportDraft({ system: "Return JSON", user: messages[0].content, maxTokens: 2048, temperature: 0.2 });
  assert.deepEqual(result.data, { hours_this_week: "8" });
  assert.equal(result.model, "freeai:" + model);
  assert.equal(result.usage?.total_tokens, 32);
});

test("template mapping uses FreeAI without Groq credentials", async () => {
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"fields":[]}' } }] });
  assert.equal((await mapCandidatesWithAI([])).aiUsed, true);
});

const draftInput = { system: "Return JSON", user: "Monday: filed reports", temperature: 0.2, maxTokens: 2048 };

test("missing FreeAI credentials stop chat and drafting even if Groq is configured", async () => {
  delete process.env.FREEAI_API_KEY;
  process.env.GROQ_API_KEY = "unused-groq-key";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("Unexpected fallback");
  };
  await assert.rejects(freeAiChatWithToolsStream({ messages }), /FreeAI is not configured/);
  await assert.rejects(freeAiReportDraft(draftInput), /FreeAI is not configured/);
  assert.equal(calls, 0);
});

test("FreeAI errors never send a second request to Groq or another provider", async () => {
  process.env.GROQ_API_KEY = "unused-groq-key";
  const urls: string[] = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return new Response("rejected fake-token", { status: 401 });
  };
  const rejected = (err: unknown) => {
    const { status, message } = freeAiErrorResponse(err);
    assert.equal(status, 502);
    assert.match(message, /FreeAI/);
    assert.doesNotMatch(message, /fake-token/);
    return true;
  };
  await assert.rejects(freeAiChatWithToolsStream({ messages }), rejected);
  await assert.rejects(freeAiReportDraft(draftInput), rejected);
  assert.deepEqual(urls, [endpoint, endpoint]);
});

test("an interrupted chat clears the partial answer without switching providers", async () => {
  process.env.GROQ_API_KEY = "unused-groq-key";
  let resets = 0;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return stream({ choices: [{ delta: { content: "partial" } }] }, { error: { message: "busy" } });
  };
  await assert.rejects(freeAiChatWithToolsStream({ messages, onResetDraft: () => resets++ }), /interrupted/);
  assert.equal(resets, 1);
  assert.equal(calls, 1);
});

test("streamed tool calls and follow-up replies keep the same FreeAI connection", async () => {
  const tools = [{ type: "function" as const, function: { name: "get_week", parameters: { type: "object" } } }];
  let requests = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), endpoint);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "auto/chat:free");
    assert.equal(body.stream, true);
    assert.ok(body.max_tokens > 1800, "reserve tokens for reasoning during streamed chat");
    assert.equal(body.tools[0].function.name, "get_week");
    if (++requests === 1) {
      const tool = { index: 0, id: "call_1", function: { name: "get_week", arguments: "{" } };
      const rest = { index: 0, function: { arguments: "}" } };
      return stream(
        { choices: [{ delta: { tool_calls: [tool] } }] },
        { choices: [{ delta: { tool_calls: [rest] } }] },
        "[DONE]",
      );
    }
    assert.equal(body.messages.at(-1).tool_call_id, "call_1");
    return stream({ choices: [{ delta: { content: "8 hours" } }] }, { usage: { total_tokens: 20 } }, "[DONE]");
  };
  const first = await freeAiChatWithToolsStream({ messages, tools });
  const assistant = first.completion.choices[0].message;
  assert.equal(first.model, "freeai:auto/chat:free");
  assert.deepEqual(assistant.tool_calls?.[0], {
    id: "call_1", type: "function", function: { name: "get_week", arguments: "{}" },
  });
  const chunks: string[] = [];
  const second = await freeAiChatWithToolsStream({
    messages: [
      ...messages,
      { role: "assistant", content: assistant.content ?? "", tool_calls: assistant.tool_calls },
      { role: "tool", tool_call_id: "call_1", content: "8" },
    ],
    tools,
    onContentDelta: (delta) => chunks.push(delta),
  });
  assert.equal(second.model, first.model);
  assert.equal(chunks.join(""), "8 hours");
  assert.equal(second.completion.usage?.total_tokens, 20);
  assert.equal(requests, 2);
});

test("Fast and Think use distinct routes and keep reasoning out of visible replies", async () => {
  for (const reasoningMode of ["fast", "think"] as const) {
    const expected = reasoningMode === "think" ? "auto/reasoning:free" : "auto/chat:free";
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), endpoint);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, expected);
      assert.equal(body.reasoning_effort, reasoningMode === "think" ? "medium" : undefined);
      return stream(
        { choices: [{ delta: { reasoning_content: "private" } }] },
        { choices: [{ delta: { content: "<thi" } }] },
        { choices: [{ delta: { content: "nk>hidden</think>**8 hours**" } }] },
        "[DONE]",
      );
    };
    const chunks: string[] = [];
    const result = await freeAiChatWithToolsStream({ messages, reasoningMode, onContentDelta: d => chunks.push(d) });
    assert.equal(result.model, "freeai:" + expected);
    assert.equal(chunks.join(""), "**8 hours**");
    assert.equal(result.completion.choices[0].message.content, "**8 hours**");
  }
});

test("progress uses an independent small FreeAI request and rejects markup and cancelled captions", async () => {
  const labels: string[] = [];
  const seen: Record<string, unknown>[] = [];
  for (const caption of ["Plotting weekly hours", "**Internal notes**", "Late update"]) {
    globalThis.fetch = async (_url, init) => {
      seen.push(JSON.parse(String(init?.body)));
      return Response.json({ choices: [{ message: { content: caption } }] });
    };
    const stop = startChatActivity("Graph hours", new AbortController().signal, label => labels.push(label));
    if (caption === "Late update") stop();
    await new Promise(resolve => setImmediate(resolve));
    stop();
  }
  assert.equal(seen.length, 2);
  assert.equal(seen[0].max_tokens, 48);
  assert.deepEqual(seen[0].reasoning, { enabled: false });
  assert.deepEqual(labels, ["Plotting weekly hours…"]);
});

test("FreeAI errors and incomplete streams cannot succeed with partial text", async () => {
  const provider = serverFreeAiProvider()!;
  const partial = { choices: [{ delta: { content: "Draft" } }] };
  for (const response of [
    stream(partial),
    stream(partial, { error: { message: "busy" } }, "[DONE]"),
    stream(partial, { choices: [{ finish_reason: "length", delta: {} }] }, "[DONE]"),
  ]) {
    globalThis.fetch = async () => response;
    await assert.rejects(streamExternalProvider({ provider, model, messages, temperature: 0, maxTokens: 50 }),
      /disconnected|interrupted|output limit/);
  }
});

test("connection tests reject empty replies and never display raw FreeAI error payloads", async () => {
  const provider = serverFreeAiProvider()!;
  globalThis.fetch = async () => new Response("rejected fake-token", { status: 401 });
  const result = await pingAiProvider(provider);
  assert.equal(result.ok, false);
  assert.match(result.error, /401/);
  assert.doesNotMatch(result.error, /fake-token/);
  globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: "length", message: { content: "part" } }] });
  assert.equal((await pingAiProvider(provider)).ok, false);
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: "" } }] });
  assert.equal((await pingAiProvider(provider)).ok, false);
});
