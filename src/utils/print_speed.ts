import type { PreviewProps } from "$/types";
import {
  previewPropsWithSpeed,
  previewPropsWithoutSpeed,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

/**
 * Print-speed values accepted by the bundled SDK's D110M_V4 task. NiimBlue
 * calls 0 "Low (higher quality)" and 1 "Normal"; 1 is the SDK default.
 */
export type PrintSpeed = 0 | 1;

export const DEFAULT_PRINT_SPEED: PrintSpeed = 1;

export const normalizePrintSpeed = (value: unknown): PrintSpeed => value === 0 ? 0 : 1;

/** Only D110M_V4 consumes the speed option; the SDK defaults all others to 1. */
export const taskSupportsPrintSpeed = (taskName: string | undefined): boolean =>
  taskName === "D110M_V4";

/**
 * Speed delivered to the actual SDK task. A value chosen for a supporting
 * device must not leak into a task that has no speed option.
 */
export const resolveTaskPrintSpeed = (taskName: string | undefined, value: unknown): PrintSpeed =>
  taskSupportsPrintSpeed(taskName) ? normalizePrintSpeed(value) : DEFAULT_PRINT_SPEED;

export type SpeedObservation =
  | { kind: "speed"; value: PrintSpeed }
  | { kind: "none" }
  | { kind: "unknown" };

export type SpeedFailure =
  | { kind: "read"; reason: string }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export interface SpeedSelection {
  speed: PrintSpeed;
  speedLocked: boolean;
  savedSpeed: PrintSpeed | undefined;
  observation: SpeedObservation;
  failure: SpeedFailure | null;
}

export type SpeedReader = () => StoredPreviewRead;
export type SpeedWriter = (props: StoredPreviewProps) => void;

/** A fresh dialog opens at normal speed with nothing remembered. */
export const defaultSpeedSelection = (): SpeedSelection => ({
  speed: DEFAULT_PRINT_SPEED,
  speedLocked: false,
  savedSpeed: undefined,
  observation: { kind: "none" },
  failure: null,
});

/** The stored preference never mistakes a legal 0 for a missing value. */
export const observeStoredSpeed = (
  props: PreviewProps & Record<string, unknown>,
): Pick<SpeedSelection, "savedSpeed" | "observation"> => {
  if (typeof props.speed === "number") {
    return {
      savedSpeed: props.speed,
      observation: { kind: "speed", value: props.speed },
    };
  }
  return { savedSpeed: undefined, observation: { kind: "none" } };
};

/** Opening reads the stored value once; bad data is reported but never rewritten. */
export const initialSpeedSelection = (stored: StoredPreviewRead): SpeedSelection => {
  if (!stored.ok) {
    return {
      ...defaultSpeedSelection(),
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredSpeed(stored.props);
  return {
    speed: observed.savedSpeed ?? DEFAULT_PRINT_SPEED,
    speedLocked: observed.savedSpeed !== undefined,
    savedSpeed: observed.savedSpeed,
    observation: observed.observation,
    failure: null,
  };
};

/**
 * Change the current choice. Only a locked preference writes, and every write
 * starts from the latest stored object so other fields and windows survive.
 */
export const selectPrintSpeed = (
  state: SpeedSelection,
  value: unknown,
  readStored: SpeedReader,
  write: SpeedWriter,
): SpeedSelection => {
  const speed = normalizePrintSpeed(value);
  if (speed === state.speed) return state;
  if (!state.speedLocked) return { ...state, speed };

  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      speed,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredSpeed(stored.props);
  try {
    write(previewPropsWithSpeed(stored.props, speed));
  } catch (error) {
    return {
      ...state,
      speed,
      savedSpeed: observed.savedSpeed,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    speed,
    speedLocked: true,
    savedSpeed: speed,
    observation: { kind: "speed", value: speed },
    failure: null,
  };
};

/**
 * Lock the current choice or remove only the stored speed. Unlocking keeps the
 * current temporary choice for this print; a later open falls back to normal.
 */
export const toggleSpeedLock = (
  state: SpeedSelection,
  readStored: SpeedReader,
  write: SpeedWriter,
): SpeedSelection => {
  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredSpeed(stored.props);

  if (state.speedLocked) {
    try {
      write(previewPropsWithoutSpeed(stored.props));
    } catch (error) {
      return {
        ...state,
        savedSpeed: observed.savedSpeed,
        observation: observed.observation,
        failure: { kind: "write", action: "unlock", reason: String(error) },
      };
    }
    return {
      speed: state.speed,
      speedLocked: false,
      savedSpeed: undefined,
      observation: { kind: "none" },
      failure: null,
    };
  }

  try {
    write(previewPropsWithSpeed(stored.props, state.speed));
  } catch (error) {
    return {
      ...state,
      savedSpeed: observed.savedSpeed,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    speed: state.speed,
    speedLocked: true,
    savedSpeed: state.speed,
    observation: { kind: "speed", value: state.speed },
    failure: null,
  };
};
