"use client";

import { useEffect, useRef } from "react";

// Follow actual layout changes, including streaming Markdown and late-loading charts.
// Reading an earlier message suspends following until the reader returns or sends again.
export function useChatScroll(open = true, expanded = false) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    const panel = scrollRef.current;
    const thread = panel?.firstElementChild;
    if (!open || !panel || !thread) return;
    const align = () => {
      if (following.current) panel.scrollTop = panel.scrollHeight;
    };
    const track = () => {
      following.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 64;
    };
    const observer = new ResizeObserver(align);
    observer.observe(thread);
    observer.observe(panel);
    panel.addEventListener("scroll", track, { passive: true });
    align();
    return () => {
      observer.disconnect();
      panel.removeEventListener("scroll", track);
    };
  }, [open, expanded]);

  function resumeFollowing() {
    following.current = true;
    const panel = scrollRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }

  return { scrollRef, resumeFollowing };
}
