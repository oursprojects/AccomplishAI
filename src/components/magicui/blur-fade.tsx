import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BlurFadeProps {
  children: ReactNode;
  className?: string;
  delay?: number;
  duration?: number;
  yOffset?: number;
}

/**
 * Pure-CSS entrance animation that runs smoothly on first paint without
 * baking `opacity: 0` inline into SSR HTML or blocking on JS hydration.
 */
export function BlurFade({
  children,
  className,
  delay = 0,
  duration = 0.32,
  yOffset = 8,
}: BlurFadeProps) {
  const style = {
    "--blur-fade-delay": `${Math.round(delay * 1000)}ms`,
    "--blur-fade-duration": `${Math.round(duration * 1000)}ms`,
    "--blur-fade-y": `${yOffset}px`,
  } as CSSProperties;

  return (
    <div style={style} className={cn("blur-fade-enter", className)}>
      {children}
    </div>
  );
}
