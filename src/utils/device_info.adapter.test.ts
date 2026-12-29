import { describe, expect, it } from "vitest";
import { LabelType, type CombinedRfidInfo, type RfidInfo } from "@mmote/niimbluelib";
import { buildDeviceInfoView, labelTypeText } from "$/utils/device_info";
import { deviceInfoDialogText } from "$/locale/device_info";

const tag = (present: boolean, overrides: Partial<RfidInfo> = {}): RfidInfo => ({
  tagPresent: present,
  uuid: "u",
  barCode: "b",
  serialNumber: "s",
  allPaper: 5000,
  usedPaper: 0,
  consumablesType: LabelType.WithGaps,
  ...overrides,
});
const text = deviceInfoDialogText.en.values;

describe("actual device info consumption through the adapter", () => {
  it("distinguishes unread, absent, invalid type and independent paper validity", () => {
    const unread = buildDeviceInfoView(undefined, undefined, undefined, text);
    expect(unread.labelTagText).toBe(text.unavailable);
    expect(unread.ribbonTagText).toBe(text.unavailable);
    expect(unread.labelType).toBeNull();
    expect(unread.size).toBeNull();

    const absent = buildDeviceInfoView(undefined, undefined, {
      labelRfidInfo: tag(false, { allPaper: -1, usedPaper: -1, consumablesType: LabelType.Invalid }),
      ribbonRfidInfo: tag(false, { allPaper: -1, usedPaper: -1 }),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    }, text);
    expect(absent.labelTagText).toBe(text.noLabelTag);
    expect(absent.ribbonTagText).toBe(text.noRibbonTag);
    expect(absent.labelUsage).toBeNull();
    expect(absent.ribbonUsage).toBeNull();
    expect(absent.labelType).toBe("Labels with gaps");
    expect(absent.size).toBe("50 × 30 mm");
  });

  it("keeps zero usage and zero dimensions, hides negative sentinels, and ignores invalid media codes", () => {
    const zero = buildDeviceInfoView(undefined, undefined, {
      labelRfidInfo: tag(true, { usedPaper: 0, allPaper: 5000 }),
      paperInfo: { valid: true, paperType: LabelType.Black, paperWidth: 0, paperHeight: 0 },
    }, text);
    expect(zero.labelUsage).toBe("0 / 5000");
    expect(zero.labelPercent).toBe(0);
    expect(zero.size).toBe("0 × 0 mm");
    expect(zero.labelType).toBe("Labels with gaps");

    const invalidMedia = buildDeviceInfoView(undefined, undefined, {
      labelRfidInfo: tag(true, { consumablesType: LabelType.Invalid }),
      ribbonRfidInfo: tag(true, { usedPaper: -1, allPaper: -1 }),
      paperInfo: { valid: true, paperType: LabelType.Black, paperWidth: 40, paperHeight: 12 },
    }, text);
    expect(invalidMedia.labelType).toBe("Black mark");
    expect(invalidMedia.ribbonUsage).toBeNull();
    expect(invalidMedia.ribbonPercent).toBeNull();
    expect(invalidMedia.size).toBe("40 × 12 mm");
  });

  it("keeps label/ribbon data when paper is invalid and tag type wins over paper type", () => {
    const paperInvalid = buildDeviceInfoView(undefined, undefined, {
      labelRfidInfo: tag(true, { consumablesType: LabelType.Transparent, usedPaper: 40, allPaper: 100 }),
      ribbonRfidInfo: tag(true, { usedPaper: 10, allPaper: 50 }),
      paperInfo: { valid: false, paperType: LabelType.Black, paperWidth: 10, paperHeight: 20 },
    }, text);
    expect(paperInvalid.labelType).toBe("Transparent");
    expect(paperInvalid.labelUsage).toBe("40 / 100");
    expect(paperInvalid.ribbonUsage).toBe("10 / 50");
    expect(paperInvalid.size).toBeNull();

    expect(labelTypeText(LabelType.Invalid)).toBeNull();
    expect(labelTypeText(999 as LabelType)).toBeNull();
  });

  it("keeps a partial paper-only snapshot without inventing tags", () => {
    const partial: CombinedRfidInfo = {
      paperInfo: { valid: true, paperType: LabelType.Black, paperWidth: 0, paperHeight: 0 },
    };
    const view = buildDeviceInfoView(undefined, undefined, partial, text);
    expect(view.labelTagText).toBe(text.unavailable);
    expect(view.ribbonTagText).toBe(text.unavailable);
    expect(view.labelType).toBe("Black mark");
    expect(view.size).toBe("0 × 0 mm");
  });
});
