import { QRCode } from "$/fabric-object/qrcode";
import type { AvailableTransports } from "$/printer-adapter/transports";
import { createPrinterRuntime, type PrinterPort, type PrinterSession } from "$/printer-adapter/runtime";
import {
  type ConnectionFailure as RuntimeConnectionFailure,
  type ConnectionFailureReason,
  type ConnectionText,
} from "$/printer-adapter/connection-failures";
import type { AdapterTransportKind } from "$/printer-adapter/connection";
import {
  detectTransports as detectTransportCapabilities,
  isTransportAvailable,
  NO_TRANSPORTS,
} from "$/printer-adapter/transports";
import { resolveDevicePrinthead } from "$/printer-adapter/device-parameters";
import ArUcoMarker from "$/fabric-object/aruco";
import { checkBlankMargins, headWindow, outputPlan, readOutputDevice, targetPaper, type OutputPlan } from "$/utils/print_resolution";
import { localizedLabels } from "$/locale/interface_language";
import { derived, get, writable, type Writable } from "svelte/store";
import { PageColor, type ShutdownCode, type LabelTypeCode, type LegacyPrintTaskName } from "$/printer-adapter/preferences";
import type { ModelSnapshot, PrinterSnapshot, HeartbeatSnapshot } from "$/printer-adapter/snapshots";
import type { ConsumableSnapshot } from "$/printer-adapter/consumables";
import { Group, type FabricImage, type FabricObject } from "fabric";
import Barcode from "$/fabric-object/barcode";
import { paperRelation, paperScope, visiblePaperRects } from "$/utils/paper_scope";
import { arUcoCodePoints, barcodeBarPoints, pointsInsideBounds, qrCodePoints } from "$/utils/code_footprint";
import { barcodeContribution } from "$/utils/barcode_edge";
import { barcodeText } from "$/locale/barcode";
import { qrText } from "$/locale/qrcode";
import { readStatusLocale } from "$/locale/printer_status";
import { printFailurePagePrefix, printFailureText } from "$/locale/print_failure";
import { iconPickerText } from "$/locale/icon_picker";
import { usesBuiltinIconFont } from "$/icons/material_icons";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { CanvasUtils } from "$/utils/canvas_utils";
import { sequenceText } from "$/locale/sequence";
import { printSequence, batchQuantityError, batchQuantityIssue, codePrintFailure, totalBatchLabels } from "$/utils/batch_data";
import { PdfOutputError, inspectPdfOutput, selectPdfPageCanvas } from "$/utils/pdf_output";
import { canvasPreprocess, capturePrintTime, printTextOverrides } from "$/utils/canvas_preprocess";
import { prepareDirectPrintGroups } from "$/utils/print_group_clip";
import {
  ImageToneRenderError,
  filterFinalBinarySolidMask,
  imageToneMasksFromMarkers,
  imageToneSceneSummary,
  isBinaryImageTone,
  isFinalBinaryPixel,
  mergeToneProcessedPages,
  readImageToneSettings,
  visibleTonedImages,
  withImageToneRenderMode,
} from "$/utils/image_edit";
import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
import {
  copyImageData, threshold, thresholdRedBlack, atkinson, floydSteinberg, jarvisJudiceNinke, stucki,
  adjustableBayer, bayer, screentone, grayscale, invert, mirror,
} from "$/utils/post_process";
import { invertedPageInk, rasterInk, singleColorInk, type RasterInk } from "$/utils/raster_ink";
import { sdkPageColor } from "$/printer-adapter/image";
import type { PrintTaskPort as RuntimePrintTaskPort } from "$/printer-adapter/print";
import {
  confirmB21End, type EndPolicy, type WaitForPrintEndOptions,
} from "$/printer-adapter/b21-print";
import type { PageTaskHost, PageTaskPlan } from "$/printer-adapter/page-task";
import { usesPageStatus } from "$/printer-adapter/status-print";
import {
  pollReportedPages, type PrinterPageStatus, type PrintStatusSource, type StatusFailures,
  type WaitForPagesOptions,
} from "$/printer-adapter/status-poll";
import { resolvePrintColorMode, resolvePrintPostProcess } from "$/utils/print_page_color";
import { offsetRasterPixels, planPrintOffset, type PrintOffsetPlan } from "$/utils/print_offset";
import { isDensityInRange, resolveDensityRange } from "$/utils/density_range";
import { resolveTaskPrintSpeed } from "$/utils/print_speed";
import { automaticLabelType, resolvePrintLabelType } from "$/utils/label_type";
import { detectClientPrintTaskName, resolvePrintTaskName } from "$/utils/print_task";
import { firmwareVersionBytes, type FirmwareUpdate } from "$/utils/firmware";
import { LocalStoragePersistence } from "$/utils/persistence";
import { appConfig } from "$/utils/app_config_store";
import {
  type PrintEndWait,
  type RequestGuard,
} from "$/printer-adapter/request-exchange";
import {
  autoShutdownDelayFromSdk,
  autoShutdownDelayToSdk,
  type AdapterSettingReadField,
} from "$/printer-adapter/device-settings";
import {
  applySettingWriteOutcome,
  deviceSettingValuesFromSnapshot,
  invalidateSettingValue,
  parseDeviceSettingsSnapshot,
  withSettingValue,
  type DeviceSettingsValues,
} from "$/printer-adapter/device-settings-state";
import type { DeviceSettingsSnapshot } from "$/printer-adapter/device";
import type { OperationGuard } from "$/printer-adapter/core";
import type {
  AutoShutdownDelay,
  SettingWriteOutcome,
  SettingWriteRequest,
} from "$/printer-adapter/protocol";
import {
  AppPrintError,
  pdfFailureLocationFields,
  pdfFailureLocationFromRow,
  printFailureLocation,
  printFailureFromError,
  printFailureSourcePage,
  withPrintFailurePdfLocation,
  withSerialPosition,
  type PrintFailureReason,
  type PrintOrigin,
  type PrintReceipt,
  unsentPreflight,
  type PdfFailureLocation,
  type PdfOutputProblem,
  type PrintCancellation,
  type PrintFailure,
  type PrintRecovery,
} from "$/utils/print_failure";
import { verticalPageMirror } from "$/utils/label_geometry";
import type { BatchPrintRow, ConnectionType, FabricJson, LabelProps, PostProcessType } from "$/types";

export type ConnState = "disconnected" | "connecting" | "connected" | "disconnecting" | "error";
export type PrintState = "idle" | "sending" | "printing";

/**
 * Transports the editor can drive: Web Bluetooth, Web Serial, and the native
 * Capacitor BLE client used by app hosts that already ship the BluetoothLe
 * plugin.
 */
export type TransportKind = AdapterTransportKind;

/**
 * Connection causes the editor itself decides and can explain in either
 * interface language. Vendor/SDK text never becomes one of these by matching
 * words: a reason is only attached where this app made the decision.
 */
export type AppConnectionReason = ConnectionFailureReason;

/**
 * Structured topbar failure. `reason` is app-controlled and localized at
 * render time; `detail` is external/vendor text and is shown verbatim.
 * `closeError`/`resourceError` are raw cleanup diagnostics that stay
 * untranslated after a localized app sentence.
 */
export type ConnectionFailure = RuntimeConnectionFailure;

export const connectionState = writable<ConnState>("disconnected");
/**
 * Identity of the current connection. It changes when a session is retired
 * and when a new one becomes active, so UI that captured a device-bound
 * snapshot can tell that a different connection now owns the printer.
 */
export const connectionSessionRevision = writable(0);
export const printerName = writable<string>("");
export const printerMeta = writable<ModelSnapshot | undefined>();
/** Latest printer information reported by the connected device. */
export const printerInfo = writable<PrinterSnapshot | undefined>();
/** Latest label/ribbon RFID snapshot; missing fields stay missing. */
export const rfidInfo = writable<ConsumableSnapshot | undefined>();
export const deviceInfoRefreshing = writable<boolean>(false);
/** Only the explicit reads that could invalidate a usable output plan. */
export const printRefreshPending = writable(false);
export const deviceInfoError = writable<string>("");
/**
 * True when the retained paper snapshot was not produced by a completed read
 * in this session (a failed or aborted refresh). It only clears after a
 * refresh has read both printer info and RFID while connected and idle.
 */
export const deviceInfoPaperStale = writable<boolean>(false);
export const outputDevice = derived(
  [connectionState, deviceInfoPaperStale, connectionSessionRevision, printerInfo, printerMeta],
  ([state, stale, revision, info, meta]) => readOutputDevice(state === "connected", stale, revision, info, meta),
);
export const heartbeat = writable<HeartbeatSnapshot | undefined>();
const stockReadPending = writable(false);
export const singlePaperIssue = derived([heartbeat, stockReadPending], ([data, pending]): "missing" | "reading" | undefined =>
  data?.paperInserted === false ? "missing" : pending ? "reading" : undefined,
);
/**
 * True while the connected client's heartbeat timer is running. It is kept
 * here because the SDK starts it on connect, printing stops it deliberately
 * and then resumes it only after the print settles.
 */
export const heartbeatRunning = writable<boolean>(false);

/** One readable printer setting; a missing value was not actually read. */
export type DeviceSettings = {
  powerSound?: boolean;
  connectionSound?: boolean;
  autoShutdownTime?: ShutdownCode;
};

/**
 * Settings actually reported by the device in this session. The SDK's
 * `fetchPrinterInfo` silently falls back to `false` / `ShutdownTime1` when an
 * individual setting read fails, so its `printerInfo.settings` cannot tell a
 * real value from the SDK's initial placeholder. This snapshot is only
 * written after our own protocol reads or the device acknowledged a write.
 */
export const deviceSettings = writable<DeviceSettings>({});
/** True once at least one explicit settings read succeeded or failed. */
export const deviceSettingsAttempted = writable<boolean>(false);
export const deviceSettingsReading = writable<boolean>(false);
/** Raw diagnostic of the last settings read failure; empty after success. */
export const deviceSettingsError = writable<string>("");

export type DeviceSettingField = keyof DeviceSettings | "reset";
export type DeviceSettingWrite = {
  field: DeviceSettingField;
  /**
   * `saved` means the device acknowledged the write, `failed` means it
   * explicitly refused it, and `unconfirmed` means no definitive answer was
   * received (for example a timeout), so the change may or may not have been
   * applied.
   */
  state: "running" | "saved" | "failed" | "unconfirmed";
  /** Raw device/SDK failure text, kept verbatim for diagnosis. */
  detail?: string;
};
/** Outcome of the last settings write or reset, for the advanced dialog. */
export const deviceSettingWrite = writable<DeviceSettingWrite | undefined>();
/**
 * The one firmware upload of the current session. `running` holds the block
 * progress; terminal states stay visible after the dialog closes and are
 * replaced by the next connection or attempt.
 */
export const firmwareUpdate = writable<FirmwareUpdate | undefined>(undefined);
export const printState = writable<PrintState>("idle");
export const printProgress = writable<number>(0);
// SDK packet percentage for the current page transfer, independent of device completion.
export const printSendProgress = writable<number | null>(null);
export const printCurrentRow = writable<number>(0);
/** Source PDF page of the row currently being sent, when paged PDF output is printing. */
export const printCurrentSourcePage = writable<number | undefined>(undefined);
/**
 * Identity of each print that actually claimed the printer. Automatic startup
 * printing compares it with the value captured when its one shot was armed so
 * an employee task started in between keeps exclusive use of the device.
 */
export const printStartRevision = writable<number>(0);
// Owned by the attempt that claimed the printer, never by the next
// validation. Only the originating quick menu can repeat a device receipt.
let receiptEntry: PrintOrigin["entry"] | undefined;
const printCancelMessage = writable("");
const printErrorMessage = writable<string>("");
let printErrorWrites = 0;
/**
 * Identity of the latest print-error write. A later attempt that produces the
 * same message still gets a new revision, so components can attribute the
 * failure instead of comparing display text.
 */
export const printErrorRevision = writable<number>(0);

/**
 * App-controlled cause behind a print failure. Kept separate from
 * {@link printError} so switching the interface language can re-render the
 * reason, source row and values fully, including after the failure happened.
 * External/vendor text stays in the raw {@link printError} string and in
 * `detail`; a plain write clears this tag so a stale reason is never shown.
 */
export const printFailure = writable<PrintFailure | undefined>(undefined);
export const printCancellation = writable<PrintCancellation | undefined>(undefined);
let writingStructuredPrintFailure = false;
let writingStructuredCancellation = false;

export const printError: Writable<string> = {
  subscribe: printErrorMessage.subscribe,
  set(value) {
    if (!writingStructuredPrintFailure) printFailure.set(undefined);
    printErrorMessage.set(value);
    printErrorRevision.set(++printErrorWrites);
  },
  update(updater) {
    printError.set(updater(get(printErrorMessage)));
  },
};

/** Raw cancellation text for the dialog/log plus its app-owned values. */
export const printCancelNotice: Writable<string> = {
  subscribe: printCancelMessage.subscribe,
  set(value) {
    if (!writingStructuredCancellation) printCancellation.set(undefined);
    printCancelMessage.set(value);
  },
  update(updater) {
    printCancelNotice.set(updater(get(printCancelMessage)));
  },
};
const publishPrintFailure = (raw: string, failure: PrintFailure): void => {
  writingStructuredPrintFailure = true;
  try {
    printFailure.set(failure);
    printErrorMessage.set(raw);
    printErrorRevision.set(++printErrorWrites);
  } finally {
    writingStructuredPrintFailure = false;
  }
};
const publishCancellation = (raw: string, cancellation: PrintCancellation): void => {
  writingStructuredCancellation = true;
  try {
    printCancellation.set(cancellation);
    printCancelMessage.set(raw);
  } finally {
    writingStructuredCancellation = false;
  }
};
const connectionErrorMessage = writable<string>("");
/**
 * App-controlled cause behind {@link connectionError}. Kept separate from the
 * raw message so switching the interface language can re-render the reason
 * fully, including when the failure already happened.
 */
export const connectionFailure = writable<ConnectionFailure | undefined>(undefined);
let writingStructuredFailure = false;
/** Last connection/close failure, cleared by the next attempt or a success. */
export const connectionError: Writable<string> = {
  subscribe: connectionErrorMessage.subscribe,
  set(value) {
    // A plain string write is an untagged external diagnostic; never keep a
    // stale app reason that could be mistaken for its cause.
    if (!writingStructuredFailure) connectionFailure.set(undefined);
    connectionErrorMessage.set(value);
  },
  update(updater) {
    connectionError.set(updater(get(connectionErrorMessage)));
  },
};

const publishConnectionFailure = (raw: string, failure: ConnectionFailure): void => {
  writingStructuredFailure = true;
  try {
    connectionFailure.set(failure);
    connectionErrorMessage.set(raw);
  } finally {
    writingStructuredFailure = false;
  }
};

/** Transports the current browser exposes. Updated by {@link detectTransports}. */
export const availableTransports = writable<AvailableTransports>(NO_TRANSPORTS);
/**
 * True when the page runs inside a native Capacitor host (Android/iOS). The
 * SDK reports this, but it cannot tell whether the native BluetoothLe plugin
 * is actually registered, so `availableTransports.capacitorBle` is narrowed
 * with the plugin check in {@link detectTransports}.
 */
export const nativeHost = writable<boolean>(false);
/** Selected transport while disconnected. */
export const connectionType = writable<TransportKind>("bluetooth");

/** Business state attached to each adapter-managed connection session. */
type PrinterSessionExtra = {
  /** Failure that blocks further prints on this connection. */
  printRecoveryMessage?: string;
  printRecoveryFailure?: PrintFailure;
  /** Retry block after a confirmed/rejected end whose cleanup timed out. */
  printCleanupRecovery?: { message: string; failure: PrintFailure };
  /** D11 page completion is unknown on this connection. */
  d11PageUnknown?: string;
  d11PageUnknownFailure?: PrintFailure;
};

type ConnectionSession = PrinterSession<PrinterSessionExtra>;

const currentSession = (): ConnectionSession | undefined => connectionRuntime.getCurrentSession();
const currentClient = (): PrinterPort | undefined => currentSession()?.client;
const assertClientWritable = (client: PrinterPort): void => {
  if (client.retired()) throw new PrintDisconnectedError();
};

const deviceInfoRefresh: { current?: { session: ConnectionSession; promise: Promise<boolean> } } = {};
const deviceSettingsRead: { current?: { session: ConnectionSession; promise: Promise<boolean> } } = {};
/** Identifies the one settings write/reset that may still publish its result. */
let deviceWriteToken: string | undefined;
let deviceWriteSeq = 0;

/** Dismiss a terminal upload notice; the next attempt replaces it anyway. */
export const clearFirmwareUpdate = (): void => {
  firmwareUpdate.set(undefined);
};

/**
 * Pick the transport to use from the detected capabilities and the saved
 * preference. An explicitly saved and still-available choice is kept. Web
 * transports stay in front of the native one by default so a hybrid host
 * behaves like the plain web page; the native BLE client is chosen only when
 * it is the sole transport or the employee saved it. None: null.
 */
export const resolveConnectionType = (
  transports: Pick<AvailableTransports, "webBluetooth" | "webSerial" | "capacitorBle">,
  saved: ConnectionType | null,
): TransportKind | null => {
  if (saved === "capacitor-ble" && transports.capacitorBle) return "capacitor-ble";
  if (transports.webBluetooth && transports.webSerial) {
    return saved === "bluetooth" ? "bluetooth" : "serial";
  }
  if (transports.webBluetooth) return "bluetooth";
  if (transports.webSerial) return "serial";
  if (transports.capacitorBle) return "capacitor-ble";
  return null;
};

const loadSavedConnectionType = (): ConnectionType | null => {
  try {
    return LocalStoragePersistence.loadLastConnectionType();
  } catch {
    // Private mode or a blocked storage can throw; fall back to the defaults.
    return null;
  }
};

const saveConnectionType = (type: TransportKind): void => {
  try {
    LocalStoragePersistence.saveLastConnectionType(type);
  } catch {
    // Storage is optional; the in-memory selection still works for this session.
  }
};

/** Drop every setting value and operation that belonged to one connection. */
const resetDeviceSettingsFields = (): void => {
  deviceSettings.set({});
  deviceSettingsAttempted.set(false);
  deviceSettingsReading.set(false);
  deviceSettingsError.set("");
  deviceSettingWrite.set(undefined);
  deviceSettingsRead.current = undefined;
  deviceWriteToken = undefined;
};

const clearPrinterFields = (): void => {
  printerName.set("");
  printerMeta.set(undefined);
  printerInfo.set(undefined);
  rfidInfo.set(undefined);
  heartbeat.set(undefined);
  stockReadPending.set(false);
  heartbeatRunning.set(false);
  deviceInfoError.set("");
  deviceInfoRefreshing.set(false);
  printRefreshPending.set(false);
  deviceInfoPaperStale.set(false);
  deviceInfoRefresh.current = undefined;
  resetDeviceSettingsFields();
};

let activePrintAbort: AbortController | undefined;
let activePrintClient: PrinterPort | undefined;

const PRINT_RECOVERY_STEPS =
  "Paper may have been printed. Check the paper. Disconnect and reconnect the printer before starting another print.";
export const PRINT_RECOVERY_MESSAGE =
  `The previous print's completion could not be confirmed. ${PRINT_RECOVERY_STEPS}`;
export const D11_PAGE_RECOVERY_MESSAGE =
  `The printer's page completion could not be confirmed. ${PRINT_RECOVERY_STEPS}`;

/** Abort only the print that belongs to this client; never a newer session. */
const abortActivePrintForClient = (target: PrinterPort, reason: Error): void => {
  if (activePrintClient !== target || activePrintAbort === undefined) return;
  if (!activePrintAbort.signal.aborted) activePrintAbort.abort(reason);
};

/**
 * Entry-owned copy for app connection decisions. The adapter chooses the
 * cause; the localized text and raw diagnostic wrappers stay here.
 */
const connectionText: ConnectionText = {
  handshakeDisconnect: (code) => `打印机已断开连接（握手码 ${code}）。`,
  handshakeFirmware: (code) => `打印机报告固件错误（握手码 ${code}）。`,
  handshakeUnknown: (code) => `打印机返回未知握手码 ${code}。`,
  bluetoothPickerUnavailable: "Web Bluetooth is not available",
  serialPickerUnavailable: "Web Serial is not available",
  bluetoothActive: "This device already has an active connection. Disconnect it or choose another device, then try again.",
  nativeBluetoothDisabled: "Bluetooth is not enabled",
  noTransport: "No supported connection available",
  lostDuringSetup: "Connection lost during setup. Try again.",
  lostDuringSetupPrimary: "Connection lost during setup",
  recoveryFailed: "Recovery failed",
};

const connectionRuntime = createPrinterRuntime<PrinterSessionExtra>(connectionText, {
  getState: () => get(connectionState),
  setState: (state) => connectionState.set(state),
  isPrintIdle: () => get(printState) === "idle",
  isTransportAvailable: (type) => isTransportAvailable(get(availableTransports), type),
  clearPrinterFields,
  clearConnectionError: () => connectionError.set(""),
  publishConnectionError: (raw) => connectionError.set(raw),
  publishConnectionFailure: (raw, failure) => publishConnectionFailure(raw, failure),
  onSessionActivated: () => {
    connectionSessionRevision.update(value => value + 1);
    connectionError.set("");
    firmwareUpdate.set(undefined);
  },
  onSessionRetired: (firmwareCommit, wasCurrent) => {
    if (wasCurrent) connectionSessionRevision.update(value => value + 1);
    if (firmwareCommit !== undefined) {
      firmwareUpdate.set({
        state: "interrupted",
        // Only claim the install command was never sent when it really was
        // stopped before the transport hand-off. Otherwise the command may
        // already have been applied and must not be silently retried.
        commit: firmwareCommit,
      });
    }
  },
  abortActivePrint: (target) =>
    abortActivePrintForClient(target, new PrintDisconnectedError("Printer disconnected during printing")),
  createDisconnectedError: () => new PrintDisconnectedError(),
  onSessionConnected: (s, name, autoStart) => {
    printerName.set(name?.trim() ? name : "");
    printerMeta.set(s.client.getModelMetadata());
    printerInfo.set(s.client.getPrinterInfo());
    rfidInfo.set(s.client.getRfidInfo());
    // Settings are not part of the SDK's reliable printer snapshot (it
    // substitutes defaults for failed reads), so start this connection
    // with no claimed values until the explicit settings read succeeds.
    resetDeviceSettingsFields();
    heartbeatRunning.set(autoStart);
    printCancelNotice.set("");
  },
  onPrinterInfoFetched: (s, info) => {
    printerMeta.set(s.client.getModelMetadata());
    printerInfo.set(info);
  },
  onRfidInfoFetched: (_s, info) => {
    rfidInfo.set(info);
    stockReadPending.set(false);
  },
  onHeartbeat: (data) => {
    const previous = get(heartbeat);
    const tagPresent = get(rfidInfo)?.labelRfidInfo?.tagPresent;
    const stockChanged = previous && (previous.paperRfidSuccess !== data.paperRfidSuccess ||
      previous.lidClosed !== data.lidClosed);
    // The SDK skips its first heartbeat comparison and ignores an insertion
    // alone. A conflicting startup tag can otherwise survive indefinitely,
    // even after the employee has loaded paper and waited several heartbeats.
    const checkTag = (!previous || previous.paperInserted === false) && data.paperInserted === true &&
      tagPresent !== undefined && data.paperRfidSuccess !== undefined && tagPresent !== data.paperRfidSuccess;
    if (stockChanged || checkTag) {
      stockReadPending.set(true);
      // SDK changes already started a read. Only fill the missing one.
      // The adapter publishes a fresh snapshot even on optional read failures.
      if (!stockChanged && (!previous || previous.ribbonRfidSuccess === data.ribbonRfidSuccess)) {
        void currentSession()?.client.fetchRfidInfo();
      }
    }
    heartbeat.set(data);
  },
  setHeartbeatRunning: (value) => heartbeatRunning.set(value),
  packetInterval: () => get(appConfig).packetIntervalMs,
  isPrinting: client => activePrintClient === client,
  createSessionState: () => ({}),
});

/**
 * Detect the available transports and restore the saved preference when it is
 * still available. Native BLE capability is narrowed by the real plugin
 * registration; a host that only satisfies the SDK's platform check is kept
 * visible as a native host without a usable Bluetooth transport. Returns the
 * raw capabilities for the UI branches.
 */
export const detectTransports = (): AvailableTransports => {
  const detected = detectTransportCapabilities();
  nativeHost.set(detected.nativeHost);
  availableTransports.set(detected.transports);
  const resolved = resolveConnectionType(detected.transports, loadSavedConnectionType());
  if (resolved !== null) {
    connectionType.set(resolved);
  }
  return detected.transports;
};

/**
 * Choose a transport while idle and disconnected. Persists the preference;
 * returns false when the choice is not allowed or not available.
 */
export const selectConnectionType = (type: TransportKind): boolean => {
  if (get(connectionState) !== "disconnected" || get(printState) !== "idle") return false;
  if (connectionRuntime.isBusy()) return false;
  if (!isTransportAvailable(get(availableTransports), type)) return false;
  connectionType.set(type);
  connectionError.set("");
  saveConnectionType(type);
  return true;
};

/**
 * Start one connection attempt. `options.deviceId` is reserved for NiimBlue's
 * explicit advanced automation id: the native client connects to that exact
 * device instead of opening the plugin picker. The id goes through the same
 * session ownership and failed-setup release as a picked device.
 */
export const connect = async (options: { deviceId?: string } = {}): Promise<void> =>
  connectionRuntime.connect({ transport: get(connectionType), deviceId: options.deviceId });

export const disconnect = (): Promise<void> => connectionRuntime.disconnect();

/**
 * Retry the failed shutdown of the retained handle. Only after this succeeds
 * are the SDK resources released, so the user may connect again; nothing
 * reconnects in the background.
 */
export const recoverConnection = (): Promise<boolean> => connectionRuntime.recoverConnection();

/**
 * Refresh the device information and RFID snapshot through the current
 * client. Duplicate clicks share one read, printing blocks new reads, and a
 * response from a superseded session can never update a newer connection.
 */
const sessionIds = new WeakMap<object, number>();
let nextSessionId = 0;
const sessionIdFor = (session: ConnectionSession): string => {
  let id = sessionIds.get(session);
  if (id === undefined) {
    id = ++nextSessionId;
    sessionIds.set(session, id);
  }
  return `printer-session-${id}`;
};

/** Narrow guard for adapter packet exchanges on this session's client. */
const exchangeGuardForClient = (client: PrinterPort): RequestGuard => {
  const active = currentSession();
  const current = active !== undefined && active.client === client ? active : undefined;
  return {
    signal: current?.closed.signal,
    check: () => {
      current?.closed.signal.throwIfAborted();
      assertClientWritable(client);
    },
  };
};

/** Convert the UI compatibility store into adapter values without guessing. */
const legacyDeviceSettingValues = (settings: DeviceSettings): DeviceSettingsValues => {
  const values: {
    powerSound?: boolean;
    connectionSound?: boolean;
    autoShutdownTime?: AutoShutdownDelay;
  } = {};
  if (settings.powerSound !== undefined) values.powerSound = settings.powerSound;
  if (settings.connectionSound !== undefined) values.connectionSound = settings.connectionSound;
  if (settings.autoShutdownTime !== undefined) {
    const delay = autoShutdownDelayFromSdk(settings.autoShutdownTime);
    if (delay !== undefined) values.autoShutdownTime = delay;
  }
  return values;
};

/** Project only proven adapter snapshot values onto the legacy store shape. */
const deviceSettingsFromSnapshot = (snapshot: DeviceSettingsSnapshot): DeviceSettings => {
  const values = deviceSettingValuesFromSnapshot(snapshot);
  return {
    ...(values.powerSound === undefined ? {} : { powerSound: values.powerSound }),
    ...(values.connectionSound === undefined ? {} : { connectionSound: values.connectionSound }),
    ...(values.autoShutdownTime === undefined
      ? {}
      : { autoShutdownTime: autoShutdownDelayToSdk(values.autoShutdownTime) }),
  };
};

const currentDeviceSettingsSnapshot = (): DeviceSettingsSnapshot =>
  parseDeviceSettingsSnapshot({
    connected: true,
    stale: false,
    sessionRevision: get(connectionSessionRevision),
    values: legacyDeviceSettingValues(get(deviceSettings)),
  }).snapshot;

const publishReadSetting = (field: AdapterSettingReadField, value: boolean | ShutdownCode): void => {
  const snapshot = currentDeviceSettingsSnapshot();
  if (field === "powerSound") {
    deviceSettings.set(deviceSettingsFromSnapshot(
      withSettingValue(snapshot, "powerSound", Boolean(value)),
    ));
  } else if (field === "connectionSound") {
    deviceSettings.set(deviceSettingsFromSnapshot(
      withSettingValue(snapshot, "connectionSound", Boolean(value)),
    ));
  } else {
    const delay = autoShutdownDelayFromSdk(value as ShutdownCode);
    if (delay === undefined) return;
    deviceSettings.set(deviceSettingsFromSnapshot(
      withSettingValue(snapshot, "autoShutdownTime", delay),
    ));
  }
};

/** Read settings for one session; shared by the dialog and device refresh. */
const performDeviceSettingsRead = async (current: ConnectionSession): Promise<boolean> => {
  const inFlight = deviceSettingsRead.current;
  if (inFlight !== undefined) return inFlight.session === current ? inFlight.promise : false;
  if (deviceWriteToken !== undefined || connectionRuntime.isFirmwareRunning()) return false;
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  if (currentSession() !== current) return false;

  deviceSettingsError.set("");
  deviceSettingsReading.set(true);
  // A new explicit read supersedes the last saved/failed operation message.
  deviceSettingWrite.set(undefined);

  let entry!: { session: ConnectionSession; promise: Promise<boolean> };
  const task = (async (): Promise<boolean> => {
    const summary = await current.client.readSettings({
      resolveGuard: () => exchangeGuardForClient(current.client),
      canContinue: () =>
        currentSession() === current &&
        get(connectionState) === "connected" &&
        get(printState) === "idle" &&
        !connectionRuntime.isFirmwareRunning(),
      onValue: (field, value) => publishReadSetting(field, value),
      onError: (error) => deviceSettingsError.set(`${error}`),
    });
    if (summary.readAny && currentSession() === current) deviceSettingsAttempted.set(true);
    return summary.readAny && !summary.failed;
  })().finally(() => {
    if (deviceSettingsRead.current === entry) deviceSettingsRead.current = undefined;
    if (currentSession() === current) deviceSettingsReading.set(false);
  });
  entry = { session: current, promise: task };
  deviceSettingsRead.current = entry;
  return task;
};

/**
 * Read the three device settings. Printing and a device refresh block a new
 * read; a read already in flight is shared instead of sending duplicates.
 */
export const readDeviceSettings = async (): Promise<boolean> => {
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  if (connectionRuntime.isFirmwareRunning()) return false;
  if (get(deviceInfoRefreshing)) return false;
  const current = currentSession();
  if (current === undefined) return false;
  return performDeviceSettingsRead(current);
};

/**
 * A refused write leaves the previously proven value untouched, but an
 * unconfirmed write may already have changed the device. The adapter snapshot
 * drops only the possibly changed field (or every value for reset); a later
 * successful read proves the actual value again.
 */
const forgetUnconfirmedSetting = (
  field: DeviceSettingField,
  outcome?: Extract<SettingWriteOutcome, { status: "unconfirmed" }>,
): void => {
  const snapshot = currentDeviceSettingsSnapshot();
  const next = outcome === undefined
    ? invalidateSettingValue(snapshot, field)
    : applySettingWriteOutcome(snapshot, outcome);
  deviceSettings.set(deviceSettingsFromSnapshot(next));
  if (field === "reset") deviceSettingsError.set("");
};

type DeviceSettingWriteSpec =
  | { field: "powerSound"; value: boolean }
  | { field: "connectionSound"; value: boolean }
  | { field: "autoShutdownTime"; value: AutoShutdownDelay }
  | { field: "reset" };

/**
 * Run one settings write. Only a write that belongs to the still-current,
 * still-connected session may publish its value or a result; a close or a
 * replaced session drops the old outcome. An explicit device refusal keeps the
 * last proven value, while an unconfirmed result invalidates it.
 */
const runDeviceSettingWrite = async (
  spec: DeviceSettingWriteSpec,
): Promise<boolean> => {
  const field = spec.field;
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  if (get(deviceInfoRefreshing) || get(deviceSettingsReading)) return false;
  if (deviceWriteToken !== undefined || connectionRuntime.isFirmwareRunning()) return false;
  const current = currentSession();
  if (current === undefined) return false;

  const token = `device-setting-${++deviceWriteSeq}`;
  const guard: OperationGuard = {
    operation: "setting-write",
    sessionId: sessionIdFor(current),
    sessionRevision: current.closeSeq,
    token,
  };
  const request = { ...spec, guard } as SettingWriteRequest;
  deviceWriteToken = token;
  deviceSettingWrite.set({ field, state: "running" });

  let outcome: SettingWriteOutcome;
  try {
    outcome = await current.client.writeSetting(request, {
      resolveGuard: () => exchangeGuardForClient(current.client),
    });
  } catch (error) {
    // The adapter classifies protocol failures; keep a defensive fallback so
    // an unexpected throw still follows the unconfirmed rule.
    if (deviceWriteToken === token) {
      if (currentSession() === current && get(connectionState) === "connected") {
        forgetUnconfirmedSetting(field);
        deviceSettingWrite.set({ field, state: "unconfirmed", detail: `${error}` });
      }
      deviceWriteToken = undefined;
    }
    return false;
  }

  if (outcome.status !== "confirmed") {
    if (deviceWriteToken === token) {
      // A close during the write already cleared the session state; only a
      // still-current, connected session can show the result for its value.
      if (currentSession() === current && get(connectionState) === "connected") {
        const detail = "error" in outcome && outcome.error !== undefined
          ? outcome.error.detail ?? outcome.status
          : outcome.status;
        if (outcome.status === "explicitly-rejected") {
          deviceSettingWrite.set({ field, state: "failed", detail });
        } else if (outcome.status === "unconfirmed") {
          forgetUnconfirmedSetting(field, outcome);
          deviceSettingWrite.set({ field, state: "unconfirmed", detail });
        } else {
          // No bytes were submitted: keep every proven value and clear the
          // transient running state without claiming a refusal or a change.
          deviceSettingWrite.set(undefined);
        }
      }
      deviceWriteToken = undefined;
    }
    return false;
  }

  // A close or a newer session cleared the token while the reply was in
  // flight; never let that old result look like a success in the new UI.
  if (deviceWriteToken !== token) return false;
  deviceWriteToken = undefined;
  if (currentSession() !== current || get(connectionState) !== "connected") return false;

  current.client.publishSetting(
    field,
    "value" in spec ? spec.value : undefined,
  );
  deviceSettings.set(deviceSettingsFromSnapshot(
    applySettingWriteOutcome(currentDeviceSettingsSnapshot(), outcome),
  ));
  if (field === "reset") deviceSettingsError.set("");
  deviceSettingsAttempted.set(true);
  deviceSettingWrite.set({ field, state: "saved" });
  return true;
};

export const setDevicePowerSound = (enabled: boolean): Promise<boolean> =>
  runDeviceSettingWrite({ field: "powerSound", value: enabled });

export const setDeviceConnectionSound = (enabled: boolean): Promise<boolean> =>
  runDeviceSettingWrite({ field: "connectionSound", value: enabled });

export const setDeviceAutoShutdownTime = (value: ShutdownCode): Promise<boolean> => {
  const delay = autoShutdownDelayFromSdk(value);
  if (delay === undefined) return Promise.resolve(false);
  return runDeviceSettingWrite({ field: "autoShutdownTime", value: delay });
};

/**
 * Send the SDK's reset ("clear settings") command. Any settings snapshot from
 * before the reset is dropped instead of being shown as current.
 */
export const resetPrinterDevice = async (): Promise<boolean> =>
  runDeviceSettingWrite({ field: "reset" });

/** Start the SDK heartbeat timer for the current, idle session. */
export const startPrinterHeartbeat = (): boolean => {
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  const current = currentSession();
  if (current === undefined || deviceWriteToken !== undefined || get(deviceSettingsReading) || connectionRuntime.isFirmwareRunning()) return false;
  return connectionRuntime.startHeartbeat();
};

/** Stop the SDK heartbeat timer for the current session. */
export const stopPrinterHeartbeat = (): boolean => {
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  const current = currentSession();
  if (current === undefined || deviceWriteToken !== undefined || get(deviceSettingsReading) || connectionRuntime.isFirmwareRunning()) return false;
  return connectionRuntime.stopHeartbeat();
};

/**
 * Send one firmware image through the mature niimbluelib 0.50.1 upload.
 *
 * The whole operation is bound to the session that was current when it
 * started: the SDK still performs every packet, CRC check, chunk request and
 * commit, but a close, unplug or replacement session clears the token before
 * the pending promise settles, so its late progress or success cannot describe
 * the new connection. A second call while one is running returns without
 * touching the device.
 *
 * The heartbeat timer is stopped before the first firmware packet because the
 * SDK serialises heartbeat and firmware sends on the same client. A failure
 * that leaves the same connection usable restores the timer when it had been
 * running; success closes the connection exactly like the original updater.
 */
export const runFirmwareUpgrade = async (
  data: Uint8Array,
  version: string,
): Promise<boolean> => {
  // Validate at the submission boundary as well: the button can lag behind an
  // edit, and an empty image or a version that cannot be encoded as two bytes
  // must never reach the device.
  if (!(data instanceof Uint8Array) || data.byteLength === 0) return false;
  if (firmwareVersionBytes(version) === null) return false;
  if (connectionRuntime.isFirmwareRunning()) return false;
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  if (get(deviceInfoRefreshing) || get(deviceSettingsReading) || deviceWriteToken !== undefined) return false;
  const current = currentSession();
  if (current === undefined) return false;

  const heartbeatWasRunning = get(heartbeatRunning);
  let confirmedPublished = false;
  let successFinalization: Promise<boolean> | undefined;
  const run = current.beginFirmware({
    onProgress: (progress) => {
      firmwareUpdate.set({
        state: "running",
        currentChunk: progress.currentChunk,
        totalChunks: progress.totalChunks,
      });
    },
    onSettlement: (settlement) => {
      // The adapter calls this synchronously when the SDK upload settles,
      // before a settlement-adjacent disconnect or replacement run can start.
      if (settlement.status === "invalidated") return;
      if (settlement.status === "failed") {
        if (currentSession() === current && get(connectionState) === "connected") {
          // The connection survived the failure, so put the idle protection back
          // the way the employee had it. Success below closes it instead.
          if (heartbeatWasRunning) startPrinterHeartbeat();
          firmwareUpdate.set({
            state: "failed",
            detail: settlement.error instanceof Error ? settlement.error.message : `${settlement.error}`,
            commit: settlement.commit,
          });
        }
        return;
      }
      if (currentSession() !== current) return;
      confirmedPublished = true;
      const progress = get(firmwareUpdate);
      firmwareUpdate.set({
        state: "succeeded",
        finalizing: true,
        ...(progress?.currentChunk === undefined ? {} : { currentChunk: progress.currentChunk }),
        ...(progress?.totalChunks === undefined ? {} : { totalChunks: progress.totalChunks }),
      });
      // Finalize the confirmed success in the same settlement turn: start the
      // close synchronously so the next microtask cannot enter a new upload on
      // the session that just succeeded, then wait for the close outcome.
      successFinalization = (async () => {
        let disconnectError: string | undefined;
        try {
          await disconnect();
        } catch (error) {
          disconnectError = error instanceof Error ? error.message : `${error}`;
        }
        // `disconnect()` can return early while another close is still in flight.
        // Only claim the device was disconnected when that actually happened.
        if (disconnectError === undefined && get(connectionState) === "connected") {
          disconnectError = "The printer is still connected.";
        }
        firmwareUpdate.update(update => update?.state === "succeeded"
          ? {
              ...update,
              finalizing: false,
              ...(disconnectError === undefined ? {} : { disconnectError }),
            }
          : update);
        return true;
      })();
    },
  });
  if (run === undefined) return false;
  firmwareUpdate.set({ state: "running" });
  current.client.stopHeartbeat();
  heartbeatRunning.set(false);

  // Keep the complete SDK implementation and the real image bytes.
  const settlement = await connectionRuntime.runUpload(run, data, version);

  // A close, unplug or newer session already published `interrupted` and
  // invalidated this run. Never let the old promise change the new UI.
  if (settlement.status === "invalidated") return false;
  if (settlement.status === "failed" || !confirmedPublished) return false;
  return successFinalization === undefined ? false : await successFinalization;
};

export const refreshDeviceInfo = async (): Promise<boolean> => {
  if (get(connectionState) !== "connected" || get(printState) !== "idle") return false;
  if (connectionRuntime.isFirmwareRunning()) return false;
  const current = currentSession();
  if (current === undefined) return false;
  // Share an existing refresh even while its settings phase holds the reading
  // flag, before treating a separate settings read as a blocker.
  if (deviceInfoRefresh.current !== undefined) return deviceInfoRefresh.current.promise;
  if (deviceWriteToken !== undefined || get(deviceSettingsReading)) return false;

  deviceInfoError.set("");
  // A retry on an already stale snapshot can still use the existing
  // restricted print plan. Its interruption cannot make it more stale.
  printRefreshPending.set(!get(deviceInfoPaperStale));
  deviceInfoRefreshing.set(true);

  // Each step re-checks that this session is still the active, idle one. A
  // read already in flight is allowed to settle, but a print start, a close
  // or a newer session stops the refresh before the next read.
  const canContinue = () =>
    currentSession() === current &&
    get(connectionState) === "connected" &&
    get(printState) === "idle" &&
    !connectionRuntime.isFirmwareRunning();

  // A failed or interrupted refresh keeps the previous paper snapshot marked
  // stale. Clearing the error (or merely becoming idle) must not make that
  // snapshot applicable again.
  const markStale = () => {
    if (currentSession() === current) deviceInfoPaperStale.set(true);
  };

  let created!: Promise<boolean>;
  const task = (async () => {
    try {
      await current.client.fetchPrinterInfo();
      if (!canContinue()) {
        markStale();
        return false;
      }
      await current.client.fetchRfidInfo();
      // A state change during the second read means this result no longer
      // describes an idle, current session.
      if (!canContinue()) {
        markStale();
        return false;
      }
      if (currentSession() === current) {
        deviceInfoPaperStale.set(false);
        printRefreshPending.set(false);
      }
      // A refresh also proves the three setting values; the paper snapshot is
      // already settled, so a settings read interrupted by a later print does
      // not invalidate it.
      await performDeviceSettingsRead(current);
      return true;
    } catch (error) {
      if (currentSession() === current) {
        deviceInfoError.set(`${error}`);
        deviceInfoPaperStale.set(true);
      }
      return false;
    } finally {
      if (currentSession() === current) {
        printRefreshPending.set(false);
        deviceInfoRefreshing.set(false);
      }
      if (deviceInfoRefresh.current?.promise === created) deviceInfoRefresh.current = undefined;
    }
  })();
  created = task;
  deviceInfoRefresh.current = { session: current, promise: task };
  return task;
};

export interface PrintOptions {
  /** UI-only context, never included in the device page plan. */
  origin?: PrintOrigin;
  output?: OutputPlan;
  /** Clock captured for this print preview or direct print job. */
  formatDate?: ReturnType<typeof capturePrintTime>;
  quantity?: number;
  density?: number;
  /** D110M_V4 print speed: 0 is slow/high quality, 1 is normal (the default). */
  speed?: 0 | 1;
  /** Consumable/label type sent to the SDK task; defaults to WithGaps. */
  labelType?: LabelTypeCode;
  /** Single-label UI only. Other callers retain the SDK's default semantics. */
  singleStock?: "automatic" | "manual";
  /**
   * Effective SDK print task for this call. When omitted, the connected
   * client's detected task is used, keeping the original D110 fallback for
   * quick print and other old callers.
   */
  printTaskName?: LegacyPrintTaskName;
  postProcess?: PostProcessType;
  /** Whole-page pre-press inversion, after the monochrome mode. */
  postProcessInvert?: boolean;
  /** Whole-page horizontal mirror, after inversion and before the offset. */
  postProcessMirror?: boolean;
  /** Dark/black luminance threshold; also the first threshold of red/black. */
  threshold?: number;
  /** Red separation threshold for the red/black mode; 100 is the default. */
  thresholdRed?: number;
  /** Atkinson error-diffusion strength (0-1.5); 1 is the NiimBlue default. */
  strength?: number;
  /** Atkinson serpentine (bidirectional) scan; defaults to on. */
  serpentine?: boolean;
  /** Screentone screen cell size in pixels; 5 is the NiimBlue dialog default. */
  screentoneDotSize?: number;
  /** Screentone screen angle in degrees; 45 is the NiimBlue dialog default. */
  screentoneAngle?: number;
  /** Screentone or grayscale contrast (0-127); 60 is the NiimBlue dialog default. */
  contrast?: number;
  /** Grayscale brightness (0-255); 128 is the NiimBlue dialog default. */
  brightness?: number;
  /**
   * Page color the actual SDK task will receive. The print path resolves it
   * from the connected task's capability; the preview passes the same value so
   * its paper-edge ink checks match the delivered encoding.
   */
  pageColor?: PageColor;
  variables?: Record<string, string>;
  sequenceIndex?: number;
  /** Source PDF page for page-level error diagnostics and paged preview. */
  sourcePage?: number;
  /** Output position/count/file for unambiguous multi-file page diagnostics. */
  pdfLocation?: PdfFailureLocation;
}

/** Initial print settings shared by the print dialog and Quick Print. */
export const DEFAULT_PRINT_OPTIONS = {
  quantity: 1,
  speed: 1,
  postProcess: "threshold",
  postProcessInvert: false,
  postProcessMirror: false,
  threshold: 140,
  thresholdRed: 100,
  strength: 1,
  serpentine: true,
  screentoneDotSize: 5,
  screentoneAngle: 45,
  contrast: 60,
  brightness: 128,
} as const satisfies PrintOptions;

export type PrintTaskPort<Image = unknown> = RuntimePrintTaskPort<Image>;

export class PrintCancelledError extends AppPrintError {
  constructor() {
    // The raw text stays in the message and logs. The tagged reason lets a
    // caller that surfaces this cancellation re-render only the app wording
    // in the current interface language.
    super("Print cancelled", { reason: { code: "cancelled" } });
    this.name = "PrintCancelledError";
  }
}

export class PrintDisconnectedError extends AppPrintError {
  constructor(message = "Printer disconnected during printing") {
    super(message, { reason: { code: "disconnected" } });
    this.name = "PrintDisconnectedError";
  }
}

export type { PrinterPageStatus, PrintStatusSource, WaitForPagesOptions };

export {
  B21_PRINT_END_POLL_INTERVAL_MS, B21_PRINT_END_TOTAL_TIMEOUT_MS, type WaitForPrintEndOptions,
} from "$/printer-adapter/b21-print";
const PRINT_END_TOTAL_TIMEOUT_MS = 30_000;

/** Bound the local wait as well as the SDK's queued and in-flight exchange. */
async function withPrintEndDeadline<T>(
  parent: AbortSignal | undefined,
  timeoutMs: number,
  run: (wait: PrintEndWait, deadline: number) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const controller = new AbortController();
  const { signal } = controller;
  const onCancel = () => {
    const reason = parent?.reason;
    controller.abort(reason instanceof PrintDisconnectedError || reason instanceof PrintCancelledError
      ? reason : new PrintCancelledError());
  };
  const onDeadline = () => controller.abort(new PrintEndError(
    "The printer did not confirm the end of the print task before the deadline.",
    { reason: { code: "end-deadline" } },
  ));
  const check = () => {
    if (Date.now() >= deadline) onDeadline();
    signal.throwIfAborted();
  };
  let rejectWait!: (error: unknown) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectWait = reject; });
  const onAbort = () => rejectWait(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  parent?.addEventListener("abort", onCancel, { once: true });
  if (parent?.aborted) onCancel();
  const timer = setTimeout(onDeadline, Math.max(0, deadline - Date.now()));
  try {
    const running = async () => {
      check();
      return run({ signal, check }, deadline);
    };
    const result = await Promise.race([interrupted, running()]);
    check();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    parent?.removeEventListener("abort", onCancel);
  }
}

const b21EndPolicy: EndPolicy = {
  withDeadline: withPrintEndDeadline,
  sendError(error) {
    if (error instanceof PrintCancelledError || error instanceof PrintDisconnectedError) return error;
    const detail = error instanceof Error ? error.message : String(error);
    return new AppPrintError(
      `The printer did not confirm the end of the print task: ${detail}.`,
      { reason: { code: "end-unconfirmed-cause", detail } },
      { cause: error },
    );
  },
  notConfirmed: () => new AppPrintError(END_NOT_CONFIRMED_MESSAGE, { reason: { code: "end-unconfirmed" } }),
};

/** Compatibility entry for direct callers of the serial confirmation loop. */
export const waitForPrintEndConfirmed = (
  sendPrintEnd: (wait: PrintEndWait) => Promise<boolean>,
  options: WaitForPrintEndOptions = {},
): Promise<void> => confirmB21End(sendPrintEnd, options, b21EndPolicy);

// Keep display diagnostics and cancellation identity in the application.
const statusFailures: StatusFailures = {
  interrupted: reason => reason instanceof PrintCancelledError || reason instanceof PrintDisconnectedError
    ? reason : new PrintCancelledError(),
  timeout: expected => new AppPrintError("Timeout waiting print status", {
    reason: { code: "page-status-timeout", expected },
  }),
  stalled: (expected, status) => new AppPrintError(
    `Printer did not confirm page ${expected} ` +
      `(stuck at page ${status.page}, print ${status.pagePrintProgress}%, feed ${status.pageFeedProgress}%)`,
    {
      reason: {
        code: "page-status-stall", expected, page: status.page,
        print: status.pagePrintProgress, feed: status.pageFeedProgress,
      },
    },
  ),
};

export const waitForPagesReported = (
  source: PrintStatusSource, expectedPages: number, options: WaitForPagesOptions = {},
): Promise<void> => pollReportedPages(source, expectedPages, options, statusFailures);

export const END_NOT_CONFIRMED_MESSAGE =
  "Print finished, but the printer did not confirm the end of the print task. " +
  "Paper may have been printed; check the printer before starting another print.";
const END_REJECTED_MESSAGE =
  "The printer rejected the request to end the print task. Check the paper before starting another print.";

class PrintEndError extends AppPrintError {
  constructor(message: string, failure?: PrintFailure, options?: ErrorOptions) {
    super(message, failure ?? { reason: { code: "end-unconfirmed" } }, options);
  }
}

const causeMessage = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);

/**
 * Preserve an app-owned cause as its structured reason. Anything else is a
 * device/browser/vendor message and stays verbatim in `detail`.
 */
const printFailureForCause = (cause: unknown): PrintFailure =>
  printFailureFromError(cause) ?? { detail: causeMessage(cause) };

const appendPrintFailure = (head: PrintFailure, tail: PrintFailure): PrintFailure =>
  head.next ? { ...head, next: appendPrintFailure(head.next, tail) } : { ...head, next: tail };

const withPrintRecovery = (failure: PrintFailure, recovery: PrintRecovery): PrintFailure =>
  failure.next ? { ...failure, next: withPrintRecovery(failure.next, recovery) } : { ...failure, recovery };

/** Keep every cause, in the order it arrived, under one app recovery step. */
const combinePrintFailures = (causes: unknown[], recovery?: PrintRecovery): PrintFailure => {
  const [first, ...rest] = causes.map(printFailureForCause);
  const combined = rest.reduce(appendPrintFailure, first ?? { detail: "" });
  return recovery ? withPrintRecovery(combined, recovery) : combined;
};

/** Preserve the SDK task's own finalization and distinguish a reply from a failed exchange. */
const endOrdinaryPrintTask = async (
  owner: ConnectionSession, sendEnd: () => Promise<boolean>, beforeContent = false,
): Promise<boolean> => {
  const bridge = owner.endState;
  const reply: { accepted?: boolean } = {};
  bridge.ordinaryEndReply = reply;
  let accepted: boolean;
  try {
    accepted = await sendEnd();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (reply.accepted !== undefined) {
      const result = reply.accepted ? "The printer confirmed the end of the print task." : END_REJECTED_MESSAGE;
      const deadline = error instanceof PrintEndError &&
        printFailureFromError(error)?.reason?.code === "end-deadline";
      // The end reply already settled the acceptance/rejection fact. Any
      // later failure belongs only to the subsequent cleanup exchange,
      // including an interruption caused by cancellation or disconnection.
      const interruption = deadline
        ? "deadline" as const
        : error instanceof PrintDisconnectedError
          ? "disconnected" as const
          : error instanceof PrintCancelledError
            ? "cancelled" as const
            : undefined;
      const cleanupDetail = deadline
        ? "The print-end cleanup did not finish before the deadline."
        : interruption === "cancelled"
          ? "The print-end cleanup was cancelled."
          : detail;
      const knownCleanup = interruption === undefined
        ? { detail: cleanupDetail }
        : { interruption };
      const cleanupFailure: PrintFailure = {
        reason: reply.accepted
          ? { code: "end-confirmed-cleanup", ...knownCleanup }
          : { code: "end-rejected-cleanup", ...knownCleanup },
        ...(deadline ? { recovery: "reconnect" as const } : {}),
      };
      const cleanupError = new PrintEndError(
        `${result} Subsequent cleanup failed: ${cleanupDetail}`,
        cleanupFailure,
        { cause: error },
      );
      if (deadline) {
        const message = `${cleanupError.message} ` +
          "Disconnect and reconnect the printer before starting another print.";
        owner.printRecoveryMessage = message;
        owner.printRecoveryFailure = cleanupFailure;
        owner.printCleanupRecovery = { message, failure: cleanupFailure };
      }
      throw cleanupError;
    }
    if (error instanceof PrintCancelledError || error instanceof PrintDisconnectedError) {
      owner.printRecoveryMessage = PRINT_RECOVERY_MESSAGE;
      owner.printRecoveryFailure = { reason: { code: "previous-unconfirmed" } };
      throw error;
    }
    // A generic device error can interrupt any SDK wait. The PrintEnd reply
    // can still arrive later on this connection.
    const failure: PrintFailure = error instanceof PrintEndError
      ? printFailureFromError(error) ?? { detail }
      : { reason: { code: "end-unconfirmed-cause", detail } };
    owner.printRecoveryMessage = error instanceof PrintEndError
      ? `${detail} ${PRINT_RECOVERY_STEPS}`
      : `The printer did not confirm the end of this print task: ${detail}. ${PRINT_RECOVERY_STEPS}`;
    // An unknown end may already have produced a label and a late reply can
    // reach the same connection, so the stored failure must carry the same
    // paper check and forced reconnect that the raw diagnostic states.
    // Confirmed/rejected cleanup ends returned above with their own meaning.
    const failureWithRecovery = withPrintRecovery(failure, "check-paper-reconnect");
    owner.printRecoveryFailure = failureWithRecovery;
    throw new PrintEndError(owner.printRecoveryMessage, failureWithRecovery, { cause: error });
  } finally {
    if (bridge.ordinaryEndReply === reply) bridge.ordinaryEndReply = undefined;
  }
  if (!accepted) {
    const failure: PrintFailure = { reason: { code: "end-rejected", ...(beforeContent && { beforeContent }) } };
    throw new PrintEndError(beforeContent ? printFailureText("en", failure) : END_REJECTED_MESSAGE, failure);
  }
  return accepted;
};

// A blocked native status write may still own the SDK mutex. Give cleanup
// one bounded attempt, independent of user cancellation but tied to the session.
const endStatusPrintTask = (
  owner: ConnectionSession, send: () => Promise<boolean>, onDeadline: () => void,
  taskSignal?: AbortSignal,
) =>
  endOrdinaryPrintTask(owner, async () => {
    const bridge = owner.endState;
    const closed = owner.closed.signal;
    // Observe the connection's close independently of the task signal. If the
    // user cancelled first, keep that earlier reason when the close arrives.
    const closeParent = new AbortController();
    const onSessionClosed = () => {
      const reason = taskSignal?.aborted && taskSignal.reason instanceof PrintCancelledError
        ? taskSignal.reason
        : closed.reason;
      closeParent.abort(reason instanceof PrintDisconnectedError || reason instanceof PrintCancelledError
        ? reason : new PrintDisconnectedError());
    };
    if (!closed.aborted) closed.addEventListener("abort", onSessionClosed, { once: true });
    try {
      // The SDK task still owns one finalizer after an unplug. Allow it to
      // run, but a retired session must fail before any transport hand-off.
      return await withPrintEndDeadline(
        closed.aborted ? undefined : closeParent.signal,
        PRINT_END_TOTAL_TIMEOUT_MS,
        wait => {
          wait.signal.addEventListener("abort", onDeadline, { once: true });
          bridge.printEndWait = {
            signal: wait.signal,
            check: () => {
              closed.throwIfAborted();
              assertClientWritable(owner.client);
              wait.check();
            },
          };
          return send();
        },
      );
    } finally {
      closed.removeEventListener("abort", onSessionClosed);
      bridge.printEndWait?.signal.removeEventListener("abort", onDeadline);
      bridge.printEndWait = undefined;
    }
  });

/**
 * Keep the row's source PDF page on failures from that row's own page work.
 * Cancellation stays a cancellation, non-PDF rows are unchanged, and a failure
 * that already identifies its page (preflight/render reasons) is not repeated.
 */
const tagRowPageFailure = (error: unknown, row: BatchPrintRow, rows?: BatchPrintRow[]): unknown => {
  const sourcePage = row.pdfSourcePage;
  if (sourcePage === undefined || error instanceof PrintCancelledError) return error;
  const location = pdfFailureLocationFromRow(row, rows?.length) ?? { sourcePage };
  if (error instanceof AppPrintError) {
    const hadPage = printFailureSourcePage(error.failure) !== undefined;
    const failure = withPrintFailurePdfLocation(error.failure, location);
    if (failure === error.failure) return error;
    // Keep the concrete error type (for example PrintDisconnectedError) so the
    // existing reconnect and cancellation handling still recognizes it.
    (error as { failure: PrintFailure }).failure = failure;
    if (!hadPage) {
      const prefix = printFailurePagePrefix(readStatusLocale(), sourcePage, location);
      if (!error.message.startsWith(prefix)) error.message = `${prefix}${error.message}`;
    } else {
      const message = printFailureText(readStatusLocale(), failure);
      if (message) error.message = message;
    }
    return error;
  }
  const detail = causeMessage(error);
  const failure = withPrintFailurePdfLocation({ detail }, location);
  return new AppPrintError(
    `${printFailurePagePrefix(readStatusLocale(), sourcePage, location)}${detail}`,
    failure,
    { cause: error },
  );
};

/** Execute a batch against one initialized task and always end the task. */
export const executeBatchPrintTask = async <Image>(
  task: PrintTaskPort<Image>,
  rows: BatchPrintRow[],
  encodeRow: (row: BatchPrintRow) => Promise<Image>,
  onRowStarted?: (row: BatchPrintRow) => void,
  onRowCompleted?: (row: BatchPrintRow) => void,
): Promise<void> => {
  let printFailed = false;
  let primaryError: unknown;
  try {
    await task.printInit();
    for (const row of rows) {
      onRowStarted?.(row);
      try {
        const image = await encodeRow(row);
        await task.printPage(image, row.quantity);
        await task.waitForPageFinished();
      } catch (error) {
        throw tagRowPageFailure(error, row, rows);
      }
      onRowCompleted?.(row);
    }
    await task.waitForFinished();
  } catch (error) {
    printFailed = true;
    primaryError = error;
    throw error;
  } finally {
    // Cleanup must always run. When the print itself failed or was cancelled,
    // its result stays primary and a cleanup problem is only extra evidence.
    // A successful print that cannot confirm its end is a failed print because
    // the paper may already have been produced.
    let cleanupError: Error | undefined;
    try {
      const ended = await task.printEnd(primaryError);
      if (!ended) cleanupError = new AppPrintError(END_NOT_CONFIRMED_MESSAGE, { reason: { code: "end-unconfirmed" } });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (error instanceof PrintEndError || error instanceof PrintCancelledError || error instanceof PrintDisconnectedError) {
        cleanupError = error;
      } else {
        cleanupError = new AppPrintError(
          `The printer did not confirm the end of the print task: ${detail}. ` +
            "Paper may have been printed; check the printer before starting another print.",
          { reason: { code: "end-unconfirmed-cause", detail } },
          { cause: error },
        );
      }
    }
    if (cleanupError !== undefined) {
      if (!printFailed) throw cleanupError;
      console.warn("printEnd cleanup failed after the original print error:", cleanupError);
    }
  }
};

function disposePrintScene(canvas: CustomCanvas) {
  // A staging canvas has no on-screen frame to finish. Do not wait for a
  // scheduled editor repaint (background tabs may not receive one).
  canvas.cancelRequestedRender();
  return canvas.dispose();
}

type OutputFailure = Extract<PrintFailureReason, { code: "output-range" }>;

function outputError(problem: OutputFailure["problem"], row?: number, sourcePage?: number, stock?: OutputFailure["stock"]) {
  const failure: PrintFailure = { reason: { code: "output-range", problem, row, sourcePage, ...(stock && { stock }) } };
  return new AppPrintError(printFailureText(readStatusLocale(), failure), failure);
}

type PrintPaperRegion = { left: number; top: number; width: number; height: number; radius: number };
type PaperPoint = { x: number; y: number };

function pointInPaperRegion(region: PrintPaperRegion, x: number, y: number): boolean {
  if (x < region.left || x >= region.left + region.width ||
      y < region.top || y >= region.top + region.height) return false;
  const radius = Math.max(0, Math.min(region.radius, region.width / 2, region.height / 2));
  if (!radius) return true;
  const cx = Math.min(Math.max(x, region.left + radius), region.left + region.width - radius);
  const cy = Math.min(Math.max(y, region.top + radius), region.top + region.height - radius);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius + 1e-9;
}

function pointInPaperRegions(regions: readonly PrintPaperRegion[], x: number, y: number): boolean {
  for (const region of regions) if (pointInPaperRegion(region, x, y)) return true;
  return false;
}

type PrintPaperCircle = {
  cx: number;
  cy: number;
  radius: number;
  width: number;
  height: number;
};
type PrintPaper = {
  regions: readonly PrintPaperRegion[];
  circle: PrintPaperCircle | null;
  fullRect: boolean;
  /** Main axis of a uniform split layout, for O(log n) region lookup. */
  splitAxis: "x" | "y" | null;
};

type PrintPaperBounds = { left: number; top: number; right: number; bottom: number };
type PrintPaperMirrorSums = { x: number; y: number };

// Same circle as CustomCanvas.drawLabelPaper: the legacy full-diameter circle
// centered on the label canvas, intersected with the original paper rectangle.
const printCircleRadius = (label: LabelProps): number => {
  const turns = label.paperTurns;
  return (turns === 1 || turns === 3 ? label.size.width : label.size.height) / 2;
};

function isFullRectPaper(regions: readonly PrintPaperRegion[], label: LabelProps): boolean {
  return regions.length === 1 &&
    regions[0].radius === 0 &&
    Math.abs(regions[0].left) < 1e-9 && Math.abs(regions[0].top) < 1e-9 &&
    Math.abs(regions[0].width - label.size.width) < 1e-9 &&
    Math.abs(regions[0].height - label.size.height) < 1e-9;
}

function printPaperFor(label: LabelProps): PrintPaper {
  if ((label.shape ?? "rect") === "circle") {
    const width = label.size.width;
    const height = label.size.height;
    const radius = printCircleRadius(label);
    if (!(width > 0 && height > 0 && radius > 0)) {
      return { regions: [], circle: null, fullRect: false, splitAxis: null };
    }
    return {
      regions: [],
      circle: { cx: width / 2, cy: height / 2, radius, width, height },
      fullRect: false,
      splitAxis: null,
    };
  }
  const regions = visiblePaperRects(label);
  let splitAxis: "x" | "y" | null = null;
  if (regions.length > 1) {
    const first = regions[0];
    const sameTop = regions.every(region =>
      Math.abs(region.top - first.top) < 1e-9 && Math.abs(region.height - first.height) < 1e-9);
    const sameLeft = regions.every(region =>
      Math.abs(region.left - first.left) < 1e-9 && Math.abs(region.width - first.width) < 1e-9);
    if (sameTop) splitAxis = "x";
    else if (sameLeft) splitAxis = "y";
  }
  return {
    regions,
    circle: null,
    fullRect: isFullRectPaper(regions, label),
    splitAxis,
  };
}

// The original white stock, excluding gray tails and off-paper areas. Circle
// labels keep the label canvas frame they have always used for scan bounds;
// their disk mask still decides every printed pixel.
function printPaperWhiteBounds(paper: PrintPaper, label: LabelProps): PrintPaperBounds {
  if (paper.circle || !paper.regions.length) {
    return { left: 0, top: 0, right: label.size.width, bottom: label.size.height };
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const region of paper.regions) {
    left = Math.min(left, region.left);
    top = Math.min(top, region.top);
    right = Math.max(right, region.left + region.width);
    bottom = Math.max(bottom, region.top + region.height);
  }
  return { left, top, right, bottom };
}

// Reflection sums (left + right, top + bottom) of the original white stock.
// A full-page mirror for an unsplit, tailless label keeps its exact old axis.
function printPaperMirrorSums(paper: PrintPaper, label: LabelProps): PrintPaperMirrorSums {
  const bounds = printPaperWhiteBounds(paper, label);
  return { x: bounds.left + bounds.right, y: bounds.top + bounds.bottom };
}

const mirrorCellIndex = (index: number, sum: number): number =>
  Math.floor(sum - index - 0.5);

function pointInPrintPaper(paper: PrintPaper, x: number, y: number): boolean {
  const circle = paper.circle;
  if (circle) {
    if (x < 0 || x >= circle.width || y < 0 || y >= circle.height) return false;
    const dx = x - circle.cx;
    const dy = y - circle.cy;
    return dx * dx + dy * dy <= circle.radius * circle.radius + 1e-9;
  }
  const regions = paper.regions;
  if (!regions.length) return false;
  if (regions.length > 4 && paper.splitAxis) {
    // Split rounded papers tile uniformly along one axis. Binary search finds
    // the overlapping segment(s) without testing every fold per pixel.
    const alongX = paper.splitAxis === "x";
    const key = alongX ? x : y;
    let low = 0;
    let high = regions.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      const start = alongX ? regions[middle].left : regions[middle].top;
      if (start <= key + 1e-9) low = middle;
      else high = middle - 1;
    }
    const from = Math.max(0, low - 1);
    const to = Math.min(regions.length - 1, low + 1);
    for (let index = from; index <= to; index++) {
      if (pointInPaperRegion(regions[index], x, y)) return true;
    }
    return false;
  }
  return pointInPaperRegions(regions, x, y);
}

const scopedSnapshotKeys = new WeakMap<object, string>();

// Avoid filtering the same already-scoped snapshot again when the batch path
// hands its filtered row canvas to the shared render entry point. Only the
// new object produced by paperScope is cached, never the caller's snapshot,
// and the key covers every label field that determines the paper shape.
function scopePrintSnapshot(canvasJson: FabricJson, label: LabelProps): FabricJson {
  const key = JSON.stringify([
    label.size, label.shape, label.split, label.splitParts,
    label.tailPos, label.tailLength, label.paperTurns, label.preprint?.version, label.preprint?.cornerRadiusMm, label.dpmm,
  ]);
  if (scopedSnapshotKeys.get(canvasJson) === key) return canvasJson;
  const scoped = paperScope(canvasJson, label);
  if (scoped && scoped !== canvasJson && typeof scoped === "object") {
    scopedSnapshotKeys.set(scoped, key);
  }
  return scoped;
}

function maskRasterToPaper(
  image: { data: Uint8ClampedArray; width: number; height: number },
  paper: PrintPaper,
  shiftX = 0,
  shiftY = 0,
): void {
  if (!paper.circle && !paper.regions.length) return;
  if (paper.fullRect && !shiftX && !shiftY) return;
  const { data, width, height } = image;
  for (let y = 0; y < height; y++) {
    const paperY = y - shiftY + 0.5;
    for (let x = 0; x < width; x++) {
      if (pointInPrintPaper(paper, x - shiftX + 0.5, paperY)) continue;
      const index = (y * width + x) * 4;
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      data[index + 3] = 255;
    }
  }
}

// Pre-press raster for a non-rectangular or tailed label: judge the original
// white stock first, discard gray tails and outside rounded/circular corners,
// then reflect inside the white area's own center. Off-paper artwork is never
// read into the paper and is never inverted.
function prepressPaperRaster(
  source: ImageData,
  paper: PrintPaper,
  mirrorSums: PrintPaperMirrorSums,
  invertPage: boolean,
  mirrorPage: boolean,
  verticalMirror: boolean,
): ImageData {
  const { width, height } = source;
  const output = copyImageData(source);
  const src = source.data;
  const data = output.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      let sx = x;
      let sy = y;
      if (mirrorPage) {
        if (verticalMirror) sy = mirrorCellIndex(y, mirrorSums.y);
        else sx = mirrorCellIndex(x, mirrorSums.x);
      }
      const inside = pointInPrintPaper(paper, x + 0.5, y + 0.5) &&
        (!mirrorPage ||
          (sx >= 0 && sx < width && sy >= 0 && sy < height &&
            pointInPrintPaper(paper, sx + 0.5, sy + 0.5)));
      if (!inside) {
        data[index] = 255;
        data[index + 1] = 255;
        data[index + 2] = 255;
        data[index + 3] = 255;
        continue;
      }
      const from = (sy * width + sx) * 4;
      const red = src[from];
      const green = src[from + 1];
      const blue = src[from + 2];
      if (invertPage) {
        const value = red + green + blue === 0 ? 255 : 0;
        data[index] = value;
        data[index + 1] = value;
        data[index + 2] = value;
      } else {
        data[index] = red;
        data[index + 1] = green;
        data[index + 2] = blue;
      }
      data[index + 3] = src[from + 3];
    }
  }
  return output;
}

// Pixel evidence for paper-edge barcode scans on asymmetric paper. The
// delivered content is mapped back to the original design orientation, keeping
// only source pixels that survive the white-paper mask, mirror and offset.
// This keeps the pre-invert page values and the page-anchored reference in
// original label coordinates.
function barcodePaperAnalysisRaster(
  processed: ImageData,
  paper: PrintPaper,
  mirrorSums: PrintPaperMirrorSums,
  mirrorPage: boolean,
  verticalMirror: boolean,
  plan: PrintOffsetPlan,
  offset: LabelProps["offset"],
): ImageData {
  const { width, height } = processed;
  const output = copyImageData(processed);
  const data = output.data;
  const inner = offset?.offsetType === "inner";
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let ux = x;
      let uy = y;
      if (mirrorPage) {
        if (verticalMirror) uy = mirrorCellIndex(y, mirrorSums.y);
        else ux = mirrorCellIndex(x, mirrorSums.x);
      }
      const outX = ux + plan.x;
      const outY = uy + plan.y;
      const survives = pointInPrintPaper(paper, x + 0.5, y + 0.5) &&
        (!mirrorPage || pointInPrintPaper(paper, ux + 0.5, uy + 0.5)) &&
        outX >= 0 && outX < plan.width && outY >= 0 && outY < plan.height &&
        (!inner || pointInPrintPaper(paper, outX + 0.5, outY + 0.5));
      if (survives) continue;
      const index = (y * width + x) * 4;
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      data[index + 3] = 255;
    }
  }
  return output;
}

function forwardPaperPoint(
  point: PaperPoint,
  label: LabelProps,
  mirror: boolean,
  verticalMirror: boolean,
  plan: PrintOffsetPlan,
  mirrorSums: PrintPaperMirrorSums,
  includeOffset = true,
): PaperPoint {
  const inner = includeOffset && label.offset?.offsetType === "inner";
  const shiftX = inner ? plan.x : 0;
  const shiftY = inner ? plan.y : 0;
  if (verticalMirror) return { x: point.x + shiftX, y: mirrorSums.y - point.y + shiftY };
  if (mirror) return { x: mirrorSums.x - point.x + shiftX, y: point.y + shiftY };
  return { x: point.x + shiftX, y: point.y + shiftY };
}

function codePaperRelation(
  points: readonly PaperPoint[],
  label: LabelProps,
  mirror: boolean,
  verticalMirror: boolean,
  plan: PrintOffsetPlan,
  mirrorSums: PrintPaperMirrorSums,
  includeOffset = true,
): "inside" | "outside" | "partial" {
  if (!points.length) return "inside";
  const mapped = points.map(point =>
    forwardPaperPoint(point, label, mirror, verticalMirror, plan, mirrorSums, includeOffset));
  return paperRelation(mapped, label);
}

// Resolve fonts, bindings, folds and mirror copies on the design grid first.
// Transform only the disposable scene. Group children inherit their parent's scale.
function projectScene(canvas: CustomCanvas, target: LabelProps, ratio: number) {
  // Fold and resolve the body first. Expand into the disposable print page
  // once, including any masks expressed in absolute document coordinates.
  const tail = target.preprint?.cable ? target.tailLength ?? 0 : 0;
  const dx = target.tailPos === "left" ? tail : 0;
  const dy = target.tailPos === "top" ? tail : 0;
  function project(object: NonNullable<FabricObject["clipPath"]>, root: boolean) {
    if (object instanceof QRCode) {
      const count = object.encodingResult.symbol?.getModuleCount();
      const { side, footprint } = object.geometry;
      if (count) object.printSide = (footprint === 1 ? Math.floor(side / count) * count : side) * ratio;
    }
    if (object instanceof Group) object.forEachObject(child => project(child, false));
    if (object.clipPath) project(object.clipPath, !!object.clipPath.absolutePositioned);
    if (object.strokeUniform) object.set("strokeWidth", object.strokeWidth * ratio);
    if (root) {
      object.set({ left: object.left * ratio + dx, top: object.top * ratio + dy,
        scaleX: object.scaleX * ratio, scaleY: object.scaleY * ratio });
      object.setCoords();
    }
  }
  canvas.forEachObject(object => project(object, true));
  canvas.setLabelProps(target);
  canvas.setLabelSize(target.size.width, target.size.height);
}

async function preparePrintScene(canvasJson: FabricJson, props: LabelProps, plan: PrintOffsetPlan,
  values: Record<string, string> | undefined, formatDate: ReturnType<typeof capturePrintTime>,
  mirror = false, sourceRow?: number, sequenceIndex?: number, sourcePage?: number,
  pdfLocation?: PdfFailureLocation, target = props) {
  const canvas = new CustomCanvas(undefined, {
    width: props.size.width, height: props.size.height, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  try {
    (canvas as unknown as { setImageToneStrict?: (value: boolean) => void }).setImageToneStrict?.(true);
    canvas.setCustomBackground(false);
    canvas.setHighlightMirror(false);
    canvas.setLabelProps(props);
    await canvas.loadFromJSON(canvasJson);
    // Resolve the row text while the source objects and frame are untouched.
    // The substituted characters (including CSV values) decide which packaged
    // unicode-range faces are needed; load them before Fabric measures or
    // lays out the replacement, so the one synchronous preprocess pass below
    // fits with the same metrics as an already-warm editor.
    const textOverrides = printTextOverrides(canvas, values, formatDate, sequenceIndex);
    await CanvasUtils.ensureCanvasFonts(canvas, textOverrides);
    canvasPreprocess(canvas, values ?? {}, formatDate, sequenceIndex);
    await canvas.createMirroredObjects(target.dpmm);
    // A clipped SVG viewport would otherwise be composited through Fabric's
    // group cache before the final print pixels are sampled. Safe frames draw
    // directly at the print coordinates instead; see print_group_clip.ts.
    const designDpmm = props.dpmm;
    if (target !== props) {
      projectScene(canvas, target, target.dpmm / props.dpmm);
      props = target;
    }
    prepareDirectPrintGroups(canvas);
    const paperWidth = Math.trunc(props.size.width);
    const paperHeight = Math.trunc(props.size.height);
    const paper = printPaperFor(props);
    const mirrorSums = printPaperMirrorSums(paper, props);
    const whiteBounds = printPaperWhiteBounds(paper, props);
    let left: number;
    let top: number;
    let right: number;
    let bottom: number;
    const verticalMirror = mirror && verticalPageMirror(props);
    if (paper.fullRect) {
      left = Math.max(0, -plan.x);
      top = Math.max(0, -plan.y);
      right = Math.min(paperWidth, plan.width - plan.x);
      bottom = Math.min(paperHeight, plan.height - plan.y);
      if (verticalMirror) {
        [top, bottom] = [paperHeight - bottom, paperHeight - top];
      } else if (mirror) {
        // The delivered raster is mirrored before the offset is applied, so the
        // source region that survives is the mirror image of the unmirrored
        // one: the clipped paper edge swaps sides. Barcode geometry and the
        // terminal reference must judge the end that is actually cut.
        const mirroredLeft = paperWidth - right;
        right = paperWidth - left;
        left = mirroredLeft;
      }
    } else {
      // Only the original white stock is deliverable. Judge that surface first
      // and reflect it around its own center; tails and rounded/circular
      // outside areas never take part in the mirror.
      const inner = props.offset?.offsetType === "inner";
      const uLeft = inner ? Math.max(whiteBounds.left, whiteBounds.left - plan.x) : whiteBounds.left;
      const uRight = inner ? Math.min(whiteBounds.right, whiteBounds.right - plan.x) : whiteBounds.right;
      const uTop = inner ? Math.max(whiteBounds.top, whiteBounds.top - plan.y) : whiteBounds.top;
      const uBottom = inner ? Math.min(whiteBounds.bottom, whiteBounds.bottom - plan.y) : whiteBounds.bottom;
      left = uLeft;
      top = uTop;
      right = uRight;
      bottom = uBottom;
      if (verticalMirror) {
        [top, bottom] = [mirrorSums.y - uBottom, mirrorSums.y - uTop];
      } else if (mirror) {
        [left, right] = [mirrorSums.x - uRight, mirrorSums.x - uLeft];
      }
    }
    const bounds = { left, top, right, bottom };
    const edgeScans: {
      object: Barcode;
      low: number;
      high: number;
      nearEdge: boolean;
      verticalClipped: boolean;
      bounds: typeof bounds;
    }[] = [];
    const fullRectPaper = paper.fullRect;
    const baseScanBounds = paper.fullRect
      ? { left: 0, top: 0, right: paperWidth, bottom: paperHeight }
      : whiteBounds;
    const captionScans: { object: Barcode; bounds: typeof bounds }[] = [];
    function check(object: FabricObject) {
      if (!object.visible || object.opacity === 0) return;
      if (object instanceof QRCode) {
        const count = object.encodingResult.symbol?.getModuleCount() ?? 0;
        const { side, footprint } = object.geometry;
        const ink = object.printSide ?? (count && footprint === 1 ? Math.floor(side / count) * count : side);
        const points = qrCodePoints(object, count);
        const baseRelation = codePaperRelation(points, props, mirror, verticalMirror, plan, mirrorSums, false);
        if (baseRelation !== "outside") {
          const relation = codePaperRelation(points, props, mirror, verticalMirror, plan, mirrorSums);
          // A symbol crossing the white stock cannot be rescued by an inner
          // offset moving it fully back onto the paper.
          if (!count || ink < count * footprint - 1e-8 || side < Math.ceil(count * footprint - 1e-10) ||
              baseRelation === "partial" || relation !== "inside" || !pointsInsideBounds(points, bounds)) {
            throw outputError("qr", sourceRow, sourcePage);
          }
        }
      }
      if (object instanceof Barcode) {
        const barPoints = barcodeBarPoints(object);
        const baseRelation = codePaperRelation(barPoints, props, mirror, verticalMirror, plan, mirrorSums, false);
        if (baseRelation !== "outside") {
          const relation = codePaperRelation(barPoints, props, mirror, verticalMirror, plan, mirrorSums);
          // A narrow module below one device dot can disappear altogether.
          const [a, b, c, d] = object.calcTransformMatrix();
          if (target.dpmm < designDpmm &&
              object.scaleFactor * Math.abs(a * d - b * c) < Math.hypot(c, d) - 1e-8) {
            throw outputError("bars", sourceRow, sourcePage);
          }
          const baseRange = object.printScanRange(
            baseScanBounds.left, baseScanBounds.top, baseScanBounds.right, baseScanBounds.bottom);
          const verticalClipped = baseRange?.heightClipped ?? false;
          const range = object.printScanRange(left, top, right, bottom);
          if (!range) throw clippedBarcodeError(sourceRow, "clipped", sourcePage, pdfLocation);
          if (!fullRectPaper) {
            // A symbol crossing white stock cannot be rescued by an inner
            // offset moving it fully back onto the paper.
            if (baseRelation === "partial" || relation !== "inside") {
              throw clippedBarcodeError(sourceRow, "clipped", sourcePage, pdfLocation);
            }
          } else {
            if (relation === "outside" || (baseRelation === "partial" && !baseRange)) {
              throw clippedBarcodeError(sourceRow, "clipped", sourcePage, pdfLocation);
            }
          }
          // A complete geometric range can still lose the outer antialiased
          // column when a terminal edge sits on the paper boundary. Register
          // those near-edge symbols for reference evidence, and for the final
          // pixel check only when the expanded reference shows terminal ink
          // outside the deliverable area. A solid vertical bar cut keeps the
          // pre-existing rejection even if one residual row can still scan.
          if (range.clipped || verticalClipped) {
            edgeScans.push({ object, low: range.low, high: range.high, nearEdge: false, verticalClipped, bounds });
          } else if (range.nearEdge) {
            edgeScans.push({ object, low: range.low, high: range.high, nearEdge: true, verticalClipped: false, bounds });
          }
          // The bar scan cannot prove an above-bars caption stayed inside the
          // paper. Check its actual glyph ink separately on the same path.
          if (object.hasTopCaption()) captionScans.push({ object, bounds });
        }
      }
      if (object instanceof ArUcoMarker) {
        const points = arUcoCodePoints(object);
        const baseRelation = codePaperRelation(points, props, mirror, verticalMirror, plan, mirrorSums, false);
        if (baseRelation !== "outside") {
          const relation = codePaperRelation(points, props, mirror, verticalMirror, plan, mirrorSums);
          if (baseRelation === "partial" || relation !== "inside" || !pointsInsideBounds(points, bounds)) {
            throw outputError("aruco", sourceRow, sourcePage);
          }
        }
      }
      if (object instanceof Group) object.forEachObject(check);
    }
    canvas.forEachObject(check);
    return { canvas, edgeScans, captionScans, verticalMirror, paperLabel: props, paper, mirrorSums };
  } catch (error) {
    await disposePrintScene(canvas);
    if (error instanceof ImageToneRenderError) throw imageTonePrintError(sourceRow, sourcePage, pdfLocation);
    throw error;
  }
}

function pdfOutputPrintError(problem: PdfOutputProblem, location?: PdfFailureLocation): AppPrintError {
  const base: PrintFailure = { reason: { code: "pdf-output", problem } };
  const failure = location ? withPrintFailurePdfLocation(base, location) : base;
  return new AppPrintError(printFailureText(readStatusLocale(), failure), failure);
}

function wrapPdfPageError(error: unknown, location?: PdfFailureLocation): AppPrintError {
  if (error instanceof PdfOutputError) return pdfOutputPrintError(error.problem, location);
  if (error instanceof AppPrintError) {
    const reason = error.failure.reason;
    if (reason?.code === "pdf-output" ||
        (reason && "sourcePage" in reason && reason.sourcePage !== undefined)) {
      const failure = withPrintFailurePdfLocation(error.failure, location);
      if (failure === error.failure) return error;
      (error as { failure: PrintFailure }).failure = failure;
      const message = printFailureText(readStatusLocale(), failure);
      if (message) error.message = message;
      return error;
    }
  }
  const detail = error instanceof Error ? error.message : String(error);
  return pdfOutputPrintError({
    code: "render",
    ...(location?.sourcePage === undefined ? {} : { page: location.sourcePage }),
    detail,
  }, location);
}

function clippedBarcodeError(
  sourceRow?: number,
  reason: "clipped" | "overlap" | "caption" = "clipped",
  sourcePage?: number,
  location?: PdfFailureLocation,
) {
  const locale = readStatusLocale();
  const labels = localizedLabels(barcodeText, locale);
  const pageLabel = sourcePage === undefined
    ? ""
    : printFailurePagePrefix(locale, sourcePage, location);
  const rowLabel = sourcePage !== undefined
    ? pageLabel
    : (sourceRow === undefined ? "" : localizedLabels(qrText, locale).row(sourceRow));
  const message = rowLabel + labels[reason === "caption" ? "captionClipped" : reason];
  return new AppPrintError(message, {
    reason: {
      code: "barcode-edge", row: sourceRow, overlap: reason === "overlap",
      ...(sourcePage === undefined ? {} : { sourcePage }),
      ...pdfFailureLocationFields(location),
      ...(reason === "caption" ? { caption: true } : {}),
    },
  });
}

function imageTonePrintError(
  sourceRow?: number,
  sourcePage?: number,
  location?: PdfFailureLocation,
): AppPrintError {
  const failure: PrintFailure = {
    reason: {
      code: "image-tone",
      ...(sourceRow === undefined ? {} : { row: sourceRow }),
      ...(sourcePage === undefined ? {} : { sourcePage }),
      ...pdfFailureLocationFields(location),
    },
  };
  return new AppPrintError(printFailureText(readStatusLocale(), failure), failure);
}

/** Bayer period. A 3-period border is a whole number of periods, so the
 * reference keeps the page's ordered-dither phase and still leaves room for the
 * antialiased terminal fringe.
 */
const REFERENCE_GRID = 8;
const REFERENCE_BORDER = 3 * REFERENCE_GRID;

/** One axis of the expanded page: the delivered paper plus a border only on
 * the sides the object can actually reach. Origins stay on the Bayer period.
 * When the full border cannot fit, keep the inspected side's border and crop
 * the distant side; both near sides share the space the page leaves.
 */
function referenceSpan(nearFrom: boolean, nearTo: boolean, size: number) {
  let from = nearFrom ? -REFERENCE_BORDER : 0;
  let to = Math.min(size, MAX_LABEL_DIMENSION) + (nearTo ? REFERENCE_BORDER : 0);
  if (to - from > MAX_LABEL_DIMENSION) {
    if (nearFrom && !nearTo) {
      to = from + Math.floor(MAX_LABEL_DIMENSION / REFERENCE_GRID) * REFERENCE_GRID;
    } else if (nearTo && !nearFrom) {
      from = Math.ceil((to - MAX_LABEL_DIMENSION) / REFERENCE_GRID) * REFERENCE_GRID;
    } else if (!nearFrom && !nearTo) {
      from = 0;
      to = size;
    } else {
      const available = Math.max(0, MAX_LABEL_DIMENSION - size);
      const before = Math.min(REFERENCE_BORDER, Math.floor(available / 2 / REFERENCE_GRID) * REFERENCE_GRID);
      const after = Math.min(REFERENCE_BORDER,
        Math.floor((available - before) / REFERENCE_GRID) * REFERENCE_GRID);
      from = -before;
      to = size + after;
    }
  }
  return { from, to, size: to - from };
}

/** The actual expanded-paper product: the delivered paper plus a reference
 * border. Ownership coordinates map onto this fixed frame, so an off-paper
 * pixel is read from the same page viewport the expanded print would use
 * rather than a per-query local crop. A page that cannot hold the border on
 * both sides keeps the border on the edge the object reaches and crops the
 * distant paper. A query outside that frame is read from a page-aligned
 * per-edge window; sheets still beyond the raster limits keep the bounded
 * group window.
 */
function expandedPaperFrame(object: Barcode, source: ImageData) {
  const fullWidth = source.width + 2 * REFERENCE_BORDER;
  const fullHeight = source.height + 2 * REFERENCE_BORDER;
  if (fullWidth <= MAX_LABEL_DIMENSION && fullHeight <= MAX_LABEL_DIMENSION &&
      fullWidth * fullHeight <= MAX_IMAGE_PIXELS) {
    return { left: -REFERENCE_BORDER, top: -REFERENCE_BORDER, width: fullWidth, height: fullHeight };
  }
  const bounds = object.getBoundingRect();
  const right = bounds.left + bounds.width;
  const bottom = bounds.top + bounds.height;
  const near = {
    left: bounds.left < REFERENCE_BORDER,
    right: right > source.width - REFERENCE_BORDER,
    top: bounds.top < REFERENCE_BORDER,
    bottom: bottom > source.height - REFERENCE_BORDER,
  };
  const x = referenceSpan(near.left, near.right, source.width);
  const y = referenceSpan(near.top, near.bottom, source.height);
  const width = x.size;
  const height = y.size;
  if (width > MAX_LABEL_DIMENSION || height > MAX_LABEL_DIMENSION ||
      width * height > MAX_IMAGE_PIXELS) return;
  return { left: x.from, top: y.from, width, height };
}

/** Keep the group cache and its unclipped surroundings on the original pixel
 * grid. Very large groups can span multiple windows within the label limits.
 */
function groupReferenceFrame(barcode: Barcode, source: ImageData) {
  if (!barcode.group) return;
  let root = barcode.group;
  while (root.group) root = root.group;
  const bounds = root.getBoundingRect();
  const grid = REFERENCE_GRID;
  const border = REFERENCE_BORDER;
  const axis = (start: number, length: number, paper: number, limit: number) => {
    const from = Math.max(-border, Math.floor(start / grid) * grid - grid);
    const to = Math.min(Math.ceil(paper / grid) * grid + border, Math.ceil((start + length) / grid) * grid + grid);
    const size = Math.min(Math.max(grid, to - from), Math.floor(limit / grid) * grid);
    const origin = (pixel: number) => {
      if (pixel < from || pixel >= to) return undefined;
      if (pixel < from + size - grid || size === to - from) return from;
      return to - size;
    };
    return { size, origin };
  };
  const x = axis(bounds.left, bounds.width, source.width, MAX_LABEL_DIMENSION);
  const y = axis(bounds.top, bounds.height, source.height, Math.min(MAX_LABEL_DIMENSION, MAX_IMAGE_PIXELS / x.size));
  return { x, y };
}

function barcodeInkBeforeClipping(canvas: CustomCanvas, object: Barcode, source: ImageData, diffuse: boolean,
  process: (image: ImageData, originX: number, originY: number) => ImageData, isInk: RasterInk) {
  const expanded = expandedPaperFrame(object, source);
  const frame = expanded ? undefined : groupReferenceFrame(object, source);
  const tile = 32;
  const margin = 8;
  // Error diffusion needs the preceding scanlines. For a group, capture the
  // print region occupied by the group, including pixels just across the cut.
  const width = frame?.x.size ?? (diffuse ? Math.max(source.width, margin) : tile + 2 * margin);
  const height = frame?.y.size ?? (diffuse ? Math.max(source.height, margin) : tile + 2 * margin);
  const origin = (pixel: number, size: number) => {
    if (!diffuse) return Math.floor(pixel / tile) * tile - margin;
    if (pixel < 0) return -margin;
    return pixel >= size ? margin : 0;
  };
  const references = new Map<string, ReturnType<typeof barcodeContribution>>();
  const sideReferences = new Map<string, {
    frame: { left: number; top: number; width: number; height: number };
    ink: ReturnType<typeof barcodeContribution>;
  }>();
  let expandedReference: ReturnType<typeof barcodeContribution> | undefined;
  let onPaper: ReturnType<typeof barcodeContribution> | undefined;
  const sideReference = (x: number, y: number) => {
    const xSide = x < 0 ? "low" : x >= source.width ? "high" : "none";
    const ySide = y < 0 ? "low" : y >= source.height ? "high" : "none";
    if (xSide === "none" && ySide === "none") return undefined;
    const key = xSide + ":" + ySide;
    const known = sideReferences.get(key);
    if (known) return known;
    // Reuse the single-side allocation: keep the border on the queried edge
    // and crop the distant paper when the whole page cannot hold both.
    const xSpan = referenceSpan(xSide === "low", xSide === "high", source.width);
    const ySpan = referenceSpan(ySide === "low", ySide === "high", source.height);
    const width = xSpan.size;
    const height = ySpan.size;
    if (width <= 0 || height <= 0 || width > MAX_LABEL_DIMENSION || height > MAX_LABEL_DIMENSION ||
        width * height > MAX_IMAGE_PIXELS) return undefined;
    const frame = { left: xSpan.from, top: ySpan.from, width, height };
    const reference = { frame, ink: barcodeContribution(canvas, object, frame, process, undefined, isInk) };
    sideReferences.set(key, reference);
    return reference;
  };
  return (x: number, y: number) => {
    const inPaper = x >= 0 && x < source.width && y >= 0 && y < source.height;
    if (inPaper) {
      const pixel = y * source.width + x;
      if (!isInk(source.data, pixel * 4)) return false;
      // The delivered raster already holds the final page values. A
      // re-rendered group window can be resampled by up to a cell, so it must
      // not decide a pixel the full page has already resolved. Use the same
      // full-page ownership reference as error diffusion; only pixels outside
      // the paper need a re-rendered window.
      onPaper ??= barcodeContribution(canvas, object,
        { left: 0, top: 0, width: source.width, height: source.height }, process, source, isInk);
      return onPaper(pixel);
    }
    if (expanded) {
      const px = x - expanded.left;
      const py = y - expanded.top;
      if (px >= 0 && px < expanded.width && py >= 0 && py < expanded.height) {
        expandedReference ??= barcodeContribution(canvas, object, expanded, process, undefined, isInk);
        return expandedReference(py * expanded.width + px);
      }
    }
    // A page too near the size limit can leave no room to border both sides in
    // one frame even though a terminal is close to both. Read the side the
    // query actually crosses from its own page-aligned window; a side window
    // keeps the queried edge's antialiased fringe in the same page render.
    const side = sideReference(x, y);
    if (side) {
      const px = x - side.frame.left;
      const py = y - side.frame.top;
      // A query farther than the border window has no retained page viewport;
      // leave it unknown rather than reading past the image as white.
      if (px >= 0 && px < side.frame.width && py >= 0 && py < side.frame.height) {
        return side.ink(py * side.frame.width + px);
      }
    }
    // A pixel outside every retained page frame has an unknown neighbour;
    // treat it as ink so a cropped reference cannot whitelist a truncated
    // terminal.
    if (expanded) return true;
    const left = frame ? frame.x.origin(x) : origin(x, source.width);
    const top = frame ? frame.y.origin(y) : origin(y, source.height);
    if (left === undefined || top === undefined) return false;
    const key = left + "," + top;
    let reference = references.get(key);
    if (!reference) {
      reference = barcodeContribution(canvas, object, { left, top, width, height }, process, undefined, isInk);
      references.set(key, reference);
    }
    const px = x - left;
    const py = y - top;
    if (px < 0 || px >= width || py < 0 || py >= height) return false;
    return reference(py * width + px);
  };
}

function printRasterCore(scene: Awaited<ReturnType<typeof preparePrintScene>>, offset: LabelProps["offset"],
  plan: PrintOffsetPlan, options: PrintOptions, sourceRow?: number) {
  const value = options.threshold ?? 140;
  const redThreshold = options.thresholdRed ?? 100;
  const strength = options.strength ?? 1;
  const serpentine = options.serpentine ?? true;
  // Screentone keeps the NiimBlue PrintPreview starting values (not the
  // algorithm defaults) so a dialog that omits them still matches the UI.
  const dotSize = options.screentoneDotSize ?? 5;
  const angle = options.screentoneAngle ?? 45;
  const contrast = options.contrast ?? 60;
  const brightness = options.brightness ?? 128;
  const pageColor = options.pageColor ?? PageColor.SingleColor;
  // A red/black page on a task without double-color support must fall back to
  // the plain threshold: the single-color encoder sends every exact-red pixel
  // to the black plane, so keeping the red/black processing would print red
  // artwork black while the preview showed red. The connected task and dialog
  // resolve the same fallback before the preview is rendered.
  const postProcess = options.postProcess === "threshold_rb" && pageColor !== PageColor.DoubleColor
    ? "threshold"
    : options.postProcess;
  // Callers pass masks restricted to pixels whose real composite is already
  // final opaque pure black/white, so a mixed translucent composite is never
  // restored unprocessed over the whole-page algorithm's result.
  const restoreProtected = (image: ImageData, source: ImageData | undefined, mask: Uint8Array | undefined) => {
    if (!source || !mask) return image;
    const length = Math.min(mask.length, Math.floor(image.data.length / 4));
    for (let index = 0; index < length; index++) {
      if (!mask[index]) continue;
      const offset = index * 4;
      image.data[offset] = source.data[offset];
      image.data[offset + 1] = source.data[offset + 1];
      image.data[offset + 2] = source.data[offset + 2];
      image.data[offset + 3] = source.data[offset + 3];
    }
    return image;
  };
  const runProcess = (image: ImageData, originX = 0, originY = 0, protectedMask?: Uint8Array,
    protectedSource?: ImageData): ImageData => {
    let result: ImageData;
    switch (postProcess) {
      case "threshold_rb":
        result = thresholdRedBlack(image, value, redThreshold);
        break;
      case "atkinson":
        result = atkinson(image, { threshold: value, strength, serpentine }, protectedMask);
        break;
      case "floyd_steinberg":
        result = floydSteinberg(image, { threshold: value, strength, serpentine }, protectedMask);
        break;
      case "jjn":
        result = jarvisJudiceNinke(image, { threshold: value, strength, serpentine }, protectedMask);
        break;
      case "stucki":
        result = stucki(image, { threshold: value, strength, serpentine }, protectedMask);
        break;
      case "screentone":
        result = screentone(image, value, dotSize, angle, contrast, originX, originY);
        break;
      case "grayscale":
        result = grayscale(image, contrast, brightness);
        break;
      case "bayer":
        result = adjustableBayer(image, value, originX, originY);
        break;
      case "bayer2":
        result = bayer(image, 2, originX, originY);
        break;
      case "bayer4":
        result = bayer(image, 4, originX, originY);
        break;
      case "bayer8":
        result = bayer(image, 8, originX, originY);
        break;
      default:
        result = threshold(image, value);
        break;
    }
    return restoreProtected(result, protectedSource, protectedMask);
  };
  const sceneObjects = () => {
    const canvas = scene.canvas as unknown as { getObjects?: () => FabricObject[] };
    return typeof canvas.getObjects === "function" ? canvas.getObjects() : [];
  };
  const toneSummary = imageToneSceneSummary(sceneObjects());
  const hasTone = toneSummary.any;
  // Error-diffusion modes need the preceding scanlines for the barcode
  // reference image; ordered dithering and the plain threshold do not.
  const diffusesError = postProcess === "atkinson"
    || postProcess === "floyd_steinberg"
    || postProcess === "jjn"
    || postProcess === "stucki";
  const tonedImages = hasTone ? visibleTonedImages(sceneObjects()) : [];
  // With more than one locally toned image, whole-page error diffusion would
  // otherwise carry error from one image's local adjustment into another.
  // Each image then runs against a page where only its own local processing
  // is enabled, preserving its single-image result and keeping every other
  // image, non-target area and barcode independent.
  const isolateTonedImages = hasTone && diffusesError && tonedImages.length > 1;
  const maskCache = new Map<string, { visible?: Uint8Array; solid?: Uint8Array }>();
  const renderSurface = (
    request: Parameters<typeof withImageToneRenderMode>[0],
    crop?: { left: number; top: number; width: number; height: number },
    whiteBackground = false,
  ): ImageData => {
    const surface = withImageToneRenderMode(request, () => crop
      ? scene.canvas.toCanvasElement(1, crop)
      : scene.canvas.toCanvasElement());
    const surfaceContext = surface.getContext("2d");
    if (!surfaceContext) throw new ImageToneRenderError("Image tone render surface is unavailable");
    if (whiteBackground) {
      surfaceContext.globalCompositeOperation = "destination-over";
      surfaceContext.fillStyle = "white";
      surfaceContext.fillRect(0, 0, surface.width, surface.height);
    }
    const image = surfaceContext.getImageData(0, 0, surface.width, surface.height);
    if (!image || !image.data) throw new ImageToneRenderError("Image tone render pixels are unavailable");
    return copyImageData(image);
  };
  const assertMaskBudget = (width: number, height: number) => {
    if (!(width >= 1) || !(height >= 1) || width > MAX_LABEL_DIMENSION || height > MAX_LABEL_DIMENSION ||
        width * height > MAX_IMAGE_PIXELS) {
      throw new ImageToneRenderError("Image tone mask exceeds the raster budget");
    }
  };
  const markerMasks = (left: number, top: number, width: number, height: number) => {
    const key = `${left},${top},${width},${height}`;
    const cached = maskCache.get(key);
    if (cached) return cached;
    assertMaskBudget(width, height);
    const crop = { left, top, width, height };
    const markerPage = (color: 0 | 1, binaryOnly: boolean) =>
      renderSurface({ kind: "marker", color, binaryOnly }, crop, true);
    const all = imageToneMasksFromMarkers(markerPage(0, false), markerPage(1, false));
    let solid: Uint8Array | undefined;
    if (toneSummary.binary) {
      solid = toneSummary.contrast
        ? imageToneMasksFromMarkers(markerPage(0, true), markerPage(1, true)).solid
        : all.solid;
    }
    const result = { visible: all.visible, solid };
    maskCache.set(key, result);
    return result;
  };
  // Masks for one isolated image only: all other toned images stay at their
  // original pixels in this pass, so its visible/solid silhouette is exactly
  // the contribution of this image in the real composite (including
  // transparency, later occlusion and groups). Not cached across passes.
  const isSourceOver = (image: FabricImage) =>
    (image.globalCompositeOperation ?? "source-over") === "source-over";
  const targetMasks = (target: FabricImage, left: number, top: number, width: number, height: number) => {
    assertMaskBudget(width, height);
    const crop = { left, top, width, height };
    const selection: ReadonlySet<FabricImage> = new Set([target]);
    const markerPage = (color: 0 | 1, binaryOnly: boolean) =>
      renderSurface({ kind: "marker", color, binaryOnly, only: selection }, crop, true);
    const all = imageToneMasksFromMarkers(markerPage(0, false), markerPage(1, false));
    const solid = isBinaryImageTone(readImageToneSettings(target)) ? all.solid : undefined;
    return { visible: all.visible, solid };
  };
  // Solid final binary ink for one isolated combination, matching the
  // whole-page marker rule: with contrast-only toned images present only
  // binary source-over markers count; otherwise all selected binary images do.
  const isolatedSolidMask = (
    targets: readonly FabricImage[],
    left: number,
    top: number,
    width: number,
    height: number,
  ): Uint8Array | undefined => {
    const binary = targets.filter(target => isBinaryImageTone(readImageToneSettings(target)));
    if (binary.length === 0) return undefined;
    const binaryOnly = toneSummary.contrast;
    if (binaryOnly && !binary.some(isSourceOver)) return undefined;
    assertMaskBudget(width, height);
    const crop = { left, top, width, height };
    const selection: ReadonlySet<FabricImage> = new Set(targets);
    const markerPage = (color: 0 | 1) =>
      renderSurface({ kind: "marker", color, binaryOnly, only: selection }, crop, true);
    return imageToneMasksFromMarkers(markerPage(0), markerPage(1)).solid;
  };
  // Run the constant whole-page algorithm over the original composite, then
  // once for each exact combination of locally toned images that visibly
  // contribute somewhere on this surface. Pixels that see one image use its
  // solo pass (preserving single-image behaviour); pixels under several
  // transparent/overlapping local images use their true combined composite,
  // not the last image's solo pass. No unrelated image receives or supplies
  // error diffusion to a combination it is not part of. Masks and buffers are
  // released after each combination so memory stays bounded by one page and
  // one pass instead of caching a page per object or combination.
  const processIsolated = (
    originX: number,
    originY: number,
    crop?: { left: number; top: number; width: number; height: number },
  ): ImageData => {
    const reference = renderSurface({ kind: "suppress" }, crop, crop !== undefined);
    const width = reference.width;
    const height = reference.height;
    const pixelCount = width * height;
    const processed = runProcess(reference, originX, originY);
    const contributors: Array<{
      target: FabricImage;
      visible: Uint8Array;
      solid?: Uint8Array;
    }> = [];
    for (const target of tonedImages) {
      const masks = targetMasks(target, originX, originY, width, height);
      if (!masks.visible) continue;
      contributors.push({ target, visible: masks.visible, solid: masks.solid });
    }
    if (contributors.length === 0) return processed;
    const chunkCount = Math.ceil(contributors.length / 32);
    const bitKeys = Array.from({ length: chunkCount }, () => new Uint32Array(pixelCount));
    for (let index = 0; index < contributors.length; index++) {
      const visible = contributors[index].visible;
      const keys = bitKeys[Math.floor(index / 32)];
      const bit = (1 << (index % 32)) >>> 0;
      for (let pixel = 0; pixel < pixelCount; pixel++) {
        if (visible[pixel]) keys[pixel] |= bit;
      }
    }
    // Assign every pixel the exact set of toned images that visibly contribute
    // to it. Group 0 is the untouched reference for pixels with no contributor.
    const groupOfPixel = new Int32Array(pixelCount);
    const groups: number[][] = [[]];
    if (chunkCount === 1) {
      const keys = bitKeys[0];
      const groupByKey = new Map<number, number>();
      for (let pixel = 0; pixel < pixelCount; pixel++) {
        const key = keys[pixel];
        if (!key) continue;
        let group = groupByKey.get(key);
        if (group === undefined) {
          group = groups.length;
          const members: number[] = [];
          for (let index = 0; index < contributors.length; index++) {
            if (key & ((1 << (index % 32)) >>> 0)) members.push(index);
          }
          groups.push(members);
          groupByKey.set(key, group);
        }
        groupOfPixel[pixel] = group;
      }
    } else {
      const groupByKey = new Map<string, number>();
      for (let pixel = 0; pixel < pixelCount; pixel++) {
        let any = false;
        const keyParts: string[] = [];
        for (const keys of bitKeys) {
          if (keys[pixel]) any = true;
          keyParts.push(keys[pixel].toString(36));
        }
        if (!any) continue;
        const key = keyParts.join(",");
        let group = groupByKey.get(key);
        if (group === undefined) {
          group = groups.length;
          const members: number[] = [];
          for (let index = 0; index < contributors.length; index++) {
            if (bitKeys[Math.floor(index / 32)][pixel] & ((1 << (index % 32)) >>> 0)) {
              members.push(index);
            }
          }
          groups.push(members);
          groupByKey.set(key, group);
        }
        groupOfPixel[pixel] = group;
      }
    }
    for (let group = 1; group < groups.length; group++) {
      const members = groups[group].map(index => contributors[index]);
      const targets = members.map(member => member.target);
      const selection: ReadonlySet<FabricImage> = new Set(targets);
      const local = renderSurface({ kind: "normal", only: selection }, crop, crop !== undefined);
      let solid: Uint8Array | undefined;
      if (members.length === 1) {
        // Reuse the single-image marker pass; the binary-only global rule only
        // differs for a non-source-over binary image, which is never solid.
        const only = members[0];
        solid = isBinaryImageTone(readImageToneSettings(only.target)) &&
          !(toneSummary.contrast && !isSourceOver(only.target))
          ? only.solid
          : undefined;
      } else {
        const isolated = isolatedSolidMask(targets, originX, originY, width, height);
        if (isolated) {
          // Shared binary layers covered opaquely can still composite to gray
          // (an opaque lower black under a translucent upper white, for
          // example). Keep only this group's pixels whose real composite is
          // already final opaque pure black/white; mixed gray pixels in the
          // group must still run through whole-page diffusion, and pixels
          // outside the group stay unprotected so the complete reference pass
          // sees the original image composition.
          let filtered: Uint8Array | undefined;
          for (let pixel = 0; pixel < pixelCount; pixel++) {
            if (!isolated[pixel] || groupOfPixel[pixel] !== group ||
                !isFinalBinaryPixel(local.data, pixel * 4)) continue;
            filtered ??= new Uint8Array(pixelCount);
            filtered[pixel] = 1;
          }
          solid = filtered;
        }
      }
      const localProcessed = solid
        ? runProcess(copyImageData(local), originX, originY, solid, local)
        : runProcess(local, originX, originY);
      for (let pixel = 0; pixel < pixelCount; pixel++) {
        if (groupOfPixel[pixel] !== group) continue;
        const offset = pixel * 4;
        processed.data[offset] = localProcessed.data[offset];
        processed.data[offset + 1] = localProcessed.data[offset + 1];
        processed.data[offset + 2] = localProcessed.data[offset + 2];
        processed.data[offset + 3] = localProcessed.data[offset + 3];
      }
    }
    return processed;
  };
  // Scene-window snapshots (barcode edge references) need the same reference/
  // local composition as the full page. Caption glyph tiles are independent
  // buffers and only receive the whole-page algorithm itself.
  const processWindow = (image: ImageData, originX = 0, originY = 0) => {
    if (!hasTone) return runProcess(image, originX, originY);
    if (isolateTonedImages) {
      return processIsolated(originX, originY, {
        left: originX,
        top: originY,
        width: image.width,
        height: image.height,
      });
    }
    const reference = renderSurface(
      { kind: "suppress" },
      { left: originX, top: originY, width: image.width, height: image.height },
      true,
    );
    const masks = markerMasks(originX, originY, image.width, image.height);
    const solid = filterFinalBinarySolidMask(masks.solid, image);
    const referenceProcessed = runProcess(copyImageData(reference), originX, originY);
    const localSource = copyImageData(image);
    const localProcessed = runProcess(copyImageData(image), originX, originY, solid, localSource);
    return mergeToneProcessedPages(referenceProcessed, localProcessed, masks.visible);
  };
  const processTile = (image: ImageData, originX = 0, originY = 0) =>
    runProcess(image, originX, originY);
  let processed: ImageData;
  if (!hasTone) {
    // Untouched old labels keep the exact existing render/process path.
    scene.canvas.renderAll();
    const preRendered = scene.canvas.toCanvasElement();
    const ctx = preRendered.getContext("2d")!;
    processed = runProcess(copyImageData(ctx.getImageData(0, 0, preRendered.width, preRendered.height)));
  } else if (isolateTonedImages) {
    processed = processIsolated(0, 0);
  } else {
    // Local image processing already ran while rasterizing this page. Render
    // the original composite as the whole-page reference and combine only the
    // pixels where a locally toned image visibly contributes. Whole-page error
    // diffusion therefore cannot leak from the changed image into other
    // images, barcodes or later overlaid artwork.
    const preRendered = withImageToneRenderMode({ kind: "normal" }, () => {
      scene.canvas.renderAll();
      return scene.canvas.toCanvasElement();
    });
    const ctx = preRendered.getContext("2d")!;
    const localPage = copyImageData(ctx.getImageData(0, 0, preRendered.width, preRendered.height));
    const referencePage = renderSurface({ kind: "suppress" });
    const masks = markerMasks(0, 0, referencePage.width, referencePage.height);
    const solid = filterFinalBinarySolidMask(masks.solid, localPage);
    const referenceProcessed = runProcess(copyImageData(referencePage), 0, 0);
    const localSource = copyImageData(localPage);
    const localProcessed = runProcess(copyImageData(localPage), 0, 0, solid, localSource);
    processed = mergeToneProcessedPages(referenceProcessed, localProcessed, masks.visible);
  }
  // NiimBlue's pre-press order: monochrome mode, whole-page invert, paper-relative
  // mirror, then the inner/outer paper offset. The invert is not the editor's
  // image filter; it expects the mode to have produced black and white already.
  const invertPage = options.postProcessInvert ?? false;
  const mirrorPage = options.postProcessMirror ?? false;
  const paper = scene.paper;
  const mirrorSums = scene.mirrorSums;
  let transformed = processed;
  if (paper.fullRect) {
    if (invertPage || mirrorPage) {
      transformed = copyImageData(processed);
      if (invertPage) invert(transformed);
      if (mirrorPage) mirror(transformed, scene.verticalMirror);
    }
  } else {
    transformed = prepressPaperRaster(
      processed,
      paper,
      mirrorSums,
      invertPage,
      mirrorPage,
      scene.verticalMirror,
    );
  }
  // Discard non-white paper stock (gray tails, outside circle/rounded edges)
  // before the offset, so off-paper artwork can never be pulled back onto the
  // label. Keep processed untouched for the barcode reference and hardware
  // blank-margin checks.
  const printableSource = transformed;
  const shifted = offsetRasterPixels(printableSource, offset);

  // The paper-edge check reasons about the barcode marks the label delivers,
  // so it must not read the inverted raster directly (whose background is
  // black). It checks the post-processed page before inversion and mirroring.
  // Without invert that page follows the device's own dot rule: grayscale
  // counts only non-zero levels, while a single-color task prints every
  // non-white pixel. With invert, the delivered white bars are exactly the
  // pure-black pixels of this page, so the analysis reads that bar polarity
  // instead. Mirroring then shifting is the same as shifting by the negated
  // mirrored axis, so the clipped paper edge and the terminal-run mapping stay in label
  // coordinates.
  const isInk = invertPage ? invertedPageInk : rasterInk(pageColor);
  const captionBoundsZero = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const { object, bounds } of scene.captionScans) {
    const processCaption = (image: ImageData, originX = 0, originY = 0) => {
      const result = processTile(image, originX, originY);
      for (let py = 0; py < result.height; py++) {
        for (let px = 0; px < result.width; px++) {
          const pageX = originX + px;
          const pageY = originY + py;
          if (pageX < bounds.left || pageX >= bounds.right ||
              pageY < bounds.top || pageY >= bounds.bottom) continue;
          const sourcePoint = { x: pageX + 0.5, y: pageY + 0.5 };
          const original = forwardPaperPoint(
            sourcePoint,
            scene.paperLabel,
            mirrorPage,
            scene.verticalMirror,
            plan,
            mirrorSums,
            false,
          );
          if (!pointInPrintPaper(paper, original.x, original.y)) continue;
          const shiftedPoint = forwardPaperPoint(
            sourcePoint,
            scene.paperLabel,
            mirrorPage,
            scene.verticalMirror,
            plan,
            mirrorSums,
          );
          if (!pointInPrintPaper(paper, shiftedPoint.x, shiftedPoint.y)) continue;
          const index = (py * result.width + px) * 4;
          result.data[index] = 255;
          result.data[index + 1] = 255;
          result.data[index + 2] = 255;
        }
      }
      return result;
    };
    if (object.hasTopCaptionInkOutside(captionBoundsZero, processCaption, isInk)) {
      throw clippedBarcodeError(sourceRow, "caption", options.sourcePage, options.pdfLocation);
    }
  }
  const analysisOffset = mirrorPage && offset
    ? scene.verticalMirror ? { ...offset, y: -offset.y } : { ...offset, x: -offset.x }
    : offset;
  let analysis = shifted;
  let analysisPlan = plan;
  if (!paper.fullRect && scene.edgeScans.length) {
    analysis = barcodePaperAnalysisRaster(
      processed,
      paper,
      mirrorSums,
      mirrorPage,
      scene.verticalMirror,
      plan,
      offset,
    );
    analysisPlan = { ...plan, x: 0, y: 0 };
  } else if ((invertPage || mirrorPage) && scene.edgeScans.length) {
    const planned = planPrintOffset(processed.width, processed.height, analysisOffset);
    if (!planned.ok) {
      throw new AppPrintError(planned.reason, planned.failure === undefined
        ? { detail: planned.reason }
        : { reason: { code: "raster", problem: planned.failure } });
    }
    analysisPlan = planned.plan;
    analysis = offsetRasterPixels(processed, analysisOffset);
  }

  for (const { object, low, high, nearEdge, verticalClipped, bounds } of scene.edgeScans) {
    const uncutInk = barcodeInkBeforeClipping(scene.canvas, object, processed, diffusesError, processWindow, isInk);
    // Geometry only selects candidates. A complete terminal within one cell of
    // the paper edge is safe when the expanded reference has no terminal ink
    // outside the area the shifted raster can deliver; otherwise the finite
    // scan sample cannot prove the bar intact, so the pixel check decides.
    if (nearEdge && !object.hasTerminalInkOutside(bounds.left, bounds.top, bounds.right, bounds.bottom, uncutInk)) {
      continue;
    }
    let overlap = false;
    // Only a geometrically complete (nearEdge) symbol may recover a narrow
    // fringe-row trajectory. A clipped symbol has lost whole rows and keeps
    // the pre-existing finite-scan rejection. A solid bar band cut vertically
    // by the paper cannot be rescued by one surviving horizontal scan row.
    const scanPaperBounds: PrintPaperBounds | undefined = paper.fullRect ? undefined : {
      left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom,
    };
    const scanned = object.hasPrintedScan(analysis, low, high, analysisPlan.x, analysisPlan.y, processed, uncutInk,
      () => { overlap = true; }, nearEdge, isInk, scanPaperBounds);
    if (!scanned || verticalClipped) {
      throw clippedBarcodeError(sourceRow, overlap ? "overlap" : "clipped", options.sourcePage, options.pdfLocation);
    }
  }
  if (options.output && offset?.offsetType === "inner" && (plan.x || plan.y)) {
    // Check ink lost by the offset before inspecting the smaller head window.
    // printableSource already holds only white-paper ink, so tail, rounded
    // corner and circular off-paper paint never counts as lost label artwork.
    const offsetInk = pageColor === PageColor.Grayscale ? rasterInk(pageColor) : singleColorInk;
    const { data, width, height } = printableSource;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!offsetInk(data, (y * width + x) * 4)) continue;
        const outX = x + plan.x;
        const outY = y + plan.y;
        if (outX < 0 || outX >= width || outY < 0 || outY >= height ||
            !pointInPrintPaper(paper, outX + 0.5, outY + 0.5)) {
          throw outputError("offset", sourceRow, options.sourcePage);
        }
      }
    }
  }
  // The paper stock is the only printable surface. An outer offset pads the
  // output raster with the already-masked paper content; an inner offset that
  // would push paper ink outside is rejected above when an output plan exists
  // and clipped for legacy previews without one.
  if (!paper.fullRect && offset?.offsetType === "inner") {
    maskRasterToPaper(shifted, paper);
  }
  return shifted;
}

function printRaster(scene: Awaited<ReturnType<typeof preparePrintScene>>, offset: LabelProps["offset"],
  plan: PrintOffsetPlan, options: PrintOptions, sourceRow?: number) {
  try {
    return printRasterCore(scene, offset, plan, options, sourceRow);
  } catch (error) {
    if (error instanceof ImageToneRenderError) {
      throw imageTonePrintError(sourceRow, options.sourcePage, options.pdfLocation);
    }
    throw error;
  }
}

/**
 * Render label JSON to the delivered page canvas (shared by the print dialog
 * preview and the print path). The page is 1-bit for the monochrome modes,
 * two-plane black/red for `threshold_rb` on a double-color task, and an 8-bit
 * gray page for `grayscale`; the resolved page color decides how the SDK
 * encoder turns it into device rows.
 */
export const renderPrintCanvas = async (
  canvasJson: FabricJson,
  labelProps: LabelProps,
  options: PrintOptions = {},
  sourceRow?: number,
  // The dialog may show rejected ink. Never return it as a printable page.
  onHeadOverflow?: (paper: ImageData) => void,
): Promise<HTMLCanvasElement> => {
  // Off-paper items are a staging area: they neither print nor take part in
  // content validation. Filter before fonts, variables, encoding and layout.
  const scopedCanvasJson = scopePrintSnapshot(canvasJson, labelProps);
  if (usesBuiltinIconFont(scopedCanvasJson)) {
    throw new AppPrintError(
      localizedLabels(iconPickerText, readStatusLocale()).fontUnavailable,
      { reason: { code: "icon-font" } },
    );
  }
  const formatDate = options.formatDate ?? capturePrintTime();
  const barcodeFailure = codePrintFailure(scopedCanvasJson, [{
    ...(sourceRow === undefined ? {} : { sourceRow }),
    values: options.variables,
    sequenceIndex: options.sequenceIndex,
    ...(options.sourcePage === undefined ? {} : { sourcePage: options.sourcePage }),
    ...(options.pdfLocation === undefined ? {} : { sourceLocation: options.pdfLocation }),
  }], formatDate);
  if (barcodeFailure) {
    throw new AppPrintError(printFailureText(readStatusLocale(), barcodeFailure), barcodeFailure);
  }
  const output = options.output;
  const target = targetPaper(labelProps, output?.dpmm ?? labelProps.printDpmm ?? labelProps.dpmm);
  const planned = planPrintOffset(target.size.width, target.size.height, target.offset);
  if (!planned.ok) {
    throw new AppPrintError(planned.reason, planned.failure === undefined
      ? { detail: planned.reason }
      : { reason: { code: "raster", problem: planned.failure } });
  }

  const scene = await preparePrintScene(scopedCanvasJson, labelProps, planned.plan, options.variables, formatDate,
    options.postProcessMirror ?? false, sourceRow, options.sequenceIndex, options.sourcePage,
    options.pdfLocation, target);
  try {
    const shifted = printRaster(scene, target.offset, planned.plan, options, sourceRow);
    const printCanvas = document.createElement("canvas");
    const window = headWindow(target, shifted.width, shifted.height, output?.head, output?.alignLeft);
    const ink = options.pageColor === PageColor.Grayscale ? rasterInk(options.pageColor) : undefined;
    const shiftedImage = () => shifted instanceof ImageData
      ? shifted
      : new ImageData(new Uint8ClampedArray(shifted.data), shifted.width, shifted.height);
    if (window.limit < 8) throw outputError("range", sourceRow, options.sourcePage);
    if (!checkBlankMargins(shifted, window, ink)) {
      onHeadOverflow?.(shiftedImage());
      throw outputError("range", sourceRow, options.sourcePage);
    }
    printCanvas.width = window.width;
    printCanvas.height = window.height;
    const printCtx = printCanvas.getContext("2d")!;
    printCtx.fillStyle = "white";
    printCtx.fillRect(0, 0, printCanvas.width, printCanvas.height);
    printCtx.putImageData(shiftedImage(), -window.x || 0, -window.y || 0);
    return printCanvas;
  } finally {
    await disposePrintScene(scene.canvas);
  }
};

/** Abort the print in progress: the current page finishes, the task ends. */
export const cancelPrint = (): void => {
  const abort = activePrintAbort;
  if (abort !== undefined && !abort.signal.aborted) {
    abort.abort(new PrintCancelledError());
  }
};

/** A blocked retry may only describe the final cleanup. The existing
 * result can also carry an interrupted page, copies or the original cause. */
function requiresReconnect(failure: PrintFailure): boolean {
  return failure.recovery === "reconnect" || failure.recovery === "check-paper-reconnect" ||
    failure.recovery === "page-unconfirmed" || failure.recovery === "previous-unconfirmed" ||
    (failure.next !== undefined && requiresReconnect(failure.next));
}

/** Retain only the last device receipt across rejected checks. Never
 * build a chain of superseded validation messages. */
function lastPrintReceipt(): PrintReceipt | undefined {
  const failure = get(printFailure);
  const check = unsentPreflight(failure);
  if (check) return check.previous;
  const raw = get(printError);
  const notice = get(printCancelNotice);
  if (!failure && !raw && !notice) return;
  return {
    entry: receiptEntry,
    failure: failure ?? (raw ? { detail: raw } : undefined),
    cancellation: get(printCancellation),
    notice,
  };
}

/** Render and print different variable rows as one printer task. */
export const printBatch = async (
  canvasJson: FabricJson,
  labelProps: LabelProps,
  rows: BatchPrintRow[],
  options: PrintOptions = {},
): Promise<void> => {
  const formatDate = options.formatDate ?? capturePrintTime();
  const printingSession = currentSession();
  if (printingSession === undefined || get(connectionState) !== "connected") {
    throw new AppPrintError("Printer not connected", { reason: { code: "not-connected" } });
  }
  if (connectionRuntime.isFirmwareRunning()) {
    const message = "A firmware update is in progress.";
    publishPrintFailure(message, { reason: { code: "firmware-running" } });
    throw new AppPrintError(message, { reason: { code: "firmware-running" } });
  }
  if (printingSession.printRecoveryMessage !== undefined || printingSession.d11PageUnknown !== undefined) {
    const previous = printingSession.printRecoveryMessage !== undefined;
    const cleanupRecovery = previous ? printingSession.printCleanupRecovery : undefined;
    const message = cleanupRecovery?.message ?? (previous
      ? PRINT_RECOVERY_MESSAGE
      : (printingSession.d11PageUnknown ?? PRINT_RECOVERY_MESSAGE));
    const failure = cleanupRecovery?.failure ?? (previous
      ? printingSession.printRecoveryFailure ?? { reason: { code: "previous-unconfirmed" } }
      : printingSession.d11PageUnknownFailure ?? { reason: { code: "page-unconfirmed" } });
    // No new task. Keep the complete UI receipt when it already instructs
    // the employee to reconnect. The caller still gets this guard's own
    // cause and the raw diagnostic remains the recovery message.
    const receipt = options.origin && get(printFailure);
    publishPrintFailure(message, receipt && requiresReconnect(receipt) ? receipt : failure);
    throw new AppPrintError(message, failure);
  }

  if (get(printRefreshPending)) {
    const failure: PrintFailure = { reason: { code: "device-refresh" } };
    throw new AppPrintError(printFailureText(readStatusLocale(), failure), failure);
  }

  const origin = options.origin;
  let deviceTaskStarted = false;
  const previous = origin && lastPrintReceipt();
  const publishCheck = (raw: string, failure: PrintFailure) => {
    if (!origin || deviceTaskStarted || failure.reason?.code === "disconnected") {
      publishPrintFailure(raw, failure);
      return;
    }
    // The simulated row 1 of a single label isn't a CSV record. Match
    // its preview without changing logging, batch positions or PDF pages.
    const reason = failure.reason;
    if (origin.scope === "single" && reason && "row" in reason && reason.sourcePage === undefined &&
        reason.code !== "quantity-limit" && reason.code !== "quantity-range") {
      failure = { ...failure, reason: { ...reason, row: undefined } };
    }
    // Identify the rejected background from the original plan, not the
    // page currently selected in the editor when an async error arrives.
    const location = printFailureLocation(failure);
    const position = location?.outputPosition ?? location?.row;
    const page = origin.scope === "pdf-csv" ? rows[0]
      : origin.scope === "pages" && location
        ? rows.find(row => row.sourceRow === position || rows.length === 1)
        : undefined;
    publishPrintFailure(raw, {
      ...failure, preflight: { ...origin, previous, pdfPageId: page?.pdfPageId },
    });
  };
  const output = outputPlan(labelProps, get(outputDevice), options.output);
  const verifyOutput = () => {
    const device = get(outputDevice);
    const live = outputPlan(labelProps, device, output);
    // Stock can change during asynchronous raster preparation.
    const paper = options.singleStock && get(singlePaperIssue);
    const typeChanged = options.singleStock === "automatic" &&
      options.labelType !== automaticLabelType(get(rfidInfo), device.stale);
    const stock = paper ?? (typeChanged ? "changed" : undefined);
    if (stock || live.blocked || output.key !== live.key || (options.output && options.output.key !== live.key)) {
      const error = outputError("verify", undefined, undefined, stock);
      publishCheck(error.message, error.failure);
      throw error;
    }
  };
  verifyOutput();
  options = { ...options, output };
  const target = targetPaper(labelProps, output.dpmm);
  const offsetPlan = planPrintOffset(target.size.width, target.size.height, target.offset);
  if (!offsetPlan.ok) {
    const failure: PrintFailure = offsetPlan.failure === undefined
      ? { detail: offsetPlan.reason }
      : { reason: { code: "raster", problem: offsetPlan.failure } };
    publishCheck(offsetPlan.reason, failure);
    throw new AppPrintError(offsetPlan.reason, failure);
  }

  // The selected task governs capability checks, encoding and all
  // task-specific finishing. Old callers keep the connected task, then D110.
  const taskName = resolvePrintTaskName(
    detectClientPrintTaskName(printingSession.client),
    options.printTaskName,
  );
  // The bundled SDK task governs the effective mode and page color. A
  // red/black mode on a task without double color becomes the plain threshold
  // here, before any preview/preflight render or encoded page is produced.
  const postProcess = resolvePrintPostProcess(taskName, options.postProcess);
  const color = resolvePrintColorMode(taskName, postProcess);
  const pageColor = sdkPageColor(color);
  options = { ...options, postProcess, pageColor };
  // Snapshot effective quantities before any asynchronous render or device I/O.
  rows = rows.filter(row => row.quantity !== 0).map(row => ({ ...row, values: { ...row.values } }));
  // Paged PDF labels carry every page background in the canvas JSON. Every
  // print plan must identify the complete logical page set explicitly, so a
  // quick/single-label or automation caller cannot silently drop or overlay
  // pages.
  const pdfInfo = inspectPdfOutput(canvasJson);
  const pagedPdf = pdfInfo.paged;
  if (pagedPdf && (pdfInfo.issues.length > 0 || pdfInfo.pages.length === 0)) {
    const first = pdfInfo.issues.find(issue => issue.sourcePage !== undefined) ?? pdfInfo.issues[0];
    const failure = pdfOutputPrintError({
      code: "invalid-state",
      ...(first?.sourcePage === undefined ? {} : { page: first.sourcePage }),
    });
    publishCheck(failure.message, failure.failure);
    throw failure;
  }
  if (!pagedPdf && rows.some(row => row.pdfPageMode !== undefined || row.pdfPageId !== undefined)) {
    const failure = pdfOutputPrintError({ code: "missing-page" });
    publishCheck(failure.message, failure.failure);
    throw failure;
  }
  if (pagedPdf) {
    if (rows.length === 0) {
      const failure = pdfOutputPrintError({ code: "incomplete-plan" });
      publishCheck(failure.message, failure.failure);
      throw failure;
    }
    const allCsv = rows.every(row => row.pdfPageMode === "csv");
    if (allCsv) {
      for (const row of rows) {
        const page = pdfInfo.pages.find(item => item.pageId === row.pdfPageId);
        if (!page) {
          const location = pdfFailureLocationFromRow(row, rows.length);
          const failure = pdfOutputPrintError({
            code: "missing-page",
            ...(row.pdfSourcePage === undefined ? {} : { page: row.pdfSourcePage }),
          }, location);
          publishCheck(failure.message, failure.failure);
          throw failure;
        }
        if (row.pdfSourcePage !== undefined && row.pdfSourcePage !== page.sourcePage) {
          const failure = pdfOutputPrintError(
            { code: "incomplete-plan", page: page.sourcePage },
            { sourcePage: page.sourcePage, row: row.sourceRow, sourceFile: page.fileName },
          );
          publishCheck(failure.message, failure.failure);
          throw failure;
        }
      }
    } else {
      const complete = rows.length === pdfInfo.pages.length &&
        rows.every((row, index) => {
          const page = pdfInfo.pages[index];
          return row.pdfPageMode === "pages" &&
            row.pdfPageId === page.pageId &&
            row.pdfSourcePage === page.sourcePage &&
            row.sourceRow === index + 1;
        });
      if (!complete) {
        const firstMismatch = rows.findIndex((row, index) =>
          row.pdfPageMode !== "pages" ||
          row.pdfPageId !== pdfInfo.pages[index]?.pageId ||
          row.pdfSourcePage !== pdfInfo.pages[index]?.sourcePage);
        const expectedPage = pdfInfo.pages[Math.max(0, firstMismatch)];
        const expectedLocation: PdfFailureLocation = {
          ...(expectedPage === undefined ? {} : {
            sourcePage: expectedPage.sourcePage,
            sourceFile: expectedPage.fileName,
          }),
          ...(firstMismatch >= 0 ? {
            outputPosition: firstMismatch + 1,
            outputCount: pdfInfo.pages.length,
          } : {}),
        };
        const failure = pdfOutputPrintError({
          code: "incomplete-plan",
          ...(expectedPage === undefined ? {} : { page: expectedPage.sourcePage }),
        }, expectedLocation);
        publishCheck(failure.message, failure.failure);
        throw failure;
      }
    }
  }
  // Filter the staging area before variables, encoding, fonts and per-row
  // validation. For paged PDFs the page plan and source page numbers are
  // resolved from the complete document first; each row is then scoped to its
  // own selected page so an off-paper item on another page cannot leak into
  // this row's validation or output.
  let pagedRowCanvases: FabricJson[] | undefined;
  if (pagedPdf) {
    pagedRowCanvases = rows.map(row => {
      try {
        return scopePrintSnapshot(selectPdfPageCanvas(canvasJson, row.pdfPageId!), labelProps);
      } catch (error) {
        const failure = wrapPdfPageError(error, pdfFailureLocationFromRow(row, rows.length));
        publishCheck(failure.message, failure.failure);
        throw failure;
      }
    });
  }
  const scopedCanvasJson = pagedRowCanvases ? pagedRowCanvases[0] : scopePrintSnapshot(canvasJson, labelProps);
  const sequenceCanvas = pagedRowCanvases ? pagedRowCanvases[0] : scopedCanvasJson;
  // A sequence must arrive as a complete, ordered plan. In particular a
  // single-label caller cannot silently send only its first number.
  const fromCsv = rows[0]?.sequenceCsvCount !== undefined;
  const sequence = printSequence(sequenceCanvas, fromCsv);
  const copies = rows.length ? rows[0].quantity / rows[0].times : 0;
  const expectedSequenceCount = pagedPdf ? pdfInfo.pages.length : sequence ? Number(sequence.config.count) : 0;
  if (sequence && (sequence.issue || (!fromCsv && rows.length !== expectedSequenceCount) ||
    !Number.isInteger(copies) || copies < 1 || copies > 99 ||
    rows.some((row, i) => row.sequenceIndex !== i || row.sourceRow <= (rows[i - 1]?.sourceRow ?? 0) ||
      row.sequenceCsvCount !== (fromCsv ? rows.length : undefined) ||
      (Object.keys(row.values).length > 0) !== fromCsv || !Number.isSafeInteger(row.times) || row.times < 1 ||
      (!fromCsv && row.times !== 1) || row.quantity !== row.times * copies))) {
    const message = sequenceText[readStatusLocale()].errors[sequence.issue ?? "conflict"];
    publishCheck(message, { detail: message });
    throw new AppPrintError(message, { detail: message });
  }
  const quantityFailure = batchQuantityIssue(rows, taskName);
  if (quantityFailure) {
    const message = batchQuantityError(rows, taskName)!;
    const failure: PrintFailure = { reason: quantityFailure };
    publishCheck(message, failure);
    throw new AppPrintError(message, failure);
  }
  const totalPages = totalBatchLabels(rows);
  if (totalPages === 0) {
    throw new AppPrintError("Batch has no labels to print", { reason: { code: "batch-empty" } });
  }

  const validationRows = rows.map(row => ({
    ...row,
    ...(row.pdfSourcePage === undefined ? {} : { sourcePage: row.pdfSourcePage }),
    sourceLocation: pdfFailureLocationFromRow(row, rows.length),
  }));
  let barcodeFailure: PrintFailure | undefined;
  if (pagedRowCanvases) {
    for (let index = 0; index < rows.length; index++) {
      barcodeFailure = codePrintFailure(pagedRowCanvases[index], [validationRows[index]], formatDate);
      if (barcodeFailure) break;
    }
  } else {
    barcodeFailure = codePrintFailure(scopedCanvasJson, validationRows, formatDate);
  }
  const standaloneSerial = !!sequence && !fromCsv && !pagedPdf;
  if (barcodeFailure) {
    barcodeFailure = withSerialPosition(barcodeFailure, standaloneSerial);
    const message = printFailureText(readStatusLocale(), barcodeFailure);
    publishCheck(message, barcodeFailure);
    throw new AppPrintError(message, barcodeFailure);
  }

  const canvasForRow = (index: number): FabricJson =>
    pagedRowCanvases ? pagedRowCanvases[index] : scopedCanvasJson;

  // Bind the whole print to the client that is connected right now. If the
  // connection changes while printing, cleanup must target this client only.
  const printingClient = printingSession.client;

  const densityRange = resolveDensityRange(get(printerMeta));
  // A value chosen for a previous model must never cross into the task for
  // the current model; fall back to the current model's valid default.
  const density = options.density !== undefined && isDensityInRange(options.density, densityRange)
    ? options.density
    : densityRange.default;
  // Only the D110M_V4 SDK task consumes speed. Every other task keeps the
  // original value 1, so a speed chosen on another device cannot leak here.
  const speed = resolveTaskPrintSpeed(taskName, options.speed);
  // NiimBlue's label-type select is never filtered by the model, so the
  // selected enum value is forwarded unchanged. Old callers keep WithGaps.
  const labelType = resolvePrintLabelType(options.labelType);
  // Every task type shares the one active abort handle, error state and
  // printer task. A second trigger (for example an automatic send arriving
  // while an employee job is still waiting for the device) must not replace
  // the cancel handle or interleave packets of a different task type.
  if (activePrintAbort !== undefined) {
    throw new AppPrintError("A print is already in progress.", { reason: { code: "already-printing" } });
  }

  const abort = new AbortController();
  activePrintAbort = abort;
  activePrintClient = printingClient;
  receiptEntry = origin?.entry;
  printStartRevision.update(value => value + 1);
  printCancelNotice.set("");
  printError.set("");
  printState.set("sending");
  printProgress.set(0);
  printCurrentRow.set(0);
  printCurrentSourcePage.set(undefined);
  let b21EndConfirmed = false;
  let b21EndError: unknown;
  let l2bCleanupFailure: unknown;
  let d11PageConfirmed = false;
  let d11PrimaryError: unknown;
  let d11CleanupError: unknown;
  let knownEndCleanup: { error: PrintEndError; failure: PrintFailure } | undefined;

  let pagesQueued = 0;
  let pendingCopies = 0;
  const reportCancellation = () => {
    if (activePrintAbort !== abort || currentSession() !== printingSession || !(abort.signal.reason instanceof PrintCancelledError)) return;
    let message = `Print cancelled. Submitted ${pagesQueued} of ${totalPages} copies.`;
    if (pendingCopies) message += ` A submission for ${pendingCopies} more may have reached the printer.`;
    if (pagesQueued || pendingCopies) message += " Check the paper before retrying.";
    const reconnect = Boolean(printingSession.printRecoveryMessage && !get(printError));
    if (reconnect) message += " Reconnect the printer before printing again.";
    publishCancellation(message, {
      submitted: pagesQueued,
      total: totalPages,
      pending: pendingCopies,
      checkPaper: Boolean(pagesQueued || pendingCopies),
      reconnect,
    });
  };
  abort.signal.addEventListener("abort", reportCancellation, { once: true });

  const showD11Failure = (reason: unknown) => {
    const recovery = d11PageConfirmed ? PRINT_RECOVERY_STEPS : D11_PAGE_RECOVERY_MESSAGE;
    const causes = [reason];
    if (d11CleanupError !== undefined && d11CleanupError !== reason) causes.push(d11CleanupError);
    // The raw printError keeps the original English/log text, while the
    // structured failure keeps an app cancellation or cleanup reason tagged
    // instead of folding its sentence into the vendor detail.
    const details = causes.map(cause => {
      const message = causeMessage(cause);
      return message.endsWith(".") ? message : `${message}.`;
    });
    const failure = combinePrintFailures(
      causes,
      d11PageConfirmed ? "check-paper-reconnect" : "page-unconfirmed",
    );
    publishPrintFailure([...details, recovery].join(" "), failure);
  };
  const onD11Abort = () => {
    if (d11PageConfirmed) {
      printingSession.printRecoveryMessage = PRINT_RECOVERY_MESSAGE;
      printingSession.printRecoveryFailure = { reason: { code: "previous-unconfirmed" } };
    } else {
      printingSession.d11PageUnknown = D11_PAGE_RECOVERY_MESSAGE;
      printingSession.d11PageUnknownFailure = { reason: { code: "page-unconfirmed" } };
    }
    showD11Failure(d11PrimaryError ?? abort.signal.reason);
  };

  try {
    // Preflight every selected row before opening a device task. Checking only
    // while sending pages could leave the first rows of an invalid batch printed.
    const renderRow = async (index: number) => {
      const row = rows[index];
      const rowLocation = pdfFailureLocationFromRow(row, rows.length);
      try {
        return await renderPrintCanvas(canvasForRow(index), labelProps, {
          ...options, formatDate, variables: row.values, sequenceIndex: row.sequenceIndex,
          sourcePage: row.pdfSourcePage,
          ...(rowLocation === undefined ? {} : { pdfLocation: rowLocation }),
        }, row.sourceRow);
      } catch (error) {
        if (standaloneSerial && error instanceof AppPrintError) {
          const failure = withSerialPosition(error.failure, true);
          if (failure !== error.failure) {
            throw new AppPrintError(printFailureText(readStatusLocale(), failure), failure, { cause: error });
          }
        }
        throw pagedPdf ? wrapPdfPageError(error, rowLocation) : error;
      }
    };
    // Reuse small batches verbatim. Bound retained bitmaps for long CSV/PDF runs.
    const cached = new Map<number, HTMLCanvasElement>();
    let budget = 4_000_000;
    for (let index = 0; index < rows.length; ++index) {
      abort.signal.throwIfAborted();
      const raster = await renderRow(index);
      const pixels = raster.width * raster.height;
      if (rows.length === 1 || (pixels <= budget && cached.size < 32)) {
        budget -= pixels;
        cached.set(index, raster);
      } else raster.width = raster.height = 0;
    }
    abort.signal.throwIfAborted();
    verifyOutput();
    deviceTaskStarted = true;
    console.log(`Print task: ${taskName}, density ${density}, pages ${totalPages}`);
    // 0.50.1 reads only the reported device width. Keep bitmap row counts
    // consistent with preflight when a printer reports only capabilities or a
    // model (device -> capabilities -> model fallback).
    // A failed whole refresh may leave an older reading on the SDK client.
    // Use the exact width that preflight verified, including model protection.
    const headPixels = output.head ??
      resolveDevicePrinthead(printingClient.getPrinterInfo(), printingClient.getModelMetadata()).head?.pixels;
    const onStatus = (status: PrinterPageStatus) => {
      const stageProgress = (status.pagePrintProgress + status.pageFeedProgress) / 200;
      const overall = ((Math.max(0, status.page - 1) + stageProgress) / totalPages) * 100;
      printProgress.set(Math.min(99, Math.max(0, Math.floor(overall))));
    };

    // Progress source for the tasks that keep the library wait functions.
    const useB21PrintEndWait = taskName === "B21_V1";
    const useD11PageWait = taskName === "D11_V1";

    const quarantine = () => {
      printingSession.printRecoveryMessage = PRINT_RECOVERY_MESSAGE;
      printingSession.printRecoveryFailure = { reason: { code: "previous-unconfirmed" } };
    };

    // If even cleanup could not acquire/release the transport, background
    // heartbeat requests would pile up behind the same native write.
    let cleanupInterrupted = false;
    const pagePlan: PageTaskPlan = {
      totalPages, density, speed, labelType, color,
      printDirection: labelProps.printDirection, reverseFeed: labelProps.reverseFeed,
      headPixels,
    };
    const beginSending = () => {
      printSendProgress.set(0);
      printState.set("printing");
    };
    const pageHost: PageTaskHost = {
      signal: abort.signal,
      closed: printingSession.closed.signal,
      failures: statusFailures,
      checkWritable: () => {
        printingSession.closed.signal.throwIfAborted();
        assertClientWritable(printingClient);
      },
      isCancellation: reason => reason instanceof PrintCancelledError,
      endWait: () => printingSession.endState.printEndWait,
      onCopies: (submitted, pending) => {
        pagesQueued = submitted;
        pendingCopies = pending;
        if (pending && taskName !== "B21_L2B") beginSending();
        // Cleanup can disconnect the session before the final receipt.
        if (!pending && taskName === "B21_L2B") reportCancellation();
      },
      onPacketProgress: progress => printSendProgress.set(progress),
      onUnanswered: quarantine,
    };
    let port: PrintTaskPort<HTMLCanvasElement>;
    if (useB21PrintEndWait) {
      port = printingClient.createB21PrintTask(pagePlan, {
        ...pageHost,
        policy: b21EndPolicy,
        onBusy: () => printProgress.set(99),
        onConfirmed: completed => {
          b21EndConfirmed = true;
          if (completed) printProgress.set(100);
        },
        onEndError: error => { b21EndError = error; },
      });
    } else if (useD11PageWait) {
      port = printingClient.createD11PrintTask(pagePlan, {
        ...pageHost,
        timeoutError: statusFailures.timeout,
        endRejected: () => new PrintEndError(END_REJECTED_MESSAGE, { reason: { code: "end-rejected" } }),
        onPagesConfirmed: () => { d11PageConfirmed = true; },
        onMissingPage: primary => {
          d11PrimaryError = primary;
          printingSession.d11PageUnknown = D11_PAGE_RECOVERY_MESSAGE;
          printingSession.d11PageUnknownFailure = { reason: { code: "page-unconfirmed" } };
          showD11Failure(primary);
        },
        onCleanupError: error => { d11CleanupError = error; },
        finishConfirmed: send => endOrdinaryPrintTask(printingSession, send),
        withDeadline: withPrintEndDeadline,
        endTimeoutMs: PRINT_END_TOTAL_TIMEOUT_MS,
      });
    } else if (usesPageStatus(taskName)) {
      port = printingClient.createStatusPrintTask({ ...pagePlan, name: taskName }, {
        ...pageHost,
        failures: statusFailures,
        onStatus,
        finish: async send => {
          try {
            return await endStatusPrintTask(printingSession, send, () => {
              cleanupInterrupted = true;
              quarantine();
            }, abort.signal);
          } catch (error) {
            if (error instanceof PrintEndError) {
              const failure = printFailureFromError(error);
              if (
                failure?.reason?.code === "end-confirmed-cleanup" ||
                failure?.reason?.code === "end-rejected-cleanup"
              ) {
                knownEndCleanup = { error, failure };
              }
            }
            throw error;
          }
        },
      });
    } else {
      port = printingClient.createL2bPrintTask(pagePlan, {
        ...pageHost,
        onCopyStart: beginSending,
        onCleanupFailure: failure => { l2bCleanupFailure = failure; },
        finish: send => endOrdinaryPrintTask(printingSession, send, !pagesQueued && !pendingCopies),
        withDeadline: withPrintEndDeadline,
        endTimeoutMs: PRINT_END_TOTAL_TIMEOUT_MS,
      });
    }

    printingClient.stopHeartbeat();
    heartbeatRunning.set(false);

    if (useD11PageWait) {
      abort.signal.addEventListener("abort", onD11Abort, { once: true });
    }

    let completedPages = 0;

    const stopProgress = printingClient.onProgress(onStatus);
    try {
      await executeBatchPrintTask(
        port,
        rows,
        async (row) => {
          const rowIndex = rows.indexOf(row);
          const canvas = cached.get(rowIndex) ?? await renderRow(rowIndex);
          cached.delete(rowIndex);
          verifyOutput();
          return canvas;
        },
        (row) => {
          printCurrentRow.set(row.sourceRow);
          printCurrentSourcePage.set(row.pdfSourcePage);
          printState.set("sending");
        },
        (row) => {
          // These two tasks return from the per-row wait without confirming any paper.
          if (useD11PageWait || useB21PrintEndWait) return;
          completedPages += row.quantity;
          printProgress.set(Math.min(99, Math.floor((completedPages / totalPages) * 100)));
        },
      );
      abort.signal.throwIfAborted();
      printProgress.set(100);
    } finally {
      abort.signal.removeEventListener("abort", onD11Abort);
      stopProgress();
      // Resume heartbeats only for the client this task belongs to and only
      // while it is still connected; an unplug during printing must not
      // restart a timer on a dead transport.
      if (
        currentClient() === printingClient && get(connectionState) === "connected" &&
        !cleanupInterrupted && (!useB21PrintEndWait || b21EndConfirmed) &&
        (!useD11PageWait || (d11PageConfirmed && !printingSession.printRecoveryMessage)) &&
        (!(usesPageStatus(taskName) || taskName === "B21_L2B") || printingSession.printRecoveryMessage === undefined) &&
        printingClient.isConnected()
      ) {
        printingClient.startHeartbeat();
        heartbeatRunning.set(true);
      }
    }
  } catch (error) {
    if (!deviceTaskStarted) {
      if (!(error instanceof PrintCancelledError)) {
        const message = error instanceof Error ? error.message : String(error);
        publishCheck(message, printFailureFromError(error) ?? { detail: message });
      }
      throw error;
    }
    if (taskName === "D11_V1" && !d11PageConfirmed) {
      printingSession.d11PageUnknown = D11_PAGE_RECOVERY_MESSAGE;
      printingSession.d11PageUnknownFailure = { reason: { code: "page-unconfirmed" } };
    }
    if (taskName === "B21_V1" && !b21EndConfirmed) {
      // The client may still receive this end's late response. Do not let a
      // new print on the same connection adopt it.
      printingSession.printRecoveryMessage = PRINT_RECOVERY_MESSAGE;
      printingSession.printRecoveryFailure = { reason: { code: "previous-unconfirmed" } };
    }
    if (printingSession.d11PageUnknown || (taskName === "D11_V1" && abort.signal.aborted)) {
      showD11Failure(error);
    } else if (taskName === "B21_L2B") {
      // Cancellation has its own receipt. A second failure must still be
      // visible, including when a native content write was the first error.
      const causes = error instanceof PrintCancelledError ? [] : [error];
      if (l2bCleanupFailure !== undefined && l2bCleanupFailure !== error) causes.push(l2bCleanupFailure);
      if (causes.length) {
        const uncertain = pagesQueued > 0 || pendingCopies > 0;
        const reconnect = printingSession.printRecoveryMessage !== undefined;
        const rejected = printFailureFromError(causes[causes.length - 1])?.reason?.code === "end-rejected";
        const checkPaper = uncertain && !rejected;
        const recovery = reconnect
          ? checkPaper ? "check-paper-reconnect" : "reconnect"
          : checkPaper ? "check-paper" : undefined;
        let failure = combinePrintFailures(causes, recovery);
        if (!get(printCancellation)) {
          failure = { ...failure, copies: { submitted: pagesQueued, pending: pendingCopies, total: totalPages } };
        }
        const message = printFailureText("en", failure);
        if (reconnect) printingSession.printCleanupRecovery = { message, failure };
        publishPrintFailure(message, failure);
      }
    } else if (b21EndError !== undefined) {
      const details = b21EndError === error ? String(error) : `${error}. ${b21EndError}`;
      const message = `${details.replace(/[.]$/, "")}. ${PRINT_RECOVERY_STEPS}`;
      const failure = combinePrintFailures(
        b21EndError === error ? [error] : [error, b21EndError],
        "check-paper-reconnect",
      );
      publishPrintFailure(message, failure);
    } else if (taskName === "B21_V1" && !(error instanceof PrintCancelledError) &&
      (!b21EndConfirmed || pagesQueued > 0 || pendingCopies > 0)) {
      // The native page write may have reached paper even if the one cleanup
      // succeeded. A retired exchange also requires a fresh connection.
      const recovery = b21EndConfirmed ? "check-paper" : "check-paper-reconnect";
      const steps = b21EndConfirmed ? "Paper may have been printed. Check the paper." : PRINT_RECOVERY_STEPS;
      publishPrintFailure(`${error}. ${steps}`, withPrintRecovery(printFailureForCause(error), recovery));
    } else if (taskName === "D110M_V4" && knownEndCleanup !== undefined && !(error instanceof PrintEndError)) {
      const cleanup = knownEndCleanup;
      const reason = cleanup.failure.reason;
      const accepted = reason?.code === "end-confirmed-cleanup";
      const interrupted = reason?.code === "end-confirmed-cleanup" || reason?.code === "end-rejected-cleanup"
        ? reason.interruption !== undefined
        : false;
      const reconnectGuarded = printingSession.printRecoveryMessage !== undefined ||
        printingSession.printCleanupRecovery !== undefined;
      const recovery: PrintRecovery | undefined = interrupted || reconnectGuarded
        ? (accepted ? "check-paper-reconnect" : "reconnect")
        : accepted
          ? "check-paper"
          : undefined;
      const cleanupFailure = recovery === undefined
        ? cleanup.failure
        : withPrintRecovery(cleanup.failure, recovery);
      const failure = appendPrintFailure(printFailureForCause(error), cleanupFailure);
      const recoveryText = recovery === "check-paper-reconnect"
        ? PRINT_RECOVERY_STEPS
        : recovery === "check-paper"
          ? "Paper may have been printed. Check the paper."
          : recovery === "reconnect"
            ? "Disconnect and reconnect the printer before starting another print."
            : "";
      const cleanupText = cleanup.error.message.endsWith(".")
        ? cleanup.error.message
        : `${cleanup.error.message}.`;
      const raw = recoveryText ? `${error}. ${cleanupText} ${recoveryText}` : `${error}. ${cleanupText}`;
      publishPrintFailure(raw, failure);
      if (reconnectGuarded) {
        const message = recoveryText ? `${cleanupText} ${recoveryText}` : cleanupText;
        printingSession.printRecoveryMessage = message;
        printingSession.printRecoveryFailure = cleanupFailure;
        printingSession.printCleanupRecovery = { message, failure: cleanupFailure };
      }
    } else if (taskName !== "B21_V1" && printingSession.printRecoveryMessage !== undefined && !(error instanceof PrintEndError)) {
      const message = `${error}. ${printingSession.printRecoveryMessage}`;
      publishPrintFailure(message, appendPrintFailure(
        printFailureForCause(error),
        printingSession.printRecoveryFailure ?? { reason: { code: "previous-unconfirmed" } },
      ));
    } else if (!(error instanceof PrintCancelledError)) {
      const message = `${error}`;
      publishPrintFailure(message, printFailureForCause(error));
    }
    throw error;
  } finally {
    abort.signal.removeEventListener("abort", reportCancellation);
    reportCancellation();
    if (activePrintAbort === abort) activePrintAbort = undefined;
    if (activePrintClient === printingClient) activePrintClient = undefined;
    printState.set("idle");
    printProgress.set(0);
    printCurrentRow.set(0);
    printCurrentSourcePage.set(undefined);
  }
};

/** Render label JSON to a 1-bit image and send it to the printer. */
export const printLabel = async (
  canvasJson: FabricJson,
  labelProps: LabelProps,
  options: PrintOptions = {},
): Promise<void> => {
  const quantity = options.quantity ?? 1;
  await printBatch(
    canvasJson,
    labelProps,
    [{ sourceRow: 1, values: options.variables ?? {}, times: 1, quantity }],
    options,
  );
};
