import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { sanitizeRedirectPath } from "@/lib/api-utils";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const safeNext = sanitizeRedirectPath(searchParams.get("next"), "/");
  const { userId } = await auth();

  if (userId) {
    return NextResponse.redirect(`${origin}${safeNext}`);
  }

  return NextResponse.redirect(`${origin}/login`);
}
