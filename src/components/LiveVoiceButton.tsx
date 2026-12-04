"use client";

import { useEffect, useRef, useState } from "react";
import { AudioLines, Loader2, Mic, ShieldAlert, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

interface LiveVoiceButtonProps {
  disabled?: boolean;
  onAppendText: (text: string) => void;
  onSendLiveNotes?: (text: string) => void;
}

type MicCheckResult =
  | { ok: true; stream: MediaStream }
  | { ok: false; kind: "denied" | "insecure" | "missing_device" | "unsupported"; message: string };

function float32To16kPcmBase64(input: Float32Array, inputSampleRate: number): string {
  const ratio = inputSampleRate / 16000;
  const targetLen = ratio > 1 ? Math.floor(input.length / ratio) : input.length;
  const pcm = new Int16Array(targetLen);

  for (let i = 0; i < targetLen; i++) {
    const idx = ratio > 1 ? Math.min(input.length - 1, Math.floor(i * ratio)) : i;
    const sample = Math.max(-1, Math.min(1, input[idx]));
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Pcm24kToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

async function requestMicrophoneStream(): Promise<MicCheckResult> {
  if (typeof window === "undefined") {
    return { ok: false, kind: "unsupported", message: "Microphone requires a browser environment." };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      kind: "insecure",
      message: "Mobile & desktop browsers require HTTPS (or localhost) for microphone access.",
    };
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    return {
      ok: false,
      kind: "unsupported",
      message: "This browser does not support live microphone recording.",
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    return { ok: true, stream };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return {
        ok: false,
        kind: "missing_device",
        message: "No microphone device was detected on this device.",
      };
    }
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
      return {
        ok: false,
        kind: "denied",
        message:
          "Microphone permission is blocked or dismissed. Tap the lock/settings icon in your browser bar → Allow Microphone, then tap Allow Microphone & Reconnect.",
      };
    }
    return {
      ok: false,
      kind: "denied",
      message:
        err instanceof Error && err.message
          ? err.message
          : "Could not access microphone. Please allow microphone permission in browser settings.",
    };
  }
}

export function LiveVoiceButton({ disabled, onAppendText, onSendLiveNotes }: LiveVoiceButtonProps) {
  const [dictating, setDictating] = useState(false);
  const [dictatingFallback, setDictatingFallback] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const [liveModalOpen, setLiveModalOpen] = useState(false);
  const [liveActive, setLiveActive] = useState(false);
  const [liveStatus, setLiveStatus] = useState("Ready");
  const [permissionHelp, setPermissionHelp] = useState<string | null>(null);
  const [liveUserNotes, setLiveUserNotes] = useState<string[]>([]);
  const [liveAiReplies, setLiveAiReplies] = useState<string[]>([]);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sessionRef = useRef<{ close: () => void; sendRealtimeInput: (p: Record<string, unknown>) => void } | null>(
    null,
  );
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);

  function stopHardwareAudio() {
    try {
      sessionRef.current?.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // Ignore close race
    }
    try {
      sessionRef.current?.close();
    } catch {
      // Ignore
    }
    sessionRef.current = null;

    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (playbackCtxRef.current) {
      void playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }
    nextPlayTimeRef.current = 0;

    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      stopHardwareAudio();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  function unlockPlaybackContext() {
    try {
      const ctx =
        playbackCtxRef.current ??
        (playbackCtxRef.current = new AudioContext({ sampleRate: 24000 }));
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore AudioContext init constraints
    }
  }

  function schedulePcm24kAudio(base64Pcm: string) {
    try {
      const ctx =
        playbackCtxRef.current ??
        (playbackCtxRef.current = new AudioContext({ sampleRate: 24000 }));
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      const samples = base64Pcm24kToFloat32(base64Pcm);
      if (samples.length === 0) return;
      const buffer = ctx.createBuffer(1, samples.length, 24000);
      buffer.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.02, nextPlayTimeRef.current);
      src.start(startAt);
      nextPlayTimeRef.current = startAt + buffer.duration;
    } catch {
      // Ignore browser playback interruptions
    }
  }

  async function startBatchFallbackDictation(existingStream?: MediaStream) {
    if (dictatingFallback) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      return;
    }
    let stream = existingStream;
    if (!stream) {
      const mic = await requestMicrophoneStream();
      if (!mic.ok) {
        toast.error(mic.message);
        return;
      }
      stream = mic.stream;
    }

    try {
      streamRef.current = stream;
      recordedChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      mediaRecorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        setDictatingFallback(false);
        stopHardwareAudio();
        const blob = new Blob(recordedChunksRef.current, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 100) return;
        setConnecting(true);
        try {
          const fd = new FormData();
          fd.append("audio", blob, "voice-note.webm");
          const res = await fetch("/api/ai/transcribe", { method: "POST", body: fd });
          const json = (await res.json()) as { transcript?: string; error?: string };
          if (res.ok && json.transcript) {
            onAppendText(json.transcript);
            toast.success("Transcribed audio note.");
          } else {
            toast.error(json.error ?? "Could not transcribe recording.");
          }
        } finally {
          setConnecting(false);
        }
      };
      rec.start();
      setDictatingFallback(true);
    } catch {
      stopHardwareAudio();
      toast.error("Could not start audio recorder on this browser.");
    }
  }

  async function toggleLiveDictation() {
    if (dictatingFallback) {
      await startBatchFallbackDictation();
      return;
    }
    if (dictating) {
      setDictating(false);
      stopHardwareAudio();
      return;
    }
    if (connecting || disabled) return;

    setConnecting(true);
    let capturedStream: MediaStream | null = null;
    try {
      // Request microphone FIRST directly inside user tap gesture (critical for iOS Safari & Android Chrome)
      const mic = await requestMicrophoneStream();
      if (!mic.ok) {
        toast.error(mic.message);
        setLiveModalOpen(true);
        setLiveStatus("Microphone permission needed");
        setPermissionHelp(mic.message);
        return;
      }
      capturedStream = mic.stream;
      streamRef.current = capturedStream;

      const tokRes = await fetch("/api/ai/live-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "transcribe" }),
      });
      const tokJson = (await tokRes.json()) as {
        token?: string;
        model?: string;
        code?: string;
        error?: string;
      };

      if (!tokRes.ok || !tokJson.token || !tokJson.model) {
        toast.info(
          tokJson.code === "no_gemini_key"
            ? "Using recorded transcription fallback (add Gemini key in Admin for unlimited live stream)."
            : "Switching to recorded audio transcription.",
        );
        setConnecting(false);
        await startBatchFallbackDictation(capturedStream);
        return;
      }

      const { GoogleGenAI, Modality } = await import("@google/genai");
      const ai = new GoogleGenAI({
        apiKey: tokJson.token,
        httpOptions: { apiVersion: "v1alpha" },
      });

      const session = await ai.live.connect({
        model: tokJson.model,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setDictating(true);
          },
          onmessage: (msg) => {
            const finalChunk = msg.serverContent?.inputTranscription?.text?.trim();
            if (finalChunk) {
              onAppendText(finalChunk);
            }
          },
          onerror: () => {
            setDictating(false);
            stopHardwareAudio();
          },
          onclose: () => {
            setDictating(false);
            stopHardwareAudio();
          },
        },
      });

      sessionRef.current = session as unknown as typeof sessionRef.current;

      const ctx = new AudioContext({ sampleRate: 16000 });
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(capturedStream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (ev) => {
        if (!sessionRef.current) return;
        const floatData = ev.inputBuffer.getChannelData(0);
        const b64 = float32To16kPcmBase64(floatData, ctx.sampleRate);
        sessionRef.current.sendRealtimeInput({
          audio: { data: b64, mimeType: "audio/pcm;rate=16000" },
        });
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      setDictating(true);
      toast.success("Live dictation active (unlimited RPD) — speak naturally!");
    } catch {
      if (capturedStream) {
        toast.info("Falling back to recorded audio transcription.");
        await startBatchFallbackDictation(capturedStream);
      } else {
        stopHardwareAudio();
      }
    } finally {
      setConnecting(false);
    }
  }

  async function startLiveVoiceAssistant() {
    if (liveActive) {
      setLiveActive(false);
      setLiveStatus("Stopped");
      stopHardwareAudio();
      return;
    }

    setLiveModalOpen(true);
    setPermissionHelp(null);
    setLiveStatus("Requesting microphone permission...");
    setLiveUserNotes([]);
    setLiveAiReplies([]);

    // Request microphone & unlock speaker audio synchronously inside tap gesture for mobile Safari/Chrome
    unlockPlaybackContext();
    const mic = await requestMicrophoneStream();
    if (!mic.ok) {
      setLiveStatus("Microphone permission needed");
      setPermissionHelp(mic.message);
      return;
    }
    const stream = mic.stream;
    streamRef.current = stream;

    setLiveStatus("Connecting to Gemini Live (Unlimited)...");

    try {
      const tokRes = await fetch("/api/ai/live-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "voice" }),
      });
      const tokJson = (await tokRes.json()) as {
        token?: string;
        model?: string;
        error?: string;
      };
      if (!tokRes.ok || !tokJson.token || !tokJson.model) {
        stopHardwareAudio();
        setLiveStatus(tokJson.error ?? "Could not start Live Voice session.");
        return;
      }

      const { GoogleGenAI, Modality } = await import("@google/genai");
      const ai = new GoogleGenAI({
        apiKey: tokJson.token,
        httpOptions: { apiVersion: "v1alpha" },
      });

      const session = await ai.live.connect({
        model: tokJson.model,
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setLiveActive(true);
            setPermissionHelp(null);
            setLiveStatus(`Live (${tokJson.model}) — speak anytime`);
          },
          onmessage: (msg) => {
            const sc = msg.serverContent;
            if (!sc) return;
            if (sc.interrupted) {
              nextPlayTimeRef.current = 0;
            }
            if (sc.modelTurn?.parts) {
              for (const part of sc.modelTurn.parts) {
                if (part.inlineData?.data) {
                  schedulePcm24kAudio(part.inlineData.data);
                }
              }
            }
            const userSaid = sc.inputTranscription?.text?.trim();
            if (userSaid) {
              setLiveUserNotes((prev) => [...prev.slice(-15), userSaid]);
            }
            const aiSaid = sc.outputTranscription?.text?.trim();
            if (aiSaid) {
              setLiveAiReplies((prev) => [...prev.slice(-15), aiSaid]);
            }
          },
          onerror: () => {
            setLiveActive(false);
            setLiveStatus("Connection interrupted");
            stopHardwareAudio();
          },
          onclose: () => {
            setLiveActive(false);
            setLiveStatus("Session ended");
            stopHardwareAudio();
          },
        },
      });

      sessionRef.current = session as unknown as typeof sessionRef.current;

      const ctx = new AudioContext({ sampleRate: 16000 });
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (ev) => {
        if (!sessionRef.current) return;
        const floatData = ev.inputBuffer.getChannelData(0);
        const b64 = float32To16kPcmBase64(floatData, ctx.sampleRate);
        sessionRef.current.sendRealtimeInput({
          audio: { data: b64, mimeType: "audio/pcm;rate=16000" },
        });
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      setLiveActive(true);
    } catch (err) {
      stopHardwareAudio();
      setLiveActive(false);
      setLiveStatus(err instanceof Error ? err.message : "Could not start Live Voice.");
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || connecting || liveActive}
        onClick={() => void toggleLiveDictation()}
        title={
          dictating || dictatingFallback
            ? "Stop voice dictation"
            : "Dictate tasks with Gemini Live Transcribe (Unlimited)"
        }
        aria-label={dictating || dictatingFallback ? "Stop dictation" : "Voice dictation"}
        className={`inline-flex size-9 sm:size-8 items-center justify-center rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
          dictating || dictatingFallback
            ? "border-red-300 bg-red-50 text-red-700 animate-pulse"
            : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#EFE9DF] hover:text-[#1F1B16]"
        }`}
      >
        {connecting ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : dictating || dictatingFallback ? (
          <Square className="size-3 fill-current" />
        ) : (
          <Mic className="size-3.5" />
        )}
      </button>

      <button
        type="button"
        disabled={disabled || connecting || dictating || dictatingFallback}
        onClick={() => void startLiveVoiceAssistant()}
        title="Open Gemini Live 2-Way Voice Session (Unlimited RPD)"
        aria-label="Live Voice Chat"
        className={`inline-flex size-9 sm:size-8 items-center justify-center rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
          liveActive
            ? "border-[#1D4ED8] bg-[#EEF4FF] text-[#1D4ED8] animate-pulse"
            : "border-[#D9D2C5] bg-white text-[#5E554A] hover:bg-[#EFE9DF] hover:text-[#1F1B16]"
        }`}
      >
        <AudioLines className="size-3.5" />
      </button>

      {liveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#E6DFD3] bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#E6DFD3] pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <AudioLines className={`size-5 shrink-0 text-[#1D4ED8] ${liveActive ? "animate-pulse" : ""}`} />
                <div className="min-w-0">
                  <h3 className="text-sm font-medium text-[#1F1B16]">Gemini Live Voice (Unlimited)</h3>
                  <p className="text-xs text-[#5E554A] truncate">{liveStatus}</p>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => {
                  setLiveActive(false);
                  stopHardwareAudio();
                  setLiveModalOpen(false);
                }}
                aria-label="Close live voice modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            {permissionHelp && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <div className="flex items-start gap-2 font-medium">
                  <ShieldAlert className="size-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{permissionHelp}</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-amber-800">
                  <li><strong>Android Chrome:</strong> Tap the tune/lock icon left of the URL → Permissions → Microphone → Allow.</li>
                  <li><strong>iPhone / iPad Safari:</strong> Tap <span className="font-mono">AA</span> or Settings icon in the URL bar → Website Settings → Microphone → Allow.</li>
                </ul>
              </div>
            )}

            <div className="max-h-56 overflow-y-auto rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] p-3 space-y-2 text-xs">
              {liveUserNotes.length === 0 && liveAiReplies.length === 0 ? (
                <p className="text-[#7B7266]">
                  Speak what you did this week — your spoken notes appear here and can be sent directly into your report chat.
                </p>
              ) : (
                <>
                  {liveUserNotes.length > 0 && (
                    <div>
                      <span className="font-medium text-[#1F1B16]">You said:</span>
                      <p className="text-[#5E554A] mt-0.5">{liveUserNotes.join(" ")}</p>
                    </div>
                  )}
                  {liveAiReplies.length > 0 && (
                    <div className="pt-2 border-t border-[#E6DFD3]">
                      <span className="font-medium text-[#1D4ED8]">Live AI:</span>
                      <p className="text-[#5E554A] mt-0.5">{liveAiReplies.join(" ")}</p>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant={liveActive ? "destructive" : "accent"}
                onClick={() => {
                  if (liveActive) {
                    setLiveActive(false);
                    setLiveStatus("Stopped");
                    stopHardwareAudio();
                  } else {
                    void startLiveVoiceAssistant();
                  }
                }}
              >
                {liveActive
                  ? "Stop Mic"
                  : permissionHelp
                    ? "Allow Microphone & Reconnect"
                    : "Reconnect"}
              </Button>

              <div className="flex items-center gap-2">
                {liveUserNotes.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="accent"
                    onClick={() => {
                      const combined = liveUserNotes.join(" ").trim();
                      setLiveActive(false);
                      stopHardwareAudio();
                      setLiveModalOpen(false);
                      if (combined) {
                        if (onSendLiveNotes) onSendLiveNotes(combined);
                        else onAppendText(combined);
                      }
                    }}
                  >
                    Insert into Report Chat
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
