import "server-only";
import { parseIsoDate } from "@/lib/internship-calendar";

export async function getPhilippinePublicHolidays(year: number): Promise<{ date: string; name: string }[]> {
  const response = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/PH`, {
    next: { revalidate: 86400 },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("The public holiday feed is unavailable.");
  const entries: unknown = await response.json();
  if (!Array.isArray(entries)) throw new Error("The public holiday feed returned an unexpected format.");
  return entries.flatMap((row) => {
    if (!row || row.countryCode !== "PH" || !row.global || !Array.isArray(row.types) || !row.types.includes("Public") ||
        typeof row.date !== "string" || !row.date.startsWith(`${year}-`) || !parseIsoDate(row.date) ||
        typeof row.name !== "string" || !row.name.trim()) return [];
    return [{ date: row.date, name: row.name.trim().slice(0, 80) }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}
