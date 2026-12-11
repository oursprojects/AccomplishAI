import { z } from "zod";
import { jsonError } from "@/lib/api-utils";
import { getUser } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError(401, "Sign in to verify a report.");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(400, "Invalid report ID.");
  const { data, error } = await supabase.rpc("verify_report_integrity", { p_report_id: id, p_user_id: user.id });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return jsonError(503, "Report integrity tracking has not been enabled yet.");
    return jsonError(500, "Could not verify this report. Try again.");
  }
  if (!data) return jsonError(404, "Report not found.");
  return Response.json(data);
}
