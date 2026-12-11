import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { consumeChatSseStream } from "@/lib/ai/chat-stream";
import { runWithGroqLoadBalancer } from "@/lib/ai/rate-limiter";
import type { Database } from "@/lib/supabase/database.types";
import { listSavedReports } from "@/lib/supabase/report-list";

test("loads older reports in additional pages and scopes every query to the owner", async () => {
  const rows = Array.from({ length: 132 }, (_, index) => ({
    id: String(index + 1).padStart(3, "0"),
    title: `Week ${index + 1}`,
    raw_notes: "",
    structured_data: {},
    created_at: new Date(Date.UTC(2024, 0, 1 + index)).toISOString(),
    updated_at: "",
  }));
  let requests = 0;
  const supabase = createClient<Database>("http://localhost:54321", "test", {
    global: {
      fetch: async (url) => {
        requests++;
        const query = new URL(String(url)).searchParams;
        assert.equal(query.get("user_id"), "eq.intern-1");
        assert.equal(query.get("order"), "id.asc");
        const after = query.get("id")?.slice(3) ?? "";
        return Response.json(rows.filter((row) => row.id > after).slice(0, Number(query.get("limit"))));
      },
    },
  });
  const reports = await listSavedReports(supabase, "intern-1");
  assert.equal(requests, 2);
  assert.equal(reports.length, 132);
  assert.equal(reports[0].title, "Week 132");
  assert.equal(reports.at(-1)?.title, "Week 1");
});

test("chat stays readable when CRLF event boundaries span network chunks", async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"type":"content","delta":"Draft ready"}\r\n\r'));
      controller.enqueue(encoder.encode('\ndata: {"type":"done","payload":{"reply":"Draft ready"}}\r\n\r\n'));
      controller.close();
    },
  });
  const chunks: string[] = [];
  const reply = await consumeChatSseStream<{ reply: string }>(new Response(stream), {
    onContent: (delta) => chunks.push(delta),
  });
  assert.deepEqual(chunks, ["Draft ready"]);
  assert.deepEqual(reply, { reply: "Draft ready" });
  assert.equal(stream.locked, false);
});

test("empty model output with a gateway status falls back to the next model", async () => {
  const seen: string[] = [];
  const result = await runWithGroqLoadBalancer({
    models: ["empty-primary", "working-fallback"],
    preferredModel: "empty-primary",
    async execute(model) {
      seen.push(model);
      if (model === "empty-primary") throw Object.assign(new Error("Empty reply"), { status: 502 });
      return "A finished reply";
    },
  });
  assert.deepEqual(seen, ["empty-primary", "working-fallback"]);
  assert.deepEqual(result, { model: "working-fallback", result: "A finished reply" });
});
