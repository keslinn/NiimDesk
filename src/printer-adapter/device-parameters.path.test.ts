import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ResolutionClass,
  getPrinterMetaById,
  type PaperInfo,
  type PrinterInfo,
  type PrinterModelMeta,
} from "@mmote/niimbluelib";
import type { LabelProps } from "$/types";
import {
  planPaperSize,
  resolvePrinthead,
  resolveResolution,
} from "$/utils/paper_size";
import {
  checkBlankMargins,
  headNotes,
  resolutionNotes,
  headWindow,
  outputPlan,
  readOutputDevice,
  resolutionStatus,
} from "$/utils/print_resolution";
import { buildDeviceInfoView, modelText } from "$/utils/device_info";
import { labelHeadWarnings } from "$/utils/printhead_warnings";

const label = (overrides: Partial<LabelProps> = {}): LabelProps => ({
  dpmm: 8,
  size: { width: 400, height: 240 },
  printDirection: "top",
  reverseFeed: false,
  ...overrides,
});

describe("actual device-parameter consumption paths", () => {
  it("keeps the output-device key order and content while using the adapter result", () => {
    const info = {
      modelId: 7424,
      resolutionClass: ResolutionClass.DPI203,
      printheadWidth: 576,
      capabilities: { printheadDpi: 300, printheadWidth: 384, printheadPosition: 2 },
    } as PrinterInfo;
    const model = { model: "B1", dpi: 300, printDirection: "top" } as PrinterModelMeta;
    const device = readOutputDevice(true, false, 7, info, model);
    const expected = {
      connected: true,
      stale: false,
      session: 7,
      model: 7424,
      position: 2,
      dpmm: 8,
      resolution: {
        ok: true,
        resolution: { kind: "valid", dpmm: 8, dpi: 203, source: "device" },
        conflictDetails: [
          {
            code: "resolution",
            chosen: { source: "device", dpi: 203 },
            other: { source: "capabilities", dpi: 300 },
          },
          {
            code: "resolution",
            chosen: { source: "device", dpi: 203 },
            other: { source: "model", dpi: 300 },
          },
        ],
      },
      head: { pixels: 576, source: "device" },
      invalidHead: false,
      conflicts: [
        {
          code: "printhead",
          chosen: { source: "device", pixels: 576 },
          other: { source: "capabilities", pixels: 384 },
        },
        {
          code: "printhead",
          chosen: { source: "device", pixels: 576 },
          other: { source: "model", pixels: 384 },
        },
        {
          code: "resolution",
          chosen: { source: "device", dpi: 203 },
          other: { source: "capabilities", dpi: 300 },
        },
        {
          code: "resolution",
          chosen: { source: "device", dpi: 203 },
          other: { source: "model", dpi: 300 },
        },
      ],
    };
    expect(device.key).toBe(JSON.stringify(expected));
    expect(Object.keys(device)).toEqual([
      ...Object.keys(expected),
      "key",
      "referenceWidth",
      "direction",
      "printheadPosition",
    ]);
    expect(device.direction).toEqual({
      known: true,
      value: "top",
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(device.printheadPosition).toEqual({
      known: true,
      value: { alignment: 2 },
      source: "capabilities",
      confirmed: true,
      stale: false,
    });
    expect(device.referenceWidth).toBe(384);
    expect(headNotes("en", device).join(" ")).toContain("Printhead width conflict");
    expect(resolutionNotes("en", device).join(" ")).not.toContain("Printhead");
    expect(resolutionNotes("en", device).join(" ")).toContain("Resolution conflict");
    const documentLabel = label();
    expect(outputPlan(documentLabel, device).key).toBe(JSON.stringify([
      device.key,
      documentLabel.printDpmm,
      documentLabel.dpmm,
      documentLabel.size,
      documentLabel.printDirection,
      documentLabel.reverseFeed,
      documentLabel.offset,
    ]));

    const stale = readOutputDevice(true, true, 7, info, model);
    expect(stale.key).toBe(JSON.stringify({
      connected: true,
      stale: true,
      session: 7,
      model: undefined,
      position: undefined,
      dpmm: undefined,
      resolution: { ok: false, failure: { code: "unknown-resolution" } },
      head: undefined,
      invalidHead: false,
      conflicts: [],
    }));
    expect(stale.direction).toMatchObject({ known: false, reason: "refresh-failed", stale: true });
    expect(outputPlan(label(), stale).blocked).toBe(true);
    expect(resolutionStatus("en", label({ dpmm: 11.81, printDpmm: 8 }), stale)).toBe("203 DPI");

    // A new session revision invalidates the previous output-device key and
    // starts without any value carried over from the old session.
    const nextSession = readOutputDevice(true, false, 8, undefined, undefined);
    expect(nextSession.key).not.toBe(device.key);
    expect(nextSession.session).toBe(8);
    expect(nextSession.model).toBeUndefined();
    expect(nextSession.position).toBeUndefined();
    expect(nextSession.head).toBeUndefined();
    expect(nextSession.direction).toMatchObject({ known: false, reason: "unread", stale: false });
    expect(nextSession.resolution).toEqual({
      ok: false,
      failure: { code: "unknown-resolution" },
    });
  });

  it("uses the 7424 historical 296-dot model limit without claiming an A1 report and blocks wider ink", () => {
    const meta = getPrinterMetaById(7424)!;
    const info = { modelId: 7424 } as PrinterInfo;
    const device = readOutputDevice(true, false, 9, info, meta);
    expect(device.model).toBe(7424);
    expect(device.head).toEqual({ pixels: 296, source: "model" });
    expect(device.invalidHead).toBe(false);
    expect(device.conflicts).toEqual([]);
    expect(device.direction).toEqual({
      known: true,
      value: "left",
      source: "model",
      confirmed: false,
      stale: false,
    });

    // 50 x 30 mm at 300 dpi needs 591 dots across the head; the historical
    // 296-dot limit keeps the print window narrower and rejects outside ink.
    const paper = label({
      dpmm: 11.81,
      printDpmm: 11.81,
      size: { width: 400, height: 240 },
    });
    const plan = outputPlan(paper, device);
    expect(plan.head).toBe(296);
    expect(plan.window).toMatchObject({
      excess: 104,
      limit: 296,
      width: 296,
      height: 240,
      x: 52,
      y: 0,
    });
    expect(plan.blocked).toBe(false);
    expect(headWindow(paper, 400, 240, 576)).toMatchObject({
      excess: 0,
      limit: 576,
      width: 400,
      height: 240,
      x: 0,
      y: 0,
    });

    const image = {
      width: 400,
      height: 240,
      data: new Uint8ClampedArray(400 * 240 * 4).fill(255),
    };
    const outside = (10 * 400 + 10) * 4;
    image.data[outside] = 0;
    expect(checkBlankMargins(image, headWindow(paper, 400, 240, 576))).toBe(true);
    expect(checkBlankMargins(image, plan.window!)).toBe(false);

    // A real capability or device reading still overrides the model fallback.
    const capabilities = readOutputDevice(
      true,
      false,
      9,
      { modelId: 7424, capabilities: { printheadWidth: 384 } } as PrinterInfo,
      meta,
    );
    expect(capabilities.head).toEqual({ pixels: 384, source: "capabilities" });
    const reported = readOutputDevice(
      true,
      false,
      9,
      { modelId: 7424, printheadWidth: 576 } as PrinterInfo,
      meta,
    );
    expect(reported.head).toEqual({ pixels: 576, source: "device" });

    const disconnected = readOutputDevice(false, false, 9, info, meta);
    expect(disconnected.head).toBeUndefined();
    expect(disconnected.model).toBeUndefined();
    expect(disconnected.direction).toMatchObject({ known: false, reason: "unread", stale: false });
    expect(disconnected.position).toBeUndefined();
    expect(disconnected.resolution).toEqual({
      ok: false,
      failure: { code: "unknown-resolution" },
    });
  });

  it("keeps paper-size fallback, live-unsupported blocking, position and conflicts through paper_size", () => {
    const meta = getPrinterMetaById(7424)!;
    const paper: PaperInfo = {
      valid: true,
      paperWidth: 50,
      paperHeight: 30,
    };
    const planned = planPaperSize(paper, undefined, meta, "top");
    expect(planned.ok).toBe(true);
    if (planned.ok) {
      expect(planned.plan).toMatchObject({
        width: 591,
        height: 354,
        dpmm: 11.81,
        dpi: 300,
        resolutionSource: "model",
        headSource: "model",
        headPixels: 296,
        crossPixels: 296,
        limited: true,
        limitedFrom: 591,
        aligned: false,
      });
    }

    const unsupported = planPaperSize(
      paper,
      { capabilities: { printheadDpi: 400 } } as PrinterInfo,
      meta,
      "top",
    );
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) {
      expect(unsupported.failure.code).toBe("live-unsupported-resolution");
      expect(unsupported.reason).toContain("400 dpi");
      expect(unsupported.reason).toContain("300 dpi");
    }

    const info = {
      resolutionClass: ResolutionClass.DPI203,
      printheadWidth: 384,
      capabilities: { printheadDpi: 300, printheadWidth: 203, printheadPosition: 2 },
    } as PrinterInfo;
    const model = { model: "C1", dpi: 300 } as PrinterModelMeta;
    const resolution = resolveResolution(info, model);
    expect(resolution).toMatchObject({
      ok: true,
      resolution: { kind: "valid", dpmm: 8, dpi: 203, source: "device" },
    });
    const printhead = resolvePrinthead(info, model);
    expect(printhead.head).toEqual({ pixels: 384, source: "device" });
    expect(printhead.conflictDetails).toHaveLength(2);
    expect(printhead.conflicts.join(" ")).toContain("Printhead width conflict");
    const device = readOutputDevice(true, false, 1, info, model);
    expect(device.position).toBe(2);
    expect(device.printheadPosition).toMatchObject({
      known: true,
      value: { alignment: 2 },
      source: "capabilities",
      confirmed: true,
    });
  });

  it("keeps reported id and model-table name distinct in device info text", () => {
    const meta = getPrinterMetaById(7424)!;
    expect(modelText(meta, { modelId: 7424 } as PrinterInfo)).toBe("A1");
    expect(modelText({ model: "B1" } as PrinterModelMeta, { modelId: 7424 } as PrinterInfo)).toBe("B1");
    expect(modelText(undefined, { modelId: 7424 } as PrinterInfo)).toBe("Model 7424");
    expect(modelText(undefined, { modelId: 65535 } as PrinterInfo)).toBe("Model 65535");
    expect(modelText(undefined, undefined)).toBeNull();
    expect(modelText(undefined, { modelId: Number.NaN } as PrinterInfo)).toBeNull();
    expect(buildDeviceInfoView(meta, { modelId: 7424 } as PrinterInfo, undefined).model).toBe("A1");
    expect(buildDeviceInfoView(undefined, { modelId: 7424 } as PrinterInfo, undefined).model)
      .toBe("Model 7424");
  });

  it("wires the model direction suggestion through outputDevice without changing the label", () => {
    const propsSource = readFileSync(
      new URL("../components/PropsPanel.svelte", import.meta.url),
      "utf8",
    );
    expect(propsSource).not.toMatch(
      /import\s*\{[^}]*\bprinterMeta\b[^}]*\}\s*from\s*"\$\/printer"/,
    );
    expect(propsSource).toContain("$outputDevice.direction.known");
    expect(propsSource).toContain('$outputDevice.direction.source === "model"');
    expect(propsSource).toContain("? $outputDevice.direction.value : undefined");

    const meta = getPrinterMetaById(4096)!; // B1 recommends top.
    const device = readOutputDevice(true, false, 1, { modelId: 4096 } as PrinterInfo, meta);
    const current = label({ dpmm: 8, size: { width: 96, height: 96 }, printDirection: "left" });
    const recommended = device.direction.known && device.direction.source === "model"
      ? device.direction.value
      : undefined;
    const warnings = labelHeadWarnings({
      direction: current.printDirection,
      size: current.size,
      head: device.head,
      recommendedDirection: recommended,
    });
    expect(warnings.join(" ")).toContain("recommends Top direction; this label is Left");
    // The suggestion is advisory only and leaves the document direction intact.
    expect(current.printDirection).toBe("left");
  });

  it("uses the adapter head parsing for the real send-time task width override", () => {
    const printerSource = readFileSync(new URL("../printer.ts", import.meta.url), "utf8");
    expect(printerSource).toContain(
      "resolveDevicePrinthead(printingClient.getPrinterInfo(), printingClient.getModelMetadata())",
    );
    expect(printerSource).not.toMatch(
      /import\s*\{[^}]*\bresolvePrinthead\b[^}]*\}\s*from\s*"\$\/utils\/paper_size"/,
    );
  });
});
