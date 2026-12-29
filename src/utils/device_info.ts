import type { ConsumableSnapshot, ConsumableRfidSnapshot } from "$/printer-adapter/consumables";
import type { LabelTypeCode } from "$/printer-adapter/preferences";
import type { PrinterSnapshot, ModelSnapshot } from "$/printer-adapter/snapshots";
import { parseDeviceModelIdentity } from "$/printer-adapter/device-parameters";
import { parseDeviceConsumables } from "$/printer-adapter/consumables";
import {
  labelMediaTypeFromCode,
  labelTypeCodeFromMedia,
} from "$/printer-adapter/label-type";
import type { LabelMediaType } from "$/printer-adapter/print";
import {
  defaultDeviceInfoValueText,
  type DeviceInfoValueText,
} from "$/locale/device_info";

/** A display name only. Transport IDs do not identify a particular printer. */
export function formatPrinterIdentity(
  meta: ModelSnapshot | undefined,
  info: PrinterSnapshot | undefined,
  fallback: string,
): string {
  const model = meta?.model?.trim();
  // The SDK returns "-1" for a short serial reply. Ignore trailing device padding.
  const serial = info?.serial?.trim().replace(/\0+$/, "").trimEnd();
  const sn = serial === "-1" ? "" : serial;
  return model && sn ? model + "-" + sn : model || sn || fallback;
}

/** Shown when a field was not reported by this device/firmware. */
export const UNAVAILABLE = "Unavailable";

/** Text for an optional scalar. `0` is a real value, not a missing one. */
export const textOrUnavailable = (
  value: string | number | undefined | null,
  text: DeviceInfoValueText = defaultDeviceInfoValueText,
): string => {
  if (value === undefined || value === null) return text.unavailable;
  if (typeof value === "string" && value.trim() === "") return text.unavailable;
  return String(value);
};

/** Recognized model name, a reported model id, or null when neither exists. */
export const modelText = (
  meta: ModelSnapshot | undefined,
  info: PrinterSnapshot | undefined,
  text: DeviceInfoValueText = defaultDeviceInfoValueText,
): string | null => {
  const identity = parseDeviceModelIdentity(info, meta);
  if (identity.modelName.known) return identity.modelName.value;
  if (identity.reportedModelId.known) {
    return text.modelFallback(identity.reportedModelId.value);
  }
  return null;
};

/** `width x height mm` only when both sides were reported (0 is valid). */
export const dimensionsText = (width?: number, height?: number): string | null => {
  if (width === undefined || height === undefined) return null;
  return `${width} × ${height} mm`;
};

/** `used / all` only when both counters exist (0 is valid). */
export const usageText = (used?: number, all?: number): string | null => {
  if (used === undefined || all === undefined) return null;
  // SDK no-tag payloads use -1/-1; never present those as real counters.
  if (used < 0 || all < 0) return null;
  return `${used} / ${all}`;
};

/** Percentage for a usage bar; null when it cannot be computed. */
export const usagePercent = (used?: number, all?: number): number | null => {
  if (used === undefined || all === undefined || used < 0 || all <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((used / all) * 100)));
};

/** RFID presence: undefined means the field was not reported, not "no tag". */
export const tagText = (
  tag: ConsumableRfidSnapshot | undefined,
  absentText: string,
  text: DeviceInfoValueText = defaultDeviceInfoValueText,
): string => {
  const parsed = parseDeviceConsumables({
    connected: true,
    stale: false,
    sessionRevision: 0,
    rfid: { labelRfidInfo: tag },
  });
  if (!parsed.labelTag.known) return text.unavailable;
  return parsed.labelTag.value.present ? text.tagDetected : absentText;
};

const labelMediaText = (
  media: LabelMediaType | undefined,
  text: DeviceInfoValueText,
): string | null => {
  if (media === undefined) return null;
  return text.labelTypes[labelTypeCodeFromMedia(media)] ?? null;
};

/** Known label type name, or null when missing/invalid/unknown. */
export const labelTypeText = (
  type?: LabelTypeCode,
  text: DeviceInfoValueText = defaultDeviceInfoValueText,
): string | null => {
  if (type === undefined) return null;
  return labelMediaText(labelMediaTypeFromCode(type), text);
};

/** Presentation snapshot for the dialog; tag fields only apply to a present tag. */
export type DeviceInfoView = {
  model: string | null;
  labelTagText: string;
  labelType: string | null;
  labelUsage: string | null;
  labelPercent: number | null;
  size: string | null;
  ribbonTagText: string;
  ribbonUsage: string | null;
  ribbonPercent: number | null;
};

export const buildDeviceInfoView = (
  meta: ModelSnapshot | undefined,
  info: PrinterSnapshot | undefined,
  rfid: ConsumableSnapshot | undefined,
  text: DeviceInfoValueText = defaultDeviceInfoValueText,
): DeviceInfoView => {
  // Consumables are parsed by the adapter from the raw snapshot; a missing or
  // partial RFID read never erases an unrelated valid part. The paper refresh
  // stale flag stays a separate paper-apply guard, not a display reset.
  const consumables = parseDeviceConsumables({
    connected: true,
    stale: false,
    sessionRevision: 0,
    rfid,
  });
  const labelTag = consumables.labelTag;
  const ribbonTag = consumables.ribbonTag;
  const paper = consumables.paper;
  const labelKnown = labelTag.known;
  const ribbonKnown = ribbonTag.known;
  const labelPresent = labelKnown && labelTag.value.present;
  const ribbonPresent = ribbonKnown && ribbonTag.value.present;
  const paperUsable = paper.known;
  const paperType = paperUsable ? labelMediaText(paper.value.labelType, text) : null;
  // The tag type only describes the consumable when a tag is actually present;
  // an explicit Invalid is not a type. Otherwise the independent paper info
  // (for example from a gap/black sensor) remains useful.
  const tagType = labelPresent ? labelMediaText(labelTag.value.labelType, text) : null;

  return {
    model: modelText(meta, info, text),
    labelTagText: !labelKnown
      ? text.unavailable
      : labelPresent ? text.tagDetected : text.noLabelTag,
    labelType: tagType ?? paperType,
    labelUsage: labelPresent
      ? usageText(labelTag.value.usedPaper, labelTag.value.allPaper)
      : null,
    labelPercent: labelPresent
      ? usagePercent(labelTag.value.usedPaper, labelTag.value.allPaper)
      : null,
    size: paperUsable ? dimensionsText(paper.value.widthMm, paper.value.heightMm) : null,
    ribbonTagText: !ribbonKnown
      ? text.unavailable
      : ribbonPresent ? text.tagDetected : text.noRibbonTag,
    ribbonUsage: ribbonPresent
      ? usageText(ribbonTag.value.usedPaper, ribbonTag.value.allPaper)
      : null,
    ribbonPercent: ribbonPresent
      ? usagePercent(ribbonTag.value.usedPaper, ribbonTag.value.allPaper)
      : null,
  };
};
