"use client";

import React, { useState } from "react";
import { Check, Copy } from "@/components/icons/UiIcons";
import { parseChatFileSpec, type MessageVisualBlock } from "@/lib/chat-file-export";
import { ChatChart, parseChartSpec } from "./ChatChart";
import { ChatFileExport } from "./ChatFileExport";
import { ChatMermaid } from "./ChatMermaid";

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  return (
    trimmed.startsWith("/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  );
}

/**
 * Renders inline **bold**, *italic*, `code`, [links](url), and <br> line breaks safely as React nodes
 * (no dangerouslySetInnerHTML).
 */
function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(<br\s*\/?>|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/gi);
  return tokens.map((tok, i) => {
    if (/^<br\s*\/?>$/i.test(tok)) {
      return <br key={i} />;
    }
    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHref(href)) {
        const isExternal = href.startsWith("http");
        return (
          <a
            key={i}
            href={href}
            {...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className="font-medium text-brand underline underline-offset-2 hover:text-brand-strong"
          >
            {label}
          </a>
        );
      }
      return <React.Fragment key={i}>{label}</React.Fragment>;
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
      return (
        <em key={i} className="italic text-secondary-ink">
          {tok.slice(1, -1)}
        </em>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code key={i} className="rounded bg-inset px-1 py-0.5 font-mono text-[12px] text-foreground">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function CodeBlockCard({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-ink-hover bg-foreground text-canvas">
      <div className="flex items-center justify-between border-b border-white/10 bg-ink-hover px-3 py-1.5 text-[11px] text-canvas/75">
        <span className="font-mono uppercase">{lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.replace(/^\||\|$/g, "").includes("|");
}

function isSeparatorRow(line: string): boolean {
  const t = line.trim();
  return isTableRow(t) && splitCells(t).every((cell) => /^:?-{2,}:?$/.test(cell));
}

function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

function fenceLanguage(language: string): string {
  const lang = language.toLowerCase();
  if (["graph", "chartjs", "chart.js", "bar", "line", "pie", "plot", "barchart", "linechart"].includes(lang)) return "chart";
  if (lang === "diagram" || lang === "flowchart") return "mermaid";
  return lang;
}

const fence = /^```\s*([\w.-]*)\s*$/;
const diagramStart = /^(?:graph\s+(?:TB|TD|BT|RL|LR)|flowchart\s|sequenceDiagram|classDiagram|stateDiagram|erDiagram|xychart|pie(?:\s+showData)?\s+title\b|gantt\b|mindmap\b|timeline\b)/i;

export function visualLines(content: string) {
  let text = content.trim().replace(/\r\n?/g, "\n").replace(/^[ \t]*~~~/gm, "```");
  const wrapper = text.match(/^```(?:markdown|md)\s*\n([\s\S]+)\n```$/i);
  if (wrapper && /(?:```|\|)/.test(wrapper[1])) text = wrapper[1];
  if (text.includes("\n") && diagramStart.test(text) && !text.includes("```")) text = "```mermaid\n" + text + "\n```";
  if (/^\{/.test(text) && /"(?:chart|chartType|datasets|type)"\s*:/.test(text) && parseChartSpec(text)) {
    text = "```chart\n" + text + "\n```";
  }
  return text.replace(/^([ \t]*```\s*(?:chart(?:\.?js)?|graph|json|plot|mermaid))[^\S\n]*(?=\{|\[)/gim, "$1\n")
    .replace(/([}\]])[ \t]*(?:```|~~~)[ \t]*$/gm, "$1\n```")
    .replace(/^```[ \t]*(?:chart|graph|diagram)?[ \t]*\n(?=(?:flowchart |graph (?:LR|TD|TB|BT|RL)|xychart|sequenceDiagram|pie title))/gim, "```mermaid\n")
    .split("\n");
}

function ChartFromTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  const [show, setShow] = useState(false);
  if (rows.length < 2 || rows.length > 100) return null;
  const series = headers.slice(1).flatMap((name, index) => {
    const cells = rows.map((r) => (r[index + 1] ?? "").replace(/[*_,]/g, "").trim());
    if (!cells.every((v) => /^-?\d+(?:\.\d+)?(?:\s*(?:h|hrs?|hours?|%))?$/i.test(v))) return [];
    return [{ name, data: cells.map((v) => Number.parseFloat(v)) }];
  });
  if (!series.length) return null;
  const spec = parseChartSpec(JSON.stringify({ title: series.map((s) => s.name).join(" / "), labels: rows.map((row) => row[0]), series }));
  if (!spec) return null;
  return <>
    <button type="button" className="report-link-button" aria-expanded={show} onClick={() => setShow(!show)}>
      {show ? "Hide chart" : "Chart this table"}
    </button>
    {show && <ChatChart spec={spec} />}
  </>;
}

/**
 * Rich, safe ChatGPT-style Markdown renderer supporting interactive ```chart blocks,
 * fenced code blocks with copy button, tables, blockquotes, links, lists, headings, and inline formatting.
 */
function collectMessageVisuals(lines: string[]): MessageVisualBlock[] {
  const visuals: MessageVisualBlock[] = [];
  let idx = 0;
  while (idx < lines.length) {
    const m = lines[idx].trim().match(fence);
    if (!m) {
      idx++;
      continue;
    }
    const lang = fenceLanguage(m[1] ?? "");
    idx++;
    const buf: string[] = [];
    while (idx < lines.length && !lines[idx].trim().startsWith("```")) {
      buf.push(lines[idx]);
      idx++;
    }
    if (idx < lines.length && lines[idx].trim().startsWith("```")) idx++;
    const raw = buf.join("\n");
    if (lang === "mermaid") {
      visuals.push({ kind: "mermaid", code: raw });
    } else if (lang === "chart" || lang === "json" || lang === "") {
      const chartSpec = parseChartSpec(raw);
      if (chartSpec && (lang === "chart" || /"(?:type|chartType|series|datasets)"\s*:/.test(raw))) {
        visuals.push({ kind: "chart", spec: chartSpec });
      }
    }
  }
  return visuals;
}

export function ChatMarkdown({ content, streaming = false, activity }: {
  content: string;
  streaming?: boolean;
  activity?: string;
}) {
  const lines = visualLines(content);
  if (streaming && lines.length && !lines.at(-1)?.includes("`") && !lines.some((line) => fence.test(line))) {
    // Keep emphasis legible when the closing marker arrives in a later chunk.
    const last = lines.length - 1;
    const text = lines[last];
    if ((text.match(/\*\*/g)?.length ?? 0) % 2) {
      lines[last] = text.endsWith("**") ? text.slice(0, -2) : text.replace(/\*$/, "") + "**";
    } else if (/(?:^|\s)\*$/.test(text)) lines[last] = text.slice(0, -1);
  }
  const messageVisuals = collectMessageVisuals(lines);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code or chart block (```lang ... ```)
    const fenceMatch = line.trim().match(fence);
    if (fenceMatch) {
      const lang = fenceLanguage(fenceMatch[1] ?? "");
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      const fenceClosed = i < lines.length && lines[i].trim().startsWith("```");
      if (fenceClosed) {
        i++;
      }
      const rawCode = codeLines.join("\n");
      if (
        streaming &&
        !fenceClosed &&
        (lang === "mermaid" || lang === "chart" || lang === "file" || lang === "export" || lang === "document")
      ) {
        blocks.push(
          <div
            key={`pending-${lang}-${blocks.length}`}
            role="status"
            className="my-2 border-l-2 border-brand bg-canvas px-3 py-2 text-xs font-medium text-secondary-ink"
          >
            {activity ?? (lang === "mermaid"
              ? "Drawing diagram…"
              : lang === "chart"
                ? "Building chart…"
                : "Preparing downloadable file…")}
          </div>,
        );
        continue;
      }
      if (lang === "mermaid") {
        blocks.push(<ChatMermaid key={`mmd-${i}`} code={rawCode} />);
        continue;
      }
      if (lang === "file" || lang === "export" || lang === "document" || lang === "json") {
        const fileSpec = parseChatFileSpec(rawCode);
        if (fileSpec && (lang !== "json" || /"(?:format|fileType)"\s*:/.test(rawCode))) {
          blocks.push(<ChatFileExport key={`file-${i}`} spec={fileSpec} messageVisuals={messageVisuals} />);
          continue;
        }
      }
      if (lang === "chart" || lang === "json" || lang === "") {
        const spec = parseChartSpec(rawCode);
        if (spec && (lang === "chart" || /"(?:type|chartType|series|datasets)"\s*:/.test(rawCode))) {
          blocks.push(<ChatChart key={`chart-${i}`} spec={spec} />);
          continue;
        }
        if (lang === "chart") {
          blocks.push(<p key={`chart-error-${i}`} className="my-2 text-sm text-secondary-ink">This chart is incomplete. Ask the assistant to redraw it or use the source below.</p>);
        }
      }
      blocks.push(<CodeBlockCard key={`code-${i}`} lang={lang || "text"} code={rawCode} />);
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|===+|\*\*\*+)\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} className="my-2.5 border-line" />);
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2 border-l-2 border-brand bg-canvas px-3 py-1.5 text-xs sm:text-sm text-secondary-ink rounded-r-lg"
        >
          {quoteLines.map((q, idx) => (
            <p key={idx} className="leading-relaxed text-pretty">
              {renderInline(q)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Markdown table block
    if (isTableRow(line) && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headers = splitCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitCells(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-2 overflow-x-auto rounded-lg border border-line">
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead className="bg-inset text-foreground">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="border-b border-line px-2.5 py-1.5 font-medium">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70 bg-white">
              {rows.map((cells, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 text-secondary-ink align-top leading-relaxed">
                      {renderInline(cells[cIdx] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ChartFromTable headers={headers} rows={rows} />
        </div>,
      );
      continue;
    }

    // Bullet list block
    if (/^\s*(?:[-*•])\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*(?:[-*•])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*(?:[-*•])\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 list-disc pl-4 space-y-0.5 text-foreground">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Numbered list block
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-1.5 list-decimal pl-4 space-y-0.5 text-foreground">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? "mt-2.5 mb-1 text-base font-medium text-balance text-foreground"
          : level === 2
            ? "mt-2 mb-1 text-sm font-medium text-balance text-foreground"
            : "mt-1.5 mb-1 text-sm font-medium text-foreground";
      blocks.push(
        <p key={`h-${i}`} className={cls}>
          {renderInline(headingMatch[2])}
        </p>,
      );
      i++;
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Regular paragraph
    blocks.push(
      <p key={`p-${i}`} className="my-1 leading-relaxed">
        {renderInline(line)}
      </p>,
    );
    i++;
  }

  return <div className="min-w-0 text-sm wrap-anywhere">{blocks}</div>;
}
