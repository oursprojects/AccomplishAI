import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { checkBurstRateLimit, getQuotaAndAiSettings, getUserQuotaStatus } from "@/lib/admin";
import { resolveConnectedGeminiApiKey } from "@/lib/ai/external-providers";
import { getGroq, GROQ_STT_FALLBACK_MODEL, GROQ_STT_MODEL } from "@/lib/ai/groq";
import { getUser } from "@/lib/supabase/server";

const TRANSCRIBE_PROMPT =
  "Transcribe this student intern audio recording cleanly and accurately (English, Tagalog, or Taglish). Output only the spoken transcript without extra commentary.";

export async function POST(req: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { quota: quotaBefore, aiSettings } = await getQuotaAndAiSettings(supabase, user.id, user.email);
  if (quotaBefore.isBlocked) {
    return NextResponse.json(
      { error: "Your AI access is currently paused by the administrator." },
      { status: 403 },
    );
  }

  const burst = await checkBurstRateLimit(supabase, user.id, quotaBefore.isAdmin, aiSettings.globalRpmLimit);
  if (!burst.allowed) {
    return NextResponse.json(
      { error: "Too many requests in one minute. Please wait a few seconds." },
      { status: 429 },
    );
  }

  let audioBytes: Uint8Array | null = null;
  let mimeType = "audio/webm";
  let fileName = "voice-note.webm";

  try {
    const formData = await req.formData();
    const file = formData.get("audio");
    if (file instanceof File && file.size > 0) {
      if (file.size > 12 * 1024 * 1024) {
        return NextResponse.json({ error: "Audio clip exceeds 12 MB limit." }, { status: 400 });
      }
      audioBytes = new Uint8Array(await file.arrayBuffer());
      mimeType = file.type || "audio/webm";
      fileName = file.name || "voice-note.webm";
    }
  } catch {
    return NextResponse.json({ error: "Invalid audio form payload." }, { status: 400 });
  }

  if (!audioBytes || audioBytes.length === 0) {
    return NextResponse.json({ error: "No audio captured." }, { status: 400 });
  }

  const geminiKey = await resolveConnectedGeminiApiKey();
  const base64Audio = Buffer.from(audioBytes).toString("base64");

  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    for (const model of ["gemini-3.5-transcribe", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]) {
      try {
        const result = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { data: base64Audio, mimeType } },
                { text: TRANSCRIBE_PROMPT },
              ],
            },
          ],
        });
        const transcript = (result.text ?? "").trim();
        await supabase.from("prompt_usage_logs").insert({
          user_id: user.id,
          kind: "transcribe",
          model,
        });
        const quotaAfter = await getUserQuotaStatus(supabase, user.id, user.email);
        return NextResponse.json({ transcript, model, quota: quotaAfter });
      } catch (err) {
        console.warn(`[ai/transcribe] ${model} failed:`, err);
      }
    }
  }

  // Fallback to Groq Whisper if no Gemini key or Gemini transcription models exhausted
  try {
    const file = new File([Buffer.from(audioBytes)], fileName, { type: mimeType });
    const sttModels = [
      aiSettings.activeSttModel || GROQ_STT_MODEL,
      GROQ_STT_MODEL,
      GROQ_STT_FALLBACK_MODEL,
    ];
    for (const sttModel of Array.from(new Set(sttModels))) {
      try {
        const transcription = await getGroq().audio.transcriptions.create({
          file,
          model: sttModel,
          response_format: "text",
        });
        const transcript = String(transcription ?? "").trim();
        await supabase.from("prompt_usage_logs").insert({
          user_id: user.id,
          kind: "transcribe",
          model: sttModel,
        });
        const quotaAfter = await getUserQuotaStatus(supabase, user.id, user.email);
        return NextResponse.json({ transcript, model: sttModel, quota: quotaAfter });
      } catch (err) {
        console.warn(`[ai/transcribe] Groq ${sttModel} failed:`, err);
      }
    }
  } catch (err) {
    console.warn("[ai/transcribe] Groq fallback unavailable:", err);
  }

  return NextResponse.json(
    { error: "Voice transcription unavailable. Check your connected Gemini or server AI key." },
    { status: 502 },
  );
}
