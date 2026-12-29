import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LabelType } from "@mmote/niimbluelib";
import {
  DEFAULT_LABEL_TYPE_CODE,
  LABEL_TYPE_CODES,
  isLabelTypeCode,
  labelMediaTypeFromCode,
  labelMediaTypeFromRfid,
  labelTypeCodeFromMedia,
  labelTypeCodeFromRfid,
  resolveLabelTypeCode,
} from "./label-type";

describe("printer-adapter label type mapping", () => {
  it("keeps its public boundary free of reverse imports and SDK enum types", () => {
    const source = readFileSync(new URL("./label-type.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["'](?:\$\/|\.\/\.\.|.*printer\.ts|.*components|.*locale|.*store)/);
    // Public code/media types are adapter-owned; the SDK enum stays internal.
    expect(source).not.toMatch(/export\s+(?:type|interface)[^\n]*\bLabelType\b/);
  });

  it("derives the enum values and declaration order from the SDK", () => {
    expect(LABEL_TYPE_CODES).toEqual([0, 1, 2, 3, 4, 5, 6, 10, 11]);
    expect(LABEL_TYPE_CODES).toEqual(
      Object.values(LabelType).filter((value): value is LabelType => typeof value === "number"),
    );
    expect(DEFAULT_LABEL_TYPE_CODE).toBe(LabelType.WithGaps);
  });

  it("keeps Invalid 0 legal while rejecting unknown and non-numeric values", () => {
    expect(isLabelTypeCode(0)).toBe(true);
    expect(isLabelTypeCode(11)).toBe(true);
    expect(isLabelTypeCode(7)).toBe(false);
    expect(isLabelTypeCode("0")).toBe(false);
    expect(isLabelTypeCode(undefined)).toBe(false);

    expect(resolveLabelTypeCode(undefined)).toBe(LabelType.WithGaps);
    expect(resolveLabelTypeCode(0)).toBe(LabelType.Invalid);
    expect(resolveLabelTypeCode(LabelType.HeatShrinkTube)).toBe(LabelType.HeatShrinkTube);
    expect(resolveLabelTypeCode(7)).toBe(LabelType.WithGaps);
    expect(resolveLabelTypeCode("3")).toBe(LabelType.WithGaps);
  });

  it("maps every recognized media value and omits Invalid/unknown media", () => {
    const medias = [
      "with-gaps", "black", "continuous", "perforated", "transparent",
      "pvc-tag", "black-mark-gap", "heat-shrink-tube",
    ] as const;
    for (const media of medias) {
      const code = labelTypeCodeFromMedia(media);
      expect(labelMediaTypeFromCode(code)).toBe(media);
    }
    expect(labelTypeCodeFromMedia("continuous")).toBe(LabelType.Continuous);
    expect(labelMediaTypeFromCode(LabelType.Invalid)).toBeUndefined();
    expect(labelMediaTypeFromCode(999)).toBeUndefined();
    expect(labelMediaTypeFromCode(undefined)).toBeUndefined();
  });

  it("ignores RFID Invalid 0 and unknown codes without overriding WithGaps", () => {
    const rfid = (type: unknown) => ({ labelRfidInfo: { consumablesType: type } });
    expect(labelTypeCodeFromRfid(rfid(LabelType.Black))).toBe(LabelType.Black);
    expect(labelMediaTypeFromRfid(rfid(LabelType.Transparent))).toBe("transparent");
    expect(labelTypeCodeFromRfid(rfid(LabelType.Invalid))).toBeUndefined();
    expect(labelTypeCodeFromRfid(rfid(999))).toBeUndefined();
    expect(labelTypeCodeFromRfid(undefined)).toBeUndefined();
    expect(labelMediaTypeFromRfid(rfid(0))).toBeUndefined();
    // The tag presence flag does not change the original on-open extraction.
    expect(labelTypeCodeFromRfid({
      labelRfidInfo: { tagPresent: false, consumablesType: LabelType.Black },
    })).toBe(LabelType.Black);
  });
});
