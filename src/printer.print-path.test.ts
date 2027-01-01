import { freshBlankLabelFromRoll } from "$/utils/label_geometry";
import { getClient } from "$/test/current-client";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { ConnectResult, LabelType, PageColorType, PacketGenerator, NiimbotPacket, ResponseCommandId, type EncodedImage, type PrinterModelMeta } from "@mmote/niimbluelib";
import {
  availableTransports,
  cancelPrint,
  connect,
  connectionError,
  connectionFailure,
  connectionState,
  connectionType,
  detectTransports,
  disconnect,
  heartbeat,
  printBatch,
  PRINT_RECOVERY_MESSAGE,
  D11_PAGE_RECOVERY_MESSAGE,
  PrintCancelledError,
  PrintDisconnectedError,
  printError,
  printFailure,
  printCancellation,
  printLabel,
  printerMeta,
  printerName,
  printProgress,
  printCurrentRow,
  printCurrentSourcePage,
  printSendProgress,
  printStartRevision,
  printState,
  recoverConnection,
  renderPrintCanvas,
  resolveConnectionType,
  selectConnectionType,
  type PrintOptions,
} from "$/printer";
import type { BatchPrintRow, FabricJson, LabelProps } from "$/types";
import { BUILTIN_ICON_FONT_FAMILY } from "$/icons/material_icons";
import { copyImageData, invert, mirror, threshold, thresholdRedBlack } from "$/utils/post_process";
import { offsetRasterPixels } from "$/utils/print_offset";
import { printFailureFromError } from "$/utils/print_failure";
import { ImageToneRenderError } from "$/utils/image_edit";
import { printFailureText } from "$/locale/print_failure";

/**
 * P1-002-F01 regression: connection ownership, close reentrancy and a dropped
 * handshake.
 *
 * The SDK clients (transports) and the Fabric rendering are replaced with
 * doubles, but everything between them is production code: transport
 * detection, one client per connection attempt, session ownership, printBatch,
 * the real ImageEncoder and executeBatchPrintTask/waitForPagesReported. Only
 * the browser canvas/ImageData objects are faked because Vitest runs without
 * a DOM.
 */

type RowData = {
  dataType: string;
  rowNumber: number;
  repeat: number;
  rowDataBlack?: Uint8Array;
  rowDataRed?: Uint8Array;
  rowDataGray?: Uint8Array;
  blackPixelsCount: number;
  redPixelsCount?: number;
  grayPixelsCount?: number;
};

type RecordedImage = Pick<EncodedImage, "pageColor" | "cols" | "rows"> & { rowsData: RowData[] };

type ImageDataLike = { data: Uint8ClampedArray; width: number; height: number };

type CanvasLike = {
  width: number;
  height: number;
  getContext: () => { getImageData: () => ImageDataLike };
};

type StagingCanvasLike = {
  width: number;
  height: number;
  getContext: () => {
    fillStyle: string;
    fillRect: () => void;
    putImageData: (imageData: ImageDataLike) => void;
    getImageData: () => ImageDataLike;
  };
};

type TransportKind = "bluetooth" | "serial";

type FakeClientHandle = {
  readonly kind: TransportKind;
  connected: boolean;
  emit: (event: string, payload?: unknown) => void;
  unplug: () => void;
  isConnected: () => boolean;
};

const h = vi.hoisted(() => {
  const calls = {
    instantiate: [] as string[],
    connect: [] as string[],
    disconnect: [] as string[],
    stopHeartbeat: [] as string[],
    startHeartbeat: [] as string[],
    printTask: [] as { kind: string; name: string; options: Record<string, unknown> }[],
    printPage: [] as { kind: string; image: unknown; quantity?: number }[],
    status: 0,
    printEnd: 0,
    printEndResults: [] as boolean[],
    printEndEvents: 0,
    printEndError: null as Error | null,
    taskPrintEndError: null as Error | null,
    offProgress: 0,
  };

  return {
    calls,
    created: [] as FakeClientHandle[],
    connectErrors: {} as Record<string, Error | undefined>,
    connectDelayMs: 0,
    disconnectDelayMs: 0,
    disconnectError: null as Error | null,
    taskType: "B1" as string,
    useModelTaskRouting: false,
    modelId: undefined as number | undefined,
    protocolVersion: undefined as number | undefined,
    statusPage: null as number | null,
    queuedPages: 0,
    printPageError: null as Error | null,
    printPageErrorAt: null as number | null,
    onPrintPage: null as ((client: FakeClientHandle) => void) | null,
    renderAllocations: 0,
    previewCanvas: null as CanvasLike | null,
    prepareToneError: null as Error | null,
    disposeCount: 0,
    loadedCanvases: [] as FabricJson[],
    failPdfPageId: null as string | null,
    pdfLoadError: null as Error | null,
  };
});

vi.mock("$/printer-adapter/client-factory", async () => {
  const actual = await import("@mmote/niimbluelib");

  class FakeClient implements FakeClientHandle {
    readonly kind: TransportKind;
    connected = false;
    private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();

    constructor(kind: TransportKind) {
      this.kind = kind;
      h.created.push(this);
    }

    channel = { writeValueWithoutResponse: async (_bytes: ArrayBuffer) => {} };

    async sendPacketWaitResponse(packet: NiimbotPacket) {
      await this.channel.writeValueWithoutResponse(packet.toBytes().buffer as ArrayBuffer);
      return new NiimbotPacket(ResponseCommandId.In_PageEnd, [1]);
    }

    protocol = {
      send: (packet: NiimbotPacket) => this.sendPacketWaitResponse(packet),
      newPrintTask: (name: string, options: Record<string, unknown>) => {
        h.calls.printTask.push({ kind: this.kind, name, options });
        return {
          printInit: async () => undefined,
          printPage: async (image: unknown, quantity?: number) => {
            h.calls.printPage.push({ kind: this.kind, image, quantity });
            if (name === "D11_V1" && !h.printPageError) {
              await this.protocol.send(PacketGenerator.pageEnd());
            }
            h.onPrintPage?.(this);
            if (h.printPageError &&
                (h.printPageErrorAt === null || h.printPageErrorAt === h.calls.printPage.length)) {
              throw h.printPageError;
            }
            h.queuedPages += quantity ?? 1;
          },
          waitForPageFinished: async () => undefined,
          waitForFinished: async () => undefined,
          printEnd: async () => {
            h.calls.printEnd += 1;
            if (h.calls.taskPrintEndError) throw h.calls.taskPrintEndError;
            return true;
          },
        };
      },
      printEnd: async () => {
        h.calls.printEnd += 1;
        if (h.calls.printEndError) throw h.calls.printEndError;
        return h.calls.printEndResults.shift() ?? true;
      },
      getPrintStatus: async () => {
        h.calls.status += 1;
        return {
          page: h.statusPage ?? h.queuedPages,
          pagePrintProgress: 100,
          pageFeedProgress: 100,
        };
      },
      setPacketTimeout: () => undefined,
      getPacketTimeout: () => 1000,
      setDefaultPacketTimeout: () => undefined,
    };

    on(event: string, callback: (payload: unknown) => void) {
      const handlers = this.listeners.get(event) ?? new Set();
      handlers.add(callback);
      this.listeners.set(event, handlers);
      return this;
    }

    off(event: string, callback: (payload: unknown) => void) {
      if (event === "printprogress") h.calls.offProgress += 1;
      this.listeners.get(event)?.delete(callback);
      return this;
    }

    emit(event: string, payload?: unknown) {
      for (const handler of [...(this.listeners.get(event) ?? [])]) handler(payload);
    }

    async connect() {
      h.calls.connect.push(this.kind);
      if (h.connectDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, h.connectDelayMs));
      }
      const error = h.connectErrors[this.kind];
      if (error) throw error;
      this.connected = true;
      this.emit("connect", { info: { deviceName: `${this.kind} printer`, result: ConnectResult.Connected } });
      return { deviceName: `${this.kind} printer`, result: ConnectResult.Connected };
    }

    async disconnect() {
      h.calls.disconnect.push(this.kind);
      if (h.disconnectError) throw h.disconnectError;
      if (h.disconnectDelayMs > 0) {
        // The SDK can report the drop before the close promise settles; the
        // app must stay in its transitional state until the close finishes.
        if (this.connected) {
          this.connected = false;
          this.emit("disconnect", {});
        }
        await new Promise((resolve) => setTimeout(resolve, h.disconnectDelayMs));
        return;
      }
      if (!this.connected) return;
      this.connected = false;
      this.emit("disconnect", {});
    }

    unplug() {
      if (!this.connected) return;
      this.connected = false;
      this.emit("disconnect", {});
    }

    stopHeartbeat() {
      h.calls.stopHeartbeat.push(this.kind);
    }

    startHeartbeat() {
      h.calls.startHeartbeat.push(this.kind);
    }

    isConnected() {
      return this.connected;
    }

    getModelMetadata(): PrinterModelMeta | undefined {
      // The legacy path only needs the fallback density default. The routing
      // path returns the real SDK entry for the configured model id.
      if (!h.useModelTaskRouting) return { densityDefault: 3 } as PrinterModelMeta;
      return h.modelId === undefined ? undefined : actual.getPrinterMetaById(h.modelId);
    }

    getPrinterInfo() {
      return {
        capabilities: { printheadDpi: 203 },
        modelId: h.useModelTaskRouting ? h.modelId : 1,
        protocolVersion: h.protocolVersion,
        hardwareVersion: "HW",
        softwareVersion: "FW",
        settings: { connectionSound: false, powerSound: false, autoShutdownTime: 1 },
      };
    }

    getRfidInfo() {
      return {
        labelRfidInfo: {
          tagPresent: true,
          uuid: "u",
          barCode: "b",
          serialNumber: "s",
          allPaper: 100,
          usedPaper: 0,
          consumablesType: 1,
        },
        paperInfo: { valid: true, paperWidth: 50, paperHeight: 30 },
      };
    }

    getPrintTaskType() {
      if (!h.useModelTaskRouting) return h.taskType;
      const meta = this.getModelMetadata();
      return meta === undefined
        ? undefined
        : actual.findPrintTask(meta.model, h.protocolVersion);
    }

    getHeartbeatMaxFails() {
      return 5;
    }

    getServiceUuidFilter() {
      return ["e7810a71-73ae-499d-8c15-faa9aef0c3f2"];
    }

    getType() {
      return this.kind;
    }
  }

  const fakeInstantiate = (type: string) => {
    h.calls.instantiate.push(type);
    return new FakeClient(type as TransportKind);
  };

  return {
    instantiateClient: fakeInstantiate,
  };
});

vi.mock("$/fabric-object/custom_canvas", () => ({
  CustomCanvas: class {
    constructor() { h.renderAllocations++; }

    setCustomBackground() {}
    setHighlightMirror() {}
    setLabelProps() {}
    setLabelSize() {}
    async loadFromJSON(canvasJson?: FabricJson) {
      if (canvasJson !== undefined) h.loadedCanvases.push(canvasJson);
      const failPageId = h.failPdfPageId;
      if (failPageId && canvasJson) {
        const nodes = (canvasJson as unknown as { objects?: Array<{ labelDeskPdfPage?: { pageId?: string } }> }).objects ?? [];
        if (nodes.some(node => node.labelDeskPdfPage?.pageId === failPageId)) {
          throw h.pdfLoadError ?? new Error(`Could not load PDF page ${failPageId}`);
        }
      }
      if (h.prepareToneError) throw h.prepareToneError;
    }
    cancelRequestedRender() {}
    getObjects() { return []; }
    forEachObject() {}
    async createMirroredObjects() {}
    renderAll() {}
    dispose() { h.disposeCount++; }

    toCanvasElement(): CanvasLike {
      if (!h.previewCanvas) throw new Error("preview canvas not configured");
      return h.previewCanvas;
    }
  },
}));

class FakeImageData implements ImageDataLike {
  data: Uint8ClampedArray;
  readonly colorSpace = "srgb" as const;

  constructor(data: Uint8ClampedArray, public width: number, public height: number) {
    this.data = data;
  }
}

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  clear(): void {
    this.values.clear();
  }
}

let storage: MemoryStorage;

/** White 13x5 label with the single black pixel at x=2, y=1. */
const makeLabelImageData = (): ImageDataLike => {
  const width = 13;
  const height = 5;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const index = (1 * width + 2) * 4;
  data[index] = 0;
  data[index + 1] = 0;
  data[index + 2] = 0;
  return { data, width, height };
};

const makeStagingCanvas = (): StagingCanvasLike => {
  let stored: ImageDataLike | undefined;
  const canvas: StagingCanvasLike = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: "",
      fillRect: () => undefined,
      putImageData: (imageData) => {
        stored = imageData;
      },
      getImageData: () => {
        if (!stored) throw new Error("print canvas was not drawn before encoding");
        return stored;
      },
    }),
  };
  return canvas;
};

const selectableBluetoothDevice = () => ({
  name: "Selected test device",
  gatt: { connected: false, connect: async () => ({}), disconnect: () => undefined },
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});

const selectableSerialPort = () => ({
  open: async () => undefined,
  close: async () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  getInfo: () => ({ usbVendorId: 1, usbProductId: 2 }),
  readable: null,
  writable: null,
});

const stubBrowserTransports = (bluetooth: boolean, serial: boolean): void => {
  vi.stubGlobal("navigator", {
    bluetooth: bluetooth ? { requestDevice: async () => selectableBluetoothDevice() } : undefined,
    serial: serial ? { requestPort: async () => selectableSerialPort() } : undefined,
  });
};

const labelProps = (printDirection: LabelProps["printDirection"]): LabelProps => ({
  printDirection,
  dpmm: 8,
  size: { width: 13, height: 5 },
});

const labelPropsSize = (
  printDirection: LabelProps["printDirection"],
  width: number,
  height: number,
): LabelProps => ({ printDirection, dpmm: 8, size: { width, height } });

const previewCanvas = (width: number, height: number): CanvasLike => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => new FakeImageData(data, width, height) }),
  };
};

/** A grayscale source page; each row is rendered at the same x levels. */
const grayscaleCanvas = (width: number, height: number, level: (x: number, y: number) => number): CanvasLike => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const value = level(x, y);
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => new FakeImageData(data, width, height) }),
  };
};

/** A colour source page used by the red/black threshold tests. */
const colorCanvas = (
  width: number,
  height: number,
  color: (x: number, y: number) => [number, number, number],
): CanvasLike => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = color(x, y);
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => new FakeImageData(data, width, height) }),
  };
};

const canvasJson = { version: "test", objects: [] } as unknown as FabricJson;

const rows = (): BatchPrintRow[] => [
  { sourceRow: 1, values: {}, times: 1, quantity: 2 },
  { sourceRow: 2, values: { name: "B" }, times: 1, quantity: 1 },
];

const printedImage = (index: number): RecordedImage => h.calls.printPage[index].image as RecordedImage;

const pixelsRow = (image: RecordedImage): RowData | undefined =>
  image.rowsData.find((row) => row.dataType === "pixels");

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal("ImageData", FakeImageData);
  vi.stubGlobal("document", { createElement: () => makeStagingCanvas() });
  storage = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  stubBrowserTransports(true, true);

  h.calls.instantiate.length = 0;
  h.calls.connect.length = 0;
  h.calls.disconnect.length = 0;
  h.calls.stopHeartbeat.length = 0;
  h.calls.startHeartbeat.length = 0;
  h.renderAllocations = 0;
  h.calls.printTask.length = 0;
  h.calls.printPage.length = 0;
  h.calls.status = 0;
  h.calls.printEnd = 0;
  h.calls.printEndResults = [];
  h.calls.printEndEvents = 0;
  h.calls.printEndError = null;
  h.calls.taskPrintEndError = null;
  h.calls.offProgress = 0;
  h.loadedCanvases.length = 0;
  h.failPdfPageId = null;
  h.pdfLoadError = null;
  h.created.length = 0;
  h.connectErrors = {};
  h.connectDelayMs = 0;
  h.disconnectDelayMs = 0;
  h.disconnectError = null;
  h.taskType = "B1";
  h.useModelTaskRouting = false;
  h.modelId = undefined;
  h.protocolVersion = undefined;
  h.statusPage = null;
  h.queuedPages = 0;
  h.printPageError = null;
  h.printPageErrorAt = null;
  h.onPrintPage = null;
  h.prepareToneError = null;
  h.disposeCount = 0;
  h.previewCanvas = {
    width: 13,
    height: 5,
    getContext: () => ({ getImageData: makeLabelImageData }),
  };

  connectionState.set("disconnected");
  printerName.set("");
  printerMeta.set(undefined);
  heartbeat.set(undefined);
  printState.set("idle");
  printStartRevision.set(0);
  printError.set("");
  connectionError.set("");

  detectTransports();
});

afterEach(async () => {
  await disconnect();
  vi.unstubAllGlobals();
});

describe("label content icon font", () => {
  it("rejects retired icon glyphs before allocating print pixels", async () => {
    const load = vi.fn(async () => {
      throw new Error("font missing");
    });
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load, check: () => false },
    });
    const iconJson = {
      version: "test",
      objects: [{
        type: "Textbox",
        text: String.fromCodePoint(0xe88a),
        fontFamily: BUILTIN_ICON_FONT_FAMILY,
        fontSize: 100,
        width: 100,
        height: 100,
      }],
    } as unknown as FabricJson;

    let thrown: unknown;
    try {
      await renderPrintCanvas(iconJson, labelProps("left"));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain("已停用的内置图标字体");
    const failure = printFailureFromError(thrown);
    expect(failure).toEqual({ reason: { code: "icon-font" } });
    expect(printFailureText("zh_cn", failure)).toContain("已停用的内置图标字体");
    expect(printFailureText("en", failure)).toContain("retired built-in icon font");
    expect(load).not.toHaveBeenCalled();
    expect(h.renderAllocations).toBe(0);
  });

  it("keeps the icon-font reason in the print failure store after the throw", async () => {
    const load = vi.fn(async () => {
      throw new Error("font missing");
    });
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load, check: () => false },
    });
    const iconJson = {
      version: "test",
      objects: [{
        type: "Textbox",
        text: String.fromCodePoint(0xe88a),
        fontFamily: BUILTIN_ICON_FONT_FAMILY,
        fontSize: 100,
        width: 100,
        height: 100,
      }],
    } as unknown as FabricJson;
    await connect();

    await expect(printLabel(iconJson, labelProps("left"))).rejects.toThrow("已停用的内置图标字体");

    // A device task may have been opened, but the failure itself must stay a
    // tagged app reason for the next language switch.
    expect(get(printFailure)).toEqual({ reason: { code: "icon-font" } });
    expect(get(printError)).toContain("已停用的内置图标字体");
    expect(printFailureText("en", get(printFailure))).toContain("retired built-in icon font");
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("renders vector icons without an icon font", async () => {
    const load = vi.fn(async () => []);
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load, check: () => true },
    });
    const iconJson = {
      version: "test",
      objects: [{ type: "Path", path: [["M", 0, 0], ["L", 1, 1]] }],
    } as unknown as FabricJson;

    const canvas = await renderPrintCanvas(iconJson, labelProps("left"));
    expect(canvas.width).toBe(13);
    expect(canvas.height).toBe(5);
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps a user font named Material Icons out of the bundled icon font path", async () => {
    const load = vi.fn(async () => []);
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load, check: () => true },
    });
    const legacyJson = {
      version: "test",
      objects: [{
        type: "Textbox",
        text: "ASSET",
        fontFamily: "Material Icons",
        fontSize: 32,
        width: 120,
        height: 38,
      }],
    } as unknown as FabricJson;

    const canvas = await renderPrintCanvas(legacyJson, labelProps("left"));
    expect(canvas.width).toBe(13);
    expect(canvas.height).toBe(5);
    expect(load).not.toHaveBeenCalled();
  });
});

describe("print raster post-processing", () => {
  const width = 16;
  const height = 12;
  const pattern = (): Uint8ClampedArray => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let gray: number;
        if (y < 2) {
          gray = [0, 45, 128, 157, 200, 255, 32, 96, 160, 224, 64, 192, 16, 240, 80, 176][x];
        } else if (y < 4) {
          gray = (x * 17) % 256;
        } else if (y < 6) {
          gray = (x + y) & 1 ? 32 : 224;
        } else {
          gray = Math.round((x / (width - 1)) * 255);
        }
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = gray;
        data[i + 3] = 255;
      }
    }
    return data;
  };
  const prepare = (): void => {
    h.previewCanvas = {
      width,
      height,
      getContext: () => ({
        getImageData: () => new FakeImageData(pattern(), width, height),
      }),
    };
  };
  const hash = (data: Uint8ClampedArray): string =>
    createHash("sha256").update(Buffer.from(data)).digest("hex");
  const render = async (options: PrintOptions): Promise<string> => {
    prepare();
    const canvas = await renderPrintCanvas(
      canvasJson,
      labelPropsSize("left", width, height),
      options,
    );
    return hash((canvas as unknown as StagingCanvasLike).getContext().getImageData().data);
  };
  const reference = {
    threshold: "7003dfc82168208e054b2fdb025ac570cb938103dcd76dd3ecf4bea255cfb8a4",
    atkinson: "f65576fd284b6a1ade063ff9a38e0983a1f8bef05cf3b8a84546708f08e5ea43",
    atkinsonStrong: "bb471ef149ef8d8ef7b46dd87e2792850f187f2c89edb238a6dc844df18f8035",
    atkinsonFixed: "7cce54da889060b571403b49795bcdc7b29cb1a6fe94ec6e6fbc1adddea3a528",
    adjustableBayer: "4ba4ec725b0cf51133091e0a2f573aee8e5940c6adc25312662784142964f269",
    adjustableBayer200: "21ef41342025e8f740784c6354338e0db6733f5ef345013a23687c96a5ea22e0",
    bayer2: "d812eb037f007f1470067257b9b31448535173c6259c7adc01c29bce02d51543",
    bayer4: "1b7377d5431d370c997976d8b93b3d8ed947ec2c6d812aceb02e49398ac25893",
    bayer8: "59deb42be43e40aac2ffeba497932c1b632944a9df3378da54f66132e6c538ec",
    floydSteinberg: "f08765b5b81a06abeb4f8e45da33e96446e34b8eccf98d0aa0fa5fa54c821f16",
    floydSteinbergStrong: "45eb4d6250160ecdb71d6de792a7ff50b7ce667d0e66e0bd03aaaabea6db467c",
    jjn: "2bc1ae3c9c62a49d9175a6691934441953382b3f690b5b2f73af2af713861a0e",
    stucki: "91994c8d817a8908076ec8c95db82e1b7c2f7c2ee34d29c283d4ccb68138dd12",
    screentoneUi: "ae600ab357e2ecebcb34c8dc0d75e272869e473b59d2242b57161c8981967a54",
    screentoneCustom: "003fd85a1b311535365da8fd1da375024136abebff025e26e58e8a055c8631d9",
  };

  it("runs the selected current algorithms at the print entry", async () => {
    expect(await render({ threshold: 140 })).toBe(reference.threshold);
    expect(await render({ postProcess: "atkinson", threshold: 140 })).toBe(reference.atkinson);
    expect(await render({ postProcess: "atkinson", threshold: 140, strength: 1.5 }))
      .toBe(reference.atkinsonStrong);
    expect(await render({ postProcess: "atkinson", threshold: 140, serpentine: false }))
      .toBe(reference.atkinsonFixed);
    expect(await render({ postProcess: "bayer", threshold: 140 })).toBe(reference.adjustableBayer);
    expect(await render({ postProcess: "bayer", threshold: 200 })).toBe(reference.adjustableBayer200);
    expect(await render({ postProcess: "bayer2" })).toBe(reference.bayer2);
    expect(await render({ postProcess: "bayer4" })).toBe(reference.bayer4);
    expect(await render({ postProcess: "bayer8" })).toBe(reference.bayer8);
    expect(await render({ postProcess: "floyd_steinberg", threshold: 140 }))
      .toBe(reference.floydSteinberg);
    expect(await render({ postProcess: "jjn", threshold: 140 })).toBe(reference.jjn);
    expect(await render({ postProcess: "stucki", threshold: 140 })).toBe(reference.stucki);
    expect(await render({ postProcess: "floyd_steinberg", threshold: 140, strength: 1.5, serpentine: false }))
      .toBe(reference.floydSteinbergStrong);
    // Omitted screentone options use the NiimBlue dialog starting values.
    expect(await render({ postProcess: "screentone" })).toBe(reference.screentoneUi);
    expect(await render({
      postProcess: "screentone",
      threshold: 113,
      screentoneDotSize: 3,
      screentoneAngle: 30,
      contrast: 30,
    })).toBe(reference.screentoneCustom);
  });

  it("keeps the retired dither mode out of the print path and falls back generically", async () => {
    expect(await render({ postProcess: "dither" as never, threshold: 140 })).toBe(reference.threshold);
  });

  it("keeps the threshold effective for adjustable Bayer 8 and ignored by fixed Bayer 8", async () => {
    expect(await render({ postProcess: "bayer", threshold: 140 })).toBe(reference.adjustableBayer);
    expect(await render({ postProcess: "bayer", threshold: 200 })).toBe(reference.adjustableBayer200);
    expect(await render({ postProcess: "bayer", threshold: 140 }))
      .not.toBe(await render({ postProcess: "bayer", threshold: 200 }));
    for (const threshold of [1, 140, 200, 255]) {
      expect(await render({ postProcess: "bayer8", threshold }), String(threshold))
        .toBe(reference.bayer8);
    }
    expect(reference.bayer8).not.toBe(reference.adjustableBayer);
    expect(reference.bayer8).not.toBe(reference.adjustableBayer200);
  });

  it("keeps the dialog threshold from changing fixed Bayer modes", async () => {
    expect(await render({ postProcess: "bayer8", threshold: 1 })).toBe(reference.bayer8);
    expect(await render({ postProcess: "bayer8", threshold: 255 })).toBe(reference.bayer8);
    expect(await render({ postProcess: "bayer2", threshold: 1 })).toBe(reference.bayer2);
    expect(await render({ postProcess: "bayer2", threshold: 255 })).toBe(reference.bayer2);
  });

  const printedRasterHash = (image: unknown): string => {
    const encoded = image as RecordedImage;
    expect([encoded.cols, encoded.rows]).toEqual([width, height]);
    const data = new Uint8ClampedArray(width * height * 4);
    let rowIndex = 0;
    for (const row of encoded.rowsData) {
      const repeat = row.repeat ?? 1;
      for (let index = 0; index < repeat; index++) {
        for (let x = 0; x < width; x++) {
          const byte = row.rowDataBlack?.[Math.floor(x / 8)] ?? 0;
          const value = (byte & (0x80 >> (x % 8))) !== 0 ? 0 : 255;
          const offset = (rowIndex * width + x) * 4;
          data[offset] = value;
          data[offset + 1] = value;
          data[offset + 2] = value;
          data[offset + 3] = 255;
        }
        rowIndex++;
      }
    }
    expect(rowIndex).toBe(height);
    return hash(data);
  };

  it("previews and sends adjustable Atkinson and both Bayer 8 modes for single and batch tasks", async () => {
    const cases: { name: string; options: PrintOptions; output: string }[] = [
      {
        name: "Atkinson default",
        options: { postProcess: "atkinson", threshold: 140 },
        output: reference.atkinson,
      },
      {
        name: "Atkinson strength",
        options: { postProcess: "atkinson", threshold: 140, strength: 1.5 },
        output: reference.atkinsonStrong,
      },
      {
        name: "Atkinson fixed scan",
        options: { postProcess: "atkinson", threshold: 140, serpentine: false },
        output: reference.atkinsonFixed,
      },
      {
        name: "adjustable Bayer 8 threshold 140",
        options: { postProcess: "bayer", threshold: 140 },
        output: reference.adjustableBayer,
      },
      {
        name: "adjustable Bayer 8 threshold 200",
        options: { postProcess: "bayer", threshold: 200 },
        output: reference.adjustableBayer200,
      },
      {
        name: "fixed Bayer 8 threshold 140",
        options: { postProcess: "bayer8", threshold: 140 },
        output: reference.bayer8,
      },
      {
        name: "fixed Bayer 8 threshold 200",
        options: { postProcess: "bayer8", threshold: 200 },
        output: reference.bayer8,
      },
    ];
    await connect();
    for (const testCase of cases) {
      expect(await render(testCase.options), `${testCase.name} preview`).toBe(testCase.output);

      prepare();
      await printLabel(canvasJson, labelPropsSize("top", width, height), testCase.options);
      const singleTask = h.calls.printTask[h.calls.printTask.length - 1];
      expect(singleTask, `${testCase.name} single task`).toMatchObject({
        name: "B1",
        options: { totalPages: 1, pageColor: PageColorType.SingleColor },
      });
      const singlePage = h.calls.printPage.length - 1;
      expect(printedRasterHash(printedImage(singlePage)), `${testCase.name} single raster`)
        .toBe(testCase.output);

      prepare();
      const pageStart = h.calls.printPage.length;
      await printBatch(canvasJson, labelPropsSize("top", width, height), rows(), testCase.options);
      const batchTask = h.calls.printTask[h.calls.printTask.length - 1];
      expect(batchTask, `${testCase.name} batch task`).toMatchObject({
        name: "B1",
        options: { totalPages: 3, pageColor: PageColorType.SingleColor },
      });
      expect(h.calls.printPage.length - pageStart).toBe(2);
      expect(h.calls.printPage.slice(pageStart).map(page => page.quantity)).toEqual([2, 1]);
      for (let index = pageStart; index < h.calls.printPage.length; index++) {
        expect(printedRasterHash(printedImage(index)), `${testCase.name} batch raster ${index}`)
          .toBe(testCase.output);
      }
    }
  });

  const renderRaster = async (
    options: PrintOptions,
    offset: LabelProps["offset"],
  ): Promise<Uint8ClampedArray> => {
    prepare();
    const canvas = await renderPrintCanvas(
      canvasJson,
      { ...labelPropsSize("left", width, height), offset },
      options,
    );
    return (canvas as unknown as StagingCanvasLike).getContext().getImageData().data;
  };

  const expectedRaster = (options: PrintOptions, offset: LabelProps["offset"]): Uint8ClampedArray => {
    const source = new FakeImageData(pattern(), width, height) as unknown as ImageData;
    const processed = threshold(copyImageData(source), options.threshold ?? 140);
    if (options.postProcessInvert) invert(processed);
    if (options.postProcessMirror) mirror(processed);
    return offsetRasterPixels(processed, offset).data;
  };

  it.each(["top", "left"] as const)("keeps legacy %s mirror and switches the reflected axis on quarter turns", async direction => {
    const source = new FakeImageData(pattern(), width, height) as unknown as ImageData;
    const original = threshold(copyImageData(source), 140).data;
    for (const paperTurns of [undefined, 1, 2, 3] as const) {
      prepare();
      const canvas = await renderPrintCanvas(canvasJson, {
        ...labelPropsSize(direction, width, height), paperTurns,
      }, { postProcessMirror: true });
      const result = (canvas as unknown as StagingCanvasLike).getContext().getImageData().data;
      const vertical = paperTurns === 1 || paperTurns === 3;
      const expected = new Uint8ClampedArray(original.length);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const from = 4 * (vertical ? (height - 1 - y) * width + x : y * width + width - 1 - x);
          expected.set(original.subarray(from, from + 4), 4 * (y * width + x));
        }
      }
      expect(result).toEqual(expected);
    }
  });

  it("applies whole-page invert and mirror after the mode and before the offset", async () => {
    const cases: [PrintOptions, LabelProps["offset"]][] = [
      [{ postProcessInvert: true }, undefined],
      [{ postProcessMirror: true }, undefined],
      [{ postProcessInvert: true, postProcessMirror: true }, { offsetType: "inner", x: 3, y: 0 }],
      [{ postProcessMirror: true }, { offsetType: "outer", x: 2, y: 1 }],
    ];
    for (const [options, offset] of cases) {
      expect(Array.from(await renderRaster(options, offset)))
        .toEqual(Array.from(expectedRaster(options, offset)));
    }
  });

  it("keeps the two pre-press switches independent and off by default", async () => {
    const baseline = await renderRaster({}, undefined);
    expect(Array.from(baseline)).toEqual(Array.from(expectedRaster({}, undefined)));
    expect(Array.from(await renderRaster({ postProcessInvert: false, postProcessMirror: false }, undefined)))
      .toEqual(Array.from(baseline));
    expect(Array.from(await renderRaster({ postProcessInvert: true }, undefined)))
      .not.toEqual(Array.from(baseline));
    expect(Array.from(await renderRaster({ postProcessMirror: true }, undefined)))
      .not.toEqual(Array.from(baseline));
  });

  it("keeps red/black invert, mirror and the inner offset in NiimBlue order", async () => {
    const redBlack = (): Uint8ClampedArray => {
      const colors: Array<[number, number, number]> = [
        [0, 0, 0], [255, 0, 0], [255, 255, 255], [200, 60, 50],
        [255, 120, 120], [100, 100, 100], [140, 140, 140], [128, 0, 0],
        [255, 0, 0], [0, 0, 0], [90, 90, 90], [255, 160, 160],
        [0, 0, 255], [220, 40, 40], [255, 255, 255], [0, 255, 0],
      ];
      const data = new Uint8ClampedArray(width * height * 4);
      colors.forEach(([r, g, b], i) => data.set([r, g, b, 255], i * 4));
      return data;
    };
    h.previewCanvas = {
      width,
      height,
      getContext: () => ({ getImageData: () => new FakeImageData(redBlack(), width, height) }),
    };
    const offset: LabelProps["offset"] = { offsetType: "inner", x: 3, y: 1 };
    const options: PrintOptions = {
      postProcess: "threshold_rb",
      threshold: 140,
      thresholdRed: 100,
      postProcessInvert: true,
      postProcessMirror: true,
      pageColor: PageColorType.DoubleColor,
    };
    const canvas = await renderPrintCanvas(
      canvasJson,
      { ...labelPropsSize("left", width, height), offset },
      options,
    );
    const source = new FakeImageData(redBlack(), width, height) as unknown as ImageData;
    const expected = offsetRasterPixels(
      mirror(invert(thresholdRedBlack(copyImageData(source), 140, 100))),
      offset,
    ).data;
    expect(Array.from((canvas as unknown as StagingCanvasLike).getContext().getImageData().data))
      .toEqual(Array.from(expected));
  });
});

describe("transport resolution and preference", () => {
  it("prefers USB when both web transports exist unless an available choice was saved", () => {
    expect(resolveConnectionType({ webBluetooth: true, webSerial: true, capacitorBle: false }, null)).toBe("serial");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: true, capacitorBle: false }, "bluetooth")).toBe("bluetooth");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: true, capacitorBle: false }, "serial")).toBe("serial");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: true, capacitorBle: false }, "capacitor-ble")).toBe("serial");
  });

  it("falls back to the only available transport and reports none as null", () => {
    expect(resolveConnectionType({ webBluetooth: true, webSerial: false, capacitorBle: false }, "serial")).toBe("bluetooth");
    expect(resolveConnectionType({ webBluetooth: false, webSerial: true, capacitorBle: false }, "bluetooth")).toBe("serial");
    expect(resolveConnectionType({ webBluetooth: false, webSerial: false, capacitorBle: false }, "serial")).toBeNull();
  });

  it("uses native BLE alone, keeps an explicit native choice, and lets web win by default", () => {
    expect(resolveConnectionType({ webBluetooth: false, webSerial: false, capacitorBle: true }, null)).toBe("capacitor-ble");
    expect(resolveConnectionType({ webBluetooth: false, webSerial: false, capacitorBle: true }, "serial")).toBe("capacitor-ble");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: false, capacitorBle: true }, null)).toBe("bluetooth");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: false, capacitorBle: true }, "capacitor-ble")).toBe("capacitor-ble");
    expect(resolveConnectionType({ webBluetooth: false, webSerial: true, capacitorBle: true }, null)).toBe("serial");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: true, capacitorBle: true }, null)).toBe("serial");
    expect(resolveConnectionType({ webBluetooth: true, webSerial: true, capacitorBle: true }, "capacitor-ble")).toBe("capacitor-ble");
  });

  it("defaults to USB without saving or auto-connecting and honours a saved Bluetooth choice", () => {
    detectTransports();
    expect(get(connectionType)).toBe("serial");
    expect(storage.getItem("connection_type")).toBeNull();
    storage.setItem("connection_type", "bluetooth");
    detectTransports();
    expect(get(connectionType)).toBe("bluetooth");
    expect(h.calls.connect).toHaveLength(0);
  });

  it("restores a saved serial preference when serial is still available", () => {
    storage.setItem("connection_type", "serial");

    const transports = detectTransports();

    expect(transports.webSerial).toBe(true);
    expect(get(connectionType)).toBe("serial");
  });

  it("ignores invalid or unavailable saved preferences", () => {
    storage.setItem("connection_type", "capacitor-ble");
    detectTransports();
    expect(get(connectionType)).toBe("serial");
    expect(storage.getItem("connection_type")).toBe("capacitor-ble");

    storage.setItem("connection_type", "serial");
    stubBrowserTransports(true, false);
    detectTransports();
    expect(get(connectionType)).toBe("bluetooth");

    storage.setItem("connection_type", "bluetooth");
    stubBrowserTransports(false, true);
    detectTransports();
    expect(get(connectionType)).toBe("serial");
  });

  it("persists an explicit selection and refuses it while connected", async () => {
    expect(selectConnectionType("serial")).toBe(true);
    expect(get(connectionType)).toBe("serial");
    expect(storage.getItem("connection_type")).toBe("serial");

    await connect();
    expect(selectConnectionType("bluetooth")).toBe(false);
    expect(get(connectionType)).toBe("serial");
  });

  it("refuses a transport the browser does not expose", () => {
    stubBrowserTransports(true, false);
    detectTransports();

    expect(selectConnectionType("serial")).toBe(false);
    expect(get(connectionType)).toBe("bluetooth");
  });
});

describe("shared connection service", () => {
  it("connects over serial and prints through the same service", async () => {
    selectConnectionType("serial");
    await connect();

    expect(getClient()?.getType()).toBe("serial");
    expect(h.calls.connect).toEqual(["serial"]);
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("serial printer");

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });

    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printTask[0]).toMatchObject({
      kind: "serial",
      name: "B1",
      options: { totalPages: 1, pageColor: PageColorType.SingleColor },
    });
    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.startHeartbeat).toEqual(["serial"]);
  });

  it("connects over Bluetooth through the same service", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    await connect();

    expect(getClient()?.getType()).toBe("bluetooth");
    expect(get(printerName)).toBe("bluetooth printer");

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });

    expect(h.calls.printTask[0].kind).toBe("bluetooth");
    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.startHeartbeat).toEqual(["bluetooth"]);
  });

  it("uses a fresh SDK client for each attempt", async () => {
    await connect();
    await disconnect();
    await connect();

    expect(h.created).toHaveLength(2);
    expect(h.created[0]).not.toBe(h.created[1]);
    expect(get(connectionState)).toBe("connected");
  });

  it("ignores repeated connect clicks while the first attempt is pending", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    h.connectDelayMs = 30;

    const first = connect();
    const second = connect();
    await Promise.all([first, second]);

    expect(h.calls.connect).toEqual(["bluetooth"]);
    expect(h.calls.instantiate).toEqual(["bluetooth"]);
    expect(get(connectionState)).toBe("connected");
  });

  it("recovers from a cancelled chooser and allows a retry", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    h.connectErrors.bluetooth = new Error("NotFoundError: user cancelled");

    await expect(connect()).rejects.toThrow("user cancelled");
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(connectionError)).toContain("user cancelled");

    h.connectErrors.bluetooth = undefined;
    await connect();

    expect(h.calls.connect).toEqual(["bluetooth", "bluetooth"]);
    expect(get(connectionState)).toBe("connected");
    expect(get(connectionError)).toBe("");
  });

  it("clears state on an unplugged serial device and allows reconnecting", async () => {
    selectConnectionType("serial");
    await connect();
    const first = h.created[0];
    first.emit("heartbeat", { data: { batteryPercents: 42 } });
    first.emit("printerinfofetched", { info: {} });

    expect(get(heartbeat)?.batteryPercents).toBe(42);
    expect(get(printerMeta)).toBeDefined();

    first.unplug();
    await settle(); // the SDK stream cleanup follows the drop asynchronously

    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(printerMeta)).toBeUndefined();
    expect(get(heartbeat)).toBeUndefined();

    await connect();
    expect(h.calls.connect).toEqual(["serial", "serial"]);
    expect(get(connectionState)).toBe("connected");
  });

  it("ignores late events from an abandoned client", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    h.connectErrors.bluetooth = new Error("no device");
    await expect(connect()).rejects.toThrow("no device");
    const abandonedBluetooth = h.created[0];

    selectConnectionType("serial");
    await connect();

    const serialMeta = get(printerMeta);
    abandonedBluetooth.emit("connect", { info: { deviceName: "stale BLE", result: ConnectResult.Connected } });
    abandonedBluetooth.emit("heartbeat", { data: { batteryPercents: 88 } });
    abandonedBluetooth.emit("printerinfofetched", { info: {} });
    abandonedBluetooth.emit("disconnect", {});

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("serial printer");
    expect(get(heartbeat)).toBeUndefined();
    expect(get(printerMeta)).toBe(serialMeta);
  });

  it("clears state on an explicit disconnect and allows reconnecting", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    await connect();
    h.created[0].emit("heartbeat", { data: { batteryPercents: 55 } });
    h.created[0].emit("printerinfofetched", { info: {} });
    expect(get(heartbeat)?.batteryPercents).toBe(55);
    expect(get(printerMeta)).toBeDefined();

    await disconnect();
    await disconnect(); // a repeated disconnect must not touch the transport again

    expect(h.calls.disconnect).toEqual(["bluetooth"]);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(printerMeta)).toBeUndefined();
    expect(get(heartbeat)).toBeUndefined();

    await connect();
    expect(get(connectionState)).toBe("connected");
    expect(h.calls.connect).toEqual(["bluetooth", "bluetooth"]);
  });

  it("blocks connecting and switching transports while not idle", async () => {
    // A device lost during printing leaves the service disconnected while the
    // print task is still winding down; new connects and switches must wait.
    connectionState.set("disconnected");
    printState.set("printing");

    await connect();
    expect(h.calls.connect).toEqual([]);
    expect(selectConnectionType("serial")).toBe(false);

    printState.set("idle");
    expect(selectConnectionType("serial")).toBe(true);
  });

  it("reports the unsupported-browser branch without instantiating a client", async () => {
    stubBrowserTransports(false, false);
    detectTransports();

    expect(get(availableTransports)).toMatchObject({ webBluetooth: false, webSerial: false });
    await expect(connect()).rejects.toThrow("No supported connection available");
    expect(get(connectionFailure)).toEqual({ reason: { code: "no-transport" } });
    expect(h.calls.instantiate).toEqual([]);
  });
});

describe("connection ownership across attempts (R1)", () => {
  it("keeps a new same-transport connection alive when the old port reports late", async () => {
    selectConnectionType("serial");
    await connect();
    const first = h.created[0];

    await disconnect();

    await connect();
    const second = h.created[1];
    expect(second).not.toBe(first);
    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("serial printer");

    // The closed port of attempt A and the abandoned SDK client must not
    // reach the new session.
    const secondMeta = get(printerMeta);
    first.emit("disconnect", {});
    first.emit("heartbeat", { data: { batteryPercents: 11 } });
    first.emit("printerinfofetched", { info: {} });
    first.emit("connect", { info: { deviceName: "stale serial", result: ConnectResult.Connected } });

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe("serial printer");
    expect(get(heartbeat)).toBeUndefined();
    expect(get(printerMeta)).toBe(secondMeta);
    expect(second.isConnected()).toBe(true);

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    expect(h.calls.printTask[0].kind).toBe("serial");
    expect(h.calls.printEnd).toBe(1);
  });

  it("does not let late events fill state after a close and before a reconnect", async () => {
    selectConnectionType("serial");
    await connect();
    const first = h.created[0];

    await disconnect();
    expect(get(connectionState)).toBe("disconnected");

    first.emit("heartbeat", { data: { batteryPercents: 99 } });
    first.emit("connect", { info: { deviceName: "stale serial", result: ConnectResult.Connected } });
    first.emit("printerinfofetched", { info: {} });

    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(heartbeat)).toBeUndefined();
    expect(get(printerMeta)).toBeUndefined();
  });

  it("keeps the new connection when the previous session settles late", async () => {
    selectConnectionType("serial");
    await connect();
    const first = h.created[0];
    await disconnect();
    await connect();

    // A late disconnect from the old attempt is already covered above; a late
    // "connect" event on it must be ignored as well.
    first.emit("connect", { info: { deviceName: "late old session", result: ConnectResult.Connected } });
    expect(get(printerName)).toBe("serial printer");
  });
});

describe("serial close reentrancy (R2)", () => {
  it("closes once when disconnect is called again while the close is pending", async () => {
    selectConnectionType("serial");
    await connect();
    h.disconnectDelayMs = 40;

    const first = disconnect();
    const second = disconnect();

    expect(h.calls.disconnect).toEqual(["serial"]);
    expect(get(connectionState)).toBe("disconnecting");

    await connect(); // must not open a second connection during the close
    expect(h.calls.connect).toEqual(["serial"]);
    expect(selectConnectionType("bluetooth")).toBe(false);

    await Promise.all([first, second]);

    expect(h.calls.disconnect).toEqual(["serial"]);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionType)).toBe("serial");

    h.disconnectDelayMs = 0;
    await connect();
    expect(get(connectionState)).toBe("connected");
  });

  it("enters a recoverable error state when the close fails", async () => {
    selectConnectionType("serial");
    await connect();
    h.disconnectError = new Error("close failed");

    await expect(disconnect()).rejects.toThrow("close failed");

    expect(get(connectionState)).toBe("error");
    expect(get(connectionError)).toContain("close failed");
    expect(get(printerName)).toBe("");
    expect(h.calls.startHeartbeat).toEqual([]);
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("Printer not connected");

    await connect(); // blocked until the shutdown is confirmed
    expect(h.calls.connect).toEqual(["serial"]);

    h.disconnectError = null;
    await expect(recoverConnection()).resolves.toBe(true);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(connectionError)).toBe("");

    await connect();
    expect(get(connectionState)).toBe("connected");
    expect(h.calls.connect).toEqual(["serial", "serial"]);
  });
});

describe("dropped handshake (R3)", () => {
  it("does not report a late success and locks new attempts until cleanup", async () => {
    selectConnectionType("serial");
    h.connectDelayMs = 40;

    const first = connect();
    await settle(); // the picker resolves and the SDK handshake starts
    const attemptA = h.created[0];
    attemptA.emit("disconnect", {}); // transport drops while handshaking

    expect(get(connectionState)).toBe("connecting");
    const second = connect(); // repeated click: same operation
    expect(h.calls.connect).toEqual(["serial"]);
    expect(h.calls.instantiate).toEqual(["serial"]);
    expect(selectConnectionType("bluetooth")).toBe(false);

    await Promise.all([first, second]);

    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(connectionError)).toContain("lost during setup");
    expect(get(connectionFailure)).toEqual({ reason: { code: "lost-during-setup" } });
    expect(h.calls.disconnect).toEqual(["serial"]); // the dropped attempt was closed

    h.connectDelayMs = 0;
    await connect();
    expect(get(connectionState)).toBe("connected");
    expect(h.calls.connect).toEqual(["serial", "serial"]);
  });

  it("settles cleanly when the dropped handshake fails late and allows a retry", async () => {
    selectConnectionType("serial");
    h.connectDelayMs = 40;
    h.connectErrors.serial = new Error("handshake failed");

    const first = connect();
    await settle();
    h.created[0].emit("disconnect", {});
    await expect(first).rejects.toThrow("handshake failed");

    expect(get(connectionState)).toBe("disconnected");
    expect(get(printerName)).toBe("");
    expect(get(connectionError)).toContain("handshake failed");

    h.connectDelayMs = 0;
    h.connectErrors.serial = undefined;
    await connect();
    expect(get(connectionState)).toBe("connected");
  });

  it("ignores the old attempt if its cleanup settles after a newer connection", async () => {
    selectConnectionType("serial");
    h.connectDelayMs = 40;

    const first = connect();
    await settle();
    const oldAttempt = h.created[0];
    oldAttempt.emit("disconnect", {});
    await first;

    h.connectDelayMs = 0;
    await connect();
    const currentName = get(printerName);

    // Late events/cleanup of the old session must not clear the new link.
    oldAttempt.emit("disconnect", {});
    oldAttempt.emit("heartbeat", { data: { batteryPercents: 7 } });

    expect(get(connectionState)).toBe("connected");
    expect(get(printerName)).toBe(currentName);
    expect(get(heartbeat)).toBeUndefined();
  });
});

describe("print path on the shared service", () => {
  it("localizes strict image-tone preparation failures before raster and keeps the batch row", async () => {
    await connect();
    h.prepareToneError = new ImageToneRenderError("Image tone canvas could not be created");
    const template = {
      version: "7",
      objects: [{ type: "Barcode", encoding: "CODE128", text: "M01", height: 30 }],
    } as unknown as FabricJson;

    await expect(renderPrintCanvas(template, labelProps("top"))).rejects.toMatchObject({
      name: "Error",
      message: printFailureText("zh_cn", { reason: { code: "image-tone" } }),
      failure: { reason: { code: "image-tone" } },
    });
    expect(h.disposeCount).toBe(1);

    await expect(printBatch(template, labelProps("top"), [
      { sourceRow: 3, values: {}, times: 1, quantity: 1 },
    ])).rejects.toMatchObject({
      name: "Error",
      message: printFailureText("zh_cn", { reason: { code: "image-tone", row: 3 } }),
      failure: { reason: { code: "image-tone", row: 3 } },
    });
    expect(get(printFailure)).toEqual({ reason: { code: "image-tone", row: 3 } });
    expect(printFailureText("en", get(printFailure))).toBe(
      "Row 3: The selected image's contrast, threshold or dither settings could not be processed. "
        + "Printing has been paused; check the printer and paper.",
    );
    expect(h.disposeCount).toBe(2);
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);

    // Once the failure clears, the same call renders normally again.
    h.prepareToneError = null;
    const rendered = await renderPrintCanvas(template, labelProps("top"));
    expect(rendered.width).toBe(13);

    // A later raster-stage tone failure shares the same conversion and row.
    h.previewCanvas = {
      width: 13,
      height: 5,
      getContext: () => ({
        getImageData: () => {
          throw new ImageToneRenderError("Image tone render surface is unavailable");
        },
      }),
    };
    await expect(printBatch(canvasJson, labelProps("top"), [
      { sourceRow: 2, values: {}, times: 1, quantity: 1 },
    ])).rejects.toMatchObject({
      message: printFailureText("zh_cn", { reason: { code: "image-tone", row: 2 } }),
      failure: { reason: { code: "image-tone", row: 2 } },
    });
    expect(get(printFailure)).toEqual({ reason: { code: "image-tone", row: 2 } });
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("rejects invalid barcode data before starting a single label or a later batch row", async () => {
    await connect();
    const template = {
      version: "7",
      objects: [{ type: "Barcode", encoding: "CODE128C", text: "{sku}", height: 64 }],
    } as unknown as FabricJson;
    const batch = rows();
    batch[0].values = { sku: "0012" };
    batch[1].values = { sku: "003" };
    await expect(printBatch(template, labelProps("top"), batch)).rejects.toThrow(/2.*CODE128C/);
    await expect(printLabel(template, labelProps("top"), { variables: { sku: "x" } })).rejects.toThrow(/CODE128C/);
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    await printBatch(template, labelProps("top"), [{ ...batch[0] }, { ...batch[1], quantity: 0 }]);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2]);
  });

  it("keeps the imported barcode reason, start row and code system for a later language change", async () => {
    await connect();
    // The imported label from the reported failure: literal CODE128C data
    // that cannot be encoded. Preflight must fail before any device task.
    const template = {
      version: "7",
      objects: [{ type: "Barcode", encoding: "CODE128C", text: "ABC", height: 30 }],
    } as unknown as FabricJson;
    await expect(printLabel(template, labelProps("top"))).rejects.toThrow(/CODE128C/);

    const failure = get(printFailure);
    expect(failure).toEqual({ reason: { code: "barcode", row: 1, issue: "data", format: "CODE128C" } });
    expect(printFailureText("en", failure)).toBe(
      "Row 1: Invalid CODE128C data. Check the characters, length and any check digit.",
    );
    expect(printFailureText("zh_cn", failure)).toBe(
      "第 1 行：内容不符合 CODE128C 的要求。请检查字符、长度和校验位。",
    );
    // No task or page may have reached the printer.
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it("creates the print task with an explicit single page color and per-row quantities", async () => {
    await connect();
    await printBatch(canvasJson, labelProps("top"), rows(), { density: 2 });

    expect(h.calls.printTask[0].options).toMatchObject({
      totalPages: 3,
      density: 2,
      speed: 1,
      pageColor: PageColorType.SingleColor,
    });
    expect(h.calls.printPage.map((page) => page.quantity)).toEqual([2, 1]);
    expect(h.calls.printPage.map((page) => (page.image as RecordedImage).pageColor))
      .toEqual([PageColorType.SingleColor, PageColorType.SingleColor]);
    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.offProgress).toBe(1);
    expect(get(printState)).toBe("idle");
  });

  it("keeps a grayscale page on the SDK single-color encoding for unsupported tasks", async () => {
    h.taskType = "B1";
    // 64/128 leaves these gray inputs unchanged. Only the last pixel is pure
    // white, so the original single-color task prints every other pixel black.
    h.previewCanvas = grayscaleCanvas(16, 2, x => x * 17);
    await connect();
    await printLabel(canvasJson, labelPropsSize("top", 16, 2), {
      postProcess: "grayscale",
      contrast: 64,
      brightness: 128,
    });

    expect(h.calls.printTask[0].options).toMatchObject({
      totalPages: 1,
      pageColor: PageColorType.SingleColor,
    });
    const image = printedImage(0);
    expect(image).toMatchObject({ pageColor: PageColorType.SingleColor, cols: 16, rows: 2 });
    const pixels = pixelsRow(image)!;
    expect(pixels.rowDataGray).toBeUndefined();
    expect(Array.from(pixels.rowDataBlack!)).toEqual([0xff, 0xfe]);
    expect(pixels.repeat).toBe(2);
  });

  it("sends a grayscale batch as SDK grayscale pages when the task supports it", async () => {
    h.taskType = "D110M_V4";
    h.previewCanvas = grayscaleCanvas(16, 2, x => x * 17);
    await connect();
    await printBatch(canvasJson, labelPropsSize("top", 16, 2), rows(), {
      postProcess: "grayscale",
      contrast: 64,
      brightness: 128,
    });

    expect(h.calls.printTask[0].options).toMatchObject({
      totalPages: 3,
      pageColor: PageColorType.Grayscale,
    });
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 1]);
    expect(h.calls.printPage.map(page => (page.image as RecordedImage).pageColor))
      .toEqual([PageColorType.Grayscale, PageColorType.Grayscale]);
    const image = printedImage(0);
    expect(image).toMatchObject({ pageColor: PageColorType.Grayscale, cols: 16, rows: 2 });
    const pixels = image.rowsData.filter(row => row.dataType === "pixels");
    expect(pixels).toHaveLength(1);
    // Two identical rows are one SDK row packet with repeat 2; each byte holds
    // two 4-bit levels, high nibble first, exactly as SDK colorToGrayLevel.
    expect(pixels[0].repeat).toBe(2);
    expect(pixels[0].rowDataBlack).toBeUndefined();
    expect(Array.from(pixels[0].rowDataGray!)).toEqual([254, 220, 186, 152, 118, 84, 50, 16]);
    expect(pixels[0].grayPixelsCount).toBe(15);
  });

  it("preserves both edge shades and blank padding on a left-fed grayscale page", async () => {
    h.taskType = "D110M_V4";
    h.previewCanvas = grayscaleCanvas(13, 5, (x, y) => {
      if (x === 12 && y === 4) return 17;
      if (x === 12 && y === 0) return 119;
      return 255;
    });
    await connect();
    await printLabel(canvasJson, labelPropsSize("left", 13, 5), {
      postProcess: "grayscale",
      contrast: 64,
      brightness: 128,
    });

    const image = printedImage(0);
    expect(image).toMatchObject({ pageColor: PageColorType.Grayscale, cols: 8, rows: 13 });
    const ink = image.rowsData.filter(row => row.dataType === "pixels");
    expect(ink).toHaveLength(1);
    expect(ink[0]).toMatchObject({ rowNumber: 12, repeat: 1, grayPixelsCount: 2 });
    // Five source dots (E, 0, 0, 0, 8), then three blank dots to fill the byte-aligned width.
    expect(Array.from(ink[0].rowDataGray!)).toEqual([0xe0, 0x00, 0x80, 0x00]);
  });

  it("splits red and black into the real SDK double-color planes", async () => {
    h.taskType = "B1";
    const firstRow: Array<[number, number, number]> = [
      [0, 0, 0], [255, 0, 0], [255, 255, 255], [200, 60, 50],
      [255, 120, 120], [100, 100, 100], [139, 139, 139], [140, 140, 140],
      [255, 160, 160], [255, 100, 100], [128, 0, 0], [0, 0, 255],
      [0, 255, 0], [220, 40, 40], [90, 90, 90], [255, 255, 255],
    ];
    h.previewCanvas = colorCanvas(16, 2, (x, y) => y === 0
      ? firstRow[x]
      : x < 8 ? [0, 0, 0] : [255, 0, 0]);
    await connect();
    await printLabel(canvasJson, labelPropsSize("top", 16, 2), {
      postProcess: "threshold_rb",
      threshold: 140,
      thresholdRed: 100,
    });

    expect(h.calls.printTask[0].options).toMatchObject({
      totalPages: 1,
      pageColor: PageColorType.DoubleColor,
    });
    const image = printedImage(0);
    expect(image).toMatchObject({ pageColor: PageColorType.DoubleColor, cols: 16, rows: 2 });
    const pixels = image.rowsData.filter(row => row.dataType === "pixels");
    expect(pixels).toHaveLength(2);
    // Dark red stays red (x3), light red is still red (x4), the r-g boundary
    // is strict (x8 is white), and non-red dark pixels stay black (x11).
    // Black and red are separate planes, so neither colour is lost.
    expect(Array.from(pixels[0].rowDataBlack!)).toEqual([0x86, 0x12]);
    expect(Array.from(pixels[0].rowDataRed!)).toEqual([0x58, 0x64]);
    expect(pixels[0].blackPixelsCount).toBe(5);
    expect(pixels[0].redPixelsCount).toBe(6);
    expect(Array.from(pixels[1].rowDataBlack!)).toEqual([0xff, 0x00]);
    expect(Array.from(pixels[1].rowDataRed!)).toEqual([0x00, 0xff]);
  });

  it("uses the plain threshold instead of red/black when the task lacks double color", async () => {
    h.taskType = "D110";
    // Under red/black, (255,120,120) is red; under the plain threshold its
    // luminance (about 160) is above 140, so it must become white. Logging it
    // on the black plane would prove the unsupported mode leaked through.
    h.previewCanvas = colorCanvas(8, 1, x =>
      x === 0 ? [0, 0, 0] : x === 1 ? [255, 120, 120] : [255, 255, 255]);
    await connect();
    await printLabel(canvasJson, labelPropsSize("top", 8, 1), {
      postProcess: "threshold_rb",
      threshold: 140,
      thresholdRed: 100,
    });

    expect(h.calls.printTask[0].options).toMatchObject({
      totalPages: 1,
      pageColor: PageColorType.SingleColor,
    });
    const image = printedImage(0);
    expect(image).toMatchObject({ pageColor: PageColorType.SingleColor, cols: 8, rows: 1 });
    const pixels = pixelsRow(image)!;
    expect(Array.from(pixels.rowDataBlack!)).toEqual([0x80]);
    expect(Array.from(pixels.rowDataRed!)).toEqual([0x00]);
  });

  it("keeps grayscale invert, mirror and the inner offset in NiimBlue order", async () => {
    h.taskType = "D110M_V4";
    // 0 -> 32 -> ... -> 224. Invert first turns only the pure black first
    // pixel white; mirror moves it to the right edge and the +1 inner offset
    // then clips it, leaving a white fill column on the left.
    h.previewCanvas = grayscaleCanvas(8, 1, x => x * 32);
    await connect();
    await printLabel(canvasJson, {
      ...labelPropsSize("top", 8, 1),
      offset: { x: 1, y: 0, offsetType: "inner" },
    }, {
      postProcess: "grayscale",
      contrast: 64,
      brightness: 128,
      postProcessInvert: true,
      postProcessMirror: true,
    });

    const pixels = pixelsRow(printedImage(0))!;
    expect(Array.from(pixels.rowDataGray!)).toEqual([15, 255, 255, 255]);
  });

  it("replaces an out-of-range explicit density with the current model default", async () => {
    await connect();
    const meta = get(printerMeta)!;
    printerMeta.set({ ...meta, densityMin: 6, densityMax: 15, densityDefault: 10 });

    await printBatch(canvasJson, labelProps("top"), rows(), { density: 2 });

    expect(h.calls.printTask[0].options).toMatchObject({ density: 10 });
    expect(h.calls.printEnd).toBe(1);
  });

  it("uses the validated device default for a print without explicit density", async () => {
    await connect();
    const meta = get(printerMeta)!;
    printerMeta.set({ ...meta, densityMin: 1, densityMax: 20, densityDefault: 15 });

    await printLabel(canvasJson, labelProps("top"));

    expect(h.calls.printTask[0].options).toMatchObject({ density: 15 });
    expect(h.calls.printEnd).toBe(1);
  });

  it("sends the selected slow speed to a D110M_V4 single label and batch task", async () => {
    h.taskType = "D110M_V4";
    await connect();
    await printLabel(canvasJson, labelProps("top"), { speed: 0 });
    await printBatch(canvasJson, labelProps("top"), rows(), { speed: 0 });

    expect(h.calls.printTask.map(task => [task.name, task.options.speed]))
      .toEqual([["D110M_V4", 0], ["D110M_V4", 0]]);
    expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([1, 3]);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([1, 2, 1]);
  });

  it("keeps the original speed 1 on a task that does not support speed", async () => {
    h.taskType = "B1";
    await connect();
    await printLabel(canvasJson, labelProps("top"), { speed: 0 });
    await printBatch(canvasJson, labelProps("top"), rows(), { speed: 0 });

    expect(h.calls.printTask.map(task => task.options.speed)).toEqual([1, 1]);
  });

  it("defaults an omitted label type to WithGaps and forwards the selected type including Invalid 0", async () => {
    await connect();
    await printLabel(canvasJson, labelProps("top"));
    await printLabel(canvasJson, labelProps("top"), { labelType: LabelType.Continuous });
    await printBatch(canvasJson, labelProps("top"), rows(), { labelType: LabelType.Invalid });

    expect(h.calls.printTask.map(task => task.options.labelType))
      .toEqual([LabelType.WithGaps, LabelType.Continuous, LabelType.Invalid]);
    expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([1, 1, 3]);
  });

  it("uses an explicitly selected print task for the SDK task, capabilities and finishing", async () => {
    // The connected model reports D110, but the employee selected D110M_V4.
    h.taskType = "D110";
    await connect();
    await printLabel(canvasJson, labelProps("top"), {
      printTaskName: "D110M_V4",
      speed: 0,
      postProcess: "grayscale",
    });
    await printBatch(canvasJson, labelProps("top"), rows(), {
      printTaskName: "D110M_V4",
      speed: 0,
      postProcess: "threshold_rb",
    });

    expect(h.calls.printTask.map(task => task.name)).toEqual(["D110M_V4", "D110M_V4"]);
    // Capability-bound options follow the selected task, not the connected one.
    expect(h.calls.printTask.map(task => task.options.speed)).toEqual([0, 0]);
    expect(h.calls.printTask.map(task => task.options.pageColor))
      .toEqual([PageColorType.Grayscale, PageColorType.DoubleColor]);
    expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([1, 3]);
    // Task-specific finishing above is selected by the same effective name.
    expect(h.calls.printEnd).toBe(2);
  });

  it("keeps the connected task and legacy D110 fallback when no task is selected", async () => {
    h.taskType = "D110";
    await connect();
    await printLabel(canvasJson, labelProps("top"), { speed: 0 });
    expect(h.calls.printTask[0]).toMatchObject({
      name: "D110",
      options: { speed: 1, pageColor: PageColorType.SingleColor },
    });

    // An unknown value from an older caller is ignored rather than sent.
    await printLabel(canvasJson, labelProps("top"), { printTaskName: "B2" as never });
    expect(h.calls.printTask[1].name).toBe("D110");
  });

  it("auto-selects the SDK task from live model metadata and protocol before printing", async () => {
    // P1-137 / D04: exercise the real SDK model library and routing from the
    // connected model through the same getPrintTaskType() call the service
    // uses, instead of passing a task to printLabel. This joins metadata,
    // protocol precedence, the resulting density default and the actual SDK
    // task call in one representative path.
    h.useModelTaskRouting = true;
    h.modelId = 2320; // D110_M
    h.protocolVersion = 4;
    await connect();
    await printLabel(canvasJson, labelProps("top"));
    expect(h.calls.printTask[0]).toMatchObject({
      name: "D110M_V4",
      options: { density: 3, speed: 1, pageColor: PageColorType.SingleColor },
    });
    // D110_M recommends left, but the explicit label direction remains
    // authoritative: a 13x5 top label encodes as 16x5, like the SDK baseline.
    const firstImage = h.calls.printPage[0].image as RecordedImage;
    expect({ cols: firstImage.cols, rows: firstImage.rows }).toEqual({ cols: 16, rows: 5 });

    await disconnect();
    h.modelId = 512; // D11 protocol 1 has its own D110 rule.
    h.protocolVersion = 1;
    await connect();
    await printLabel(canvasJson, labelProps("top"));
    expect(h.calls.printTask[1]).toMatchObject({
      name: "D110",
      options: { density: 2, speed: 1, pageColor: PageColorType.SingleColor },
    });

    await disconnect();
    h.modelId = 65535; // unknown model id: the SDK has no metadata.
    h.protocolVersion = 4;
    await connect();
    await printLabel(canvasJson, labelProps("top"));
    // Auto detection yields no task, so the legacy call keeps the D110
    // fallback and the generic density range.
    expect(h.calls.printTask[2]).toMatchObject({
      name: "D110",
      options: { density: 3, speed: 1, pageColor: PageColorType.SingleColor },
    });
  });

  it("encodes swapped 136x472 top pixels with 8-dot columns", async () => {
    h.previewCanvas = previewCanvas(136, 472);
    await connect();
    await printBatch(canvasJson, labelPropsSize("top", 136, 472), [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }]);

    const image = printedImage(0);
    expect(image.cols).toBe(136);
    expect(image.rows).toBe(472);
  });

  it("encodes swapped 472x136 left pixels with the same 8-dot columns", async () => {
    h.previewCanvas = previewCanvas(472, 136);
    await connect();
    await printBatch(canvasJson, labelPropsSize("left", 472, 136), [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }]);

    const image = printedImage(0);
    expect(image.cols).toBe(136);
    expect(image.rows).toBe(472);
  });

  it("encodes the unfolded cable page once, excluding the tail in single and batch frames", async () => {
    h.previewCanvas = grayscaleCanvas(600, 200, (x, y) => y === 100 && (x === 1 || x === 302 || x === 316 || x === 590) ? 0 : 255);
    const stock: LabelProps = {
      ...labelPropsSize("top", 304, 200), shape: "rounded_rect", split: "horizontal", splitParts: 2, tailPos: "right",
      preprint: { version: 2, widthMm: 38, heightMm: 25, shape: "rounded_rect", cornerRadiusMm: 1,
        name: "Cable", source: "test.png", pixelWidth: 452, pixelHeight: 297, edge: "original", checksum: "00000000",
        cable: { fold: "horizontal", foldMm: 12.5, printedFold: true, tailSide: "right", tailMm: 37 } },
    };
    await connect();
    await printLabel(canvasJson, stock);
    await printBatch(canvasJson, stock, rows());
    expect(h.calls.printPage).toHaveLength(3);
    for (const index of [0, 1, 2]) {
      const image = printedImage(index);
      expect([image.cols, image.rows]).toEqual([600, 200]);
      const row = pixelsRow(image)!;
      expect(row.rowNumber).toBe(100);
      const bits = Array(75).fill(0);
      bits[0] = 0x40;
      bits[37] = 0x02;
      expect([...row.rowDataBlack!]).toEqual(bits);
    }
    expect(stock.size).toEqual({ width: 304, height: 200 });
  });

  it("keeps a lower tail blank in the encoded single and batch frames without shortening the body", async () => {
    h.previewCanvas = grayscaleCanvas(304, 440, (x, y) => x === 152 && (y === 199 || y === 205 || y === 431) ? 0 : 255);
    const stock: LabelProps = {
      ...labelPropsSize("top", 304, 200), shape: "rounded_rect", split: "horizontal", splitParts: 2, tailPos: "bottom",
      preprint: { version: 3, widthMm: 38, heightMm: 25, shape: "rounded_rect", cornerRadiusMm: 1,
        name: "Bottom", source: "sample.png", pixelWidth: 449, pixelHeight: 296, edge: "manual", checksum: "00000000",
        cable: { fold: "horizontal", foldMm: 12.5, printedFold: true, tailSide: "bottom", tailMm: 30, artwork: "body" } },
    };
    await connect();
    await printLabel(canvasJson, stock);
    await printBatch(canvasJson, stock, rows());
    expect(h.calls.printPage).toHaveLength(3);
    for (const index of [0, 1, 2]) {
      const image = printedImage(index);
      expect([image.cols, image.rows]).toEqual([304, 440]);
      expect(image.rowsData.filter(row => row.dataType === "pixels").map(row => row.rowNumber)).toEqual([199]);
      const bits = Array(38).fill(0);
      bits[19] = 0x80;
      expect([...pixelsRow(image)!.rowDataBlack!]).toEqual(bits);
    }
    expect(stock.size).toEqual({ width: 304, height: 200 });
  });

  it("applies the preprinted stock corner to single and batch output before encoding", async () => {
    // Only the two simulated foreground dots can contribute ink. (3,3) is
    // inside the old 10-dot radius but outside this sheet's 15-dot radius.
    h.previewCanvas = grayscaleCanvas(64, 32, (x, y) => y === 3 && (x === 3 || x === 26) ? 0 : 255);
    const stock: LabelProps = {
      ...labelPropsSize("top", 64, 32), shape: "rounded_rect",
      preprint: { version: 1, widthMm: 8, heightMm: 4, shape: "rounded_rect", cornerRadiusMm: 1.875,
        name: "Guide", source: "guide.png", pixelWidth: 80, pixelHeight: 40, edge: "original", checksum: "00000000" },
    };
    await connect();
    await printLabel(canvasJson, stock);
    await printBatch(canvasJson, stock, rows());
    await printLabel(canvasJson, { ...stock, preprint: undefined });
    expect(h.calls.printPage).toHaveLength(4);
    for (const i of [0, 1, 2, 3]) {
      const row = pixelsRow(printedImage(i))!;
      expect([row.rowNumber, ...row.rowDataBlack!]).toEqual([3, i === 3 ? 0x10 : 0, 0, 0, 0x20, 0, 0, 0, 0]);
    }
  });

  it("sends new labels top first for single and batch jobs without changing old downward artwork", async () => {
    await connect();
    const old = { ...labelProps("top"), reverseFeed: true };
    const fresh = freshBlankLabelFromRoll(old);
    expect(fresh.size).toEqual(old.size);
    await printLabel(canvasJson, fresh);
    await printBatch(canvasJson, fresh, rows());
    await printLabel(canvasJson, old);
    // The off-centre dot (2,1) on a 13x5 sheet turns to (10,3) only
    // for the old bottom-first label. Three padding bits stay on the right.
    expect(h.calls.printPage).toHaveLength(4);
    for (const i of [0, 1, 2, 3]) {
      const image = printedImage(i);
      expect([image.cols, image.rows]).toEqual([16, 5]);
      const row = pixelsRow(image)!;
      expect([row.rowNumber, ...row.rowDataBlack!]).toEqual(i === 3 ? [3, 0, 0x20] : [1, 0x20, 0]);
    }
  });

  it("encodes a 13x5 label for print direction top as the SDK baseline", async () => {
    await connect();
    await printBatch(canvasJson, labelProps("top"), [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }]);

    const image = printedImage(0);
    expect(image.pageColor).toBe(PageColorType.SingleColor);
    expect(image.cols).toBe(16);
    expect(image.rows).toBe(5);

    const row = pixelsRow(image);
    expect(row?.rowNumber).toBe(1);
    expect(Array.from(row?.rowDataBlack ?? [])).toEqual([0x20, 0x00]);
  });

  it("encodes the same label for print direction left as the SDK baseline", async () => {
    await connect();
    await printBatch(canvasJson, labelProps("left"), [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }]);

    const image = printedImage(0);
    expect(image.pageColor).toBe(PageColorType.SingleColor);
    expect(image.cols).toBe(8);
    expect(image.rows).toBe(13);

    const row = pixelsRow(image);
    expect(row?.rowNumber).toBe(2);
    expect(Array.from(row?.rowDataBlack ?? [])).toEqual([0x10]);
  });

  it("tracks packet transfer separately from a D11 page awaiting confirmation", async () => {
    h.taskType = "D11_V1";
    let sending: number | null = null;
    let awaitingPage = -1;
    h.onPrintPage = (client) => {
      client.emit("printpacketprogress", { progress: 45 });
      sending = get(printSendProgress);
      setTimeout(() => {
        awaitingPage = get(printProgress);
        client.emit("packetreceived", {
          packet: { command: ResponseCommandId.In_PrinterPageIndex, data: new Uint8Array([0, 1]) },
        });
      }, 0);
    };
    await connect();
    await printLabel(canvasJson, labelProps("top"));
    expect([sending, awaitingPage]).toEqual([45, 0]);
    h.created[0].emit("printpacketprogress", { progress: 90 });
    expect(get(printSendProgress)).toBeNull();
  });

  it("accepts D11_V1 page index delivered with the page ACK", async () => {
    h.taskType = "D11_V1";
    h.onPrintPage = (client) => {
      client.emit("packetreceived", {
        packet: { command: ResponseCommandId.In_PrinterPageIndex, data: new Uint8Array([0, 1]) },
      });
    };
    await connect();

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });

    expect(h.calls.status).toBe(0);
    expect(h.calls.printEnd).toBe(1);
    expect(get(printState)).toBe("idle");
    expect(get(printError)).toBe("");
  });

  it("cancels a D11_V1 page wait without accepting a later page", async () => {
    h.taskType = "D11_V1";
    h.onPrintPage = () => {
      setTimeout(() => cancelPrint(), 0);
    };
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toBeInstanceOf(PrintCancelledError);

    expect(h.calls.printEnd).toBe(1);
    expect(get(printState)).toBe("idle");
    // Raw diagnostic text stays available for the print dialog and logs.
    expect(get(printError)).toMatch(/^print cancelled\..*check the paper.*reconnect/i);

    // The app sentence and the recovery step are tagged by source, so the
    // property panel can switch between English and Simplified Chinese.
    const failure = get(printFailure);
    expect(failure).toEqual({ reason: { code: "cancelled" }, recovery: "page-unconfirmed" });
    expect(printFailureText("en", failure)).toBe(get(printError));
    expect(printFailureText("zh_cn", failure)).toBe(
      "已取消打印。无法确认打印机是否完成该页。纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
    );
  });

  it("keeps an unknown D11 cleanup error verbatim after the app cancellation reason", async () => {
    h.taskType = "D11_V1";
    h.onPrintPage = () => {
      setTimeout(() => cancelPrint(), 0);
    };
    h.calls.printEndError = new Error("SDK rejected packet 0x1f: CRC mismatch");
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toBeInstanceOf(PrintCancelledError);

    const failure = get(printFailure);
    expect(failure).toEqual({
      reason: { code: "cancelled" },
      next: {
        detail: "SDK rejected packet 0x1f: CRC mismatch",
        recovery: "page-unconfirmed",
      },
    });
    // The device text is not translated, and the app reason precedes it in
    // the same order as the reported failure.
    const zh = printFailureText("zh_cn", failure);
    expect(zh.startsWith("已取消打印。")).toBe(true);
    expect(zh).toContain("SDK rejected packet 0x1f: CRC mismatch");
    expect(zh).not.toContain("Print cancelled");
    expect(printFailureText("en", failure)).toBe(get(printError));
    expect(get(printError)).toContain("SDK rejected packet 0x1f: CRC mismatch");
  });

  it("blocks an unconfirmed D11_V1 session until a fresh connection", async () => {
    h.taskType = "D11_V1";
    h.onPrintPage = () => {
      setTimeout(() => cancelPrint(), 0);
    };
    await connect();
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toBeInstanceOf(PrintCancelledError);
    const tasksBefore = h.calls.printTask.length;

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow(D11_PAGE_RECOVERY_MESSAGE);
    expect(h.calls.printTask).toHaveLength(tasksBefore);
    expect(get(printError)).toBe(D11_PAGE_RECOVERY_MESSAGE);

    await disconnect();
    await connect();
    h.taskType = "D11_V1";
    h.onPrintPage = (client) => {
      client.emit("packetreceived", {
        packet: { command: ResponseCommandId.In_PrinterPageIndex, data: new Uint8Array([0, 1]) },
      });
    };
    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    expect(h.calls.printTask).toHaveLength(tasksBefore + 1);
    expect(get(printError)).toBe("");
  });

  it("emits one printend event only after B21_V1 busy clears", async () => {
    h.taskType = "B21_V1";
    h.calls.printEndResults = [false, true];
    await connect();
    getClient()?.on("printend", () => {
      h.calls.printEndEvents += 1;
    });

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });

    expect(h.calls.printEnd).toBe(2);
    expect(h.calls.printEndEvents).toBe(1);
  });

  it("stops a disconnected B21_V1 wait without sending cleanup to the lost session", async () => {
    h.taskType = "B21_V1";
    h.onPrintPage = (client) => client.unplug();
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toBeInstanceOf(PrintDisconnectedError);

    expect(h.calls.printEnd).toBe(0);
    expect(h.calls.startHeartbeat).toEqual([]);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printState)).toBe("idle");
    expect(get(printError)).toContain("disconnected");
  });

  it("blocks an unsafe next B21_V1 print until a new session", async () => {
    h.taskType = "B21_V1";
    h.calls.printEndError = new Error("packet timeout");
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow(/packet timeout/);
    const tasksBefore = h.calls.printTask.length;
    const endsBefore = h.calls.printEnd;
    expect(get(printError)).toContain("did not confirm");

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(h.calls.printTask).toHaveLength(tasksBefore);
    expect(h.calls.printEnd).toBe(endsBefore);
    expect(get(printError)).toBe(PRINT_RECOVERY_MESSAGE);

    await disconnect();
    h.calls.printEndError = null;
    await connect();
    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    expect(h.calls.printTask).toHaveLength(tasksBefore + 1);
    expect(h.calls.printEnd).toBe(endsBefore + 1);
    expect(get(printError)).toBe("");
  });

  it("keeps a cancelled B21_V1 wait cancelled without a cleanup send", async () => {
    h.taskType = "B21_V1";
    h.onPrintPage = () => cancelPrint();
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toBeInstanceOf(PrintCancelledError);

    expect(h.calls.printEnd).toBe(0);
    expect(get(printState)).toBe("idle");
    expect(get(printError)).toBe("");
  });

  it("keeps the library wait semantics for B21_V1 instead of the status poll", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    h.taskType = "B21_V1";
    await connect();

    await printLabel(canvasJson, labelProps("top"), { quantity: 1 });

    expect(h.calls.status).toBe(0);
    expect(h.calls.printPage).toHaveLength(1);
    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.startHeartbeat).toEqual(["bluetooth"]);
  });
});

describe("print cleanup on the shared service", () => {
  it("ends the task once, restores the heartbeat and reports a send failure", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    h.printPageError = new Error("send failed");
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 })).rejects.toThrow("send failed");

    expect(h.calls.printPage).toHaveLength(1);
    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.startHeartbeat).toEqual(["bluetooth"]);
    expect(h.calls.offProgress).toBe(1);
    expect(get(printError)).toBe("Error: send failed");
    expect(get(printState)).toBe("idle");
  });

  it("stops on cancel, ends the task once and does not report an error", async () => {
    expect(selectConnectionType("bluetooth")).toBe(true);
    h.statusPage = 0;
    await connect();

    const promise = printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    await delay(50);
    cancelPrint();

    await expect(promise).rejects.toBeInstanceOf(PrintCancelledError);
    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.startHeartbeat).toEqual(["bluetooth"]);
    expect(h.calls.offProgress).toBe(1);
    expect(get(printError)).toBe("");
    expect(get(printState)).toBe("idle");
  });

  it("rejects a second task without taking the first task's cancel handle", async () => {
    h.statusPage = 0;
    await connect();
    const startRevision = get(printStartRevision);

    const first = printLabel(canvasJson, labelProps("top"), { quantity: 1 });
    await delay(50);
    expect(get(printState)).not.toBe("idle");
    expect(get(printStartRevision)).toBe(startRevision + 1);

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow("A print is already in progress.");
    expect(get(printStartRevision)).toBe(startRevision + 1);
    expect(h.calls.printTask).toHaveLength(1);

    // The first task still owns cancellation; the rejected second call never
    // replaced its abort handle or sent a printer task.
    cancelPrint();
    await expect(first).rejects.toBeInstanceOf(PrintCancelledError);
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printEnd).toBe(1);
    expect(get(printState)).toBe("idle");
  });

  it("does not restart heartbeats when the transport is lost during printing", async () => {
    h.onPrintPage = (client) => client.unplug();
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toBeInstanceOf(PrintDisconnectedError);

    expect(h.calls.printEnd).toBe(1);
    expect(h.calls.startHeartbeat).toEqual([]);
    expect(get(connectionState)).toBe("disconnected");
    expect(get(printState)).toBe("idle");
    expect(get(printError)).toContain("disconnected");
  });

  it("renders the D11 page wait timeout as an app reason, not device text", async () => {
    h.taskType = "D11_V1";
    await connect();
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    try {
      const pending = printLabel(canvasJson, labelProps("top"), { quantity: 1 })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(8_100);
      const error = await pending;

      // The raw diagnostics stay in the English log/dialog text and the
      // structured failure carries the app-owned wait and its target page.
      expect((error as Error).message).toContain("Timeout waiting print status");
      const failure = get(printFailure);
      expect(failure).toEqual({
        reason: { code: "page-status-timeout", expected: 1 },
        recovery: "page-unconfirmed",
      });
      expect(printFailureText("zh_cn", failure)).toBe(
        "等待打印状态超时（等待第 1 页）。无法确认打印机是否完成该页。"
          + "纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
      );
      expect(get(printError)).toContain("Timeout waiting print status");
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders a stalled D110M_V4 page with the target page and reported status", async () => {
    h.taskType = "D110M_V4";
    h.statusPage = 0;
    await connect();
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    try {
      const pending = printLabel(canvasJson, labelProps("top"), { quantity: 1 })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20_600);
      await pending;

      const failure = get(printFailure);
      expect(failure).toEqual({
        reason: { code: "page-status-stall", expected: 1, page: 0, print: 100, feed: 100 },
      });
      expect(printFailureText("en", failure))
        .toBe("Printer did not confirm page 1 (stuck at page 0, print 100%, feed 100%).");
      expect(printFailureText("zh_cn", failure))
        .toBe("打印机未确认第 1 页（停在页 0，打印 100%，进纸 100%）。");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stores the forced reconnect with an unknown ordinary PrintEnd and reuses it on retry", async () => {
    h.taskType = "D110M_V4";
    h.calls.taskPrintEndError = new Error("Simulated receive failure");
    await connect();

    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow(/Simulated receive failure/);

    // The raw diagnostic keeps the device sentence and the recovery steps;
    // the stored failure must carry the same recovery for a later render.
    expect(get(printError)).toContain("Simulated receive failure");
    expect(get(printError)).toContain("Disconnect and reconnect the printer before starting another print.");
    const failure = get(printFailure);
    expect(failure).toEqual({
      reason: { code: "end-unconfirmed-cause", detail: "Simulated receive failure" },
      recovery: "check-paper-reconnect",
    });
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("Simulated receive failure");
    expect(zh).toContain("请核对纸面。再次打印前请断开并重连打印机。");

    // The same connection stays blocked, but the repeat explains what to do.
    const tasksBefore = h.calls.printTask.length;
    const endsBefore = h.calls.printEnd;
    await expect(printLabel(canvasJson, labelProps("top"), { quantity: 1 }))
      .rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(h.calls.printTask).toHaveLength(tasksBefore);
    expect(h.calls.printEnd).toBe(endsBefore);
    expect(get(printError)).toBe(PRINT_RECOVERY_MESSAGE);
    expect(get(printFailure)).toEqual(failure);
    expect(printFailureText("zh_cn", get(printFailure))).toContain("再次打印前请断开并重连打印机。");
  });
});

describe("print offsets in the shared raster path", () => {
  const offsetProps = (
    printDirection: LabelProps["printDirection"],
    offset: NonNullable<LabelProps["offset"]>,
  ): LabelProps => ({
    ...labelProps(printDirection),
    offset,
  });

  it("encodes an inner offset without changing the raster dimensions", async () => {
    await connect();
    await printBatch(canvasJson, offsetProps("top", { x: 1, y: 1, offsetType: "inner" }), [
      { sourceRow: 1, values: {}, times: 1, quantity: 1 },
    ]);

    const image = printedImage(0);
    expect(image.cols).toBe(16);
    expect(image.rows).toBe(5);
  });

  it("encodes an outer expansion before SDK alignment", async () => {
    await connect();
    await printBatch(canvasJson, offsetProps("top", { x: 2, y: 1, offsetType: "outer" }), [
      { sourceRow: 1, values: {}, times: 1, quantity: 1 },
    ]);

    const image = printedImage(0);
    expect(image.cols).toBe(16);
    expect(image.rows).toBe(6);
  });

  it("sends both rows of a two-row batch with the label offset", async () => {
    await connect();
    await printBatch(canvasJson, offsetProps("left", { x: -2, y: 2, offsetType: "outer" }), rows());

    expect(h.calls.printPage).toHaveLength(2);
    expect(printedImage(0).cols).toBe(8);
    expect(printedImage(0).rows).toBe(15);
    expect(printedImage(1).cols).toBe(8);
    expect(printedImage(1).rows).toBe(15);
  });

  it("rejects unsafe rasters before preview allocation and either device entry, then accepts a valid retry", async () => {
    await connect();
    const invalid: LabelProps[] = [
      { ...offsetProps("left", { x: 1, y: 0, offsetType: "outer" }), size: { width: 0.5, height: 96 } },
      { dpmm: 8, printDirection: "top", size: { width: 10_000, height: 10_000 } },
      { ...offsetProps("top", { x: -1, y: 0, offsetType: "inner" }), size: { width: 16_384, height: 16_384 } },
      { ...offsetProps("left", { x: 1, y: 0, offsetType: "outer" }), size: { width: 10_000, height: 5_000 } },
    ];
    for (const props of invalid) {
      await expect(renderPrintCanvas(canvasJson, props)).rejects.toThrow(/pixel/);
      await expect(printLabel(canvasJson, props)).rejects.toThrow(/pixel/);
      await expect(printBatch(canvasJson, props, rows())).rejects.toThrow(/pixel/);
      expect(get(printError)).toMatch(/pixel/);
    }
    expect(h.renderAllocations).toBe(0);
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    expect(get(printState)).toBe("idle");

    h.previewCanvas = previewCanvas(1, 5);
    await printLabel(canvasJson, { dpmm: 8, printDirection: "top", size: { width: 1.75, height: 5 } });
    expect(printedImage(0)).toMatchObject({ cols: 8, rows: 5 });
  });

  it("refuses an invalid offset before creating a print task or page", async () => {
    await connect();
    await expect(printLabel(
      canvasJson,
      offsetProps("top", { x: 20_000, y: 0, offsetType: "outer" }),
      { quantity: 1 },
    )).rejects.toThrow("beyond the 16384 px limit");

    expect(get(printError)).toContain("beyond the 16384 px limit");
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    expect(get(printState)).toBe("idle");
  });
});

describe("temporary offset parity sample", () => {
  it("encodes top 10x5 with outer y=2 as 7 rows", async () => {
    h.previewCanvas = previewCanvas(10, 5);
    await connect();
    await printBatch(
      canvasJson,
      { printDirection: "top", dpmm: 8, size: { width: 10, height: 5 }, offset: { x: 0, y: 2, offsetType: "outer" } },
      [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }],
    );

    const image = printedImage(0);
    expect(image.cols).toBe(16);
    expect(image.rows).toBe(7);
    expect(h.calls.printEnd).toBe(1);
  });
});

describe("fractional label raster boundaries", () => {
  it("uses the integer raster size for a fractional label and sends it", async () => {
    h.previewCanvas = previewCanvas(16_383, 5);
    await connect();
    await printBatch(
      canvasJson,
      { printDirection: "left", dpmm: 8, size: { width: 16_383.9, height: 5 }, offset: { x: 1, y: 0, offsetType: "outer" } },
      [{ sourceRow: 1, values: {}, times: 1, quantity: 1 }],
    );

    expect(h.calls.printPage).toHaveLength(1);
    expect(printedImage(0).cols).toBe(8);
    expect(printedImage(0).rows).toBe(16_384);
    expect(h.calls.printEnd).toBe(1);
  });

  it("sends a two-row batch at the fractional-width boundary", async () => {
    h.previewCanvas = previewCanvas(16_383, 5);
    await connect();
    await printBatch(
      canvasJson,
      { printDirection: "left", dpmm: 8, size: { width: 16_383.9, height: 5 }, offset: { x: 1, y: 0, offsetType: "outer" } },
      rows(),
    );

    expect(h.calls.printPage).toHaveLength(2);
    expect(printedImage(0).cols).toBe(8);
    expect(printedImage(0).rows).toBe(16_384);
    expect(printedImage(1).cols).toBe(8);
    expect(printedImage(1).rows).toBe(16_384);
    expect(h.calls.printEnd).toBe(1);
  });

  it("rejects the next integer boundary before a task is created", async () => {
    h.previewCanvas = previewCanvas(16_384, 5);
    await connect();
    await expect(printLabel(
      canvasJson,
      { printDirection: "left", dpmm: 8, size: { width: 16_384, height: 5 }, offset: { x: 1, y: 0, offsetType: "outer" } },
      { quantity: 1 },
    )).rejects.toThrow("16385");
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    expect(get(printState)).toBe("idle");
  });
});

it("sends the serial plan as three two-copy pages and refuses partial or reordered submissions", async () => {
  const { printSequence, sequencePlan } = await import("$/utils/batch_data");
  const preprocess = await import("$/utils/canvas_preprocess");
  const render = vi.spyOn(preprocess, "canvasPreprocess");
  try {
    await connect();
    const serial = { start: "0001", prefix: "ZC-", suffix: "-A", step: "2", count: "3" };
    const doc = { version: "7", objects: [{ type: "Textbox", labelDeskSequence: serial }] } as unknown as FabricJson;
    const plan = sequencePlan(printSequence(doc)!, 2);
    await expect(printLabel(doc, labelProps("top"))).rejects.toThrow();
    await expect(printBatch(doc, labelProps("top"), [...plan.rows].reverse())).rejects.toThrow();
    expect(h.calls.printTask).toHaveLength(0);
    await printBatch(doc, labelProps("top"), plan.rows);
    expect(h.calls.printTask[0].options.totalPages).toBe(6);
    expect(h.calls.printPage.map(p => p.quantity)).toEqual([2, 2, 2]);
    expect(render.mock.calls.map(call => call[3])).toEqual([0, 1, 2]);
  } finally {
    render.mockRestore();
  }
});

it("preflights the final serial on later CSV records and submits dense indexes with multiplied quantities", async () => {
  const { buildBatchPrintPlan, parseBatchCsv, printSequence } = await import("$/utils/batch_data");
  const preprocess = await import("$/utils/canvas_preprocess");
  const render = vi.spyOn(preprocess, "canvasPreprocess");
  try {
    await connect();
    const config = { start: "98", step: "2", count: "90", prefix: "", suffix: "" };
    const token = { text: "{serial}", labelDeskCsvBindings: "S{serial}", labelDeskInlineSequence: config };
    const doc = { version: "7", objects: [
      { ...token, type: "Textbox" }, { ...token, type: "Barcode", encoding: "CODE128C", height: 64 },
      { ...token, type: "QRCode", width: 84, height: 84, mode: "Numeric" },
    ] } as unknown as FabricJson;
    const csv = parseBatchCsv("sku,$times\nM01,2\nM02,0\nM03,3");
    const plan = () => buildBatchPrintPlan(csv, "all", 1, 3, 2, printSequence(doc, true));
    await expect(printBatch(doc, labelProps("top"), plan().rows)).rejects.toMatchObject({
      failure: { reason: { code: "barcode", row: 3 } },
    });
    config.start = "01";
    await expect(printLabel(doc, labelProps("top"))).rejects.toThrow();
    await expect(printBatch(doc, labelProps("top"), plan().rows.slice(0, 1))).rejects.toThrow();
    await expect(printBatch(doc, labelProps("top"), plan().rows.reverse())).rejects.toThrow();
    expect(h.calls.printTask).toHaveLength(0);
    await printBatch(doc, labelProps("top"), plan().rows);
    expect(h.calls.printTask[0].options.totalPages).toBe(10);
    expect(h.calls.printPage.map(p => p.quantity)).toEqual([4, 6]);
    expect(render.mock.calls.map(call => call[3])).toEqual([0, 1]);
  } finally {
    render.mockRestore();
  }
});

it("rejects a broken date before a direct task and keeps the same time across all sent pages", async () => {
  const { newCalendarField } = await import("$/utils/calendar_fields");
  const preprocess = await import("$/utils/canvas_preprocess");
  const render = vi.spyOn(preprocess, "canvasPreprocess");
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 31, 23, 59, 59).getTime());
  try {
    await connect();
    const config = { ...newCalendarField(), mode: "linked", baseId: "deleted", format: "YYYYMMDDHHmmss" };
    const obj = { type: "Textbox", text: "{date:1}", labelDeskCsvBindings: "D{date:1}", labelDeskDates: { "{date:1}": config } };
    const doc = { version: "7", objects: [obj] } as unknown as FabricJson;
    await expect(printLabel(doc, labelProps("top"))).rejects.toMatchObject({
      failure: { reason: { code: "calendar", issue: "link" } },
    });
    await expect(printBatch(doc, labelProps("top"), rows())).rejects.toThrow();
    expect(h.calls.printTask).toHaveLength(0);
    config.mode = "current";
    const snapshot = preprocess.capturePrintTime();
    clock.mockReturnValue(new Date(2027, 0, 1, 0, 0, 2).getTime());
    await printBatch(doc, labelProps("top"), rows(), { formatDate: snapshot });
    expect(h.calls.printPage).toHaveLength(2);
    expect(render.mock.calls.map(call => call[2]?.("YYYYMMDDHHmmss"))).toEqual(["20261231235959", "20261231235959"]);
  } finally {
    clock.mockRestore();
    render.mockRestore();
  }
});

it("keeps a confirmed single label's captured time across midnight and uses a fresh time for quick print", async () => {
  const { newCalendarField } = await import("$/utils/calendar_fields");
  const preprocess = await import("$/utils/canvas_preprocess");
  const render = vi.spyOn(preprocess, "canvasPreprocess");
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2028, 1, 29, 23, 59, 59).getTime());
  try {
    await connect();
    const config = { ...newCalendarField(), mode: "current", format: "YYYY-MM-DD HH:mm:ss" };
    const obj = { type: "Textbox", text: "{date:1}", labelDeskCsvBindings: "D{date:1}", labelDeskDates: { "{date:1}": config } };
    const doc = { version: "7", objects: [obj] } as unknown as FabricJson;
    const preview = preprocess.capturePrintTime();
    clock.mockReturnValue(new Date(2028, 2, 1, 0, 0, 2).getTime());
    await printLabel(doc, labelProps("top"), { formatDate: preview, quantity: 1 });
    await printLabel(doc, labelProps("top"), { quantity: 1 });
    expect(render.mock.calls.map(call => call[2]?.("YYYY-MM-DD HH:mm:ss")))
      .toEqual(["2028-02-29 23:59:59", "2028-03-01 00:00:02"]);
    expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([1, 1]);
    expect(h.calls.printPage).toHaveLength(2);
  } finally {
    clock.mockRestore();
    render.mockRestore();
  }
});

it.each(["-1", "9007199254740993"])("sends five labels when row 2 with $times %s is excluded", async value => {
  const { buildBatchPrintPlan, parseBatchCsv } = await import("$/utils/batch_data");
  const csv = parseBatchCsv("SKU,$times\nM01,2\nM02," + value + "\nM03,3");
  const plan = buildBatchPrintPlan(csv, "picked", 1, 3, 1, undefined, new Set([3, 1]));
  const sources: number[] = [];
  h.onPrintPage = () => sources.push(get(printCurrentRow));
  await connect();
  await printBatch(canvasJson, labelProps("top"), plan.rows);
  expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([5]);
  expect(sources).toEqual([1, 3]);
  expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 3]);
});

it("validates the chosen rows before sending dense serials with their original CSV row numbers", async () => {
  const { buildBatchPrintPlan, parseBatchCsv, printSequence } = await import("$/utils/batch_data");
  const { newCalendarField } = await import("$/utils/calendar_fields");
  const serial = { start: "01", step: "2", count: "3", prefix: "", suffix: "" };
  const doc = { version: "7", objects: [
    { type: "Textbox", text: "{SKU}{date:1}", labelDeskCsvBindings: "+D{date:1}",
      labelDeskDates: { "{date:1}": { ...newCalendarField(), mode: "fixed", date: "2026-12-14" } } },
    { type: "Barcode", text: "{serial}", labelDeskCsvBindings: "S{serial}", labelDeskInlineSequence: serial,
      encoding: "CODE128C", height: 64 },
    { type: "QRCode", text: "{code}", labelDeskCsvBindings: "+", width: 84, height: 84, mode: "Numeric" },
  ] } as unknown as FabricJson;
  const csv = parseBatchCsv("SKU,$times,code\nM01,2,01\nM02,1,X\nM03,3,03");
  const plan = (...rows: number[]) => buildBatchPrintPlan(csv, "picked", 1, 3, 2, printSequence(doc, true), new Set(rows));
  const render = vi.spyOn(await import("$/utils/canvas_preprocess"), "canvasPreprocess");
  const sources: number[] = [];
  h.onPrintPage = () => sources.push(get(printCurrentRow));
  try {
    await connect();
    await expect(printBatch(doc, labelProps("top"), plan(3, 2).rows)).rejects.toMatchObject({
      failure: { reason: { code: "qr", row: 2 } },
    });
    serial.start = "98";
    await expect(printBatch(doc, labelProps("top"), plan(3, 1).rows)).rejects.toMatchObject({
      failure: { reason: { code: "barcode", row: 3 } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    serial.start = "01";
    await printBatch(doc, labelProps("top"), plan(3, 1).rows);
    expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([10]);
    expect(sources).toEqual([1, 3]);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([4, 6]);
    expect(render.mock.calls.slice(-2).map(call => [call[1]?.SKU, call[3]])).toEqual([["M01", 0], ["M03", 1]]);
  } finally {
    render.mockRestore();
  }
});

it("stops after cancellation without sending or retrying the next checked row", async () => {
  const { buildBatchPrintPlan, parseBatchCsv } = await import("$/utils/batch_data");
  const data = parseBatchCsv("SKU,$times\nM01,2\nM02,1\nM03,3");
  const plan = buildBatchPrintPlan(data, "picked", 1, 3, 2, undefined, new Set([1, 3]));
  await connect();
  h.onPrintPage = () => cancelPrint();
  await expect(printBatch(canvasJson, labelProps("top"), plan.rows)).rejects.toBeInstanceOf(PrintCancelledError);
  expect(h.calls.printTask.map(task => task.options.totalPages)).toEqual([10]);
  expect(h.calls.printPage.map(page => page.quantity)).toEqual([4]);
  expect(get(printState)).toBe("idle");
});

it("submits only validated Excel rows through the existing batch print path", async () => {
  const { readFileSync } = await import("node:fs");
  const { Window } = await import("happy-dom");
  const window = new Window();
  vi.stubGlobal("DOMParser", window.DOMParser);
  const { readWorkbook } = await import("$/utils/xlsx");
  const { buildBatchPrintPlan, parseBatchCsv, printSequence } = await import("$/utils/batch_data");
  const { newCalendarField } = await import("$/utils/calendar_fields");
  const file = new File([new Uint8Array(readFileSync("src/utils/fixtures/labels.xlsx"))], "labels.xlsx");
  const book = await readWorkbook(file);
  const csv = parseBatchCsv((await book.preview(1)).csv);
  const sequence = { start: "98", step: "2", count: "3", prefix: "", suffix: "" };
  const doc = { version: "7", objects: [
    { type: "Textbox", text: "{SKU}{date:1}", labelDeskCsvBindings: "+D{date:1}",
      labelDeskDates: { "{date:1}": { ...newCalendarField(), mode: "fixed", date: "2026-12-14" } } },
    { type: "Barcode", text: "{serial}", labelDeskCsvBindings: "S{serial}", labelDeskInlineSequence: sequence,
      encoding: "CODE128C", height: 64 },
  ] } as unknown as FabricJson;
  const plan = () => buildBatchPrintPlan(csv, "all", 1, csv.rows.length, 1, printSequence(doc, true));
  const preprocess = await import("$/utils/canvas_preprocess");
  const render = vi.spyOn(preprocess, "canvasPreprocess");
  try {
    await connect();
    await expect(printBatch(doc, labelProps("top"), plan().rows)).rejects.toMatchObject({
      failure: { reason: { code: "barcode", row: 3 } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    sequence.start = "01";
    await printBatch(doc, labelProps("top"), plan().rows);
    expect(h.calls.printTask[0].options.totalPages).toBe(5);
    expect(h.calls.printPage.map(p => p.quantity)).toEqual([2, 3]);
    expect(render.mock.calls.slice(-2).map(call => [call[1]?.SKU, call[3]])).toEqual([["M01", 0], ["M03", 1]]);
  } finally {
    render.mockRestore();
    await window.happyDOM.close();
  }
});

describe("paged PDF output print path", () => {
  const meta = (pageId: string, sourcePage: number, order: number) => ({
    version: 1,
    pageId,
    sourcePage,
    sourcePageCount: 2,
    order,
    fileName: "doc.pdf",
    importId: "import-1",
  });
  const paged = (shared: Record<string, unknown> = {
    type: "Textbox",
    text: "01",
    labelDeskSequence: { prefix: "", start: "01", suffix: "", step: "2", count: "3" },
  }) => ({
    version: "7",
    objects: [
      {
        type: "Image", src: "data:image/png;base64,AAAA", width: 13, height: 5,
        left: 0, top: 0, labelDeskPdfPage: meta("p1", 1, 1),
      },
      {
        type: "Image", src: "data:image/png;base64,BBBB", width: 13, height: 5,
        left: 0, top: 0, labelDeskPdfPage: meta("p2", 2, 2),
      },
      shared,
    ],
  } as unknown) as FabricJson;
  const pageRows = () => [
    {
      sourceRow: 1, sequenceIndex: 0, values: {}, times: 1, quantity: 2,
      pdfPageMode: "pages" as const, pdfPageId: "p1", pdfSourcePage: 1, pdfPageCount: 2,
    },
    {
      sourceRow: 2, sequenceIndex: 1, values: {}, times: 1, quantity: 2,
      pdfPageMode: "pages" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
    },
  ];
  const loadedPageIds = () => h.loadedCanvases.map(canvasJson =>
    ((canvasJson as unknown as { objects: Array<{ labelDeskPdfPage?: { pageId: string } }> }).objects)
      .filter(node => node.labelDeskPdfPage)
      .map(node => node.labelDeskPdfPage!.pageId));

  it("preflights and prints each page with its own background and source page", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    await printBatch(paged(), labelProps("left"), pageRows());
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printTask[0].options).toMatchObject({ totalPages: 4 });
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 2]);
    expect(loadedPageIds()).toEqual([["p1"], ["p2"]]);
    const sharedPageObjects = h.loadedCanvases.map(canvasJson =>
      ((canvasJson as unknown as { objects: Array<{ type: string }> }).objects)
        .map(node => node.type));
    expect(sharedPageObjects[0]).toEqual(["Image", "Textbox"]);
    expect(sharedPageObjects[1]).toEqual(["Image", "Textbox"]);
  });

  it("accepts explicit CSV rows mapped to one chosen page without multiplying page count", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    await printBatch(paged({ type: "Textbox", text: "SHARED" }), labelProps("left"), [
      {
        sourceRow: 1, sequenceIndex: 0, sequenceCsvCount: 2, values: { sku: "A" }, times: 1, quantity: 1,
        pdfPageMode: "csv", pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
      },
      {
        sourceRow: 2, sequenceIndex: 1, sequenceCsvCount: 2, values: { sku: "B" }, times: 1, quantity: 1,
        pdfPageMode: "csv", pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
      },
    ]);
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([1, 1]);
    expect(loadedPageIds()).toEqual([["p2"], ["p2"]]);
  });

  it("rejects a single-label or partial page plan before opening a device task", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    await expect(printLabel(paged(), labelProps("left"))).rejects.toMatchObject({
      failure: { reason: { code: "pdf-output", problem: { code: "incomplete-plan", page: 1 } } },
    });
    await expect(printBatch(paged(), labelProps("left"), [pageRows()[0]])).rejects.toMatchObject({
      failure: { reason: { code: "pdf-output", problem: { code: "incomplete-plan", page: 1 } } },
    });
    await expect(printBatch(paged(), labelProps("left"), [
      pageRows()[0],
      { ...pageRows()[1], pdfSourcePage: 1 },
    ])).rejects.toMatchObject({
      failure: { reason: { code: "pdf-output", problem: { code: "incomplete-plan", page: 2 } } },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    expect(get(printError)).toContain("PDF 第 2 页");
  });

  it("locates a failing source page during whole-batch preflight and sends nothing", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.failPdfPageId = "p2";
    h.pdfLoadError = new Error("damaged page two");
    await expect(printBatch(paged(), labelProps("left"), pageRows())).rejects.toMatchObject({
      failure: {
        reason: {
          code: "pdf-output",
          problem: { code: "render", page: 2, detail: "damaged page two" },
        },
      },
    });
    expect(get(printError)).toContain("PDF 第 2 页");
    expect(get(printError)).toContain("damaged page two");
    expect(printFailureText("zh_cn", get(printFailure))).toContain("PDF 第 2 页");
    expect(printFailureText("zh_cn", get(printFailure)).match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(get(printError).match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
  });

  it.each(["pages", "pdf-csv"] as const)("binds rejected %s artwork to its page identity without a device task", async scope => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.failPdfPageId = "p2";
    h.pdfLoadError = new Error("damaged page two");
    const csv = scope === "pdf-csv";
    const doc = csv ? paged({ type: "Textbox", text: "SHARED" }) : paged();
    const plan = csv ? [{
      sourceRow: 3, values: { sku: "C" }, times: 3, quantity: 3,
      pdfPageMode: "csv" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2, pdfPageFileName: "doc.pdf",
    }] : pageRows();
    const origin = { entry: "dialog", scope, documentIdentity: 5 } as const;
    await expect(printBatch(doc, labelProps("left"), plan, { origin })).rejects.toThrow(/damaged page two/);
    expect(get(printFailure)?.preflight).toMatchObject({ ...origin, pdfPageId: "p2" });
    expect(h.calls.printTask).toHaveLength(0);
  });

  it("preserves the full submitted-page failure on guarded UI retries from either entry", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.printPageError = new Error("page transfer interrupted");
    h.printPageErrorAt = 2;
    h.calls.taskPrintEndError = new Error("end interrupted");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const origin = { entry: "dialog", scope: "pages", documentIdentity: 5 } as const;
      await expect(printBatch(paged(), labelProps("left"), pageRows(), { origin })).rejects.toThrow(/page transfer interrupted/);
      const first = get(printFailure);
      expect(first).toMatchObject({
        sourcePage: 2, outputPosition: 2, detail: "page transfer interrupted",
        next: { reason: { code: "end-unconfirmed-cause", detail: "end interrupted" }, recovery: "check-paper-reconnect" },
      });
      for (const entry of ["quick", "dialog"] as const) {
        await expect(printBatch(paged(), labelProps("left"), pageRows(), { origin: { ...origin, entry } }))
          .rejects.toThrow(PRINT_RECOVERY_MESSAGE);
        expect(get(printFailure)).toEqual(first);
        expect(get(printError)).toBe(PRINT_RECOVERY_MESSAGE);
      }
      expect(h.calls.printTask).toHaveLength(1);
      expect(h.calls.printPage).toHaveLength(2);
      expect(h.calls.printEnd).toBe(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("tracks each active paged row's source page in the busy footer and clears it afterwards", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    const seen: Array<[number, number | undefined, string]> = [];
    h.onPrintPage = () => {
      seen.push([get(printCurrentRow), get(printCurrentSourcePage), get(printState)]);
    };
    await printBatch(paged(), labelProps("left"), pageRows());

    expect(seen).toEqual([[1, 1, "printing"], [2, 2, "printing"]]);
    expect(get(printCurrentRow)).toBe(0);
    expect(get(printCurrentSourcePage)).toBeUndefined();
  });

  it("keeps a cancelled paged PDF print a cancellation with submitted counts and no page failure", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.statusPage = 0;
    const pending = printBatch(paged(), labelProps("left"), pageRows());
    await delay(50);
    cancelPrint();

    await expect(pending).rejects.toBeInstanceOf(PrintCancelledError);
    expect(get(printFailure)).toBeUndefined();
    expect(get(printError)).toBe("");
    expect(get(printCancellation)).toEqual({
      submitted: 2, total: 4, pending: 0, checkPaper: true, reconnect: false,
    });
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(1);
    expect(h.calls.printEnd).toBe(1);
    expect(get(printCurrentSourcePage)).toBeUndefined();
  });

  it("locates source PDF page 2 when the B1 second-page transfer is interrupted and blocks resend", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.printPageError = new Error("Simulated transfer interrupted");
    h.printPageErrorAt = 2;
    h.calls.taskPrintEndError = new Error("Simulated transfer interrupted");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    let thrown: unknown;
    try {
      await printBatch(paged(), labelProps("left"), pageRows());
    } catch (error) {
      thrown = error;
    }

    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(2);
    expect(h.calls.printEnd).toBe(1);
    const failure = get(printFailure);
    expect(failure).toEqual({
      sourcePage: 2,
      outputPosition: 2,
      outputCount: 2,
      detail: "Simulated transfer interrupted",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "Simulated transfer interrupted" },
        recovery: "check-paper-reconnect",
      },
    });
    expect(printFailureFromError(thrown)).toEqual({
      sourcePage: 2,
      outputPosition: 2,
      outputCount: 2,
      detail: "Simulated transfer interrupted",
    });
    expect(get(printError)).toMatch(/PDF 第 2 页/);
    expect(get(printError)).toContain("Simulated transfer interrupted");

    const zh = printFailureText("zh_cn", failure);
    expect(zh).toMatch(/PDF 第 2 页/);
    expect(zh).toContain("第 2 / 2 个输出位置");
    expect(zh).toContain("Simulated transfer interrupted");
    expect(zh).toContain("请核对纸面");
    expect(zh).toContain("断开并重连");
    const en = printFailureText("en", failure);
    expect(en).toMatch(/PDF page 2/);
    expect(en).toContain("Output position 2 of 2");
    expect(en).toContain("Simulated transfer interrupted");
    expect(en).toContain("Disconnect and reconnect the printer before starting another print.");
    expect(get(printCurrentSourcePage)).toBeUndefined();

    // The unconfirmed session stays quarantined: a retry must not open a new
    // task, resend page 2, or send another PrintEnd on this connection.
    await expect(printBatch(paged(), labelProps("left"), pageRows()))
      .rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(2);
    expect(h.calls.printEnd).toBe(1);
    warn.mockRestore();
  });

  it("locates B file page 1 and output position 2 when same-source PageStart fails", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.printPageError = new Error("Simulated transfer interrupted");
    h.printPageErrorAt = 2;
    h.calls.taskPrintEndError = new Error("Simulated transfer interrupted");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sameSource = {
      version: "7",
      objects: [
        {
          type: "Image", src: "data:image/png;base64,AAAA", width: 13, height: 5,
          left: 0, top: 0, labelDeskPdfPage: {
            version: 1, pageId: "a1", sourcePage: 1, sourcePageCount: 1, order: 1,
            fileName: "warehouse-A.pdf", importId: "import-a",
          },
        },
        {
          type: "Image", src: "data:image/png;base64,BBBB", width: 13, height: 5,
          left: 0, top: 0, labelDeskPdfPage: {
            version: 1, pageId: "b1", sourcePage: 1, sourcePageCount: 1, order: 2,
            fileName: "warehouse-B.pdf", importId: "import-b",
          },
        },
        { type: "Textbox", text: "01", left: 0, top: 0, width: 5, height: 3 },
      ],
    } as unknown as FabricJson;
    const rows = [
      {
        sourceRow: 1, sequenceIndex: 0, values: {}, times: 1, quantity: 1,
        pdfPageMode: "pages" as const, pdfPageId: "a1", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, sequenceIndex: 1, values: {}, times: 1, quantity: 1,
        pdfPageMode: "pages" as const, pdfPageId: "b1", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-B.pdf",
      },
    ];

    let thrown: unknown;
    try {
      await printBatch(sameSource, labelProps("left"), rows);
    } catch (error) {
      thrown = error;
    }

    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(2);
    expect(h.calls.printEnd).toBe(1);
    const failure = get(printFailure);
    expect(failure).toEqual({
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
      detail: "Simulated transfer interrupted",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "Simulated transfer interrupted" },
        recovery: "check-paper-reconnect",
      },
    });
    expect(printFailureFromError(thrown)).toEqual({
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
      detail: "Simulated transfer interrupted",
    });
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("PDF 第 1 页（第 2 / 2 个输出位置，warehouse-B.pdf）");
    expect(zh).toContain("Simulated transfer interrupted");
    expect(zh).toContain("请核对纸面");
    expect(zh).toContain("断开并重连");
    expect(zh.match(/PDF 第 1 页/g)).toHaveLength(1);
    const en = printFailureText("en", failure);
    expect(en).toContain("PDF page 1 (Output position 2 of 2, warehouse-B.pdf)");
    expect(en).toContain("Simulated transfer interrupted");
    expect(en).toContain("Disconnect and reconnect the printer before starting another print.");
    expect(en.match(/PDF page 1/g)).toHaveLength(1);
    expect(get(printError)).toContain("warehouse-B.pdf");
    expect(get(printError)).toContain("第 2 / 2 个输出位置");

    // Quarantine prevents any automatic resend of the second output position.
    await expect(printBatch(sameSource, labelProps("left"), rows))
      .rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(2);
    expect(h.calls.printEnd).toBe(1);
    warn.mockRestore();
  });

  it("locates B file page 1 and output position 2 on whole-batch preflight failure", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.failPdfPageId = "b1";
    h.pdfLoadError = new Error("damaged page one of B");
    const sameSource = {
      version: "7",
      objects: [
        {
          type: "Image", src: "data:image/png;base64,AAAA", width: 13, height: 5,
          left: 0, top: 0, labelDeskPdfPage: {
            version: 1, pageId: "a1", sourcePage: 1, sourcePageCount: 1, order: 1,
            fileName: "warehouse-A.pdf", importId: "import-a",
          },
        },
        {
          type: "Image", src: "data:image/png;base64,BBBB", width: 13, height: 5,
          left: 0, top: 0, labelDeskPdfPage: {
            version: 1, pageId: "b1", sourcePage: 1, sourcePageCount: 1, order: 2,
            fileName: "warehouse-B.pdf", importId: "import-b",
          },
        },
      ],
    } as unknown as FabricJson;
    const rows = [
      {
        sourceRow: 1, sequenceIndex: 0, values: {}, times: 1, quantity: 1,
        pdfPageMode: "pages" as const, pdfPageId: "a1", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-A.pdf",
      },
      {
        sourceRow: 2, sequenceIndex: 1, values: {}, times: 1, quantity: 1,
        pdfPageMode: "pages" as const, pdfPageId: "b1", pdfSourcePage: 1, pdfPageCount: 1,
        pdfPageFileName: "warehouse-B.pdf",
      },
    ];

    await expect(printBatch(sameSource, labelProps("left"), rows)).rejects.toMatchObject({
      failure: {
        reason: { code: "pdf-output", problem: { code: "render", page: 1, detail: "damaged page one of B" } },
        outputPosition: 2,
        outputCount: 2,
        sourceFile: "warehouse-B.pdf",
      },
    });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    const failure = get(printFailure);
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("PDF 第 1 页（第 2 / 2 个输出位置，warehouse-B.pdf）");
    expect(zh).toContain("damaged page one of B");
    expect(zh.match(/PDF 第 1 页/g)).toHaveLength(1);
    const en = printFailureText("en", failure);
    expect(en).toContain("PDF page 1 (Output position 2 of 2, warehouse-B.pdf)");
    expect(en).toContain("damaged page one of B");
    expect(en.match(/PDF page 1/g)).toHaveLength(1);
  });

  it("locates CSV source row 3 over page 2 of two.pdf on the second logical row transfer failure", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.printPageError = new Error("Simulated transfer interrupted");
    h.printPageErrorAt = 2;
    h.calls.taskPrintEndError = new Error("Simulated transfer interrupted");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const csvPage = paged({ type: "Textbox", text: "SHARED" });
    const rows = [
      {
        sourceRow: 1, values: { sku: "A" }, times: 2, quantity: 2,
        pdfPageMode: "csv" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
        pdfPageFileName: "doc.pdf",
      },
      {
        sourceRow: 3, values: { sku: "C" }, times: 3, quantity: 3,
        pdfPageMode: "csv" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
        pdfPageFileName: "doc.pdf",
      },
    ];

    let thrown: unknown;
    try {
      await printBatch(csvPage, labelProps("left"), rows);
    } catch (error) {
      thrown = error;
    }

    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printTask[0].options).toMatchObject({ totalPages: 5 });
    expect(h.calls.printPage.map(page => page.quantity)).toEqual([2, 3]);
    expect(h.calls.printEnd).toBe(1);
    const failure = get(printFailure);
    expect(failure).toEqual({
      sourcePage: 2,
      row: 3,
      sourceFile: "doc.pdf",
      detail: "Simulated transfer interrupted",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "Simulated transfer interrupted" },
        recovery: "check-paper-reconnect",
      },
    });
    expect(printFailureFromError(thrown)).toEqual({
      sourcePage: 2,
      row: 3,
      sourceFile: "doc.pdf",
      detail: "Simulated transfer interrupted",
    });
    expect(printFailureFromError(thrown)).not.toHaveProperty("outputPosition");
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("第 3 行（PDF 第 2 页，doc.pdf）：Simulated transfer interrupted");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(zh).not.toMatch(/个输出位置/);
    expect(zh).toContain("请核对纸面");
    expect(zh).toContain("断开并重连");
    const en = printFailureText("en", failure);
    expect(en).toContain("Row 3 (PDF page 2, doc.pdf): Simulated transfer interrupted");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
    expect(en).not.toMatch(/Output position/);
    expect(en).toContain("Disconnect and reconnect the printer before starting another print.");

    // Quarantine still prevents resending the failing row.
    await expect(printBatch(csvPage, labelProps("left"), rows))
      .rejects.toThrow(PRINT_RECOVERY_MESSAGE);
    expect(h.calls.printTask).toHaveLength(1);
    expect(h.calls.printPage).toHaveLength(2);
    expect(h.calls.printEnd).toBe(1);
    warn.mockRestore();
  });

  it("locates the CSV source row on whole-batch preflight render failure over its PDF page", async () => {
    await connect();
    h.previewCanvas = previewCanvas(13, 5);
    h.failPdfPageId = "p2";
    h.pdfLoadError = new Error("damaged page two");
    const rows = [{
      sourceRow: 3, values: { sku: "C" }, times: 3, quantity: 3,
      pdfPageMode: "csv" as const, pdfPageId: "p2", pdfSourcePage: 2, pdfPageCount: 2,
      pdfPageFileName: "doc.pdf",
    }];

    await expect(printBatch(paged({ type: "Textbox", text: "SHARED" }), labelProps("left"), rows))
      .rejects.toMatchObject({
        failure: {
          reason: { code: "pdf-output", problem: { code: "render", page: 2, detail: "damaged page two" } },
          row: 3,
          sourceFile: "doc.pdf",
        },
      });
    expect(h.calls.printTask).toHaveLength(0);
    expect(h.calls.printPage).toHaveLength(0);
    const failure = get(printFailure);
    expect(failure).not.toHaveProperty("outputPosition");
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toBe("第 3 行（PDF 第 2 页，doc.pdf）无法生成印前画面：damaged page two");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    const en = printFailureText("en", failure);
    expect(en).toBe("Row 3 (PDF page 2, doc.pdf) could not be prepared for printing: damaged page two");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
  });
});
