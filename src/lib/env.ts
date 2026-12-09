/** Typed, fail-fast access to environment variables. */
function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing environment variable: ${name}. See .env.example.`);
  return value;
}

// NEXT_PUBLIC_* must be referenced literally so Next.js can inline them in client bundles.
export const publicEnv = {
  get supabaseUrl() {
    return required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
  },
  get supabaseAnonKey() {
    return required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  },
};

export const TEMPLATE_BUCKET = "templates";
export function templatePaths(userId: string, templateId?: string) {
  const directory = templateId ? `${userId}/${templateId}` : userId;
  return {
    original: `${directory}/original.docx`,
    master: `${directory}/master.docx`,
  };
}

export function ownedTemplatePath(
  userId: string,
  templateId: string,
  file: "original" | "master",
  storedPath: string,
): string | null {
  const current = templatePaths(userId, templateId)[file];
  const legacy = templatePaths(userId)[file];
  return storedPath === current || storedPath === legacy ? storedPath : null;
}

export function ownedTemplateFiles(
  userId: string,
  rows: { id: string; original_path: string; storage_path: string }[],
): string[] {
  const paths = rows.flatMap((row) => [
    ownedTemplatePath(userId, row.id, "original", row.original_path),
    ownedTemplatePath(userId, row.id, "master", row.storage_path),
  ]);
  return [...new Set(paths.filter((path): path is string => path !== null))];
}
