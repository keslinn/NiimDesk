/**
 * Runtime bridge that installs the SDK client/protocol hooks for one session:
 * - wraps protocol.printEnd to retain the SDK-parsed reply for ordinary tasks;
 * - replaces only the reply wait for every reply-bearing protocol.send via the
 *   0.50.1 packet exchange proxy;
 * - keeps raw/send guards reachable for queued and direct transport writes.
 *
 * Business-specific rules (firmware ownership, dedicated stale-reply cleanup,
 * D11/B21/PrintEnd special routing and session copy) are injected through
 * narrow callbacks by the entry module. Hooks install once per client.
 */
import {
  RequestCommandId,
  type NiimbotAbstractClient,
  type NiimbotPacket,
} from "@mmote/niimbluelib";
import type { D11PageReceiver } from "./d11-receiver";
import { DeviceReadConfirmation } from "./device-read-confirmation";
import {
  capturePacketExchange,
  createPacketExchange,
  observePacketReplies,
  sendPrintEndPacket,
  type PrintEndWait,
} from "./request-exchange";

export interface OrdinaryEndReply {
  accepted?: boolean;
}

/** Per-session mutable state shared with the ordinary PrintEnd flow. */
export interface PrintBridgeController {
  d11Receiver?: D11PageReceiver;
  ordinaryEndReply?: OrdinaryEndReply;
  printEndWait?: PrintEndWait & { booleanReplyFor?: "B21" | "D11" | "L2B" };
}

export interface ProtocolSendHelpers {
  /** Original SDK protocol.send, preserving mutex, pacing, bytes and parser. */
  sdkSend(packet: NiimbotPacket, timeoutMs: number | undefined): Promise<NiimbotPacket>;
  getPacketTimeout(): number;
}

export interface PrintBridgeHooksOptions {
  client: NiimbotAbstractClient;
  /** Session cancellation signal for generic exchanges. */
  signal: AbortSignal;
  /** Checked on every proxied client read; may throw to stop continuations. */
  check: () => void;
  /**
   * App-specific send routes checked before the generic exchange (for example
   * the D110M_V4 disposable heartbeat preamble).
   * Return undefined to continue with the normal exchange.
   */
  routeProtocolSend?(
    packet: NiimbotPacket,
    timeoutMs: number | undefined,
    helpers: ProtocolSendHelpers,
  ): Promise<NiimbotPacket> | undefined;
  /**
   * Business-owned check before a generic reply-bearing exchange starts (for
   * example firmware run ownership and queue attribution). Throw to reject.
   * The returned onWriteStart callback runs immediately before the transport
   * write begins.
   */
  prepareProtocolSend?(packet: NiimbotPacket): { onWriteStart?: () => void } | undefined;
  /** Reject a queued SDK sendPacket before it reaches the transport. */
  queuedSendRejection?(packet: NiimbotPacket): Error | undefined;
  /** Reject a raw send before it reaches the transport (retired/closed session). */
  rawSendRejection?(): Error | undefined;
  /**
   * Business-owned raw send interception (for example firmware pacing and
   * commit ownership). Return undefined to delegate to the SDK transport.
   */
  interceptRawSend?(
    target: NiimbotAbstractClient,
    data: Uint8Array,
    force: boolean | undefined,
    sendRaw: (target: NiimbotAbstractClient, data: Uint8Array, force: boolean | undefined) => Promise<void>,
  ): Promise<void> | undefined;
}

const installedHooks = new WeakMap<NiimbotAbstractClient, PrintBridgeController>();

export function installPrintBridgeHooks(options: PrintBridgeHooksOptions): PrintBridgeController {
  const c = options.client;
  const existing = installedHooks.get(c);
  if (existing !== undefined) return existing;

  const controller: PrintBridgeController = {};
  const reads = new DeviceReadConfirmation();
  observePacketReplies(c, reads);
  installedHooks.set(c, controller);

  // Some SDK tasks do more I/O after PrintEnd (D110M_V4 sends a heartbeat).
  // Record the SDK-parsed reply before that later work can throw.
  const sdkPrintEnd = c.protocol.printEnd.bind(c.protocol);
  c.protocol.printEnd = () => {
    const reply = controller.ordinaryEndReply;
    const wait = controller.printEndWait;
    const result = sdkPrintEnd();
    if (!reply) return result;
    return result.then(accepted => {
      wait?.check();
      reply.accepted = accepted;
      return accepted;
    });
  };

  // Keep the SDK's PrintEnd packet generator, boolean parser and status-poll cleanup.
  const sdkSend = c.protocol.send;
  const sendSdkProtocolPacket = (
    protocol: NiimbotAbstractClient["protocol"],
    packet: NiimbotPacket,
    timeoutMs: number | undefined,
  ): Promise<NiimbotPacket> => {
    // Route the original SDK protocol send through an exchange so ambient
    // guards (for example a per-packet page deadline) still gate the actual
    // transport write on raw/special paths such as the one-way preamble.
    const exchange = createPacketExchange(c, {
      signal: options.signal,
      check: options.check,
    });
    const bound = Object.create(protocol) as NiimbotAbstractClient["protocol"];
    Object.defineProperty(bound, "client", { value: exchange.proxy, configurable: true });
    return Promise.resolve(sdkSend.call(bound, packet, timeoutMs))
      .finally(() => exchange.dispose());
  };
  c.protocol.send = function (packet, timeoutMs) {
    const routed = options.routeProtocolSend?.(packet, timeoutMs, {
      sdkSend: (pkt, t) => sendSdkProtocolPacket(this, pkt, t),
      getPacketTimeout: () => this.getPacketTimeout(),
    });
    if (routed !== undefined) return routed;
    const timeout = timeoutMs ?? this.getPacketTimeout();
    if (controller.d11Receiver && packet.command === RequestCommandId.PageEnd) {
      return controller.d11Receiver.sendPageEnd(packet, timeout);
    }
    if (controller.printEndWait && packet.command === RequestCommandId.PrintEnd) {
      const wait = controller.printEndWait;
      const response = sendPrintEndPacket(c, packet, timeout, wait);
      if (!wait.booleanReplyFor) return response;
      // SDK false includes every byte except 1. Only a real 0 means
      // B21 busy or D11/L2B refusal. Opaque responses must stay unconfirmed.
      return response.then(reply => {
        if (reply.data.length !== 1 || (reply.data[0] !== 0 && reply.data[0] !== 1)) {
          throw new Error(`Invalid ${wait.booleanReplyFor} PrintEnd response`);
        }
        return reply;
      });
    }
    let prepared: { onWriteStart?: () => void } | undefined;
    try {
      prepared = options.prepareProtocolSend?.(packet);
    } catch (error) {
      return Promise.reject(error);
    }
    // Run every remaining reply-bearing exchange through the 0.50.1 exchange
    // adapter. It keeps the SDK's mutex, pacing, bytes and parser, but removes
    // its reply listener/timer when the native write itself fails or a stale
    // reply arrives before this request's write begins.
    const exchangeForRequest = capturePacketExchange(c);
    return reads.run(packet, timeout, accepts => {
      const exchange = exchangeForRequest({
        signal: options.signal,
        check: options.check,
        onWriteStart: prepared?.onWriteStart,
        accepts,
      });
      return exchange.proxy
        .sendPacketWaitResponse(packet, timeout)
        .finally(() => exchange.dispose());
    });
  };

  // sendPacket runs only after the SDK's send lock is granted, with the same
  // packet object that was queued above. Let the business hook check the owner
  // that queued it rather than the current run.
  const sdkSendPacket = c.sendPacket;
  c.sendPacket = function (packet, force) {
    const rejection = options.queuedSendRejection?.(packet);
    if (rejection !== undefined) return Promise.reject(rejection);
    return sdkSendPacket.call(this, packet, force);
  };

  // A retired session must not reach any transport, including a raw send
  // queued outside the normal reply-bearing exchange helper. Firmware pacing
  // and commit ownership stay in the business hook.
  if (typeof c.sendRaw === "function") {
    const sdkSendRaw = c.sendRaw;
    c.sendRaw = function (data, force) {
      const rejection = options.rawSendRejection?.();
      if (rejection !== undefined) return Promise.reject(rejection);
      const intercepted = options.interceptRawSend?.(
        this,
        data,
        force,
        (target, bytes, nextForce) => sdkSendRaw.call(target, bytes, nextForce),
      );
      if (intercepted !== undefined) return intercepted;
      return sdkSendRaw.call(this, data, force);
    };
  }

  return controller;
}
