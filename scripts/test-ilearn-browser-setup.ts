import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";

test("Only the owner can connect and remove a confirmed Free browser project", async () => {
  const bundle = await build({
    entryPoints: ["src/app/api/ilearn/browser/setup/route.ts"],
    bundle: true,
    platform: "node",
    packages: "external",
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "browser-setup-fixture",
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(@browserbasehq\/sdk|@\/lib\/supabase\/server|@\/lib\/admin|next\/server|@\/lib\/ilearn-cloud|\.\/ilearn-cloud|@\/lib\/ilearn-service)$/,
            },
            (a) => ({ path: a.path, namespace: "fixture" }),
          );
          b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: [
              "export const getUser=async()=>({user:{clerkId:'owner'}}),isAdminUser=()=>state.owner,NextResponse=Response,readCloud=async()=>undefined;",
              "export class IlearnError extends Error {}",
              "export const storeCloud=async(uid,changes)=>state.writes.push({uid,changes});",
              "export default class Fake {constructor(){state.calls++;return state.provider}}",
            ].join("\n"),
          }));
        },
      },
    ],
  });
  const id = "7ac91ff8-b4e4-48e4-9d1f-5887a713ac91";
  const input = { action: "connect", apiKey: "fixture-secret-key-123456", projectId: "", freeProject: true };
  let minutes = 8;
  let projects = [{ id }, { id }];
  const state = {
    owner: false,
    calls: 0,
    writes: [] as unknown[],
    provider: {
      projects: {
        list: async () => projects,
        usage: async (project: string) => {
          assert.equal(project, id);
          if (minutes < 0) throw new Error(input.apiKey);
          return { browserMinutes: minutes };
        },
      },
    },
  };
  const mod = { exports: {} as { POST: (request: unknown) => Promise<Response> } };
  new Function("module", "require", "process", "state", bundle.outputFiles[0].text)(
    mod,
    createRequire(import.meta.url),
    { env: {} },
    state,
  );
  const send = async (body: unknown, origin = "https://app.example") =>
    mod.exports.POST({
      nextUrl: new URL("https://app.example/api/ilearn/browser/setup"),
      headers: new Headers({ "content-type": "application/json", origin }),
      json: async () => body,
      signal: new AbortController().signal,
    });
  assert.equal((await send(input)).status, 403);
  assert.equal((await send({ action: "remove" })).status, 403);
  state.owner = true;
  assert.equal((await send(input, "https://other.example")).status, 403);
  assert.equal((await send({ ...input, freeProject: false })).status, 400);
  assert.equal(state.calls, 0);
  assert.equal((await send(input)).status, 400);
  projects = [{ id }];
  minutes = 53;
  assert.equal((await send(input)).status, 400);
  minutes = NaN;
  assert.equal((await send(input)).status, 400);
  minutes = -1;
  const failure = await send(input);
  assert.equal(failure.status, 502);
  assert.ok(!(await failure.text()).includes(input.apiKey));
  assert.equal(state.writes.length, 0);
  minutes = 52;
  const connected = await send(input);
  assert.match(connected.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await connected.json(), { connected: true, minutes: 52 });
  assert.deepEqual(state.writes, [
    { uid: "owner", changes: { ilearnBrowserProject: { apiKey: input.apiKey, projectId: id } } },
  ]);
  assert.deepEqual(await (await send({ action: "remove" })).json(), { removed: true });
  assert.deepEqual(state.writes[1], { uid: "owner", changes: { ilearnBrowserProject: null } });
});
