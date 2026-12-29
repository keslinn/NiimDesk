import { describe, expect, it } from "vitest";
import type * as fabric from "fabric";
import { LabelPropsSchema, type LabelProps } from "$/types";
import {
  DEFAULT_DPMM,
  DPMM_203,
  DPMM_300,
  dpiForDpmm,
  formatCompactMillimetres,
  formatMillimetres,
  formatOffsetMillimetres,
  isValidDpmm,
  maxMillimetresForDpmm,
  minMillimetresForDpmm,
  millimetresForPixels,
  offsetPixelsForMillimetres,
  pixelsForMillimetres,
  resizedLabelPixels,
  sameOffsetPixels,
} from "$/utils/label_resolution";
import { UndoRedo } from "$/utils/undo_redo";
import { DEFAULT_LABEL_PROPS } from "$/defaults";

describe("label resolution", () => {
  it("maps 203 and 300 dpi to the NiimBlue dpmm values", () => {
    expect(DEFAULT_LABEL_PROPS.dpmm).toBe(8);
    expect(DPMM_203).toBe(8);
    expect(DPMM_300).toBe(11.81);
    expect(DEFAULT_DPMM).toBe(8);
    expect(dpiForDpmm(DPMM_203)).toBe(203);
    expect(dpiForDpmm(DPMM_300)).toBe(300);
    expect(dpiForDpmm(10)).toBe(254);
    expect(dpiForDpmm(0.001)).toBe(0.03);
    expect(dpiForDpmm(0.01)).toBe(0.25);
    expect(dpiForDpmm(0.02)).toBe(0.51);
    expect(dpiForDpmm(0.5)).toBe(13);
  });

  it("keeps 240x96 px at 30x12 mm on the legacy 203 dpi path", () => {
    expect(millimetresForPixels(240, 8)).toBe(30);
    expect(millimetresForPixels(96, 8)).toBe(12);
    expect(pixelsForMillimetres(30, 8)).toBe(240);
    expect(pixelsForMillimetres(12, 8)).toBe(96);
  });

  it("keeps a positive tiny physical size from becoming zero", () => {
    expect(millimetresForPixels(20, 1000)).toBe(0.02);
    expect(millimetresForPixels(1, 1000)).toBe(0.001);
    expect(millimetresForPixels(5, 1000)).toBe(0.005);
    expect(millimetresForPixels(240, 8)).toBe(30);
    expect(formatMillimetres(240, 8)).toBe("30.0");
    expect(formatMillimetres(20, 1000)).toBe("0.02");
    expect(formatMillimetres(1, 1000)).toBe("0.001");
    expect(formatMillimetres(5, 1000)).toBe("0.005");
    expect(formatMillimetres(0, 8)).toBe("0.0");
    // The displayed value must map back to the same pixel size at MAX px.
    expect(formatMillimetres(16384, 8)).toBe("2048.0");
    expect(formatMillimetres(16384, 11.81)).toBe("1387.3");
    expect(formatMillimetres(16384, 1000)).toBe("16.384");
    for (const dpmm of [8, 11.81, 1000]) {
      const shown = Number(formatMillimetres(16384, dpmm));
      expect(pixelsForMillimetres(shown, dpmm)).toBe(16384);
    }
  });

  it("derives millimetre bounds from the same pixel rounding", () => {
    for (const dpmm of [8, 11.81, 1000]) {
      expect(pixelsForMillimetres(minMillimetresForDpmm(dpmm), dpmm)).toBe(1);
      expect(pixelsForMillimetres(maxMillimetresForDpmm(dpmm), dpmm)).toBe(16384);
      expect(pixelsForMillimetres(16385 / dpmm, dpmm)).toBe(16385);
      expect(pixelsForMillimetres(0.4 / dpmm, dpmm)).toBe(0);
    }
  });

  it("uses the document resolution for both directions", () => {
    expect(millimetresForPixels(320, 8)).toBe(40);
    expect(pixelsForMillimetres(40, 8)).toBe(320);
    expect(millimetresForPixels(472, 11.81)).toBe(40);
    expect(pixelsForMillimetres(40, 11.81)).toBe(472);
    expect(pixelsForMillimetres(30.5, 8)).toBe(244);
    expect(millimetresForPixels(244, 8)).toBe(30.5);
  });

  it("schema rejects zero, negative, non-finite and out-of-range dpmm", () => {
    for (const dpmm of [0, -8, Number.NaN, Number.POSITIVE_INFINITY, 1e-310, 0.0009, 1001]) {
      expect(() =>
        LabelPropsSchema.parse({ printDirection: "left", dpmm, size: { width: 240, height: 96 } }),
      ).toThrow();
    }
    expect(LabelPropsSchema.parse({ printDirection: "left", size: { width: 240, height: 96 } }).dpmm).toBe(8);
  });

  it("rejects zero, negative, non-finite and out-of-range resolutions", () => {
    expect(isValidDpmm(8)).toBe(true);
    expect(isValidDpmm(11.81)).toBe(true);
    expect(isValidDpmm(0.5)).toBe(true);
    expect(isValidDpmm(0.001)).toBe(true);
    expect(isValidDpmm(0.0001)).toBe(false);
    expect(isValidDpmm(1e-310)).toBe(false);
    expect(isValidDpmm(0)).toBe(false);
    expect(isValidDpmm(-8)).toBe(false);
    expect(isValidDpmm(Number.NaN)).toBe(false);
    expect(isValidDpmm(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidDpmm(1001)).toBe(false);
  });
});


describe("millimetre field formatting", () => {
  it("formats whole-pixel tails and preset sizes compactly and round-trips them", () => {
    expect(formatCompactMillimetres(296, 8)).toBe("37");
    expect(formatCompactMillimetres(0, 8)).toBe("0");
    expect(formatCompactMillimetres(127, 8)).toBe("15.9");
    expect(formatCompactMillimetres(240, 8)).toBe("30");
    expect(formatCompactMillimetres(96, 8)).toBe("12");
    expect(formatCompactMillimetres(472, 11.81)).toBe("40");
    expect(formatCompactMillimetres(591, 11.81)).toBe("50");
    expect(formatCompactMillimetres(3, 10)).toBe("0.3");
    for (const dpmm of [0.001, 7, 8, 10, 11.81, 12.5, 300, 1000]) {
      for (const px of [1, 2, 3, 5, 12, 37, 79, 100, 127, 199, 239, 296, 472, 591, 1000, 16384]) {
        const text = formatCompactMillimetres(px, dpmm);
        expect(text, `${px}@${dpmm}`).not.toMatch(/\.\d{7,}/);
        expect(pixelsForMillimetres(Number(text), dpmm), `${text}@${dpmm}`).toBe(px);
      }
    }
    expect(formatCompactMillimetres(Number.NaN, 8)).toBe("");
    expect(formatCompactMillimetres(10, 0)).toBe("");
  });

  it("formats signed fractional offsets without float tails and preserves their pixels", () => {
    expect(formatOffsetMillimetres(0, 8)).toBe("0");
    expect(formatOffsetMillimetres(-3, 8)).toBe("-0.375");
    expect(formatOffsetMillimetres(5, 8)).toBe("0.625");
    expect(formatOffsetMillimetres(-7, 8)).toBe("-0.875");
    expect(formatOffsetMillimetres(16.1, 8)).toBe("2.0125");
    expect(formatOffsetMillimetres(3, 11.81)).toBe("0.254");
    expect(formatOffsetMillimetres(5, 11.81)).toBe("0.4234");
    expect(formatOffsetMillimetres(3, 10)).toBe("0.3");
    expect(offsetPixelsForMillimetres(0.3, 8)).toBe(2.4);
    expect(offsetPixelsForMillimetres(1.1, 11.81)).toBe(12.991);
    expect(offsetPixelsForMillimetres(-0.5, 8)).toBe(-4);
    expect(sameOffsetPixels(3, 3.0002)).toBe(true);
    expect(sameOffsetPixels(3, 3.01)).toBe(false);
    for (const dpmm of [0.001, 7, 8, 10, 11.81, 12.5, 300, 1000]) {
      for (const px of [-7, -3, -0.3333333, 0.5, 2.5, 3, 5, 16.1, 132, 591.25]) {
        const text = formatOffsetMillimetres(px, dpmm);
        expect(text, `${px}@${dpmm}`).not.toMatch(/\.\d{7,}/);
        expect(sameOffsetPixels(offsetPixelsForMillimetres(Number(text), dpmm), px), `${text}@${dpmm}`).toBe(true);
      }
    }
    for (const [mm, dpmm] of [[0.5, 8], [-0.375, 8], [0.5, 11.81], [1.25, 10], [0.1, 1000]] as const) {
      const px = offsetPixelsForMillimetres(mm, dpmm);
      expect(offsetPixelsForMillimetres(Number(formatOffsetMillimetres(px, dpmm)), dpmm)).toBe(px);
    }
  });
});

describe("manual label size edits", () => {
  const current = { width: 240, height: 96 };

  it("converts only the edited axis and leaves the other pixel size intact", () => {
    expect(resizedLabelPixels(current, "width", 40, 0, 8)).toEqual({ width: 320, height: 96 });
    expect(resizedLabelPixels(current, "height", 0, 13, 8)).toEqual({ width: 240, height: 104 });
    expect(resizedLabelPixels(current, "width", 30, 0, 11.81)).toEqual({ width: 354, height: 96 });
    expect(resizedLabelPixels(current, "height", 0, 12, 11.81)).toEqual({ width: 240, height: 142 });
    expect(resizedLabelPixels(current, "width", 30.5, 0, 8)).toEqual({ width: 244, height: 96 });
    expect(resizedLabelPixels(current, "width", 30.01, 0, 8)).toEqual({ width: 240, height: 96 });
    expect(resizedLabelPixels(current, "both", 40, 12, 8)).toEqual({ width: 320, height: 96 });
    expect(resizedLabelPixels(current, "width", 0.02, 0, 1000)).toEqual({ width: 20, height: 96 });
    expect(resizedLabelPixels(current, "width", 0.001, 0, 1000)).toEqual({ width: 1, height: 96 });
    for (const dpmm of [8, 11.81, 1000]) {
      expect(resizedLabelPixels(current, "width", maxMillimetresForDpmm(dpmm), 0, dpmm)).toEqual({
        width: 16384,
        height: 96,
      });
      expect(resizedLabelPixels(current, "width", 16385 / dpmm, 0, dpmm)).toBeNull();
      expect(resizedLabelPixels(current, "width", 1 / dpmm, 0, dpmm)).toEqual({ width: 1, height: 96 });
      expect(resizedLabelPixels(current, "width", 0.4 / dpmm, 0, dpmm)).toBeNull();
    }
  });

  it("rejects non-finite, non-positive and oversized results", () => {
    expect(resizedLabelPixels(current, "width", 0, 0, 8)).toBeNull();
    expect(resizedLabelPixels(current, "width", -1, 0, 8)).toBeNull();
    expect(resizedLabelPixels(current, "width", Number.NaN, 0, 8)).toBeNull();
    expect(resizedLabelPixels(current, "width", Number.POSITIVE_INFINITY, 0, 8)).toBeNull();
    expect(resizedLabelPixels(current, "height", 0, 2000, 11.81)).toBeNull();
    expect(resizedLabelPixels(current, "both", 40, 12, 0)).toBeNull();
  });
});

describe("undo restores resolution with the label", () => {
  const props = (dpmm: number): LabelProps => ({
    printDirection: "left",
    dpmm,
    size: { width: 240, height: 96 },
  });

  it("keeps dpmm on undo and redo", async () => {
    const undo = new UndoRedo();
    let current: LabelProps | undefined;
    undo.onLabelUpdate = async (tpl) => {
      current = tpl.label;
    };
    const canvas = {
      getActiveObject: () => null,
      toJSON: () => ({ version: "7.0.0", objects: [] }),
    } as unknown as fabric.Canvas;

    undo.push(canvas, props(8));
    undo.push(canvas, props(11.81));
    await undo.undo();
    expect(current?.dpmm).toBe(8);
    await undo.redo();
    expect(current?.dpmm).toBe(11.81);
  });
});
