import { describe, expect, it } from "vitest";
import { ResolutionClass, type PrinterInfo, type PrinterModelMeta } from "@mmote/niimbluelib";
import { LabelPropsSchema, type LabelProps } from "$/types";
import { rotateFlipLabelProps } from "./label_geometry";
import { checkBlankMargins, headNotes, headWindow, outputPlan, readOutputDevice,
  resolutionStatus, targetPaper } from "./print_resolution";

const label: LabelProps = { dpmm: 8, size: { width: 400, height: 240 }, printDirection: "top" };
const m2 = { resolutionClass: ResolutionClass.DPI300, printheadWidth: 576,
  capabilities: { printheadDpi: 300, printheadWidth: 576, printheadPosition: 2 } } as PrinterInfo;
const meta = { dpi: 300, model: "B1_PRO" } as PrinterModelMeta;

describe("physical print grid", () => {
  it("keeps legacy geometry and explicit output mode across schema round trips and ten switches", () => {
    const original = { ...label, shape: "circle", tailLength: 40, split: "vertical",
      offset: { x: 8, y: -16, offsetType: "inner" } };
    const paper = LabelPropsSchema.parse(original);
    expect(paper.printDpmm).toBeUndefined();
    for (let i = 0; i < 10; i++) {
      const copy = LabelPropsSchema.parse(JSON.parse(JSON.stringify({ ...paper, printDpmm: 11.81 })));
      expect(copy.printDpmm).toBe(11.81);
      expect(targetPaper(copy, 11.81)).toMatchObject({ size: { width: 591, height: 354 },
        tailLength: 59, offset: { x: 12, y: -24 }, split: "vertical", shape: "circle" });
      expect(targetPaper(copy, 8)).toMatchObject(original);
    }
    expect(paper).toMatchObject(original);
    expect(targetPaper({ ...label, size: { width: 591, height: 354 }, dpmm: 11.81 }, 8).size).toEqual(label.size);
    expect(LabelPropsSchema.safeParse({ ...label, printDpmm: -1 }).success).toBe(false);
  });

  it("resolves two sources separately and forgets stale values", () => {
    const device = readOutputDevice(true, false, 4, m2, meta);
    expect(device.head).toEqual({ pixels: 576, source: "device" });
    expect(headNotes("zh_cn", device)).toEqual([]);
    const conflict = readOutputDevice(true, false, 4, { ...m2, printheadWidth: 567 }, meta);
    expect(headNotes("zh_cn", conflict).join(" ")).toMatch(/567.*576/);
    expect(outputPlan(label, conflict)).toMatchObject({ warn: true, head: 567, window: { limit: 560 } });
    expect(resolutionStatus("zh_cn", label, device)).toBe("自动 · 300 DPI");
    const forgotten = readOutputDevice(true, true, 4, m2, meta);
    expect(forgotten.dpmm).toBeUndefined();
    expect(forgotten.head).toBeUndefined();
    expect(outputPlan(label, forgotten).blocked).toBe(true);
    expect(outputPlan({ ...label, printDpmm: 8 }, forgotten).blocked).toBe(false);
    const disconnected = readOutputDevice(false, false, 5, m2, meta);
    expect(outputPlan(label, disconnected)).toMatchObject({ blocked: false, dpmm: 8 });
    expect(resolutionStatus("en", label, disconnected)).toBe("Auto · Not connected");
    const invalid = readOutputDevice(true, false, 6, { resolutionClass: 99, printheadWidth: -3 } as unknown as PrinterInfo, meta);
    expect(invalid.dpmm).toBeUndefined();
    expect(invalid.invalidHead).toBe(true);
    expect(outputPlan(label, invalid).unknown).toBe(true);
  });

  it("centers a 576-dot window on 50 mm without changing the document, even after rotation or a device change", () => {
    const device = readOutputDevice(true, false, 1, m2, meta);
    const initial = outputPlan(label, device);
    expect(initial).toMatchObject({ blocked: false, dpmm: 11.81,
      window: { excess: 15, encoded: 592, width: 576, height: 354, x: 7, y: 0 } });
    expect(outputPlan(rotateFlipLabelProps(label, "cw"), device))
      .toMatchObject({ blocked: false, window: { horizontal: false, x: 0, y: 7, width: 354, height: 576 } });
    expect(outputPlan({ ...label, offset: { x: 8, y: 0, offsetType: "outer" } }, device))
      .toMatchObject({ blocked: false, window: { excess: 27, x: 13 } });
    const next = outputPlan(label, readOutputDevice(true, false, 2, { ...m2, printheadWidth: 560 }));
    expect(next.key).not.toBe(initial.key);
    expect(next.window).toMatchObject({ width: 560, x: 15 });
    expect(label.size).toEqual({ width: 400, height: 240 });
  });

  it("leaves fitting and unknown widths alone and blocks an unusable printhead", () => {
    for (const head of [undefined, 592, 600]) {
      expect(headWindow(label, 591, 354, head)).toMatchObject({ x: 0, width: 591, excess: 0, encoded: 592 });
    }
    expect(outputPlan(label, readOutputDevice(true, false, 3, { ...m2, printheadWidth: 7 })).blocked).toBe(true);
    expect(headWindow(label, 590, 354, 576)).toMatchObject({ x: 7, width: 576, excess: 14 });
  });

  it.each([["top", false, 3, 0], ["top", true, 4, 0], ["left", false, 0, 4], ["left", true, 0, 3]] as const)(
    "checks both centered boundaries and eight-dot padding for %s reverse=%s", (printDirection, reverseFeed, x, y) => {
      const crop = headWindow({ ...label, printDirection, reverseFeed }, 15, 15, 15);
      expect(crop).toMatchObject({ x, y, limit: 8, encoded: 16 });
      const image = { data: new Uint8ClampedArray(15 * 15 * 4).fill(255), width: 15, height: 15 };
      image.data[(y * 15 + x) * 4] = 0;
      expect(checkBlankMargins(image, crop)).toBe(true);
      const step = crop.horizontal ? 1 : 15;
      const first = y * 15 + x;
      image.data[(first + 7 * step) * 4] = 0;
      expect(checkBlankMargins(image, crop)).toBe(true);
      for (const outside of [first - step, first + 8 * step]) {
        image.data[outside * 4 + 1] = 254;
        expect(checkBlankMargins(image, crop)).toBe(false);
        image.data[outside * 4 + 1] = 255;
      }
    });
});
