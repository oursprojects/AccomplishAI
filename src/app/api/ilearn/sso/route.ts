import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { readCloud, seal, storeCloud, unseal } from "@/lib/ilearn-cloud";
import { beginMobileLogin } from "@/lib/ilearn-mobile";
import { ilearnAccount, IlearnError } from "@/lib/ilearn-service";
import { readHub } from "@/lib/ilearn-feed";
import { cancelJobs } from "@/lib/ilearn-queue";

const cookie = "ilearn-mobile-login";
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z
    .object({
      action: z.literal("review"),
      proof: z.string().regex(/^[a-f0-9]{32}$/),
      value: z.string().regex(/^[a-zA-Z0-9]{32}$/),
    })
    .strict(),
  z.object({ action: z.literal("approve"), value: z.string().regex(/^[a-zA-Z0-9]{32}$/) }).strict(),
]);
const state = z.object({
  expires: z.number(),
  profile: z.string(),
  proof: z.string().optional(),
  digest: z.string().optional(),
  student: z.number().optional(),
});
const expired = "This sign-in expired or belongs to another session. Start again in AccomplishAI.";

export async function POST(req: NextRequest) {
  const secure = req.nextUrl.protocol === "https:";
  function response(body: unknown, status = 200, ticket = "") {
    const result = NextResponse.json(body, {
      status,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
    });
    result.cookies.set(cookie, ticket, {
      httpOnly: true,
      path: "/api/ilearn/sso",
      secure,
      sameSite: "strict",
      maxAge: ticket ? 600 : 0,
    });
    return result;
  }
  if (
    (!secure && !["localhost", "127.0.0.1", "[::1]"].includes(req.nextUrl.hostname)) ||
    req.headers.get("origin") !== req.nextUrl.origin ||
    req.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return NextResponse.json({ error: "Start from AccomplishAI." }, { status: 403 });
  try {
    const input = action.safeParse(await req.json().catch(() => null));
    if (!input.success) return response({ error: expired }, 400);
    const body = input.data;
    if (body.action === "cancel") return response({ cancelled: true });
    const { user } = await getUser();
    if (!user) return response({ error: "Sign in to AccomplishAI again, then reconnect iLearn." }, 401);
    const uid = user.clerkId;
    const profile = user.id;
    if (await readCloud(uid, "ilearnSource"))
      return response(
        { error: "An iLearn connection already exists. Refresh your courses or disconnect it first." },
        409,
      );
    if (body.action === "start") {
      const { destination, proof } = await beginMobileLogin();
      const ticket = await seal(uid, cookie, { proof, profile, expires: Date.now() + 600000 });
      return response({ destination }, 200, ticket);
    }
    const saved = req.cookies.get(cookie)?.value;
    const check = state.safeParse(saved && (await unseal(uid, cookie, saved).catch(() => null)));
    if (!check.success || check.data.expires < Date.now() || check.data.profile !== profile)
      return response({ error: expired }, 403);
    const digest = createHash("sha256").update(body.value).digest("hex");
    if (body.action === "review") {
      if (check.data.proof !== body.proof) return response({ error: expired }, 403);
      const student = await ilearnAccount(body.value);
      const ticket = await seal(uid, cookie, {
        digest,
        student: student.userid,
        profile,
        expires: Date.now() + 120000,
      });
      return response({ student: student.fullname }, 200, ticket);
    }
    if (digest !== check.data.digest || !check.data.student) return response({ error: expired }, 403);
    const source = {
      kind: "account" as const,
      value: body.value,
      student: check.data.student,
      profile,
      id: randomUUID(),
    };
    // Only save the connection after the student approves it and iLearn permits course access.
    await readHub(source);
    await cancelJobs(profile);
    await storeCloud(uid, { ilearnSource: source, ilearnDevice: null, ilearnSync: null });
    const done = response({ connected: true });
    done.cookies.set("accomplish-ilearn", "", {
      httpOnly: true,
      secure,
      path: "/api/ilearn",
      sameSite: "strict",
      maxAge: 0,
    });
    return done;
  } catch (error) {
    if (error instanceof IlearnError) return response({ error: error.message }, error.status);
    return response({ error: "Couldn’t connect to iLearn. Check mobile access and try again." }, 502);
  }
}
