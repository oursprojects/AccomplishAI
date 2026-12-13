import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// Exercise the queue against an in-memory database. No network or real student data.
test("Scheduled reports require current approval and can only be claimed once", async () => {
  const bundle = await build({
    entryPoints: ["src/lib/ilearn-queue.ts"],
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    packages: "external",
    plugins: [
      {
        name: "test-providers",
        setup(b) {
          b.onResolve({ filter: /^\.\/(supabase\/server|ilearn-cloud|ilearn-service)$/ }, (args) => ({
            path: args.path,
            namespace: "fixtures",
          }));
          b.onLoad({ filter: /.*/, namespace: "fixtures" }, () => ({
            contents: [
              "export const createAdminClient=()=>db",
              "export const readCloud=()=>source",
              "export const receipt=async()=>{}",
              "export const seal=async(uid,field,approval)=>JSON.stringify(approval)",
              "export const unseal=async(uid,field,value)=>JSON.parse(value)",
              "export const ilearnAssignment=submit",
              "export class IlearnError extends Error {}",
            ].join(";"),
          }));
        },
      },
    ],
  });
  type Row = Record<string, unknown>;
  const tables: Record<string, Row> = {
    profiles: {
      id: "p",
      clerk_user_id: "c",
      internship_start_date: "2026-11-09",
      calendar_days: [],
      holiday_mondays: [],
    },
    reports: {
      id: "r",
      user_id: "p",
      updated_at: "rev",
      structured_data: {
        date_from: "2026-12-07",
        date_to: "2026-12-11",
        mon_accomplishments: "test",
        hours_this_week: "40",
      },
    },
    user_quotas: { user_id: "p", is_blocked: false },
  };
  const source = { kind: "account", id: "binding", profile: "p", student: 3, value: "test" };
  const db = {
    from(table: string) {
      let pending: Row | undefined;
      let matches = true;
      const row = tables[table];
      function commit() {
        if (!matches) return { data: null };
        if (pending) Object.assign(row, pending);
        return { data: { ...row } };
      }
      return {
        select() {
          return this;
        },
        insert(data: Row) {
          tables[table] = { ...data, state: "scheduled", updated_at: "first" };
          return {};
        },
        update(data: Row) {
          pending = data;
          return this;
        },
        eq(key: string, value: unknown) {
          matches &&= row[key] === value;
          return this;
        },
        lte(key: string, value: string) {
          matches &&= String(row[key]) <= value;
          return this;
        },
        maybeSingle: commit,
        then(resolve: (v: unknown) => void) {
          resolve(commit());
        },
      };
    },
  };
  let uploads = 0;
  let interrupted = false;
  const submit = async () => {
    uploads++;
    if (interrupted) throw Error("lost response");
    return { state: "submitted" };
  };
  const mod = { exports: {} };
  const { createRequire } = await import("node:module");
  new Function("module", "require", "db", "submit", "source", "process", bundle.outputFiles[0].text)(
    mod,
    createRequire(import.meta.url),
    db,
    submit,
    source,
    { env: { SUPABASE_SERVICE_ROLE_KEY: "test-only" } },
  );
  const { schedule, runJob } = mod.exports as typeof import("../src/lib/ilearn-queue");
  const create = (time: number) =>
    schedule({ id: "p", clerkId: "c" } as Parameters<typeof schedule>[0], "binding", "r", 5, time, {
      revision: "rev",
      monday: "2026-12-07",
      studentId: 3,
      assignmentId: 8,
      moduleId: 9,
      filename: "W5_TestJC.pdf",
      pdf: "JVBERi0=",
      due: 0,
    });
  const ready = async () => {
    await create(Date.now() + 3600000);
    tables.ilearn_queue.run_at = new Date(Date.now() - 10).toISOString();
  };
  await assert.rejects(create(Date.now()), /15 minutes/);
  await ready();
  await Promise.all([runJob("r"), runJob("r")]);
  assert.equal(uploads, 1);
  assert.equal(tables.ilearn_queue.state, "submitted");
  assert.equal(tables.ilearn_queue.payload, null);
  await ready();
  tables.reports.updated_at = "edited";
  await runJob("r");
  assert.equal(tables.ilearn_queue.state, "changed");
  assert.equal(uploads, 1);
  await ready();
  source.id = "disconnected";
  await runJob("r");
  assert.equal(tables.ilearn_queue.state, "cancelled");
  assert.equal(uploads, 1);
  await ready();
  source.id = "binding";
  tables.reports.updated_at = "rev";
  interrupted = true;
  await runJob("r");
  await runJob("r");
  assert.equal(uploads, 2);
  assert.equal(tables.ilearn_queue.state, "verify");
});
