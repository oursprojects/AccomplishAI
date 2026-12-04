"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Progressively reveals streamed text on animation frames (~60fps) synced to
 * the live AI output backlog — creating smooth Gemini-style typing that speeds up
 * automatically on large bursts and glides cleanly on steady streams.
 */
export function useSmoothStreamText(targetText: string, active: boolean): string {
  const [displayedLen, setDisplayedLen] = useState(0);
  const displayedRef = useRef(0);
  const targetRef = useRef(targetText);

  useEffect(() => {
    targetRef.current = targetText;
    if (targetText.length < displayedRef.current) {
      displayedRef.current = targetText.length;
    }
  }, [targetText]);

  useEffect(() => {
    if (!active) {
      displayedRef.current = 0;
      const frame = window.requestAnimationFrame(() => setDisplayedLen(0));
      return () => window.cancelAnimationFrame(frame);
    }

    let rafId = 0;
    const tick = () => {
      const targetLen = targetRef.current.length;
      const curr = displayedRef.current;

      if (curr > targetLen) {
        displayedRef.current = targetLen;
        setDisplayedLen(targetLen);
      } else if (curr < targetLen) {
        const backlog = targetLen - curr;
        const step =
          backlog > 220
            ? Math.ceil(backlog / 5)
            : backlog > 80
              ? Math.ceil(backlog / 8)
              : backlog > 24
                ? 4
                : 2;

        const next = Math.min(targetLen, curr + step);
        displayedRef.current = next;
        setDisplayedLen(next);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active]);

  if (!active) return "";
  return targetText.slice(0, displayedLen);
}
