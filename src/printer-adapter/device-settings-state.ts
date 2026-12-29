/**
 * Adapter-owned device settings snapshot and transitions.
 *
 * The SDK's `printerInfo.settings` contains placeholder defaults when an
 * individual read fails, so it is never used as a source here. Every known
 * value is a proven explicit read or confirmed write from the current session;
 * explicit refusal keeps the previous proven value, an unconfirmed write
 * invalidates the possibly changed value, reset clears the snapshot, and a
 * disconnected/stale selection exposes no values.
 */
import type {
  DeviceDataUnavailableReason,
  DeviceDataValue,
  DeviceSettingsSnapshot,
} from "./device";
import type { AutoShutdownDelay, SettingField, SettingWriteOutcome } from "./protocol";

export interface DeviceSettingsValues {
  readonly powerSound?: boolean;
  readonly connectionSound?: boolean;
  readonly autoShutdownTime?: AutoShutdownDelay;
}

export type ReadableSettingField = keyof DeviceSettingsValues;

export interface DeviceSettingsSelection {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  /** Values already proven by an explicit read or confirmed write this session. */
  readonly values?: DeviceSettingsValues;
  /** Fields whose latest write may have taken effect without confirmation. */
  readonly unconfirmed?: readonly SettingField[];
}

export interface DeviceSettingsState {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  readonly sessionValid: boolean;
  readonly snapshot: DeviceSettingsSnapshot;
}

const knownValue = <T>(value: T): DeviceDataValue<T> => ({
  known: true,
  value,
  source: "device",
  confirmed: true,
  stale: false,
});

const unavailable = <T>(
  source: "device",
  reason: DeviceDataUnavailableReason,
  stale: boolean,
  detail?: string,
): DeviceDataValue<T> => detail === undefined
  ? { known: false, source, reason, stale }
  : { known: false, source, reason, stale, detail };

const unreadSnapshot = (): DeviceSettingsSnapshot => ({
  powerSound: unavailable("device", "unread", false),
  connectionSound: unavailable("device", "unread", false),
  autoShutdownTime: unavailable("device", "unread", false),
});

/**
 * Build the sourced snapshot for one session selection. Missing fields stay
 * unread unless their write just timed out or was unconfirmed, which is kept
 * distinct as `write-unconfirmed`.
 */
export const parseDeviceSettingsSnapshot = (
  selection: DeviceSettingsSelection,
): DeviceSettingsState => {
  const { connected, stale, sessionRevision } = selection;
  const sessionValid = connected && !stale;
  const values = selection.values ?? {};
  const unconfirmed = new Set<SettingField>(selection.unconfirmed ?? []);
  const allUnconfirmed = unconfirmed.has("reset");
  const fieldValue = <T>(
    field: ReadableSettingField,
    raw: T | undefined,
  ): DeviceDataValue<T> => {
    if (!sessionValid) {
      return unavailable("device", stale ? "refresh-failed" : "unread", stale);
    }
    if (allUnconfirmed || unconfirmed.has(field)) {
      return unavailable("device", "write-unconfirmed", false);
    }
    if (raw !== undefined) return knownValue(raw);
    return unavailable("device", "unread", false);
  };
  return {
    connected,
    stale,
    sessionRevision,
    sessionValid,
    snapshot: {
      powerSound: fieldValue("powerSound", values.powerSound),
      connectionSound: fieldValue("connectionSound", values.connectionSound),
      autoShutdownTime: fieldValue("autoShutdownTime", values.autoShutdownTime),
    },
  };
};

/** Return a new snapshot with one explicitly confirmed setting value. */
export const withSettingValue = <F extends ReadableSettingField>(
  snapshot: DeviceSettingsSnapshot,
  field: F,
  value: NonNullable<DeviceSettingsValues[F]>,
): DeviceSettingsSnapshot => {
  switch (field) {
    case "powerSound":
      return { ...snapshot, powerSound: knownValue(value as boolean) };
    case "connectionSound":
      return { ...snapshot, connectionSound: knownValue(value as boolean) };
    case "autoShutdownTime":
      return { ...snapshot, autoShutdownTime: knownValue(value as AutoShutdownDelay) };
  }
};

/**
 * Invalidate one setting (or every setting for reset) after an unconfirmed
 * write while keeping every unrelated proven value.
 */
export const invalidateSettingValue = (
  snapshot: DeviceSettingsSnapshot,
  field: SettingField,
  detail?: string,
): DeviceSettingsSnapshot => {
  if (field === "reset") {
    return {
      powerSound: unavailable("device", "write-unconfirmed", false, detail),
      connectionSound: unavailable("device", "write-unconfirmed", false, detail),
      autoShutdownTime: unavailable("device", "write-unconfirmed", false, detail),
    };
  }
  const unavailableField = unavailable<never>("device", "write-unconfirmed", false, detail);
  switch (field) {
    case "powerSound":
      return { ...snapshot, powerSound: unavailableField };
    case "connectionSound":
      return { ...snapshot, connectionSound: unavailableField };
    case "autoShutdownTime":
      return { ...snapshot, autoShutdownTime: unavailableField };
  }
};

/**
 * Apply one protocol write outcome. Confirmed writes publish their concrete
 * value (or clear all values for reset); explicit refusals and not-submitted
 * results keep the snapshot; an unconfirmed result drops only what may have
 * changed.
 */
export const applySettingWriteOutcome = (
  snapshot: DeviceSettingsSnapshot,
  outcome: SettingWriteOutcome,
): DeviceSettingsSnapshot => {
  if (outcome.status === "confirmed") {
    if (outcome.field === "reset") return unreadSnapshot();
    return withSettingValue(
      snapshot,
      outcome.field,
      outcome.value as NonNullable<DeviceSettingsValues[typeof outcome.field]>,
    );
  }
  if (outcome.status === "unconfirmed") {
    return invalidateSettingValue(snapshot, outcome.field, outcome.error.detail);
  }
  return snapshot;
};

/** Project only known values for legacy presentation/store compatibility. */
export const deviceSettingValuesFromSnapshot = (
  snapshot: DeviceSettingsSnapshot,
): DeviceSettingsValues => ({
  ...(snapshot.powerSound.known ? { powerSound: snapshot.powerSound.value } : {}),
  ...(snapshot.connectionSound.known
    ? { connectionSound: snapshot.connectionSound.value }
    : {}),
  ...(snapshot.autoShutdownTime.known
    ? { autoShutdownTime: snapshot.autoShutdownTime.value }
    : {}),
});
