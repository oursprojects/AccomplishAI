import { NextResponse } from "next/server";
import { GoogleGenAI, Modality } from "@google/genai";
import { z } from "zod";
import { getQuotaAndAiSettings } from "@/lib/admin";
import { resolveConnectedGeminiApiKey } from "@/lib/ai/external-providers";
import { getUser } from "@/lib/supabase/server";

const BodySchema = z.object({
  mode: z.enum(["transcribe", "voice"]).default("transcribe"),
  preferGemini4: z.boolean().optional(),
});

export async function POST(req: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { quota } = await getQuotaAndAiSettings(supabase, user.id, user.email);
  if (quota.isBlocked) {
    return NextResponse.json(
      { error: "Your AI access is currently paused by the administrator." },
      { status: 403 },
    );
  }

  let body: z.infer<typeof BodySchema> = { mode: "transcribe" };
  try {
    const parsed = BodySchema.safeParse(await req.json());
    if (parsed.success) body = parsed.data;
  } catch {
    body = { mode: "transcribe" };
  }

  const geminiKey = await resolveConnectedGeminiApiKey();
  if (!geminiKey) {
    return NextResponse.json(
      {
        error: "No Google Gemini API key connected yet. Add one Gemini API key in Admin Settings to use Live Voice & Transcribe.",
        code: "no_gemini_key",
      },
      { status: 400 },
    );
  }

  const candidateModels =
    body.mode === "transcribe"
      ? ["gemini-3.5-transcribe-live"]
      : body.preferGemini4
        ? ["gemini-4-live", "gemini-3.8-live"]
        : ["gemini-3.8-live", "gemini-4-live"];

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: { apiVersion: "v1alpha" },
  });

  const now = Date.now();
  const newSessionExpireTime = new Date(now + 2 * 60_000).toISOString();
  const expireTime = new Date(now + 15 * 60_000).toISOString();

  let lastErr: unknown;
  for (const model of candidateModels) {
    try {
      const config =
        body.mode === "transcribe"
          ? {
              responseModalities: [Modality.TEXT],
              inputAudioTranscription: {},
            }
          : {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction:
                "You are Accomplish AI Live Assistant helping a student intern log OJT tasks concisely. Keep spoken replies friendly and crisp (under 3 sentences).",
            };

      const token = await ai.authTokens.create({
        config: {
          uses: 2,
          newSessionExpireTime,
          expireTime,
          liveConnectConstraints: {
            model,
            config,
          },
        },
      });

      if (token.name) {
        return NextResponse.json({
          token: token.name,
          model,
          mode: body.mode,
          expiresAt: expireTime,
        });
      }
    } catch (err) {
      lastErr = err;
      console.warn(`[live-token] failed creating token for ${model}:`, err);
    }
  }

  return NextResponse.json(
    {
      error:
        lastErr instanceof Error
          ? `Could not start Gemini Live session: ${lastErr.message}`
          : "Could not start Gemini Live session.",
      code: "live_token_failed",
    },
    { status: 502 },
  );
}
