import { RequestCommandId, type NiimbotAbstractClient, type NiimbotPacket } from "@mmote/niimbluelib";
import { sdkPageColor, type PageOrientation } from "./image";
import type { LegacyPrintTaskName } from "./task";
import type { LabelTypeCode } from "./label-type";
import type { PrintColorMode } from "./print";
import { withRequestGuard, type PrintEndWait, type RequestGuard } from "./request-exchange";

export interface PageTaskPlan extends PageOrientation {
  readonly color: PrintColorMode;
  readonly totalPages: number;
  readonly density: number;
  readonly speed: 0 | 1;
  readonly labelType: LabelTypeCode;
  readonly headPixels?: number;
}

export interface PageTaskHost {
  signal: AbortSignal;
  /** The current connection's close signal, independent of task cancellation. */
  closed: AbortSignal;
  failures: { interrupted(reason: unknown): Error };
  /** Session/connection guard checked before every packet write. */
  checkWritable(): void;
  /** True only for a user cancellation; disconnect must retire immediately. */
  isCancellation(reason: unknown): boolean;
  /** Outer bounded end guard while task.printEnd is running, if any. */
  endWait(): PrintEndWait | undefined;
  onCopies(submitted: number, pending: number): void;
  onPacketProgress(progress: number | null): void;
  onUnanswered(): void;
}

/** Bound each SDK packet's local wait without limiting a valid whole page. */
const PRINT_PACKET_DEADLINE_MS = 30_000;

const asError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

const packetTimeoutError = (packet: NiimbotPacket): Error => {
  const command = RequestCommandId[packet.command] ?? String(packet.command);
  return new Error(`Timeout waiting for printer packet ${command} after ${PRINT_PACKET_DEADLINE_MS}ms`);
};

/** Per-task protocol. Never change the client's send method or a sibling task. */
export function createPageTask(
  client: NiimbotAbstractClient,
  plan: PageTaskPlan & { readonly name: LegacyPrintTaskName },
  host: PageTaskHost,
  protocol = client.protocol,
) {
  const taskProtocol = Object.create(protocol) as NiimbotAbstractClient["protocol"];
  const baseSend = protocol.send;
  let invalidated: Error | undefined;
  const interruptReason = (reason: unknown): Error => host.failures.interrupted(reason);
  // D11 loses its row acknowledgement window on cancellation. Do not
  // continue a partially sent page after that receiver has been retired.
  const finishCurrentCopy = () => plan.name !== "D11_V1" && host.isCancellation(host.signal.reason);
  const hardAbort = (): Error | undefined => {
    if (!host.signal.aborted) return undefined;
    return finishCurrentCopy() ? undefined : interruptReason(host.signal.reason);
  };
  const sessionError = (): Error => host.signal.aborted
    ? interruptReason(host.signal.reason)
    : interruptReason(host.closed.reason);
  const isEndDeadline = (error: Error): boolean => {
    const failure = (error as { failure?: { reason?: { code?: string } } }).failure;
    return failure?.reason?.code === "end-deadline";
  };
  const checkBeforeSend = (): void => {
    if (invalidated !== undefined) throw invalidated;
    if (host.closed.aborted) throw sessionError();
    host.checkWritable();
    const aborted = hardAbort();
    if (aborted !== undefined) {
      invalidated = aborted;
      throw aborted;
    }
    host.endWait()?.check();
  };
  const invalidate = (error: Error): void => {
    if (invalidated === undefined) invalidated = error;
  };

  /**
   * Keep the SDK task's own sendAll order and progress, but bound every
   * packet and invalidate its queued/interval/pending write at the same
   * boundary. A normal cancellation lets the current page finish; a hang or
   * a disconnect retires it immediately instead of leaving the UI printing.
   */
  taskProtocol.send = (packet, timeoutMs) => new Promise<NiimbotPacket>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let deferred: ReturnType<typeof setTimeout> | undefined;
    let hostAbortAttached = false;
    let endAbortAttached = false;
    let sessionAbortAttached = false;
    const controller = new AbortController();
    const endWait = host.endWait();

    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (deferred !== undefined) clearTimeout(deferred);
      deferred = undefined;
      if (hostAbortAttached) host.signal.removeEventListener("abort", onHostAbort);
      hostAbortAttached = false;
      if (endAbortAttached && endWait !== undefined) {
        endWait.signal.removeEventListener("abort", onEndAbort);
      }
      endAbortAttached = false;
      if (sessionAbortAttached) host.closed.removeEventListener("abort", onSessionAbort);
      sessionAbortAttached = false;
    };
    const succeed = (reply: NiimbotPacket) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(reply);
    };
    const fail = (error: Error) => {
      if (settled) return;
      // L2B retries both busy replies and thrown PageStart/PageEnd errors.
      // Keep its busy polling, but never replace a failed exchange with a
      // later success. PrintEnd uses a separate, bounded cleanup channel.
      if (plan.name === "B21_L2B") invalidate(error);
      settled = true;
      cleanup();
      reject(error);
    };
    const failGuard = (error: Error) => {
      if (settled) return;
      invalidate(error);
      host.onUnanswered();
      if (!controller.signal.aborted) controller.abort(error);
      if (hostAbortAttached) host.signal.removeEventListener("abort", onHostAbort);
      hostAbortAttached = false;
      if (endAbortAttached && endWait !== undefined) {
        endWait.signal.removeEventListener("abort", onEndAbort);
      }
      endAbortAttached = false;
      if (sessionAbortAttached) host.closed.removeEventListener("abort", onSessionAbort);
      sessionAbortAttached = false;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      // Let a native write rejection from the same turn keep priority over
      // an interruption; otherwise settle promptly on the next macrotask.
      if (deferred === undefined) {
        deferred = setTimeout(() => {
          deferred = undefined;
          fail(error);
        }, 0);
      }
    };
    const checkGuard = () => {
      if (controller.signal.aborted) {
        throw asError(controller.signal.reason ?? new Error("Packet guard interrupted"));
      }
      checkBeforeSend();
    };
    const onHostAbort = () => {
      if (finishCurrentCopy()) return;
      failGuard(interruptReason(host.signal.reason));
    };
    const onSessionAbort = () => {
      failGuard(sessionError());
    };
    const onEndAbort = () => {
      let error: Error;
      try {
        endWait?.check();
        error = asError(endWait?.signal.reason ?? new Error("Print end deadline reached"));
      } catch (reason) {
        error = asError(reason);
      }
      if (
        !isEndDeadline(error) && host.signal.aborted &&
        host.isCancellation(host.signal.reason)
      ) {
        error = interruptReason(host.signal.reason);
      }
      failGuard(error);
    };
    const guard: RequestGuard = { signal: controller.signal, check: checkGuard };

    try {
      checkBeforeSend();
    } catch (error) {
      const reason = asError(error);
      invalidate(reason);
      reject(reason);
      return;
    }
    if (!host.signal.aborted) {
      host.signal.addEventListener("abort", onHostAbort, { once: true });
      hostAbortAttached = true;
    }
    if (host.closed.aborted) {
      onSessionAbort();
    } else {
      host.closed.addEventListener("abort", onSessionAbort, { once: true });
      sessionAbortAttached = true;
    }
    if (endWait !== undefined) {
      if (endWait.signal.aborted) {
        onEndAbort();
      } else {
        endWait.signal.addEventListener("abort", onEndAbort, { once: true });
        endAbortAttached = true;
      }
    }
    if (controller.signal.aborted || settled) return;
    timer = setTimeout(() => {
      timer = undefined;
      const error = host.signal.aborted && plan.name !== "B21_L2B"
        ? interruptReason(host.signal.reason)
        : packetTimeoutError(packet);
      failGuard(error);
    }, PRINT_PACKET_DEADLINE_MS);

    let base: Promise<NiimbotPacket>;
    try {
      base = withRequestGuard(client, guard, () => baseSend.call(taskProtocol, packet, timeoutMs));
    } catch (error) {
      fail(asError(error));
      return;
    }
    Promise.resolve(base).then(
      reply => {
        if (settled) return;
        try {
          checkGuard();
        } catch (error) {
          const reason = asError(error);
          invalidate(reason);
          host.onUnanswered();
          if (!controller.signal.aborted) controller.abort(reason);
          fail(reason);
          return;
        }
        succeed(reply);
      },
      error => {
        if (settled) return;
        // A native/SDK write failure stays authoritative over a deferred
        // interruption that happened during the same write.
        fail(asError(error));
      },
    );
  });

  const task = taskProtocol.newPrintTask(plan.name, {
    totalPages: plan.totalPages,
    density: plan.density,
    speed: plan.speed,
    labelType: plan.labelType,
    statusPollIntervalMs: 100,
    statusTimeoutMs: 8_000,
    pageColor: sdkPageColor(plan.color),
  });
  // SDK 0.50.1 alone would ignore capability/model fallback widths.
  if (plan.headPixels !== undefined) Object.assign(task, { printheadPixels: () => plan.headPixels });

  return task;
}
