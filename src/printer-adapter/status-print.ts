import {
  HeartbeatType, PacketGenerator, RequestCommandId,
  type NiimbotAbstractClient, type NiimbotPacket, type PrintPacketProgressEvent,
} from "@mmote/niimbluelib";
import { encodePrintPage, sdkPageColor } from "./image";
import { createPageTask, type PageTaskHost, type PageTaskPlan } from "./page-task";
import type { PrintTaskPort } from "./print";
import type { ProtocolSendHelpers } from "./print-bridge";
import { sendPrintStatusPacket } from "./request-exchange";
import { pollReportedPages, type PrinterPageStatus, type PrintStatusSource, type StatusFailures } from "./status-poll";
import type { LegacyPrintTaskName } from "./task";

type StatusTaskName = "B1" | "D110" | "D110M_V4" | "H1S";

export function usesPageStatus(name: LegacyPrintTaskName): name is StatusTaskName {
  return name === "B1" || name === "D110" || name === "D110M_V4" || name === "H1S";
}

/**
 * The D110M_V4 preamble is disposable. A real one-way PrintStatus reply
 * could otherwise be mistaken for the next job's page confirmation.
 */
export function sendStatusPreamble(
  packet: NiimbotPacket, timeout: number | undefined, helpers: ProtocolSendHelpers,
): Promise<NiimbotPacket> | undefined {
  if (!packet.oneWay || packet.command !== RequestCommandId.PrintStatus) return;
  const wake = PacketGenerator.heartbeat(HeartbeatType.Advanced1);
  wake.oneWay = true;
  return helpers.sdkSend(wake, timeout);
}

interface StatusPlan extends PageTaskPlan {
  readonly name: StatusTaskName;
}

interface StatusHost extends PageTaskHost {
  failures: StatusFailures;
  onStatus(status: PrinterPageStatus): void;
  finish(send: () => Promise<boolean>): Promise<boolean>;
}

/** The SDK parser owns device errors. Only an incomplete exchange leaves
 * a possible late status reply on this connection. Never retry that query. */
function statusSource(client: NiimbotAbstractClient, host: StatusHost): PrintStatusSource {
  const protocol: typeof client.protocol = Object.create(client.protocol);
  return {
    setPacketTimeout: ms => protocol.setPacketTimeout(ms),
    setDefaultPacketTimeout: () => protocol.setDefaultPacketTimeout(),
    async getPrintStatus(tries, signal = host.signal) {
      protocol.sendRepeatUntilSuccess = async packet => {
        try {
          return await sendPrintStatusPacket(client, packet, protocol.getPacketTimeout(), signal);
        } catch (error) {
          if (!signal.aborted) host.onUnanswered();
          throw error;
        }
      };
      // A pending native write can outlive the local timeout/cancellation.
      const interrupted = () => host.onUnanswered();
      signal.addEventListener("abort", interrupted, { once: true });
      try {
        return await protocol.getPrintStatus(tries);
      } finally {
        signal.removeEventListener("abort", interrupted);
      }
    },
  };
}

/**
 * One SDK task per batch. Each row is encoded once and carries a device-side
 * quantity. Neither the encoded image nor the SDK task leaves this port.
 */
export function createStatusPrintTask(
  client: NiimbotAbstractClient, plan: StatusPlan, host: StatusHost,
): PrintTaskPort<HTMLCanvasElement> {
  const pageColor = sdkPageColor(plan.color);
  const task = createPageTask(client, plan, host);
  const source = statusSource(client, host);
  let submitted = 0;
  const packet = (event: PrintPacketProgressEvent) => host.onPacketProgress(event.progress);
  const wait = (expected: number) => pollReportedPages(source, expected, {
    signal: host.signal,
    onStatus: host.onStatus,
    // Retain a single 16s reply window measured from the actual write.
    // The additional 20s bounds a stuck queue or OS write, not a second send.
    statusTimeoutMs: 16_000,
  }, host.failures, 20_000);

  return {
    printInit: () => task.printInit(),
    async printPage(canvas, quantity = 1) {
      host.signal.throwIfAborted();
      const image = encodePrintPage(canvas, pageColor, plan);
      host.signal.throwIfAborted();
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
    waitForPageFinished: () => wait(submitted),
    waitForFinished: () => wait(plan.totalPages),
    printEnd: () => host.finish(() => task.printEnd()),
  };
}
