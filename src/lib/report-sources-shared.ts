import { z } from "zod";

export const PH_INDICATORS = {
  "IT.NET.USER.ZS": "Internet use (% of population)",
  "SL.UEM.TOTL.ZS": "Unemployment (% of labor force)",
  "EG.ELC.ACCS.ZS": "Electricity access (% of population)",
  "SP.URB.TOTL.IN.ZS": "Urban population (% of population)",
} as const;

const INDICATOR_CODES = Object.keys(PH_INDICATORS) as Array<keyof typeof PH_INDICATORS>;
export const reportSourceFields = {
  city: z.string().trim().min(2, "Enter a Philippine city or municipality.").max(80),
  from: z.iso.date("Choose a valid report start date."),
  to: z.iso.date("Choose a valid report end date."),
  query: z.string().trim().min(3, "Enter at least three characters.").max(160),
  githubUrl: z.string().trim().min(1, "Paste a public GitHub link.").max(350),
  indicator: z.enum(INDICATOR_CODES),
  year: z.number().int().min(1960).max(2100).optional(),
};

export const reportSourceRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("weather"), city: reportSourceFields.city, from: reportSourceFields.from, to: reportSourceFields.to }),
  z.object({ kind: z.literal("research"), query: reportSourceFields.query }),
  z.object({ kind: z.literal("statistics"), indicator: reportSourceFields.indicator, year: reportSourceFields.year }),
  z.object({ kind: z.literal("github"), githubUrl: reportSourceFields.githubUrl, from: reportSourceFields.from.optional(), to: reportSourceFields.to.optional() }),
  z.object({ kind: z.literal("earthquakes"), city: reportSourceFields.city, from: reportSourceFields.from, to: reportSourceFields.to }),
]);

export type ReportSourceRequest = z.infer<typeof reportSourceRequestSchema>;

export interface ReportSourceItem {
  id: string;
  title: string;
  details: string;
  source: string;
  href: string;
  note: string;
}

export interface ReportSourceReply {
  items: ReportSourceItem[];
  notice?: string;
}
