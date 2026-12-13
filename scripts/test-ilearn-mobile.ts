import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { SCHOOL } from "../src/lib/ilearn-hub";
import { beginMobileLogin } from "../src/lib/ilearn-mobile";

const config = {
  httpswwwroot: SCHOOL,
  enablemobilewebservice: 1,
  enablewebservices: 1,
  maintenanceenabled: 0,
  typeoflogin: 1,
  launchurl: SCHOOL + "/admin/tool/mobile/launch.php",
  identityproviders: [{ name: "Google account", url: SCHOOL + "/auth/oauth2/login.php?id=3&sesskey=ignored" }],
};

test("Mobile SSO accepts only the school launch and Google provider and uses a fresh passport", async ({
  mock,
}) => {
  let settings: unknown = config;
  mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, SCHOOL + "/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config");
    assert.equal(options.redirect, "error");
    return Response.json([{ data: settings }]);
  });
  const login = await beginMobileLogin();
  const url = new URL(login.destination);
  assert.equal(url.origin + url.pathname, config.launchurl);
  assert.equal(url.searchParams.get("urlscheme"), "web+accomplishilearn");
  assert.equal(url.searchParams.get("oauthsso"), "3");
  assert.equal(url.searchParams.has("sesskey"), false);
  assert.equal(
    login.proof,
    createHash("md5")
      .update(SCHOOL + url.searchParams.get("passport"))
      .digest("hex"),
  );
  assert.notEqual(login.proof, (await beginMobileLogin()).proof);
  for (const fields of [
    { enablemobilewebservice: 0 },
    { enablewebservices: 0 },
    { forcedurlscheme: "otherapp" },
    { maintenanceenabled: 1 },
    { launchurl: "https://wrong.example/" },
    { identityproviders: [] },
    { identityproviders: [{ name: "Google account", url: "https://other.example/auth/oauth2/login.php?id=1" }] },
  ]) {
    settings = { ...config, ...fields };
    await assert.rejects(beginMobileLogin());
  }
});

test("Moodle mobile handoff requires the initiating user, matching proof, review and explicit consent", async () => {
  const bundle = await build({
    entryPoints: ["src/app/api/ilearn/sso/route.ts"],
    bundle: true,
    platform: "node",
    packages: "external",
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "sso-fixtures",
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(next\/server|@\/lib\/supabase\/server|@\/lib\/ilearn-(?:cloud|feed|queue|mobile|service))$/,
            },
            (a) => ({ path: a.path, namespace: "mock" }),
          );
          b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents: [
              "export const getUser=async()=>({user:fx.user}),readCloud=async()=>fx.saved;",
              "export const storeCloud=async(uid,data)=>{fx.saved=data.ilearnSource};",
              "export const seal=async(uid,k,data)=>JSON.stringify({uid,k,data});",
              "export const unseal=async(uid,k,t)=>{const e=JSON.parse(t);return uid===e.uid&&k===e.k?e.data:null};",
              "export const beginMobileLogin=async()=>({destination:'test',proof:fx.proof});",
              "export class IlearnError extends Error{}",
              "export const ilearnAccount=async()=>({userid:21,fullname:'Test Student'});",
              "export const readHub=async()=>{if(fx.denied)throw Error('raw provider details')},cancelJobs=async()=>{};",
              "export class NextResponse{static json(body,opts){return {body,status:opts.status,cookies:{set:(name,t)=>{if(name==='ilearn-mobile-login')fx.ticket=t}}}}}",
            ].join("\n"),
          }));
        },
      },
    ],
  });
  const fx = {
    user: { clerkId: "a", id: "p" },
    proof: "1".repeat(32),
    ticket: "",
    saved: undefined as undefined | { student: number },
    denied: false,
  };
  const mod = { exports: {} as { POST: (r: unknown) => Promise<{ status: number; body: unknown }> } };
  new Function("module", "require", "fx", bundle.outputFiles[0].text)(mod, createRequire(import.meta.url), fx);
  const send = (body: unknown, origin = "https://app.example") =>
    mod.exports.POST({
      nextUrl: new URL("https://app.example/api/ilearn/sso"),
      headers: new Headers({ "content-type": "application/json", origin }),
      cookies: { get: () => ({ value: fx.ticket }) },
      json: async () => body,
    });
  const start = { action: "start" };
  const value = "a".repeat(32);
  const review = { action: "review", proof: fx.proof, value };
  const approve = { action: "approve", value };
  assert.equal((await send(start, "https://wrong.example")).status, 403);
  assert.equal((await send(review)).status, 403);
  await send(start);
  fx.user.clerkId = "b";
  assert.equal((await send(review)).status, 403);
  fx.user.clerkId = "a";
  await send(start);
  assert.equal((await send({ ...review, proof: "2".repeat(32) })).status, 403);
  await send(start);
  assert.equal((await send(approve)).status, 403);
  await send(start);
  const stale = JSON.parse(fx.ticket);
  stale.data.expires = 1;
  fx.ticket = JSON.stringify(stale);
  assert.equal((await send(review)).status, 403);
  await send(start);
  assert.deepEqual((await send(review)).body, { student: "Test Student" });
  assert.equal((await send({ ...approve, value: "b".repeat(32) })).status, 403);
  await send(start);
  await send(review);
  await send({ action: "cancel" });
  assert.equal((await send(approve)).status, 403);
  await send(start);
  await send(review);
  fx.denied = true;
  assert.equal((await send(approve)).status, 502);
  fx.denied = false;
  await send(start);
  await send(review);
  assert.equal(Boolean(fx.saved), false);
  assert.deepEqual((await send(approve)).body, { connected: true });
  assert.equal(fx.saved?.student, 21);
  assert.equal(fx.ticket, "");
  assert.equal((await send(approve)).status, 409);
});
