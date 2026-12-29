/**
 * Adapter-owned label media mapping.
 *
 * Existing saved codes remain stable across SDK releases.
 * Invalid (0) is a legal selectable/sendable value but is never a usable
 * consumable media type or an RFID fallback.
 */
import { LabelCode, type LabelTypeCode } from "./preferences";
import type { LabelMediaType } from "./print";
export type { LabelTypeCode };

export const LABEL_TYPE_CODES: readonly LabelTypeCode[] = Object.values(LabelCode);

/** NiimBlue's initial label type when neither RFID nor a saved lock applies. */
export const DEFAULT_LABEL_TYPE_CODE: LabelTypeCode = LabelCode.WithGaps;

/** A real numeric value, including Invalid 0, is legal here. */
export const isLabelTypeCode = (value: unknown): value is LabelTypeCode =>
  typeof value === "number" && (LABEL_TYPE_CODES as readonly number[]).includes(value);

/** Value delivered to the SDK task. Old callers keep WithGaps; Invalid 0 stays. */
export const resolveLabelTypeCode = (value: unknown): LabelTypeCode =>
  isLabelTypeCode(value) ? value : DEFAULT_LABEL_TYPE_CODE;

const MEDIA_BY_CODE: Readonly<Partial<Record<LabelTypeCode, LabelMediaType>>> = {
  [LabelCode.WithGaps]: "with-gaps",
  [LabelCode.Black]: "black",
  [LabelCode.Continuous]: "continuous",
  [LabelCode.Perforated]: "perforated",
  [LabelCode.Transparent]: "transparent",
  [LabelCode.PvcTag]: "pvc-tag",
  [LabelCode.BlackMarkGap]: "black-mark-gap",
  [LabelCode.HeatShrinkTube]: "heat-shrink-tube",
};

const CODE_BY_MEDIA: Readonly<Record<LabelMediaType, LabelTypeCode>> = {
  "with-gaps": LabelCode.WithGaps,
  black: LabelCode.Black,
  continuous: LabelCode.Continuous,
  perforated: LabelCode.Perforated,
  transparent: LabelCode.Transparent,
  "pvc-tag": LabelCode.PvcTag,
  "black-mark-gap": LabelCode.BlackMarkGap,
  "heat-shrink-tube": LabelCode.HeatShrinkTube,
};

/** Invalid (0) and unknown codes have no usable media type. */
export const labelMediaTypeFromCode = (value: unknown): LabelMediaType | undefined =>
  isLabelTypeCode(value) ? MEDIA_BY_CODE[value] : undefined;

export const labelTypeCodeFromMedia = (media: LabelMediaType): LabelTypeCode =>
  CODE_BY_MEDIA[media];

export interface RfidLabelTypeSource {
  readonly labelRfidInfo?: {
    readonly tagPresent?: boolean;
    readonly consumablesType?: unknown;
  };
}

/**
 * RFID tag value used when the print dialog opens. The original truthy check
 * ignores Invalid 0, and unknown numeric codes are ignored too; neither may
 * override the WithGaps default.
 */
export const labelTypeCodeFromRfid = (
  rfid: RfidLabelTypeSource | undefined,
): LabelTypeCode | undefined => {
  const reported = rfid?.labelRfidInfo?.consumablesType;
  // Invalid (0) has no media type, so only a recognized media code qualifies.
  return isLabelTypeCode(reported) && labelMediaTypeFromCode(reported) !== undefined
    ? reported
    : undefined;
};

export const labelMediaTypeFromRfid = (
  rfid: RfidLabelTypeSource | undefined,
): LabelMediaType | undefined => {
  const code = labelTypeCodeFromRfid(rfid);
  return code === undefined ? undefined : labelMediaTypeFromCode(code);
};
