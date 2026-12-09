/** Run with node --conditions=react-server --import tsx --test scripts/test-template-isolation.ts */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import PizZip from "pizzip";
import { fillTemplate } from "@/lib/docx/fill";
import { heuristicFields } from "@/lib/docx/mapping";
import { scanDocx } from "@/lib/docx/scanner";
import { ownedTemplateFiles, templatePaths } from "@/lib/env";
import type { Database, Json, TemplateRow } from "@/lib/supabase/database.types";
import { confirmTemplate, loadTemplateMasterBuffer, readDefaultTemplateBuffer } from "@/lib/templates/pipeline";

const officialPath = "templates/2026-Weekly-Accomplishment-Report.docx";
const intern = "91410944-ef0d-46ec-aba3-19e939d618fd";
const otherIntern = "587114fb-87a6-4d0d-844c-5561762a3ec2";
const template = "f34a2475-d90c-4ca9-8baa-3cf4730f550f";
const otherTemplate = "6b304095-95de-493c-b4b3-ff27d91e07b2";

test("template edits and Storage access stay within the signed-in account", async () => {
  const original = await readDefaultTemplateBuffer();
  const assignments = heuristicFields(scanDocx(original).candidates);
  const otherPaths = templatePaths(otherIntern, otherTemplate);
  const otherRow: TemplateRow = {
    id: otherTemplate,
    user_id: otherIntern,
    name: "Official report copy",
    original_path: otherPaths.original,
    storage_path: otherPaths.master,
    original_docx_b64: original.toString("base64"),
    master_docx_b64: null,
    schema: assignments as unknown as Json,
    status: "pending_review",
    is_active: true,
    created_at: "",
    updated_at: "",
  };
  const ownRow = { ...otherRow, id: template, user_id: intern, original_docx_b64: null };
  const rows = [ownRow, otherRow];
  const storageRequests: string[] = [];
  const db = createClient<Database>("https://template-test.invalid", "mock-service-role", {
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname.startsWith("/storage/")) {
          storageRequests.push(url.pathname);
          return new Response(null, { status: 403 });
        }
        assert.equal(url.pathname, "/rest/v1/templates");
        const matching = rows.filter((row) =>
          url.searchParams.get("id") === `eq.${row.id}` &&
          url.searchParams.get("user_id") === `eq.${row.user_id}`,
        );
        if (request.method === "PATCH") {
          const values = await request.json();
          matching.forEach((row) => Object.assign(row, values));
          if (!url.searchParams.has("select")) return new Response(null, { status: 204 });
        }
        return Response.json(matching);
      },
    },
  });

  assert.equal(await confirmTemplate(db, intern, otherTemplate, assignments), null);
  const regenerated = await loadTemplateMasterBuffer(db, intern, ownRow);
  assert.ok(regenerated.length > 0);
  const saved = await confirmTemplate(db, intern, template, assignments, { label_office: "Personal office label" });
  assert.ok(saved);
  assert.equal(saved.template.id, template);
  assert.equal(otherRow.master_docx_b64, null);
  assert.equal(otherRow.status, "pending_review");
  assert.deepEqual(storageRequests, []);
  assert.deepEqual(ownedTemplateFiles(intern, [ownRow]), []);
  const legacy = templatePaths(intern);
  assert.deepEqual(ownedTemplateFiles(intern, [{ ...ownRow, original_path: legacy.original, storage_path: legacy.master }]), [
    legacy.original, legacy.master,
  ]);
  const personalTemplate = await loadTemplateMasterBuffer(db, intern, ownRow);
  const personal = new PizZip(fillTemplate(personalTemplate, {}, saved.fields));
  assert.ok(personal.file("word/document.xml")?.asText().includes("Personal office label"));
  assert.deepEqual(await readFile(officialPath), original);
});
