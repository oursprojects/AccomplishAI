import { NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { z } from "zod";
import { createAntiBotChallenge, verifyAntiBotChallenge } from "@/lib/anti-bot";
import { isAdminEmail, isAdminUser } from "@/lib/admin";
import { createAdminClient, createClient, getUser } from "@/lib/supabase/server";

const CreateRequestSchema = z.object({
  fullName: z.string().trim().min(2, "Please enter your full name.").max(120),
  email: z.string().trim().email("Please enter a valid email address."),
  office: z.string().trim().max(80).optional(),
  password: z.string().min(8, "Password must be at least 8 characters.").max(128),
  antiBotToken: z.string().min(1),
  antiBotAnswer: z.union([z.string(), z.number()]),
});

const ReviewRequestSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(["approve", "reject"]),
  customDailyLimit: z.number().int().min(1).max(5000).nullable().optional(),
  customMaxReports: z.number().int().min(1).max(500).nullable().optional(),
  notes: z.string().max(400).optional(),
});

function splitName(fullName: string): { firstName: string; lastName: string; nameLastFirst: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "", nameLastFirst: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "", nameLastFirst: parts[0].toUpperCase() };
  const last = parts[parts.length - 1];
  const first = parts.slice(0, -1).join(" ");
  return {
    firstName: first,
    lastName: last,
    nameLastFirst: `${last.toUpperCase()}, ${first.toUpperCase()}`,
  };
}

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const parsed = CreateRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Please complete all required fields." },
      { status: 400 },
    );
  }

  const botCheck = verifyAntiBotChallenge(parsed.data.antiBotToken, parsed.data.antiBotAnswer);
  if (!botCheck.ok) {
    return NextResponse.json(
      { error: botCheck.error, freshChallenge: createAntiBotChallenge() },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const office = parsed.data.office?.trim() || "DNX";
  const hasServiceRole = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const db = hasServiceRole ? createAdminClient() : await createClient();

  if (isAdminEmail(email)) {
    return NextResponse.json(
      {
        error: "An approved account already exists for this email. Please sign in instead.",
        freshChallenge: createAntiBotChallenge(),
      },
      { status: 409 },
    );
  }

  let existingClerkUserId: string | null = null;
  if (hasServiceRole) {
    const { data: existingProfile } = await db
      .from("profiles")
      .select("id")
      .ilike("email", email)
      .maybeSingle();

    if (existingProfile) {
      return NextResponse.json(
        {
          error: "An approved account already exists for this email. Please sign in instead.",
          freshChallenge: createAntiBotChallenge(),
        },
        { status: 409 },
      );
    }

    const { data: existingReq, error: lookupErr } = await db
      .from("account_requests")
      .select("id, status, clerk_user_id")
      .eq("email", email)
      .maybeSingle();

    if (lookupErr && lookupErr.code === "42P01") {
      return NextResponse.json(
        { error: "Access request storage is not initialized yet. Please contact the administrator." },
        { status: 503 },
      );
    }

    if (existingReq?.status === "pending") {
      return NextResponse.json({
        ok: true,
        alreadyPending: true,
        message: "Your request is already pending administrator approval.",
        freshChallenge: createAntiBotChallenge(),
      });
    }
    existingClerkUserId = existingReq?.clerk_user_id ?? null;
  } else {
    const { data: statusText } = await db.rpc("get_account_request_status", { p_email: email });
    if (statusText === "pending") {
      return NextResponse.json({
        ok: true,
        alreadyPending: true,
        message: "Your request is already pending administrator approval.",
        freshChallenge: createAntiBotChallenge(),
      });
    }
  }

  const { firstName, lastName } = splitName(parsed.data.fullName);
  const clerk = await clerkClient();
  let clerkUserId = existingClerkUserId;

  try {
    if (!clerkUserId) {
      const existingClerkUsers = await clerk.users.getUserList({ emailAddress: [email], limit: 1 });
      if (existingClerkUsers.data.length > 0) {
        clerkUserId = existingClerkUsers.data[0].id;
        await clerk.users.updateUser(clerkUserId, {
          password: parsed.data.password,
          firstName: firstName || undefined,
          lastName: lastName || undefined,
        });
      } else {
        const created = await clerk.users.createUser({
          emailAddress: [email],
          password: parsed.data.password,
          firstName: firstName || undefined,
          lastName: lastName || undefined,
        });
        clerkUserId = created.id;
      }
    } else {
      await clerk.users.updateUser(clerkUserId, {
        password: parsed.data.password,
        firstName: firstName || undefined,
        lastName: lastName || undefined,
      });
    }
  } catch (err) {
    console.error("[account-requests POST clerk]", err);
    return NextResponse.json(
      {
        error:
          "Password does not meet security requirements or could not register credentials. Try a stronger password.",
        freshChallenge: createAntiBotChallenge(),
      },
      { status: 400 },
    );
  }

  if (hasServiceRole) {
    const { error: upsertErr } = await db.from("account_requests").upsert(
      {
        email,
        clerk_user_id: clerkUserId,
        full_name: parsed.data.fullName,
        office,
        auth_provider: "email",
        status: "pending",
        notes: "",
        reviewed_at: null,
      },
      { onConflict: "email" },
    );

    if (upsertErr) {
      return NextResponse.json(
        { error: upsertErr.message, freshChallenge: createAntiBotChallenge() },
        { status: 500 },
      );
    }
  } else {
    const { data: rpcOutcome, error: rpcErr } = await db.rpc("submit_intern_account_request", {
      p_email: email,
      p_clerk_user_id: clerkUserId,
      p_full_name: parsed.data.fullName,
      p_office: office,
      p_auth_provider: "email",
    });
    if (rpcErr) {
      return NextResponse.json(
        {
          error: "Access request storage migration (0019) is pending. Please contact the administrator.",
          freshChallenge: createAntiBotChallenge(),
        },
        { status: 500 },
      );
    }
    if (rpcOutcome === "account_exists") {
      return NextResponse.json(
        {
          error: "An approved account already exists for this email. Please sign in instead.",
          freshChallenge: createAntiBotChallenge(),
        },
        { status: 409 },
      );
    }
    if (rpcOutcome === "already_pending") {
      return NextResponse.json({
        ok: true,
        alreadyPending: true,
        message: "Your request is already pending administrator approval.",
        freshChallenge: createAntiBotChallenge(),
      });
    }
  }

  return NextResponse.json({
    ok: true,
    alreadyPending: false,
    message: "Request submitted! Your intern account will be active once approved by the administrator.",
    freshChallenge: createAntiBotChallenge(),
  });
}

export async function GET() {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isAdminUser(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data, error } = await supabase
    .from("account_requests")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    if (error.code === "42P01") {
      return NextResponse.json({ requests: [], schemaReady: false });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ requests: data ?? [], schemaReady: true });
}

export async function PATCH(req: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isAdminUser(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const parsed = ReviewRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid review payload." }, { status: 400 });
  }

  const { data: reqRow, error: fetchErr } = await supabase
    .from("account_requests")
    .select("*")
    .eq("id", parsed.data.id)
    .maybeSingle();

  if (fetchErr || !reqRow) {
    return NextResponse.json({ error: fetchErr?.message ?? "Account request not found." }, { status: 404 });
  }

  if (parsed.data.action === "reject") {
    const { error: updErr } = await supabase
      .from("account_requests")
      .update({
        status: "rejected",
        notes: parsed.data.notes ?? "",
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", reqRow.id);
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  // Approve: ensure Clerk user + approved Supabase profile + quota row
  const email = reqRow.email.toLowerCase();
  const clerk = await clerkClient();
  let clerkUserId = reqRow.clerk_user_id;

  if (!clerkUserId) {
    const existingList = await clerk.users.getUserList({ emailAddress: [email], limit: 1 });
    if (existingList.data.length > 0) {
      clerkUserId = existingList.data[0].id;
    } else {
      const { firstName, lastName } = splitName(reqRow.full_name || "");
      const created = await clerk.users.createUser({
        emailAddress: [email],
        skipPasswordRequirement: true,
        firstName: firstName || undefined,
        lastName: lastName || undefined,
      });
      clerkUserId = created.id;
    }
  }

  const { nameLastFirst } = splitName(reqRow.full_name || "");
  const nameFirstLast = (reqRow.full_name || "").trim().toUpperCase();

  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("id")
    .ilike("email", email)
    .maybeSingle();

  let profileId = existingProfile?.id;
  if (!profileId) {
    const { data: insertedProfile, error: profileErr } = await supabase
      .from("profiles")
      .insert({
        clerk_user_id: clerkUserId,
        email,
        name_last_first: nameLastFirst,
        name_first_last: nameFirstLast,
        office: reqRow.office || "DNX",
      })
      .select("id")
      .single();

    if (profileErr || !insertedProfile) {
      return NextResponse.json({ error: profileErr?.message ?? "Failed to approve profile." }, { status: 500 });
    }
    profileId = insertedProfile.id;
  } else {
    await supabase
      .from("profiles")
      .update({
        clerk_user_id: clerkUserId,
        name_last_first: nameLastFirst || undefined,
        name_first_last: nameFirstLast || undefined,
        office: reqRow.office || "DNX",
      })
      .eq("id", profileId);
  }

  await supabase.from("user_quotas").upsert(
    {
      user_id: profileId,
      email,
      custom_daily_limit: parsed.data.customDailyLimit ?? null,
      custom_max_reports: parsed.data.customMaxReports ?? null,
      is_blocked: false,
    },
    { onConflict: "user_id" },
  );

  await supabase
    .from("account_requests")
    .update({
      status: "approved",
      clerk_user_id: clerkUserId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", reqRow.id);

  return NextResponse.json({ ok: true, status: "approved", profileId });
}
