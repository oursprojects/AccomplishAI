import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, parseJsonBody, safeServerError } from "@/lib/api-utils";
import { getUser } from "@/lib/supabase/server";
import { isReportKey } from "@/lib/report-schema";
import type { FieldAssignment } from "@/lib/docx/mapping";
import { DEFAULT_TEMPLATE_TEXTS, type TemplateTextOverrides } from "@/lib/docx/types";
import { readTemplateUpload } from "@/lib/docx/template-upload";
import { DEFAULT_TEMPLATE_NAME, TEMPLATE_UPLOAD_TYPE } from "@/lib/docx/template-upload-shared";
import {
  confirmTemplate,
  loadActiveTemplateReview,
  readDefaultTemplateBuffer,
  scanAndStoreTemplate,
  TemplateLayoutError,
} from "@/lib/templates/pipeline";

const customTextKeys = Object.keys(DEFAULT_TEMPLATE_TEXTS) as Array<keyof TemplateTextOverrides>;
const customTextsSchema = z
  .record(z.string(), z.string().max(600))
  .optional()
  .transform((rec) => {
    if (!rec) return undefined;
    const cleaned: Partial<TemplateTextOverrides> = {};
    for (const key of customTextKeys) {
      if (typeof rec[key] === "string") {
        cleaned[key] = rec[key];
      }
    }
    return cleaned;
  });

const confirmBodySchema = z.object({
  templateId: z.string().uuid("Invalid template ID."),
  assignments: z.array(
    z.object({
      candidateId: z.string().min(1),
      key: z.string().nullable(),
      label: z.string().max(80).optional(),
    }),
  ),
  customTexts: customTextsSchema,
});

export async function GET() {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");

  try {
    const review = await loadActiveTemplateReview(supabase, user.id);
    return NextResponse.json({ review });
  } catch (err) {
    return safeServerError("api/scan-template GET", err, "Failed to load template.");
  }
}

export async function POST(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");

  const uploaded = request.headers.get("content-type") === TEMPLATE_UPLOAD_TYPE;
  const requestedName = uploaded ? new URL(request.url).searchParams.get("filename")?.trim() : DEFAULT_TEMPLATE_NAME;
  const fileName = uploaded && requestedName === DEFAULT_TEMPLATE_NAME ? `Custom - ${requestedName}` : requestedName;
  if (!fileName || fileName.length > 120 || !/^[^/\\\u0000-\u001f]+\.docx$/i.test(fileName)) {
    return jsonError(400, "Choose a .docx file with a filename shorter than 121 characters.");
  }
  let buffer: Buffer;
  try {
    buffer = uploaded ? await readTemplateUpload(request) : await readDefaultTemplateBuffer();
  } catch (error) {
    if (uploaded) return jsonError(400, error instanceof Error ? error.message : "Could not read the Word template.");
    return safeServerError("api/scan-template POST original", error, "Could not load the official template.");
  }
  try {
    const review = await scanAndStoreTemplate(supabase, user.id, buffer, fileName, true);
    return NextResponse.json({ review }, { status: 201 });
  } catch (err) {
    if (err instanceof TemplateLayoutError) return jsonError(422, err.message);
    return safeServerError("api/scan-template POST", err, "Failed to scan template.");
  }
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");

  const body = await parseJsonBody(request, confirmBodySchema, "Invalid field assignments.");
  if (body.response) return body.response;

  try {
    const assignments: FieldAssignment[] = body.data.assignments.map((a) => ({
      candidateId: a.candidateId,
      key: a.key && isReportKey(a.key) ? a.key : null,
      label: a.label,
    }));

    const review = await confirmTemplate(
      supabase,
      user.id,
      body.data.templateId,
      assignments,
      body.data.customTexts,
    );
    if (!review) return jsonError(404, "Your active template has changed or is unavailable. Reload the Template page.");
    return NextResponse.json({ review });
  } catch (err) {
    if (err instanceof TemplateLayoutError) return jsonError(422, err.message);
    return safeServerError("api/scan-template PATCH", err, "Failed to confirm template.");
  }
}
