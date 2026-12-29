import { describe, expect, it } from "vitest";
import {
  ResolutionClass,
  type PaperInfo,
  type PrinterInfo,
  type PrinterModelMeta,
} from "@mmote/niimbluelib";
import { planPaperSize } from "$/utils/paper_size";

const paper = (width?: number, height?: number, valid = true): PaperInfo => ({
  valid,
  paperWidth: width,
  paperHeight: height,
});

const info = (options: {
  resolutionClass?: ResolutionClass;
  dpi?: number;
  head?: number;
  capsHead?: number;
}): PrinterInfo =>
  ({
    resolutionClass: options.resolutionClass,
    printheadWidth: options.head,
    capabilities:
      options.dpi !== undefined || options.capsHead !== undefined
        ? { printheadDpi: options.dpi, printheadWidth: options.capsHead }
        : undefined,
    settings: {},
  }) as PrinterInfo;

const meta = (dpi?: number, head?: number): PrinterModelMeta =>
  ({ dpi, model: head === 384 ? "B1" : head === 178 ? "C1" : "A1" }) as PrinterModelMeta;

const plan = (result: ReturnType<typeof planPaperSize>) => {
  if (!result.ok) throw new Error(result.reason);
  return result.plan;
};

describe("paper size planning", () => {
  it("maps 40x12 mm at 203 dpi for left to 96x320 px", () => {
    const result = planPaperSize(paper(40, 12), info({ resolutionClass: ResolutionClass.DPI203 }), undefined, "left");
    expect(plan(result)).toMatchObject({
      width: 96,
      height: 320,
      dpmm: 8,
      dpi: 203,
      crossAxis: "height",
      resolutionSource: "device",
      limited: false,
      aligned: false,
    });
  });

  it("maps 40x12 mm at 300 dpi for left to 142x472 px", () => {
    const result = planPaperSize(paper(40, 12), info({ resolutionClass: ResolutionClass.DPI300 }), undefined, "left");
    expect(plan(result)).toMatchObject({
      width: 142,
      height: 472,
      dpmm: 11.81,
      dpi: 300,
      crossAxis: "height",
      aligned: false,
    });
  });

  it("uses the canvas width as the cross-head axis for top and pads only the encoded width", () => {
    const result = planPaperSize(paper(50, 30), info({ resolutionClass: ResolutionClass.DPI300 }), undefined, "top");
    expect(plan(result)).toMatchObject({
      width: 591, crossPixels: 592,
      height: 354,
      crossAxis: "width",
      limited: false,
      aligned: true,
    });
  });

  it("limits the cross-head axis to the printhead width and reports the reason", () => {
    const top = planPaperSize(
      paper(50, 30),
      info({ resolutionClass: ResolutionClass.DPI300, head: 384 }),
      undefined,
      "top",
    );
    expect(plan(top)).toMatchObject({
      width: 591, crossPixels: 384,
      height: 354,
      crossAxis: "width",
      headPixels: 384,
      limited: true,
      limitedFrom: 591,
      headSource: "device",
    });

    const left = planPaperSize(
      paper(40, 40),
      info({ resolutionClass: ResolutionClass.DPI300, head: 384 }),
      undefined,
      "left",
    );
    expect(plan(left)).toMatchObject({
      width: 472,
      height: 472, crossPixels: 384,
      crossAxis: "height",
      limited: true,
      limitedFrom: 472,
    });
  });

  it("limits then aligns down, keeping the non-head axis unaligned", () => {
    const result = planPaperSize(
      paper(50, 50),
      info({ resolutionClass: ResolutionClass.DPI203, head: 380 }),
      undefined,
      "left",
    );
    expect(plan(result)).toMatchObject({
      width: 400,
      height: 400, crossPixels: 376,
      crossAxis: "height",
      headPixels: 380,
      limited: true,
      limitedFrom: 400,
      aligned: true,
    });
  });

  it("falls back from capabilities and the SDK model table", () => {
    const caps = planPaperSize(paper(40, 12), info({ dpi: 300 }), undefined, "left");
    expect(plan(caps)).toMatchObject({ width: 142, height: 472, dpmm: 11.81, dpi: 300, resolutionSource: "capabilities" });

    const model = planPaperSize(paper(40, 12), undefined, meta(203, 384), "left");
    expect(plan(model)).toMatchObject({ width: 96, height: 320, dpmm: 8, dpi: 203, resolutionSource: "model", headSource: "model" });
  });

  it("records conflicting sources and prefers device, then capabilities, then model", () => {
    const result = planPaperSize(
      paper(40, 12),
      info({ resolutionClass: ResolutionClass.DPI203, dpi: 300, head: 384, capsHead: 203 }),
      meta(300, 178),
      "left",
    );
    const p = plan(result);
    expect(p.dpmm).toBe(8);
    expect(p.resolutionSource).toBe("device");
    expect(p.headSource).toBe("device");
    expect(p.conflicts.length).toBe(4);
    expect(p.conflicts.join(" ")).toContain("Resolution conflict");
    expect(p.conflicts.join(" ")).toContain("Printhead width conflict");
  });

  it("rejects missing, invalid, non-finite and non-positive paper data", () => {
    expect(planPaperSize(undefined, info({ dpi: 203 }), undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(40, 12, false), info({ dpi: 203 }), undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(0, 12), info({ dpi: 203 }), undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(40, -1), info({ dpi: 203 }), undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(Number.NaN, 12), info({ dpi: 203 }), undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(40, Number.POSITIVE_INFINITY), info({ dpi: 203 }), undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(undefined, 12), info({ dpi: 203 }), undefined, "left").ok).toBe(false);
  });

  it("distinguishes missing real-time resolution from an explicit unsupported value", () => {
    const unsupportedWithModel = planPaperSize(paper(40, 12), info({ dpi: 400 }), meta(203), "left");
    expect(unsupportedWithModel.ok).toBe(false);
    if (!unsupportedWithModel.ok) {
      expect(unsupportedWithModel.reason).toContain("400 dpi");
      expect(unsupportedWithModel.reason).toContain("capabilities");
      expect(unsupportedWithModel.reason).toContain("203");
    }

    const invalidClass = planPaperSize(
      paper(40, 12),
      info({ resolutionClass: 99 as ResolutionClass }),
      meta(203),
      "left",
    );
    expect(invalidClass.ok).toBe(false);
    if (!invalidClass.ok) {
      expect(invalidClass.reason).toContain("resolution class 99");
      expect(invalidClass.reason).not.toContain("99 dpi");
      expect(invalidClass.reason).toContain("203 dpi");
    }

    // A valid live capabilities value wins, and the class number keeps its
    // protocol-unit wording in the conflict.
    const classConflict = planPaperSize(
      paper(40, 12),
      info({ resolutionClass: 99 as ResolutionClass, dpi: 300 }),
      meta(203),
      "left",
    );
    const classConflictPlan = plan(classConflict);
    expect(classConflictPlan.dpmm).toBe(11.81);
    expect(classConflictPlan.conflicts.join(" ")).toContain("resolution class 99");
    expect(classConflictPlan.conflicts.join(" ")).not.toContain("99 dpi");

    const unsupportedModel = planPaperSize(paper(40, 12), undefined, meta(400), "left");
    expect(unsupportedModel.ok).toBe(false);

    // A valid real-time source still wins, and the unsupported live value is
    // reported rather than silently dropped.
    const deviceWins = planPaperSize(
      paper(40, 12),
      info({ resolutionClass: ResolutionClass.DPI203, dpi: 400 }),
      meta(300),
      "left",
    );
    const devicePlan = plan(deviceWins);
    expect(devicePlan.dpmm).toBe(8);
    expect(devicePlan.conflicts.join(" ")).toContain("400");
    expect(devicePlan.conflicts.join(" ")).toContain("300");
  });

  it("keeps the 200 dpi capability alias and the model fallback only when live data is missing", () => {
    expect(plan(planPaperSize(paper(40, 12), info({ dpi: 200 }), undefined, "left")).dpmm).toBe(8);
    expect(plan(planPaperSize(paper(40, 12), undefined, meta(300), "left")).dpmm).toBe(11.81);
  });

  it("rejects unknown resolution but pads narrow rolls", () => {
    expect(planPaperSize(paper(40, 12), undefined, undefined, "left").ok).toBe(false);
    expect(planPaperSize(paper(40, 12), info({ dpi: 400 }), undefined, "left").ok).toBe(false);
    const result = planPaperSize(paper(10, 0.5), info({ dpi: 203 }), undefined, "left");
    expect(plan(result)).toMatchObject({ width: 4, height: 80, crossPixels: 80 });
  });

  it("rejects sizes beyond the canvas limit", () => {
    const result = planPaperSize(paper(3000, 100), info({ dpi: 203 }), undefined, "left");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("canvas limit");
  });
});

describe("structured paper size rendering data", () => {
  it("exposes a stable failure code for each rejected plan", () => {
    const noPaper = planPaperSize(undefined, info({ dpi: 203 }), undefined, "left");
    expect(noPaper.ok).toBe(false);
    if (!noPaper.ok) expect(noPaper.failure).toEqual({ code: "no-paper" });

    const invalid = planPaperSize(paper(40, 12, false), info({ dpi: 203 }), undefined, "left");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.failure).toEqual({ code: "invalid-paper" });

    const missing = planPaperSize(paper(0, 12), info({ dpi: 203 }), undefined, "left");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.failure).toEqual({ code: "missing-dimensions" });

    const unsupported = planPaperSize(paper(40, 12), info({ dpi: 400 }), meta(400), "left");
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) {
      expect(unsupported.failure.code).toBe("unsupported-resolution");
      if (unsupported.failure.code === "unsupported-resolution") {
        expect(unsupported.failure.details).toHaveLength(2);
      }
    }

    const narrow = planPaperSize(paper(0.5, 10), info({ dpi: 203 }), undefined, "left");
    expect(plan(narrow)).toMatchObject({ height: 4, crossPixels: 8 });

    const raster = planPaperSize(paper(3000, 100), info({ dpi: 203 }), undefined, "left");
    expect(raster.ok).toBe(false);
    if (!raster.ok) {
      expect(raster.failure).toMatchObject({ code: "raster" });
      if (raster.failure.code === "raster") {
        expect(raster.failure.problem.code).toBe("raster-dimension");
      }
    }
  });

  it("keeps structured conflict details alongside the legacy English strings", () => {
    const result = planPaperSize(
      paper(40, 12),
      info({ resolutionClass: ResolutionClass.DPI203, dpi: 300, head: 384, capsHead: 203 }),
      meta(300, 178),
      "left",
    );
    const planned = plan(result);
    expect(planned.conflictDetails).toHaveLength(4);
    expect(planned.conflictDetails).toHaveLength(planned.conflicts.length);
    expect(planned.conflictDetails[0]).toMatchObject({
      code: "resolution",
      chosen: { source: "device", dpi: 203 },
      other: { source: "capabilities", dpi: 300 },
    });
    expect(planned.conflictDetails[2]).toMatchObject({
      code: "printhead",
      chosen: { source: "device", pixels: 384 },
      other: { source: "capabilities", pixels: 203 },
    });
  });

  it("reports unsupported live resolutions as structured details for re-rendering", () => {
    const result = planPaperSize(
      paper(40, 12),
      info({ resolutionClass: 99 as ResolutionClass, dpi: 300 }),
      meta(203),
      "left",
    );
    const planned = plan(result);
    expect(planned.conflictDetails).toContainEqual({
      code: "unsupported-resolution",
      attempt: { kind: "unsupported", value: 99, source: "device" },
      chosen: { source: "capabilities", dpi: 300 },
    });
  });
});
