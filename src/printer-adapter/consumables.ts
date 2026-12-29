/**
 * Adapter-owned consumable/RFID parsing.
 *
 * Raw SDK snapshot shapes are accepted structurally; parsed values use only
 * AD01 sourced values and adapter-owned label media types. Missing RFID,
 * unread fields, an absent tag, invalid paper information and a partial
 * snapshot stay distinct. Raw counters are preserved (including 0 and negative
 * no-tag sentinels) so presentation can apply its existing rules unchanged.
 */
import type { DeviceDataUnavailableReason, DeviceDataValue } from "./device";
import type { LabelMediaType } from "./print";
import { labelMediaTypeFromCode } from "./label-type";

export interface ConsumableRfidSnapshot {
  readonly tagPresent?: boolean;
  readonly uuid?: string;
  readonly uuid2?: string;
  readonly barCode?: string;
  readonly serialNumber?: string;
  readonly allPaper?: number;
  readonly usedPaper?: number;
  readonly consumablesType?: number;
  readonly capacity?: number;
}

export interface ConsumablePaperSnapshot {
  readonly valid?: boolean;
  readonly gapHeightPixel?: number;
  readonly totalHeightPixel?: number;
  readonly paperType?: number;
  readonly gapHeight?: number;
  readonly totalHeight?: number;
  readonly paperWidthPixel?: number;
  readonly paperWidth?: number;
  readonly paperHeightPixel?: number;
  readonly paperHeight?: number;
  readonly direction?: number;
  readonly tailLengthPixel?: number;
  readonly tailLength?: number;
}

export type ConsumableReadIssues = Partial<Record<"labelTag" | "paper" | "ribbonTag", "unsupported" | "read-failed">>;

/** Structural view of one read. Issue metadata belongs only to this snapshot. */
export interface ConsumableSnapshot {
  readonly readIssues?: ConsumableReadIssues;
  readonly labelRfidInfo?: ConsumableRfidSnapshot;
  readonly paperInfo?: ConsumablePaperSnapshot;
  readonly ribbonRfidInfo?: ConsumableRfidSnapshot;
}

export interface DeviceConsumableTag {
  /** Device-reported tag presence once a tag snapshot exists. */
  readonly present: boolean;
  /** Recognized media only; Invalid 0 and unknown codes are omitted. */
  readonly labelType?: LabelMediaType;
  /** Raw usage counters; -1 is a no-tag sentinel, 0 is real data. */
  readonly usedPaper?: number;
  readonly allPaper?: number;
  readonly capacity?: number;
}

export interface DeviceConsumablePaper {
  readonly valid?: boolean;
  /** Recognized media only; Invalid 0 and unknown codes are omitted. */
  readonly labelType?: LabelMediaType;
  readonly widthDots?: number;
  readonly heightDots?: number;
  readonly gapDots?: number;
  readonly widthMm?: number;
  readonly heightMm?: number;
}

export interface DeviceConsumablesSelection {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  readonly rfid?: ConsumableSnapshot;
}

export interface DeviceConsumablesState {
  readonly connected: boolean;
  readonly stale: boolean;
  readonly sessionRevision: number;
  readonly sessionValid: boolean;
  readonly labelTag: DeviceDataValue<DeviceConsumableTag>;
  readonly ribbonTag: DeviceDataValue<DeviceConsumableTag>;
  readonly paper: DeviceDataValue<DeviceConsumablePaper>;
}

const unknown = <T>(
  source: "device",
  reason: DeviceDataUnavailableReason,
  stale: boolean,
  detail?: string,
): DeviceDataValue<T> => detail === undefined
  ? { known: false, source, reason, stale }
  : { known: false, source, reason, stale, detail };

const numberField = (value: unknown): number | undefined =>
  typeof value === "number" ? value : undefined;

const tagValue = (
  raw: ConsumableRfidSnapshot | undefined,
  reasonStale: boolean,
): DeviceDataValue<DeviceConsumableTag> => {
  if (raw === undefined) return unknown("device", "unread", reasonStale);
  if (typeof raw.tagPresent !== "boolean") {
    return unknown("device", "invalid", reasonStale, "invalid RFID tag presence");
  }
  const present = raw.tagPresent;
  const labelType = present ? labelMediaTypeFromCode(raw.consumablesType) : undefined;
  const usedPaper = numberField(raw.usedPaper);
  const allPaper = numberField(raw.allPaper);
  const capacity = numberField(raw.capacity);
  return {
    known: true,
    value: {
      present,
      ...(labelType === undefined ? {} : { labelType }),
      ...(usedPaper === undefined ? {} : { usedPaper }),
      ...(allPaper === undefined ? {} : { allPaper }),
      ...(capacity === undefined ? {} : { capacity }),
    },
    source: "device",
    confirmed: true,
    stale: reasonStale,
  };
};

const paperValue = (
  raw: ConsumablePaperSnapshot | undefined,
  reasonStale: boolean,
): DeviceDataValue<DeviceConsumablePaper> => {
  if (raw === undefined) return unknown("device", "unread", reasonStale);
  if (raw.valid !== undefined && typeof raw.valid !== "boolean") {
    return unknown("device", "invalid", reasonStale, "invalid paper validity");
  }
  // An explicit invalid paper report is not usable data, but it is also not
  // an unread field. Keep that distinction visible in the reason.
  if (raw.valid === false) {
    return unknown("device", "invalid", reasonStale, "paper information is invalid");
  }
  const labelType = labelMediaTypeFromCode(raw.paperType);
  const widthDots = numberField(raw.paperWidthPixel);
  const heightDots = numberField(raw.paperHeightPixel);
  const gapDots = numberField(raw.gapHeightPixel);
  const widthMm = numberField(raw.paperWidth);
  const heightMm = numberField(raw.paperHeight);
  return {
    known: true,
    value: {
      ...(raw.valid === undefined ? {} : { valid: raw.valid }),
      ...(labelType === undefined ? {} : { labelType }),
      ...(widthDots === undefined ? {} : { widthDots }),
      ...(heightDots === undefined ? {} : { heightDots }),
      ...(gapDots === undefined ? {} : { gapDots }),
      ...(widthMm === undefined ? {} : { widthMm }),
      ...(heightMm === undefined ? {} : { heightMm }),
    },
    source: "device",
    confirmed: true,
    stale: reasonStale,
  };
};

/**
 * Parse one RFID/paper snapshot. Disconnected, stale and superseded sessions
 * never reuse old values; a partial snapshot keeps each reported part
 * independent so a failed paper read does not invalidate valid label or
 * ribbon information.
 */
export const parseDeviceConsumables = (
  selection: DeviceConsumablesSelection,
): DeviceConsumablesState => {
  const { connected, stale, sessionRevision } = selection;
  const sessionValid = connected && !stale;
  if (!sessionValid) {
    const reason: DeviceDataUnavailableReason = stale ? "refresh-failed" : "unread";
    return {
      connected,
      stale,
      sessionRevision,
      sessionValid,
      labelTag: unknown("device", reason, stale),
      ribbonTag: unknown("device", reason, stale),
      paper: unknown("device", reason, stale),
    };
  }
  if (selection.rfid === undefined) {
    return {
      connected,
      stale,
      sessionRevision,
      sessionValid,
      labelTag: unknown("device", "unread", false),
      ribbonTag: unknown("device", "unread", false),
      paper: unknown("device", "unread", false),
    };
  }
  const rfid = selection.rfid;
  const issue = rfid.readIssues;
  return {
    connected,
    stale,
    sessionRevision,
    sessionValid,
    labelTag: issue?.labelTag ? unknown("device", issue.labelTag, false) : tagValue(rfid.labelRfidInfo, false),
    ribbonTag: issue?.ribbonTag ? unknown("device", issue.ribbonTag, false) : tagValue(rfid.ribbonRfidInfo, false),
    paper: issue?.paper ? unknown("device", issue.paper, false) : paperValue(rfid.paperInfo, false),
  };
};
