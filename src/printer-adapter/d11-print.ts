import {
  PrintEndEvent, PrintProgressEvent,
  type NiimbotAbstractClient, type PrintPacketProgressEvent,
} from "@mmote/niimbluelib";
import { createD11PageReceiver, type D11PageReceiver } from "./d11-receiver";
import { encodePrintPage, sdkPageColor } from "./image";
import { createPageTask, type PageTaskHost, type PageTaskPlan } from "./page-task";
import type { PrintTaskPort } from "./print";
import type { PrintBridgeController } from "./print-bridge";
import type { PrintEndWait } from "./request-exchange";

interface D11Host extends PageTaskHost {
  bridge: PrintBridgeController;
  timeoutError(expected: number): Error;
  endRejected(): Error;
  onPagesConfirmed(): void;
  onMissingPage(primary: unknown): void;
  onCleanupError(error: unknown): void;
  finishConfirmed(send: () => Promise<boolean>): Promise<boolean>;
  withDeadline(
    signal: AbortSignal, timeoutMs: number,
    run: (wait: PrintEndWait) => Promise<boolean>,
  ): Promise<boolean>;
  endTimeoutMs: number;
}

/** D11 reports cumulative physical pages, but accepts a quantity per row. */
export function createD11PrintTask(
  client: NiimbotAbstractClient, plan: PageTaskPlan, host: D11Host,
): PrintTaskPort<HTMLCanvasElement> {
  const { bridge, signal } = host;
  const { protocol } = client;
  const color = sdkPageColor(plan.color);
  let receiver: D11PageReceiver | undefined;
  let submitted = 0;
  let pagesConfirmed = false;
  let abandoned = false;
  const task = createPageTask(client, { ...plan, name: "D11_V1" }, {
    ...host,
    // The session needs page-specific recovery, not a generic unknown end.
    onUnanswered: () => { abandoned = true; },
  });
  const currentReceiver = () => {
    if (!receiver || bridge.d11Receiver !== receiver) throw new Error("D11 page receiver is closed.");
    return receiver;
  };
  const packet = (event: PrintPacketProgressEvent) => host.onPacketProgress(event.progress);

  const exchange = (parent: AbortSignal, budget: number) =>
    host.withDeadline(parent, budget, wait => {
      bridge.printEndWait = { ...wait, booleanReplyFor: "D11" };
      return protocol.printEnd();
    });

  return {
    printInit() {
      // The final index can be in the very same notification as PageEnd.
      // Subscribe before any packet, not in the SDK's waitForFinished.
      receiver = createD11PageReceiver(client, plan.totalPages, {
        signal,
        timeoutError: host.timeoutError,
        interruptedReason: stopped => host.failures.interrupted(stopped.reason),
        onPage: page => client.emit("printprogress", new PrintProgressEvent(page, plan.totalPages, 100, 100)),
      });
      bridge.d11Receiver = receiver;
      return task.printInit();
    },
    async printPage(canvas, quantity = 1) {
      signal.throwIfAborted();
      const image = encodePrintPage(canvas, color, plan);
      signal.throwIfAborted();
      currentReceiver().beginRow(quantity);
      host.onCopies(submitted, quantity);
      client.on("printpacketprogress", packet);
      try {
        await task.printPage(image, quantity);
      } finally {
        client.off("printpacketprogress", packet);
        host.onPacketProgress(null);
      }
      submitted += quantity;
      host.onCopies(submitted, 0);
    },
    waitForPageFinished: () => task.waitForPageFinished(),
    async waitForFinished() {
      await currentReceiver().wait(8_000);
      signal.throwIfAborted();
      pagesConfirmed = true;
      host.onPagesConfirmed();
    },
    async printEnd(primary) {
      receiver?.dispose();
      if (bridge.d11Receiver === receiver) bridge.d11Receiver = undefined;
      if (!pagesConfirmed) host.onMissingPage(primary);
      if (host.closed.aborted) throw host.failures.interrupted(host.closed.reason);
      // Do not queue cleanup behind a retired native packet. A cancellation
      // while only waiting for the page number still gets its bounded cleanup.
      if (abandoned) return false;
      try {
        if (pagesConfirmed) {
          const accepted = await host.finishConfirmed(() => exchange(signal, host.endTimeoutMs));
          // SDK task.printEnd emits even on refusal. Only an affirmative end
          // on this live task can publish success and start the RFID refresh.
          signal.throwIfAborted();
          host.closed.throwIfAborted();
          if (accepted) client.emit("printend", new PrintEndEvent(submitted));
          return accepted;
        }
        const parent = signal.aborted ? host.closed : signal;
        if (!await exchange(parent, protocol.getPacketTimeout())) throw host.endRejected();
        return true;
      } catch (error) {
        if (!pagesConfirmed) host.onCleanupError(error);
        throw error;
      } finally {
        // The deadline can settle before the native write returns.
        bridge.printEndWait = undefined;
      }
    },
  };
}
