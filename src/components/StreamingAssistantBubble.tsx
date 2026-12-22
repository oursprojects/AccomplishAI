"use client";

import { useEffect, useState } from "react";
import { useSmoothStreamText } from "@/lib/use-smooth-stream";
import { AppIcon } from "@/components/icons/AppIcon";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatThinkingBlock } from "./ChatThinkingBlock";

interface StreamingAssistantBubbleProps {
  status: string;
  thinking: string;
  content: string;
  toolActions: string[];
  queueNotice?: string | null;
}

function WritingStatus({ label }: { label: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="chat-progress">
      <svg aria-hidden="true" viewBox="0 -4 36 30" width="36" height="30" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 9h9M3 21h16" opacity=".4" />
        <path className="chat-ink" d="M3 15h14" />
        <g className="chat-pencil">
          <path d="m8 15 1-4L19 1a1.8 1.8 0 0 1 2.5 0L23 2.5A1.8 1.8 0 0 1 23 5L13 15l-5 1Z"
            fill="var(--color-index)" transform="translate(0 1)" />
          <path d="m17 4 4 4M10 12l3 3" />
        </g>
      </svg>
      <span role="status" aria-atomic="true">{label}</span>
      {elapsed >= 5 && <span aria-hidden="true" className="chat-elapsed">{elapsed}s</span>}
    </div>
  );
}

export function StreamingAssistantBubble({
  status,
  thinking,
  content,
  toolActions,
  queueNotice,
}: StreamingAssistantBubbleProps) {
  const reply = useSmoothStreamText(content);
  const composing = status === "Responding…" || status === "Thinking…";
  const label = queueNotice || (composing ? (thinking ? "Thinking…" : "Writing a reply…") : status);

  return (
    <div className="chat-answer">
      {!reply && <WritingStatus label={label} />}
      {thinking && <ChatThinkingBlock thinking={thinking} />}
      {reply && (
        <div className="chat-stream">
          <ChatMarkdown content={reply} streaming />
        </div>
      )}
      {toolActions.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-positive">
          {toolActions.map((action, index) => (
            <li key={index} className="flex items-center gap-1.5">
              <AppIcon name="check" className="size-3.5" />
              {action}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
