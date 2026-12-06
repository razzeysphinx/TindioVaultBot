"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/* undefined = ordinary body portal (admin); null = scoped host not mounted yet. */
const PortalScopeContext = React.createContext<HTMLElement | null | undefined>(undefined);

export function DialogPortalScope({ container, children }: { container: HTMLElement | null; children: React.ReactNode }) {
  return <PortalScopeContext.Provider value={container}>{children}</PortalScopeContext.Provider>;
}

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  title: string;
  description?: string;
};

export function DialogContent({ className, children, title, description, ...props }: DialogContentProps) {
  const container = React.useContext(PortalScopeContext);
  if (container === null) return null;
  return (
    <DialogPrimitive.Portal container={container}>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)]" />
      <DialogPrimitive.Content
        className={cn("tv-dialog fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--tv-radius)] border border-hairline bg-surface p-4 text-ink shadow-xl sm:p-6", className)}
        {...(description ? {} : { "aria-describedby": undefined })}
        {...props}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <DialogPrimitive.Title className="break-words text-lg font-semibold leading-snug text-ink">{title}</DialogPrimitive.Title>
            {description && <DialogPrimitive.Description className="mt-1 text-sm text-ink-secondary">{description}</DialogPrimitive.Description>}
          </div>
          <DialogPrimitive.Close aria-label="Close modal" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-hairline text-ink-secondary hover:bg-subtle hover:text-ink">
            <X aria-hidden="true" className="h-4 w-4" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
