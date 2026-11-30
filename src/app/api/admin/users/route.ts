import { NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { z } from "zod";
import { jsonError, parseJsonBody, safeServerError } from "@/lib/api-utils";
import { getUser } from "@/lib/supabase/server";
import {
  ALLOWED_STT_MODELS,
  ALLOWED_TEXT_MODELS,
  getManilaDayStartIso,
  isAdminEmail,
  isAdminUser,
  loadAdminDashboardData,
} from "@/lib/admin";
import { TEMPLATE_BUCKET } from "@/lib/env";
import { getGroqPoolSnapshot } from "@/lib/ai/rate-limiter";

const textModelIds = ALLOWED_TEXT_MODELS.map((m) => m.id) as [string, ...string[]];
const sttModelIds = ALLOWED_STT_MODELS.map((m) => m.id) as [string, ...string[]];

const optionalIsoDate = z
  .union([
    z.literal(""),
    z.null(),
    z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format."),
  ])
  .optional()
  .transform((v) => (v ? v : null));

const optionalPassword = z
  .union([
    z.literal(""),
    z.null(),
    z.string().min(8, "Password must be at least 8 characters (or leave blank for Google Sign-In).").max(128),
  ])
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined));

const createMemberSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: optionalPassword,
  customDailyLimit: z.coerce.number().int().min(0).max(1000).nullable().optional(),
  customMaxReports: z.coerce.number().int().min(1).max(10000).nullable().optional(),
  nameLastFirst: z.string().trim().max(120).optional(),
  nameFirstLast: z.string().trim().max(120).optional(),
  office: z.string().trim().max(80).optional(),
  defaultVerifier: z.string().trim().max(120).optional(),
  defaultDailyHours: z.coerce.number().min(0).max(24).nullable().optional(),
  targetOjtHours: z.coerce.number().int().min(40).max(5000).nullable().optional(),
  internshipStartDate: optionalIsoDate,
});

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_default_limit"),
    defaultDailyLimit: z.coerce.number().int().min(0).max(1000),
    defaultMaxReports: z.coerce.number().int().min(1).max(10000).nullable().optional(),
  }),
  z.object({
    action: z.literal("update_ai_settings"),
    activeTextModel: z.enum(textModelIds),
    activeSttModel: z.enum(sttModelIds).optional(),
    maxBulletsPerDay: z.coerce.number().int().min(1).max(5),
    maxChatMessages: z.coerce.number().int().min(4).max(60),
    globalRpmLimit: z.coerce.number().int().min(10).max(300),
  }),
  z.object({
    action: z.literal("update_member"),
    userId: z.string().uuid(),
    customDailyLimit: z.coerce.number().int().min(0).max(1000).nullable(),
    customMaxReports: z.coerce.number().int().min(1).max(10000).nullable().optional(),
    isBlocked: z.boolean(),
  }),
  z.object({
    action: z.literal("reset_today"),
    userId: z.string().uuid(),
  }),
]);

const deleteMemberSchema = z.object({
  userId: z.string().uuid(),
});

export async function GET() {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");
  if (!isAdminUser(user)) return jsonError(403, "Forbidden");

  try {
    const data = await loadAdminDashboardData(supabase);
    return NextResponse.json({
      ...data,
      poolStatus: getGroqPoolSnapshot(ALLOWED_TEXT_MODELS.map((m) => m.id)),
    });
  } catch (err) {
    return safeServerError("api/admin/users GET", err, "Failed to load admin data.");
  }
}

export async function POST(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");
  if (!isAdminUser(user)) return jsonError(403, "Forbidden");

  const body = await parseJsonBody(request, createMemberSchema, "Invalid account details.");
  if (body.response) return body.response;

  const {
    email,
    password,
    customDailyLimit,
    customMaxReports,
    nameLastFirst,
    nameFirstLast,
    office,
    defaultVerifier,
    defaultDailyHours,
    targetOjtHours,
    internshipStartDate,
  } = body.data;

  const normalizedEmail = email.toLowerCase();

  try {
    const profileMetadata = {
      name_last_first: (nameLastFirst ?? "").toUpperCase(),
      name_first_last: (nameFirstLast ?? "").toUpperCase(),
      office: office?.trim() || "DNX",
      default_verifier: (defaultVerifier ?? "").toUpperCase(),
      default_daily_hours: defaultDailyHours ?? 8,
      target_ojt_hours: targetOjtHours ?? 486,
      internship_start_date: internshipStartDate ?? null,
    };

    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("id, clerk_user_id")
      .ilike("email", normalizedEmail)
      .maybeSingle();

    const clerk = await clerkClient();
    const existingClerkList = await clerk.users.getUserList({
      emailAddress: [normalizedEmail],
      limit: 1,
    });

    let clerkUser = existingClerkList.data[0] ?? null;

    if (clerkUser) {
      if (password) {
        await clerk.users.updateUser(clerkUser.id, { password });
      }
    } else {
      const nameParts = (nameFirstLast ?? "").trim().split(/\s+/).filter(Boolean);
      const firstName = nameParts.length > 0 ? nameParts.slice(0, -1).join(" ") || nameParts[0] : undefined;
      const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : undefined;

      try {
        clerkUser = await clerk.users.createUser({
          emailAddress: [normalizedEmail],
          ...(password ? { password } : { skipPasswordRequirement: true }),
          ...(firstName ? { firstName } : {}),
          ...(lastName ? { lastName } : {}),
          ...(existingProfile?.id ? { externalId: existingProfile.id } : {}),
        });
      } catch (clerkErr) {
        const msg =
          clerkErr && typeof clerkErr === "object" && "errors" in clerkErr
            ? String(
                ((clerkErr as { errors?: Array<{ longMessage?: string; message?: string }> }).errors?.[0]
                  ?.longMessage ||
                  (clerkErr as { errors?: Array<{ message?: string }> }).errors?.[0]?.message) ??
                  "Could not create Clerk user.",
              )
            : clerkErr instanceof Error
              ? clerkErr.message
              : "Could not create Clerk user.";
        return NextResponse.json({ error: msg }, { status: 400 });
      }
    }

    let profileId = existingProfile?.id ?? null;

    if (profileId) {
      const { error: upErr } = await supabase
        .from("profiles")
        .update({
          clerk_user_id: clerkUser.id,
          email: normalizedEmail,
          ...profileMetadata,
        })
        .eq("id", profileId);
      if (upErr) throw new Error(upErr.message);
    } else {
      const { data: inserted, error: insErr } = await supabase
        .from("profiles")
        .upsert(
          {
            clerk_user_id: clerkUser.id,
            email: normalizedEmail,
            ...profileMetadata,
          },
          { onConflict: "clerk_user_id" },
        )
        .select("id")
        .single();
      if (insErr || !inserted) throw new Error(insErr?.message ?? "Failed to create profile row.");
      profileId = inserted.id;
    }

    if (clerkUser.externalId !== profileId) {
      await clerk.users.updateUser(clerkUser.id, { externalId: profileId }).catch(() => null);
    }

    const { error: quotaErr } = await supabase.from("user_quotas").upsert(
      {
        user_id: profileId,
        email: normalizedEmail,
        custom_daily_limit: customDailyLimit ?? null,
        custom_max_reports: customMaxReports ?? null,
      },
      { onConflict: "user_id" },
    );
    if (quotaErr) throw new Error(quotaErr.message);

    const data = await loadAdminDashboardData(supabase);
    return NextResponse.json({ ...data, needsConfirmWarning: false }, { status: 201 });
  } catch (err) {
    return safeServerError("api/admin/users POST", err, "Failed to create intern account.");
  }
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");
  if (!isAdminUser(user)) return jsonError(403, "Forbidden");

  const bodyParsed = await parseJsonBody(request, patchSchema, "Invalid payload.");
  if (bodyParsed.response) return bodyParsed.response;

  try {
    const body = bodyParsed.data;
    if (body.action === "update_default_limit") {
      const { error } = await supabase
        .from("admin_settings")
        .upsert(
          {
            id: 1,
            default_daily_prompt_limit: body.defaultDailyLimit,
            default_max_reports: body.defaultMaxReports ?? null,
          },
          { onConflict: "id" },
        );
      if (error) throw new Error(error.message);
    } else if (body.action === "update_ai_settings") {
      const { error } = await supabase
        .from("admin_settings")
        .upsert(
          {
            id: 1,
            active_text_model: body.activeTextModel,
            ...(body.activeSttModel ? { active_stt_model: body.activeSttModel } : {}),
            max_bullets_per_day: body.maxBulletsPerDay,
            max_chat_messages: body.maxChatMessages,
            global_rpm_limit: body.globalRpmLimit,
          },
          { onConflict: "id" },
        );
      if (error) throw new Error(error.message);
    } else if (body.action === "update_member") {
      if (body.userId === user.id && body.isBlocked) {
        return jsonError(400, "Admins cannot pause or block their own account.");
      }
      const { error } = await supabase
        .from("user_quotas")
        .update({
          custom_daily_limit: body.customDailyLimit,
          custom_max_reports: body.customMaxReports ?? null,
          is_blocked: body.isBlocked,
        })
        .eq("user_id", body.userId);
      if (error) throw new Error(error.message);
    } else if (body.action === "reset_today") {
      const { error } = await supabase
        .from("prompt_usage_logs")
        .delete()
        .eq("user_id", body.userId)
        .gte("created_at", getManilaDayStartIso());
      if (error) throw new Error(error.message);
    }

    const data = await loadAdminDashboardData(supabase);
    return NextResponse.json({
      ...data,
      poolStatus: getGroqPoolSnapshot(ALLOWED_TEXT_MODELS.map((m) => m.id)),
    });
  } catch (err) {
    return safeServerError("api/admin/users PATCH", err, "Update failed.");
  }
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");
  if (!isAdminUser(user)) return jsonError(403, "Forbidden");

  const parsed = await parseJsonBody(request, deleteMemberSchema, "Invalid delete request.");
  if (parsed.response) return parsed.response;

  const targetId = parsed.data.userId;
  if (targetId === user.id) {
    return jsonError(400, "Admins cannot delete their own account.");
  }

  try {
    const [{ data: profileRow }, { data: quotaRow }, { data: tplRows }] = await Promise.all([
      supabase.from("profiles").select("id, email, clerk_user_id").eq("id", targetId).maybeSingle(),
      supabase.from("user_quotas").select("email").eq("user_id", targetId).maybeSingle(),
      supabase.from("templates").select("original_path, storage_path").eq("user_id", targetId),
    ]);

    const targetEmail = (profileRow?.email ?? quotaRow?.email ?? "").trim().toLowerCase();
    if (!profileRow && !quotaRow) {
      return jsonError(404, "Intern account not found.");
    }
    if (isAdminEmail(targetEmail)) {
      return jsonError(400, "Admin accounts cannot be deleted.");
    }

    // Best-effort cleanup of uploaded template files in Supabase Storage.
    const storagePaths = Array.from(
      new Set(
        (tplRows ?? [])
          .flatMap((t) => [t.original_path, t.storage_path])
          .filter((p): p is string => Boolean(p && p !== "bundled")),
      ),
    );
    if (storagePaths.length > 0) {
      await supabase.storage.from(TEMPLATE_BUCKET).remove(storagePaths).catch(() => null);
    }

    // Remove the Clerk account (matching clerk_user_id first, fallback by email).
    const clerk = await clerkClient();
    const clerkIdsToDelete = new Set<string>();
    if (profileRow?.clerk_user_id) {
      clerkIdsToDelete.add(profileRow.clerk_user_id);
    } else if (targetEmail) {
      const list = await clerk.users.getUserList({ emailAddress: [targetEmail], limit: 3 });
      for (const cu of list.data) {
        clerkIdsToDelete.add(cu.id);
      }
    }

    for (const cid of clerkIdsToDelete) {
      try {
        await clerk.users.deleteUser(cid);
      } catch (clerkErr) {
        const status =
          clerkErr && typeof clerkErr === "object" && "status" in clerkErr
            ? Number((clerkErr as { status?: unknown }).status)
            : 0;
        if (status !== 404) {
          throw clerkErr;
        }
      }
    }

    // Delete profile (ON DELETE CASCADE removes reports, templates, quotas, logs, drafts).
    if (profileRow) {
      const { error: delProfileErr } = await supabase.from("profiles").delete().eq("id", targetId);
      if (delProfileErr) throw new Error(delProfileErr.message);
    } else {
      await supabase.from("prompt_usage_logs").delete().eq("user_id", targetId);
      const { error: delQuotaErr } = await supabase.from("user_quotas").delete().eq("user_id", targetId);
      if (delQuotaErr) throw new Error(delQuotaErr.message);
    }

    const data = await loadAdminDashboardData(supabase);
    return NextResponse.json({
      ...data,
      poolStatus: getGroqPoolSnapshot(ALLOWED_TEXT_MODELS.map((m) => m.id)),
    });
  } catch (err) {
    return safeServerError("api/admin/users DELETE", err, "Failed to delete intern account.");
  }
}
