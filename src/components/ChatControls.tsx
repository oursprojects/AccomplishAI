"use client";

import { Maximize2, Minimize2 } from "@/components/icons/UiIcons";
import { Button } from "@/components/ui/button";

type Mode = "fast" | "think";

export function ChatModeSelector({ mode, disabled, onChange }: {
  mode: Mode;
  disabled: boolean;
  onChange: (mode: Mode) => void;
}) {
  return (
    <div role="group" aria-label="Response mode" className="chat-modes" data-mode={mode}>
      {(["fast", "think"] as const).map((option) => (
        <button
          type="button"
          key={option}
          aria-pressed={mode === option}
          title={option === "fast" ? "Fast · Quick answers and edits" : "Think · Extra reasoning for complex tasks"}
          disabled={disabled}
          onClick={() => onChange(option)}
        >
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
            strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {option === "fast"
              ? <path d="M3 6h6M1 10h6m-4 4h3m7-10-4 6h4l-3 6 8-8h-5l2-4Z" />
              : <path d="M7 15h6m-5 3h4m-5-6a5.5 5.5 0 1 1 6 0m-3 0V9m-2-2 2 2 2-2" />}
          </svg>
          {option === "fast" ? "Fast" : "Think"}
        </button>
      ))}
    </div>
  );
}

export function ChatExpandButton({ expanded, toggle }: { expanded: boolean; toggle: () => void }) {
  const Icon = expanded ? Minimize2 : Maximize2;
  const label = expanded ? "Restore chat size" : "Maximize chat";
  return (
    <Button type="button" size="icon" variant="ghost" onClick={toggle}
      title={label} aria-label={label} aria-pressed={expanded}>
      <Icon className="size-4" />
    </Button>
  );
}

export function ChatModelLabel({ model }: { model?: string }) {
  if (!model) return null;
  const label = model === "freeai:auto/chat:free" ? "Fast" : model === "freeai:auto/reasoning:free" ? "Think" : model;
  return <span className="chat-model" title={model}>{label}</span>;
}
