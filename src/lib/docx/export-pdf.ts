"use client";

import { saveAs } from "file-saver";
import type { ReportData } from "@/lib/report-schema";
import { DAYS } from "@/lib/report-schema";
import { warmDocxPreview } from "./client-cache";
import { enhanceCsuPreviewChrome, PAPER_DIMENSIONS } from "./csu-template-chrome";
import { defaultReportFileName } from "./fill";
import type { TemplateTextOverrides } from "./types";

const PT_TO_PX = 96 / 72;
const RENDER_SCALE = 2.5; // ~240 DPI equivalent inside Letter 612pt x 792pt PDF
type PageDimensions = { widthPt: number; heightPt: number };

export interface ReportPdfOptions {
  /** Existing rendered docx-preview root container if already on screen */
  renderedContainer?: HTMLElement | null;
  /** Filled .docx bytes (required when rendering offscreen or falling back) */
  filledBytes?: Uint8Array | null;
  /** Template header/footer text overrides */
  customTexts?: Partial<TemplateTextOverrides> | null;
  /** Report data used for default filename and structured fallback */
  data: Partial<ReportData>;
  /** Custom filename without extension */
  fileName?: string;
  /** Optional report title for filename fallback */
  reportTitle?: string;
}

async function waitForImagesAndFonts(root: HTMLElement): Promise<void> {
  try {
    if (typeof document !== "undefined" && document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 600)),
      ]);
    }
  } catch {
    // Ignore font readiness timeouts
  }

  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
          setTimeout(done, 1500);
        });
      }
      if (typeof img.decode === "function") {
        await img.decode().catch(() => {});
      }
    }),
  );
}

async function inlineNonDataImages(section: HTMLElement): Promise<void> {
  const imgs = Array.from(section.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (!src || src.startsWith("data:")) return;
      try {
        const res = await fetch(src);
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Image read failed"));
          reader.readAsDataURL(blob);
        });
        if (dataUrl) img.setAttribute("src", dataUrl);
      } catch {
        // Leave original src if fetch is blocked
      }
    }),
  );
}

async function rasterizeSectionToPng(root: HTMLElement, section: HTMLElement, dims: PageDimensions): Promise<string> {
  const widthPx = Math.round(dims.widthPt * PT_TO_PX);
  const heightPx = Math.round(dims.heightPt * PT_TO_PX);

  const cloned = section.cloneNode(true) as HTMLElement;
  cloned.style.width = `${dims.widthPt}pt`;
  cloned.style.height = `${dims.heightPt}pt`;
  cloned.style.minHeight = `${dims.heightPt}pt`;
  cloned.style.maxHeight = `${dims.heightPt}pt`;
  cloned.style.margin = "0";
  cloned.style.boxShadow = "none";
  cloned.style.overflow = "hidden";
  cloned.style.background = "#ffffff";

  await inlineNonDataImages(cloned);

  const cssRules = Array.from(root.querySelectorAll("style"))
    .map((s) => s.textContent ?? "")
    .join("\n")
    .replace(/\]\]>/g, "] ]>");

  const rootStyles = getComputedStyle(document.documentElement);
  const oldEnglishVar = rootStyles.getPropertyValue("--font-old-english").trim() || "'Times New Roman', serif";
  const plexSansVar = rootStyles.getPropertyValue("--font-plex-sans").trim() || "Arial, sans-serif";

  const baseCss = `
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #ffffff; color: #000000; }
    :root { --font-old-english: ${oldEnglishVar}; --font-plex-sans: ${plexSansVar}; }
    .docx-wrapper { background: #ffffff !important; padding: 0 !important; margin: 0 !important; display: block !important; }
    table { border-collapse: collapse; }
    img { max-width: none; }
  `;

  const xhtmlSection = new XMLSerializer().serializeToString(cloned);
  const svgString = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" viewBox="0 0 ${widthPx} ${heightPx}">
      <foreignObject x="0" y="0" width="${widthPx}" height="${heightPx}">
        <div xmlns="http://www.w3.org/1999/xhtml" class="docx-wrapper" style="width:${widthPx}px;height:${heightPx}px;margin:0;padding:0;background:#ffffff;overflow:hidden;">
          <style type="text/css"><![CDATA[${baseCss}\n${cssRules}]]></style>
          ${xhtmlSection}
        </div>
      </foreignObject>
    </svg>
  `.trim();

  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  const svgImg = new Image();

  await new Promise<void>((resolve, reject) => {
    svgImg.onload = () => resolve();
    svgImg.onerror = () => reject(new Error("Could not render document vector layer."));
    svgImg.src = svgDataUrl;
  });

  const canvas = document.createElement("canvas");
  const scale = Math.min(RENDER_SCALE, 4096 / Math.max(widthPx, heightPx));
  canvas.width = Math.round(widthPx * scale);
  canvas.height = Math.round(heightPx * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable.");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(svgImg, 0, 0, widthPx, heightPx);

  return canvas.toDataURL("image/png");
}

async function renderStructuredSinglePageFallback(
  data: Partial<ReportData>,
  reportTitle?: string,
): Promise<Uint8Array> {
  const { jsPDF } = await import("jspdf");
  const dims = PAPER_DIMENSIONS.letter;
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: [dims.widthPt, dims.heightPt],
    compress: true,
  });

  const margin = 44;
  const maxW = dims.widthPt - margin * 2;
  let y = 52;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor("#000000");
  doc.text("WEEKLY ACCOMPLISHMENT REPORT", dims.widthPt / 2, y, { align: "center" });
  y += 18;

  if (reportTitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.text(reportTitle, dims.widthPt / 2, y, { align: "center" });
    y += 14;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Intern: ${data.intern_name_last_first || data.intern_name_first_last || "-"}`, margin, y);
  doc.text(`Office: ${data.office || "DNX"}`, dims.widthPt - margin, y, { align: "right" });
  y += 13;
  doc.text(`Period: ${[data.date_from, data.date_to].filter(Boolean).join(" - ") || "-"}`, margin, y);
  doc.text(
    `Hours: ${data.hours_this_week || "0"} wk / ${data.total_hours_worked || "0"} total`,
    dims.widthPt - margin,
    y,
    { align: "right" },
  );
  y += 16;

  doc.setDrawColor("#000000");
  doc.setLineWidth(0.75);
  doc.line(margin, y, dims.widthPt - margin, y);
  y += 14;

  const dayLabels: Record<(typeof DAYS)[number], string> = {
    mon: "MONDAY",
    tue: "TUESDAY",
    wed: "WEDNESDAY",
    thu: "THURSDAY",
    fri: "FRIDAY",
  };

  for (const d of DAYS) {
    if (y > dims.heightPt - 135) break;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(dayLabels[d], margin, y);
    y += 11;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const body = (data[`${d}_accomplishments`] ?? "").trim() || "-";
    const wrapped = doc.splitTextToSize(body, maxW - 10) as string[];
    for (const line of wrapped.slice(0, 6)) {
      if (y > dims.heightPt - 120) break;
      doc.text(line, margin + 8, y);
      y += 10.5;
    }
    y += 5;
  }

  y += 4;
  const reflections: Array<[string, string | undefined]> = [
    ["New Learnings / Trainings", data.new_trainings],
    ["Problems Encountered", data.problems_encountered],
    ["Solutions Done", data.solutions_done],
  ];
  for (const [label, val] of reflections) {
    if (y > dims.heightPt - 55) break;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(`${label}:`, margin, y);
    y += 10;
    doc.setFont("helvetica", "normal");
    const wrapped = doc.splitTextToSize((val ?? "").trim() || "-", maxW) as string[];
    for (const line of wrapped.slice(0, 3)) {
      if (y > dims.heightPt - 40) break;
      doc.text(line, margin + 8, y);
      y += 10;
    }
    y += 4;
  }

  return new Uint8Array(doc.output("arraybuffer"));
}

/** Keeps the official report on Letter and preserves the rendered pages of uploaded templates. */
export async function renderReportPdf(opts: ReportPdfOptions): Promise<ArrayBuffer> {
  const dims = PAPER_DIMENSIONS.letter;
  let cleanupEl: HTMLDivElement | null = null;
  let workingRoot: HTMLElement | null = opts.renderedContainer ?? null;
  let customLayout = Boolean(opts.filledBytes?.length);

  try {
    // Always render into a fresh, unscaled offscreen 612pt x 792pt mount when filledBytes are available
    // (or if renderedContainer has no section yet) so parent UI zoom/responsive state never affects output.
    if (opts.filledBytes && opts.filledBytes.length > 0) {
      cleanupEl = document.createElement("div");
      cleanupEl.style.cssText = [
        "position:fixed",
        "left:-12000px",
        "top:0",
        `width:${dims.widthPt}pt`,
        `height:${dims.heightPt}pt`,
        "background:#ffffff",
        "color:#000000",
        "pointer-events:none",
        "z-index:-1",
        "overflow:hidden",
      ].join(";");
      document.body.appendChild(cleanupEl);

      const { renderAsync } = await warmDocxPreview();
      await renderAsync(opts.filledBytes.slice().buffer, cleanupEl, undefined, {
        inWrapper: true,
        ignoreWidth: false,
        ignoreHeight: false,
        ignoreFonts: false,
        breakPages: true,
        useBase64URL: true,
      });
      enhanceCsuPreviewChrome(cleanupEl, opts.filledBytes, "letter", opts.customTexts);
      workingRoot = cleanupEl;
    }

    if (!workingRoot) return new Uint8Array(await renderStructuredSinglePageFallback(opts.data, opts.reportTitle)).buffer;

    customLayout = !workingRoot.querySelector(".csu-wave-layer");
    const sections = Array.from(workingRoot.querySelectorAll<HTMLElement>("section.docx"));
    if (!sections.length) throw new Error("No document pages were ready to export.");
    await waitForImagesAndFonts(workingRoot);

    const pages = (customLayout ? sections : sections.slice(0, 1)).map((section) => {
      if (!customLayout) return { section, dimensions: dims };
      const style = getComputedStyle(section);
      const widthPt = (parseFloat(style.width) || section.offsetWidth) / PT_TO_PX;
      const heightPt = Math.max(parseFloat(style.height) || 0, section.scrollHeight) / PT_TO_PX;
      if (widthPt < 1 || heightPt < 1 || widthPt > 14_400 || heightPt > 14_400) throw new Error("Invalid PDF page size.");
      return { section, dimensions: { widthPt, heightPt } };
    });
    const { jsPDF } = await import("jspdf");
    const first = pages[0].dimensions;
    const doc = new jsPDF({
      orientation: first.widthPt > first.heightPt ? "landscape" : "portrait",
      unit: "pt",
      format: [first.widthPt, first.heightPt],
      compress: true,
    });

    for (const [index, { section, dimensions }] of pages.entries()) {
      const { widthPt, heightPt } = dimensions;
      if (index > 0) doc.addPage([widthPt, heightPt], widthPt > heightPt ? "landscape" : "portrait");
      const image = await rasterizeSectionToPng(workingRoot, section, dimensions);
      doc.addImage(image, "PNG", 0, 0, widthPt, heightPt, undefined, "FAST");
    }
    return doc.output("arraybuffer");
  } catch (err) {
    if (customLayout) throw new Error("Could not preserve this template’s layout in PDF. Download the Word copy instead.");
    console.warn("[exportReportPdf] Vector capture failed, falling back:", err);
    return new Uint8Array(await renderStructuredSinglePageFallback(opts.data, opts.reportTitle)).buffer;
  } finally {
    if (cleanupEl && cleanupEl.parentNode) {
      cleanupEl.parentNode.removeChild(cleanupEl);
    }
  }
}

export async function exportReportPdf(opts: ReportPdfOptions): Promise<string> {
  const defaultName = defaultReportFileName(opts.data, opts.reportTitle);
  const baseName = (opts.fileName ?? defaultName)
    .trim()
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\.pdf$/i, "");
  const finalName = `${baseName || defaultName}.pdf`;
  const bytes = await renderReportPdf(opts);
  saveAs(new Blob([bytes], { type: "application/pdf" }), finalName);
  return finalName;
}
