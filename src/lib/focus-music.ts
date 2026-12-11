export const FOCUS_ALBUM = {
  id: "The_Open_Goldberg_Variations-11823",
  title: "The Open Goldberg Variations",
  artist: "Kimiko Ishizaka",
  source: "https://archive.org/details/The_Open_Goldberg_Variations-11823",
  license: "https://creativecommons.org/publicdomain/zero/1.0/",
};

export interface FocusTrack { title: string; url: string; number: number }

export function readFocusTracks(payload: unknown): FocusTrack[] {
  if (!payload || typeof payload !== "object") return [];
  const { metadata, files } = payload as { metadata?: Record<string, unknown>; files?: unknown[] };
  if (metadata?.identifier !== FOCUS_ALBUM.id || metadata?.creator !== FOCUS_ALBUM.artist || !Array.isArray(files) ||
      typeof metadata?.licenseurl !== "string" || metadata.licenseurl.replace(/^http:/, "https:").replace(/\/$/, "") !== FOCUS_ALBUM.license.replace(/\/$/, "")) return [];
  const tracks = new Map<number, FocusTrack>();
  for (const entry of files) {
    if (!entry || typeof entry !== "object") continue;
    const { name, title, track, private: restricted } = entry as Record<string, unknown>;
    if (restricted || typeof name !== "string" || !/^[\w.-]+\.mp3$/i.test(name) || typeof title !== "string" || !title.trim() ||
      typeof track !== "string" || !/^\d{1,2}$/.test(track)) continue;
    const number = Number(track);
    if (number < 1 || number > 32 || tracks.has(number)) continue;
    tracks.set(number, { title: title.trim().slice(0, 120), url: `https://archive.org/download/${FOCUS_ALBUM.id}/${encodeURIComponent(name)}`, number });
  }
  return [...tracks.values()].sort((a, b) => a.number - b.number);
}
