import assert from "node:assert/strict";
import test from "node:test";
import {
  androidIlearnLink,
  courseLink,
  courseNamePart,
  ILEARN_COURSE,
  reportMonday,
  validCourseName,
} from "../src/lib/ilearn";

test("iLearn uses the surname and given name initials, excluding middle initial", () => {
  assert.equal(courseNamePart("FLORES, JUAN CARLO M."), "FloresJC");
  assert.equal(courseNamePart("DE LA CRUZ, ANA MARIA"), "DeLaCruzAM");
  assert.equal(courseNamePart("Unstructured name"), "");
  assert.ok(validCourseName("PeñaJL"));
  for (const unsafe of ["", "Flores", "John/SmithJ", "..", "Name.pdf", "X\\Y"])
    assert.ok(!validCourseName(unsafe));
});

test("Android handoff carries the assignment and browser fallback without account data", () => {
  const target = courseLink(5, "2026-12-07");
  const app = androidIlearnLink(target);
  assert.equal(
    app,
    "intent://https://ilearn.downstreamtech.net?redirect=%2Fmod%2Fassign%2Fview.php%3Fid%3D7025" +
      "#Intent;scheme=ilearn;package=net.hardrick.ilearn;S.browser_fallback_url=" +
      encodeURIComponent(target) +
      ";end",
  );
  for (const unexpected of [target + "&token=secret", target + "#Intent;package=other", "https://example.org/"]) {
    assert.equal(androidIlearnLink(unexpected), androidIlearnLink(ILEARN_COURSE));
  }
});

test("course 407 links require both the correct week and the reporting period", () => {
  assert.equal(reportMonday("December 1, 2026", "December 5, 2026"), "2026-11-30");
  assert.equal(reportMonday("December 7, 2026", "December 12, 2026"), "2026-12-07");
  assert.equal(reportMonday("2026-12-07", "2026-12-14"), null);
  assert.equal(reportMonday("2026-12-11", "2026-12-07"), null);
  assert.equal(courseLink(4, "2026-11-30"), "https://ilearn.downstreamtech.net/mod/assign/view.php?id=7024");
  assert.equal(courseLink(5, "2026-12-07"), "https://ilearn.downstreamtech.net/mod/assign/view.php?id=7025");
  assert.equal(courseLink(4, "2026-12-07"), ILEARN_COURSE);
  assert.equal(courseLink(6, "2026-12-14"), ILEARN_COURSE);
});
