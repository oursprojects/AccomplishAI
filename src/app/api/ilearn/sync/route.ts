import { clerkClient } from "@clerk/nextjs/server";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { readCloud, storeCloud, diffHub, sendAlert } from "@/lib/ilearn-cloud";
import { readHub, readStatus } from "@/lib/ilearn-feed";
import { IlearnError } from "@/lib/ilearn-service";
import { processDue } from "@/lib/ilearn-queue";

const issuer = "https://token.actions.githubusercontent.com";
const jwks = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"));
const repo = "oursprojects/AccomplishAI";
const branch = "refs/heads/main";
async function verify(request: Request) {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return false;
  const { payload } = await jwtVerify(header.slice(7), jwks, {
    algorithms: ["RS256"],
    issuer,
    audience: "https://accomplishai.vercel.app/api/ilearn/sync",

    maxTokenAge: "5m",
    requiredClaims: ["exp"],
  });
  return (
    // GitHub uses immutable OIDC subjects for new repositories. Pin IDs in either format.
    payload.repository_id === "1463941323" &&
    payload.repository_owner_id === "168965112" &&
    (payload.sub === "repo:oursprojects@168965112/AccomplishAI@1463941323:ref:" + branch ||
      payload.sub === "repo:" + repo + ":ref:" + branch) &&
    payload.repository === repo &&
    payload.ref === branch &&
    payload.workflow_ref === repo + "/.github/workflows/ilearn.yml@" + branch &&
    (payload.event_name === "schedule" || payload.event_name === "workflow_dispatch")
  );
}

async function sync(uid: string, meta: Record<string, unknown>) {
  if (!meta.ilearnDevice || !meta.ilearnSource) return;
  const phone = await readCloud(uid, "ilearnDevice", meta);
  const source = await readCloud(uid, "ilearnSource", meta);
  const last = await readCloud(uid, "ilearnSync", meta);
  const now = Math.floor(Date.now() / 1000);
  if (!phone || !source || phone.source !== source.id || last?.device !== phone.id || now - last.checked < 600)
    return;
  let problem: string | undefined;
  let seen = last.seen;
  try {
    const data = await readHub(source);
    const diff = diffHub(data, last.seen, now);
    const reminders = diff.messages.filter((m) => m.startsWith("A deadline"));
    if (reminders.length && source.kind === "account" && source.student) {
      const soon = data.items.filter((a) => a.assignment && a.due > now && a.due - now <= 86400);
      // Verify a small batch only when a reminder crosses a threshold.
      if (soon.length <= 6) {
        const statuses = await Promise.all(
          soon.map((a) => readStatus(source.value, a.assignment!, source.student!).catch(() => undefined)),
        );
        for (const msg of reminders) {
          const window = msg.includes("24 hours") ? 86400 : 7200;
          const remaining = soon.some(
            (a, i) => statuses[i]?.state !== "submitted" && (statuses[i]?.due ?? a.due) - now <= window,
          );
          if (!remaining) diff.messages = diff.messages.filter((m) => m !== msg);
        }
      }
    }
    if (diff.messages.length) await sendAlert(phone.phone, diff.messages.join(" · "));
    seen = diff.seen;
  } catch (err) {
    if (err instanceof IlearnError && err.status === 403) {
      problem = "Reconnect iLearn to restore background checks.";
      if (last.problem !== problem) await sendAlert(phone.phone, problem).catch(() => {});
    } else if (
      err &&
      typeof err === "object" &&
      "statusCode" in err &&
      [404, 410].includes(Number(err.statusCode))
    ) {
      problem = "This phone subscription expired. Turn alerts off and back on.";
    } else problem = "The last background check failed. We’ll try again automatically.";
  }
  // A concurrent disconnect cannot be reversed by a late background response.
  await storeCloud(uid, { ilearnSync: { device: phone.id, checked: now, seen, problem } });
}

export async function POST(request: Request) {
  if (!(await verify(request).catch(() => false))) return new Response(null, { status: 401 });
  const offset = Number(new URL(request.url).searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return new Response(null, { status: 400 });
  const users = (await clerkClient()).users;
  const limit = 4;
  const [{ data, totalCount }, moreJobs] = await Promise.all([
    users.getUserList({ limit, offset, orderBy: "+created_at" }),
    processDue(),
  ]);
  const results = await Promise.allSettled(
    data.filter((u) => !u.banned && !u.locked).map((u) => sync(u.id, u.privateMetadata)),
  );
  if (results.some((r) => r.status === "rejected"))
    return Response.json({ error: "A background check failed." }, { status: 503 });
  const next = offset + limit;
  return Response.json({ next: next < totalCount || moreJobs ? next : null });
}
