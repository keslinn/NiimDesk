/**
 * Connection lifecycle runtime for the three printer transports.
 *
 * This module owns client creation/instrumentation shared by every attempt,
 * device selection and cleanup, session ownership, handshake rejection,
 * heartbeat and disconnect events, close deduplication, failed-close recovery
 * and explicit retries. Svelte stores, UI copy and business state publication
 * stay in the entry module through the injected host callbacks.
 */
import {
  ConnectResult,
  DisconnectEvent,
  HeartbeatFailedEvent,
  HeartbeatEvent,
  NiimbotBluetoothClient,
  NiimbotSerialClient,
  PacketReceivedEvent,
  PacketSentEvent,
  PrinterInfoFetchedEvent,
  RequestCommandId,
  ResponseCommandId,
  RfidInfoFetchedEvent,
  Utils,
  type CombinedRfidInfo,
  type HeartbeatData,
  type NiimbotAbstractClient,
  type PrinterInfo,
} from "@mmote/niimbluelib";
import type { AdapterTransportKind, SessionCloseResult } from "./connection";
import type { AdapterError, CancelController, CancelSignal, InterruptionKind } from "./core";
import {
  ConnectionFlowError,
  connectionFailureFromError,
  errorText,
  type ConnectionFailure,
  type ConnectionText,
} from "./connection-failures";
import {
  BrowserPickerCancelled,
  cleanupOwnedHandle,
  connectSelected,
  markNativeReleased,
  nativeCleanupSettled,
  ownedPending,
  releaseNativeOwned,
  requestConfiguredNativeDevice,
  requestOwnedBluetoothDevice,
  requestOwnedNativeDevice,
  requestSerialPortOwned,
  visibleDeviceName,
  type OwnedBluetoothDevice,
  type OwnedHandle,
  type OwnedNativeDevice,
  type OwnedSerialPort,
} from "./devices";

export type ConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "disconnecting"
  | "error";

/** Result of the latest close started for one session (settled or in flight). */
export type CloseOutcome = {
  seq: number;
  settled: boolean;
  error: unknown | undefined;
  /** AD01 connection-contract view of the same close result. */
  result?: SessionCloseResult;
  promise: Promise<void>;
};

export interface ConnectionSessionCore {
  readonly client: NiimbotAbstractClient;
  readonly transport: AdapterTransportKind;
  /** Ends even when the job's own cancellation signal had already fired. */
  readonly closed: AbortController;
  readonly cancel: CancelController;
  /** A disconnect arrived while this session was still handshaking. */
  lostDuringHandshake: boolean;
  detach: () => void;
  close: () => Promise<void>;
  /** Explicit user recovery: starts a fresh close even after a failed one. */
  recoverClose: () => Promise<void>;
  /** Started shutting down: no business operation or old event may apply. */
  terminating: boolean;
  retired: boolean;
  closeSeq: number;
  lastClose: CloseOutcome | undefined;
  /** Browser object chosen for this attempt, used for early failures. */
  owned: OwnedHandle;
  /** App decision retained when the SDK wraps its rejection into a new Error. */
  appFailure?: ConnectionFailure;
}

export type ManagedConnectionSession<TExtra extends object = Record<string, never>> =
  ConnectionSessionCore & TExtra;

export interface ConnectionHost<TExtra extends object = Record<string, never>> {
  getState(): ConnectionState;
  setState(state: ConnectionState): void;
  isPrintIdle(): boolean;
  isTransportAvailable(type: AdapterTransportKind): boolean;
  clearPrinterFields(): void;
  clearConnectionError(): void;
  publishConnectionError(raw: string): void;
  publishConnectionFailure(raw: string, failure: ConnectionFailure): void;
  onSessionActivated(session: ManagedConnectionSession<TExtra>): void;
  onSessionRetired(session: ManagedConnectionSession<TExtra>, wasCurrent: boolean): void;
  abortActivePrint(client: NiimbotAbstractClient): void;
  createDisconnectedError(): Error;
  onSessionConnected(
    session: ManagedConnectionSession<TExtra>,
    name: string | undefined,
    heartbeatAutoStart: boolean,
  ): void;
  onPrinterInfoFetched(session: ManagedConnectionSession<TExtra>, info: PrinterInfo): void;
  onRfidInfoFetched(session: ManagedConnectionSession<TExtra>, info: CombinedRfidInfo): void;
  onHeartbeat(data: HeartbeatData): void;
  setHeartbeatRunning(value: boolean): void;
  configureClient?(client: NiimbotAbstractClient): void;
  createSessionState?(): TExtra;
  /** Install pending SDK hooks (request proxy, firmware hooks) on this session. */
  installClientHooks?(session: ManagedConnectionSession<TExtra>): void;
}

export interface ConnectionRuntimeOptions<TExtra extends object = Record<string, never>> {
  instantiateClient(type: AdapterTransportKind): NiimbotAbstractClient;
  text: ConnectionText;
  host: ConnectionHost<TExtra>;
}

export interface ConnectionRuntime<TExtra extends object = Record<string, never>> {
  getCurrentSession(): ManagedConnectionSession<TExtra> | undefined;
  getCurrentClient(): NiimbotAbstractClient | undefined;
  isBusy(): boolean;
  isClientRetired(client: NiimbotAbstractClient): boolean;
  connect(request: { transport: AdapterTransportKind; deviceId?: string }): Promise<void>;
  disconnect(): Promise<void>;
  recoverConnection(): Promise<boolean>;
  startHeartbeat(): boolean;
  stopHeartbeat(): boolean;
}

const heartbeatAutoStart = (target: NiimbotAbstractClient): boolean =>
  typeof target.getHeartbeatAutoStart === "function" ? target.getHeartbeatAutoStart() : false;

const createCancelController = (
  closed: AbortController,
  reasonFor: (reason: InterruptionKind | undefined) => Error,
): CancelController => {
  let cancelledReason: InterruptionKind | undefined;
  const listeners = new Set<() => void>();
  const onAbort = () => {
    for (const listener of [...listeners]) listener();
  };
  closed.signal.addEventListener("abort", onAbort, { once: true });

  const signal: CancelSignal = {
    get aborted() {
      return closed.signal.aborted;
    },
    get reason() {
      return cancelledReason;
    },
    subscribe(listener: () => void) {
      if (closed.signal.aborted) {
        listener();
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    signal,
    cancel(reason?: InterruptionKind) {
      if (closed.signal.aborted) return;
      cancelledReason = reason ?? "disconnected";
      closed.abort(reasonFor(cancelledReason));
    },
  };
};

const stockSerialDisconnect = NiimbotSerialClient.prototype.disconnect;
const stockBluetoothDisconnect = NiimbotBluetoothClient.prototype.disconnect;

/**
 * 0.50.1's disconnect methods await waitPacketExchangesFinish() before
 * releasing the transport. That yields even with no exchange and blocks up to a
 * second while an interrupted write still owns the SDK mutex. The app session
 * owns interruption and its existing close contract starts releasing/blocking
 * the transport immediately; keep the SDK 0.50.1 teardown below minus that wait.
 * A mocked or patched disconnect remains authoritative.
 */
const immediateSdkDisconnect = (target: NiimbotAbstractClient): (() => Promise<void>) | undefined => {
  const current = target.disconnect;
  if (current !== stockSerialDisconnect && current !== stockBluetoothDisconnect) return undefined;
  if (target instanceof NiimbotSerialClient && current === stockSerialDisconnect) {
    return async () => {
      target.stopHeartbeat();
      const state = target as unknown as {
        port?: { close(): Promise<void> };
        writer?: { releaseLock(): void };
        reader?: { releaseLock(): void };
      };
      if (state.writer !== undefined) state.writer.releaseLock();
      if (state.reader !== undefined) state.reader.releaseLock();
      if (state.port !== undefined) {
        await state.port.close();
        target.emit("disconnect", new DisconnectEvent());
      }
      state.port = undefined;
      state.writer = undefined;
    };
  }
  if (target instanceof NiimbotBluetoothClient && current === stockBluetoothDisconnect) {
    return async () => {
      target.stopHeartbeat();
      const state = target as unknown as {
        gattServer?: { disconnect(): void };
        channel?: unknown;
      };
      state.gattServer?.disconnect();
      state.gattServer = undefined;
      state.channel = undefined;
    };
  }
  return undefined;
};

const requireAcceptedHandshake = (code: ConnectResult, text: ConnectionText): void => {
  switch (code) {
    case ConnectResult.Connected:
    case ConnectResult.ConnectedNew:
    case ConnectResult.ConnectedV3:
      return;
    case ConnectResult.Disconnect:
      throw new ConnectionFlowError(
        { code: "handshake-disconnect", handshakeCode: code },
        text.handshakeDisconnect(code),
      );
    case ConnectResult.FirmwareErrors:
      throw new ConnectionFlowError(
        { code: "handshake-firmware", handshakeCode: code },
        text.handshakeFirmware(code),
      );
    default:
      throw new ConnectionFlowError(
        { code: "handshake-unknown", handshakeCode: code },
        text.handshakeUnknown(code),
      );
  }
};

const describeCleanupFailure = (
  primary: string,
  closeError: unknown | undefined,
  resourceError: unknown | undefined,
): string => {
  let message = primary;
  if (closeError !== undefined) message += `; cleanup failed: ${closeError}`;
  if (resourceError !== undefined) message += `; transport cleanup failed: ${resourceError}`;
  return message;
};

const closeResultFromError = (error: unknown | undefined): SessionCloseResult => {
  if (error === undefined) return { closed: true, recoverable: false };
  const cleanupError: AdapterError = {
    kind: "cleanup",
    detail: `${error}`,
    writeStarted: false,
  };
  return { closed: false, cleanupError, recoverable: true };
};

export function createConnectionRuntime<TExtra extends object = Record<string, never>>(
  options: ConnectionRuntimeOptions<TExtra>,
): ConnectionRuntime<TExtra> {
  const { text, host } = options;
  const retiredClients = new WeakSet<NiimbotAbstractClient>();

  let session: ManagedConnectionSession<TExtra> | undefined;
  /** Retained only to retry a failed close; never used for printing. */
  let recoverySession: ManagedConnectionSession<TExtra> | undefined;
  let connectInFlight: Promise<void> | undefined;
  let disconnectInFlight: Promise<void> | undefined;
  let recoveryInFlight: Promise<boolean> | undefined;
  /** True from the moment an app-initiated close starts, before its promise is
   *  recorded, so a disconnect emitted synchronously by the close is ignored. */
  let closeInProgress = false;

  const releaseOwnedIfSettled = (s: ManagedConnectionSession<TExtra>): void => {
    if (s.owned !== undefined && !ownedPending(s.owned)) s.owned.release();
  };

  /** Invalidate a session: detach app listeners so no late event can revive it. */
  const retireSession = (s: ManagedConnectionSession<TExtra>): void => {
    if (s.retired) return;
    retiredClients.add(s.client);
    s.retired = true;
    s.cancel.cancel("disconnected");
    s.detach();
    const wasCurrent = session === s;
    if (wasCurrent) session = undefined;
    if (recoverySession === s) recoverySession = undefined;
    // A firmware upload belongs to exactly this connection. Its pending SDK
    // promise may still resolve later; clear the token now so that result can
    // never look like the new session's success.
    host.onSessionRetired(s, wasCurrent);
  };

  /** Release a session that the transport dropped unexpectedly. */
  const releaseLostSession = async (s: ManagedConnectionSession<TExtra>): Promise<void> => {
    host.setState("disconnecting");
    await s.close();
  };

  /**
   * Attach the app listeners of one session and return a detach function. Every
   * listener checks that its session is still current, and retired sessions are
   * detached, so stale events cannot fill the UI after a close or unplug.
   */
  const attachClientListeners = (s: ManagedConnectionSession<TExtra>): (() => void) => {
    const c = s.client;
    const isCurrent = () => session === s;

    const onPrinterInfoFetched = (e: PrinterInfoFetchedEvent) => {
      if (!isCurrent()) return;
      host.onPrinterInfoFetched(s, e.info);
    };

    const onRfidInfoFetched = (e: RfidInfoFetchedEvent) => {
      if (!isCurrent()) return;
      host.onRfidInfoFetched(s, e.info);
    };

    const onDisconnect = (_e: DisconnectEvent) => {
      if (!isCurrent()) return;
      // The close operation owns the transition while one is running; while
      // handshaking, the in-flight connect operation owns the final state.
      if (closeInProgress || s.terminating) return;
      if (host.getState() === "connecting") {
        s.lostDuringHandshake = true;
        return;
      }
      if (host.getState() === "disconnecting" || host.getState() === "error") return;

      // Unexpected loss: own the print interrupt first, then retire so no late
      // event revives the session or lets the old wait publish success.
      host.abortActivePrint(s.client);
      retireSession(s);
      host.clearPrinterFields();
      void releaseLostSession(s);
    };

    const onHeartbeat = (e: HeartbeatEvent) => {
      if (!isCurrent() || s.terminating) return;
      host.onHeartbeat(e.data);
    };

    // The SDK's own connect listener starts the timer when auto-start is on.
    // Its `isHeartbeatStarted` getter is inverted in 0.50.1, so track the
    // documented start/stop points instead of trusting that getter.
    const onConnect = () => {
      if (!isCurrent() || s.terminating) return;
      host.setHeartbeatRunning(heartbeatAutoStart(c));
    };

    // The SDK disconnects by itself after getHeartbeatMaxFails() failures.
    const onHeartbeatFailed = (e: HeartbeatFailedEvent) => {
      if (!isCurrent() || s.terminating) return;
      console.warn(`Heartbeat failed ${e.failedAttempts}/${c.getHeartbeatMaxFails()}`);
      if (c.getHeartbeatMaxFails() > 0 && e.failedAttempts >= c.getHeartbeatMaxFails()) {
        host.setHeartbeatRunning(false);
      }
    };

    // Diagnostics must never change behaviour: a stripped test double may not
    // expose toBytes(), and logging must not turn that into a packet failure.
    const packetHex = (packet: { toBytes?: () => Uint8Array }): string => {
      try {
        return typeof packet.toBytes === "function" ? Utils.bufToHex(packet.toBytes()) : "";
      } catch {
        return "";
      }
    };

    const onPacketSent = (e: PacketSentEvent) => {
      console.log(`>> ${packetHex(e.packet)} (${RequestCommandId[e.packet.command]})`);
    };

    const onPacketReceived = (e: PacketReceivedEvent) => {
      console.log(`<< ${packetHex(e.packet)} (${ResponseCommandId[e.packet.command]})`);
    };

    c.on("printerinfofetched", onPrinterInfoFetched);
    c.on("rfidinfofetched", onRfidInfoFetched);
    c.on("disconnect", onDisconnect);
    c.on("connect", onConnect);
    c.on("heartbeat", onHeartbeat);
    c.on("heartbeatfailed", onHeartbeatFailed);
    // NiimBlue logs every packet at the client level for both directions. Keep
    // the same always-on diagnostic timing; the raw lines stay untranslated.
    c.on("packetsent", onPacketSent);
    c.on("packetreceived", onPacketReceived);

    return () => {
      c.off("printerinfofetched", onPrinterInfoFetched);
      c.off("rfidinfofetched", onRfidInfoFetched);
      c.off("disconnect", onDisconnect);
      c.off("connect", onConnect);
      c.off("heartbeat", onHeartbeat);
      c.off("heartbeatfailed", onHeartbeatFailed);
      c.off("packetsent", onPacketSent);
      c.off("packetreceived", onPacketReceived);
    };
  };

  /**
   * Create one session for one attempt. The SDK's own close calls (the cleanup
   * at the start of connect and the negotiate failure cleanup) are routed
   * through the same per-instance operation as the app. Every close records its
   * outcome on the session, so the connect attempt can consume a close the SDK
   * already finished without starting another one.
   */
  const createSession = (type: AdapterTransportKind): ManagedConnectionSession<TExtra> => {
    const c = options.instantiateClient(type);
    // NiimBlue applies the persisted packet interval when it constructs a client
    // (`initClient`), not live while a session is running. This editor makes a
    // fresh client per connection attempt, so the next connection picks up the
    // current preference while nothing in flight is changed.
    host.configureClient?.(c);
    const originalDisconnect = immediateSdkDisconnect(c) ?? c.disconnect.bind(c);

    const closed = new AbortController();
    const cancel = createCancelController(closed, () => host.createDisconnectedError());
    const core: ConnectionSessionCore = {
      client: c,
      transport: type,
      closed,
      cancel,
      lostDuringHandshake: false,
      detach: () => undefined,
      close: () => Promise.resolve(),
      recoverClose: () => Promise.resolve(),
      terminating: false,
      retired: false,
      closeSeq: 0,
      lastClose: undefined,
      owned: undefined,
    };
    const s = Object.assign(core, host.createSessionState?.() ?? ({} as TExtra)) as ManagedConnectionSession<TExtra>;

    const negotiateHandler = c.protocol.connectNegotiate;
    c.protocol.connectNegotiate = async () => {
      try {
        const reply = await negotiateHandler.call(c.protocol);
        requireAcceptedHandshake(reply.connectResult, text);
        return reply;
      } catch (error) {
        // The SDK turns this rejection into a plain Error with the message
        // interpolated. Keep the app decision on the session while we still
        // have the typed error; never re-derive it from the wrapped text.
        if (s.appFailure === undefined) s.appFailure = connectionFailureFromError(error);
        throw error;
      }
    };

    // Pending-response proxy and firmware hooks stay in the business module;
    // they are installed here before the session is connected.
    host.installClientHooks?.(s);

    const startClose = (terminal: boolean): Promise<void> => {
      const seq = s.closeSeq + 1;
      s.closeSeq = seq;
      const outcome: CloseOutcome = { seq, settled: false, error: undefined, promise: Promise.resolve() };
      s.lastClose = outcome;
      // The SDK only knows its device id after service discovery. A resolving
      // close therefore proves the physical release only when the client was
      // connected before the close started; otherwise this attempt's own id
      // still has to be released below.
      const native = s.owned?.kind === "native-ble" ? s.owned : undefined;
      const nativeSdkConnected = native !== undefined && c.isConnected();

      const promise = (async () => {
        let closeError: unknown;
        try {
          await originalDisconnect();
        } catch (error) {
          closeError = error;
        }

        if (closeError === undefined && nativeSdkConnected) markNativeReleased(native);

        if (terminal && native !== undefined) {
          // Even a resolving SDK close can leave the native link up (its id was
          // never saved, or stopNotifications rejected before its disconnect).
          // Release exactly this attempt's device; a successful fallback makes
          // the physical cleanup complete, while a failure keeps recovery open.
          const releaseError = await releaseNativeOwned(native);
          if (closeError !== undefined && releaseError === undefined) {
            console.warn(`Native BLE close recovered after: ${closeError}`);
            closeError = undefined;
          } else if (releaseError !== undefined) {
            closeError = closeError === undefined
              ? releaseError
              : new AggregateError([closeError, releaseError], `${closeError}; transport cleanup failed: ${releaseError}`);
          }
        }

        outcome.settled = true;
        outcome.error = closeError;
        outcome.result = closeResultFromError(closeError);
        if (terminal) finishTermination(s, closeError);
        // Terminal closes resolve for their callers (the SDK's own timer chain
        // awaits them); the outcome is read from the session instead. Attempt
        // cleanups still reject so the connect attempt sees the failure.
        if (closeError !== undefined && !terminal) throw closeError;
      })();
      // Fire-and-forget SDK cleanup must not surface as an unhandled rejection.
      promise.catch(() => undefined);
      outcome.promise = promise;
      return promise;
    };

    const close = (): Promise<void> => {
      const inFlight = s.lastClose;
      if (inFlight !== undefined && !inFlight.settled) return inFlight.promise;

      // A session that already terminated never starts another automatic close.
      // Late SDK calls (for example a second heartbeat failure) observe the
      // recorded result; only the explicit recovery entry may close again.
      if (s.terminating) return inFlight?.promise ?? Promise.resolve();

      const state = host.getState();
      const terminal = state === "connected" || state === "disconnecting" || state === "error";
      if (terminal) beginTermination(s);
      return startClose(terminal);
    };

    const recoverClose = (): Promise<void> => startClose(true);

    // Public method on the instance: the SDK's internal calls share this close.
    c.disconnect = close;
    s.close = close;
    s.recoverClose = recoverClose;
    s.detach = attachClientListeners(s);
    return s;
  };

  /**
   * A connected session is shutting down (user close, unplug or the SDK's own
   * heartbeat-threshold disconnect). Business operations and old events stop
   * here, before the close settles.
   */
  function beginTermination(s: ManagedConnectionSession<TExtra>): void {
    if (s.terminating) return;
    s.terminating = true;
    host.abortActivePrint(s.client);
    // Only the session that owns the UI may change its state.
    const ownsUi = session === s || session === undefined;
    retireSession(s);
    if (!ownsUi) return;
    host.clearPrinterFields();
    if (host.getState() === "connected") host.setState("disconnecting");
  }

  /** Record the outcome of a terminal close and expose it through the UI. */
  function finishTermination(s: ManagedConnectionSession<TExtra>, error: unknown | undefined): void {
    if (!s.terminating) return;
    // A newer active session owns the UI now; a retired session's late close
    // must not touch its device fields, error, recovery handle or print access.
    if (session !== undefined && session !== s) return;
    if (error === undefined) {
      if (recoverySession === s) recoverySession = undefined;
      host.clearPrinterFields();
      host.setState("disconnected");
      host.clearConnectionError();
      releaseOwnedIfSettled(s);
      return;
    }
    recoverySession = s;
    host.clearPrinterFields();
    host.setState("disconnected");
    host.setState("error");
    host.publishConnectionError(`${error}`);
    releaseOwnedIfSettled(s);
  }

  /**
   * Outcome of the close started during one connect attempt, including a close
   * the SDK already finished. Never starts a second close for that attempt.
   */
  const awaitCloseSince = async (
    s: ManagedConnectionSession<TExtra>,
    baseline: number,
  ): Promise<unknown | undefined> => {
    const latest = s.lastClose;
    // The first close after the baseline is the SDK's pre-clean, which runs
    // before the new port exists. Only a later close can be the SDK's cleanup of
    // resources acquired afterwards; its result (even a fast one) is reused.
    if (latest !== undefined && latest.seq > baseline + 1) {
      try {
        await latest.promise;
      } catch {
        // The failure is recorded on the outcome.
      }
      return latest.error;
    }

    // The SDK only pre-cleaned (or did not close): this attempt may still hold
    // the port, writer or reader, so run one actual cleanup and wait for it.
    try {
      await s.close();
      return s.lastClose?.error;
    } catch (error) {
      return error;
    }
  };

  const connect = async (request: { transport: AdapterTransportKind; deviceId?: string }): Promise<void> => {
    const { transport: type, deviceId } = request;
    // One operation at a time: repeated clicks during a handshake return the
    // same promise, and nothing may start while a close or recovery is settling.
    if (connectInFlight !== undefined) return connectInFlight;
    if (disconnectInFlight !== undefined || closeInProgress || recoveryInFlight !== undefined) return;
    if (host.getState() !== "disconnected" || !host.isPrintIdle()) return;

    if (!host.isTransportAvailable(type)) {
      host.clearPrinterFields();
      host.setState("disconnected");
      host.publishConnectionFailure(text.noTransport, { reason: { code: "no-transport" } });
      throw new Error(text.noTransport);
    }

    // A finished session is retired already; never reuse one as a new attempt.
    if (session !== undefined) {
      const stale = session;
      retireSession(stale);
      void stale.close().catch(() => undefined);
    }

    const next = createSession(type);
    session = next;
    host.onSessionActivated(next);
    host.setState("connecting");

    // The SDK closes the previous port first (pre-clean) and can close again
    // from its handshake failure cleanup. Record where this attempt starts so
    // its cleanup can reuse an already-started close instead of retrying it.
    const closeBaseline = next.closeSeq;

    const attempt = (async () => {
      try {
        // The picker (or the configured native id) is resolved before the SDK
        // handshake and exactly once. Its result stays in this session and is
        // handed to the SDK through authorizedDevice/authorizedPort/deviceId; no
        // global method changes. The native handle keeps the picker's name too.
        let owned: OwnedSerialPort | OwnedBluetoothDevice | OwnedNativeDevice | undefined;
        try {
          if (type === "capacitor-ble") {
            owned = deviceId !== undefined
              ? await requestConfiguredNativeDevice(deviceId, text)
              : await requestOwnedNativeDevice(text);
          } else {
            owned = type === "bluetooth"
              ? await requestOwnedBluetoothDevice(next.client, text)
              : await requestSerialPortOwned(text);
          }
          next.owned = owned;
        } catch (error) {
          const current = session === next;
          next.owned?.release();
          retireSession(next);
          if (current) {
            host.clearPrinterFields();
            host.setState("disconnected");
            if (error instanceof BrowserPickerCancelled) {
              host.clearConnectionError();
              return;
            }
            const failure = connectionFailureFromError(error);
            host.publishConnectionFailure(`${error}`, failure ?? { detail: `${error}` });
          }
          throw error;
        }

        try {
          const info = await connectSelected(type, next.client, owned);

          if (next.lostDuringHandshake || !next.client.isConnected()) {
            // A dropped handshake may still resolve late; close it (joining any
            // SDK-initiated close) and require a fresh user click.
            const closeError = await awaitCloseSince(next, closeBaseline);
            const resourceError = await cleanupOwnedHandle(next.owned);
            const current = session === next;
            retireSession(next);
            releaseOwnedIfSettled(next);
            const cleanupFailed = resourceError !== undefined ||
              (closeError !== undefined && !nativeCleanupSettled(next.owned));
            if (current) {
              host.clearPrinterFields();
              host.setState("disconnected");
              if (cleanupFailed) {
                recoverySession = next;
                host.setState("error");
                host.publishConnectionFailure(
                  describeCleanupFailure(text.lostDuringSetupPrimary, closeError, resourceError),
                  {
                    reason: { code: "lost-during-setup" },
                    closeError: errorText(closeError),
                    resourceError: errorText(resourceError),
                  },
                );
              } else {
                host.publishConnectionFailure(
                  text.lostDuringSetup,
                  { reason: { code: "lost-during-setup" } },
                );
              }
            }
            return;
          }

          if (session !== next) {
            await awaitCloseSince(next, closeBaseline);
            await cleanupOwnedHandle(next.owned);
            retireSession(next);
            return;
          }

          requireAcceptedHandshake(info.result, text);
          const name = visibleDeviceName(info, next.owned);
          host.onSessionConnected(next, name, heartbeatAutoStart(next.client));
          host.clearConnectionError();
          host.setState("connected");
        } catch (error) {
          // The SDK may already have closed from its own failure cleanup. Reuse
          // that result: a fast rejection must not be retried implicitly.
          const closeError = await awaitCloseSince(next, closeBaseline);
          const resourceError = await cleanupOwnedHandle(next.owned);
          const current = session === next;
          retireSession(next);
          releaseOwnedIfSettled(next);
          const cleanupFailed = resourceError !== undefined ||
            (closeError !== undefined && !nativeCleanupSettled(next.owned));
          if (current) {
            host.clearPrinterFields();
            host.setState("disconnected");
            if (cleanupFailed) {
              recoverySession = next;
              host.setState("error");
              const failure = connectionFailureFromError(error) ?? next.appFailure;
              host.publishConnectionFailure(
                describeCleanupFailure(`${error}`, closeError, resourceError),
                {
                  ...(failure ?? { detail: `${error}` }),
                  closeError: errorText(closeError),
                  resourceError: errorText(resourceError),
                },
              );
            } else {
              const failure = connectionFailureFromError(error) ?? next.appFailure;
              if (failure === undefined) host.publishConnectionError(`${error}`);
              else host.publishConnectionFailure(`${error}`, failure);
            }
          }
          throw error;
        }
      } finally {
        // The attempt owns connectInFlight until selection and connection end.
        connectInFlight = undefined;
      }
    })();

    connectInFlight = attempt;
    return attempt;
  };

  const disconnect = async (): Promise<void> => {
    if (host.getState() === "error") {
      await recoverConnection();
      return;
    }
    // Reuse the close already in flight: a second click must not release the
    // serial locks or close the port twice.
    if (disconnectInFlight !== undefined) return disconnectInFlight;
    if (closeInProgress || recoveryInFlight !== undefined) return;
    if (connectInFlight !== undefined) return;

    const current = session;
    if (current === undefined || host.getState() === "disconnected") return;

    host.setState("disconnecting");
    closeInProgress = true;

    const closing = (async () => {
      try {
        await current.close();
        const outcome = current.lastClose;
        const failure = outcome?.result?.recoverable ? outcome.error : undefined;
        // The close outcome is surfaced to the calling UI, which still needs
        // the failure even though terminal closes resolve for the SDK.
        if (failure !== undefined) throw failure;
      } finally {
        closeInProgress = false;
        disconnectInFlight = undefined;
      }
    })();

    disconnectInFlight = closing;
    return closing;
  };

  /**
   * Retry the failed shutdown of the retained handle. Only after this succeeds
   * are the SDK resources released, so the user may connect again; nothing
   * reconnects in the background.
   */
  const recoverConnection = async (): Promise<boolean> => {
    if (recoveryInFlight !== undefined) return recoveryInFlight;
    if (host.getState() !== "error") return false;

    const retained = recoverySession;
    if (retained === undefined) {
      host.clearPrinterFields();
      host.setState("disconnected");
      host.clearConnectionError();
      return true;
    }

    const task = (async () => {
      try {
        await retained.recoverClose();
        const closeOutcome = retained.lastClose;
        const closeFailure = closeOutcome?.result?.recoverable ? closeOutcome.error : undefined;
        const resourceFailure = await cleanupOwnedHandle(retained.owned);
        if (closeFailure !== undefined || resourceFailure !== undefined) {
          recoverySession = retained;
          host.setState("error");
          host.publishConnectionFailure(
            describeCleanupFailure(text.recoveryFailed, closeFailure, resourceFailure),
            {
              reason: { code: "recovery-failed" },
              closeError: errorText(closeFailure),
              resourceError: errorText(resourceFailure),
            },
          );
          releaseOwnedIfSettled(retained);
          return false;
        }
        if (recoverySession === retained) recoverySession = undefined;
        releaseOwnedIfSettled(retained);
        host.clearPrinterFields();
        host.setState("disconnected");
        host.clearConnectionError();
        return true;
      } catch (error) {
        host.publishConnectionError(`${error}`);
        return false;
      } finally {
        recoveryInFlight = undefined;
      }
    })();

    recoveryInFlight = task;
    return task;
  };

  const startHeartbeat = (): boolean => {
    const current = session;
    if (current === undefined || current.terminating || current.retired) return false;
    current.client.startHeartbeat();
    host.setHeartbeatRunning(true);
    return true;
  };

  const stopHeartbeat = (): boolean => {
    const current = session;
    if (current === undefined || current.terminating || current.retired) return false;
    current.client.stopHeartbeat();
    host.setHeartbeatRunning(false);
    return true;
  };

  return {
    getCurrentSession: () => session,
    getCurrentClient: () => session?.client,
    isBusy: () =>
      connectInFlight !== undefined || disconnectInFlight !== undefined ||
      closeInProgress || recoveryInFlight !== undefined,
    isClientRetired: client => retiredClients.has(client),
    connect,
    disconnect,
    recoverConnection,
    startHeartbeat,
    stopHeartbeat,
  };
}
