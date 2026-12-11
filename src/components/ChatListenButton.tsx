"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Square, Volume2 } from "@/components/icons/UiIcons";

interface ChatListenButtonProps {
  text: string;
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```(?:chart|mermaid|file|export|document|json)?[\s\S]*?```/gi, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~>#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Reads an assistant message aloud via connected Gemini TTS (/api/ai/tts),
 * automatically falling back to instant browser Web Speech Synthesis when offline or out of TTS quota.
 */
export function ChatListenButton({ text }: ChatListenButtonProps) {
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  function stopPlayback() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setState("idle");
  }

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, []);

  async function handleToggle() {
    if (state !== "idle") {
      stopPlayback();
      return;
    }

    const spoken = cleanTextForSpeech(text);
    if (!spoken) return;

    setState("loading");
    try {
      const res = await fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: spoken }),
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (res.ok && contentType.startsWith("audio/")) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => stopPlayback();
        audio.onerror = () => stopPlayback();
        setState("playing");
        await audio.play();
        return;
      }

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(spoken.slice(0, 1500));
        utterance.rate = 1.03;
        utterance.onend = () => setState("idle");
        utterance.onerror = () => setState("idle");
        setState("playing");
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
        return;
      }

      setState("idle");
    } catch {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(spoken.slice(0, 1500));
        utterance.onend = () => setState("idle");
        utterance.onerror = () => setState("idle");
        setState("playing");
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
      } else {
        setState("idle");
      }
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleToggle()}
      title={state === "idle" ? "Read reply aloud" : "Stop reading"}
      className="inline-flex items-center gap-1 rounded-md border border-control bg-white px-2 py-0.5 text-[11px] font-medium text-secondary-ink hover:bg-inset hover:text-foreground cursor-pointer"
    >
      {state === "loading" ? (
        <Loader2 className="size-3 animate-spin text-brand" />
      ) : state === "playing" ? (
        <Square className="size-3 fill-current text-brand" />
      ) : (
        <Volume2 className="size-3.5" />
      )}
      <span>{state === "playing" ? "Stop" : "Listen"}</span>
    </button>
  );
}
