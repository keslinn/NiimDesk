import { describe, expect, it } from "vitest";
import { getPrinterMetaById } from "@mmote/niimbluelib";
import { parseDeviceParameters, resolveDevicePrinthead } from "$/printer-adapter/device-parameters";
import { checkBlankMargins, headNotes, outputPlan, readOutputDevice } from "./print_resolution";
import { planPaperSize } from "./paper_size";
import type { PrinterSnapshot } from "$/printer-adapter/snapshots";

const b203 = getPrinterMetaById(2816)!;
const m2 = getPrinterMetaById(4608)!;
const sheet = { dpmm: 8, size: { width: 400, height: 240 }, printDirection: "top" as const };
const observed = (width?: number, cap?: number) =>
  ({ modelId: 2816, resolutionClass: 2, printheadWidth: width, capabilities: { printheadWidth: cap } }) as PrinterSnapshot;

describe("B203 protected output with a missing width", () => {
  it("identifies a B203 by id or metadata, without treating the limit as measured", () => {
    for (const bad of [undefined, 0, -1, NaN, Infinity, 384.25, 2 ** 53]) {
      for (const model of [b203, undefined]) {
        const r = resolveDevicePrinthead(observed(bad, bad), model);
        expect(r.head).toEqual({ pixels: 384, source: "model" });
        expect(r.value).toMatchObject({ known: true, confirmed: false, source: "model", value: { dots: 384 } });
        expect(r.conflictDetails).toContainEqual({ code: "b203-fallback", pixels: 384 });
      }
    }
    expect(resolveDevicePrinthead(undefined, b203).head?.pixels).toBe(384);
    expect(resolveDevicePrinthead(undefined, m2).head).toEqual({ pixels: 576, source: "model" });
    expect(resolveDevicePrinthead({ modelId: 4608, printheadWidth: 576 }, m2).head?.pixels).toBe(576);
    expect(resolveDevicePrinthead({ modelId: 65535 }).head).toBeUndefined();
    expect(resolveDevicePrinthead({ modelId: 7424 }, getPrinterMetaById(7424)).head?.pixels).toBe(296);
  });

  it("replaces the warning on a real device or capability reading, with the device first", () => {
    const fallback = readOutputDevice(true, false, 1, observed(), b203);
    expect(headNotes("zh_cn", fallback).join(" ")).toMatch(/B203.*384/);
    expect(headNotes("en", fallback).join(" ")).toMatch(/B203.*384/);
    for (const [direct, cap, pixels, source] of [
      [320, 448, 320, "device"], [416, 360, 416, "device"], [384, undefined, 384, "device"],
      [undefined, 352, 352, "capabilities"], [0, 416, 416, "capabilities"],
    ] as const) {
      const real = readOutputDevice(true, false, 1, observed(direct, cap), b203);
      expect(real.head).toEqual({ pixels, source });
      expect(real.conflicts.some(c => c.code === "b203-fallback")).toBe(false);
      expect(real.key).not.toBe(fallback.key);
    }
    for (const [connected, stale] of [[false, false], [true, true]]) {
      const result = parseDeviceParameters({ connected, stale, sessionRevision: 2, info: observed(), model: b203 });
      expect(result.head).toBeUndefined();
      expect(result.conflictDetails).toEqual([]);
    }
  });

  it("protects both 1 mm edges on 50 mm stock, all directions, preserving the paper", () => {
    const device = readOutputDevice(true, false, 1, observed(), b203);
    for (const direction of ["top", "left"] as const) for (const reverseFeed of [false, true]) {
      const top = direction === "top";
      const size = top ? sheet.size : { width: 240, height: 400 };
      const label = { ...sheet, size, printDirection: direction, reverseFeed };
      const plan = outputPlan(label, device);
      expect(plan).toMatchObject({ head: 384, warn: true, blocked: false, window: { excess: 16, x: top ? 8 : 0, y: top ? 0 : 8 } });
      const data = new Uint8ClampedArray(400 * 240 * 4).fill(255);
      const image = { ...size, data };
      expect(checkBlankMargins(image, plan.window!)).toBe(true);
      for (const dot of [0, 4, 7, 8, 391, 392, 399]) {
        const i = dot * (top ? 1 : size.width) * 4;
        data.fill(0, i, i + 3);
        expect(checkBlankMargins(image, plan.window!)).toBe(dot >= 8 && dot <= 391);
        data.fill(255, i, i + 3);
      }
    }
    const proposal = planPaperSize({ valid: true, paperWidth: 50, paperHeight: 30 }, observed(), b203, "top", 8);
    expect(proposal).toMatchObject({ ok: true, plan: { width: 400, height: 240, headPixels: 384 } });
    expect(sheet.size).toEqual({ width: 400, height: 240 });
  });

  it("keeps B203 edges protected after a failed whole refresh even with a manual print DPI", () => {
    // A failed model read marks the entire measurement snapshot stale. It
    // cannot restore a reported width, nor remove the model's safety limit.
    const stale = readOutputDevice(true, true, 1, observed(416, 440), b203);
    expect(stale.dpmm).toBeUndefined();
    expect(outputPlan(sheet, stale).blocked).toBe(true);
    const manual = { ...sheet, printDpmm: 8 };
    const plan = outputPlan(manual, stale);
    expect(plan).toMatchObject({ blocked: false, warn: true, head: 384, window: { x: 8, width: 384 } });
    const ink = new Uint8ClampedArray(400 * 240 * 4).fill(255);
    ink.fill(0, 16, 19);
    expect(checkBlankMargins({ ...sheet.size, data: ink }, plan.window!)).toBe(false);
    expect(headNotes("zh_cn", stale).join(" ")).toMatch(/B203.*384/);
    const disconnected = readOutputDevice(false, true, 2, observed(416), b203);
    expect(disconnected.head).toBeUndefined();
    expect(headNotes("zh_cn", disconnected)).toEqual([]);
    expect(readOutputDevice(true, true, 3, { modelId: 4608 } as PrinterSnapshot, m2).head).toBeUndefined();
    expect(outputPlan(manual, readOutputDevice(true, false, 1, observed(416), b203)).head).toBe(416);
  });
});

describe("reviewed printhead references and safe no-read limits", () => {
  it.each([
    [4608, "M2_H", 576, 576, 576],
    [4097, "B1_PRO", 576, 567, 560],
    [6912, "B2_PRO", 576, 567, 560],
    [785, "B21_PRO", 576, 576, 576],
    [528, "D11_H", 144, 142, 136],
    [2816, "B203", 384, 384, 384],
  ] as const)("%s %s uses a reference for live values and a separate fallback", (modelId, name, ref, fallback, limit) => {
    const meta = getPrinterMetaById(modelId)!;
    expect(meta.model).toBe(name);
    const read = (printheadWidth?: number, cap?: number) => readOutputDevice(true, false, 1,
      { modelId, printheadWidth, capabilities: { printheadWidth: cap } } as PrinterSnapshot, meta);
    for (const live of [read(ref, ref), read(undefined, ref), read(ref)]) {
      expect(live.conflicts).toEqual([]);
      expect(outputPlan(sheet, live)).toMatchObject({ head: ref, warn: false, blocked: false });
    }
    for (const missing of [read(), read(0, -1)]) {
      expect(missing.referenceWidth).toBe(ref);
      expect(missing.head).toEqual({ pixels: fallback, source: "model" });
      const plan = outputPlan(sheet, missing);
      expect(plan.window?.limit).toBe(limit);
      const window = plan.window!;
      const width = window.width + window.excess;
      const data = new Uint8ClampedArray(width * window.height * 4).fill(255);
      const image = { data, width, height: window.height };
      expect(window.width).toBe(limit);
      for (const x of [window.x - 1, window.x, window.x + limit - 1, window.x + limit]) {
        data.fill(0, 4 * x, 4 * x + 3);
        expect(checkBlankMargins(image, window)).toBe(x >= window.x && x < window.x + limit);
        data.fill(255, 4 * x, 4 * x + 3);
      }
    }
    const different = read(ref - 8, ref);
    expect(different.head).toEqual({ pixels: ref - 8, source: "device" });
    expect(different.conflicts).toHaveLength(2);
    expect(outputPlan(sheet, different).warn).toBe(true);
    expect(read(0, ref).invalidHead).toBe(true);
  });
});
