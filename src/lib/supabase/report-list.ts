import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

export async function listSavedReports(supabase: SupabaseClient<Database>, userId: string) {
  const pageSize = 100;
  const rows: Pick<Database["public"]["Tables"]["reports"]["Row"],
    "id" | "title" | "raw_notes" | "structured_data" | "created_at" | "updated_at">[] = [];
  let after: string | undefined;
  for (;;) {
    const query = supabase.from("reports")
      .select("id, title, raw_notes, structured_data, created_at, updated_at")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .limit(pageSize);
    const { data, error } = await (after ? query.gt("id", after) : query);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) break;
    after = data.at(-1)?.id;
  }
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}
