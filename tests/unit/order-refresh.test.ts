import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startOrderRefresh } from "../../apps/web/src/components/miniapp/use-order-refresh";

describe("bounded authenticated order reads", () => {
  let hidden: boolean, documentEvents: EventTarget, windowEvents: EventTarget;
  let stop: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    documentEvents = new EventTarget();
    windowEvents = new EventTarget();
    Object.defineProperty(documentEvents, "visibilityState", { get: () => hidden ? "hidden" : "visible" });
    vi.stubGlobal("document", documentEvents);
    vi.stubGlobal("window", windowEvents);
  });
  afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("stops after forty reads even when focus events continue", async () => {
    const read = vi.fn(async () => {});
    stop = startOrderRefresh(read);
    await vi.advanceTimersByTimeAsync(150_000);
    expect(read).toHaveBeenCalledTimes(40);
    windowEvents.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(40);
  });

  it("serializes slow reads and coalesces focus and visibility events", async () => {
    let finish!: () => void;
    const read = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    stop = startOrderRefresh(read);
    await vi.advanceTimersByTimeAsync(3000);
    windowEvents.dispatchEvent(new Event("focus"));
    documentEvents.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(3000);
    expect(read).toHaveBeenCalledTimes(2);
    finish();
  });

  it("pauses hidden views and aborts the active read before resuming", async () => {
    const signals: AbortSignal[] = [];
    const read = vi.fn(async (signal: AbortSignal) => { signals.push(signal); });
    stop = startOrderRefresh(read);
    await vi.advanceTimersByTimeAsync(3000);
    hidden = true;
    documentEvents.dispatchEvent(new Event("visibilitychange"));
    expect(signals[0]!.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    hidden = false;
    documentEvents.dispatchEvent(new Event("visibilitychange"));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("recovers a failed read while retaining the bounded schedule", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    stop = startOrderRefresh(read);
    await vi.advanceTimersByTimeAsync(6000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("aborts a read that exceeds ten seconds", async () => {
    let signal!: AbortSignal;
    stop = startOrderRefresh(current => new Promise<void>(resolve => {
      signal = current;
      current.addEventListener("abort", () => resolve());
    }));
    await vi.advanceTimersByTimeAsync(13_000);
    expect(signal.aborted).toBe(true);
  });

  it("cleanup aborts pending work and removes timers and resume listeners", async () => {
    let signal!: AbortSignal;
    const read = vi.fn(async (current: AbortSignal) => { signal = current; });
    stop = startOrderRefresh(read);
    await vi.advanceTimersByTimeAsync(3000);
    stop();
    expect(signal.aborted).toBe(true);
    windowEvents.dispatchEvent(new Event("focus"));
    documentEvents.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
