import "server-only";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, TemplateRow } from "@/lib/supabase/database.types";
import { scanDocx } from "@/lib/docx/scanner";
import { tagDocx } from "@/lib/docx/tagger";
import { heuristicFields, resolveFields, type FieldAssignment } from "@/lib/docx/mapping";
import type { Candidate, DetectedField, TemplateTextOverrides } from "@/lib/docx/types";
import { DOCX_MIME } from "@/lib/docx/fill";
import { DEFAULT_TEMPLATE_NAME } from "@/lib/docx/template-upload-shared";
import { ownedTemplatePath, TEMPLATE_BUCKET, templatePaths } from "@/lib/env";
import { DEFAULT_TEMPLATE_B64 } from "./default-template-b64";

type Supabase = SupabaseClient<Database>;

export class TemplateLayoutError extends Error {}

/** What the "Detected Fields" confirmation screen needs. */
export interface TemplateReview {
  template: Pick<TemplateRow, "id" | "name" | "status" | "updated_at">;
  fields: DetectedField[];
  /** Areas the scanner found but intentionally left untouched (signatories, Date line). */
  preserved: Array<Pick<Candidate, "id" | "context" | "currentText">>;
  /** Unlocked areas not mapped to any key — user may assign them. */
  unassigned: Array<Pick<Candidate, "id" | "context" | "currentText" | "heuristicKey">>;
  aiUsed: boolean;
  warnings: string[];
}

function summarize(candidates: Candidate[], fields: DetectedField[]) {
  const mapped = new Set(fields.map((f) => f.candidateId));
  return {
    preserved: candidates.filter((c) => c.locked).map(({ id, context, currentText }) => ({ id, context, currentText })),
    unassigned: candidates
      .filter((c) => !c.locked && !mapped.has(c.id))
      .map(({ id, context, currentText, heuristicKey }) => ({ id, context, currentText, heuristicKey })),
  };
}

async function upload(supabase: Supabase, path: string, bytes: Uint8Array | Buffer): Promise<boolean> {
  try {
    const { error } = await supabase.storage
      .from(TEMPLATE_BUCKET)
      .upload(path, bytes, { contentType: DOCX_MIME, upsert: true, cacheControl: "0" });
    if (error) {
      console.warn(`[templates] Storage upload skipped (${path}):`, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[templates] Storage upload threw (${path}):`, err);
    return false;
  }
}

export async function readDefaultTemplateBuffer(): Promise<Buffer> {
  try {
    return await readFile(DEFAULT_TEMPLATE_PATH);
  } catch {
    try {
      return await readFile(
        /*turbopackIgnore: true*/
        fileURLToPath(new URL("../../../templates/2026-Weekly-Accomplishment-Report.docx", import.meta.url)),
      );
    } catch {
      return Buffer.from(DEFAULT_TEMPLATE_B64, "base64");
    }
  }
}

async function downloadOriginalBuffer(
  supabase: Supabase,
  originalPath: string | null,
  originalDocxB64?: string | null,
): Promise<Buffer> {
  if (originalDocxB64) {
    return Buffer.from(originalDocxB64, "base64");
  }
  if (!originalPath) return await readDefaultTemplateBuffer();
  try {
    const { data: blob } = await supabase.storage.from(TEMPLATE_BUCKET).download(originalPath);
    if (blob) {
      return Buffer.from(await blob.arrayBuffer());
    }
  } catch {
    // Fall back cleanly to bundled default template when Storage rejects or throws.
  }
  return await readDefaultTemplateBuffer();
}

/**
 * Loads the tagged master .docx for preview/export:
 * 1. Uses `public.templates.master_docx_b64` (RLS-protected Postgres column) when present.
 * 2. Else tries Supabase Storage (`templates` bucket).
 * 3. Else re-tags the original .docx using the saved `schema` fields, caches `master_docx_b64`,
 *    and returns it cleanly.
 */
export async function loadTemplateMasterBuffer(
  supabase: Supabase,
  userId: string,
  tpl: {
    id: string;
    original_path: string;
    storage_path: string;
    schema: Json;
    master_docx_b64?: string | null;
    original_docx_b64?: string | null;
  },
): Promise<Buffer> {
  if (tpl.master_docx_b64) {
    return Buffer.from(tpl.master_docx_b64, "base64");
  }

  const masterPath = ownedTemplatePath(userId, tpl.id, "master", tpl.storage_path);
  if (masterPath) {
    try {
      const { data: blob } = await supabase.storage.from(TEMPLATE_BUCKET).download(masterPath);
      if (blob) {
        return Buffer.from(await blob.arrayBuffer());
      }
    } catch {
      // Regenerate the document if Storage is unavailable.
    }
  }

  const originalPath = ownedTemplatePath(userId, tpl.id, "original", tpl.original_path);
  const original = await downloadOriginalBuffer(supabase, originalPath, tpl.original_docx_b64);
  const fields = (Array.isArray(tpl.schema) ? tpl.schema : []) as unknown as DetectedField[];
  const tagged = fields.length > 0 ? Buffer.from(tagDocx(original, fields)) : original;

  // Cache cleanly in RLS-protected public.templates so subsequent preview/export hits are instant.
  await supabase
    .from("templates")
    .update({ master_docx_b64: tagged.toString("base64") })
    .eq("id", tpl.id)
    .eq("user_id", userId)
    .is("master_docx_b64", null)
    .then(() => null, () => null);

  return tagged;
}

/**
 * First-open flow: scan → map → tag → store original and master.docx →
 * insert the (new) active template row with status "pending_review".
 */
export async function scanAndStoreTemplate(
  supabase: Supabase,
  userId: string,
  original: Buffer,
  fileName: string,
  replaceActive = false,
): Promise<TemplateReview> {
  const { data: current, error: lookupError } = await supabase
    .from("templates")
    .select("id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (current && !replaceActive) {
    const review = await loadActiveTemplateReview(supabase, userId);
    if (review) return review;
  }

  const scan = scanDocx(original);
  // The bundled template has a known layout. Automatic setup should not wait for an AI provider.
  const fields = heuristicFields(scan.candidates);
  if (!scan.candidates.some((candidate) => !candidate.locked)) {
    throw new TemplateLayoutError("No editable table cells were found. Add a table with blank cells for the report fields and upload it again.");
  }
  const tagged = fields.length > 0 ? tagDocx(original, fields) : original;

  const id = randomUUID();
  const paths = templatePaths(userId, id);
  if (current && replaceActive) {
    const { error } = await supabase.from("templates").update({ is_active: false })
      .eq("id", current.id).eq("user_id", userId).eq("is_active", true);
    if (error) throw error;
  }
  const { data: row, error: dbError } = await supabase
    .from("templates")
    .insert({
      id,
      user_id: userId,
      name: fileName,
      original_path: paths.original,
      storage_path: paths.master,
      original_docx_b64: original.toString("base64"),
      master_docx_b64: Buffer.from(tagged).toString("base64"),
      schema: fields as unknown as Json,
      status: "pending_review",
      is_active: true,
    })
    .select("id, name, status, updated_at")
    .single();
  if (dbError) {
    if (dbError.code === "23505") {
      const review = await loadActiveTemplateReview(supabase, userId);
      if (review) return review;
    }
    if (current && replaceActive) {
      await supabase.from("templates").update({ is_active: true })
        .eq("id", current.id).eq("user_id", userId);
    }
    throw dbError;
  }
  await Promise.all([upload(supabase, paths.original, original), upload(supabase, paths.master, tagged)]);

  return {
    template: row,
    fields,
    ...summarize(scan.candidates, fields),
    aiUsed: false,
    warnings: fields.length > 0 ? scan.warnings : [...scan.warnings, "Select at least one report field to map, then save your template."],
  };
}

/**
 * Confirmation flow: re-scan the stored ORIGINAL, apply the user's
 * (possibly renamed/reassigned) fields, re-tag and mark as confirmed.
 */
export async function confirmTemplate(
  supabase: Supabase,
  userId: string,
  templateId: string,
  assignments: FieldAssignment[],
  customTexts?: Partial<TemplateTextOverrides>,
): Promise<TemplateReview | null> {
  const { data: tpl, error } = await supabase
    .from("templates")
    .select("id, original_path, original_docx_b64")
    .eq("id", templateId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  if (!tpl) return null;

  const originalPath = ownedTemplatePath(userId, tpl.id, "original", tpl.original_path);
  let original: Buffer;
  try {
    original = await downloadOriginalBuffer(supabase, originalPath, tpl.original_docx_b64);
  } catch (dlError) {
    throw new Error(`Could not load original template: ${dlError instanceof Error ? dlError.message : String(dlError)}`);
  }

  const scan = scanDocx(original);
  const fields = resolveFields(scan.candidates, assignments, "user");
  if (!fields.length) throw new TemplateLayoutError("Assign at least one report field before saving the template.");
  if (customTexts && Object.keys(customTexts).length > 0) {
    fields[0] = { ...fields[0], customTexts };
  }
  const tagged = tagDocx(original, fields);
  const { data: row, error: upError } = await supabase
    .from("templates")
    .update({
      schema: fields as unknown as Json,
      status: "confirmed",
      master_docx_b64: Buffer.from(tagged).toString("base64"),
      original_docx_b64: original.toString("base64"),
    })
    .eq("id", templateId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .select("id, name, status, updated_at")
    .maybeSingle();
  if (upError) throw upError;
  if (!row) return null;

  return { template: row, fields, ...summarize(scan.candidates, fields), aiUsed: false, warnings: scan.warnings };
}

/**
 * Load the active template together with its preserved/unassigned areas from
 * the stored original .docx (for the /template screen and pending_review state).
 */
export async function loadActiveTemplateReview(
  supabase: Supabase,
  userId: string,
): Promise<TemplateReview | null> {
  const { data: tpl, error } = await supabase
    .from("templates")
    .select("id, name, original_path, original_docx_b64, schema, status, updated_at")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  if (!tpl) return null;

  const fields = (Array.isArray(tpl.schema) ? tpl.schema : []) as unknown as DetectedField[];
  // Skip downloading 714 KB original.docx on every visit once the template is already confirmed
  if (tpl.status === "confirmed") {
    return {
      template: { id: tpl.id, name: tpl.name, status: tpl.status, updated_at: tpl.updated_at },
      fields,
      preserved: [],
      unassigned: [],
      aiUsed: false,
      warnings: [],
    };
  }
  let originalBuf: Buffer | null = null;
  try {
    const originalPath = ownedTemplatePath(userId, tpl.id, "original", tpl.original_path);
    originalBuf = await downloadOriginalBuffer(supabase, originalPath, tpl.original_docx_b64);
  } catch {
    originalBuf = null;
  }
  if (!originalBuf) {
    return {
      template: { id: tpl.id, name: tpl.name, status: tpl.status, updated_at: tpl.updated_at },
      fields,
      preserved: [],
      unassigned: [],
      aiUsed: false,
      warnings: [],
    };
  }
  const scan = scanDocx(originalBuf);
  return {
    template: { id: tpl.id, name: tpl.name, status: tpl.status, updated_at: tpl.updated_at },
    fields,
    ...summarize(scan.candidates, fields),
    aiUsed: false,
    warnings: scan.warnings,
  };
}

const DEFAULT_TEMPLATE_PATH = join(process.cwd(), "templates", DEFAULT_TEMPLATE_NAME);

/**
 * Fast template loader for the main workspace: reads schema from Postgres
 * without downloading/re-scanning the 714 KB original .docx on every page visit.
 */
export async function ensureFastActiveTemplateReview(
  supabase: Supabase,
  userId: string,
): Promise<TemplateReview | null> {
  const { data: tpl, error } = await supabase
    .from("templates")
    .select("id, name, schema, status, updated_at")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) throw error;
  if (tpl) {
    const fields = (Array.isArray(tpl.schema) ? tpl.schema : []) as unknown as DetectedField[];
    return {
      template: { id: tpl.id, name: tpl.name, status: tpl.status, updated_at: tpl.updated_at },
      fields,
      preserved: [],
      unassigned: [],
      aiUsed: false,
      warnings: [],
    };
  }

  const original = await readDefaultTemplateBuffer();
  return await scanAndStoreTemplate(supabase, userId, original, DEFAULT_TEMPLATE_NAME);
}

/**
 * First-open auto-scanner (full): returns the user's active template with
 * preserved/unassigned areas, or automatically scans on first visit.
 */
export async function ensureActiveTemplateReview(
  supabase: Supabase,
  userId: string,
): Promise<TemplateReview | null> {
  const existing = await loadActiveTemplateReview(supabase, userId);
  if (existing) return existing;

  const original = await readDefaultTemplateBuffer();
  return await scanAndStoreTemplate(supabase, userId, original, DEFAULT_TEMPLATE_NAME);
}
