import { auth } from "@clerk/nextjs/server";
import { hkdfSync } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { readCloud, receipt } from "@/lib/ilearn-cloud";
import { jobs, schedule } from "@/lib/ilearn-queue";
import { reportMonday, validCourseName } from "@/lib/ilearn";
import { IlearnError, ilearnAccount, ilearnAssignment } from "@/lib/ilearn-service";
import { getNonWorkingWeekMondays, resolveWeekNumber } from "@/lib/internship-calendar";
import { isReportReady } from "@/lib/ojt-progress";
import { reportDataSchema } from "@/lib/report-schema";

const cookieName = "accomplish-ilearn";
const lifetime = 8 * 3600;
const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const requestSchema = z.object({
  reportId: z.string().uuid(),
  revision: z.string().min(1),
  week: z.coerce.number().int().positive(),
});
const targetSchema = z.object({
  name: z.string().refine(validCourseName),
  assignmentId: z.coerce.number().int().positive(),
  moduleId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive(),
  confirm: z.literal("submit"),
});
function sessionKey(session: string) {
  const secret = process.env.ILEARN_SESSION_SECRET || process.env.PERSONAL_GROQ_ENCRYPTION_KEY;
  if (!secret || secret.length < 32)
    throw new IlearnError("The administrator needs to configure an iLearn session key.", 503);
  return new Uint8Array(hkdfSync("sha256", secret, session, "accomplish:ilearn:session:v1", 32));
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin)
    return respond({ error: "Open My Reports to use iLearn." }, 403);
  const cookie = {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "strict" as const,
    path: "/api/ilearn",
  };
  const clear = (response: NextResponse) => {
    response.cookies.set(cookieName, "", { ...cookie, maxAge: 0 });
    return response;
  };
  try {
    const { sessionId } = await auth();
    const { supabase, user } = await getUser();
    if (!user || !sessionId) return respond({ error: "Sign in again to use iLearn." }, 401);
    if (Number(request.headers.get("content-length")) > 4300000)
      return respond({ error: "Download this large PDF and upload it on iLearn." }, 413);
    const form = await request.formData();
    const action = form.get("action");
    if (form.has("username") || form.has("password"))
      return respond({ error: "Use the iLearn sign-in form." }, 400);
    if (action === "disconnect") return clear(respond({ connected: false }));
    const key = sessionKey(sessionId);
    if (action === "connect") {
      const login = z
        .string()
        .regex(/^[a-zA-Z0-9]{32}$/)
        .safeParse(form.get("token"));
      if (!login.success) return respond({ error: "Sign in to iLearn again." }, 400);
      const account = await ilearnAccount(login.data);
      const value = await new EncryptJWT({ token: login.data, student: account.fullname })
        .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
        .setSubject(user.id)
        .setAudience("course-407")
        .setExpirationTime("8h")
        .encrypt(key);
      const response = respond({ connected: true, student: account.fullname });
      response.cookies.set(cookieName, value, { ...cookie, maxAge: lifetime });
      return response;
    }
    let student: string | undefined;
    let token: string | undefined;
    const encrypted = request.cookies.get(cookieName)?.value;
    if (encrypted) {
      try {
        const { payload } = await jwtDecrypt(encrypted, key, { subject: user.id, audience: "course-407" });
        if (typeof payload.student === "string") student = payload.student;
        if (typeof payload.token === "string") token = payload.token;
      } catch {
        /* Session changed or expired. */
      }
    }
    const source = user.clerkId ? await readCloud(user.clerkId, "ilearnSource") : undefined;
    const saved = source?.kind === "account" && source.profile === user.id;
    if (saved) token = source.value;
    const queue = saved ? await jobs(user.id) : undefined;
    if (action === "session")
      return respond({
        connected: Boolean(token),
        student: saved ? undefined : student,
        saved,
        scheduling: !!queue,
      });
    if (action !== "check" && action !== "submit" && action !== "schedule")
      return respond({ error: "Unknown iLearn action." }, 400);
    const fields = Object.fromEntries(form);
    const input = requestSchema.safeParse(fields);
    if (!input.success) return respond({ error: "Check the saved report and week number." }, 400);
    const data = input.data;
    if (!token) return clear(respond({ error: "Reconnect your iLearn account." }, 403));
    const [row, profile] = await Promise.all([
      supabase
        .from("reports")
        .select("structured_data, updated_at")
        .eq("id", data.reportId)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase.from("profiles").select("internship_start_date").eq("id", user.id).maybeSingle(),
    ]);
    if (!row.data || row.data.updated_at !== data.revision)
      return respond({ error: "This report changed. Reload My Reports before submitting." }, 409);
    const report = reportDataSchema.parse(row.data.structured_data);
    const holidays = getNonWorkingWeekMondays(
      user.user_metadata.holiday_mondays,
      user.user_metadata.calendar_days,
    );
    const week = resolveWeekNumber(profile.data?.internship_start_date, report.date_from, holidays);
    const monday = reportMonday(report.date_from, report.date_to);
    if (!monday || !isReportReady(report) || week !== data.week)
      return respond({ error: "Check your saved report dates, hours and internship calendar." }, 409);
    let upload;
    const pending = queue?.find(
      (j) => j.report_id === data.reportId && (j.state === "scheduled" || j.state === "checking"),
    );
    if (action === "submit" || action === "schedule") {
      if (pending) return respond({ error: "Already scheduled. Review or cancel this job in iLearn first." }, 409);
      const target = targetSchema.safeParse(fields);
      const file = form.get("pdf");
      if (
        !target.success ||
        !(file instanceof File) ||
        file.type !== "application/pdf" ||
        file.size > 4 * 1024 * 1024 ||
        file.name !== `W${week}_${target.data.name}.pdf` ||
        (await file.slice(0, 5).text()) !== "%PDF-"
      ) {
        return respond({ error: "Check the PDF name and size. Direct submission supports PDFs up to 4 MB." }, 400);
      }
      if (action === "schedule") {
        if (!saved || !queue || form.get("approveSchedule") !== "yes")
          return respond({ error: "Connect your account in the iLearn hub before scheduling." }, 403);
        const current = await ilearnAssignment(token, week, monday);
        if (
          current.state !== "ready" ||
          current.studentId !== source.student ||
          current.studentId !== target.data.studentId ||
          current.assignmentId !== target.data.assignmentId ||
          current.moduleId !== target.data.moduleId ||
          String(current.due) !== form.get("due")
        )
          return respond({ error: "The assignment changed. Refresh and review it again." }, 409);
        await schedule(user, source.id, data.reportId, week, Number(form.get("at")), {
          revision: data.revision,
          monday,
          filename: file.name,
          pdf: Buffer.from(await file.arrayBuffer()).toString("base64"),
          studentId: current.studentId,
          assignmentId: current.assignmentId,
          moduleId: current.moduleId,
          due: current.due,
        });
        return respond({ connected: true, result: current, pending: true });
      }
      upload = { ...target.data, file };
    }
    const result = await ilearnAssignment(token, week, monday, upload);
    if (saved && result.state === "submitted")
      await receipt(user.clerkId, source.id, "iLearn confirmed your report submission.").catch(() => {});
    return respond({ result, connected: true, pending: !!pending });
  } catch (err) {
    if (err instanceof IlearnError) {
      const response = respond({ error: err.message }, err.status);
      return err.status === 403 ? clear(response) : response;
    }
    return respond(
      {
        error:
          "Couldn’t verify the response from iLearn. Open the assignment to check its status before retrying.",
      },
      502,
    );
  }
}
