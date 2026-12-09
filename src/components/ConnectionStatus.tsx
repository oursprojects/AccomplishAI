"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { WifiOff } from "lucide-react";

function subscribe(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

export function ConnectionStatus() {
  const online = useOnline();
  if (online) return null;

  return (
    <div role="status" className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-[#FDF1D4] px-4 py-2 text-center text-sm text-[#5B3D0F]">
      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
      <span>You’re offline. Reconnect to sign in, sync changes, or use AI.</span>
    </div>
  );
}

export function RequestProgress({ label, slowLabel }: { label: string; slowLabel: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 4500);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div role="status" className="space-y-2 rounded-xl border border-[#D7E1F7] bg-[#F4F7FD] px-3 py-2.5 text-sm text-[#263B67]">
      <p>{slow ? slowLabel : label}</p>
      <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-[#D7E1F7]">
        <div className="archival-progress-bar h-full w-1/3 rounded-full bg-[#1D4ED8]" />
      </div>
    </div>
  );
}
