"use client";

import Image from "next/image";
import { useState } from "react";
import { formatFileSize } from "@/lib/chat-file-reader";
import { AppIcon } from "./icons/AppIcon";
import { ChevronLeft, ChevronRight, X } from "./icons/UiIcons";
import { Dialog, DialogContent } from "./ui/dialog";
import { Button } from "./ui/button";

type ChatFile = {
  id?: string;
  name: string;
  sizeBytes?: number;
  imageDataUrl?: string;
  textContent?: string;
};

function fileInfo(file: ChatFile) {
  const extension = file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
  const type = extension || (file.imageDataUrl ? "Image" : "Document");
  return file.sizeBytes === undefined ? type : `${type} · ${formatFileSize(file.sizeBytes)}`;
}

function AttachmentPreview({ file }: { file: ChatFile }) {
  if (file.imageDataUrl) {
    return <Image src={file.imageDataUrl} alt="" width={144} height={112} unoptimized className="chat-thumbnail" />;
  }
  const name = /\.docx$/i.test(file.name) ? "word" : /\.csv$/i.test(file.name) ? "excel" : "document";
  return <span className="chat-file-icon"><AppIcon name={name} className="size-6" /></span>;
}

// Inline previews in the composer, a thumbnail grid and document list in history.
// Text is available for review before sending and never added to message history.
export function ChatAttachments({ files, onRemove, reading }: {
  files: ChatFile[];
  onRemove?: (id: string) => void;
  reading?: boolean;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const viewable = files.filter(file => file.imageDataUrl || file.textContent);
  const active = index === null ? null : viewable[index];
  function move(by: number) {
    setIndex(current => current === null ? null : (current + by + viewable.length) % viewable.length);
  }

  if (!files.length && !reading) return null;
  return (
    <>
      <div className={onRemove ? "chat-files is-staged" : "chat-files is-sent"}
        role="group" aria-label={onRemove ? "Files to send" : "Sent attachments"}>
        {files.map((file, i) => {
          const id = file.id;
          const previewIndex = viewable.indexOf(file);
          const info = (
            <>
              <AttachmentPreview file={file} />
              <span className="chat-file-info">
                <span className="truncate">{file.name}</span>
                <span>{fileInfo(file)}</span>
              </span>
            </>
          );
          return (
            <div key={file.id ?? i} className="chat-file" data-image={!!file.imageDataUrl}>
              {previewIndex >= 0 ? (
                <button type="button" className="chat-file-main" title={file.name}
                  aria-label={`Preview ${file.name}, ${fileInfo(file)}`} onClick={() => setIndex(previewIndex)}>
                  {info}
                </button>
              ) : <div className="chat-file-main" title={file.name}>{info}</div>}
              {onRemove && id && (
                <button type="button" className="chat-file-remove" aria-label={`Remove ${file.name}`}
                  onClick={() => onRemove(id)}>
                  <X className="size-4" />
                </button>
              )}
            </div>
          );
        })}
        {reading && <span className="chat-file-loading" role="status">Preparing attachments…</span>}
      </div>
      {active && (
        <div onKeyDown={event => {
          if (event.key === "ArrowLeft") move(-1);
          if (event.key === "ArrowRight") move(1);
        }}>
        <Dialog open onOpenChange={() => setIndex(null)}>
          <DialogContent className="max-w-3xl overflow-hidden" label={`Preview ${active.name}`}>
            <div>
              <div className="flex items-center gap-2 border-b border-line p-3">
                <div className="mr-auto min-w-0">
                  <p className="truncate text-sm font-semibold" title={active.name}>{active.name}</p>
                  <p className="text-xs text-secondary-ink" aria-live="polite">
                    {fileInfo(active)}{viewable.length > 1 && ` · ${(index ?? 0) + 1} of ${viewable.length}`}
                  </p>
                </div>
                {viewable.length > 1 && <>
                  <Button type="button" variant="ghost" size="icon" aria-label="Previous file" onClick={() => move(-1)}>
                    <ChevronLeft className="size-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Next file" onClick={() => move(1)}>
                    <ChevronRight className="size-4" />
                  </Button>
                </>}
                <Button type="button" variant="outline" size="icon" aria-label="Close preview" onClick={() => setIndex(null)}>
                  <X className="size-4" />
                </Button>
              </div>
              {active.imageDataUrl ? (
                <Image unoptimized src={active.imageDataUrl} alt={active.name} width={1280} height={960}
                  className="max-h-[min(74dvh,calc(94dvh-5rem))] h-auto w-full object-contain bg-inset" />
              ) : (
                <pre key={active.id} tabIndex={0}
                  className="max-h-[min(64dvh,calc(94dvh-5rem))] overflow-auto whitespace-pre-wrap wrap-anywhere p-5 font-sans text-sm leading-relaxed">
                  {active.textContent}
                </pre>
              )}
            </div>
          </DialogContent>
        </Dialog>
        </div>
      )}
    </>
  );
}
