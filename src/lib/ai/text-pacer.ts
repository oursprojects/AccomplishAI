// Coalesce token bursts into short, word-aligned updates. The network reader
// remains independent, so tool events and saves are never queued behind text.
export function createTextPacer(emit: (chunk: string) => void) {
  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let remainingFrames = 0;
  let complete: (() => void) | undefined;
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)");

  function tick() {
    timer = undefined;
    if (buffer) {
      const frames = remainingFrames || 10;
      let end = Math.max(3, Math.ceil(buffer.length / frames));
      if (!reduced || reduced.matches || document.hidden) end = buffer.length;
      else {
        const boundary = buffer.slice(end, end + 9).search(/\s/);
        if (boundary >= 0) end += boundary + 1;
        if (/[\uD800-\uDBFF]/.test(buffer.charAt(end - 1))) end++;
      }
      emit(buffer.slice(0, end));
      buffer = buffer.slice(end);
      if (remainingFrames) remainingFrames--;
    }
    if (buffer) timer = setTimeout(tick, 24);
    else complete?.();
  }

  return {
    push(delta: string) {
      buffer += delta;
      if (!timer) timer = setTimeout(tick, 16);
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      buffer = "";
      complete?.();
      complete = undefined;
      remainingFrames = 0;
    },
    finish() {
      if (!buffer) return;
      remainingFrames = 9;
      return new Promise<void>((resolve) => { complete = resolve; });
    },
  };
}
