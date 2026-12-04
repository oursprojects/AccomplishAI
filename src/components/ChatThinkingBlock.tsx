"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Sparkles } from "lucide-react";

interface ChatThinkingBlockProps {
  thinking?: string;
  isActiveThinking?: boolean;
}

/**
 * Renders the model's reasoning/thinking trace ONLY when the model emits thinking tokens.
 * Expands automatically while actively thinking before answer tokens arrive, then stays collapsible.
 */
export function ChatThinkingBlock({ thinking, isActiveThinking = false }: ChatThinkingBlockProps) {
  const clean = thinking?.trim() ?? "";
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  if (!clean) return null;

  const isExpanded = userExpanded ?? isActiveThinking;

  return (
    <div className="mb-2 rounded-lg border border-[#E6DFD3] bg-[#F7F4EE]/90 text-xs text-[#5E554A]">
      <button
        type="button"
        onClick={() => setUserExpanded(!isExpanded)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-[#EFE9DF]/70 rounded-lg transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-[#5E554A]">
          {isActiveThinking ? (
            <Loader2 className="size-3 animate-spin text-[#1D4ED8] shrink-0" />
          ) : (
            <Sparkles className="size-3 text-[#7B7266] shrink-0" />
          )}
          <span>{isActiveThinking ? "Thinking…" : "Thought process"}</span>
        </span>
        {isExpanded ? (
          <ChevronDown className="size-3.5 text-[#7B7266] shrink-0" />
        ) : (
          <ChevronRight className="size-3.5 text-[#7B7266] shrink-0" />
        )}
      </button>
      {isExpanded && (
        <div className="border-t border-[#E6DFD3] px-2.5 py-2 max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[#5E554A]">
          {clean}
        </div>
      )}
    </div>
  );
}
