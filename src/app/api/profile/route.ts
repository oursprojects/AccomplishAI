import { NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { z } from "zod";
import { isAdminUser } from "@/lib/admin";
import { jsonError, parseJsonBody, safeServerError } from "@/lib/api-utils";
import { ownedTemplateFiles, TEMPLATE_BUCKET } from "@/lib/env";
import { normalizeCalendarDays, parseIsoDate } from "@/lib/internship-calendar";
import { getUser } from "@/lib/supabase/server";

const isoDateStrict = z.string().trim().refine((date) => Boolean(parseIsoDate(date)), "Choose a valid date.");
const calendarDaysSchema = z.array(z.object({
  date: isoDateStrict,
  kind: z.enum(["holiday", "event"]),
  label: z.string().trim().max(80).default(""),
})).max(400);

const isoDateOptional = z
  .union([z.literal(""), z.null(), isoDateStrict])
  .optional()
  .transform((v) => (v ? v : null));

const profileSchema = z.object({
  name_last_first: z.string().trim().max(120),
  name_first_last: z.string().trim().max(120),
  office: z.string().trim().max(80).default("DNX"),
  default_verifier: z.string().trim().max(120).default(""),
  default_daily_hours: z.coerce.number().min(0).max(24).default(8),
  internship_start_date: isoDateOptional,
  target_ojt_hours: z.coerce.number().int().min(40).max(5000).default(486),
  holiday_mondays: z.array(isoDateStrict).max(52).optional(),
  calendar_days: calendarDaysSchema.optional(),
});

export async function GET() {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, name_last_first, name_first_last, office, default_verifier, default_daily_hours, internship_start_date, target_ojt_hours, updated_at",
    )
    .eq("id", user.id)
    .maybeSingle();

  if (error) return safeServerError("api/profile GET", error, "Could not load profile.");
  const holidayMondays = Array.isArray(user.user_metadata?.holiday_mondays)
    ? user.user_metadata.holiday_mondays.filter((v): v is string => typeof v === "string")
    : [];
  return NextResponse.json({
    profile: {
      ...(data ?? {
        id: user.id,
        name_last_first: "",
        name_first_last: "",
        office: "DNX",
        default_verifier: "",
        default_daily_hours: 8,
        internship_start_date: null,
        target_ojt_hours: 486,
      }),
      holiday_mondays: holidayMondays,
      calendar_days: user.user_metadata.calendar_days,
    },
  });
}

export async function PUT(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");

  const body = await parseJsonBody(request, profileSchema, "Invalid profile data.");
  if (body.response) return body.response;

  const existingHolidays = Array.isArray(user.user_metadata?.holiday_mondays)
    ? user.user_metadata.holiday_mondays.filter((v): v is string => typeof v === "string")
    : [];
  const nextHolidays =
    body.data.holiday_mondays !== undefined
      ? Array.from(new Set(body.data.holiday_mondays)).sort()
      : existingHolidays;

  const { data, error } = await supabase
    .from("profiles")
    .upsert(
      {
        id: user.id,
        name_last_first: body.data.name_last_first.toUpperCase(),
        name_first_last: body.data.name_first_last.toUpperCase(),
        office: body.data.office || "DNX",
        default_verifier: body.data.default_verifier.toUpperCase(),
        default_daily_hours: body.data.default_daily_hours,
        internship_start_date: body.data.internship_start_date ?? null,
        target_ojt_hours: body.data.target_ojt_hours,
        ...(body.data.calendar_days !== undefined ? { calendar_days: normalizeCalendarDays(body.data.calendar_days) } : {}),
        ...(body.data.holiday_mondays !== undefined ? { holiday_mondays: nextHolidays } : {}),
      },
      { onConflict: "id" },
    )
    .select(
      "id, name_last_first, name_first_last, office, default_verifier, default_daily_hours, internship_start_date, target_ojt_hours, holiday_mondays, calendar_days, updated_at",
    )
    .single();

  if (error) return safeServerError("api/profile PUT", error, "Could not save profile.");

  const savedHolidays = Array.isArray(data?.holiday_mondays)
    ? data.holiday_mondays.filter((v): v is string => typeof v === "string")
    : nextHolidays;

  return NextResponse.json({ profile: { ...data, holiday_mondays: savedHolidays, calendar_days: normalizeCalendarDays(data?.calendar_days) } });
}

const calendarPatchSchema = z.object({
  internship_start_date: isoDateOptional,
  holiday_mondays: z.array(isoDateStrict).max(52),
  calendar_days: calendarDaysSchema,
});

export async function PATCH(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");

  const body = await parseJsonBody(request, calendarPatchSchema, "Invalid calendar data.");
  if (body.response) return body.response;
  const { error } = await supabase.from("profiles").update({
    ...body.data,
    calendar_days: normalizeCalendarDays(body.data.calendar_days),
  }).eq("id", user.id);
  if (error) return safeServerError("api/profile PATCH", error, "Could not save calendar. Please try again.");
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Unauthorized");
  if (isAdminUser(user)) {
    return jsonError(400, "Primary administrator account cannot be deleted from profile settings.");
  }

  let body: { confirmText?: string } = {};
  try {
    body = (await request.json()) as { confirmText?: string };
  } catch {
    body = {};
  }

  if (body.confirmText !== "DELETE") {
    return jsonError(400, "Type DELETE to confirm permanent account removal.");
  }

  // Remove any template files stored in Supabase Storage
  const { data: tplRows } = await supabase
    .from("templates")
    .select("id, original_path, storage_path")
    .eq("user_id", user.id);

  const storagePaths = ownedTemplateFiles(user.id, tplRows ?? []);
  if (storagePaths.length > 0) {
    await supabase.storage.from(TEMPLATE_BUCKET).remove(storagePaths).catch(() => {});
  }

  if (user.email) {
    await supabase.from("account_requests").delete().eq("email", user.email.toLowerCase());
  }

  const { error: deleteErr } = await supabase.from("profiles").delete().eq("id", user.id);
  if (deleteErr) {
    return safeServerError("api/profile DELETE", deleteErr, "Could not delete your account.");
  }

  if (user.clerkId) {
    try {
      const clerk = await clerkClient();
      await clerk.users.deleteUser(user.clerkId);
    } catch (err) {
      console.warn("[api/profile DELETE clerk]", err);
    }
  }

  return NextResponse.json({ ok: true });
}
