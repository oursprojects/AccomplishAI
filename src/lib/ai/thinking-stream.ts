/**
 * Incremental streaming parser that separates inline thinking/reasoning XML tags
 * (`<think>`, `<thought>`, `<reasoning>`, `<scratchpad>`, `<internal_thought>`)
 * from visible answer tokens across arbitrary chunk boundaries.
 */

const OPEN_TAGS = [
  "<think>",
  "<thought>",
  "<reasoning>",
  "<scratchpad>",
  "<internal_thought>",
] as const;

const CLOSE_TAGS = [
  "</think>",
  "</thought>",
  "</reasoning>",
  "</scratchpad>",
  "</internal_thought>",
] as const;

function longestTrailingPartialTagPrefix(text: string, tags: readonly string[]): number {
  const lower = text.toLowerCase();
  const lastLt = lower.lastIndexOf("<");
  if (lastLt === -1) return 0;

  const tail = lower.slice(lastLt);
  // Keep tail buffered only if it matches the beginning of at least one target tag
  if (tags.some((tag) => tag.startsWith(tail))) {
    return tail.length;
  }
  return 0;
}

function findNextTag(
  text: string,
  tags: readonly string[],
): { index: number; length: number } | null {
  const lower = text.toLowerCase();
  let bestIdx = -1;
  let bestLen = 0;
  for (const tag of tags) {
    const idx = lower.indexOf(tag);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
      bestLen = tag.length;
    }
  }
  return bestIdx === -1 ? null : { index: bestIdx, length: bestLen };
}

export class ThinkingStreamSplitter {
  private buffer = "";
  private inThinking = false;
  private readonly onContent: (delta: string) => void;
  private readonly onThinking: (delta: string) => void;

  constructor(handlers: {
    onContent: (delta: string) => void;
    onThinking: (delta: string) => void;
  }) {
    this.onContent = handlers.onContent;
    this.onThinking = handlers.onThinking;
  }

  push(chunk: string): void {
    if (!chunk) return;
    this.buffer += chunk;

    while (this.buffer.length > 0) {
      if (!this.inThinking) {
        const openMatch = findNextTag(this.buffer, OPEN_TAGS);
        if (openMatch) {
          if (openMatch.index > 0) {
            this.onContent(this.buffer.slice(0, openMatch.index));
          }
          this.buffer = this.buffer.slice(openMatch.index + openMatch.length);
          this.inThinking = true;
          continue;
        }

        // Handle rare orphaned closing tag emitted without an opening tag
        const strayClose = findNextTag(this.buffer, CLOSE_TAGS);
        if (strayClose) {
          if (strayClose.index > 0) {
            this.onThinking(this.buffer.slice(0, strayClose.index));
          }
          this.buffer = this.buffer.slice(strayClose.index + strayClose.length);
          continue;
        }

        const hold = longestTrailingPartialTagPrefix(this.buffer, [
          ...OPEN_TAGS,
          ...CLOSE_TAGS,
        ]);
        const safeEnd = this.buffer.length - hold;
        if (safeEnd > 0) {
          this.onContent(this.buffer.slice(0, safeEnd));
          this.buffer = this.buffer.slice(safeEnd);
        }
        break;
      } else {
        const closeMatch = findNextTag(this.buffer, CLOSE_TAGS);
        if (closeMatch) {
          if (closeMatch.index > 0) {
            this.onThinking(this.buffer.slice(0, closeMatch.index));
          }
          this.buffer = this.buffer.slice(closeMatch.index + closeMatch.length);
          this.inThinking = false;
          continue;
        }

        const hold = longestTrailingPartialTagPrefix(this.buffer, CLOSE_TAGS);
        const safeEnd = this.buffer.length - hold;
        if (safeEnd > 0) {
          this.onThinking(this.buffer.slice(0, safeEnd));
          this.buffer = this.buffer.slice(safeEnd);
        }
        break;
      }
    }
  }

  flush(): void {
    if (!this.buffer) return;
    if (this.inThinking) {
      this.onThinking(this.buffer);
    } else {
      this.onContent(this.buffer);
    }
    this.buffer = "";
  }
}
