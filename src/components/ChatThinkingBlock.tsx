"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Icons8Icon } from "@/components/icons/Icons8Icon";

interface ChatThinkingBlockProps {
  thinking?: string;
  isStreaming?: boolean;
  isActiveThinking?: boolean;
}

/**
 * Displays the model's live thinking/reasoning separately above the main output
 * ONLY when thinking tokens are present. Stays expanded while actively streaming so
 * thoughts stay distinct from the answer underneath, then collapses neatly when done.
 */
export function ChatThinkingBlock({
  thinking,
  isStreaming = false,
  isActiveThinking = false,
}: ChatThinkingBlockProps) {
  const clean = thinking?.trim() ?? "";
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  if (!clean) return null;

  // Keep thoughts visibly separated above the main reply throughout streaming unless manually toggled
  const isExpanded = userExpanded ?? (isStreaming || isActiveThinking);

  return (
    <div className="mb-2.5 overflow-hidden rounded-lg border border-[#D4DCF2] bg-[#F5F8FF] text-xs text-[#475569]">
      <button
        type="button"
        onClick={() => setUserExpanded(!isExpanded)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-[#EAF0FF]/80 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
          {isActiveThinking ? (
            <Loader2 className="size-3 animate-spin text-[#1D4ED8] shrink-0" />
          ) : (
            <Icons8Icon name="ai-sparkles" className="size-3.5 shrink-0" />
          )}
          <span>{isActiveThinking ? "Thinking…" : isStreaming ? "Thinking" : "Thought process"}</span>
        </span>
        {isExpanded ? (
          <ChevronDown className="size-3.5 text-[#64748B] shrink-0" />
        ) : (
          <ChevronRight className="size-3.5 text-[#64748B] shrink-0" />
        )}
      </button>
      {isExpanded && (
        <div className="border-t border-[#DDE5F7] bg-white/55 px-2.5 py-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-[#475569]">
          {clean}
        </div>
      )}
    </div>
  );
}
