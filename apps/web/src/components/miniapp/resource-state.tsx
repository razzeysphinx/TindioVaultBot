"use client";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ResourceStatus } from "./use-miniapp-data";

export function ResourceState({ status, name, onRetry }: {
  status: ResourceStatus; name: string; onRetry: () => void;
}) {
  if (status === "ready") return null;
  if (status === "error") return (
    <div role="alert" className="space-y-3 rounded-lg border border-hairline bg-surface p-4">
      <p className="flex items-center gap-2 text-sm text-danger"><AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" /> Unable to load {name}.</p>
      <Button variant="outline" onClick={onRetry}><RefreshCw aria-hidden="true" className="h-4 w-4" /> Retry {name}</Button>
    </div>
  );
  return (
    <div role="status" aria-label={`Loading ${name}`} className="space-y-3">
      <span className="sr-only">Loading {name}</span>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
