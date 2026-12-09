import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import {
  disconnectLocalChatGpt,
  getLocalChatGptStatus,
  localChatGptOrigin,
  startLocalChatGptSignIn,
} from "@/lib/ai/local-chatgpt-auth";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  if (!localChatGptOrigin(request)) return NextResponse.json({ available: false }, { headers });
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to AccomplishAI first." }, { status: 401, headers });
  try {
    return NextResponse.json({ available: true, ...await getLocalChatGptStatus(user.id) }, { headers });
  } catch {
    return NextResponse.json({ error: "ChatGPT connection status is unavailable. Refresh and try again." }, { status: 500, headers });
  }
}

export async function POST(request: Request) {
  const origin = localChatGptOrigin(request);
  if (!origin) return NextResponse.json({ error: "Open AccomplishAI on localhost to connect ChatGPT." }, { status: 403, headers });
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to AccomplishAI first." }, { status: 401, headers });
  try {
    return NextResponse.json({ authorize: await startLocalChatGptSignIn(user.id, origin) }, { headers });
  } catch {
    return NextResponse.json({ error: "Could not start local ChatGPT sign-in. Try again from Profile." }, { status: 502, headers });
  }
}

export async function DELETE(request: Request) {
  if (!localChatGptOrigin(request)) return NextResponse.json({ error: "Open AccomplishAI on localhost to manage ChatGPT." }, { status: 403, headers });
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to AccomplishAI first." }, { status: 401, headers });
  try {
    return NextResponse.json({ revoked: await disconnectLocalChatGpt(user.id) }, { headers });
  } catch {
    return NextResponse.json({ error: "Could not disconnect ChatGPT. Try again from Profile." }, { status: 500, headers });
  }
}
