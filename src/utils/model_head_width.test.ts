import { describe, expect, it } from "vitest";
import { getPrinterMetaById, modelsLibrary, type PrinterModelMeta } from "@mmote/niimbluelib";
import { modelHeadWidth, modelHeadWidths } from "./model_head_width";
import { printheadCandidates, resolvePrinthead } from "./paper_size";

const meta = (model: string, dpi = 203, id: [number, ...number[]] = [65535]): PrinterModelMeta =>
  ({ model, dpi, id } as PrinterModelMeta);

describe("niimbluelib 0.50.1 model head width recovery", () => {
  it("keeps every 0.49.1 model width and the old 7424 ID fallback", () => {
    expect(modelsLibrary).toHaveLength(78);
    const missing = modelsLibrary
      .filter(entry => modelHeadWidth(entry) === undefined)
      .map(entry => entry.model);
    expect(missing).toEqual([]);
    expect(modelHeadWidth(meta("B1"))).toBe(384);
    expect(modelHeadWidth(meta("A1_PRO"))).toBe(296);
    expect(modelHeadWidth(meta("C1"))).toBe(178);
    expect(modelHeadWidth(meta("D110_M"))).toBe(96);
    expect(modelHeadWidth(meta("B4_PRO"))).toBe(1229);

    // 0.50.1 lists the new A1 first for the shared ID 7424; 0.49.1 resolved
    // that ID to A1_PRO (296). Keep the old ID's conservative width rather
    // than claiming to know the new model's actual printhead.
    const byId = getPrinterMetaById(7424);
    expect(byId?.model).toBe("A1");
    expect(modelHeadWidth(byId)).toBe(296);
    // Without the shared ID, the new model has no guessed width.
    expect(modelHeadWidth(meta("A1", 300))).toBeUndefined();
  });

  it.each([
    ["M2_H", 567, 576, 576], ["B1_PRO", 567, 576, 567], ["B2_PRO", 567, 576, 567],
    ["B21_PRO", 591, 576, 576], ["D11_H", 142, 144, 142], ["B203", 400, 384, 384],
    ["D11_PRO", 142, 142, 142], ["T8", 567, 567, 567], ["EP2M_H", 567, 567, 567],
    ["TP2M_H", 591, 591, 591],
  ] as const)("keeps the %s historical, reference and fallback widths distinct", (model, legacy, reference, fallback) => {
    expect(modelHeadWidths({ model })).toEqual({ legacy, reference, fallback });
    expect(modelHeadWidth({ model })).toBe(reference);
  });

  it("does not read inherited properties or unknown models as widths", () => {
    expect(modelHeadWidth(undefined)).toBeUndefined();
    expect(getPrinterMetaById(65535)).toBeUndefined();
    expect(modelHeadWidth(getPrinterMetaById(65535))).toBeUndefined();
    expect(modelHeadWidth(meta("UNKNOWN"))).toBeUndefined();
    expect(modelHeadWidth(meta("toString"))).toBeUndefined();
    expect(modelHeadWidth(meta("__proto__"))).toBeUndefined();
  });

  it("keeps device -> capabilities -> model priority and records conflicts", () => {
    const info = { printheadWidth: 576, capabilities: { printheadWidth: 384 } };
    expect(printheadCandidates(info as never, meta("B1"))).toEqual([
      { pixels: 576, source: "device" },
      { pixels: 384, source: "capabilities" },
      { pixels: 384, source: "model" },
    ]);
    const resolved = resolvePrinthead(info as never, meta("B1"));
    expect(resolved.head).toEqual({ pixels: 576, source: "device" });
    expect(resolved.conflicts).toHaveLength(2);

    expect(resolvePrinthead(undefined, meta("B1")).head).toEqual({ pixels: 384, source: "model" });
    expect(resolvePrinthead(undefined, meta("UNKNOWN")).head).toBeUndefined();
  });

  it("keeps the 7424 fallback below device and capabilities values", () => {
    const byId = getPrinterMetaById(7424);
    expect(printheadCandidates(undefined, byId)).toEqual([{ pixels: 296, source: "model" }]);
    expect(printheadCandidates({ capabilities: { printheadWidth: 384 } } as never, byId)).toEqual([
      { pixels: 384, source: "capabilities" },
      { pixels: 296, source: "model" },
    ]);
    expect(printheadCandidates({ printheadWidth: 576, capabilities: { printheadWidth: 384 } } as never, byId)).toEqual([
      { pixels: 576, source: "device" },
      { pixels: 384, source: "capabilities" },
      { pixels: 296, source: "model" },
    ]);
    expect(resolvePrinthead({ capabilities: { printheadWidth: 384 } } as never, byId).head)
      .toEqual({ pixels: 384, source: "capabilities" });
    expect(resolvePrinthead({ printheadWidth: 576, capabilities: { printheadWidth: 384 } } as never, byId).head)
      .toEqual({ pixels: 576, source: "device" });
  });
});
