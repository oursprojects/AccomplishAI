import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { verifyHumanGrant } from "@/lib/anti-bot";
import { isAdminEmail } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/server";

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

  const adminClient = createAdminClient();
  const isOwner = isAdminEmail(primaryEmail);
  let requestStatus: string | null = null;

  // Check request status FIRST so any pending or rejected account cannot enter even if an old profile row existed
  if (!isOwner) {
    const { data: reqStatusRow } = await adminClient
      .from("account_requests")
      .select("status")
      .eq("email", primaryEmail)
      .maybeSingle();

    requestStatus = reqStatusRow?.status ?? null;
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
    const { data: profileByClerk } = await adminClient
      .from("profiles")
      .select("id, clerk_user_id, email")
      .eq("clerk_user_id", userId)
      .maybeSingle();

    if (profileByClerk) {
      return NextResponse.json({ approved: true, email: primaryEmail });
    }

    const { data: profileByEmail } = await adminClient
      .from("profiles")
      .select("id, clerk_user_id, email")
      .eq("email", primaryEmail)
      .maybeSingle();

    if (profileByEmail) {
      if (profileByEmail.clerk_user_id !== userId) {
        await adminClient
          .from("profiles")
          .update({ clerk_user_id: userId })
          .eq("id", profileByEmail.id);
      }
      return NextResponse.json({ approved: true, email: primaryEmail });
    }
  }

  // Admin account auto-provisions seamlessly so owner can never be locked out
  if (isAdminEmail(primaryEmail)) {
    const fullName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim();
    const { data: created } = await adminClient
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
      await adminClient.from("user_quotas").upsert({ user_id: created.id, email: primaryEmail }, { onConflict: "user_id" });
    }
    return NextResponse.json({ approved: true, email: primaryEmail });
  }

  // If signing in normally without an approved DB account, check request status or reject cleanly
  if (body.intent !== "request") {
    const { data: reqRow } = await adminClient
      .from("account_requests")
      .select("status")
      .eq("email", primaryEmail)
      .maybeSingle();

    const reason =
      reqRow?.status === "pending"
        ? "pending_approval"
        : reqRow?.status === "rejected"
          ? "request_rejected"
          : "no_account";

    return NextResponse.json({ approved: false, reason, email: primaryEmail });
  }

  // Otherwise intent === "request" (Google intern request): require verified human math grant!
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
  const { data: existingReq, error: reqLookupErr } = await adminClient
    .from("account_requests")
    .select("id, status")
    .eq("email", primaryEmail)
    .maybeSingle();

  if (reqLookupErr && reqLookupErr.code === "42P01") {
    return NextResponse.json(
      { approved: false, reason: "migration_missing", email: primaryEmail },
      { status: 503 },
    );
  }

  if (existingReq?.status === "pending") {
    return NextResponse.json({ approved: false, reason: "already_pending", email: primaryEmail });
  }

  await adminClient.from("account_requests").upsert(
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

  return NextResponse.json({ approved: false, reason: "request_sent", email: primaryEmail });
}
