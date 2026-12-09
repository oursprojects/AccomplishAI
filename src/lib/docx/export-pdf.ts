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

export interface SinglePagePdfOptions {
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

/**
 * Ensures any rendered preview (CSU or custom uploaded DOCX) occupies strictly ONE
 * 8.5" x 11" (612pt x 792pt) page so exported PDFs never spill onto page 2.
 */
function ensureSingleLetterPage(root: HTMLElement): HTMLElement | null {
  const sections = Array.from(root.querySelectorAll<HTMLElement>("section.docx"));
  if (sections.length === 0) return null;

  const first = sections[0];
  const isCsu = Boolean(first.querySelector(".csu-wave-layer"));

  if (sections.length > 1) {
    const firstArticle = first.querySelector("article");
    for (let i = 1; i < sections.length; i++) {
      const extra = sections[i];
      const text = (extra.textContent ?? "").trim();
      if (text && !isCsu && firstArticle) {
        const extraArticle = extra.querySelector("article");
        if (extraArticle) {
          while (extraArticle.firstChild) {
            firstArticle.appendChild(extraArticle.firstChild);
          }
        }
      }
      extra.remove();
    }
  }

  const dims = PAPER_DIMENSIONS.letter;
  const pagePxH = dims.heightPt * PT_TO_PX;

  first.style.width = `${dims.widthPt}pt`;
  first.style.height = `${dims.heightPt}pt`;
  first.style.minHeight = `${dims.heightPt}pt`;
  first.style.maxHeight = `${dims.heightPt}pt`;
  first.style.overflow = "hidden";
  first.style.boxSizing = "border-box";
  first.style.background = "#ffffff";
  first.style.margin = "0";
  first.style.boxShadow = "none";

  // For non-CSU templates, proportionally scale article content if it exceeds one Letter page height
  if (!isCsu) {
    const article = first.querySelector<HTMLElement>("article");
    if (article) {
      article.style.transform = "none";
      article.style.marginBottom = "0";
      const headerH = first.querySelector("header")?.getBoundingClientRect().height ?? 0;
      const footerH = first.querySelector("footer")?.getBoundingClientRect().height ?? 0;
      const computed = getComputedStyle(first);
      const padTop = parseFloat(computed.paddingTop) || 48;
      const padBottom = parseFloat(computed.paddingBottom) || 48;
      const avail = Math.max(240, pagePxH - padTop - padBottom - headerH - footerH - 12);
      const artH = article.scrollHeight;
      if (artH > avail && artH > 0) {
        const scale = Math.max(0.55, avail / artH);
        article.style.transform = `scale(${scale})`;
        article.style.transformOrigin = "top center";
        article.style.marginBottom = `-${Math.ceil(artH * (1 - scale))}px`;
      }
    }
  }

  return first;
}

async function rasterizeSectionToLetterPng(root: HTMLElement): Promise<string> {
  const section = root.querySelector<HTMLElement>("section.docx");
  if (!section) throw new Error("No preview page found to export.");

  const dims = PAPER_DIMENSIONS.letter;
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
  canvas.width = Math.round(widthPx * RENDER_SCALE);
  canvas.height = Math.round(heightPx * RENDER_SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable.");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(RENDER_SCALE, RENDER_SCALE);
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

/** Renders the same Letter PDF for single downloads and report archives. */
export async function renderSinglePageReportPdf(opts: SinglePagePdfOptions): Promise<ArrayBuffer> {
  const dims = PAPER_DIMENSIONS.letter;
  let cleanupEl: HTMLDivElement | null = null;
  let workingRoot: HTMLElement | null = opts.renderedContainer ?? null;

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

    ensureSingleLetterPage(workingRoot);
    await waitForImagesAndFonts(workingRoot);

    const pngDataUrl = await rasterizeSectionToLetterPng(workingRoot);
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF({
      orientation: "portrait",
      unit: "pt",
      format: [dims.widthPt, dims.heightPt],
      compress: true,
    });

    // Strict 1-page Letter image covering exact 612pt x 792pt bounds — cannot create page 2
    doc.addImage(pngDataUrl, "PNG", 0, 0, dims.widthPt, dims.heightPt, undefined, "FAST");
    return doc.output("arraybuffer");
  } catch (err) {
    console.warn("[exportReportToSinglePagePdf] Vector capture failed, falling back:", err);
    return new Uint8Array(await renderStructuredSinglePageFallback(opts.data, opts.reportTitle)).buffer;
  } finally {
    if (cleanupEl && cleanupEl.parentNode) {
      cleanupEl.parentNode.removeChild(cleanupEl);
    }
  }
}

export async function exportReportToSinglePagePdf(opts: SinglePagePdfOptions): Promise<string> {
  const defaultName = defaultReportFileName(opts.data, opts.reportTitle);
  const baseName = (opts.fileName ?? defaultName)
    .trim()
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\.pdf$/i, "");
  const finalName = `${baseName || defaultName}.pdf`;
  const bytes = await renderSinglePageReportPdf(opts);
  saveAs(new Blob([bytes], { type: "application/pdf" }), finalName);
  return finalName;
}
