import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getFastUser } from "@/lib/supabase/server";
import { listSavedReports } from "@/lib/supabase/report-list";
import { isAdminUser, getUserQuotaStatus } from "@/lib/admin";
import { getNonWorkingWeekMondays, resolveWeekNumber } from "@/lib/internship-calendar";
import { reportMonday } from "@/lib/ilearn";
import type { ReportData } from "@/lib/report-schema";
import { browserConfig, serverConfig } from "@/lib/ilearn-browser-config";
import { AppShell } from "@/components/AppShell";
import { IlearnHub } from "@/components/IlearnHub";
import Loading from "../loading";

async function browserModeForOwner(uid: string) {
  if (serverConfig()) return "ready" as const;
  const saved = await browserConfig(uid).catch(() => undefined);
  return saved ? ("saved" as const) : ("setup" as const);
}

async function Hub() {
  await connection();
  const { user, supabase } = await getFastUser();
  if (!user) redirect("/login");
  const [quota, rows, { data }, browserMode] = await Promise.all([
    getUserQuotaStatus(supabase, user.id, user.email),
    listSavedReports(supabase, user.id),
    supabase.from("profiles").select("internship_start_date").eq("id", user.id).maybeSingle(),
    isAdminUser(user) ? browserModeForOwner(user.clerkId) : undefined,
  ]);
  const holidays = getNonWorkingWeekMondays(user.user_metadata.holiday_mondays, user.user_metadata.calendar_days);
  const reports = rows.flatMap((row) => {
    const d = row.structured_data as Partial<ReportData> | null;
    const week = resolveWeekNumber(data?.internship_start_date, d?.date_from ?? "", holidays);
    const monday = reportMonday(d?.date_from, d?.date_to);
    return week && monday ? [{ id: row.id, week, monday }] : [];
  });
  return (
    <AppShell quota={quota} userEmail={user.email ?? ""}>
      <IlearnHub reports={reports} browserMode={browserMode} />
    </AppShell>
  );
}
export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <Hub />
    </Suspense>
  );
}
