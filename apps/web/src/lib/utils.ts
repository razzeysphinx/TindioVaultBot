import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatXtr(amount: number): string {
  return `${amount.toLocaleString("en-US")} XTR`;
}

export function formatUsd(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  return `$${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}
