import type { SVGProps } from "react";
import { createAppIcon } from "@/components/icons/UiIcons";

export const ToolsIcon = createAppIcon("Workspace tools", [
  ["path", { d: "M4 8h16l1 4v7H3v-7l1-4Zm5 0V5h6v3M3 12h18M8 11v3m8-3v3", key: "kit" }],
]);

export const SummitIcon = createAppIcon("Internship goal", [
  ["path", { d: "M3 20 9 10l3 5 4-7 6 12H3Zm13-12V2l5 2-5 2", key: "summit" }],
]);
export const PaceIcon = createAppIcon("Compare schedules", [
  ["path", { d: "M4 6h9m4 0h3M4 12h3m4 0h9M4 18h7m4 0h5M15 4v4m-6 2v4m4 2v4", key: "pace" }],
]);
export const WorklistIcon = createAppIcon("Work checklist", [
  ["path", { d: "m3 6 2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M4 20h2m6 0h9", key: "list" }],
]);

export const DraftAssistantIcon = createAppIcon("Draft assistant", [
  ["path", { d: "M5 19.5 6 16a7.8 7.8 0 1 1 3.5 2.5L5 19.5Z", key: "balloon" }],
  ["path", { d: "m9.5 14 .5-2.6 4.5-4 1.5 1.6-4 4.6-2.5.4Zm4-5.6 1.6 1.6", key: "nib" }],
]);

export const InternshipHoursIcon = createAppIcon("Logged hours", [
  ["path", { d: "M5 7a8 8 0 1 1-1 6m0-7v4h4M12 8v4l2.5 1.5", key: "time" }],
]);

export const InternProfileIcon = createAppIcon("Intern profile", [
  ["path", { d: "M8 6V4h8v2M7 6h10a2 2 0 0 1 2 2v12H5V8a2 2 0 0 1 2-2Z", key: "badge" }],
  ["circle", { cx: 12, cy: 11, r: 2, key: "head" }],
  ["path", { d: "M8.5 17a3.8 3.8 0 0 1 7 0", key: "person" }],
]);

export const ReportArchiveIcon = createAppIcon("Report archive", [
  ["path", { d: "M4 10h16v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8Zm0 0 2-5h12l2 5M10 14h4", key: "archive" }],
]);

export const WorkSummaryIcon = createAppIcon("Work summary", [
  ["path", { d: "M4 19h16M6 15v-3m4 3V8m4 7v-4m4 4V5M5 8l4-4 4 3 4-4", key: "hours" }],
]);

export const WeeklyLedgerIcon = createAppIcon("Weekly ledger", [
  ["path", { d: "M7 3h10l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z", key: "paper" }],
  ["path", { d: "M16 3v4h4M8.5 9v8M11.5 11h5M11.5 14h5M11.5 17h3", key: "ledger" }],
]);

export const TemplateFieldsIcon = createAppIcon("Template fields", [
  ["path", { d: "M8 3h9l3 3v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM16 3v4h4M3 8v12a2 2 0 0 0 2 2h11", key: "pages" }],
  ["path", { d: "M10 10h6M10 13h6M10 16h3", key: "fields" }],
]);

export const WorkdayIcon = createAppIcon("Workday calendar", [
  ["rect", { x: 3, y: 5, width: 18, height: 16, rx: 2, key: "calendar" }],
  ["path", { d: "M7 3v4m10-4v4M3 10h18m-13 5.5 2.5 2.5 5-5", key: "date-check" }],
]);

export const WordReportIcon = createAppIcon("Editable Word report", [
  ["path", { d: "M7 3h9l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm9 0v5h4M8 11l1.25 6L12 13l2.75 4L16 11", key: "word" }],
]);

export const PdfReportIcon = createAppIcon("Printable PDF report", [
  ["path", { d: "M7 3h9l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm9 0v5h4M9 12h7m-7 3h4m-4 3h7", key: "pdf" }],
  ["path", { d: "M5 16H3", key: "print" }],
]);

/** Document + fountain pen nib icon matching Accomplish AI's brand mark. */
export function ReportPenIcon({ className = "h-4 w-4", ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" />
      <path d="M14 2v5h5" />
      <path d="M12 10.5l-2.6 4.1 1.4 3.4h2.4l1.4-3.4-2.6-4.1z" />
      <path d="M12 10.5V14" />
    </svg>
  );
}

/** Accomplishment clipboard + checkmark icon for completed weekly report actions. */
export function AccomplishCheckIcon({ className = "h-4 w-4", ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <path d="M9 7h6" />
      <path d="m8.8 13.5 2.1 2.1 4.4-4.6" />
    </svg>
  );
}
