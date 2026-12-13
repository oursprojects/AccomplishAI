import { NextRequest, NextResponse } from "next/server";
import { isAdminUser } from "@/lib/admin";
import { getUser } from "@/lib/supabase/server";
import { importFromBrowser } from "@/lib/ilearn-browser";
import { browserConfig } from "@/lib/ilearn-browser-config";
import { BrowserMessage } from "@/lib/ilearn-browser-data";
import type { BrowserEvent } from "@/lib/ilearn-hub";

export const maxDuration = 240;
const headers = { "Cache-Control": "private, no-store, no-transform", "Referrer-Policy": "no-referrer" };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });

export async function POST(request: NextRequest) {
  if (
    request.headers.get("origin") !== request.nextUrl.origin ||
    request.headers.get("x-ilearn-action") !== "temporary-read" ||
    (request.body !== null && (await request.text()) !== "")
  )
    return fail("Start the browser from your iLearn hub.", 403);
  const { user } = await getUser();
  if (!user || !isAdminUser(user)) return fail("Only the verified project owner can start this browser.", 403);
  const config = await browserConfig(user.clerkId).catch(() => undefined);
  if (!config) return fail("The free browser project hasn’t been connected.", 503);

  const lifetime = new AbortController();
  const timeout = AbortSignal.timeout(205000);
  const signal = AbortSignal.any([request.signal, lifetime.signal, timeout]);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const send = (event: BrowserEvent) => {
        if (lifetime.signal.aborted || request.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          lifetime.abort();
        }
      };
      send({ kind: "waiting" });
      const heartbeat = setInterval(() => send({ kind: "waiting" }), 8000);
      void importFromBrowser(config, signal, send)
        .then((data) => {
          if (!signal.aborted) send({ kind: "result", data });
          else if (timeout.aborted)
            send({ kind: "error", message: "The temporary browser expired. Start again when ready." });
        })
        .catch((error) => {
          // Provider and browser errors can contain private links. Return fixed text only.
          send({
            kind: "error",
            message: timeout.aborted
              ? "The temporary browser expired. Start again when ready."
              : error instanceof BrowserMessage
                ? error.message
                : "Couldn’t import iLearn. Check your free browser usage and school sign-in, then try again.",
          });
        })
        .finally(() => {
          clearInterval(heartbeat);
          if (!lifetime.signal.aborted) controller.close();
        });
    },
    cancel() {
      lifetime.abort();
    },
  });
  return new Response(stream, {
    headers: { ...headers, "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" },
  });
}
