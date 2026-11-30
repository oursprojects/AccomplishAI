import * as React from "react";
import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      className={cn(
        "flex w-full rounded-lg border border-[#D9D2C5] bg-[#F7F4EE] px-3 py-2 text-base sm:text-sm text-[#1F1B16] placeholder:text-[#7B7266] outline-none transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-[#1D4ED8] focus:bg-white focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/20 disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      ref={ref}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";

export { Textarea };
