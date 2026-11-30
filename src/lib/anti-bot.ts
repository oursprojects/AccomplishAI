import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";

export interface AntiBotChallenge {
  question: string;
  token: string;
  expiresAt: number;
}

const TTL_MS = 15 * 60 * 1000;

function getSigningSecret(): string {
  return (
    process.env.ANTI_BOT_SECRET?.trim() ||
    process.env.CLERK_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "accomplish-ai-human-challenge-fallback"
  );
}

function signPayload(payloadB64: string): string {
  return createHmac("sha256", getSigningSecret()).update(payloadB64).digest("base64url");
}

/**
 * Generates an easy human-readable math puzzle paired with a signed, expiring token.
 * Requires zero external APIs or third-party CAPTCHA services.
 */
export function createAntiBotChallenge(): AntiBotChallenge {
  const opIndex = randomBytes(1)[0] % 3;
  const r1 = (randomBytes(1)[0] % 9) + 2; // 2..10
  const r2 = (randomBytes(1)[0] % 8) + 1; // 1..8

  let question = "";
  let answer = 0;

  if (opIndex === 0) {
    question = `${r1} + ${r2} = ?`;
    answer = r1 + r2;
  } else if (opIndex === 1) {
    const big = Math.max(r1, r2) + 3;
    const small = Math.min(r1, r2);
    question = `${big} − ${small} = ?`;
    answer = big - small;
  } else {
    const a = (r1 % 6) + 2; // 2..7
    const b = (r2 % 5) + 2; // 2..6
    question = `${a} × ${b} = ?`;
    answer = a * b;
  }

  const expiresAt = Date.now() + TTL_MS;
  const nonce = randomBytes(8).toString("hex");
  const payload = JSON.stringify({ ans: String(answer), exp: expiresAt, nonce });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const sig = signPayload(payloadB64);

  return {
    question,
    token: `${payloadB64}.${sig}`,
    expiresAt,
  };
}

export function verifyAntiBotChallenge(
  token: string | undefined | null,
  submittedAnswer: string | number | undefined | null,
): { ok: true } | { ok: false; error: string } {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    return { ok: false, error: "Please refresh and solve the human verification math question." };
  }

  const normalizedAnswer = String(submittedAnswer ?? "")
    .trim()
    .replace(/[^0-9-]/g, "");
  if (!normalizedAnswer) {
    return { ok: false, error: "Please enter your answer to the math check." };
  }

  const [payloadB64, sig] = token.split(".", 2);
  if (!payloadB64 || !sig) {
    return { ok: false, error: "Verification token expired. Please try a new math question." };
  }

  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: "Verification signature is invalid. Please refresh the math check." };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      ans?: string;
      exp?: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) {
      return { ok: false, error: "Math check expired. Please solve the new question." };
    }
    if (parsed.ans !== normalizedAnswer) {
      return { ok: false, error: "Incorrect math answer. Please double-check and try again." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Verification check failed. Please refresh and try again." };
  }
}

export function createVerifiedHumanGrant(purpose: "google_request" | "reset_password"): string {
  const payloadB64 = Buffer.from(
    JSON.stringify({
      purpose,
      exp: Date.now() + 10 * 60 * 1000,
      nonce: randomBytes(8).toString("hex"),
    }),
    "utf8",
  ).toString("base64url");
  return `${payloadB64}.${signPayload(payloadB64)}`;
}

export function verifyHumanGrant(
  grant: string | null | undefined,
  expectedPurpose: "google_request" | "reset_password",
): boolean {
  if (!grant || !grant.includes(".")) return false;
  const [payloadB64, sig] = grant.split(".", 2);
  if (!payloadB64 || !sig) return false;
  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      purpose?: string;
      exp?: number;
    };
    return parsed.purpose === expectedPurpose && Boolean(parsed.exp && Date.now() <= parsed.exp);
  } catch {
    return false;
  }
}

