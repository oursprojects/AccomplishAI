"use client";

import { ChevronRight } from "@/components/icons/UiIcons";

export function ChatThinkingBlock({ thinking }: { thinking?: string }) {
  if (!thinking?.trim()) return null;

  return (
    <details className="chat-notes">
      <summary>
        <ChevronRight className="size-3.5" aria-hidden="true" />
        Thought process
      </summary>
      <div className="max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere pb-3 pl-5 text-sm leading-relaxed">
        {thinking}
      </div>
    </details>
  );
}
