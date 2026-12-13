import "server-only";
import type { Page } from "playwright-core";
import { z } from "zod";
import { SCHOOL, schoolLink, type HubData } from "./ilearn-hub";

const id = z.number().int().positive();
const title = z.string().transform((s) =>
  s
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/gi, "")
    .replaceAll("&amp;", "&")
    .replaceAll("&nbsp;", " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500),
);
const coursesSchema = z.array(z.object({ id, fullname: title }));
const eventSchema = z.object({
  id,
  name: title,
  timesort: z.number().optional(),
  timestart: z.number().optional(),
  course: z.object({ id }).nullish(),
  courseid: id.optional(),
  url: z.string().nullish(),
  action: z.object({ url: z.string().nullish() }).nullish(),
});
const noticeSchema = z.object({
  id,
  subject: title,
  timecreated: z.number(),
  smallmessage: title.nullish(),
  contexturl: z.string().nullish(),
});

export class BrowserMessage extends Error {}
export type BrowserRead = { courses: unknown; events: unknown; notices: unknown; partial: boolean };

export function normalizeBrowserData(raw: BrowserRead): HubData {
  const list = coursesSchema.safeParse(raw.courses);
  if (!list.success)
    throw new BrowserMessage(
      "iLearn did not grant access to My courses. Check your school login and permissions.",
    );
  const courses = Array.from(
    new Map(list.data.map((c) => [c.id, { id: String(c.id), title: c.fullname }])).values(),
  );
  const result: HubData = {
    source: "browser",
    student: "Temporary browser",
    courses,
    items: [],
    news: [],
    warnings: [],
  };
  if (raw.partial) result.warnings.push("Only part of your course list loaded. Check My courses on iLearn.");
  const events = z.array(eventSchema).safeParse(raw.events);
  if (events.success) {
    for (const e of events.data) {
      const course = String(e.course?.id ?? e.courseid);
      if (!courses.some((c) => c.id === course)) continue;
      result.items.push({
        id: String(e.id),
        course,
        title: e.name,
        due: e.timesort || e.timestart || 0,
        url: schoolLink(e.action?.url ?? e.url ?? undefined, SCHOOL + "/course/view.php?id=" + course),
      });
    }
  } else result.warnings.push("The school timeline is unavailable. Your course list can still be opened.");
  const notices = z.array(noticeSchema).safeParse(raw.notices);
  if (notices.success) {
    result.news = notices.data.map((n) => ({
      id: String(n.id),
      title: n.subject,
      summary: n.smallmessage ?? "",
      time: n.timecreated,
      url: schoolLink(n.contexturl ?? undefined, SCHOOL + "/message/output/popup/notifications.php"),
    }));
  } else result.warnings.push("iLearn didn’t share school notices for this session.");
  return result;
}

// Execute only inside Moodle's authenticated dashboard. The site's own AJAX
// module authorizes its ordinary read calls. No account/session fields leave it.
export async function readSchoolDashboard(page: Page) {
  return page.evaluate(async (origin): Promise<BrowserRead | null> => {
    if (
      location.origin !== origin ||
      !/^\/my\/(?:courses\.php|index\.php)?$/.test(location.pathname) ||
      !document.body ||
      document.body.classList.contains("notloggedin") ||
      !document.querySelector("#user-menu-toggle, .usermenu .userbutton, [data-region='user-menu']")
    )
      return null;

    type Ajax = {
      call: (req: { methodname: string; args: Record<string, number | string> }[]) => PromiseLike<unknown>[];
    };
    const load = (
      window as unknown as { require?: (modules: string[], done: (ajax: Ajax) => void, fail: () => void) => void }
    ).require;
    if (!load) return null;
    const api = await new Promise<Ajax | undefined>((resolve) => {
      setTimeout(() => resolve(undefined), 4000);
      load(["core/ajax"], resolve, () => resolve(undefined));
    });
    if (!api || location.origin !== origin) return null;
    const call = async (methodname: string, args: Record<string, number | string>) => {
      const result = await api.call([{ methodname, args }])[0];
      return result as Record<string, unknown>;
    };
    const courses: { id: number; fullname: string }[] = [];
    let offset = 0;
    let partial = false;
    for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
      const response = await call("core_course_get_enrolled_courses_by_timeline_classification", {
        classification: "allincludinghidden",
        limit: 100,
        offset,
      });
      if (!Array.isArray(response.courses)) throw new Error("Course list unavailable");
      for (const c of response.courses) courses.push({ id: c.id, fullname: c.fullname });
      if (!response.courses.length) break;
      if (typeof response.nextoffset !== "number" || response.nextoffset <= offset || pageNumber === 19) {
        partial = response.courses.length >= 100;
        break;
      }
      offset = response.nextoffset;
    }
    const [events, notices] = await Promise.all([
      call("core_calendar_get_action_events_by_timesort", {
        timesortfrom: Math.floor(Date.now() / 1000) - 86400 * 7,
        limitnum: 100,
      })
        .then((r) =>
          Array.isArray(r.events)
            ? r.events.map((e) => ({
                id: e.id,
                name: e.name,
                timesort: e.timesort,
                timestart: e.timestart,
                courseid: e.course?.id || e.courseid || undefined,
                url: e.action?.url || e.url,
              }))
            : null,
        )
        .catch(() => null),
      call("message_popup_get_popup_notifications", { useridto: 0, limit: 50, newestfirst: 1 })
        .then((r) =>
          Array.isArray(r.notifications)
            ? r.notifications.map((n) => ({
                id: n.id,
                subject: n.subject,
                smallmessage: n.smallmessage,
                timecreated: n.timecreated,
                contexturl: n.contexturl,
              }))
            : null,
        )
        .catch(() => null),
    ]);
    return { courses, events, notices, partial };
  }, SCHOOL);
}
