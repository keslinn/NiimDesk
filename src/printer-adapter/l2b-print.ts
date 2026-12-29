import {
  PrintEndEvent, RequestCommandId,
  type NiimbotAbstractClient, type NiimbotProtocol, type PrintPacketProgressEvent,
} from "@mmote/niimbluelib";
import { encodePrintPage, sdkPageColor } from "./image";
import { createPageTask, type PageTaskHost, type PageTaskPlan } from "./page-task";
import type { PrintTaskPort } from "./print";
import type { PrintBridgeController } from "./print-bridge";
import { createPacketExchange, type PacketExchangeOptions, type PrintEndWait } from "./request-exchange";

// A blank row still transmits page data. PageStart, dimensions, line checks
// and the SDK's additional PageEnd polls do not submit another copy.
const isContent = (command: number) =>
  command === RequestCommandId.PrintEmptyRow ||
  command === RequestCommandId.PrintBitmapRowIndexed ||
  command === RequestCommandId.PrintBitmapRow ||
  command === RequestCommandId.PrintBitmapRowDoubleColor ||
  command === RequestCommandId.PrintBitmapRowGray;

/** Task-local protocol. Observe the native write, after the SDK lock and pacing. */
export function observeL2bPageWrites(
  client: NiimbotAbstractClient,
  onWrite: () => void,
  exchangeOptions: Omit<PacketExchangeOptions, "onWriteStart"> = {},
): NiimbotProtocol {
  const protocol = client.protocol;
  const observed: NiimbotProtocol = Object.create(protocol);
  observed.send = (packet, timeout) => {
    if (!isContent(packet.command)) return protocol.send(packet, timeout);
    const exchange = createPacketExchange(client, { ...exchangeOptions, onWriteStart: onWrite });
    return exchange.proxy.sendPacketWaitResponse(packet, timeout ?? protocol.getPacketTimeout())
      .finally(() => exchange.dispose());
  };
  return observed;
}

interface L2bHost extends PageTaskHost {
  bridge: PrintBridgeController;
  onCopyStart(): void;
  onCleanupFailure(error: unknown): void;
  finish(send: () => Promise<boolean>): Promise<boolean>;
  withDeadline(
    signal: AbortSignal, timeoutMs: number,
    run: (wait: PrintEndWait) => Promise<boolean>,
  ): Promise<boolean>;
  endTimeoutMs: number;
}

export function createL2bPrintTask(
  client: NiimbotAbstractClient, plan: PageTaskPlan, host: L2bHost,
): PrintTaskPort<HTMLCanvasElement> {
  const { signal, closed, bridge } = host;
  const color = sdkPageColor(plan.color);
  let submitted = 0;
  let pending = false;
  let abandoned = false;
  const protocol = observeL2bPageWrites(client, () => {
    // Before the first write cancellation stops the copy. Once it begins,
    // allow the SDK to finish just this copy, never the next one.
    if (pending) return;
    signal.throwIfAborted();
    pending = true;
    host.onCopies(submitted, 1);
  }, { signal: closed, check: host.checkWritable });
  // The SDK uses pageEnd() only for the extra per-row readiness poll.
  // The current copy's own PageEnd is part of sendAll and may still finish.
  const poll = protocol.pageEnd;
  // Once a readiness poll rejects, keep that first error across doUntilTrue
  // retries so a same-turn cancellation cannot replace it.
  let firstPollError: { error: unknown } | undefined;
  protocol.pageEnd = function () {
    if (firstPollError !== undefined) throw firstPollError.error;
    signal.throwIfAborted();
    return poll.call(this).catch(error => {
      firstPollError ??= { error };
      throw error;
    });
  };

  const task = createPageTask(client, { ...plan, name: "B21_L2B" }, {
    ...host,
    onUnanswered: () => {
      abandoned = true;
      host.onUnanswered();
    },
  }, protocol);
  const packet = (event: PrintPacketProgressEvent) => host.onPacketProgress(event.progress);

  return {
    printInit: () => task.printInit(),
    async printPage(canvas, quantity = 1) {
      signal.throwIfAborted();
      const image = encodePrintPage(canvas, color, plan);
      for (let copy = 0; copy < quantity; copy++) {
        signal.throwIfAborted();
        host.onCopyStart();
        client.on("printpacketprogress", packet);
        try {
          await task.printPage(image, 1);
        } finally {
          client.off("printpacketprogress", packet);
          host.onPacketProgress(null);
        }
        pending = false;
        host.onCopies(++submitted, 0);
      }
    },
    waitForPageFinished: async () => {
      signal.throwIfAborted();
      await task.waitForPageFinished();
    },
    waitForFinished: async () => {
      signal.throwIfAborted();
      await task.waitForFinished();
    },
    async printEnd(primary) {
      if (abandoned || closed.aborted) return false;
      try {
        // Cancellation still needs the actual end result. Disconnect and
        // the deadline retire this single attempt independently of cancel.
        const accepted = await host.finish(() => host.withDeadline(closed, host.endTimeoutMs, wait => {
          bridge.printEndWait = { ...wait, booleanReplyFor: "L2B" };
          return client.protocol.printEnd();
        }));
        if (accepted && primary === undefined && !signal.aborted && !closed.aborted) {
          client.emit("printend", new PrintEndEvent(submitted));
        }
        return accepted;
      } catch (error) {
        const cancelled = signal.aborted && host.isCancellation(signal.reason);
        if (primary !== undefined || cancelled) host.onCleanupFailure(error);
        if (primary === undefined && cancelled) throw signal.reason;
        throw error;
      } finally {
        bridge.printEndWait = undefined;
      }
    },
  };
}
