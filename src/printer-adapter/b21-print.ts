import { PrintEndEvent, type NiimbotAbstractClient, type PrintPacketProgressEvent } from "@mmote/niimbluelib";
import { encodePrintPage, sdkPageColor } from "./image";
import { createPageTask, type PageTaskHost, type PageTaskPlan } from "./page-task";
import type { PrintTaskPort } from "./print";
import type { PrintBridgeController } from "./print-bridge";
import type { PrintEndWait } from "./request-exchange";

export const B21_PRINT_END_POLL_INTERVAL_MS = 300;
export const B21_PRINT_END_TOTAL_TIMEOUT_MS = 30_000;
const END_REPLY_TIMEOUT_MS = 8_000;

export interface WaitForPrintEndOptions {
  pollIntervalMs?: number;
  totalTimeoutMs?: number;
  signal?: AbortSignal;
  onBeforeSend?: (remainingMs: number) => void;
  onWaiting?: () => void;
  onConfirmed?: () => void;
  /** Cleanup following an earlier print failure only attempts one end. */
  retryBusy?: boolean;
}

/** Share the application deadline and preserve its tagged error identities. */
export interface EndPolicy {
  withDeadline(
    signal: AbortSignal | undefined, timeoutMs: number,
    run: (wait: PrintEndWait, deadline: number) => Promise<void>,
  ): Promise<void>;
  sendError(error: unknown): Error;
  notConfirmed(): Error;
}

function waitAfterBusy(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

/**
 * The SDK's own poll is cleared by printEnd itself. Keep one exchange in
 * flight, and start the interval only after a definite busy reply.
 */
export function confirmB21End(
  send: (wait: PrintEndWait) => Promise<boolean>,
  options: WaitForPrintEndOptions,
  policy: EndPolicy,
): Promise<void> {
  const interval = options.pollIntervalMs ?? B21_PRINT_END_POLL_INTERVAL_MS;
  const budget = options.totalTimeoutMs ?? B21_PRINT_END_TOTAL_TIMEOUT_MS;
  return policy.withDeadline(options.signal, budget, async (wait, deadline) => {
    for (;;) {
      wait.check();
      options.onBeforeSend?.(deadline - Date.now());
      wait.check();
      let confirmed: boolean;
      try {
        confirmed = await send(wait);
      } catch (error) {
        wait.check();
        throw policy.sendError(error);
      }
      wait.check();
      if (confirmed === true) {
        options.onConfirmed?.();
        return;
      }
      if (confirmed !== false || options.retryBusy === false) throw policy.notConfirmed();
      options.onWaiting?.();
      await waitAfterBusy(Math.min(interval, Math.max(0, deadline - Date.now())), wait.signal);
    }
  });
}

interface B21Host extends PageTaskHost {
  bridge: PrintBridgeController;
  policy: EndPolicy;
  onBusy(): void;
  onConfirmed(completed: boolean): void;
  onEndError(error: unknown): void;
}

export function createB21PrintTask(
  client: NiimbotAbstractClient, plan: PageTaskPlan, host: B21Host,
): PrintTaskPort<HTMLCanvasElement> {
  const color = sdkPageColor(plan.color);
  const { protocol } = client;
  const packet = (event: PrintPacketProgressEvent) => host.onPacketProgress(event.progress);
  let submitted = 0;
  let endStarted = false;
  let abandoned = false;
  const stop = () => {
    abandoned = true;
    host.onUnanswered();
  };

  const task = createPageTask(client, { ...plan, name: "B21_V1" }, { ...host, onUnanswered: stop });

  const finish = async (normal: boolean) => {
    endStarted = true;
    try {
      await confirmB21End(wait => {
        if (!host.bridge.printEndWait) {
          host.bridge.printEndWait = { ...wait, booleanReplyFor: "B21" };
          wait.signal.addEventListener("abort", stop, { once: true });
        }
        return protocol.printEnd();
      }, {
        signal: host.signal,
        retryBusy: normal,
        onBeforeSend: remaining => protocol.setPacketTimeout(Math.min(END_REPLY_TIMEOUT_MS, remaining)),
        onWaiting: host.onBusy,
        onConfirmed: () => {
          host.onConfirmed(normal);
          // A cleanup acknowledgement releases the connection, but cannot
          // promote an earlier failed page to a completed batch.
          if (normal) client.emit("printend", new PrintEndEvent(plan.totalPages));
        },
      }, host.policy);
    } catch (error) {
      stop();
      if (host.bridge.printEndWait) host.onEndError(error);
      throw error;
    } finally {
      host.bridge.printEndWait?.signal.removeEventListener("abort", stop);
      host.bridge.printEndWait = undefined;
      protocol.setDefaultPacketTimeout();
    }
  };

  return {
    printInit: () => task.printInit(),
    async printPage(canvas, quantity = 1) {
      host.signal.throwIfAborted();
      const image = encodePrintPage(canvas, color, plan);
      for (let i = 0; i < quantity; i++) {
        host.signal.throwIfAborted();
        host.onCopies(submitted, 1);
        client.on("printpacketprogress", packet);
        try {
          // The SDK also expands quantity. Give it exactly one copy per call.
          await task.printPage(image, 1);
        } finally {
          client.off("printpacketprogress", packet);
          host.onPacketProgress(null);
        }
        host.onCopies(++submitted, 0);
      }
    },
    waitForPageFinished: () => task.waitForPageFinished(),
    waitForFinished: () => finish(true),
    async printEnd() {
      // Failed init/encoding/page work gets at most one cleanup. A blocked
      // native write must not enqueue an end behind its still-held mutex.
      if (!endStarted && !abandoned) await finish(false);
      return true;
    },
  };
}
