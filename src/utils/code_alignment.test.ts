// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { Group, Rect } from "fabric";
import { DEFAULT_LABEL_PROPS } from "$/defaults";
import QRCode from "$/fabric-object/qrcode";
import Barcode from "$/fabric-object/barcode";
import ArUcoMarker from "$/fabric-object/aruco";
import { alignObjectToBounds } from "./selection_utils";
import { changesCodeOutput } from "./code_alignment";
import { arUcoCodePoints, barcodeBarPoints, qrCodePoints } from "./code_footprint";

const area = { left: 0, top: 0, width: 200, height: 240 };
const output = { paper: DEFAULT_LABEL_PROPS, ratio: 1 };
const residue = 2 ** -47;
const frame = { left: -residue, top: 48, originX: "left", originY: "top", strokeWidth: 0 } as const;
const qr = () => new QRCode({ ...frame, text: "M00", width: 84, height: 84 });

describe("alignment at a printed code boundary", () => {
  it("restores the missing QR column without changing the module size", () => {
    const code = qr();
    const ink = () => qrCodePoints(code, code.encodingResult.symbol!.getModuleCount()).map(point => point.x);
    expect(ink()).toEqual([-1, 83, 83, -1]);
    expect(alignObjectToBounds(code, area, "left", output)).toBe(true);
    expect(ink()).toEqual([0, 84, 84, 0]);
    expect(alignObjectToBounds(code, area, "left", output)).toBe(false);
  });

  it("measures the selected output grid without modifying the design", () => {
    const code = qr();
    const original = code.toObject();
    const next = { left: 0, top: 48 };
    expect(changesCodeOutput(code, next, output)).toBe(true);
    expect(changesCodeOutput(code, next, {
      paper: { ...output.paper, dpmm: 11.81, size: { width: 591, height: 354 } }, ratio: 11.81 / 8,
    })).toBe(false);
    expect(code.toObject()).toEqual(original);
    expect(code.printSide).toBeUndefined();
  });

  it("uses group coordinates and ignores hidden codes", () => {
    const code = qr();
    const group = new Group([code], { ...frame });
    const original = group.toObject();
    const next = { left: 0, top: 48 };
    expect(changesCodeOutput(group, next, output)).toBe(true);
    expect(group.toObject()).toEqual(original);
    code.set("visible", false);
    expect(changesCodeOutput(group, next, output)).toBe(false);
    code.set("visible", true);
    expect(alignObjectToBounds(group, area, "left", output)).toBe(true);
    expect(alignObjectToBounds(group, area, "left", output)).toBe(false);
    expect(code.group).toBe(group);
  });

  it("uses the barcode's first module snap, including the reversed page tie", () => {
    const bars = new Barcode({ ...frame, encoding: "CODE128B", text: "A", printText: false, height: 48 });
    const first = () => barcodeBarPoints(bars)[0].x;
    const prior = first();
    expect(alignObjectToBounds(bars, area, "left", output)).toBe(true);
    expect(first()).toBe(prior + 1);
    expect(alignObjectToBounds(bars, area, "left", output)).toBe(false);
    bars.rotatePageSnap("left");
    bars.set("left", -residue);
    expect(alignObjectToBounds(bars, area, "left", output)).toBe(false);
    expect(bars.left).toBe(-residue);
  });

  it("checks the ArUco ink boundary, not just the object frame", () => {
    const marker = new ArUcoMarker({ ...frame, dictionary: "4x4", markerId: 5, width: 49, height: 49 });
    expect(arUcoCodePoints(marker)[0].x).toBeLessThan(0);
    expect(alignObjectToBounds(marker, area, "left", output)).toBe(true);
    expect(arUcoCodePoints(marker)[0].x).toBe(0);
    expect(alignObjectToBounds(marker, area, "left", output)).toBe(false);
    marker.set({ left: -residue, width: 51, height: 51 });
    expect(arUcoCodePoints(marker)[0].x).toBeGreaterThan(0);
    expect(alignObjectToBounds(marker, area, "left", output)).toBe(false);
  });

  it("leaves ordinary members of a group untouched", () => {
    const group = new Group([new Rect({ width: 84, height: 84, strokeWidth: 0 })], { ...frame });
    expect(alignObjectToBounds(group, area, "left", output)).toBe(false);
    expect(group.left).toBe(-residue);
  });
});
