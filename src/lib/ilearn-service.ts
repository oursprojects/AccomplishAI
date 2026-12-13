import "server-only";
import { z } from "zod";
import { matchesCourseWeek, type IlearnCheck } from "./ilearn";

const site = "https://ilearn.downstreamtech.net";
const id = z.number().int().positive();
const flag = z.union([z.boolean(), z.literal(1), z.literal(0)]).transform(Boolean);
const accountSchema = z.object({
  userid: id,
  fullname: z.string().min(1),
  fileupload: flag.optional(),
  functions: z.array(z.object({ name: z.string() })),
});
const assignmentSchema = z.object({
  id,
  cmid: id,
  course: z.literal(407),
  name: z.string(),
  duedate: z.number(),
  teamsubmission: flag,
  requiresubmissionstatement: flag,
  nosubmissions: flag,
  submissiondrafts: flag,
  configs: z.array(z.object({ plugin: z.string(), subtype: z.string(), name: z.string(), value: z.string() })),
});
const attemptSchema = z.object({
  submissionsenabled: flag,
  canedit: flag,
  cansubmit: flag,
  locked: flag.optional(),
  teamsubmission: z.unknown().optional(),
  extensionduedate: z.number().optional(),
  submission: z
    .object({
      userid: id,
      status: z.string(),
      timemodified: z.number().optional(),
      attemptnumber: z.number().optional(),
      plugins: z
        .array(
          z.object({
            type: z.string(),
            fileareas: z
              .array(
                z.object({
                  files: z.array(z.object({ filename: z.string(), filesize: z.number().optional() })).optional(),
                }),
              )
              .optional(),
            editorfields: z.array(z.object({ text: z.string().optional() })).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});
type Attempt = z.infer<typeof attemptSchema>;
type Assignment = z.infer<typeof assignmentSchema>;
export class IlearnError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

async function post(path: string, body: URLSearchParams | FormData): Promise<unknown> {
  const response = await fetch(site + path, {
    method: "POST",
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new IlearnError("iLearn is unavailable. Check your assignment directly.", 502);
  const data = await response.json();
  if (data?.errorcode === "invalidtoken")
    throw new IlearnError("Your iLearn connection expired. Sign in again.", 403);
  if (data?.exception || data?.errorcode)
    throw new IlearnError(
      "iLearn denied this request. Check your account permissions or open the assignment directly.",
      403,
    );
  return data;
}

function filesOf(attempt: Attempt) {
  return attempt.submission?.plugins?.flatMap((p) => p.fileareas?.flatMap((area) => area.files ?? []) ?? []) ?? [];
}

function availability(a: Assignment, attempt: Attempt, canUpload: boolean): IlearnCheck["state"] {
  const s = attempt.submission;
  if (s?.status === "submitted") return "existing";
  if (
    s &&
    (s.status !== "new" ||
      s.attemptnumber ||
      filesOf(attempt).length ||
      s.plugins?.some((p) => p.editorfields?.some((f) => f.text?.trim())))
  )
    return "draft";
  if (
    a.teamsubmission ||
    a.requiresubmissionstatement ||
    a.nosubmissions ||
    attempt.teamsubmission ||
    !attempt.submissionsenabled ||
    !attempt.canedit ||
    attempt.locked ||
    !canUpload
  )
    return "manual";
  const config = a.configs.filter((c) => c.subtype === "assignsubmission" && c.plugin === "file");
  const types = config.find((c) => c.name === "filetypeslist")?.value.trim();
  if (
    !config.length ||
    config.some((c) => c.name === "enabled" && c.value !== "1") ||
    (types && types !== "*" && !/(?:^|[,\s])\.?pdf(?:$|[,\s])/i.test(types))
  )
    return "manual";
  return "ready";
}

export function service(token: string) {
  return (wsfunction: string, params: Record<string, string> = {}) =>
    post(
      "/webservice/rest/server.php",
      new URLSearchParams({ wstoken: token, wsfunction, moodlewsrestformat: "json", ...params }),
    );
}

export async function ilearnAccount(token: string) {
  return accountSchema.parse(await service(token)("core_webservice_get_site_info"));
}

export async function ilearnAssignment(
  token: string,
  week: number,
  monday: string,
  upload?: {
    file: File;
    assignmentId: number;
    moduleId: number;
    studentId: number;
    expectedDue?: number;
  },
): Promise<IlearnCheck> {
  const call = service(token);
  const account = await ilearnAccount(token);
  const functions = new Set(account.functions.map((f) => f.name));
  const listing = z
    .object({ courses: z.array(z.object({ id, assignments: z.array(z.unknown()) })) })
    .parse(await call("mod_assign_get_assignments", { "courseids[0]": "407" }));
  const candidates = listing.courses
    .filter((c) => c.id === 407)
    .flatMap((c) => c.assignments)
    .filter(
      (raw) =>
        raw &&
        typeof raw === "object" &&
        "name" in raw &&
        typeof raw.name === "string" &&
        matchesCourseWeek(raw.name, week, monday),
    );
  if (candidates.length !== 1)
    throw new IlearnError(
      "No single assignment matches this week and date range in course 407. Check the course and your internship start date.",
    );
  const assignment = assignmentSchema.parse(candidates[0]);
  const assignmentid = String(assignment.id);
  const read = async () => {
    const status = z
      .object({ lastattempt: attemptSchema })
      .parse(await call("mod_assign_get_submission_status", { assignid: assignmentid }));
    if (status.lastattempt.submission && status.lastattempt.submission.userid !== account.userid) {
      throw new IlearnError("Check this assignment on iLearn. The submission owner could not be verified.");
    }
    return status.lastattempt;
  };
  const permitted = account.fileupload !== false && functions.has("mod_assign_save_submission");
  // Only expose metadata for the verified student's attempt, never Moodle file URLs.
  const describe = (attempt: Attempt, state = availability(assignment, attempt, permitted)): IlearnCheck => ({
    student: account.fullname,
    studentId: account.userid,
    assignmentId: assignment.id,
    moduleId: assignment.cmid,
    title: assignment.name,
    due: attempt.extensionduedate || assignment.duedate,
    state,
    files: filesOf(attempt),
    modified: attempt.submission?.timemodified || null,
  });
  const result = describe(await read());
  if (!upload || result.state !== "ready") return result;
  if (
    upload.studentId !== result.studentId ||
    upload.assignmentId !== result.assignmentId ||
    upload.moduleId !== result.moduleId
  ) {
    throw new IlearnError("The account or assignment changed. Review the details again.");
  }
  if (
    upload.expectedDue !== undefined &&
    (upload.expectedDue !== result.due || (result.due > 0 && result.due * 1000 <= Date.now()))
  ) {
    throw new IlearnError("The deadline changed. Review the assignment again.");
  }
  const { file } = upload;
  const limit = Number(
    assignment.configs.find((c) => c.plugin === "file" && c.name === "maxsubmissionsizebytes")?.value,
  );
  if (limit > 0 && file.size > limit) throw new IlearnError("This PDF exceeds the assignment’s file size limit.");
  const form = new FormData();
  form.set("token", token);
  form.set("file_1", file, file.name);
  const draft = z
    .array(z.object({ itemid: z.coerce.number().int().positive(), filename: z.string() }))
    .length(1)
    .safeParse(await post("/webservice/upload.php", form));
  if (!draft.success || draft.data[0].filename !== file.name)
    throw new IlearnError("iLearn couldn’t verify the uploaded PDF. Check the file size and your upload access.");
  // A student may have submitted from another device while the draft file was uploading.
  const latest = describe(await read());
  if (latest.state !== "ready") return latest;
  const verified = (attempt: Attempt) => {
    const files = filesOf(attempt);
    return (
      files.length === 1 &&
      files[0].filename === file.name &&
      (files[0].filesize === undefined || files[0].filesize === file.size)
    );
  };
  try {
    const warnings = await call("mod_assign_save_submission", {
      assignmentid,
      "plugindata[files_filemanager]": String(draft.data[0].itemid),
    });
    let saved = await read();
    if (!verified(saved)) return describe(saved, "verify");
    if (
      saved.submission?.status === "draft" &&
      assignment.submissiondrafts &&
      saved.cansubmit &&
      !saved.locked &&
      functions.has("mod_assign_submit_for_grading") &&
      Array.isArray(warnings) &&
      !warnings.length
    ) {
      await call("mod_assign_submit_for_grading", { assignmentid, acceptsubmissionstatement: "0" });
      saved = await read();
    }
    const state = verified(saved) ? saved.submission?.status : null;
    return describe(saved, state === "submitted" ? "submitted" : state === "draft" ? "savedDraft" : "verify");
  } catch {
    // Never retry a write after an ambiguous response.
    return { ...result, state: "verify" };
  }
}
