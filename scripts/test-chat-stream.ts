import assert from "node:assert/strict";
import test from "node:test";
import { consumeChatSseStream } from "../src/lib/ai/chat-stream";

test("public activity, reset, and final text arrive in order without exposing legacy traces", async () => {
  const events = [
    { type: "activity", label: "Drawing a timeline…" },
    { type: "thinking", delta: "private" },
    { type: "content", delta: "discard" },
    { type: "reset", content: "" },
    { type: "content", delta: "Mon" },
    { type: "content", delta: "day" },
    { type: "done", payload: { reply: "Monday" } },
  ];
  const bytes = new TextEncoder().encode(events.map(e => "data: " + JSON.stringify(e) + "\n\n").join(""));
  const stream = new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.slice(i, i + 5));
      c.close();
    },
  });
  const log: string[] = [];
  const result = await consumeChatSseStream(new Response(stream), {
    onActivity: label => log.push(label),
    onContent: text => log.push(text),
    onReset: () => log.push("reset"),
    onDone: () => log.push("done"),
  });
  assert.deepEqual(log, ["Drawing a timeline…", "reset", "Monday", "done"]);
  assert.deepEqual(result, { reply: "Monday" });
});
