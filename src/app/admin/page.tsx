import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { ALLOWED_TEXT_MODELS, getUserQuotaStatus, isAdminUser, loadAdminDashboardData } from "@/lib/admin";
import { getAiProvidersConfig } from "@/lib/ai-providers-server";
import { getGroqPoolSnapshot } from "@/lib/ai/rate-limiter";
import { getUser } from "@/lib/supabase/server";
import { AppShell } from "@/components/AppShell";
import { AdminClient } from "@/components/AdminClient";
import { AdminRequestsAndProviders, type AccountRequestRow } from "@/components/AdminRequestsAndProviders";
import AdminLoading from "./loading";

async function AdminContent() {
  await connection();
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  if (!isAdminUser(user)) redirect("/");

  const [dashboard, quota, providersConfig, reqRes] = await Promise.all([
    loadAdminDashboardData(supabase),
    getUserQuotaStatus(supabase, user.id, user.email),
    getAiProvidersConfig(supabase, { sanitizeForClient: true, skipCache: true }),
    supabase.from("account_requests").select("*").order("created_at", { ascending: false }),
  ]);

  const requestsSchemaReady = !reqRes.error || reqRes.error.code !== "42P01";
  const requestsError =
    reqRes.error && reqRes.error.code !== "42P01" ? reqRes.error.message : null;
  const initialRequests: AccountRequestRow[] = (reqRes.data ?? []) as AccountRequestRow[];
  const poolStatus = getGroqPoolSnapshot(ALLOWED_TEXT_MODELS.map((m) => m.id));

  return (
    <AppShell userEmail={user.email ?? ""} quota={quota}>
      <div className="mx-auto max-w-6xl space-y-6 pb-8">
        <AdminRequestsAndProviders
          key={initialRequests.map((r) => `${r.id}:${r.status}`).join("|")}
          initialRequests={initialRequests}
          requestsSchemaReady={requestsSchemaReady}
          requestsError={requestsError}
          initialProvidersConfig={providersConfig}
        />
        <AdminClient
          key={dashboard.members.map((m) => m.userId).join(",")}
          initialAiSettings={dashboard.aiSettings}
          initialMembers={dashboard.members}
          initialUsageMonitor={dashboard.usageMonitor}
          initialPoolStatus={poolStatus}
        />
      </div>
    </AppShell>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<AdminLoading />}>
      <AdminContent />
    </Suspense>
  );
}
