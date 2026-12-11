import { getPhilippinePublicHolidays } from "@/lib/public-holidays";

export async function GET(request: Request) {
  const year = Number(new URL(request.url).searchParams.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return Response.json({ error: "Choose a year between 2000 and 2100." }, { status: 400 });
  }
  try {
    const holidays = await getPhilippinePublicHolidays(year);
    return Response.json({ holidays }, { headers: { "Cache-Control": "public, max-age=3600" } });
  } catch {
    return Response.json({ error: "Public holidays are unavailable right now. You can still add dates manually." }, { status: 503 });
  }
}
