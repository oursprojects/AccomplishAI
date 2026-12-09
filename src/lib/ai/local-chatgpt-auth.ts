import "server-only";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";

const issuer = "https://auth.openai.com";
export const responsesResource = "https://api.openai.com/v1";
const dynamicClient = "dynamic_agent_client";
const planScopes = ["resource.invoke", "chatgpt.tokens.use.direct"];
const jwks = createRemoteJWKSet(new URL("/.well-known/jwks.json", issuer), { timeoutDuration: 5000 });
const directory = join(process.cwd(), ".accomplish-local");

const grantSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: z.number(),
});
const accountSchema = z.object({
  clientId: z.string().regex(/^oaiapp_[A-Za-z0-9_-]+$/),
  subject: z.string().min(1).optional(),
  email: z.string().optional(),
  grant: grantSchema.optional(),
  reauthRequired: z.boolean().optional(),
});
type Account = z.infer<typeof accountSchema>;
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive(),
  id_token: z.string().optional(),
  scope: z.string().optional(),
  token_type: z.string().regex(/^bearer$/i),
});

export class LocalChatGptError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function localChatGptOrigin(request: Request) {
  if (process.env.ACCOMPLISH_LOCAL_CHATGPT !== "1" || process.env.VERCEL) return null;
  const host = request.headers.get("host");
  if (!host || !/^(localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(host)) return null;
  const forwarded = request.headers.get("x-forwarded-host");
  if (forwarded && forwarded !== host) return null;
  const origin = `http://${host}`;
  if (request.headers.get("sec-fetch-site") === "cross-site") return null;
  if (request.method !== "GET" && request.headers.get("origin") !== origin) return null;
  return origin;
}

function dpapi(value: string, operation: "Protect" | "Unprotect"): Promise<string> {
  // Use the Windows user's OS-backed key. The input is piped, never a process argument.
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security;
    $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());
    $result=[System.Security.Cryptography.ProtectedData]::${operation}(
      $bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    [Console]::Write([Convert]::ToBase64String($result))`;
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    });
    const timer = setTimeout(() => child.kill(), 5000);
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    child.stdin.on("error", reject);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !output) reject(new Error("Windows could not open the protected ChatGPT credentials."));
      else resolve(output);
    });
    child.stdin.end(value);
  });
}

const credentialPath = (userId: string) => join(directory, `${createHash("sha256").update(userId).digest("hex")}.session`);

async function getAccount(userId: string): Promise<Account | null> {
  const saved = await readFile(credentialPath(userId), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (saved === null) return null;
  const plaintext = process.platform === "win32"
    ? Buffer.from(await dpapi(saved, "Unprotect"), "base64").toString("utf8")
    : saved;
  return accountSchema.parse(JSON.parse(plaintext));
}

async function saveAccount(userId: string, account: Account) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const data = JSON.stringify(account);
  const stored = process.platform === "win32" ? await dpapi(Buffer.from(data).toString("base64"), "Protect") : data;
  const file = credentialPath(userId);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, stored, { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function getHostId() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "host-id");
  await writeFile(file, `urn:uuid:${randomUUID()}`, { mode: 0o600, flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  return (await readFile(file, "utf8")).trim();
}

const globals = globalThis as typeof globalThis & {
  accomplishChatGptOperations?: Map<string, Promise<unknown>>;
  accomplishChatGptAttempts?: Map<string, Server>;
};
const operations = (globals.accomplishChatGptOperations ??= new Map());
const attempts = (globals.accomplishChatGptAttempts ??= new Map());

function serializeAccount<T>(userId: string, work: () => Promise<T>) {
  const result = (operations.get(userId) ?? Promise.resolve()).catch(() => {}).then(work);
  operations.set(userId, result);
  function clear() { if (operations.get(userId) === result) operations.delete(userId); }
  void result.then(clear, clear);
  return result;
}

async function tokenRequest(params: Record<string, string>) {
  const response = await fetch(`${issuer}/api/accounts/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({ ...params, resource: responsesResource }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json();
  if (!response.ok) {
    if (body?.error === "invalid_grant") throw new LocalChatGptError("Reconnect your account in Profile to use ChatGPT.", 409);
    throw new LocalChatGptError("ChatGPT sign-in could not reach an authorized session. Try again from Profile.", 502);
  }
  return tokenSchema.parse(body);
}

function buildGrant(tokens: z.infer<typeof tokenSchema>, previous?: Account["grant"]) {
  if ((tokens.scope !== undefined || !previous) &&
      !planScopes.every((scope) => tokens.scope?.split(/\s+/).includes(scope))) {
    throw new LocalChatGptError("Enable plan usage during ChatGPT sign-in, then reconnect in Profile.", 403);
  }
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
}

export async function getLocalChatGptStatus(userId: string) {
  const account = await getAccount(userId);
  return {
    selected: Boolean(account?.grant || account?.reauthRequired),
    connected: Boolean(account?.grant),
    email: account?.grant ? account.email ?? null : null,
  };
}

export async function localChatGptUser(request: Request, userId: string) {
  if (!localChatGptOrigin(request)) return undefined;
  return (await getLocalChatGptStatus(userId)).selected ? userId : undefined;
}

export async function localChatGptAccessToken(userId: string) {
  return serializeAccount(userId, async () => {
    const account = await getAccount(userId);
    if (!account?.grant) throw new LocalChatGptError("Connect ChatGPT in Profile first.", 409);
    if (account.grant.expiresAt > Date.now() + 60_000) return account.grant.accessToken;
    if (!account.grant.refreshToken) throw new LocalChatGptError("Your ChatGPT session expired. Reconnect in Profile.", 409);
    try {
      const tokens = await tokenRequest({
        grant_type: "refresh_token", client_id: account.clientId, refresh_token: account.grant.refreshToken,
      });
      const grant = buildGrant(tokens, account.grant);
      await saveAccount(userId, { ...account, grant });
      return grant.accessToken;
    } catch (error) {
      if (error instanceof LocalChatGptError && [403, 409].includes(error.status)) {
        await saveAccount(userId, { ...account, grant: undefined, reauthRequired: true });
      }
      throw error;
    }
  });
}

export async function startLocalChatGptSignIn(userId: string, appOrigin: string) {
  return serializeAccount(userId, async () => {
    attempts.get(userId)?.close();
    const hostId = await getHostId();
    const previous = await getAccount(userId);
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const listener = createServer(async (req, res) => {
      const callback = URL.parse(req.url ?? "/", redirectUri);
      if (!callback) {
        res.writeHead(400).end();
        return;
      }
      const params = callback.searchParams;
      if (req.method !== "GET" || callback.pathname !== "/auth/callback" ||
          req.headers.host !== new URL(redirectUri).host || params.get("state") !== state ||
          attempts.get(userId) !== listener) {
        res.writeHead(400, { "Cache-Control": "no-store" }).end("Open the ChatGPT sign-in link from AccomplishAI.");
        return;
      }
      attempts.delete(userId);
      listener.close();
      let status = "error";
      try {
        if (params.has("error")) status = "cancelled";
        else await serializeAccount(userId, async () => {
          const code = params.get("code");
          const returnedClient = params.get("client_id");
          const clientId = previous?.clientId ?? returnedClient;
          if (!code || !clientId || (returnedClient && returnedClient !== clientId) ||
              !accountSchema.shape.clientId.safeParse(clientId).success) return;
          if (!previous) await saveAccount(userId, { clientId });
          const tokens = await tokenRequest({
            grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri,
          });
          if (!tokens.id_token) return;
          const { payload } = await jwtVerify(tokens.id_token, jwks, {
            algorithms: ["RS256"], issuer, audience: clientId, requiredClaims: ["exp", "sub", "nonce"],
          });
          if (!payload.sub || payload.nonce !== nonce || (payload.azp && payload.azp !== clientId) ||
              (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId) ||
              (previous?.subject && previous.subject !== payload.sub)) return;
          const email = typeof payload.email === "string" ? payload.email : undefined;
          await saveAccount(userId, { clientId, subject: payload.sub, email, grant: buildGrant(tokens) });
          status = "connected";
        });
      } catch (error) {
        status = error instanceof LocalChatGptError && error.status === 403 ? "plan-required" : "error";
      }
      res.writeHead(303, {
        Location: `${appOrigin}/profile?chatgpt=${status}`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      }).end();
    });
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => {
        listener.removeListener("error", reject);
        resolve();
      });
    });
    const address = listener.address();
    if (!address || typeof address === "string") {
      listener.close();
      throw new Error("Could not start the local ChatGPT sign-in callback.");
    }
    const redirectUri = `http://127.0.0.1:${address.port}/auth/callback`;
    attempts.set(userId, listener);
    const timer = setTimeout(() => listener.close(), 10 * 60_000);
    timer.unref();
    listener.once("close", () => {
      clearTimeout(timer);
      if (attempts.get(userId) === listener) attempts.delete(userId);
    });
    const authorization = new URL("/api/accounts/authorize", issuer);
    authorization.search = new URLSearchParams({
      client_id: previous?.clientId ?? dynamicClient,
      ...(previous ? {} : { agent_name_hint: "AccomplishAI" }),
      ext_agent_host_id: hostId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: ["openid", "profile", "email", "offline_access", ...planScopes].join(" "),
      resource: responsesResource,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    return authorization.toString();
  });
}

export async function disconnectLocalChatGpt(userId: string) {
  return serializeAccount(userId, async () => {
    attempts.get(userId)?.close();
    const account = await getAccount(userId);
    if (!account) return true;
    if (!account.grant) {
      await saveAccount(userId, { ...account, reauthRequired: false });
      return true;
    }
    let revoked = false;
    if (account.grant.refreshToken) {
      try {
        const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
          redirect: "error", signal: AbortSignal.timeout(4000),
        });
        const endpoint = new URL((await response.json()).revocation_endpoint);
        if (response.ok && endpoint.origin === issuer) {
          const result = await fetch(endpoint, {
            method: "POST",
            body: new URLSearchParams({
              token: account.grant.refreshToken, token_type_hint: "refresh_token", client_id: account.clientId,
            }),
            redirect: "error", signal: AbortSignal.timeout(5000),
          });
          revoked = result.status === 200;
        }
      } catch { /* Clear local access even if OpenAI could not confirm revocation. */ }
    }
    await saveAccount(userId, { ...account, grant: undefined, reauthRequired: false });
    return revoked;
  });
}
