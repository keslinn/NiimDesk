import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

/**
 * Shared state machine for a numeric print-preview preference that NiimBlue
 * exposes as a slider with a ParamLockButton. The threshold, diffusion
 * strength and screentone controls differ only in their key, legal range,
 * default and serialization helpers; their lock, temporary-edit and reopen
 * behaviour is the same. Keeping it here avoids maintaining several copies of
 * that machine.
 */
export interface PreviewValueLockSpec {
  /** Stored property name, also used for observations/errors. */
  property: string;
  min: number;
  max: number;
  defaultValue: number;
  withValue: (props: StoredPreviewProps, value: number) => StoredPreviewProps;
  withoutValue: (props: StoredPreviewProps) => StoredPreviewProps;
  /**
   * Wider bounds accepted by the saved-props schema. A value inside these
   * bounds but outside the control's min/max is readable history that this
   * control cannot represent; it is reported as out of range and left
   * untouched instead of being treated as corrupt data or silently clamped.
   * Defaults to the control bounds, so existing callers are unaffected.
   */
  storedMin?: number;
  storedMax?: number;
}

export type PreviewValueObservation =
  | { kind: "saved"; value: number }
  | { kind: "none" }
  /** Readable by the saved schema but not representable by this control. */
  | { kind: "outOfRange"; value: number }
  | { kind: "invalid"; value: unknown }
  | { kind: "unknown" };

export type PreviewValueFailure =
  | { kind: "read"; reason: string }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export interface PreviewValueSelection {
  value: number;
  locked: boolean;
  savedValue: number | undefined;
  observation: PreviewValueObservation;
  failure: PreviewValueFailure | null;
}

export type PreviewValueReader = () => StoredPreviewRead;
export type PreviewValueWriter = (props: StoredPreviewProps) => void;

/** The schema may accept a wider range than the control can apply safely. */
export const isSupportedPreviewValue = (
  spec: PreviewValueLockSpec,
  value: unknown,
): value is number =>
  typeof value === "number"
  && Number.isFinite(value)
  && value >= spec.min
  && value <= spec.max;

/** A finite number inside the schema's accepted bounds. */
export const isReadablePreviewValue = (
  spec: PreviewValueLockSpec,
  value: unknown,
): value is number =>
  typeof value === "number"
  && Number.isFinite(value)
  && value >= (spec.storedMin ?? spec.min)
  && value <= (spec.storedMax ?? spec.max);

/** A fresh dialog opens at NiimBlue's default with nothing remembered. */
export const defaultPreviewValueSelection = (
  spec: PreviewValueLockSpec,
): PreviewValueSelection => ({
  value: spec.defaultValue,
  locked: false,
  savedValue: undefined,
  observation: { kind: "none" },
  failure: null,
});

/** Never mistake an absent value for a legal value, or vice versa. */
export const observeStoredPreviewValue = (
  props: StoredPreviewProps,
  spec: PreviewValueLockSpec,
): Pick<PreviewValueSelection, "savedValue" | "observation"> => {
  const stored = props[spec.property];
  if (stored === undefined) {
    return { savedValue: undefined, observation: { kind: "none" } };
  }
  if (isSupportedPreviewValue(spec, stored)) {
    return {
      savedValue: stored,
      observation: { kind: "saved", value: stored },
    };
  }
  if (isReadablePreviewValue(spec, stored)) {
    return { savedValue: undefined, observation: { kind: "outOfRange", value: stored } };
  }
  return { savedValue: undefined, observation: { kind: "invalid", value: stored } };
};

/**
 * Opening reads the value once. A legal value, including 0 and representable
 * decimals that are not on the control's usual step, is restored exactly and
 * treated as locked, matching NiimBlue's savedProps. Bad data and readable
 * values outside this control are reported through the observation but are
 * never rewritten here.
 */
export const initialPreviewValueSelection = (
  stored: StoredPreviewRead,
  spec: PreviewValueLockSpec,
): PreviewValueSelection => {
  if (!stored.ok) {
    return {
      ...defaultPreviewValueSelection(spec),
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPreviewValue(stored.props, spec);
  if (observed.observation.kind === "saved") {
    return {
      value: observed.observation.value,
      locked: true,
      savedValue: observed.observation.value,
      observation: observed.observation,
      failure: null,
    };
  }
  return {
    ...defaultPreviewValueSelection(spec),
    savedValue: observed.savedValue,
    observation: observed.observation,
  };
};

/** Change the value used by this window without writing anything. */
export const setPreviewValue = (
  state: PreviewValueSelection,
  value: number,
  spec: PreviewValueLockSpec,
): PreviewValueSelection => {
  if (typeof value !== "number" || !Number.isFinite(value)) return state;
  const clamped = Math.min(spec.max, Math.max(spec.min, value));
  if (clamped === state.value) return state;
  return { ...state, value: clamped };
};

/**
 * Persist a value changed while locked. The latest stored object is the base,
 * so the other controls and every unknown extension survive. A failed or
 * unreadable write keeps this print's value and reports the failure without
 * changing the lock.
 */
export const persistPreviewValue = (
  state: PreviewValueSelection,
  spec: PreviewValueLockSpec,
  readStored: PreviewValueReader,
  write: PreviewValueWriter,
): PreviewValueSelection => {
  if (!state.locked) return state;

  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPreviewValue(stored.props, spec);
  try {
    write(spec.withValue(stored.props, state.value));
  } catch (error) {
    return {
      ...state,
      savedValue: observed.savedValue,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    locked: true,
    savedValue: state.value,
    observation: { kind: "saved", value: state.value },
    failure: null,
  };
};

/** Change one value; only a locked preference writes. */
export const selectPreviewValue = (
  state: PreviewValueSelection,
  value: number,
  spec: PreviewValueLockSpec,
  readStored: PreviewValueReader,
  write: PreviewValueWriter,
): PreviewValueSelection => {
  const next = setPreviewValue(state, value, spec);
  if (next === state) return state;
  return persistPreviewValue(next, spec, readStored, write);
};

/**
 * Lock the current value or remove only this preference. Unlocking keeps the
 * current value for this print; a later open falls back to the default unless
 * another control remains stored.
 */
export const togglePreviewValueLock = (
  state: PreviewValueSelection,
  spec: PreviewValueLockSpec,
  readStored: PreviewValueReader,
  write: PreviewValueWriter,
): PreviewValueSelection => {
  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPreviewValue(stored.props, spec);

  if (state.locked) {
    try {
      write(spec.withoutValue(stored.props));
    } catch (error) {
      return {
        ...state,
        savedValue: observed.savedValue,
        observation: observed.observation,
        failure: { kind: "write", action: "unlock", reason: String(error) },
      };
    }
    return {
      ...state,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    };
  }

  try {
    write(spec.withValue(stored.props, state.value));
  } catch (error) {
    return {
      ...state,
      savedValue: observed.savedValue,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    locked: true,
    savedValue: state.value,
    observation: { kind: "saved", value: state.value },
    failure: null,
  };
};
