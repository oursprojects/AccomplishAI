import { NextResponse } from "next/server";
import { z } from "zod";
import { getManilaDayStartIso } from "@/lib/admin";
import { getPersonalGroqUsage, PersonalGroqError, savePersonalGroq } from "@/lib/ai/personal-groq";
import { getUser } from "@/lib/supabase/server";

const headers = { "Cache-Control": "no-store" };
const keySchema = z.object({
  apiKey: z.string().trim().regex(/^gsk_[A-Za-z0-9_-]{12,160}$/, "Enter a valid Groq API key starting with gsk_."),
});

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers });
}

function handledError(error: unknown) {
  if (error instanceof PersonalGroqError) return errorResponse(error.message, error.status);
  return errorResponse("Could not update your Groq connection. Try again.", 502);
}

function sameOrigin(request: Request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

export async function GET() {
  const { supabase, user } = await getUser();
  if (!user) return errorResponse("Sign in to AccomplishAI to manage your Groq key.", 401);
  try {
    return NextResponse.json(await getPersonalGroqUsage(supabase, user.id, getManilaDayStartIso()), { headers });
  } catch (error) {
    return handledError(error);
  }
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return errorResponse("Open Profile in AccomplishAI to connect your key.", 403);
  const { supabase, user } = await getUser();
  if (!user) return errorResponse("Sign in to AccomplishAI to manage your Groq key.", 401);
  const parsed = keySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? "Enter a Groq API key.", 400);
  try {
    const keySuffix = await savePersonalGroq(supabase, user.id, parsed.data.apiKey, request.signal);
    return NextResponse.json({ keySuffix }, { headers });
  } catch (error) {
    return handledError(error);
  }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return errorResponse("Open Profile in AccomplishAI to disconnect your key.", 403);
  const { supabase, user } = await getUser();
  if (!user) return errorResponse("Sign in to AccomplishAI to manage your Groq key.", 401);
  const { error } = await supabase.from("personal_groq_connections").delete().eq("user_id", user.id);
  if (error) return errorResponse("Could not disconnect your Groq key. Try again.", 503);
  return NextResponse.json({ keySuffix: null }, { headers });
}
