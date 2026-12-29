// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { Group, Rect } from "fabric";
import Barcode from "$/fabric-object/barcode";
import type { CustomCanvas } from "$/fabric-object/custom_canvas";
import { barcodeContribution } from "$/utils/barcode_edge";

it.each(["coverage", "without barcode"])("restores nested scene state when rendering %s fails", failure => {
  const code = new Barcode();
  const neighbor = new Rect();
  const inner = new Group([code], { backgroundColor: "#fff" });
  const outer = new Group([inner, neighbor], { backgroundColor: "#444" });
  const surface = { getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }) }) };
  const scene = {
    forEachObject: (visit: (object: Group) => void) => visit(outer),
    toCanvasElement: vi.fn(() => { throw new Error("without barcode"); }),
    toPaintCanvasElement: () => {
      if (failure === "coverage") throw new Error(failure);
      return surface;
    },
  };
  const paper = {data: new Uint8ClampedArray([0, 0, 0, 255])} as ImageData;
  const probe = barcodeContribution(scene as unknown as CustomCanvas, code,
    { left: 0, top: 0, width: 1, height: 1 }, image => image, paper);
  expect(() => probe(0)).toThrow(failure);
  expect(code.visible && neighbor.visible).toBe(true);
  expect([inner.backgroundColor, outer.backgroundColor]).toEqual(["#fff", "#444"]);
});
