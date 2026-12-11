import { jsonError, parseJsonBody } from "@/lib/api-utils";
import { lookupReportSource, ReportSourceError } from "@/lib/report-sources";
import { reportSourceRequestSchema } from "@/lib/report-sources-shared";
import { getUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const { user } = await getUser();
  if (!user) return jsonError(401, "Sign in again to use report sources. Your draft is still in the editor.");
  const body = await parseJsonBody(request, reportSourceRequestSchema, "Check the source you want to look up.");
  if (body.response) return body.response;

  try {
    return Response.json(await lookupReportSource(body.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ReportSourceError) return jsonError(error.status, error.message);
    return jsonError(503, "This source is unavailable right now. Try again in a moment.");
  }
}
