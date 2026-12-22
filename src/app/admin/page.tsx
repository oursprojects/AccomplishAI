import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { ALLOWED_TEXT_MODELS, getUserQuotaStatus, isAdminUser, loadAdminDashboardData } from "@/lib/admin";
import { getAiProvidersConfig } from "@/lib/ai-providers-server";
import { getGroqPoolSnapshot } from "@/lib/ai/rate-limiter";
import { getUser } from "@/lib/supabase/server";
import { PageHeading } from "@/components/ui/page-heading";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/AppShell";
import { AdminClient } from "@/components/AdminClient";
import { AdminRequestsAndProviders, type AccountRequestRow } from "@/components/AdminRequestsAndProviders";
import AdminLoading from "./loading";

async function AdminContent() {
  await connection();
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  if (!isAdminUser(user)) {
    return (
      <AppShell userEmail={user.email ?? ""}>
        <section className="workspace-surface mx-auto max-w-xl p-6 sm:p-9">
          <h1 className="text-2xl font-semibold">Admin access required</h1>
          <p className="mt-2 text-sm text-secondary-ink">This page is available to workspace administrators. Contact your administrator if you need access.</p>
          <Button asChild className="mt-5"><Link href="/">Back to My Reports</Link></Button>
        </section>
      </AppShell>
    );
  }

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
      <div className="workspace-page admin-journal grid-cols-1">
        <PageHeading title="Administration" description="Manage access requests, AI connections, and workspace limits." />
        <nav aria-label="Administration sections" className="flex flex-wrap gap-x-6 text-sm font-semibold text-brand-strong">
          <a href="#requests" className="py-2 hover:underline">Access requests</a>
          <a href="#members" className="py-2 hover:underline">Members</a>
          <a href="#providers" className="py-2 hover:underline">AI connections</a>
          <a href="#limits" className="py-2 hover:underline">Default limits</a>
          <a href="#usage" className="py-2 hover:underline">API usage</a>
        </nav>
        <AdminRequestsAndProviders
          key={initialRequests.map((r) => `${r.id}:${r.status}`).join("|")}
          initialRequests={initialRequests}
          requestsSchemaReady={requestsSchemaReady}
          requestsError={requestsError}
          initialProvidersConfig={providersConfig}
          serverFreeAI={Boolean(process.env.FREEAI_API_KEY?.trim())}
          canRouteSavedProviders={Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())}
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
