import test from "node:test";
import assert from "node:assert/strict";
import { signInToIlearn } from "../src/lib/ilearn-login";

test("iLearn password goes directly to the school and only the service token is retained", async ({ mock }) => {
  const token = "a".repeat(32);
  const login = mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, "https://ilearn.downstreamtech.net/login/token.php");
    assert.equal(opts.method, "POST");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.referrerPolicy, "no-referrer");
    assert.ok(opts.body instanceof URLSearchParams);
    assert.equal(opts.body.get("service"), "moodle_mobile_app");
    assert.equal(opts.body.get("username"), "student");
    assert.equal(opts.body.get("password"), " dummy +&= ");
    return Response.json({ token, privatetoken: "private-test-value" });
  });
  assert.equal(await signInToIlearn(" student ", " dummy +&= "), token);
  assert.equal(login.mock.callCount(), 1);
});

test("iLearn refuses malformed authorization and never repeats a failed login or displays raw errors", async ({
  mock,
}) => {
  const login = mock.method(globalThis, "fetch", async () =>
    Response.json({
      errorcode: "invalidlogin",
      error: "private details from server",
      token: "a".repeat(32),
    }),
  );
  await assert.rejects(signInToIlearn("student", "fixture"), (err: Error) => {
    assert.match(err.message, /Google/);
    assert.doesNotMatch(err.message, /private details/);
    return true;
  });
  assert.equal(login.mock.callCount(), 1);
  login.mock.mockImplementation(async () => Response.json({ token: "invalid" }));
  await assert.rejects(signInToIlearn("student", "fixture"), /authorize/);
  login.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  await assert.rejects(signInToIlearn("student", "fixture"), /temporarily limited/);
  await assert.rejects(signInToIlearn("student", ""), /Enter your iLearn/);
  assert.equal(login.mock.callCount(), 3);
});
