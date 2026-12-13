import { getReportWeekMondayIso, parseHoursNumber } from "@/lib/internship-calendar";

export function requestedAccomplishmentChart(text: string) {
  const chart = /\b(?:(?:chart|graph|plot)s?|visuali[sz]e)\b/i.test(text);
  if (/\b(update|edit|change|clear|delete|set|save|add|fill|replace|remove|correct|create a report)\b/i.test(text)) return null;
  if (!chart || /\b(?:all interns|team|workspace|company-wide|everyone|compare interns|this week|last week|today|daily|per day)\b/i.test(text)) return null;
  if (/\b(hours?|ojt time)\b/i.test(text) && /\b(my|internship|ojt|logged|weekly|reports?)\b/i.test(text)) {
    if (/\b(pie|donut|doughnut)\b/i.test(text)) return /\bpie\b/i.test(text) ? "pie" as const : "donut" as const;
    return /\b(line|trend)\b/i.test(text) ? "line" as const : "bar" as const;
  }
  return null;
}

type ReportForChart = { title: string | null; structured_data: unknown; created_at: string };

type HoursStyle = "line" | "bar" | "pie" | "donut";

export function accomplishmentHoursChart(reports: readonly ReportForChart[], type: HoursStyle = "bar", cumulative = false) {
  const data = reports.flatMap((report) => {
    if (!report.structured_data || typeof report.structured_data !== "object" || Array.isArray(report.structured_data)) return [];
    const fields = report.structured_data as Record<string, unknown>;
    const value = parseHoursNumber(typeof fields.hours_this_week === "number" ? String(fields.hours_this_week)
      : typeof fields.hours_this_week === "string" ? fields.hours_this_week : undefined);
    if (value === null || value < 0) return [];
    const dateFrom = typeof fields.date_from === "string" ? fields.date_from : "";
    const dateTo = typeof fields.date_to === "string" ? fields.date_to : "";
    const date = getReportWeekMondayIso(dateFrom, dateTo) ?? report.created_at.slice(0, 10);
    const label = report.title?.trim() || date;
    return [{ date, label: label.slice(0, 48), value }];
  }).sort((a, b) => a.date.localeCompare(b.date)).map(({ label, value }) => ({ label, value }));
  if (!data.length) return null;
  const recent = data.slice(-24);
  if (cumulative) {
    let running = 0;
    const totals = data.map(row => Number((running += row.value).toFixed(2))).slice(-24);
    return {
      type: type === "bar" ? "bar" : "line", title: "Weekly and cumulative internship hours", unit: "hrs",
      labels: recent.map(row => row.label), series: [
        { name: "Weekly", values: recent.map(row => row.value) },
        { name: "Cumulative", values: totals },
      ],
    };
  }
  return { type, title: "Weekly internship hours", unit: "hrs", data: recent };
}

export function hoursChartReply(reports: readonly ReportForChart[], type: HoursStyle, prompt = ""): string {
  const chart = accomplishmentHoursChart(reports, type, /\b(cumulative|running total)\b/i.test(prompt));
  return chart
    ? `Here are the hours logged in your recent saved reports.\n\n\`\`\`chart\n${JSON.stringify(chart)}\n\`\`\``
    : "There are no saved weekly hours to chart yet. Add hours to a report and try again.";
}
