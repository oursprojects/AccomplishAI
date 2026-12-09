import "server-only";
import { cache } from "react";
import { auth, currentUser } from "@clerk/nextjs/server";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { publicEnv } from "@/lib/env";
import { normalizeCalendarDays, normalizeHolidayMondays, type CalendarDay } from "@/lib/internship-calendar";

export interface AppSessionUser {
  id: string;
  clerkId: string;
  email?: string;
  email_confirmed_at: string | null;
  user_metadata: {
    holiday_mondays: string[];
    calendar_days: CalendarDay[];
    [key: string]: unknown;
  };
}

export type FastSessionUser = AppSessionUser;

function parseVerifiedClaimEmail(
  sessionClaims: Record<string, unknown> | null | undefined,
): { email?: string; verified: boolean; known: boolean } {
  if (!sessionClaims) return { verified: false, known: false };
  const rawEmail = typeof sessionClaims.email === "string" ? sessionClaims.email.trim().toLowerCase() : "";
  const rawVerified = sessionClaims.email_verified;
  const verified =
    rawVerified === true ||
    rawVerified === "true" ||
    rawVerified === 1 ||
    rawVerified === "1";

  return {
    email: rawEmail || undefined,
    verified,
    known: Boolean(rawEmail) && rawVerified !== undefined,
  };
}

function createAnonClient(): SupabaseClient<Database> {
  return createSupabaseClient<Database>(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function createAuthenticatedClient(clerkToken: string | null): SupabaseClient<Database> {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceRoleKey) {
    return createSupabaseClient<Database>(publicEnv.supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  return createSupabaseClient<Database>(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => clerkToken,
  });
}

/**
 * Creates a server-side Supabase client backed by Clerk authentication:
 * - Uses SUPABASE_SERVICE_ROLE_KEY on the server when configured (queries remain strictly scoped to verified user.id).
 * - Falls back to NEXT_PUBLIC_SUPABASE_ANON_KEY + Clerk Third-Party Auth JWT accessToken + Postgres RLS otherwise.
 */
export const createClient = cache(async function createClient(): Promise<SupabaseClient<Database>> {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceRoleKey) {
    return createAuthenticatedClient(null);
  }
  const session = await auth();
  const token = (await session.getToken()) ?? null;
  return createAuthenticatedClient(token);
});

/** Creates a synchronous Supabase client using the server service role key for privileged operations. */
export function createAdminClient(): SupabaseClient<Database> {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceRoleKey) {
    return createSupabaseClient<Database>(publicEnv.supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return createAnonClient();
}

interface ResolvedIdentity {
  clerkId: string;
  token: string | null;
  email?: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
}

async function resolveClerkIdentity(preferFastClaims: boolean): Promise<ResolvedIdentity | null> {
  const session = await auth();
  if (!session.userId) return null;

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const token = serviceRoleKey ? null : ((await session.getToken()) ?? null);

  const claims = parseVerifiedClaimEmail(
    session.sessionClaims as Record<string, unknown> | null | undefined,
  );

  if (preferFastClaims && claims.known && claims.email && claims.verified) {
    return {
      clerkId: session.userId,
      token,
      email: claims.email,
      emailVerified: true,
      firstName: "",
      lastName: "",
    };
  }

  const clerkUser = await currentUser();
  if (!clerkUser) {
    if (!claims.email) return null;
    return {
      clerkId: session.userId,
      token,
      email: claims.email,
      emailVerified: claims.verified,
      firstName: "",
      lastName: "",
    };
  }

  const primaryEmail =
    clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId) ??
    clerkUser.emailAddresses[0];
  const email = primaryEmail?.emailAddress?.trim().toLowerCase() || claims.email;
  const emailVerified =
    primaryEmail?.verification?.status === "verified" || (Boolean(email) && claims.verified);

  return {
    clerkId: clerkUser.id,
    token,
    email,
    emailVerified,
    firstName: clerkUser.firstName?.trim() ?? "",
    lastName: clerkUser.lastName?.trim() ?? "",
  };
}

async function resolveOrProvisionProfile(
  supabase: SupabaseClient<Database>,
  identity: ResolvedIdentity,
): Promise<{ id: string; email: string | null; holiday_mondays: unknown; calendar_days: unknown } | null> {
  const isOwnerAdmin =
    Boolean(identity.emailVerified && identity.email) &&
    identity.email === "mikorynosantiago@gmail.com";

  async function isBlockedByPendingOrRejectedRequest(emailToCheck?: string): Promise<boolean> {
    if (isOwnerAdmin || !emailToCheck) return false;
    const normalized = emailToCheck.trim().toLowerCase();
    try {
      if (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
        const checkClient = createAdminClient();
        const { data: reqRow } = await checkClient
          .from("account_requests")
          .select("status")
          .eq("email", normalized)
          .maybeSingle();
        return reqRow?.status === "pending" || reqRow?.status === "rejected";
      }
      const { data: statusText } = await supabase.rpc("get_account_request_status", {
        p_email: normalized,
      });
      return statusText === "pending" || statusText === "rejected";
    } catch {
      return false;
    }
  }

  const { data: existingByClerk, error: lookupErr } = await supabase
    .from("profiles")
    .select("id, email, holiday_mondays, calendar_days")
    .eq("clerk_user_id", identity.clerkId)
    .maybeSingle();

  if (lookupErr) {
    throw new Error(lookupErr.message);
  }
  if (existingByClerk) {
    const emailForCheck = identity.email ?? existingByClerk.email ?? undefined;
    if (await isBlockedByPendingOrRejectedRequest(emailForCheck)) {
      return null;
    }
    if (!existingByClerk.email && identity.email && identity.emailVerified && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      await supabase
        .from("profiles")
        .update({ email: identity.email })
        .eq("id", existingByClerk.id);
    }
    return existingByClerk;
  }

  // Not yet linked in Supabase: ensure we have full Google/Clerk profile attributes (first/last name, verified email)
  if (!identity.firstName && !identity.lastName) {
    const clerkUser = await currentUser().catch(() => null);
    if (clerkUser) {
      identity.firstName = clerkUser.firstName?.trim() ?? "";
      identity.lastName = clerkUser.lastName?.trim() ?? "";
      const primaryEmail =
        clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId) ??
        clerkUser.emailAddresses[0];
      if (!identity.email && primaryEmail?.emailAddress) {
        identity.email = primaryEmail.emailAddress.trim().toLowerCase();
      }
      if (!identity.emailVerified && primaryEmail?.verification?.status === "verified") {
        identity.emailVerified = true;
      }
    }
  }

  const recheckedOwnerAdmin =
    Boolean(identity.emailVerified && identity.email) &&
    identity.email === "mikorynosantiago@gmail.com";

  // Non-service-role path: never auto-provision unapproved interns via sync_clerk_profile
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    if (recheckedOwnerAdmin) {
      const { data: synced, error: rpcErr } = await supabase.rpc("sync_clerk_profile", {
        p_first_name: identity.firstName,
        p_last_name: identity.lastName,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message);
      }
      return synced
        ? { id: synced.id, email: synced.email, holiday_mondays: synced.holiday_mondays, calendar_days: synced.calendar_days }
        : null;
    }
    if (identity.email && identity.emailVerified) {
      if (await isBlockedByPendingOrRejectedRequest(identity.email)) {
        return null;
      }
      const { data: preApproved } = await supabase
        .from("profiles")
        .select("id, email, holiday_mondays, calendar_days")
        .ilike("email", identity.email)
        .maybeSingle();
      if (preApproved) return preApproved;
    }
    return null;
  }

  // Service-role path: safely link an unlinked pre-existing verified email profile unless blocked by pending/rejected request
  if (identity.email && identity.emailVerified) {
    if (await isBlockedByPendingOrRejectedRequest(identity.email)) {
      return null;
    }

    const { data: existingByEmail } = await supabase
      .from("profiles")
      .select("id, clerk_user_id, email, holiday_mondays, calendar_days")
      .ilike("email", identity.email)
      .maybeSingle();

    if (existingByEmail && !existingByEmail.clerk_user_id) {
      const { data: linked } = await supabase
        .from("profiles")
        .update({
          clerk_user_id: identity.clerkId,
          email: identity.email,
        })
        .eq("id", existingByEmail.id)
        .select("id, email, holiday_mondays, calendar_days")
        .single();

      await supabase.from("user_quotas").upsert(
        {
          user_id: existingByEmail.id,
          email: identity.email,
        },
        { onConflict: "user_id" },
      );

      if (linked) return linked;
    }
  }

  // Only auto-provision a brand-new profile for the primary administrator email.
  // All intern accounts must exist in `profiles` via Admin creation or approved request.
  if (!recheckedOwnerAdmin) {
    return null;
  }

  const upperFirstLast = [identity.firstName, identity.lastName]
    .filter(Boolean)
    .join(" ")
    .trim()
    .toUpperCase();
  const upperLastFirst =
    identity.lastName && identity.firstName
      ? `${identity.lastName}, ${identity.firstName}`.toUpperCase()
      : "";

  const { data: created, error: createErr } = await supabase
    .from("profiles")
    .insert({
      clerk_user_id: identity.clerkId,
      email: identity.emailVerified && identity.email ? identity.email : null,
      name_last_first: upperLastFirst,
      name_first_last: upperFirstLast,
    })
    .select("id, email, holiday_mondays, calendar_days")
    .single();

  if (createErr || !created) {
    // Handle race where a parallel request just created the row
    const { data: raced } = await supabase
      .from("profiles")
      .select("id, email, holiday_mondays, calendar_days")
      .eq("clerk_user_id", identity.clerkId)
      .maybeSingle();
    if (raced) return raced;

    throw new Error(
      createErr?.code === "23503"
        ? "Database migration pending: run supabase/migrations/0015_clerk_auth_bridge_fks.sql in Supabase SQL Editor to allow new Clerk accounts."
        : (createErr?.message ?? "Failed to initialize user profile."),
    );
  }

  await supabase.from("user_quotas").upsert(
    {
      user_id: created.id,
      email: identity.emailVerified && identity.email ? identity.email : "",
    },
    { onConflict: "user_id" },
  );

  return created;
}

async function resolveSession(preferFastClaims: boolean): Promise<{
  supabase: SupabaseClient<Database>;
  user: AppSessionUser | null;
}> {
  const identity = await resolveClerkIdentity(preferFastClaims);
  if (!identity) {
    return { supabase: createAnonClient(), user: null };
  }

  const supabase = createAuthenticatedClient(identity.token);
  const profile = await resolveOrProvisionProfile(supabase, identity);
  if (!profile) {
    return { supabase, user: null };
  }

  const resolvedEmail = (identity.email ?? profile.email ?? undefined)?.toLowerCase();
  const holidayMondays = normalizeHolidayMondays(profile.holiday_mondays);

  return {
    supabase,
    user: {
      id: profile.id,
      clerkId: identity.clerkId,
      email: resolvedEmail,
      email_confirmed_at: identity.emailVerified ? "clerk-verified" : null,
      user_metadata: {
        holiday_mondays: holidayMondays,
        calendar_days: normalizeCalendarDays(profile.calendar_days),
      },
    },
  };
}

/** Returns the signed-in user (validated via Clerk + synced Supabase profile UUID) or null. */
export const getUser = cache(async function getUser() {
  return resolveSession(false);
});

/** Fast session reader for Server Component page renders (uses local Clerk JWT claims when present). */
export const getFastUser = cache(async function getFastUser(): Promise<{
  supabase: SupabaseClient<Database>;
  user: FastSessionUser | null;
}> {
  return resolveSession(true);
});
