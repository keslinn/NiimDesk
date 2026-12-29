/**
 * Central SDK device-parameter parsing for the adapter.
 *
 * The SDK exposes printer info and model metadata as vendor shapes; this
 * module is the one place that interprets them for the rest of the app:
 * reported model id vs model-table name, printhead width, resolution,
 * printhead position, recommended direction, session validity, staleness,
 * invalid readings and conflicts. Its data surface uses only the AD01 types
 * from ./device and ./print; no SDK, UI, store, business or locale type is
 * exposed.
 */
import { modelHeadWidths } from "../utils/model_head_width";
import type {
  DeviceDataCandidate,
  DeviceDataConflict,
  DeviceDataSource,
  DeviceDataUnavailableReason,
  DeviceDataValue,
  DeviceModel,
  DevicePrintheadPosition,
  DevicePrintheadWidth,
  DeviceResolution,
  DeviceSnapshotValues,
} from "./device";
import type { PrintDirection } from "./print";

/** Structural SDK printer-info view; only the fields this parser consumes. */
export interface DeviceParameterCapabilities {
  readonly printheadDpi?: number;
  readonly printheadWidth?: number;
  readonly printheadPosition?: number;
}

export interface DeviceParameterSnapshot {
  readonly modelId?: number;
  readonly printheadWidth?: number;
  readonly resolutionClass?: number;
  readonly capabilities?: DeviceParameterCapabilities;
}

/** Structural SDK model-metadata view; kept separate from reported info. */
export interface DeviceParameterModel {
  readonly model?: string;
  readonly id?: readonly number[];
  readonly dpi?: number;
  readonly printDirection?: string;
}

export interface DeviceParameterSession {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
}

export interface DeviceParameterSelection extends DeviceParameterSession {
  readonly info?: DeviceParameterSnapshot;
  readonly model?: DeviceParameterModel;
}

export type DeviceParameterSource = "device" | "capabilities" | "model";
export type DeviceResolutionSource = DeviceParameterSource;
export type DeviceHeadWidthSource = DeviceParameterSource;

export type DeviceResolutionAttempt =
  | {
      readonly kind: "valid";
      readonly dpmm: number;
      readonly dpi: number;
      readonly source: DeviceResolutionSource;
    }
  | {
      readonly kind: "unsupported";
      readonly value: number | undefined;
      readonly source: DeviceResolutionSource;
    };

export type DeviceParameterConflict =
  | { readonly code: "b203-fallback"; readonly pixels: number }
  | {
      readonly code: "resolution";
      readonly chosen: { readonly source: DeviceResolutionSource; readonly dpi: number };
      readonly other: { readonly source: DeviceResolutionSource; readonly dpi: number };
    }
  | {
      readonly code: "unsupported-resolution";
      readonly attempt: DeviceResolutionAttempt;
      readonly chosen: { readonly source: DeviceResolutionSource; readonly dpi: number };
    }
  | {
      readonly code: "printhead";
      readonly chosen: { readonly source: DeviceHeadWidthSource; readonly pixels: number };
      readonly other: { readonly source: DeviceHeadWidthSource; readonly pixels: number };
    };

export type DeviceResolutionFailure =
  | {
      readonly code: "unsupported-resolution";
      readonly details: DeviceResolutionAttempt[];
      readonly modelledDpi?: number;
    }
  | {
      readonly code: "live-unsupported-resolution";
      readonly details: DeviceResolutionAttempt[];
      readonly modelledDpi?: number;
    }
  | { readonly code: "unknown-resolution" };

export type DeviceResolutionResult =
  | {
      readonly ok: true;
      readonly resolution: Extract<DeviceResolutionAttempt, { kind: "valid" }>;
      readonly conflictDetails: DeviceParameterConflict[];
    }
  | { readonly ok: false; readonly failure: DeviceResolutionFailure };

export interface DeviceHeadCandidate {
  readonly pixels: number;
  readonly source: DeviceHeadWidthSource;
}

export interface DevicePrintheadResult {
  readonly head: DeviceHeadCandidate | undefined;
  readonly candidates: DeviceHeadCandidate[];
  readonly conflictDetails: DeviceParameterConflict[];
  readonly value: DeviceDataValue<DevicePrintheadWidth>;
  readonly conflicts: DeviceDataConflict<DevicePrintheadWidth>[];
  readonly invalidHead: boolean;
}

export interface DeviceModelIdentity {
  readonly reportedModelId: DeviceDataValue<number>;
  readonly modelName: DeviceDataValue<string>;
  readonly model: DeviceDataValue<DeviceModel>;
}

export type DeviceParameterValues = Pick<
  DeviceSnapshotValues,
  "model" | "printheadWidth" | "printheadPosition" | "resolution" | "direction"
>;

export interface DeviceParameters {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  /** True only for a connected, non-stale live snapshot. */
  readonly sessionValid: boolean;
  readonly values: DeviceParameterValues;
  /** Device-reported id and model-table name kept as separate sources. */
  readonly reportedModelId: DeviceDataValue<number>;
  readonly modelName: DeviceDataValue<string>;
  /** Legacy compatibility fields: raw reported id and capability position. */
  readonly modelId: number | undefined;
  readonly position: number | undefined;
  readonly resolution: DeviceResolutionResult;
  readonly head: DeviceHeadCandidate | undefined;
  readonly printheadCandidates: DeviceHeadCandidate[];
  readonly referenceWidth?: number;
  readonly invalidHead: boolean;
  readonly conflictDetails: DeviceParameterConflict[];
  /** AD01-typed source conflicts for values with disagreeing candidates. */
  readonly conflicts: DeviceDataConflict[];
}

/** Document grid values used by existing paper planning. */
const DPMM_203 = 8;
const DPMM_300 = 11.81;

/** SDK resolution-class wire values (203 dpi class = 2, 300 dpi class = 3). */
const RESOLUTION_CLASS_DPI203 = 2;
const RESOLUTION_CLASS_DPI300 = 3;

const finitePositive = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

const isInvalidHeadValue = (value: number | undefined): boolean =>
  value !== undefined && (!Number.isSafeInteger(value) || value <= 0);

const liveValue = <T>(value: T, source: "device" | "capabilities"): DeviceDataValue<T> => ({
  known: true,
  value,
  source,
  confirmed: true,
  stale: false,
});

const modelledValue = <T>(value: T): DeviceDataValue<T> => ({
  known: true,
  value,
  source: "model",
  confirmed: false,
  stale: false,
});

const unavailable = <T>(
  source: DeviceDataSource,
  reason: DeviceDataUnavailableReason,
  stale: boolean,
  detail?: string,
): DeviceDataValue<T> => detail === undefined
  ? { known: false, source, reason, stale }
  : { known: false, source, reason, stale, detail };

const isInvalidUnavailable = <T>(value: DeviceDataValue<T>): boolean =>
  !value.known && value.reason === "invalid";

const dpmmForDpi = (dpi: number | undefined): number | undefined => {
  if (dpi === undefined || !Number.isFinite(dpi)) return undefined;
  if (dpi === 300) return DPMM_300;
  if (dpi === 203 || dpi === 200) return DPMM_203;
  return undefined;
};

const dpmmForResolutionClass = (value: number | undefined): number | undefined => {
  if (value === RESOLUTION_CLASS_DPI203) return DPMM_203;
  if (value === RESOLUTION_CLASS_DPI300) return DPMM_300;
  return undefined;
};

// The B203 guard must also work with just its reported ID, even after a failed refresh.
const B203_ID = 2816;
const isB203 = (info?: DeviceParameterSnapshot, model?: DeviceParameterModel) =>
  info?.modelId !== undefined ? info.modelId === B203_ID
    : model?.model === "B203" || model?.id?.includes(B203_ID);

const headWidths = (info?: DeviceParameterSnapshot, model?: DeviceParameterModel) =>
  modelHeadWidths(isB203(info, model) ? { model: "B203" } : model);

// A failed whole refresh invalidates every measurement. The same connection's
// model identity can still impose a safety limit, never a measured width/DPI.
export function stalePrintheadLimit(info?: DeviceParameterSnapshot, model?: DeviceParameterModel) {
  return isB203(info, model) ? resolveDevicePrinthead({ modelId: B203_ID }) : undefined;
}

/**
 * Positive, safe-integer printhead widths in device -> capabilities -> model
 * order. The 7424 A1 entry keeps the historical 296-dot fallback as source
 * "model" through the compatibility table, never as a live device report.
 */
export const printheadCandidates = (
  info?: DeviceParameterSnapshot,
  model?: DeviceParameterModel,
): DeviceHeadCandidate[] => {
  const candidates: DeviceHeadCandidate[] = [];
  const device = finitePositive(info?.printheadWidth);
  if (device !== undefined && Number.isSafeInteger(device)) {
    candidates.push({ pixels: device, source: "device" });
  }
  const capabilities = finitePositive(info?.capabilities?.printheadWidth);
  if (capabilities !== undefined && Number.isSafeInteger(capabilities)) {
    candidates.push({ pixels: capabilities, source: "capabilities" });
  }
  const widths = headWidths(info, model);
  const modelled = finitePositive(candidates.length ? widths?.reference : widths?.fallback);
  if (modelled !== undefined && Number.isSafeInteger(modelled)) {
    candidates.push({ pixels: modelled, source: "model" });
  }
  return candidates;
};

const headCandidate = (candidate: DeviceHeadCandidate): DeviceDataCandidate<DevicePrintheadWidth> =>
  candidate.source === "model"
    ? { value: { dots: candidate.pixels }, source: "model", confirmed: false, stale: false }
    : {
        value: { dots: candidate.pixels },
        source: candidate.source,
        confirmed: true,
        stale: false,
      };

/**
 * Resolve the effective printhead width and keep every disagreement visible.
 * Non-positive or non-safe-integer readings are invalid (never candidates)
 * and are reported separately through invalidHead.
 */
export const resolveDevicePrinthead = (
  info?: DeviceParameterSnapshot,
  model?: DeviceParameterModel,
): DevicePrintheadResult => {
  const candidates = printheadCandidates(info, model);
  const head = candidates[0];
  const conflictDetails: DeviceParameterConflict[] = [];
  const conflicts: DeviceDataConflict<DevicePrintheadWidth>[] = [];
  if (head?.source === "model" && isB203(info, model)) {
    conflictDetails.push({ code: "b203-fallback", pixels: head.pixels });
  }
  for (const candidate of candidates.slice(1)) {
    if (head !== undefined && candidate.pixels !== head.pixels) {
      conflictDetails.push({
        code: "printhead",
        chosen: { source: head.source, pixels: head.pixels },
        other: { source: candidate.source, pixels: candidate.pixels },
      });
      conflicts.push({
        field: "printheadWidth",
        candidates: [headCandidate(head), headCandidate(candidate)],
        resolved: head.source !== "model",
      });
    }
  }

  const rawValues: Array<{ source: DeviceHeadWidthSource; value: number | undefined }> = [
    { source: "device", value: info?.printheadWidth },
    { source: "capabilities", value: info?.capabilities?.printheadWidth },
    { source: "model", value: headWidths(info, model)?.reference },
  ];
  const invalid = rawValues.find(entry => isInvalidHeadValue(entry.value));
  const invalidHead = invalid !== undefined;

  let value: DeviceDataValue<DevicePrintheadWidth>;
  if (head !== undefined) {
    value = head.source === "model"
      ? modelledValue({ dots: head.pixels })
      : liveValue({ dots: head.pixels }, head.source);
  } else if (invalid !== undefined) {
    value = unavailable(
      invalid.source,
      "invalid",
      false,
      `invalid printhead width ${String(invalid.value)}`,
    );
  } else {
    value = unavailable("fallback", "unread", false);
  }

  return {
    head,
    candidates,
    conflictDetails,
    value,
    conflicts,
    invalidHead,
  };
};

const resolutionAttempts = (
  info: DeviceParameterSnapshot | undefined,
  model: DeviceParameterModel | undefined,
): DeviceResolutionAttempt[] => {
  const attempts: DeviceResolutionAttempt[] = [];
  const resolutionClass = info?.resolutionClass;
  if (resolutionClass !== undefined) {
    const dpmm = dpmmForResolutionClass(resolutionClass);
    attempts.push(
      dpmm !== undefined
        ? { kind: "valid", dpmm, dpi: dpmm === DPMM_300 ? 300 : 203, source: "device" }
        : { kind: "unsupported", value: resolutionClass, source: "device" },
    );
  }
  const capabilitiesDpi = info?.capabilities?.printheadDpi;
  if (capabilitiesDpi !== undefined) {
    const dpmm = dpmmForDpi(capabilitiesDpi);
    attempts.push(
      dpmm !== undefined
        ? {
            kind: "valid",
            dpmm,
            dpi: capabilitiesDpi === 300 ? 300 : 203,
            source: "capabilities",
          }
        : { kind: "unsupported", value: capabilitiesDpi, source: "capabilities" },
    );
  }
  const modelDpi = model?.dpi;
  if (modelDpi !== undefined) {
    const dpmm = dpmmForDpi(modelDpi);
    attempts.push(
      dpmm !== undefined
        ? { kind: "valid", dpmm, dpi: modelDpi === 300 ? 300 : 203, source: "model" }
        : { kind: "unsupported", value: modelDpi, source: "model" },
    );
  }
  return attempts;
};

/**
 * Resolve the effective resolution with the same priority as before:
 * valid device -> capabilities -> model; an explicit unsupported live value
 * blocks a static model fallback. 200/203 dpi map to 8 dpmm and 300 to 11.81.
 */
export const resolveDeviceResolution = (
  info?: DeviceParameterSnapshot,
  model?: DeviceParameterModel,
): DeviceResolutionResult => {
  const failed = (failure: DeviceResolutionFailure): DeviceResolutionResult => ({
    ok: false,
    failure,
  });
  const attempts = resolutionAttempts(info, model);
  const valid = attempts.filter(
    (attempt): attempt is Extract<DeviceResolutionAttempt, { kind: "valid" }> =>
      attempt.kind === "valid",
  );
  const unsupported = attempts.filter(
    (attempt): attempt is Extract<DeviceResolutionAttempt, { kind: "unsupported" }> =>
      attempt.kind === "unsupported",
  );
  const validRealtime = valid.filter(attempt => attempt.source !== "model");
  const unsupportedRealtime = unsupported.filter(attempt => attempt.source !== "model");
  const resolution = validRealtime[0] ?? valid[0];

  if (resolution === undefined) {
    const modelled = valid.find(attempt => attempt.source === "model");
    if (unsupported.length > 0) {
      return failed({
        code: "unsupported-resolution",
        details: unsupported,
        modelledDpi: modelled?.dpi,
      });
    }
    return failed({ code: "unknown-resolution" });
  }

  // An explicit but unsupported real-time resolution blocks a static model
  // fallback: the model table is only used when live data is silent.
  if (validRealtime.length === 0 && unsupportedRealtime.length > 0) {
    const modelled = valid.find(attempt => attempt.source === "model");
    return failed({
      code: "live-unsupported-resolution",
      details: unsupportedRealtime,
      modelledDpi: modelled?.dpi,
    });
  }

  const conflictDetails: DeviceParameterConflict[] = [];
  for (const candidate of valid) {
    if (candidate !== resolution && candidate.dpmm !== resolution.dpmm) {
      conflictDetails.push({
        code: "resolution",
        chosen: { source: resolution.source, dpi: resolution.dpi },
        other: { source: candidate.source, dpi: candidate.dpi },
      });
    }
  }
  for (const candidate of unsupported) {
    conflictDetails.push({
      code: "unsupported-resolution",
      attempt: candidate,
      chosen: { source: resolution.source, dpi: resolution.dpi },
    });
  }

  return { ok: true, resolution, conflictDetails };
};

const resolutionCandidate = (entry: {
  readonly source: DeviceResolutionSource;
  readonly dpi: number;
}): DeviceDataCandidate<DeviceResolution> => {
  const value: DeviceResolution = {
    dpi: entry.dpi,
    dpmm: entry.dpi === 300 ? DPMM_300 : DPMM_203,
  };
  return entry.source === "model"
    ? { value, source: "model", confirmed: false, stale: false }
    : { value, source: entry.source, confirmed: true, stale: false };
};

const resolutionValue = (
  result: DeviceResolutionResult,
): DeviceDataValue<DeviceResolution> => {
  if (result.ok) {
    const resolution = result.resolution;
    const value: DeviceResolution = { dpi: resolution.dpi, dpmm: resolution.dpmm };
    return resolution.source === "model"
      ? modelledValue(value)
      : liveValue(value, resolution.source);
  }
  if (result.failure.code === "unknown-resolution") {
    return unavailable("fallback", "unread", false);
  }
  const details = result.failure.details;
  const source = details[0]?.source ?? "fallback";
  const raw = details
    .map(attempt => attempt.kind === "unsupported" ? String(attempt.value) : String(attempt.dpi))
    .join(", ");
  return unavailable(
    source,
    "invalid",
    false,
    raw === "" ? result.failure.code : `${result.failure.code}: ${raw}`,
  );
};

const resolutionConflicts = (
  result: Extract<DeviceResolutionResult, { ok: true }>,
): DeviceDataConflict<DeviceResolution>[] => {
  const conflicts: DeviceDataConflict<DeviceResolution>[] = [];
  for (const conflict of result.conflictDetails) {
    if (conflict.code !== "resolution") continue;
    conflicts.push({
      field: "resolution",
      candidates: [
        resolutionCandidate(conflict.chosen),
        resolutionCandidate(conflict.other),
      ],
      resolved: conflict.chosen.source !== "model",
    });
  }
  return conflicts;
};

/**
 * Model identity keeps the device-reported id and the model-table name
 * distinct. The combined AD01 model value follows the model metadata source
 * whenever the name is known; it is never a confirmed device claim.
 */
export const parseDeviceModelIdentity = (
  info?: DeviceParameterSnapshot,
  model?: DeviceParameterModel,
): DeviceModelIdentity => {
  const rawId = info?.modelId;
  let reportedModelId: DeviceDataValue<number>;
  if (rawId === undefined) {
    reportedModelId = unavailable("device", "unread", false);
  } else if (Number.isSafeInteger(rawId) && rawId >= 0) {
    reportedModelId = liveValue(rawId, "device");
  } else {
    reportedModelId = unavailable(
      "device",
      "invalid",
      false,
      `invalid model id ${String(rawId)}`,
    );
  }

  const rawName = model?.model;
  let modelName: DeviceDataValue<string>;
  if (rawName === undefined) {
    modelName = unavailable("model", "unread", false);
  } else if (typeof rawName === "string") {
    modelName = modelledValue(rawName);
  } else {
    modelName = unavailable(
      "model",
      "invalid",
      false,
      `invalid model name ${String(rawName)}`,
    );
  }

  let combined: DeviceDataValue<DeviceModel>;
  if (modelName.known) {
    const metadataId = model?.id?.find(value => Number.isSafeInteger(value) && value >= 0);
    const id = reportedModelId.known ? reportedModelId.value : metadataId;
    combined = id === undefined
      ? unavailable("model", "unread", false, "model id unavailable")
      : modelledValue({ id, name: modelName.value });
  } else if (reportedModelId.known) {
    combined = liveValue({ id: reportedModelId.value }, "device");
  } else {
    const invalid = isInvalidUnavailable(reportedModelId) || isInvalidUnavailable(modelName);
    combined = invalid
      ? unavailable("device", "invalid", false)
      : unavailable("fallback", "unread", false);
  }

  return { reportedModelId, modelName, model: combined };
};

const positionValue = (
  info: DeviceParameterSnapshot | undefined,
): DeviceDataValue<DevicePrintheadPosition> => {
  const raw = info?.capabilities?.printheadPosition;
  if (raw === undefined) return unavailable("capabilities", "unread", false);
  if (Number.isSafeInteger(raw) && raw >= 0) {
    return liveValue({ alignment: raw }, "capabilities");
  }
  return unavailable(
    "capabilities",
    "invalid",
    false,
    `invalid printhead position ${String(raw)}`,
  );
};

const directionValue = (
  model: DeviceParameterModel | undefined,
): DeviceDataValue<PrintDirection> => {
  const raw = model?.printDirection;
  if (raw === "left" || raw === "top") {
    return modelledValue<PrintDirection>(raw);
  }
  if (raw === undefined) return unavailable("model", "unread", false);
  return unavailable(
    "model",
    "invalid",
    false,
    `invalid print direction ${String(raw)}`,
  );
};

/**
 * Parse one SDK snapshot into the adapter-owned parameter view. Disconnected,
 * stale and superseded sessions never reuse old values: the caller's session
 * state gates every live reading, and the result carries the session revision
 * that owned it.
 */
export const parseDeviceParameters = (
  selection: DeviceParameterSelection,
): DeviceParameters => {
  const { connected, stale, sessionRevision } = selection;
  const sessionValid = connected && !stale;
  const info = sessionValid ? selection.info : undefined;
  const model = sessionValid ? selection.model : undefined;
  const unavailableReason: DeviceDataUnavailableReason = stale
    ? "refresh-failed"
    : "unread";

  const resolution = resolveDeviceResolution(info, model);
  const printhead = resolveDevicePrinthead(info, model);
  const identity = parseDeviceModelIdentity(info, model);

  let reportedModelId = identity.reportedModelId;
  let modelName = identity.modelName;
  let modelValue = identity.model;
  let headWidthValue = printhead.value;
  let resolutionData = resolutionValue(resolution);
  let headPositionValue = positionValue(info);
  let direction = directionValue(model);

  if (!sessionValid) {
    reportedModelId = unavailable("device", unavailableReason, stale);
    modelName = unavailable("model", unavailableReason, stale);
    modelValue = unavailable("fallback", unavailableReason, stale);
    headWidthValue = unavailable("fallback", unavailableReason, stale);
    resolutionData = unavailable("fallback", unavailableReason, stale);
    headPositionValue = unavailable("capabilities", unavailableReason, stale);
    direction = unavailable("model", unavailableReason, stale);
  }

  const conflictDetails: DeviceParameterConflict[] = [
    ...printhead.conflictDetails,
    ...(resolution.ok ? resolution.conflictDetails : []),
  ];
  const conflicts: DeviceDataConflict[] = [
    ...printhead.conflicts,
    ...(resolution.ok ? resolutionConflicts(resolution) : []),
  ];

  return {
    connected,
    stale,
    sessionRevision,
    sessionValid,
    values: {
      model: modelValue,
      printheadWidth: headWidthValue,
      printheadPosition: headPositionValue,
      resolution: resolutionData,
      direction,
    },
    reportedModelId,
    modelName,
    modelId: info?.modelId,
    position: info?.capabilities?.printheadPosition,
    resolution,
    head: printhead.head,
    printheadCandidates: printhead.candidates,
    referenceWidth: headWidths(info, model)?.reference,
    invalidHead: printhead.invalidHead,
    conflictDetails,
    conflicts,
  };
};
