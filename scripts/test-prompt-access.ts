import assert from "node:assert/strict";
import test from "node:test";
import {
  ADMIN_EMAIL,
  checkBurstRateLimit,
  getQuotaAndAiSettings,
  getUserQuotaStatus,
  loadAdminDashboardData,
  recordTextPrompt,
} from "../src/lib/admin";

function workspace({ paused = false, recent = 0, shared = 0, today = 500 } = {}) {
  const user = { user_id: "intern", email: "intern@example.test", custom_daily_limit: 0, custom_max_reports: 1, is_blocked: paused };
  const settings = { default_daily_prompt_limit: 1, default_max_reports: 4 };
  const logs: Array<{ user_id: string; kind: string; model: string; created_at: string }> = [];
  const db = {
    rpc: async () => ({ data: shared, error: null }),
    from(table: string) {
      return {
        data: table === "prompt_usage_logs" ? logs : [],
        select() { return this; },
        eq() { return this; },
        order: async () => ({ data: [user], error: null }),
        maybeSingle: async () => ({ data: table === "admin_settings" ? settings : user }),
        gte: (_: string, since: string) => ({
          count: since.endsWith("T16:00:00.000Z") ? today : recent,
        }),
        insert: async (row: Omit<typeof logs[number], "created_at">) => {
          assert.equal(table, "prompt_usage_logs");
          logs.push({ ...row, created_at: new Date().toISOString() });
          return { error: null };
        },
      };
    },
  };
  return db as unknown as Parameters<typeof getUserQuotaStatus>[0];
}

test("old daily defaults and zero member caps cannot block chat or drafting", async () => {
  const db = workspace();
  for (const email of ["intern@example.test", ADMIN_EMAIL]) {
    const { quota } = await getQuotaAndAiSettings(db, "intern", email);
    assert.equal(quota.allowed, true);
    assert.equal(quota.usedToday, 500);
    assert.equal((await getUserQuotaStatus(db, "intern", email)).allowed, true);
  }
});

test("pauses and saved report limits remain independent of daily prompts", async () => {
  const paused = await getUserQuotaStatus(workspace({ paused: true }), "intern", null, 0);
  assert.equal(paused.allowed, false);
  assert.equal(paused.canCreateReport, false);
  const full = await getUserQuotaStatus(workspace(), "intern", null, 1);
  assert.equal(full.allowed, true);
  assert.equal(full.canCreateReport, false);
});

test("the rolling per-user and workspace limits still block bursts", async () => {
  for (const admin of [false, true]) {
    const limit = admin ? 20 : 8;
    const below = await checkBurstRateLimit(workspace({ recent: limit - 1 }), "intern", admin);
    assert.equal(below.allowed, true);
    const atLimit = await checkBurstRateLimit(workspace({ recent: limit }), "intern", admin);
    assert.equal(atLimit.allowed, false);
    assert.equal(atLimit.reason, "user");
    const global = await checkBurstRateLimit(workspace({ shared: 32 }), "intern", admin, 32);
    assert.equal(global.reason, "global");
    assert.equal(global.allowed, false);
  }
});

test("chat and draft usage still appears in member, model and endpoint totals", async () => {
  const db = workspace();
  for (const kind of ["chat_global", "chat_report", "generate_report"] as const) {
    await recordTextPrompt(db, "intern", kind, "freeai:auto/coding:free");
  }
  const { members, usageMonitor } = await loadAdminDashboardData(db);
  assert.equal(members[0].usedToday, 3);
  assert.equal(members[0].usedTotal, 3);
  assert.equal(usageMonitor.requestsToday, 3);
  assert.equal(usageMonitor.byEndpoint.length, 3);
  assert.equal(usageMonitor.byModel[0].total, 3);
});
