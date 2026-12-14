"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "@/components/icons/UiIcons";
import { AppIcon } from "@/components/icons/AppIcon";
import {
  DEFAULT_TEMPLATE_TEXTS,
  resolveTemplateTexts,
  type TemplateTextOverrides,
} from "@/lib/docx/types";
import { invalidateTemplateCache } from "@/lib/docx/client-cache";
import { REPORT_FIELD_META, REPORT_KEYS, type ReportKey } from "@/lib/report-schema";
import type { TemplateReview } from "@/lib/templates/pipeline";
import { PageHeading } from "@/components/ui/page-heading";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { DEFAULT_TEMPLATE_NAME, MAX_TEMPLATE_BYTES, TEMPLATE_UPLOAD_TYPE } from "@/lib/docx/template-upload-shared";

interface TemplateScannerCardProps {
  initialReview: TemplateReview | null;
  onConfirmed?: (review: TemplateReview) => void;
}

interface EditableRow {
  candidateId: string;
  context: string;
  originalText: string;
  key: ReportKey | "";
  label: string;
  source: string;
}

const TEXT_GROUPS: Array<{
  title: string;
  description: string;
  fields: Array<{ key: keyof TemplateTextOverrides; label: string; multiline?: boolean }>;
}> = [
  {
    title: "University Header & Banner",
    description: "Top header lines, college banner, and report title above the form.",
    fields: [
      { key: "country_header", label: "Country Header" },
      { key: "university_header", label: "University Header" },
      { key: "campus_header", label: "Campus Header" },
      { key: "campus_address", label: "Campus Address" },
      { key: "college_banner", label: "College Banner" },
      { key: "report_title", label: "Document Title" },
    ],
  },
  {
    title: "Form Labels, Days & Hours",
    description: "Every table column heading, weekday code, hour row label, and reflection prompt.",
    fields: [
      { key: "label_student_intern", label: "Student Intern Label" },
      { key: "label_office", label: "Office Label" },
      { key: "label_from", label: "From Date Label" },
      { key: "label_to", label: "To Date Label" },
      { key: "col_day", label: "Day Column Heading" },
      { key: "col_accomplishments", label: "Accomplishments Column Heading" },
      { key: "col_verified_by", label: "Verified By Column Heading" },
      { key: "day_mon", label: "Monday Code" },
      { key: "day_tue", label: "Tuesday Code" },
      { key: "day_wed", label: "Wednesday Code" },
      { key: "day_thu", label: "Thursday Code" },
      { key: "day_fri", label: "Friday Code" },
      { key: "label_hours_week", label: "Hours This Week Label" },
      { key: "label_total_hours", label: "Total Hours Worked Label" },
      { key: "label_new_trainings", label: "New Trainings Prompt" },
      { key: "label_problems", label: "Problems Encountered Prompt" },
      { key: "label_solutions", label: "Solutions Done Prompt" },
    ],
  },
  {
    title: "Signatories & Bottom Footer",
    description: "Prepared/Noted signatory lines plus the Vision, Mission & Goals footer.",
    fields: [
      { key: "label_prepared_by", label: "Prepared By Heading" },
      { key: "prepared_by_role", label: "Intern Signature Role" },
      { key: "label_noted_by", label: "Noted By Heading" },
      { key: "noted_by_name", label: "Noted By Name" },
      { key: "noted_by_title", label: "Noted By Position / Title" },
      { key: "label_date", label: "Date Label" },
      { key: "date_line", label: "Date Blank Line" },
      { key: "vision_title", label: "Vision Heading" },
      { key: "vision_body", label: "Vision Paragraph", multiline: true },
      { key: "mission_title", label: "Mission Heading" },
      { key: "mission_body", label: "Mission Paragraph", multiline: true },
      { key: "pledge_title", label: "Goals / Objectives Heading" },
      { key: "pledge_body", label: "Goals / Objectives Paragraph", multiline: true },
    ],
  },
];

function toEditableRows(review: TemplateReview): EditableRow[] {
  const mapped: EditableRow[] = review.fields.map((f) => ({
    candidateId: f.candidateId,
    context: f.context,
    originalText: f.originalText,
    key: f.key,
    label: f.label,
    source: f.source,
  }));
  const extra: EditableRow[] = review.unassigned.map((u) => ({
    candidateId: u.id,
    context: u.context,
    originalText: u.currentText,
    key: "",
    label: u.context || "Unassigned area",
    source: "unassigned",
  }));
  return [...mapped, ...extra];
}

export function TemplateScannerCard({ initialReview, onConfirmed }: TemplateScannerCardProps) {
  const [review, setReview] = useState<TemplateReview | null>(initialReview);
  const [rows, setRows] = useState<EditableRow[]>(initialReview ? toEditableRows(initialReview) : []);
  const [customTexts, setCustomTexts] = useState<TemplateTextOverrides>(() =>
    resolveTemplateTexts(initialReview?.fields),
  );
  const [baselineJson, setBaselineJson] = useState<string>(() =>
    JSON.stringify({
      rows: initialReview ? toEditableRows(initialReview) : [],
      texts: resolveTemplateTexts(initialReview?.fields),
    }),
  );
  const [textsExpanded, setTextsExpanded] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);

  const hasChanges = JSON.stringify({ rows, texts: customTexts }) !== baselineJson;
  const officialCopy = review?.template.name === DEFAULT_TEMPLATE_NAME;
  const isBusy = scanning || saving;
  const confirmDisabled = isBusy || (review?.template.status === "confirmed" && !hasChanges);

  async function scanDefault(file?: File) {
    if (file && (!file.name.toLowerCase().endsWith(".docx") || file.size > MAX_TEMPLATE_BYTES)) {
      toast.error("Choose a Word .docx file under 3 MB.");
      return;
    }
    setScanning(true);
    try {
      const url = file ? `/api/scan-template?filename=${encodeURIComponent(file.name)}` : "/api/scan-template";
      const res = await fetch(url, {
        method: "POST",
        ...(file ? { headers: { "Content-Type": TEMPLATE_UPLOAD_TYPE }, body: file } : {}),
      });
      const json = (await res.json()) as { review?: TemplateReview; error?: string };
      if (!res.ok || !json.review) throw new Error(json.error ?? "Scan failed.");
      const nextRows = toEditableRows(json.review);
      const nextTexts = resolveTemplateTexts(json.review.fields);
      setReview(json.review);
      setRows(nextRows);
      setCustomTexts(nextTexts);
      setBaselineJson(JSON.stringify({ rows: nextRows, texts: nextTexts }));
      invalidateTemplateCache(json.review.template.id);
      toast.success("Your copy is ready. Review the fields before saving.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not scan template.");
    } finally {
      setScanning(false);
    }
  }

  async function handleConfirm() {
    if (!review || confirmDisabled) return;
    setSaving(true);
    try {
      const res = await fetch("/api/scan-template", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: review.template.id,
          assignments: rows.map((r) => ({
            candidateId: r.candidateId,
            key: r.key || null,
            label: r.label,
          })),
          customTexts: officialCopy ? customTexts : undefined,
        }),
      });
      const json = (await res.json()) as { review?: TemplateReview; error?: string };
      if (!res.ok || !json.review) throw new Error(json.error ?? "Could not save template changes.");
      const nextRows = toEditableRows(json.review);
      const nextTexts = resolveTemplateTexts(json.review.fields);
      setReview(json.review);
      setRows(nextRows);
      setCustomTexts(nextTexts);
      setBaselineJson(JSON.stringify({ rows: nextRows, texts: nextTexts }));
      invalidateTemplateCache(json.review.template.id);
      toast.success("Your template was saved. It’s ready to use in your reports.");
      onConfirmed?.(json.review);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not confirm template.");
    } finally {
      setSaving(false);
    }
  }

  function updateRow(idx: number, patch: Partial<EditableRow>) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function updateText(key: keyof TemplateTextOverrides, value: string) {
    setCustomTexts((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <div className="workspace-page template-journal">
      <PageHeading
        title="Your report template"
        description="Choose a Word layout and match its fields to your weekly entries."
        actions={<>
          <Button asChild variant="outline">
            <label className="relative cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand">
              <AppIcon name="template" className="size-4" /> Upload Word template
              <input type="file" accept=".docx" className="sr-only" disabled={isBusy} onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void scanDefault(file);
              }} />
            </label>
          </Button>
          <Button type="button" onClick={() => void scanDefault()} disabled={isBusy}>
            {scanning ? "Scanning template…" : "Create official copy"}
          </Button>
        </>}
      />
      {review && <p className="text-sm text-secondary-ink break-words">Active template · {review.template.name}</p>}

      {!review && (
        <section className="template-sample">
          <div>
            <h2 className="workspace-section-heading">What goes in your report</h2>
            <p className="mt-3 leading-relaxed text-secondary-ink">
              Choose the official layout or upload your own DOCX. Edits apply only to your copy.
            </p>
            <dl className="mt-6 divide-y divide-line text-sm">
              <div><dt>Report header</dt><dd>Name, office and dates</dd></div>
              <div><dt>Daily entries</dt><dd>Accomplishments and hours</dd></div>
              <div><dt>Signatures</dt><dd>Intern and supervisor</dd></div>
            </dl>
          </div>
          <div className="sample-paper" aria-hidden="true">
            <strong>Weekly accomplishment report</strong>
            <div className="sample-line" />
            <div className="sample-line" />
            {["Mon","Tue","Wed","Thu","Fri"].map(day => (
              <div className="sample-day" key={day}><span>{day}</span><i /></div>
            ))}
            <div className="sample-signatures"><span>Prepared by</span><span>Verified by</span></div>
          </div>
        </section>
      )}

      {review && review.warnings.length > 0 && (
        <div className="rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-xs text-warning space-y-1">
          {review.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </div>
      )}

      {review && (
        <div className="space-y-6">
          {officialCopy && (
          <section className="workspace-section">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-line">
              <button
                type="button"
                onClick={() => setTextsExpanded((v) => !v)}
                  aria-expanded={textsExpanded}
                  aria-controls="personal-template-texts"
                  className="flex min-w-0 items-center gap-2 text-left cursor-pointer"
              >
                <AppIcon name="edit" className="size-4.5" />
                <div>
                  <span className="block font-heading text-lg font-semibold text-foreground">Printed labels and text</span>
                  <p className="text-xs text-secondary-ink">
                    Update headers, school banner, column labels, signatory names, or footer text
                  </p>
                </div>
                {textsExpanded ? (
                  <ChevronUp className="size-4 text-secondary-ink" />
                ) : (
                  <ChevronDown className="size-4 text-secondary-ink" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setCustomTexts({ ...DEFAULT_TEMPLATE_TEXTS })}
                disabled={isBusy}
                className="report-link-button disabled:opacity-50"
              >
                <AppIcon name="refresh" className="size-4" />
                <span>Restore default text</span>
              </button>
            </div>

            {textsExpanded && (
              <div id="personal-template-texts" className="space-y-6 pt-4">
                {TEXT_GROUPS.map((group) => (
                  <div key={group.title} className="workspace-record space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">{group.title}</h3>
                      <p className="text-xs text-secondary-ink">{group.description}</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                      {group.fields.map((f) => (
                        <div key={f.key} className={f.multiline ? "sm:col-span-2 xl:col-span-3" : ""}>
                          <label htmlFor={`template-text-${f.key}`} className="block text-xs font-medium text-secondary-ink mb-1">
                            {f.label}
                          </label>
                          {f.multiline ? (
                            <textarea
                              id={`template-text-${f.key}`}
                              rows={2}
                              value={customTexts[f.key]}
                              onChange={(e) => updateText(f.key, e.target.value)}
                              className="ui-field min-h-11 text-base sm:text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus:border-brand"
                            />
                          ) : (
                            <input
                              id={`template-text-${f.key}`}
                              type="text"
                              value={customTexts[f.key]}
                              onChange={(e) => updateText(f.key, e.target.value)}
                              className="ui-field min-h-11 text-base sm:text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus:border-brand"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          )}
          {/* Dynamic Field Mappings Card */}
          <section className="workspace-section space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="workspace-section-heading">
                  Detected Dynamic Fields ({rows.filter((r) => r.key).length} mapped)
                </h2>
                <p className="text-xs text-secondary-ink">
                  Map each fillable Word cell while keeping borders and typography intact
                </p>
              </div>
              <span
                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                  review.template.status === "confirmed"
                    ? "border-positive-line bg-positive-soft text-positive"
                    : "border-warning-line bg-warning-soft text-warning"
                }`}
              >
                {review.template.status === "confirmed" ? "Confirmed" : "Pending one-time confirmation"}
              </span>
            </div>

            <div className="divide-y divide-line border-y border-line">
              {rows.map((row, idx) => (
                <div
                  key={row.candidateId}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 py-3"
                >
                  <div className="sm:col-span-4 min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{row.context || row.candidateId}</p>
                    <p className="text-xs text-secondary-ink truncate mt-0.5">
                      Current:{" "}
                      <span className="font-mono text-xs text-muted-ink">
                        {row.originalText ? row.originalText.replace(/\n/g, " / ") : "(blank cell)"}
                      </span>
                    </p>
                  </div>

                  <div className="sm:col-span-4">
                    <label htmlFor={`field-label-${row.candidateId}`} className="sr-only">
                      Field Label
                    </label>
                    <input
                      id={`field-label-${row.candidateId}`}
                      type="text"
                      value={row.label}
                      onChange={(e) => updateRow(idx, { label: e.target.value })}
                      placeholder="Display label"
                      className="ui-field min-h-11 text-base sm:text-sm text-foreground placeholder:text-muted-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus:border-brand"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label htmlFor={`field-key-${row.candidateId}`} className="sr-only">
                      Schema Key
                    </label>
                    <select
                      id={`field-key-${row.candidateId}`}
                      value={row.key}
                      onChange={(e) => {
                        const nextKey = e.target.value as ReportKey | "";
                        updateRow(idx, {
                          key: nextKey,
                          label: nextKey ? REPORT_FIELD_META[nextKey].label : row.label,
                        });
                      }}
                      className="ui-field min-h-11 text-base sm:text-sm font-mono text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus:border-brand cursor-pointer"
                    >
                      <option value="">-- Skip / Do not tag --</option>
                      {REPORT_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {`{${k}}`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleConfirm}
                disabled={confirmDisabled}
                className="ui-button rounded-ui bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-50 cursor-pointer"
              >
                {saving
                  ? "Saving…"
                  : review.template.status === "confirmed" && !hasChanges
                    ? "Saved"
                    : "Save your template"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
