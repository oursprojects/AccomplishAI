import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api-utils";
import { getUser } from "@/lib/supabase/server";
import { DOCX_MIME } from "@/lib/docx/fill";
import { loadTemplateMasterBuffer } from "@/lib/templates/pipeline";

const uuidSchema = z.string().uuid();

export async function GET(request: Request) {
  const { supabase, user } = await getUser();
  const noStoreHeaders = {
    "Cache-Control": "no-store, private, max-age=0",
  };

  if (!user) return jsonError(401, "Unauthorized", undefined, noStoreHeaders);

  const { searchParams } = new URL(request.url);
  const templateId = searchParams.get("templateId");
  const version = searchParams.get("v");
  if (templateId && !uuidSchema.safeParse(templateId).success) {
    return jsonError(400, "Invalid template ID.", undefined, noStoreHeaders);
  }

  const query = templateId
    ? supabase
        .from("templates")
        .select("id, name, original_path, storage_path, schema, master_docx_b64, original_docx_b64")
        .eq("id", templateId)
        .eq("user_id", user.id)
        .maybeSingle()
    : supabase
        .from("templates")
        .select("id, name, original_path, storage_path, schema, master_docx_b64, original_docx_b64")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle();

  const { data: tpl, error } = await query;
  if (error || !tpl) {
    return jsonError(404, "No tagged template found. Scan your template first.", undefined, noStoreHeaders);
  }

  let buffer: Buffer;
  try {
    buffer = await loadTemplateMasterBuffer(supabase, user.id, tpl);
  } catch (dlError) {
    const code =
      dlError && typeof dlError === "object" && "code" in dlError && typeof dlError.code === "string"
        ? dlError.code
        : dlError instanceof Error
          ? dlError.name
          : "ERR";
    console.error("[api/template-file GET]", dlError);
    return jsonError(500, `Could not download template file (${code}).`, undefined, noStoreHeaders);
  }

  const name = tpl.name.replace(/["\\\r\n]/g, "").slice(0, 120) || "template.docx";
  const safeName = name.replace(/[^ -~]/g, "_");
  const encodedName = encodeURIComponent(name.toWellFormed()).replace(/[!'()*]/g, (value) => `%${value.charCodeAt(0).toString(16)}`);
  const bytes = new Uint8Array(buffer);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": DOCX_MIME,
      "Content-Disposition": `inline; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
      "Cache-Control": version ? "private, max-age=86400, immutable" : "no-store, private",
      "Vary": "Cookie",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
