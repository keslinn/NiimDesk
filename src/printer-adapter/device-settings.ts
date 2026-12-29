/**
 * Device settings protocol runtime for the two sound switches, the
 * auto-shutdown delay and the reset command.
 *
 * The adapter owns packet filters, reply waits, the SDK commands and the
 * confirmed / explicitly-rejected / unconfirmed classification. UI copy,
 * Svelte stores and session mutual exclusion stay in the entry module through
 * narrow callbacks.
 */
import {
  AutoShutdownTime,
  ConnectionClosedError,
  NiimbotProtocol,
  PacketGenerator,
  PacketParser,
  PrintError,
  PrinterInfoFetchedEvent,
  ResponseCommandId,
  SoundSettingsItemType,
  SoundSettingsType,
  type NiimbotAbstractClient,
  type NiimbotPacket,
} from "@mmote/niimbluelib";
import type {
  AdapterError,
  CancelSignal,
  InterruptionKind,
  OperationGuard,
} from "./core";
import type {
  AutoShutdownDelay,
  SettingField,
  SettingWriteOutcome,
  SettingWriteRequest,
} from "./protocol";
import {
  createPacketExchange,
  withRequestGuard,
  type RequestGuard,
} from "./request-exchange";
import type { ShutdownCode } from "./preferences";

export type SoundSettingField = "powerSound" | "connectionSound";
export type AdapterSettingReadField = SoundSettingField | "autoShutdownTime";

export const isSupportedAutoShutdownTime = (value: number): value is AutoShutdownTime =>
  value === AutoShutdownTime.ShutdownTime1 ||
  value === AutoShutdownTime.ShutdownTime2 ||
  value === AutoShutdownTime.ShutdownTime3 ||
  value === AutoShutdownTime.ShutdownTime4;

export const autoShutdownDelayToSdk = (value: AutoShutdownDelay): ShutdownCode => {
  switch (value) {
    case "15-minutes": return AutoShutdownTime.ShutdownTime1;
    case "30-minutes": return AutoShutdownTime.ShutdownTime2;
    case "45-or-60-minutes": return AutoShutdownTime.ShutdownTime3;
    case "60-minutes-or-never": return AutoShutdownTime.ShutdownTime4;
  }
};

export const autoShutdownDelayFromSdk = (value: number): AutoShutdownDelay | undefined => {
  switch (value) {
    case AutoShutdownTime.ShutdownTime1: return "15-minutes";
    case AutoShutdownTime.ShutdownTime2: return "30-minutes";
    case AutoShutdownTime.ShutdownTime3: return "45-or-60-minutes";
    case AutoShutdownTime.ShutdownTime4: return "60-minutes-or-never";
    default: return undefined;
  }
};

const soundItem = (field: SoundSettingField): SoundSettingsItemType =>
  field === "powerSound"
    ? SoundSettingsItemType.PowerSound
    : SoundSettingsItemType.BluetoothConnectionSound;

/**
 * Wait for the sound reply that names the requested item.
 *
 * Both sound items share request command SoundSettings (0x58) and response
 * In_SoundSettings (0x68). The SDK's `waitForPacket` matches the command only,
 * and `protocol.isSoundEnabled` reads the third byte of whichever reply
 * arrives first, so a delayed reply for the other item can be mistaken for the
 * current value. Keep the SDK's packet send, mutex, pacing and
 * PrintError/In_NotSupported handling, but replace only the reply wait for
 * this exchange and ignore a reply whose payload belongs to another item. The
 * caller's timeout still covers the original window, so the right reply is
 * still accepted if it arrives in time.
 */
export const sendSoundSettingsPacket = async (
  client: NiimbotAbstractClient,
  packet: NiimbotPacket,
  accepts: (data: Uint8Array) => boolean,
  guard?: RequestGuard,
): Promise<NiimbotPacket> => {
  const timeoutMs = client.protocol.getPacketTimeout();
  // Only this exchange gets the filtered waiter; the SDK still owns the send
  // queue, packet interval, parsing and event emission. 0.50.1 calls
  // waitForPacketInternal directly, and the exchange ignores replies before
  // this request's own transport write.
  const exchange = createPacketExchange(client, {
    signal: guard?.signal,
    check: guard?.check,
    accepts: (reply) => reply.command !== ResponseCommandId.In_SoundSettings || accepts(reply.data),
  });
  try {
    return await exchange.proxy.sendPacketWaitResponse(packet, timeoutMs);
  } finally {
    exchange.dispose();
  }
};

/** A sound-state reply carries [GetSoundState, item, value]. */
export const soundReadReply = (data: Uint8Array, item: SoundSettingsItemType): boolean =>
  data.length === 3 &&
  data[0] === SoundSettingsType.GetSoundState &&
  data[1] === item;

/**
 * A write reply that carries the item/value must match the request. Some
 * firmware only sends an opaque acknowledgement, which keeps its old meaning;
 * a reply for the other item, or one reporting a different value, is not proof
 * that this write took effect.
 */
export const soundWriteReply = (
  data: Uint8Array,
  item: SoundSettingsItemType,
  value: boolean,
): boolean =>
  data.length < 3 || (data[1] === item && data[2] === (value ? 1 : 0));

export const readSoundEnabled = async (
  client: NiimbotAbstractClient,
  item: SoundSettingsItemType,
  guard?: RequestGuard,
): Promise<boolean> => {
  const reply = await sendSoundSettingsPacket(
    client,
    PacketGenerator.getSoundSettings(item),
    (data) => soundReadReply(data, item),
    guard,
  );
  return PacketParser.parseIsSoundEnabledResponse(reply);
};

export const writeSoundEnabled = async (
  client: NiimbotAbstractClient,
  item: SoundSettingsItemType,
  value: boolean,
  guard?: RequestGuard,
): Promise<void> => {
  await sendSoundSettingsPacket(
    client,
    PacketGenerator.setSoundSettings(item, value),
    (data) => soundWriteReply(data, item, value),
    guard,
  );
};

/** Bind only this call's SDK protocol send to the packet exchange boundary. */
const bindProtocolSend = (
  protocol: NiimbotAbstractClient["protocol"],
  send: (packet: NiimbotPacket, timeoutMs?: number) => Promise<NiimbotPacket>,
): NiimbotAbstractClient["protocol"] => {
  const bound = Object.create(protocol) as NiimbotAbstractClient["protocol"];
  Object.defineProperty(bound, "send", {
    value: (packet: NiimbotPacket, timeoutMs?: number) => send(packet, timeoutMs),
    configurable: true,
    writable: true,
  });
  return bound;
};

const readAbortError = (signal: AbortSignal): Error => {
  const reason = signal.reason;
  if (reason instanceof Error) return reason;
  if (typeof reason === "string" && reason !== "") return new Error(reason);
  return new Error("Packet wait interrupted");
};

export const readAutoShutdownTime = async (
  client: NiimbotAbstractClient,
  guard?: RequestGuard,
): Promise<AutoShutdownTime> => {
  const hasGuard = guard?.signal !== undefined || guard?.check !== undefined;
  const hookedProtocolSend = client.protocol.send !== NiimbotProtocol.prototype.send;
  let value: AutoShutdownTime;
  if (hookedProtocolSend) {
    // Keep the currently installed protocol send wrapper so the session's
    // interruption protection still owns the request, and compose this read's
    // guard into that exchange instead of bypassing or replacing the hook.
    value = await withRequestGuard(
      client,
      hasGuard ? guard : undefined,
      () => client.protocol.getAutoShutDownTime(),
    );
  } else {
    const exchange = createPacketExchange(client, {
      signal: guard?.signal,
      check: guard?.check,
    });
    try {
      const protocol = client.protocol;
      const boundProtocol = bindProtocolSend(
        protocol,
        (packet, timeout) => exchange.proxy.sendPacketWaitResponse(
          packet,
          timeout ?? protocol.getPacketTimeout(),
        ),
      );
      value = await boundProtocol.getAutoShutDownTime();
    } finally {
      exchange.dispose();
    }
  }
  if (!isSupportedAutoShutdownTime(value)) {
    throw new Error(`Unexpected auto shutdown value ${value}`);
  }
  return value;
};

/**
 * Reuse the SDK setter's post-success notification. Its `setSoundEnabled`
 * updates `printerInfo.settings` and emits `printerinfofetched`, which the
 * dialog's printer-info store and the diagnostics JSON already listen to. The
 * filtered write above only replaces the reply wait, so a confirmed write must
 * still publish through that same normal path. The caller invokes this only
 * after the current session confirmed the write, so a retired session or an
 * unconfirmed/refused result never reaches it.
 */
export const publishSoundSetting = (
  client: NiimbotAbstractClient,
  item: SoundSettingsItemType,
  value: boolean,
): void => {
  const info = client.getPrinterInfo();
  if (item === SoundSettingsItemType.PowerSound) info.settings.powerSound = value;
  else info.settings.connectionSound = value;
  client.emit("printerinfofetched", new PrinterInfoFetchedEvent(info));
};

/**
 * Confirmed setting publication rule: sound writes publish through the SDK's
 * printer-info notification; the SDK auto-shutdown setter already publishes;
 * reset has no value notification.
 */
export const publishConfirmedSetting = (
  client: NiimbotAbstractClient,
  field: SettingField,
  value?: boolean | AutoShutdownDelay,
): void => {
  if (field === "powerSound") {
    publishSoundSetting(client, SoundSettingsItemType.PowerSound, Boolean(value));
  } else if (field === "connectionSound") {
    publishSoundSetting(client, SoundSettingsItemType.BluetoothConnectionSound, Boolean(value));
  }
};

export interface DeviceSettingExchangeGuardResolver {
  resolveGuard?: () => RequestGuard | undefined;
}

export interface DeviceSettingsReadHooks extends DeviceSettingExchangeGuardResolver {
  canContinue: () => boolean;
  onValue: (field: AdapterSettingReadField, value: boolean | ShutdownCode) => void;
  onError: (error: unknown) => void;
}

export interface DeviceSettingsReadSummary {
  readAny: boolean;
  failed: boolean;
}

type ReadStep =
  | { field: "powerSound"; run: (guard?: RequestGuard) => Promise<boolean> }
  | { field: "connectionSound"; run: (guard?: RequestGuard) => Promise<boolean> }
  | { field: "autoShutdownTime"; run: (guard?: RequestGuard) => Promise<AutoShutdownTime> };

/**
 * Read each value through the SDK protocol itself. `fetchPrinterInfo` swallows
 * individual setting failures and writes defaults into its snapshot, so only
 * these direct reads can prove that a value really came from the device.
 *
 * Each step checks `canContinue` before and after the read. A failed step
 * records its error and lets the remaining values stand as partial success.
 */
export const readDeviceSettingsProtocol = async (
  client: NiimbotAbstractClient,
  hooks: DeviceSettingsReadHooks,
): Promise<DeviceSettingsReadSummary> => {
  const steps: ReadStep[] = [
    {
      field: "powerSound",
      run: (guard) => readSoundEnabled(client, SoundSettingsItemType.PowerSound, guard),
    },
    {
      field: "connectionSound",
      run: (guard) => readSoundEnabled(client, SoundSettingsItemType.BluetoothConnectionSound, guard),
    },
    {
      field: "autoShutdownTime",
      run: (guard) => readAutoShutdownTime(client, guard),
    },
  ];

  let readAny = false;
  let failed = false;
  for (const step of steps) {
    if (!hooks.canContinue()) break;
    let guard: RequestGuard | undefined;
    let guardStopped = false;
    try {
      let resolved: RequestGuard | undefined;
      try {
        resolved = hooks.resolveGuard?.();
      } catch (error) {
        guardStopped = true;
        throw error;
      }
      if (resolved !== undefined) {
        const resolvedGuard = resolved;
        const originalCheck = resolvedGuard.check;
        guard = {
          signal: resolvedGuard.signal,
          check: originalCheck === undefined
            ? undefined
            : () => {
                try {
                  originalCheck.call(resolvedGuard);
                } catch (error) {
                  guardStopped = true;
                  throw error;
                }
              },
        };
      }
      const value = await step.run(guard);
      if (!hooks.canContinue()) break;
      // A synchronous or racing reply must not be published once this step's
      // guard has been cancelled or the session replaced.
      guard?.check?.();
      if (guard?.signal?.aborted) {
        guardStopped = true;
        throw readAbortError(guard.signal);
      }
      hooks.onValue(step.field, value);
      readAny = true;
    } catch (error) {
      if (!hooks.canContinue()) break;
      hooks.onError(error);
      failed = true;
      readAny = true;
      if (guardStopped || guard?.signal?.aborted) break;
    }
  }
  return { readAny, failed };
};

export interface DeviceSettingWriteOptions extends DeviceSettingExchangeGuardResolver {}

interface WriteCancellation {
  signal: AbortSignal;
  check: () => void;
  kind: () => InterruptionKind | undefined;
  dispose: () => void;
}

const interruptionKindOf = (value: unknown, fallback: InterruptionKind): InterruptionKind =>
  value === "cancelled" || value === "disconnected" || value === "timeout" ? value : fallback;

const guardAbortKind = (reason: unknown): InterruptionKind => {
  const explicit = interruptionKindOf(reason, "cancelled");
  if (explicit !== "cancelled" || reason === "cancelled") return explicit;
  if (reason instanceof ConnectionClosedError) return "disconnected";
  if (reason instanceof Error && /disconnect/i.test(reason.name)) return "disconnected";
  return "cancelled";
};

const interruptionError = (reason: unknown, fallback: string): Error => {
  if (reason instanceof Error) return reason;
  if (typeof reason === "string" && reason !== "") return new Error(reason);
  return new Error(fallback);
};

/**
 * Translate the adapter's CancelSignal and the session request guard into one
 * AbortSignal understood by createPacketExchange. The subscription and the
 * guard abort listener are released on cancellation and whenever the call
 * settles, including while an SDK mutex wait is still queued.
 */
const createWriteCancellation = (
  requestSignal: CancelSignal | undefined,
  guard: RequestGuard | undefined,
): WriteCancellation => {
  const controller = new AbortController();
  let cancelledKind: InterruptionKind | undefined;
  let disposed = false;
  let subscribed = false;
  let releaseSubscription: (() => void) | undefined;

  const releaseRequestListener = () => {
    if (!subscribed) return;
    subscribed = false;
    releaseSubscription?.();
    releaseSubscription = undefined;
  };

  const abort = (kind: InterruptionKind, reason: unknown, fallback: string) => {
    if (controller.signal.aborted) return;
    cancelledKind = kind;
    controller.abort(interruptionError(reason, fallback));
  };

  const onRequestCancel = () => {
    releaseRequestListener();
    abort(
      interruptionKindOf(requestSignal?.reason, "cancelled"),
      requestSignal?.reason ?? "cancelled",
      "Write cancelled",
    );
  };

  const onGuardAbort = () => {
    guard?.signal?.removeEventListener("abort", onGuardAbort);
    abort(
      guardAbortKind(guard?.signal?.reason),
      guard?.signal?.reason ?? "Session closed",
      "Session closed",
    );
  };

  if (requestSignal !== undefined) {
    if (requestSignal.aborted) {
      abort(
        interruptionKindOf(requestSignal.reason, "cancelled"),
        requestSignal.reason ?? "cancelled",
        "Write cancelled",
      );
    } else {
      const unsubscribe = requestSignal.subscribe(onRequestCancel);
      // A synchronous subscription may abort before returning its release
      // callback; do not keep that callback alive.
      if (controller.signal.aborted || disposed) unsubscribe();
      else {
        subscribed = true;
        releaseSubscription = unsubscribe;
      }
    }
  }

  if (guard?.signal !== undefined) {
    if (guard.signal.aborted) onGuardAbort();
    else guard.signal.addEventListener("abort", onGuardAbort, { once: true });
  }

  const abortedError = (): Error => {
    const reason = controller.signal.reason;
    return reason instanceof Error ? reason : new Error("Write interrupted");
  };

  return {
    signal: controller.signal,
    check: () => {
      if (controller.signal.aborted) throw abortedError();
      guard?.check?.();
      if (controller.signal.aborted) throw abortedError();
    },
    kind: () => cancelledKind,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      releaseRequestListener();
      guard?.signal?.removeEventListener("abort", onGuardAbort);
    },
  };
};

/** Bind only this call's SDK client setter to the exchange and its real emitter. */
const bindClientProtocol = (
  client: NiimbotAbstractClient,
  protocol: NiimbotAbstractClient["protocol"],
): NiimbotAbstractClient => {
  const bound = Object.create(client) as NiimbotAbstractClient;
  Object.defineProperty(bound, "protocol", {
    value: protocol,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(bound, "emit", {
    value: client.emit.bind(client),
    configurable: true,
    writable: true,
  });
  return bound;
};

const adapterErrorForNotSubmitted = (
  error: unknown,
  interruption: InterruptionKind | undefined,
): AdapterError => {
  const detail = `${error}`;
  if (error instanceof PrintError) {
    return {
      kind: "protocol",
      code: "write-not-started",
      detail,
      writeStarted: false,
    };
  }
  if (interruption !== undefined) {
    return {
      kind: interruption,
      code: interruption === "timeout" ? "packet-timeout" : interruption,
      detail,
      writeStarted: false,
    };
  }
  if (error instanceof ConnectionClosedError) {
    return {
      kind: "disconnected",
      code: "disconnected",
      detail,
      writeStarted: false,
    };
  }
  return {
    kind: "protocol",
    code: "write-not-started",
    detail,
    writeStarted: false,
  };
};

const adapterErrorForWriteFailure = (
  error: unknown,
  interruption: InterruptionKind | undefined,
): AdapterError => {
  const detail = `${error}`;
  if (error instanceof PrintError) {
    return {
      kind: "explicit-rejection",
      code: "device-rejected",
      detail,
      writeStarted: true,
    };
  }
  if (error instanceof Error && error.message.startsWith("Timeout waiting response")) {
    return {
      kind: "timeout",
      code: "packet-timeout",
      detail,
      writeStarted: true,
    };
  }
  if (interruption !== undefined) {
    return {
      kind: interruption,
      code: interruption === "timeout" ? "packet-timeout" : interruption,
      detail,
      writeStarted: true,
    };
  }
  if (error instanceof ConnectionClosedError) {
    return {
      kind: "disconnected",
      code: "disconnected",
      detail,
      writeStarted: true,
    };
  }
  return {
    kind: "protocol",
    code: "write-unconfirmed",
    detail,
    writeStarted: true,
  };
};

const rejectedOutcome = <F extends SettingField>(
  field: F,
  guard: OperationGuard,
  error: AdapterError,
): SettingWriteOutcome => ({
  field,
  guard,
  status: "explicitly-rejected",
  boundary: "write-started",
  error,
} as SettingWriteOutcome);

const notSubmittedOutcome = <F extends SettingField>(
  field: F,
  guard: OperationGuard,
  error: AdapterError,
): SettingWriteOutcome => ({
  field,
  guard,
  status: "not-submitted",
  boundary: "not-submitted",
  error,
} as SettingWriteOutcome);

const unconfirmedOutcome = <F extends SettingField>(
  field: F,
  guard: OperationGuard,
  error: AdapterError,
): SettingWriteOutcome => ({
  field,
  guard,
  status: "unconfirmed",
  boundary: "write-started",
  error,
} as SettingWriteOutcome);

/**
 * Execute one settings write/reset through its SDK command and classify the
 * result against the real transport write boundary observed by the packet
 * exchange.
 *
 * Before the transport write begins, cancellation (request signal or session
 * guard) and guard rejection produce "not-submitted" without sending bytes.
 * Once the transport write begins, cancellation, timeout, disconnect or a
 * transport error keeps the possible-delivery fact as "unconfirmed". An
 * explicit device refusal (PrintError, including In_NotSupported) remains
 * "explicitly-rejected". Every exchange disposes its listener and timer, and
 * the per-call signal subscription is released on every path.
 */
export const writeDeviceSettingProtocol = async (
  client: NiimbotAbstractClient,
  request: SettingWriteRequest,
  options: DeviceSettingWriteOptions = {},
): Promise<SettingWriteOutcome> => {
  const { guard, field } = request;

  if (request.signal?.aborted) {
    const reason = request.signal.reason;
    return notSubmittedOutcome(
      field,
      guard,
      adapterErrorForNotSubmitted(
        interruptionError(reason ?? "cancelled", "Write cancelled"),
        interruptionKindOf(reason, "cancelled"),
      ),
    );
  }

  let cancellation: WriteCancellation | undefined;
  let exchange: ReturnType<typeof createPacketExchange> | undefined;
  let sdkInvoked = false;
  let writeStarted = false;

  try {
    const resolvedGuard = options.resolveGuard?.();
    cancellation = createWriteCancellation(request.signal, resolvedGuard);
    if (cancellation.signal.aborted) {
      const reason = cancellation.signal.reason;
      return notSubmittedOutcome(
        field,
        guard,
        adapterErrorForNotSubmitted(
          reason instanceof Error ? reason : new Error("Write interrupted"),
          cancellation.kind(),
        ),
      );
    }
    cancellation.check();

    const timeoutMs = client.protocol.getPacketTimeout();
    const accepts = field === "powerSound"
      ? (reply: NiimbotPacket) => soundWriteReply(reply.data, SoundSettingsItemType.PowerSound, request.value)
      : field === "connectionSound"
        ? (reply: NiimbotPacket) => soundWriteReply(
          reply.data,
          SoundSettingsItemType.BluetoothConnectionSound,
          request.value,
        )
        : undefined;
    exchange = createPacketExchange(client, {
      signal: cancellation.signal,
      check: cancellation.check,
      accepts: accepts === undefined
        ? undefined
        : (reply) => reply.command !== ResponseCommandId.In_SoundSettings || accepts(reply),
      onWriteStart: () => { writeStarted = true; },
    });
    const proxy = exchange.proxy;
    sdkInvoked = true;

    switch (request.field) {
      case "powerSound":
        await proxy.sendPacketWaitResponse(
          PacketGenerator.setSoundSettings(SoundSettingsItemType.PowerSound, request.value),
          timeoutMs,
        );
        return {
          field: "powerSound",
          guard,
          status: "confirmed",
          boundary: "write-started",
          value: request.value,
        };
      case "connectionSound":
        await proxy.sendPacketWaitResponse(
          PacketGenerator.setSoundSettings(SoundSettingsItemType.BluetoothConnectionSound, request.value),
          timeoutMs,
        );
        return {
          field: "connectionSound",
          guard,
          status: "confirmed",
          boundary: "write-started",
          value: request.value,
        };
      case "autoShutdownTime": {
        const sdkValue = autoShutdownDelayToSdk(request.value);
        const protocol = client.protocol;
        const boundProtocol = bindProtocolSend(
          protocol,
          (packet, timeout) => proxy.sendPacketWaitResponse(packet, timeout ?? protocol.getPacketTimeout()),
        );
        const boundClient = bindClientProtocol(client, boundProtocol);
        await client.setAutoShutdownTime.call(boundClient, sdkValue);
        return {
          field: "autoShutdownTime",
          guard,
          status: "confirmed",
          boundary: "write-started",
          value: request.value,
        };
      }
      case "reset": {
        const protocol = client.protocol;
        const boundProtocol = bindProtocolSend(
          protocol,
          (packet, timeout) => proxy.sendPacketWaitResponse(packet, timeout ?? protocol.getPacketTimeout()),
        );
        await protocol.printerReset.call(boundProtocol);
        return {
          field: "reset",
          guard,
          status: "confirmed",
          boundary: "write-started",
        };
      }
    }
  } catch (error) {
    const interruption = cancellation?.kind();
    if (!sdkInvoked) {
      return notSubmittedOutcome(
        field,
        guard,
        adapterErrorForNotSubmitted(error, interruption),
      );
    }
    if (error instanceof PrintError) {
      return rejectedOutcome(field, guard, adapterErrorForWriteFailure(error, interruption));
    }
    if (!writeStarted) {
      return notSubmittedOutcome(
        field,
        guard,
        adapterErrorForNotSubmitted(error, interruption),
      );
    }
    return unconfirmedOutcome(field, guard, adapterErrorForWriteFailure(error, interruption));
  } finally {
    exchange?.dispose();
    cancellation?.dispose();
  }
};
