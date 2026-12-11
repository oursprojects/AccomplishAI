"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AudioLines, ChevronLeft, ChevronRight, PlayCircle, X } from "@/components/icons/UiIcons";
import { Button } from "@/components/ui/button";
import { FOCUS_ALBUM, type FocusTrack } from "@/lib/focus-music";
import { useOnline } from "./ConnectionStatus";

type MusicPanel = { open: boolean; playing: boolean; id: string; toggle: (button: HTMLButtonElement) => void; stop: () => void };
const MusicContext = createContext<MusicPanel | null>(null);

export function useFocusMusic() { return useContext(MusicContext); }

export function FocusMusicButton({ compact = false }: { compact?: boolean }) {
  const player = useFocusMusic();
  if (!player) return null;
  return (
    <Button type="button" variant={player.playing ? "secondary" : "outline"} size={compact ? "icon" : "sm"}
      className={compact ? "size-11" : undefined} title="Focus music"
      aria-label="Focus music" aria-expanded={player.open} aria-controls={player.id} onClick={(event) => player.toggle(event.currentTarget)}>
      <AudioLines className="size-4" />{!compact && <span>Focus music</span>}
    </Button>
  );
}

export function FocusMusicProvider({ children }: { children: ReactNode }) {
  const id = useId();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [tracks, setTracks] = useState<FocusTrack[]>([]);
  const [selected, setSelected] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const [playError, setPlayError] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  async function load() {
    if (!online || state === "loading") return;
    setState("loading");
    try {
      const response = await fetch("/api/focus-music", { signal: AbortSignal.timeout(9500) });
      const payload = await response.json() as { tracks?: FocusTrack[] };
      if (!response.ok || !payload.tracks?.length) throw new Error("Playlist unavailable");
      setTracks(payload.tracks);
      setState("ready");
    } catch {
      setState("error");
    }
  }

  function close() {
    setOpen(false);
    if (triggerRef.current?.isConnected) triggerRef.current.focus();
  }

  function toggle(button: HTMLButtonElement) {
    if (open) { close(); return; }
    triggerRef.current = button;
    setOpen(true);
    if (state === "idle") void load();
  }

  function stop() {
    audioRef.current?.pause();
    setOpen(false);
  }

  function play(index: number) {
    const track = tracks[index];
    const audio = audioRef.current;
    if (!track || !audio) return;
    setPlayError("");
    setSelected(index);
    setActive(index);
    // Set the source and play in the same gesture, including on mobile browsers.
    if (audio.src !== track.url || audio.error) audio.src = track.url;
    void audio.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setPlayError("This track couldn’t play. Try again or choose another track.");
    });
  }

  return (
    <MusicContext.Provider value={{ open, playing, id, toggle, stop }}>
      {children}
      <section id={id} hidden={!open} aria-label="Focus music" onKeyDown={(event) => { if (event.key === "Escape") close(); }}
        className="fixed inset-x-3 bottom-[max(.75rem,env(safe-area-inset-bottom))] z-[45] max-h-[85dvh] max-w-[26rem] overflow-y-auto rounded-ui border border-line bg-surface p-4 shadow-lg sm:left-auto sm:right-5 sm:w-[26rem]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold"><AudioLines className="size-4 text-brand" /> Focus music</h2>
            <p className="mt-0.5 text-sm text-secondary-ink">{FOCUS_ALBUM.title} · {FOCUS_ALBUM.artist}</p>
          </div>
          <Button ref={closeRef} type="button" size="icon" variant="ghost" aria-label="Hide music player" onClick={close}><X className="size-4" /></Button>
        </div>
        {state === "loading" && <p className="mt-3 text-sm text-secondary-ink" role="status">Loading the piano playlist…</p>}
        {!online && <p className="mt-3 text-sm text-warning" role="status">Reconnect to stream music.</p>}
        {online && (state === "error" || state === "idle") && <div className="mt-3 flex flex-wrap items-center gap-2">
          {state === "error" && <p className="text-sm text-danger" role="alert">The playlist couldn’t load.</p>}
          <Button type="button" size="sm" onClick={() => void load()}>{state === "error" ? "Retry" : "Load playlist"}</Button>
        </div>}
        {state === "ready" && <div className="mt-3 space-y-2 border-t border-line pt-3">
          <label htmlFor={`${id}-track`} className="text-sm font-medium">Track</label>
          <div className="flex flex-wrap items-center gap-2">
            <select id={`${id}-track`} className="ui-field min-w-0 flex-[1_1_12rem]" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
              {tracks.map((track, index) => <option key={track.number} value={index}>{track.title}</option>)}
            </select>
            <Button type="button" size="sm" className="min-h-10" disabled={!online} onClick={() => play(selected)}><PlayCircle className="size-4" /> Play track</Button>
          </div>
          {active !== null && <div className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 break-words text-secondary-ink"><strong className="font-semibold text-foreground">{playing ? "Playing" : "Selected"}</strong> · {tracks[active]?.title}</span>
            <span className="flex shrink-0 gap-1">
              <Button type="button" size="icon" variant="ghost" aria-label="Previous track" disabled={!online || active < 1} onClick={() => play(active - 1)}><ChevronLeft className="size-4" /></Button>
              <Button type="button" size="icon" variant="ghost" aria-label="Next track" disabled={!online || active >= tracks.length - 1} onClick={() => play(active + 1)}><ChevronRight className="size-4" /></Button>
            </span>
          </div>}
        </div>}
        {/* Keep the same media element mounted while the panel is hidden and routes change. */}
        <audio ref={audioRef} controls preload="none" aria-label="Piano track playback" className={active === null ? "hidden" : "mt-2 block w-full"}
          onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => {
            setPlaying(false);
            if (active !== null && active + 1 < tracks.length) play(active + 1);
          }} onError={() => { setPlaying(false); setPlayError("This track is unavailable. Try another track or open the album."); }} />
        {playError && <p role="alert" className="mt-2 text-sm text-danger">{playError}</p>}
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-2 text-xs">
          <a className="report-text-link py-1" href={FOCUS_ALBUM.source} target="_blank" rel="noreferrer">Internet Archive album</a>
          <a className="report-text-link py-1" href={FOCUS_ALBUM.license} target="_blank" rel="noreferrer">CC0 · Public domain</a>
        </div>
      </section>
    </MusicContext.Provider>
  );
}
