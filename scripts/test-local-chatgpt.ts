import assert from "node:assert/strict";
import { test } from "node:test";
import { localChatGptOrigin } from "../src/lib/ai/local-chatgpt-auth";
import { readLocalChatGptResponse } from "../src/lib/ai/local-chatgpt-responses";

test("ChatGPT plan routing accepts only enabled loopback requests and same-origin writes", (context) => {
  const original = process.env.ACCOMPLISH_LOCAL_CHATGPT;
  const vercel = process.env.VERCEL;
  context.after(() => {
    if (original === undefined) delete process.env.ACCOMPLISH_LOCAL_CHATGPT;
    else process.env.ACCOMPLISH_LOCAL_CHATGPT = original;
    if (vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = vercel;
  });
  delete process.env.VERCEL;
  process.env.ACCOMPLISH_LOCAL_CHATGPT = "1";
  const request = (host: string, origin?: string, forwarded?: string) =>
    new Request(`http://${host}/api/chatgpt-local`, {
      method: origin ? "POST" : "GET",
      headers: { host, ...(origin ? { origin } : {}), ...(forwarded ? { "x-forwarded-host": forwarded } : {}) },
    });
  assert.equal(localChatGptOrigin(request("localhost:3000")), "http://localhost:3000");
  assert.equal(localChatGptOrigin(request("localhost:3000", "http://localhost:3000")), "http://localhost:3000");
  assert.equal(localChatGptOrigin(request("localhost.example.com")), null);
  assert.equal(localChatGptOrigin(request("localhost:3000", "https://other.example")), null);
  assert.equal(localChatGptOrigin(request("localhost:3000", undefined, "public.example")), null);
  process.env.VERCEL = "1";
  assert.equal(localChatGptOrigin(request("localhost:3000")), null);
});

const stream = (...events: object[]) => new Response(
  events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join(""),
  { headers: { "Content-Type": "text/event-stream" } },
);
const completion = (output: object[] = []) => ({ type: "response.completed", response: { output } });

test("ChatGPT streams text and returns authorized report edits", async () => {
  const deltas: string[] = [];
  const response = stream(
    { type: "response.output_text.delta", delta: "Updated Monday." },
    completion([{
      type: "function_call", namespace: "workspace", name: "set_report_fields",
      call_id: "call_123", arguments: '{"mon_accomplishments":"Filed invoices."}',
    }]),
  );
  const result = await readLocalChatGptResponse(response, new Set(["set_report_fields"]), (delta) => deltas.push(delta));
  assert.deepEqual(deltas, ["Updated Monday."]);
  assert.equal(result.choices[0].message.tool_calls?.[0].function.name, "set_report_fields");
});

test("partial streams and unavailable workspace actions cannot apply changes", async () => {
  await assert.rejects(readLocalChatGptResponse(stream({ type: "response.output_text.delta", delta: "Partial" }), new Set()), /ended early/);
  const unauthorized = completion([{
    type: "function_call", namespace: "workspace", name: "unexpected", call_id: "call_1", arguments: "{}",
  }]);
  await assert.rejects(readLocalChatGptResponse(stream(unauthorized), new Set(["set_report_fields"])), /unavailable workspace action/);
});
