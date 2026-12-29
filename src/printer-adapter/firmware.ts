/**
 * Firmware upload communication runtime.
 *
 * The adapter owns the active upload's session/token ownership, queued-packet
 * attribution, pre/post-send ownership checks, firmware-only stale-reply
 * cleanup, commit hand-off protection and invalidation on failure or session
 * retirement. The SDK still performs the real upload protocol (packets, CRC,
 * chunks, commit) and the app entry module keeps its operation API, input
 * checks, Svelte state, prompts, mutual exclusion and follow-up actions.
 */
import {
  RequestCommandId,
  ResponseCommandId,
  type FirmwareProgressEvent,
  type NiimbotAbstractClient,
  type NiimbotPacket,
} from "@mmote/niimbluelib";
import type { FirmwareCommitStatus, FirmwareProgress } from "./protocol";

/** Narrow view of an AD02 connection session used by firmware protection. */
export interface FirmwareSession {
  readonly client: NiimbotAbstractClient;
  readonly terminating: boolean;
  readonly retired: boolean;
}

/** Entry-owned state checks, kept narrow so the adapter never imports stores. */
export interface FirmwareRuntimeHost {
  /** True only while the app connection state is connected. */
  isConnected(): boolean;
  /** True only while this session is still the current AD02 session. */
  isCurrentSession(session: FirmwareSession): boolean;
}

export interface FirmwareRunObserver {
  /** Progress is reported only while this exact run still owns the session. */
  onProgress(progress: FirmwareProgress): void;
  /**
   * Runs synchronously in the same turn the SDK upload settles, after the run
   * releases ownership and before any other queued work can observe it. This
   * lets the entry process the terminal result before a settlement-adjacent
   * disconnect or replacement attempt runs.
   */
  onSettlement?(settlement: FirmwareRunSettlement): void;
}

/** Opaque handle for one upload; only the adapter may settle or invalidate it. */
export interface FirmwareRun {
  readonly token: symbol;
}

export type FirmwareRunSettlement =
  | { readonly status: "invalidated" }
  | {
      readonly status: "failed";
      readonly commit: FirmwareCommitStatus;
      readonly error: unknown;
    }
  | { readonly status: "confirmed"; readonly commit: FirmwareCommitStatus };

export interface FirmwareSessionHooks {
  prepareProtocolSend(
    packet: NiimbotPacket,
  ): { onWriteStart?: () => void } | undefined;
  queuedSendRejection(packet: NiimbotPacket): Error | undefined;
  interceptRawSend(
    target: NiimbotAbstractClient,
    data: Uint8Array,
    force: boolean | undefined,
    sendRaw: (
      target: NiimbotAbstractClient,
      data: Uint8Array,
      force: boolean | undefined,
    ) => Promise<void>,
  ): Promise<void> | undefined;
}

export interface FirmwareRuntime {
  /** Install the per-session bridge hooks that protect firmware framing. */
  sessionHooks(session: FirmwareSession): FirmwareSessionHooks;
  /** True while an upload owns the current communication boundary. */
  isRunning(): boolean;
  /** Claim upload ownership for one session; undefined when not allowed. */
  begin(session: FirmwareSession, observer?: FirmwareRunObserver): FirmwareRun | undefined;
  /** Run the real SDK upload and settle this run if it still owns the session. */
  runUpload(
    run: FirmwareRun,
    data: Uint8Array,
    version: string,
  ): Promise<FirmwareRunSettlement>;
  /**
   * Invalidate an upload whose session was retired (close, unplug or
   * replacement). Returns the commit status for the app's interruption notice,
   * or undefined when the retired session did not own the active upload.
   */
  retireSession(session: FirmwareSession): FirmwareCommitStatus | undefined;
}

type ActiveFirmwareRun = {
  readonly handle: FirmwareRun;
  readonly session: FirmwareSession;
  readonly observer: FirmwareRunObserver | undefined;
  commitDelegated: boolean;
  detachProgress: () => void;
};

/** Commands emitted only by the firmware uploader. */
const FIRMWARE_WRITE_COMMANDS: ReadonlySet<number> = new Set<number>([
  RequestCommandId.StartFirmwareUpgrade,
  RequestCommandId.FirmwareCrc,
  RequestCommandId.FirmwareChunk,
  RequestCommandId.FirmwareNoMoreChunks,
  RequestCommandId.FirmwareCommit,
]);

/** Replies that belong only to a firmware upload run. */
const FIRMWARE_REPLY_COMMANDS: ReadonlySet<number> = new Set<number>([
  ResponseCommandId.In_StartFirmwareUpgrade,
  ResponseCommandId.In_RequestFirmwareCrc,
  ResponseCommandId.In_RequestFirmwareChunk,
  ResponseCommandId.In_FirmwareCheckResult,
  ResponseCommandId.In_FirmwareResult,
]);

const FIRMWARE_STOPPED_BEFORE_SEND = "Firmware update stopped before sending to the printer.";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Drop only firmware-owned leftovers from the SDK pending cache. A failed run
 * can leave an error or chunk-request frame there for the replacement run;
 * unrelated replies (for example sound settings) must stay untouched.
 */
const discardStaleFirmwareReplies = (session: FirmwareSession): void => {
  const target = session.client as unknown as {
    discardPendingPackets?: (predicate: (packet: NiimbotPacket) => boolean) => void;
  };
  if (typeof target.discardPendingPackets !== "function") return;
  try {
    target.discardPendingPackets((packet) => FIRMWARE_REPLY_COMMANDS.has(packet.command));
  } catch {
    // Stripped SDK test doubles keep no pending cache.
  }
};

/**
 * Command byte of a serialized packet. `NiimbotPacket` prepends 0x03 only for
 * Connect; every other header starts with the 0x55 0x55 head, so the command
 * is the third byte (or the fourth after that prefix).
 */
const serializedCommand = (data: Uint8Array): number | undefined => {
  const offset = data[0] === 0x03 ? 1 : 0;
  return data.byteLength >= offset + 3 ? data[offset + 2] : undefined;
};

const commitStatusOf = (run: ActiveFirmwareRun): FirmwareCommitStatus =>
  run.commitDelegated ? "unconfirmed" : "not-sent";

export function createFirmwareRuntime(host: FirmwareRuntimeHost): FirmwareRuntime {
  let active: ActiveFirmwareRun | undefined;

  /**
   * For each firmware packet, the run that owned it when the app handed it to
   * the SDK send queue. The SDK can hold that packet behind another request
   * while the run fails and a replacement starts; the packet still belongs to
   * the run that produced it, not to whichever run is current later.
   */
  const queuedFirmwareRuns = new WeakMap<NiimbotPacket, ActiveFirmwareRun>();

  /**
   * A run may reach the transport only while it still owns this session and
   * the session is still the current, connected, non-terminating AD02 session.
   */
  const runAllowed = (session: FirmwareSession, run: ActiveFirmwareRun | undefined): boolean =>
    run !== undefined &&
    active === run &&
    run.session === session &&
    host.isCurrentSession(session) &&
    !session.terminating &&
    !session.retired &&
    host.isConnected();

  const detachProgress = (run: ActiveFirmwareRun): void => {
    try {
      run.detachProgress();
    } catch {
      // A stripped test double may have no listener map.
    }
  };

  const sessionHooks = (session: FirmwareSession): FirmwareSessionHooks => {
    const sendFirmwarePacket = async (
      target: NiimbotAbstractClient,
      command: number,
      data: Uint8Array,
      force: boolean | undefined,
      sendRaw: (
        target: NiimbotAbstractClient,
        data: Uint8Array,
        force: boolean | undefined,
      ) => Promise<void>,
    ): Promise<void> => {
      // The send lock just confirmed the run that queued this packet. Keep
      // that run across the interval wait: a failure may replace it while the
      // packet sleeps, and the replacement shares the same connection.
      const run = active;
      if (run === undefined || !runAllowed(session, run)) {
        throw new Error(FIRMWARE_STOPPED_BEFORE_SEND);
      }
      const interval = session.client.getPacketInterval();
      if (interval > 0) await sleep(interval);
      if (!runAllowed(session, run)) throw new Error(FIRMWARE_STOPPED_BEFORE_SEND);
      if (command === RequestCommandId.FirmwareCommit) {
        run.commitDelegated = true;
      }
      // Pacing already happened above; remove the transport's second wait so
      // the hand-off is as close as possible to the ownership check. Restore
      // the configured interval even when the write itself fails.
      session.client.setPacketInterval(0);
      try {
        await sendRaw(target, data, force);
      } finally {
        session.client.setPacketInterval(interval);
      }
    };

    return {
      prepareProtocolSend: (packet) => {
        // The SDK upload may still be awaiting a device reply when the
        // employee closes the dialog or the connection. Rejecting here keeps
        // a late reply from queuing a new firmware packet for this dead session.
        let onWriteStart: (() => void) | undefined;
        if (FIRMWARE_WRITE_COMMANDS.has(packet.command)) {
          // Remember which run queued this packet. The SDK may hold it behind
          // a background read while this run fails and another image starts
          // on the same connection.
          const owner = active;
          if (owner === undefined || !runAllowed(session, owner)) {
            throw new Error(FIRMWARE_STOPPED_BEFORE_SEND);
          }
          queuedFirmwareRuns.set(packet, owner);
        }
        // A replacement upload can queue its start behind an SDK read or wait
        // out the packet interval while the previous run's late reply lands in
        // the SDK pending cache. Drop those firmware-only leftovers at the
        // actual first-write boundary, after those waits and before the device
        // can answer the new request.
        if (packet.command === RequestCommandId.StartFirmwareUpgrade) {
          onWriteStart = () => discardStaleFirmwareReplies(session);
        }
        return onWriteStart === undefined ? undefined : { onWriteStart };
      },
      queuedSendRejection: (packet) => {
        // sendPacket runs only after the SDK's send lock is granted, with the
        // same packet object queued above. Check the run that queued it rather
        // than the current one: a request that waited behind a background read
        // must not be written for a newer run that shares the connection.
        const owner = queuedFirmwareRuns.get(packet);
        if (owner !== undefined && !runAllowed(session, owner)) {
          return new Error(FIRMWARE_STOPPED_BEFORE_SEND);
        }
        return undefined;
      },
      interceptRawSend: (target, data, force, sendRaw) => {
        // Firmware writes need the app's last decision immediately before the
        // transport call. Both the SDK transport and the native plugin
        // sleep/queue after sendRaw entry, so apply the configured packet
        // interval in front of the final ownership check, then delegate with
        // the transport's own interval suppressed. A commit delegated after
        // that check is recorded as unconfirmed because it cannot be recalled.
        const command = serializedCommand(data);
        if (command === undefined || !FIRMWARE_WRITE_COMMANDS.has(command)) {
          return undefined;
        }
        return sendFirmwarePacket(target, command, data, force, sendRaw);
      },
    };
  };

  return {
    sessionHooks,
    isRunning: () => active !== undefined,
    begin: (session, observer) => {
      if (active !== undefined) return undefined;
      if (session.terminating || session.retired) return undefined;
      if (!host.isCurrentSession(session) || !host.isConnected()) return undefined;
      const run: ActiveFirmwareRun = {
        handle: { token: Symbol("firmware") },
        session,
        observer,
        commitDelegated: false,
        detachProgress: () => undefined,
      };
      const onProgress = (event: FirmwareProgressEvent) => {
        if (!runAllowed(session, run)) return;
        observer?.onProgress({
          currentChunk: event.currentChunk,
          totalChunks: event.totalChunks,
        });
      };
      active = run;
      // Startup cleanup: drop firmware-only replies left by an earlier run
      // before the SDK upload begins talking to the device.
      discardStaleFirmwareReplies(session);
      session.client.on("firmwareprogress", onProgress);
      run.detachProgress = () => session.client.off("firmwareprogress", onProgress);
      return run.handle;
    },
    runUpload: async (run, data, version) => {
      const activeRun = active;
      if (activeRun === undefined || activeRun.handle !== run) {
        return { status: "invalidated" };
      }
      // Track rejection separately from the rejection value: a rejected SDK
      // promise with `undefined` is still a failure, never a confirmation.
      let rejected = false;
      let failure: unknown;
      try {
        // Keep the complete SDK implementation and the real image bytes.
        await activeRun.session.client.protocol.firmwareUpgrade(data, version);
      } catch (error) {
        rejected = true;
        failure = error;
      } finally {
        detachProgress(activeRun);
      }
      let settlement: FirmwareRunSettlement;
      if (active !== activeRun) {
        settlement = { status: "invalidated" };
      } else {
        const commit = commitStatusOf(activeRun);
        active = undefined;
        settlement = rejected
          ? { status: "failed", commit, error: failure }
          : { status: "confirmed", commit };
      }
      // Release and process the result synchronously when the SDK promise
      // resumes here; only later async follow-ups (such as disconnecting after
      // success) may wait.
      activeRun.observer?.onSettlement?.(settlement);
      return settlement;
    },
    retireSession: (session) => {
      if (active === undefined || active.session !== session) return undefined;
      const run = active;
      const commit = commitStatusOf(run);
      detachProgress(run);
      active = undefined;
      return commit;
    },
  };
}
