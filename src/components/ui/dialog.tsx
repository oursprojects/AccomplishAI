"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

const DialogId = React.createContext("");
const emptySubscribe = () => () => {};
const focusableSelector = "a[href], button, input, select, textarea, [tabindex], [contenteditable=true]";
let scrollLocks = 0;
let priorOverflow = "";

export function Dialog({
  open,
  onOpenChange,
  placement = "center",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placement?: "center" | "start" | "end";
  children: React.ReactNode;
}) {
  const id = React.useId();
  const overlayRef = React.useRef<HTMLDivElement | null>(null);
  const isClient = React.useSyncExternalStore(emptySubscribe, () => true, () => false);
  const dismiss = React.useEffectEvent(() => onOpenChange(false));

  React.useLayoutEffect(() => {
    if (!open || !isClient) return;
    const panel = overlayRef.current?.querySelector<HTMLElement>("[data-app-dialog]");
    if (!panel) return;

    const previousFocus = document.activeElement;
    const isTop = () => Array.from(document.querySelectorAll("[data-app-dialog]")).at(-1) === panel;
    if (scrollLocks === 0) {
      priorOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLocks += 1;
    panel.focus({ preventScroll: true });

    const onFocus = (event: FocusEvent) => {
      if (isTop() && event.target instanceof Node && !panel.contains(event.target)) {
        panel.focus({ preventScroll: true });
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (!isTop() || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
      }
      if (event.key !== "Tab") return;

      const choices = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (node) => node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length > 0 &&
          getComputedStyle(node).visibility === "visible",
      );
      const active = document.activeElement;
      const first = choices[0];
      const last = choices.at(-1);
      const entering = active === panel || !panel.contains(active);
      if (!first || !last) {
        event.preventDefault();
        panel.focus();
      } else if (event.shiftKey && (active === first || entering)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || entering)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey);
      scrollLocks -= 1;
      if (scrollLocks === 0) document.body.style.overflow = priorOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open, isClient]);

  if (!open || !isClient) return null;

  return createPortal(
    <DialogId.Provider value={id}>
      <div
        ref={overlayRef}
        className={cn(
          "fixed inset-0 z-50 flex overflow-y-auto bg-foreground/45",
          placement === "start" ? "items-stretch justify-start" : placement === "end" ? "items-stretch justify-end" : "items-center justify-center p-3 sm:p-6",
        )}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onOpenChange(false);
        }}
      >
        {children}
      </div>
    </DialogId.Provider>,
    document.body,
  );
}

export function DialogContent({
  className,
  children,
  label,
}: {
  className?: string;
  children: React.ReactNode;
  label?: string;
}) {
  const id = React.useContext(DialogId);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      aria-labelledby={label ? undefined : `${id}-title`}
      data-app-dialog
      tabIndex={-1}
      className={cn(
        "workspace-surface w-full max-w-md max-h-[94dvh] overflow-y-auto shadow-dialog focus:outline-none",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col space-y-1.5 p-5 pb-3", className)} {...props} />;
}

export function DialogTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  const id = React.useContext(DialogId);
  return <h2 {...props} id={`${id}-title`} className={cn("text-lg font-semibold text-balance text-foreground", className)} />;
}

export function DialogDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-pretty text-secondary-ink", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-wrap items-center justify-end gap-2 px-5 pb-5 pt-2", className)} {...props} />;
}
