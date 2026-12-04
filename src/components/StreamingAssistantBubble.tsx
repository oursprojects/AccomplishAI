"use client";

import { Loader2 } from "lucide-react";
import { useSmoothStreamText } from "@/lib/use-smooth-stream";
import { Icons8Icon } from "@/components/icons/Icons8Icon";
import { Badge } from "@/components/ui/badge";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChatThinkingBlock } from "./ChatThinkingBlock";

interface StreamingAssistantBubbleProps {
  status: string;
  thinking: string;
  content: string;
  toolActions: string[];
  queueNotice?: string | null;
  maxWidthClass?: string;
}

/**
 * Renders an in-flight AI response with:
 * 1) Visibly separated live thinking block ONLY when thinking tokens arrive
 * 2) Gemini-style smooth adaptive typing animation synced to real AI output
 * 3) Live status & completed workspace tool badges
 */
export function StreamingAssistantBubble({
  status,
  thinking,
  content,
  toolActions,
  queueNotice,
  maxWidthClass = "max-w-[96%]",
}: StreamingAssistantBubbleProps) {
  const smoothThinking = useSmoothStreamText(thinking, true);
  const smoothContent = useSmoothStreamText(content, true);
  const hasThinking = Boolean((smoothThinking || thinking).trim());
  const isActivelyThinking = hasThinking && !smoothContent;

  return (
    <div className="flex flex-col items-start">
      <div
        className={`w-full ${maxWidthClass} rounded-2xl rounded-bl-sm border border-[#E6DFD3] bg-white px-4 py-3 text-sm leading-relaxed text-[#1F1B16] shadow-[0_1px_3px_rgba(31,27,22,0.04)]`}
      >
        {hasThinking && (
          <ChatThinkingBlock
            thinking={smoothThinking || thinking}
            isStreaming
            isActiveThinking={isActivelyThinking}
          />
        )}

        {smoothContent ? (
          <div className={hasThinking ? "pt-0.5" : undefined}>
            <ChatMarkdown content={smoothContent} streaming />
            <span
              aria-hidden="true"
              className="inline-block ml-1 size-2 align-middle rounded-full bg-[#1D4ED8] animate-pulse"
            />
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 text-xs text-[#5E554A]">
            <Loader2 className="size-3.5 animate-spin text-[#1D4ED8]" />
            <span className="font-medium">{queueNotice ?? status}</span>
          </div>
        )}
      </div>

      {toolActions.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {toolActions.map((act, idx) => (
            <Badge key={idx} variant="success" className="font-medium">
              <Icons8Icon name="check" className="size-3.5" />
              {act}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
