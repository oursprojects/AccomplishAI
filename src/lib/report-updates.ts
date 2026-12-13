import { REPORT_KEYS, type ReportData } from "./report-schema";

export interface SavedReportUpdate {
  id: string;
  structuredData: ReportData;
  updatedAt: string;
}

export function mergeSavedFields(saved: ReportData, draft: ReportData, incoming: ReportData) {
  const data = { ...incoming };
  let conflict = false;
  for (const key of REPORT_KEYS) {
    if (draft[key] === saved[key]) continue;
    if (incoming[key] !== saved[key] && incoming[key] !== draft[key]) conflict = true;
    data[key] = draft[key];
  }
  return { data, conflict };
}

export function applySavedReport<T extends { id: string; updated_at: string; structured_data: Partial<ReportData> }>(
  reports: T[], update: SavedReportUpdate,
): T[] {
  return reports.map((report) => report.id === update.id && report.updated_at < update.updatedAt
    ? { ...report, structured_data: update.structuredData, updated_at: update.updatedAt } : report);
}

export function listenForReports(onSaved: (update: SavedReportUpdate) => void) {
  function handle(event: Event) {
    const update = (event as CustomEvent<SavedReportUpdate>).detail;
    if (update?.id && update.structuredData && update.updatedAt) onSaved(update);
  }
  window.addEventListener("accomplish:report-updated", handle);
  return () => window.removeEventListener("accomplish:report-updated", handle);
}
