"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Icons8Icon, type Icons8IconName } from "@/components/icons/Icons8Icon";
import { exportChatFile, type ChatFileSpec, type ExportFileFormat } from "@/lib/chat-file-export";

const FORMAT_META: Record<
  ExportFileFormat,
  { label: string; ext: string; badgeClass: string; iconName: Icons8IconName }
> = {
  docx: {
    label: "Word Document",
    ext: ".docx",
    badgeClass: "border-blue-200 bg-blue-50 text-blue-700",
    iconName: "document",
  },
  pdf: {
    label: "PDF Document",
    ext: ".pdf",
    badgeClass: "border-red-200 bg-red-50 text-red-700",
    iconName: "pdf",
  },
  xlsx: {
    label: "Excel Workbook",
    ext: ".xlsx",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    iconName: "excel",
  },
};

export function ChatFileExport({ spec }: { spec: ChatFileSpec }) {
  const [downloadingFormat, setDownloadingFormat] = useState<ExportFileFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const primary = FORMAT_META[spec.format];
  const secondaryFormats = (["docx", "pdf", "xlsx"] as const).filter((f) => f !== spec.format);

  const totalRows =
    (spec.table?.rows.length ?? 0) +
    spec.sheets.reduce((sum, sh) => sum + sh.rows.length, 0) +
    spec.sections.reduce((sum, s) => sum + (s.table?.rows.length ?? 0), 0);

  async function handleDownload(fmt: ExportFileFormat) {
    setError(null);
    setDownloadingFormat(fmt);
    try {
      await exportChatFile(spec, fmt);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to generate .${fmt} file.`);
    } finally {
      setDownloadingFormat(null);
    }
  }

  return (
    <div className="my-2.5 rounded-xl border border-[#E6DFD3] bg-[#F7F4EE] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="flex size-9 items-center justify-center rounded-lg border border-[#E6DFD3] bg-white shrink-0">
            <Icons8Icon name={primary.iconName} className="size-5.5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h4 className="text-xs sm:text-sm font-medium text-[#1F1B16] truncate">{spec.title}</h4>
              <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${primary.badgeClass}`}>
                {primary.ext.toUpperCase()}
              </span>
            </div>
            <p className="text-[11px] text-[#5E554A] tabular-nums truncate">
              {spec.filename}
              {primary.ext}
              {spec.sheets.length > 0 ? ` · ${spec.sheets.length} sheet${spec.sheets.length === 1 ? "" : "s"}` : ""}
              {totalRows > 0 ? ` · ${totalRows} row${totalRows === 1 ? "" : "s"}` : ""}
              {spec.sections.length > 0
                ? ` · ${spec.sections.length} section${spec.sections.length === 1 ? "" : "s"}`
                : ""}
            </p>
          </div>
        </div>
      </div>

      {spec.subtitle && <p className="text-xs text-[#5E554A] text-pretty leading-relaxed">{spec.subtitle}</p>}

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">{error}</p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={downloadingFormat !== null}
          onClick={() => void handleDownload(spec.format)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] active:scale-[0.98] transition-[background-color,transform] duration-150 cursor-pointer disabled:opacity-60"
        >
          {downloadingFormat === spec.format ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <span className="inline-flex size-4.5 items-center justify-center rounded bg-white/95">
              <Icons8Icon name="download" className="size-3.5" />
            </span>
          )}
          <span>{`Download ${primary.ext.toUpperCase()}`}</span>
        </button>

        {secondaryFormats.map((fmt) => {
          const meta = FORMAT_META[fmt];
          return (
            <button
              key={fmt}
              type="button"
              disabled={downloadingFormat !== null}
              onClick={() => void handleDownload(fmt)}
              title={`Also download as ${meta.label}`}
              className="inline-flex items-center gap-1 rounded-lg border border-[#D9D2C5] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#5E554A] hover:bg-[#EFE9DF] transition-colors duration-150 cursor-pointer disabled:opacity-60"
            >
              {downloadingFormat === fmt ? (
                <Loader2 className="size-3 animate-spin text-[#1D4ED8]" />
              ) : (
                <Icons8Icon name={meta.iconName} className="size-3.5" />
              )}
              <span>{meta.ext.toUpperCase()}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
