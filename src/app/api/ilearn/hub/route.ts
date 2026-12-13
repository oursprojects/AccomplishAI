import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { ilearnAccount, IlearnError } from "@/lib/ilearn-service";
import { feedUrl, readHub, readStatus, materials } from "@/lib/ilearn-feed";
import { diffHub, readCloud, sendAlert, storeCloud, subscription, vapid } from "@/lib/ilearn-cloud";
import { cancelJobs, jobs } from "@/lib/ilearn-queue";
import type { HubData } from "@/lib/ilearn-hub";

const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
function clearSession(body: unknown) {
  const response = respond(body);
  response.cookies.set("accomplish-ilearn", "", {
    maxAge: 0,
    path: "/api/ilearn",
    httpOnly: true,
    sameSite: "strict",
  });
  return response;
}
const uuid = z.string().uuid();
const positive = z.number().int().positive();
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("load") }),
  z.object({
    action: z.literal("connect"),
    kind: z.enum(["calendar", "account"]),
    value: z.string().min(1).max(700),
  }),
  z.object({ action: z.literal("disconnect") }),
  z.object({ action: z.literal("status"), id: positive }),
  z.object({ action: z.literal("materials"), id: positive }),
  z.object({ action: z.literal("subscribe"), phone: subscription }),
  z.object({ action: z.literal("unsubscribe") }),
  z.object({ action: z.literal("cancel"), report: uuid }),
]);
export async function POST(request: NextRequest) {
  if (
    request.headers.get("origin") !== request.nextUrl.origin ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return respond({ error: "Open the iLearn hub and retry." }, 403);
  try {
    const { user } = await getUser();
    if (!user) return respond({ error: "Sign in again to see your courses." }, 401);
    const uid = user.clerkId;
    const input = schema.safeParse(await request.json());
    if (!input.success)
      return respond({ error: "Check your iLearn connection details or phone subscription." }, 400);
    const body = input.data;
    if (body.action === "disconnect") {
      await storeCloud(uid, { ilearnSource: null, ilearnDevice: null, ilearnSync: null });
      await cancelJobs(user.id);
      return clearSession({ alerts: false, key: vapid().publicKey });
    }
    if (body.action === "cancel") {
      await cancelJobs(user.id, body.report);
      return respond({ ok: true });
    }
    if (body.action === "unsubscribe") {
      await storeCloud(uid, { ilearnDevice: null, ilearnSync: null });
      return respond({ ok: true });
    }
    const meta = (await (await clerkClient()).users.getUser(uid)).privateMetadata;
    let data: HubData | undefined;
    let source: (Parameters<typeof readHub>[0] & { student?: number; profile: string }) | undefined;
    if (body.action === "connect") {
      const value =
        body.kind === "calendar"
          ? feedUrl(body.value.trim()).href
          : z
              .string()
              .regex(/^[a-zA-Z0-9]{32}$/)
              .parse(body.value);
      const student = body.kind === "account" ? (await ilearnAccount(value)).userid : undefined;
      source = { kind: body.kind, value, student, profile: user.id, id: crypto.randomUUID() };
      data = await readHub(source);
      await storeCloud(uid, { ilearnSource: source, ilearnDevice: null, ilearnSync: null });
      await cancelJobs(user.id);
      return clearSession({
        data,
        connection: source.id,
        alerts: false,
        source: source.kind,
        key: vapid().publicKey,
        queue: await jobs(user.id),
      });
    }
    source = await readCloud(uid, "ilearnSource", meta);
    if (!source || source.profile !== user.id) {
      return body.action === "load"
        ? respond({ alerts: false, key: vapid().publicKey })
        : respond({ error: "Connect iLearn first." }, 403);
    }
    if (body.action === "status" || body.action === "materials") {
      if (source.kind !== "account" || !source.student)
        return respond({ error: "A calendar link only allows reading dates." }, 403);
      return respond(
        body.action === "status"
          ? await readStatus(source.value, body.id, source.student)
          : await materials(source.value, body.id),
      );
    }
    if (body.action === "subscribe") {
      const device = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      const current = await readHub(source);
      const { seen } = diffHub(current, undefined, now);
      await sendAlert(body.phone, "This phone can now receive iLearn alerts.");
      await storeCloud(uid, {
        ilearnDevice: { id: device, source: source.id, phone: body.phone },
        ilearnSync: { device, seen, checked: now },
      });
      return respond({ ok: true });
    }
    const phone = await readCloud(uid, "ilearnDevice", meta);
    const sync = await readCloud(uid, "ilearnSync", meta);
    const alerts = phone?.source === source.id;
    let problem = alerts && sync?.device === phone.id ? sync?.problem : undefined;
    try {
      data = await readHub(source);
    } catch (err) {
      problem =
        err instanceof IlearnError ? err.message : "Couldn’t refresh iLearn. Check your connection and try again.";
    }
    return respond({
      data,
      connection: source.id,
      source: source.kind,
      alerts,
      checked: alerts ? sync?.checked : undefined,
      problem,
      key: vapid().publicKey,
      queue: await jobs(user.id),
    });
  } catch (err) {
    return err instanceof IlearnError
      ? respond({ error: err.message }, err.status)
      : respond({ error: "Couldn’t complete the iLearn request. Check your access and try again." }, 502);
  }
}
