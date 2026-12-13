import "server-only";
import ICAL from "ical.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { IlearnError, ilearnAccount, service } from "./ilearn-service";
import { SCHOOL, schoolLink, type Details, type Activity, type HubData } from "./ilearn-hub";

export type Source = { kind: "calendar" | "account"; value: string; id: string };
const clean = (s: string) =>
  s
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&nbsp;", " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
const id = z.number().int().positive();
const invalidCalendar =
  "Use your private iLearn calendar export link from Get URL address. Choose All events and a rolling date range.";

export function feedUrl(input: string) {
  const u = URL.parse(input);
  if (!u || u.origin !== SCHOOL || u.username || u.password || u.pathname !== "/calendar/export_execute.php")
    throw new IlearnError(invalidCalendar);
  const p = u.searchParams;
  const auth = p.get("authtoken") || "";
  if (!/^[a-zA-Z0-9]{16,128}$/.test(auth) || !(p.get("username") || /^[1-9]\d*$/.test(p.get("userid") ?? "")))
    throw new IlearnError(invalidCalendar);
  const url = new URL("/calendar/export_execute.php", SCHOOL);
  for (const key of ["userid", "username", "authtoken", "preset_what", "preset_time"]) {
    const value = p.get(key);
    if (value && value.length <= 128) url.searchParams.set(key, value);
  }
  return url;
}

export function parseCalendar(text: string): HubData {
  if (!text.trimStart().startsWith("BEGIN:VCALENDAR") || !text.includes("END:VCALENDAR"))
    throw new IlearnError("iLearn didn’t return a calendar. Get a new export link on iLearn.", 403);
  const calendar = new ICAL.Component(ICAL.parse(text.trim()));
  const courses = new Map<string, string>();
  const items: Activity[] = [];
  for (const event of calendar.getAllSubcomponents("vevent")) {
    const value = (key: string) => String(event.getFirstPropertyValue(key) ?? "");
    if (value("status") === "CANCELLED") continue;
    const start = event.getFirstPropertyValue("dtstart");
    if (!(start instanceof ICAL.Time)) continue;
    const due = start.toUnixTime() - (start.zone.tzid === "floating" ? 8 * 3600 : 0);
    const changed = event.getFirstPropertyValue("last-modified") ?? event.getFirstPropertyValue("created");
    const modified = changed instanceof ICAL.Time ? changed.toUnixTime() : undefined;
    const title = clean(value("summary")) || "Calendar event";
    const course = clean(value("categories")) || "iLearn calendar";
    courses.set(course, course);
    const url = schoolLink(
      value("url") ||
        value("description").match(/https:\/\/ilearn\.downstreamtech\.net\/mod\/\w+\/view\.php\?id=\d+/)?.[0],
      SCHOOL + "/calendar/view.php?view=day&time=" + due,
    );
    const key = (value("uid") || course + title) + value("recurrence-id");
    items.push({
      id: createHash("sha256").update(key).digest("hex").slice(0, 20),
      title,
      course,
      due,
      url,
      modified,
    });
  }
  return {
    source: "calendar",
    student: "Calendar only",
    items,
    courses: Array.from(courses, ([id, title]) => ({ id, title })),
    news: [],
    warnings: [],
  };
}

async function calendar(input: string) {
  const response = await fetch(feedUrl(input), {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || !response.body)
    throw new IlearnError(
      "Cannot read your iLearn calendar. Check the link and try again.",
      response.status === 403 ? 403 : 502,
    );
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 2_000_000) {
      await reader.cancel();
      throw new IlearnError("Choose a shorter iLearn calendar range.");
    }
    chunks.push(value);
  }
  return parseCalendar(Buffer.concat(chunks).toString("utf8"));
}

const coursesSchema = z.array(z.object({ id, fullname: z.string() }));
const listSchema = z.object({
  courses: z.array(
    z.object({
      id,
      assignments: z.array(
        z.object({
          id,
          cmid: id,
          name: z.string(),
          duedate: z.number(),
          timemodified: z.number().optional(),
        }),
      ),
    }),
  ),
  warnings: z.array(z.unknown()).optional(),
});
const notices = z.object({
  notifications: z.array(
    z.object({
      id,
      subject: z.string(),
      smallmessage: z.string().nullish(),
      timecreated: z.number(),
      contexturl: z.string().nullish(),
    }),
  ),
});

export async function readHub(source: Source): Promise<HubData> {
  if (source.kind === "calendar") return calendar(source.value);
  const call = service(source.value);
  const user = await ilearnAccount(source.value);
  const courses = coursesSchema
    .parse(await call("core_enrol_get_users_courses", { userid: String(user.userid) }))
    .map((c) => ({ id: String(c.id), title: clean(c.fullname) }));
  const result: HubData = {
    source: "account",
    student: user.fullname,
    courses,
    items: [],
    news: [],
    warnings: [],
  };
  if (!courses.length) return result;
  const params = Object.fromEntries(courses.map((c, i) => ["courseids[" + i + "]", c.id]));
  const [listing, updates] = await Promise.allSettled([
    call("mod_assign_get_assignments", params).then((x) => listSchema.parse(x)),
    call("message_popup_get_popup_notifications", { useridto: "0", limit: "25", newestfirst: "1" }).then((x) =>
      notices.parse(x),
    ),
  ]);
  if (listing.status === "fulfilled") {
    for (const course of listing.value.courses) {
      if (!courses.some((c) => c.id === String(course.id))) continue;
      for (const a of course.assignments)
        result.items.push({
          id: String(a.cmid),
          assignment: a.id,
          course: String(course.id),
          title: clean(a.name),
          due: a.duedate,
          modified: a.timemodified,
          url: SCHOOL + "/mod/assign/view.php?id=" + a.cmid,
        });
    }
    if (listing.value.warnings?.length) result.warnings.push("Some courses restricted assignment access.");
  } else result.warnings.push("iLearn didn’t return assignments. Check your course permissions or refresh.");
  if (updates.status === "fulfilled")
    result.news = updates.value.notifications.map((n) => ({
      id: String(n.id),
      title: clean(n.subject),
      summary: clean(n.smallmessage ?? ""),
      time: n.timecreated,
      url: schoolLink(n.contexturl ?? undefined, SCHOOL + "/message/output/popup/notifications.php"),
    }));
  else result.warnings.push("iLearn notifications aren’t available for this account.");
  return result;
}

const statusSchema = z.object({
  lastattempt: z.object({
    extensionduedate: z.number().optional(),
    canedit: z.union([z.boolean(), z.number()]),
    teamsubmission: z.unknown().optional(),
    submission: z
      .object({
        userid: id,
        status: z.string(),
        timemodified: z.number().optional(),
        plugins: z
          .array(
            z.object({
              fileareas: z
                .array(z.object({ files: z.array(z.object({ filename: z.string() })).optional() }))
                .optional(),
            }),
          )
          .optional(),
      })
      .optional(),
  }),
  feedback: z
    .object({
      gradefordisplay: z.string().optional(),
      plugins: z
        .array(
          z.object({
            editorfields: z.array(z.object({ text: z.string().optional() })).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});
export async function readStatus(token: string, assignment: number, student: number): Promise<Details> {
  const { lastattempt: a, feedback } = statusSchema.parse(
    await service(token)("mod_assign_get_submission_status", { assignid: String(assignment) }),
  );
  const s = a.submission;
  if (a.teamsubmission || (s && s.userid !== student)) return { state: "unknown" };
  return {
    state:
      s?.status === "submitted" ? "submitted" : s?.status === "draft" ? "draft" : a.canedit ? "missing" : "closed",
    due: a.extensionduedate || undefined,
    modified: s?.timemodified,
    files: s?.plugins?.flatMap(
      (p) => p.fileareas?.flatMap((area) => area.files?.map((f) => f.filename) ?? []) ?? [],
    ),
    grade: clean(feedback?.gradefordisplay ?? ""),
    feedback: clean(feedback?.plugins?.flatMap((p) => p.editorfields?.map((f) => f.text) ?? []).join(" ") ?? ""),
  };
}

export async function materials(token: string, course: number) {
  const sections = z
    .array(
      z.object({
        modules: z.array(z.object({ id, modname: z.string(), name: z.string(), url: z.string().optional() })),
      }),
    )
    .parse(await service(token)("core_course_get_contents", { courseid: String(course) }));
  return sections
    .flatMap((s) => s.modules)
    .filter((m) => ["folder", "resource", "page", "book", "url", "forum"].includes(m.modname))
    .map((m) => ({
      id: m.id,
      title: clean(m.name),
      type: m.modname,
      url: schoolLink(m.url, SCHOOL + "/course/view.php?id=" + course),
    }));
}
