import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[color,background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 disabled:pointer-events-none disabled:opacity-50 cursor-pointer shrink-0",
  {
    variants: {
      variant: {
        default: "bg-[#1F1B16] text-[#F7F4EE] hover:bg-[#352F27]",
        accent: "bg-[#1D4ED8] text-white hover:bg-[#1E40AF]",
        outline: "border border-[#D9D2C5] bg-white text-[#1F1B16] hover:bg-[#F3EFE7]",
        secondary: "border border-[#E6DFD3] bg-[#EFE9DF] text-[#1F1B16] hover:bg-[#E7E0D3]",
        ghost: "text-[#5E554A] hover:bg-[#EFE9DF]/70 hover:text-[#1F1B16]",
        destructive: "border border-red-200 bg-white text-[#DC2626] hover:bg-red-50",
      },
      size: {
        default: "h-9 px-4 text-xs sm:text-sm",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-11 rounded-lg px-5 text-sm",
        icon: "size-8 rounded-lg p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
