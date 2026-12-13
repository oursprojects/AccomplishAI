import assert from "node:assert/strict";
import test from "node:test";
import { ilearnAssignment } from "../src/lib/ilearn-service";
import { matchesCourseWeek } from "../src/lib/ilearn";

test("course titles match the actual date range and week, including non-Monday starts", () => {
  assert.ok(matchesCourseWeek("W4 Accomplishment Report (Dec. 1-5, 2026)", 4, "2026-11-30"));
  assert.ok(matchesCourseWeek("W5 Accomplishment Report (Dec. 7-12, 2026)", 5, "2026-12-07"));
  assert.ok(!matchesCourseWeek("W5 Accomplishment Report (Dec. 7-14, 2026)", 5, "2026-12-07"));
  assert.ok(!matchesCourseWeek("W5 Accomplishment Report (Dec. 7-12, 2026)", 4, "2026-12-07"));
});

const fixture = {
  studentId: 29,
  assignmentId: 416,
  moduleId: 7025,
  file: new File(["%PDF-example"], "W5_FloresJC.pdf", { type: "application/pdf" }),
};
const cases = [
  ["check", "ready", 0, 0, 0],
  ["direct", "submitted", 1, 1, 0],
  ["two-step", "submitted", 1, 1, 1],
  ["declaration", "manual", 0, 0, 0],
  ["team", "manual", 0, 0, 0],
  ["closed", "manual", 0, 0, 0],
  ["existing", "existing", 0, 0, 0],
  ["draft", "draft", 0, 0, 0],
  ["race", "existing", 1, 0, 0],
  ["interrupted", "verify", 1, 1, 0],
  ["wrong file", "verify", 1, 1, 0],
  ["no final permission", "savedDraft", 1, 1, 0],
  ["student changed", "rejected", 0, 0, 0],
  ["duplicate listing", "rejected", 0, 0, 0],
] as const;
for (const [scenario, expected, uploads, saves, grades] of cases) {
  test("iLearn · " + scenario, async ({ mock }) => {
    const operations: string[] = [];
    let saved = false;
    let graded = false;
    const draftMode = ["two-step", "wrong file", "no final permission"].includes(scenario);
    mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      assert.equal(new URL(url).origin, "https://ilearn.downstreamtech.net");
      assert.equal(new URL(url).search, "");
      assert.equal(init.redirect, "error");
      const data = init.body as FormData | URLSearchParams;
      const method = String(data.get("wsfunction") || "upload");
      operations.push(method);
      if (method === "core_webservice_get_site_info")
        return Response.json({
          userid: 29,
          fullname: "Test User",
          fileupload: 1,
          functions: ["mod_assign_save_submission", "mod_assign_submit_for_grading"].map((name) => ({ name })),
        });
      if (method === "mod_assign_get_assignments") {
        assert.equal(data.get("courseids[0]"), "407");
        const a = {
          id: 416,
          cmid: 7025,
          course: 407,
          name: "W5 Accomplishment Report (Dec. 7-12, 2026)",
          duedate: 0,
          nosubmissions: 0,
          requiresubmissionstatement: scenario === "declaration",
          teamsubmission: scenario === "team",
          submissiondrafts: draftMode,
          configs: [{ plugin: "file", subtype: "assignsubmission", name: "enabled", value: "1" }],
        };
        return Response.json({
          courses: [{ id: 407, assignments: scenario === "duplicate listing" ? [a, a] : [a] }],
        });
      }
      if (method === "mod_assign_get_submission_status") {
        assert.equal(data.get("assignid"), "416");
        const exists = scenario === "existing" || (scenario === "race" && operations.includes("upload"));
        const status =
          exists || graded || (saved && !draftMode)
            ? "submitted"
            : saved || scenario === "draft"
              ? "draft"
              : "new";
        const filename = scenario === "wrong file" ? "unrelated.pdf" : fixture.file.name;
        return Response.json({
          lastattempt: {
            canedit: scenario !== "closed",
            cansubmit: scenario !== "no final permission",
            submissionsenabled: true,
            extensionduedate: 1797692400,
            submission: {
              userid: 29,
              status,
              timemodified: 1797452400,
              plugins:
                saved || exists
                  ? [
                      {
                        type: "file",
                        fileareas: [
                          {
                            files: [
                              {
                                filename,
                                filesize: fixture.file.size,
                                fileurl: "https://example.invalid/private",
                              },
                            ],
                          },
                        ],
                      },
                    ]
                  : [],
            },
          },
        });
      }
      if (method === "upload") {
        assert.equal((data.get("file_1") as File).name, fixture.file.name);
        return Response.json([{ itemid: 72, filename: fixture.file.name }]);
      }
      assert.equal(data.get("assignmentid"), "416");
      if (method === "mod_assign_save_submission") {
        assert.equal(data.get("plugindata[files_filemanager]"), "72");
        if (scenario === "interrupted") throw new Error("connection interrupted");
        saved = true;
      } else {
        assert.equal(method, "mod_assign_submit_for_grading");
        assert.equal(data.get("acceptsubmissionstatement"), "0");
        graded = true;
      }
      return Response.json([]);
    });
    const upload =
      scenario === "check" ? undefined : scenario === "student changed" ? { ...fixture, studentId: 42 } : fixture;
    const request = ilearnAssignment("fake", 5, "2026-12-07", upload);
    if (expected === "rejected")
      await assert.rejects(request, /account or assignment changed|No single assignment/);
    else {
      const result = await request;
      assert.equal(result.state, expected);
      assert.equal(result.due, 1797692400);
      assert.equal(result.modified, 1797452400);
      if (["submitted", "existing", "savedDraft"].includes(expected)) {
        assert.deepEqual(result.files, [{ filename: fixture.file.name, filesize: fixture.file.size }]);
      }
      assert.ok(!JSON.stringify(result).includes("private"));
    }
    const count = (method: string) => operations.filter((op) => op === method).length;
    assert.equal(count("upload"), uploads);
    assert.equal(count("mod_assign_save_submission"), saves);
    assert.equal(count("mod_assign_submit_for_grading"), grades);
  });
}
