import { NextRequest, NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/admin";
import { storeCloud } from "@/lib/ilearn-cloud";
import { serverConfig, setupSchema, SetupError, validateProject } from "@/lib/ilearn-browser-config";
import { IlearnError } from "@/lib/ilearn-service";
import { z } from "zod";

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const actions = z.discriminatedUnion("action", [setupSchema, z.object({ action: z.literal("remove") }).strict()]);

export async function POST(request: NextRequest) {
  if (
    request.headers.get("origin") !== request.nextUrl.origin ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    (request.nextUrl.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname))
  )
    return reply({ error: "Open iLearn on the secure AccomplishAI site." }, 403);
  const { user } = await getUser();
  if (!user || !isAdminUser(user))
    return reply({ error: "Only the verified owner can manage the temporary browser." }, 403);
  if (Number(request.headers.get("content-length")) > 1024)
    return reply({ error: "Check your Browserbase details." }, 413);
  const body = actions.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return reply({ error: "Check the Browserbase key, project ID and free plan confirmation." }, 400);
  try {
    if (body.data.action === "remove") {
      await storeCloud(user.clerkId, { ilearnBrowserProject: null });
      return reply({ removed: true });
    }
    if (serverConfig()) return reply({ error: "A server-managed project is already active." }, 409);
    const { config, minutes } = await validateProject(body.data, request.signal);
    await storeCloud(user.clerkId, { ilearnBrowserProject: config });
    return reply({ connected: true, minutes });
  } catch (error) {
    if (error instanceof SetupError || error instanceof IlearnError) return reply({ error: error.message }, 400);
    return reply(
      { error: "Couldn’t verify or save the project. Check your Browserbase key and project ID, then try again." },
      502,
    );
  }
}
