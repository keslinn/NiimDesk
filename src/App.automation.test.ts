// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { ExportedLabelTemplateSchema } from "./types";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { LocalStoragePersistence } from "./utils/persistence";
import { LabelLinkError } from "./utils/link_problems";
import { propsPanelText } from "$/locale/props_panel";
import {
  availableTransports,
  connectionError,
  connectionFailure,
  connectionState,
  connectionType,
  heartbeat,
  nativeHost,
  printerInfo,
  printerMeta,
  printerName,
  printCancelNotice,
  printError,
  printStartRevision,
  printState,
  rfidInfo,
} from "./printer";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(async () => undefined),
  printLabel: vi.fn(async (..._args: unknown[]) => undefined),
  printBatch: vi.fn(async (..._args: unknown[]) => undefined),
  renderPrintCanvas: vi.fn(async (..._args: unknown[]) => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 60;
    return canvas;
  }),
  detect: { webBluetooth: false, webSerial: false, capacitorBle: false },
}));

vi.mock("$/printer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("$/printer")>();
  return {
    ...actual,
    connect: mocks.connect,
    printLabel: mocks.printLabel,
    printBatch: mocks.printBatch,
    renderPrintCanvas: mocks.renderPrintCanvas,
    detectTransports: () => {
      const detected = { ...mocks.detect };
      actual.availableTransports.set(detected);
      actual.nativeHost.set(detected.capacitorBle);
      let saved: string | null = null;
      try {
        saved = localStorage.getItem("connection_type");
      } catch {
        saved = null;
      }
      const resolved = actual.resolveConnectionType(
        detected,
        saved as "bluetooth" | "serial" | "capacitor-ble" | null,
      );
      if (resolved !== null) actual.connectionType.set(resolved);
      return detected;
    },
  };
});

let app: ReturnType<typeof mount> | undefined;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

async function mountApp() {
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
}

async function unmountApp() {
  if (!app) return;
  await unmount(app);
  app = undefined;
}

function gate() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { pending, release };
}

const dialog = () => document.querySelector<HTMLElement>(".dialog");
const printButton = () => document.querySelector<HTMLButtonElement>(".btn-print")!;
const connectButton = () => document.querySelector<HTMLButtonElement>(".chip")!;
const startupNotice = () => document.querySelector<HTMLElement>(".startup-notice");
const sendButton = () => document.querySelector<HTMLButtonElement>(".foot-btns .primary")!;

const defaultTemplate = (withCsv = false) => ExportedLabelTemplateSchema.parse({
  title: "Startup default",
  label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
  ...(withCsv ? { csv: { data: "name,sku\nA,1\nB,2" } } : {}),
  canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
});

const pagedDefaultTemplate = () => {
  const page = (pageId: string, sourcePage: number, order: number) => ({
    type: "Rect",
    width: 12,
    height: 12,
    left: 0,
    top: 0,
    labelDeskPdfPage: {
      version: 1,
      pageId,
      sourcePage,
      sourcePageCount: 2,
      order,
      fileName: "paged.pdf",
      importId: "paged-import",
    },
  });
  return ExportedLabelTemplateSchema.parse({
    title: "Paged default",
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    canvas: {
      version: "7.4.0",
      objects: [page("p1", 1, 1), page("p2", 2, 2), { type: "Textbox", text: "SHARED" }],
    },
  });
};

function holdFirstFontWait() {
  const held = gate();
  let pendingChecks = 0;
  vi.spyOn(CanvasUtils, "fontsPendingForCanvas").mockImplementation(() => pendingChecks++ === 0);
  const ensure = CanvasUtils.ensureCanvasFonts.bind(CanvasUtils);
  vi.spyOn(CanvasUtils, "ensureCanvasFonts").mockImplementationOnce(async canvas => {
    await held.pending;
    return ensure(canvas);
  });
  return held;
}

beforeEach(() => {
  localStorage.clear();
  configureFabric();
  mocks.connect.mockReset();
  mocks.connect.mockResolvedValue(undefined);
  // The real print entry claims the printer before it sends. Track the same
  // revision here so the automation consumes its shot when a manual entry ran.
  mocks.printLabel.mockReset();
  mocks.printLabel.mockImplementation(async () => {
    printStartRevision.update(value => value + 1);
  });
  mocks.printBatch.mockReset();
  mocks.printBatch.mockImplementation(async () => {
    printStartRevision.update(value => value + 1);
  });
  mocks.renderPrintCanvas.mockReset();
  mocks.renderPrintCanvas.mockImplementation(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 60;
    return canvas;
  });
  mocks.detect = { webBluetooth: false, webSerial: false, capacitorBle: false };

  connectionState.set("disconnected");
  connectionError.set("");
  connectionFailure.set(undefined);
  connectionType.set("bluetooth");
  nativeHost.set(false);
  printerName.set("");
  printerMeta.set(undefined);
  printerInfo.set({ printheadWidth: 576, capabilities: { printheadDpi: 203 } } as import("@mmote/niimbluelib").PrinterInfo);
  rfidInfo.set(undefined);
  heartbeat.set(undefined);
  printState.set("idle");
  printStartRevision.set(0);
  printError.set("");
  printCancelNotice.set("");
  availableTransports.set({ webBluetooth: false, webSerial: false, capacitorBle: false });

  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    const stack: typeof matrix[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: () => {},
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    return setPadding.call(this, padding);
  });
});

afterEach(async () => {
  await unmountApp();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

describe("advanced automation startup", () => {
  it("opens only the print preview for an explicit immediately record", async () => {
    localStorage.setItem("automation", JSON.stringify({ startPrint: "immediately" }));

    await mountApp();
    expect(dialog()).toBeTruthy();
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(mocks.printBatch).not.toHaveBeenCalled();
  });

  it("ignores an invalid automation record and leaves the key untouched", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const raw = JSON.stringify({ startPrint: "later" });
    localStorage.setItem("automation", raw);

    await mountApp();
    expect(dialog()).toBeNull();
    expect(localStorage.getItem("automation")).toBe(raw);
    expect(error).toHaveBeenCalled();
  });

  it("waits for the startup default before opening the immediate preview", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "immediately" }));
    const held = holdFirstFontWait();

    await mountApp();
    expect(dialog()).toBeNull();

    held.release();
    await settle();
    await settle();
    expect(dialog()).toBeTruthy();
    expect(mocks.printLabel).not.toHaveBeenCalled();
  });
});

describe("advanced after-connect automation", () => {
  it("prints one single label once and never again after a reconnect", async () => {
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    await mountApp();
    expect(dialog()).toBeNull();

    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
    expect(mocks.printBatch).not.toHaveBeenCalled();

    connectionState.set("disconnected");
    await settle();
    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("waits for a startup import so the connected trigger never prints the starter", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    const held = holdFirstFontWait();

    await mountApp();
    connectionState.set("connected");
    await settle();
    expect(dialog()).toBeNull();
    expect(mocks.printLabel).not.toHaveBeenCalled();

    held.release();
    await settle();
    await settle();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
  });

  it("consumes the after-connect send after an employee quick print during startup", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    const held = holdFirstFontWait();

    await mountApp();
    connectionState.set("connected");
    await settle();
    expect(dialog()).toBeNull();

    const quick = document.querySelector<HTMLButtonElement>("button.quick");
    expect(quick).not.toBeNull();
    expect(quick!.disabled).toBe(false);
    quick!.click();
    await settle();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);

    // The manual task has already finished when the saved default becomes
    // ready. The preview may still open, but the automatic send is consumed:
    // neither a second task nor a later idle catch-up is allowed.
    held.release();
    await settle();
    await settle();
    expect(dialog()).toBeTruthy();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);

    printState.set("sending");
    flushSync();
    printState.set("idle");
    flushSync();
    await settle();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
  });

  it("waits through a startup link import and prints the linked label once", async () => {
    const linked = { ...defaultTemplate(), title: "Linked label" };
    vi.spyOn(FileUtils, "urlHashParamsToDict").mockReturnValue({ load: "link-fixture" });
    vi.spyOn(FileUtils, "readLabelFromUrl").mockResolvedValue(linked);
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));

    await mountApp();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    connectionState.set("connected");
    await settle();
    expect(dialog()).toBeNull();
    expect(mocks.printLabel).not.toHaveBeenCalled();

    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await settle();
    await settle();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
  });

  it("keeps an employee-opened preview as a manual preview", async () => {
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    await mountApp();

    printButton().click();
    flushSync();
    await settle();
    expect(dialog()).toBeTruthy();

    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
  });

  it("leaves batch rows behind the existing manual confirmation", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate(true)));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    await mountApp();
    await settle();

    connectionState.set("connected");
    await settle();
    await settle();
    expect(dialog()).toBeTruthy();
    expect(mocks.printBatch).not.toHaveBeenCalled();
    expect(mocks.printLabel).not.toHaveBeenCalled();
  });

  it("keeps paged PDF output behind manual preview confirmation", async () => {
    localStorage.setItem("default_template", JSON.stringify(pagedDefaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    await mountApp();
    await settle();

    connectionState.set("connected");
    await settle();
    await settle();
    expect(dialog()).toBeTruthy();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(mocks.printBatch).not.toHaveBeenCalled();
    expect(document.querySelector("[data-pdf-output-summary]")?.textContent)
      .toContain("PDF 共 2 页决定标签数");
  });

  it("opens the print preview instead of direct printing from quick print for paged output", async () => {
    localStorage.setItem("default_template", JSON.stringify(pagedDefaultTemplate()));
    await mountApp();
    connectionState.set("connected");
    await settle();
    expect(dialog()).toBeNull();
    const quick = document.querySelector<HTMLButtonElement>("button.quick")!;
    expect(quick).not.toBeNull();
    expect(quick.disabled).toBe(false);
    quick.click();
    await settle();
    expect(dialog()).toBeTruthy();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(mocks.printBatch).not.toHaveBeenCalled();
    expect(document.querySelector("[data-pdf-output-summary]")?.textContent)
      .toContain("PDF 共 2 页决定标签数");
  });
});

describe("advanced startup document failure", () => {
  it("consumes the after-connect shot when the expected default cannot be read", async () => {
    localStorage.setItem("default_template", "{unreadable");
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));

    await mountApp();
    await vi.waitFor(() => expect(startupNotice()).toBeTruthy());
    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();

    // Dismissing the notice and reconnecting must not re-arm the one shot.
    startupNotice()!.querySelector<HTMLButtonElement>(".startup-dismiss")!.click();
    await settle();
    connectionState.set("disconnected");
    await settle();
    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();

    // The employee can still confirm the current starter document manually.
    printButton().click();
    flushSync();
    await settle();
    await vi.waitFor(() => expect(sendButton().disabled).toBe(false));
    sendButton().click();
    await vi.waitFor(() => expect(mocks.printLabel).toHaveBeenCalledTimes(1));
    expect(mocks.printBatch).not.toHaveBeenCalled();
  });

  it("consumes the after-connect shot when a startup link is discarded", async () => {
    vi.spyOn(FileUtils, "urlHashParamsToDict").mockReturnValue({ load: "link-fixture" });
    vi.spyOn(FileUtils, "readLabelFromUrl").mockResolvedValue({
      ...defaultTemplate(),
      title: "Linked label",
    });
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));

    await mountApp();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();

    // The fallback default may still become the document, but the discarded
    // startup link consumed the unattended send.
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("consumes the after-connect shot when a startup link cannot be read", async () => {
    vi.spyOn(FileUtils, "urlHashParamsToDict").mockReturnValue({ load: "link-fixture" });
    vi.spyOn(FileUtils, "readLabelFromUrl").mockRejectedValue(
      new LabelLinkError("Invalid character", {
        code: "base64-invalid",
        detail: "InvalidCharacterError: Invalid character",
      }),
    );
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));

    await mountApp();
    await vi.waitFor(() => expect(startupNotice()).toBeTruthy());
    connectionState.set("connected");
    await settle();
    // The stored default is adopted as the fallback, but the failed startup
    // link already consumed the unattended send.
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("consumes the immediate automation when the expected default cannot be read", async () => {
    localStorage.setItem("default_template", "{unreadable");
    localStorage.setItem("automation", JSON.stringify({ startPrint: "immediately" }));

    await mountApp();
    await vi.waitFor(() => expect(startupNotice()).toBeTruthy());
    await settle();
    expect(dialog()).toBeNull();
    expect(mocks.printLabel).not.toHaveBeenCalled();
  });

  it("consumes the after-connect shot when an edit supersedes the expected default", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    const held = holdFirstFontWait();

    await mountApp();
    document.querySelector<HTMLButtonElement>('[data-tool="text"]')!.click();
    await settle();
    held.release();
    await settle();
    await settle();
    expect(startupNotice()).toBeTruthy();

    connectionState.set("connected");
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });
});

describe("advanced native connection startup", () => {
  it("auto-connects the configured native device id without the picker", async () => {
    mocks.detect = { webBluetooth: false, webSerial: false, capacitorBle: true };
    localStorage.setItem("automation", JSON.stringify({
      autoConnect: true,
      autoConnectDeviceId: "11:22:33:44:55:66",
    }));

    await mountApp();
    await settle();
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.connect).toHaveBeenCalledWith({ deviceId: "11:22:33:44:55:66" });
  });

  it("keeps the configured id for an explicit native click like the original", async () => {
    mocks.detect = { webBluetooth: false, webSerial: false, capacitorBle: true };
    localStorage.setItem("automation", JSON.stringify({
      autoConnectDeviceId: "11:22:33:44:55:66",
    }));

    await mountApp();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(connectButton().disabled).toBe(false);

    connectButton().click();
    await settle();
    expect(mocks.connect).toHaveBeenCalledWith({ deviceId: "11:22:33:44:55:66" });
  });

  it("never changes or auto-opens the web Bluetooth selector", async () => {
    mocks.detect = { webBluetooth: true, webSerial: false, capacitorBle: false };
    localStorage.setItem("automation", JSON.stringify({
      autoConnect: true,
      autoConnectDeviceId: "11:22:33:44:55:66",
    }));

    await mountApp();
    expect(mocks.connect).not.toHaveBeenCalled();

    connectButton().click();
    await settle();
    expect(mocks.connect).toHaveBeenCalledWith(undefined);
  });
});

describe("paper-scoped print entry", () => {
  const scopedTemplate = (withCsv = false) => ExportedLabelTemplateSchema.parse({
    title: "Scoped print",
    label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
    ...(withCsv ? { csv: { data: "name\nA" } } : {}),
    canvas: {
      version: "7.4.0",
      objects: [
        { type: "Rect", left: 100, top: 50, width: 20, height: 20,
          originX: "center", originY: "center", strokeWidth: 0 },
        { type: "QRCode", text: "not-numeric", mode: "Numeric", width: 84, height: 84,
          left: -200, top: 20, originX: "center", originY: "center" },
        { type: "Textbox", text: "001", left: -160, top: 40, width: 80, fontSize: 20,
          labelDeskSequence: { prefix: "", start: "1", suffix: "", step: "bad", count: "2" } },
        { type: "Textbox", text: "{missing}", left: -160, top: 90, width: 80, fontSize: 20 },
        { type: "Textbox", text: "Hidden font", left: -160, top: 130, width: 80, fontSize: 20,
          fontFamily: "Missing Outside Face" },
      ],
    },
  });

  it("quick prints directly when only off-paper content is invalid", async () => {
    localStorage.setItem("default_template", JSON.stringify(scopedTemplate()));
    await mountApp();
    await vi.waitFor(() => expect(localStorage.getItem("default_template")).toBeTruthy());
    connectionState.set("connected");
    await settle();
    expect(dialog()).toBeNull();

    const quick = document.querySelector<HTMLButtonElement>("button.quick");
    expect(quick).toBeTruthy();
    expect(quick!.disabled).toBe(false);
    quick!.click();
    await vi.waitFor(() => expect(mocks.printLabel).toHaveBeenCalledTimes(1));
    expect(mocks.printBatch).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    const [printed] = mocks.printLabel.mock.calls[0] as unknown as [import("./types").FabricJson];
    expect(printed.objects).toHaveLength(1);
    expect(printed.objects[0]).toMatchObject({ type: "Rect", left: 100, top: 50 });
  });

  it("keeps off-paper invalid content out of preview validation and the batch snapshot", async () => {
    localStorage.setItem("default_template", JSON.stringify(scopedTemplate(true)));
    await mountApp();
    await vi.waitFor(() => expect(localStorage.getItem("default_template")).toBeTruthy());
    connectionState.set("connected");
    await settle();

    printButton().click();
    flushSync();
    await settle();
    expect(dialog()).toBeTruthy();
    await vi.waitFor(() => expect(sendButton().disabled).toBe(false));
    expect(document.querySelector(".dialog .font-warning")).toBeNull();
    expect(document.querySelector(".dialog .validation")).toBeNull();

    sendButton().click();
    await vi.waitFor(() => expect(mocks.printBatch).toHaveBeenCalledTimes(1));
    expect(mocks.printLabel).not.toHaveBeenCalled();
    const [printed] = mocks.printBatch.mock.calls[0] as unknown as [import("./types").FabricJson];
    expect(printed.objects).toHaveLength(1);
    expect(printed.objects[0]).toMatchObject({ type: "Rect", left: 100, top: 50 });
  });
});


describe("PAPER02 offset session and label saveback", () => {
  const offsetInput = (axis: "x" | "y") =>
    document.querySelector<HTMLInputElement>(`#pd-offset-${axis}`)!;
  const offsetCheckbox = () =>
    offsetInput("x").closest(".field")!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const commitAxis = (axis: "x" | "y", value: string) => {
    const input = offsetInput(axis);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
  };
  const waitTitle = (title: string) =>
    vi.waitFor(() => expect(document.querySelector(".doc-name")?.textContent).toContain(title));
  const openPreview = async () => {
    printButton().click();
    flushSync();
    await vi.waitFor(() => expect(offsetInput("x")).toBeTruthy());
    await settle();
  };
  const copies = () => document.querySelector<HTMLInputElement>("#pd-copies")!;
  const adjustCopies = (count: string) => {
    const input = copies();
    input.value = count;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
  };
  const cancelPreview = async () => {
    document.querySelector<HTMLButtonElement>(".dialog .foot-btns .ghost")!.click();
    flushSync();
    await vi.waitFor(() => expect(offsetInput("x") as HTMLInputElement | null).toBeNull());
    await settle();
  };
  const quickPrint = async () => {
    connectionState.set("connected");
    await settle();
    const quick = document.querySelector<HTMLButtonElement>("button.quick")!;
    expect(quick.disabled).toBe(false);
    quick.click();
    await settle();
  };
  const importJson = async (tpl: unknown) => {
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(tpl));
    const library = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => /标签库|Library/.test(button.textContent ?? ""))!;
    library.click();
    await settle();
    const button = [...document.querySelectorAll<HTMLButtonElement>(".dialog button")]
      .find(el => /导入 JSON|Import JSON/i.test(el.textContent?.trim() ?? ""))!;
    button.click();
    await settle();
  };
  const template = (title: string, offset: Record<string, unknown> | undefined, objects: unknown[] = []) =>
    ExportedLabelTemplateSchema.parse({
      title,
      label: {
        size: { width: 400, height: 240 }, dpmm: 8, printDirection: "top",
        ...(offset === undefined ? {} : { offset }),
      },
      canvas: { version: "7.4.0", objects },
    });
  const rect = { type: "Rect", left: 120, top: 80, width: 20, height: 20,
    originX: "left", originY: "top", strokeWidth: 0, fill: "black" };

  it("shares an unchecked preview offset with reopen, edit, reconnect and instant quick print, while preserving the legacy lock", async () => {
    const labelOffset = { x: -12, y: 4, offsetType: "inner" };
    const legacy = { offset: { x: -99, y: 7, offsetType: "outer" }, threshold: 160 };
    localStorage.setItem("default_template", JSON.stringify(template("Offset session", labelOffset, [rect])));
    localStorage.setItem("saved_preview_props", JSON.stringify(legacy));
    await mountApp();
    await waitTitle("Offset session");

    await openPreview();
    expect(offsetInput("x").value).toBe("-1.5");
    expect(offsetInput("y").value).toBe("0.5");
    expect(offsetCheckbox().checked).toBe(false);
    expect(JSON.parse(localStorage.getItem("saved_preview_props")!)).toEqual(legacy);

    adjustCopies("5");
    commitAxis("x", "3");
    await vi.waitFor(() => expect(mocks.renderPrintCanvas.mock.lastCall?.[1])
      .toMatchObject({ offset: { x: 24, y: 4, offsetType: "inner" } }));
    await cancelPreview();
    // Editing paper size keeps the same-draft temporary offset.
    const width = document.querySelector<HTMLInputElement>("#pp-lw")!;
    width.value = "51";
    width.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(labelOffset);
    connectionState.set("disconnected");
    await settle();
    connectionState.set("connected");
    await settle();

    await openPreview();
    expect(copies().value).toBe("5");
    expect(offsetInput("x").value).toBe("3");
    expect(offsetInput("y").value).toBe("0.5");
    expect(offsetCheckbox().checked).toBe(false);
    await cancelPreview();

    await quickPrint();
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
    expect(mocks.printBatch).not.toHaveBeenCalled();
    expect(mocks.printLabel.mock.lastCall?.[2]).toMatchObject({ quantity: 1, threshold: 140 });
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: 24, y: 4, offsetType: "inner" },
    });
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(labelOffset);
    expect(JSON.parse(localStorage.getItem("saved_preview_props")!)).toEqual(legacy);
  });

  it("saves an opt-in offset as a normal undoable label edit including zero, and cancels an unconfirmed uncheck", async () => {
    const original = { x: 16.1, y: -3, offsetType: "outer" };
    localStorage.setItem("default_template", JSON.stringify(template("Offset writeback", original, [rect])));
    await mountApp();
    await waitTitle("Offset writeback");
    const dirtyStatus = () => document.querySelector(".doc-state")!.classList.contains("dirty-status");
    expect(dirtyStatus()).toBe(false);

    await openPreview();
    // Checking at the unchanged value is a clean no-op.
    offsetCheckbox().click();
    flushSync();
    expect(offsetCheckbox().checked).toBe(true);
    expect(dirtyStatus()).toBe(false);
    offsetCheckbox().click();
    flushSync();
    expect(offsetCheckbox().checked).toBe(false);
    expect(dirtyStatus()).toBe(false);

    // Editing while checked stays pending until the preview closes, then
    // becomes one normal dirty document edit on opt-in.
    commitAxis("y", "0.625");
    offsetCheckbox().click();
    flushSync();
    expect(offsetCheckbox().checked).toBe(true);
    await settle();
    expect(dirtyStatus()).toBe(false);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    await cancelPreview();
    expect(dirtyStatus()).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 16.1, y: 5, offsetType: "outer" });

    // Undo restores the label offset and the preview reads it again.
    document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!.click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    await openPreview();
    expect(offsetInput("x").value).toBe("2.0125");
    expect(offsetInput("y").value).toBe("-0.375");

    // Checking at zero syncs the zero value while preserving the stored type.
    commitAxis("x", "0");
    commitAxis("y", "0");
    offsetCheckbox().click();
    flushSync();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    await cancelPreview();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 0, y: 0, offsetType: "outer" });

    // Unchecking in the same opening cancels the still-unconfirmed writeback.
    await openPreview();
    commitAxis("x", "2");
    offsetCheckbox().click();
    flushSync();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 0, y: 0, offsetType: "outer" });
    offsetCheckbox().click();
    flushSync();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 0, y: 0, offsetType: "outer" });
    await cancelPreview();

    // The cancelled writeback remains a same-draft temporary offset for quick print.
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: 16, y: 0, offsetType: "outer" },
    });
  });

  it("rotates the same-draft offset with the paper and lets a custom preset offset take effect", async () => {
    const seedPreset = {
      title: "Cal", width: 400, height: 240, unit: "px", dpmm: 8,
      printDirection: "top", shape: "rect",
      offset: { x: -3, y: 4, offsetType: "outer" },
    };
    localStorage.setItem("label_presets", JSON.stringify([seedPreset]));
    localStorage.setItem("default_template", JSON.stringify(template("Offset rotate", { x: 5, y: -7, offsetType: "inner" })));
    await mountApp();
    await waitTitle("Offset rotate");

    await openPreview();
    commitAxis("x", "3");
    await cancelPreview();
    document.querySelector<HTMLButtonElement>(".rotate-paper")!.click();
    await settle();
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: 7, y: 24, offsetType: "inner" },
    });

    // An explicitly applied custom preset clears the old temporary offset.
    document.querySelector<HTMLButtonElement>(".saved-presets .apply-preset")!.click();
    await settle();
    mocks.printLabel.mockClear();
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: -3, y: 4, offsetType: "outer" },
    });
    await openPreview();
    expect(offsetInput("x").value).toBe("-0.375");
    expect(offsetInput("y").value).toBe("0.5");
    expect(offsetCheckbox().checked).toBe(false);
    await cancelPreview();
  });

  it("P2-003-PAPER02 keeps an unchecked or cancelled opt-in offset out of document history", async () => {
    const original = { x: -12, y: 4, offsetType: "inner" };
    localStorage.setItem("default_template", JSON.stringify(template("Offset history", original, [rect])));
    await mountApp();
    await waitTitle("Offset history");
    const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
    const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
    expect(undoButton().disabled).toBe(true);
    expect(redoButton().disabled).toBe(true);

    // Checking then unchecking and closing never touches label history and
    // leaves the edited value as a same-draft temporary offset.
    await openPreview();
    commitAxis("x", "3");
    offsetCheckbox().click();
    flushSync();
    offsetCheckbox().click();
    flushSync();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    await cancelPreview();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    expect(undoButton().disabled).toBe(true);
    expect(redoButton().disabled).toBe(true);
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: 24, y: 4, offsetType: "inner" },
    });

    // Closing with the checkbox kept checked commits one normal undoable edit.
    await openPreview();
    expect(offsetInput("x").value).toBe("3");
    offsetCheckbox().click();
    flushSync();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    await cancelPreview();
    const saved = { x: 24, y: 4, offsetType: "inner" };
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(saved);
    expect(undoButton().disabled).toBe(false);

    undoButton().click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    expect(redoButton().disabled).toBe(false);
    redoButton().click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(saved);
  });

  it("P2-003-PAPER02 rotates the same-draft temporary offset through undo and redo across paper turns", async () => {
    const original = { x: -12, y: 4, offsetType: "inner" };
    localStorage.setItem("default_template", JSON.stringify(template("Offset rotation history", original, [rect])));
    await mountApp();
    await waitTitle("Offset rotation history");
    const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
    const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
    const rotatePaper = async () => {
      document.querySelector<HTMLButtonElement>(".rotate-paper")!.click();
      await settle();
      document.querySelector<HTMLButtonElement>(".dialog .choice")!.click();
      await settle();
    };
    const readOffset = async () => {
      await openPreview();
      const values = [offsetInput("x").value, offsetInput("y").value];
      await cancelPreview();
      return values;
    };

    await openPreview();
    commitAxis("x", "3");
    await cancelPreview();
    await rotatePaper();
    expect(await readOffset()).toEqual(["-0.5", "3"]);
    undoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    redoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["-0.5", "3"]);

    // Cross the 3 -> 0 paperTurns boundary in both directions.
    await rotatePaper();
    await rotatePaper();
    await rotatePaper();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    undoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["0.5", "-3"]);
    redoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: 24, y: 4, offsetType: "inner" },
    });
  });

  it("P2-003-PAPER02 respects a restored non-rotated label offset when undo or redo drops the temp", async () => {
    const original = { x: -12, y: 4, offsetType: "inner" };
    localStorage.setItem("default_template", JSON.stringify(template("Offset undo history", original, [rect])));
    await mountApp();
    await waitTitle("Offset undo history");
    const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
    const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
    const readOffset = async () => {
      await openPreview();
      const values = [offsetInput("x").value, offsetInput("y").value];
      await cancelPreview();
      return values;
    };

    // Commit a real non-rotated offset edit, then leave a different temp.
    await openPreview();
    commitAxis("x", "2");
    offsetCheckbox().click();
    flushSync();
    await cancelPreview();
    const saved = { x: 16, y: 4, offsetType: "inner" };
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(saved);
    await openPreview();
    commitAxis("x", "3");
    await cancelPreview();

    undoButton().click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    expect(await readOffset()).toEqual(["-1.5", "0.5"]);
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({ offset: original });

    redoButton().click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(saved);
    expect(await readOffset()).toEqual(["2", "0.5"]);
  });

  it("P2-003-PAPER02 keeps the same-draft temporary offset through direction changes, ordinary edits and failed restore", async () => {
    const original = { x: -12, y: 4, offsetType: "inner" };
    localStorage.setItem("default_template", JSON.stringify(template("Offset same draft", original, [rect])));
    await mountApp();
    await waitTitle("Offset same draft");
    const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
    const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
    const readOffset = async () => {
      await openPreview();
      const values = [offsetInput("x").value, offsetInput("y").value];
      await cancelPreview();
      return values;
    };
    await openPreview();
    commitAxis("x", "3");
    await cancelPreview();

    const activeProps = document.documentElement.lang === "en" ? propsPanelText.en : propsPanelText.zh_cn;
    const directionGroup = document.querySelector<HTMLElement>(
      `.props .seg[role="group"][aria-label="${activeProps.paper.printDirection}"]`,
    )!;
    const right = [...directionGroup.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.trim() === activeProps.paper.directions.right)!;
    right.click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    undoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    redoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);

    const width = document.querySelector<HTMLInputElement>("#pp-lw")!;
    width.value = "51";
    width.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    undoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);
    redoButton().click();
    await settle();
    expect(await readOffset()).toEqual(["3", "0.5"]);

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(FileUtils, "validateCanvasState").mockRejectedValueOnce(new Error("decode failed"));
    undoButton().click();
    await settle();
    expect(document.querySelector(".history-error")).not.toBeNull();
    expect(await readOffset()).toEqual(["3", "0.5"]);
  });

  it("keeps the same-draft temporary offset on cancelled replacement and resets it on successful switch or new label", async () => {
    localStorage.setItem("default_template", JSON.stringify(template("Draft A", { x: -12, y: 4, offsetType: "inner" }, [rect])));
    await mountApp();
    await waitTitle("Draft A");

    await openPreview();
    adjustCopies("5");
    commitAxis("x", "3");
    await cancelPreview();
    // A normal edit makes the replacement prompt require a decision.
    const width = document.querySelector<HTMLInputElement>("#pp-lw")!;
    width.value = "51";
    width.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    const next = template("Draft B", { x: 8, y: -8, offsetType: "outer" }, [rect]);
    await importJson(next);
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    // Close the still-open library dialog without changing the draft.
    const closeLibrary = document.querySelector<HTMLButtonElement>(".dialog button[aria-label]");
    if (closeLibrary) closeLibrary.click();
    await settle();
    await openPreview();
    expect(copies().value).toBe("5");
    expect(offsetInput("x").value).toBe("3");
    expect(offsetInput("y").value).toBe("0.5");
    await cancelPreview();

    await importJson(next);
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await waitTitle("Draft B");
    await settle();
    await openPreview();
    expect(copies().value).toBe("1");
    expect(offsetInput("x").value).toBe("1");
    expect(offsetInput("y").value).toBe("-1");
    expect(offsetCheckbox().checked).toBe(false);
    await cancelPreview();

    // Temporary offset is not written across a refresh; the saved label offset is read.
    localStorage.setItem("default_template", JSON.stringify(next));
    await unmountApp();
    await mountApp();
    await waitTitle("Draft B");
    await openPreview();
    expect(offsetInput("x").value).toBe("1");
    expect(offsetInput("y").value).toBe("-1");
    await cancelPreview();

    // A successful New label resets the old temporary value and reads zero.
    await openPreview();
    commitAxis("x", "2");
    await cancelPreview();
    const width2 = document.querySelector<HTMLInputElement>("#pp-lw")!;
    width2.value = "52";
    width2.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    document.querySelector<HTMLButtonElement>('button[title="新建标签"], button[title="New label"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector<HTMLButtonElement>(".replace-secondary")) {
      document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
      await settle();
      // Cancelling New keeps the draft and its temporary offset.
      await openPreview();
      expect(offsetInput("x").value).toBe("2");
      await cancelPreview();
      document.querySelector<HTMLButtonElement>('button[title="新建标签"], button[title="New label"]')!.click();
      await settle();
      document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
      await settle();
    }
    document.querySelector<HTMLButtonElement>(".replace-danger")?.click();
    await settle();
    await openPreview();
    expect(offsetInput("x").value).toBe("0");
    expect(offsetInput("y").value).toBe("0");
    await cancelPreview();
  });

  it("P2-003-PAPER02-F01 commits the focused final offset once on Escape without replaying late events", async () => {
    const original = { x: -12, y: 4, offsetType: "inner" };
    localStorage.setItem("default_template", JSON.stringify(template("Focused final edit", original, [rect])));
    await mountApp();
    await waitTitle("Focused final edit");
    const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
    const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
    const pressEscape = async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      flushSync();
      await vi.waitFor(() => expect(document.querySelector("#pd-offset-x")).toBeNull());
      await settle();
    };
    expect(undoButton().disabled).toBe(true);

    // An unchecked edit left focused when Escape closes stays temporary.
    await openPreview();
    const x = offsetInput("x");
    x.focus();
    x.value = "3";
    x.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await pressEscape();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    expect(undoButton().disabled).toBe(true);

    // Reopen reads the temporary 3 mm. Checking and then typing 4 in the
    // still-focused X field must save 32 design points, not the old 24.
    await openPreview();
    expect(offsetInput("x").value).toBe("3");
    expect(offsetInput("y").value).toBe("0.5");
    offsetCheckbox().click();
    flushSync();
    const focused = offsetInput("x");
    focused.focus();
    focused.value = "4";
    focused.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await pressEscape();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 32, y: 4, offsetType: "inner" });
    expect(undoButton().disabled).toBe(false);
    expect(redoButton().disabled).toBe(true);

    // One undo returns to the original offset, proving a single history entry.
    undoButton().click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);
    expect(redoButton().disabled).toBe(false);
    redoButton().click();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 32, y: 4, offsetType: "inner" });

    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({
      offset: { x: 32, y: 4, offsetType: "inner" },
    });
  });

  it("P2-003-PAPER02-F01 invalidates an open preview on a successful link switch without writing A into B", async () => {
    window.history.replaceState(null, "", "/");
    const offsetA = { x: -12, y: 4, offsetType: "inner" };
    const offsetB = { x: 8, y: -8, offsetType: "outer" };
    const a = template("Offset A", offsetA, [rect]);
    const b = template("Offset B", offsetB, [rect]);
    localStorage.setItem("default_template", JSON.stringify(a));
    await mountApp();
    await waitTitle("Offset A");
    await openPreview();
    const oldX = offsetInput("x");
    oldX.focus();
    oldX.value = "3";
    oldX.dispatchEvent(new Event("input", { bubbles: true }));
    oldX.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
    offsetCheckbox().click();
    flushSync();
    expect(offsetCheckbox().checked).toBe(true);

    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(b)));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    await settle();
    expect(document.querySelector(".doc-name")?.textContent).toContain("Offset A");
    expect(offsetInput("x").value).toBe("3");
    expect(offsetCheckbox().checked).toBe(true);

    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await waitTitle("Offset B");
    await settle();
    // The old A preview is gone and its pending checked value never reaches B.
    expect(document.querySelector("#pd-offset-x")).toBeNull();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(offsetB);
    oldX.dispatchEvent(new Event("input", { bubbles: true }));
    oldX.dispatchEvent(new Event("change", { bubbles: true }));
    oldX.dispatchEvent(new Event("blur"));
    flushSync();
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(offsetB);

    await openPreview();
    expect(offsetInput("x").value).toBe("1");
    expect(offsetInput("y").value).toBe("-1");
    expect(offsetCheckbox().checked).toBe(false);
    await cancelPreview();
    await quickPrint();
    expect(mocks.printLabel.mock.lastCall?.[1]).toMatchObject({ offset: offsetB });
    window.history.replaceState(null, "", "/");
  });

  it("P2-003-PAPER02-F01 keeps a checked preview through cancelled and rolled-back link switches", async () => {
    window.history.replaceState(null, "", "/");
    const original = { x: -12, y: 4, offsetType: "inner" };
    const a = template("Rollback A", original, [rect]);
    const b = template("Rollback B", { x: 8, y: -8, offsetType: "outer" }, [rect]);
    localStorage.setItem("default_template", JSON.stringify(a));
    await mountApp();
    await waitTitle("Rollback A");
    await openPreview();
    commitAxis("x", "3");
    offsetCheckbox().click();
    flushSync();
    expect(offsetCheckbox().checked).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);

    // Cancelling the link prompt keeps the open preview, temporary value and check.
    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(b)));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    await settle();
    expect(document.querySelector(".doc-name")?.textContent).toContain("Rollback A");
    expect(offsetInput("x").value).toBe("3");
    expect(offsetInput("y").value).toBe("0.5");
    expect(offsetCheckbox().checked).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);

    // A failed replacement rolls back to A and still keeps that same preview state.
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.spyOn(FileUtils, "loadCanvasState")
      .mockRejectedValueOnce(new Error("decode failed"));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog.busy")).toBeNull());
    await settle();
    await settle();
    errors.mockRestore();
    expect(document.querySelector(".doc-name")?.textContent).toContain("Rollback A");
    expect(offsetInput("x").value).toBe("3");
    expect(offsetInput("y").value).toBe("0.5");
    expect(offsetCheckbox().checked).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(original);

    // Closing now commits the pending offset to the original A document once.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flushSync();
    await vi.waitFor(() => expect(document.querySelector("#pd-offset-x")).toBeNull());
    await settle();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset)
      .toEqual({ x: 24, y: 4, offsetType: "inner" });
    window.history.replaceState(null, "", "/");
  });

  it("P2-003-PAPER02-F02 single A print completion does not close a reopened B preview", async () => {
    window.history.replaceState(null, "", "/");
    const originalB = { x: -8, y: 12, offsetType: "inner" };
    const a = template("Print A", { x: -12, y: 4, offsetType: "inner" }, [rect]);
    const b = template("Print B", originalB, [rect]);
    const task = gate();
    mocks.printLabel.mockImplementationOnce(async () => {
      printState.set("printing");
      try { await task.pending; }
      finally { printState.set("idle"); }
    });
    localStorage.setItem("default_template", JSON.stringify(a));
    await mountApp();
    await waitTitle("Print A");
    connectionState.set("connected");
    await openPreview();
    await vi.waitFor(() => expect(sendButton().disabled).toBe(false));
    sendButton().click();
    await vi.waitFor(() => expect(mocks.printLabel).toHaveBeenCalledTimes(1));

    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(b)));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await waitTitle("Print B");
    await settle();
    expect(document.querySelector("#pd-offset-x")).toBeNull();

    await openPreview();
    expect(offsetInput("x").value).toBe("-1");
    offsetCheckbox().click();
    commitAxis("x", "2");
    expect(offsetCheckbox().checked).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(originalB);

    task.release();
    await settle();
    expect(document.querySelector("#pd-offset-x")).toBeTruthy();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(originalB);
    expect(offsetCheckbox().checked).toBe(true);
    window.history.replaceState(null, "", "/");
  });

  it("P2-003-PAPER02-F02 batch A print completion does not close a reopened B preview", async () => {
    window.history.replaceState(null, "", "/");
    const withCsv = (tpl: ReturnType<typeof template>) =>
      ExportedLabelTemplateSchema.parse({ ...tpl, csv: { data: "name\nA\nB" } });
    const originalB = { x: -8, y: 12, offsetType: "inner" };
    const a = withCsv(template("Batch A", { x: -12, y: 4, offsetType: "inner" }, [rect]));
    const b = withCsv(template("Batch B", originalB, [rect]));
    const task = gate();
    mocks.printBatch.mockImplementationOnce(async () => {
      printState.set("printing");
      try { await task.pending; }
      finally { printState.set("idle"); }
    });
    localStorage.setItem("default_template", JSON.stringify(a));
    await mountApp();
    await waitTitle("Batch A");
    connectionState.set("connected");
    await openPreview();
    await vi.waitFor(() => expect(sendButton().disabled).toBe(false));
    sendButton().click();
    await vi.waitFor(() => expect(mocks.printBatch).toHaveBeenCalledTimes(1));
    expect(mocks.printLabel).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(b)));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await waitTitle("Batch B");
    await settle();
    expect(document.querySelector("#pd-offset-x")).toBeNull();

    await openPreview();
    expect(offsetInput("x").value).toBe("-1");
    offsetCheckbox().click();
    commitAxis("x", "2");
    expect(offsetCheckbox().checked).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(originalB);

    task.release();
    await settle();
    expect(document.querySelector("#pd-offset-x")).toBeTruthy();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(originalB);
    expect(offsetCheckbox().checked).toBe(true);
    window.history.replaceState(null, "", "/");
  });

  it("P2-003-PAPER02-F02 automatic A print completion does not close a reopened B preview", async () => {
    window.history.replaceState(null, "", "/");
    const originalB = { x: -8, y: 12, offsetType: "inner" };
    const a = template("Auto A", { x: -12, y: 4, offsetType: "inner" }, [rect]);
    const b = template("Auto B", originalB, [rect]);
    const task = gate();
    mocks.printLabel.mockImplementationOnce(async () => {
      printState.set("printing");
      try { await task.pending; }
      finally { printState.set("idle"); }
    });
    localStorage.setItem("default_template", JSON.stringify(a));
    localStorage.setItem("automation", JSON.stringify({ startPrint: "after_connect" }));
    await mountApp();
    await settle();
    connectionState.set("connected");
    await vi.waitFor(() => expect(mocks.printLabel).toHaveBeenCalledTimes(1));
    expect(mocks.printBatch).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(b)));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await waitTitle("Auto B");
    await settle();
    expect(document.querySelector("#pd-offset-x")).toBeNull();

    await openPreview();
    expect(offsetInput("x").value).toBe("-1");
    offsetCheckbox().click();
    commitAxis("x", "2");
    expect(offsetCheckbox().checked).toBe(true);
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(originalB);

    task.release();
    await settle();
    expect(document.querySelector("#pd-offset-x")).toBeTruthy();
    expect(LocalStoragePersistence.loadLastLabelProps()?.offset).toEqual(originalB);
    expect(offsetCheckbox().checked).toBe(true);
    expect(mocks.printLabel).toHaveBeenCalledTimes(1);
    window.history.replaceState(null, "", "/");
  });
});

describe("referenced date consent at command boundaries", () => {
  const setup = async () => {
    const field = { id: "production", mode: "fixed", date: "2027-01-01", time: "00:00:00",
      baseId: "", unit: "day", offset: "0", prefix: "", format: "YYYYMMDD" };
    const text = { type: "Textbox", left: 170, top: 80, width: 180, fontSize: 16,
      text: "Production {date:1}", labelDeskCsvBindings: "D{date:1}", originX: "center", originY: "center" };
    const template = { ...defaultTemplate(), canvas: { version: "7.4.0", objects: [
      { ...text, labelDeskDates: { "{date:1}": field } },
      { ...text, top: 400, text: "{date:1}", labelDeskDates: { "{date:1}": {
        ...field, id: "expiry", baseId: field.id, mode: "linked", unit: "year", offset: "1" } } },
    ] } };
    localStorage.setItem("default_template", JSON.stringify(template));
    await mountApp();
    connectionState.set("connected");
    await settle();
    const editor = vi.mocked(CustomCanvas.prototype.setEditorPadding).mock.contexts.find((c): c is CustomCanvas =>
      c instanceof CustomCanvas && c.getObjects().some(o => !!o.labelDeskDates))!;
    const box = editor.item(0) as import("./fabric-object/textbox-ext").TextboxExt;
    editor.setActiveObject(box);
    await settle();
    const before = CanvasUtils.serializeCanvas(editor);
    box.enterEditing();
    const input = box.hiddenTextarea!;
    input.setSelectionRange(11, 19);
    input.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true }));
    input.value = "Production ";
    input.setSelectionRange(11, 11);
    input.dispatchEvent(new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
    await settle();
    expect(box.text).toBe("Production ");
    expect(document.querySelector(".replace-dialog")).toBeNull();
    return { editor, before, box };
  };

  it.each(["preview", "quick", "save", "shortcut"])("holds %s until the date removal is decided", async command => {
    const { editor, before } = await setup();
    const quick = document.querySelector<HTMLButtonElement>("button.quick")!;
    expect(quick.disabled).toBe(false);
    if (command === "preview") printButton().click();
    else if (command === "quick") quick.click();
    else if (command === "save") document.querySelector<HTMLButtonElement>(".save-button")!.click();
    else window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "s", cancelable: true }));
    await settle();
    expect(document.querySelector(".replace-dialog p")?.textContent).toMatch(/1 (个字段|field)/);
    expect(document.querySelector(".save-dialog, [data-i7-dialog=print]")).toBeNull();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(mocks.printBatch).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    expect(CanvasUtils.serializeCanvas(editor)).toEqual(before);
    expect(document.querySelector(".save-dialog, [data-i7-dialog=print]")).toBeNull();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    quick.click();
    await vi.waitFor(() => expect(mocks.printLabel).toHaveBeenCalledTimes(1));
    const snapshot = mocks.printLabel.mock.calls[0][0] as import("./types").FabricJson;
    expect(snapshot.objects).toHaveLength(1);
    expect(snapshot.objects[0]).toMatchObject({ text: "Production {date:1}" });
  });

  it("confirms only the edit, then requires a new quick print gesture", async () => {
    const { box } = await setup();
    const quick = document.querySelector<HTMLButtonElement>("button.quick")!;
    quick.click();
    await settle();
    const confirm = document.querySelector<HTMLButtonElement>(".replace-danger");
    expect(confirm).toBeTruthy();
    confirm!.click();
    await settle();
    expect(mocks.printLabel).not.toHaveBeenCalled();
    expect(box.text).toBe("Production");
    quick.click();
    await vi.waitFor(() => expect(mocks.printLabel).toHaveBeenCalledTimes(1));
    const snapshot = mocks.printLabel.mock.calls[0][0] as import("./types").FabricJson;
    expect(snapshot.objects).toHaveLength(1);
    expect(snapshot.objects[0]).toMatchObject({ text: "Production" });
  });
});
