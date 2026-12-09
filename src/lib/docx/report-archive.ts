import PizZip from "pizzip";
import type { ReportData } from "@/lib/report-schema";
import { defaultReportFileName } from "./fill";

export type ReportArchiveFormat = "docx" | "pdf";

type ArchiveReport = { title: string; structured_data: Partial<ReportData> };

export async function buildReportArchive<T extends ArchiveReport>({
  reports,
  format,
  render,
  signal,
  onProgress,
}: {
  reports: readonly T[];
  format: ReportArchiveFormat;
  render: (report: T) => Promise<ArrayBuffer | Uint8Array> | Uint8Array;
  signal?: AbortSignal;
  onProgress?: (completed: number) => void;
}): Promise<Blob> {
  const zip = new PizZip();
  const names = new Set<string>();
  for (const [index, report] of reports.entries()) {
    signal?.throwIfAborted();
    const bytes = await render(report);
    signal?.throwIfAborted();
    let stem = defaultReportFileName(report.structured_data, report.title);
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(stem)) stem = `Report-${stem}`;
    let name = `${stem}.${format}`;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) {
      name = `${stem}-${suffix}.${format}`;
    }
    names.add(name.toLowerCase());
    zip.file(name, bytes);
    onProgress?.(index + 1);
  }

  signal?.throwIfAborted();
  // Word and PDF files already compress their contents.
  return zip.generate({ type: "blob", mimeType: "application/zip" });
}
