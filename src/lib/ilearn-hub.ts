export const SCHOOL = "https://ilearn.downstreamtech.net";
export type HubCourse = { id: string; title: string };
export type Activity = {
  id: string;
  course: string;
  title: string;
  due: number;
  url: string;
  assignment?: number;
  modified?: number;
};
export type Details = {
  state: "submitted" | "draft" | "missing" | "closed" | "unknown";
  modified?: number;
  grade?: string;
  feedback?: string;
  files?: string[];
  due?: number;
};
export type HubData = {
  source: "calendar" | "account" | "browser";
  student: string;
  courses: HubCourse[];
  items: Activity[];
  news: { id: string; title: string; summary?: string; url: string; time: number }[];
  warnings: string[];
};
export type HubStatus = {
  connection?: string;
  source?: HubData["source"];
  alerts: boolean;
  key: string;
  checked?: number;
  problem?: string;
  data?: HubData;
  queue?: { report_id: string; run_at: string; state: string; week: number }[];
};

export type BrowserEvent =
  | { kind: "login"; url: string; expires: number }
  | { kind: "waiting" }
  | { kind: "reading" }
  | { kind: "result"; data: HubData }
  | { kind: "error"; message: string };

export function schoolLink(input: string | undefined, fallback = SCHOOL + "/my/") {
  try {
    const url = new URL(input || "");
    const id = url.searchParams.get("id");
    if (
      url.origin === SCHOOL &&
      /^\/(mod\/[a-z_]+|course)\/view\.php$/.test(url.pathname) &&
      id &&
      /^\d+$/.test(id)
    )
      return SCHOOL + url.pathname + "?id=" + id;
  } catch {
    /* Some Moodle calendars only have an event title. */
  }
  return fallback;
}

export function manilaDate(seconds: number) {
  return new Date(seconds * 1000).toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  });
}
