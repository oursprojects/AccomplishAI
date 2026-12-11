import { DAYS, type Day } from "@/lib/report-schema";
import { enforcePastTenseLine } from "@/lib/report-task-format";

const dayNames: Record<string, Day> = {
  mon: "mon", monday: "mon", lunes: "mon",
  tue: "tue", tues: "tue", tuesday: "tue", martes: "tue",
  wed: "wed", wednesday: "wed", miyerkules: "wed",
  thu: "thu", thur: "thu", thurs: "thu", thursday: "thu", huwebes: "thu",
  fri: "fri", friday: "fri", biyernes: "fri",
};
const weekend = new Set(["sat", "saturday", "sun", "sunday", "sabado", "linggo"]);
const bulletPrefix = /^(?:[-*+•]\s+|\d+[.)]\s+)/u;
const heading = /^([\p{L}]+)\.?\s*(?::\s*(.*)|\s+[–—-]\s+(.*))?$/u;

export function sortNotesByDay(raw: string) {
  const days = Object.fromEntries(DAYS.map((day) => [day, [] as string[]])) as Record<Day, string[]>;
  const unassigned: string[] = [];
  let active: Day | undefined;

  for (const rawLine of raw.split(/\r\n?|\n/)) {
    const line = rawLine.trim().replace(bulletPrefix, "");
    if (!line) continue;
    const match = line.match(heading);
    const word = match?.[1]?.toLowerCase() ?? "";
    const day = Object.hasOwn(dayNames, word) ? dayNames[word] : undefined;
    if (day) {
      active = day;
      const inline = (match?.[2] ?? match?.[3] ?? "").trim().replace(bulletPrefix, "");
      if (inline) days[day].push(enforcePastTenseLine(inline));
    } else if (weekend.has(word)) {
      active = undefined;
      unassigned.push(line);
    } else if (active) {
      days[active].push(enforcePastTenseLine(line));
    } else {
      unassigned.push(line);
    }
  }
  return { days, unassigned };
}

export function appendDraftBullets(current: string, bullets: readonly string[]): string {
  const existing = current.trim();
  const normalized = (line: string) => line.trim().replace(bulletPrefix, "").replace(/[.!?]+$/, "").toLowerCase();
  const seen = new Set(existing.split(/\r?\n/).map(normalized));
  const added: string[] = [];
  for (const bullet of bullets) {
    const key = normalized(bullet);
    if (key && !seen.has(key)) {
      seen.add(key);
      added.push(bullet.trim());
    }
  }
  if (!added.length) return current;
  return [existing, ...added].filter(Boolean).join("\n");
}

export function buildDraftBullet(action: string, task: string, outcome: string): string {
  const description = task.trim().replace(/[.!?]+$/, "");
  if (!description) return "";
  const result = outcome.trim();
  return `${action} ${description}.${result ? ` ${result.charAt(0).toUpperCase()}${result.slice(1)}${/[.!?]$/.test(result) ? "" : "."}` : ""}`;
}
