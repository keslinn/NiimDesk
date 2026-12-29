import {
  previewPropsWithScreentoneAngle,
  previewPropsWithScreentoneDotSize,
  previewPropsWithoutScreentoneAngle,
  previewPropsWithoutScreentoneDotSize,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";
import {
  defaultPreviewValueSelection,
  initialPreviewValueSelection,
  isSupportedPreviewValue,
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
 * NiimBlue's screentone controls. The integrated dialog keeps the original
 * visible ranges 1-20 (default 5) and 0-90 (default 45), but the saved schema
 * has always accepted dot sizes >= 1 and angles up to 365. Those wider bounds
 * are recorded in the specs so a readable old value that the sliders cannot
 * show is reported clearly and preserved rather than silently clamped.
 */
export const SCREENTONE_DOT_SIZE_MIN = 1;
export const SCREENTONE_DOT_SIZE_MAX = 20;
export const DEFAULT_SCREENTONE_DOT_SIZE = 5;
export const SCREENTONE_ANGLE_MIN = 0;
export const SCREENTONE_ANGLE_MAX = 90;
export const DEFAULT_SCREENTONE_ANGLE = 45;

export type ScreentoneKey = "screentoneDotSize" | "screentoneAngle";

const screentoneSpec = (key: ScreentoneKey): PreviewValueLockSpec => ({
  property: key,
  min: key === "screentoneDotSize" ? SCREENTONE_DOT_SIZE_MIN : SCREENTONE_ANGLE_MIN,
  max: key === "screentoneDotSize" ? SCREENTONE_DOT_SIZE_MAX : SCREENTONE_ANGLE_MAX,
  defaultValue: key === "screentoneDotSize"
    ? DEFAULT_SCREENTONE_DOT_SIZE
    : DEFAULT_SCREENTONE_ANGLE,
  storedMin: key === "screentoneDotSize" ? 1 : 0,
  storedMax: key === "screentoneDotSize" ? Number.POSITIVE_INFINITY : 365,
  withValue: (props, value) => key === "screentoneDotSize"
    ? previewPropsWithScreentoneDotSize(props, value)
    : previewPropsWithScreentoneAngle(props, value),
  withoutValue: (props) => key === "screentoneDotSize"
    ? previewPropsWithoutScreentoneDotSize(props)
    : previewPropsWithoutScreentoneAngle(props),
});

export const isSupportedScreentone = (
  key: ScreentoneKey,
  value: unknown,
): value is number => isSupportedPreviewValue(screentoneSpec(key), value);

/** Ordinary whole values keep the original step; legacy decimals stay exact. */
export const screentoneStep = (value: number): "1" | "any" =>
  Number.isInteger(value) ? "1" : "any";

/** A legal historical decimal is shown and printed exactly, not rounded. */
export const formatScreentoneValue = (value: number): string => String(value);

export type ScreentoneObservation = PreviewValueObservation;
export type ScreentoneFailure = PreviewValueFailure;
export type ScreentoneSelection = PreviewValueSelection;
export type ScreentoneReader = PreviewValueReader;
export type ScreentoneWriter = PreviewValueWriter;

export type ScreentoneNoticeState = Pick<
  ScreentoneSelection,
  "value" | "locked" | "savedValue" | "observation"
>;

/** A fresh dialog opens at NiimBlue's default with nothing remembered. */
export const defaultScreentoneSelection = (key: ScreentoneKey): ScreentoneSelection =>
  defaultPreviewValueSelection(screentoneSpec(key));

/**
 * Opening reads one parameter once. A legal in-range value, including 0 and a
 * representable decimal, is restored exactly and treated as locked, matching
 * NiimBlue's savedProps. Values outside the visible control are reported
 * through the observation but are never rewritten or clamped here.
 */
export const initialScreentoneSelection = (
  stored: StoredPreviewRead,
  key: ScreentoneKey,
): ScreentoneSelection => initialPreviewValueSelection(stored, screentoneSpec(key));

/** Change the value used by this window without writing anything. */
export const setScreentoneValue = (
  state: ScreentoneSelection,
  key: ScreentoneKey,
  value: number,
): ScreentoneSelection => setPreviewValue(state, value, screentoneSpec(key));

/** Persist a locked change into the latest stored object. */
export const persistScreentoneValue = (
  state: ScreentoneSelection,
  key: ScreentoneKey,
  readStored: ScreentoneReader,
  write: ScreentoneWriter,
): ScreentoneSelection => persistPreviewValue(state, screentoneSpec(key), readStored, write);

/** Change one parameter; only a locked preference writes. */
export const selectScreentoneValue = (
  state: ScreentoneSelection,
  key: ScreentoneKey,
  value: number,
  readStored: ScreentoneReader,
  write: ScreentoneWriter,
): ScreentoneSelection => selectPreviewValue(
  state,
  value,
  screentoneSpec(key),
  readStored,
  write,
);

/**
 * Lock the current value or remove only this parameter. Unlocking keeps the
 * current value for this print; a later open falls back to the default unless
 * the other screentone parameter remains stored.
 */
export const toggleScreentoneLock = (
  state: ScreentoneSelection,
  key: ScreentoneKey,
  readStored: ScreentoneReader,
  write: ScreentoneWriter,
): ScreentoneSelection => togglePreviewValueLock(
  state,
  screentoneSpec(key),
  readStored,
  write,
);
