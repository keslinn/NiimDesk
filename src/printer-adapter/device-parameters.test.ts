import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ResolutionClass,
  getPrinterMetaById,
  modelsLibrary,
  type PrinterInfo,
} from "@mmote/niimbluelib";
import { modelHeadWidth, modelHeadWidths } from "../utils/model_head_width";
import {
  parseDeviceModelIdentity,
  parseDeviceParameters,
  type DeviceParameterModel,
  type DeviceParameterSelection,
  type DeviceParameterSnapshot,
} from "./device-parameters";

const live = (
  info?: DeviceParameterSnapshot,
  model?: DeviceParameterModel,
): DeviceParameterSelection => ({
  connected: true,
  stale: false,
  sessionRevision: 1,
  info,
  model,
});

describe("adapter-owned device parameter parsing", () => {
  it("keeps its public surface free of SDK, UI, store, business and locale types", () => {
    const source = readFileSync(new URL("./device-parameters.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(match => match[1]).sort();
    expect(imports).toEqual(["../utils/model_head_width", "./device", "./print"]);
    expect(source).not.toMatch(/@mmote|svelte|\$\//);
    expect(source).not.toMatch(
      /\b(?:PrinterInfo|PrinterModelMeta|PrinterCapabilities|ResolutionClass)\b/,
    );
  });

  it("covers all 78 model entries and 80 device ids, keeping A1/7424 historical source model", () => {
    expect(modelsLibrary).toHaveLength(78);
    expect(new Set(modelsLibrary.map(meta => meta.model)).size).toBe(78);
    const uniqueIds = [...new Set(modelsLibrary.flatMap(meta => meta.id))];
    expect(uniqueIds).toHaveLength(80);

    for (const meta of modelsLibrary) {
      expect(modelHeadWidth(meta)).toBeTypeOf("number");
      const parsed = parseDeviceParameters(
        live(undefined, meta),
      );
      const dots = modelHeadWidths(meta)!.fallback;
      if (meta.model === "B203") expect(modelHeadWidths(meta)!.legacy).toBe(400);
      expect(parsed.head).toEqual({ pixels: dots, source: "model" });
      expect(parsed.values.printheadWidth).toEqual({
        known: true,
        value: { dots },
        source: "model",
        confirmed: false,
        stale: false,
      });
      expect(parsed.invalidHead).toBe(false);
    }

    for (const id of uniqueIds) {
      const meta = getPrinterMetaById(id)!;
      const parsed = parseDeviceParameters(
        live({ modelId: id }, meta),
      );
      expect(parsed.values.printheadWidth.known).toBe(true);
      expect(parsed.values.printheadWidth.source).toBe("model");
      expect(parsed.head).toEqual({ pixels: modelHeadWidths(meta)!.fallback, source: "model" });
      expect(parsed.values.model.source).toBe("model");
    }

    // 0.50.1 resolves 7424 to the new A1 entry, but the old A1_PRO limit
    // stays a model-table fallback and must not look like an A1 report.
    const a1 = getPrinterMetaById(7424)!;
    expect(a1.model).toBe("A1");
    const parsedA1 = parseDeviceParameters(
      live({ modelId: 7424 }, a1),
    );
    expect(parsedA1.reportedModelId).toEqual({
      known: true,
      value: 7424,
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(parsedA1.modelName).toEqual({
      known: true,
      value: "A1",
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(parsedA1.values.model).toEqual({
      known: true,
      value: { id: 7424, name: "A1" },
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(parsedA1.head).toEqual({ pixels: 296, source: "model" });
    expect(parsedA1.values.printheadWidth).toEqual({
      known: true,
      value: { dots: 296 },
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(parsedA1.invalidHead).toBe(false);

    // Without a shared id the new A1 entry has no guessed width.
    const a1Only = parseDeviceParameters(live(undefined, { model: "A1", dpi: 300 }));
    expect(a1Only.head).toBeUndefined();
    expect(a1Only.values.printheadWidth).toMatchObject({ known: false, reason: "unread" });

    // Shared ids keep model-name priority over id fallback.
    expect(parseDeviceParameters(live(
      { modelId: 2305 },
      { model: "HI_D110", id: [2305] },
    )).head).toEqual({ pixels: 120, source: "model" });
    expect(parseDeviceParameters(live(
      { modelId: 2305 },
      { model: "D110", id: [2305] },
    )).head).toEqual({ pixels: 96, source: "model" });
    expect(parseDeviceParameters(live(
      { modelId: 512 },
      { model: "HI_NB_D11", id: [512] },
    )).head).toEqual({ pixels: 120, source: "model" });
    expect(parseDeviceParameters(live(
      { modelId: 512 },
      { model: "D11", id: [512] },
    )).head).toEqual({ pixels: 96, source: "model" });

    const unknown = parseDeviceParameters(live({ modelId: 65535 }, undefined));
    expect(unknown.head).toBeUndefined();
    expect(unknown.values.printheadWidth).toMatchObject({ known: false, reason: "unread" });
  });

  it("keeps device > capabilities > model head priority, safe widths, invalidHead and conflicts", () => {
    const meta: DeviceParameterModel = { model: "B1", dpi: 203, id: [4096], printDirection: "top" };
    const parsed = parseDeviceParameters(live(
      {
        printheadWidth: 576,
        capabilities: { printheadWidth: 384, printheadDpi: 203, printheadPosition: 2 },
      },
      meta,
    ));
    expect(parsed.head).toEqual({ pixels: 576, source: "device" });
    expect(parsed.printheadCandidates).toEqual([
      { pixels: 576, source: "device" },
      { pixels: 384, source: "capabilities" },
      { pixels: 384, source: "model" },
    ]);
    expect(parsed.values.printheadWidth).toEqual({
      known: true,
      value: { dots: 576 },
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(parsed.conflictDetails).toEqual([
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
    ]);
    expect(parsed.conflicts).toEqual([
      {
        field: "printheadWidth",
        candidates: [
          { value: { dots: 576 }, source: "device", confirmed: true, stale: false },
          { value: { dots: 384 }, source: "capabilities", confirmed: true, stale: false },
        ],
        resolved: true,
      },
      {
        field: "printheadWidth",
        candidates: [
          { value: { dots: 576 }, source: "device", confirmed: true, stale: false },
          { value: { dots: 384 }, source: "model", confirmed: false, stale: false },
        ],
        resolved: true,
      },
    ]);

    const capsOnly = parseDeviceParameters(live(
      { capabilities: { printheadWidth: 384 } },
      meta,
    ));
    expect(capsOnly.head).toEqual({ pixels: 384, source: "capabilities" });
    expect(capsOnly.values.printheadWidth).toEqual({
      known: true,
      value: { dots: 384 },
      source: "capabilities",
      confirmed: true,
      stale: false,
    });

    for (const bad of [-3, 0, 7.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const invalid = parseDeviceParameters(live({ printheadWidth: bad }));
      expect(invalid.head).toBeUndefined();
      expect(invalid.invalidHead).toBe(true);
      expect(invalid.values.printheadWidth).toMatchObject({
        known: false,
        source: "device",
        reason: "invalid",
      });
    }

    // A positive 7-dot width is a real safe integer (below 8 is blocked by
    // output planning, not misreported as invalid here).
    const seven = parseDeviceParameters(live({ printheadWidth: 7 }));
    expect(seven.head).toEqual({ pixels: 7, source: "device" });
    expect(seven.invalidHead).toBe(false);

    const mixed = parseDeviceParameters(live({
      printheadWidth: -3,
      capabilities: { printheadWidth: 384 },
    }));
    expect(mixed.head).toEqual({ pixels: 384, source: "capabilities" });
    expect(mixed.invalidHead).toBe(true);
  });

  it("maps 200/203/300 dpi and blocks a static model fallback on explicit live unsupported values", () => {
    const device203 = parseDeviceParameters(live(
      { resolutionClass: ResolutionClass.DPI203 },
      { dpi: 300 },
    ));
    expect(device203.resolution).toEqual({
      ok: true,
      resolution: { kind: "valid", dpmm: 8, dpi: 203, source: "device" },
      conflictDetails: [{
        code: "resolution",
        chosen: { source: "device", dpi: 203 },
        other: { source: "model", dpi: 300 },
      }],
    });
    expect(device203.values.resolution).toEqual({
      known: true,
      value: { dpi: 203, dpmm: 8 },
      source: "device",
      confirmed: true,
      stale: false,
    });

    const device300 = parseDeviceParameters(live({ resolutionClass: ResolutionClass.DPI300 }));
    expect(device300.resolution).toMatchObject({
      ok: true,
      resolution: { kind: "valid", dpmm: 11.81, dpi: 300, source: "device" },
    });
    const alias200 = parseDeviceParameters(live({ capabilities: { printheadDpi: 200 } }));
    expect(alias200.resolution).toMatchObject({
      ok: true,
      resolution: { kind: "valid", dpmm: 8, dpi: 203, source: "capabilities" },
    });
    expect(alias200.values.resolution).toMatchObject({
      known: true,
      source: "capabilities",
      confirmed: true,
    });
    const caps300 = parseDeviceParameters(live({ capabilities: { printheadDpi: 300 } }));
    expect(caps300.resolution).toMatchObject({
      ok: true,
      resolution: { kind: "valid", dpmm: 11.81, dpi: 300, source: "capabilities" },
    });
    const model300 = parseDeviceParameters(live(undefined, { dpi: 300 }));
    expect(model300.resolution).toMatchObject({
      ok: true,
      resolution: { kind: "valid", dpmm: 11.81, dpi: 300, source: "model" },
    });
    expect(model300.values.resolution).toEqual({
      known: true,
      value: { dpi: 300, dpmm: 11.81 },
      source: "model",
      confirmed: false,
      stale: false,
    });

    // A live explicit unsupported value wins over the static model and blocks
    // the model fallback instead of silently selecting its 203 dpi.
    const liveUnsupported = parseDeviceParameters(live(
      { capabilities: { printheadDpi: 400 } },
      { dpi: 203 },
    ));
    expect(liveUnsupported.resolution).toEqual({
      ok: false,
      failure: {
        code: "live-unsupported-resolution",
        details: [{ kind: "unsupported", value: 400, source: "capabilities" }],
        modelledDpi: 203,
      },
    });
    expect(liveUnsupported.values.resolution).toMatchObject({
      known: false,
      source: "capabilities",
      reason: "invalid",
    });

    const classUnsupported = parseDeviceParameters(live(
      { resolutionClass: 99 },
      { dpi: 203 },
    ));
    expect(classUnsupported.resolution).toMatchObject({
      ok: false,
      failure: { code: "live-unsupported-resolution" },
    });
    expect(liveUnsupported.resolution).not.toEqual(classUnsupported.resolution);

    const modelUnsupported = parseDeviceParameters(live(undefined, { dpi: 400 }));
    expect(modelUnsupported.resolution).toEqual({
      ok: false,
      failure: {
        code: "unsupported-resolution",
        details: [{ kind: "unsupported", value: 400, source: "model" }],
        modelledDpi: undefined,
      },
    });
    expect(modelUnsupported.values.resolution).toMatchObject({
      known: false,
      source: "model",
      reason: "invalid",
    });

    // Unknown (nothing reported) and invalid (reported but unusable) stay distinct.
    const unknown = parseDeviceParameters(live());
    expect(unknown.resolution).toEqual({
      ok: false,
      failure: { code: "unknown-resolution" },
    });
    expect(unknown.values.resolution).toEqual({
      known: false,
      source: "fallback",
      reason: "unread",
      stale: false,
    });
    expect(liveUnsupported.values.resolution).not.toEqual(unknown.values.resolution);

    // Unsupported live value conflicts stay in the legacy conflict list.
    const mixed = parseDeviceParameters(live(
      { resolutionClass: 99, capabilities: { printheadDpi: 300 } },
      { dpi: 203 },
    ));
    expect(mixed.resolution.ok).toBe(true);
    if (mixed.resolution.ok) {
      expect(mixed.resolution.conflictDetails).toContainEqual({
        code: "unsupported-resolution",
        attempt: { kind: "unsupported", value: 99, source: "device" },
        chosen: { source: "capabilities", dpi: 300 },
      });
    }
    expect(mixed.conflictDetails).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "unsupported-resolution" })]),
    );
    expect(mixed.conflicts.length).toBeGreaterThan(0);
  });

  it("drops every value on disconnect, stale refresh and a new session without leaking old reads", () => {
    const meta = getPrinterMetaById(7424)!;
    const info: DeviceParameterSnapshot = {
      modelId: 7424,
      printheadWidth: 576,
      resolutionClass: ResolutionClass.DPI300,
      capabilities: { printheadDpi: 300, printheadWidth: 576, printheadPosition: 2 },
    };
    const active = parseDeviceParameters({
      connected: true,
      stale: false,
      sessionRevision: 4,
      info,
      model: meta,
    });
    expect(active.sessionValid).toBe(true);
    expect(active.head).toEqual({ pixels: 576, source: "device" });
    expect(active.modelId).toBe(7424);
    expect(active.position).toBe(2);

    const stale = parseDeviceParameters({
      connected: true,
      stale: true,
      sessionRevision: 4,
      info,
      model: meta,
    });
    expect(stale.sessionValid).toBe(false);
    expect(stale.modelId).toBeUndefined();
    expect(stale.position).toBeUndefined();
    expect(stale.head).toBeUndefined();
    expect(stale.invalidHead).toBe(false);
    expect(stale.conflictDetails).toEqual([]);
    expect(stale.conflicts).toEqual([]);
    expect(stale.resolution).toEqual({ ok: false, failure: { code: "unknown-resolution" } });
    for (const value of [
      stale.values.model,
      stale.values.printheadWidth,
      stale.values.printheadPosition,
      stale.values.resolution,
      stale.values.direction,
      stale.reportedModelId,
      stale.modelName,
    ]) {
      expect(value).toMatchObject({
        known: false,
        reason: "refresh-failed",
        stale: true,
      });
    }

    const disconnected = parseDeviceParameters({
      connected: false,
      stale: false,
      sessionRevision: 4,
      info,
      model: meta,
    });
    expect(disconnected.sessionValid).toBe(false);
    expect(disconnected.head).toBeUndefined();
    expect(disconnected.modelId).toBeUndefined();
    expect(disconnected.position).toBeUndefined();
    expect(disconnected.values.printheadWidth).toMatchObject({
      known: false,
      reason: "unread",
      stale: false,
    });
    expect(disconnected.values.direction).toMatchObject({
      known: false,
      reason: "unread",
      stale: false,
    });
    expect(disconnected.resolution).toEqual({
      ok: false,
      failure: { code: "unknown-resolution" },
    });

    // A superseded session starts with no values; nothing retained from 4.
    const nextSession = parseDeviceParameters({
      connected: true,
      stale: false,
      sessionRevision: 5,
    });
    expect(nextSession.sessionRevision).toBe(5);
    expect(nextSession.head).toBeUndefined();
    expect(nextSession.values.printheadWidth).toMatchObject({ known: false });
    expect(nextSession.values.direction).toMatchObject({ known: false });
    expect(nextSession.resolution).toEqual({
      ok: false,
      failure: { code: "unknown-resolution" },
    });
  });

  it("keeps reported id, model-table name, real capability position and direction source distinct", () => {
    const meta = getPrinterMetaById(7424)!;
    const parsed = parseDeviceParameters(live(
      { modelId: 7424, capabilities: { printheadPosition: 2 } },
      meta,
    ));
    expect(parsed.reportedModelId).toEqual({
      known: true,
      value: 7424,
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(parsed.modelName).toEqual({
      known: true,
      value: "A1",
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(parsed.values.model).toEqual({
      known: true,
      value: { id: 7424, name: "A1" },
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(parsed.position).toBe(2);
    expect(parsed.values.printheadPosition).toEqual({
      known: true,
      value: { alignment: 2 },
      source: "capabilities",
      confirmed: true,
      stale: false,
    });
    expect(parsed.values.direction).toEqual({
      known: true,
      value: "left",
      source: "model",
      confirmed: false,
      stale: false,
    });

    // A real zero alignment is data, not missing.
    const zero = parseDeviceParameters(live(
      { capabilities: { printheadPosition: 0 } },
      undefined,
    ));
    expect(zero.position).toBe(0);
    expect(zero.values.printheadPosition).toEqual({
      known: true,
      value: { alignment: 0 },
      source: "capabilities",
      confirmed: true,
      stale: false,
    });

    // Missing or top-level-only position is never fabricated or misattributed.
    const noPosition = parseDeviceParameters(live(
      { printheadPosition: 9 } as unknown as DeviceParameterSnapshot,
      { model: "B1", id: [4096], dpi: 203, printDirection: "top" },
    ));
    expect(noPosition.position).toBeUndefined();
    expect(noPosition.values.printheadPosition).toEqual({
      known: false,
      source: "capabilities",
      reason: "unread",
      stale: false,
    });
    expect(noPosition.values.direction).toEqual({
      known: true,
      value: "top",
      source: "model",
      confirmed: false,
      stale: false,
    });
    const badPosition = parseDeviceParameters(live(
      { capabilities: { printheadPosition: -1 } },
      undefined,
    ));
    expect(badPosition.values.printheadPosition).toMatchObject({
      known: false,
      source: "capabilities",
      reason: "invalid",
    });

    // Direction is a model suggestion only; unknown/invalid values stay unknown.
    const badDirection = parseDeviceParameters(live(
      undefined,
      { model: "B1", id: [4096], dpi: 203, printDirection: "right" },
    ));
    expect(badDirection.values.direction).toMatchObject({
      known: false,
      source: "model",
      reason: "invalid",
    });
    const missingDirection = parseDeviceParameters(live(undefined, { model: "B1" }));
    expect(missingDirection.values.direction).toMatchObject({
      known: false,
      source: "model",
      reason: "unread",
    });

    const reportedOnly = parseDeviceModelIdentity(
      { modelId: 42 } as PrinterInfo,
      undefined,
    );
    expect(reportedOnly.reportedModelId).toEqual({
      known: true,
      value: 42,
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(reportedOnly.modelName).toMatchObject({ known: false, reason: "unread" });
    expect(reportedOnly.model).toEqual({
      known: true,
      value: { id: 42 },
      source: "device",
      confirmed: true,
      stale: false,
    });
    const invalidId = parseDeviceModelIdentity(
      { modelId: Number.NaN } as PrinterInfo,
      undefined,
    );
    expect(invalidId.reportedModelId).toMatchObject({ known: false, reason: "invalid" });
    // Model metadata is not mistaken for a device-reported id.
    const metadataOnly = parseDeviceModelIdentity(
      undefined,
      { model: "B1", id: [4096] },
    );
    expect(metadataOnly.reportedModelId).toMatchObject({ known: false, reason: "unread" });
    expect(metadataOnly.modelName).toEqual({
      known: true,
      value: "B1",
      source: "model",
      confirmed: false,
      stale: false,
    });
    expect(metadataOnly.model).toEqual({
      known: true,
      value: { id: 4096, name: "B1" },
      source: "model",
      confirmed: false,
      stale: false,
    });
  });
});
