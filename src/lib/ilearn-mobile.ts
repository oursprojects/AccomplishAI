import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { SCHOOL } from "./ilearn-hub";
import { IlearnError } from "./ilearn-service";

const launch = SCHOOL + "/admin/tool/mobile/launch.php";
const config = z.object({
  httpswwwroot: z.literal(SCHOOL),
  enablemobilewebservice: z.literal(1),
  enablewebservices: z.literal(1),
  maintenanceenabled: z.literal(0),
  launchurl: z.literal(launch),
  forcedurlscheme: z.string().nullish(),
  identityproviders: z.array(z.object({ name: z.string(), url: z.string() })),
});

export async function beginMobileLogin() {
  const response = await fetch(SCHOOL + "/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{ index: 0, methodname: "tool_mobile_get_public_config", args: {} }]),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const settings = config.safeParse(response.ok && (await response.json())?.[0]?.data);
  if (!settings.success || settings.data.forcedurlscheme)
    throw new IlearnError("iLearn is not offering a compatible mobile connection right now.", 403);
  const provider = settings.data.identityproviders.find((p) => /^google( account)?$/i.test(p.name.trim()));
  const url = provider && URL.parse(provider.url);
  const issuer = url?.searchParams.get("id");
  if (url?.origin !== SCHOOL || url.pathname !== "/auth/oauth2/login.php" || !issuer || !/^[1-9]\d*$/.test(issuer))
    throw new IlearnError("iLearn is not offering Google sign-in for apps right now.", 403);
  const passport = randomBytes(32).toString("hex");
  // Moodle defines the mobile response checksum as MD5(wwwroot + passport).
  // The random passport is single-use and never supplied by the requesting client.
  const proof = createHash("md5")
    .update(SCHOOL + passport)
    .digest("hex");
  const dest = new URL(launch);
  dest.search = new URLSearchParams({
    service: "moodle_mobile_app",
    passport,
    urlscheme: "web+accomplishilearn",
    oauthsso: issuer,
  }).toString();
  return { destination: dest.href, proof };
}
