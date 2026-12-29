import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollReportedPages, type PrinterPageStatus, type StatusFailures } from "./status-poll";

const status = (page: number, printed = 100, fed = 100): PrinterPageStatus =>
  ({ page, pagePrintProgress: printed, pageFeedProgress: fed });
const errors: StatusFailures = {
  interrupted: cause => cause as Error,
  stalled: expected => new Error("stalled " + expected),
  timeout: expected => new Error("timeout " + expected),
};
const source = (request: (tries?: number, signal?: AbortSignal) => Promise<PrinterPageStatus>) => ({
  getPrintStatus: vi.fn(request),
  setPacketTimeout: vi.fn(),
  setDefaultPacketTimeout: vi.fn(),
});

describe("AD07 cumulative page confirmation", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("never overlaps reads or accepts 100 percent progress below the copy count", async () => {
    let finish!: (s: PrinterPageStatus) => void;
    const client = source(() => new Promise(resolve => { finish = resolve; }));
    const seen: number[] = [];
    const done = vi.fn();
    const job = pollReportedPages(client, 3, { onStatus: s => seen.push(s.page) }, errors).then(done);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.getPrintStatus).toHaveBeenCalledTimes(1);
    finish(status(2));
    await vi.advanceTimersByTimeAsync(200);
    expect(done).not.toHaveBeenCalled();
    expect(client.getPrintStatus).toHaveBeenCalledTimes(2);
    finish(status(4));
    await job;
    expect(seen).toEqual([2, 4]);
    expect(client.setDefaultPacketTimeout).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not renew a stalled page indefinitely on oscillating counters", async () => {
    let reads = 0;
    const client = source(async () => status(0, ++reads % 2 ? 50 : 40, 100));
    const rejected = expect(pollReportedPages(client, 1, {
      pollIntervalMs: 10, stallTimeoutMs: 50,
    }, errors)).rejects.toThrow("stalled 1");
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(reads).toBe(7);
    expect(client.setDefaultPacketTimeout).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds a hung read and never publishes its late result", async () => {
    let finish!: (s: PrinterPageStatus) => void;
    const client = source(() => new Promise(resolve => { finish = resolve; }));
    const onStatus = vi.fn();
    const rejected = expect(pollReportedPages(client, 9, {
      statusTimeoutMs: 31, onStatus,
    }, errors)).rejects.toThrow("timeout 9");
    await vi.advanceTimersByTimeAsync(31);
    await rejected;
    expect(client.getPrintStatus.mock.calls[0][1]?.aborted).toBe(true);
    finish(status(10));
    await vi.advanceTimersByTimeAsync(500);
    expect(onStatus).not.toHaveBeenCalled();
    expect(client.getPrintStatus).toHaveBeenCalledOnce();
    expect(client.setDefaultPacketTimeout).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["during read", "before publication", "on progress", "between queries"])(
    "preserves cancellation %s without another query", async phase => {
      const reason = new Error("session stopped");
      const control = new AbortController();
      let finish!: (s: PrinterPageStatus) => void;
      const client = source(() => new Promise(resolve => { finish = resolve; }));
      const onStatus = vi.fn(() => { if (phase === "on progress") control.abort(reason); });
      const result = pollReportedPages(client, 1, { signal: control.signal, onStatus }, errors).catch(e => e);
      if (phase !== "during read") finish(status(phase === "between queries" ? 0 : 1));
      if (phase === "between queries") await vi.advanceTimersByTimeAsync(1);
      if (phase !== "on progress") control.abort(reason);
      expect(await result).toBe(reason);
      expect(onStatus).toHaveBeenCalledTimes(phase === "during read" || phase === "before publication" ? 0 : 1);
      expect(client.getPrintStatus).toHaveBeenCalledOnce();
      expect(client.setDefaultPacketTimeout).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});
