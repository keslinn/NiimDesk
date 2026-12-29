import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ConnectResult,
  NiimbotAbstractClient,
  getPrinterMetaById,
  printTaskNames,
} from "@mmote/niimbluelib";
import {
  DEFAULT_PRINT_ROUTE,
  FALLBACK_PRINT_ROUTE,
  LEGACY_PRINT_TASK_NAMES,
  PRINT_ROUTES,
  detectClientPrintRoute,
  detectPrintRoute,
  legacyTaskNameFromPrintRoute,
  parseDeviceTaskState,
  printRouteColorCapability,
  printRouteFromLegacyTaskName,
  printRouteSupportsColorMode,
  resolvePrintRoute,
} from "./task";

const liveSelection = (
  overrides: Partial<Parameters<typeof parseDeviceTaskState>[0]> = {},
) => ({
  connected: true,
  stale: false,
  sessionRevision: 1,
  ...overrides,
});

class TestClient extends NiimbotAbstractClient {
  constructor() {
    super();
    this.setHeartbeatAutoStart(false);
  }

  setSnapshot(modelId: number | undefined, protocolVersion: number | undefined) {
    this.printerInfo.modelId = modelId;
    this.printerInfo.protocolVersion = protocolVersion;
  }

  async connect() {
    return { result: ConnectResult.Connected };
  }

  async disconnect() {}

  async sendRaw() {}

  isConnected() {
    return true;
  }

  getType() {
    return "serial";
  }
}

describe("printer-adapter task routing", () => {
  it("keeps its public boundary free of reverse imports and SDK types", () => {
    const source = readFileSync(new URL("./task.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["'](?:\$\/|\.\/\.\.|.*printer\.ts|.*components|.*locale|.*store)/);
    expect(source).not.toMatch(/\bNiimbotAbstractClient\b|\bPrintTaskName\b|\bPrinterModelMeta\b/);
    expect(source).not.toMatch(/:\s*PrinterModel\b/);
  });

  it("keeps all seven routes and legacy names in SDK declaration order", () => {
    expect(PRINT_ROUTES).toEqual([
      "d11-v1", "d110", "b1", "b21-v1", "b21-l2b", "d110m-v4", "h1s",
    ]);
    expect(LEGACY_PRINT_TASK_NAMES).toEqual(printTaskNames);
    expect(LEGACY_PRINT_TASK_NAMES).toEqual([
      "D11_V1", "D110", "B1", "B21_V1", "B21_L2B", "D110M_V4", "H1S",
    ]);
    for (const route of PRINT_ROUTES) {
      const legacy = legacyTaskNameFromPrintRoute(route);
      expect(printRouteFromLegacyTaskName(legacy)).toBe(route);
    }
    expect(printRouteFromLegacyTaskName("D110M_V4")).toBe("d110m-v4");
    expect(printRouteFromLegacyTaskName("B2")).toBeUndefined();
    expect(printRouteFromLegacyTaskName(undefined)).toBeUndefined();
    expect(DEFAULT_PRINT_ROUTE).toBe("b1");
    expect(FALLBACK_PRINT_ROUTE).toBe("d110");
    expect(resolvePrintRoute("b1", "d110m-v4")).toBe("d110m-v4");
    expect(resolvePrintRoute("b1", undefined)).toBe("b1");
    expect(resolvePrintRoute(undefined, undefined)).toBe("d110");
  });

  it("matches findPrintTask for protocol 0, unreported protocols and known models", () => {
    const d110m = getPrinterMetaById(2320)!;
    expect(detectPrintRoute(d110m, 0)).toBe("b1");
    expect(detectPrintRoute(d110m, undefined)).toBe("b1");
    expect(detectPrintRoute(d110m, 3)).toBe("b1");
    expect(detectPrintRoute(d110m, 4)).toBe("d110m-v4");

    const d11 = getPrinterMetaById(512)!;
    expect(detectPrintRoute(d11, 0)).toBe("d11-v1");
    expect(detectPrintRoute(d11, 1)).toBe("d110");
    expect(detectPrintRoute(d11, 2)).toBe("d110");
    expect(detectPrintRoute(d11, 3)).toBe("d11-v1");

    expect(detectPrintRoute(getPrinterMetaById(4096)!, undefined)).toBe("b1");
    expect(detectPrintRoute(getPrinterMetaById(4096)!, 0)).toBe("b1");
    expect(detectPrintRoute(getPrinterMetaById(4096)!, 4)).toBe("b1");

    // A known model without a model-specific entry keeps the SDK v>=4 rule,
    // but protocol 0 is falsy and must not trigger it.
    const a1 = getPrinterMetaById(7424)!;
    expect(a1.model).toBe("A1");
    expect(detectPrintRoute(a1, 4)).toBe("d110m-v4");
    expect(detectPrintRoute(a1, 0)).toBeUndefined();
    expect(detectPrintRoute(a1, undefined)).toBeUndefined();
  });

  it("never invents a task or capability for an unknown model", () => {
    expect(detectPrintRoute(undefined, 4)).toBeUndefined();
    expect(detectPrintRoute({ model: "UNKNOWN" }, 4)).toBeUndefined();
    expect(detectPrintRoute({ model: "" }, 4)).toBeUndefined();
    const state = parseDeviceTaskState(liveSelection({
      info: { protocolVersion: 4 },
      model: { model: "UNKNOWN" },
    }));
    expect(state.protocol).toEqual({
      known: true,
      value: { version: 4 },
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(state.task).toMatchObject({
      known: false,
      source: "model",
      reason: "unread",
      stale: false,
    });
    expect(state.colorCapability).toMatchObject({
      known: false,
      source: "model",
      reason: "unread",
      stale: false,
    });
  });

  it("parses protocol 0 as a known device value and keeps absent/invalid distinct", () => {
    const zero = parseDeviceTaskState(liveSelection({
      info: { protocolVersion: 0 },
      model: { model: "B1" },
    }));
    expect(zero.protocol).toEqual({
      known: true,
      value: { version: 0 },
      source: "device",
      confirmed: true,
      stale: false,
    });

    const missing = parseDeviceTaskState(liveSelection({ model: { model: "B1" } }));
    expect(missing.protocol).toEqual({
      known: false,
      source: "device",
      reason: "unread",
      stale: false,
    });
    expect(missing.task).toEqual({
      known: true,
      value: "b1",
      source: "model",
      confirmed: false,
      stale: false,
    });

    const invalid = parseDeviceTaskState(liveSelection({
      info: { protocolVersion: Number.NaN },
      model: { model: "B1" },
    }));
    expect(invalid.protocol).toMatchObject({
      known: false,
      source: "device",
      reason: "invalid",
    });
    // An unreadable protocol falls back to the model-only rule, like the SDK.
    expect(invalid.task).toMatchObject({ known: true, value: "b1", source: "model" });
    expect(invalid.colorCapability).toEqual({
      known: true,
      value: { supportsColor: true, modes: ["single-color", "double-color"] },
      source: "model",
      confirmed: false,
      stale: false,
    });
  });

  it("drops task and capability values on disconnect, stale refresh and new session", () => {
    const selection = {
      info: { protocolVersion: 4 },
      model: { model: "D110_M" },
    };
    const active = parseDeviceTaskState(liveSelection({ ...selection, sessionRevision: 7 }));
    expect(active.sessionValid).toBe(true);
    expect(active.sessionRevision).toBe(7);
    expect(active.task).toMatchObject({ known: true, value: "d110m-v4", source: "model" });
    expect(active.colorCapability).toMatchObject({
      known: true,
      value: { supportsColor: true, modes: ["single-color", "double-color", "grayscale"] },
    });

    const stale = parseDeviceTaskState(liveSelection({ ...selection, stale: true }));
    expect(stale.sessionValid).toBe(false);
    expect(stale.task).toMatchObject({ known: false, reason: "refresh-failed", stale: true });
    expect(stale.protocol).toMatchObject({ known: false, reason: "refresh-failed", stale: true });
    expect(stale.colorCapability).toMatchObject({ known: false, reason: "refresh-failed", stale: true });

    const disconnected = parseDeviceTaskState(liveSelection({ ...selection, connected: false }));
    expect(disconnected.sessionValid).toBe(false);
    expect(disconnected.task).toMatchObject({ known: false, reason: "unread", stale: false });
    expect(disconnected.protocol).toMatchObject({ known: false, reason: "unread", stale: false });
    expect(disconnected.colorCapability).toMatchObject({ known: false, reason: "unread", stale: false });
  });

  it("maps single, double and grayscale capabilities from the SDK task tables", () => {
    for (const route of PRINT_ROUTES) {
      const capability = printRouteColorCapability(route);
      expect(capability.modes[0], route).toBe("single-color");
      expect(printRouteSupportsColorMode(route, "single-color"), route).toBe(true);
    }
    const double = PRINT_ROUTES.filter(route => printRouteSupportsColorMode(route, "double-color"));
    expect(double).toEqual(["b1", "d110m-v4"]);
    expect(PRINT_ROUTES.filter(route => printRouteSupportsColorMode(route, "grayscale")))
      .toEqual(["d110m-v4"]);
    expect(printRouteColorCapability("b1")).toEqual({
      supportsColor: true,
      modes: ["single-color", "double-color"],
    });
    expect(printRouteColorCapability("d110")).toEqual({
      supportsColor: false,
      modes: ["single-color"],
    });
  });

  it("uses the real client getPrintTaskType behavior through the narrow boundary", () => {
    const client = new TestClient();
    client.setSnapshot(2320, 0); // D110_M, protocol 0
    expect(client.getPrintTaskType()).toBe("B1");
    expect(detectClientPrintRoute(client)).toBe("b1");

    client.setSnapshot(2320, 4); // D110_M, protocol 4
    expect(client.getPrintTaskType()).toBe("D110M_V4");
    expect(detectClientPrintRoute(client)).toBe("d110m-v4");

    client.setSnapshot(65535, 4); // unknown model id, no metadata
    expect(client.getPrintTaskType()).toBeUndefined();
    expect(detectClientPrintRoute(client)).toBeUndefined();

    expect(detectClientPrintRoute({
      getPrintTaskType: () => "D11_V1",
    })).toBe("d11-v1");
    expect(detectClientPrintRoute({
      getPrintTaskType: () => "B2",
    })).toBeUndefined();
    expect(detectClientPrintRoute({
      getPrintTaskType: () => undefined,
    })).toBeUndefined();
    expect(detectClientPrintRoute(undefined)).toBeUndefined();
  });
});
