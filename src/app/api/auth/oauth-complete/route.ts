import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { verifyHumanGrant } from "@/lib/anti-bot";
import { isAdminEmail } from "@/lib/admin";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export async function POST(req: Request) {
  let body: { intent?: string; grant?: string } = {};
  try {
    body = (await req.json()) as { intent?: string; grant?: string };
  } catch {
    body = {};
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ approved: false, reason: "not_signed_in" }, { status: 401 });
  }

  const clerkUser = await currentUser();
  if (!clerkUser) {
    return NextResponse.json({ approved: false, reason: "not_signed_in" }, { status: 401 });
  }

  const primaryEmail =
    clerkUser.primaryEmailAddress?.emailAddress?.toLowerCase().trim() ||
    clerkUser.emailAddresses[0]?.emailAddress?.toLowerCase().trim() ||
    "";

  if (!primaryEmail) {
    return NextResponse.json({ approved: false, reason: "no_email" }, { status: 400 });
  }

  const hasServiceRole = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const db = hasServiceRole ? createAdminClient() : await createClient();
  const isOwner = isAdminEmail(primaryEmail);
  let requestStatus: string | null = null;

  // Check request status FIRST so any pending or rejected account cannot enter even if an old profile row existed
  if (!isOwner) {
    if (hasServiceRole) {
      const { data: reqStatusRow } = await db
        .from("account_requests")
        .select("status")
        .eq("email", primaryEmail)
        .maybeSingle();
      requestStatus = reqStatusRow?.status ?? null;
    } else {
      const { data: rpcStatus } = await db.rpc("get_account_request_status", { p_email: primaryEmail });
      requestStatus = typeof rpcStatus === "string" && rpcStatus !== "none" ? rpcStatus : null;
    }

    if (requestStatus === "pending") {
      return NextResponse.json({
        approved: false,
        reason: body.intent === "request" ? "already_pending" : "pending_approval",
        email: primaryEmail,
      });
    }
    if (requestStatus === "rejected" && body.intent !== "request") {
      return NextResponse.json({
        approved: false,
        reason: "request_rejected",
        email: primaryEmail,
      });
    }
  }

  // Only allow existing profile auto-entry when not currently re-requesting after rejection
  if (requestStatus !== "rejected") {
    const { data: profileByClerk } = await db
      .from("profiles")
      .select("id, clerk_user_id, email")
      .eq("clerk_user_id", userId)
      .maybeSingle();

    if (profileByClerk) {
      return NextResponse.json({ approved: true, email: primaryEmail });
    }

    const { data: profileByEmail } = await db
      .from("profiles")
      .select("id, clerk_user_id, email")
      .ilike("email", primaryEmail)
      .maybeSingle();

    if (profileByEmail) {
      if (hasServiceRole && profileByEmail.clerk_user_id !== userId) {
        await db.from("profiles").update({ clerk_user_id: userId }).eq("id", profileByEmail.id);
      }
      return NextResponse.json({ approved: true, email: primaryEmail });
    }
  }

  // Admin account auto-provisions seamlessly so owner can never be locked out
  if (isOwner) {
    const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim();
    if (hasServiceRole) {
      const { data: created } = await db
        .from("profiles")
        .insert({
          clerk_user_id: userId,
          email: primaryEmail,
          name_last_first: fullName,
          name_first_last: fullName,
        })
        .select("id")
        .single();
      if (created) {
        await db.from("user_quotas").upsert({ user_id: created.id, email: primaryEmail }, { onConflict: "user_id" });
      }
    } else {
      await db.rpc("sync_clerk_profile", {
        p_first_name: clerkUser.firstName ?? "",
        p_last_name: clerkUser.lastName ?? "",
      });
    }
    return NextResponse.json({ approved: true, email: primaryEmail });
  }

  // Signing in normally without an approved DB account -> reject cleanly
  if (body.intent !== "request") {
    return NextResponse.json({ approved: false, reason: "no_account", email: primaryEmail });
  }

  // Requesting access via Google -> require verified human math grant
  if (!verifyHumanGrant(body.grant, "google_request")) {
    return NextResponse.json(
      {
        approved: false,
        reason: "human_check_required",
        email: primaryEmail,
      },
      { status: 400 },
    );
  }

  const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim();

  if (hasServiceRole) {
    const { data: existingReq, error: reqLookupErr } = await db
      .from("account_requests")
      .select("id, status")
      .eq("email", primaryEmail)
      .maybeSingle();

    if (reqLookupErr) {
      if (reqLookupErr.code === "42P01") {
        return NextResponse.json({ approved: false, reason: "migration_missing", email: primaryEmail }, { status: 503 });
      }
      return NextResponse.json({ approved: false, reason: "oauth_failed", email: primaryEmail }, { status: 500 });
    }

    if (existingReq?.status === "pending") {
      return NextResponse.json({ approved: false, reason: "already_pending", email: primaryEmail });
    }

    const { error: upsertErr } = await db.from("account_requests").upsert(
      {
        email: primaryEmail,
        clerk_user_id: userId,
        full_name: fullName,
        office: "DNX",
        auth_provider: "google",
        status: "pending",
        notes: "",
        reviewed_at: null,
      },
      { onConflict: "email" },
    );

    if (upsertErr) {
      console.error("[oauth-complete upsert error]", upsertErr);
      return NextResponse.json({ approved: false, reason: "oauth_failed", email: primaryEmail }, { status: 500 });
    }
    return NextResponse.json({ approved: false, reason: "request_sent", email: primaryEmail });
  }

  // Clerk JWT path (no service role key): submit via SECURITY DEFINER RPC
  const { data: rpcOutcome, error: rpcErr } = await db.rpc("submit_intern_account_request", {
    p_email: primaryEmail,
    p_clerk_user_id: userId,
    p_full_name: fullName,
    p_office: "DNX",
    p_auth_provider: "google",
  });

  if (rpcErr) {
    console.error("[oauth-complete submit_intern_account_request rpc]", rpcErr);
    return NextResponse.json({ approved: false, reason: "oauth_failed", email: primaryEmail }, { status: 500 });
  }

  if (rpcOutcome === "already_pending") {
    return NextResponse.json({ approved: false, reason: "already_pending", email: primaryEmail });
  }

  return NextResponse.json({ approved: false, reason: "request_sent", email: primaryEmail });
}
