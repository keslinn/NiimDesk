import { describe, expect, it } from "vitest";
import { LabelType, type PrinterInfo, type PrinterModelMeta, type RfidInfo } from "@mmote/niimbluelib";
import {
  UNAVAILABLE,
  dimensionsText,
  labelTypeText,
  modelText,
  buildDeviceInfoView,
  tagText,
  textOrUnavailable,
  usagePercent,
  usageText,
} from "$/utils/device_info";

const tag = (tagPresent: boolean): RfidInfo => ({
  tagPresent,
  uuid: "u",
  barCode: "b",
  serialNumber: "s",
  allPaper: 0,
  usedPaper: 0,
  consumablesType: LabelType.WithGaps,
});

describe("device info formatting", () => {
  it("keeps 0 as data and marks missing fields unavailable", () => {
    expect(textOrUnavailable(0)).toBe("0");
    expect(textOrUnavailable("1.2.3")).toBe("1.2.3");
    expect(textOrUnavailable(undefined)).toBe(UNAVAILABLE);
    expect(textOrUnavailable("")).toBe(UNAVAILABLE);
  });

  it("prefers the recognized model and falls back to the reported id", () => {
    expect(modelText({ model: "B1" } as PrinterModelMeta, undefined)).toBe("B1");
    expect(modelText(undefined, { modelId: 42, settings: { connectionSound: false, powerSound: false, autoShutdownTime: 1 } } as PrinterInfo))
      .toBe("Model 42");
    expect(modelText(undefined, undefined)).toBeNull();
  });

  it("requires both dimensions and both usage counters", () => {
    expect(dimensionsText(50, 30)).toBe("50 × 30 mm");
    expect(dimensionsText(0, 0)).toBe("0 × 0 mm");
    expect(dimensionsText(50, undefined)).toBeNull();
    expect(usageText(0, 5000)).toBe("0 / 5000");
    expect(usageText(120, undefined)).toBeNull();
    expect(usageText(-1, -1)).toBeNull();
    expect(usagePercent(0, 5000)).toBe(0);
    expect(usagePercent(100, 0)).toBeNull();
    expect(usagePercent(-1, -1)).toBeNull();
    expect(usagePercent(undefined, 5000)).toBeNull();
  });

  it("distinguishes an absent tag from an unreported tag", () => {
    expect(tagText(tag(true), "No label tag")).toBe("Tag detected");
    expect(tagText(tag(false), "No label tag")).toBe("No label tag");
    expect(tagText(undefined, "No label tag")).toBe(UNAVAILABLE);
  });

  it("names known label types and ignores unknown ones", () => {
    expect(labelTypeText(LabelType.WithGaps)).toBe("Labels with gaps");
    expect(labelTypeText(LabelType.Black)).toBe("Black mark");
    expect(labelTypeText(LabelType.HeatShrinkTube)).toBe("Heat-shrink tube");
    expect(labelTypeText(undefined)).toBeNull();
    expect(labelTypeText(LabelType.Invalid)).toBeNull();
    expect(labelTypeText(999 as LabelType)).toBeNull();
  });
});

describe("device info view with SDK no-tag payloads", () => {
  it("does not show -1 placeholder usage or Invalid type for absent tags", () => {
    const noTag = (type: LabelType): RfidInfo => ({
      tagPresent: false,
      uuid: "",
      barCode: "",
      serialNumber: "",
      allPaper: -1,
      usedPaper: -1,
      consumablesType: type,
    });
    const view = buildDeviceInfoView(undefined, undefined, {
      labelRfidInfo: noTag(LabelType.Invalid),
      ribbonRfidInfo: noTag(LabelType.Invalid),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });

    expect(view.labelTagText).toBe("No label tag");
    expect(view.ribbonTagText).toBe("No ribbon tag");
    expect(view.labelUsage).toBeNull();
    expect(view.labelPercent).toBeNull();
    expect(view.ribbonUsage).toBeNull();
    expect(view.ribbonPercent).toBeNull();
    expect(view.labelType).toBe("Labels with gaps");
    expect(view.size).toBe("50 × 30 mm");
  });

  it("keeps a real zero usage and a partial RFID snapshot distinct", () => {
    const present: RfidInfo = {
      tagPresent: true,
      uuid: "u",
      barCode: "b",
      serialNumber: "s",
      allPaper: 5000,
      usedPaper: 0,
      consumablesType: LabelType.WithGaps,
    };
    const zero = buildDeviceInfoView(undefined, undefined, {
      labelRfidInfo: present,
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });
    expect(zero.labelUsage).toBe("0 / 5000");
    expect(zero.labelPercent).toBe(0);
    expect(zero.size).toBe("50 × 30 mm");

    const partial = buildDeviceInfoView(undefined, undefined, {
      paperInfo: { valid: true, paperType: LabelType.Black, paperWidth: 0, paperHeight: 0 },
    });
    expect(partial.labelTagText).toBe(UNAVAILABLE);
    expect(partial.labelUsage).toBeNull();
    expect(partial.labelType).toBe("Black mark");
    expect(partial.size).toBe("0 × 0 mm");
    expect(partial.ribbonTagText).toBe(UNAVAILABLE);
    expect(partial.ribbonUsage).toBeNull();
  });

  it("prefers the present tag type and hides paper data marked invalid", () => {
    const view = buildDeviceInfoView(
      undefined,
      undefined,
      {
        labelRfidInfo: {
          tagPresent: true,
          uuid: "u",
          barCode: "b",
          serialNumber: "s",
          allPaper: 100,
          usedPaper: 40,
          consumablesType: LabelType.Transparent,
        },
        paperInfo: { valid: false, paperType: LabelType.Black, paperWidth: 10, paperHeight: 20 },
      },
    );
    expect(view.labelType).toBe("Transparent");
    expect(view.size).toBeNull();
  });
});
