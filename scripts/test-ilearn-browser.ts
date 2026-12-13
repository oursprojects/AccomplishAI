import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { normalizeBrowserData } from "../src/lib/ilearn-browser-data";
import { SCHOOL } from "../src/lib/ilearn-hub";

const snapshot = {
  courses: [
    { id: 407, fullname: "OJT", other: "private" },
    { id: 408, fullname: "Professional Practice" },
  ],
  events: [
    {
      id: 12,
      name: "Week 6",
      timesort: 12345,
      courseid: 407,
      url: SCHOOL + "/mod/assign/view.php?id=42&private=1",
    },
    { id: 14, name: "Other record", timesort: 54321, courseid: 409 },
  ],
  notices: [
    {
      id: 1,
      subject: "Report due",
      contexturl: "https://elsewhere.invalid/",
      timecreated: 12345,
      smallmessage: "<b>Friday</b>",
    },
  ],
  partial: false,
};

test("Temporary results contain only the student's courses and approved link fields", () => {
  const result = normalizeBrowserData(snapshot);
  assert.equal(result.source, "browser");
  assert.equal(result.courses.length, 2);
  assert.equal(result.news[0].summary, "Friday");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].url, SCHOOL + "/mod/assign/view.php?id=42");
  assert.doesNotMatch(JSON.stringify(result), /private|elsewhere|other record/i);
  const limited = normalizeBrowserData({ ...snapshot, notices: null, events: null });
  assert.equal(limited.warnings.length, 2);
  assert.equal(limited.courses.length, 2);
  assert.throws(() => normalizeBrowserData({ ...snapshot, courses: null }));
});

test("Browser import gates ownership, enforces free budget, and releases disposable sessions", async () => {
  const bundle = await build({
    entryPoints: ["src/app/api/ilearn/browser/route.ts"],
    bundle: true,
    platform: "node",
    packages: "external",
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "fake-host",
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(playwright-core|@browserbasehq\/sdk|@\/lib\/supabase\/server|@\/lib\/admin|\.\/ilearn-cloud|next\/server)$/,
            },
            (a) => ({ path: a.path, namespace: "test" }),
          );
          b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: [
              "export const getUser=async()=>({user:{}}),isAdminUser=()=>state.owner",
              "export const NextResponse=Response, readCloud=async()=>undefined",
              "export default class FakeProvider { constructor(){ return state.provider } }",
              "export const chromium={connectOverCDP: async()=>state.browser}",
            ].join(";"),
          }));
        },
      },
    ],
  });
  let minutes = 0,
    created = 0,
    released = 0,
    closed = 0;
  let view = "https://www.browserbase.com/live/temporary";
  const session = {
    id: "fixture",
    projectId: "project",
    keepAlive: false,
    connectUrl: "wss://connect.browserbase.com/fixture",
    expiresAt: new Date(Date.now() + 180000).toISOString(),
  };
  const page = {
    goto: async (url: string) => assert.equal(url, SCHOOL + "/my/courses.php"),
    url: () => SCHOOL + "/my/courses.php",
    locator: () => ({ first: () => ({ isVisible: async () => true }) }),
    evaluate: async () => snapshot,
  };
  const state = {
    owner: false,
    provider: {
      projects: { usage: async () => ({ browserMinutes: minutes }) },
      sessions: {
        list: async () => [],
        create: async (options: {
          api_timeout: number;
          keepAlive: boolean;
          proxies: boolean;
          browserSettings: Record<string, unknown>;
        }) => {
          assert.equal(options.api_timeout, 180);
          assert.equal(options.keepAlive, false);
          assert.equal(options.proxies, false);
          assert.equal(options.browserSettings.recordSession, false);
          assert.equal(options.browserSettings.logSession, false);
          assert.equal(options.browserSettings.solveCaptchas, false);
          assert.equal(options.browserSettings.context, undefined);
          created++;
          return session;
        },
        debug: async () => ({ debuggerUrl: view }),
        update: async () => {
          released++;
        },
      },
    },
    browser: {
      isConnected: () => true,
      close: async () => {
        closed++;
      },
      contexts: () => [{ pages: () => [page] }],
    },
  };
  const env = {
    BROWSERBASE_PROJECT_ID: "project",
    BROWSERBASE_API_KEY: "test-fixture-key",
    ILEARN_BROWSER_FREE_PROJECT: "false",
  };
  const mod = { exports: {} };
  new Function("module", "require", "process", "state", bundle.outputFiles[0].text)(
    mod,
    createRequire(import.meta.url),
    { env },
    state,
  );
  const { POST } = mod.exports as typeof import("../src/app/api/ilearn/browser/route");
  const invoke = (origin = "https://example.test") =>
    POST({
      nextUrl: { origin: "https://example.test" },
      signal: new AbortController().signal,
      body: null,
      headers: new Headers({ origin: origin, "x-ilearn-action": "temporary-read" }),
    } as Parameters<typeof POST>[0]);
  assert.equal((await invoke()).status, 403);
  state.owner = true;
  assert.equal((await invoke("https://other.invalid")).status, 403);
  assert.equal((await invoke()).status, 503);
  env.ILEARN_BROWSER_FREE_PROJECT = "true";
  minutes = 53;
  assert.match(await (await invoke()).text(), /allowance/);
  assert.equal(created, 0);
  minutes = 1;
  const payload = await (await invoke()).text();
  assert.match(payload, /"kind":"login"/);
  assert.match(payload, /"kind":"result"/);
  assert.doesNotMatch(payload, /connect.browserbase|test-fixture-key/);
  assert.equal(created, 1);
  assert.equal(released, 1);
  assert.equal(closed, 1);
  view = "https://browserbase.com.other.invalid/";
  const bad = await (await invoke()).text();
  assert.match(bad, /"kind":"error"/);
  assert.doesNotMatch(bad, /other.invalid/);
  assert.equal(released, 2);
  assert.equal(closed, 2);
  view = "https://www.browserbase.com/live/temporary";
  page.url = () => SCHOOL + "/login/index.php";
  const response = await invoke();
  const reader = response.body!.getReader();
  await reader.read();
  const handoff = await reader.read();
  assert.match(new TextDecoder().decode(handoff.value), /"kind":"login"/);
  await reader.cancel();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(released, 3);
  assert.ok(closed >= 3);
});
