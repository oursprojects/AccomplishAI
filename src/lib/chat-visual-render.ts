"use client";

import type { ParsedChartSpec } from "@/components/ChatChart";

export interface RenderedVisualPng {
  pngDataUrl: string;
  pngBytes: Uint8Array;
  width: number;
  height: number;
  alt: string;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1] ?? "";
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatShortVal(val: number, unit?: string): string {
  const numStr = Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, "");
  return unit ? `${numStr} ${unit}` : numStr;
}

/**
 * Renders any ParsedChartSpec cleanly to a high-DPI offscreen PNG so downloaded
 * PDF and Word files display actual visual charts rather than raw JSON.
 */
export async function renderChartSpecToPng(spec: ParsedChartSpec): Promise<RenderedVisualPng | null> {
  if (typeof document === "undefined" || spec.labels.length === 0 || spec.series.length === 0) {
    return null;
  }

  const width = 1040;
  const height = 540;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Background card
  ctx.fillStyle = "#F7F4EE";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#E6DFD3";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  // Header
  ctx.fillStyle = "#1F1B16";
  ctx.font = "600 26px system-ui, -apple-system, sans-serif";
  ctx.textBaseline = "top";
  ctx.fillText(spec.title, 36, 26, width - 72);

  let topY = 64;
  if (spec.subtitle) {
    ctx.fillStyle = "#5E554A";
    ctx.font = "400 17px system-ui, -apple-system, sans-serif";
    ctx.fillText(spec.subtitle, 36, topY, width - 72);
    topY += 28;
  }

  // Series legend if multi-series
  if (spec.series.length > 1 && spec.type !== "pie" && spec.type !== "donut") {
    let lx = 36;
    ctx.font = "500 15px system-ui, -apple-system, sans-serif";
    for (const s of spec.series) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(lx + 6, topY + 9, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#5E554A";
      ctx.fillText(s.name, lx + 18, topY);
      lx += ctx.measureText(s.name).width + 44;
    }
    topY += 28;
  }

  // Pie / Donut visualization
  if ((spec.type === "pie" || spec.type === "donut") && spec.series.length === 1) {
    const vals = spec.series[0].values.map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = 250;
    const cy = Math.round((topY + height - 24) / 2);
    const radius = Math.min(155, Math.floor((height - topY - 40) / 2));
    const palette = ["#1D4ED8", "#15803D", "#1F1B16", "#B45309", "#0F766E", "#6D28D9", "#BE123C", "#7B7266"];
    let angle = -Math.PI / 2;

    vals.forEach((v, idx) => {
      const slice = (v / total) * Math.PI * 2;
      if (slice <= 0.002) return;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, angle, angle + slice);
      ctx.closePath();
      ctx.fillStyle = spec.pointColors?.[idx] ?? palette[idx % palette.length];
      ctx.fill();
      ctx.strokeStyle = "#F7F4EE";
      ctx.lineWidth = 3;
      ctx.stroke();
      angle += slice;
    });

    if (spec.type === "donut") {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.54, 0, Math.PI * 2);
      ctx.fillStyle = "#F7F4EE";
      ctx.fill();
      ctx.fillStyle = "#1F1B16";
      ctx.font = "600 22px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(formatShortVal(total, spec.unit), cx, cy);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
    }

    // Side Legend
    let ly = topY + 26;
    const lx = 470;
    spec.labels.slice(0, 10).forEach((lbl, idx) => {
      const v = vals[idx] ?? 0;
      const pct = Math.round((v / total) * 100);
      const color = spec.pointColors?.[idx] ?? palette[idx % palette.length];
      ctx.fillStyle = color;
      ctx.fillRect(lx, ly + 4, 14, 14);
      ctx.fillStyle = "#1F1B16";
      ctx.font = "500 17px system-ui, -apple-system, sans-serif";
      ctx.fillText(lbl, lx + 24, ly, 310);
      ctx.fillStyle = "#5E554A";
      ctx.textAlign = "right";
      ctx.fillText(`${formatShortVal(v, spec.unit)} (${pct}%)`, width - 44, ly);
      ctx.textAlign = "left";
      ly += 34;
    });

    const pngDataUrl = canvas.toDataURL("image/png");
    return { pngDataUrl, pngBytes: dataUrlToUint8Array(pngDataUrl), width, height, alt: spec.title };
  }

  // Bar / Line / Area Cartesian plot
  const padLeft = 88;
  const padRight = 36;
  const padTop = topY + 18;
  const padBottom = 64;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  let maxVal = 0;
  for (const s of spec.series) {
    for (const v of s.values) {
      if (v > maxVal) maxVal = v;
    }
  }
  maxVal = maxVal > 0 ? maxVal * 1.12 : 1;

  // Horizontal gridlines
  ctx.font = "400 14px ui-monospace, SFMono-Regular, monospace";
  ctx.textBaseline = "middle";
  for (let g = 0; g <= 4; g++) {
    const ratio = g / 4;
    const gy = padTop + plotH - ratio * plotH;
    ctx.strokeStyle = g === 0 ? "#D5CDC0" : "#E6DFD3";
    ctx.lineWidth = g === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, gy);
    ctx.lineTo(padLeft + plotW, gy);
    ctx.stroke();

    ctx.fillStyle = "#7B7266";
    ctx.textAlign = "right";
    ctx.fillText(formatShortVal(Math.round(maxVal * ratio * 10) / 10), padLeft - 12, gy);
  }

  const n = spec.labels.length;
  const sCount = spec.series.length;

  if (spec.type === "line" || spec.type === "area") {
    spec.series.forEach((s) => {
      const pts = spec.labels.map((_, i) => ({
        x: n === 1 ? padLeft + plotW / 2 : padLeft + (plotW * i) / (n - 1),
        y: padTop + plotH - (Math.max(0, s.values[i] ?? 0) / maxVal) * plotH,
        v: Math.max(0, s.values[i] ?? 0),
      }));

      if (spec.type === "area" && pts.length > 1) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, padTop + plotH);
        pts.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.lineTo(pts[pts.length - 1].x, padTop + plotH);
        ctx.closePath();
        ctx.fillStyle = `${s.color}24`;
        ctx.fill();
      }

      if (pts.length > 1) {
        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 4;
        ctx.stroke();
      }

      pts.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 3;
        ctx.stroke();
      });
    });
  } else {
    const groupW = plotW / Math.max(1, n);
    const barGap = 6;
    const usableW = Math.min(groupW * 0.72, 120);
    const barW = Math.max(10, (usableW - (sCount - 1) * barGap) / sCount);

    spec.labels.forEach((_, i) => {
      const groupStart = padLeft + i * groupW + (groupW - usableW) / 2;
      spec.series.forEach((s, sIdx) => {
        const v = Math.max(0, s.values[i] ?? 0);
        const bh = (v / maxVal) * plotH;
        const bx = groupStart + sIdx * (barW + barGap);
        const by = padTop + plotH - bh;
        ctx.fillStyle = sCount === 1 && spec.pointColors?.[i] ? spec.pointColors[i] : s.color;
        ctx.fillRect(bx, by, barW, Math.max(2, bh));

        if (n <= 10 && sCount === 1) {
          ctx.fillStyle = "#1F1B16";
          ctx.font = "600 14px ui-monospace, SFMono-Regular, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(formatShortVal(v, spec.unit), bx + barW / 2, by - 5);
        }
      });
    });
  }

  // X-axis labels
  ctx.fillStyle = "#5E554A";
  ctx.font = "500 14px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  spec.labels.forEach((label, i) => {
    if (n > 12 && i % 2 !== 0 && i !== n - 1) return;
    const x =
      spec.type === "line" || spec.type === "area"
        ? n === 1
          ? padLeft + plotW / 2
          : padLeft + (plotW * i) / (n - 1)
        : padLeft + i * (plotW / Math.max(1, n)) + plotW / Math.max(1, n) / 2;
    const trimmed = label.length > 14 ? `${label.slice(0, 13)}…` : label;
    ctx.fillText(trimmed, x, padTop + plotH + 14);
  });

  const pngDataUrl = canvas.toDataURL("image/png");
  return { pngDataUrl, pngBytes: dataUrlToUint8Array(pngDataUrl), width, height, alt: spec.title };
}

/**
 * Renders a Mermaid diagram to a high-DPI PNG in the browser so PDF and Word
 * exports embed the actual diagram graphic instead of raw source text.
 */
export async function renderMermaidToPng(code: string): Promise<RenderedVisualPng | null> {
  if (typeof document === "undefined" || !code.trim()) return null;

  try {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: {
        fontFamily: "system-ui, -apple-system, sans-serif",
        primaryColor: "#EFF4FF",
        primaryBorderColor: "#1D4ED8",
        primaryTextColor: "#1F1B16",
        secondaryColor: "#EFE9DF",
        tertiaryColor: "#FFFFFF",
        lineColor: "#1F1B16",
        edgeLabelBackground: "#F7F4EE",
      },
    });

    const renderId = `mmd-export-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const { svg } = await mermaid.render(renderId, code.trim());

    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const svgEl = doc.documentElement;
    if (!svgEl || svgEl.nodeName.toLowerCase() !== "svg") return null;

    let srcW = 900;
    let srcH = 520;
    const vb = svgEl.getAttribute("viewBox");
    if (vb) {
      const parts = vb.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        srcW = parts[2];
        srcH = parts[3];
      }
    } else {
      const wAttr = Number.parseFloat(svgEl.getAttribute("width") ?? "");
      const hAttr = Number.parseFloat(svgEl.getAttribute("height") ?? "");
      if (Number.isFinite(wAttr) && wAttr > 0) srcW = wAttr;
      if (Number.isFinite(hAttr) && hAttr > 0) srcH = hAttr;
    }

    const scale = Math.min(2.2, Math.max(1.2, 1100 / Math.max(1, srcW)));
    const outW = Math.round(srcW * scale) + 48;
    const outH = Math.round(srcH * scale) + 48;

    svgEl.setAttribute("width", String(Math.round(srcW)));
    svgEl.setAttribute("height", String(Math.round(srcH)));
    const serialized = new XMLSerializer().serializeToString(svgEl);
    const encodedSvg = window.btoa(unescape(encodeURIComponent(serialized)));
    const imgSrc = `data:image/svg+xml;base64,${encodedSvg}`;

    const loadedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("SVG rasterization failed"));
      img.src = imgSrc;
    });

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, outW, outH);
    ctx.strokeStyle = "#E6DFD3";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, outW - 2, outH - 2);
    ctx.drawImage(loadedImg, 24, 24, outW - 48, outH - 48);

    const pngDataUrl = canvas.toDataURL("image/png");
    return {
      pngDataUrl,
      pngBytes: dataUrlToUint8Array(pngDataUrl),
      width: outW,
      height: outH,
      alt: "Mermaid Diagram",
    };
  } catch {
    return null;
  }
}
