import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { checkBurstRateLimit, getQuotaAndAiSettings } from "@/lib/admin";
import { resolveConnectedGeminiApiKey } from "@/lib/ai/external-providers";
import { getUser } from "@/lib/supabase/server";

const BodySchema = z.object({
  text: z.string().trim().min(1).max(6000),
});

function sanitizeTextForSpeech(raw: string): string {
  return raw
    .replace(/```(?:chart|mermaid|file|export|document|json)?[\s\S]*?```/gi, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~>#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
}

function wrapPcmAsWav(pcmBytes: Uint8Array, sampleRate = 24000, channels = 1, bitsPerSample = 16): Uint8Array {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const wav = new ArrayBuffer(44 + pcmBytes.byteLength);
  const view = new DataView(wav);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcmBytes.byteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, pcmBytes.byteLength, true);

  new Uint8Array(wav, 44).set(pcmBytes);
  return new Uint8Array(wav);
}

export async function POST(req: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid speech text." }, { status: 400 });
  }

  const spokenText = sanitizeTextForSpeech(parsed.data.text);
  if (!spokenText) {
    return NextResponse.json({ fallback: "browser", text: "" });
  }

  const { quota, aiSettings } = await getQuotaAndAiSettings(supabase, user.id, user.email);
  if (quota.isBlocked) {
    return NextResponse.json({ error: "AI access paused by administrator." }, { status: 403 });
  }

  const burst = await checkBurstRateLimit(supabase, user.id, quota.isAdmin, aiSettings.globalRpmLimit);
  if (!burst.allowed) {
    return NextResponse.json({ fallback: "browser", text: spokenText });
  }

  const geminiKey = await resolveConnectedGeminiApiKey();
  if (!geminiKey) {
    return NextResponse.json({ fallback: "browser", text: spokenText });
  }

  const ai = new GoogleGenAI({ apiKey: geminiKey });
  const ttsModels = [
    "gemini-3.8-flash-lite-tts",
    "gemini-3.8-flash-tts",
    "gemini-3.1-flash-tts",
    "gemini-2.5-flash-tts",
  ];

  for (const model of ttsModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: spokenText,
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Kore" },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        const inline = part.inlineData;
        if (inline?.data) {
          const rawBytes = Uint8Array.from(Buffer.from(inline.data, "base64"));
          const mime = inline.mimeType ?? "audio/L16;rate=24000";

          if (/pcm|l16/i.test(mime)) {
            const rateMatch = mime.match(/rate=(\d+)/i);
            const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
            const wavBytes = wrapPcmAsWav(rawBytes, sampleRate);
            return new NextResponse(Buffer.from(wavBytes), {
              headers: {
                "Content-Type": "audio/wav",
                "Cache-Control": "no-store",
              },
            });
          }

          return new NextResponse(Buffer.from(rawBytes), {
            headers: {
              "Content-Type": mime,
              "Cache-Control": "no-store",
            },
          });
        }
      }
    } catch (err) {
      console.warn(`[ai/tts] ${model} failed:`, err);
    }
  }

  return NextResponse.json({ fallback: "browser", text: spokenText });
}
