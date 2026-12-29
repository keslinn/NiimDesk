import {
  previewPropsWithStrength,
  previewPropsWithoutStrength,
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
 * NiimBlue's diffusion strength slider: 0 reduces the diffusion to the plain
 * threshold, 1 is the default and 1.5 is the strongest. The schema has always
 * accepted fractional values, so a legal older value (including 0 and values
 * off the usual 0.1 step) must be restored and used exactly.
 */
export const MIN_STRENGTH = 0;
export const MAX_STRENGTH = 1.5;
export const DEFAULT_STRENGTH = 1;

const strengthSpec: PreviewValueLockSpec = {
  property: "strength",
  min: MIN_STRENGTH,
  max: MAX_STRENGTH,
  defaultValue: DEFAULT_STRENGTH,
  withValue: previewPropsWithStrength,
  withoutValue: previewPropsWithoutStrength,
};

export const isSupportedStrength = (value: unknown): value is number =>
  isSupportedPreviewValue(strengthSpec, value);

export type StrengthObservation = PreviewValueObservation;
export type StrengthFailure = PreviewValueFailure;
export type StrengthSelection = PreviewValueSelection;
export type StrengthReader = PreviewValueReader;
export type StrengthWriter = PreviewValueWriter;

export type StrengthNoticeState = Pick<
  StrengthSelection,
  "value" | "locked" | "savedValue" | "observation"
>;

const onStrengthStep = (value: number): boolean =>
  Number.isFinite(value) && Number(value.toFixed(1)) === value;

/**
 * Keep the original one-decimal display for ordinary 0.1 steps. A legal
 * historical value off that step is shown exactly instead of being rounded,
 * so the slider text, preview and print keep the same number.
 */
export const formatStrength = (value: number): string =>
  onStrengthStep(value) ? value.toFixed(1) : String(value);

/** Ordinary values keep the original 0.1 step; legacy decimals stay exact. */
export const strengthStep = (value: number): "0.1" | "any" =>
  onStrengthStep(value) ? "0.1" : "any";

/** A fresh dialog opens at NiimBlue's default with nothing remembered. */
export const defaultStrengthSelection = (): StrengthSelection =>
  defaultPreviewValueSelection(strengthSpec);

export const initialStrengthSelection = (
  stored: StoredPreviewRead,
): StrengthSelection => initialPreviewValueSelection(stored, strengthSpec);

/** Change the value used by this window without writing anything. */
export const setStrengthValue = (
  state: StrengthSelection,
  value: number,
): StrengthSelection => setPreviewValue(state, value, strengthSpec);

/** Persist a locked change into the latest stored object. */
export const persistStrengthValue = (
  state: StrengthSelection,
  readStored: StrengthReader,
  write: StrengthWriter,
): StrengthSelection => persistPreviewValue(state, strengthSpec, readStored, write);

/** Change strength; only a locked preference writes. */
export const selectStrengthValue = (
  state: StrengthSelection,
  value: number,
  readStored: StrengthReader,
  write: StrengthWriter,
): StrengthSelection => selectPreviewValue(state, value, strengthSpec, readStored, write);

/**
 * Lock the current strength or remove only that key. Unlocking keeps the
 * current value for this print; a later open falls back to the default 1.
 */
export const toggleStrengthLock = (
  state: StrengthSelection,
  readStored: StrengthReader,
  write: StrengthWriter,
): StrengthSelection => togglePreviewValueLock(state, strengthSpec, readStored, write);
