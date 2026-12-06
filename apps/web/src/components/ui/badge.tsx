import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 font-sans text-xs font-semibold leading-tight tabular-nums",
  {
    variants: {
      variant: {
        neutral: "border-hairline bg-subtle text-ink-secondary",
        verified: "border-[var(--status-verified-border)] bg-verified-bg text-verified",
        stars: "border-[var(--status-stars-border)] bg-stars-bg text-stars",
        danger: "border-[var(--status-danger-border)] bg-danger-bg text-danger",
        accent: "border-[var(--accent-border)] bg-[var(--accent-soft)] text-accent"
      }
    },
    defaultVariants: { variant: "neutral" }
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
