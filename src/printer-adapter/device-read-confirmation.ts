import {
  HeartbeatType, RequestCommandId as Out, ResponseCommandId as In, type NiimbotPacket,
} from "@mmote/niimbluelib";
import { UnsupportedDeviceReply, type PacketReplyObserver } from "./request-exchange";

// Only these exact, side-effect-free requests may ever be repeated. In particular,
// a periodic heartbeat shares its command byte with the printer-info query.
function fieldOf(p: NiimbotPacket): Out | undefined {
  if (p.oneWay || p.data.length !== 1) return;
  if (p.command === Out.Heartbeat) {
    return p.data[0] === HeartbeatType.PrinterInfo ? Out.Heartbeat : undefined;
  }
  if (p.data[0] !== 1) return;
  switch (p.command) {
    case Out.GetPaperInfo:
    case Out.RfidInfo:
    case Out.RfidInfo2:
    case Out.GetPrinterCapabilities:
      return p.command;
  }
}

type ReplyFilter = (reply: NiimbotPacket) => boolean;

/**
 * Replies have no sequence number. Removing a listener doesn't retract a
 * request. Count possible late answers for the lifetime of this connection;
 * never assume a time gap flushed the wire. A direct answer belongs to one
 * field. An untagged error could belong to any outstanding request.
 */
export class DeviceReadConfirmation implements PacketReplyObserver {
  private missing = 0;
  private readonly possible = new Map<Out, number>();

  onReplyMissing(request: NiimbotPacket): void {
    this.missing++;
    this.allowLateReply(request);
  }

  onDeviceError(request: NiimbotPacket): void {
    // If the error was late, the current request can still get a typed
    // response. It replaces, rather than adds to, the pending wire replies.
    if (this.missing) this.allowLateReply(request);
  }

  private allowLateReply(request: NiimbotPacket): void {
    const field = fieldOf(request);
    if (field === undefined) return;
    const possible = (this.possible.get(field) ?? 0) + 1;
    this.possible.set(field, Math.min(this.missing, possible));
  }

  run(
    packet: NiimbotPacket,
    timeout: number,
    send: (accepts?: ReplyFilter) => Promise<NiimbotPacket>,
  ): Promise<NiimbotPacket> {
    const field = fieldOf(packet);
    if (field === undefined) return send();
    const outstanding = () => this.possible.get(field) ?? 0;
    // The SDK groups all heartbeat IDs. A 10-byte status can otherwise be
    // parsed as a head width. Both observed head response IDs are valid.
    const accepts: ReplyFilter | undefined = field === Out.Heartbeat
      ? reply => reply.command === In.In_HeartbeatBasic || reply.command === In.In_HeartbeatPrinterInfo
      : undefined;

    const verify = async () => {
      // An old answer may arrive first, last, or never. For N unanswered
      // requests, N+1 identical packets establish at least one current read.
      // Votes stay local to this invocation, never across refreshes.
      const copies = new Map<string, number>();
      let until: number | undefined;
      let remaining = 0;
      for (;;) {
        let reply: NiimbotPacket | undefined;
        let unsupported: UnsupportedDeviceReply | undefined;
        try {
          reply = await send(accepts);
        } catch (error) {
          // No retry after silence, abort, transport failure or printer fault.
          if (!(error instanceof UnsupportedDeviceReply)) throw error;
          unsupported = error;
        }
        const previous = reply ? outstanding() : this.missing;
        const fingerprint = reply ? reply.command + "/" + reply.data.join(",") : "unsupported";
        const seen = (copies.get(fingerprint) ?? 0) + 1;
        if (seen > previous) {
          if (reply) return reply;
          throw unsupported;
        }
        copies.set(fingerprint, seen);
        if (until === undefined) {
          // At most N stale and N+1 fresh answers. Bound extra traffic even
          // when repeated timeouts or changing consumables prevent agreement.
          remaining = this.missing * 2;
          until = Date.now() + Math.min(3000, 2 * timeout);
        }
        if (remaining-- <= 0 || Date.now() >= until) {
          throw new Error("Device reading could not be confirmed after a timeout");
        }
      }
    };
    return verify();
  }
}
