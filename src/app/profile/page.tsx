import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getFastUser } from "@/lib/supabase/server";
import { getUserQuotaStatus } from "@/lib/admin";
import { normalizeHolidayMondays } from "@/lib/internship-calendar";
import { AppShell } from "@/components/AppShell";
import { currentUser } from "@clerk/nextjs/server";
import { ProfileForm } from "@/components/ProfileForm";
import { LocalChatGptPanel } from "@/components/LocalChatGptPanel";
import { PersonalGroqPanel } from "@/components/PersonalGroqPanel";
import { AccountSecurityPanel, type ConnectedGoogleInfo } from "@/components/AccountSecurityPanel";
import SubpageLoading from "./loading";

async function ProfileContent() {
  await connection();
  const { supabase, user } = await getFastUser();
  if (!user) redirect("/login");

  const [{ data }, quota] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "name_last_first, name_first_last, office, default_verifier, default_daily_hours, internship_start_date, target_ojt_hours",
      )
      .eq("id", user.id)
      .maybeSingle(),
    getUserQuotaStatus(supabase, user.id, user.email),
  ]);

  const initial = {
    ...(data ?? {
      name_last_first: "",
      name_first_last: "",
      office: "DNX",
      default_verifier: "",
      default_daily_hours: 8,
      internship_start_date: null,
      target_ojt_hours: 486,
    }),
    calendar_days: user.user_metadata.calendar_days,
    holiday_mondays: normalizeHolidayMondays(user.user_metadata?.holiday_mondays),
  };

  const clerkUser = await currentUser();
  const googleAccount = clerkUser?.externalAccounts?.find(
    (acc) => acc.provider === "google" || acc.provider === "oauth_google",
  );
  const connectedGoogle: ConnectedGoogleInfo | null = googleAccount
    ? {
        email: googleAccount.emailAddress || user.email || "",
        displayName:
          [googleAccount.firstName, googleAccount.lastName].filter(Boolean).join(" ").trim() ||
          [clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(" ").trim() ||
          "Google Account",
        imageUrl: googleAccount.imageUrl || null,
        verified: googleAccount.verification?.status === "verified",
      }
    : null;

  return (
    <AppShell userEmail={user.email ?? ""} quota={quota}>
      <div className="workspace-page">
        <PersonalGroqPanel />
        <LocalChatGptPanel />
        <ProfileForm initial={initial} />
        <AccountSecurityPanel
          connectedGoogle={connectedGoogle}
          userEmail={user.email ?? ""}
          isAdmin={quota.isAdmin}
        />
      </div>
    </AppShell>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={<SubpageLoading />}>
      <ProfileContent />
    </Suspense>
  );
}
