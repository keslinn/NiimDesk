import {
  previewPropsWithThreshold,
  previewPropsWithThresholdRed,
  previewPropsWithoutThreshold,
  previewPropsWithoutThresholdRed,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";
import {
  defaultPreviewValueSelection,
  initialPreviewValueSelection,
  isSupportedPreviewValue,
  observeStoredPreviewValue,
  persistPreviewValue,
  selectPreviewValue,
  setPreviewValue,
  togglePreviewValueLock,
  type PreviewValueFailure,
  type PreviewValueLockSpec,
  type PreviewValueObservation,
  type PreviewValueReader,
  type PreviewValueSelection,
  type PreviewValueWriter,
} from "$/utils/preview_value_lock";

/**
 * NiimBlue's binary-threshold controls use the original 1-255 range and the
 * defaults 140 (black/white threshold) and 100 (red threshold). The schema has
 * always accepted fractional numbers too, so a legal older value must be
 * restored and used exactly, not rounded or rewritten on open.
 */
export const MIN_THRESHOLD = 1;
export const MAX_THRESHOLD = 255;
export const DEFAULT_THRESHOLD = 140;
export const DEFAULT_THRESHOLD_RED = 100;

export type ThresholdKey = "threshold" | "thresholdRed";

export const thresholdDefault = (key: ThresholdKey): number =>
  key === "threshold" ? DEFAULT_THRESHOLD : DEFAULT_THRESHOLD_RED;

const thresholdSpec = (key: ThresholdKey): PreviewValueLockSpec => ({
  property: key,
  min: MIN_THRESHOLD,
  max: MAX_THRESHOLD,
  defaultValue: thresholdDefault(key),
  withValue: (props, value) => key === "threshold"
    ? previewPropsWithThreshold(props, value)
    : previewPropsWithThresholdRed(props, value),
  withoutValue: (props) => key === "threshold"
    ? previewPropsWithoutThreshold(props)
    : previewPropsWithoutThresholdRed(props),
});

export const isSupportedThreshold = (value: unknown): value is number =>
  isSupportedPreviewValue(thresholdSpec("threshold"), value);

export type ThresholdObservation = PreviewValueObservation;
export type ThresholdFailure = PreviewValueFailure;
export type ThresholdSelection = PreviewValueSelection;
export type ThresholdReader = PreviewValueReader;
export type ThresholdWriter = PreviewValueWriter;

export type ThresholdNoticeState = Pick<
  ThresholdSelection,
  "value" | "locked" | "savedValue" | "observation"
>;

/** A fresh dialog opens at NiimBlue's default with nothing remembered. */
export const defaultThresholdSelection = (key: ThresholdKey): ThresholdSelection =>
  defaultPreviewValueSelection(thresholdSpec(key));

/** Never mistake an absent threshold for a legal value, or vice versa. */
export const observeStoredThreshold = (
  props: StoredPreviewProps,
  key: ThresholdKey,
): Pick<ThresholdSelection, "savedValue" | "observation"> =>
  observeStoredPreviewValue(props, thresholdSpec(key));

/**
 * Opening reads the value once. A legal value, including a representable
 * decimal, is restored and treated as locked, matching NiimBlue's savedProps.
 * Bad data is reported through the observation but is never rewritten here.
 */
export const initialThresholdSelection = (
  stored: StoredPreviewRead,
  key: ThresholdKey,
): ThresholdSelection => initialPreviewValueSelection(stored, thresholdSpec(key));

/** Change the value used by this window without writing anything. */
export const setThresholdValue = (
  state: ThresholdSelection,
  value: number,
): ThresholdSelection => setPreviewValue(state, value, thresholdSpec("threshold"));

/**
 * Persist a value changed while locked. The latest stored object is the base,
 * so the other threshold and every other field, including unknown extensions,
 * survive. A failed or unreadable write keeps this print's value and reports
 * the failure without changing the lock.
 */
export const persistThresholdValue = (
  state: ThresholdSelection,
  key: ThresholdKey,
  readStored: ThresholdReader,
  write: ThresholdWriter,
): ThresholdSelection => persistPreviewValue(state, thresholdSpec(key), readStored, write);

/** Change one threshold; only a locked preference writes. */
export const selectThresholdValue = (
  state: ThresholdSelection,
  key: ThresholdKey,
  value: number,
  readStored: ThresholdReader,
  write: ThresholdWriter,
): ThresholdSelection => selectPreviewValue(
  state,
  value,
  thresholdSpec(key),
  readStored,
  write,
);

/**
 * Lock the current value or remove only this threshold. Unlocking keeps the
 * current value for this print; a later open falls back to the default unless
 * the other threshold remains stored.
 */
export const toggleThresholdLock = (
  state: ThresholdSelection,
  key: ThresholdKey,
  readStored: ThresholdReader,
  write: ThresholdWriter,
): ThresholdSelection => togglePreviewValueLock(
  state,
  thresholdSpec(key),
  readStored,
  write,
);
