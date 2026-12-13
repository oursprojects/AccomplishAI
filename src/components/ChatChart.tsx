"use client";

import { useMemo, useState } from "react";
import { AppIcon } from "@/components/icons/AppIcon";

type ChartType = "bar" | "line" | "area" | "pie" | "donut";

interface NormalizedSeries {
  name: string;
  color: string;
  values: number[];
}

export interface ParsedChartSpec {
  type: ChartType;
  title: string;
  subtitle?: string;
  unit?: string;
  labels: string[];
  series: NormalizedSeries[];
  pointColors?: string[];
}

const PALETTE = [
  "#1D4ED8", // Cobalt Accent
  "#15803D", // Archival Green
  "#1F1B16", // Warm Charcoal Ink
  "#B45309", // Amber Ochre
  "#0F766E", // Deep Teal
  "#6D28D9", // Indigo Violet
  "#BE123C", // Crimson
  "#7B7266", // Stone Muted
] as const;

function toFiniteNumber(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v.replace(/,/g, "").trim().replace(/\s*(?:h|hrs?|hours?|%)$/i, "");
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function normalizeType(raw: unknown): ChartType {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "line") return "line";
  if (s === "area") return "area";
  if (s === "pie") return "pie";
  if (s === "donut" || s === "doughnut") return "donut";
  return "bar";
}

function cleanChartJsonInput(raw: string): string {
  return raw
    .trim()
    .replace(/^\uFEFF/, "")
    .replace(/,\s*([}\]])/g, "$1");
}

/**
 * Parses a ```chart (or chart-shaped ```json) block flexibly so slightly varied LLM schemas
 * (`data: [{ label, value }]`, `labels + values`, `labels + series`, or Chart.js `datasets`) render cleanly.
 */
export function parseChartSpec(rawJson: string): ParsedChartSpec | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanChartJsonInput(rawJson));
  } catch {
    return null;
  }

  let obj: Record<string, unknown>;
  if (Array.isArray(parsed)) {
    obj = { type: "bar", title: "Chart", data: parsed };
  } else if (parsed && typeof parsed === "object") {
    const rec = parsed as Record<string, unknown>;
    obj =
      rec.chart && typeof rec.chart === "object" && !Array.isArray(rec.chart)
        ? (rec.chart as Record<string, unknown>)
        : rec;
  } else {
    return null;
  }

  // Chart.js places labels and datasets inside data, while other providers return them at the root.
  if (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) {
    const nested = obj.data as Record<string, unknown>;
    if (Array.isArray(nested.labels) || Array.isArray(nested.datasets)) obj = { ...obj, ...nested };
  }
  if (!obj.labels && Array.isArray(obj.x)) obj.labels = obj.x;
  if (!obj.values && Array.isArray(obj.y)) obj.values = obj.y;
  const type = normalizeType(obj.type ?? obj.chartType);
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "Chart";
  const subtitle = typeof obj.subtitle === "string" && obj.subtitle.trim() ? obj.subtitle.trim() : undefined;
  const unit = typeof obj.unit === "string" && obj.unit.trim() ? obj.unit.trim() : undefined;

  const rawLabels = Array.isArray(obj.labels)
    ? obj.labels
    : Array.isArray(obj.categories)
      ? obj.categories
      : null;
  const rawSeriesList = Array.isArray(obj.series)
    ? obj.series
    : Array.isArray(obj.datasets)
      ? obj.datasets
      : null;

  // Format A: { labels|categories: [...], series|datasets: [{ name|label, data|values, color? }] }
  if (rawLabels && rawSeriesList && rawSeriesList.length > 0) {
    const labels = rawLabels.map((l, idx) => String(l ?? `Item ${idx + 1}`));
    const series: NormalizedSeries[] = [];
    rawSeriesList.forEach((s, idx) => {
      if (!s || typeof s !== "object") return;
      const rec = s as Record<string, unknown>;
      const rawVals = Array.isArray(rec.data) ? rec.data : Array.isArray(rec.values) ? rec.values : null;
      if (!rawVals) return;
      const seriesName =
        typeof rec.name === "string" && rec.name.trim()
          ? rec.name.trim()
          : typeof rec.label === "string" && rec.label.trim()
            ? rec.label.trim()
            : `Series ${idx + 1}`;
      series.push({
        name: seriesName,
        color: typeof rec.color === "string" && rec.color.trim() ? rec.color.trim() : PALETTE[idx % PALETTE.length],
        values: labels.map((_, i) => toFiniteNumber(rawVals[i])),
      });
    });
    if (labels.length > 0 && series.length > 0) {
      return { type, title, subtitle, unit, labels, series };
    }
  }

  // Format B: { labels|categories: [...], values|data: [number...] }
  const simpleValues = Array.isArray(obj.values)
    ? obj.values
    : Array.isArray(obj.data) && obj.data.every((v) => typeof v === "number" || typeof v === "string")
      ? obj.data
      : null;
  if (rawLabels && simpleValues) {
    const labels = rawLabels.map((l, idx) => String(l ?? `Item ${idx + 1}`));
    const values = labels.map((_, i) => toFiniteNumber(simpleValues[i]));
    if (labels.length > 0) {
      return {
        type,
        title,
        subtitle,
        unit,
        labels,
        series: [{ name: title, color: PALETTE[0], values }],
      };
    }
  }

  // Format C: { data: [{ label|name|x, value|y|count|hours, color?, ...multi }] }
  if (Array.isArray(obj.data) && obj.data.length > 0) {
    const rows = obj.data.filter((d): d is Record<string, unknown> => Boolean(d && typeof d === "object"));
    if (rows.length === 0) return null;

    const labels = rows.map((r, idx) =>
      String(r.label ?? r.name ?? r.x ?? r.week ?? r.category ?? `Item ${idx + 1}`),
    );
    const pointColors = rows.map((r, idx) =>
      typeof r.color === "string" && r.color.trim() ? r.color.trim() : PALETTE[idx % PALETTE.length],
    );

    const hasSingleValue = rows.some(
      (r) => r.value !== undefined || r.y !== undefined || r.count !== undefined || r.hours !== undefined,
    );
    if (hasSingleValue) {
      const values = rows.map((r) => toFiniteNumber(r.value ?? r.y ?? r.count ?? r.hours));
      return {
        type,
        title,
        subtitle,
        unit,
        labels,
        series: [{ name: title, color: PALETTE[0], values }],
        pointColors,
      };
    }

    // Multi-metric object rows e.g. [{ label: "Week 1", weekly: 40, cumulative: 40 }]
    const reserved = new Set(["label", "name", "x", "week", "category", "color"]);
    const numericKeys = Object.keys(rows[0]).filter(
      (k) => !reserved.has(k) && (typeof rows[0][k] === "number" || !Number.isNaN(Number(rows[0][k]))),
    );
    if (numericKeys.length > 0) {
      const series: NormalizedSeries[] = numericKeys.map((k, idx) => ({
        name: k.replace(/_/g, " "),
        color: PALETTE[idx % PALETTE.length],
        values: rows.map((r) => toFiniteNumber(r[k])),
      }));
      return { type, title, subtitle, unit, labels, series };
    }
  }

  return null;
}

function formatVal(val: number, unit?: string): string {
  const numStr = Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, "");
  return unit ? `${numStr} ${unit}` : numStr;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

export function ChatChart({ spec }: { spec: ParsedChartSpec }) {
  const canSwitchToPie = spec.series.length === 1 && spec.labels.length <= 10 &&
    spec.series[0].values.every((value) => value >= 0) && spec.series[0].values.some((value) => value > 0);
  const [activeType, setActiveType] = useState<ChartType>(spec.type);
  const [downloadError, setDownloadError] = useState(false);
  async function downloadChart() {
    try {
      setDownloadError(false);
      const { renderChartSpecToPng } = await import("@/lib/chat-visual-render");
      const image = await renderChartSpecToPng({ ...spec, type: effectiveType });
      if (!image) throw new Error();
      const link = document.createElement("a");
      link.href = image.pngDataUrl;
      link.download = "accomplish-chart.png";
      link.click();
    } catch {
      setDownloadError(true);
    }
  }
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { minVal, maxVal } = useMemo(() => {
    let min = 0;
    let max = 0;
    for (const s of spec.series) {
      for (const v of s.values) {
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
    return { minVal: min, maxVal: max === min ? 1 : max };
  }, [spec.series]);

  const effectiveType: ChartType =
    !canSwitchToPie && (activeType === "pie" || activeType === "donut") ? "bar" : activeType;

  return (
    <figure aria-label={spec.title} className="my-3 min-w-0 border-y border-line bg-canvas px-2 py-3 sm:px-4">
      {/* Header + chart mode switcher */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 break-words">
          <p className="text-sm font-semibold leading-snug text-foreground">{spec.title}</p>
          {spec.subtitle && <p className="text-[11px] text-secondary-ink">{spec.subtitle}</p>}
        </div>

        <div className="inline-flex items-center rounded-md border border-control bg-white p-0.5 text-[10px] font-medium">
          <button
            type="button"
            onClick={() => setActiveType("bar")}
            aria-pressed={effectiveType === "bar"}
            title="Bar chart"
            className={`inline-flex min-h-8 cursor-pointer items-center gap-1 rounded px-2 transition-colors duration-150 ${
              effectiveType === "bar" ? "bg-foreground text-canvas" : "text-secondary-ink hover:bg-inset"
            }`}
          >
            <AppIcon name="chart" className="size-3.5" />
            <span>Bar</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveType("area")}
            aria-pressed={effectiveType === "line" || effectiveType === "area"}
            title="Line / Area chart"
            className={`inline-flex min-h-8 cursor-pointer items-center gap-1 rounded px-2 transition-colors duration-150 ${
              effectiveType === "line" || effectiveType === "area"
                ? "bg-foreground text-canvas"
                : "text-secondary-ink hover:bg-inset"
            }`}
          >
            <AppIcon name="analytics" className="size-3.5" />
            <span>Line</span>
          </button>
          {canSwitchToPie && (
            <button
              type="button"
              onClick={() => setActiveType("donut")}
              aria-pressed={effectiveType === "pie" || effectiveType === "donut"}
              title="Pie / Donut chart"
              className={`inline-flex min-h-8 cursor-pointer items-center gap-1 rounded px-2 transition-colors duration-150 ${
                effectiveType === "pie" || effectiveType === "donut"
                  ? "bg-foreground text-canvas"
                  : "text-secondary-ink hover:bg-inset"
              }`}
            >
              <AppIcon name="pie-chart" className="size-3.5" />
              <span>Pie</span>
            </button>
          )}
        </div>
      </div>

      {/* Multi-series legend */}
      {spec.series.length > 1 && (effectiveType === "bar" || effectiveType === "line" || effectiveType === "area") && (
        <div className="mb-2 flex flex-wrap gap-3 text-[11px] text-secondary-ink">
          {spec.series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5 font-medium">
              <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
              <span>{s.name}</span>
            </span>
          ))}
        </div>
      )}

      {/* Pie / Donut View */}
      {(effectiveType === "pie" || effectiveType === "donut") && canSwitchToPie && (() => {
        const vals = spec.series[0].values.map((v) => Math.max(0, v));
        const total = vals.reduce((a, b) => a + b, 0) || 1;
        let currentAngle = 0;
        const slices = vals.map((v, idx) => {
          const sweep = (v / total) * 360;
          const start = currentAngle;
          const end = currentAngle + Math.min(359.99, sweep);
          currentAngle += sweep;
          return {
            idx,
            label: spec.labels[idx],
            value: spec.series[0].values[idx],
            pct: Math.round((v / total) * 100),
            color: spec.pointColors?.[idx] ?? PALETTE[idx % PALETTE.length],
            path: sweep > 0.2 ? describeArc(80, 80, 68, start, end) : "",
          };
        });

        const hovered = hoverIdx !== null ? slices[hoverIdx] : null;

        return (
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <svg viewBox="0 0 160 160" className="h-40 w-40 shrink-0">
              {slices.map((sl) =>
                sl.path ? (
                  <path
                    key={sl.idx}
                    d={sl.path}
                    fill={sl.color}
                    stroke="#F7F4EE"
                    strokeWidth={2}
                    opacity={hoverIdx === null || hoverIdx === sl.idx ? 1 : 0.45}
                    onMouseEnter={() => setHoverIdx(sl.idx)}
                    onMouseLeave={() => setHoverIdx(null)}
                    className="transition-opacity cursor-pointer"
                  />
                ) : null,
              )}
              {effectiveType === "donut" && <circle cx={80} cy={80} r={38} fill="#F7F4EE" />}
              {effectiveType === "donut" && (
                <>
                  <text x={80} y={76} textAnchor="middle" className="fill-foreground text-[13px] font-medium tabular-nums">
                    {hovered ? formatVal(hovered.value, spec.unit) : formatVal(total, spec.unit)}
                  </text>
                  <text x={80} y={91} textAnchor="middle" className="fill-muted-ink text-[9px] font-medium tabular-nums">
                    {hovered ? `${hovered.pct}%` : "Total"}
                  </text>
                </>
              )}
            </svg>

            <div className="flex-1 w-full space-y-1.5">
              {slices.map((sl) => (
                <div
                  key={sl.idx}
                  onMouseEnter={() => setHoverIdx(sl.idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs transition-colors ${
                    hoverIdx === sl.idx ? "bg-white" : ""
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: sl.color }} />
                    <span className="truncate font-medium text-foreground">{sl.label}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-secondary-ink">
                    <strong className="font-medium text-foreground">{formatVal(sl.value, spec.unit)}</strong> ({sl.pct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Bar / Line / Area Cartesian View */}
      {(effectiveType === "bar" || effectiveType === "line" || effectiveType === "area") && (() => {
        const w = Math.max(360, Math.min(2400, spec.labels.length * 55 + 76));
        const h = 190;
        const padLeft = 40;
        const padRight = 33;
        const padTop = 18;
        const padBottom = 34;
        const plotW = w - padLeft - padRight;
        const plotH = h - padTop - padBottom;
        const n = spec.labels.length;
        const yTicks = [0, 0.25, 0.5, 0.75, 1];
        const colW = plotW / Math.max(1, n);
        const range = maxVal - minVal;
        const yForValue = (value: number) => padTop + ((maxVal - value) / range) * plotH;
        const baseline = yForValue(0);

        return (
          <div className="space-y-1.5">
            <div className="overflow-x-auto" tabIndex={0} aria-label="Scrollable chart">
            <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" style={{ minWidth: w }}>
              {/* Gridlines & Y labels */}
              {yTicks.map((t) => {
                const y = padTop + plotH * (1 - t);
                const val = minVal + range * t;
                return (
                  <g key={t}>
                    <line x1={padLeft} y1={y} x2={w - padRight} y2={y} stroke="#E6DFD3" strokeDasharray="3 3" />
                    <text x={padLeft - 6} y={y + 3} textAnchor="end" className="fill-muted-ink text-[9px] tabular-nums">
                      {Number.isInteger(val) ? val : val.toFixed(1)}
                    </text>
                  </g>
                );
              })}

              {/* Bars */}
              {effectiveType === "bar" &&
                spec.labels.map((label, i) => {
                  const groupW = Math.min(46, colW * 0.72);
                  const barW = Math.max(6, groupW / spec.series.length - (spec.series.length > 1 ? 2 : 0));
                  const groupX = padLeft + colW * i + (colW - groupW) / 2;

                  return (
                    <g
                      key={i}
                      tabIndex={0}
                      role="button"
                      aria-label={`${label}: ${spec.series.map((s) => `${s.name} ${formatVal(s.values[i] ?? 0, spec.unit)}`).join(", ")}`}
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                      onFocus={() => setHoverIdx(i)}
                      onBlur={() => setHoverIdx(null)}
                      className="cursor-pointer focus-visible:outline-none"
                    >
                      {spec.series.map((s, sIdx) => {
                        const v = s.values[i] ?? 0;
                        const valueY = yForValue(v);
                        const barH = Math.abs(baseline - valueY);
                        const bx = groupX + sIdx * (barW + (spec.series.length > 1 ? 2 : 0));
                        const by = Math.min(valueY, baseline);
                        const fill =
                          spec.series.length === 1 && spec.pointColors?.[i] ? spec.pointColors[i] : s.color;
                        return (
                          <g key={s.name}>
                            <rect
                              x={bx}
                              y={by}
                              width={barW}
                              height={barH}
                              rx={3}
                              fill={fill}
                              opacity={hoverIdx === null || hoverIdx === i ? 1 : 0.45}
                            />
                            {spec.series.length === 1 && n <= 10 && (
                              <text
                                x={bx + barW / 2}
                                y={Math.max(10, by - 4)}
                                textAnchor="middle"
                                className="fill-secondary-ink text-[9px] font-medium tabular-nums"
                              >
                                {formatVal(v)}
                              </text>
                            )}
                          </g>
                        );
                      })}
                      {(n <= 10 || i % 2 === 0 || i === n - 1) && (
                        <text
                          x={padLeft + colW * i + colW / 2}
                          y={h - 10}
                          textAnchor="middle"
                          className="fill-secondary-ink text-[9px] font-medium"
                        >
                          {label.length > 11 ? `${label.slice(0, 10)}…` : label}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Line / Area */}
              {(effectiveType === "line" || effectiveType === "area") &&
                spec.series.map((s) => {
                  const pts = spec.labels.map((_, i) => {
                    const x = n === 1 ? padLeft + plotW / 2 : padLeft + (plotW * i) / (n - 1);
                    const v = s.values[i] ?? 0;
                    const y = yForValue(v);
                    return { x, y, v };
                  });
                  const linePath = pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
                  const areaPath =
                    pts.length > 0
                      ? `${linePath} L ${pts[pts.length - 1].x} ${baseline} L ${pts[0].x} ${baseline} Z`
                      : "";

                  return (
                    <g key={s.name}>
                      {effectiveType === "area" && areaPath && (
                        <path d={areaPath} fill={s.color} opacity={0.14} />
                      )}
                      {pts.length > 1 && (
                        <path d={linePath} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" />
                      )}
                      {pts.map((p, i) => (
                        <g
                          key={i}
                          tabIndex={0}
                          role="button"
                          aria-label={`${spec.labels[i]}: ${s.name} ${formatVal(p.v, spec.unit)}`}
                          onMouseEnter={() => setHoverIdx(i)}
                          onMouseLeave={() => setHoverIdx(null)}
                          onFocus={() => setHoverIdx(i)}
                          onBlur={() => setHoverIdx(null)}
                          className="cursor-pointer focus-visible:outline-none"
                        >
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={hoverIdx === i ? 5.5 : 3.5}
                            fill="#FFFFFF"
                            stroke={s.color}
                            strokeWidth={2.2}
                          />
                        </g>
                      ))}
                    </g>
                  );
                })}

              {/* X-axis labels for Line / Area */}
              {(effectiveType === "line" || effectiveType === "area") &&
                spec.labels.map((label, i) => {
                  if (n > 10 && i % 2 !== 0 && i !== n - 1) return null;
                  const x = n === 1 ? padLeft + plotW / 2 : padLeft + (plotW * i) / (n - 1);
                  return (
                    <text
                      key={i}
                      x={x}
                      y={h - 10}
                      textAnchor="middle"
                      className="fill-secondary-ink text-[9px] font-medium"
                    >
                      {label.length > 10 ? `${label.slice(0, 9)}…` : label}
                    </text>
                  );
                })}
            </svg>

            </div>
            {/* Interactive Hover Readout */}
            <div
              aria-live="polite"
              className="flex min-h-5 items-center justify-between rounded-lg bg-white px-2.5 py-1 text-[11px] text-secondary-ink border border-line"
            >
              {hoverIdx !== null ? (
                <>
                  <span className="font-medium text-foreground">{spec.labels[hoverIdx]}</span>
                  <span className="flex flex-wrap gap-3 tabular-nums">
                    {spec.series.map((s) => (
                      <span key={s.name}>
                        {spec.series.length > 1 ? `${s.name}: ` : ""}
                        <strong className="font-medium text-foreground">{formatVal(s.values[hoverIdx] ?? 0, spec.unit)}</strong>
                      </span>
                    ))}
                  </span>
                </>
              ) : (
                <span className="text-muted-ink">Hover or focus a bar, point, or slice for exact values</span>
              )}
            </div>
          </div>
        );
      })()}
      <button type="button" className="report-link-button mt-1" onClick={downloadChart}>
        <AppIcon name="download" /> Save chart as PNG
      </button>
      {downloadError && <p role="alert" className="text-xs text-danger">Download failed. Try again or open the data below.</p>}
      <details className="mt-2 border-t border-line pt-1 text-xs">
        <summary className="flex min-h-8 w-fit cursor-pointer items-center gap-1.5 font-medium text-brand">
          <AppIcon name="chart" className="size-4" /> View chart data
        </summary>
        <div className="max-w-full overflow-x-auto">
          <table className="w-full text-left text-secondary-ink tabular-nums">
            <caption className="sr-only">{spec.title}</caption>
            <thead>
              <tr>
                <th scope="col" className="p-2">Label</th>
                {spec.series.map((series, index) => <th scope="col" key={index} className="p-2">{series.name}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {spec.labels.map((label, index) => (
                <tr key={index}>
                  <th scope="row" className="p-2 text-left font-medium">{label}</th>
                  {spec.series.map((series, seriesIndex) => (
                    <td key={seriesIndex} className="whitespace-nowrap p-2">{formatVal(series.values[index] ?? 0, spec.unit)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
