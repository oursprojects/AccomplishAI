"use client";

import { useEffect, useRef, useState } from "react";

// Reveal bursts gradually. Leave the frame queue idle while waiting for the next chunk.
export function useSmoothStreamText(text: string) {
  const [length, setLength] = useState(0);
  const shown = useRef(0);
  const target = useRef(0);
  const frame = useRef(0);

  useEffect(() => {
    target.current = text.length;
    if (shown.current > text.length) shown.current = text.length;
    if (frame.current) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const tick = () => {
      const pending = target.current - shown.current;
      const step = reduced.matches ? pending : Math.max(3, Math.ceil(pending / 4));
      shown.current = Math.min(target.current, shown.current + step);
      setLength(shown.current);
      frame.current = shown.current < target.current ? requestAnimationFrame(tick) : 0;
    };
    frame.current = requestAnimationFrame(tick);
  }, [text]);

  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }, []);

  return text.slice(0, length);
}
