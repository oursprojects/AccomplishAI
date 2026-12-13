import "server-only";
import Browserbase from "@browserbasehq/sdk";
import { z } from "zod";
import { readCloud } from "./ilearn-cloud";

export type BrowserConfig = { apiKey: string; projectId: string };
export const sessionSeconds = 180;
export const budgetMinutes = 55;

export function serverConfig(): BrowserConfig | undefined {
  const apiKey = process.env.BROWSERBASE_API_KEY?.trim();
  const projectId = process.env.BROWSERBASE_PROJECT_ID?.trim();
  if (!apiKey || !projectId || process.env.ILEARN_BROWSER_FREE_PROJECT !== "true") return;
  return { apiKey, projectId };
}

export async function browserConfig(uid: string) {
  return serverConfig() ?? (await readCloud(uid, "ilearnBrowserProject"));
}

export function browserClient(apiKey: string) {
  return new Browserbase({
    apiKey,
    baseURL: "https://api.browserbase.com",
    maxRetries: 0,
    timeout: 10000,
  });
}

export function hasBudget(used: number) {
  return Number.isFinite(used) && used >= 0 && used + sessionSeconds / 60 <= budgetMinutes;
}

export const setupSchema = z
  .object({
    action: z.literal("connect"),
    apiKey: z
      .string()
      .trim()
      .min(16)
      .max(256)
      .regex(/^[A-Za-z0-9._-]+$/),
    projectId: z.union([z.string().uuid(), z.literal("")]),
    freeProject: z.literal(true),
  })
  .strict();

export class SetupError extends Error {}

export async function validateProject(input: z.infer<typeof setupSchema>, signal: AbortSignal) {
  const bb = browserClient(input.apiKey);
  // No sessions are created during validation. Require an explicit choice if
  // the key belongs to more than one project.
  let id = input.projectId;
  if (!id) {
    const projects = await bb.projects.list({ signal });
    if (projects.length !== 1)
      throw new SetupError("Enter the Project ID from the dedicated Free project in Browserbase settings.");
    id = z.string().uuid().parse(projects[0].id);
  }
  const { browserMinutes } = await bb.projects.usage(id, { signal });
  if (!hasBudget(browserMinutes))
    throw new SetupError("There aren’t enough verified minutes left in this project. Check usage in Browserbase.");
  return { config: { projectId: id, apiKey: input.apiKey }, minutes: browserMinutes };
}
