import Image from "next/image";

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
      role="status"
      aria-live="polite"
      className="relative min-h-dvh flex flex-col items-center justify-center bg-[#F7F4EE] px-4 text-[#1F1B16]"
    >
      {/* Top hairline progress bar */}
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-[#E6DFD3]">
        <div className="archival-progress-bar h-full w-1/3 rounded-full bg-[#1D4ED8]" />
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

        <div className="space-y-1">
          <p className="text-sm font-medium text-[#1F1B16]">{label}</p>
          <p className="font-mono text-xs text-[#7B7266]">Accomplish AI</p>
        </div>

        <div className="h-1 w-32 overflow-hidden rounded-full bg-[#E6DFD3]">
          <div className="archival-progress-bar h-full w-1/2 rounded-full bg-[#1F1B16]" />
        </div>
      </div>
    </div>
  );
}
