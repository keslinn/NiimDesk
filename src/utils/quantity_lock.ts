import {
  previewPropsWithQuantity,
  previewPropsWithoutQuantity,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

/**
 * The integrated print window has always stepped copies between these bounds.
 * NiimBlue's number input only declared min=1, so keep the safer integrated
 * limits for both temporary edits and remembered values.
 */
export const MIN_PRINT_QUANTITY = 1;
export const MAX_PRINT_QUANTITY = 99;
export const DEFAULT_PRINT_QUANTITY = 1;

/**
 * PreviewPropsSchema intentionally stays at `>= 1` so older settings (and
 * extensions) can still be read. A stored copy count that is larger than the
 * control or fractional is therefore legal to parse but unsafe to apply: it
 * must fall back visibly rather than be clamped into a high print run.
 */
export const isValidPrintQuantity = (value: unknown): value is number =>
  typeof value === "number"
  && Number.isInteger(value)
  && value >= MIN_PRINT_QUANTITY
  && value <= MAX_PRINT_QUANTITY;

/** One +/- step from a valid current value, stopping exactly at the bounds. */
export const stepPrintQuantity = (current: number, delta: number): number => {
  const base = isValidPrintQuantity(current) ? current : DEFAULT_PRINT_QUANTITY;
  return Math.min(MAX_PRINT_QUANTITY, Math.max(MIN_PRINT_QUANTITY, base + delta));
};

export type QuantityObservation =
  | { kind: "saved"; value: number }
  | { kind: "none" }
  | { kind: "invalid"; value: number }
  | { kind: "unknown" };

export type QuantityFailure =
  | { kind: "read"; reason: string }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export interface QuantitySelection {
  copies: number;
  quantityLocked: boolean;
  savedQuantity: number | undefined;
  observation: QuantityObservation;
  failure: QuantityFailure | null;
}

export type QuantityReader = () => StoredPreviewRead;
export type QuantityWriter = (props: StoredPreviewProps) => void;

/** A fresh dialog opens at one copy with nothing remembered. */
export const defaultQuantitySelection = (): QuantitySelection => ({
  copies: DEFAULT_PRINT_QUANTITY,
  quantityLocked: false,
  savedQuantity: undefined,
  observation: { kind: "none" },
  failure: null,
});

const observeStoredQuantity = (
  props: StoredPreviewProps,
): Pick<QuantitySelection, "savedQuantity" | "observation"> => {
  const stored = props.quantity;
  if (stored === undefined) {
    return { savedQuantity: undefined, observation: { kind: "none" } };
  }
  if (isValidPrintQuantity(stored)) {
    return { savedQuantity: stored, observation: { kind: "saved", value: stored } };
  }
  return { savedQuantity: undefined, observation: { kind: "invalid", value: stored } };
};

/**
 * Opening reads the value once. A whole number in range is restored and
 * treated as locked, matching NiimBlue's savedProps. A malformed or unsafe
 * value is reported through the observation but is never rewritten here, so
 * other valid preferences and the original field survive.
 */
export const initialQuantitySelection = (stored: StoredPreviewRead): QuantitySelection => {
  if (!stored.ok) {
    return {
      ...defaultQuantitySelection(),
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredQuantity(stored.props);
  if (observed.observation.kind === "saved") {
    return {
      copies: observed.observation.value,
      quantityLocked: true,
      savedQuantity: observed.observation.value,
      observation: observed.observation,
      failure: null,
    };
  }
  return {
    ...defaultQuantitySelection(),
    savedQuantity: observed.savedQuantity,
    observation: observed.observation,
  };
};

/**
 * Change the current count. Only a locked preference writes, and every write
 * starts from the latest stored object so other fields and windows survive.
 */
export const selectPrintQuantity = (
  state: QuantitySelection,
  value: number,
  readStored: QuantityReader,
  write: QuantityWriter,
): QuantitySelection => {
  const copies = isValidPrintQuantity(value) ? value : state.copies;
  if (copies === state.copies) return state;
  if (!state.quantityLocked) return { ...state, copies };

  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      copies,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredQuantity(stored.props);
  try {
    write(previewPropsWithQuantity(stored.props, copies));
  } catch (error) {
    return {
      ...state,
      copies,
      savedQuantity: observed.savedQuantity,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    copies,
    quantityLocked: true,
    savedQuantity: copies,
    observation: { kind: "saved", value: copies },
    failure: null,
  };
};

/**
 * Lock the current count or remove only the stored quantity. Unlocking keeps
 * the current count for this print; a later open falls back to the default.
 */
export const toggleQuantityLock = (
  state: QuantitySelection,
  readStored: QuantityReader,
  write: QuantityWriter,
): QuantitySelection => {
  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredQuantity(stored.props);

  if (state.quantityLocked) {
    try {
      write(previewPropsWithoutQuantity(stored.props));
    } catch (error) {
      return {
        ...state,
        savedQuantity: observed.savedQuantity,
        observation: observed.observation,
        failure: { kind: "write", action: "unlock", reason: String(error) },
      };
    }
    return {
      ...state,
      quantityLocked: false,
      savedQuantity: undefined,
      observation: { kind: "none" },
      failure: null,
    };
  }

  try {
    write(previewPropsWithQuantity(stored.props, state.copies));
  } catch (error) {
    return {
      ...state,
      savedQuantity: observed.savedQuantity,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    quantityLocked: true,
    savedQuantity: state.copies,
    observation: { kind: "saved", value: state.copies },
    failure: null,
  };
};
