import "server-only";
import { createECDH, createHash, hkdfSync } from "node:crypto";

import { EncryptJWT, jwtDecrypt } from "jose";
import * as webpush from "web-push";
import { z } from "zod";
import { IlearnError } from "./ilearn-service";
import type { Source } from "./ilearn-feed";
import type { HubData } from "./ilearn-hub";

async function clerkClient() {
  return (await import("@clerk/nextjs/server")).clerkClient();
}

// Clerk private metadata stays on the backend. Keep school credentials out of session claims.
function derive(purpose: string) {
  const secret = process.env.ILEARN_SESSION_SECRET || process.env.PERSONAL_GROQ_ENCRYPTION_KEY;
  if (!secret || secret.length < 32)
    throw new IlearnError("Configure the iLearn encryption secret before connecting.", 503);
  return Buffer.from(hkdfSync("sha256", secret, "accomplish:ilearn:v1", purpose, 32));
}
export function vapid() {
  const key = createECDH("prime256v1");
  key.setPrivateKey(derive("push"));
  return {
    subject: "https://accomplishai.vercel.app",
    publicKey: key.getPublicKey().toString("base64url"),
    privateKey: key.getPrivateKey().toString("base64url"),
  };
}

export const subscription = z.object({
  endpoint: z
    .string()
    .max(1024)
    .refine((value) => {
      const url = URL.parse(value);
      return (
        !!url &&
        url.protocol === "https:" &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.hash &&
        [
          "fcm.googleapis.com",
          "updates.push.services.mozilla.com",
          "web.push.apple.com",
          "push.services.mozilla.com",
        ].includes(url.hostname)
      );
    }),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}$/), auth: z.string().regex(/^[\w-]{22}$/) }),
});
type Device = z.infer<typeof subscription>;
type Fields = {
  ilearnBrowserProject: { apiKey: string; projectId: string };
  ilearnSource: Source & { profile: string; student?: number };
  ilearnDevice: { source: string; phone: Device; id: string };
  ilearnSync: { device: string; seen: string[]; checked: number; problem?: string };
};
type Meta = Record<string, unknown>;
export async function seal(uid: string, field: string, data: unknown) {
  return new EncryptJWT({ data })
    .setSubject(uid)
    .setAudience(field)
    .setIssuedAt()
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(derive("store:" + field));
}
export async function unseal(uid: string, field: string, cipher: string) {
  const { payload } = await jwtDecrypt(cipher, derive("store:" + field), { subject: uid, audience: field });
  return payload.data;
}
export async function readCloud<K extends keyof Fields>(
  uid: string,
  field: K,
  metadata?: Meta,
): Promise<Fields[K] | undefined> {
  const meta = metadata ?? (await (await clerkClient()).users.getUser(uid)).privateMetadata;
  const cipher = meta[field];
  if (typeof cipher !== "string") return;
  try {
    return (await unseal(uid, field, cipher)) as Fields[K];
  } catch {
    throw new IlearnError("Reconnect iLearn to refresh this saved connection.", 403);
  }
}
export async function storeCloud(uid: string, changes: { [K in keyof Fields]?: Fields[K] | null }) {
  const privateMetadata: Record<string, string | null> = {};
  for (const [field, value] of Object.entries(changes))
    privateMetadata[field] = value == null ? null : await seal(uid, field, value);
  await (await clerkClient()).users.updateUserMetadata(uid, { privateMetadata });
}
export async function sendAlert(phone: Device, body: string) {
  await webpush.sendNotification(subscription.parse(phone), JSON.stringify({ body }), {
    vapidDetails: vapid(),
    TTL: 3600,
    timeout: 6000,
  });
}
export async function receipt(uid: string, sourceId: string, body: string) {
  const device = await readCloud(uid, "ilearnDevice");
  if (device?.source === sourceId) await sendAlert(device.phone, body);
}

// Keep a bounded, opaque snapshot rather than student records or grades in metadata.
const digest = (key: string) => createHash("sha256").update(key).digest("base64url").slice(0, 10);
export function diffHub(data: HubData, previous: string[] | undefined, now: number) {
  const keys = new Set<string>();
  const old = new Set(previous);
  const messages = new Set<string>();
  function track(key: string, message: string) {
    const hash = digest(key);
    keys.add(hash);
    if (previous && !old.has(hash) && keys.size <= 180) messages.add(message);
  }
  const sorted = [...data.items].sort((a, b) => Math.abs(a.due - now) - Math.abs(b.due - now));
  for (const a of sorted.slice(0, 100)) {
    const id = a.id + "-" + a.due;
    track("item" + id, data.source === "calendar" ? "New or updated calendar event" : "New or updated assignment");
    const left = a.due - now;
    // A calendar event does not establish whether the student has submitted anything.
    if (left > 0 && left <= 86400) track("day" + id, "A deadline is within 24 hours");
    if (left > 0 && left <= 7200) track("soon" + id, "A deadline is within 2 hours");
  }
  for (const n of data.news)
    track(
      "news" + n.id,
      /grade|feedback/i.test(n.title)
        ? "New grade or feedback"
        : /announcement/i.test(n.title)
          ? "New course announcement"
          : "New iLearn notice",
    );
  return { seen: Array.from(keys).slice(0, 180), messages: Array.from(messages) };
}
