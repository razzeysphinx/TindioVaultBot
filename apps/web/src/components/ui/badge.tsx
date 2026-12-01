import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider tabular-nums",
  {
    variants: {
      variant: {
        neutral: "border-hairline bg-subtle text-ink-secondary",
        verified: "border-emerald-200 bg-verified-bg text-verified",
        stars: "border-amber-200 bg-stars-bg text-stars",
        danger: "border-rose-200 bg-danger-bg text-danger",
        accent: "border-teal-200 bg-teal-50 text-accent"
      }
    },
    defaultVariants: {
      variant: "neutral"
    }
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
