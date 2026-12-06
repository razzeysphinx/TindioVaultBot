import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "tv-button inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-center text-sm font-semibold leading-snug transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-primary-hover)]",
        secondary: "border border-hairline bg-subtle text-ink hover:bg-[var(--accent-soft)]",
        outline: "border border-hairline bg-surface text-ink hover:bg-subtle",
        ghost: "text-ink-secondary hover:bg-subtle hover:text-ink",
        danger: "bg-[var(--danger-action)] text-[var(--danger-action-text)] hover:opacity-90"
      },
      size: {
        default: "min-h-[44px] px-4 py-2",
        sm: "min-h-[44px] px-3 py-1.5 text-xs lg:min-h-[38px]",
        lg: "min-h-[48px] px-6 py-2 text-base",
        icon: "h-11 w-11 p-0"
      }
    },
    defaultVariants: { variant: "default", size: "default" }
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  }
);
Button.displayName = "Button";
