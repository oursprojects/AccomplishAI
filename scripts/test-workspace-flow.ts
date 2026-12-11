import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { consumeChatSseStream } from "@/lib/ai/chat-stream";
import { runWithGroqLoadBalancer } from "@/lib/ai/rate-limiter";
import type { Database } from "@/lib/supabase/database.types";
import { listSavedReports } from "@/lib/supabase/report-list";
import { lookupReportSource } from "@/lib/report-sources";
import { createAccomplishMcpServer } from "@/lib/mcp/accomplish-mcp-server";
import { ADMIN_EMAIL } from "@/lib/admin";
import { accomplishmentHoursChart, requestedAccomplishmentChart } from "@/lib/ai/accomplishment-chart";
import { buildProviderModelCandidates, markExternalModelCooldown } from "@/lib/ai/provider-model-pool";
import { AI_PROVIDER_PRESETS, type AiProviderConnection } from "@/lib/ai-providers-shared";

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

test("MCP lists workspace tools only for the verified administrator", async () => {
  const supabase = createClient<Database>("http://localhost:54321", "test");
  for (const [email, confirmed, isAdmin] of [
    ["intern@example.com", true, false], [ADMIN_EMAIL, false, false], [ADMIN_EMAIL, true, true],
  ] as const) {
    const server = createAccomplishMcpServer({ supabase, user: { id: "example", email,
      email_confirmed_at: confirmed ? "2026-12-11T08:00:00Z" : null } });
    const client = new Client({ name: "scope-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      assert.equal(tools.some(({ name }) => name === "get_weekly_hours_chart"), true);
      assert.equal(tools.filter(({ name }) => name.startsWith("admin_")).length, isAdmin ? 3 : 0);
    } finally {
      await client.close();
      await server.close();
    }
  }
});

test("saved weekly chart orders recorded time and excludes blank entries", () => {
  assert.equal(requestedAccomplishmentChart("Graph my logged OJT hours as a line"), "line");
  assert.equal(requestedAccomplishmentChart("Graph hours for all interns"), null);
  assert.equal(requestedAccomplishmentChart("Chart my hours this week"), null);
  const report = (title: string, created_at: string, hours_this_week: string) => ({
    title, created_at, structured_data: { hours_this_week },
  });
  assert.deepEqual(accomplishmentHoursChart([
    report("Week 3", "2026-12-01", "0"), report("Week 2", "2026-11-24", ""), report("Week 1", "2026-11-17", "32.5 hours"),
  ], "line")?.data, [{ label: "Week 1", value: 32.5 }, { label: "Week 3", value: 0 }]);
});

test("provider routing continues on a healthy model and skips a cooled-down model", () => {
  const provider = { id: "test-routing", defaultModel: "primary", fallbackModels: ["other", "working"], autoChooseModel: true } as AiProviderConnection;
  assert.equal(AI_PROVIDER_PRESETS.openrouter.defaultModel, "openrouter/free");
  assert.equal(buildProviderModelCandidates(provider, false, "working")[0], "working");
  markExternalModelCooldown(provider.id, "working");
  assert.deepEqual(buildProviderModelCandidates(provider, false, "working"), ["primary", "other"]);
});

test("report statistics stay within the report year and keep an attributable source", async ({ mock }) => {
  mock.method(globalThis, "fetch", async (input: URL) => {
    assert.equal(input.hostname, "api.worldbank.org");
    assert.equal(input.searchParams.get("date"), "1960:2022");
    assert.equal(input.searchParams.has("mrnev"), false);
    return Response.json([{}, [{ date: "2024", value: 81 }, { date: "2021", value: 67 }, { date: "2022", value: 75 }]]);
  });
  const result = await lookupReportSource({ kind: "statistics", indicator: "IT.NET.USER.ZS", year: 2022 });
  assert.equal(result.items[0].details, "Philippines · 2022 · 75%");
  assert.match(result.items[0].note, /World Bank Open Data/);
});

test("report weather uses only public location and completed dates and preserves zero rainfall", async ({ mock }) => {
  let requests = 0;
  mock.method(globalThis, "fetch", async (input: URL) => {
    requests++;
    if (input.hostname === "geocoding-api.open-meteo.com") {
      assert.equal(input.searchParams.get("name"), "Gonzaga");
      assert.equal(input.searchParams.get("countryCode"), "PH");
      return Response.json({ results: [{ name: "Gonzaga", admin2: "Cagayan", latitude: 18.26, longitude: 122, country_code: "PH" }] });
    }
    assert.equal(input.hostname, "archive-api.open-meteo.com");
    assert.equal(input.searchParams.get("timezone"), "Asia/Manila");
    return Response.json({ daily: { time: ["2024-11-18", "2024-11-19"], precipitation_sum: [0, null], temperature_2m_max: [30, null] } });
  });
  const result = await lookupReportSource({ kind: "weather", city: "Gonzaga", from: "2024-11-18", to: "2024-11-19" });
  assert.equal(result.items.length, 1);
  assert.match(result.items[0].note, /Modeled weather.*0 mm precipitation/);
  assert.equal((await lookupReportSource({ kind: "weather", city: "Gonzaga", from: "2099-11-18", to: "2099-11-19" })).items.length, 0);
  assert.equal(requests, 2);
});

test("GitHub evidence only uses the public API and filters repository activity by Manila dates", async ({ mock }) => {
  const fetch = mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.host, "api.github.com");
    assert.equal(url.pathname, "/repos/octocat/Hello-World/commits");
    assert.equal(url.searchParams.get("since"), "2026-12-06T16:00:00.000Z");
    const commit = (message: string, date: string, fill: string) => ({
      sha: fill.repeat(40), commit: { message, committer: { date } }, author: null,
    });
    return Response.json([
      commit("Made an in-range update", "2026-12-06T16:01:00Z", "a"),
      commit("Older update", "2026-12-06T15:59:00Z", "b"),
    ]);
  });
  await assert.rejects(lookupReportSource({ kind: "github", githubUrl: "https://github.com.example.org/octocat/Hello-World" }), /public github.com/);
  assert.equal(fetch.mock.callCount(), 0);
  const result = await lookupReportSource({ kind: "github", githubUrl: "https://github.com/octocat/Hello-World", from: "2026-12-07", to: "2026-12-11" });
  assert.equal(result.items.length, 1);
  assert.match(result.items[0].note, /GitHub commit aaaaaaa, 2026-12-07/);
});

test("earthquake citations include the local date, radius, and preliminary status", async ({ mock }) => {
  mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.host === "geocoding-api.open-meteo.com") {
      return Response.json({ results: [{ name: "Bogo", latitude: 11.05, longitude: 124, country_code: "PH" }] });
    }
    assert.equal(url.host, "earthquake.usgs.gov");
    assert.equal(url.searchParams.get("maxradiuskm"), "100");
    assert.equal(url.searchParams.get("starttime"), "2025-09-29T16:00:00.000Z");
    return Response.json({ features: [{ id: "example1", properties: { mag: 5.1, place: "Near Bogo", status: "automatic", time: Date.parse("2025-09-29T17:00:00Z") } }] });
  });
  const result = await lookupReportSource({ kind: "earthquakes", city: "Bogo", from: "2025-09-30", to: "2025-10-01" });
  assert.match(result.items[0].details, /2025-09-30 · Within 100 km of Bogo · Preliminary/);
  assert.match(result.items[0].note, /USGS earthquake record on 2025-09-30/);
});
