import { NextResponse } from "next/server";
import { connection } from "next/server";
import { z } from "zod";
import {
  createAntiBotChallenge,
  createVerifiedHumanGrant,
  verifyAntiBotChallenge,
} from "@/lib/anti-bot";

const VerifyBodySchema = z.object({
  token: z.string().min(1),
  answer: z.union([z.string(), z.number()]),
  purpose: z.enum(["google_request", "reset_password"]).default("google_request"),
});

export async function GET() {
  await connection();
  return NextResponse.json(createAntiBotChallenge(), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const parsed = VerifyBodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please solve the verification math check." }, { status: 400 });
  }

  const check = verifyAntiBotChallenge(parsed.data.token, parsed.data.answer);
  if (!check.ok) {
    return NextResponse.json(
      { error: check.error, freshChallenge: createAntiBotChallenge() },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    grant: createVerifiedHumanGrant(parsed.data.purpose),
  });
}
