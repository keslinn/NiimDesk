/**
 * Adapter-owned print task routing, protocol version parsing and color
 * capability mapping.
 *
 * The bundled SDK owns the model/protocol routing table and the per-task color
 * capability table. This module is the one place that reads those tables and
 * converts them to app-owned routes, modes and sourced values. Public shapes
 * never expose an SDK task name type, client type or enum.
 */
import {
  findPrintTask,
  modelsLibrary,
  printTasksCapabilities,
  PrintTaskCapability,
  type PrinterModel,
} from "@mmote/niimbluelib";
import type {
  DeviceColorCapability,
  DeviceDataUnavailableReason,
  DeviceDataValue,
  DeviceProtocol,
} from "./device";
import type { PrintColorMode, PrintRoute } from "./print";
import { LEGACY_PRINT_TASK_NAMES, type LegacyPrintTaskName } from "./preferences";
export { LEGACY_PRINT_TASK_NAMES, type LegacyPrintTaskName };

const ROUTE_BY_LEGACY: Readonly<Record<LegacyPrintTaskName, PrintRoute>> = {
  D11_V1: "d11-v1",
  D110: "d110",
  B1: "b1",
  B21_V1: "b21-v1",
  B21_L2B: "b21-l2b",
  D110M_V4: "d110m-v4",
  H1S: "h1s",
};

const LEGACY_BY_ROUTE: Readonly<Record<PrintRoute, LegacyPrintTaskName>> = {
  "d11-v1": "D11_V1",
  d110: "D110",
  b1: "B1",
  "b21-v1": "B21_V1",
  "b21-l2b": "B21_L2B",
  "d110m-v4": "D110M_V4",
  h1s: "H1S",
};

/**
 * Every task route in the SDK's declaration order. The print dialog keeps
 * this order and never filters entries by the connected model.
 */
export const PRINT_ROUTES: readonly PrintRoute[] =
  LEGACY_PRINT_TASK_NAMES.map(name => ROUTE_BY_LEGACY[name]);

/** NiimBlue's initial value before detection or a saved lock is applied. */
export const DEFAULT_PRINT_ROUTE: PrintRoute = "b1";

/** Legacy fallback for old print calls when no task was detected or selected. */
export const FALLBACK_PRINT_ROUTE: PrintRoute = "d110";

export const printRouteFromLegacyTaskName = (value: unknown): PrintRoute | undefined => {
  if (typeof value !== "string" || !Object.hasOwn(ROUTE_BY_LEGACY, value)) return undefined;
  return ROUTE_BY_LEGACY[value as LegacyPrintTaskName];
};

export const legacyTaskNameFromPrintRoute = (route: PrintRoute): LegacyPrintTaskName =>
  LEGACY_BY_ROUTE[route];

/**
 * Structured subset of SDK printer info consumed for task detection. Raw SDK
 * snapshots fit this shape without importing any SDK type here.
 */
export interface DeviceTaskInfo {
  readonly protocolVersion?: number;
}

/** Structured subset of SDK model metadata consumed for task detection. */
export interface DeviceTaskModel {
  readonly model?: string;
}

/** Narrow SDK client method needed for real connected-session detection. */
export interface PrintTaskClient {
  getPrintTaskType(): unknown;
}

export interface DeviceTaskSelection {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  readonly info?: DeviceTaskInfo;
  readonly model?: DeviceTaskModel;
}

export interface DeviceTaskState {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  readonly sessionValid: boolean;
  readonly protocol: DeviceDataValue<DeviceProtocol>;
  readonly task: DeviceDataValue<PrintRoute>;
  readonly colorCapability: DeviceDataValue<DeviceColorCapability>;
}

const liveValue = <T>(value: T, source: "device" | "model"): DeviceDataValue<T> => ({
  known: true,
  value,
  source,
  confirmed: source === "device",
  stale: false,
}) as DeviceDataValue<T>;

const unavailable = <T>(
  source: "device" | "model",
  reason: DeviceDataUnavailableReason,
  stale: boolean,
  detail?: string,
): DeviceDataValue<T> => detail === undefined
  ? { known: false, source, reason, stale }
  : { known: false, source, reason, stale, detail };

const isKnownModel = (model: string): model is PrinterModel =>
  modelsLibrary.some((entry) => entry.model === model);

const protocolValue = (
  raw: number | undefined,
  sessionValid: boolean,
  stale: boolean,
): DeviceDataValue<DeviceProtocol> => {
  if (!sessionValid) {
    return unavailable("device", stale ? "refresh-failed" : "unread", stale);
  }
  if (raw === undefined) return unavailable("device", "unread", false);
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    return unavailable("device", "invalid", false, `invalid protocol version ${String(raw)}`);
  }
  // Protocol 0 is a real reported version (ConnectResult.Connected), so it is
  // kept as a known value distinct from an unreported version.
  return liveValue({ version: raw }, "device");
};

const routeFromModel = (
  model: DeviceTaskModel | undefined,
  protocolVersion: number | undefined,
): { readonly route?: PrintRoute; readonly detail?: string } => {
  if (model === undefined || model.model === undefined) return {};
  if (typeof model.model !== "string" || model.model.trim() === "") {
    return { detail: `invalid model ${String(model.model)}` };
  }
  // An unknown model has no SDK metadata/task mapping. Never invent one from
  // the protocol-4 fallback alone.
  if (!isKnownModel(model.model)) return { detail: `unknown model ${model.model}` };
  const found = findPrintTask(model.model, protocolVersion);
  const route = printRouteFromLegacyTaskName(found);
  return route === undefined ? {} : { route };
};

const routeColorModeList = (route: PrintRoute): readonly PrintColorMode[] => {
  const capability = printTasksCapabilities[LEGACY_BY_ROUTE[route]] ?? [];
  const modes: PrintColorMode[] = ["single-color"];
  if (capability.includes(PrintTaskCapability.SupportDoubleColor)) modes.push("double-color");
  if (capability.includes(PrintTaskCapability.SupportGrayscale)) modes.push("grayscale");
  return modes;
};

const colorCapabilityFor = (route: PrintRoute): DeviceColorCapability => {
  const modes = routeColorModeList(route);
  return { supportsColor: modes.includes("double-color"), modes };
};

const colorCapabilities: Readonly<Record<PrintRoute, DeviceColorCapability>> = {
  "d11-v1": colorCapabilityFor("d11-v1"),
  d110: colorCapabilityFor("d110"),
  b1: colorCapabilityFor("b1"),
  "b21-v1": colorCapabilityFor("b21-v1"),
  "b21-l2b": colorCapabilityFor("b21-l2b"),
  "d110m-v4": colorCapabilityFor("d110m-v4"),
  h1s: colorCapabilityFor("h1s"),
};

/** Single-color is always present; red/black and grayscale follow SDK tables. */
export const printRouteColorCapability = (route: PrintRoute): DeviceColorCapability =>
  colorCapabilities[route];

export const printRouteSupportsColorMode = (
  route: PrintRoute,
  mode: PrintColorMode,
): boolean => printRouteColorCapability(route).modes.includes(mode);

/**
 * Parse protocol version, detected task and task color capability with the
 * same session/source rules as device-parameters: a disconnected, stale or
 * superseded selection keeps no values and unknown models produce no task or
 * capability.
 */
export const parseDeviceTaskState = (selection: DeviceTaskSelection): DeviceTaskState => {
  const { connected, stale, sessionRevision } = selection;
  const sessionValid = connected && !stale;
  const protocol = protocolValue(selection.info?.protocolVersion, sessionValid, stale);

  let task: DeviceDataValue<PrintRoute>;
  if (!sessionValid) {
    task = unavailable("model", stale ? "refresh-failed" : "unread", stale);
  } else {
    const protocolVersion = protocol.known ? protocol.value.version : undefined;
    const detection = routeFromModel(selection.model, protocolVersion);
    task = detection.route === undefined
      ? unavailable("model", "unread", false, detection.detail)
      : liveValue(detection.route, "model");
  }

  let colorCapability: DeviceDataValue<DeviceColorCapability>;
  if (!sessionValid) {
    colorCapability = unavailable("model", stale ? "refresh-failed" : "unread", stale);
  } else if (!task.known) {
    colorCapability = unavailable("model", task.reason, false, task.detail);
  } else {
    colorCapability = liveValue(printRouteColorCapability(task.value), "model");
  }

  return {
    connected,
    stale,
    sessionRevision,
    sessionValid,
    protocol,
    task,
    colorCapability,
  };
};

/**
 * Detect the task for model metadata and protocol version. Mirrors the SDK
 * `findPrintTask` rules while keeping an unknown model from producing a task.
 */
export const detectPrintRoute = (
  model: DeviceTaskModel | undefined,
  protocolVersion: number | undefined,
): PrintRoute | undefined => {
  const state = parseDeviceTaskState({
    connected: true,
    stale: false,
    sessionRevision: 0,
    info: { protocolVersion },
    model,
  });
  return state.task.known ? state.task.value : undefined;
};

/**
 * Detect the connected task through the SDK client's real
 * `getPrintTaskType()` method (which short-circuits when model metadata is
 * absent). Only the adapter-owned route crosses this boundary.
 */
export const detectClientPrintRoute = (
  client: PrintTaskClient | undefined,
): PrintRoute | undefined => {
  if (client === undefined || typeof client.getPrintTaskType !== "function") return undefined;
  return printRouteFromLegacyTaskName(client.getPrintTaskType());
};

/** Explicit valid choice wins; otherwise detection; old callers keep D110. */
export const resolvePrintRoute = (
  detected: PrintRoute | undefined,
  explicit: PrintRoute | undefined,
): PrintRoute => explicit ?? detected ?? FALLBACK_PRINT_ROUTE;
