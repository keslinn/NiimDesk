// @vitest-environment happy-dom
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { CanvasUtils } from "./utils/canvas_utils";
import { ExportedLabelTemplateSchema } from "./types";
import { FileUtils } from "./utils/file_utils";
import { MAX_COMPRESSED_FONT_BYTES, MAX_FONT_FILE_BYTES } from "./utils/import_safety";
import { LocalStoragePersistence } from "./utils/persistence";
import { LabelLinkError } from "./utils/link_problems";
import {
  availableTransports,
  connectionError,
  connectionFailure,
  connectionState,
  connectionType,
  heartbeat,
  printerName,
} from "./printer";

let app: ReturnType<typeof mount> | undefined;
let canvas: CustomCanvas;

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

const docStatus = () => document.querySelector<HTMLElement>(".doc-state")!;
const leavesWithoutPrompt = () =>
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const notice = () => document.querySelector<HTMLElement>(".startup-notice");
const noticeText = () => notice()?.querySelector("span")?.textContent ?? "";
const noticeButton = () => notice()?.querySelector<HTMLButtonElement>(".startup-dismiss");
const undoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!;
const redoButton = () => document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!;
async function changeLocale(value: "zh_cn" | "en") {
  const more = document.querySelector<HTMLButtonElement>(".topbar .menu-btn.more")!;
  if (more.getAttribute("aria-expanded") !== "true") {
    more.click();
    await settle();
  }
  const language = document.querySelector<HTMLButtonElement>('[data-more="language"]')!;
  if (language.getAttribute("aria-expanded") !== "true") {
    language.click();
    await settle();
  }
  document.querySelector<HTMLButtonElement>(`[data-language-option="${value}"]`)!.click();
  await settle();
}

const defaultTemplate = () => ExportedLabelTemplateSchema.parse({
  title: "Startup default",
  label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
  canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
});

beforeEach(() => {
  localStorage.clear();
  configureFabric();
  connectionState.set("disconnected");
  connectionError.set("");
  connectionFailure.set(undefined);
  connectionType.set("bluetooth");
  printerName.set("");
  heartbeat.set(undefined);
  availableTransports.set({ webBluetooth: false, webSerial: false, capacitorBle: false });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  // Mount the real editor without drawing pixels.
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
    canvas = this;
    return setPadding.call(this, padding);
  });
});

afterEach(async () => {
  await unmountApp();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

describe("startup font readiness and document safety", () => {
  it("keeps an edit made while the starter font loads instead of adopting a later default", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    const held = gate();
    let pendingChecks = 0;
    vi.spyOn(CanvasUtils, "fontsPendingForCanvas").mockImplementation(() => pendingChecks++ === 0);
    const ensure = CanvasUtils.ensureCanvasFonts.bind(CanvasUtils);
    vi.spyOn(CanvasUtils, "ensureCanvasFonts").mockImplementationOnce(async canvas => {
      await held.pending;
      return ensure(canvas);
    });
    const loadDefault = vi.spyOn(LocalStoragePersistence, "loadDefaultTemplateDetailed");

    await mountApp();
    expect(canvas.getObjects().map(object => object.type)).toEqual(["textbox"]);
    // The editable starter is offered before its face resolves.
    document.querySelector<HTMLButtonElement>('[data-tool="text"]')!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(2);
    expect(leavesWithoutPrompt()).toBe(false);

    held.release();
    await vi.waitFor(() => expect(loadDefault).toHaveBeenCalled());
    await settle();
    await vi.waitFor(() => expect(docStatus().classList.contains("loading")).toBe(false));
    // The employee's text stayed, the stored default did not replace it, and
    // the pre-font starter remains the clean baseline.
    expect(canvas.getObjects().map(object => object.type)).toEqual(["textbox", "textbox"]);
    expect(leavesWithoutPrompt()).toBe(false);

    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(1);
    expect(leavesWithoutPrompt()).toBe(true);
    redoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(2);
    expect(leavesWithoutPrompt()).toBe(false);

    document.querySelector<HTMLButtonElement>('button[title="新建标签"], button[title="New label"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(canvas.getObjects()).toHaveLength(2);

    document.querySelector<HTMLButtonElement>('button[title="新建标签"], button[title="New label"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(0);
    expect(leavesWithoutPrompt()).toBe(true);
  });

  it("stays clean when no edit was made while the starter font loads", async () => {
    let pendingChecks = 0;
    vi.spyOn(CanvasUtils, "fontsPendingForCanvas").mockImplementation(() => pendingChecks++ === 0);
    const held = gate();
    const ensure = CanvasUtils.ensureCanvasFonts.bind(CanvasUtils);
    vi.spyOn(CanvasUtils, "ensureCanvasFonts").mockImplementationOnce(async canvas => {
      await held.pending;
      return ensure(canvas);
    });
    await mountApp();
    const starter = canvas.getObjects().map(object => object.type);
    held.release();
    await settle();
    await vi.waitFor(() => expect(docStatus().classList.contains("loading")).toBe(false));
    expect(canvas.getObjects().map(object => object.type)).toEqual(starter);
    expect(leavesWithoutPrompt()).toBe(true);
    expect(undoButton().disabled).toBe(true);
    expect(redoButton().disabled).toBe(true);
  });
});

describe("startup notice language and document safety", () => {
  it("re-renders a stored default failure without reloading the template or losing edits", async () => {
    localStorage.setItem("default_template", "{broken");
    const loadDefault = vi.spyOn(LocalStoragePersistence, "loadDefaultTemplateDetailed");
    await mountApp();
    await vi.waitFor(() => expect(notice()).toBeTruthy());

    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(notice()!.getAttribute("role")).toBe("alert");
    expect(notice()!.getAttribute("aria-live")).toBe("assertive");
    expect(notice()!.getAttribute("aria-atomic")).toBe("true");
    expect(noticeText()).toContain("不是有效的 JSON");
    expect(noticeText()).toContain("原始诊断：");
    expect(noticeButton()!.getAttribute("aria-label")).toBe("关闭提示");
    expect(noticeButton()!.textContent!.trim()).toBe("关闭");

    // The starter document, a real edit and the selection survive both the
    // language switch and dismissal; neither may re-read the default template.
    const starterCount = canvas.getObjects().length;
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(starterCount + 1);
    const rect = canvas.getObjects()[starterCount];
    canvas.setActiveObject(rect);
    canvas.requestRenderAll();
    await settle();

    await changeLocale("en");
    expect(noticeText()).toContain("not valid JSON");
    expect(noticeText()).toContain("Original diagnostic:");
    expect(noticeButton()!.getAttribute("aria-label")).toBe("Dismiss notice");
    expect(noticeButton()!.textContent!.trim()).toBe("Dismiss");
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(canvas.getObjects()).toHaveLength(starterCount + 1);
    expect(canvas.getActiveObject()).toBe(rect);

    noticeButton()!.click();
    await settle();
    expect(notice()).toBeNull();
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(canvas.getObjects()).toHaveLength(starterCount + 1);
    expect(canvas.getActiveObject()).toBe(rect);

    // The history stack was not reset by the notice interaction.
    undoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(starterCount);
    redoButton().click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(starterCount + 1);

    // Dismissal keeps the edit dirty, so New still asks before replacing it.
    document.querySelector<HTMLButtonElement>('button[title="新建标签"], button[title="New label"]')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
    document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
    await settle();
    expect(notice()).toBeNull();
  });

  it("does not read the failed link again when the notice language changes or closes", async () => {
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    const readLink = vi.spyOn(FileUtils, "readLabelFromUrl").mockRejectedValue(
      new LabelLinkError("Invalid character", {
        code: "base64-invalid",
        detail: "InvalidCharacterError: Invalid character",
      }),
    );
    vi.spyOn(FileUtils, "urlHashParamsToDict").mockReturnValue({ load: "link-fixture" });
    const loadDefault = vi.spyOn(LocalStoragePersistence, "loadDefaultTemplateDetailed");

    await mountApp();
    await vi.waitFor(() => expect(notice()).toBeTruthy());
    expect(readLink).toHaveBeenCalledTimes(1);
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(noticeText()).toContain("不是有效的 Base64");
    expect(noticeText()).toContain("原始诊断：InvalidCharacterError");
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(1));

    await changeLocale("en");
    expect(noticeText()).toContain("not valid Base64");
    expect(readLink).toHaveBeenCalledTimes(1);
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(canvas.getObjects()).toHaveLength(1);

    noticeButton()!.click();
    await settle();
    expect(notice()).toBeNull();
    expect(readLink).toHaveBeenCalledTimes(1);
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(canvas.getObjects()).toHaveLength(1);
  });

  it("names an unsupported object in a stored default and keeps the starter label", async () => {
    localStorage.setItem("default_template", JSON.stringify({
      title: "旧稿",
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "LocalTestShape127" }] },
    }));
    const loadDefault = vi.spyOn(LocalStoragePersistence, "loadDefaultTemplateDetailed");

    await mountApp();
    await vi.waitFor(() => expect(notice()).toBeTruthy());
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(noticeText()).toContain("无法加载默认模板");
    expect(noticeText()).toContain("不支持的图形对象类型“LocalTestShape127”");
    expect(noticeText()).toContain("位置：canvas.objects[0]");
    expect(noticeText()).toContain("Invalid or unsupported Fabric object");
    expect(canvas.getObjects()).toHaveLength(1);

    await changeLocale("en");
    expect(noticeText()).toContain("unsupported graphic object type “LocalTestShape127”");
    expect(noticeText()).toContain("at canvas.objects[0]");
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(canvas.getObjects()).toHaveLength(1);

    noticeButton()!.click();
    await settle();
    expect(notice()).toBeNull();
    expect(loadDefault).toHaveBeenCalledTimes(1);
    expect(canvas.getObjects()).toHaveLength(1);
  });

  it("names an unsupported object decoded from a real uload fragment", async () => {
    const encoded = Buffer.from(JSON.stringify({
      title: "旧稿",
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "LocalTestShape127" }] },
    })).toString("base64");
    const params = vi.spyOn(FileUtils, "urlHashParamsToDict").mockReturnValue({ uload: encoded });

    await mountApp();
    await vi.waitFor(() => expect(notice()).toBeTruthy());
    expect(params).toHaveBeenCalled();
    expect(noticeText()).toContain("无法打开标签链接");
    expect(noticeText()).toContain("不支持的图形对象类型“LocalTestShape127”");
    expect(noticeText()).toContain("位置：canvas.objects[0]");
    expect(noticeText()).toContain("Invalid or unsupported Fabric object");
    expect(canvas.getObjects()).toHaveLength(1);

    await changeLocale("en");
    expect(noticeText()).toContain("unsupported graphic object type “LocalTestShape127”");
    expect(noticeText()).toContain("at canvas.objects[0]");
    expect(params).toHaveBeenCalled();

    noticeButton()!.click();
    await settle();
    expect(notice()).toBeNull();
    expect(canvas.getObjects()).toHaveLength(1);
  });

  // Both app-owned font ceilings are rejected in the same preparation branch;
  // each must keep its own cause, family and byte limit in the live language.
  it.each([
    {
      stage: "compressed",
      family: "StoredFixture127",
      data: Buffer.alloc(MAX_COMPRESSED_FONT_BYTES + 1, 0).toString("base64"),
      zhCause: "随附字体“StoredFixture127”的压缩数据超过 1,500,000 字节上限",
      enCause: "The compressed data for the embedded font “StoredFixture127” is larger than 1,500,000 bytes",
      detail: "Compressed font data is too large.",
    },
    {
      stage: "decompressed",
      family: "ReviewFont127",
      data: gzipSync(Buffer.alloc(MAX_FONT_FILE_BYTES + 1, 65)).toString("base64"),
      zhCause: "随附字体“ReviewFont127”解压后超过 4 MiB 上限",
      enCause: "The embedded font “ReviewFont127” is larger than 4 MiB after decompression",
      detail: "DecompressionLimitError: Decompressed data exceeds the allowed size.",
    },
  ])("names the $stage font ceiling in a stored default and keeps the starter label", async (sample) => {
    localStorage.setItem("default_template", JSON.stringify({
      title: "Font ceiling",
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [] },
      fonts: [{
        family: sample.family,
        mimeType: "font/ttf",
        gzippedDataB64: sample.data,
      }],
    }));
    const loadDefault = vi.spyOn(LocalStoragePersistence, "loadDefaultTemplateDetailed");
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    try {
      await mountApp();
      await vi.waitFor(() => expect(notice()).toBeTruthy());
      expect(loadDefault).toHaveBeenCalledTimes(1);
      expect(noticeText()).toContain(sample.zhCause);
      expect(noticeText()).toContain("换用更小的字体或移除");
      expect(noticeText()).toContain(`原始诊断：${sample.detail}`);
      expect(canvas.getObjects()).toHaveLength(1);

      await changeLocale("en");
      expect(noticeText()).toContain(sample.enCause);
      expect(noticeText()).toContain(`Original diagnostic: ${sample.detail}`);
      expect(loadDefault).toHaveBeenCalledTimes(1);
      expect(canvas.getObjects()).toHaveLength(1);

      noticeButton()!.click();
      await settle();
      expect(notice()).toBeNull();
      expect(loadDefault).toHaveBeenCalledTimes(1);
      expect(canvas.getObjects()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
