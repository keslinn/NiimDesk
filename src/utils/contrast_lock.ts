import {
  previewPropsWithBrightness,
  previewPropsWithContrast,
  previewPropsWithoutBrightness,
  previewPropsWithoutContrast,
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
 * NiimBlue's prepress tone controls. Contrast (0-127, default 60) is shared by
 * the screentone and grayscale modes; brightness (0-255, default 128) applies
 * to grayscale only. Both sliders have their own ParamLockButton in the
 * original PrintPreview dialog. The saved schema accepts the same ranges and
 * fractional numbers, so a legal old decimal or 0 is restored exactly.
 */
export const MIN_CONTRAST = 0;
export const MAX_CONTRAST = 127;
export const DEFAULT_CONTRAST = 60;
export const MIN_BRIGHTNESS = 0;
export const MAX_BRIGHTNESS = 255;
export const DEFAULT_BRIGHTNESS = 128;

export type ContrastKey = "contrast" | "brightness";

const contrastSpec = (key: ContrastKey): PreviewValueLockSpec => ({
  property: key,
  min: key === "contrast" ? MIN_CONTRAST : MIN_BRIGHTNESS,
  max: key === "contrast" ? MAX_CONTRAST : MAX_BRIGHTNESS,
  defaultValue: key === "contrast" ? DEFAULT_CONTRAST : DEFAULT_BRIGHTNESS,
  withValue: (props, value) => key === "contrast"
    ? previewPropsWithContrast(props, value)
    : previewPropsWithBrightness(props, value),
  withoutValue: (props) => key === "contrast"
    ? previewPropsWithoutContrast(props)
    : previewPropsWithoutBrightness(props),
});

export const contrastDefault = (key: ContrastKey): number =>
  key === "contrast" ? DEFAULT_CONTRAST : DEFAULT_BRIGHTNESS;

export const isSupportedContrast = (
  key: ContrastKey,
  value: unknown,
): value is number => isSupportedPreviewValue(contrastSpec(key), value);

/** Ordinary whole values keep the original step; legacy decimals stay exact. */
export const contrastStep = (value: number): "1" | "any" =>
  Number.isInteger(value) ? "1" : "any";

/** A legal historical decimal is shown and printed exactly, not rounded. */
export const formatContrastValue = (value: number): string => String(value);

export type ContrastObservation = PreviewValueObservation;
export type ContrastFailure = PreviewValueFailure;
export type ContrastSelection = PreviewValueSelection;
export type ContrastReader = PreviewValueReader;
export type ContrastWriter = PreviewValueWriter;

export type ContrastNoticeState = Pick<
  ContrastSelection,
  "value" | "locked" | "savedValue" | "observation"
>;

/** A fresh dialog opens at NiimBlue's default with nothing remembered. */
export const defaultContrastSelection = (key: ContrastKey): ContrastSelection =>
  defaultPreviewValueSelection(contrastSpec(key));

/**
 * Opening reads each parameter once. A legal value, including 0 and a
 * representable decimal, is restored exactly and treated as locked, matching
 * NiimBlue's savedProps. Bad data is reported but never rewritten here.
 */
export const initialContrastSelection = (
  stored: StoredPreviewRead,
  key: ContrastKey,
): ContrastSelection => initialPreviewValueSelection(stored, contrastSpec(key));

/** Change the value used by this window without writing anything. */
export const setContrastValue = (
  state: ContrastSelection,
  key: ContrastKey,
  value: number,
): ContrastSelection => setPreviewValue(state, value, contrastSpec(key));

/** Persist a locked change into the latest stored object. */
export const persistContrastValue = (
  state: ContrastSelection,
  key: ContrastKey,
  readStored: ContrastReader,
  write: ContrastWriter,
): ContrastSelection => persistPreviewValue(state, contrastSpec(key), readStored, write);

/** Change one parameter; only a locked preference writes. */
export const selectContrastValue = (
  state: ContrastSelection,
  key: ContrastKey,
  value: number,
  readStored: ContrastReader,
  write: ContrastWriter,
): ContrastSelection => selectPreviewValue(
  state,
  value,
  contrastSpec(key),
  readStored,
  write,
);

/**
 * Lock the current value or remove only this parameter. Unlocking keeps the
 * current value for this print; a later open falls back to the default unless
 * the other parameter remains stored.
 */
export const toggleContrastLock = (
  state: ContrastSelection,
  key: ContrastKey,
  readStored: ContrastReader,
  write: ContrastWriter,
): ContrastSelection => togglePreviewValueLock(
  state,
  contrastSpec(key),
  readStored,
  write,
);
