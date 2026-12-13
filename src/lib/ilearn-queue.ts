import "server-only";
import { createAdminClient, type AppSessionUser } from "./supabase/server";
import { readCloud, seal, unseal, receipt } from "./ilearn-cloud";
import { ilearnAssignment, IlearnError } from "./ilearn-service";
import { reportMonday } from "./ilearn";
import { getNonWorkingWeekMondays, normalizeCalendarDays, resolveWeekNumber } from "./internship-calendar";
import { reportDataSchema } from "./report-schema";
import { isReportReady } from "./ojt-progress";

type Approval = {
  revision: string;
  monday: string;
  assignmentId: number;
  moduleId: number;
  studentId: number;
  filename: string;
  pdf: string;
  due: number;
};
const table = () => createAdminClient().from("ilearn_queue");

export async function jobs(uid: string) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const { data, error } = await table()
    .select("report_id,week,run_at,state")
    .eq("user_id", uid)
    .order("run_at", { ascending: false });
  if (!error) return data;
}

export async function cancelJobs(uid: string, report?: string) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  let query = table().delete().eq("user_id", uid).neq("state", "checking");
  if (report) query = query.eq("report_id", report);
  const { error, data } = await query.select("report_id");
  if (report && (error || !data?.length))
    throw new IlearnError("Refresh the hub. This job may already be processing.");
}

export async function schedule(
  user: AppSessionUser,
  sourceId: string,
  report: string,
  week: number,
  at: number,
  approval: Approval,
) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY)
    throw new IlearnError("Scheduling isn’t configured. Use Submit now.");
  if (
    !Number.isFinite(at) ||
    at < Date.now() + 15 * 60000 ||
    at > Date.now() + 7 * 86400000 ||
    (approval.due > 0 && at > approval.due * 1000 - 3600000)
  )
    throw new IlearnError("Choose a time 15 minutes to 7 days ahead, at least an hour before the deadline.");
  const payload = await seal(user.clerkId, "job:" + report + ":" + sourceId, approval);
  const { error } = await table().insert({
    report_id: report,
    user_id: user.id,
    connection_id: sourceId,
    week,
    run_at: new Date(at).toISOString(),
    payload,
  });
  if (error) throw new IlearnError("Couldn’t schedule. Check existing jobs in iLearn before trying again.");
}

export async function runJob(report: string) {
  const now = new Date().toISOString();
  // Only one worker can take a job. Remove the stored PDF at claim time.
  const { data: job } = await table()
    .select("*")
    .eq("report_id", report)
    .eq("state", "scheduled")
    .lte("run_at", now)
    .maybeSingle();
  if (!job?.payload) return;
  const { data: claimed } = await table()
    .update({ state: "checking", payload: null, updated_at: now })
    .eq("report_id", report)
    .eq("connection_id", job.connection_id)
    .eq("run_at", job.run_at)
    .eq("updated_at", job.updated_at)
    .eq("state", "scheduled")
    .select("report_id")
    .maybeSingle();
  if (!claimed) return;
  let state = "verify";
  let clerkId: string | undefined;
  try {
    const db = createAdminClient();
    const [{ data: profile }, { data: row }] = await Promise.all([
      db
        .from("profiles")
        .select("clerk_user_id,internship_start_date,holiday_mondays,calendar_days")
        .eq("id", job.user_id)
        .maybeSingle(),
      db
        .from("reports")
        .select("structured_data,updated_at")
        .eq("user_id", job.user_id)
        .eq("id", report)
        .maybeSingle(),
    ]);
    if (!profile?.clerk_user_id || !row) {
      state = "cancelled";
      return;
    }
    clerkId = profile.clerk_user_id;
    const { data: quota, error } = await db
      .from("user_quotas")
      .select("is_blocked")
      .eq("user_id", job.user_id)
      .maybeSingle();
    if (error || quota?.is_blocked) {
      state = "cancelled";
      return;
    }
    const source = await readCloud(clerkId, "ilearnSource");
    if (source?.kind !== "account" || source.profile !== job.user_id || source.id !== job.connection_id) {
      state = "cancelled";
      return;
    }
    const a = (await unseal(clerkId, "job:" + report + ":" + source.id, job.payload)) as Approval;
    const d = reportDataSchema.parse(row.structured_data);
    const holidays = getNonWorkingWeekMondays(
      profile.holiday_mondays,
      normalizeCalendarDays(profile.calendar_days),
    );
    if (
      row.updated_at !== a.revision ||
      reportMonday(d.date_from, d.date_to) !== a.monday ||
      !isReportReady(d) ||
      resolveWeekNumber(profile.internship_start_date, d.date_from, holidays) !== job.week ||
      a.studentId !== source.student
    ) {
      state = "changed";
      return;
    }
    if (Date.now() - Date.parse(job.run_at) > 3600000 || (a.due && a.due * 1000 <= Date.now())) {
      state = "expired";
      return;
    }
    const file = new File([Buffer.from(a.pdf, "base64")], a.filename, { type: "application/pdf" });
    const result = await ilearnAssignment(source.value, job.week, a.monday, {
      file,
      studentId: a.studentId,
      assignmentId: a.assignmentId,
      moduleId: a.moduleId,
      expectedDue: a.due,
    });
    state =
      result.state === "submitted" || result.state === "existing"
        ? result.state
        : result.state === "savedDraft" || result.state === "draft"
          ? "draft"
          : "verify";
  } catch {
    state = "verify";
  } finally {
    await table()
      .update({ state, updated_at: new Date().toISOString() })
      .eq("report_id", report)
      .eq("state", "checking");
    if (clerkId)
      await receipt(
        clerkId,
        job.connection_id,
        state === "submitted"
          ? "iLearn confirmed your scheduled submission."
          : "Check your scheduled report in AccomplishAI.",
      ).catch(() => {});
  }
}
export async function processDue() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
  await table()
    .update({ state: "verify" })
    .eq("state", "checking")
    .lt("updated_at", new Date(Date.now() - 10 * 60000).toISOString());
  const { data } = await table()
    .select("report_id")
    .eq("state", "scheduled")
    .lte("run_at", new Date().toISOString())
    .order("run_at")
    .limit(2);
  await Promise.all((data ?? []).map((r) => runJob(r.report_id)));
  return data?.length === 2;
}
