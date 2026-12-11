import { connection } from "next/server";
import { FOCUS_ALBUM, readFocusTracks } from "@/lib/focus-music";

export async function GET() {
  await connection();
  try {
    const response = await fetch(`https://archive.org/metadata/${FOCUS_ALBUM.id}`, {
      signal: AbortSignal.timeout(6500), next: { revalidate: 86_400 },
    });
    if (response.ok) {
      const tracks = readFocusTracks(await response.json());
      if (tracks.length) return Response.json({ tracks });
    }
  } catch {
    // The player offers a retry and an independent link to the album.
  }
  return Response.json({ error: "The Internet Archive playlist couldn’t load. Try again in a moment." }, { status: 503 });
}
