import { NIIMBOT_CLIENT_DEFAULTS, type NiimbotAbstractClient } from "@mmote/niimbluelib";
import {
  createConnectionRuntime, type ConnectionHost, type ManagedConnectionSession,
} from "./connection-manager";
import type { ConnectionText } from "./connection-failures";
import { instantiateClient } from "./client-factory";
import { createFirmwareRuntime, type FirmwareRun, type FirmwareRunObserver } from "./firmware";
import type { FirmwareCommitStatus, SettingField, SettingWriteRequest, AutoShutdownDelay } from "./protocol";
import { installPrintBridgeHooks, type PrintBridgeController } from "./print-bridge";
import { createB21PrintTask } from "./b21-print";
import { createD11PrintTask } from "./d11-print";
import { createL2bPrintTask } from "./l2b-print";
import { createStatusPrintTask, sendStatusPreamble } from "./status-print";
import {
  publishConfirmedSetting, readDeviceSettingsProtocol, writeDeviceSettingProtocol,
  type DeviceSettingsReadHooks, type DeviceSettingWriteOptions,
} from "./device-settings";
import type { PrinterPageStatus } from "./status-poll";
import type { HeartbeatSnapshot, ModelSnapshot, PrinterSnapshot } from "./snapshots";
import type { ConsumableSnapshot } from "./consumables";

export const DEFAULT_PACKET_INTERVAL_MS: number = NIIMBOT_CLIENT_DEFAULTS.packetIntervalMs;

// Keep transport identity, packet hooks and firmware ownership inside the
// adapter. The app holds one stable port per connection and its own state.
function bindClient(
  client: NiimbotAbstractClient, bridge: PrintBridgeController,
  retired: () => boolean,
) {
  return {
    retired,
    getModelMetadata: (): ModelSnapshot | undefined => client.getModelMetadata(),
    getPrinterInfo: (): PrinterSnapshot => client.getPrinterInfo(),
    getRfidInfo: (): ConsumableSnapshot | undefined => client.getRfidInfo(),
    getPrintTaskType: (): unknown => client.getPrintTaskType?.(),
    fetchPrinterInfo: (): Promise<PrinterSnapshot> => client.fetchPrinterInfo(),
    fetchRfidInfo: (): Promise<ConsumableSnapshot> => client.fetchRfidInfo(),
    startHeartbeat: () => client.startHeartbeat(),
    stopHeartbeat: () => client.stopHeartbeat(),
    isConnected: () => client.isConnected(),
    onProgress(listener: (status: PrinterPageStatus) => void) {
      const progress = ({ page, pagePrintProgress, pageFeedProgress }: PrinterPageStatus) =>
        listener({ page, pagePrintProgress, pageFeedProgress });
      client.on("printprogress", progress);
      return () => { client.off("printprogress", progress); };
    },
    readSettings: (hooks: DeviceSettingsReadHooks) => readDeviceSettingsProtocol(client, hooks),
    writeSetting: (request: SettingWriteRequest, hooks: DeviceSettingWriteOptions) =>
      writeDeviceSettingProtocol(client, request, hooks),
    publishSetting: (field: SettingField, value?: boolean | AutoShutdownDelay) =>
      publishConfirmedSetting(client, field, value),
    createB21PrintTask: (plan: Parameters<typeof createB21PrintTask>[1],
      host: Omit<Parameters<typeof createB21PrintTask>[2], "bridge">) =>
      createB21PrintTask(client, plan, { ...host, bridge }),
    createD11PrintTask: (plan: Parameters<typeof createD11PrintTask>[1],
      host: Omit<Parameters<typeof createD11PrintTask>[2], "bridge">) =>
      createD11PrintTask(client, plan, { ...host, bridge }),
    createL2bPrintTask: (plan: Parameters<typeof createL2bPrintTask>[1],
      host: Omit<Parameters<typeof createL2bPrintTask>[2], "bridge">) =>
      createL2bPrintTask(client, plan, { ...host, bridge }),
    createStatusPrintTask: (plan: Parameters<typeof createStatusPrintTask>[1],
      host: Parameters<typeof createStatusPrintTask>[2]) => createStatusPrintTask(client, plan, host),
  };
}

export type PrinterPort = ReturnType<typeof bindClient>;
export type PrinterSession<T extends object> = T & {
  readonly client: PrinterPort;
  readonly closed: AbortController;
  readonly closeSeq: number;
  readonly endState: Pick<PrintBridgeController, "ordinaryEndReply" | "printEndWait">;
  beginFirmware(observer: FirmwareRunObserver): FirmwareRun | undefined;
};

type Host<T extends object> = Pick<ConnectionHost,
  "getState" | "setState" | "isPrintIdle" | "isTransportAvailable" | "clearPrinterFields" |
  "clearConnectionError" | "publishConnectionError" | "publishConnectionFailure" |
  "createDisconnectedError" | "setHeartbeatRunning"
> & {
  onSessionActivated(): void;
  onSessionRetired(commit: FirmwareCommitStatus | undefined, wasCurrent: boolean): void;
  abortActivePrint(client: PrinterPort): void;
  onSessionConnected(session: PrinterSession<T>, name: string | undefined, autoStart: boolean): void;
  onPrinterInfoFetched(session: PrinterSession<T>, info: PrinterSnapshot): void;
  onRfidInfoFetched(session: PrinterSession<T>, info: ConsumableSnapshot): void;
  onHeartbeat(data: HeartbeatSnapshot): void;
  isPrinting(client: PrinterPort): boolean;
  packetInterval(): number | undefined;
  createSessionState(): T;
};

export function createPrinterRuntime<T extends object>(text: ConnectionText, host: Host<T>) {
  type Internal = { view?: PrinterSession<T> };
  const view = (s: ManagedConnectionSession<Internal>): PrinterSession<T> => {
    if (!s.view) throw new Error("Print bridge is not installed");
    return s.view;
  };
  const firmware = createFirmwareRuntime({
    isConnected: () => host.getState() === "connected",
    isCurrentSession: session => runtime.getCurrentSession() === session,
  });
  const ports = new WeakMap<NiimbotAbstractClient, PrinterPort>();
  const runtime = createConnectionRuntime<Internal>({
    instantiateClient,
    text,
    host: {
      ...host,
      createSessionState: () => ({}),
      configureClient: client => {
        const interval = host.packetInterval();
        if (interval !== undefined) client.setPacketInterval(interval);
      },
      onSessionRetired: (s, current) => host.onSessionRetired(firmware.retireSession(s), current),
      onSessionConnected: (s, name, auto) => host.onSessionConnected(view(s), name, auto),
      onPrinterInfoFetched: (s, info) => host.onPrinterInfoFetched(view(s), info),
      onRfidInfoFetched: (s, info) => host.onRfidInfoFetched(view(s), info),
      abortActivePrint: client => {
        const port = ports.get(client);
        if (port) host.abortActivePrint(port);
      },
      installClientHooks: s => {
        const { client, closed } = s;
        const { signal } = closed;
        const retired = () => runtime.isClientRetired(client);
        const bridge = installPrintBridgeHooks({
          ...firmware.sessionHooks(s),
          client, signal,
          check: () => {
            signal.throwIfAborted();
            if (retired()) throw host.createDisconnectedError();
          },
          routeProtocolSend: (packet, timeout, helpers) =>
            host.isPrinting(view(s).client) ? sendStatusPreamble(packet, timeout, helpers) : undefined,
          rawSendRejection: () => {
            if (retired()) return host.createDisconnectedError();
            if (signal.aborted) return signal.reason instanceof Error ? signal.reason : host.createDisconnectedError();
          },
        });
        const port = bindClient(client, bridge, retired);
        ports.set(client, port);
        s.view = {
          ...host.createSessionState(),
          get closeSeq() { return s.closeSeq; },
          client: port, closed,
          // The D11 packet receiver remains private even while an end is pending.
          endState: {
            get ordinaryEndReply() { return bridge.ordinaryEndReply; },
            set ordinaryEndReply(value) { bridge.ordinaryEndReply = value; },
            get printEndWait() { return bridge.printEndWait; },
            set printEndWait(value) { bridge.printEndWait = value; },
          },
          beginFirmware: (observer: FirmwareRunObserver) => firmware.begin(s, observer),
        };
      },
    },
  });
  return {
    connect: runtime.connect,
    disconnect: runtime.disconnect,
    recoverConnection: runtime.recoverConnection,
    startHeartbeat: runtime.startHeartbeat,
    stopHeartbeat: runtime.stopHeartbeat,
    isBusy: runtime.isBusy,
    getCurrentSession: () => runtime.getCurrentSession()?.view,
    isFirmwareRunning: firmware.isRunning,
    runUpload: firmware.runUpload,
  };
}
