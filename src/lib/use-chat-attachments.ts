"use client";

import { useRef, useState } from "react";
import { readChatAttachment, type AttachedChatFile } from "./chat-file-reader";

const LIMIT = 3;

export function useChatAttachments(setError: (message: string | null) => void, imagesOnly = false) {
  const [files, setFiles] = useState<AttachedChatFile[]>([]);
  const [reading, setReading] = useState(false);
  const batch = useRef<symbol | null>(null);

  function clear() {
    batch.current = null;
    setReading(false);
    setFiles([]);
  }

  function remove(id: string) {
    setFiles(prev => prev.filter(file => file.id !== id));
  }

  async function select(selected: FileList | null) {
    if (!selected?.length) return;
    if (batch.current) {
      setError("Wait for the current files to finish loading, then attach these files again.");
      return;
    }
    // Snapshot before the input is cleared, including on paste and drop.
    const incoming = Array.from(selected);
    const slots = LIMIT - files.length;
    if (!slots) {
      setError("You can attach up to 3 files. Remove one to add another.");
      return;
    }
    const active = Symbol();
    batch.current = active;
    setError(null);
    setReading(true);
    const added: AttachedChatFile[] = [];
    const errors: string[] = [];
    for (const file of incoming.slice(0, slots)) {
      if (imagesOnly && !file.type.startsWith("image/") && !/\.(?:png|jpe?g|webp|gif)$/i.test(file.name)) {
        errors.push("Report chat accepts images only. Attach a screenshot or photo.");
        continue;
      }
      try {
        added.push(await readChatAttachment(file));
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `Could not attach ${file.name}.`);
      }
      if (batch.current !== active) return;
    }
    if (incoming.length > slots) {
      errors.push(`3 files per message. Skipped ${incoming.length - slots} extra. Send them in another message.`);
    }
    if (added.length) setFiles(prev => [...prev, ...added]);
    if (errors.length) setError([...new Set(errors)].join(" "));
    batch.current = null;
    setReading(false);
  }

  return { files, reading, clear, remove, select, full: files.length >= LIMIT };
}
