import test from "node:test";
import { changesSince, courseIndex, schoolUpdates } from "../src/lib/ilearn-activity";
import assert from "node:assert/strict";
import { feedUrl, parseCalendar, readHub, readStatus, materials } from "../src/lib/ilearn-feed";
import { schoolLink, SCHOOL } from "../src/lib/ilearn-hub";
import { diffHub, subscription, seal, unseal, vapid } from "../src/lib/ilearn-cloud";

const text = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:1234",
  "SUMMARY:Weekly report",
  "CATEGORIES:OJT",
  "DTSTART:20261219T150000Z",
  "URL:" + SCHOOL + "/mod/assign/view.php?id=7025&token=private",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:567",
  "SUMMARY:Quiz",
  "DTSTART:20261219T230000",
  "CATEGORIES:Math",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("Google-only calendar connection restricts the export endpoint and strips unknown fields", () => {
  const path = "/calendar/export_execute.php?userid=4&authtoken=" + "a".repeat(32) + "&preset_time=recentupcoming";
  assert.equal(feedUrl(SCHOOL + path + "&other=bad").href, SCHOOL + path);
  assert.throws(() => feedUrl("https://localhost" + path));
  assert.throws(() => feedUrl(SCHOOL + "/login/index.php"));
  assert.throws(() => parseCalendar("<html>Sign in</html>"));
  assert.equal(schoolLink("https://other.invalid/mod/assign/view.php?id=3"), SCHOOL + "/my/");
});
test("Multiple course events in Manila time exclude private URLs", () => {
  const result = parseCalendar(text);
  assert.equal(result.courses.length, 2);
  assert.equal(result.items[0].due, result.items[1].due);
  assert.equal(result.items[0].url, SCHOOL + "/mod/assign/view.php?id=7025");
  assert.equal(result.source, "calendar");
  assert.equal(result.items[0].assignment, undefined);
});
test("Course list includes empty courses and orders by the next Manila date", () => {
  const data = parseCalendar(text);
  data.courses.push({ id: "empty", title: "Archived class" });
  const rows = courseIndex(data, data.items[0].due - 60);
  assert.equal(rows.length, 3);
  assert.equal(rows.at(-1)?.count, 0);
  assert.equal(rows[0].upcoming, 1);
});
test("Updates show changed dates, new items and notices without repeating unchanged entries", () => {
  const before = parseCalendar(text);
  const after = structuredClone(before);
  after.items[0].due += 3600;
  after.items.push({ ...after.items[1], id: "added" });
  after.news.push({ id: "n", title: "Class moved", time: 20, url: SCHOOL });
  const changes = changesSince(before, after, {}, 10);
  assert.equal(changes[after.items[0].id].reason, "Deadline changed");
  assert.equal(changes.added.reason, "Added");
  assert.deepEqual(changesSince(after, after, changes, 30), changes);
  assert.equal(schoolUpdates(after, changes)[0].title, "Class moved");
  assert.equal(schoolUpdates(after, changes).length, 3);
});
test("First sync is quiet, changes alert once, reminders trigger at 24 and 2 hours", () => {
  const result = parseCalendar(text);
  const due = result.items[0].due;
  const first = diffHub(result, undefined, due - 90000);
  assert.deepEqual(first.messages, []);
  const next = diffHub(result, first.seen, due - 80000);
  assert.equal(next.messages.length, 1);
  assert.deepEqual(diffHub(result, next.seen, due - 75000).messages, []);
  assert.equal(diffHub(result, next.seen, due - 3600).messages.length, 1);
  result.items[0].id = "new";
  assert.equal(diffHub(result, next.seen, due - 75000).messages.length, 2);
});
test("Web Push destinations are restricted and encrypted links are bound to a user and purpose", async () => {
  process.env.ILEARN_SESSION_SECRET = "fake-test-key-0000000000000000000000000000000";
  const keys = { p256dh: vapid().publicKey, auth: "a".repeat(22) };
  assert.ok(subscription.safeParse({ keys, endpoint: "https://fcm.googleapis.com/fcm/send/foo" }).success);
  assert.ok(!subscription.safeParse({ keys, endpoint: "https://127.0.0.1/" }).success);
  const encrypted = await seal("a", "feed", "private-link");
  assert.ok(!encrypted.includes("private-link"));
  assert.equal(await unseal("a", "feed", encrypted), "private-link");
  await assert.rejects(unseal("b", "feed", encrypted));
  await assert.rejects(unseal("a", "job", encrypted));
});
test("Enrolled courses, private assignment status, materials and notices stay scoped", async ({ mock }) => {
  mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, SCHOOL + "/webservice/rest/server.php");
    const params = opts.body as URLSearchParams;
    switch (params.get("wsfunction")) {
      case "core_webservice_get_site_info":
        return Response.json({ userid: 10, fullname: "Test Student", functions: [] });
      case "core_enrol_get_users_courses":
        return Response.json([
          { id: 407, fullname: "OJT" },
          { id: 9, fullname: "Science" },
        ]);
      case "mod_assign_get_assignments":
        assert.equal(params.get("courseids[1]"), "9");
        return Response.json({
          courses: [9, 407, 88].map((id) => ({
            id,
            assignments: [{ id, cmid: id, name: "Activity", duedate: 100 }],
          })),
        });
      case "message_popup_get_popup_notifications":
        return Response.json({ notifications: [{ id: 1, timecreated: 50, subject: "Notice" }] });
      case "mod_assign_get_submission_status":
        return Response.json({
          lastattempt: { canedit: 0, submission: { userid: 10, status: "submitted" } },
          feedback: { gradefordisplay: "<b>98</b>" },
        });
      case "core_course_get_contents":
        return Response.json([
          {
            modules: [
              { id: 1, modname: "resource", name: "Lecture", url: SCHOOL + "/mod/resource/view.php?id=123" },
            ],
          },
        ]);
      default:
        throw new Error("unexpected request");
    }
  });
  const result = await readHub({ kind: "account", value: "fake", id: "1" });
  assert.equal(result.items.length, 2);
  assert.equal(result.news[0].title, "Notice");
  assert.equal((await readStatus("fake", 9, 10)).grade, "98");
  assert.deepEqual(await readStatus("fake", 9, 11), { state: "unknown" });
  assert.equal((await materials("fake", 407))[0].title, "Lecture");
});
