import type { ConsumableSnapshot } from "$/printer-adapter/consumables";
import type { LabelTypeCode } from "$/printer-adapter/preferences";
import {
  DEFAULT_LABEL_TYPE_CODE,
  LABEL_TYPE_CODES,
  isLabelTypeCode,
  labelMediaTypeFromRfid,
  labelTypeCodeFromMedia,
  resolveLabelTypeCode,
} from "$/printer-adapter/label-type";
import {
  previewPropsWithLabelType,
  previewPropsWithoutLabelType,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

/**
 * Every numeric label type in the bundled SDK's declaration order, sourced
 * from the adapter mapping. NiimBlue builds its select from the same enum, so
 * Invalid (0) stays listed and the list is never filtered by the connected
 * model's paper support.
 */
export const LABEL_TYPES: readonly LabelTypeCode[] = LABEL_TYPE_CODES;

/** NiimBlue's initial label type when neither RFID nor a saved lock applies. */
export const DEFAULT_LABEL_TYPE = DEFAULT_LABEL_TYPE_CODE;

/** A real enum value. 0 (Invalid) is legal here, never a missing value. */
export const isLabelType = (value: unknown): value is LabelTypeCode => isLabelTypeCode(value);

/**
 * The RFID parser leaves Invalid (0) in a tag that reports no usable
 * consumable type. NiimBlue's original `if ($rfidInfo...consumablesType)`
 * ignores that falsy value, so it must not override the WithGaps default.
 * Unknown numeric codes are ignored too: they are not offered by the select
 * and would leave the employee without a visible choice. The adapter owns
 * this mapping. Live print entries also check the current tag below.
 */
export const labelTypeFromRfid = (rfid: ConsumableSnapshot | undefined): LabelTypeCode | undefined => {
  const media = labelMediaTypeFromRfid(rfid);
  return media === undefined ? undefined : labelTypeCodeFromMedia(media);
};

/**
 * Value delivered to the SDK task. Calls that omit the option keep the
 * original WithGaps value; a selected Invalid (0) is sent unchanged.
 */
export const resolvePrintLabelType = (value: unknown): LabelTypeCode =>
  resolveLabelTypeCode(value);

export type LabelTypeObservation = "saved" | "rfid" | "none" | "unknown";

export type LabelTypeFailure =
  | { kind: "read"; reason: string }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export interface LabelTypeSelection {
  labelType: LabelTypeCode;
  labelTypeLocked: boolean;
  savedLabelType: LabelTypeCode | undefined;
  /** Valid RFID consumable type captured when this dialog opened. */
  rfidLabelType: LabelTypeCode | undefined;
  observation: LabelTypeObservation;
  failure: LabelTypeFailure | null;
}

export type LabelTypeReader = () => StoredPreviewRead;
export type LabelTypeWriter = (props: StoredPreviewProps) => void;

/** Source for the value a later opening uses when nothing is saved. */
export const fallbackLabelType = (rfid: LabelTypeCode | undefined): LabelTypeCode =>
  rfid ?? DEFAULT_LABEL_TYPE;

/** Automatic stock is scoped to the current, usable label tag. Missing
 * paper or ribbon reads do not invalidate a successful label read. */
export const automaticLabelType = (rfid: ConsumableSnapshot | undefined, stale: boolean): LabelTypeCode =>
  fallbackLabelType(!stale && rfid?.labelRfidInfo?.tagPresent === true && !rfid.readIssues?.labelTag
    ? labelTypeFromRfid(rfid)
    : undefined);

const fallbackObservation = (rfid: LabelTypeCode | undefined): LabelTypeObservation =>
  rfid === undefined ? "none" : "rfid";

export const defaultLabelTypeSelection = (): LabelTypeSelection => ({
  labelType: DEFAULT_LABEL_TYPE,
  labelTypeLocked: false,
  savedLabelType: undefined,
  rfidLabelType: undefined,
  observation: "none",
  failure: null,
});

const observeStored = (
  props: StoredPreviewProps,
  rfidLabelType: LabelTypeCode | undefined,
): Pick<LabelTypeSelection, "savedLabelType" | "observation"> => {
  if (props.labelType !== undefined) {
    return { savedLabelType: props.labelType, observation: "saved" };
  }
  return { savedLabelType: undefined, observation: fallbackObservation(rfidLabelType) };
};

/**
 * Opening order matches NiimBlue: start at WithGaps, apply a valid RFID
 * consumable type, then let a saved/locked value override both. A bad read is
 * reported without rewriting storage and keeps the RFID/default fallback.
 */
export const initialLabelTypeSelection = (
  stored: StoredPreviewRead,
  rfid: ConsumableSnapshot | undefined,
): LabelTypeSelection => {
  const rfidLabelType = labelTypeFromRfid(rfid);
  const base: LabelTypeSelection = {
    labelType: fallbackLabelType(rfidLabelType),
    labelTypeLocked: false,
    savedLabelType: undefined,
    rfidLabelType,
    observation: fallbackObservation(rfidLabelType),
    failure: null,
  };
  if (!stored.ok) {
    return {
      ...base,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  if (stored.props.labelType !== undefined) {
    return {
      ...base,
      labelType: stored.props.labelType,
      labelTypeLocked: true,
      savedLabelType: stored.props.labelType,
      observation: "saved",
    };
  }
  return base;
};

/**
 * Change the current choice. Only a locked preference writes, and every write
 * starts from the latest stored object so other fields and windows survive.
 */
export const selectLabelType = (
  state: LabelTypeSelection,
  value: unknown,
  readStored: LabelTypeReader,
  write: LabelTypeWriter,
): LabelTypeSelection => {
  const labelType = resolvePrintLabelType(value);
  if (labelType === state.labelType) return state;
  if (!state.labelTypeLocked) return { ...state, labelType };

  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      labelType,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStored(stored.props, state.rfidLabelType);
  try {
    write(previewPropsWithLabelType(stored.props, labelType));
  } catch (error) {
    return {
      ...state,
      labelType,
      savedLabelType: observed.savedLabelType,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    labelType,
    labelTypeLocked: true,
    savedLabelType: labelType,
    observation: "saved",
    failure: null,
  };
};

/**
 * Lock the current choice or remove only the stored label type. Unlocking
 * keeps the current temporary choice for this print; a later open falls back
 * to the valid RFID type or WithGaps.
 */
export const toggleLabelTypeLock = (
  state: LabelTypeSelection,
  readStored: LabelTypeReader,
  write: LabelTypeWriter,
): LabelTypeSelection => {
  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStored(stored.props, state.rfidLabelType);

  if (state.labelTypeLocked) {
    try {
      write(previewPropsWithoutLabelType(stored.props));
    } catch (error) {
      return {
        ...state,
        savedLabelType: observed.savedLabelType,
        observation: observed.observation,
        failure: { kind: "write", action: "unlock", reason: String(error) },
      };
    }
    return {
      ...state,
      labelTypeLocked: false,
      savedLabelType: undefined,
      observation: fallbackObservation(state.rfidLabelType),
      failure: null,
    };
  }

  try {
    write(previewPropsWithLabelType(stored.props, state.labelType));
  } catch (error) {
    return {
      ...state,
      savedLabelType: observed.savedLabelType,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    labelTypeLocked: true,
    savedLabelType: state.labelType,
    observation: "saved",
    failure: null,
  };
};
