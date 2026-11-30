import { NextResponse } from "next/server";
import { sanitizeRedirectPath } from "@/lib/api-utils";
import { getUser } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const safeNext = sanitizeRedirectPath(searchParams.get("next"), "/");
  const { user } = await getUser();

  if (user) {
    return NextResponse.redirect(`${origin}${safeNext}`);
  }

  return NextResponse.redirect(`${origin}/login`);
}
