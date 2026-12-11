"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "@/components/icons/UiIcons";
import { AppIcon } from "@/components/icons/AppIcon";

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
    <div className="mb-2.5 overflow-hidden rounded-lg border border-brand-line bg-brand-soft text-xs text-secondary-ink">
      <button
        type="button"
        onClick={() => setUserExpanded(!isExpanded)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-brand-soft/80 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          {isActiveThinking ? (
            <Loader2 className="size-3 animate-spin text-brand shrink-0" />
          ) : (
            <AppIcon name="assistant" className="size-3.5 shrink-0" />
          )}
          <span>{isActiveThinking ? "Thinking…" : isStreaming ? "Thinking" : "Thought process"}</span>
        </span>
        {isExpanded ? (
          <ChevronDown className="size-3.5 text-muted-ink shrink-0" />
        ) : (
          <ChevronRight className="size-3.5 text-muted-ink shrink-0" />
        )}
      </button>
      {isExpanded && (
        <div className="border-t border-brand-line bg-white/55 px-2.5 py-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-secondary-ink">
          {clean}
        </div>
      )}
    </div>
  );
}
