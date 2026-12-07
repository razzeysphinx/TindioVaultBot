"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";

type Revision = { id: string; version: string; text: string; publishedAt?: string | null; publicationReason?: string | null };
type ResponseData = { current?: Revision; history?: Revision[]; error?: { message?: string } };

export function TermsPublication({ onPublished }: { onPublished: () => void }) {
  const [current, setCurrent] = React.useState<Revision | null>(null);
  const [history, setHistory] = React.useState<Revision[]>([]);
  const [draft, setDraft] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [confirmed, setConfirmed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const lock = React.useRef(false);

  async function refresh() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/terms", { cache: "no-store" });
      const json = (await res.json()) as ResponseData;
      if (!res.ok || !json.current || !Array.isArray(json.history)) {
        throw new Error(json.error?.message ?? "Could not load revisions");
      }
      setCurrent(json.current);
      setHistory(json.history);
      setDraft(json.current.text);
      setReason("");
      setConfirmed(false);
    } catch (err) {
      setCurrent(null);
      setMessage(err instanceof Error ? err.message : "Unable to load revisions");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current || !current || !confirmed || draft.trim().length < 10 || draft.trim() === current.text || reason.trim().length < 10) {
      return;
    }
    if (!window.confirm("Publish this exact revision? Customers must review and accept it again for new purchases.")) {
      return;
    }
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/terms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevisionId: current.id, text: draft, reason, confirmed: true })
      });
      const json = (await res.json()) as ResponseData;
      if (!res.ok || !json.current) throw new Error(json.error?.message ?? "Publication outcome not confirmed");
      setCurrent(null);
      setConfirmed(false);
      setMessage(`Published ${json.current.version}. Load revisions to verify the archive.`);
      onPublished();
    } catch (err) {
      setCurrent(null);
      setConfirmed(false);
      setMessage(`${err instanceof Error ? err.message : "Publication uncertain"}. Load revisions before another attempt.`);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-label="Versioned terms publication" className="min-w-0 space-y-3 rounded-lg border border-hairline bg-surface p-4">
      <h2 className="font-semibold">Versioned Terms &amp; Conditions</h2>
      <p className="text-sm text-ink-secondary">
        Publish owner-approved text as a new immutable version. Existing paid orders and approved payment claims keep their historical records.
      </p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void refresh()}>
        Load terms revisions
      </Button>
      {message && (
        <p role="status" className="text-sm [overflow-wrap:anywhere]">
          {message}
        </p>
      )}
      {current && (
        <form onSubmit={(e) => void publish(e)} className="space-y-3">
          <p className="text-xs [overflow-wrap:anywhere]">Current version: {current.version}</p>
          <label className="block space-y-1 text-sm">
            New terms text
            <Textarea
              value={draft}
              maxLength={5000}
              disabled={busy}
              onChange={(e) => {
                setDraft(e.target.value);
                setConfirmed(false);
              }}
            />
          </label>
          <label className="block space-y-1 text-sm">
            Publication reason
            <Textarea
              value={reason}
              maxLength={400}
              disabled={busy}
              onChange={(e) => {
                setReason(e.target.value);
                setConfirmed(false);
              }}
            />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I reviewed the complete wording and approve publication.
          </label>
          <Button
            type="submit"
            disabled={busy || !confirmed || draft.trim().length < 10 || draft.trim() === current.text || reason.trim().length < 10}
          >
            Publish new terms version
          </Button>
        </form>
      )}
      {history.map((rev) => (
        <details key={rev.id} className="rounded-md border border-hairline p-3">
          <summary className="cursor-pointer text-sm [overflow-wrap:anywhere]">
            {rev.version} · {rev.publishedAt ? new Date(rev.publishedAt).toLocaleString() : "Original publication date unknown"}
          </summary>
          <p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{rev.text}</p>
        </details>
      ))}
    </section>
  );
}
