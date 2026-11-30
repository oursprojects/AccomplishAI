import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
  {
    variants: {
      variant: {
        default: "border-[#E6DFD3] bg-[#F3EFE7] text-[#5E554A]",
        accent: "border-[#C7D7FE] bg-[#EEF4FF] text-[#1E40AF]",
        success: "border-[#BCE3CA] bg-[#EEF8F2] text-[#14532D]",
        warning: "border-[#EAD39C] bg-[#FDF7E8] text-[#6B4E16]",
        destructive: "border-red-200 bg-red-50 text-[#DC2626]",
        outline: "border-[#D9D2C5] bg-white text-[#5E554A]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
