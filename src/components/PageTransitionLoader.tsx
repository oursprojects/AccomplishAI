import Image from "next/image";
import { RequestProgress } from "@/components/ConnectionStatus";

interface PageTransitionLoaderProps {
  label?: string;
}

/**
 * Editorial route-transition loader matching the Warm Archival Paper palette,
 * replacing heavy page-wide gray skeleton grids during navigation.
 */
export function PageTransitionLoader({ label = "Loading workspace…" }: PageTransitionLoaderProps) {
  return (
    <div
      className="relative min-h-dvh flex flex-col items-center justify-center bg-canvas px-4 text-foreground"
    >
      {/* Top hairline progress bar */}
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-line">
        <div className="archival-progress-bar h-full w-1/3 rounded-full bg-brand" />
      </div>

      <div className="flex flex-col items-center gap-4 text-center">
        <Image
          src="/logo.png"
          alt="Accomplish AI"
          width={48}
          height={48}
          className="size-12 object-contain"
          priority
        />

        <RequestProgress label={label} slowLabel="Still waiting for the workspace. You can leave this page and try again." />
      </div>
    </div>
  );
}
