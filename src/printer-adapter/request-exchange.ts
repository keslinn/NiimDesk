import {
  ConnectionClosedError, PrintError, PrinterErrorCode, PrinterInfoType, RequestCommandId,
  ResponseCommandId, Utils, Validators,
  type NiimbotAbstractClient, type NiimbotPacket, type PacketReceivedEvent,
} from "@mmote/niimbluelib";

// 0.50.1 gives every PrinterInfo query the entire group's response IDs.
// Match the requested item before parsing: a valid one-byte shutdown time
// would also parse as a valid one-byte model. Keep this mapping exhaustive
// so an SDK upgrade adding an item requires an explicit review.
const printerInfoReplies: Record<PrinterInfoType, ResponseCommandId> = {
  [PrinterInfoType.Density]: ResponseCommandId.In_PrinterInfoDensity,
  [PrinterInfoType.Speed]: ResponseCommandId.In_PrinterInfoSpeed,
  [PrinterInfoType.LabelType]: ResponseCommandId.In_PrinterInfoLabelType,
  [PrinterInfoType.Language]: ResponseCommandId.In_PrinterInfoLanguage,
  [PrinterInfoType.AutoShutdownTime]: ResponseCommandId.In_PrinterInfoAutoShutDownTime,
  [PrinterInfoType.PrinterModelId]: ResponseCommandId.In_PrinterInfoPrinterCode,
  [PrinterInfoType.SoftWareVersion]: ResponseCommandId.In_PrinterInfoSoftWareVersion,
  [PrinterInfoType.BatteryChargeLevel]: ResponseCommandId.In_PrinterInfoChargeLevel,
  [PrinterInfoType.SerialNumber]: ResponseCommandId.In_PrinterInfoSerialNumber,
  [PrinterInfoType.HardWareVersion]: ResponseCommandId.In_PrinterInfoHardWareVersion,
  [PrinterInfoType.BluetoothAddress]: ResponseCommandId.In_PrinterInfoBluetoothAddress,
  [PrinterInfoType.PrintMode]: ResponseCommandId.In_PrinterInfoPrintMode,
  [PrinterInfoType.Area]: ResponseCommandId.In_PrinterInfoArea,
};

export interface PrintEndWait {
  signal: AbortSignal;
  /** Check the wall-clock deadline even if a suspended tab delayed its timer. */
  check: () => void;
}

// Only a wire-level In_NotSupported can establish this outcome. A normal
// In_PrintError may also carry reason 0 and must not be interpreted as such.
export class UnsupportedDeviceReply extends PrintError {
  constructor() {
    super("Feature not supported", 0);
  }
}

/** Narrow session guard handed to a packet exchange (abort signal + read check). */
export type RequestGuard = Pick<PacketExchangeOptions, "signal" | "check">;

const ambientGuards = new WeakMap<object, RequestGuard[]>();

// Direct, filtered exchanges (e.g. the two sound reads) and protocol.send
// use the same wire. Untagged errors from either may reach the next request.
// Register once per session client, never per caller or per transport.
export interface PacketReplyObserver {
  onReplyMissing(request: NiimbotPacket): void;
  onDeviceError(request: NiimbotPacket): void;
}
const replyObservers = new WeakMap<NiimbotAbstractClient, PacketReplyObserver>();

export function observePacketReplies(client: NiimbotAbstractClient, observer: PacketReplyObserver): void {
  replyObservers.set(client, observer);
}

/**
 * Attach a narrow guard to packet exchanges created synchronously inside
 * `run` for `client`. Used when an already installed protocol-send wrapper
 * owns the call so its session guard and this call's read guard both apply.
 * Listeners are captured at exchange creation; the ambient entry is removed
 * before `run`'s promise settles so unrelated later requests are untouched.
 */
export function withRequestGuard<T>(
  client: object,
  guard: RequestGuard | undefined,
  run: () => T,
): T {
  if (guard === undefined || (guard.signal === undefined && guard.check === undefined)) return run();
  const stack = ambientGuards.get(client);
  if (stack === undefined) ambientGuards.set(client, [guard]);
  else stack.push(guard);
  try {
    return run();
  } finally {
    const current = ambientGuards.get(client);
    if (current !== undefined) {
      current.pop();
      if (current.length === 0) ambientGuards.delete(client);
    }
  }
}

export interface PacketExchangeOptions {
  /** Cancel the active reply wait immediately when this signal aborts. */
  signal?: AbortSignal;
  /** Called on every proxied client read; may throw to stop SDK continuations. */
  check?: () => void;
  /**
   * Filter for a matching reply command. Error packets (In_PrintError and
   * In_NotSupported) still reject with the SDK's PrintError.
   */
  accepts?: (packet: NiimbotPacket) => boolean;
  /** Called immediately before the transport write starts. */
  onWriteStart?: () => void;
  /** Called when the native/SDK write fails. */
  onWriteFailure?: (error: unknown) => void;
}

export interface PacketExchange {
  proxy: NiimbotAbstractClient;
  /** Stop any outstanding exchange continuation after the caller has settled. */
  dispose: () => void;
}

// Confirming reads can run after the caller has unwound withRequestGuard.
// Preserve its cancellation and deadline without widening the ambient scope.
export function capturePacketExchange(client: NiimbotAbstractClient) {
  const inherited = ambientGuards.get(client)?.slice() ?? [];
  return (options: PacketExchangeOptions) => createPacketExchange(client, options, inherited);
}

type Waiter = {
  fail: (error: unknown) => void;
  arm: () => void;
};

type WriteTransport = {
  writeValueWithoutResponse?: (bytes: ArrayBuffer) => Promise<void>;
  write?: (bytes: Uint8Array) => Promise<void>;
};

/**
 * Run one reply-bearing SDK exchange on niimbluelib 0.50.1 while preserving
 * this app's exchange boundaries.
 *
 * 0.50.1's sendPacketWaitResponse calls the runtime method
 * waitForPacketInternal(ids, catchError, timeout, false) directly instead of
 * waitForPacket. It arms that listener before sendPacket, which includes the
 * mutex wait and packet-interval sleep. This proxy keeps the SDK's mutex,
 * pacing, bytes, packet parsing and event emission, but:
 * - replaces only the internal reply wait for this exchange;
 * - accepts replies only after its own transport write actually begins, so a
 *   stale reply during the mutex wait or packet interval cannot settle it;
 * - rejects device error packets after that boundary as PrintError;
 * - removes its listener/timer on reply, timeout, abort or write failure;
 * - cancels the wait on abort and suppresses post-abort SDK continuations.
 */
export function createPacketExchange(
  client: NiimbotAbstractClient,
  options: PacketExchangeOptions = {},
  inherited: readonly RequestGuard[] = ambientGuards.get(client) ?? [],
): PacketExchange {
  let writeStarted = false;
  let disconnected = false;
  let disposed = false;
  let active: Waiter | undefined;
  let request: NiimbotPacket | undefined;
  const transportWrappers = new WeakMap<object, WriteTransport>();
  const guards: RequestGuard[] = [
    { signal: options.signal, check: options.check },
    ...inherited,
  ];
  const signals: AbortSignal[] = [];
  for (const guard of guards) {
    if (guard.signal !== undefined && !signals.includes(guard.signal)) {
      signals.push(guard.signal);
    }
  }

  const onClientDisconnect = () => {
    disconnected = true;
    active?.fail(new ConnectionClosedError());
  };
  // An OS write may remain pending after the local owner has stopped
  // waiting. Do not keep its disconnect observer on the live connection.
  const abortDisconnectSignals: AbortSignal[] = [];
  const detachDisconnect = () => {
    client.off("disconnect", onClientDisconnect);
    for (const signal of abortDisconnectSignals) {
      signal.removeEventListener("abort", detachDisconnect);
    }
    abortDisconnectSignals.length = 0;
  };
  if (!signals.some(signal => signal.aborted)) {
    client.on("disconnect", onClientDisconnect);
    for (const signal of signals) {
      signal.addEventListener("abort", detachDisconnect, { once: true });
      abortDisconnectSignals.push(signal);
    }
  }

  const signalReason = (signal: AbortSignal | undefined): Error | undefined => {
    if (!signal?.aborted) return undefined;
    const reason = signal.reason;
    if (reason instanceof Error) return reason;
    if (typeof reason === "string" && reason !== "") return new Error(reason);
    return new Error("Packet wait interrupted");
  };

  const check = () => {
    try {
      for (const guard of guards) {
        guard.check?.();
        const reason = signalReason(guard.signal);
        if (reason !== undefined) throw reason;
      }
    } catch (error) {
      active?.fail(error);
      throw error;
    }
  };

  const removePending = (packet: NiimbotPacket) => {
    const target = client as unknown as { removePendingPacket?: (value: NiimbotPacket) => void };
    if (typeof target.removePendingPacket !== "function") return;
    try {
      target.removePendingPacket(packet);
    } catch {
      // A stripped test double may not have SDK pending-packet state.
    }
  };

  const startWait = (
    ids: ResponseCommandId[],
    catchErrorPackets: boolean,
    timeoutMs: number,
  ): Promise<NiimbotPacket> => {
    active?.fail(new Error("Packet exchange superseded"));
    const submitted = request;
    const expectedInfo = submitted?.command === RequestCommandId.PrinterInfo && submitted.data.length === 1
      ? printerInfoReplies[submitted.data[0] as PrinterInfoType]
      : undefined;
    const observer = replyObservers.get(client);
    return new Promise<NiimbotPacket>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const errorIds = new Set<ResponseCommandId>([
        ResponseCommandId.In_PrintError,
        ResponseCommandId.In_NotSupported,
      ]);

      // The reply timeout belongs to the reply window after this request's
      // write begins. Arming it when the listener is created would charge the
      // SDK mutex wait and packet interval against the device.
      const arm = () => {
        if (done || timer !== undefined) return;
        timer = setTimeout(() => waiter.fail(
          new Error(`Timeout waiting response (waited for ${Utils.bufToHex(ids, ", ")})`),
        ), timeoutMs ?? 1000);
      };

      const waiter: Waiter = {
        fail: (error) => {
          if (done) return;
          cleanup();
          // Once only, before the SDK releases its send lock. A cancelled
          // queue entry that never reached the transport cannot reply.
          if (writeStarted && submitted) observer?.onReplyMissing(submitted);
          reject(error);
        },
        arm,
      };

      function cleanup() {
        if (done) return;
        done = true;
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        client.off("packetreceived", onPacket);
        for (const signal of signals) signal.removeEventListener("abort", onAbort);
        if (active === waiter) active = undefined;
      }

      const accept = (packet: NiimbotPacket) => {
        cleanup();
        removePending(packet);
        const command = packet.command;
        if (command === ResponseCommandId.In_PrintError || command === ResponseCommandId.In_NotSupported) {
          if (submitted) observer?.onDeviceError(submitted);
        }
        if (command === ResponseCommandId.In_PrintError) {
          try {
            Validators.arrayLengthEquals(packet.data, 1);
            const code = packet.data[0];
            reject(new PrintError(`Print error ${code}: ${PrinterErrorCode[code] ?? "unknown"}`, code));
          } catch (error) {
            reject(error);
          }
          return;
        }
        if (command === ResponseCommandId.In_NotSupported) {
          reject(new UnsupportedDeviceReply());
          return;
        }
        resolve(packet);
      };

      const matches = (packet: NiimbotPacket) => {
        const command = packet.command as ResponseCommandId;
        return ids.length === 0 || ids.includes(command) || (catchErrorPackets && errorIds.has(command));
      };

      const onPacket = ({ packet }: PacketReceivedEvent) => {
        if (done || !writeStarted) return;
        if (!matches(packet)) return;
        const command = packet.command as ResponseCommandId;
        const isError = command === ResponseCommandId.In_PrintError ||
          command === ResponseCommandId.In_NotSupported;
        if (!isError && !catchErrorPackets && !ids.includes(command)) return;
        if (!isError && ((expectedInfo !== undefined && command !== expectedInfo) ||
          (options.accepts && !options.accepts(packet)))) {
          // Keep waiting inside the original deadline. Discard the other
          // item's reply from the SDK cache as well as this active waiter.
          removePending(packet);
          return;
        }
        accept(packet);
      };

      function onAbort() {
        let error: Error | undefined;
        for (const signal of signals) {
          const reason = signalReason(signal);
          if (reason !== undefined) {
            error = reason;
            break;
          }
        }
        waiter.fail(error ?? new Error("Packet wait interrupted"));
      }

      active = waiter;
      client.on("packetreceived", onPacket);
      for (const signal of signals) signal.addEventListener("abort", onAbort, { once: true });
      if (signals.some(signal => signal.aborted)) onAbort();
      else if (writeStarted) arm();
    });
  };

  const beginWrite = () => {
    if (writeStarted) return;
    if (disconnected) throw new ConnectionClosedError();
    check();
    options.onWriteStart?.();
    writeStarted = true;
    active?.arm();
  };

  const writeFailed = (error: unknown) => {
    options.onWriteFailure?.(error);
    active?.fail(error);
  };

  const wrapTransport = (transport: object, method: "writeValueWithoutResponse" | "write"): WriteTransport => {
    const cached = transportWrappers.get(transport);
    if (cached !== undefined) return cached;
    const wrapped = new Proxy(transport, {
      get(target, key) {
        if (key === method) {
          return async (...args: unknown[]) => {
            beginWrite();
            try {
              const fn = Reflect.get(target, key, target) as ((...values: unknown[]) => Promise<void>) | undefined;
              if (typeof fn !== "function") throw new Error("Transport write is unavailable");
              return await fn.apply(target, args);
            } catch (error) {
              writeFailed(error);
              throw error;
            }
          };
        }
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as unknown as WriteTransport;
    transportWrappers.set(transport, wrapped);
    return wrapped;
  };

  const proxy = new Proxy(client, {
    get(target, property, receiver) {
      if (property === "sendPacketWaitResponse") {
        const original = Reflect.get(target, property, receiver) as NiimbotAbstractClient["sendPacketWaitResponse"];
        return async (...args: Parameters<typeof original>) => {
          if (disposed) throw new Error("Packet exchange is closed");
          check();
          if (disconnected) throw new ConnectionClosedError();
          request = args[0];
          const reply = await original.apply(receiver, args);
          // A reply that arrived synchronously inside the write may resolve
          // while the caller's cancellation/session guard has already moved
          // on. Re-check before handing the reply back so a cancelled or
          // retired read never publishes a stale value.
          check();
          return reply;
        };
      }
      if (disposed) throw new Error("Packet exchange is closed");
      check();
      if (disconnected) throw new ConnectionClosedError();
      if (property === "waitForPacketInternal") {
        return (
          ids: ResponseCommandId[] = [],
          catchErrorPackets = true,
          timeoutMs = 1000,
        ) => startWait(ids, catchErrorPackets, timeoutMs);
      }
      if (property === "sendPacket") {
        const original = Reflect.get(target, property, receiver) as (
          this: NiimbotAbstractClient,
          ...args: unknown[]
        ) => Promise<void>;
        return async function (this: NiimbotAbstractClient, ...args: unknown[]) {
          try {
            return await original.apply(this, args);
          } catch (error) {
            writeFailed(error);
            throw error;
          }
        };
      }
      if (property === "characteristicUUID" && (target as unknown as Record<string, unknown>)[property]) {
        // The Capacitor client reads this immediately before its native write.
        beginWrite();
      }
      if (property === "channel" || property === "writer") {
        const value = Reflect.get(target, property, receiver);
        if (value) {
          return wrapTransport(value as object, property === "channel" ? "writeValueWithoutResponse" : "write");
        }
        return value;
      }
      return Reflect.get(target, property, receiver);
    },
  });

  return {
    proxy,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      detachDisconnect();
      active?.fail(new Error("Packet exchange closed"));
    },
  };
}

/**
 * Run this bounded PrintEnd exchange on the original SDK mutex and transport.
 * Checked client reads stop SDK continuations after the lock or packet interval
 * when the wait is cancelled or reaches its deadline, without closing or
 * mutating the device. A write already handed to the OS keeps the lock until
 * it settles.
 */
export async function sendPrintEndPacket(
  client: NiimbotAbstractClient, packet: NiimbotPacket, timeoutMs: number, wait: PrintEndWait,
): Promise<NiimbotPacket> {
  const exchange = createPacketExchange(client, {
    signal: wait.signal,
    check: () => wait.check(),
  });
  try {
    return await exchange.proxy.sendPacketWaitResponse(packet, timeoutMs);
  } finally {
    exchange.dispose();
  }
}

/**
 * Status replies can arrive before a native write promise resolves. Arm the
 * reply wait only at the actual transport write boundary (after the SDK mutex
 * and packet interval), ignore stale replies before it, and keep the SDK's
 * write result authoritative: a failed write cancels the waiter and rejects
 * even if a reply was already delivered during that write.
 */
export async function sendPrintStatusPacket(
  client: NiimbotAbstractClient, packet: NiimbotPacket, timeoutMs: number, signal: AbortSignal,
): Promise<NiimbotPacket> {
  const exchange = createPacketExchange(client, {
    signal,
    check: () => signal.throwIfAborted(),
  });
  try {
    return await exchange.proxy.sendPacketWaitResponse(packet, timeoutMs);
  } finally {
    exchange.dispose();
  }
}
