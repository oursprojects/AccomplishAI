import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums",
  {
    variants: {
      variant: {
        default: "border-line bg-inset text-secondary-ink",
        accent: "border-brand-line bg-brand-soft text-brand-strong",
        success: "border-positive-line bg-positive-soft text-positive",
        warning: "border-warning-line bg-warning-soft text-warning",
        destructive: "border-danger-line bg-danger-soft text-danger",
        outline: "border-control bg-white text-secondary-ink",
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
