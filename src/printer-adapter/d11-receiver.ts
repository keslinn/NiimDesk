import {
  PacketParser,
  ResponseCommandId,
  Utils,
  Validators,
  type NiimbotAbstractClient,
  type NiimbotPacket,
  type PacketReceivedEvent,
} from "@mmote/niimbluelib";
import { createPacketExchange } from "./request-exchange";

export interface D11PageReceiverOptions {
  signal?: AbortSignal;
  onPage?: (page: number) => void;
  timeoutError: (expected: number) => Error;
  /** Preserve the caller's cancellation/disconnect reason across this module. */
  interruptedReason?: (signal: AbortSignal) => Error;
}

export interface D11PageReceiver {
  /** Start one row's PageEnd window with its copy count. */
  beginRow: (copies: number) => void;
  sendPageEnd: (packet: NiimbotPacket, timeoutMs: number) => Promise<NiimbotPacket>;
  wait: (timeoutMs?: number) => Promise<void>;
  dispose: () => void;
}

const defaultInterruptedReason = (signal: AbortSignal): Error => {
  const reason = signal.reason;
  return reason instanceof Error ? reason : new Error("D11 page wait interrupted");
};

/**
 * Listen for D11_V1 In_PrinterPageIndex before any print packet is sent.
 * The SDK arms its listener only inside waitForFinished, so a page index that
 * shares an input block with the last PageEnd ACK is otherwise lost.
 */
export const createD11PageReceiver = (
  client: NiimbotAbstractClient,
  expectedPages: number,
  options: D11PageReceiverOptions,
): D11PageReceiver => {
  let rowCopies = 0;
  let confirmedPages = 0;
  // Only the current row's PageEnd exchange can open this window.
  let writing = false;
  let pendingPage = 0;
  const lifetime = new AbortController();
  let disposed = false;
  let lastReported = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveWait: (() => void) | undefined;
  let rejectWait: ((error: unknown) => void) | undefined;
  let interrupted: Error | undefined;
  const interruptedReason = () =>
    interrupted ?? (options.signal ? (options.interruptedReason ?? defaultInterruptedReason)(options.signal) : new Error("D11 page wait interrupted"));

  const clearTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const settle = (error?: Error) => {
    clearTimer();
    if (error !== undefined) rejectWait?.(error);
    else resolveWait?.();
    resolveWait = undefined;
    rejectWait = undefined;
  };
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    clearTimer();
    client.off("packetreceived", onPacket);
    options.signal?.removeEventListener("abort", onAbort);
    lifetime.abort(interrupted ?? new Error("D11 page receiver is closed."));
    writing = false;
    pendingPage = 0;
  };
  const onAbort = () => {
    interrupted = interruptedReason();
    settle(interrupted);
    cleanup();
  };
  const publish = (page: number) => {
    // Late indexes from a previous row must not roll progress backwards.
    if (page < lastReported) return;
    lastReported = page;
    options.onPage?.(page);
    if (page === expectedPages) settle();
  };
  const onPacket = ({ packet }: PacketReceivedEvent) => {
    if (disposed) return;
    if (packet.command !== ResponseCommandId.In_PrinterPageIndex) return;
    try {
      Validators.arrayLengthEquals(packet.data, 2);
    } catch {
      return;
    }
    const page = Utils.bytesToU16(packet.data);
    if (page === 0) return;
    // Only acknowledged rows may publish immediately. A later row's
    // index is provisional until its own native write and ACK both succeed.
    if (page <= confirmedPages) publish(page);
    else if (writing && page <= confirmedPages + rowCopies) pendingPage = Math.max(pendingPage, page);
  };

  client.on("packetreceived", onPacket);
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) onAbort();

  return {
    beginRow: (copies: number) => {
      if (!disposed) rowCopies = copies;
    },
    async sendPageEnd(packet, timeoutMs) {
      const { signal } = lifetime;
      signal.throwIfAborted();
      // Give only this SDK exchange a view of the native write. The locked
      // SDK still owns the mutex, pacing, bytes, notification parsing and IO.
      // The proxy replaces 0.50.1's waitForPacketInternal so the reply wait is
      // armed only when this row's PageEnd reaches the transport write.
      const exchange = createPacketExchange(client, {
        signal,
        check: () => signal.throwIfAborted(),
        onWriteStart: () => {
          signal.throwIfAborted();
          writing = true;
        },
      });
      let onAbort!: () => void;
      let abortTimer: ReturnType<typeof setTimeout> | undefined;
      const cancelled = new Promise<never>((_, reject) => {
        // Invalidate the reply immediately, but let a failing native write
        // report its own error in this turn before settling a dropped link.
        onAbort = () => {
          if (writing) abortTimer = setTimeout(() => reject(signal.reason), 0);
          else reject(signal.reason);
        };
        signal.addEventListener("abort", onAbort, { once: true });
      });
      try {
        const reply = await Promise.race([
          exchange.proxy.sendPacketWaitResponse(packet, timeoutMs),
          cancelled,
        ]);
        signal.throwIfAborted();
        if (!writing || reply.command !== ResponseCommandId.In_PageEnd || !PacketParser.parseBooleanResponse(reply)) {
          throw new Error("Printer did not accept PageEnd.");
        }
        confirmedPages += rowCopies;
        if (pendingPage) publish(pendingPage);
        return reply;
      } finally {
        if (abortTimer !== undefined) clearTimeout(abortTimer);
        exchange.dispose();
        writing = false;
        pendingPage = 0;
        rowCopies = 0;
        signal.removeEventListener("abort", onAbort);
      }
    },
    wait: (timeoutMs = 5_000) => {
      if (disposed) {
        return Promise.reject(interrupted ?? new Error("D11 page receiver is closed."));
      }
      if (options.signal?.aborted) {
        const error = interruptedReason();
        cleanup();
        return Promise.reject(error);
      }
      if (lastReported === expectedPages) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        resolveWait = resolve;
        rejectWait = reject;
        timer = setTimeout(() => {
          timer = undefined;
          settle(options.timeoutError(expectedPages));
          cleanup();
        }, timeoutMs);
      });
    },
    dispose: () => {
      settle(interrupted ?? new Error("D11 page receiver disposed."));
      cleanup();
    },
  };
};
