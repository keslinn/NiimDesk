// @vitest-environment happy-dom
import { getClient } from "$/test/current-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { ActiveSelection, cache, FabricImage, FabricObject, FabricText, filters, Group, IText, Point, Rect, util, type TMat2D, type ControlActionHandler } from "fabric";
import App from "./App.svelte";
import { TextboxExt } from "./fabric-object/textbox-ext";
import { appendCalendarField, appendColumnField, appendSequenceVariable, capturePrintTime, printContent, printTextOverrides } from "./utils/canvas_preprocess";
import { calendarPlan, dateFormats, dateUnits, readCalendarFields } from "./utils/calendar_fields";
import { setObjectLocked } from "./utils/layer_utils";
import { calendarText } from "$/locale/calendar";
import { qrText } from "$/locale/qrcode";
import { printSequence, sequencePlan } from "./utils/batch_data";
import { get } from "svelte/store";
import { ConnectResult, NiimbotSerialClient } from "@mmote/niimbluelib";
import { Capacitor } from "@capacitor/core";
import { detectTransports, disconnect, printerInfo, printerName, printState } from "./printer";
import { ExportedLabelTemplateSchema } from "./types";
import { configureFabric } from "./defaults";
import { formatCompactMillimetres, millimetresForPixels, pixelsForMillimetres } from "./utils/label_resolution";
import { pixelsForPoints } from "./utils/font_size_pt";
import { paperScope } from "./utils/paper_scope";
import Barcode from "./fabric-object/barcode";
import QRCode from "./fabric-object/qrcode";
import ArUcoMarker from "./fabric-object/aruco";
import { CanvasUtils } from "./utils/canvas_utils";
import { readImageToneSettings, writeImageToneSettings } from "./utils/image_edit";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { FileUtils } from "./utils/file_utils";
import { LocalStoragePersistence } from "./utils/persistence";
import { inspectPng, PNG_PREFIX } from "./utils/preprint";
import { BUILTIN_ICON_FONT_FAMILY } from "$/icons/material_icons";
import { USER_ICONS_KEY } from "$/utils/user_icon_store";
import { ImportFileError, MAX_CANVAS_OBJECTS, fabricCanvasValidationError } from "$/utils/import_safety";
import { textFieldLabels } from "$/locale/text_fields";
import { topbarText } from "$/locale/topbar";
import { propsPanelText } from "$/locale/props_panel";
import { labelPresetsText } from "$/locale/label_presets";
import { fontsDialogText } from "$/locale/fonts_dialog";
import { dataDialogText } from "$/locale/data_dialog";
import { libraryText } from "$/locale/library";
import { downloadFallbackMessage, fileExportMessage, webSaveFailedMessage } from "$/locale/file_export";
import { LibraryProblemError } from "$/utils/library_problems";
import { replacePromptText } from "$/locale/replace_prompt";
import { canvasMenuText } from "$/locale/canvas_menu";
import { clipboardText } from "$/locale/clipboard";
import { editorStatusText } from "$/locale/editor_status";
import { barcodeText } from "$/locale/barcode";

let app: ReturnType<typeof mount>;
let canvas: CustomCanvas;

function gate() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { pending, release };
}

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

async function useNarrowProperties() {
  const descriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  window.dispatchEvent(new Event("resize"));
  await settle();
  return async () => {
    if (descriptor) Object.defineProperty(window, "innerWidth", descriptor);
    else Reflect.deleteProperty(window, "innerWidth");
    window.dispatchEvent(new Event("resize"));
    await settle();
  };
}

const button = (selector: string) => {
  const el = document.querySelector<HTMLButtonElement>(selector);
  expect(el, selector).toBeTruthy();
  return el!;
};
const click = async (selector: string) => {
  const el = button(selector);
  expect(el.disabled, selector).toBe(false);
  el.click();
  await settle();
  if (selector === newLabel) {
    button("[data-create-label]").click();
    await settle();
  }
};
// These history scenarios issue commands on the artwork after using other
// controls. Returning there is a separate gesture from dismissing a dialog.
const focusCanvas = () => {
  const area = document.querySelector<HTMLElement>(".canvas-area")!;
  area.focus({ preventScroll: true });
  return area;
};
// Model the browser's default action for the clipboard shortcuts: keydown,
// then a synchronous copy/cut/paste event carrying the shared system
// clipboard. A preventDefault in keydown suppresses that default action.
let systemClipboard: DataTransfer;
// A handler's private payload becomes the system clipboard only when it
// cancels the default action and actually wrote data; otherwise the browser
// leaves the previous clipboard content in place.
function commitClipboard(event: ClipboardEvent, payload: DataTransfer) {
  if (event.defaultPrevented && payload.types.length > 0) systemClipboard = payload;
}
const key = (letter: string) => {
  const area = focusCanvas();
  const event = new KeyboardEvent("keydown", {
    key: letter, ctrlKey: true, bubbles: true, cancelable: true,
  });
  area.dispatchEvent(event);
  if (event.defaultPrevented) return;
  if (letter === "c" || letter === "x") {
    const payload = new DataTransfer();
    const clipboardEvent = new ClipboardEvent(letter === "c" ? "copy" : "cut", {
      bubbles: true, cancelable: true,
    });
    Object.defineProperty(clipboardEvent, "clipboardData", { value: payload });
    area.dispatchEvent(clipboardEvent);
    commitClipboard(clipboardEvent, payload);
  } else if (letter === "v") {
    const clipboardEvent = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(clipboardEvent, "clipboardData", { value: systemClipboard });
    area.dispatchEvent(clipboardEvent);
  }
};
// The context menu runs the same synchronous copy/cut/paste event through
// document.execCommand. happy-dom does not implement the command, so model it.
const nativeClipboardCommand = (command: string): boolean => {
  if (command === "paste") {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: systemClipboard });
    (document.activeElement instanceof Element ? document.activeElement : document.body)
      .dispatchEvent(event);
    return event.defaultPrevented;
  }
  if (command !== "copy" && command !== "cut") return false;
  const payload = new DataTransfer();
  const event = new ClipboardEvent(command, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: payload });
  document.body.dispatchEvent(event);
  commitClipboard(event, payload);
  return event.defaultPrevented;
};
const types = () => canvas.getObjects().map(object => object.type);
const hasUnsavedChanges = () => document.querySelector(".doc-state")!.classList.contains("dirty-status");
const chip = () => document.querySelector(".doc-chip")!.textContent.replace(/\s+/g, " ").trim();
// Individual tests switch the persisted locale, so resolve the expected
// topbar wording from the language the mounted editor actually applied.
const activeTopbar = () => document.documentElement.lang === "en" ? topbarText.en : topbarText.zh_cn;
// The label library and its confirmation follow the same live locale.
const activeLibrary = () => document.documentElement.lang === "en" ? libraryText.en : libraryText.zh_cn;
const activeReplacePrompt = () =>
  document.documentElement.lang === "en" ? replacePromptText.en : replacePromptText.zh_cn;
// The batch data window follows the same live locale. Resolve its actions by
// the wording the mounted editor actually applied.
const activeDataDialog = () => document.documentElement.lang === "en" ? dataDialogText.en : dataDialogText.zh_cn;
// The canvas context menu and its internal clipboard item follow the same
// live locale as the rest of the employee interface.
const activeCanvasMenu = () => document.documentElement.lang === "en" ? canvasMenuText.en : canvasMenuText.zh_cn;
const activeClipboard = () => document.documentElement.lang === "en" ? clipboardText.en : clipboardText.zh_cn;
const activeEditorStatus = () =>
  document.documentElement.lang === "en" ? editorStatusText.en : editorStatusText.zh_cn;
const documentStatusText = () =>
  document.querySelector(".status .doc-state")!.textContent!.replace(/\s+/g, " ").trim();
// The object Properties panel follows the live locale too. Resolve arrange
// controls by their accessible names, which stay distinct when the same edge
// name appears for object alignment and safe-area alignment.
const activeProps = () => document.documentElement.lang === "en" ? propsPanelText.en : propsPanelText.zh_cn;
const menuButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".menu-btn")].find(el => el.textContent.trim() === text)!;
const libraryMenu = () => menuButton(activeTopbar().library);
const topbarMore = () => document.querySelector<HTMLButtonElement>(".topbar .menu-btn.more")!;
const fontsMenu = () => document.querySelector<HTMLButtonElement>(".topbar-menu > .fonts-entry")!;
const fontsMissingText = (count = 1) => activeTopbar().fontsManagerMissing(count);
const newLabel = 'button[title="新建标签"], button[title="New label"]';
const clearCanvas = 'button[title="清除画布"], button[title="Clear canvas"]';
const undo = ".undo-cluster .icon-btn:first-child";
const redo = ".undo-cluster .icon-btn:last-child";
const discard = ".replace-danger";
const target = ExportedLabelTemplateSchema.parse({
  title: "TargetABC",
  label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" as const },
  canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
});

const nativeExportRuntime = Capacitor as unknown as { Plugins?: Record<string, unknown> };

/** Replace only the native bridge; file content and editor setup stay real. */
function useNativeExport(options: {
  share?: (options: { title?: string; text?: string; url?: string }) => Promise<unknown>;
  writeFile?: (options: {
    path: string;
    data: string;
    directory: string;
    recursive?: boolean;
  }) => Promise<unknown>;
} = {}) {
  nativeExportRuntime.Plugins = {};
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
  vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(true);
  const writeFile = vi.fn(options.writeFile ?? (async () => ({ uri: "file:///cache/export" })));
  const share = vi.fn(options.share ?? (async () => ({ activityType: "" })));
  vi.spyOn(Capacitor, "registerPlugin").mockImplementation(((name: string) => {
    const plugin = name === "Filesystem"
      ? { writeFile }
      : name === "Share"
        ? { share }
        : undefined;
    if (!plugin) throw new Error(`Unexpected plugin ${name}`);
    (nativeExportRuntime.Plugins ??= {})[name] = plugin;
    return plugin;
  }) as unknown as typeof Capacitor.registerPlugin);
  return { writeFile, share };
}

beforeEach(async () => {
  localStorage.clear();
  systemClipboard = new DataTransfer();
  Object.defineProperty(document, "execCommand", { configurable: true, value: nativeClipboardCommand });
  window.history.replaceState(null, "", "/");
  configureFabric();
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [], check: () => true } });
  // Fabric runs the real object, selection and JSON code; drawing is outside this test.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: TMat2D = [1, 0, 0, 1, 0, 0];
    const stack: TMat2D[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: (...next: TMat2D) => { matrix = util.multiplyTransformMatrices(matrix, next); },
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText(text: string) {
        return { width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 };
      },
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    canvas = this;
    return setPadding.call(this, padding);
  });
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
  await click('[data-tool="rect"]');
  await click('[data-tool="circle"]');
});

afterEach(async () => {
  await unmount(app);
  nativeExportRuntime.Plugins = {};
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  Reflect.deleteProperty(document, "execCommand");
  window.history.replaceState(null, "", "/");
});

async function openTarget(source: "library" | "json" | "link") {
  if (source === "link") {
    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(target)));
    window.dispatchEvent(new Event("hashchange"));
  } else {
    const library = libraryMenu();
    library.click();
    await settle();
    if (source === "library") await click(".thumb");
    else {
      vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(target));
      const importButton = [...document.querySelectorAll("button")].find(el => el.textContent.trim() === activeLibrary().importLabel)!;
      importButton.click();
    }
  }
  await settle();
}

it.each(["library", "json", "link"] as const)("keeps %s and its fresh history after an old Undo finishes", async source => {
  expect(LocalStoragePersistence.saveLabels([target])).toEqual({ zodErrors: [], otherErrors: [] });
  const savedKey = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .find(key => localStorage.getItem(key)?.includes("TargetABC"))!;
  const bytes = localStorage.getItem(savedKey);
  expect(bytes).toContain("TargetABC");
  const held = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await held.pending;
    return validate(state);
  });
  await click(undo);
  expect(button(newLabel).disabled).toBe(true);
  await openTarget(source);
  await click(discard);
  expect(types()).toEqual(["circle"]);
  held.release();
  await settle();
  expect(types()).toEqual(["circle"]);
  expect(chip()).toMatch(new RegExp(`TargetABC · 40 × 21 ${activeTopbar().millimetres}`));
  expect(canvas.getActiveObject()).toBeUndefined();
  expect(button(undo).disabled).toBe(true);
  expect(button(redo).disabled).toBe(true);
  expect(localStorage.getItem(savedKey)).toBe(bytes);
  await click('[data-tool="line"]');
  await click(undo);
  expect(types()).toEqual(["circle"]);
});

it("keeps an edit made during the final history decode, including its selection and Undo/Redo branch", async () => {
  const held = gate();
  const load = FileUtils.loadCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (destination, state) => {
    await held.pending;
    return load(destination, state);
  });
  await click(undo);
  await click('[data-tool="line"]');
  held.release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle", "polyline"]);
  expect(canvas.getActiveObject()?.type).toBe("polyline");
  expect(hasUnsavedChanges()).toBe(true);
  expect(button(redo).disabled).toBe(true);
  await click(undo);
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  await click(redo);
  expect(types()).toEqual(["textbox", "rect", "circle", "polyline"]);
});

it.each(["line", "rect", "circle"])("edits independent dash lengths and gaps on a %s through history and duplication", async tool => {
  await click(`[data-tool="${tool}"]`);
  const field = (id: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>("#pp-" + id)!;
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const pattern = () => canvas.getObjects().at(-1)!.strokeDashArray;
  expect(field("line-style").value).toBe("solid");
  if (tool === "rect") await enter("radius", "7");
  await enter("line-style", "dashed");
  expect(pattern()).toEqual([8, 4]);
  await enter("dashLength", "11.5");
  await enter("dashGap", "6");
  for (const invalid of ["", "0", "-1", "99999"]) {
    await enter("dashGap", invalid);
    expect(field("dashGap").value).toBe("6");
  }
  expect(pattern()).toEqual([11.5, 6]);
  await click(undo);
  expect(pattern()).toEqual([11.5, 4]);
  await click(redo);
  expect(pattern()).toEqual([11.5, 6]);
  const original = canvas.getObjects().at(-1)!;
  canvas.setActiveObject(original);
  await settle();
  key("d");
  await settle();
  expect(canvas.getObjects().at(-1)).not.toBe(original);
  expect(pattern()).toEqual([11.5, 6]);
  await enter("line-style", "solid");
  expect(pattern()).toBeNull();
  expect(field("dashLength")).toBeNull();
  expect(original.strokeDashArray).toEqual([11.5, 6]);
  expect(original).toMatchObject({ stroke: "black", strokeWidth: 3, fill: "transparent" });
  if (tool === "rect") expect(original).toMatchObject({ rx: 7, ry: 7 });
});

it("preserves an edited paper dash through a corner drag, undo and redo", async () => {
  await click('[data-tool="rect"]');
  const rect = canvas.getActiveObject() as Rect;
  rect.set({ strokeUniform: false, strokeLineCap: "square", strokeWidth: 6 });
  rect.setCoords();
  const style = document.querySelector<HTMLSelectElement>("#pp-line-style")!;
  style.value = "dashed";
  style.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(rect.strokeDashArray).toEqual([8, 10]);
  const corner = rect.oCoords.br.scalarMultiply(canvas.getRetinaScaling());
  const start = { clientX: corner.x, clientY: corner.y, bubbles: true, button: 0 };
  const end = { ...start, clientX: corner.x - 16, clientY: corner.y - 10 };
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { ...start, buttons: 1 }));
  document.dispatchEvent(new MouseEvent("mousemove", { ...end, buttons: 1 }));
  document.dispatchEvent(new MouseEvent("mouseup", end));
  await settle();
  expect(rect.scaleX).toBeLessThan(1);
  expect((rect.strokeDashArray![1] - 6) * rect.scaleX).toBeCloseTo(4);
  const pattern = rect.strokeDashArray;
  await click(undo);
  expect(canvas.getObjects().at(-1)!.strokeDashArray).toEqual([8, 10]);
  await click(redo);
  expect(canvas.getObjects().at(-1)!.strokeDashArray).toEqual(pattern);
  expect(document.querySelector<HTMLInputElement>("#pp-dashGap")!.value).toBe("4");
});

it("syncs a stretched rounded outline dash before recording radius history", async () => {
  await click('[data-tool="rect"]');
  const rect = canvas.getActiveObject() as Rect;
  const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
  rect.set({
    width: 99, height: 19, rx: 0, ry: 0, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "butt", stroke: "black", fill: "transparent", scaleX, scaleY,
  });
  rect.setCoords();
  const field = (id: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>("#pp-" + id)!;
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const shape = () => canvas.getObjects().at(-1) as Rect;
  const outline = (radius: number) => 2 * (99 + 19) - (8 - 2 * Math.PI) * radius;

  await enter("line-style", "dashed");
  await enter("dashLength", "320");
  expect(rect.rx).toBe(0);
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleX, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);

  await enter("radius", "5");
  expect(rect).toMatchObject({ rx: 5, ry: 5 });
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleY, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);
  expect(rect.strokeDashArray![0] + rect.strokeDashArray![1]).toBeLessThanOrEqual(outline(5));

  await click(undo);
  expect(shape()).toMatchObject({ rx: 0, ry: 0 });
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / shape().scaleX, 6);
  await click(redo);
  expect(shape()).toMatchObject({ rx: 5, ry: 5 });
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / shape().scaleY, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / shape().scaleX, 6);

  await enter("radius", "7");
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / shape().scaleY, 6);
  expect(shape().strokeDashArray![0] + shape().strokeDashArray![1])
    .toBeLessThanOrEqual(outline(7));
  await enter("radius", "9");
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / shape().scaleY, 6);
  expect(shape().strokeDashArray![0] + shape().strokeDashArray![1])
    .toBeLessThanOrEqual(outline(9));

  await enter("radius", "0");
  expect(shape()).toMatchObject({ rx: 0, ry: 0 });
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / shape().scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / shape().scaleX, 6);

  await enter("radius", "9");
  await enter("dashGap", "5");
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / shape().scaleY, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(5 / shape().scaleX, 6);
  await click(undo);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / shape().scaleX, 6);
  await click(redo);
  expect(shape().strokeDashArray![1]).toBeCloseTo(5 / shape().scaleX, 6);
});

it("matches radius-first dashed authoring through the properties panel", async () => {
  await click('[data-tool="rect"]');
  const rect = canvas.getActiveObject() as Rect;
  rect.set({
    width: 99, height: 19, rx: 5, ry: 5, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "butt", stroke: "black", fill: "transparent",
    scaleX: 12 * 11.81 / 101, scaleY: 12 * 11.81 / 21,
  });
  rect.setCoords();
  const field = (id: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>("#pp-" + id)!;
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  await enter("line-style", "dashed");
  await enter("dashLength", "320");
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / rect.scaleY, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / rect.scaleX, 6);
  expect(rect.strokeDashArray![0] + rect.strokeDashArray![1])
    .toBeLessThanOrEqual(2 * (99 + 19) - (8 - 2 * Math.PI) * 5);
  await enter("dashGap", "5");
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / rect.scaleY, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(5 / rect.scaleX, 6);
});

it("keeps a short dashed run beside a large gap through panel edits and history", async () => {
  await click('[data-tool="rect"]');
  const rect = canvas.getActiveObject() as Rect;
  const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
  rect.set({
    width: 99, height: 19, rx: 9, ry: 9, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "butt", stroke: "black", fill: "transparent", scaleX, scaleY,
  });
  rect.setCoords();
  const field = (id: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>("#pp-" + id)!;
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const shape = () => canvas.getObjects().at(-1) as Rect;

  await enter("line-style", "dashed");
  await enter("dashGap", "315");
  expect(rect.strokeDashArray![0]).toBeCloseTo(8 / scaleX, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(315 / scaleX, 6);
  await enter("dashLength", "2");
  expect(rect.strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(315 / scaleX, 6);
  expect(rect).toMatchObject({ labelDeskDash: [2, 315] });

  await click(undo);
  expect(shape().strokeDashArray![0]).toBeCloseTo(8 / scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(315 / scaleX, 6);
  await click(redo);
  expect(shape().strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(315 / scaleX, 6);

  await enter("dashGap", "4");
  expect(shape().strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);
  await enter("dashGap", "315");
  expect(shape().strokeDashArray![0]).toBeCloseTo(2 / scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(315 / scaleX, 6);
});

it("keeps net seam clearance on a rounded square-cap box through panel edits and history", async () => {
  await click('[data-tool="rect"]');
  const rect = canvas.getActiveObject() as Rect;
  const scaleX = 12 * 8 / 101, scaleY = 12 * 8 / 21;
  rect.set({
    width: 99, height: 19, rx: 0, ry: 0, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "square", stroke: "black", fill: "transparent", scaleX, scaleY,
  });
  rect.setCoords();
  const field = (id: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>("#pp-" + id)!;
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const shape = () => canvas.getObjects().at(-1) as Rect;

  await enter("line-style", "dashed");
  await enter("dashGap", "220");
  await enter("dashLength", "208");
  expect(rect.strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(220 / scaleX + 2, 6);
  expect(rect).toMatchObject({ labelDeskDash: [208, 220] });
  expect(field("dashLength").value).toBe("208");
  expect(field("dashGap").value).toBe("220");
  await enter("radius", "9");
  expect(rect).toMatchObject({ rx: 9, ry: 9, labelDeskDash: [208, 220] });
  expect(rect.strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(220 / scaleX + 2, 6);

  await click(undo);
  expect(shape()).toMatchObject({ rx: 0, ry: 0 });
  expect(shape().strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);
  await click(redo);
  expect(shape()).toMatchObject({ rx: 9, ry: 9 });
  expect(shape().strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);

  await enter("dashGap", "4");
  expect(shape().strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / scaleX + 2, 6);
  await enter("radius", "0");
  expect(shape().strokeDashArray![0]).toBeCloseTo(208 / scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / scaleX + 2, 6);
  await enter("radius", "9");
  expect(shape().strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / scaleX + 2, 6);
  await enter("dashGap", "220");
  expect(shape().strokeDashArray![0]).toBeCloseTo(208 / scaleY, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(220 / scaleX + 2, 6);
});

it("restores the authored dash direction after a gap-driven fit switch through the panel", async () => {
  await click('[data-tool="rect"]');
  const rect = canvas.getActiveObject() as Rect;
  const scaleX = 12 * 11.81 / 101, scaleY = 12 * 11.81 / 21;
  rect.set({
    width: 99, height: 19, rx: 2, ry: 2, strokeWidth: 2, strokeUniform: false,
    strokeLineCap: "butt", stroke: "black", fill: "transparent", scaleX, scaleY,
  });
  rect.setCoords();
  const field = (id: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>("#pp-" + id)!;
  const enter = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const shape = () => canvas.getObjects().at(-1) as Rect;

  await enter("line-style", "dashed");
  await enter("dashLength", "320");
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleX, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);
  await enter("dashGap", "8");
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleY, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(8 / scaleX, 6);
  await enter("dashGap", "4");
  expect(rect.strokeDashArray![0]).toBeCloseTo(320 / scaleX, 6);
  expect(rect.strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);
  expect(rect).toMatchObject({ labelDeskDash: [320, 4] });

  await click(undo);
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / scaleY, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(8 / scaleX, 6);
  await click(redo);
  expect(shape().strokeDashArray![0]).toBeCloseTo(320 / scaleX, 6);
  expect(shape().strokeDashArray![1]).toBeCloseTo(4 / scaleX, 6);
});

it("steps serial numbers exactly across the safe integer boundary and keeps the edit in history", async () => {
  await click('[data-tool="sequence"]');
  const field = (name = "step") => document.querySelector<HTMLInputElement>("#pp-sequence-" + name)!;
  const enter = async (value: string, name?: string) => {
    const input = field(name);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
  };
  const keyStep = async (key: string) => {
    field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await tick();
  };
  const checkStep = (step: string, second: string) => {
    expect(field().value).toBe(step);
    expect((canvas.getActiveObject() as TextboxExt).labelDeskSequence?.step).toBe(step);
    expect(document.querySelectorAll(".sequence-example")[1].textContent).toBe(second);
  };
  await enter("2", "count");
  await enter("9007199254740993");
  await keyStep("ArrowDown");
  checkStep("9007199254740992", "9007199254740993");
  const box = canvas.getActiveObject() as TextboxExt;
  const plan = sequencePlan(printSequence(CanvasUtils.serializeCanvas(canvas))!, 2);
  expect(plan.rows.flatMap(row => {
    const text = printTextOverrides(canvas, row.values, undefined, row.sequenceIndex).get(box) ?? box.text;
    return Array(row.quantity).fill(text);
  })).toEqual(["0001", "0001", "9007199254740993", "9007199254740993"]);
  await click(undo);
  checkStep("9007199254740993", "9007199254740994");
  await click(redo);
  checkStep("9007199254740992", "9007199254740993");
  await keyStep("ArrowUp");
  checkStep("9007199254740993", "9007199254740994");
  await enter("1");
  await keyStep("ArrowDown");
  checkStep("1", "0002");
  await enter("1.5");
  await keyStep("ArrowUp");
  expect(document.querySelector(".sequence-summary [role=alert]")).toBeTruthy();
  expect(document.querySelector(".sequence-example")).toBeNull();
});

it("keeps a property input typed during Undo until its change event commits", async () => {
  const held = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await held.pending;
    return validate(state);
  });
  await click(undo);
  expect(documentStatusText()).toBe(activeEditorStatus().documentState.restoring);
  const x = document.querySelector<HTMLInputElement>("#pp-x")!;
  x.focus();
  x.value = "7";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  held.release();
  await settle();
  expect(document.querySelector("#pp-x")).toBe(x);
  x.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(canvas.getActiveObject()?.left).toBe(56);
  expect(types()).toEqual(["textbox", "rect", "circle"]);
});

it.each(["decode", "live install"])("keeps the document and cursor on a %s failure and permits retry", async stage => {
  const objects = canvas.getObjects();
  const active = canvas.getActiveObject();
  vi.spyOn(console, "error").mockImplementation(() => {});
  if (stage === "decode") {
    vi.spyOn(FileUtils, "loadCanvasState").mockRejectedValueOnce(new Error("Image decode failed"));
  } else {
    vi.spyOn(canvas, "setLabelProps").mockImplementationOnce(() => { throw new Error("Install failed"); });
  }
  await click(undo);
  expect(document.querySelector(".history-error")).not.toBeNull();
  expect(documentStatusText()).toBe(activeEditorStatus().documentState.restoreFailed);
  expect(canvas.getObjects()).toHaveLength(objects.length);
  expect(canvas.getObjects().every((object, index) => object === objects[index])).toBe(true);
  expect(canvas.getActiveObject()).toBe(active);
  expect(button(redo).disabled).toBe(true);
  await click(undo);
  expect(types()).toEqual(["textbox", "rect"]);
  expect(button(redo).disabled).toBe(false);
});

it.each(["new", "library", "link"] as const)("scopes queued pastes to the document before %s", async source => {
  LocalStoragePersistence.saveLabels([target]);
  const selected = canvas.getActiveObject()!;
  const held = gate();
  const clone = selected.clone.bind(selected);
  vi.spyOn(selected, "clone").mockImplementationOnce(async () => {
    await held.pending;
    return clone();
  });
  key("c"); key("v"); key("v");
  if (source === "new") await click(newLabel);
  else await openTarget(source);
  await click(discard);
  const expected = source === "new" ? [] : ["circle"];
  held.release();
  await settle();
  expect(types()).toEqual(expected);
  expect(hasUnsavedChanges()).toBe(false);
  expect(button(undo).disabled).toBe(true);
  key("v");
  await settle();
  expect(types()).toEqual([...expected, "circle"]);
  expect(canvas.getActiveObject()?.left).toBe(selected.left + 10);
  await click(undo);
  expect(types()).toEqual(expected);
});

it("lets the new document paste while the old insertion clone is still decoding", async () => {
  key("c");
  await settle();
  const held = gate();
  const clone = FabricObject.prototype.clone;
  vi.spyOn(FabricObject.prototype, "clone").mockImplementationOnce(async function (this: FabricObject) {
    await held.pending;
    return clone.call(this);
  });
  key("v");
  await settle();
  await click(newLabel);
  await click(discard);
  key("v");
  await settle();
  expect(types()).toEqual(["circle"]);
  held.release();
  await settle();
  expect(types()).toEqual(["circle"]);
  await click(undo);
  expect(types()).toEqual([]);
});

it.each(["cancel", "failed install"] as const)("keeps the original paste target after a %s", async result => {
  const held = gate();
  const selected = canvas.getActiveObject()!;
  const clone = selected.clone.bind(selected);
  vi.spyOn(selected, "clone").mockImplementationOnce(async () => {
    await held.pending;
    return clone();
  });
  key("c"); key("v");
  await openTarget("json");
  if (result === "cancel") await click(".replace-secondary");
  else {
    vi.spyOn(FileUtils, "loadCanvasState").mockRejectedValueOnce(new Error("decode failed"));
    await click(discard);
  }
  held.release();
  await settle();
  expect(hasUnsavedChanges()).toBe(true);
  expect(chip()).toMatch(new RegExp(`${activeTopbar().untitled} · 50 × 30 ${activeTopbar().millimetres}`));
  expect(types()).toEqual(["textbox", "rect", "circle", "circle"]);
  expect(canvas.getActiveObject()?.type).toBe("circle");
});

it.each(["cancel", "rollback", "open", "rollback failure"] as const)(
  "applies a delayed Duplicate only to its original document after JSON %s", async outcome => {
    const selected = canvas.getActiveObject()!;
    const expectedCopyX = selected.left + 10;
    const copying = gate();
    const clone = selected.clone.bind(selected);
    vi.spyOn(selected, "clone").mockImplementationOnce(async () => {
      const copy = await clone();
      await copying.pending;
      return copy;
    });
    key("d");
    await openTarget("json");
    if (outcome === "cancel") {
      await click(".replace-secondary");
      copying.release();
    } else {
      const installing = gate();
      const load = FileUtils.loadCanvasState.bind(FileUtils);
      const loads = vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (destination, state) => {
        await load(destination, state);
        await installing.pending;
        if (outcome !== "open") throw new Error("failed to finish installing the incoming label");
      });
      if (outcome === "rollback failure") {
        loads.mockRejectedValueOnce(new Error("cannot restore original canvas"));
        vi.spyOn(console, "error").mockImplementation(() => {});
      }
      await click(discard);
      expect(types()).toEqual(["circle"]);
      copying.release();
      await settle();
      expect(types()).toEqual(["circle"]); // The copy cannot enter the temporary target.
      installing.release();
    }
    await settle();

    if (outcome === "open" || outcome === "rollback failure") {
      expect(types()).toEqual(["circle"]);
      expect(canvas.getActiveObject()).toBeUndefined();
      if (outcome === "open") {
        expect(chip()).toContain("TargetABC");
        expect(hasUnsavedChanges()).toBe(false);
        expect(button(undo).disabled).toBe(true);
      } else {
        expect(document.body.textContent).toContain("failed to finish installing");
      }
      return;
    }
    expect(types()).toEqual(["textbox", "rect", "circle", "circle"]);
    expect(hasUnsavedChanges()).toBe(true);
    expect(chip()).toMatch(new RegExp(`${activeTopbar().untitled} · 50 × 30 ${activeTopbar().millimetres}`));
    expect(canvas.getActiveObject()).toBe(canvas.getObjects()[3]);
    expect(canvas.getActiveObject()?.left).toBe(expectedCopyX);
    await click(undo);
    expect(types()).toEqual(["textbox", "rect", "circle"]);
    await click(redo);
    expect(types()).toEqual(["textbox", "rect", "circle", "circle"]);
    expect(canvas.getObjects()[3].left).toBe(expectedCopyX);
  },
);

it.each(["unavailable redo", "failed undo"])("preserves an already requested paste in the same document after %s", async scenario => {
  const selected = canvas.getActiveObject()!;
  const copier = gate();
  const clone = selected.clone.bind(selected);
  vi.spyOn(selected, "clone").mockImplementationOnce(async () => {
    await copier.pending;
    return clone();
  });
  key("c"); key("v");
  await settle();
  if (scenario === "unavailable redo") {
    expect(button(redo).disabled).toBe(true);
    key("y");
  } else {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(FileUtils, "validateCanvasState").mockRejectedValueOnce(new Error("decode failed"));
    await click(undo);
    expect(document.querySelector(".history-error")).not.toBeNull();
    expect(documentStatusText()).toBe(activeEditorStatus().documentState.restoreFailed);
  }
  await settle();
  copier.release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle", "circle"]);
  expect(canvas.getActiveObject()?.type).toBe("circle");
});

it("keeps a later cut edit requested during old history, even if the cut's clipboard clone is delayed", async () => {
  const decoding = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await decoding.pending;
    return validate(state);
  });
  await click(undo);
  selectObject(object => object.type === "rect");
  await settle();
  const cutting = canvas.getActiveObject()!;
  expect(cutting.type).toBe("rect");
  const copier = gate();
  const clone = cutting.clone.bind(cutting);
  vi.spyOn(cutting, "clone").mockImplementationOnce(async () => {
    await copier.pending;
    return clone();
  });
  key("x");
  await settle();
  decoding.release();
  await settle();
  copier.release();
  await settle();
  expect(types()).toEqual(["textbox", "circle"]);
});

it.each(["installed", "failed"])("waits for a later Undo to settle before applying an older ready paste (%s)", async outcome => {
  const copier = gate();
  const selected = canvas.getActiveObject()!;
  const clone = selected.clone.bind(selected);
  vi.spyOn(selected, "clone").mockImplementationOnce(async () => {
    await copier.pending;
    return clone();
  });
  key("c"); key("v");
  const decoding = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await decoding.pending;
    if (outcome === "failed") throw new Error("decode failed");
    return validate(state);
  });
  await click(undo);
  copier.release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  decoding.release();
  await settle();
  expect(types()).toEqual(outcome === "installed" ? ["textbox", "rect"] : ["textbox", "rect", "circle", "circle"]);
  expect(button(redo).disabled).toBe(outcome !== "installed");
});

function holdHistory() {
  const gateForHistory = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await gateForHistory.pending;
    return validate(state);
  });
  return gateForHistory;
}

it("completes the pending Undo when the later Image picker is cancelled", async () => {
  const pendingUndo = holdHistory();
  let picker: HTMLInputElement | undefined;
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    if (this.type === "file") picker = this;
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  await click(undo);
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  await click('.tool[data-tool="image"]');
  expect(picker?.accept).toContain("image/png");
  pendingUndo.release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  picker!.dispatchEvent(new Event("cancel"));
  await settle();
  expect({ objects: types(), redoDisabled: button(redo).disabled }).toEqual({ objects: ["textbox", "rect"], redoDisabled: false });
});

it.each([
  ["cut", true], ["cut", false], ["paste", true], ["paste", false], ["duplicate", true],
] as const)("preserves Undo when later %s fails (history ready first: %s)", async (operation, historyFirst) => {
  const pendingUndo = holdHistory();
  const pendingClipboard = gate();
  const active = canvas.getActiveObject()!;
  vi.spyOn(active, "clone").mockImplementationOnce(async () => {
    await pendingClipboard.pending;
    throw new Error("cannot clone object");
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  await click(undo);
  if (operation === "cut") key("x");
  else if (operation === "duplicate") key("d");
  else { key("c"); key("v"); }
  await settle();
  (historyFirst ? pendingUndo : pendingClipboard).release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  (historyFirst ? pendingClipboard : pendingUndo).release();
  await settle();
  expect({ objects: types(), redoDisabled: button(redo).disabled }).toEqual({ objects: ["textbox", "rect"], redoDisabled: false });
});

it("keeps the old history when a later document replacement is declined", async () => {
  const pendingUndo = holdHistory();
  await click(undo);
  await openTarget("json");
  pendingUndo.release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  await click(".replace-secondary");
  expect(types()).toEqual(["textbox", "rect"]);
  expect(button(redo).disabled).toBe(false);
});

it.each(["valid", "failed"])("honors command order with a paste on each side of Undo and a %s later paste", async outcome => {
  key("c");
  await settle();
  const first = gate();
  const clone = FabricObject.prototype.clone;
  const clones = vi.spyOn(FabricObject.prototype, "clone").mockImplementationOnce(async function (this: FabricObject) {
    await first.pending;
    return clone.call(this);
  });
  key("v");
  await settle();
  const pendingUndo = holdHistory();
  await click(undo);
  if (outcome === "failed") {
    vi.spyOn(console, "error").mockImplementation(() => {});
    clones.mockRejectedValueOnce(new Error("cannot clone clipboard"));
  }
  key("v");
  await settle();
  first.release();
  await settle();
  pendingUndo.release();
  await settle();
  expect(types()).toEqual(outcome === "valid" ? ["textbox", "rect", "circle", "circle", "circle"] : ["textbox", "rect"]);
  expect(button(redo).disabled).toBe(outcome === "valid");
});

it.each(["empty", "original"])("completes Undo when the X field submits its %s value", async input => {
  const held = holdHistory();
  await click(undo);
  const x = document.querySelector<HTMLInputElement>("#pp-x")!;
  const original = canvas.getActiveObject()!.left;
  x.focus();
  x.value = input === "empty" ? "" : String(original / 8);
  x.dispatchEvent(new Event("input", { bubbles: true }));
  held.release();
  await settle();
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  x.dispatchEvent(new Event("change", { bubbles: true }));
  x.blur();
  expect(canvas.getActiveObject()!.left).toBe(original);
  await settle();
  expect(types()).toEqual(["textbox", "rect"]);
  expect(button(redo).disabled).toBe(false);
});

it("keeps history working while a user types only a saved preset name", async () => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  expect(canvas.getActiveObject()).toBeUndefined();
  const name = document.querySelector<HTMLInputElement>("#pp-preset-name")!;
  expect(name).toBeTruthy();
  const history = holdHistory();
  await click(undo);
  name.focus();
  name.value = "Desk preset";
  name.dispatchEvent(new InputEvent("input", { bubbles: true }));
  history.release();
  await settle();
  expect(name.value).toBe("Desk preset");
  expect({ objects: types(), redoDisabled: button(redo).disabled }).toEqual({
    objects: ["textbox", "rect"], redoDisabled: false,
  });
});


function contact(identifier: number, target: Element, x = 0, y = 0) {
  return { identifier, target, clientX: x, clientY: y, pageX: x, pageY: y };
}

function dispatchTouch(type: string, target: Element, touches: ReturnType<typeof contact>[], changed: ReturnType<typeof contact>[]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: changed } });
  target.dispatchEvent(event);
}

async function editStarterText() {
  await click('[data-zoom="actual"]');
  const [starter, rectangle, circle] = canvas.getObjects();
  rectangle.set({ left: 400, top: 400 }).setCoords();
  circle.set({ left: 450, top: 450 }).setCoords();
  const text = starter as IText;
  canvas.setActiveObject(text);
  text.enterEditing();
  await settle();
  const at = text.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  return { text, at, input: text.hiddenTextarea!, surface: canvas.upperCanvasEl };
}

it.each(["touchend", "touchcancel"])("keeps a finger's text selection through mouse hover and %s", async ending => {
  const { text, at, input, surface } = await editStarterText();
  try {
    const touch = (type: string, dx: number) => {
      const point = contact(0, surface, at.x + dx, at.y);
      dispatchTouch(type, surface, type === ending ? [] : [point], [point]);
    };
    const range = () => [text.selectionStart, text.selectionEnd];
    const hover = (dx: number) => surface.dispatchEvent(new MouseEvent("mousemove", {
      bubbles: true, buttons: 0, clientX: at.x + dx, clientY: at.y,
    }));

    touch("touchstart", 0);
    const caret = text.selectionStart;
    touch("touchmove", 35);
    const right = range();
    expect(right[1]).toBeGreaterThan(caret);
    hover(-30);
    expect(range()).toEqual(right);
    expect([input.selectionStart, input.selectionEnd]).toEqual(right);

    touch("touchmove", -30);
    const left = range();
    expect(left[0]).toBeLessThan(caret);
    expect(left[1]).toBe(caret);
    hover(35);
    touch(ending, -30);
    expect(range()).toEqual(left);
    expect([input.selectionStart, input.selectionEnd]).toEqual(left);
    const original = text.text;
    input.setRangeText("X", input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    expect(text.text).toBe(original.slice(0, left[0]) + "X" + original.slice(left[1]));
  } finally {
    text.exitEditing();
    await settle();
  }
});

it("releases a cancelled press inside selected text without moving the insertion point", async () => {
  const { text, at, input, surface } = await editStarterText();
  try {
    text.selectAll();
    const point = contact(11, surface, at.x, at.y);
    dispatchTouch("touchstart", surface, [point], [point]);
    expect(text.shouldStartDragging()).toBe(true);
    dispatchTouch("touchcancel", surface, [], [point]);
    expect(text.shouldStartDragging()).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 410));
    for (const type of ["mousedown", "mouseup"]) {
      surface.dispatchEvent(new MouseEvent(type, {
        bubbles: true, button: 1, buttons: type === "mousedown" ? 4 : 0, clientX: at.x - 10, clientY: at.y,
      }));
    }
    input.setRangeText("Z", input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    expect(text.text).toBe("Z");
  } finally {
    text.exitEditing();
    await settle();
  }
});

it("keeps the mouse selection and transform when a later screen contact is cancelled", async () => {
  const { text, at, input, surface } = await editStarterText();
  const mouse = (type: string, dx: number, buttons: number) => surface.dispatchEvent(new MouseEvent(type, {
    bubbles: true, button: 0, buttons, clientX: at.x + dx, clientY: at.y,
  }));
  try {
    mouse("mousedown", 0, 1);
    const transform = canvas._currentTransform;
    expect(transform?.target).toBe(text);
    const caret = text.selectionStart;
    const finger = contact(11, surface, at.x - 15, at.y);
    dispatchTouch("touchstart", surface, [finger], [finger]);
    dispatchTouch("touchmove", surface, [finger], [finger]);
    dispatchTouch("touchcancel", surface, [], [finger]);
    expect(canvas._currentTransform).toBe(transform);
    expect([input.selectionStart, input.selectionEnd]).toEqual([caret, caret]);
    mouse("mousemove", 35, 1);
    mouse("mouseup", 35, 0);
    expect(input.selectionStart).toBe(caret);
    expect(input.selectionEnd).toBeGreaterThan(caret);
    expect(canvas._currentTransform).toBeNull();
  } finally {
    text.exitEditing();
    await settle();
  }
});

it.each([false, true])("preserves the text input range after an owned touch is cancelled (dragged: %s)", async dragged => {
  const { text, at, input, surface } = await editStarterText();
  try {
    const owner = contact(11, surface, at.x, at.y);
    let last = owner;
    const range = () => [text.selectionStart, text.selectionEnd];
    dispatchTouch("touchstart", surface, [owner], [owner]);
    const caret = text.selectionStart;
    expect(range()).toEqual([caret, caret]);
    if (dragged) {
      const other = contact(22, document.querySelector(".topbar")!);
      dispatchTouch("touchstart", other.target, [owner, other], [other]);
      dispatchTouch("touchcancel", other.target, [owner], [other]);
      last = contact(11, surface, at.x + 35, at.y);
      dispatchTouch("touchmove", surface, [last], [last]);
      expect(text.selectionEnd).toBeGreaterThan(caret);
    }
    const selected = range();
    dispatchTouch("touchcancel", surface, [], [last]);
    surface.dispatchEvent(new MouseEvent("mousemove", {
      bubbles: true, buttons: 0, clientX: at.x - 30, clientY: at.y,
    }));
    expect(text.isEditing).toBe(true);
    expect(range()).toEqual(selected);
    expect([input.selectionStart, input.selectionEnd]).toEqual(selected);

    const original = text.text;
    input.setRangeText("X", input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    expect(text.text).toBe(original.slice(0, selected[0]) + "X" + original.slice(selected[1]));

    await settle();
    const center = text.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
    const next = contact(33, surface, center.x, center.y);
    dispatchTouch("touchstart", surface, [next], [next]);
    const anchor = text.selectionStart;
    const move = contact(33, surface, center.x + 35, center.y);
    dispatchTouch("touchmove", surface, [move], [move]);
    expect(text.selectionEnd).toBeGreaterThan(anchor);
    const nextRange = range();
    dispatchTouch("touchend", surface, [], [move]);
    expect(range()).toEqual(nextRange);
  } finally {
    text.exitEditing();
    await settle();
  }
});

it.each([
  ["touchend", false], ["touchcancel", false], ["touchcancel", true],
] as const)("finishes the Fabric gesture on %s (object moved: %s)", async (ending, move) => {
  await click('[data-zoom="actual"]');
  const circle = canvas.getActiveObject()!;
  const startX = circle.left;
  const at = circle.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const touch = (type: string, identifier: number, dx = 0) => {
    const point = contact(identifier, canvas.upperCanvasEl, at.x + dx, at.y);
    dispatchTouch(type, point.target, type === "touchstart" || type === "touchmove" ? [point] : [], [point]);
  };
  const held = holdHistory();
  await click(undo);
  touch("touchstart", 11);
  expect(canvas._currentTransform?.target).toBe(circle);
  held.release();
  await settle();
  if (move) {
    touch("touchmove", 11, 32);
    expect(circle.left).not.toBe(startX);
  }
  touch(ending, 11, move ? 32 : 0);
  await settle();
  expect(canvas.mainTouchId).toBeUndefined();
  expect(canvas._currentTransform).toBeNull();
  expect(button(newLabel).disabled).toBe(false);
  await click(".more");
  expect(button(clearCanvas).disabled).toBe(false);
  await click(".more");
  expect(types()).toEqual(move ? ["textbox", "rect", "circle"] : ["textbox", "rect"]);
  if (move) {
    await click(undo);
    expect(canvas.getObjects()[2].left).toBe(startX);
    await click(redo);
    expect(canvas.getObjects()[2].left).toBe(circle.left);
  } else {
    await click(redo);
    expect(types()).toEqual(["textbox", "rect", "circle"]);
  }
  touch("touchstart", 22);
  expect(canvas.mainTouchId).toBe(22);
  touch("touchend", 22);
  await settle();
  expect(canvas.mainTouchId).toBeUndefined();
});

it.each([
  ["still", "touchcancel"], ["moved", "touchcancel"], ["still", "touchend"], ["moved", "touchend"],
] as const)("settles a %s canvas gesture on owner %s while a toolbar finger is down", async (gesture, ending) => {
  await click('[data-zoom="actual"]');
  const circle = canvas.getActiveObject()!;
  const start = [circle.left, circle.top];
  const at = circle.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const owner = contact(11, canvas.upperCanvasEl, at.x, at.y);
  const outside = contact(22, document.querySelector(".topbar")!);
  const extra = contact(33, outside.target);
  const held = holdHistory();
  await click(undo);
  // A finger already on the toolbar must not turn a new canvas touch into a pinch.
  dispatchTouch("touchstart", outside.target, [outside], [outside]);
  dispatchTouch("touchstart", owner.target, [outside, owner], [owner]);
  expect(canvas.getActiveObject()).toBe(circle);
  expect(canvas._currentTransform?.target).toBe(circle);
  held.release();
  await settle();
  dispatchTouch("touchstart", extra.target, [outside, owner, extra], [extra]);
  dispatchTouch("touchcancel", extra.target, [outside, owner], [extra]);
  expect(canvas.mainTouchId).toBe(owner.identifier);
  expect(canvas._currentTransform?.target).toBe(circle);

  const end = contact(11, owner.target, at.x + 32, at.y);
  if (gesture === "moved") dispatchTouch("touchmove", owner.target, [outside, end], [end]);
  const moved = [circle.left, circle.top];
  dispatchTouch(ending, owner.target, [outside], [gesture === "moved" ? end : owner]);
  await settle();
  expect(canvas.mainTouchId).toBeUndefined();
  expect(canvas._currentTransform).toBeNull();
  expect(button(newLabel).disabled).toBe(false);
  await click(".more");
  expect(button(clearCanvas).disabled).toBe(false);
  await click(".more");
  expect(button(undo).disabled).toBe(false);
  if (gesture === "still") {
    expect(types()).toEqual(["textbox", "rect"]);
    expect(button(redo).disabled).toBe(false);
    dispatchTouch("touchend", outside.target, [], [outside]);
    await settle();
    expect(types()).toEqual(["textbox", "rect"]);
    return;
  }
  expect(moved[0]).not.toBe(start[0]);
  const y = document.querySelector<HTMLInputElement>("#pp-y")!;
  y.value = "30";
  y.dispatchEvent(new Event("input", { bubbles: true }));
  y.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  const edited = [circle.left, circle.top];
  expect(edited).toEqual([moved[0], 240]);
  dispatchTouch("touchend", outside.target, [], [outside]);
  const position = () => {
    const object = canvas.getObjects().at(-1)!;
    return [object.left, object.top];
  };
  await click(undo);
  expect(position()).toEqual(moved);
  await click(undo);
  expect(position()).toEqual(start);
  await click(redo);
  expect(position()).toEqual(moved);
  await click(redo);
  expect(position()).toEqual(edited);
});

it("keeps a two-finger canvas pinch local when a third contact stays on the toolbar", async () => {
  await click('[data-zoom="actual"]');
  const el = canvas.upperCanvasEl;
  const outside = contact(71, document.querySelector(".topbar")!);
  const first = contact(72, el, 50, 50);
  const second = contact(73, el, 100, 50);
  dispatchTouch("touchstart", outside.target, [outside], [outside]);
  dispatchTouch("touchstart", el, [outside, first], [first]);
  dispatchTouch("touchstart", el, [outside, first, second], [second]);
  const zoom = canvas.getVirtualZoom();
  const extended = contact(73, el, 150, 50);
  dispatchTouch("touchmove", el, [outside, first, extended], [extended]);
  expect(canvas.getVirtualZoom()).toBeCloseTo(zoom * 2);
  dispatchTouch("touchcancel", el, [first, outside], [extended]);
  expect(canvas.mainTouchId).toBe(first.identifier);
  dispatchTouch("touchcancel", el, [outside], [first]);
  expect(canvas.mainTouchId).toBeUndefined();
  await vi.waitFor(() => expect(canvas.selection).toBe(true));
  const next = contact(74, el, 50, 50);
  dispatchTouch("touchstart", el, [outside, next], [next]);
  expect(canvas.mainTouchId).toBe(next.identifier);
  dispatchTouch("touchend", outside.target, [next], [outside]);
  expect(canvas.mainTouchId).toBe(next.identifier);
  dispatchTouch("touchend", el, [], [next]);
  await settle();
});

it.each(["touchend", "touchcancel"])("routes a batched %s to the owning Fabric control", async ending => {
  await click('[data-zoom="actual"]');
  const circle = canvas.getActiveObject()!;
  circle.setCoords();
  const el = canvas.upperCanvasEl;
  const { x, y } = circle.oCoords.br;
  const owner = contact(7, el, x * canvas.getRetinaScaling(), y * canvas.getRetinaScaling());
  const outside = contact(8, document.querySelector(".topbar")!);
  const up = vi.fn();
  circle.on("mouseup", up);
  const activate = vi.fn<ControlActionHandler>(event => {
    if (!("changedTouches" in event)) throw new Error("Expected a touch event");
    expect(event.target).toBe(el);
    expect(event.changedTouches[0].identifier).toBe(owner.identifier);
    expect(event.shiftKey).toBe(true);
    event.preventDefault();
    return true;
  });
  vi.spyOn(circle.controls.br, "getMouseUpHandler").mockReturnValue(activate);
  dispatchTouch("touchstart", el, [owner], [owner]);
  expect(canvas._currentTransform?.corner).toBe("br");
  dispatchTouch("touchstart", outside.target, [owner, outside], [outside]);
  const release = new Event(ending, { bubbles: true, cancelable: true });
  Object.defineProperties(release, {
    touches: { value: [] }, changedTouches: { value: [outside, owner] }, shiftKey: { value: true },
  });
  el.dispatchEvent(release);
  await settle();
  const count = ending === "touchend" ? 1 : 0;
  expect(activate).toHaveBeenCalledTimes(count);
  expect(up).toHaveBeenCalledTimes(count);
  expect(release.defaultPrevented).toBe(ending === "touchend");
  expect(canvas.mainTouchId).toBeUndefined();
});

it("activates a selected textbox at the owner's release while a toolbar contact remains", async () => {
  await click('[data-zoom="actual"]');
  const [text, rect, circle] = canvas.getObjects();
  if (!(text instanceof IText)) throw new Error("Expected the starter textbox");
  // Leave a tappable text body between the touch-sized control handles.
  text.set({ width: 120, scaleY: 2 }).setCoords();
  rect.set({ left: 400, top: 400 }).setCoords();
  circle.set({ left: 450, top: 450 }).setCoords();
  canvas.setActiveObject(text);
  const point = text.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const owner = contact(11, canvas.upperCanvasEl, point.x, point.y);
  const outside = contact(22, document.querySelector(".topbar")!);
  const entered = vi.fn();
  text.on("editing:entered", entered);
  dispatchTouch("touchstart", owner.target, [owner], [owner]);
  dispatchTouch("touchstart", outside.target, [owner, outside], [outside]);
  dispatchTouch("touchend", owner.target, [outside], [owner]);
  expect(text.isEditing).toBe(true);
  dispatchTouch("touchend", outside.target, [], [outside]);
  expect(entered).toHaveBeenCalledTimes(1);
  text.exitEditing();
  await settle();
});

it("restores the horizontal frame and vertical layout through document history", async () => {
  await click('[data-tool="text"]');
  const box = () => canvas.getObjects().at(-1) as TextboxExt;
  const before = box().toObject();
  expect(before).not.toHaveProperty("labelDeskColumnHeight");
  await click("#pp-vertical");
  const vertical = box().toObject();
  expect(box().verticalText).toBe(true);
  await click(undo);
  expect(box().toObject()).toEqual(before);
  await click(redo);
  expect(box().toObject()).toEqual(vertical);
  canvas.setActiveObject(box());
  await settle();
  await click("#pp-horizontal");
  expect(box().toObject()).toEqual(before);
});

describe("single text inspector history", () => {
  const panel = () => document.querySelector<HTMLElement>(".props")!;
  const folds = () => [...panel().querySelectorAll<HTMLDetailsElement>("details[data-section]")];
  const view = () => ({
    open: folds().filter(section => section.open).map(section => section.dataset.section),
    scroll: panel().scrollTop,
  });
  const lookAt = (scroll: number, ...open: string[]) => {
    for (const section of folds()) section.open = open.includes(section.dataset.section!);
    panel().scrollTop = scroll;
  };

  it("keeps the current folds and scroll, then edits the restored vertical object", async () => {
    selectObject(object => object instanceof TextboxExt);
    await settle();
    await click("#pp-vertical");
    await click("#pp-auto-height");
    const height = "#pp-column-height";
    lookAt(140, "layout");
    await changeField(height, "13.2");
    await changeField(height, "9");
    const original = canvas.getActiveObject()!;
    const value = () => document.querySelector<HTMLInputElement>(height)!.value;
    const first = view();
    button(undo).focus();
    await click(undo);
    expect(canvas.getActiveObject()).not.toBe(original);
    expect(value()).toBe("13.2");
    expect(view()).toEqual(first);
    expect(document.activeElement).toBe(button(undo));
    lookAt(220, "variables", "colors", "geometry");
    const latest = view();
    expect(button(redo).disabled).toBe(false);
    await click(redo);
    expect(view()).toEqual(latest);
    expect(value()).toBe("9");
    lookAt(100, "layout");
    await changeField(height, "10");
    expect(canvas.getActiveObject()!.height).toBeCloseTo(80);
    await click(undo);
    expect(value()).toBe("9");
    lookAt(0);
    await click(redo);
    expect(view()).toEqual({ open: [], scroll: 0 });
    expect(value()).toBe("10");
  });

  it("keeps a newer view during a staged restore but starts a fresh native text session", async () => {
    selectObject(object => object instanceof TextboxExt);
    await settle();
    lookAt(66, "layout");
    await changeField("#pp-spacing", "60");
    const oldInput = document.querySelector("#pp-content")!;
    const held = gate();
    const load = FileUtils.loadCanvasState.bind(FileUtils);
    vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (destination, state) => {
      await held.pending;
      return load(destination, state);
    });
    await click(undo);
    lookAt(172, "variables", "geometry");
    held.release();
    await settle();
    expect(view()).toEqual({ open: ["variables", "geometry"], scroll: 172 });
    expect(oldInput.isConnected).toBe(false);
    expect(button(redo).disabled).toBe(false);
    await click(redo);
    expect((canvas.getActiveObject() as TextboxExt).charSpacing).toBe(60);
    expect(view()).toEqual({ open: ["variables", "geometry"], scroll: 172 });
  });

  it("leaves the original inspector usable on a failed install and retries from its current view", async () => {
    const original = selectObject(object => object instanceof TextboxExt);
    await settle();
    lookAt(165, "layout", "geometry");
    await changeField("#pp-spacing", "30");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(canvas, "setLabelProps").mockImplementationOnce(() => { throw new Error("Install failed"); });
    await click(undo);
    expect(documentStatusText()).toBe(activeEditorStatus().documentState.restoreFailed);
    expect(canvas.getActiveObject()).toBe(original);
    expect(view()).toEqual({ open: ["layout", "geometry"], scroll: 165 });
    expect(button(redo).disabled).toBe(true);
    lookAt(78, "layout");
    await click(undo);
    expect(view()).toEqual({ open: ["layout"], scroll: 78 });
    expect(button(redo).disabled).toBe(false);
  });

  it("does not pass the inspector to an identical copy, a reselected layer or a resurrected copy", async () => {
    const original = selectObject(object => object instanceof TextboxExt);
    await settle();
    const initial = view();
    lookAt(170, "layout", "geometry");
    const count = canvas.getObjects().length;
    key("d");
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(count + 1));
    await settle();
    const duplicate = canvas.getActiveObject()!;
    expect(duplicate).not.toBe(original);
    expect(view()).toEqual(initial);
    lookAt(110, "colors");
    canvas.setActiveObject(original);
    await settle();
    expect(view()).toEqual(initial);
    lookAt(150, "layout");
    canvas.discardActiveObject();
    await settle();
    canvas.setActiveObject(original);
    await settle();
    expect(view()).toEqual(initial);
    canvas.setActiveObject(duplicate);
    await settle();
    lookAt(120, "layout");
    await click(undo);
    await click(redo);
    expect(canvas.getActiveObject()?.type).toBe("textbox");
    expect(view()).toEqual(initial);
  });

  it("keeps a focused section heading visible when undo brings back the fixed column controls", async () => {
    selectObject(object => object instanceof TextboxExt);
    await settle();
    await click("#pp-vertical");
    await click("#pp-auto-height");
    await click("#pp-auto-height");
    lookAt(0, "layout");
    const heading = panel().querySelector<HTMLElement>('[data-section="geometry"] > summary')!;
    vi.spyOn(panel(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 79, 300, 753));
    vi.spyOn(heading, "getBoundingClientRect").mockImplementation(() => {
      const top = panel().querySelector("#pp-column-height") ? 890.75 : 782.97;
      return new DOMRect(0, top - panel().scrollTop, 300, 38);
    });
    heading.focus();
    expect(document.activeElement).toBe(heading);
    const historyKey = async (shiftKey = false) => {
      heading.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey, bubbles: true, cancelable: true }));
      await settle();
    };
    await historyKey();
    expect(panel().querySelector("#pp-column-height")).toBeTruthy();
    expect(document.activeElement).toBe(heading);
    expect(view()).toEqual({ open: ["layout"], scroll: 97 });
    expect(heading.getBoundingClientRect().bottom).toBeLessThanOrEqual(832);
    await historyKey(true);
    expect(panel().querySelector("#pp-column-height")).toBeNull();
    expect(document.activeElement).toBe(heading);
    expect(heading.getBoundingClientRect().bottom).toBeLessThanOrEqual(832);
  });

  it("does not follow a color heading that the user already scrolled behind the sticky header", async () => {
    selectObject(object => object instanceof TextboxExt);
    await settle();
    lookAt(80, "layout");
    await changeField("#pp-spacing", "100");
    const header = panel().querySelector<HTMLElement>(".p-head")!;
    const colors = panel().querySelector<HTMLElement>('[data-section="colors"] > summary')!;
    header.style.position = "sticky";
    vi.spyOn(panel(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 109, 300, 324));
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 109, 300, 51));
    vi.spyOn(colors, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 822 - panel().scrollTop, 300, 38));
    colors.focus();
    lookAt(684, "layout", "colors", "geometry");
    await settle();
    const latest = view();
    expect(document.activeElement).toBe(colors);
    key("z");
    await settle();
    expect(button(redo).disabled).toBe(false);
    expect(view()).toEqual(latest);
  });
});

function typeTextInput(box: TextboxExt, value: string, inputType = "insertText") {
  const input = box.hiddenTextarea!;
  expect(input, "text input").toBeTruthy();
  input.value = value;
  input.setSelectionRange(value.length, value.length);
  input.dispatchEvent(new InputEvent("input", {
    bubbles: true,
    inputType,
    data: inputType.startsWith("insert") ? value : null,
  }));
}

it("creates left-panel ordinary text centered with left alignment and auto width on, keeping other creation rules", async () => {
  const starter = canvas.getObjects()[0] as TextboxExt;
  expect(starter.text).toBe("NiimDesk");
  expect(starter.textAlign).toBe("center");
  expect(starter.originY).toBe("center");
  expect(starter.labelDeskAutoWidth).toBeUndefined();

  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    expect(box.text).toBe("Text");
    expect(box.isEditing).toBe(true);
    expect(box.textAlign).toBe("left");
    expect(box.originY).toBe("center");
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.fontAutoSize).toBe(false);
    expect(box.splitByGrapheme).toBe(true);
    expect(box.getCenterPoint().x).toBeCloseTo(120, 6);
    expect(box.getCenterPoint().y).toBeCloseTo(64, 6);
    expect(box.width).toBeCloseTo(48, 6);

    const zh = activeProps().text;
    expect(document.querySelector<HTMLElement>(".props label[for='pp-auto-width']")!.textContent!.trim())
      .toBe(zh.autoWidth);
    const directionGroup = document.querySelector(`.props [role="group"][aria-label="${zh.direction}"]`)!;
    expect(directionGroup.nextElementSibling?.querySelector("#pp-auto-width")).toBeTruthy();
    const autoWidth = document.querySelector<HTMLButtonElement>("#pp-auto-width")!;
    expect(autoWidth.getAttribute("aria-pressed")).toBe("true");
    expect(autoWidth.getAttribute("aria-label")).toBe(zh.state(zh.autoWidth, "on"));
    const layout = document.querySelector<HTMLDetailsElement>('.props details[data-section="layout"]')!;
    expect(layout.open).toBe(false);
    expect(document.querySelector('.props details[data-section="fit"]')).toBeNull();
    expect(document.querySelector("#pp-fw2")).toBeNull();
    expect(document.querySelector("#pp-wrap")).toBeNull();
    expect(document.querySelector("#pp-af")).toBeNull();
    expect(document.querySelector(".props label[for='pp-spacing']")!.textContent!.trim()).toBe(zh.spacing);
    expect(document.querySelector(".props label[for='pp-lineheight']")!.textContent!.trim()).toBe(zh.lineHeight);
    expect(document.querySelector(".props label[for='pp-anchor']")!.textContent!.trim()).toBe(zh.anchor);
    expect([...document.querySelectorAll<HTMLOptionElement>("#pp-anchor option")].map(o => o.textContent!.trim()))
      .toEqual([zh.anchorOptions.top, zh.anchorOptions.center, zh.anchorOptions.bottom]);
    const fill = document.querySelector<HTMLButtonElement>("#pp-fill-label")!;
    expect(fill.textContent!.trim()).toBe(zh.fillLabel);
    expect(fill.title).toBe(zh.fillTextHint);
    expect(fill.getAttribute("aria-label")).toBe(zh.fillTextHint);
    expect(fill.closest(".size-row")).toBeTruthy();
    expect(fill.closest(".size-row")!.querySelector("#pp-fs")).toBeTruthy();

    // Retired horizontal fit controls no longer render.
    expect(document.querySelector('#pp-wrap')).toBeNull();
    expect(document.querySelector('details[data-section="fit"]')).toBeNull();
    expect(document.querySelector("#pp-fw2")).toBeNull();
  } finally {
    glyphs.mockRestore();
  }

  await openEmptyLabel(240, 128);
  const timeTrigger = document.querySelector<HTMLButtonElement>('.rail [data-category="time"]')!;
  timeTrigger.click();
  await settle();
  document.querySelector<HTMLButtonElement>('[data-tool="date"]')!.click();
  await settle();
  const date = canvas.getActiveObject() as TextboxExt;
  expect(date.text).toBe("{date:1}");
  expect(date.textAlign).toBe("center");
  expect(date.labelDeskAutoWidth).toBeUndefined();
  expect(document.querySelector("#pp-auto-width")!.getAttribute("aria-pressed")).toBe("false");

  await click('[data-tool="sequence"]');
  const sequence = canvas.getActiveObject() as TextboxExt;
  expect(sequence.labelDeskSequence).toBeTruthy();
  expect(sequence.fontAutoSize).toBe(true);
  expect(sequence.width).toBe(200);
  expect(sequence.labelDeskAutoWidth).toBeUndefined();
  expect(document.querySelector("#pp-auto-width")).toBeNull();
  expect(document.querySelector("#pp-af")?.getAttribute("aria-pressed")).toBe("true");
});

it("grows and tightens auto width from real input, size and font changes at the authored anchor", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => {
    const ratio = style.fontFamily === "Arial" ? 0.75 : 0.5;
    return { width: style.fontSize * ratio, kernedWidth: style.fontSize * ratio };
  });
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    const originalAnchor = box.getPositionByOrigin("left", "center");
    expect(originalAnchor.y).toBeCloseTo(64, 6);

    typeTextInput(box, "ab cd");
    await settle();
    expect(box.width).toBeCloseTo(60, 6);
    expect(box.textLines).toEqual(["ab cd"]);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(originalAnchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(originalAnchor.y, 6);
    expect(box.getCenterPoint().x).toBeCloseTo(originalAnchor.x + (box.width + box.strokeWidth) / 2, 6);
    expect(box.getCenterPoint().x).toBeGreaterThan(120);

    typeTextInput(box, "ab cd\nx");
    await settle();
    expect(box.width).toBeCloseTo(60, 6);
    expect(box.textLines).toEqual(["ab cd", "x"]);
    expect(box.height).toBeGreaterThan(48);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(originalAnchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(originalAnchor.y, 6);

    typeTextInput(box, "a");
    await settle();
    expect(box.width).toBeCloseTo(12, 6);
    expect(box.textLines).toEqual(["a"]);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(originalAnchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(originalAnchor.y, 6);

    // Leave inline editing, then change pt size and family through the panel.
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    expect(box.isEditing).toBe(false);
    const text = "a b";
    box.set("text", text);
    box.setCoords();
    await settle();
    expect(box.width).toBeCloseTo(36, 6);
    const sizeInput = document.querySelector<HTMLInputElement>("#pp-fs")!;
    sizeInput.focus();
    sizeInput.value = "12";
    sizeInput.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    const larger = pixelsForPoints(12, 8);
    expect(box.fontSize).toBeCloseTo(larger, 6);
    expect(box.width).toBeCloseTo(text.length * larger * 0.5, 6);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(originalAnchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(originalAnchor.y, 6);
    await click("#pp-ff");
    await click('.font-tools [role=option][value="Arial"]');
    expect(box.fontFamily).toBe("Arial");
    expect(box.width).toBeCloseTo(text.length * larger * 0.75, 6);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(originalAnchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(originalAnchor.y, 6);
  } finally {
    glyphs.mockRestore();
  }
});

it("keeps chosen text alignment edge and vertical fixed position through auto width changes", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    expect(box.isEditing).toBe(false);
    box.set({ text: "abcd", labelDeskAutoWidth: false });
    box.setCoords();
    await settle();

    // Align center and right through the panel and pin each edge while typing.
    const labels = activeProps().text;
    await click(`.props [role="group"][aria-label="${labels.align}"] button[aria-label="${labels.alignAction(labels.alignOptions.center)}"]`);
    expect(box.textAlign).toBe("center");
    box.set("width", 120);
    box.setCoords();
    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(true);
    const centerBefore = box.getPositionByOrigin("center", "center");
    box.set("text", "abcdefgh");
    expect(box.getPositionByOrigin("center", "center").x).toBeCloseTo(centerBefore.x, 6);
    expect(box.getPositionByOrigin("center", "center").y).toBeCloseTo(centerBefore.y, 6);

    await click(`.props [role="group"][aria-label="${labels.align}"] button[aria-label="${labels.alignAction(labels.alignOptions.right)}"]`);
    expect(box.textAlign).toBe("right");
    const rightBefore = box.getPositionByOrigin("right", "center");
    box.set("text", "abcdefgh\nxyz");
    expect(box.getPositionByOrigin("right", "center").x).toBeCloseTo(rightBefore.x, 6);
    expect(box.getPositionByOrigin("right", "center").y).toBeCloseTo(rightBefore.y, 6);

    // The vertical fixed-position dropdown pins the bottom point for multi-line growth.
    const anchor = document.querySelector<HTMLSelectElement>("#pp-anchor")!;
    anchor.value = "bottom";
    anchor.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(box.originY).toBe("bottom");
    const bottomBefore = box.getPositionByOrigin("right", "bottom");
    box.set("text", "abcdefgh\nxyz\nmore");
    expect(box.getPositionByOrigin("right", "bottom").x).toBeCloseTo(bottomBefore.x, 6);
    expect(box.getPositionByOrigin("right", "bottom").y).toBeCloseTo(bottomBefore.y, 6);
    expect(box.getBoundingRect().top).toBeLessThan(bottomBefore.y);
  } finally {
    glyphs.mockRestore();
  }
});

it("toggles auto width as one undo step and fixes a real side-handle drag while corner scaling keeps the mode", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "AB CD");
    await settle();
    const width = box.width;
    expect(width).toBeCloseTo(60, 6);
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    expect(box.isEditing).toBe(false);

    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.width).toBeCloseTo(width, 6);
    expect(box.splitByGrapheme).toBe(true);
    expect(document.querySelector("#pp-af")?.getAttribute("aria-pressed")).toBe("false");
    await click(undo);
    expect((canvas.item(0) as TextboxExt).labelDeskAutoWidth).toBe(true);
    expect((canvas.item(0) as TextboxExt).width).toBeCloseTo(width, 6);
    await click(redo);
    expect((canvas.item(0) as TextboxExt).labelDeskAutoWidth).toBe(false);
    expect((canvas.item(0) as TextboxExt).width).toBeCloseTo(width, 6);
    await click(undo);
    expect((canvas.item(0) as TextboxExt).labelDeskAutoWidth).toBe(true);

    await click('[data-zoom="actual"]');
    const live = canvas.item(0) as TextboxExt;
    canvas.setActiveObject(live);
    live.setCoords();
    canvas.renderAll();
    await settle();
    const handlePoint = (key: "mr" | "ml" | "br") =>
      live.oCoords[key].scalarMultiply(canvas.getRetinaScaling());
    // An untouched side-handle press must not switch the mode or dirty the draft.
    const still = handlePoint("mr");
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", {
      clientX: still.x, clientY: still.y, bubbles: true, button: 0, buttons: 1,
    }));
    document.dispatchEvent(new MouseEvent("mouseup", {
      clientX: still.x, clientY: still.y, bubbles: true, button: 0, buttons: 0,
    }));
    await settle();
    expect(live.labelDeskAutoWidth).toBe(true);
    expect(live.width).toBeCloseTo(width, 6);
    expect(button(redo).disabled).toBe(false);

    // A vertical-only move from an off-centre press on the side handle is not
    // a width edit: keep the mode, geometry and existing redo.
    const verticalOnly = { x: still.x - 1, y: still.y };
    const beforeVertical = { left: live.left, top: live.top };
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", {
      clientX: verticalOnly.x, clientY: verticalOnly.y, bubbles: true, button: 0, buttons: 1,
    }));
    document.dispatchEvent(new MouseEvent("mousemove", {
      clientX: verticalOnly.x, clientY: verticalOnly.y + 4, bubbles: true, button: 0, buttons: 1,
    }));
    document.dispatchEvent(new MouseEvent("mouseup", {
      clientX: verticalOnly.x, clientY: verticalOnly.y + 4, bubbles: true, button: 0, buttons: 0,
    }));
    await settle();
    expect(live.labelDeskAutoWidth).toBe(true);
    expect(live.width).toBeCloseTo(width, 6);
    expect(live.left).toBeCloseTo(beforeVertical.left, 6);
    expect(live.top).toBeCloseTo(beforeVertical.top, 6);
    expect(button(redo).disabled).toBe(false);

    const startPoint = handlePoint("mr");
    const endPoint = { x: startPoint.x + 36, y: startPoint.y };
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", {
      clientX: startPoint.x, clientY: startPoint.y, bubbles: true, button: 0, buttons: 1,
    }));
    document.dispatchEvent(new MouseEvent("mousemove", {
      clientX: endPoint.x, clientY: endPoint.y, bubbles: true, button: 0, buttons: 1,
    }));
    document.dispatchEvent(new MouseEvent("mouseup", {
      clientX: endPoint.x, clientY: endPoint.y, bubbles: true, button: 0, buttons: 0,
    }));
    await settle();
    expect(live.labelDeskAutoWidth).toBe(false);
    const draggedWidth = live.width;
    expect(draggedWidth).toBeGreaterThan(width + 10);
    expect(hasUnsavedChanges()).toBe(true);
    await click(undo);
    expect((canvas.item(0) as TextboxExt).labelDeskAutoWidth).toBe(true);
    expect((canvas.item(0) as TextboxExt).width).toBeCloseTo(width, 6);
    await click(redo);
    expect((canvas.item(0) as TextboxExt).labelDeskAutoWidth).toBe(false);
    expect((canvas.item(0) as TextboxExt).width).toBeCloseTo(draggedWidth, 6);

    await click(undo);
    const cornerBox = canvas.item(0) as TextboxExt;
    canvas.setActiveObject(cornerBox);
    cornerBox.setCoords();
    canvas.renderAll();
    await settle();
    expect(cornerBox.labelDeskAutoWidth).toBe(true);
    const corner = cornerBox.oCoords.br.scalarMultiply(canvas.getRetinaScaling());
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", {
      clientX: corner.x, clientY: corner.y, bubbles: true, button: 0, buttons: 1, shiftKey: true,
    }));
    document.dispatchEvent(new MouseEvent("mousemove", {
      clientX: corner.x + 20, clientY: corner.y + 12, bubbles: true, button: 0, buttons: 1, shiftKey: true,
    }));
    document.dispatchEvent(new MouseEvent("mouseup", {
      clientX: corner.x + 20, clientY: corner.y + 12, bubbles: true, button: 0, buttons: 0, shiftKey: true,
    }));
    await settle();
    expect(cornerBox.labelDeskAutoWidth).toBe(true);
    expect(cornerBox.scaleX).toBeGreaterThan(1);
  } finally {
    glyphs.mockRestore();
  }
});

it("wraps fixed-width text by grapheme and re-enables auto width from content and manual breaks", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "AB CD");
    await settle();
    const width = box.width;
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(false);
    const anchor = box.getPositionByOrigin("left", "center");
    box.enterEditing();
    typeTextInput(box, "AB\nCDEFGHIJ");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.width).toBeCloseTo(width, 6);
    expect(box.textLines.join("")).toBe("ABCDEFGHIJ");
    expect(box.textLines[0]).toBe("AB");
    expect(box.textLines.length).toBeGreaterThan(2);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 6);
    const fixedHeight = box.height;
    expect(fixedHeight).toBeGreaterThan(48);

    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.textLines).toEqual(["AB", "CDEFGHIJ"]);
    expect(box.width).toBeCloseTo(8 * 12, 6);
    expect(box.height).toBeLessThan(fixedHeight);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 6);
  } finally {
    glyphs.mockRestore();
  }
});

it("shows auto shrink only for fixed horizontal width and clears it when auto width returns", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "ABCD");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    expect(document.querySelector("#pp-af")).toBeNull();
    await click("#pp-auto-width");
    const shrink = document.querySelector<HTMLButtonElement>("#pp-af")!;
    expect(shrink.closest('details[data-section="layout"]')).toBeTruthy();
    expect(document.querySelector(".props label[for='pp-af']")!.textContent!.trim())
      .toBe(activeProps().text.autoFit);
    expect(shrink.getAttribute("aria-pressed")).toBe("false");
    await click("#pp-af");
    expect(box.fontAutoSize).toBe(true);
    const fixedWidth = box.width;
    expect(fixedWidth).toBeCloseTo(48, 6);
    box.enterEditing();
    typeTextInput(box, "ABCDEFGHIJKLMNOP");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.width).toBeCloseTo(fixedWidth, 6);
    expect(box.fontSize).toBeLessThan(24);
    expect(box.textLines).toHaveLength(1);
    const shrunkSize = box.fontSize;

    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.fontAutoSize).toBe(false);
    expect(box.fontSize).toBe(shrunkSize);
    expect(document.querySelector("#pp-af")).toBeNull();
    expect(box.textLines).toEqual(["ABCDEFGHIJKLMNOP"]);
  } finally {
    glyphs.mockRestore();
  }
});

it.each([
  { originY: "center", angle: 90 },
  { originY: "bottom", angle: 0 },
  { originY: "top", angle: 30 },
] as const)("holds the moved $originY anchor during vertical Fabric input at $angle degrees", async ({ originY, angle }) => {
  await openEmptyLabel(400, 240);
  await click('[data-tool="text"]');
  const text = canvas.getActiveObject() as TextboxExt;
  typeTextInput(text, "财务部");
  text.exitEditing();
  await settle();
  await click("#pp-vertical");
  await changeSelect("#pp-anchor", originY);
  await changeField("#pp-a", String(angle));
  await changeField("#pp-x", "24");
  await changeField("#pp-y", "16");
  const initial = text.toObject();
  const at = text.getPositionByOrigin("center", originY);
  text.enterEditing();
  for (const value of ["财务部档案", "设备\n维修中", "财务部"]) {
    typeTextInput(text, value);
    await settle();
    expect(text.getPositionByOrigin("center", originY).distanceFrom(at)).toBeCloseTo(0, 6);
    expect(text.textLines).toEqual(value.split("\n"));
  }
  text.exitEditing();
  await settle();
  expect(text.toObject()).toEqual(initial);
});

it("commits a vertical midpoint resize once and leaves saved state and redo intact for cancelled gestures", async () => {
  await openEmptyLabel(400, 240);
  await click('[data-zoom="actual"]');
  await click('[data-tool="text"]');
  const box = () => canvas.item(0) as TextboxExt;
  typeTextInput(box(), "财务部档案");
  document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
  await settle();
  await click("#pp-vertical");
  await saveAndViewLibrary("Automatic columns");
  await click(".dialog .x");
  canvas.setActiveObject(box());
  await settle();
  await click("#pp-underline");
  await click(undo);
  const before = box().toObject();
  expect(box().height).toBe(120);
  expect(box().autoHeight).toBe(true);
  expect(hasUnsavedChanges()).toBe(false);
  const move = async (op: "click" | "across" | "return" | "cancel" | "resize") => {
    const text = box();
    canvas.setActiveObject(text);
    text.setCoords();
    const start = text.oCoords.mb.scalarMultiply(canvas.getRetinaScaling());
    const mouse = (type: string, dx: number, dy: number) =>
      (type === "mousedown" ? canvas.upperCanvasEl : document).dispatchEvent(new MouseEvent(type, {
        clientX: start.x + dx, clientY: start.y + dy + 2, bubbles: true, button: 0, buttons: type === "mouseup" ? 0 : 1,
      }));
    mouse("mousedown", 0, 0);
    expect(canvas._currentTransform?.corner).toBe("mb");
    if (op !== "click") mouse("mousemove", 4, op === "across" ? 0 : -44);
    if (op === "return") mouse("mousemove", 0, 0);
    if (op === "cancel") {
      expect(text.autoHeight).toBe(false);
      focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      mouse("mousemove", 0, -55);
    }
    mouse("mouseup", 0, op === "resize" ? -44 : 0);
    await settle();
  };
  for (const op of ["click", "across", "return", "cancel"] as const) {
    await move(op);
    expect(box().toObject(), op).toEqual(before);
    expect(hasUnsavedChanges(), op).toBe(false);
    expect(button(redo).disabled, op).toBe(false);
  }
  await click(redo);
  expect(box().underline).toBe(true);
  await click(undo);
  const anchor = box().getPositionByOrigin("center", "top");
  await move("resize");
  expect(box().autoHeight).toBe(false);
  expect(box().height).toBeCloseTo(76);
  expect(box().textLines).toEqual(["财务部", "档案"]);
  expect(box().getPositionByOrigin("center", "top")).toEqual(anchor);
  expect(document.querySelector<HTMLInputElement>("#pp-column-height")!.value).toBe("9.5");
  expect(hasUnsavedChanges()).toBe(true);
  expect(button(redo).disabled).toBe(true);
  const after = box().toObject();
  await click(undo);
  expect(box().toObject()).toEqual(before);
  expect(hasUnsavedChanges()).toBe(false);
  await click(redo);
  expect(box().toObject()).toEqual(after);
  expect(box().textLines).toEqual(["财务部", "档案"]);
  await changeField("#pp-column-height", "-1");
  expect(box().toObject()).toEqual(after);
  await changeField("#pp-column-height", "12");
  expect(box().textLines).toEqual(["财务部档", "案"]);
  await click("#pp-af");
  await click("#pp-auto-height");
  expect(box().fontAutoSize).toBe(false);
  expect(box().height).toBe(120);
  expect(box().textLines).toEqual(["财务部档案"]);
  expect(document.querySelector("#pp-column-height,#pp-af")).toBeNull();
});

it("keeps vertical auto shrink through editing and save reopen and clears it when auto-width horizontal returns", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "ID:");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await click("#pp-vertical");
    expect(box.verticalText).toBe(true);
    expect(box.labelDeskAutoWidth).toBe(true);
    const columnHeight = box.labelDeskColumnHeight!;
    expect(columnHeight).toBeGreaterThan(0);
    expect(box.autoHeight).toBe(true);
    await click("#pp-auto-height");
    expect(box.autoHeight).toBe(false);
    expect(box.height).toBe(columnHeight);
    await click("#pp-af");
    expect(box.fontAutoSize).toBe(true);
    const originalSize = box.fontSize;

    box.enterEditing();
    typeTextInput(box, "ID:1234567890");
    await settle();
    expect(box.verticalText).toBe(true);
    expect(box.fontAutoSize).toBe(true);
    expect(box.fontSize).toBeLessThan(originalSize);
    expect(box.textLines.join("")).toBe("ID:1234567890");
    box.exitEditing();
    await settle();
    expect(box.textLines).toHaveLength(1);
    const shrunkSize = box.fontSize;
    const shrunkHeight = box.height;

    await saveAndViewLibrary("Vertical shrink label");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage)
      .find(key => key.startsWith("saved_label_"))!)!);
    expect(stored.canvas.objects[0]).toMatchObject({
      fontAutoSize: true, labelDeskAutoWidth: true, text: "ID:1234567890",
    });
    expect(stored.canvas.objects[0].labelDeskColumnHeight).toBeCloseTo(columnHeight, 3);
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const reopened = canvas.item(0) as TextboxExt;
    expect(reopened.verticalText).toBe(true);
    expect(reopened.fontAutoSize).toBe(true);
    expect(reopened.labelDeskAutoWidth).toBe(true);
    expect(reopened.labelDeskColumnHeight).toBeCloseTo(columnHeight, 3);
    expect(reopened.text).toBe("ID:1234567890");
    expect(reopened.fontSize).toBeCloseTo(shrunkSize, 3);
    expect(reopened.height).toBeCloseTo(shrunkHeight, 3);

    canvas.setActiveObject(reopened);
    await settle();
    expect(document.querySelector("#pp-vertical")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("#pp-af")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("#pp-auto-width")).toBeNull();

    await click("#pp-horizontal");
    expect(reopened.verticalText).toBe(false);
    expect(reopened.labelDeskAutoWidth).toBe(true);
    expect(reopened.fontAutoSize).toBe(false);
    expect(document.querySelector("#pp-auto-width")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("#pp-af")).toBeNull();

    await click(undo);
    const verticalAgain = canvas.item(0) as TextboxExt;
    expect(verticalAgain.verticalText).toBe(true);
    expect(verticalAgain.fontAutoSize).toBe(true);
    expect(verticalAgain.labelDeskAutoWidth).toBe(true);
    await click(redo);
    const horizontalAgain = canvas.item(0) as TextboxExt;
    expect(horizontalAgain.verticalText).toBe(false);
    expect(horizontalAgain.labelDeskAutoWidth).toBe(true);
    expect(horizontalAgain.fontAutoSize).toBe(false);
  } finally {
    glyphs.mockRestore();
  }
});

it("fills the label from beside font size in one undoable action without changing auto width", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "Hi");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    const beforeSize = box.fontSize;
    await click("#pp-fill-label");
    expect(box.text).toBe("Hi");
    expect(box.textAlign).toBe("center");
    expect(box.labelDeskAutoWidth).toBe(true);
    expect(box.fontAutoSize).toBe(false);
    expect(box.fontSize).toBeGreaterThan(beforeSize);
    const bounds = canvas.getLabelBounds();
    const center = box.getCenterPoint();
    expect(center.x).toBeCloseTo(bounds.startX + bounds.width / 2, 2);
    expect(center.y).toBeCloseTo(bounds.startY + bounds.height / 2, 2);
    expect(box.getBoundingRect().width).toBeLessThanOrEqual(bounds.width * 0.9 + box.strokeWidth + 1e-6);
    expect(box.getBoundingRect().height).toBeLessThanOrEqual(bounds.height * 0.9 + box.strokeWidth + 1e-6);
    await click(undo);
    expect((canvas.item(0) as TextboxExt).fontSize).toBe(beforeSize);
    expect((canvas.item(0) as TextboxExt).textAlign).toBe("left");
  } finally {
    glyphs.mockRestore();
  }
});

it("preserves auto-width mode, full content and layout through save, reopen, copy and JSON", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    typeTextInput(canvas.getActiveObject() as TextboxExt, "ab cd\nxy");
    await settle();
    const box = canvas.getActiveObject() as TextboxExt;
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    const expected = {
      text: box.text, width: box.width, height: box.height, left: box.left, top: box.top,
      textAlign: box.textAlign, originY: box.originY, lines: [...box.textLines],
    };
    expect(expected.width).toBeCloseTo(60, 6);
    expect(expected.lines).toEqual(["ab cd", "xy"]);

    await saveAndViewLibrary("Auto width label");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage)
      .find(key => key.startsWith("saved_label_"))!)!);
    expect(stored.canvas.objects[0]).toMatchObject({ labelDeskAutoWidth: true, text: expected.text });
    expect(stored.canvas.objects[0].width).toBeCloseTo(expected.width, 3);
    expect(stored.canvas.objects[0].height).toBeCloseTo(expected.height, 3);

    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    expect(types()).toEqual(["textbox"]);
    const reopened = canvas.item(0) as TextboxExt;
    expect(reopened.labelDeskAutoWidth).toBe(true);
    expect(reopened.text).toBe(expected.text);
    expect(reopened.textLines).toEqual(expected.lines);
    expect(reopened.width).toBeCloseTo(expected.width, 3);
    expect(reopened.height).toBeCloseTo(expected.height, 3);
    expect(reopened.left).toBeCloseTo(expected.left, 3);
    expect(reopened.top).toBeCloseTo(expected.top, 3);
    expect(reopened.textAlign).toBe(expected.textAlign);
    expect(reopened.originY).toBe(expected.originY);
    expect(hasUnsavedChanges()).toBe(false);

    // Folding the layout section is presentation only and does not edit the draft.
    canvas.setActiveObject(reopened);
    await settle();
    const cleanSnapshot = CanvasUtils.serializeCanvas(canvas);
    const layoutFold = document.querySelector<HTMLDetailsElement>('.props details[data-section="layout"]')!;
    layoutFold.querySelector("summary")!.click();
    await settle();
    expect(layoutFold.open).toBe(true);
    layoutFold.querySelector("summary")!.click();
    await settle();
    expect(layoutFold.open).toBe(false);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(cleanSnapshot);
    expect(hasUnsavedChanges()).toBe(false);

    // Copy and paste keep mode, text and real layout.
    canvas.setActiveObject(reopened);
    await settle();
    key("c");
    await settle();
    key("v");
    await settle();
    const pasted = canvas.getObjects().at(-1) as TextboxExt;
    expect(pasted).not.toBe(reopened);
    expect(pasted.labelDeskAutoWidth).toBe(true);
    expect(pasted.text).toBe(expected.text);
    expect(pasted.textLines).toEqual(expected.lines);
    expect(pasted.width).toBeCloseTo(expected.width, 3);
    expect(pasted.height).toBeCloseTo(expected.height, 3);

    // Exported JSON keeps the mode and full layout, and reimports identically.
    const label = { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 128 } };
    const exported = FileUtils.makeExportedLabel(canvas, label, false);
    expect(exported.canvas.objects.at(-1)).toMatchObject({ labelDeskAutoWidth: true, text: expected.text });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const imported = canvas.getObjects().at(-1) as TextboxExt;
    expect(imported.labelDeskAutoWidth).toBe(true);
    expect(imported.text).toBe(expected.text);
    expect(imported.textLines).toEqual(expected.lines);
    expect(imported.width).toBeCloseTo(expected.width, 3);
    expect(imported.height).toBeCloseTo(expected.height, 3);
  } finally {
    glyphs.mockRestore();
  }
});

it("preserves the explicit fixed-width mode through save, reopen, copy and JSON", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    typeTextInput(canvas.getActiveObject() as TextboxExt, "AB CD");
    await settle();
    const box = canvas.getActiveObject() as TextboxExt;
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(false);
    const fixed = { width: box.width, height: box.height, text: box.text };
    expect(fixed.width).toBeCloseTo(60, 6);

    await saveAndViewLibrary("Fixed width label");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage)
      .find(key => key.startsWith("saved_label_"))!)!);
    expect(stored.canvas.objects[0]).toMatchObject({ labelDeskAutoWidth: false, text: fixed.text });
    expect(stored.canvas.objects[0].width).toBeCloseTo(fixed.width, 3);
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const reopened = canvas.item(0) as TextboxExt;
    expect(reopened.labelDeskAutoWidth).toBe(false);
    expect(reopened.width).toBeCloseTo(fixed.width, 3);
    expect(reopened.height).toBeCloseTo(fixed.height, 3);
    canvas.setActiveObject(reopened);
    await settle();
    expect(document.querySelector("#pp-auto-width")!.getAttribute("aria-pressed")).toBe("false");
    key("c");
    await settle();
    key("v");
    await settle();
    const pasted = canvas.getObjects().at(-1) as TextboxExt;
    expect(pasted.labelDeskAutoWidth).toBe(false);
    expect(pasted.width).toBeCloseTo(fixed.width, 3);
    expect(pasted.height).toBeCloseTo(fixed.height, 3);

    const label = { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 128 } };
    const exported = FileUtils.makeExportedLabel(canvas, label, false);
    expect(exported.canvas.objects[0]).toMatchObject({ labelDeskAutoWidth: false, text: fixed.text });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const imported = canvas.item(0) as TextboxExt;
    expect(imported.labelDeskAutoWidth).toBe(false);
    expect(imported.width).toBeCloseTo(fixed.width, 3);
  } finally {
    glyphs.mockRestore();
  }
});

it("keeps a narrow explicit fixed frame through one and multiple wide glyphs and save reopen", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
    const width = char === "字" ? style.fontSize : style.fontSize * 0.25;
    return { width, kernedWidth: width };
  });
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "I");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    expect(box.isEditing).toBe(false);
    await click("#pp-auto-width");
    expect(box.labelDeskAutoWidth).toBe(false);
    const frame = box.width;
    const anchor = box.getPositionByOrigin("left", "center");
    box.enterEditing();
    typeTextInput(box, "字");
    await settle();
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字"]);
    const oneLineHeight = box.height;
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 6);

    typeTextInput(box, "字字");
    await settle();
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字", "字"]);
    expect(box.height).toBeGreaterThan(oneLineHeight);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 6);

    typeTextInput(box, "I");
    await settle();
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["I"]);
    expect(box.height).toBeCloseTo(oneLineHeight, 6);

    typeTextInput(box, "字字");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.width).toBeCloseTo(frame, 6);

    await saveAndViewLibrary("Narrow fixed label");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage)
      .find(key => key.startsWith("saved_label_"))!)!);
    expect(stored.canvas.objects[0]).toMatchObject({ labelDeskAutoWidth: false, text: "字字" });
    expect(stored.canvas.objects[0].width).toBeCloseTo(frame, 3);
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const reopened = canvas.item(0) as TextboxExt;
    expect(reopened.labelDeskAutoWidth).toBe(false);
    expect(reopened.text).toBe("字字");
    expect(reopened.width).toBeCloseTo(frame, 3);
    expect(reopened.textLines).toEqual(["字", "字"]);
    expect(reopened.height).toBeGreaterThan(oneLineHeight);
  } finally {
    glyphs.mockRestore();
  }
});

it("wraps mixed fixed-width grapheme lines at the real narrow frame and keeps hard breaks", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
    const width = char === "字" ? style.fontSize : style.fontSize * 0.25;
    return { width, kernedWidth: width };
  });
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "I");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await click("#pp-auto-width");
    box.set({ width: pixelsForMillimetres(1.1, 8) });
    box.setCoords();
    await settle();
    const frame = box.width;
    const anchor = box.getPositionByOrigin("left", "center");

    box.enterEditing();
    typeTextInput(box, "字\nI\nI");
    await settle();
    box.exitEditing();
    await settle();
    const manualHeight = box.height;
    expect(box.textLines).toEqual(["字", "I", "I"]);

    box.enterEditing();
    typeTextInput(box, "字\nII");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字", "I", "I"]);
    expect(box.height).toBeCloseTo(manualHeight, 6);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 6);

    box.enterEditing();
    typeTextInput(box, "字II");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字", "I", "I"]);
    expect(box.height).toBeCloseTo(manualHeight, 6);
    expect(box.getPositionByOrigin("left", "center").x).toBeCloseTo(anchor.x, 6);
    expect(box.getPositionByOrigin("left", "center").y).toBeCloseTo(anchor.y, 6);
  } finally {
    glyphs.mockRestore();
  }
});

it("shrinks a single wide glyph in a narrow fixed frame only after auto shrink is enabled and keeps it on save reopen", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
    const width = char === "字" ? style.fontSize * 0.875 : style.fontSize * 0.25;
    return { width, kernedWidth: width };
  });
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "I");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await click("#pp-auto-width");
    const frame = pixelsForMillimetres(1.1, 8);
    box.set({ width: frame });
    box.setCoords();
    await settle();
    expect(box.fontAutoSize).toBe(false);

    box.enterEditing();
    typeTextInput(box, "字");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.fontAutoSize).toBe(false);
    expect(box.fontSize).toBe(24);
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字"]);
    expect(box.getLineWidth(0)).toBeGreaterThan(frame);

    canvas.setActiveObject(box);
    await settle();
    await click("#pp-af");
    expect(box.fontAutoSize).toBe(true);
    box.enterEditing();
    typeTextInput(box, "I");
    await settle();
    typeTextInput(box, "字");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.fontAutoSize).toBe(true);
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字"]);
    expect(box.fontSize).toBeLessThan(24);
    expect(box.fontSize).toBeGreaterThanOrEqual(2);
    expect(box.getLineWidth(0)).toBeLessThanOrEqual(frame + 1e-6);
    const shrunk = box.fontSize;

    await saveAndViewLibrary("Narrow shrink glyph");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage)
      .find(key => key.startsWith("saved_label_"))!)!);
    expect(stored.canvas.objects[0]).toMatchObject({
      text: "字", labelDeskAutoWidth: false, fontAutoSize: true,
    });
    expect(stored.canvas.objects[0].width).toBeCloseTo(frame, 3);
    expect(stored.canvas.objects[0].fontSize).toBeCloseTo(shrunk, 3);
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const reopened = canvas.item(0) as TextboxExt;
    expect(reopened.verticalText).toBe(false);
    expect(reopened.labelDeskAutoWidth).toBe(false);
    expect(reopened.fontAutoSize).toBe(true);
    expect(reopened.text).toBe("字");
    expect(reopened.width).toBeCloseTo(frame, 3);
    expect(reopened.fontSize).toBeCloseTo(shrunk, 3);
    expect(reopened.getLineWidth(0)).toBeLessThanOrEqual(frame + 1e-6);

    canvas.setActiveObject(reopened);
    await settle();
    expect(document.querySelector("#pp-af")!.getAttribute("aria-pressed")).toBe("true");
    await click("#pp-af");
    expect(reopened.fontAutoSize).toBe(false);
    const keptSize = reopened.fontSize;
    reopened.enterEditing();
    typeTextInput(reopened, "字字");
    await settle();
    reopened.exitEditing();
    await settle();
    expect(reopened.fontSize).toBe(keptSize);
    expect(reopened.width).toBeCloseTo(frame, 3);
    expect(reopened.text).toBe("字字");
  } finally {
    glyphs.mockRestore();
  }
});

it("keeps a narrow fixed glyph crossing the paper edge through preview scope, export and save reopen while filtering the off-paper copy", async () => {
  await openEmptyLabel(400, 240);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((char, style) => {
    const width = char === "字" ? 21 : style.fontSize * 0.5;
    return { width, kernedWidth: width };
  });
  try {
    await click('[data-tool="text"]');
    const base = canvas.getActiveObject() as TextboxExt;
    typeTextInput(base, "BASE");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await changeField("#pp-y", "6");
    expect(base.top).toBeCloseTo(48, 6);

    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    expect(box).not.toBe(base);
    expect(box.fontSize).toBe(24);
    typeTextInput(box, "I");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    await click("#pp-auto-width");
    const frame = pixelsForMillimetres(1.1, 8);
    box.set({ width: frame });
    box.setCoords();
    await settle();
    expect(box.fontAutoSize).toBe(false);

    box.enterEditing();
    typeTextInput(box, "字");
    await settle();
    box.exitEditing();
    await settle();
    expect(box.labelDeskAutoWidth).toBe(false);
    expect(box.fontAutoSize).toBe(false);
    expect(box.width).toBeCloseTo(frame, 6);
    expect(box.textLines).toEqual(["字"]);

    canvas.setActiveObject(box);
    await settle();
    await changeField("#pp-x", "-0.8");
    expect(box.left).toBeCloseTo(-6.4, 6);
    const label = { printDirection: "left" as const, dpmm: 8, size: { width: 400, height: 240 } };
    const nearSnapshot = CanvasUtils.serializeCanvas(canvas);
    const nearScoped = paperScope(nearSnapshot, label);
    expect(nearScoped.objects).toHaveLength(2);
    expect(nearScoped.objects[1]).toMatchObject({
      type: "Textbox", text: "字", labelDeskAutoWidth: false,
    });
    expect((nearScoped.objects[1] as { width: number }).width).toBeCloseTo(frame, 3);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(nearSnapshot);
    const nearExport = FileUtils.makeExportedLabel(canvas, label, false);
    expect(nearExport.canvas.objects).toHaveLength(2);
    expect(nearExport.canvas.objects[1]).toMatchObject({ text: "字", labelDeskAutoWidth: false });

    await saveAndViewLibrary("Narrow off-paper glyph");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage)
      .find(key => key.startsWith("saved_label_"))!)!);
    expect(stored.canvas.objects).toHaveLength(2);
    expect(stored.canvas.objects[1]).toMatchObject({
      text: "字", labelDeskAutoWidth: false, fontAutoSize: false,
    });
    expect(stored.canvas.objects[1].width).toBeCloseTo(frame, 3);
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const reopened = canvas.getObjects().find(object =>
      object instanceof TextboxExt && object.text === "字") as TextboxExt;
    expect(reopened).toBeTruthy();
    expect(reopened.labelDeskAutoWidth).toBe(false);
    expect(reopened.fontAutoSize).toBe(false);
    expect(reopened.width).toBeCloseTo(frame, 3);
    expect(reopened.textLines).toEqual(["字"]);

    canvas.setActiveObject(reopened);
    await settle();
    await changeField("#pp-x", "-4");
    expect(reopened.left).toBeCloseTo(-32, 6);
    const liveBefore = CanvasUtils.serializeCanvas(canvas);
    const farScoped = paperScope(liveBefore, label);
    expect(farScoped.objects).toHaveLength(1);
    expect(farScoped.objects[0]).toMatchObject({ type: "Textbox", text: "BASE" });
    const farExport = FileUtils.makeExportedLabel(canvas, label, false);
    expect(farExport.canvas.objects).toHaveLength(1);
    expect(farExport.canvas.objects[0]).toMatchObject({ text: "BASE" });
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(liveBefore);
    expect(canvas.getObjects()).toHaveLength(2);

    await saveAndViewLibrary("Off paper temporary");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const savedFar = Object.keys(localStorage)
      .filter(key => key.startsWith("saved_label_"))
      .map(key => JSON.parse(localStorage.getItem(key)!))
      .find(entry => entry.title === "Off paper temporary");
    expect(savedFar).toBeTruthy();
    expect(savedFar.canvas.objects).toHaveLength(1);
    expect(savedFar.canvas.objects[0]).toMatchObject({ text: "BASE" });
    await click(".dialog .x");
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(liveBefore);
    expect(canvas.getObjects()).toHaveLength(2);
  } finally {
    glyphs.mockRestore();
  }
});

it("keeps legacy explicit frame widths untouched when opening templates without the mode field", async () => {
  const objects = [
    { type: "Textbox", text: "one two three", width: 30, height: 20, fontSize: 16,
      left: 40, top: 50, textAlign: "left", originX: "center", originY: "center" },
    { type: "textbox", text: "legacy words", width: 140, height: 18, fontSize: 14,
      left: 90, top: 90, textAlign: "left", originX: "left", originY: "top" },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const [modern, legacy] = canvas.getObjects() as TextboxExt[];
  expect(modern.width).toBe(30);
  expect(legacy.width).toBe(140);
  expect(modern.labelDeskAutoWidth).toBeUndefined();
  expect(legacy.labelDeskAutoWidth).toBeUndefined();
  expect(modern.toObject()).not.toHaveProperty("labelDeskAutoWidth");
  expect(legacy.toObject()).not.toHaveProperty("labelDeskAutoWidth");
  expect(hasUnsavedChanges()).toBe(false);
});

it("keeps partial out-of-paper text in save and scope while editing stays untouched", async () => {
  await openEmptyLabel(240, 128);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation((_char, style) => ({
    width: style.fontSize * 0.5, kernedWidth: style.fontSize * 0.5,
  }));
  try {
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    typeTextInput(box, "HELLO");
    await settle();
    document.querySelector<HTMLInputElement>("#pp-fs")!.focus();
    await settle();
    box.setPositionByOrigin(new Point(210, 64), "left", "center");
    box.setCoords();
    await settle();
    const placed = box.getBoundingRect();
    expect(placed.left + placed.width).toBeGreaterThan(240);
    const before = CanvasUtils.serializeCanvas(canvas);
    expect(hasUnsavedChanges()).toBe(true);

    const label = { printDirection: "top" as const, dpmm: 8, size: { width: 240, height: 128 } };
    const scoped = paperScope(before, label);
    expect(scoped.objects).toHaveLength(1);
    expect(scoped.objects[0]).toMatchObject({ type: "Textbox", text: "HELLO", labelDeskAutoWidth: true });
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);

    await saveAndViewLibrary("Partial text");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const saved = LocalStoragePersistence.loadLabels()[0];
    expect(saved.canvas.objects).toHaveLength(1);
    expect(saved.canvas.objects[0]).toMatchObject({ text: "HELLO", labelDeskAutoWidth: true });
    expect((saved.canvas.objects[0] as { width: number }).width).toBeCloseTo(box.width, 3);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);

    // A temporary off-paper text remains excluded from saved templates and scope.
    const off = new TextboxExt("OFF", {
      fontSize: 24, textAlign: "left", originX: "left", originY: "top",
      left: -200, top: 20, width: 80,
    });
    canvas.add(off);
    off.setCoords();
    await settle();
    const withOff = CanvasUtils.serializeCanvas(canvas);
    expect(paperScope(withOff, label).objects).toHaveLength(1);
    expect(canvas.getObjects()).toHaveLength(2);
  } finally {
    glyphs.mockRestore();
  }
});

it.each([
  { top: 80, textAlign: "left" },
  { top: 240, textAlign: "right" },
  { top: 80, textAlign: "center" },
])("fits vertical $textAlign text to the original horizontal fold at y=$top", async ({ top, textAlign }) => {
  await openEmptyLabel(480, 320, { split: "horizontal", splitParts: 2 });
  await click('[data-tool="text"]');
  const box = canvas.item(0) as TextboxExt;
  box.set({ text: "资产A12", width: 230, fontSize: 32, strokeWidth: 0, lineHeight: 1,
    labelDeskAutoWidth: false, originX: "center", originY: "center", left: 240, top, textAlign });
  await click("#pp-vertical");
  expect(box.autoHeight).toBe(true);
  expect(box.labelDeskColumnHeight).toBe(160);
  expect(box.textLines).toEqual(["资产A12"]);
  expect(document.querySelector("#pp-fw2,#pp-column-height")).toBeNull();
  await click("#pp-auto-height");
  await changeField("#pp-column-height", "19");
  expect(box.height).toBe(152);
  await changeField("#pp-column-height", "18");
  expect(box.labelDeskColumnHeight).toBe(144);
  expectBounds(box, { left: 203.84, top: top - 72, width: 72.32, height: 144 });
  expect(box.textLines).toEqual(["资产A1", "2"]);
  await click("#pp-fill-label");
  expect(box.getCenterPoint()).toMatchObject({ x: 240, y: top });
  expect(box.getBoundingRect().width).toBeLessThanOrEqual(432);
  expect(box.getBoundingRect().height).toBeCloseTo(144);
  expect(box.textLines.join("")).toBe("资产A12");
  await click(undo);
  expect((canvas.item(0) as TextboxExt).textLines).toEqual(["资产A1", "2"]);
  await click(undo);
  expect(canvas.item(0).height).toBe(152);
  await click(redo);
  expect(canvas.item(0).height).toBe(144);
});

it("keeps a rotated vertical frame in the original panel after a leading tail", async () => {
  await openEmptyLabel(480, 320, { split: "vertical", splitParts: 2, tailPos: "left", tailLength: 80 });
  await click('[data-tool="text"]');
  const box = canvas.item(0) as TextboxExt;
  box.set({ text: "资产A12", width: 100, fontSize: 32, strokeWidth: 0, angle: 90,
    labelDeskAutoWidth: false, originX: "left", originY: "top", scaleY: 1.5 });
  box.setPositionByOrigin(new Point(260, 160), "center", "center");
  await click("#pp-vertical");
  expect(box.textLines).toEqual(["资产A12"]);
  expect(box.scaleY).toBe(1.5);
  expect(box.getBoundingRect().left).toBeLessThan(90);
  for (const mode of ["auto", "fixed"]) {
    if (mode === "fixed") await click("#pp-auto-height");
    await click("#pp-fill-label");
    expect(box.autoHeight).toBe(mode === "auto");
    const rect = box.getBoundingRect();
    expect(rect.left).toBeGreaterThanOrEqual(90 - 1e-6);
    expect(rect.left + rect.width).toBeLessThanOrEqual(270 + 1e-6);
    expect(rect.top).toBeGreaterThanOrEqual(16 - 1e-6);
    expect(rect.top + rect.height).toBeLessThanOrEqual(304 + 1e-6);
    expect(box.textLines.join("")).toBe("资产A12");
  }
  expect(box.getCenterPoint().x).toBeCloseTo(180);
  expect(box.getCenterPoint().y).toBeCloseTo(160);
});

it.each([
  { angle: 90, scaleX: 1, scaleY: 1, anchor: "center" },
  { angle: 270, scaleX: 0.8, scaleY: 1.5, anchor: "top" },
  { angle: 45, scaleX: 1.2, scaleY: 0.9, anchor: "bottom" },
  { angle: -30, scaleX: 1, scaleY: 1, anchor: "center" },
] as const)("keeps the same frame and one history step when fitting vertical text at $angle degrees", async ({
  angle, scaleX, scaleY, anchor,
}) => {
  await openEmptyLabel(480, 320, { split: "vertical", splitParts: 2, tailPos: "left", tailLength: 80 });
  await click('[data-tool="text"]');
  const box = canvas.item(0) as TextboxExt;
  box.set({ text: "资产A12", width: 180, fontSize: 32, lineHeight: 1, strokeWidth: 0, textAlign: "center",
    labelDeskAutoWidth: false, originX: "center", originY: anchor, angle, scaleX, scaleY });
  box.setPositionByOrigin(new Point(180, 130), "center", "center");
  await click("#pp-vertical");
  const before = box.toObject();
  await click("#pp-fill-label");
  expect(box.autoHeight).toBe(true);
  const fitted = box.toObject();
  expect(fitted).not.toEqual(before);
  expect(box.textLines.join("")).toBe("资产A12");
  expect(box.angle).toBe(angle);
  if (angle === 90) {
    expect(box.labelDeskColumnHeight).toBe(180);
    expect(box.scaleY).toBe(1);
  }
  const rect = box.getBoundingRect();
  expect(rect.left).toBeGreaterThanOrEqual(90 - 1e-6);
  expect(rect.left + rect.width).toBeLessThanOrEqual(270 + 1e-6);
  expect(rect.top).toBeGreaterThanOrEqual(16 - 1e-6);
  expect(rect.top + rect.height).toBeLessThanOrEqual(304 + 1e-6);
  for (let i = 0; i < 5; i++) await click("#pp-fill-label");
  expect(box.toObject()).toEqual(fitted);
  await click(undo);
  expect(canvas.item(0).toObject()).toEqual(before);
  await click(redo);
  expect(canvas.item(0).toObject()).toEqual(fitted);
});

it("uses the nearest fold for a text centre in the tail, and preserves a fitting top anchor", async () => {
  await openEmptyLabel(480, 320, { split: "horizontal", splitParts: 2, tailPos: "top", tailLength: 80 });
  await click('[data-tool="text"]');
  const box = canvas.item(0) as TextboxExt;
  box.set({ text: "资产A12", fontSize: 16, width: 150, strokeWidth: 0, labelDeskAutoWidth: false,
    originX: "left", originY: "top", top: 96, left: 60 });
  const before = box.toObject();
  await click("#pp-vertical");
  expect(box.getBoundingRect().top).toBeCloseTo(96);
  await click("#pp-horizontal");
  expect(box.toObject()).toEqual(before);
  box.set("top", 5);
  await click("#pp-vertical");
  expect(box.getBoundingRect().top).toBeCloseTo(5);
  await click("#pp-auto-height");
  await click("#pp-fill-label");
  expect(box.getCenterPoint()).toMatchObject({ x: 240, y: 140 });
  expect(box.height).toBe(108);
});

it("tracks underline and reverse separately and restores the exact saved character paints", async () => {
  const styles = [{ start: 1, end: 2, style: { fill: "navy", underline: false, fontWeight: "bold" } }];
  const objects = [{ type: "textbox", text: "资产A1", width: 128, fontSize: 22, left: 90, top: 40,
    fill: "#a43012", backgroundColor: "rgb(235,240,250)", styles }];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const box = () => canvas.item(0) as TextboxExt;
  canvas.setActiveObject(box());
  await settle();
  const before = box().toObject();
  expect(before).not.toHaveProperty("labelDeskReverse");
  await click("#pp-underline");
  expect(box().getValueOfPropertyAt(0, 1, "underline")).toBe(true);
  const lined = box().toObject();
  await click("#pp-reverse");
  expect(box().toObject()).toEqual({ ...lined, labelDeskReverse: true });
  await click(undo);
  expect(box().toObject()).toEqual(lined);
  await click(undo);
  expect(box().toObject()).toEqual(before);
  await click(redo);
  await click(redo);
  expect(box().labelDeskReverse).toBe(true);
  canvas.setActiveObject(box());
  await settle();
  await click("#pp-reverse");
  expect(box().toObject()).toEqual(lined);
  expect(box().styles[0][1]).toMatchObject({ fill: "navy", fontWeight: "bold" });
});

it("restores a saved legacy textbox and its character styles when undoing a rectangle move", async () => {
  const text = "AB\r\nCD  ";
  const styles = [{ start: 2, end: 3, style: { fill: "navy" } }];
  const objects = [
    { type: "Rect", width: 12, height: 8, left: 100, top: 20 },
    { type: "textbox", text, styles, fontSize: 30, width: 120, left: 21, top: 42 },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  const storageKey = Object.keys(localStorage).find(key => key.startsWith("saved_label_"))!;
  const bytes = localStorage.getItem(storageKey)!;
  const legacy = () => canvas.item(1) as IText;
  const originalClass = legacy().constructor;
  const layout = [...legacy().textLines];
  const checkProtection = (dirty: boolean) => {
    expect(hasUnsavedChanges()).toBe(dirty);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(!dirty);
  };
  checkProtection(false);
  canvas.setActiveObject(canvas.item(0));
  for (const type of ["keydown", "keyup"]) focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", bubbles: true }));
  await settle();
  expect(canvas.item(0).left).toBe(101);
  checkProtection(true);
  await click(undo);
  expect(canvas.item(0).left).toBe(100);
  checkProtection(false);
  expect(legacy().constructor).toBe(originalClass);
  expect(legacy().text).toBe(text);
  expect(legacy().styles).toEqual({ 1: { 0: { fill: "navy" } } });
  expect(legacy().textLines).toEqual(layout);
  expect(JSON.parse(bytes).canvas.objects[1].styles).toEqual(styles);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(JSON.parse(bytes).canvas);
  await click(redo);
  expect(canvas.item(0).left).toBe(101);
  checkProtection(true);
  expect(legacy().constructor).toBe(originalClass);
  expect(legacy().styles).toEqual({ 1: { 0: { fill: "navy" } } });
  expect(localStorage.getItem(storageKey)).toBe(bytes);
});

it.each([false, true])("keeps font-driven textbox wrapping clean across real edits and history (multiselect: %s)", async multi => {
  const family = "Wrapping Test Face";
  const objects = [
    { type: "Rect", width: 30, height: 8, left: 150, top: 120 },
    { type: "Textbox", text: "Measurements with words", width: 24, left: 1e-17, top: 37.12345678901, fontFamily: family, fontSize: 30 },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(
    JSON.stringify({ ...target, canvas: { ...target.canvas, objects } }),
  );
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const box = () => canvas.item(1) as TextboxExt;
  expect(box().textLines).toHaveLength(1);
  const originalWidth = box().width;
  if (multi) key("a");
  else canvas.setActiveObject(canvas.item(0));
  await settle();
  function arrow(key: string) {
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  }
  arrow("ArrowRight");
  await settle();
  // Simulate wider glyphs, keeping Fabric's actual word wrapping and size calculation.
  vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 5, kernedWidth: 5 });
  CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  expect(box().textLines.length).toBeGreaterThan(1);
  const measuredWidth = box().width;
  expect(measuredWidth).toBeGreaterThan(originalWidth);
  await click(newLabel);
  expect(button(discard)).toBeTruthy();
  await click(".replace-secondary");
  arrow("ArrowLeft");
  await settle();
  expect(CanvasUtils.serializeCanvas(canvas).objects[0].left).toBe(150);
  expect(hasUnsavedChanges()).toBe(false);
  await click(undo);
  expect(hasUnsavedChanges()).toBe(true);
  await click(redo);
  expect(box().width).toBe(measuredWidth);
  expect(hasUnsavedChanges()).toBe(false);
  // The initial history entry predates the new face.
  await click(undo);
  await click(undo);
  expect(box().width).toBe(measuredWidth);
  expect(hasUnsavedChanges()).toBe(false);
  await click(newLabel);
  expect(chip()).toContain(activeTopbar().untitled);
  expect(document.querySelector(discard)).toBeNull();
});

/** Apply the same width write a resized frame commits, without the retired fit button. */
async function commitTextWidth(box: TextboxExt, width: number) {
  box.set("width", width);
  box.setCoords();
  canvas.fire("object:modified", { target: box });
  await settle();
}

it.each([false, true])("compares an explicit width to the last saved frame after font reflow (save widened frame: %s)", async saveWidened => {
  const family = "Restored Width";
  const objects = [{ type: "Textbox", text: "Measurements with words", fontFamily: family, fontSize: 30,
    width: 24, left: 16, top: 100, originX: "center", originY: "center" }];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, label: { ...target.label, size: { width: 32, height: 168 } }, canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const before = CanvasUtils.serializeCanvas(canvas);
  const box = canvas.item(0) as TextboxExt;
  const wider = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 5, kernedWidth: 5 });
  const refresh = () => CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  refresh();
  const expanded = box.width;
  expect(expanded).toBeGreaterThan(24);
  if (saveWidened) {
    await saveAndViewLibrary();
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await click(".dialog .x");
  }
  wider.mockRestore();
  refresh();
  canvas.setActiveObject(box);
  await settle();
  await commitTextWidth(box, 24);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(hasUnsavedChanges()).toBe(saveWidened);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(saveWidened);
  await click(undo);
  expect(canvas.item(0).width).toBe(expanded);
  expect(hasUnsavedChanges()).toBe(false);
  await click(redo);
  expect(canvas.item(0).width).toBe(24);
  expect(hasUnsavedChanges()).toBe(saveWidened);
  await click(newLabel);
  expect(!!document.querySelector(discard)).toBe(saveWidened);
});

it.each([1.999998, 2.000002])("recognizes the stored frame and protects subprecision width edits (glyph width %s)", async glyphWidth => {
  const family = "Rounded Width";
  const objects = [{ type: "Textbox", text: "Measurements with words", fontFamily: family, fontSize: 30,
    width: 22, left: 16, top: 100, originX: "center", originY: "center" }];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, label: { ...target.label, size: { width: 32, height: 168 } }, canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const box = canvas.item(0) as TextboxExt;
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: glyphWidth, kernedWidth: glyphWidth });
  const refresh = () => CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  refresh();
  const measured = box.width;
  expect(measured).not.toBe(24);
  glyphs.mockRestore();
  refresh();
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  const key = Object.keys(localStorage).find(name => name.startsWith("saved_label_"))!;
  const stored = JSON.parse(localStorage.getItem(key)!);
  expect(stored.canvas.objects[0].width).toBe(24);
  canvas.setActiveObject(box);
  await settle();
  await commitTextWidth(box, 24);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(stored.canvas);
  expect(hasUnsavedChanges()).toBe(false);
  // Saving the restored width again must also leave its earlier automatic
  // measurement clean when reached through Undo.
  await saveAndViewLibrary();
  await click(".dialog .x");
  // A different live width serializes to the same value but is still a real edit.
  box.set("width", 24.00001);
  canvas.fire("object:modified", { target: box });
  await settle();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(stored.canvas);
  expect(hasUnsavedChanges()).toBe(true);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
  await click(undo);
  expect(canvas.item(0).width).toBe(24);
  expect(hasUnsavedChanges()).toBe(false);
  await click(undo);
  expect(canvas.item(0).width).toBe(measured);
  expect(hasUnsavedChanges()).toBe(false);
  await click(redo);
  await click(redo);
  expect(canvas.item(0).width).toBe(24.00001);
  expect(hasUnsavedChanges()).toBe(true);
});

it.each([
  { glyphWidth: 2.25, revisitFit: false },
  { glyphWidth: 2.250002, revisitFit: true },
])("keeps a second saved measurement after undoing a fixed width edit (revisit edit: $revisitFit)", async ({ glyphWidth, revisitFit }) => {
  const family = "Repeated measurement";
  const text = { type: "Textbox", text: "Measurements with words", fontFamily: family, fontSize: 30,
    width: 22, left: 16, top: 100, originX: "center", originY: "center" };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, label: { ...target.label, size: { width: 32, height: 168 } }, canvas: { ...target.canvas, objects: [text] },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const width = () => canvas.item(0).width;
  const refresh = () => CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  function measureThenRemove(advance: number) {
    const glyph = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: advance, kernedWidth: advance });
    refresh();
    const expanded = width();
    glyph.mockRestore();
    refresh();
    expect(width()).toBe(expanded);
    return expanded;
  }
  const first = measureThenRemove(2.000002);
  expect(first).toBeGreaterThan(24);
  canvas.setActiveObject(canvas.item(0));
  await settle();
  await commitTextWidth(canvas.item(0) as TextboxExt, 24);
  expect(width()).toBe(24);
  await click(undo);
  expect(width()).toBe(first);

  const second = measureThenRemove(glyphWidth);
  expect(second).toBeCloseTo(27, 4);
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  const storageKey = Object.keys(localStorage).find(name => name.startsWith("saved_label_"))!;
  const bytes = localStorage.getItem(storageKey)!;
  expect(JSON.parse(bytes).canvas.objects[0].width).toBe(27);
  expect(button(redo).disabled).toBe(false);
  if (revisitFit) {
    await click(redo);
    expect(width()).toBe(24);
    await click(undo);
    expect(width()).toBe(second);
  }
  await click('[data-tool="rect"]');
  await click(undo);
  expect(canvas.getObjects()).toHaveLength(1);
  expect(width()).toBe(second);
  expect(hasUnsavedChanges()).toBe(false);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(false);
  await click(redo);
  expect(types()).toEqual(["textbox", "rect"]);
  expect(width()).toBe(second);
  expect(hasUnsavedChanges()).toBe(true);
  expect(localStorage.getItem(storageKey)).toBe(bytes);
});

it.each([false, true])("restores the saved font layout when undoing an unrelated edit (grouped: %s)", async grouped => {
  const family = "Undo saved layout";
  const text = { type: "Textbox", text: "Measurements with words", fontFamily: family, fontSize: 30,
    width: 22, left: 12, top: 10, originX: "center", originY: "center" };
  const rect = { type: "Rect", left: -8, top: -4, width: 10, height: 8 };
  const root = grouped ? { type: "Group", left: 16, top: 88, objects: [rect, text] } : text;
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects: [root, { ...rect, left: 1e-17, top: 20 }] },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  await click('[data-tool="circle"]');
  await click(undo);
  if (grouped) key("a");
  else canvas.setActiveObject(canvas.item(0));
  await settle();

  const box = () => grouped ? (canvas.item(0) as Group).item(1) : canvas.item(0);
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 2.000002, kernedWidth: 2.000002 });
  const refresh = () => CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  refresh();
  const measured = box().width;
  expect(measured).toBeGreaterThan(24);
  glyphs.mockRestore();
  refresh();
  const saved = CanvasUtils.serializeCanvas(canvas);
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  const keyName = Object.keys(localStorage).find(name => name.startsWith("saved_label_"))!;
  const bytes = localStorage.getItem(keyName)!;
  expect(JSON.parse(bytes).canvas).toEqual(saved);
  expect(button(redo).disabled).toBe(false);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(types()).toContain("circle");
  await click(undo);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
  if (grouped) await click('[data-tool="rect"]');
  else {
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    await settle();
  }
  const edited = CanvasUtils.serializeCanvas(canvas);
  expect(edited).not.toEqual(saved);
  expect(hasUnsavedChanges()).toBe(true);
  await click(undo);
  expect(box().width).toBe(measured);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
  expect(hasUnsavedChanges()).toBe(false);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(edited);
  expect(hasUnsavedChanges()).toBe(true);
  expect(localStorage.getItem(keyName)).toBe(bytes);
});

it.each([false, true])("undoes only the pending nudge when a group reflows before saving (multiselect: %s)", async multi => {
  const family = "Pending group font";
  const rect = { type: "Rect", left: -8, top: -4, width: 10, height: 8 };
  const group = { type: "Group", angle: multi ? 90 : 0, left: 16, top: 88, objects: [rect, {
    type: "Textbox", text: "Measurements with words", fontFamily: family, fontSize: 30,
    width: 22, left: 12, top: 10, originX: "center", originY: "center",
  }] };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects: [group, { ...rect, left: 32, top: 20 }] },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  if (multi) key("a");
  else canvas.setActiveObject(canvas.item(0));
  await settle();
  const initial = CanvasUtils.serializeCanvas(canvas);
  const axis = multi ? "top" : "left";
  const arrow = multi ? "ArrowDown" : "ArrowRight";
  const nudge = () => focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: arrow, bubbles: true }));
  nudge();
  const moved = CanvasUtils.serializeCanvas(canvas);
  expect(moved.objects[0][axis]).toBe(initial.objects[0][axis] + 1);

  const refresh = () => CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 2.000002, kernedWidth: 2.000002 });
  refresh();
  glyphs.mockRestore();
  refresh();
  expect(CanvasUtils.serializeCanvas(canvas).objects[0][axis]).not.toBe(moved.objects[0][axis]);
  if (multi) nudge();
  const saved = CanvasUtils.serializeCanvas(canvas);
  const measured = (canvas.item(0) as Group).item(1).width;
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  const storageKey = Object.keys(localStorage).find(name => name.startsWith("saved_label_"))!;
  const bytes = localStorage.getItem(storageKey)!;
  expect(JSON.parse(bytes).canvas).toEqual(saved);

  focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: arrow, bubbles: true }));
  await settle();
  const beforeNudge = structuredClone(saved);
  beforeNudge.objects[0][axis] -= multi ? 2 : 1;
  if (multi) beforeNudge.objects[1][axis] -= 2;
  await click(undo);
  // Top-bar Save settles the nudge before writing. Undo restores the input
  // geometry, which must still reflow to exactly the same unshifted layout.
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(initial);
  const remeasure = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 2.000002, kernedWidth: 2.000002 });
  refresh();
  remeasure.mockRestore();
  refresh();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeNudge);
  expect((canvas.item(0) as Group).item(1).width).toBe(measured);
  expect(hasUnsavedChanges()).toBe(true);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await click(redo);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
  expect(hasUnsavedChanges()).toBe(false);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  expect(localStorage.getItem(storageKey)).toBe(bytes);
});

it.each(["keyup", "clear command", "save before return"])("keeps Redo after opposite nudges across font reflow (%s)", async finish => {
  const rect = { type: "Rect", width: 10, height: 8, left: -8, top: -4 };
  const group = { type: "Group", left: 16, top: 88, objects: [rect, {
    type: "Textbox", text: "Measurements with words", fontFamily: "Nudge font", fontSize: 30,
    width: 22, left: 12, top: 10, originX: "center", originY: "center",
  }] };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects: [group, { ...rect, left: 32, top: 20 }] },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  await click('[data-tool="circle"]');
  await click(undo);
  if (finish === "clear command") key("a");
  else canvas.setActiveObject(canvas.item(0));
  await settle();
  const arrow = (type: string, key: string) => focusCanvas().dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true }));
  arrow("keydown", "ArrowRight");
  const refresh = () => CanvasUtils.refreshChangedFonts(canvas, new Set(["nudge font"]));
  const glyphs = vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 2.000002, kernedWidth: 2.000002 });
  refresh();
  glyphs.mockRestore();
  refresh();
  if (finish !== "save before return") arrow("keydown", "ArrowLeft");
  const saved = CanvasUtils.serializeCanvas(canvas);
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  const storageKey = Object.keys(localStorage).find(name => name.startsWith("saved_label_"))!;
  const bytes = localStorage.getItem(storageKey)!;
  expect(JSON.parse(bytes).canvas).toEqual(saved);
  if (finish === "save before return") arrow("keydown", "ArrowLeft");
  if (finish === "clear command") {
    await click(".more");
    await click(clearCanvas);
    await click(".replace-secondary");
  }
  arrow("keyup", "ArrowRight");
  await settle();
  const restored = CanvasUtils.serializeCanvas(canvas);
  const expected = structuredClone(saved);
  if (finish === "save before return") expected.objects[0].left -= 1;
  expect(restored).toEqual(expected);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(finish !== "save before return");
  if (finish === "save before return") {
    // The top-bar save commits a real movement and starts a new history branch.
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(restored);
    expect(hasUnsavedChanges()).toBe(true);
  } else {
    expect(button(undo).disabled).toBe(true);
    await click(redo);
    expect(types()).toContain("circle");
  }
  expect(localStorage.getItem(storageKey)).toBe(bytes);
});

it.each([0, 1e-17])("resolves a pending Redo using the actual keyboard displacement at X=%s", async left => {
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects: [{ type: "Rect", width: 10, height: 8, left, top: 2 }] },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  await click('[data-tool="circle"]');
  await click(undo);
  canvas.setActiveObject(canvas.item(0));
  expect(canvas.item(0).left).toBe(left);

  const held = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await held.pending;
    return validate(state);
  });
  button(redo).click();
  for (const key of ["ArrowRight", "ArrowLeft"]) {
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  }
  expect(canvas.item(0).left).toBe(0);
  held.release();
  await settle();
  expect(types()).toEqual(["rect"]);
  // Losing window focus may be the last input delivered during this restore.
  window.dispatchEvent(new Event("blur"));
  await settle();
  if (left === 0) {
    expect(types()).toEqual(["rect", "circle"]);
    await click(undo);
  } else {
    expect(types()).toEqual(["rect"]);
    expect(button(redo).disabled).toBe(true);
    await click(undo);
    expect(canvas.item(0).left).toBe(left);
    await click(redo);
  }
  expect(canvas.item(0).left).toBe(0);
});

it.each(["success", "canvas failure", "storage failure"])("preserves other pages' font resources across a library install (%s)", async outcome => {
  const { readFileSync } = await import("node:fs");
  const { gzipSync } = await import("node:zlib");
  const { userFonts } = await import("./stores");
  const resource = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
  const font = (family: string) => ({ family, mimeType: "font/woff2" as const, gzippedDataB64: gzipSync(resource).toString("base64") });
  const incoming = font("Incoming");
  const foreign = font("PageB");
  const late = font("Late");
  const invalid = { future: 1 };
  const rows = () => JSON.parse(localStorage.getItem("user_fonts")!);
  const persist = (records: unknown[]) => localStorage.setItem("user_fonts", JSON.stringify(records));
  const bytesLoaded = new Set<string>();
  vi.stubGlobal("FontFace", class {
    constructor(public family: string, public bytes: ArrayBuffer) {}
    async load() {
      expect(Buffer.from(this.bytes).equals(resource)).toBe(true);
      bytesLoaded.add(this.family);
      return this;
    }
  });
  Object.assign(document.fonts, { add() {}, delete() {} });
  try {
    persist([foreign, invalid]); // Page A has not received a storage event.
    const label = ExportedLabelTemplateSchema.parse({
      ...target, fonts: [incoming],
      canvas: { ...target.canvas, objects: [{ type: "Textbox", text: "Sample", fontFamily: "Incoming" }] },
    });
    const previousLabel = ExportedLabelTemplateSchema.parse({ ...label, title: "Page B label", fonts: undefined, canvas: {
      ...label.canvas, objects: [{ type: "Textbox", text: "Already saved", fontFamily: "PageB" }],
    } });
    expect(LocalStoragePersistence.saveLabels([label, previousLabel])).toEqual({ zodErrors: [], otherErrors: [] });
    const labels = Object.keys(localStorage).filter(k => k.startsWith("saved_label_"));
    expect(labels).toHaveLength(2);
    const bytes = labels.map(k => localStorage.getItem(k));
    if (outcome === "success") {
      // An existing group's saved frame can exceed its children's bounds.
      const group = new Group([new Rect({ width: 20, height: 15 })]);
      group.set({ width: 130 });
      canvas.add(group);
      const validate = FileUtils.validateCanvasState.bind(FileUtils);
      vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
        window.dispatchEvent(new StorageEvent("storage", { key: "user_fonts", storageArea: localStorage }));
        await vi.waitFor(() => expect(bytesLoaded.has("PageB")).toBe(true));
        await settle();
        expect(group.width).toBe(130);
        return validate(state);
      });
    }
    const load = FileUtils.loadCanvasState.bind(FileUtils);
    vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (destination, state) => {
      persist([...rows(), late]); // Another write while the canvas is installing.
      if (outcome === "canvas failure") throw new Error("Injected install failure");
      if (outcome === "storage failure") {
        const set = localStorage.setItem.bind(localStorage);
        const reject = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
          if (key === "user_fonts") {
            reject.mockRestore();
            throw new DOMException("Quota exceeded", "QuotaExceededError");
          }
          set(key, value);
        });
      }
      return load(destination, state);
    });
    const library = libraryMenu();
    library.click();
    await settle();
    const thumb = [...document.querySelectorAll<HTMLButtonElement>(".thumb")].find(el => el.closest(".card")?.textContent.includes("TargetABC"));
    expect(thumb).toBeTruthy();
    thumb!.click();
    await settle();
    await click(discard);
    await vi.waitFor(() => expect(FileUtils.loadCanvasState, document.querySelector(".dialog .error")?.textContent ?? "").toHaveBeenCalled());
    await vi.waitFor(() => expect(button(newLabel).disabled).toBe(false));
    expect(bytesLoaded.has("Incoming")).toBe(true);
    if (outcome !== "success") {
      expect(types()).toEqual(["textbox", "rect", "circle"]);
      expect(hasUnsavedChanges()).toBe(true);
      expect(rows()).toEqual([foreign, invalid, late]);
    } else {
      expect(chip()).toContain("TargetABC");
      expect((canvas.getObjects()[0] as IText).fontFamily).toBe("Incoming");
      expect(rows()).toEqual([foreign, invalid, late, incoming]);
    }
    const after = font("After");
    await userFonts.add(after);
    expect(rows()).toEqual([foreign, invalid, late, ...(outcome === "success" ? [incoming] : []), after]);
    expect(labels.map(k => localStorage.getItem(k))).toEqual(bytes);
  } finally {
    localStorage.removeItem("user_fonts");
    userFonts.refresh();
    const { syncUserFonts } = await import("./utils/font_utils");
    await syncUserFonts([]);
    vi.unstubAllGlobals();
  }
});

it.each(["remove a local font", "edit the canvas"])("protects a newer edit during link preflight: %s", async action => {
  const { userFonts } = await import("./stores");
  const font = { family: "Local", mimeType: "font/woff2" as const, gzippedDataB64: "QUJD" };
  // A committed removal matters even if this page had not seen the added font.
  localStorage.setItem("user_fonts", JSON.stringify([font]));
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  const held = gate();
  const validation = vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await held.pending;
    return validate(state);
  });
  await openTarget("link");
  await click(discard);
  expect(validation).toHaveBeenCalledTimes(1);
  if (action === "remove a local font") await userFonts.remove(font);
  else await click('[data-tool="line"]');
  held.release();
  await settle();
  expect(chip()).toContain(activeTopbar().untitled);
    expect(hasUnsavedChanges()).toBe(true);
  expect(types()).toEqual(action === "edit the canvas" ? ["textbox", "rect", "circle", "polyline"] : ["textbox", "rect", "circle"]);
  expect(button(undo).disabled).toBe(false);
});

describe("local font selection", () => {
  const picker = () => document.querySelector<HTMLButtonElement>("#pp-ff, #pp-bulk-ff")!;
  const tools = ".font-tools";
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".font-tools [role=option]")];
  const values = () => rows().map(option => option.value);
  const warn = () => {
    const fonts = fontsMenu();
    return fonts.classList.contains("warning") ? fonts.title : undefined;
  };
  async function expand() {
    if (!document.querySelector(tools)) picker().click();
    await settle();
  }
  async function search(name: string) {
    const input = document.querySelector<HTMLInputElement>(tools + " input")!;
    input.value = name;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    return input;
  }
  async function enterName(name: string) {
    await search(name);
    expect(rows()).toHaveLength(1);
    rows()[0].click();
    await settle();
  }
  async function reopen() {
    await unmount(app);
    app = mount(App, { target: document.body });
    flushSync();
    await settle();
    canvas.setActiveObject(canvas.item(0));
    await settle();
  }
  afterEach(() => vi.unstubAllGlobals());

  it("protects a redone font source change while its original record is temporarily removed", async () => {
    const { readFileSync } = await import("node:fs");
    const { gzipSync } = await import("node:zlib");
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    const bytes = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
    const original = { family: "''", mimeType: "font/woff2" as const, gzippedDataB64: gzipSync(bytes).toString("base64") };
    const picked = { ...original, family: '""' };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    Object.assign(document.fonts, { add() {}, delete() {} });
    try {
      await userFonts.add(picked);
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, fonts: [original], canvas: {
        ...target.canvas, objects: [{ type: "Textbox", text: "Stock", fontFamily: picked.family, width: 160 }],
      } })]);
      await openTarget("library");
      await click(discard);
      await vi.waitFor(() => expect(chip()).toContain(target.title));
      canvas.setActiveObject(canvas.item(0));
      await settle();
      // A source change now requires leaving the current row and returning (two edits).
      await selectFamily("Arial");
      await selectFamily(picked.family);
      expect(hasUnsavedChanges()).toBe(true);
      await userFonts.remove(original);
      await click(undo);
      await click(undo);
      expect(hasUnsavedChanges()).toBe(false);
      await click(redo);
      await click(redo);
      expect(hasUnsavedChanges()).toBe(true);
      await userFonts.add(original);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
      expect(types()).toEqual(["textbox"]);
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  async function aliasFonts() {
    const { readFileSync } = await import("node:fs");
    const { gzipSync } = await import("node:zlib");
    const bytes = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
    const picked = { family: '"Audit, Factory"', mimeType: "font/woff2" as const, gzippedDataB64: gzipSync(bytes).toString("base64") };
    const fallback = { ...picked, family: "'Audit, Factory'" };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    Object.assign(document.fonts, { add() {}, delete() {} });
    // The local row keeps the same CSS declaration selectable after removing the imported file.
    vi.stubGlobal("queryLocalFonts", async () => [{ family: "Audit, Factory" }]);
    return { picked, fallback };
  }

  async function selectFamily(family: string) {
    await expand();
    const row = rows().find(option => option.value === family);
    expect(row, family).toBeDefined();
    row!.click();
    await settle();
  }

  async function openPinnedFontWithAliases(differentCase = false) {
    const { userFonts } = await import("./stores");
    const { picked, fallback } = await aliasFonts();
    const sources = [picked.family, differentCase ? picked.family.toUpperCase() : picked.family];
    await userFonts.add(picked);
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: {
      ...target.canvas, objects: [{ type: "Textbox", text: "Stock", fontFamily: picked.family, labelDeskFontSources: sources, width: 160 }],
    } })]);
    await openTarget("library");
    await click(discard);
    canvas.setActiveObject(canvas.item(0));
    await userFonts.remove(picked);
    await userFonts.add(fallback);
    await userFonts.add(picked);
    await settle();
    return { picked, fallback };
  }

  it.each([false, true])("protects a second release after returning to the saved font binding (different ID case: %s)", async differentCase => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    const exported = () => FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts;
    try {
      const { picked, fallback } = await openPinnedFontWithAliases(differentCase);
      for (let release = 1; release <= 2; release++) {
        expect(exported()).toEqual([picked]);
        expect(hasUnsavedChanges()).toBe(false);
        await selectFamily("Arial");
        await userFonts.remove(picked);
        await syncUserFonts(get(userFonts));
        await settle();
        await expand();
        await click(".font-tools .read");
        await selectFamily(picked.family);
        expect(exported()).toEqual([fallback]);
        expect(hasUnsavedChanges()).toBe(true);
        if (release === 1) {
          await userFonts.add(picked);
          await syncUserFonts(get(userFonts));
          await settle();
          await selectFamily("Arial");
          await selectFamily(picked.family);
        }
      }
      await userFonts.remove(fallback);
      await settle();
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  async function saveToLibrary(embed = false) {
    await saveAndViewLibrary(undefined, embed);
    await click(".dialog .x");
  }

  it.each([
    ["none", "B"], ["Arial", "B"], ["released font", "B"], ["released font", "A"],
  ])("protects Undo to the released binding (intermediate save: %s, font available at final save: %s)", async (intermediate, available) => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    const exported = () => FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts;
    try {
      const { picked, fallback } = await openPinnedFontWithAliases();
      await selectFamily("Arial");
      await userFonts.remove(picked);
      await syncUserFonts(get(userFonts));
      await settle();
      await expand();
      await click(".font-tools .read");
      await selectFamily(picked.family);
      expect(exported()).toEqual([fallback]);

      if (intermediate === "released font") {
        await saveToLibrary();
        await userFonts.remove(fallback);
        await syncUserFonts(get(userFonts));
        await settle();
        await selectFamily("Arial");
      } else {
        await selectFamily("Arial");
        if (intermediate === "Arial") await saveToLibrary();
        await userFonts.remove(fallback);
      }
      await userFonts.add(picked);
      await syncUserFonts(get(userFonts));
      await settle();
      await selectFamily(picked.family);
      expect(exported()).toEqual([picked]);
      if (available === "A") {
        await userFonts.remove(picked);
        await userFonts.add(fallback);
        await syncUserFonts(get(userFonts));
        await settle();
        expect(exported()).toEqual([fallback]);
        expect(canvas.item(0).get("labelDeskFontSources")).toEqual([picked.family, picked.family]);
      }
      await saveToLibrary();
      await userFonts.remove(available === "A" ? fallback : picked);
      await click(undo);
      await click(undo);
      expect(canvas.item(0).get("labelDeskFontSources")).toBeUndefined();
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it.each(["unsaved release", "font installed after release", "saved release", "resaved return", "save A then return"])("protects the released font while both records are missing (%s)", async stage => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    try {
      const { picked, fallback } = await openPinnedFontWithAliases();
      await userFonts.remove(fallback);
      if (stage !== "saved release") await saveToLibrary();
      await userFonts.remove(picked);
      await syncUserFonts([]);
      await settle();
      const late = stage === "font installed after release";
      await selectFamily("Arial");
      if (late) {
        await expand();
        await click(".font-tools .read");
        await selectFamily(picked.family);
      }
      await userFonts.add(fallback);
      await syncUserFonts(get(userFonts));
      await settle();
      if (!late) {
        await expand();
        await click(".font-tools .read");
        await selectFamily(picked.family);
      }
      expect(canvas.item(0).get("labelDeskFontSources")).toBeUndefined();
      expect(FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts).toEqual([fallback]);
      if (stage === "saved release") {
        await saveToLibrary();
        await click(undo);
        await click(undo);
        expect(canvas.item(0).get("labelDeskFontSources")).toEqual([picked.family, picked.family]);
        await saveToLibrary();
      }
      if (stage === "save A then return") await saveToLibrary();
      await userFonts.remove(fallback);
      await settle();
      if (stage === "resaved return" || stage === "save A then return") {
        await userFonts.add(picked);
        await syncUserFonts(get(userFonts));
        await settle();
        await selectFamily("Arial");
        await selectFamily(picked.family);
        expect(canvas.item(0).get("labelDeskFontSources")).toEqual([picked.family, picked.family]);
        expect(hasUnsavedChanges()).toBe(stage === "save A then return");
        await saveToLibrary();
        await userFonts.remove(picked);
        await click(undo);
        await click(undo);
      }
      if (stage === "saved release") {
        await click(redo);
        await click(redo);
      }
      expect(canvas.item(0).get("labelDeskFontSources")).toBeUndefined();
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  async function openImplicitFontWithAliases() {
    const { userFonts } = await import("./stores");
    const { picked, fallback } = await aliasFonts();
    await userFonts.add(picked);
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: {
      ...target.canvas, objects: [{ type: "Textbox", text: "Stock", fontFamily: picked.family, width: 160 }],
    } })]);
    await openTarget("library");
    await click(discard);
    canvas.setActiveObject(canvas.item(0));
    await userFonts.remove(picked);
    await userFonts.add(fallback);
    await userFonts.add(picked);
    await settle();
    return { picked, fallback };
  }

  it.each([true, false])("compares the oldest implicit Undo with the actual library file (embedded: %s)", async embed => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    try {
      const { picked, fallback } = await openImplicitFontWithAliases();
      await click('[data-tool="circle"]');
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      await settle();
      expect(types()).toEqual(["textbox"]);
      await userFonts.remove(fallback);
      await userFonts.add(fallback);
      await syncUserFonts(get(userFonts));
      await settle();
      const originalId = LocalStoragePersistence.loadLabels()[0].id;
      await saveToLibrary(embed);
      const saved = LocalStoragePersistence.loadLabels().find(label => label.id !== originalId)!;
      expect(Reflect.get(saved.canvas.objects[0], "labelDeskFontSources")).toEqual(embed ? [picked.family, picked.family] : undefined);
      await userFonts.remove(picked);
      await userFonts.remove(fallback);
      await settle();
      await click(undo);
      expect(types()).toEqual(["textbox", "circle"]);
      await click(undo);
      expect(button(undo).disabled).toBe(true);
      expect(types()).toEqual(["textbox"]);
      const restored = FileUtils.makeExportedLabel(canvas, target.label, false);
      expect(restored.canvas.objects[0]).not.toHaveProperty("labelDeskFontSources");
      await click(newLabel);
      expect(Boolean(document.querySelector(discard))).toBe(embed);
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it("accepts the added source on save and redo but protects Undo to the earlier partial list", async () => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    try {
      const { picked, fallback } = await aliasFonts();
      const caption = { ...picked, family: '"Caption"' };
      const other = { ...picked, family: "'Caption'" };
      for (const f of [fallback, caption, other]) await userFonts.add(f);
      const family = picked.family + ', "Caption"';
      const partial = [family, picked.family];
      const full = [...partial, caption.family];
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: {
        ...target.canvas, objects: [{ type: "Textbox", text: "AB", fontFamily: family, labelDeskFontSources: partial,
          styles: [{ start: 0, end: 1, style: { fontFamily: family, labelDeskFontSources: partial } }] }],
      } })]);
      await openTarget("library");
      await click(discard);
      const checkSources = (sources: string[]) => {
        expect(FileUtils.makeExportedLabel(canvas, target.label, false).canvas.objects[0]).toMatchObject({
          labelDeskFontSources: sources, styles: [{ style: { labelDeskFontSources: sources } }],
        });
      };
      await click('[data-tool="circle"]');
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      await settle();
      await click('[data-tool="circle"]');
      await click(undo);
      await saveToLibrary(true);
      checkSources(full);
      expect(hasUnsavedChanges()).toBe(false);
      await click(redo);
      expect(types()).toEqual(["textbox", "circle"]);
      checkSources(full);
      await click(undo);
      for (const f of [fallback, caption, other]) await userFonts.remove(f);
      await settle();
      await saveToLibrary();
      await click(undo);
      await click(undo);
      checkSources(partial);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it("keeps saved and historical font sources on their own character ranges", async () => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    try {
      const { picked, fallback } = await aliasFonts();
      await userFonts.add(picked);
      await userFonts.add(fallback);
      const text = "A🙂\r\nBCDE";
      const implicit = { fontFamily: picked.family };
      const otherSource = { ...implicit, labelDeskFontSources: [picked.family, fallback.family] };
      const ranges = [
        { start: 1, end: 3, style: implicit },
        { start: 3, end: 4, style: otherSource },
        { start: 4, end: 5, style: { fontFamily: "Arial", fill: "navy" } },
      ];
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: {
        ...target.canvas, objects: [{ type: "Textbox", text, fontFamily: "Arial", styles: ranges, width: 160 }],
      } })]);
      await openTarget("library");
      await click(discard);
      const plain = () => FileUtils.makeExportedLabel(canvas, target.label, false).canvas.objects[0];
      expect(plain()).toMatchObject({ text, styles: ranges });
      await click('[data-tool="circle"]');
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      await settle();
      await click('[data-tool="circle"]');
      await click(undo);
      const originalId = LocalStoragePersistence.loadLabels()[0].id;
      await saveToLibrary(true);
      const saved = LocalStoragePersistence.loadLabels().find(entry => entry.id !== originalId)!;
      const pinned = [{ ...ranges[0], style: { ...implicit, labelDeskFontSources: [picked.family, picked.family] } }, ...ranges.slice(1)];
      expect(saved.canvas.objects[0]).toMatchObject({ text, styles: pinned });
      expect(plain()).toMatchObject({ text, styles: pinned });
      await userFonts.remove(picked);
      await userFonts.remove(fallback);
      await settle();
      expect(hasUnsavedChanges()).toBe(false);
      await click(redo);
      expect(types()).toEqual(["textbox", "circle"]);
      expect(plain()).toMatchObject({ styles: pinned });
      await click(undo);
      expect(hasUnsavedChanges()).toBe(false);
      await click(undo);
      await click(undo);
      expect(button(undo).disabled).toBe(true);
      expect(plain()).toMatchObject({ text, styles: ranges });
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  async function tryArialAndRelease(picked: Awaited<ReturnType<typeof aliasFonts>>["picked"]) {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    await selectFamily("Arial");
    await userFonts.remove(picked);
    await syncUserFonts(get(userFonts));
    await settle();
    await expand();
    await click(".font-tools .read");
    await selectFamily(picked.family);
    expect(canvas.item(0).get("fontFamily")).toBe(picked.family);
    expect(canvas.item(0).get("labelDeskFontSources")).toBeUndefined();
    expect(hasUnsavedChanges()).toBe(false);
  }

  it.each(["implicit", "unsaved release", "saved A"])("checks the file source after a font trial (%s)", async stage => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    try {
      const { picked, fallback } = await openImplicitFontWithAliases();
      if (stage === "saved A") {
        await userFonts.remove(picked);
        await syncUserFonts(get(userFonts));
        await settle();
        await saveToLibrary();
        await userFonts.remove(fallback);
        await userFonts.add(picked);
        await syncUserFonts(get(userFonts));
        await settle();
        await selectFamily("Arial");
        await selectFamily(picked.family);
        expect(canvas.item(0).get("labelDeskFontSources")).toEqual([picked.family, picked.family]);
        expect(hasUnsavedChanges()).toBe(true);
        return;
      }
      if (stage !== "implicit") {
        await selectFamily("Arial");
        await selectFamily(picked.family);
        expect(hasUnsavedChanges()).toBe(true);
      }
      await tryArialAndRelease(picked);
      await userFonts.remove(fallback);
      await userFonts.add(picked);
      await userFonts.add(fallback);
      if (stage === "unsaved release") {
        await syncUserFonts(get(userFonts));
        await settle();
        await selectFamily("Arial");
        await selectFamily(picked.family);
        expect(canvas.item(0).get("labelDeskFontSources")).toEqual([picked.family, picked.family]);
        expect(hasUnsavedChanges()).toBe(true);
        await click(newLabel);
        expect(document.querySelector(discard)).toBeTruthy();
        return;
      }
      await selectFamily("Arial");
      await selectFamily(picked.family);
      expect(FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts).toEqual([picked]);
      expect(hasUnsavedChanges()).toBe(false);
      await click(undo);
      expect(hasUnsavedChanges()).toBe(true);
      await click(redo);
      expect(hasUnsavedChanges()).toBe(false);
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it.each([false, true])("protects a reinstalled font choice through removal and Undo (save fallback: %s)", async saveFallback => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    const { picked, fallback } = await aliasFonts();
    const saveWithFont = async () => {
      await saveAndViewLibrary(undefined, true);
      await click(".dialog .x");
    };
    const exported = () => FileUtils.makeExportedLabel(canvas, target.label, false, true);
    try {
      await userFonts.add(picked);
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: {
        ...target.canvas, objects: [{ type: "Textbox", text: "Stock", fontFamily: picked.family, width: 160 }],
      } })]);
      await openTarget("library");
      await click(discard);
      await userFonts.remove(picked);
      await userFonts.add(fallback);
      if (saveFallback) {
        await saveWithFont();
        expect(LocalStoragePersistence.loadLabels().some(label => label.fonts?.[0]?.family === fallback.family)).toBe(true);
      }
      await userFonts.add(picked);
      expect(exported().fonts).toEqual([fallback]);
      canvas.setActiveObject(canvas.item(0));
      await settle();
      await selectFamily("Arial");
      await selectFamily(picked.family);
      expect(exported().fonts).toEqual([picked]);
      expect(hasUnsavedChanges()).toBe(true);
      // With only B installed, trying another family and returning to B must
      // preserve the same edit as the first selection, including after Redo.
      await userFonts.remove(fallback);
      await selectFamily("Arial");
      await selectFamily(picked.family);
      expect(exported().fonts).toEqual([picked]);
      expect(hasUnsavedChanges()).toBe(true);
      await click(undo);
      await click(redo);
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      await pressEditorButton("Keep editing");
      // Return to the first B history entry for the removal and save checks.
      await click(undo);
      await click(undo);
      await userFonts.add(fallback);
      await userFonts.remove(picked);
      await userFonts.remove(fallback);
      await settle();
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
      await pressEditorButton("Keep editing");
      await click(undo);
      await click(undo);
      expect(exported().fonts ?? []).toEqual([]);
      // The intermediate library save contains A; the unembedded draft contains neither font.
      expect(hasUnsavedChanges()).toBe(saveFallback);
      await click(redo);
      await click(redo);
      expect(hasUnsavedChanges()).toBe(true);
      await userFonts.add(fallback);
      await userFonts.add(picked);
      expect(exported().fonts).toEqual([picked]);
      await saveWithFont();
      expect(hasUnsavedChanges()).toBe(false);
      await click(undo);
      await click(undo);
      expect(exported().fonts).toEqual([fallback]);
      expect(hasUnsavedChanges()).toBe(true);
      await userFonts.remove(picked);
      await settle();
      const saved = LocalStoragePersistence.loadLabels().find(label => label.fonts?.[0]?.family === picked.family);
      expect(saved?.fonts).toEqual([picked]);
      expect(saved?.canvas.objects[0]).toMatchObject({ labelDeskFontSources: [picked.family, picked.family] });
      expect(exported().fonts).toEqual([fallback]);
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
      await pressEditorButton("Keep editing");
      expect(types()).toEqual(["textbox"]);
      await userFonts.add(picked);
      await click(redo);
      await click(redo);
      expect(exported().fonts).toEqual([picked]);
      expect(hasUnsavedChanges()).toBe(false);
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it.each([
    { both: false, embed: false, trial: true },
    { both: false, embed: true, trial: true },
    { both: true, embed: false, trial: true },
    { both: true, embed: true, trial: false },
  ])("compares a repeated choice to the actual saved file (both=$both embed=$embed trial=$trial)", async ({ both, embed, trial }) => {
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    try {
      const { picked, fallback } = await openImplicitFontWithAliases();
      await selectFamily("Arial");
      await selectFamily(picked.family);
      await tryArialAndRelease(picked);
      await userFonts.remove(fallback);
      await userFonts.add(picked);
      if (both) await userFonts.add(fallback);
      await syncUserFonts(get(userFonts));
      await settle();
      // The opened fixture is still stored; identify the save this action
      // appended instead of assuming it sorts after an equal-second key.
      const originalId = LocalStoragePersistence.loadLabels()[0].id;
      await saveToLibrary(embed);
      const saved = LocalStoragePersistence.loadLabels()
        .find(label => label.id !== originalId)!;
      const hint = [picked.family, picked.family];
      const alreadyPinned = both && embed;
      expect(saved.fonts ?? []).toEqual(embed ? [picked] : []);
      if (alreadyPinned) expect(saved.canvas.objects[0]).toHaveProperty("labelDeskFontSources", hint);
      else expect(saved.canvas.objects[0]).not.toHaveProperty("labelDeskFontSources");
      // Make a real forward history entry, then return to the saved object.
      await click('[data-tool="circle"]');
      await click(undo);
      canvas.setActiveObject(canvas.item(0));
      await settle();
      const draft = () => FileUtils.makeExportedLabel(canvas, target.label, false);
      const before = draft();
      await selectFamily(picked.family);
      // Each export gets a fresh timestamp; compare the document content.
      expect(draft()).toEqual({ ...before, timestamp: expect.any(Number) });
      expect(hasUnsavedChanges()).toBe(false);
      expect(button(redo).disabled).toBe(false);
      if (trial) await selectFamily("Arial");
      await selectFamily(picked.family);
      expect(draft().canvas.objects[0]).toHaveProperty("labelDeskFontSources", hint);
      expect(FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts).toEqual([picked]);
      expect(button(redo).disabled).toBe(!alreadyPinned);
      if (alreadyPinned) {
        expect(hasUnsavedChanges()).toBe(false);
        await click(redo);
        expect(types()).toEqual(["textbox", "circle"]);
        expect(draft().canvas.objects[0]).toHaveProperty("labelDeskFontSources", hint);
        await click(undo);
        canvas.setActiveObject(canvas.item(0));
        await userFonts.remove(picked);
        await syncUserFonts(get(userFonts));
        await settle();
        await selectFamily("Arial");
        await expand();
        await click(".font-tools .read");
        await selectFamily(picked.family);
        expect(Reflect.get(draft().canvas.objects[0], "labelDeskFontSources")).toBeUndefined();
      } else if (trial) {
        await click(undo);
        expect(canvas.item(0).get("fontFamily")).toBe("Arial");
        expect(hasUnsavedChanges()).toBe(true);
        await click(redo);
        expect(draft().canvas.objects[0]).toHaveProperty("labelDeskFontSources", hint);
      }
      expect(hasUnsavedChanges()).toBe(true);
      await click(newLabel);
      expect(document.querySelector(discard)).toBeTruthy();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it("keeps an existing redo and the saved state when reapplying the document's unique font", async () => {
    const { readFileSync } = await import("node:fs");
    const { gzipSync } = await import("node:zlib");
    const { userFonts } = await import("./stores");
    const family = "Review Factory";
    const bytes = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
    localStorage.setItem("user_fonts", JSON.stringify([{ family, mimeType: "font/woff2", gzippedDataB64: gzipSync(bytes).toString("base64") }]));
    userFonts.refresh();
    try {
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: {
        ...target.canvas, objects: [{ type: "Textbox", text: "Stock", fontFamily: family, width: 160 }],
      } })]);
      await openTarget("library");
      await click(discard);
      await click('[data-tool="circle"]');
      await click(undo);
      canvas.setActiveObject(canvas.item(0));
      await settle();
      await expand();
      await enterName(family);
      expect(hasUnsavedChanges()).toBe(false);
      expect(button(undo).disabled).toBe(true);
      await click(redo);
      expect(types()).toEqual(["textbox", "circle"]);
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
    }
  });

  it.each([
    ["Review\\Press", '"Review\\\\Press"'],
    ["Review\\,Press", '"Review\\\\,Press"'],
  ] as const)("renders the literal family %s and clears its warning on confirmation", async (name, declaration) => {
    const pending = gate();
    vi.stubGlobal("queryLocalFonts", vi.fn(async () => {
      await pending.pending;
      return [{ family: name }];
    }));
    const load = vi.spyOn(document.fonts, "load");
    localStorage.setItem("font_cache", JSON.stringify([name]));
    await reopen();
    await settle();
    await expand();
    await enterName(name);
    expect(load).toHaveBeenCalledWith("16px " + declaration, expect.any(String));
    expect((canvas.item(0) as IText).fontFamily).toBe(declaration);
    expect(warn()).toContain(fontsMissingText(1));
    await expand();
    await click(tools + " .read");
    expect(warn()).toContain(fontsMissingText(1));
    pending.release();
    await vi.waitFor(() => expect(warn()).toBeUndefined());
    expect(picker().value).toBe(declaration);
    await click(undo);
    expect((canvas.item(0) as IText).fontFamily).not.toBe(declaration);
    await click(redo);
    expect((canvas.item(0) as IText).fontFamily).toBe(declaration);
    expect(warn()).toBeUndefined();
  });

  it.each(["add", "empty", "denied", "failed"])("updates a filtered list without applying a pending lookup (%s)", async result => {
    const pending = gate();
    vi.stubGlobal("queryLocalFonts", async () => {
      await pending.pending;
      if (result === "denied") throw new DOMException("denied", "NotAllowedError");
      if (result === "failed") throw new Error("unavailable");
      return result === "add" ? [{ family: "serif" }] : [];
    });
    localStorage.setItem("locale", "en");
    await reopen();
    const original = picker().value;
    await expand();
    await click(".font-tools .read");
    const input = await search("serif");
    expect(values()).toEqual([]);
    pending.release();
    const status = { add: "updated", empty: "No local", denied: "denied", failed: "Could not" }[result];
    await vi.waitFor(() => expect(document.querySelector(".font-tools [role=status]")?.textContent).toContain(status));
    expect(document.activeElement).toBe(input);
    expect(picker().value).toBe(original);
    expect(values()).toEqual(result === "add" ? ['"serif"'] : []);
    if (result === "add") {
      const load = vi.spyOn(document.fonts, "load");
      await enterName("serif");
      expect(picker().value).toBe('"serif"');
      expect(load).toHaveBeenCalledWith('16px "serif"', expect.any(String));
      expect(warn()).toBeUndefined();
    }
  });

  it.each([
    ["serif", '"serif"', false],
    ["serif", '"SERIF"', true],
    ["Review\\,Press", '"Review\\\\,Press"', false],
    ["Review\\,Press", '"REVIEW\\\\,PRESS"', false],
  ] as const)("submits local name %s using the existing menu declaration %s (removed: %s)", async (name, stored, removed) => {
    const { readFileSync } = await import("node:fs");
    const { gzipSync } = await import("node:zlib");
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    const bytes = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
    const font = { family: stored, mimeType: "font/woff2" as const, gzippedDataB64: gzipSync(bytes).toString("base64") };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    Object.assign(document.fonts, { add() {}, delete() {} });
    try {
      localStorage.setItem("user_fonts", JSON.stringify([font]));
      if (removed) localStorage.setItem("font_cache", JSON.stringify([name]));
      const pending = gate();
      vi.stubGlobal("queryLocalFonts", async () => {
        await pending.pending;
        return removed ? [] : [{ family: name }];
      });
      await reopen();
      await syncUserFonts([font]);
      await expand();
      await click(tools + " .read");
      const input = await search(removed ? stored : name);
      pending.release();
      await vi.waitFor(() => expect(document.querySelector(tools + ' [role="status"]')?.textContent).toContain(removed ? "未读到" : "已更新"));
      const load = vi.spyOn(document.fonts, "load");
      expect(values().filter(value => value.toLowerCase() === stored.toLowerCase())).toEqual([stored]);
      expect(document.activeElement).toBe(input);
      await selectFamily(stored);
      await settle();
      expect((canvas.item(0) as IText).fontFamily).toBe(stored);
      expect(picker().value).toBe(stored);
      expect(load).toHaveBeenCalledWith("16px " + stored, expect.any(String));
      expect(document.querySelector(".font-warning")).toBeNull();
      expect(FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts).toEqual([font]);
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
    }
  });

  it("reads on demand, applies a single family containing a comma, and rechecks cached names after reopening", async () => {
    const name = "Foundry, Inc.";
    const declaration = '"Foundry, Inc."';
    const read = vi.fn().mockResolvedValue([{ family: name }, { family: name }, { family: "Other" }]);
    vi.stubGlobal("queryLocalFonts", read);
    canvas.setActiveObject(canvas.item(0));
    await settle();
    await expand();
    expect(read).not.toHaveBeenCalled();
    await click(tools + " .read");
    expect(values().filter(value => value === declaration)).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    const original = picker().value;
    await selectFamily(declaration);
    expect((canvas.item(0) as IText).fontFamily).toBe(declaration);
    expect(warn()).toBeUndefined();
    expect(FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts).toBeUndefined();
    await click(undo);
    expect((canvas.item(0) as IText).fontFamily).toBe(original);
    await click(redo);
    expect((canvas.item(0) as IText).fontFamily).toBe(declaration);
    await saveAndViewLibrary();
    await click(".dialog .x");
    const key = Object.keys(localStorage).find(key => key.startsWith("saved_label_"))!;
    const saved = localStorage.getItem(key)!;
    expect(JSON.parse(saved).canvas.objects[0].fontFamily).toBe(declaration);
    await reopen();
    await openTarget("library");
    canvas.setActiveObject(canvas.item(0));
    await settle();
    expect(picker().value).toBe(declaration);
    await expand();
    expect(values()).toContain("Other");
    expect(warn()).toContain(fontsMissingText(1));
    await expand();
    expect(read).toHaveBeenCalledTimes(1);
    expect(document.querySelector(tools + ' [role="status"]')?.textContent).toContain("上次");
    await click(tools + " .read");
    expect(warn()).toBeUndefined();
    expect(localStorage.getItem(key)).toBe(saved);
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("only commits a matching row, resets search, and leaves composition and cancellation alone", async () => {
    localStorage.setItem("font_cache", JSON.stringify(["黑体 A", "黑体 B"]));
    await reopen();
    const original = picker().value;
    await expand();
    expect(document.querySelector(".font-tools form, .font-tools datalist")).toBeNull();
    const all = values();
    const input = await search('"Manual face", Arial');
    const press = async (key: string, isComposing = false) => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true }));
      await settle();
    };
    expect(values()).toEqual([]);
    await press("Enter");
    expect(picker().value).toBe(original);
    await search("黑");
    expect(values()).toEqual(["黑体 A", "黑体 B"]);
    expect(rows()[0].querySelector(".sample")?.textContent).toBe("Aa 123");
    await press("Enter", true);
    expect(picker().value).toBe(original);
    await press("ArrowDown");
    await press("Enter");
    expect(picker().value).toBe("黑体 B");
    expect(document.activeElement).toBe(picker());
    picker().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    await settle();
    expect(canvas.item(0).get("fontFamily")).toBe("黑体 B");
    await expand();
    expect(values()).toEqual(all);
    expect(document.querySelector<HTMLInputElement>(".font-tools input")!.value).toBe("");
    expect(rows().find(row => row.getAttribute("aria-selected") === "true")?.value).toBe("黑体 B");
    await search("Arial");
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(picker().value).toBe("黑体 B");
    expect(document.querySelector(tools)).toBeNull();
    await click(undo);
    expect(canvas.item(0).get("fontFamily")).toBe(original);
  });

  it("keeps lookup independent of selection and applies a local family to mixed text in one edit", async () => {
    const pending = gate();
    const read = vi.fn().mockImplementationOnce(async () => {
      await pending.pending;
      return [{ family: "Workshop" }];
    }).mockRejectedValueOnce(new DOMException("revoked", "NotAllowedError"));
    vi.stubGlobal("queryLocalFonts", read);
    vi.spyOn(LocalStoragePersistence, "saveCachedFonts").mockImplementation(() => { throw new Error("quota"); });
    const first = canvas.item(0) as TextboxExt;
    canvas.setActiveObject(first);
    await settle();
    await expand();
    await click(tools + " .read");
    await click('[data-tool="text"]');
    const second = canvas.getActiveObject() as TextboxExt;
    second.set("fontFamily", "Arial");
    canvas.fire("object:modified", { target: second });
    canvas.setActiveObject(new ActiveSelection([first, second], { canvas }));
    await settle();
    const previous = [first.fontFamily, second.fontFamily];
    await expand();
    pending.release();
    await vi.waitFor(() => expect(values()).toContain("Workshop"));
    expect(picker().value).toBe("");
    expect([first.fontFamily, second.fontFamily]).toEqual(previous);
    await expand();
    expect(document.querySelector(tools + ' [role="status"]')?.textContent).toContain("未能保存");
    await enterName("workshop");
    expect([first.fontFamily, second.fontFamily]).toEqual(["Workshop", "Workshop"]);
    expect(warn()).toBeUndefined();
    await expand();
    await click(tools + " .read");
    expect(warn()).toContain(fontsMissingText(1));
    expect(values()).toContain("Workshop");
    await click(undo);
    expect((canvas.item(0) as TextboxExt).fontFamily).toBe(previous[0]);
    expect((canvas.getObjects().at(-1) as TextboxExt).fontFamily).toBe(previous[1]);
  });

  it.each(["denied", "unsupported"])("keeps cached and built-in selection usable when %s", async mode => {
    const read = vi.fn().mockRejectedValue(new DOMException("not allowed", "NotAllowedError"));
    vi.stubGlobal("queryLocalFonts", mode === "denied" ? read : undefined);
    localStorage.setItem("locale", "en");
    localStorage.setItem("font_cache", JSON.stringify(["Cached face"]));
    await reopen();
    await expand();
    if (mode === "denied") {
      await click(tools + " .read");
      expect(read).toHaveBeenCalledTimes(1);
    }
    expect(document.querySelector(tools + ' [role="status"]')?.textContent).toMatch(/denied|cannot list/);
    expect(values()).toContain("Arial");
    const expected = "Cached face";
    expect(values()).toContain(expected);
    await enterName(expected);
    expect((canvas.item(0) as IText).fontFamily).toBe(expected);
    expect(warn()).toContain(fontsMissingText(1));
    expect(hasUnsavedChanges()).toBe(true);
    await click(undo);
    expect((canvas.item(0) as IText).fontFamily).not.toBe(expected);
    expect(document.querySelector(".menu-btn.warning")).toBeNull();
  });
});

it("tracks quoted and fallback font references in the toolbar, font list and text properties", async () => {
  const { readFileSync } = await import("node:fs");
  const { gzipSync } = await import("node:zlib");
  const { userFonts } = await import("./stores");
  const { syncUserFonts } = await import("./utils/font_utils");
  const bytes = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
  const declaration = '"Target font", Arial';
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects: [
    { type: "Textbox", text: "Stock", fontFamily: declaration, width: 160 },
  ] } })]);
  await openTarget("library");
  await click(discard);
  const box = canvas.getObjects()[0] as TextboxExt;
  canvas.setActiveObject(box);
  const launcher = fontsMenu();
  const field = () => document.querySelector<HTMLButtonElement>("#pp-ff")!;
  const font = { family: "Target font", mimeType: "font/woff2" as const, gzippedDataB64: gzipSync(bytes).toString("base64") };
  let rejectLoad = true;
  vi.stubGlobal("FontFace", class {
    constructor(public family: string) {}
    async load() {
      if (rejectLoad) throw new Error("simulated decode failure");
      return this;
    }
  });
  Object.assign(document.fonts, { add() {}, delete() {} });
  try {
    await settle();
    expect(launcher.classList.contains("warning")).toBe(true);
    expect(launcher.querySelector(".font-count")?.textContent).toBe("1");
    expect(launcher.getAttribute("title")).toBe(fontsMissingText(1));
    const entry = fontsMenu();
    expect(entry.getAttribute("aria-label")).toBe(activeTopbar().fontsManagerMissing(1));
    expect(entry.querySelector('svg[data-hugeicon="font"]')).toBeTruthy();
    entry.click();
    await settle();
    expect(document.querySelector(".dialog .warning")?.textContent).toContain(declaration);

    localStorage.setItem("user_fonts", JSON.stringify([font]));
    userFonts.refresh();
    await vi.waitFor(() => expect(document.querySelector(".dialog .error")?.textContent)
      .toContain(fontsDialogText.zh_cn.activationFailed(["Target font"])));
    expect(launcher.classList.contains("warning")).toBe(true);
    expect(launcher.querySelector(".font-count")?.textContent).toBe("1");
    expect(launcher.getAttribute("title")).toBe(fontsMissingText(1));

    rejectLoad = false;
    await syncUserFonts([font]);
    await settle();
    expect(launcher.classList.contains("warning")).toBe(false);
    expect(launcher.querySelector(".font-count")).toBeNull();
    expect(launcher.getAttribute("title")).toBeNull();
    expect(document.querySelector(".dialog .warning")).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".font-row")?.textContent).toContain(fontsDialogText.zh_cn.used);
    expect(field().value).toBe(declaration);
    expect(document.querySelector(".font-warning")).toBeNull();
    expect(FileUtils.makeExportedLabel(canvas, target.label, false, true).fonts).toEqual([font]);
    await click(".font-row .remove");
    await vi.waitFor(() => expect(launcher.classList.contains("warning")).toBe(true));
    expect(launcher.querySelector(".font-count")?.textContent).toBe("1");
    expect(document.querySelector(".dialog .warning")?.textContent).toContain(declaration);
    expect(box.fontFamily).toBe(declaration);
  } finally {
    localStorage.removeItem("user_fonts");
    userFonts.refresh();
    await syncUserFonts([]);
    vi.unstubAllGlobals();
  }
});

it("remeasures an inline fallback family after activation without resizing a separate graphics group", async () => {
  const { readFileSync } = await import("node:fs");
  const { gzipSync } = await import("node:zlib");
  const { userFonts } = await import("./stores");
  const { syncUserFonts } = await import("./utils/font_utils");
  const resource = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
  const fontFamily = '"Unavailable", "Inline face"';
  const style = { fontFamily, fontStyle: "normal", fontWeight: "normal" };
  // Fabric has already measured this character with the fallback face.
  cache.getFontCache(style).set("X", 400);
  const text = new IText("X", { fontSize: 40, styles: { 0: { 0: { fontFamily } } } });
  const shapes = new Group([new Rect({ width: 20, height: 15 })]);
  shapes.set({ width: 130 });
  canvas.add(text, shapes);
  const fallbackWidth = text.getLineWidth(0);
  vi.stubGlobal("FontFace", class {
    constructor(public family: string, public bytes: ArrayBuffer) {}
    async load() {
      expect(Buffer.from(this.bytes)).toEqual(resource);
      return this;
    }
  });
  Object.assign(document.fonts, { add() {}, delete() {} });
  try {
    localStorage.setItem("user_fonts", JSON.stringify([{
      family: "Inline face", mimeType: "font/woff2", gzippedDataB64: gzipSync(resource).toString("base64"),
    }]));
    window.dispatchEvent(new StorageEvent("storage", { key: "user_fonts", storageArea: localStorage }));
    await vi.waitFor(() => expect(text.getLineWidth(0)).toBeLessThan(fallbackWidth));
    expect(shapes.width).toBe(130);
  } finally {
    localStorage.removeItem("user_fonts");
    userFonts.refresh();
    await syncUserFonts([]);
    vi.unstubAllGlobals();
  }
});

it("updates EAN13 margins and the active selection only when digit metrics change", () => {
  const barcode = new Barcode({ text: "5901234123457", fontFamily: '"EAN Accessible", Arial', height: 60 });
  const neighbor = new Rect({ width: 10, height: 10 });
  canvas.add(barcode, neighbor);
  const selection = new ActiveSelection([barcode, neighbor], { canvas });
  canvas.setActiveObject(selection);
  const initialBounds = selection.getBoundingRect();
  const neighborBounds = neighbor.getBoundingRect();
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  let digitWidth = 24;
  vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: digitWidth * text.length }));
  const related = new Set(["ean accessible"]);

  CanvasUtils.refreshChangedFonts(canvas, new Set(["other"]));
  expect(barcode.width).toBe(111);
  CanvasUtils.refreshChangedFonts(canvas, related);
  expect(barcode.width).toBe(143);
  expect(selection.width).toBeGreaterThan(initialBounds.width);
  expect(neighbor.getBoundingRect()).toEqual(neighborBounds);

  digitWidth = 8;
  CanvasUtils.refreshChangedFonts(canvas, related);
  expect(barcode.width).toBe(111);
  expect(selection.getBoundingRect()).toEqual(initialBounds);
});

it("preserves edits and current EAN13 layout across Undo and Redo after a font change", async () => {
  const group = (objects: unknown[], left: number) => ({
    type: "Group", objects, left, top: 21, width: 112, height: 61, angle: 17, scaleX: 1.13,
    originX: "left", originY: "top",
  });
  const label = ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects: [
    group([group([
      { type: "Barcode", text: "5901234123457", fontFamily: "EAN", height: 60, left: 13.27, angle: 13 },
      { type: "Rect", width: 20, height: 10, left: -30 },
    ], 5)], 140),
    { type: "Group", width: 130, height: 40, objects: [{ type: "Rect", width: 20, height: 10 }] },
  ] } });
  expect(LocalStoragePersistence.saveLabels([label])).toEqual({ zodErrors: [], otherErrors: [] });
  await openTarget("library");
  await click(discard);
  await click('[data-tool="rect"]'); // genuine edit predates activation
  const measure = canvas.getContext().measureText.bind(canvas.getContext());
  vi.spyOn(canvas.getContext(), "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }));
  CanvasUtils.refreshChangedFonts(canvas, new Set(["ean"]));
  const geometry = () => {
    const outer = canvas.item(0) as Group;
    const inner = outer.item(0) as Group;
    return [inner.item(0).width, inner.width, outer.width, canvas.item(1).width];
  };
  const expected = geometry();
  expect(expected[0]).toBe(143);
  expect(expected[3]).toBe(130);
  expect(hasUnsavedChanges()).toBe(true);
  await click(undo);
  expect(types()).toEqual(["group", "group"]);
  expect(geometry()).toEqual(expected);
  expect(hasUnsavedChanges()).toBe(false);
  await click(redo);
  expect(types()).toEqual(["group", "group", "rect"]);
  expect(geometry()).toEqual(expected);
  expect(hasUnsavedChanges()).toBe(true);
  await click(newLabel);
  expect(document.querySelector(".replace-dialog")).toBeTruthy();
});

it("rejects invalid file rasters before replacing the current edit or touching its history", async () => {
  const original = { crop: canvas.getLabelCrop(), objects: canvas.getObjects(), title: chip() };
  const oldBytes = JSON.stringify({ ...target, label: { ...target.label, size: { width: 0.5, height: 96 } } });
  localStorage.setItem("saved_label_old_raster", oldBytes);
  const resize = vi.spyOn(canvas, "setLabelSize");
  const library = libraryMenu();
  library.click();
  await settle();
  expect(document.querySelector(".dialog .notice")?.textContent)
    .toBe(libraryText.zh_cn.warning({ code: "unsupported-raster-size", count: 1 }));
  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(document.querySelector(".dialog .notice")?.textContent)
    .toBe(libraryText.en.warning({ code: "unsupported-raster-size", count: 1 }));
  localStorage.setItem("locale", "zh_cn");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
  await settle();
  expect(localStorage.getItem("saved_label_old_raster")).toBe(oldBytes);
  for (const size of [{ width: 0.5, height: 96 }, { width: 10_000, height: 10_000 }]) {
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
      ...target, label: { ...target.label, size },
    }));
    [...document.querySelectorAll("button")].find(el => el.textContent.trim() === activeLibrary().importLabel)!.click();
    await settle();
    expect(document.querySelector(".dialog .error")?.textContent).toMatch(/pixel/i);
    expect(document.querySelector(discard)).toBeNull();
    expect(resize).not.toHaveBeenCalled();
    expect(canvas.getLabelCrop()).toEqual(original.crop);
    expect(canvas.getObjects()).toEqual(original.objects);
    expect(chip()).toBe(original.title);
  }
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  await click(undo);
  expect(types()).toEqual(original.objects.slice(0, -1).map(object => object.type));
});

it("keeps the logical crop and editor margins when zoom or padding would exceed the buffer budget", () => {
  // The suite's drawing context is a stand-in; only DOM dimensions are exercised.
  const { left, top } = canvas.getLabelCrop();
  for (const size of [{ width: 5000, height: 10000 }, { width: 10000.75, height: 5000.5 }, { width: 16384, height: 1 }]) {
    canvas.setLabelSize(size.width, size.height);
    canvas.virtualZoom(4);
    expect(canvas.getLabelCrop()).toEqual({ left, top, ...size });
    for (const el of [canvas.lowerCanvasEl, canvas.upperCanvasEl]) {
      expect(Math.max(el.width, el.height)).toBeLessThanOrEqual(16384);
      expect(el.width * el.height).toBeLessThanOrEqual(50_000_000);
    }
  }
});

const footerDpi = () => document.querySelector("footer .doc-dpi")!.textContent.trim();
const connectionDescription = () => document.querySelector("#connection-state")!.textContent.trim();

it("leaves footer arrows to the browser and preserves a selected object's redo branch", async () => {
  await click(undo);
  selectObject(object => object.type === "rect");
  await settle();
  const selected = canvas.getActiveObject();
  expect(selected).toBeInstanceOf(Rect);
  const before = CanvasUtils.serializeCanvas(canvas);
  const title = chip();
  const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  for (const control of document.querySelectorAll<HTMLButtonElement>("footer button")) {
    control.focus();
    for (const arrow of arrows) {
      const event = new KeyboardEvent("keydown", { key: arrow, bubbles: true, cancelable: true });
      expect(control.dispatchEvent(event)).toBe(true);
      control.dispatchEvent(new KeyboardEvent("keyup", { key: arrow, bubbles: true }));
    }
  }
  await settle();
  expect(canvas.getActiveObject()).toBe(selected);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(chip()).toBe(title);
  await click(redo);
  expect(types().at(-1)).toBe("circle");
});

it("shows document DPI in the footer through custom edits, undo and file replacement", async () => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  const crop = canvas.getLabelCrop();
  const objects = CanvasUtils.serializeCanvas(canvas);
  expect(footerDpi()).toBe("自动 · 未连接");
  await pressEditorButton("300 DPI");
  expect(footerDpi()).toBe("300 DPI");
  const input = document.querySelector<HTMLInputElement>("#pp-dpmm")!;
  input.value = "10";
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(footerDpi()).toBe("10 DPMM");
  expect(canvas.getLabelCrop()).toEqual(crop);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(objects);
  await click(undo);
  expect(footerDpi()).toBe("300 DPI");
  await openTarget("json");
  await click(discard);
  expect(footerDpi()).toBe("自动 · 未连接");
  expect(chip()).toContain("TargetABC");
});

it("returns keyboard focus to the toolbar Print button after dismissing its preview", async () => {
  const opener = button(".topbar .btn-print");
  const selected = canvas.getActiveObject();
  const documentBefore = CanvasUtils.serializeCanvas(canvas);
  const titleBefore = chip();
  await click(".topbar .btn-print");
  const cancel = button('[role="dialog"] .foot-btns .ghost');
  cancel.focus();
  cancel.click();
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement === opener).toBe(true);
  expect(canvas.getActiveObject()).toBe(selected);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);
  expect(chip()).toBe(titleBefore);
});

it("follows the printer connection in the header without changing the document or device DPI", async () => {
  const opening = gate();
  const closing = gate();
  const port = new EventTarget();
  const picker = vi.fn().mockRejectedValueOnce(new Error("Picker cancelled")).mockResolvedValue(port);
  Object.defineProperty(navigator, "serial", { configurable: true, value: { requestPort: picker } });
  vi.spyOn(NiimbotSerialClient.prototype, "connect").mockImplementation(async () => {
    await opening.pending;
    return { result: ConnectResult.Connected, deviceName: "Test D110" };
  });
  vi.spyOn(NiimbotSerialClient.prototype, "isConnected").mockReturnValue(true);
  vi.spyOn(NiimbotSerialClient.prototype, "disconnect")
    .mockResolvedValue(undefined)
    .mockImplementationOnce(async () => {
      await closing.pending;
      throw new Error("Close failed");
    });
  const original = CanvasUtils.serializeCanvas(canvas);
  const selection = canvas.getActiveObject();
  const title = chip();
  try {
    detectTransports();
    await settle();
    await click(".chip");
    expect(connectionDescription()).toBe("打印机连接失败");
    expect(document.querySelector(".connection-error")?.textContent).toBe("打印机连接失败");
    await click(".chip");
    expect(connectionDescription()).toBe("正在连接打印机…");
    opening.release();
    // Only the transport reports a name here. No model or serial was read.
    await vi.waitFor(() => expect(button(".chip").textContent?.trim()).toBe("已连接打印机"));
    expect(get(printerName)).toBe("Test D110");
    expect(connectionDescription()).toBe("打印机已连接");
    expect(footerDpi()).toBe("自动 · 请手动选择");
    expect(document.querySelector(".connection-error")).toBeNull();
    const client = getClient();
    expect(client).toBeTruthy();
    expect(get(printerInfo)?.resolutionClass).toBeUndefined();

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(connectionDescription()).toBe("PRINTER CONNECTED");
    expect(button(".chip").textContent?.trim()).toBe("Connected printer");
    expect(getClient()).toBe(client);
    await click(".chip");
    expect(connectionDescription()).toBe("PRINTER CONNECTED");
    expect(getClient()).toBe(client);
    await click(".printer-menu button:last-of-type");
    expect(connectionDescription()).toBe("DISCONNECTING…");
    closing.release();
    await vi.waitFor(() => expect(connectionDescription()).toBe("PRINTER CONNECTION ERROR"));
    await click(".chip");
    expect(connectionDescription()).toBe("NO PRINTER");
    expect(picker).toHaveBeenCalledTimes(2);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(original);
    expect(canvas.getActiveObject()).toBe(selection);
    // The switch only changes the app-generated placeholder and unit.
    expect(chip()).toBe(title
      .replace("自动 · 未连接", "Auto · Not connected").replace(topbarText.zh_cn.untitled, topbarText.en.untitled)
      .replace(topbarText.zh_cn.millimetres, topbarText.en.millimetres));
    expect(get(printState)).toBe("idle");
  } finally {
    opening.release();
    closing.release();
    await settle();
    await disconnect();
    Reflect.deleteProperty(navigator, "serial");
    detectTransports();
  }
});

it("keeps both paper inputs mounted while a changed dimension commits during focus transfer", async () => {
  await openEmptyLabel(480, 280, { dpmm: 8 });
  const width = document.querySelector<HTMLInputElement>("#pp-lw")!;
  const height = document.querySelector<HTMLInputElement>("#pp-lh")!;
  const edit = async (input: HTMLInputElement, value: string, next: HTMLInputElement) => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    // The browser picks the next target before dispatching change on the old one.
    // Replacing either node here breaks native Tab and single-click navigation.
    expect(document.getElementById(next.id)).toBe(next);
    expect(document.getElementById(input.id)).toBe(input);
    next.focus();
    expect(document.activeElement).toBe(next);
  };
  await edit(width, "62", height);
  expect(canvas.getLabelCrop()).toMatchObject({ width: 496, height: 280 });
  await edit(height, "36", width);
  expect(canvas.getLabelCrop()).toMatchObject({ width: 496, height: 288 });
  expect([width.value, height.value]).toEqual(["62.0", "36.0"]);
  await edit(width, "0", height);
  expect(width.value).toBe("62.0");
  expect(document.querySelector('.paper-size [role="alert"]')).toBeTruthy();
  await click(undo);
  expect([width.value, height.value]).toEqual(["62.0", "35.0"]);
  expect(document.querySelector('.paper-size [role="alert"]')).toBeNull();
  await click(undo);
  expect([width.value, height.value]).toEqual(["60.0", "35.0"]);
  expect(hasUnsavedChanges()).toBe(false);
  await click(redo);
  expect([width.value, height.value]).toEqual(["62.0", "35.0"]);
});

it("keeps a failed preset or manual area edit out of the document and allows a smaller retry", async () => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  const previous = canvas.getLabelCrop();
  const objects = canvas.getObjects();
  const record = { title: "Oversized", unit: "px", dpmm: 8, width: 10000, height: 10000, printDirection: "top" };
  const bytes = JSON.stringify([record]);
  localStorage.setItem("label_presets", bytes);
  await click(".reload-presets");
  await click(`[aria-label="${labelPresetsText.zh_cn.applyAria("Oversized")}"]`);
  const alert = document.querySelector(".hint.warn[role=alert]")?.textContent ?? "";
  expect(alert).toContain("Oversized");
  expect(alert).toMatch(/像素上限/);
  expect(alert).not.toMatch(/pixel limit/);
  expect(canvas.getLabelCrop()).toEqual(previous);
  expect(localStorage.getItem("label_presets")).toBe(bytes);

  const enter = async (field: string, mm: string) => {
    const input = document.querySelector<HTMLInputElement>(field)!;
    input.value = mm;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  await enter("#pp-lw", "1250");
  await enter("#pp-lh", "1250");
  expect(canvas.getLabelCrop()).toEqual({ ...previous, width: 10000 });
  expect(document.querySelector("#pp-lh")?.closest(".sec")?.querySelector('[role="alert"]')).toBeTruthy();
  await enter("#pp-lh", "12.5");
  expect(canvas.getLabelCrop()).toEqual({ ...previous, width: 10000, height: 100 });
  expect(document.querySelector("#pp-lh")?.closest(".sec")?.querySelector('[role="alert"]')).toBeNull();
  expect(canvas.getObjects()).toEqual(objects);
});

it("keeps the original circle, split, mirror and tail limits in the paper panel", async () => {
  await openEmptyLabel(240, 128, {
    shape: "rect", split: "vertical", splitParts: 2, tailPos: "right", tailLength: 0, mirror: "none",
  });
  const paper = propsPanelText.zh_cn.paper;
  const select = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const number = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const panelButton = (label: string) => {
    const control = [...document.querySelectorAll<HTMLButtonElement>(".props button")]
      .find(node => node.textContent.trim() === label);
    expect(control, label).toBeTruthy();
    control!.click();
  };

  expect(document.querySelector<HTMLInputElement>("#pp-parts")!.value).toBe("2");
  expect(document.querySelector<HTMLSelectElement>("#pp-mirror")!.value).toBe("none");
  expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 128 });

  // Three or more parts cannot flip; the original editor changes the choice
  // to copy instead of writing a mirror that skips later segments.
  await number("#pp-parts", "3");
  await select("#pp-mirror", "flip");
  expect(document.querySelector<HTMLSelectElement>("#pp-mirror")!.value).toBe("copy");
  await number("#pp-parts", "2");
  await select("#pp-mirror", "flip");
  expect(document.querySelector<HTMLSelectElement>("#pp-mirror")!.value).toBe("flip");
  await number("#pp-parts", "3");
  expect(document.querySelector<HTMLSelectElement>("#pp-mirror")!.value).toBe("copy");
  const mirror = canvas.getMirroredObjectCoords(
    canvas.getObjects()[0] ?? new Rect({ width: 1, height: 1 }),
  );
  expect(mirror.map(({ flip }) => flip)).toEqual([false, false]);

  // A zero or fractional part count is rejected without changing the label.
  await number("#pp-parts", "0");
  expect(document.querySelector("#pp-parts")!.closest(".sec")!.querySelector('[role="alert"]')!.textContent!.trim())
    .toBe(paper.partsError);
  expect(document.querySelector<HTMLInputElement>("#pp-parts")!.value).toBe("3");
  await number("#pp-parts", "3");
  expect(document.querySelector("#pp-parts")!.closest(".sec")!.querySelector('[role="alert"]')).toBeNull();

  // The four-way tail is editable and removes exactly its length from the
  // printable area.
  const tailGroup = document.querySelector<HTMLElement>('[aria-labelledby="pp-tail-position"]')!;
  expect(tailGroup).toBeTruthy();
  panelButton(paper.tailPositions.bottom);
  await settle();
  expect(document.querySelector<HTMLInputElement>("#pp-tail-length")).toBeTruthy();
  await number("#pp-tail-length", "999");
  expect(document.querySelector("#pp-tail-length")!.closest(".sec")!.querySelector('[role="alert"]')!.textContent!.trim())
    .toBe(paper.tailLengthError(formatCompactMillimetres(127, 8)));
  expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe("0");
  await number("#pp-tail-length", "1.5");
  expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 116 });

  await click(undo);
  expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 128 });
  await click(redo);
  expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 116 });

  // The chosen fields travel through the real library save.
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  const key = Object.keys(localStorage).find(name => name.startsWith("saved_label_"))!;
  const stored = JSON.parse(localStorage.getItem(key)!);
  expect(stored.label).toMatchObject({
    shape: "rect", split: "vertical", splitParts: 3, tailPos: "bottom", tailLength: 12, mirror: "copy",
  });
  await click(".dialog .x");

  // Circle has no split: its controls disappear and the tail returns to zero.
  panelButton(paper.shapes.circle);
  await settle();
  expect(document.querySelector("#pp-split")).toBeNull();
  expect(document.querySelector("#pp-tail-length")).toBeNull();
  expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 128 });
  await click(undo);
  expect(document.querySelector("#pp-split")).toBeTruthy();
  expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 116 });
});

it("treats reselecting the shown circle as no edit for an old two-part document", async () => {
  const paper = propsPanelText.zh_cn.paper;
  // The archived two-part circle still stores vertical. The panel already
  // shows Circle, so clicking it again must not materialize split:none.
  await openEmptyLabel(120, 120, {
    shape: "circle", split: "vertical", splitParts: 2,
    tailPos: "right", tailLength: 0, mirror: "copy",
  });
  expect(canvas.getFoldInfo().axis).toBe("vertical");
  expect(button(undo).disabled).toBe(true);
  const circle = [...document.querySelectorAll<HTMLButtonElement>(".props button")]
    .find(node => node.textContent.trim() === paper.shapes.circle)!;
  circle.click();
  await settle();
  expect(canvas.getFoldInfo().axis).toBe("vertical");
  expect(button(undo).disabled).toBe(true);
});

it("treats reselecting every shown fold value as no edit for an old three-part flip", async () => {
  const paper = propsPanelText.zh_cn.paper;
  const dispatch = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const panelButton = async (label: string) => {
    const control = [...document.querySelectorAll<HTMLButtonElement>(".props button")]
      .find(node => node.textContent.trim() === label);
    expect(control, label).toBeTruthy();
    control!.click();
    await settle();
  };
  const source = new Rect({
    left: 60, top: 60, width: 4, height: 6,
    originX: "center", originY: "center", strokeWidth: 0,
  });
  source.setCoords();
  const mirrorFlips = () => canvas.getMirroredObjectCoords(source).map(({ flip }) => flip);

  // The archived three-part document shows its stored flip. Re-submitting any
  // displayed value must leave that combination, the tail field and history
  // untouched instead of normalizing the untouched mirror to copy.
  await openEmptyLabel(120, 120, {
    shape: "rect", split: "vertical", splitParts: 3,
    tailPos: "right", tailLength: 0, mirror: "flip",
  });
  expect(mirrorFlips()).toEqual([]);
  expect(button(undo).disabled).toBe(true);
  expect(button(redo).disabled).toBe(true);
  await dispatch("#pp-split", "vertical");
  await dispatch("#pp-parts", "3");
  await dispatch("#pp-mirror", "flip");
  await panelButton(paper.tailPositions.right);
  await dispatch("#pp-tail-length", "0");
  expect(mirrorFlips()).toEqual([]);
  expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe("0");
  expect(button(undo).disabled).toBe(true);
  expect(button(redo).disabled).toBe(true);

  // A real change still applies the original combination rules as one edit.
  await panelButton(paper.tailPositions.bottom);
  expect(mirrorFlips()).toEqual([false, false]);
  expect(button(undo).disabled).toBe(false);
  await click(undo);
  expect(mirrorFlips()).toEqual([]);
  expect(button(redo).disabled).toBe(false);
  // Re-selecting the restored value must not consume the pending redo branch.
  await panelButton(paper.tailPositions.right);
  expect(mirrorFlips()).toEqual([]);
  expect(button(redo).disabled).toBe(false);
  await click(redo);
  expect(mirrorFlips()).toEqual([false, false]);
});

it("echoes an unchanged tail length without writing a legacy fold", async () => {
  const dispatch = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const source = new Rect({
    left: 60, top: 60, width: 4, height: 6,
    originX: "center", originY: "center", strokeWidth: 0,
  });
  source.setCoords();

  // Re-entering an unchanged non-zero tail must echo that value and add no
  // history, even though the stored mirror is the legacy three-part flip.
  await openEmptyLabel(120, 120, {
    shape: "rect", split: "vertical", splitParts: 3,
    tailPos: "right", tailLength: 12, mirror: "flip",
  });
  expect(button(undo).disabled).toBe(true);
  await dispatch("#pp-tail-length", "1.5");
  expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe("1.5");
  expect(canvas.getMirroredObjectCoords(source)).toEqual([]);
  expect(button(undo).disabled).toBe(true);
});

it("keeps a new draft's missing layout fields implicit when their shown defaults are reselected", async () => {
  await click(newLabel);
  if (document.querySelector(discard)) await click(discard);
  expect(types()).toEqual([]);
  const paper = propsPanelText.zh_cn.paper;
  const dispatch = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const panelButton = async (label: string) => {
    const control = [...document.querySelectorAll<HTMLButtonElement>(".props button")]
      .find(node => node.textContent.trim() === label);
    expect(control, label).toBeTruthy();
    control!.click();
    await settle();
  };

  // A new draft stores no optional layout fields. Rect is only the shown
  // default, so selecting it again must not materialize it or add history.
  expect(button(undo).disabled).toBe(true);
  await panelButton(paper.shapes.rect);
  expect(button(undo).disabled).toBe(true);
  expect(button(redo).disabled).toBe(true);

  // Right and 0 are also only shown defaults. After activating the fold, the
  // single fold edit must remain the only history entry so one undo removes
  // the split instead of reverting a materialized tail field.
  await dispatch("#pp-split", "vertical");
  expect(button(undo).disabled).toBe(false);
  await panelButton(paper.tailPositions.right);
  await dispatch("#pp-tail-length", "0");
  await click(undo);
  expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe("none");
});

it("keeps a paper edit available in this tab if the browser cannot remember it", async () => {
  await click(newLabel);
  await click(discard);
  const save = vi.spyOn(LocalStoragePersistence, "saveLastLabelProps").mockImplementation(() => {
    throw new DOMException("Storage is full", "QuotaExceededError");
  });
  const width = document.querySelector<HTMLInputElement>("#pp-lw")!;
  width.value = "41";
  width.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(save).toHaveBeenCalledOnce();
  expect(canvas.getLabelCrop().width).toBe(328);
  expect(button(undo).disabled).toBe(false);
  expect(document.body.textContent).toContain("无法在此浏览器中记住纸张设置");
  await click(newLabel);
  await click(discard);
  expect(canvas.getLabelCrop().width).toBe(328);
  expect(canvas.getObjects()).toHaveLength(0);
  expect(button(undo).disabled).toBe(true);
});

it("keeps another tab's latest paper when an object-only edit is undone", async () => {
  const otherPaper = { ...target.label, size: { width: 352, height: 80 } };
  LocalStoragePersistence.saveLastLabelProps(otherPaper);
  const otherRecord = localStorage.getItem("last_label_props");
  await click('[data-tool="rect"]');
  await click(undo);
  expect(localStorage.getItem("last_label_props")).toBe(otherRecord);
  await click(newLabel);
  await click(discard);
  // Stored landscape canvas feeds left. A new sheet of the same roll feeds up.
  expect(canvas.getLabelCrop()).toMatchObject({ width: 80, height: 352 });
  expect(document.querySelector(".feed-direction")?.getAttribute("data-edge")).toBe("top");
});

it("keeps a new blank draft's default right tail in the panel, canvas and mirror", async () => {
  LocalStoragePersistence.saveLastLabelProps({
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "top", reverseFeed: true,
  });
  await click(newLabel);
  if (document.querySelector(discard)) await click(discard);
  expect(types()).toEqual([]);
  const paper = propsPanelText.zh_cn.paper;
  const select = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const number = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const tail = () => document.querySelector<HTMLInputElement>("#pp-tail-length")!;
  const tailGroup = () => document.querySelector<HTMLElement>('[aria-labelledby="pp-tail-position"]')!;

  // A new draft stores no optional fields. The panel already shows Right, so
  // the limit must be the 240 px width, not the 96 px height.
  await select("#pp-split", "vertical");
  const right = [...tailGroup().querySelectorAll<HTMLButtonElement>("button")]
    .find(node => node.textContent.trim() === paper.tailPositions.right)!;
  expect(right.getAttribute("aria-pressed")).toBe("true");
  expect(tail().max).toBe("29.9");
  expect(tail().step).toBe("any");
  const stepTail = async (direction: 1 | -1) => {
    tail().closest(".number-field")!
      .querySelector<HTMLButtonElement>(`button[data-step="${direction}"]`)!.click();
    await settle();
  };
  // Off-step millimetre values stay valid in the native input, while the
  // arrow buttons still add and subtract 0.5 mm and keep the pixel rounding.
  await number("#pp-tail-length", "12.3");
  expect(tail().value).toBe("12.3");
  expect(tail().validity.stepMismatch).toBe(false);
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 142, width: 142 });
  await stepTail(1);
  expect(tail().value).toBe("12.8");
  expect(tail().validity.stepMismatch).toBe(false);
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 138, width: 138 });
  await stepTail(-1);
  expect(tail().value).toBe("12.3");
  await number("#pp-tail-length", "12.5");
  expect(tail().value).toBe("12.5");
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 140, width: 140 });

  // A 12 px (1.5 mm) right tail leaves two 114 px halves, so a two-part copy
  // moves the source centre by exactly 114 px even though tailPos stayed implicit.
  await number("#pp-tail-length", "1.5");
  await select("#pp-mirror", "copy");
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 228, width: 228 });
  const source = new Rect({
    left: 10, top: 48, width: 20, height: 10,
    originX: "center", originY: "center", strokeWidth: 0,
  });
  source.setCoords();
  expect(canvas.getMirroredObjectCoords(source).map(({ pos, flip }) => [pos.x, pos.y, flip]))
    .toEqual([[124, 48, false]]);

  // Clearing the field is not Number("") === 0; it restores the accepted tail
  // and does not add a history entry.
  await number("#pp-tail-length", "");
  expect(tail().value).toBe("1.5");
  expect(document.querySelector("#pp-tail-length")!.closest(".sec")!
    .querySelector('[role="alert"]')!.textContent!.trim())
    .toBe(paper.tailLengthError(formatCompactMillimetres(239, 8)));
  expect(canvas.getLabelBounds()).toMatchObject({ width: 228 });
  await click(undo);
  expect(document.querySelector<HTMLSelectElement>("#pp-mirror")!.value).toBe("none");
  expect(canvas.getLabelBounds()).toMatchObject({ width: 228 });
});

it("keeps the tail inside the shortened axis when the label is resized", async () => {
  LocalStoragePersistence.saveLastLabelProps({
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "top", reverseFeed: true,
  });
  await click(newLabel);
  if (document.querySelector(discard)) await click(discard);
  const select = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const number = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const tail = () => document.querySelector<HTMLInputElement>("#pp-tail-length")!;

  await select("#pp-split", "vertical");
  await number("#pp-tail-length", "12.5");
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 140, width: 140 });

  // 30 mm -> 10 mm is 240 -> 80 px. A 100 px (12.5 mm) right tail would leave
  // -20 px, so the same edit shortens it to 79 px in one undoable step.
  await number("#pp-lw", "10");
  expect(document.querySelector<HTMLInputElement>("#pp-lw")!.value).toBe("10.0");
  expect(tail().value).toBe(formatCompactMillimetres(79, 8));
  expect(tail().max).toBe(formatCompactMillimetres(79, 8));
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 1, width: 1 });

  await click(undo);
  expect(document.querySelector<HTMLInputElement>("#pp-lw")!.value).toBe("30.0");
  expect(tail().value).toBe("12.5");
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 140, width: 140 });
  await click(redo);
  expect(tail().value).toBe(formatCompactMillimetres(79, 8));
  expect(canvas.getLabelBounds()).toMatchObject({ endX: 1, width: 1 });
});

it("edits cable-label tail length in millimetres at the design dpmm and keeps whole design pixels", async () => {
  await openEmptyLabel(200, 600, {
    shape: "rect", split: "vertical", splitParts: 2, tailPos: "bottom", tailLength: 0, mirror: "none",
  });
  const paper = propsPanelText.zh_cn.paper;
  const tail = () => document.querySelector<HTMLInputElement>("#pp-tail-length")!;
  const stored = () => LocalStoragePersistence.loadLastLabelProps()!;
  const alertText = () => tail().closest(".sec")!.querySelector('[role="alert"]')?.textContent?.trim() ?? "";
  const number = async (value: string) => {
    const input = tail();
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const buttonText = (label: string) => {
    const control = [...document.querySelectorAll<HTMLButtonElement>(".props button")]
      .find(node => node.textContent!.trim() === label);
    expect(control, label).toBeTruthy();
    return control!;
  };

  // 25 × 75 mm at 8 dpmm is 200 × 600 design pixels.
  expect(document.querySelector<HTMLInputElement>("#pp-lw")!.value).toBe("25.0");
  expect(document.querySelector<HTMLInputElement>("#pp-lh")!.value).toBe("75.0");
  expect(tail().value).toBe("0");
  expect(tail().step).toBe("any");
  expect(tail().max).toBe(formatCompactMillimetres(599, 8));

  // 37 mm × 8 dpmm = 296 design pixels; the footer keeps the remaining 304 px.
  await number("37");
  expect(tail().value).toBe("37");
  expect(stored().tailLength).toBe(296);
  expect(canvas.getLabelBounds()).toMatchObject({ width: 200, height: 304 });

  // Decimal millimetres round once to whole pixels and echo canonical millimetres.
  await number("37.1");
  expect(stored().tailLength).toBe(297);
  expect(tail().value).toBe("37.1");
  expect(tail().value).not.toMatch(/\.\d{4,}/);

  // Changing edge on the same axis keeps the fitting old value unchanged.
  buttonText(paper.tailPositions.top).click();
  await settle();
  expect(stored().tailPos).toBe("top");
  expect(stored().tailLength).toBe(297);
  expect(tail().value).toBe("37.1");

  // The boundary is checked against usable whole pixels and the field echoes accepted values.
  await number("74.9");
  expect(stored().tailLength).toBe(599);
  expect(canvas.getLabelBounds()).toMatchObject({ height: 1 });
  const maximum = formatCompactMillimetres(599, 8);
  expect(tail().value).toBe(maximum);
  await number("75");
  expect(alertText()).toBe(paper.tailLengthError(maximum));
  expect(stored().tailLength).toBe(599);
  expect(tail().value).toBe(maximum);

  // Switching to the short 25 mm axis clamps to its 199 usable pixels (cannot fill).
  buttonText(paper.tailPositions.right).click();
  await settle();
  expect(stored().tailLength).toBe(199);
  expect(tail().value).toBe(formatCompactMillimetres(199, 8));
  buttonText(paper.tailPositions.left).click();
  await settle();
  expect(stored().tailLength).toBe(199);
  expect(tail().value).toBe(formatCompactMillimetres(199, 8));

  await click(undo);
  expect(tail().value).toBe(formatCompactMillimetres(199, 8));
  await click(undo);
  expect(tail().value).toBe(formatCompactMillimetres(599, 8));
});

it.each([
  { dpmm: 8, axis: 600, maxDots: 599 },
  { dpmm: 11.81, axis: 886, maxDots: 885 },
])("validates a typed tail against the last usable dot at $dpmm dpmm, including the rounding interval", async ({ dpmm, axis, maxDots }) => {
  await openEmptyLabel(200, axis, {
    dpmm, printDpmm: 8, split: "vertical", splitParts: 2, tailPos: "bottom", tailLength: 0,
  });
  const input = document.querySelector<HTMLInputElement>("#pp-tail-length")!;
  const type = (mm: string) => {
    input.value = mm;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const commit = async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  expect(input.max).toBe("74.9");
  type("74.93");
  expect(input.validity.rangeOverflow).toBe(false);
  expect(input.checkValidity()).toBe(true);
  expect(canvas.getLabelBounds().height).toBe(axis);
  type("75");
  expect(input.validity.rangeOverflow).toBe(true);
  type("74.93");
  await commit();
  expect(input.value).toBe("74.9");
  expect(input.max).toBe("74.9");
  expect(LocalStoragePersistence.loadLastLabelProps()?.tailLength).toBe(maxDots);
  expect(canvas.getLabelBounds().height).toBe(1);
  type(String((maxDots + 0.5) / dpmm + 1e-8));
  expect(input.validity.rangeOverflow).toBe(true);
  await commit();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input.value).toBe("74.9");
  expect(canvas.getLabelBounds().height).toBe(1);
  await click(undo);
  expect(canvas.getLabelBounds().height).toBe(axis);
  await click(redo);
  expect(canvas.getLabelBounds().height).toBe(1);
});

it("round-trips tail millimetres at 11.81 and a custom design dpmm", async () => {
  const tail = () => document.querySelector<HTMLInputElement>("#pp-tail-length")!;
  const stored = () => LocalStoragePersistence.loadLastLabelProps()!;
  const number = async (input: HTMLInputElement, value: string) => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };

  // 300 dpi design grid with a 203 dpi output preference: controls use labelProps.dpmm.
  await openEmptyLabel(472, 472, {
    dpmm: 11.81, printDpmm: 8, split: "vertical", splitParts: 2,
    tailPos: "bottom", tailLength: 0, mirror: "none",
  });
  await number(tail(), "10");
  expect(stored().tailLength).toBe(118);
  expect(tail().value).toBe("10");
  await number(tail(), "5");
  expect(stored().tailLength).toBe(59);
  expect(tail().value).toBe("5");
  expect(stored().dpmm).toBe(11.81);
  expect(stored().printDpmm).toBe(8);

  // A valid custom design dpmm also writes whole-pixel tails.
  await openEmptyLabel(200, 300, {
    dpmm: 10, printDpmm: 8, split: "vertical", splitParts: 2,
    tailPos: "bottom", tailLength: 0, mirror: "none",
  });
  await number(tail(), "10");
  expect(stored().tailLength).toBe(100);
  expect(tail().value).toBe("10");
});

it("removes the QR symbol-side input while keeping QR options, read-only mm size and corner scaling", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  expect(document.querySelector("#pp-qr-side")).toBeNull();
  expect(document.querySelector('label[for="pp-qr-side"]')).toBeNull();
  expect(document.querySelector(".props")!.textContent).not.toContain("码框边长");
  expect(document.querySelector<HTMLTextAreaElement>("#pp-qt")!).toBeTruthy();
  expect(document.querySelector<HTMLSelectElement>("#pp-qr-mode")!).toBeTruthy();
  expect(document.querySelector<HTMLSelectElement>("#pp-qr-level")!).toBeTruthy();
  expect(document.querySelector<HTMLSelectElement>("#pp-qr-version")!).toBeTruthy();
  expect(document.querySelector(".qr-options .qr-version")).toBeTruthy();

  // Position and size stay in millimetres; size is a read-only value for QR codes.
  expect(document.querySelector<HTMLInputElement>("#pp-x")!.type).toBe("number");
  expect(document.querySelector<HTMLInputElement>("#pp-y")!.type).toBe("number");
  const wh = document.querySelector("#pp-wh-label")!.closest(".field")!.querySelector(".v.ro")!;
  expect(wh.textContent!.trim()).toBe(
    `${millimetresForPixels(qr.getScaledWidth(), 8)} × ${millimetresForPixels(qr.getScaledHeight(), 8)}`,
  );
  expect(document.querySelector("#pp-width")).toBeNull();
  expect(document.querySelector("#pp-height")).toBeNull();
  expect(qr.isControlVisible("br")).toBe(true);
  expect(qr.isControlVisible("tl")).toBe(false);

  const level = document.querySelector<HTMLSelectElement>("#pp-qr-level")!;
  level.value = "H";
  level.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.ecl).toBe("H");
  const version = document.querySelector<HTMLSelectElement>("#pp-qr-version")!;
  version.value = "5";
  version.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.qrVersion).toBe(5);
  const content = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  content.value = "";
  content.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(document.querySelector(".props .font-warning")?.textContent?.trim()).toBe("请输入二维码内容。");
  expect(document.querySelector("#pp-qr-side")).toBeNull();
});

it("normalizes an unavailable flip without changing the mirror select or history", async () => {
  await click(newLabel);
  if (document.querySelector(discard)) await click(discard);
  const select = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLSelectElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const number = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLInputElement>(selector)!;
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const mirror = () => document.querySelector<HTMLSelectElement>("#pp-mirror")!;

  await select("#pp-split", "vertical");
  await number("#pp-parts", "2");
  await select("#pp-mirror", "copy");
  await number("#pp-parts", "3");
  expect(mirror().value).toBe("copy");
  expect([...mirror().options].find(option => option.value === "flip")!.disabled).toBe(true);

  // A native select keeps the clicked option when the edit is normalized away.
  // The handler echoes the effective copy value and does not add a history row.
  mirror().value = "flip";
  mirror().dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(mirror().value).toBe("copy");
  await click(undo);
  expect(document.querySelector<HTMLInputElement>("#pp-parts")!.value).toBe("2");
  expect(mirror().value).toBe("copy");
  expect([...mirror().options].find(option => option.value === "flip")!.disabled).toBe(false);

  await select("#pp-mirror", "flip");
  expect(mirror().value).toBe("flip");
  await number("#pp-parts", "3");
  expect(mirror().value).toBe("copy");
  const source = new Rect({
    left: 20, top: 48, width: 20, height: 10,
    originX: "center", originY: "center", strokeWidth: 0,
  });
  source.setCoords();
  const placements = canvas.getMirroredObjectCoords(source);
  expect(placements.map(({ flip }) => flip)).toEqual([false, false]);
});

function setSaveName(value: string) {
  const input = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function saveAndViewLibrary(title?: string, attach = false) {
  await click(".save-button");
  const input = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
  if (title || !input.value) setSaveName(title ?? "Test label");
  for (const box of document.querySelectorAll<HTMLInputElement>(".save-dialog input[type=checkbox]")) {
    expect(box.checked).toBe(true);
    if (!attach) box.click();
  }
  await click(document.querySelector(".save-dialog .copy") ? ".save-dialog .copy" : ".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
  await pressEditorButton("Library");
}

async function openLinkedSave() {
  await pressEditorButton("Library");
  await vi.waitFor(() => expect(document.querySelector(".card .editing-badge")).toBeTruthy());
  expect(document.querySelector(".library-modal .card .replace, .library-modal .save-row")).toBeNull();
  await click(".dialog .x");
  await click(".save-button");
  expect(document.querySelector(".save-dialog .copy")).toBeTruthy();
}

function libraryButtonLabel(label: string): string {
  const library = activeLibrary();
  switch (label) {
    case "Import label":
      return library.importLabel;
    case "Export JSON":
      return library.exportJson;
    case "Export PNG":
      return library.exportPng;
    case "Back up entire library":
      return library.exportAll;
    case "Copy link":
      return library.copyLink;
    case "Set current as default":
      return library.setDefault;
    case "Remove default":
      return library.removeDefault;
    case "Keep editing":
      return activeReplacePrompt().cancel("new");
    default:
      return label;
  }
}

async function pressEditorButton(label: string) {
  // Topbar entries, the label library and its confirmation follow the live
  // interface language; every other button keeps its own label.
  const topbarLabel = label === "Library" ? activeTopbar().library
    : label === "Data" ? activeTopbar().data
        : libraryButtonLabel(label);
  let control = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(node => node.textContent.trim() === topbarLabel);
  if (!control) {
    const exporting = ["Export JSON", "Export PNG", "Copy link"].includes(label);
    const more = document.querySelector<HTMLButtonElement>(exporting ? ".dialog .export-trigger" : ".dialog .more-trigger");
    if (more && more.getAttribute("aria-expanded") !== "true") {
      more.click();
      await settle();
      control = [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find(node => node.textContent.trim() === topbarLabel);
    }
  }
  expect(control, label).toBeTruthy();
  expect(control!.disabled).toBe(false);
  control!.click();
  await settle();
  if (document.querySelector(".attachment-dialog .primary")) await click(".attachment-dialog .primary");
}

async function pressEditButton(label: string) {
  if (label !== activeProps().ungroup) await click('[data-edit="arrange"]');
  const control = [...document.querySelectorAll<HTMLButtonElement>(".edit-strip button, .edit-menu button")]
    .find(node => node.getAttribute("aria-label") === label);
  expect(control, label).toBeTruthy();
  expect(control!.disabled).toBe(false);
  control!.click();
  await settle();
}

it("keeps every document X through Top alignment, export, deselection and history", async () => {
  const objects = [
    { type: "Rect", width: 23, height: 11, left: 1e-17, top: 42 },
    { type: "Circle", radius: 14, left: 300, top: 22 },
    { type: "Rect", width: 27, height: 12, left: -83.615287483, top: 90, angle: 33 },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(
    JSON.stringify({ ...target, canvas: { ...target.canvas, objects } }),
  );
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const label = { printDirection: "left" as const, dpmm: 8, size: { width: 320, height: 168 } };
  const original = CanvasUtils.serializeCanvas(canvas).objects;
  const scopedObjects = () => paperScope(CanvasUtils.serializeCanvas(canvas), label).objects;
  const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:top-alignment");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  async function exportObjects() {
    await pressEditorButton("Library");
    await pressEditorButton("Export JSON");
    const bytes = await (download.mock.lastCall![0] as Blob).text();
    await click(".dialog button.x");
    return ExportedLabelTemplateSchema.parse(JSON.parse(bytes)).canvas.objects;
  }
  key("a");
  await settle();
  await pressEditButton(activeProps().alignObjectsAction(activeProps().align.top));
  const edge = canvas.item(1).getBoundingRect().top;
  canvas.getObjects().forEach(object => expect(object.getBoundingRect().top).toBeCloseTo(edge, 10));
  expect(canvas.getActiveObjects()).toHaveLength(3);
  const xs = objects.map(object => object.left);
  const aligned = await exportObjects();
  // The fully off-paper third object stays in the live draft and its history,
  // but the formal template export excludes it.
  expect(CanvasUtils.serializeCanvas(canvas).objects.map(object => object.left)).toEqual(xs);
  expect(aligned).toEqual(scopedObjects());
  expect(aligned.map(object => object.left)).toEqual([xs[0], xs[1]]);
  expect(aligned[1]).toEqual(original[1]);
  await pressEditButton(activeProps().alignObjectsAction(activeProps().align.top));
  expect(await exportObjects()).toEqual(aligned);
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  expect(canvas.getActiveObject()).toBeUndefined();
  expect.soft(CanvasUtils.serializeCanvas(canvas).objects.map(object => object.left)).toEqual(xs);
  expect(await exportObjects()).toEqual(aligned);
  await click(undo);
  expect(CanvasUtils.serializeCanvas(canvas).objects.map(object => object.left)).toEqual(xs);
  expect(await exportObjects()).toEqual(scopedObjects());
  expect.soft(original.map(object => object.left)).toEqual(xs);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(CanvasUtils.serializeCanvas(canvas).objects.map(object => object.left)).toEqual(xs);
  expect(await exportObjects()).toEqual(aligned);
});

it("backs up a library archive as complete JSON without loading it or changing the current label", async () => {
  const { readFileSync } = await import("node:fs");
  const { gzipSync } = await import("node:zlib");
  const resource = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
  const archive = ExportedLabelTemplateSchema.parse({
    canvas: {
      version: "7.4.0",
      objects: [{ type: "Textbox", text: "ARCHIVE", fontFamily: "Archive font", left: 10, top: 12, width: 100 }],
    },
    label: { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    title: "Archive backup",
    timestamp: 4242,
    csvTemplateVersion: 2,
    csv: { data: "SKU,Warehouse\nA1,North" },
    fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: gzipSync(resource).toString("base64") }],
    thumbnailBase64: "data:image/png;base64,AAAA",
  });
  const key = "saved_label_4242_0_archive";
  const raw = JSON.stringify(archive);
  localStorage.setItem(key, raw);
  const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
  const beforeChip = chip();
  const beforeUndo = button(undo).disabled;
  const beforeRedo = button(redo).disabled;
  const beforeFonts = localStorage.getItem("user_fonts");
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:archive-backup");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

  await pressEditorButton("Library");
  const card = await vi.waitFor(() => {
    const node = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Archive backup"));
    expect(node).toBeTruthy();
    return node!;
  });
  const backup = card.querySelector<HTMLButtonElement>("button.backup")!;
  expect(backup.textContent?.trim()).toBe(libraryText.zh_cn.backup);
  expect(backup.title).toBe(libraryText.zh_cn.backupDescription);
  expect(backup.getAttribute("aria-label")).toBe(libraryText.zh_cn.backupAria("Archive backup"));

  backup.click();
  await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());
  const blob = url.mock.lastCall![0] as Blob;
  const downloaded = JSON.parse(await blob.text());
  expect(downloaded).toMatchObject({
    title: "Archive backup",
    timestamp: 4242,
    csvTemplateVersion: 2,
    csv: archive.csv,
    fonts: archive.fonts,
    thumbnailBase64: archive.thumbnailBase64,
    canvas: archive.canvas,
    label: archive.label,
  });
  expect(downloaded.id).toBeUndefined();
  expect(downloaded.storageRaw).toBeUndefined();

  // Backing up must leave the editor, its history and every stored record alone.
  expect(document.querySelector(".dialog")).toBeTruthy();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeCanvas);
  expect(chip()).toBe(beforeChip);
  expect(button(undo).disabled).toBe(beforeUndo);
  expect(button(redo).disabled).toBe(beforeRedo);
  expect(localStorage.getItem("user_fonts")).toBe(beforeFonts);
  expect(localStorage.getItem(key)).toBe(raw);

  // The downloaded archive is a normal import source, including its font.
  vi.stubGlobal("FontFace", class {
    constructor(public family: string) {}
    async load() { return this; }
  });
  Object.assign(document.fonts, { add() {}, delete() {} });
  try {
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(downloaded));
    await pressEditorButton("Import label");
    await click(discard);
    await vi.waitFor(() => expect(chip()).toContain("Archive backup"));
    expect(canvas.getObjects()).toHaveLength(1);
    expect((canvas.item(0) as { text?: string; fontFamily?: string }).text).toBe("ARCHIVE");
    expect((canvas.item(0) as { fontFamily?: string }).fontFamily).toBe("Archive font");
  } finally {
    localStorage.removeItem("user_fonts");
    const { userFonts } = await import("./stores");
    userFonts.refresh();
    vi.unstubAllGlobals();
  }
});

it("awaits native card backup sharing without changing the archive or editor", async () => {
  const archive = ExportedLabelTemplateSchema.parse({
    canvas: {
      version: "7.4.0",
      objects: [{ type: "Textbox", text: "NATIVE", left: 10, top: 12, width: 100 }],
    },
    label: { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    title: "Native/Backup",
    timestamp: 4245,
    csvTemplateVersion: 2,
    csv: { data: "SKU,Warehouse\nA1,North" },
  });
  const key = "saved_label_4245_0_archive";
  const raw = JSON.stringify(archive);
  localStorage.setItem(key, raw);
  const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
  const beforeChip = chip();
  const beforeUndo = button(undo).disabled;
  const beforeRedo = button(redo).disabled;

  let releaseShare!: (value: unknown) => void;
  const { writeFile, share } = useNativeExport({
    share: () => new Promise(resolve => { releaseShare = resolve; }),
  });
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");

  await pressEditorButton("Library");
  const card = await vi.waitFor(() => {
    const node = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Native/Backup"));
    expect(node).toBeTruthy();
    return node!;
  });
  card.querySelector<HTMLButtonElement>("button.backup")!.click();
  await settle();

  // The write is awaited first; the notice must wait for Share as well.
  expect(writeFile).toHaveBeenCalledOnce();
  expect(share).toHaveBeenCalledOnce();
  expect(url).not.toHaveBeenCalled();
  expect(document.querySelector(".dialog .notice")).toBeNull();
  const call = writeFile.mock.calls[0] as unknown as [{
    path: string; data: string; directory: string; recursive?: boolean;
  }];
  expect(call[0].path).toMatch(/^labeldesk-exports\/[^/]+\/Native_Backup\.json$/);
  expect(call[0].path.split("/").pop()).toBe("Native_Backup.json");
  expect(call[0].recursive).toBe(true);
  expect(JSON.parse(new TextDecoder().decode(FileUtils.base64toBytes(call[0].data))))
    .toMatchObject({ title: "Native/Backup", timestamp: 4245, csv: archive.csv });

  releaseShare({ activityType: "" });
  await settle();
  expect(document.querySelector(".dialog .notice")?.textContent)
    .toBe(fileExportMessage("zh_cn", { status: "shared" }, {
      kind: "library-backup",
      title: "Native/Backup",
    }));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeCanvas);
  expect(chip()).toBe(beforeChip);
  expect(button(undo).disabled).toBe(beforeUndo);
  expect(button(redo).disabled).toBe(beforeRedo);
  expect(localStorage.getItem(key)).toBe(raw);

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(document.querySelector(".dialog .notice")?.textContent)
    .toBe(fileExportMessage("en", { status: "shared" }, {
      kind: "library-backup",
      title: "Native/Backup",
    }));
  expect(localStorage.getItem(key)).toBe(raw);
  nativeExportRuntime.Plugins = {};
});

it("checks the default version again after choosing attachments and preserves the draft", async () => {
  const csv = { data: "SKU,$times\nA,2\nB,0\nC,3" };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({ ...target, csv }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  await click('[data-tool="line"]');
  const draft = CanvasUtils.serializeCanvas(canvas);
  const title = chip();
  expect(hasUnsavedChanges()).toBe(true);
  localStorage.setItem("default_template", JSON.stringify(target));
  await pressEditorButton("Library");
  await click(".more-trigger");
  await click('[data-library-more="set-default"]');
  expect(document.querySelector(".attachment-dialog")?.textContent).toContain(activeLibrary().includeBatch(3));
  expect(document.querySelector(".attachment-dialog .primary")?.textContent.trim()).toBe(activeLibrary().overwriteDefault);
  const external = JSON.stringify({ ...target, title: "Another tab" });
  localStorage.setItem("default_template", external);
  await click(".attachment-dialog input");
  await click(".attachment-dialog .primary");
  expect(document.querySelector(".replace-dialog h3")?.textContent).toBe(activeReplacePrompt().title("set-default"));
  await click(".replace-secondary");
  expect(localStorage.getItem("default_template")).toBe(external);
  await click(".more-trigger");
  await click('[data-library-more="set-default"]');
  expect(document.querySelector<HTMLInputElement>(".attachment-dialog input")!.checked).toBe(false);
  await click(".attachment-dialog .primary");
  expect(document.querySelector(".replace-dialog")).toBeNull();
  const stored = JSON.parse(localStorage.getItem("default_template")!);
  expect(stored.title).toBe(target.title);
  expect(stored.csv).toBeUndefined();
  expect(stored.canvas).toEqual(draft);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  expect(chip()).toBe(title);
  expect(hasUnsavedChanges()).toBe(true);
});

it("requires link consent without attachments and stops a pending copy on close", async () => {
  const writeText = vi.fn();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const pending = gate();
  const url = "https://example.invalid/#load=" + "A".repeat(2001);
  const encode = vi.spyOn(FileUtils, "makeLabelUrl").mockResolvedValue(url);
  try {
    await pressEditorButton("Library");
    await click(".export-trigger");
    await click('[data-library-more="copy-link"]');
    expect(document.querySelector(".attachment-dialog input")).toBeNull();
    expect(document.querySelector(".link-hint")?.textContent).toBe(activeLibrary().linkHint);
    expect(encode).not.toHaveBeenCalled();
    await click(".attachment-dialog .primary");
    expect(document.querySelector(".replace-dialog")?.textContent).toContain("2,000");
    await click(".replace-secondary");
    expect(writeText).not.toHaveBeenCalled();
    encode.mockImplementationOnce(async () => { await pending.pending; return url; });
    await pressEditorButton("Copy link");
    await click(".dialog .x");
    pending.release();
    await settle();
    expect(encode).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("keeps a delayed card-backup receiver on its own bytes when a same-name export starts before the panel", async () => {
  await saveAndViewLibrary("Same name");
  document.querySelector<HTMLButtonElement>(".dlg-head .x")!.click();
  await settle();

  const archivedCount = canvas.getObjects().length;
  await click('[data-tool="line"]');
  const currentCount = canvas.getObjects().length;
  expect(currentCount).toBeGreaterThan(archivedCount);

  const cache = new Map<string, string>();
  const received: number[] = [];
  let releaseReads!: () => void;
  const bothWritesDone = new Promise<void>((resolve) => { releaseReads = resolve; });
  let writeCount = 0;
  const { writeFile } = useNativeExport({
    writeFile: async (options) => {
      const uri = `file:///cache/${options.path}`;
      cache.set(uri, options.data);
      writeCount += 1;
      if (writeCount === 2) releaseReads();
      return { uri };
    },
    share: async (options) => {
      // Both writes complete before either recipient reads, as in the
      // original same-name reproduction.
      await bothWritesDone;
      const stored = cache.get(options.url ?? "");
      if (stored === undefined) throw new Error("share URI has no cached bytes");
      received.push(JSON.parse(
        new TextDecoder().decode(FileUtils.base64toBytes(stored)),
      ).canvas.objects.length);
      return { activityType: "test-receiver" };
    },
  });

  await pressEditorButton("Library");
  const card = await vi.waitFor(() => {
    const node = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Same name"));
    expect(node).toBeTruthy();
    return node!;
  });
  card.querySelector<HTMLButtonElement>("button.backup")!.click();
  await vi.waitFor(() => expect(writeFile).toHaveBeenCalledTimes(1));

  // The first system panel has not read its URI yet. A second export entry
  // with the same employee-visible filename starts now.
  await pressEditorButton("Export JSON");
  await vi.waitFor(() => expect(writeFile).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(received).toHaveLength(2));

  const calls = writeFile.mock.calls as [{ path: string }][];
  expect(calls[0][0].path).not.toBe(calls[1][0].path);
  expect(calls[0][0].path.split("/").pop()).toBe("Same name.json");
  expect(calls[1][0].path.split("/").pop()).toBe("Same name.json");
  expect(received).toEqual([archivedCount, currentCount]);
});

it("downloads every stored label as one JSON array without the unsaved editor", async () => {
  const archivedA = ExportedLabelTemplateSchema.parse({
    canvas: {
      version: "7.4.0",
      objects: [{ type: "Rect", left: 4, top: 4, width: 10, height: 6 }],
    },
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    title: "Archive A",
    timestamp: 1001,
  });
  const archivedB = ExportedLabelTemplateSchema.parse({
    canvas: {
      version: "7.4.0",
      objects: [
        { type: "Rect", left: 4, top: 4, width: 10, height: 6 },
        { type: "Rect", left: 20, top: 4, width: 10, height: 6 },
      ],
    },
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    title: "Archive B",
    timestamp: 1002,
    csvTemplateVersion: 2,
    csv: { data: "SKU,Warehouse\nA1,North" },
    fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
  });
  expect(LocalStoragePersistence.saveLabels([archivedA, archivedB]))
    .toEqual({ zodErrors: [], otherErrors: [] });
  const savedBytes = Object.keys(localStorage)
    .filter(key => key.startsWith("saved_label"))
    .sort()
    .map(key => [key, localStorage.getItem(key)] as const);
  const beforeDraft = CanvasUtils.serializeCanvas(canvas);
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:all-labels");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

  await pressEditorButton("Library");
  await pressEditorButton("Back up entire library");
  await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());

  const blob = url.mock.lastCall![0] as Blob;
  const exported = JSON.parse(await blob.text());
  expect(exported).toHaveLength(2);
  expect(exported.map((item: { title?: string }) => item.title))
    .toEqual(["Archive A", "Archive B"]);
  expect(exported[0].canvas.objects).toHaveLength(1);
  expect(exported[1].canvas.objects).toHaveLength(2);
  expect(exported[1].csv).toEqual(archivedB.csv);
  expect(exported[1].fonts).toEqual(archivedB.fonts);
  expect(exported[0].id).toBeUndefined();
  expect(exported[0].storageRaw).toBeUndefined();
  expect(document.querySelector(".dialog .notice")?.textContent)
    .toBe(activeLibrary().exportAllDone(2, 0));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeDraft);
  expect(Object.keys(localStorage)
    .filter(key => key.startsWith("saved_label"))
    .sort()
    .map(key => [key, localStorage.getItem(key)] as const)).toEqual(savedBytes);
});

it("reports unreadable stored records instead of presenting a partial whole-library file", async () => {
  const archived = ExportedLabelTemplateSchema.parse({
    canvas: { version: "7.4.0", objects: [{ type: "Rect" }] },
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    title: "Archive A",
    timestamp: 1001,
  });
  expect(LocalStoragePersistence.saveLabels([archived]))
    .toEqual({ zodErrors: [], otherErrors: [] });
  localStorage.setItem("saved_label_broken", "{not json");
  const broken = localStorage.getItem("saved_label_broken");
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:partial-labels");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await pressEditorButton("Library");
    await pressEditorButton("Back up entire library");
    await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());

    const blob = url.mock.lastCall![0] as Blob;
    const exported = JSON.parse(await blob.text());
    expect(exported).toHaveLength(1);
    expect(document.querySelector(".dialog .notice")?.textContent)
      .toBe(activeLibrary().exportAllDone(1, 1));
    expect(localStorage.getItem("saved_label_broken")).toBe(broken);
  } finally {
    consoleError.mockRestore();
  }
});

it("awaits native whole-library sharing and reports the stored count", async () => {
  const archived = ExportedLabelTemplateSchema.parse({
    canvas: { version: "7.4.0", objects: [{ type: "Rect" }] },
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    title: "Archive A",
    timestamp: 1001,
  });
  expect(LocalStoragePersistence.saveLabels([archived]))
    .toEqual({ zodErrors: [], otherErrors: [] });
  const { writeFile, share } = useNativeExport();
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");

  await pressEditorButton("Library");
  await pressEditorButton("Back up entire library");
  await vi.waitFor(() => expect(writeFile).toHaveBeenCalledOnce());

  const call = writeFile.mock.calls[0] as [{ path: string; data: string; recursive?: boolean }];
  expect(call[0].path).toMatch(/^labeldesk-exports\/[^/]+\/labels_\d+\.json$/);
  expect(call[0].path.split("/").pop()).toMatch(/^labels_\d+\.json$/);
  expect(call[0].recursive).toBe(true);
  const exported = JSON.parse(
    new TextDecoder().decode(FileUtils.base64toBytes(call[0].data)),
  );
  expect(exported.map((item: { title?: string }) => item.title)).toEqual(["Archive A"]);
  expect(share).toHaveBeenCalledWith({
    title: call[0].path.split("/").pop(),
    text: call[0].path.split("/").pop(),
    url: "file:///cache/export",
  });
  expect(url).not.toHaveBeenCalled();
  expect(document.querySelector(".dialog .notice")?.textContent)
    .toBe(fileExportMessage("zh_cn", { status: "shared" }, {
      kind: "all-labels",
      count: 1,
      skipped: 0,
    }));
});

it("awaits native JSON export and reports the system share result in the live language", async () => {
  const { writeFile } = useNativeExport();
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
  await pressEditorButton("Library");

  await pressEditorButton("Export JSON");
  await vi.waitFor(() => expect(writeFile).toHaveBeenCalledOnce());
  expect(url).not.toHaveBeenCalled();
  const notice = document.querySelector(".dialog .notice")?.textContent ?? "";
  expect(notice).toContain("系统分享");
  expect(notice).not.toContain("已下载");

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  const english = document.querySelector(".dialog .notice")?.textContent ?? "";
  expect(english).toContain("system share sheet");
  expect(english).not.toContain("downloaded");
});

it("awaits native PNG sharing with the encoded bytes and a safe title path", async () => {
  const { writeFile, share } = useNativeExport();
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
    callback(new Blob(["native-png"], { type: "image/png" }));
  });
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
  await pressEditorButton("Library");

  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(writeFile).toHaveBeenCalledOnce());
  const call = writeFile.mock.calls[0] as unknown as [{ path: string; data: string }];
  expect(call[0].path).toMatch(/^labeldesk-exports\/[^/]+\/(label_\d+|Untitled)\.png$/);
  expect(call[0].path.split("/").pop()).toMatch(/^(label_\d+|Untitled)\.png$/);
  expect(new TextDecoder().decode(FileUtils.base64toBytes(call[0].data))).toBe("native-png");
  expect(share).toHaveBeenCalledOnce();
  expect(url).not.toHaveBeenCalled();
  expect(document.querySelector(".dialog .notice")?.textContent ?? "").toContain("系统分享");
});

it("refreshes a stale card instead of downloading the wrong archive", async () => {
  localStorage.setItem("saved_label_4243_0_archive", JSON.stringify({
    canvas: { version: "7.4.0", objects: [] },
    label: { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    title: "Old archive",
    timestamp: 4243,
  }));
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unexpected");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Library");
  const card = await vi.waitFor(() => {
    const node = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Old archive"));
    expect(node).toBeTruthy();
    return node!;
  });

  const replacement = JSON.stringify({
    canvas: { version: "7.4.0", objects: [] },
    label: { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    title: "Updated archive",
    timestamp: 4243,
  });
  localStorage.setItem("saved_label_4243_0_archive", replacement);
  const draft = CanvasUtils.serializeCanvas(canvas);
  card.querySelector<HTMLButtonElement>("button.backup")!.click();
  await settle();

  expect(url).not.toHaveBeenCalled();
  expect(document.querySelector(".dialog .error")?.textContent).toBe(libraryText.zh_cn.backupChanged);
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")?.textContent).toContain("Updated archive"));
  expect(localStorage.getItem("saved_label_4243_0_archive")).toBe(replacement);

  // Switching the live language re-renders the failure sentence in place;
  // it must not refresh the library, discard the draft or lose the hint.
  const loadLabels = vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated");
  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(loadLabels).not.toHaveBeenCalled();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  expect(document.querySelector(".dialog .error")?.textContent).toBe(libraryText.en.backupChanged);
  expect(document.querySelector(".dialog .card")?.textContent).toContain("Updated archive");
  expect(document.querySelector(".dialog .card button.backup")?.textContent?.trim())
    .toBe(libraryText.en.backup);
  expect(url).not.toHaveBeenCalled();

  // Closing and reopening clears the old hint instead of carrying it over.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  expect(document.querySelector(".dialog")).toBeNull();
  await pressEditorButton("Library");
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  expect(document.querySelector(".dialog .error")).toBeNull();
});

it("keeps a card backup's raw failure detail readable when the interface language changes", async () => {
  localStorage.setItem("saved_label_4244_0_archive", JSON.stringify({
    canvas: { version: "7.4.0", objects: [] },
    label: { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    title: "Download failure",
    timestamp: 4244,
  }));
  const url = vi.spyOn(URL, "createObjectURL");
  await pressEditorButton("Library");
  const card = await vi.waitFor(() => {
    const node = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Download failure"));
    expect(node).toBeTruthy();
    return node!;
  });
  const detail = "Label JSON is larger than 16 MB";
  vi.spyOn(FileUtils, "saveLabelAsJson").mockImplementationOnce(() => {
    throw new Error(detail);
  });
  card.querySelector<HTMLButtonElement>("button.backup")!.click();
  await settle();

  expect(url).not.toHaveBeenCalled();
  expect(document.querySelector(".dialog .error")?.textContent)
    .toBe(libraryText.zh_cn.backupFailed(detail));

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(document.querySelector(".dialog .error")?.textContent)
    .toBe(libraryText.en.backupFailed(detail));
});

it("localizes an oversized share link with exact values and keeps the draft and batch selection", async () => {
  await pressEditorButton("Data");
  await click(".manual");
  const csv = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  csv.value = "Item,Quantity\nA,2";
  csv.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  await pressEditorButton(activeDataDialog().done);

  await pressEditorButton("Library");
  const draft = CanvasUtils.serializeCanvas(canvas);
  await click(".export-trigger");
  await click('[data-library-more="copy-link"]');
  const include = document.querySelector<HTMLInputElement>(".attachment-dialog .include input")!;
  expect(include.disabled).toBe(false);
  include.checked = true;
  include.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();

  vi.spyOn(FileUtils, "makeLabelUrl").mockRejectedValueOnce(new LibraryProblemError(
    "Label data size > 2MB",
    {
      code: "link-too-large",
      byteLength: 2_270_026,
      maximumBytes: 2 * 1024 * 1024,
      detail: "Label data size > 2MB",
    },
  ));
  await click(".attachment-dialog .primary");
  const shown = () => document.querySelector(".dialog .error")?.textContent ?? "";
  expect(shown()).toContain("2,270,026");
  expect(shown()).toContain("2,097,152");
  expect(shown()).toMatch(/批量数据/);
  expect(shown()).toContain("Label data size > 2MB");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  expect(document.querySelector(".attachment-dialog")).toBeNull();

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(shown()).toContain("2,270,026");
  expect(shown()).toContain("2,097,152");
  expect(shown()).toMatch(/share limit/);
  expect(shown()).toContain("Label data size > 2MB");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  expect(document.querySelector(".attachment-dialog")).toBeNull();
  await click(".export-trigger");
  await click('[data-library-more="copy-link"]');
  expect(document.querySelector<HTMLInputElement>(".attachment-dialog input")!.checked).toBe(false);
});

it("localizes an oversized raster import with exact dimensions, limits, path and original validation", async () => {
  const before = CanvasUtils.serializeCanvas(canvas);
  const beforeChip = chip();
  const bad = structuredClone(target);
  bad.label.size = { width: 8000, height: 8000 };

  await pressEditorButton("Library");
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(bad));
  await pressEditorButton("Import label");
  await settle();

  const shown = () => document.querySelector(".dialog .error")?.textContent ?? "";
  expect(shown()).toContain("8000 × 8000");
  expect(shown()).toContain("64,000,000");
  expect(shown()).toContain("50,000,000");
  expect(shown()).toContain("label.size");
  expect(shown()).toContain("Label raster 8000 × 8000 exceeds the 50,000,000 pixel limit.");
  expect(shown()).toMatch(/超过/);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(chip()).toBe(beforeChip);

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(shown()).toContain("8000 × 8000");
  expect(shown()).toContain("64,000,000");
  expect(shown()).toContain("50,000,000");
  expect(shown()).toContain("label.size");
  expect(shown()).toMatch(/above the/);
  expect(shown()).toContain("Label raster 8000 × 8000 exceeds the 50,000,000 pixel limit.");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
});

it("localizes an invalid embedded font with its family and native failure name without replacing the document", async () => {
  const { gzipSync } = await import("node:zlib");
  const before = CanvasUtils.serializeCanvas(canvas);
  const beforeChip = chip();
  const damaged = {
    ...target,
    title: "Offline damaged font",
    canvas: {
      ...target.canvas,
      objects: [{
        type: "Textbox",
        text: "FONT",
        fontFamily: "Offline Fixture Font",
        left: 10,
        top: 10,
        width: 100,
      }],
    },
    fonts: [{
      family: "Offline Fixture Font",
      mimeType: "font/woff2",
      gzippedDataB64: gzipSync("invalid WOFF").toString("base64"),
    }],
  };
  vi.stubGlobal("FontFace", class {
    constructor(public family: string, public data: unknown) {}
    async load() {
      throw new DOMException("Invalid font data in ArrayBuffer.", "InvalidStateError");
    }
  });
  try {
    await pressEditorButton("Library");
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(damaged));
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await vi.waitFor(() => expect(document.querySelector(".dialog .error")).toBeTruthy());

    const shown = () => document.querySelector(".dialog .error")?.textContent ?? "";
    expect(shown()).toContain("Offline Fixture Font");
    expect(shown()).toContain("InvalidStateError: Invalid font data in ArrayBuffer.");
    expect(shown()).toMatch(/随附字体/);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(chip()).toBe(beforeChip);

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(shown()).toContain("Offline Fixture Font");
    expect(shown()).toContain("InvalidStateError: Invalid font data in ArrayBuffer.");
    expect(shown()).toMatch(/embedded font/);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the staged embedded-font failure and native detail through rollback", async () => {
  const { gzipSync } = await import("node:zlib");
  const before = CanvasUtils.serializeCanvas(canvas);
  const beforeChip = chip();
  const staged = {
    ...target,
    title: "Staged font load failure",
    canvas: {
      ...target.canvas,
      objects: [{
        type: "Textbox",
        text: "FONT",
        fontFamily: "仓库 Fixture Font",
        left: 10,
        top: 10,
        width: 100,
      }],
    },
    fonts: [{
      family: "仓库 Fixture Font",
      mimeType: "font/woff2",
      gzippedDataB64: gzipSync("staged font payload").toString("base64"),
    }],
  };
  // The file passes the temporary preflight load, then the staged installation
  // rejects: the exact browser case where the raw native cause used to be
  // replaced by the generic open failure.
  let loads = 0;
  vi.stubGlobal("FontFace", class {
    constructor(public family: string, public data: unknown) {}
    async load() {
      if (++loads === 1) return this;
      throw new DOMException("staged fixture detail", "NetworkError");
    }
  });
  Object.assign(document.fonts, { add() {}, delete() {} });
  const { fontLoadErrors } = await import("./stores");
  const { syncUserFonts } = await import("./utils/font_utils");
  try {
    await pressEditorButton("Library");
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(staged));
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await vi.waitFor(() => expect(document.querySelector(".dialog .error")).toBeTruthy());

    const shown = () => document.querySelector(".dialog .error")?.textContent ?? "";
    expect(loads).toBeGreaterThan(1);
    expect(shown()).toContain("仓库 Fixture Font");
    expect(shown()).toContain("NetworkError: staged fixture detail");
    expect(shown()).toMatch(/随附字体/);
    // The staged cause reaches the UI, not the generic open failure or the
    // typed error's wrapper text.
    expect(shown()).not.toContain("无法打开标签");
    expect(shown()).not.toContain("EmbeddedFontError");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(chip()).toBe(beforeChip);

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(shown()).toContain("仓库 Fixture Font");
    expect(shown()).toContain("NetworkError: staged fixture detail");
    expect(shown()).toMatch(/embedded font/);
    expect(shown()).not.toContain("could not be opened");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  } finally {
    fontLoadErrors.set([]);
    await syncUserFonts([]);
    vi.unstubAllGlobals();
  }
});

it("localizes a schema-rejected embedded font with its family and full validation diagnostics", async () => {
  const before = CanvasUtils.serializeCanvas(canvas);
  const beforeChip = chip();
  const damaged = {
    ...target,
    title: "Invalid embedded font payload",
    canvas: {
      ...target.canvas,
      objects: [{
        type: "Textbox",
        text: "FONT",
        fontFamily: "仓库 Fixture Font",
        left: 10,
        top: 10,
        width: 100,
      }],
    },
    fonts: [{
      family: "仓库 Fixture Font",
      mimeType: "font/woff2",
      gzippedDataB64: "broken!",
    }],
  };
  await pressEditorButton("Library");
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(damaged));
  await pressEditorButton("Import label");
  if (document.querySelector(discard)) await click(discard);
  await vi.waitFor(() => expect(document.querySelector(".dialog .error")).toBeTruthy());

  const shown = () => document.querySelector(".dialog .error")?.textContent ?? "";
  // This archive is rejected by the schema before any temporary FontFace is
  // created; it must still surface the same localized embedded-font failure,
  // with the raw family and the complete original issue path/diagnostic.
  expect(shown()).toContain("仓库 Fixture Font");
  expect(shown()).toMatch(/随附字体/);
  expect(shown()).toContain("fonts[0].gzippedDataB64");
  expect(shown()).toContain("Invalid string: must match pattern");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(chip()).toBe(beforeChip);

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(shown()).toContain("仓库 Fixture Font");
  expect(shown()).toMatch(/embedded font/);
  expect(shown()).toContain("fonts[0].gzippedDataB64");
  expect(shown()).toContain("Invalid string: must match pattern");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
});

it("localizes browser storage quota failures for save and default without partial data", async () => {
  const existing = ExportedLabelTemplateSchema.parse({
    ...target,
    title: "Existing quota label",
    timestamp: 111,
  });
  expect(LocalStoragePersistence.saveLabels([existing]).otherErrors).toEqual([]);
  const savedKeys = () => Array.from(
    { length: localStorage.length },
    (_, index) => localStorage.key(index)!,
  ).filter(key => key.startsWith("saved_label_"));
  const existingKey = savedKeys()[0];
  const existingRaw = localStorage.getItem(existingKey);
  const originalSetItem = localStorage.setItem;
  let quotaKeys = (key: string) => key.startsWith("saved_label_");
  const setItemSpy = vi.spyOn(localStorage, "setItem").mockImplementation(
    function (this: Storage, key, value) {
      if (quotaKeys(key)) {
        throw new DOMException("Setting the value exceeded the quota.", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    },
  );
  try {
    await click(".save-button");
    setSaveName("仓库测试 / Quota fixture");
    const name = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
    const options = () => Array.from(document.querySelectorAll<HTMLInputElement>(".save-dialog input[type=checkbox]"), box => box.checked);
    const before = options();
    await click(".save-dialog .submit");
    const shown = () => document.querySelector(".save-dialog [role=alert], .dialog .error")?.textContent ?? "";
    expect(shown()).toMatch(/存储空间已满/);
    expect(shown()).toContain("QuotaExceededError: Setting the value exceeded the quota.");
    expect(shown()).toMatch(/保持原页打开/);
    expect(shown()).toMatch(/目标归档卡片上点“备份”/);
    expect(shown()).toMatch(/核对下载文件[^。]*只删除不再需要的已存标签/);
    expect(shown()).toMatch(/无需清除此站点的全部数据/);
    expect(name.value).toBe("仓库测试 / Quota fixture");
    expect(options()).toEqual(before);
    expect(savedKeys()).toEqual([existingKey]);
    expect(localStorage.getItem(existingKey)).toBe(existingRaw);

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(shown()).toMatch(/storage for this site is full/);
    expect(shown()).toContain("QuotaExceededError: Setting the value exceeded the quota.");
    expect(shown()).toMatch(/Keep the original page open/);
    expect(shown()).toMatch(/“Backup” on the target archive card/);
    expect(shown()).toMatch(/Check the downloaded file[^.]*delete only saved labels you no longer need/);
    expect(shown()).toMatch(/Clearing all data for this site is not required/);
    await click(".save-dialog .dialog-close");
    await pressEditorButton("Library");
    const existingDefault = JSON.stringify(target);
    localStorage.setItem("default_template", existingDefault);
    quotaKeys = key => key === "default_template";
    await pressEditorButton("Set current as default");
    if (document.querySelector(discard)) await click(discard);
    await vi.waitFor(() => expect(shown()).toMatch(/default template could not be saved/));
    expect(shown()).toContain("QuotaExceededError: Setting the value exceeded the quota.");
    expect(localStorage.getItem("default_template")).toBe(existingDefault);
    expect(document.querySelector(".save-row")).toBeNull();
    expect(savedKeys()).toEqual([existingKey]);
    expect(localStorage.getItem(existingKey)).toBe(existingRaw);

    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(shown()).toMatch(/默认标签/);
    expect(shown()).toMatch(/存储空间已满/);
    expect(shown()).toContain("QuotaExceededError: Setting the value exceeded the quota.");
    expect(shown()).toMatch(/当前草稿保留/);
    expect(shown()).toMatch(/无需清除此站点的全部数据/);
    expect(localStorage.getItem("default_template")).toBe(existingDefault);

    // The same draft can be saved once the storage pressure is gone.
    quotaKeys = () => false;
    await click(".dialog .x");
    await click(".save-button");
    expect(document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!.value).toBe("仓库测试 / Quota fixture");
    expect(options()).toEqual(before);
    await click(".save-dialog .submit");
    await pressEditorButton("Library");
    await vi.waitFor(() => expect(
      [...document.querySelectorAll<HTMLElement>(".dialog .card")]
        .some(card => card.textContent?.includes("仓库测试 / Quota fixture")),
    ).toBe(true));
    expect(localStorage.getItem(existingKey)).toBe(existingRaw);
  } finally {
    setItemSpy.mockRestore();
  }
});

it("identifies a paper, a one-label backup and an editable label through the same import button", async () => {
  const draft = CanvasUtils.serializeCanvas(canvas);
  // The DOM shim does not decode PNGs. Exercise real paper validation and storage.
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAYAAAD+Bd/7AAAAIklEQVR4AWPk8Un6z4AHMDEQAEwMBAATAwHAxEAAMDEQAABUyQHFbgcJ3QAAAABJRU5ErkJggg==";
  const paper = {
    ...inspectPng(Uint8Array.from(atob(image), c => c.charCodeAt(0))),
    version: 1, name: "Test stock", source: "stock.png", widthMm: 32, heightMm: 24,
    cornerRadiusMm: 3.5, edge: "manual", shape: "rounded_rect",
  };
  const sheet = { format: "niimdesk-paper", version: 1, paper, png: PNG_PREFIX + image };
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
    Object.defineProperties(this, { naturalWidth: { value: 8 }, naturalHeight: { value: 6 } });
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(sheet.png);
  const pick = vi.spyOn(FileUtils, "pickAndReadSingleTextFile")
    .mockResolvedValueOnce(JSON.stringify(sheet))
    .mockResolvedValueOnce(JSON.stringify([target]))
    .mockResolvedValueOnce(JSON.stringify(target));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  const feedback = () => document.querySelector(".library-modal .notice")?.textContent;
  await vi.waitFor(() => expect(feedback()).toContain(activeLibrary().paperImported));
  const saved = LocalStoragePersistence.loadLabels();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({
    label: { preprint: paper }, preprintPng: sheet.png, canvas: { objects: [] },
  });
  await pressEditorButton("Import label");
  await vi.waitFor(() => expect(feedback()).toContain(activeLibrary().listImported(1)));
  expect(LocalStoragePersistence.loadLabels().map(t => t.title).sort()).toEqual(["TargetABC", "Test stock"]);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  expect(hasUnsavedChanges()).toBe(true);
  await pressEditorButton("Import label");
  await vi.waitFor(() => expect(document.querySelector(discard)).toBeTruthy());
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  await click(discard);
  await vi.waitFor(() => expect(chip()).toContain(target.title));
  expect(canvas.getObjects()).toHaveLength(1);
  expect(LocalStoragePersistence.loadLabels()).toHaveLength(2);
  expect(pick.mock.calls).toEqual([["json"], ["json"], ["json"]]);
});

it("keeps the library and draft intact on an invalid paper, a damaged backup and cancellation", async () => {
  const draft = CanvasUtils.serializeCanvas(canvas);
  const broken = { format: "niimdesk-paper", version: 1 };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile")
    .mockResolvedValueOnce(JSON.stringify(broken))
    .mockResolvedValueOnce(JSON.stringify([target, broken]))
    .mockResolvedValueOnce(null);
  await pressEditorButton("Library");
  const error = () => document.querySelector(".library-modal .error")?.textContent;
  await pressEditorButton("Import label");
  await vi.waitFor(() => expect(error()).toContain(".paper.json"));
  await pressEditorButton("Import label");
  await vi.waitFor(() => expect(error()).toContain("2"));
  await pressEditorButton("Import label");
  expect(error()).toBeUndefined();
  expect(document.querySelector(".library-modal .notice, .replace-danger")).toBeNull();
  expect(LocalStoragePersistence.loadLabels()).toHaveLength(0);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  expect(hasUnsavedChanges()).toBe(true);
});

it("localizes the library, its confirmation and import feedback without resetting the draft", async () => {
  await pressEditorButton("Library");
  await vi.waitFor(() => expect(document.querySelector(".dialog")).toBeTruthy());

  const draft = CanvasUtils.serializeCanvas(canvas);
  expect(document.querySelector(".dlg-head b")?.textContent).toBe(libraryText.zh_cn.title);
  expect(document.querySelector(".export-trigger")?.textContent.trim()).toBe(libraryText.zh_cn.exportCurrent);
  expect(document.querySelector(".btn.save, .dialog .name")).toBeNull();

  // Switching languages must preserve the list and draft.
  const loadLabels = vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated");
  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(loadLabels).not.toHaveBeenCalled();
  expect(document.querySelector(".dlg-head b")?.textContent).toBe(libraryText.en.title);
  expect(document.querySelector(".export-trigger")?.textContent.trim()).toBe(libraryText.en.exportCurrent);
  expect(document.querySelector(".btn.save, .dialog .name")).toBeNull();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);

  // An existing default makes the action ask before replacing it.
  localStorage.setItem("default_template", JSON.stringify(target));
  await pressEditorButton("Set current as default");
  expect(document.querySelector(".replace-dialog h3")?.textContent)
    .toBe(replacePromptText.en.title("set-default"));
  expect(document.querySelector(".replace-secondary")?.textContent?.trim())
    .toBe(replacePromptText.en.cancel("set-default"));
  document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
  await settle();

  localStorage.setItem("locale", "zh_cn");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
  await settle();
  expect(document.querySelector(".dlg-head b")?.textContent).toBe(libraryText.zh_cn.title);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
  await pressEditorButton("Set current as default");
  expect(document.querySelector(".replace-dialog h3")?.textContent)
    .toBe(replacePromptText.zh_cn.title("set-default"));
  expect(document.querySelector(".replace-secondary")?.textContent?.trim())
    .toBe(replacePromptText.zh_cn.cancel("set-default"));
  document.querySelector<HTMLButtonElement>(".replace-secondary")!.click();
  await settle();

  // A rejected import keeps the picked file name and raw reason inside the
  // localized sentence, and the displayed failure also follows a later switch.
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockRejectedValueOnce(
    new ImportFileError("Only json allowed", {
      code: "wrong-extension",
      name: "车间数据.txt",
      expected: ".json",
    }),
  );
  await pressEditorButton("Import label");
  await settle();
  const expectedZh = libraryText.zh_cn.problem({
    code: "import-file",
    problem: { code: "wrong-extension", name: "车间数据.txt", expected: ".json" },
  });
  expect(document.querySelector(".dialog .error")?.textContent).toBe(expectedZh);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(document.querySelector(".dialog .error")?.textContent)
    .toBe(libraryText.en.problem({
      code: "import-file",
      problem: { code: "wrong-extension", name: "车间数据.txt", expected: ".json" },
    }));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(draft);
});

it("keeps a native read error's name and message through localized library import feedback", async () => {
  await pressEditorButton("Library");
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockRejectedValueOnce(
    new DOMException("fixture diagnostic 127", "NotReadableError"),
  );
  await pressEditorButton("Import label");
  await settle();

  const shown = () => document.querySelector(".dialog .error")?.textContent ?? "";
  expect(shown()).toContain("NotReadableError: fixture diagnostic 127");
  expect(shown()).toMatch(/无法导入标签/);

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(shown()).toContain("NotReadableError: fixture diagnostic 127");
  expect(shown()).toMatch(/Could not import the label/);
});

it("keeps a literal Untitled employee title through reopen, default save and export", async () => {
  const saved = ExportedLabelTemplateSchema.parse({
    ...target,
    title: "Untitled",
    timestamp: 4245,
  });
  expect(LocalStoragePersistence.saveLabels([saved])).toEqual({ zodErrors: [], otherErrors: [] });
  await pressEditorButton("Library");
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".thumb");
  await click(discard);

  // Reopening a saved literal title is clean and stays the employee's title,
  // not the localized automatic placeholder.
  expect(chip()).toContain("Untitled");
  expect(chip()).not.toContain(activeTopbar().untitled);
  expect(hasUnsavedChanges()).toBe(false);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(false);

  await pressEditorButton("Library");
  expect(document.querySelector(".dialog .name")).toBeNull();
  await pressEditorButton("Set current as default");
  await vi.waitFor(() => expect(localStorage.getItem("default_template")).toBeTruthy());
  expect(JSON.parse(localStorage.getItem("default_template")!).title).toBe("Untitled");

  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:literal-untitled");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Export JSON");
  await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());
  const exported = JSON.parse(await (url.mock.lastCall![0] as Blob).text());
  expect(exported.title).toBe("Untitled");

  // The copied share link carries the same archived title.
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { copied.push(text); } },
  });
  try {
    await pressEditorButton("Copy link");
    await vi.waitFor(() => expect(copied).toHaveLength(1));
    const encoded = copied[0].split("#load=")[1];
    expect(encoded).toBeTruthy();
    const json = new TextDecoder().decode(
      await FileUtils.decompressData(FileUtils.base64toBytes(encoded)),
    );
    expect(JSON.parse(json).title).toBe("Untitled");
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("leaves an automatic untitled document blank in the library and untitled on export", async () => {
  await pressEditorButton("Library");
  expect(document.querySelector(".dialog .name")).toBeNull();

  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:automatic-untitled");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Export JSON");
  await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());
  const exported = JSON.parse(await (url.mock.lastCall![0] as Blob).text());
  expect(exported.title).toBeUndefined();

  await pressEditorButton("Set current as default");
  await vi.waitFor(() => expect(localStorage.getItem("default_template")).toBeTruthy());
  expect(JSON.parse(localStorage.getItem("default_template")!).title).toBeUndefined();
});

it("restores the exact geometry of a scaled selection through Top, history and a failed open", async () => {
  const objects = [
    { type: "Rect", left: 30, top: 100, width: 31, height: 26, angle: 14, scaleX: 1.5 },
    { type: "Circle", left: 175, top: 35, radius: 16 },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(
    JSON.stringify({ ...target, canvas: { ...target.canvas, objects } }),
  );
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  // A saved rectangle keeps the authored width/height/scale relation; folding
  // it into rounded integers also changed the scaled pen.
  expect(canvas.item(0)).toMatchObject({ width: 31, height: 26, scaleX: 1.5, scaleY: 1 });
  key("a");
  await settle();
  const selection = canvas.getActiveObject() as ActiveSelection;
  const corner = selection.oCoords.br.scalarMultiply(canvas.getRetinaScaling());
  const start = { clientX: corner.x, clientY: corner.y, bubbles: true, button: 0, shiftKey: true };
  const end = { ...start, clientX: corner.x + 38, clientY: corner.y - 16 };
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { ...start, buttons: 1 }));
  document.dispatchEvent(new MouseEvent("mousemove", { ...end, buttons: 1 }));
  document.dispatchEvent(new MouseEvent("mouseup", end));
  await settle();
  expect(Math.abs(selection.scaleX - selection.scaleY)).toBeGreaterThan(0.01);
  const geometry = () => CanvasUtils.serializeCanvas(canvas, "artwork").objects;
  const before = geometry();
  await pressEditButton(activeProps().alignObjectsAction(activeProps().align.top));
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  const aligned = geometry();
  const edges = () => canvas.getObjects().map(object => object.getBoundingRect().top);
  const alignedEdges = edges();
  expect(alignedEdges[1]).toBeCloseTo(alignedEdges[0], 9);
  await click(undo);
  expect(geometry()).toEqual(before);
  await click(redo);
  expect(geometry()).toEqual(aligned);
  expect(edges()).toEqual(alignedEdges);

  await openTarget("json");
  vi.spyOn(FileUtils, "loadCanvasState").mockRejectedValueOnce(new Error("interrupted file load"));
  await click(discard);
  expect(geometry()).toEqual(aligned);
  expect(edges()).toEqual(alignedEdges);
});

it("defers the narrow properties sheet until the canvas press gesture ends", async () => {
  const restore = await useNarrowProperties();
  try {
    canvas.discardActiveObject();
    canvas.renderAll();
    await settle();
    const panel = document.querySelector(".props")!;
    const head = document.querySelector<HTMLButtonElement>("button.p-head")!;
    expect(panel.classList.contains("collapsed")).toBe(true);

    const circle = canvas.getObjects().find(object => object.type === "circle")!;
    const center = circle.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
    const press = { clientX: center.x, clientY: center.y, bubbles: true, button: 0 };
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { ...press, buttons: 1 }));
    await settle();
    expect(canvas.getActiveObject()).toBe(circle);
    // Selecting on press may not resize the editor while the pointer is held:
    // the canvas origin would move under the drag.
    expect(panel.classList.contains("collapsed")).toBe(true);
    expect(head.getAttribute("aria-expanded")).toBe("false");

    document.dispatchEvent(new MouseEvent("mousemove", { ...press, clientX: center.x + 20, buttons: 1 }));
    await settle();
    expect(panel.classList.contains("collapsed")).toBe(true);

    document.dispatchEvent(new MouseEvent("mouseup", { ...press, clientX: center.x + 20, buttons: 0 }));
    await settle();
    expect(panel.classList.contains("collapsed")).toBe(false);
    expect(head.getAttribute("aria-expanded")).toBe("true");
  } finally {
    await restore();
  }
});

it("keeps a manually collapsed properties sheet through a drag of the same selection", async () => {
  const restore = await useNarrowProperties();
  try {
    const panel = document.querySelector(".props")!;
    const head = document.querySelector<HTMLButtonElement>("button.p-head")!;
    const circle = canvas.getActiveObject()!;
    expect(panel.classList.contains("collapsed")).toBe(false);
    head.click();
    await settle();
    expect(panel.classList.contains("collapsed")).toBe(true);

    const center = circle.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
    const press = { clientX: center.x, clientY: center.y, bubbles: true, button: 0 };
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { ...press, buttons: 1 }));
    document.dispatchEvent(new MouseEvent("mousemove", { ...press, clientX: center.x + 20, buttons: 1 }));
    document.dispatchEvent(new MouseEvent("mouseup", { ...press, clientX: center.x + 20, buttons: 0 }));
    await settle();
    expect(canvas.getActiveObject()).toBe(circle);
    // Releasing a drag of the same selection is not a new selection.
    expect(panel.classList.contains("collapsed")).toBe(true);
    expect(head.getAttribute("aria-expanded")).toBe("false");
  } finally {
    await restore();
  }
});

it.each([1e-17, 2 ** -30])("branches history only for an effective subpixel Top move (%s)", async delta => {
  const objects = [0, delta].map((top, i) => ({
    type: "Rect", width: 24, height: 12, top, left: i * 100,
  }));
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(
    JSON.stringify({ ...target, canvas: { ...target.canvas, objects } }),
  );
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const positions = () => CanvasUtils.serializeCanvas(canvas).objects.map(({ left, top }) => [left, top]);
  async function selectAndNudge() {
    key("a");
    await settle();
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    await settle();
  }
  await selectAndNudge();
  await click(undo);
  expect(button(redo).disabled).toBe(false);
  key("a");
  await settle();
  await pressEditButton(activeProps().alignObjectsAction(activeProps().align.top));
  if (delta === 1e-17) {
    expect(positions()).toEqual([[0, 0], [100, delta]]);
    expect(button(redo).disabled).toBe(false);
    await click(redo);
    expect(positions()).toEqual([[1, 0], [101, delta]]);
    return;
  }
  expect(positions()).toEqual([[0, 0], [100, 0]]);
  expect(button(redo).disabled).toBe(true);
  await click(undo);
  expect(positions()).toEqual([[0, 0], [100, delta]]);
  await click(redo);
  await selectAndNudge();
  const moved = positions();
  expect(moved).toEqual([[1, 0], [101, 0]]);
  await click(undo);
  key("a");
  await settle();
  await pressEditButton(activeProps().alignObjectsAction(activeProps().align.top));
  await click(redo);
  expect(positions()).toEqual(moved);
});

it("paints the selected artwork and its color mirror in document coordinates for PNG", async () => {
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, label: { ...target.label, size: { width: 100, height: 64 }, split: "vertical", mirror: "flip" },
    canvas: { ...target.canvas, objects: [
      { type: "Rect", width: 10, height: 8, left: 20, top: 14, angle: 25, fill: "teal" },
      { type: "Circle", radius: 4, left: 12, top: 29 },
    ] },
  })]);
  await openTarget("library");
  await click(discard);
  key("a");
  await settle();
  const selection = canvas.getActiveObject();
  expect(selection).toBeInstanceOf(ActiveSelection);

  const painted = new Map<HTMLCanvasElement, number[][]>();
  const render = Rect.prototype.render;
  vi.spyOn(Rect.prototype, "render").mockImplementation(function (this: Rect, ctx) {
    if (this.fill === "teal") {
      const { a, b, c, d, e, f } = ctx.getTransform();
      const placement = util.multiplyTransformMatrices([a, b, c, d, e, f], this.calcTransformMatrix());
      const { translateX, translateY, angle } = util.qrDecompose(placement);
      const marks = painted.get(ctx.canvas) ?? [];
      marks.push([translateX, translateY, (angle + 360) % 360]);
      painted.set(ctx.canvas, marks);
    }
    render.call(this, ctx);
  });
  let encoded: HTMLCanvasElement | undefined;
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    encoded = this;
    return "data:image/png;base64,AA==";
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, report) {
    encoded = this;
    report(new Blob(["encoded"], { type: "image/png" }));
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:png");
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Library");
  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(painted.get(encoded!)).toEqual([[20, 14, 25], [80, 50, expect.closeTo(205, 10)]]);
  expect([encoded!.width, encoded!.height]).toEqual([100, 64]);
  expect(canvas.getActiveObject()).toBe(selection);
});

it("rejects an incomplete PNG and allows retry without disturbing the editor", async () => {
  const active = canvas.getActiveObject();
  const before = CanvasUtils.serializeCanvas(canvas);
  const title = chip();
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:png");
  const link = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(report => {
    report(new Blob(["encoded"], { type: "image/png" }));
  });
  await pressEditorButton("Library");
  vi.spyOn(Rect, "fromObject").mockRejectedValueOnce(new Error("incomplete PNG scene"));
  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(document.querySelector(".dialog .error")?.textContent).toMatch(/PNG/));
  expect(encode).not.toHaveBeenCalled();
  expect(link).not.toHaveBeenCalled();

  encode.mockImplementationOnce(report => report(null));
  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(document.querySelector(".dialog .error")?.textContent).toContain("encode"));
  expect(url).not.toHaveBeenCalled();
  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(link).toHaveBeenCalledTimes(1));
  expect((url.mock.lastCall![0] as Blob).type).toBe("image/png");
  expect(canvas.getActiveObject()).toBe(active);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(chip()).toBe(title);
});

it("keeps a PNG failure in the originating library even when saved labels refresh", async () => {
  const report: BlobCallback[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => { report.push(callback); });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const active = canvas.getActiveObject();
  const documentBefore = CanvasUtils.serializeCanvas(canvas);
  const history = () => [button(undo).disabled, button(redo).disabled];
  const historyBefore = history();

  await pressEditorButton("Library");
  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(report).toHaveLength(1));
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify([target]));
  await pressEditorButton("Import label");
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  report[0](null);
  await vi.waitFor(() => expect(document.querySelector(".dialog .error")?.textContent).toContain("encode"));

  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(report).toHaveLength(2));
  await click(".dialog .x");
  await pressEditorButton("Library");
  await pressEditorButton("Export PNG");
  await vi.waitFor(() => expect(report).toHaveLength(3));
  report[1](null);
  await settle();
  expect(document.querySelector(".dialog .error")).toBeNull();
  await click(".dialog .export-trigger");
  const exportButton = button('[data-library-more="export-png"]');
  expect(exportButton.disabled).toBe(true);
  expect(download).not.toHaveBeenCalled();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:png");
  report[2](new Blob(["encoded"], { type: "image/png" }));
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  await click(".dialog .x");
  expect(canvas.getActiveObject()).toBe(active);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(documentBefore);
  expect(history()).toEqual(historyBefore);
});

async function dragLayer(object: FabricObject) {
  const at = object.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const el = canvas.upperCanvasEl;
  const start = contact(9, el, at.x, at.y);
  const end = contact(9, el, at.x + 16, at.y + 8);
  dispatchTouch("touchstart", el, [start], [start]);
  dispatchTouch("touchmove", el, [end], [end]);
  dispatchTouch("touchend", el, [], [end]);
  await settle();
}

it.each(["library", "json"] as const)("keeps a saved layer immovable after opening from %s until explicitly unlocked", async source => {
  await click('[data-tool="rect"]');
  // Put the target on clear paper so a drag cannot hit a different layer below it.
  const x = document.querySelector<HTMLInputElement>("#pp-x")!;
  x.value = "35";
  x.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  await click(editAction("lock"));
  const position = canvas.getObjects().at(-1)!.getXY();
  const savedLayer = { type: "Rect", labelDeskLocked: true, left: position.x, top: position.y };
  await saveAndViewLibrary();
  const stored = LocalStoragePersistence.loadLabels()[0];
  expect(stored.canvas.objects.at(-1)).toMatchObject(savedLayer);
  const savedTypes = types();

  if (source === "library") {
    await click(".thumb");
  } else {
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await pressEditorButton("Export JSON");
    const file = download.mock.lastCall![0] as Blob;
    const bytes = await file.text();
    expect(JSON.parse(bytes).canvas.objects.at(-1)).toMatchObject(savedLayer);
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(bytes);
    await pressEditorButton("Import label");
  }
  await click('[data-zoom="actual"]');
  expect(types()).toEqual(savedTypes);
  const object = canvas.getObjects().at(-1)!;
  const original = position;
  expect(object.getXY()).toEqual(original);
  const beforeDrag = CanvasUtils.serializeCanvas(canvas);
  await dragLayer(object);
  expect(object.getXY()).toEqual(original);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeDrag);
  expect(object).toMatchObject({
    labelDeskLocked: true, selectable: false, evented: false,
    lockMovementX: true, lockMovementY: true, lockRotation: true, lockScalingX: true, lockScalingY: true,
  });
  key("a");
  expect(canvas.getActiveObjects()).not.toContain(object);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  const at = object.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const tap = contact(10, canvas.upperCanvasEl, at.x, at.y);
  dispatchTouch("touchstart", canvas.upperCanvasEl, [tap], [tap]);
  dispatchTouch("touchend", canvas.upperCanvasEl, [], [tap]);
  await settle();
  expect(button(editAction("lock")).textContent).toContain(activeTopbar().unlock);
  await click(editAction("lock"));
  await dragLayer(object);
  expect(object.getXY()).not.toEqual(original);
  expect(canvas.getActiveObject()).toBe(object);
  await click(undo); // undo the drag
  await click(undo); // restore the lock with the former selection index
  const locked = canvas.getObjects().at(-1)!;
  expect(locked.getXY()).toEqual(original);
  expect(locked).toMatchObject({ labelDeskLocked: true, evented: false, selectable: false });
  expect(canvas.getActiveObjects()).not.toContain(locked);
  await click(redo);
  expect(canvas.getObjects().at(-1)).toMatchObject({ labelDeskLocked: false, evented: true, selectable: true });
});

it("restores nested locks and keeps locked children out of the selection after ungroup", async () => {
  const lockedRect = () => new Rect({ width: 24, height: 12 }).set({ labelDeskLocked: true });
  const inner = new Group([lockedRect(), new Rect({ width: 20, height: 8, left: 40 })]);
  const outer = new Group([inner, lockedRect().set({ left: 80 })]);
  const template = ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects: [outer.toObject()] },
  });
  expect(LocalStoragePersistence.saveLabels([template]).otherErrors).toEqual([]);
  await openTarget("library");
  await click(discard);
  const group = canvas.getObjects()[0] as Group;
  const [nested, sibling] = group.getObjects();
  const [locked, free] = (nested as Group).getObjects();
  expect(locked).toMatchObject({ labelDeskLocked: true, selectable: false, evented: false });
  expect(sibling).toMatchObject({ labelDeskLocked: true, selectable: false, evented: false });
  expect(free.selectable).toBe(true);

  selectObject(object => object.type === "group");
  await settle();
  await pressEditButton(activeProps().ungroup);
  expect(canvas.getActiveObjects()).toEqual([nested]);
  await pressEditButton(activeProps().ungroup);
  expect(canvas.getObjects()).toEqual([locked, free, sibling]);
  expect(canvas.getActiveObjects()).toEqual([free]);
  const positions = canvas.getObjects().map(object => object.getXY());
  key("a");
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  await settle();
  expect(locked.getXY()).toEqual(positions[0]);
  expect(sibling.getXY()).toEqual(positions[2]);
  expect(free.getXY().x).toBe(positions[1].x + 1);
});

it("keeps a locked legacy line at its saved layer index across resizing, load and history", async () => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  const registration = vi.spyOn(canvas, "on");
  for (const width of ["35", "36"]) {
    const input = document.querySelector<HTMLInputElement>("#pp-lw")!;
    input.value = width;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }
  const template = ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects: [
    { type: "Line", x1: 1, y1: 2, x2: 10, y2: 12, name: "Old line", visible: false, labelDeskLocked: true },
    ...target.canvas.objects,
  ] } });
  LocalStoragePersistence.saveLabels([template]);
  await openTarget("library");
  await click(discard);
  const expectLine = () => {
    expect(types()).toEqual(["polyline", "circle"]);
    expect(canvas.getObjects()[0]).toMatchObject({
      name: "Old line", visible: false, labelDeskLocked: true, selectable: false, evented: false,
    });
  };
  expectLine();
  await click('[data-tool="rect"]');
  await click(undo);
  expectLine();
  expect(registration.mock.calls.map(([event]) => event)).not.toContain("object:added");
});

it("edits an ArUco marker from the tool rail and restores its dictionary and ID independently", async () => {
  await click('.tool[data-tool="aruco"]');
  const marker = () => canvas.getObjects().at(-1);
  const change = async (id: string, value: string) => {
    const select = document.querySelector<HTMLSelectElement>(id)!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  expect(marker()).toMatchObject({ type: "arucomarker", dictionary: "4x4", markerId: 5 });
  await change("#pp-aruco-dictionary", "6x6");
  await change("#pp-aruco-id", "49");
  await change("#pp-aruco-id", "50");
  expect(marker()).toMatchObject({ dictionary: "6x6", markerId: 49 });
  await click(undo);
  expect(marker()).toMatchObject({ dictionary: "6x6", markerId: 5 });
  await click(undo);
  expect(marker()).toMatchObject({ dictionary: "4x4", markerId: 5 });
  await click(redo);
  await click(redo);
  expect(marker()).toMatchObject({ dictionary: "6x6", markerId: 49 });
});

it("restores the authored ArUco grid and exact scale after undoing a resize", async () => {
  await click('.tool[data-tool="aruco"]');
  const marker = canvas.getActiveObject()!;
  const scale = 28.5 / 65;
  marker.scale(scale);
  canvas.fire("object:modified", { target: marker });
  await settle();
  const geometry = { width: marker.width, height: marker.height, scaleX: scale, scaleY: scale };
  expect(CanvasUtils.serializeCanvas(canvas).objects.at(-1)).toMatchObject(geometry);
  await click(undo);
  expect(canvas.getObjects().at(-1)).toMatchObject({ width: geometry.width, scaleX: 1 });
  await click(redo);
  expect(canvas.getObjects().at(-1)).toMatchObject(geometry);
});

it("keeps a legacy group's small marker at its drawn size after redoing ungroup", async () => {
  const group = { type: "Group", objects: [
    { type: "ArUcoMarker", dictionary: "6x6", markerId: 49, width: 32, height: 32 },
    { type: "Rect", left: 80, width: 20, height: 20 },
  ] };
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects: [group] },
  })]);
  await openTarget("library");
  await click(discard);
  selectObject(object => object.type === "group");
  await settle();
  await pressEditButton(activeProps().ungroup);
  const expected = { width: 32, height: 32, scaleX: 1, scaleY: 1, markerId: 49 };
  expect(canvas.item(0)).toMatchObject(expected);
  await click(undo);
  expect(canvas.item(0)).toBeInstanceOf(Group);
  await click(redo);
  expect(canvas.item(0)).toMatchObject(expected);
});

it("saves the frame and transform of each group enclosing an ArUco grid", async () => {
  const inner = new Group([new ArUcoMarker(), new Rect({ left: 90, width: 25, height: 15 })]);
  inner.scale(0.43317972350230427);
  const outer = new Group([inner]);
  outer.set({ angle: 32.12345678, scaleY: 1.23456789 });
  canvas.add(outer);
  await settle();
  const saved = CanvasUtils.serializeCanvas(canvas).objects.at(-1);
  expect(saved).toMatchObject({
    width: outer.width, height: outer.height, angle: outer.angle, scaleY: outer.scaleY,
    objects: [{ scaleX: inner.scaleX, scaleY: inner.scaleY }],
  });
});

it("keeps imported anchors through resaving and history while converting legacy scales", async () => {
  const anchor = { left: -10.12345678, top: 32.87654321 };
  const scaled = { ...anchor, width: 23, height: 11, scaleX: 2.3, scaleY: 1.5 };
  const objects = [
    { ...scaled, type: "Rect", labelDeskLocked: true },
    { ...scaled, type: "Barcode", text: "ABC" },
    { ...scaled, type: "QRCode", text: "ABC" },
    { ...scaled, type: "ArUcoMarker", width: 14 },
  ];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
  function checkLayout() {
    const snapshot = CanvasUtils.serializeCanvas(canvas);
    // Rectangles are restored from their serialized geometry. The symbols use
    // their existing legacy size migration and still fold the saved scale.
    expect(snapshot.objects[0]).toMatchObject({
      ...anchor, type: "Rect", width: 23, height: 11, scaleX: 2.3, scaleY: 1.5,
    });
    objects.slice(1).forEach((source, offset) => {
      const index = offset + 1;
      expect(snapshot.objects[index]).toMatchObject({ ...anchor, type: source.type, scaleX: 1, scaleY: 1 });
    });
    expect(canvas.item(0)).toMatchObject({ width: 23, height: 11, scaleX: 2.3, scaleY: 1.5, labelDeskLocked: true });
    expect(canvas.item(1).height).toBe(17);
    expect(canvas.item(2)).toMatchObject({ width: 54, height: 54 });
    expect(canvas.item(3)).toMatchObject({ width: 42, height: 42 });
  }
  checkLayout();
  await click('[data-tool="rect"]');
  await click(undo);
  checkLayout();
  await click(redo);
  checkLayout();
});

it("protects a fractional property edit until saved and reopens its exact position", async () => {
  const label = ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects: [
    { type: "Rect", width: 40, height: 20, left: 98.5, top: 27.5 },
    { type: "Circle", radius: 8, left: 150.5, top: 45.5, labelDeskLocked: true },
  ] } });
  LocalStoragePersistence.saveLabels([label]);
  await openTarget("library");
  await click(discard);
  selectObject(object => object.type === "rect");
  await settle();
  const x = document.querySelector<HTMLInputElement>("#pp-x")!;
  x.value = "12.3125025";
  x.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(hasUnsavedChanges()).toBe(true);
  await openTarget("json");
  await click(".replace-secondary");
  await click(".dialog .x");
  expect(canvas.item(0).left).toBe(98.50002);
  await click(undo);
  expect(canvas.item(0).left).toBe(98.5);
  expect(hasUnsavedChanges()).toBe(false);
  await click(redo);
  expect(hasUnsavedChanges()).toBe(true);
  await saveAndViewLibrary();
  const saved = LocalStoragePersistence.loadLabels().find(label => label.canvas.objects[0].left === 98.50002);
  expect(saved).toBeTruthy();
  await click(".card:has(.editing-badge) .thumb");
  expect(canvas.item(0).left).toBe(98.50002);
  expect(hasUnsavedChanges()).toBe(false);
});

it.each([false, true])("protects a pending linked open when selection includes an actual move: %s", async moved => {
  const label = ExportedLabelTemplateSchema.parse({ ...target, title: "Original", canvas: { ...target.canvas, objects: [
    { type: "Rect", width: 23, height: 11, left: -10.12345678, top: 32.87654321, angle: 37.62458761 },
    { type: "Circle", radius: 14, left: 300.0012345678, top: 98.9654321 },
    { type: "Barcode", text: "5901234123457", fontFamily: "LinkEAN", left: 49, top: 20 },
  ] } });
  LocalStoragePersistence.saveLabels([label]);
  await openTarget("library");
  await click(discard);
  const held = gate();
  const validate = FileUtils.validateCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "validateCanvasState").mockImplementationOnce(async state => {
    await held.pending;
    return validate(state);
  });
  await openTarget("link");
  await click(discard);
  key("a");
  await settle();
  expect(CanvasUtils.serializeCanvas(canvas).objects[0].left).toBe(-10.12345678);
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }));
  CanvasUtils.refreshChangedFonts(canvas, new Set(["linkean"]));
  expect(canvas.item(2).width).toBe(143);
  if (moved) {
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
    await settle();
  }
  held.release();
  await settle();
  if (moved) {
    expect(chip()).toMatch(/^Original ·/);
    expect(hasUnsavedChanges()).toBe(true);
    expect(CanvasUtils.serializeCanvas(canvas).objects[0].left).toBeCloseTo(-9.12345678, 10);
  } else {
    expect(chip()).toMatch(/^TargetABC/);
  }
});

it("distinguishes a precise EAN group move from automatic layout while selected", async () => {
  const label = ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects: [
    { type: "Group", width: 120, height: 65, originX: "left", originY: "top", left: 100.456789, top: 53.25, angle: 17, objects: [
      { type: "Barcode", encoding: "EAN13", text: "5901234123457", height: 60, fontFamily: "AuditEAN" },
      { type: "Rect", left: -25.5, top: 11.5, width: 12, height: 14 },
    ] },
    { type: "Circle", radius: 14, left: -10.12345678, top: 20.5 },
  ] } });
  LocalStoragePersistence.saveLabels([label]);
  await openTarget("library");
  await click(discard);
  const clean = CanvasUtils.serializeCanvas(canvas, "content");
  key("a");
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }));
  CanvasUtils.refreshChangedFonts(canvas, new Set(["auditean"]));
  expect((canvas.item(0) as Group).item(0).width).toBe(143);
  expect(CanvasUtils.serializeCanvas(canvas, "content")).toEqual(clean);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  selectObject(object => object.type === "group");
  await settle();
  const x = document.querySelector<HTMLInputElement>("#pp-x")!;
  x.value = "0";
  x.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  await saveAndViewLibrary();
  await click(".dialog button.x");
  expect(hasUnsavedChanges()).toBe(false);
  const field = document.querySelector<HTMLInputElement>("#pp-x")!;
  field.value = String(1e-17 / 8);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(canvas.item(0).left).toBe(1e-17);
  expect(hasUnsavedChanges()).toBe(true);
  await click(undo);
  expect(hasUnsavedChanges()).toBe(false);
});

it("preserves authored coordinates on both axes when a multi-selection moves and returns", async () => {
  const objects = [
    { type: "Barcode", text: "5901234123457", encoding: "EAN13", fontFamily: "MoveFont", height: 12, left: 1e-17, top: 42, angle: 17 },
    { type: "Circle", radius: 14, left: 21.12345678, top: 80 },
  ];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
  key("a");
  async function nudge(direction: string) {
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: direction, bubbles: true }));
    focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: direction, bubbles: true }));
    await settle();
  }
  const snapshot = () => CanvasUtils.serializeCanvas(canvas).objects;
  await nudge("ArrowDown");
  expect(snapshot()[0]).toMatchObject({ left: 1e-17, top: 43, angle: 17 });
  await nudge("ArrowRight");
  expect(snapshot()[1]).toMatchObject({ left: 22.12345678, top: 81 });
  expect(hasUnsavedChanges()).toBe(true);
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }));
  CanvasUtils.refreshChangedFonts(canvas, new Set(["movefont"]));
  await nudge("ArrowUp");
  await nudge("ArrowLeft");
  expect(snapshot()).toMatchObject(objects);
  expect(hasUnsavedChanges()).toBe(false);
  await openTarget("json");
  expect(document.querySelector(discard)).toBeNull();
  expect(types()).toEqual(["circle"]);
});

it.each(["pressed", "moving", "click"] as const)("completes the %s multi-selection gesture through barcode font remeasurement", async phase => {
  const objects = [
    { type: "Barcode", text: "5901234123457", encoding: "EAN13", fontFamily: "DragFont", left: 100, top: 45, height: 60 },
    { type: "Rect", width: 20, height: 15, left: 235, top: 110 },
  ];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
  await click('[data-zoom="actual"]');
  await click('[data-snap="smart"]');
  key("a");
  await settle();
  const selection = canvas.getActiveObject();
  const start = canvas.item(1).getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  function mouse(type: "mousedown" | "mousemove" | "mouseup", dx: number) {
    const el = type === "mousedown" ? canvas.upperCanvasEl : document;
    el.dispatchEvent(new MouseEvent(type, { clientX: start.x + dx, clientY: start.y, button: 0,
      buttons: type === "mouseup" ? 0 : 1, bubbles: true, cancelable: true }));
  }
  const modified = vi.fn();
  canvas.on("object:modified", modified);
  mouse("mousedown", 0);
  if (phase === "moving") mouse("mousemove", 6);
  const before = CanvasUtils.serializeCanvas(canvas).objects[1].left;
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }));
  CanvasUtils.refreshChangedFonts(canvas, new Set(["dragfont"]));
  expect(canvas.getActiveObject()).toBe(selection);
  expect(canvas.item(0).width).toBe(143);
  expect(CanvasUtils.serializeCanvas(canvas).objects[1].left).toBe(before);
  expect(modified).not.toHaveBeenCalled();
  if (phase !== "click") mouse("mousemove", 22);
  mouse("mouseup", phase === "click" ? 0 : 22);
  await settle();
  const moved = CanvasUtils.serializeCanvas(canvas).objects[1];
  if (phase === "click") {
    expect(modified).not.toHaveBeenCalled();
    expect(moved.left).toBe(235);
    expect(hasUnsavedChanges()).toBe(false);
    expect(button(undo).disabled).toBe(true);
    return;
  }
  expect(modified).toHaveBeenCalledTimes(1);
  expect(moved.left).toBeGreaterThan(before);
  expect(moved.top).toBe(110);
  await click(undo);
  expect(CanvasUtils.serializeCanvas(canvas).objects[1]).toMatchObject({ left: 235, top: 110 });
  expect(hasUnsavedChanges()).toBe(false);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(CanvasUtils.serializeCanvas(canvas).objects[1]).toEqual(moved);
  expect(canvas.item(0).width).toBe(143);
});


function selectionPointer(index: number, touch: boolean) {
  const at = canvas.item(index).getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  return (stage: "start" | "move" | "end", dx: number, dy: number) => {
    const el = canvas.upperCanvasEl;
    if (touch) {
      const point = contact(9, el, at.x + dx, at.y + dy);
      dispatchTouch({ start: "touchstart", move: "touchmove", end: "touchcancel" }[stage], el,
        stage === "end" ? [] : [point], [point]);
    } else {
      (stage === "start" ? el : document).dispatchEvent(new MouseEvent(
        { start: "mousedown", move: "mousemove", end: "mouseup" }[stage], {
          clientX: at.x + dx, clientY: at.y + dy, button: 0, buttons: stage === "end" ? 0 : 1, bubbles: true,
        }));
    }
  };
}

it("keeps the original Redo after a single-object drag returns to its start", async () => {
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects: [{ type: "Rect", width: 20, height: 15, left: 235, top: 110 }] },
  })]);
  await openTarget("library");
  await click(discard);
  await click('[data-zoom="actual"]');
  await click('[data-snap="smart"]');
  key("a");
  await settle();
  for (const type of ["keydown", "keyup"]) focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", bubbles: true }));
  await settle();
  expect(canvas.item(0).left).toBe(236);
  await click(undo);
  expect(button(redo).disabled).toBe(false);
  key("a");
  await settle();
  const drag = selectionPointer(0, false);
  drag("start", 0, 0);
  drag("move", 22, 0);
  expect(canvas.item(0).left).toBe(257);
  drag("move", 0, 0);
  drag("end", 0, 0);
  await settle();
  expect(canvas.item(0).left).toBe(235);
  expect(hasUnsavedChanges()).toBe(false);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(canvas.item(0).left).toBe(236);
});

it.each(["vertical", "return", "cancel on dirty draft"] as const)(
  "preserves exact multi-selection coordinates and the matching history branch on %s", async gesture => {
    const start = [
      { left: -103.75308642, top: 42 }, { left: 1e-17, top: 54 }, { left: 300, top: 80 },
    ];
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
      ...target, canvas: { ...target.canvas, objects: start.map(point => ({ type: "Rect", width: 20, height: 15, ...point })) },
    })]);
    await openTarget("library");
    await click(discard);
    await click('[data-zoom="actual"]');
    await click('[data-snap="smart"]');
    const dirtyDraft = gesture === "cancel on dirty draft";
    if (dirtyDraft) await click('[data-tool="circle"]');
    await click('[data-tool="rect"]');
    await click(undo);
    const previousTypes = types();
    expect(button(redo).disabled).toBe(false);
    key("a");
    await settle();
    const send = selectionPointer(dirtyDraft ? 1 : 2, dirtyDraft);
    send("start", 0, 0);
    const selection = canvas.getActiveObject();
    expect(canvas._currentTransform?.target).toBe(selection);
    expect(canvas._currentTransform?.action).toBe("drag");
    const snapshot = () => CanvasUtils.serializeCanvas(canvas).objects.slice(0, 3).map(({ left, top }) => ({ left, top }));
    const dx = dirtyDraft ? 3 : 0;
    send("move", dx, 22);
    const moved = start.map(point => ({ left: point.left + dx, top: point.top + 22 }));
    const during = snapshot();
    const returned = gesture !== "vertical";
    if (returned) send("move", 0, 0);
    send("end", 0, returned ? 0 : 22);
    await settle();
    expect(canvas.getActiveObject()).toBe(selection);
    expect(canvas._currentTransform).toBeNull();
    expect(during).toEqual(moved);
    expect(snapshot()).toEqual(returned ? start : moved);
    expect(hasUnsavedChanges()).toBe(!returned || dirtyDraft);
    if (returned) {
      expect(button(undo).disabled).toBe(!dirtyDraft);
      await click(redo);
      expect(types()).toEqual([...previousTypes, "rect"]);
      expect(snapshot()).toEqual(start);
    } else {
      expect(button(redo).disabled).toBe(true);
      await click(undo);
      expect(button(undo).disabled).toBe(true);
      expect(snapshot()).toEqual(start);
      await click(redo);
      expect(snapshot()).toEqual(moved);
    }
  },
);

async function openRotatedBarcodeGroup(transform: Partial<Pick<Group, "angle" | "left" | "top" | "scaleX" | "scaleY" | "skewX">>) {
  const objects = [
    { type: "Group", ...transform, width: 170, height: 100, objects: [
      { type: "Barcode", encoding: "EAN13", text: "5901234123457", fontFamily: "DragFont", left: -40, top: -10, height: 60 },
      { type: "Rect", width: 20, height: 15, left: 10, top: -15 },
    ] },
    { type: "Rect", width: 20, height: 15, left: 290, top: 135 },
  ];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
}

it.each(["return", "keep movement", "cancel on dirty draft"] as const)(
  "preserves the rotated group's document coordinates and history after reflow: %s", async ending => {
    await openRotatedBarcodeGroup({ angle: 45, left: 128.12345678, top: 70.25 });
    const touch = ending === "cancel on dirty draft";
    if (touch) {
      const width = document.querySelector<HTMLInputElement>("#pp-lw")!;
      width.value = "41";
      width.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    }
    await click('[data-tool="rect"]');
    await click(undo);
    await click('[data-zoom="actual"]');
    await click('[data-snap="smart"]');
    key("a");
    await settle();
    expect(button(redo).disabled).toBe(false);
    const content = () => CanvasUtils.serializeCanvas(canvas, "content");
    const original = content();
    const selected = canvas.getActiveObject();
    const send = selectionPointer(touch ? 0 : 1, touch);
    send("start", 0, 0);
    expect(canvas._currentTransform?.action).toBe("drag");
    send("move", 22, 6);
    const beforeReflow = content();
    const ctx = canvas.getContext();
    const measure = ctx.measureText.bind(ctx);
    vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }));
    CanvasUtils.refreshChangedFonts(canvas, new Set(["dragfont"]));
    expect((canvas.item(0) as Group).item(0).width).toBe(143);
    const afterReflow = content();
    const moved = CanvasUtils.serializeCanvas(canvas);
    expect(moved.objects[1]).toMatchObject({ left: 312, top: 141 });
    const keep = ending === "keep movement";
    if (!keep) send("move", 0, 0);
    send("end", keep ? 22 : 0, keep ? 6 : 0);
    await settle();
    expect(canvas.getActiveObject()).toBe(selected);
    expect(canvas._currentTransform).toBeNull();
    expect(afterReflow).toEqual(beforeReflow);
    if (keep) {
      expect(hasUnsavedChanges()).toBe(true);
      expect(button(redo).disabled).toBe(true);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(moved);
      await click(undo);
      expect(content()).toEqual(original);
      expect(button(undo).disabled).toBe(true);
      await click(redo);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(moved);
      const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:rotated-group");
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      await pressEditorButton("Library");
      await pressEditorButton("Export JSON");
      const bytes = await (download.mock.lastCall![0] as Blob).text();
      expect(JSON.parse(bytes).canvas).toEqual(moved);
    } else {
      expect(content()).toEqual(original);
      expect(hasUnsavedChanges()).toBe(touch);
      expect(button(undo).disabled).toBe(!touch);
      await click(redo);
      expect(types()).toEqual(["group", "rect", "rect"]);
      await click(undo);
    }
    await openTarget("json");
    expect(!!document.querySelector(discard)).toBe(keep || touch);
  },
);

it("restores the exported skewed group exactly through history and a failed restore", async () => {
  await openRotatedBarcodeGroup({ angle: 81, left: 126.375, top: 79.399999991,
    scaleX: 1.1535712557241, scaleY: 0.91357335241, skewX: 13.371287515 });
  await click('[data-zoom="actual"]');
  await click('[data-snap="smart"]');
  key("a");
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  await settle();
  const send = selectionPointer(1, false);
  send("start", 0, 0);
  expect(canvas._currentTransform?.action).toBe("drag");
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  const glyph = vi.spyOn(ctx, "measureText");
  function remeasure(width: number) {
    glyph.mockImplementation(text => ({ ...measure(text), width: width * text.length }));
    CanvasUtils.refreshChangedFonts(canvas, new Set(["dragfont"]));
  }
  send("move", 6.875, 22.1875);
  remeasure(24);
  send("move", 3.875, 31.1875);
  remeasure(16);
  send("end", 3.875, 31.1875);
  await settle();

  const blob = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:skewed");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  async function exportCanvas() {
    await pressEditorButton("Library");
    await pressEditorButton("Export JSON");
    const bytes = await (blob.mock.lastCall![0] as Blob).text();
    await click(".dialog button.x");
    return JSON.parse(bytes).canvas;
  }
  const saved = await exportCanvas();
  const content = CanvasUtils.serializeCanvas(canvas, "content");
  await click(undo);
  expect((canvas.item(0) as Group).item(0).width).toBe(127);
  await click(redo);
  expect(await exportCanvas()).toEqual(saved);
  remeasure(16);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);

  const objects = canvas.getObjects();
  vi.spyOn(canvas, "setLabelProps").mockImplementationOnce(() => { throw new Error("Interrupted restore"); });
  await click(undo);
  expect(canvas.item(0)).toBe(objects[0]);
  expect(CanvasUtils.serializeCanvas(canvas, "content")).toEqual(content);
  expect(await exportCanvas()).toEqual(saved);
  expect(button(redo).disabled).toBe(true);
  await click(undo);
  await click(redo);
  expect(await exportCanvas()).toEqual(saved);

  const importSaved = async () => {
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({ ...target, canvas: saved }));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
  };
  await importSaved();
  await click(discard);
  expect(await exportCanvas()).toEqual(saved);

  // The same file also has to open using a newly available font.
  remeasure(24);
  const wider = await exportCanvas();
  expect(wider.objects[0].width).not.toBe(saved.objects[0].width);
  await importSaved();
  expect((canvas.item(0) as Group).item(0).width).toBe(143);
  expect(await exportCanvas()).toEqual(wider);
});

it("restores newly wrapped text beside an unchanged EAN and preserves a padded sibling frame", async () => {
  const font = { fontFamily: "Wrap history", fontStyle: "normal", fontWeight: "normal" };
  const objects = [{ type: "Group", width: 160, height: 90, left: 131.2345, top: 60, angle: 23, objects: [
    { type: "Barcode", encoding: "EAN13", text: "5901234123457", fontFamily: "Barcode Same", height: 60, left: 0, top: 0 },
    { type: "Group", width: 60, height: 32, left: 100, top: 0, objects: [
      { type: "Textbox", width: 120, text: "X X X X X X", ...font, fontSize: 40, left: 0, top: 0 },
    ] },
    { type: "Group", width: 130, height: 5, left: 0, top: 49, objects: [{ type: "Rect", height: 2, width: 2 }] },
  ] }];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
  await click('[data-tool="rect"]');
  const sizes = () => {
    const outer = canvas.item(0) as Group;
    const inner = outer.item(1) as Group;
    return { outer: outer.height, inner: inner.height, text: inner.item(0).height,
      barcode: outer.item(0).width, frame: outer.item(2).width };
  };
  const before = sizes();
  try {
    cache.getFontCache(font).set("X", 800);
    CanvasUtils.refreshChangedFonts(canvas, new Set(["wrap history"]));
    const expected = sizes();
    expect(expected.text).toBeGreaterThan(before.text);
    expect(expected.outer).toBeGreaterThan(before.outer);
    expect(expected).toMatchObject({ barcode: 111, frame: 130 });
    await click(undo);
    expect(sizes()).toEqual(expected);
    await click(redo);
    expect(sizes()).toEqual(expected);
  } finally {
    cache.clearFontCache(font.fontFamily);
  }
});

it.each([160, 260])("restores missing group axes inside a saved height of %s without moving content", async height => {
  const objects = [{
    type: "Group", left: 150.375, top: 82.125, angle: 20, width: 260, height,
    objects: [{ width: 120 }, { height: 89 }, {}].map((frame, i) => ({
      type: "Group", left: i * 30 - 40, top: i * 10, originX: "left", originY: "top",
      angle: 31, skewX: 10, ...frame, objects: [
        { type: "Rect", width: 20, height: 10, left: -30, top: 10 },
        { type: "Rect", width: 8, height: 8, left: 20, top: 30 },
      ],
    })),
  }];
  const outer = () => canvas.item(0) as Group;
  const groups = () => outer().getObjects() as Group[];
  const centers = () => groups().flatMap(group => group.getObjects().map(child => child.getCenterPoint()));
  let loadedCenters: ReturnType<typeof centers> = [];
  const load = FileUtils.loadCanvasState.bind(FileUtils);
  vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (dest, state) => {
    await load(dest, state);
    loadedCenters = centers();
  });
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
  // The lowest rotated rectangle reaches y=97.509 in the original outer
  // plane. Only the 160-high frame needs to extend past its lower edge.
  expect(outer().width).toBe(260);
  if (height === 160) expect(outer().height).toBeCloseTo(177.5090431779676, 9);
  else expect(outer()).toMatchObject({ height, left: 150.375, top: 82.125 });
  expect(groups().map(group => [group.width, group.height])).toEqual([[120, 30], [65, 89], [65, 30]]);
  expect(groups()[0].getObjects().map(child => child.left)).toEqual([-30, 20]);
  expect(groups()[1].getObjects().map(child => child.top)).toEqual([10, 30]);
  centers().forEach((center, i) => {
    expect(center.x).toBeCloseTo(loadedCenters[i].x, 10);
    expect(center.y).toBeCloseTo(loadedCenters[i].y, 10);
  });
  const restored = CanvasUtils.serializeCanvas(canvas);
  await click('[data-tool="rect"]');
  await click(undo);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(restored);
});

it("opens, selects and exports a legacy text group whose frame was omitted", async () => {
  const objects = [{
    type: "Group", left: 126.375, top: 79.399999991, angle: 20, objects: [
      { type: "Textbox", text: "Older tag", width: 100, fontSize: 40, left: -40, top: -10 },
      { type: "Rect", width: 20, height: 15, left: 10, top: -15 },
    ],
  }];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const group = canvas.item(0) as Group;
  const center = group.item(0).getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { clientX: center.x, clientY: center.y, buttons: 1, bubbles: true }));
  document.dispatchEvent(new MouseEvent("mouseup", { clientX: center.x, clientY: center.y, bubbles: true }));
  expect(canvas.getActiveObject()).toBe(group);
  const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:legacy");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Library");
  await pressEditorButton("Export JSON");
  const file = JSON.parse(await (download.mock.lastCall![0] as Blob).text());
  expect(file.canvas.objects[0]).toMatchObject({ width: 111, height: 46.2 });
});

it("fits legacy frames when a measured barcode or rewrapped text outgrows them", async () => {
  const objects = [
    { type: "Group", left: 130, top: 82, width: 25, height: 66, objects: [
      { type: "Barcode", text: "5901234123457", encoding: "EAN13", height: 40, left: 0, top: 0 },
    ] },
    { type: "Group", left: 50, top: 82, height: 12, objects: [
      { type: "Textbox", text: "old label", width: 80, fontSize: 40, height: 10, left: 0, top: 0 },
    ] },
  ];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects },
  })]);
  await openTarget("library");
  await click(discard);
  const barcodeGroup = canvas.item(0) as Group;
  const textGroup = canvas.item(1) as Group;
  expect(barcodeGroup.width).toBe(112);
  expect(textGroup.width).toBe(81);
  expect(textGroup.height).toBeCloseTo(46.2, 10);
});

it("keeps the visible part of a repaired nested group selectable through a padded parent", async () => {
  const objects = [{ type: "Group", width: 50, height: 100, left: 100, top: 65, objects: [
    { type: "Group", width: 240, height: 90, left: 25, top: 0, objects: [
      { type: "Group", width: 40, left: 10, top: 0, objects: [
        { type: "Textbox", text: "Older label", width: 100, fontSize: 40, left: 50, top: 0 },
      ] },
    ] },
  ] }];
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects } })]);
  await openTarget("library");
  await click(discard);
  const root = canvas.item(0) as Group;
  const middle = root.item(0) as Group;
  const inner = middle.item(0) as Group;
  expect(inner.width).toBe(120.5);
  expect(middle).toMatchObject({ width: 240, height: 90 });
  expect(root).toMatchObject({ width: 160.5, height: 100 });
  const point = inner.item(0).getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { clientX: point.x, clientY: point.y, buttons: 1, bubbles: true }));
  document.dispatchEvent(new MouseEvent("mouseup", { clientX: point.x, clientY: point.y, bubbles: true }));
  await settle();
  expect(canvas.getActiveObject() === root).toBe(true);
});

it("preserves the document positions of masked artwork through frame recovery, file reopen and history", async () => {
  const masked = { type: "Group", left: 0, top: 0, width: 161, angle: 20, skewX: 9,
    layoutManager: { type: "layoutManager", strategy: "clip-path" },
    clipPath: { type: "Rect", left: 27, top: 16, width: 45, height: 25 },
    objects: [{ type: "Rect", width: 72, height: 46, left: 21, top: 9 }],
  };
  const objects = [{ type: "Group", left: 111, top: 68, width: 140, height: 130, objects: [masked] }];
  const artwork = () => (canvas.item(0) as Group).item(0) as Group;
  const centers = () => {
    const group = artwork();
    return [group.item(0).getCenterPoint(), group.clipPath!.getRelativeCenterPoint().transform(group.calcTransformMatrix())];
  };
  const load = FileUtils.loadCanvasState.bind(FileUtils);
  let initial: ReturnType<typeof centers> = [];
  vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (dest, state) => {
    await load(dest, state);
    initial = centers();
  });
  async function importFile(bytes: string) {
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(bytes);
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
  }
  const verify = () => {
    expect(canvas.item(0)).toMatchObject({ width: 140, height: 130, left: 111, top: 68 });
    expect(artwork()).toMatchObject({ width: 161, height: 26 });
    centers().forEach((center, i) => {
      expect(center.x).toBeCloseTo(initial[i].x, 9);
      expect(center.y).toBeCloseTo(initial[i].y, 9);
    });
  };
  await importFile(JSON.stringify({ ...target, canvas: { ...target.canvas, objects } }));
  verify();
  const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mask");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Library");
  await pressEditorButton("Export JSON");
  const bytes = await (download.mock.lastCall![0] as Blob).text();
  await click(".dialog button.x");
  await importFile(bytes);
  verify();
  await click('[data-tool="rect"]');
  await click(undo);
  verify();
  await click(redo);
  verify();
  expect(canvas.getObjects()).toHaveLength(2);
});

it("recovers a previously exported narrow frame even when all its dimensions are present", async () => {
  // F07 had already filled the inner dimensions when it exported this layout.
  const outer = { type: "Group", width: 50, height: 50, left: 84, top: 71, objects: [
    { type: "Rect", width: 36, height: 35, left: 0, top: 0 },
    { type: "Group", width: 101, height: 46.2, left: 80, top: 9, objects: [
      { type: "Textbox", width: 100, height: 45.2, fontSize: 40, text: "nested stock", left: 0, top: 0 },
    ] },
  ] };
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects: [outer] },
  })]);
  await openTarget("library");
  await click(discard);
  const group = canvas.item(0) as Group;
  expect(group.width).toBe(155.5);
  expect((group.item(1) as Group).item(0).getCenterPoint()).toMatchObject({ x: 164, y: 80 });
  expect(hasUnsavedChanges()).toBe(false);
});

describe("restoring authored group frames", () => {
  async function open(objects: object[], source = "json") {
    const template = { ...target, canvas: { ...target.canvas, objects } };
    if (source === "library") {
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse(template)]);
      await openTarget("library");
    } else {
      vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
      await pressEditorButton("Library");
      await pressEditorButton("Import label");
    }
    if (document.querySelector(discard)) await click(discard);
  }

  async function download() {
    const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:restored-frame");
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await pressEditorButton("Library");
      await pressEditorButton("Export JSON");
      const bytes = await (url.mock.lastCall![0] as Blob).text();
      await click(".dialog button.x");
      return JSON.parse(bytes).canvas;
    } finally {
      url.mockRestore();
      anchor.mockRestore();
    }
  }

  async function pickPoint(documentPoint: Point) {
    const point = documentPoint.transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
    canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", { clientX: point.x, clientY: point.y, buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent("mouseup", { clientX: point.x, clientY: point.y, bubbles: true }));
    await settle();
    return canvas.getActiveObject() === canvas.item(0);
  }

  const pick = (member: FabricObject) => pickPoint(member.getCenterPoint());

  it("reopens the authored marker group but still fits missing or undersized legacy frames", async () => {
    const inner = new Group([new ArUcoMarker(), new Rect({ left: 90, width: 25, height: 15 })]);
    const outline = new Rect({ top: 80, width: 40, height: 30, stroke: "black", strokeWidth: 8,
      fill: "black", strokeUniform: true, strokeLineJoin: "bevel" });
    const outer = new Group([inner, outline]);
    outer.scale(0.4);
    canvas.add(outer);
    await settle();
    const frame = { width: outer.width, height: outer.height, left: outer.left, top: outer.top };
    const file = await download();
    const saved = file.objects.at(-1);
    await open([saved], "library");
    expect(canvas.item(0)).toMatchObject(frame);
    const legacy = structuredClone(saved);
    delete legacy.labelDeskArUcoFrame;
    delete legacy.objects[0].labelDeskArUcoFrame;
    await open([legacy]);
    expect(canvas.item(0)).toMatchObject(frame);
    for (const file of [legacy, saved]) {
      // The inner group determines the upper edge, even after F04 marked
      // a shortened frame as complete on its second export.
      await open([{ ...file, height: saved.height - 0.01 }]);
      expect(canvas.item(0)).toMatchObject(frame);
      const repaired = (await download()).objects[0];
      expect(repaired.height).toBe(frame.height);
      await open([repaired], "library");
      expect(canvas.item(0)).toMatchObject(frame);
    }
    for (const height of [undefined, 8]) {
      await open([{ ...legacy, height }]);
      // In the scaled group's plane, the uniform outline projects six
      // extra units below the original fitted frame.
      expect(canvas.item(0).height).toBeCloseTo(frame.height + 6);
    }
  });

  it("recovers a proven short edge from a transformed ordinary rectangle with an edge origin", async () => {
    const rect = new Rect({ originX: "right", originY: "top", width: 210, height: 110,
      left: 10, top: 30, angle: 17, skewX: 11, skewY: -8, flipX: true, strokeWidth: 0 });
    const group = new Group([new ArUcoMarker(), rect]);
    canvas.add(group);
    await settle();
    const saved = (await download()).objects.at(-1);
    await open([{ ...saved, width: saved.width - 0.08 }]);
    const repaired = (await download()).objects[0];
    expect(repaired.width).toBeCloseTo(group.width, 8);
    expect(repaired.height).toBe(group.height);
    expect(repaired.objects).toEqual(saved.objects);
    await open([repaired], "library");
    expect((await download()).objects[0]).toEqual(repaired);
  });

  it("repairs a legacy marker axis at its saved origin while preserving a plausible rounded width", async () => {
    const group = { type: "Group", left: 15, top: 37.5, originX: "left", originY: "top",
      width: 99.59, height: 64.91, objects: [
        { type: "ArUcoMarker", originX: "center", originY: "center", width: 64, height: 64,
          strokeUniform: false, strokeWidth: 1, markerId: 49, dictionary: "6x6" },
        { type: "Rect", originX: "center", originY: "center", width: 10000, height: 10,
          scaleX: 0.01, fill: "black", strokeWidth: 0 },
      ] };
    await open([group]);
    const saved = (await download()).objects[0];
    expect(saved).toMatchObject({ width: group.width, height: 65, left: group.left, top: group.top });
    await open([saved], "library");
    expect((await download()).objects[0]).toEqual(saved);
  });

  it.each([
    { angle: 7.1235, scaleY: 1, height: 72.5588, geometry: undefined, marked: undefined },
    { angle: 7.0007, scaleY: 1, height: 72.4376, geometry: "transform", marked: true },
    { angle: 9, scaleY: 1.25, height: 90.4179, geometry: "transform" },
  ])("keeps F01 group rounding across exports at marker angle $angle", async ({ angle, scaleY, height, geometry, marked }) => {
    await open([{ type: "Group", width: 1000, height, labelDeskArUcoFrame: marked, objects: [
      { type: "ArUcoMarker", width: 64, height: 64, originX: "center", originY: "center",
        strokeUniform: false, strokeWidth: 1, angle, scaleY, labelDeskArUcoGeometry: geometry,
        markerId: 49, dictionary: "6x6" },
      { type: "Rect", width: 1000, height: 10, originX: "center", originY: "center", strokeWidth: 0 },
    ] }]);
    const first = (await download()).objects[0];
    expect(first.height).toBe(height);
    await open([first], "library");
    expect((await download()).objects[0]).toEqual(first);
  });

  it.each([80.0058, 79.9])("preserves the rounded subgroup width when opening height %s", async height => {
    const legacy = { type: "Group", width: 160.0116, height: 80.0058, objects: [
      { type: "Group", width: 200, height: 100, scaleX: 0.8001, scaleY: 0.8001, objects: [
        { type: "ArUcoMarker", originX: "center", originY: "center", width: 64, height: 64, scaleY: 1.25,
          angle: 9, labelDeskArUcoGeometry: "transform", markerId: 49, dictionary: "6x6" },
        { type: "Rect", originX: "center", originY: "center", width: 200, height: 100, strokeWidth: 0 },
      ] },
    ] };
    await open([{ ...legacy, height }]);
    const group = (await download()).objects[0];
    expect(group.width).toBe(legacy.width);
    if (height === legacy.height) expect(group.height).toBe(height);
    else expect(group.height).toBeCloseTo(80.01, 8);
    await open([group], "library");
    expect((await download()).objects[0]).toEqual(group);
  });

  it("preserves an F01 frame re-exported with a precise clipped marker angle", async () => {
    const marker = { type: "ArUcoMarker", originX: "center", originY: "center", width: 64, height: 64,
      scaleX: 1, scaleY: 1, strokeWidth: 1, strokeUniform: false,
      labelDeskArUcoGeometry: "transform", markerId: 49, dictionary: "6x6" };
    await open([{ type: "Group", width: 1000, height: 90.4179, labelDeskArUcoFrame: true, objects: [
      { ...marker, angle: 9, scaleY: 1.25 },
      { ...marker, width: 10, height: 10, angle: 8.1234567, clipPath: {
        type: "Polyline", points: [{ x: 0, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }],
        stroke: "black", strokeWidth: 1, strokeUniform: true, strokeLineJoin: "miter",
      } },
      { type: "Rect", originX: "center", originY: "center", width: 1000, height: 10, strokeWidth: 0 },
    ] }]);
    const first = (await download()).objects[0];
    expect(first.height).toBe(90.4179);
    await open([first], "library");
    expect((await download()).objects[0]).toEqual(first);
  });

  it.each([
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 100, stroke: 0, visible: true },
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 100, stroke: 0, visible: true, mask: { type: "Rect", width: 1100, height: 120 } },
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 99.96, stroke: 0, visible: true, mask: { type: "Rect", width: 1100, height: 80 } },
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 100, stroke: 0, visible: true,
      mask: { type: "Rect", width: 1100, height: 120, rx: 6, ry: 6 } },
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 100, stroke: 0, visible: true,
      mask: { type: "Circle", radius: 60, scaleX: 550 / 60 } },
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 99.96, stroke: 0, visible: true,
      leafMask: { type: "Circle", radius: 40, scaleX: 550 / 40 } },
    { angle: 0, width: 1000, height: 99.96, expectedHeight: 100, stroke: 0, visible: true, outlined: true,
      mask: { type: "Circle", radius: 60, scaleX: 550 / 60 } },
    { angle: 0, width: 1000, height: 94.96, expectedHeight: 94.96, stroke: 0, visible: true, outlined: true,
      mask: { type: "Rect", width: 900, height: 95.98, rx: 6, ry: 6 } },
    { angle: 0, width: 1000, height: 96.38, expectedHeight: 96.42, stroke: 0, visible: true, outlined: true,
      ink: { rx: 12, ry: 12 }, mask: { type: "Rect", left: 493.5, top: 48.02, width: 1, height: 0.38, rx: 6, ry: 6 } },
    { angle: 0, width: 1000, height: 88.9, expectedHeight: 88.9, stroke: 0, visible: true, outlined: true,
      ink: { rx: 12, ry: 12 }, mask: { type: "Rect", left: 493.5, top: 44.5, width: 1, height: 0.4, rx: 6, ry: 6 } },
    // Intersection of the unit join disk with Fabric's cubic cutout corner.
    { angle: 0, width: 1000, height: 99.94, expectedHeight: 99.96720094377157, stroke: 0, visible: true, outlined: true,
      ink: { strokeLineJoin: "round" }, mask: { type: "Rect", width: 1000.2, height: 100.2, rx: 1.5, ry: 1.5, inverted: true } },
    { angle: 0, width: 1004, height: 96, expectedHeight: 96, stroke: 4, visible: false },
    // F03 fitting a missing height around this rotated, uniform-stroke group
    // and F04 marking the shortened file both produced the same 96-unit frame.
    { angle: 180, width: 1004, height: 96, expectedHeight: 96, stroke: 4, visible: false },
  ])("restores the supported outer height $expectedHeight for an ordinary subgroup", async ({
    angle, width, height, expectedHeight, stroke, visible, mask, leafMask, outlined, ink,
  }) => {
    const centered = { originX: "center", originY: "center", strokeWidth: 0 };
    await open([{ ...centered, type: "Group", angle, width, height, labelDeskArUcoFrame: true, objects: [
      { ...centered, type: "ArUcoMarker", width: 64, height: 64, markerId: 49, dictionary: "6x6" },
      { ...centered, type: "Group", width: 1000, height: 100, strokeWidth: stroke, strokeUniform: !!stroke,
        clipPath: mask && { ...centered, ...mask },
        objects: [{ ...centered, type: "Rect", width: 1000, height: 100, visible,
          ...(outlined && { width: 998, height: 98, fill: "transparent", stroke: "black", strokeWidth: 2 }),
          ...ink, clipPath: leafMask && { ...centered, ...leafMask } },
          { ...centered, type: "Rect", width: 20, height: 20 }] },
    ] }]);
    const first = (await download()).objects[0];
    expect(first.width).toBe(width);
    if (ink?.strokeLineJoin) expect(first.height).toBeCloseTo(expectedHeight, 11);
    else expect(first.height).toBe(expectedHeight);
    await open([first], "library");
    expect((await download()).objects[0]).toEqual(first);
  });

  it("recovers an incorrectly marked frame when its unit marker retains more than legacy precision", async () => {
    const angle = 8.1234567;
    const radians = angle * Math.PI / 180;
    const reach = 64 * (Math.sin(radians) + Math.cos(radians));
    await open([{ type: "Group", width: 1000, height: 72.4014, labelDeskArUcoFrame: true, objects: [
      { type: "ArUcoMarker", width: 64, height: 64, scaleX: 1, scaleY: 1, originX: "center", originY: "center",
        angle, strokeWidth: 0, labelDeskArUcoGeometry: "transform", dictionary: "6x6", markerId: 49 },
      { type: "Rect", width: 1000, height: 10, originX: "center", originY: "center", strokeWidth: 0 },
    ] }]);
    const group = (await download()).objects[0];
    expect(group.height).toBeCloseTo(reach, 12);
    await open([group], "library");
    expect((await download()).objects[0]).toEqual(group);
  });

  it.each([[200, 0.812359], [10000, 0.009959]])("keeps a fitted frame for a rounded %i-unit ordinary child", async (extent, scale) => {
    const marker = new ArUcoMarker({ originX: "center", originY: "center" });
    const rect = new Rect({ originX: "center", originY: "center", width: extent, height: extent, strokeWidth: 0,
      scaleX: scale, scaleY: scale });
    const group = new Group([marker, rect]);
    canvas.add(group);
    await settle();
    const saved = (await download()).objects.at(-1);
    delete saved.labelDeskArUcoFrame;
    expect(saved.objects[1].scaleX * extent).toBeGreaterThan(group.width);
    await open([saved]);
    expect(canvas.item(0)).toMatchObject({ width: group.width, height: group.height });
  });

  it.each([
    { count: 1, angle: 45, uniform: true, left: 90, top: 0, scaleX: 2, flipX: false, edge: "right" },
    { count: 3, angle: -45, uniform: true, left: 0, top: 55, scaleX: 1, flipX: false, edge: "bottom" },
    { count: 3, angle: -45, uniform: false, left: -70, top: 0, scaleX: 2, flipX: true, edge: "left" },
  ])("restores the $edge corner of a rotated square cap ($count coincident points)", async ({ count, angle, uniform, left, top, scaleX, flipX, edge }) => {
    await open([{ type: "Group", left: 125, top: 75, width: 110, height: 75, objects: [
      { type: "Rect", width: 20, height: 20, strokeWidth: 0 },
      { type: "Polyline", points: Array.from({ length: count }, () => ({ x: 18, y: -7 })),
        left, top, angle, scaleX, flipX, fill: null, stroke: "green",
        strokeWidth: 20, strokeUniform: uniform, strokeLineCap: "square" },
    ] }], count === 1 ? "library" : "json");
    const center = new Point(125 + left, 75 + top);
    // At 45 degrees each axis receives a component of both half-sides.
    const reach = (10 + (uniform ? 10 : scaleX * 10)) / Math.SQRT2;
    const probe = edge === "bottom" ? new Point(0, 12) : edge === "left" ? new Point(-18, 6) : new Point(12, 0);
    expect(await pickPoint(center.add(probe))).toBe(true);
    const saved = await download();
    const root = saved.objects[0];
    expect(root.left - root.width / 2).toBeCloseTo(edge === "left" ? center.x - reach : 70, 3);
    expect(root.left + root.width / 2).toBeCloseTo(edge === "right" ? center.x + reach : 180, 3);
    expect(root.top - root.height / 2).toBeCloseTo(37.5, 3);
    expect(root.top + root.height / 2).toBeCloseTo(edge === "bottom" ? center.y + reach : 112.5, 3);
    await open(saved.objects);
    const member = (canvas.item(0) as Group).item(1);
    expect(member.getCenterPoint().x).toBeCloseTo(center.x, 3);
    expect(member.getCenterPoint().y).toBeCloseTo(center.y, 3);
    expect(await pickPoint(center.add(probe))).toBe(true);
    expect(await download()).toEqual(saved);
  });

  it.each([
    { limit: 1, expectedWidth: 110 },
    { limit: 10, expectedWidth: 152 },
    { limit: 1.41422, expectedWidth: 152 },
    { limit: 0, expectedWidth: 152 },
  ])("keeps only the painted corner of a masked rectangle (miter limit $limit)", async ({ limit, expectedWidth }) => {
    await open([{ type: "Group", left: 125, top: 75, width: 110, height: 75, objects: [
      { type: "Rect", width: 20, height: 20, strokeWidth: 0 },
      { type: "Rect", left: 76, width: 10, height: 12, scaleX: 0.25, scaleY: 0.25,
        fill: "green", stroke: "green", strokeUniform: true, strokeWidth: 40, strokeLineJoin: "miter", strokeMiterLimit: limit,
        clipPath: { type: "Rect", left: 80, top: -82, width: 8, height: 8, strokeWidth: 0 } },
    ] }]);
    const saved = await download();
    expect(saved.objects[0]).toMatchObject({ width: expectedWidth, height: 75, left: 125 + (expectedWidth - 110) / 2, top: 75 });
    expect(saved.objects[0].objects[1].strokeMiterLimit).toBe(limit);
    await open(saved.objects);
    expect(await pickPoint(new Point(221, 75))).toBe(expectedWidth > 110);
    expect(await download()).toEqual(saved);
  });

  it.each([false, true])("preserves the scene scale at a polyline miter limit (scaled parent $parent)", async parent => {
    const scaleX = 1.00004;
    const line = { type: "Polyline", left: 40, points: [{ x: 0, y: -28 }, { x: 80, y: 0 }, { x: 0, y: 28 }],
      fill: null, stroke: "green", strokeWidth: 8, strokeUniform: true, strokeMiterLimit: 3.02714 };
    await open([{ type: "Group", left: 125, top: 75, width: 110, height: 75, scaleX: parent ? scaleX : 1, objects: [
      { type: "Rect", width: 20, height: 20 },
      { ...line, scaleX: parent ? 1 : scaleX },
    ] }]);
    const saved = await download();
    const root = saved.objects[0];
    expect(root.width).toBeLessThan(140);
    expect(parent ? root.scaleX : root.objects[1].scaleX).toBe(scaleX);
    await open(saved.objects);
    expect(await pickPoint(new Point(214, 75))).toBe(false);
    expect(await download()).toEqual(saved);
  });

  it.each([
    { halfHeight: 28, limit: 4, uniform: true, width: 110, probeX: 89 },
    { halfHeight: 12, limit: 10, uniform: true, width: 110, probeX: 97 },
    { halfHeight: 12, limit: 10, uniform: false, width: 110, probeX: 97 },
    { halfHeight: 12, limit: 10, uniform: true, width: undefined, probeX: 97 },
  ])("includes a polyline's miter when restoring width $width (limit $limit, uniform $uniform)", async ({ halfHeight, limit, uniform, width, probeX }) => {
    await open([{ type: "Group", left: 125, top: 75, width, height: 75, objects: [
      { type: "Rect", width: 20, height: 20, strokeWidth: 0 },
      { type: "Polyline", left: 40, points: [{ x: 0, y: -halfHeight }, { x: 80, y: 0 }, { x: 0, y: halfHeight }],
        fill: null, stroke: "green", strokeWidth: 8, strokeUniform: uniform, strokeMiterLimit: limit },
    ] }], "library");
    const saved = await download();
    const root = saved.objects[0];
    // Distance from the middle vertex to the miter is half the stroke
    // width divided by the sine of the half-angle between the segments.
    const right = 125 + 80 + 4 * Math.hypot(halfHeight, 80) / halfHeight;
    expect(root.left + root.width / 2).toBeCloseTo(right, 4);
    expect(root.left - root.width / 2).toBeCloseTo(125 - (width ? width / 2 : 10), 4);
    expect(root).toMatchObject({ height: 75, top: 75 });
    await open(saved.objects);
    expect((canvas.item(0) as Group).item(1).getCenterPoint().x).toBeCloseTo(165, 8);
    expect(await pickPoint(new Point(125 + probeX, 75))).toBe(true);
    expect(await download()).toEqual(saved);
  });

  it.each([
    { source: "library", maskY: 12, opacity: 1, visible: false },
    { source: "json", maskY: 4, opacity: 1, visible: false },
    { source: "json", maskY: 0, opacity: 0, visible: false },
    { source: "json", maskY: 0, opacity: 1, visible: true },
  ])("checks a rotated stripe's visible overflow ($source, offset $maskY, opacity $opacity)", async ({ source, maskY, opacity, visible }) => {
    const frame = { width: 110, height: 75, left: 125, top: 70 };
    await open([{ type: "Group", ...frame, objects: [
      { type: "Group", objects: [{ type: "Rect", width: 20, height: 20 }] },
      { type: "Rect", width: 100, height: 4, left: 80, top: 0, angle: 45, strokeWidth: 0, opacity,
        clipPath: { type: "Rect", width: 100, height: 4, top: maskY, strokeWidth: 0 } },
    ] }], source);
    const stripe = (canvas.item(0) as Group).item(1);
    expect(await pick(stripe)).toBe(visible);
    const saved = await download();
    if (visible) expect(saved.objects[0].width).toBeCloseTo(171.7696, 4);
    else expect(saved.objects[0]).toMatchObject(frame);
    await open(saved.objects);
    expect(await download()).toEqual(saved);
    expect(await pick((canvas.item(0) as Group).item(1))).toBe(visible);
  });

  it.each([
    { scale: 0.25, strokeWidth: 40, expected: 152.25 },
    { scale: 2, strokeWidth: 20, expected: 151 },
  ])("restores the painted extent of a masked uniform stroke at scale $scale", async ({ scale, strokeWidth, expected }) => {
    await open([{ type: "Group", width: 110, height: 75, left: 125, top: 75, objects: [
      { type: "Rect", width: 10, height: 12, left: 76, top: 0, scaleX: scale, scaleY: scale,
        strokeUniform: true, strokeWidth, stroke: "green", fill: "green",
        clipPath: { type: "Rect", width: 200, height: 200, strokeWidth: 0 } },
    ] }]);
    const written = await download();
    expect(written.objects[0]).toMatchObject({ width: expected, height: 75, left: 125 + (expected - 110) / 2, top: 75 });
    expect((canvas.item(0) as Group).item(0).getCenterPoint()).toMatchObject({ x: 201, y: 75 });
    await open(written.objects);
    expect(await download()).toEqual(written);
  });

  it("keeps an unpainted circle outside the authored frame", async () => {
    const frame = { width: 110, height: 75, left: 125, top: 70 };
    await open([{ type: "Group", ...frame, objects: [
      { type: "Rect", width: 20, height: 20 },
      { type: "Circle", left: 80, radius: 20, strokeWidth: 0, fill: "rgba(0,187,0,0)" },
    ] }]);
    expect(await pick((canvas.item(0) as Group).item(1))).toBe(false);
    expect((await download()).objects[0]).toMatchObject(frame);
  });

  it.each([false, true])("fits the missing height to the mask and retains the artwork's saved width (absolute %s)", async absolute => {
    await open([{ type: "Group", width: 110, left: 125, top: 70,
      layoutManager: { type: "layoutManager", strategy: "clip-path" },
      clipPath: { type: "Rect", left: absolute ? 125 : 0, top: absolute ? 70 : 0, absolutePositioned: absolute,
        width: 200, height: 28, strokeWidth: 0 },
      objects: [{ type: "Rect", width: 28, height: 15, left: 4 }],
    }]);
    const child = (canvas.item(0) as Group).item(0);
    expect(child.getCenterPoint()).toMatchObject({ x: 129, y: 70 });
    expect(await pick(child)).toBe(true);
    expect((await download()).objects[0]).toMatchObject({ width: 110, height: 28, left: 125, top: 70 });
  });

  const family = "Metrics Test Face";
  function fontClock(ready: boolean, finalWide = true) {
    let atFinalMetrics = ready;
    let request = gate();
    const measure = FabricText.prototype._measureChar;
    vi.spyOn(FabricText.prototype, "_measureChar").mockImplementation(function (this: FabricText, ...args) {
      const metric = measure.apply(this, args);
      if (this.fontFamily !== family || atFinalMetrics !== finalWide) return metric;
      return { width: metric.width * 60, kernedWidth: metric.kernedWidth * 60 };
    });
    vi.spyOn(document.fonts, "load").mockImplementation(async declaration => {
      if (declaration.includes(family) && !atFinalMetrics) await request.pending;
      return [];
    });
    return {
      useFinal: () => { atFinalMetrics = true; },
      newRequest: () => { const previous = request; request = gate(); return previous.release; },
      release: () => request.release(),
    };
  }

  const scene = (height: number, complete = false) => [{
    type: "Group", width: 260, height, left: 125, top: 109, objects: [
      { type: "Rect", width: 36, height: 35, left: -48, top: 0 },
      { type: "Group", ...(complete ? { width: 170, height: 120 } : {}), left: 27, top: 9, objects: [
        { type: "Textbox", text: "W W W", width: 100, height: 45.2, fontFamily: family, fontSize: 40, left: 15, top: 0 },
      ] },
    ],
  }];
  const rootGroup = () => canvas.item(0) as Group;
  const textInGroup = () => (rootGroup().item(1) as Group).item(0) as FabricText;
  const widthAndPlacement = { width: 260, left: 125 };
  const checkFrame = (frame: { width: number; height: number; left: number; top: number }, height: number) => {
    expect(frame).toMatchObject(widthAndPlacement);
    expect(frame.height).toBeCloseTo(height === 220 ? 220 : 159.532, 4);
    expect(frame.top).toBeCloseTo(height === 220 ? 109 : 113.766, 4);
  };

  it.each([220, 150].flatMap(height => [false, true].map(ready => ({ height, ready }))))(
    "keeps stored axes or extends only a crossed edge through history and export/reopen ($height, ready=$ready)",
    async ({ height, ready }) => {
      const clock = fontClock(ready);
      await open(scene(height));
      if (!ready) {
        expect(textInGroup().height).toBeCloseTo(45.2);
        clock.useFinal();
        clock.release();
        await vi.waitFor(() => expect(textInGroup().height).toBeCloseTo(150.064));
      }
      async function inspect() {
        expect(textInGroup().height).toBeCloseTo(150.064);
        expect(textInGroup().getCenterPoint()).toMatchObject({ x: 167, y: 118 });
        expect(await pick(textInGroup())).toBe(true);
        const json = await download();
        checkFrame(json.objects[0], height);
        return json;
      }
      const exported = await inspect();
      await click('[data-tool="rect"]');
      await click(undo);
      await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(1));
      await inspect();
      await click(redo);
      await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(2));
      await inspect();
      await open(exported.objects);
      expect(await inspect()).toEqual(exported);
    },
  );

  it("never remeasures the new document with a completed request from the old one", async () => {
    const clock = fontClock(false);
    await open(scene(220));
    const releaseOld = clock.newRequest();
    await open(scene(150));
    expect(textInGroup().height).toBeCloseTo(45.2);
    const current = vi.spyOn(textInGroup(), "initDimensions");
    clock.useFinal();
    releaseOld();
    await settle();
    expect(current).not.toHaveBeenCalled();
    expect(textInGroup().height).toBeCloseTo(45.2);
    clock.release();
    await vi.waitFor(() => expect(textInGroup().height).toBeCloseTo(150.064));
    checkFrame((await download()).objects[0], 150);
  });

  it.each([false, true])("keeps the original dynamic layout of entirely complete groups (ready=%s)", async ready => {
    const clock = fontClock(ready);
    await open(scene(220, true));
    if (!ready) {
      expect(textInGroup().height).toBeCloseTo(45.2);
      clock.useFinal();
      clock.release();
    }
    await vi.waitFor(() => expect(textInGroup().height).toBeCloseTo(150.064));
    const written = (await download()).objects[0];
    expect(written.width).toBeCloseTo(159);
    expect(written.height).toBeCloseTo(151.064);
    expect(written.left).toBeCloseTo(138);
    expect(written.top).toBeCloseTo(118);
  });

  it.each([false, true])("returns to the authored box when the final font fits after wider fallback metrics (ready=%s)", async ready => {
    const clock = fontClock(ready, false);
    await open(scene(150));
    if (!ready) {
      expect(textInGroup().height).toBeCloseTo(150.064);
      checkFrame((await download()).objects[0], 150);
      clock.useFinal();
      clock.release();
    }
    await vi.waitFor(() => expect(textInGroup().height).toBeCloseTo(45.2));
    expect(textInGroup().getCenterPoint()).toMatchObject({ x: 167, y: 118 });
    expect((await download()).objects[0]).toMatchObject({ width: 260, height: 150, left: 125, top: 109 });
  });

  it("releases fallback character widths when the deleted group is restored from history", async () => {
    const fallback = cache.getFontCache({ fontFamily: family, fontStyle: "normal", fontWeight: "normal" });
    for (const chars of ["W", " ", "W ", " W"]) fallback.set(chars, chars.length * 480);
    const request = gate();
    vi.spyOn(document.fonts, "load").mockImplementation(async declaration => {
      if (declaration.includes(family)) await request.pending;
      return [];
    });
    try {
      await open(scene(150));
      expect(textInGroup().height).toBeCloseTo(150.064);
      expect(await pick(textInGroup())).toBe(true);
      focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(0));
      request.release();
      await settle();
      for (let restore = 0; restore < 2; restore++) {
        await click(undo);
        await vi.waitFor(() => expect(textInGroup().height).toBeCloseTo(45.2));
        expect(textInGroup().getCenterPoint()).toMatchObject({ x: 167, y: 118 });
        expect((await download()).objects[0]).toMatchObject({ width: 260, height: 150, left: 125, top: 109 });
        if (restore === 0) await click(redo);
      }
    } finally {
      request.release();
      cache.clearFontCache(family);
    }
  });

  it("measures the live historical objects when the font arrives during Undo/Redo", async () => {
    const clock = fontClock(false);
    await open(scene(220));
    const original = textInGroup();
    await click('[data-tool="rect"]');
    await click(undo);
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(1));
    await click(redo);
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(2));
    expect(textInGroup() === original).toBe(false);
    expect(textInGroup().height).toBeCloseTo(45.2);
    clock.useFinal();
    clock.release();
    await vi.waitFor(() => expect(textInGroup().height).toBeCloseTo(150.064));
    checkFrame((await download()).objects[0], 220);
  });
});

it.each(["edited textbox", "sibling reflow"])("preserves Redo when an inline session only observes font layout (%s)", async scenario => {
  const family = "Inline layout";
  const box = { type: "Textbox", text: "Interactive text", fontFamily: family, fontSize: 30,
    width: 24, left: 10, top: 10, originX: "center", originY: "center" };
  const grouped = scenario === "sibling reflow";
  const root = grouped ? { type: "Group", left: 65, top: 42, objects: [
    { ...box, text: "A", fontFamily: "Arial", left: -120 },
    { type: "Barcode", encoding: "EAN13", text: "5901234123457", height: 60, fontFamily: family, left: 40 },
  ] } : box;
  const rect = { type: "Rect", width: 12, height: 8, left: 100, top: 20 };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, canvas: { ...target.canvas, objects: [rect, root] },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  canvas.setActiveObject(canvas.item(0));
  for (const type of ["keydown", "keyup"]) focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", bubbles: true }));
  await settle();
  await click(undo);
  const targetBox = (grouped ? (canvas.item(1) as Group).item(0) : canvas.item(1)) as IText;
  const affected = grouped ? (canvas.item(1) as Group).item(1) : targetBox;
  const initialWidth = affected.width;
  const initialLeft = targetBox.left;
  if (!grouped) canvas.setActiveObject(targetBox);
  targetBox.enterEditing();
  const ctx = canvas.getContext();
  const measure = ctx.measureText.bind(ctx);
  const glyphs = grouped
    ? vi.spyOn(ctx, "measureText").mockImplementation(text => ({ ...measure(text), width: 24 * text.length }))
    : vi.spyOn(FabricText.prototype, "_measureChar").mockReturnValue({ width: 10, kernedWidth: 10 });
  CanvasUtils.refreshChangedFonts(canvas, new Set([family.toLowerCase()]));
  expect(affected.width).toBeGreaterThan(initialWidth);
  if (grouped) expect(targetBox.left).not.toBe(initialLeft);
  const measured = CanvasUtils.serializeCanvas(canvas);
  targetBox.exitEditing();
  await settle();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(measured);
  expect(hasUnsavedChanges()).toBe(false);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(canvas.item(0).left).toBe(101);
  glyphs.mockRestore();
});

it("treats an identical pasted field name as literal and restores its binding on Undo", async () => {
  await pressEditorButton("Data");
  await click(".manual");
  const csv = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  csv.value = "资产编号\nM01\nM02";
  csv.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  await pressEditorButton("资产编号");
  await pressEditorButton(activeDataDialog().done);
  const box = canvas.getActiveObject() as IText;
  expect(box.labelDeskCsvBindings).toBe("+{资产编号}");
  expect(box.textAlign).toBe("left");
  box.enterEditing();
  const input = box.hiddenTextarea!;
  input.setSelectionRange(0, input.value.length);
  input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true }));
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
  box.exitEditing();
  await settle();
  expect(box.labelDeskCsvBindings).toBe("!{资产编号}");
  expect(document.querySelector(".csv-parts mark")).toBeNull();
  await click(undo);
  expect((canvas.getObjects().at(-1) as IText).labelDeskCsvBindings).toBe("+{资产编号}");
  await click(redo);
  expect((canvas.getObjects().at(-1) as IText).labelDeskCsvBindings).toBe("!{资产编号}");
});

it.each([
  { repeats: 35, styled: false },
  { repeats: 2, styled: true },
])("restores fitted field and replacement frames through repeated Undo and Redo (styled=$styled)", async ({ repeats, styled }) => {
  const column = "WarrantyReference".repeat(repeats);
  const box = new TextboxExt("x", {
    left: 120, top: 48, angle: 28, scaleX: 1.25, scaleY: 0.8,
    width: 20, fontSize: 40, fontAutoSize: true, textAlign: "right",
    styles: styled ? { 0: { 0: { fontSize: 56, fill: "navy" } } } : {},
  });
  canvas.add(box);
  canvas.setActiveObject(box);
  appendColumnField(box, column);
  if (styled) box.setSelectionStyles({ fontSize: 7, fontWeight: "bold" }, 2, 4);
  box.enterEditing();
  const input = box.hiddenTextarea!;
  const frame = () => ({
    text: box.text, binding: box.labelDeskCsvBindings, width: box.width, height: box.height,
    lines: [...box.textLines], corners: box.getCoords(), size: box.fontSize, styles: box.toObject().styles,
  });
  const replace = (inputType: string, text: string, selectionStart: number) => {
    input.dispatchEvent(new InputEvent("beforeinput", { inputType, bubbles: true }));
    input.value = text;
    input.setSelectionRange(selectionStart, text.length);
    input.dispatchEvent(new InputEvent("input", { inputType, bubbles: true }));
  };
  const field = frame();
  expect(field.width).toBe(20);
  if (styled) {
    expect(field.size).toBeGreaterThan(2);
    expect(box.styles[0][0].fontSize).toBeGreaterThan(field.size);
  } else {
    expect(field.lines.length).toBeGreaterThan(1);
  }
  box.setSelectionStart(1);
  box.setSelectionEnd(input.value.length);
  input.setSelectionRange(1, input.value.length);
  const replacement = "x" + "A".repeat(530);
  replace("insertFromPaste", replacement, replacement.length);
  const literal = frame();
  expect(literal.width).toBeGreaterThan(field.width);
  expect(literal.size).toBe(2);
  if (styled) expect(box.styles[0][0].fontSize).toBe(2);
  expect(literal.lines).toEqual([replacement]);
  for (let cycle = 0; cycle < 3; cycle++) {
    replace("historyUndo", field.text, 1);
    expect(frame()).toEqual(field);
    replace("historyRedo", replacement, replacement.length);
    expect(frame()).toEqual(literal);
  }
  box.exitEditing();
  await settle();
});

it("keeps legacy content hidden when undoing and redoing text edits and locking", async () => {
  LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
    ...target, canvas: { ...target.canvas, objects: [
      { type: "Textbox", text: "Label", width: 120, fontSize: 20 },
      { type: "Rect", width: 30, height: 20, visible: false },
    ] },
  })]);
  await openTarget("library");
  await click(discard);
  const box = canvas.item(0) as IText;
  canvas.setActiveObject(box);
  box.enterEditing();
  const input = box.hiddenTextarea!;
  input.value = "LabelX";
  input.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "X", bubbles: true }));
  box.exitEditing();
  await settle();
  await click(editAction("lock"));
  expect(canvas.item(0)).toMatchObject({ labelDeskLocked: true, text: "LabelX" });
  expect(canvas.item(1).visible).toBe(false);
  await click(undo);
  expect(canvas.item(1).visible).toBe(false);
  expect(canvas.item(0)).toMatchObject({ visible: true, text: "LabelX" });
  expect(canvas.getActiveObject()).toBe(canvas.item(0));
  await click(undo);
  expect(canvas.item(0)).toMatchObject({ visible: true, text: "Label" });
  expect(canvas.item(1).visible).toBe(false);
  expect(button(undo).disabled).toBe(true);
  await click(redo);
  expect(canvas.item(0)).toMatchObject({ visible: true, text: "LabelX" });
  await click(redo);
  expect(canvas.item(1).visible).toBe(false);
  expect(canvas.item(0)).toMatchObject({ labelDeskLocked: true });
  expect(canvas.item(0)).toMatchObject({ visible: true, text: "LabelX" });
});

it("restores fixed-size legacy mixed text, character styles and bounds on repeated inline undo and redo", async () => {
  const box = new TextboxExt("x\r\nxy{sku}", {
    left: 120, top: 48, angle: 18, width: 75, fontSize: 20, textAlign: "right",
    styles: { 1: { 1: { fill: "navy", fontSize: 32 } } },
  });
  // Older templates can store the field directly in the text.
  canvas.add(box);
  canvas.setActiveObject(box);
  box.enterEditing();
  const input = box.hiddenTextarea!;
  const state = () => ({
    text: box.text, binding: box.labelDeskCsvBindings, styles: box.toObject().styles,
    width: box.width, corners: box.getCoords(),
  });
  const field = state();
  expect(box.fontAutoSize).toBe(false);
  expect(field.styles).toEqual([{ start: 2, end: 3, style: { fill: "navy", fontSize: 32 } }]);
  const native = input.value;
  const edit = (type: string, text: string, start: number) => {
    input.value = text;
    input.setSelectionRange(start, text.length);
    input.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  box.setSelectionStart(2);
  box.setSelectionEnd(box._text.length);
  input.setSelectionRange(2, native.length);
  input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true }));
  const replacement = "x\n" + "z".repeat(530);
  edit("insertFromPaste", replacement, replacement.length);
  const literal = state();
  expect(literal.styles).toEqual([]);
  expect(literal.width).toBeGreaterThan(field.width);
  for (let cycle = 0; cycle < 3; cycle++) {
    edit("historyUndo", native, 2);
    expect(state()).toEqual(field);
    edit("historyRedo", replacement, replacement.length);
    expect(state()).toEqual(literal);
  }
  box.exitEditing();
  await settle();
});

it("keeps a style-only edit of mixed text in document history after leaving inline redo", async () => {
  const box = new TextboxExt("x\nxy{sku}", { width: 100, styles: { 1: { 1: { fill: "navy" } } } });
  box.labelDeskCsvBindings = "+{sku}";
  canvas.add(box);
  canvas.setActiveObject(box);
  canvas.fire("object:modified", { target: box });
  await settle();
  const originalBindings = box.labelDeskCsvBindings;
  box.enterEditing();
  const input = box.hiddenTextarea!;
  box.setSelectionStart(2);
  box.setSelectionEnd(4);
  input.setSelectionRange(2, 4);
  input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true }));
  const change = (type: string, start: number) => {
    input.setSelectionRange(start, 4);
    input.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  change("insertFromPaste", 4);
  change("historyUndo", 2);
  expect(box.styles[1][1].fill).toBe("navy");
  change("historyRedo", 4);
  expect(box.toObject().styles).toEqual([]);
  expect(box.labelDeskCsvBindings).toEqual(originalBindings);
  box.exitEditing();
  await settle();
  await click(undo);
  const restored = canvas.getObjects().at(-1) as TextboxExt;
  expect(restored.text).toBe("x\nxy{sku}");
  expect(restored.styles[1][1].fill).toBe("navy");
  await click(redo);
  expect((canvas.getObjects().at(-1) as TextboxExt).toObject().styles).toEqual([]);
});

it.each(["left", "center", "right"] as const)("keeps mirrored multiline %s caret hits at their displayed indices", async textAlign => {
  const box = new TextboxExt("ABCDE\n甲乙丙", {
    textAlign, width: 240, fontSize: 24, angle: 27, flipX: true, scaleX: 1.25, charSpacing: 100,
  });
  canvas.add(box);
  const scene = vi.spyOn(canvas, "getScenePoint");
  for (const index of [0, 1, 4, 5, 6, 7, 8, 9]) {
    const caret = box._getCursorBoundaries(index, true);
    const local = new Point(caret.left + caret.leftOffset, caret.top + caret.topOffset + 2);
    scene.mockReturnValue(local.transform(box.calcTransformMatrix()));
    expect(box.getSelectionStartFromPointer(new MouseEvent("mousedown"))).toBe(index);
  }
  await settle();
});

it("maps an RTL caret on the second transformed line back to its insertion index", async () => {
  const box = new TextboxExt("שלום\nאבגד", {
    textAlign: "center", charSpacing: 150, width: 180, fontSize: 22, angle: 27, flipX: true,
  });
  canvas.add(box);
  expect(box.direction).toBe("rtl");
  const index = 7;
  const caret = box._getCursorBoundaries(index, true);
  const local = new Point(caret.left + caret.leftOffset, caret.top + caret.topOffset + 2);
  vi.spyOn(canvas, "getScenePoint").mockReturnValue(local.transform(box.calcTransformMatrix()));
  expect(box.getSelectionStartFromPointer(new MouseEvent("mousedown"))).toBe(index);
  await settle();
});

it.each([
  { align: "right", direction: "ltr", bound: true, count: 250, anchor: "right" },
  { align: "left", direction: "ltr", bound: true, count: 6000, anchor: "left" },
  { align: "center", direction: "ltr", bound: false, count: 250, anchor: "center" },
  { align: "justify", direction: "rtl", bound: false, count: 6000, anchor: "right" },
] as const)("anchors the final auto-fit frame through first paste and history ($align, bound=$bound)", async ({ align, direction, bound, count, anchor }) => {
  const box = new TextboxExt(bound ? "x{sku}" : "plain", {
    left: 120, top: 48, width: 100, fontSize: 40, angle: 23, scaleX: 1.3, scaleY: 0.8,
    fontAutoSize: true, textAlign: align, direction,
  });
  if (bound) box.labelDeskCsvBindings = "+{sku}#1";
  canvas.add(box);
  canvas.setActiveObject(box);
  box.enterEditing();
  const input = box.hiddenTextarea!;
  const originalText = box.text;
  const initial = box.toObject();
  const origin = box.getPositionByOrigin(anchor, "top");
  const changed = "A".repeat(count);
  const inputEvent = (type: string, value: string, start: number) => {
    input.value = value;
    input.setSelectionRange(start, value.length);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: type }));
  };
  try {
    box.setSelectionStart(0);
    box.setSelectionEnd(originalText.length);
    input.setSelectionRange(0, originalText.length);
    input.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "insertFromPaste" }));
    inputEvent("insertFromPaste", changed, changed.length);
    const pasted = box.toObject();
    expect(box.text).toBe(changed);
    expect(pasted.fontSize).toBeLessThan(initial.fontSize);
    if (count === 6000) {
      expect(pasted.fontSize).toBe(2);
      expect(pasted.width).toBeGreaterThan(initial.width);
    } else {
      expect(pasted.width).toBe(initial.width);
    }
    const actual = box.getPositionByOrigin(anchor, "top");
    expect(actual.x).toBeCloseTo(origin.x, 8);
    expect(actual.y).toBeCloseTo(origin.y, 8);
    inputEvent("historyUndo", originalText, 0);
    expect(box.toObject()).toEqual(initial);
    inputEvent("historyRedo", changed, changed.length);
    expect(box.toObject()).toEqual(pasted);
  } finally {
    box.exitEditing();
    await settle();
  }
});

// P1-071: local raster insertion through the toolbar, drop and paste paths.
function rasterFile(name: string, type = "image/png", bytes = [1, 2, 3]): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

// P1-072: local SVG vector insertion.
const shapesSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 48">
  <rect x="0" y="0" width="32" height="48"/>
  <circle cx="56" cy="24" r="12"/>
  <path d="M76 0 L96 24 L76 48 Z"/>
</svg>`;

const paddedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">
  <rect x="12" y="16" width="32" height="48"/>
  <circle cx="76" cy="40" r="12"/>
  <path d="M96 16 L116 40 L96 64 Z"/>
</svg>`;

// P1-072 review: the circle reaches 15 units outside the root viewport.
const clippedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><circle cx="5" cy="25" r="20"/><rect x="80" y="10" width="10" height="30"/></svg>`;

// P1-072-F01: a 200 x 100 viewport around a 100 x 100 viewBox.
const wideSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 100" preserveAspectRatio="xMinYMid meet">
  <rect x="0" y="20" width="30" height="60" fill="black"/>
  <circle cx="75" cy="50" r="15" fill="black"/>
</svg>`;
const wideDefaultSvg = wideSvg.replace(' preserveAspectRatio="xMinYMid meet"', "");
const wideSliceSvg = wideSvg.replace("xMinYMid meet", "xMidYMid slice");

// P1-072-F01: the root crop and the rectangle's own crop must both survive
// ungrouping in the same coordinate space.
const clippedChildSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
  <defs><clipPath id="window"><rect x="20" y="0" width="40" height="50"/></clipPath></defs>
  <circle cx="5" cy="25" r="20"/>
  <rect x="60" y="10" width="30" height="30" clip-path="url(#window)" fill="black"/>
</svg>`;

const externalSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
  <image href="https://example.test/pixel.png" width="10" height="10"/>
  <rect width="4" height="4"/>
</svg>`;

function svgFile(name = "shapes.svg", source = shapesSvg): File {
  return new File([source], name, { type: "image/svg+xml" });
}

function worldBoundsOf(object: FabricObject) {
  const matrix = object.calcTransformMatrix();
  return util.makeBoundingBoxFromPoints([
    new Point(-object.width / 2, -object.height / 2),
    new Point(object.width / 2, -object.height / 2),
    new Point(object.width / 2, object.height / 2),
    new Point(-object.width / 2, object.height / 2),
  ].map(point => point.transform(matrix)));
}

function relativeClipMatrix(object: FabricObject) {
  return object.clipPath
    ? util.multiplyTransformMatrices(object.calcTransformMatrix(), object.clipPath.calcOwnMatrix())
    : undefined;
}

function expectMatrixClose(actual: TMat2D | undefined, expected: TMat2D) {
  expect(actual).toBeDefined();
  actual!.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 6));
}

function imageDecode(width = 64, height = 32) {
  return async (url: string) => new FabricImage(
    { src: url, naturalWidth: width, naturalHeight: height } as unknown as HTMLImageElement,
    { width, height },
  );
}

function fileTransfer(files: File[]): DataTransfer {
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  return data;
}

function dropFiles(files: File[]): DragEvent {
  const event = new DragEvent("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: fileTransfer(files) });
  document.querySelector(".upper-canvas")!.dispatchEvent(event);
  return event;
}

function pasteFiles(files: File[], target: Element = document.querySelector(".upper-canvas")!): ClipboardEvent {
  const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: fileTransfer(files) });
  target.dispatchEvent(event);
  return event;
}

/** Simulate another application replacing the system clipboard with files. */
function copyExternalFiles(files: File[]) {
  systemClipboard = fileTransfer(files);
}

/** Model a browser that refuses the synchronous paste command. */
function withoutNativePaste() {
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: (command: string) => command === "paste" ? false : nativeClipboardCommand(command),
  });
}

const editAction = (action: string) => `[data-edit="${action}"]`;

it("keeps object commands local to the canvas while a launcher, toolbar or zoom button owns focus", async () => {
  const active = canvas.getActiveObject();
  const before = CanvasUtils.serializeCanvas(canvas);
  const commands = [
    { key: "Delete" }, { key: "Backspace" }, { key: "ArrowRight" }, { key: "ArrowUp", shiftKey: true },
    { key: "d", ctrlKey: true }, { key: "d", metaKey: true }, { key: "a", ctrlKey: true },
    { key: " ", code: "Space" }, { key: "Escape" },
  ];
  for (const selector of [".save-button", '[data-tool="text"]',
    editAction("duplicate"), "[data-zoom=actual]"]) {
    const control = document.querySelector<HTMLElement>(selector)!;
    control.focus();
    expect(document.activeElement, selector).toBe(control);
    for (const init of commands) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      control.dispatchEvent(event);
      expect(event.defaultPrevented, selector + init.key).toBe(false);
      control.dispatchEvent(new KeyboardEvent("keyup", { ...init, bubbles: true }));
    }
    await settle();
    expect(canvas.getActiveObject(), selector).toBe(active);
    expect(CanvasUtils.serializeCanvas(canvas), selector).toEqual(before);
  }
  const area = focusCanvas();
  area.dispatchEvent(new KeyboardEvent("keydown", { key: "d", metaKey: true, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(canvas.size()).toBe(4));
  await click(undo);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
});

it("does not stack Save on an open select or its focused option and resumes Save when closed", async () => {
  await click('[data-tool="rect"]');
  const select = document.querySelector<HTMLSelectElement>("#pp-fill")!;
  const original = select.value;
  const before = CanvasUtils.serializeCanvas(canvas);
  select.style.appearance = "base-select";
  const matches = select.matches.bind(select);
  let expanded = true;
  vi.spyOn(select, "matches").mockImplementation(test => test === ":open" ? expanded : matches(test));
  select.focus();
  for (const target of [select, select.options[0]]) {
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const event = new KeyboardEvent("keydown", { key: "s", ...modifier, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      await settle();
      expect(event.defaultPrevented).toBe(true);
      expect(document.querySelector(".save-dialog")).toBeNull();
      expect(select.value).toBe(original);
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    }
  }
  expanded = false;
  select.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true }));
  await settle();
  expect(document.querySelectorAll(".save-dialog")).toHaveLength(1);
  expect(document.activeElement).toBe(document.querySelector(".save-dialog .name input"));
});

it("steps only the focused coordinate and preserves input commands and composition", async () => {
  const input = document.querySelector<HTMLInputElement>("#pp-x")!;
  const active = canvas.getActiveObject()!;
  const before = CanvasUtils.serializeCanvas(canvas);
  const startX = Number(input.value);
  const startY = active.top;
  input.focus();
  for (const init of [
    { key: "Delete" }, { key: "Backspace" }, { key: "ArrowRight" }, { key: "d", ctrlKey: true },
    { key: "a", metaKey: true }, { key: "ArrowDown", isComposing: true }, { key: "ArrowUp", keyCode: 229 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented, init.key).toBe(false);
  }
  // The browser would issue input/change unless the native step is cancelled.
  for (const init of [
    { key: "ArrowUp", altKey: true }, { key: "ArrowDown", ctrlKey: true }, { key: "ArrowUp", metaKey: true },
  ]) {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented, init.key).toBe(true);
  }
  await settle();
  expect(Number(input.value)).toBe(startX);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true, cancelable: true }));
  await settle();
  expect(Number(input.value)).toBeCloseTo(startX + 0.5, 6);
  expect(active.top).toBe(startY);
  expect(canvas.getActiveObject()).toBe(active);
  await click(undo);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
});

it("does not treat system modifiers, composition, or consumed keys as canvas commands", async () => {
  const active = canvas.getActiveObject();
  const before = CanvasUtils.serializeCanvas(canvas);
  const area = focusCanvas();
  for (const init of [
    { key: "Delete", shiftKey: true }, { key: "Backspace", metaKey: true }, { key: "Delete", ctrlKey: true },
    { key: "ArrowLeft", altKey: true }, { key: "ArrowRight", ctrlKey: true },
    { key: "ArrowUp", metaKey: true, shiftKey: true }, { key: " ", code: "Space", ctrlKey: true },
    { key: "a", ctrlKey: true, shiftKey: true }, { key: "a", metaKey: true, altKey: true },
    { key: "d", ctrlKey: true, isComposing: true }, { key: "d", metaKey: true, keyCode: 229 },
    { key: "z", metaKey: true, ctrlKey: true }, { key: "z", metaKey: true, altKey: true },
    { key: "y", ctrlKey: true, shiftKey: true }, { key: "s", ctrlKey: true, metaKey: true },
    { key: "p", ctrlKey: true },
  ]) {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    area.dispatchEvent(event);
    expect(event.defaultPrevented, init.key).toBe(false);
  }
  for (const key of ["Delete", "ArrowDown"]) {
    area.addEventListener("keydown", e => e.preventDefault(), { once: true });
    area.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  }
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(canvas.getActiveObject()).toBe(active);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
});

it("keeps incidental clipboard events native on controls and honors only explicit menu or toolbar commands", async () => {
  const original = types();
  const initial = canvas.getActiveObject();
  key("c");
  const marker = systemClipboard.getData("application/x-labeldesk-object");
  expect(marker).toContain("labeldesk-clipboard:");
  const leaveAlone = async (target: Element, expected = marker) => {
    for (const action of ["copy", "cut", "paste"]) {
      const event = new ClipboardEvent(action, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: action === "paste" ? systemClipboard : new DataTransfer() });
      target.dispatchEvent(event);
      expect(event.defaultPrevented, action).toBe(false);
    }
    await settle();
    expect(types()).toEqual(original);
    expect(canvas.getActiveObject()).toBe(initial);
    expect(systemClipboard.getData("application/x-labeldesk-object")).toBe(expected);
  };
  const save = button(".save-button");
  save.focus();
  await leaveAlone(save);
  await leaveAlone(document.body);
  await openCanvasMenu();
  await leaveAlone(document.activeElement!);
  canvasMenuButton(activeCanvasMenu().copy).click();
  await settle();
  const copy = systemClipboard.getData("application/x-labeldesk-object");
  expect(copy).toContain("labeldesk-clipboard:");
  expect(copy).not.toBe(marker);
  const paste = button(editAction("paste"));
  paste.focus();
  await leaveAlone(paste, copy);
  paste.click();
  await vi.waitFor(() => expect(types()).toEqual([...original, "circle"]));
  // The synchronous permission must be gone after the explicit action.
  const incidental = new ClipboardEvent("cut", { bubbles: true, cancelable: true });
  Object.defineProperty(incidental, "clipboardData", { value: new DataTransfer() });
  paste.dispatchEvent(incidental);
  await settle();
  expect(incidental.defaultPrevented).toBe(false);
  expect(types()).toEqual([...original, "circle"]);
  await click(undo);
  expect(types()).toEqual(original);
});

it("allows a fresh Enter but cancels auto-repeat across the edit strip and its menus only", async () => {
  const allowed = (selector: string, repeat: boolean, key = "Enter") => {
    const event = new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
    return document.querySelector(selector)!.dispatchEvent(event);
  };
  for (const selector of [undo, editAction("delete"), editAction("duplicate"), editAction("more")]) {
    expect(allowed(selector, false)).toBe(true);
    expect(allowed(selector, true)).toBe(false);
    expect(allowed(selector, false)).toBe(true);
  }
  await click(editAction("copy"));
  await click(editAction("more"));
  expect(document.querySelector(editAction("hide"))).toBeNull();
  for (const selector of [editAction("paste-internal")]) {
    expect(allowed(selector, false)).toBe(true);
    expect(allowed(selector, true)).toBe(false);
  }
  await click(editAction("more"));
  await click(editAction("arrange"));
  expect(allowed('[data-align="safe-left"]', true)).toBe(false);
  expect(allowed('[data-align="safe-left"]', false)).toBe(true);
  await click(editAction("arrange"));
  expect(allowed("#pp-x", true)).toBe(true);
  expect(allowed(editAction("duplicate"), false, " ")).toBe(true);
});

it("moves undo and redo to the edit strip and uses the same clipboard as shortcuts", async () => {
  expect(document.querySelector(".topbar .undo-cluster, .props .delete, .props .group-btn")).toBeNull();
  expect(button(undo).closest(".edit-strip")).toBeTruthy();
  const original = types();
  await click(editAction("copy"));
  key("v");
  await settle();
  expect(types()).toEqual([...original, "circle"]);
  await click(undo);
  expect(types()).toEqual(original);
  key("c");
  await settle();
  await click(editAction("paste"));
  expect(types()).toEqual([...original, "circle"]);
  await click(editAction("cut"));
  expect(types()).toEqual(original);
  expect(canvas.getActiveObject()).toBeUndefined();
  for (const action of ["copy", "cut", "duplicate", "delete", "arrange", "group", "lock"]) {
    expect(button(editAction(action)).disabled, action).toBe(true);
  }
  await click(editAction("paste"));
  await click(editAction("duplicate"));
  expect(types()).toEqual([...original, "circle", "circle"]);
  await click(undo);
  expect(types()).toEqual([...original, "circle"]);
  await click(redo);
  await click(editAction("delete"));
  expect(types()).toEqual([...original, "circle"]);
  await click(undo);
  expect(types()).toEqual([...original, "circle", "circle"]);
});

it("requires explicit internal paste on native denial and leaves the artwork on a failed cut", async () => {
  const original = canvas.getActiveObject()!;
  const before = CanvasUtils.serializeCanvas(canvas);
  await click(editAction("copy"));
  withoutNativePaste();
  await click(editAction("paste"));
  expect(document.querySelector(".paste-notice")?.textContent).toContain(activeClipboard().menuPasteHint);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(canvas.getActiveObject()).toBe(original);
  await click(editAction("more"));
  await click(editAction("paste-internal"));
  expect(document.querySelector(".paste-notice")).toBeNull();
  expect(types()).toEqual(["textbox", "rect", "circle", "circle"]);
  await click(undo);
  const selected = canvas.getActiveObject()!;
  const failure = new Error("clone rejected");
  vi.spyOn(selected, "clone").mockRejectedValueOnce(failure);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await click(editAction("cut"));
  expect(log).toHaveBeenCalledWith("Could not copy selection:", failure);
  expect(canvas.getActiveObject()).toBe(selected);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(button(redo).disabled).toBe(false);
});

it("keeps the arrangement menu out of canvas commands and distinguishes selection and safe area", async () => {
  const before = CanvasUtils.serializeCanvas(canvas);
  await click(editAction("arrange"));
  const safe = button('[data-align="safe-left"]');
  expect(document.querySelector('[data-align="objects-left"]')).toBeNull();
  expect(document.activeElement).toBe(safe);
  for (const key of ["ArrowRight", "Delete", "End", "Home", "Escape"]) {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await settle();
  }
  expect(document.querySelector(".edit-menu")).toBeNull();
  expect(document.activeElement).toBe(button(editAction("arrange")));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  key("a");
  await settle();
  const offsets = () => canvas.getObjects().map(o => o.getBoundingRect().left - canvas.item(0).getBoundingRect().left);
  const delta = offsets();
  await openCanvasMenu();
  expect(document.querySelector("[data-align]")).toBeNull();
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  await click(editAction("group"));
  await click(editAction("arrange"));
  await click('[data-align="safe-center-h"]');
  const area = canvas.getSafeAreaBounds();
  const bounds = canvas.getActiveObject()!.getBoundingRect();
  expect(bounds.left + bounds.width / 2).toBeCloseTo(area.left + area.width / 2);
  await click(editAction("ungroup"));
  expect(canvas.getActiveObjects()).toHaveLength(3);
  offsets().forEach((value, i) => expect(value).toBeCloseTo(delta[i], 6));
  await click(editAction("arrange"));
  await click('[data-align="objects-left"]');
  offsets().forEach(value => expect(value).toBeCloseTo(0, 6));
  await click(undo);
  offsets().forEach((value, i) => expect(value).toBeCloseTo(delta[i], 6));
});

it("keeps a locked object selectable only for unlocking, without editing or adding navigation history", async () => {
  const circle = canvas.item(2);
  canvas.setActiveObject(circle);
  await settle();
  const lock = editAction("lock");
  await click(lock);
  expect(button(lock).querySelector('[data-hugeicon="unlock"]')).toBeTruthy();
  expect(button(editAction("delete")).disabled).toBe(true);
  expect(canvas.getActiveObjects()).toEqual([]);
  expect(circle.evented).toBe(false);
  const point = circle.getCenterPoint().transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const press = async (x: number, y: number) => {
    canvas.upperCanvasEl.dispatchEvent(new PointerEvent("pointerdown", {
      clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true,
    }));
    await settle();
  };
  await press(-100, -100);
  expect(button(lock).disabled).toBe(true);
  await press(point.x, point.y);
  expect(button(lock).disabled).toBe(false);
  const before = circle.getCenterPoint();
  for (const key of ["ArrowRight", "Delete"]) window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  expect(circle.getCenterPoint()).toEqual(before);
  expect(canvas.contains(circle)).toBe(true);
  await click(lock);
  expect(canvas.getActiveObject()).toBe(circle);
  expect(circle.evented && circle.selectable).toBe(true);
  await click(undo);
  expect(canvas.item(2).selectable).toBe(false);
  await click(undo);
  expect(canvas.item(2).selectable).toBe(true);
  await click(redo);
  expect(canvas.item(2).evented).toBe(false);
});

it("unlocks the original multi-selection in one step and preserves group boundaries", async () => {
  key("a");
  await settle();
  const objects = canvas.getObjects();
  const lock = editAction("lock");
  await click(lock);
  expect(canvas.getActiveObjects()).toEqual([]);
  await click(lock);
  expect(canvas.getActiveObjects()).toEqual(objects);
  await click(editAction("group"));
  const group = canvas.item(0);
  await click(lock);
  await click(lock);
  expect(canvas.getActiveObject()).toBe(group);
  expect(types()).toEqual(["group"]);
});

it("groups, ungroups and unlocks through the strip without an ordinary hide command", async () => {
  key("a");
  await settle();
  await click(editAction("group"));
  expect(types()).toEqual(["group"]);
  await click(editAction("ungroup"));
  expect(types()).toEqual(["textbox", "rect", "circle"]);
  await click(editAction("lock"));
  expect(canvas.getActiveObjects()).toHaveLength(0);
  expect(canvas.getObjects().every(o => !o.selectable)).toBe(true);
  await click(editAction("lock"));
  expect(canvas.getActiveObjects()).toHaveLength(3);
  expect(canvas.getObjects().every(o => o.visible && o.selectable)).toBe(true);
  expect(document.querySelector(".layers, [data-edit=hide]")).toBeNull();
  await click(undo);
  expect(canvas.getObjects().every(o => o.visible && !o.selectable)).toBe(true);
});

it("does not delete an object during composition or act on an inline text selection", async () => {
  const before = types();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", isComposing: true, bubbles: true }));
  expect(types()).toEqual(before);
  const text = canvas.item(0) as TextboxExt;
  canvas.setActiveObject(text);
  text.enterEditing();
  text.selectAll();
  await settle();
  expect(button(editAction("delete")).disabled).toBe(true);
  expect(button(editAction("cut")).disabled).toBe(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  expect(types()).toEqual(before);
  text.exitEditing();
  await settle();
  expect(button(editAction("delete")).disabled).toBe(false);
});

async function openEmptyLabel(width: number, height: number, extraLabel: Record<string, unknown> = {}) {
  const template = ExportedLabelTemplateSchema.parse({
    ...target,
    label: { ...target.label, size: { width, height }, ...extraLabel },
    canvas: { ...target.canvas, objects: [] },
  });
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  expect(types()).toEqual([]);
}

function imageBounds(object: FabricObject) {
  const rect = object.getBoundingRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function expectBounds(
  object: FabricObject,
  expected: { left: number; top: number; width: number; height: number },
) {
  const actual = imageBounds(object);
  expect(actual.left).toBeCloseTo(expected.left, 6);
  expect(actual.top).toBeCloseTo(expected.top, 6);
  expect(actual.width).toBeCloseTo(expected.width, 6);
  expect(actual.height).toBeCloseTo(expected.height, 6);
}

function selectObject(predicate: (object: FabricObject) => boolean): FabricObject {
  const object = canvas.getObjects().find(predicate);
  expect(object).toBeTruthy();
  canvas.setActiveObject(object!);
  canvas.renderAll();
  return object!;
}

async function openCanvasMenu() {
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, clientX: 20, clientY: 20,
  }));
  await settle();
}

function canvasMenuButton(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')]
    .find(element => element.textContent.trim().startsWith(label));
  expect(button, label).toBeTruthy();
  return button!;
}

function canvasMenuExactButton(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')]
    .find(element => element.textContent.trim() === label);
  expect(button, label).toBeTruthy();
  return button!;
}

it("inserts dropped raster files centered in file order as one undo step", async () => {
  await openEmptyLabel(240, 128);
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode(64, 32));
  const before = types();
  dropFiles([
    rasterFile("one.png", "image/png", [1]),
    rasterFile("two.jpg", "image/jpeg", [2]),
  ]);
  await vi.waitFor(() => expect(types()).toEqual([...before, "image", "image"]));
  expect(decode).toHaveBeenCalledTimes(2);
  const inserted = canvas.getObjects().slice(-2);
  expect((inserted[0] as FabricImage).getSrc()).toMatch(/^data:image\/png;base64,AQ==$/);
  expect((inserted[1] as FabricImage).getSrc()).toMatch(/^data:image\/jpeg;base64,Ag==$/);
  // 64x32 in a 240x128 label: the product geometry stays centered rather
  // than being placed with its top-left corner at the paper origin.
  expect(imageBounds(inserted[0])).toEqual({ left: 88, top: 48, width: 64, height: 32 });
  expect(imageBounds(inserted[1])).toEqual({ left: 88, top: 48, width: 64, height: 32 });
  expect(canvas.getActiveObjects()).toHaveLength(2);
  expect(canvas.getActiveObjects()).toEqual(inserted);

  await click(undo);
  expect(types()).toEqual(before);
  expect(button(redo).disabled).toBe(false);
});

it("centers a toolbar-picked raster image and preserves its ratio", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([rasterFile("wide.png")] as unknown as FileList);
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode(400, 200));
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["image"]));
  // 400x200 fits to 0.8 x 240 = 192 wide, 96 high, centered at (120, 64).
  expectBounds(canvas.getObjects()[0], { left: 24, top: 16, width: 192, height: 96 });
  expect(decode).toHaveBeenCalledOnce();
  expect(canvas.getActiveObject()).toBe(canvas.getObjects()[0]);
});

it("centers a pasted external raster image on the label", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode(64, 32));
  copyExternalFiles([rasterFile("clip.png")]);
  key("v");
  await vi.waitFor(() => expect(types()).toEqual(["image"]));
  expectBounds(canvas.getObjects()[0], { left: 88, top: 48, width: 64, height: 32 });
});

it("keeps multiple inserted images centered through group", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FabricImage, "fromURL").mockImplementation(async (url: string) =>
    url.endsWith("Ag==") ? imageDecode(32, 64)(url) : imageDecode(64, 32)(url));
  dropFiles([rasterFile("wide.png", "image/png", [1]), rasterFile("tall.png", "image/png", [2])]);
  await vi.waitFor(() => expect(types()).toEqual(["image", "image"]));
  const [wide, tall] = canvas.getObjects();
  expectBounds(wide, { left: 88, top: 48, width: 64, height: 32 });
  expectBounds(tall, { left: 104, top: 32, width: 32, height: 64 });

  const selection = canvas.getActiveObject()!;
  expect(selection).toBeInstanceOf(ActiveSelection);
  expectBounds(selection, { left: 88, top: 32, width: 64, height: 64 });

  button('.edit-strip [data-edit="group"]').click();
  await settle();
  const group = canvas.getActiveObject()!;
  expect(group.type).toBe("group");
  expectBounds(group, { left: 88, top: 32, width: 64, height: 64 });
});

it("pastes the editor object when its copy is newer than an external PNG", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  copyExternalFiles([rasterFile("older.png")]);
  const rect = selectObject(object => object.type === "rect");
  key("c");
  await settle();
  const before = types();
  key("v");
  await settle();

  // Ctrl+C replaced the system clipboard with the internal marker, so Ctrl+V
  // must paste the rectangle and never decode the older OS image.
  expect(decode).not.toHaveBeenCalled();
  expect(types()).toEqual([...before, "rect"]);
  expect(canvas.getActiveObject()?.type).toBe("rect");
  expect((canvas.getActiveObject() as FabricObject).left).toBeCloseTo((rect.left ?? 0) + 10, 8);
});

it("pastes a newer external PNG over the older editor object", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  selectObject(object => object.type === "rect");
  key("c");
  await settle();
  copyExternalFiles([rasterFile("newer.png")]);
  const before = types();
  key("v");
  await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));

  expect(decode).toHaveBeenCalledOnce();
  expect(canvas.getActiveObject()?.type).toBe("image");
  const center = canvas.getActiveObject()!.getCenterPoint();
  const label = canvas.getLabelBounds();
  expect(center.x).toBeCloseTo(label.startX + label.width / 2);
  expect(center.y).toBeCloseTo(label.startY + label.height / 2);
  // The stale internal object was not pasted on top of the new PNG.
  expect(types().filter(type => type === "rect")).toHaveLength(before.filter(type => type === "rect").length);
});

it("switches between editor and external copies in both directions", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  const rect = selectObject(object => object.type === "rect");

  copyExternalFiles([rasterFile("first.png")]);
  key("c");
  await settle();
  const before = types();
  key("v");
  await settle();
  expect(types()).toEqual([...before, "rect"]);
  expect(decode).not.toHaveBeenCalled();
  await click(undo);

  copyExternalFiles([rasterFile("second.png")]);
  key("v");
  await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
  expect(decode).toHaveBeenCalledOnce();

  selectObject(object => object.type === "rect");
  key("c");
  await settle();
  key("v");
  await settle();
  expect(types()).toEqual([...before, "image", "rect"]);
  expect(decode).toHaveBeenCalledOnce();

  // The internal clone is still available after the external round trip.
  key("v");
  await settle();
  expect(types()).toEqual([...before, "image", "rect", "rect"]);
  expect(decode).toHaveBeenCalledOnce();
});

it("writes the keyboard clipboard marker from context-menu copy", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  copyExternalFiles([rasterFile("older.png")]);
  const rect = selectObject(object => object.type === "rect");
  const before = types();

  await openCanvasMenu();
  canvasMenuButton(activeCanvasMenu().copy).click();
  await settle();
  // Right-click Copy replaces the external image with the internal marker,
  // exactly like Ctrl+C, so a later keyboard paste prefers the rectangle.
  expect(systemClipboard.getData("application/x-labeldesk-object")).toContain("labeldesk-clipboard:");
  expect(systemClipboard.files).toHaveLength(0);

  // The menu keeps its direct internal paste.
  await openCanvasMenu();
  const paste = canvasMenuButton(activeCanvasMenu().paste);
  expect(paste.disabled).toBe(false);
  paste.click();
  await settle();
  expect(types()).toEqual([...before, "rect"]);
  expect((canvas.getActiveObject() as FabricObject).left).toBeCloseTo((rect.left ?? 0) + 10, 8);
  expect(decode).not.toHaveBeenCalled();
  await click(undo);

  // A keyboard paste now follows the menu copy instead of the older PNG.
  key("v");
  await settle();
  expect(types()).toEqual([...before, "rect"]);
  expect(decode).not.toHaveBeenCalled();
  await click(undo);

  // A later external copy still wins, so the marker is not sticky.
  copyExternalFiles([rasterFile("newer.png")]);
  key("v");
  await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
  expect(decode).toHaveBeenCalledOnce();
});

it("writes the keyboard clipboard marker from context-menu cut and keeps history", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  copyExternalFiles([rasterFile("older.png")]);
  selectObject(object => object.type === "rect");
  const before = types();
  const rectCount = before.filter(type => type === "rect").length;

  await openCanvasMenu();
  canvasMenuButton(activeCanvasMenu().cut).click();
  await vi.waitFor(() => expect(types().filter(type => type === "rect")).toHaveLength(rectCount - 1));
  expect(systemClipboard.getData("application/x-labeldesk-object")).toContain("labeldesk-clipboard:");

  // Cut is still one normal history step.
  await click(undo);
  expect(types().filter(type => type === "rect")).toHaveLength(rectCount);
  await click(redo);
  expect(types().filter(type => type === "rect")).toHaveLength(rectCount - 1);

  // Ctrl+V restores the shape from the marker instead of the older PNG.
  key("v");
  await vi.waitFor(() => expect(types().filter(type => type === "rect")).toHaveLength(rectCount));
  expect(types()).not.toContain("image");
  expect(decode).not.toHaveBeenCalled();

  // A newer external image still wins over the internal cut.
  copyExternalFiles([rasterFile("newer.png")]);
  key("v");
  await vi.waitFor(() => expect(types()).toContain("image"));
  expect(decode).toHaveBeenCalledOnce();
});

describe("button paste through the async browser clipboard", () => {
  const item = (parts: Record<string, string | Blob>) => new ClipboardItem(Object.fromEntries(
    Object.entries(parts).map(([type, data]) => [type, typeof data === "string" ? new Blob([data], { type }) : data]),
  ));
  const fromMenu = async () => {
    await openCanvasMenu();
    canvasMenuButton(activeCanvasMenu().paste).click();
    await settle();
  };

  it("reads a sanitized editor marker, external text and a newer image without duplicating formats", async () => {
    withoutNativePaste();
    const read = vi.spyOn(navigator.clipboard, "read");
    const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
    const original = types();
    await click(editAction("copy"));
    const html = systemClipboard.getData("text/html").replace(/<!--.*?-->/, "");
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce([item({ "text/html": html })]);
    await click(editAction("paste"));
    expect(types()).toEqual([...original, "circle"]);
    expect(document.querySelector(".paste-notice")).toBeNull();
    await click(undo);
    expect(types()).toEqual(original);
    const text = "外部 {sku}\n第二行";
    read.mockResolvedValueOnce([item({ "text/plain": text, "text/html": html })]);
    await fromMenu();
    expect(types()).toEqual([...original, "textbox"]);
    expect((canvas.getActiveObject() as TextboxExt).text).toBe(text);
    await click(undo);
    await click(redo);
    expect(types()).toEqual([...original, "textbox"]);
    expect((canvas.getObjects().at(-1) as TextboxExt).text).toBe(text);
    await click(undo);
    read.mockResolvedValueOnce([item({
      "image/png": rasterFile("a.png"), "image/jpeg": rasterFile("a.jpg", "image/jpeg"),
      "text/plain": "caption", "text/html": html,
    })]);
    await click(editAction("paste"));
    await vi.waitFor(() => expect(types()).toEqual([...original, "image"]));
    expect(read).toHaveBeenCalledTimes(3);
    expect(decode).toHaveBeenCalledOnce();
    await click(undo);
    expect(types()).toEqual(original);
  });

  it("uses the current marker after Cut and never asks twice when native paste succeeds", async () => {
    const read = vi.spyOn(navigator.clipboard, "read");
    const original = types();
    await click(editAction("cut"));
    expect(types()).toEqual(original.slice(0, -1));
    await click(editAction("paste"));
    expect(types()).toEqual(original);
    expect(read).not.toHaveBeenCalled();
    await click(undo);
    withoutNativePaste();
    const mime = "application/x-labeldesk-object";
    read.mockResolvedValueOnce([item({ [mime]: systemClipboard.getData(mime) })]);
    await fromMenu();
    expect(types()).toEqual(original);
    expect(read).toHaveBeenCalledOnce();
  });

  it("preserves the selection and redo on denied, empty, unreadable or mismatched data", async () => {
    withoutNativePaste();
    await click(editAction("copy"));
    const old = systemClipboard.getData("text/html");
    await click(editAction("duplicate"));
    await click(undo);
    selectObject(o => o.type === "rect");
    await click(editAction("copy"));
    const before = CanvasUtils.serializeCanvas(canvas);
    const active = canvas.getActiveObject();
    const broken = item({ "text/plain": "nothing" });
    vi.spyOn(broken, "getType").mockRejectedValue(new Error("clipboard changed"));
    const read = vi.spyOn(navigator.clipboard, "read")
      .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([broken])
      .mockResolvedValueOnce([item({ "text/html": old })]);
    const readText = vi.spyOn(navigator.clipboard, "readText");
    for (let i = 0; i < 4; i++) {
      await fromMenu();
      expect(document.querySelector(".paste-notice")).toBeTruthy();
      expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
      expect(canvas.getActiveObject()).toBe(active);
      expect(button(redo).disabled).toBe(false);
      await click(".paste-notice button");
    }
    expect(read).toHaveBeenCalledTimes(4);
    expect(readText).not.toHaveBeenCalled();
    await click(editAction("more"));
    await click(editAction("paste-internal"));
    expect(canvas.getActiveObject()?.type).toBe("rect");
  });

  it.each(["open", "copy", "keyboard", "second click", "undo"])("ignores a delayed response superseded by %s", async action => {
    withoutNativePaste();
    let finish!: (items: ClipboardItem[]) => void;
    const pending = new Promise<ClipboardItem[]>(resolve => { finish = resolve; });
    vi.spyOn(navigator.clipboard, "read").mockReturnValueOnce(pending)
      .mockResolvedValueOnce([item({ "text/plain": "second" })]);
    await click(editAction("paste"));
    if (action === "open") await openEmptyLabel(240, 128);
    if (action === "copy") await click(editAction("copy"));
    if (action === "undo") await click(undo);
    if (action === "keyboard") {
      systemClipboard.setData("text/plain", "keyboard");
      key("v");
      await settle();
    }
    if (action === "second click") await fromMenu();
    const before = CanvasUtils.serializeCanvas(canvas);
    finish([item({ "text/plain": "late" })]);
    await settle();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(document.querySelector(".paste-notice")).toBeNull();
  });
});

it("pastes literal multiline clipboard text as one editable, undoable layer", async () => {
  await openEmptyLabel(240, 128);
  const content = "货号 {sku}\r\n工位 B2 ";
  systemClipboard = new DataTransfer();
  systemClipboard.setData("text/plain", content);
  await openCanvasMenu();
  canvasMenuButton(activeCanvasMenu().paste).click();
  await settle();
  const box = canvas.getActiveObject() as TextboxExt;
  expect(box).toBeInstanceOf(TextboxExt);
  expect(box.text).toBe(content);
  expect(box.getCenterPoint()).toEqual(new Point(120, 64));
  expect(document.querySelector(".paste-notice")).toBeNull();
  await click(undo);
  expect(canvas.getObjects()).toHaveLength(0);
  await click(redo);
  const [restored] = canvas.getObjects() as TextboxExt[];
  expect(restored.text).toBe(content);
  expect(printTextOverrides(canvas, { sku: "M01" }).has(restored)).toBe(false);
});

it("pastes an external-only clipboard from the context menu when the browser delivers a paste", async () => {
  await openEmptyLabel(240, 128);
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode(64, 32));
  copyExternalFiles([rasterFile("clip.png")]);

  // There is no editor copy to enable the item; the external clipboard alone
  // must keep the menu operation available.
  await openCanvasMenu();
  const paste = canvasMenuButton(activeCanvasMenu().paste);
  expect(paste.disabled).toBe(false);
  paste.click();
  await vi.waitFor(() => expect(types()).toEqual(["image"]));
  expect(decode).toHaveBeenCalledOnce();
  expectBounds(canvas.getObjects()[0], { left: 88, top: 48, width: 64, height: 32 });

  await click(undo);
  expect(types()).toEqual([]);
});

it("keeps menu and keyboard paste on the newest clipboard source", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  const rect = selectObject(object => object.type === "rect");
  key("c");
  await settle();
  copyExternalFiles([rasterFile("newer.png")]);
  const before = types();
  const rectCount = before.filter(type => type === "rect").length;

  // The menu receives this paste through the native event, so the newer
  // external image wins over the older editor copy.
  await openCanvasMenu();
  canvasMenuButton(activeCanvasMenu().paste).click();
  await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
  expect(decode).toHaveBeenCalledOnce();
  expect(types().filter(type => type === "rect")).toHaveLength(rectCount);
  expect(canvas.getActiveObject()?.type).toBe("image");
  const menuBounds = imageBounds(canvas.getActiveObject()!);
  await click(undo);
  expect(types()).toEqual(before);

  // The same clipboard through Ctrl+V must make the same choice.
  key("v");
  await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
  expect(decode).toHaveBeenCalledTimes(2);
  expect(types().filter(type => type === "rect")).toHaveLength(rectCount);
  expect(canvas.getActiveObject()?.type).toBe("image");
  expect(imageBounds(canvas.getActiveObject()!)).toEqual(menuBounds);
  expect((canvas.getActiveObject() as FabricObject).left).not.toBeCloseTo((rect.left ?? 0) + 10, 8);
});

it("does not paste a stale editor copy from the menu when native paste is unavailable", async () => {
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  selectObject(object => object.type === "rect");
  key("c");
  await settle();
  copyExternalFiles([rasterFile("newer.png")]);
  withoutNativePaste();
  const before = types();
  const rectCount = before.filter(type => type === "rect").length;

  await openCanvasMenu();
  const paste = canvasMenuButton(activeCanvasMenu().paste);
  expect(paste.disabled).toBe(false);
  paste.click();
  await settle();
  // The menu cannot see this clipboard, so it must not silently reuse the
  // older internal rectangle.
  expect(types()).toEqual(before);
  expect(decode).not.toHaveBeenCalled();
  const chineseHint = document.querySelector(".paste-notice")!;
  expect(chineseHint).toBeTruthy();
  expect(chineseHint.textContent).toContain("无法在此处读取本次剪贴板");
  expect(chineseHint.textContent).toContain("请在画布上使用系统粘贴功能");
  expect(chineseHint.textContent).not.toMatch(/Ctrl|⌘|Cmd/);

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  const englishHint = document.querySelector(".paste-notice")!;
  expect(englishHint.textContent).toContain("cannot read the current clipboard");
  expect(englishHint.textContent).toContain("Paste command on the canvas");
  expect(englishHint.textContent).not.toMatch(/Ctrl|⌘|Cmd/);

  // The object copied in the editor is still reachable, but only through its
  // own clearly named action rather than the generic Paste.
  await openCanvasMenu();
  canvasMenuExactButton(activeClipboard().menuPasteInternal).click();
  await settle();
  expect(types()).toEqual([...before, "rect"]);
  expect(decode).not.toHaveBeenCalled();
  await click(undo);
  expect(types()).toEqual(before);

  // The advertised shortcut is actionable with the same clipboard.
  key("v");
  await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
  expect(decode).toHaveBeenCalledOnce();
  expect(types().filter(type => type === "rect")).toHaveLength(rectCount);
  expect(document.querySelector(".paste-notice")).toBeNull();
});

it("keeps the direct context-menu clipboard flow when the native command is unavailable", async () => {
  Reflect.deleteProperty(document, "execCommand");
  const decode = vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode());
  copyExternalFiles([rasterFile("external.png")]);
  selectObject(object => object.type === "rect");
  const before = types();

  await openCanvasMenu();
  canvasMenuButton(activeCanvasMenu().copy).click();
  await settle();
  // Without a synchronous native event the older OS clipboard content stays,
  // but the menu's direct internal copy still works.
  expect(systemClipboard.files).toHaveLength(1);

  await openCanvasMenu();
  const paste = canvasMenuExactButton(activeClipboard().menuPasteInternal);
  expect(paste.disabled).toBe(false);
  paste.click();
  await settle();
  expect(types()).toEqual([...before, "rect"]);
  expect(decode).not.toHaveBeenCalled();

  await openCanvasMenu();
  canvasMenuButton(activeCanvasMenu().cut).click();
  await settle();
  expect(types()).toEqual(before);

  await openCanvasMenu();
  canvasMenuExactButton(activeClipboard().menuPasteInternal).click();
  await settle();
  expect(types()).toEqual([...before, "rect"]);
  expect(decode).not.toHaveBeenCalled();
});

it("cuts and pastes an editor object through the keyboard clipboard marker", async () => {
  copyExternalFiles([rasterFile("old.png")]);
  selectObject(object => object.type === "rect");
  const before = types();
  const rectCount = before.filter(type => type === "rect").length;
  key("x");
  await vi.waitFor(() => expect(types().filter(type => type === "rect")).toHaveLength(rectCount - 1));
  // Ctrl+X wrote the internal marker, so Ctrl+V restores the cut object even
  // when the previous system clipboard still held an external image.
  expect(systemClipboard.getData("application/x-labeldesk-object")).toContain("labeldesk-clipboard:");
  key("v");
  await vi.waitFor(() => expect(types().filter(type => type === "rect")).toHaveLength(rectCount));
  expect(types()).not.toContain("image");
});

it("leaves native text copy alone and does not write the object marker", async () => {
  const input = document.querySelector<HTMLInputElement>("#pp-x")!;
  input.focus();
  const payload = new DataTransfer();
  const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: payload });
  input.dispatchEvent(event);
  // Text fields keep their native copy action.
  expect(event.defaultPrevented).toBe(false);
  expect(payload.getData("application/x-labeldesk-object")).toBe("");
  expect(payload.getData("text/html")).not.toContain("labeldesk-clipboard");
});

it("reports a corrupt pasted image in both languages and preserves the label and history", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(FabricImage, "fromURL").mockRejectedValue(new Error("decode failed"));
  const before = types();
  expect(button(undo).disabled).toBe(false);

  pasteFiles([rasterFile("broken.png")]);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy());
  expect(types()).toEqual(before);
  expect(button(undo).disabled).toBe(false);
  const alert = document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("broken.png");
  expect(alert?.textContent).toContain("已损坏");
  expect(alert?.textContent).not.toContain("未更改");
  expect(consoleError).toHaveBeenCalled();

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  const english = document.querySelector('[role="alert"]')?.textContent;
  expect(english).toContain("damaged");
  expect(english).not.toContain("unchanged");
  const dismiss = document.querySelector<HTMLButtonElement>('.image-notice [aria-label="Dismiss image notice"]');
  expect(dismiss).toBeTruthy();
  dismiss!.click();
  await settle();
  expect(document.querySelector('[role="alert"]')).toBeNull();

  await click(undo);
  expect(types()).toEqual(["textbox", "rect"]);
});

it("adds the valid dropped image and reports the damaged one without claiming the label is unchanged", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(FabricImage, "fromURL")
    .mockImplementationOnce(imageDecode(64, 32))
    .mockRejectedValueOnce(new Error("decode failed"));
  const before = types();
  dropFiles([
    rasterFile("good.png", "image/png", [1]),
    rasterFile("broken.png", "image/png", [2]),
  ]);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy());

  // The good file is part of the label, so the damage notice must not claim
  // that the whole label stayed unchanged.
  expect(types()).toEqual([...before, "image"]);
  const alert = document.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("broken.png");
  expect(alert.textContent).not.toContain("未更改");
  expect(consoleError).toHaveBeenCalled();

  await click(undo);
  expect(types()).toEqual(before);
});

it("reports an invalid toolbar image pick without adding an object", async () => {
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([rasterFile("broken.png")] as unknown as FileList);
  vi.spyOn(FabricImage, "fromURL").mockRejectedValueOnce(new Error("decode failed"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const before = types();
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy());
  expect(types()).toEqual(before);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("broken.png");
  expect(button(undo).disabled).toBe(false);
});

it("does not report a cancelled toolbar image pick", async () => {
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([] as unknown as FileList);
  const before = types();
  await click('.tool[data-tool="image"]');
  await settle();
  expect(types()).toEqual(before);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(button(undo).disabled).toBe(false);
});

it("leaves paste to native text fields and open dialogs", async () => {
  const before = types();
  const input = document.querySelector<HTMLInputElement>("#pp-x")!;
  input.focus();
  const fieldPaste = pasteFiles([rasterFile("clip.png")], input);
  await settle();
  expect(fieldPaste.defaultPrevented).toBe(false);
  expect(types()).toEqual(before);

  const library = libraryMenu();
  library.click();
  await settle();
  const dialogPaste = pasteFiles([rasterFile("clip.png")]);
  await settle();
  expect(dialogPaste.defaultPrevented).toBe(false);
  expect(types()).toEqual(before);
});

it("keeps an external image paste out of a replacement document", async () => {
  const decoding = gate();
  vi.spyOn(FabricImage, "fromURL").mockImplementation(async (url: string) => {
    await decoding.pending;
    return imageDecode()(url);
  });
  pasteFiles([rasterFile("clip.png")]);
  await settle();
  await click(newLabel);
  await click(discard);
  decoding.release();
  await settle();
  expect(types()).toEqual([]);
  expect(button(undo).disabled).toBe(true);
});

// P1-072: local SVG vector insertion shares the image input paths.
it("imports the local shapes SVG from the toolbar as one vector group with one undo step", async () => {
  await openEmptyLabel(240, 96);
  const picker = vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([svgFile()] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));
  expect(picker.mock.calls[0][0]).toContain("image/svg+xml");
  expect(picker.mock.calls[0][0]).toContain(".svg");

  const group = canvas.getObjects()[0] as Group;
  expect(group).toBeInstanceOf(Group);
  expect(group.getObjects().map(object => object.type)).toEqual(["rect", "circle", "path"]);
  // The 96x48 viewBox is fitted to 80% of the 96 px label height.
  expect(group.scaleX).toBeCloseTo(1.6, 6);
  expect(group.scaleY).toBeCloseTo(1.6, 6);
  const bounds = imageBounds(group);
  expect(bounds.left + bounds.width / 2).toBeCloseTo(120, 6);
  expect(bounds.top + bounds.height / 2).toBeCloseTo(48, 6);
  expect(bounds.width).toBeCloseTo(97 * 1.6, 6);
  expect(bounds.height).toBeCloseTo(49 * 1.6, 6);
  expect(canvas.getActiveObject()).toBe(group);

  // One undo removes the whole imported group; redo restores it unchanged.
  await click(undo);
  expect(types()).toEqual([]);
  expect(button(redo).disabled).toBe(false);
  await click(redo);
  expect(types()).toEqual(["group"]);
  expectBounds(canvas.getObjects()[0], bounds);
});

it("inserts a local SVG through drop and paste with the shared image path", async () => {
  await openEmptyLabel(240, 96);
  dropFiles([svgFile("drop.svg")]);
  await vi.waitFor(() => expect(types()).toEqual(["group"]));
  expect((canvas.getObjects()[0] as Group).getObjects().map(object => object.type))
    .toEqual(["rect", "circle", "path"]);

  await click(undo);
  expect(types()).toEqual([]);
  copyExternalFiles([svgFile("paste.svg")]);
  key("v");
  await vi.waitFor(() => expect(types()).toEqual(["group"]));
  expect((canvas.getObjects()[0] as Group).getObjects().map(object => object.type))
    .toEqual(["rect", "circle", "path"]);
  expect(canvas.getObjects()[0].left).toBeCloseTo(120, 6);
  expect(canvas.getObjects()[0].top).toBeCloseTo(48, 6);
});

it("keeps transparent viewBox padding and relative shape layout on SVG import", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
    svgFile("padded.svg", paddedSvg),
  ] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));

  const group = canvas.getObjects()[0] as Group;
  expect(group.scaleX).toBeCloseTo(1.28, 6);
  expect(group.scaleY).toBeCloseTo(1.28, 6);
  // Ink center x=64 vs viewBox center x=60: the viewBox frame is centered on
  // the label, so the ink center sits 4 * 1.28 px to the right.
  const bounds = imageBounds(group);
  expect(bounds.left + bounds.width / 2).toBeCloseTo(120 + 4 * 1.28, 6);
  expect(bounds.top + bounds.height / 2).toBeCloseTo(64, 6);

  const [rect, circle, path] = group.getObjects();
  const centers = [rect, circle, path].map(object => object.getCenterPoint());
  expect(centers[1].x - centers[0].x).toBeCloseTo(48 * 1.28, 6);
  expect(centers[2].x - centers[1].x).toBeCloseTo(30 * 1.28, 6);
});

it("refuses an SVG that needs external resources and preserves the label and history", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const fromUrl = vi.spyOn(FabricImage, "fromURL");
  const before = types();
  expect(button(undo).disabled).toBe(false);
  expect(button(redo).disabled).toBe(true);

  dropFiles([svgFile("remote.svg", externalSvg)]);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy());
  expect(types()).toEqual(before);
  expect(fromUrl).not.toHaveBeenCalled();
  expect(button(undo).disabled).toBe(false);
  expect(button(redo).disabled).toBe(true);
  const alert = document.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("remote.svg");
  expect(alert.textContent).toContain("外部");
  expect(consoleError).toHaveBeenCalled();

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  const english = document.querySelector('[role="alert"]')!.textContent;
  expect(english).toContain("external");
  expect(english).not.toContain("外部");
});

it("reports malformed and empty SVG files without adding objects", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const before = types();
  dropFiles([
    svgFile("broken.svg", "<svg><rect"),
    svgFile("empty.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><rect id="r" width="4" height="4"/></defs></svg>`),
  ]);
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy());
  expect(types()).toEqual(before);
  const alert = document.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("broken.svg");
  expect(alert.textContent).toContain("empty.svg");
  expect(alert.textContent).toContain("SVG");
  expect(button(undo).disabled).toBe(false);
  expect(button(redo).disabled).toBe(true);
  expect(consoleError).toHaveBeenCalled();
});

it("does not apply a late SVG import to a replacement document", async () => {
  const decoding = gate();
  const file = svgFile();
  Object.defineProperty(file, "text", {
    value: async () => {
      await decoding.pending;
      return shapesSvg;
    },
  });
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([file] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await settle();
  await click(newLabel);
  await click(discard);
  decoding.release();
  await settle();
  expect(types()).toEqual([]);
  expect(button(undo).disabled).toBe(true);
});

it("round-trips an imported SVG vector group through the library and JSON", async () => {
  await openEmptyLabel(240, 96);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([svgFile()] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));
  const original = canvas.getObjects()[0] as Group;
  const originalBounds = imageBounds(original);
  const label = { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 96 } };
  const exported = FileUtils.makeExportedLabel(canvas, label, false);
  const exportedGroup = exported.canvas.objects[0] as unknown as { type: string; objects: { type: string }[] };
  expect(exportedGroup.type).toBe("Group");
  expect(exportedGroup.objects.map(object => object.type)).toEqual(["Rect", "Circle", "Path"]);
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
  expect(LocalStoragePersistence.saveLabels([exported])).toEqual({ zodErrors: [], otherErrors: [] });

  // Library reopen preserves the group, its child objects and its frame.
  await pressEditorButton("Library");
  await click(".thumb");
  await click(discard);
  await settle();
  expect(types()).toEqual(["group"]);
  const fromLibrary = canvas.getObjects()[0] as Group;
  expect(fromLibrary.getObjects().map(object => object.type)).toEqual(["rect", "circle", "path"]);
  expectBounds(fromLibrary, originalBounds);

  // JSON reopen exercises the same whitelist and Fabric document path.
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  if (document.querySelector(discard)) await click(discard);
  await settle();
  expect(types()).toEqual(["group"]);
  const fromJson = canvas.getObjects()[0] as Group;
  expect(fromJson.getObjects().map(object => object.type)).toEqual(["rect", "circle", "path"]);
  expectBounds(fromJson, originalBounds);
});

it("keeps a source viewport clip through undo, library and JSON reopen without rasterizing", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
    svgFile("clipped.svg", clippedSvg),
  ] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));

  const clipCenter = (group: Group) => (group.clipPath as Rect)
    .getRelativeCenterPoint().transform(group.calcTransformMatrix());

  const original = canvas.getObjects()[0] as Group;
  expect(original.scaleX).toBeCloseTo(1.92, 6);
  expect(original.scaleY).toBeCloseTo(1.92, 6);
  const originalClip = original.clipPath as Rect;
  expect(originalClip).toBeInstanceOf(Rect);
  expect(originalClip.width * original.scaleX).toBeCloseTo(192, 6);
  expect(originalClip.height * original.scaleY).toBeCloseTo(96, 6);
  expect(clipCenter(original).x).toBeCloseTo(120, 6);
  expect(clipCenter(original).y).toBeCloseTo(64, 6);
  // The parsed circle really crosses the left viewport edge; the clip is
  // what keeps that 15 SVG units of ink off the label.
  const originalBounds = imageBounds(original);
  expect(original.getObjects()[0].getBoundingRect().left).toBeLessThan(24);

  await click(undo);
  expect(types()).toEqual([]);
  await click(redo);
  expect(types()).toEqual(["group"]);
  const redone = canvas.getObjects()[0] as Group;
  expect(redone.clipPath).toBeInstanceOf(Rect);
  expectBounds(redone, originalBounds);

  const label = { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 128 } };
  const exported = FileUtils.makeExportedLabel(canvas, label, false);
  const exportedGroup = exported.canvas.objects[0] as unknown as {
    type: string;
    objects: { type: string }[];
    clipPath?: { type: string; width: number; height: number };
  };
  expect(exportedGroup.type).toBe("Group");
  expect(exportedGroup.objects.map(object => object.type)).toEqual(["Circle", "Rect"]);
  expect(exportedGroup.objects.some(object => object.type === "Image")).toBe(false);
  expect(exportedGroup.clipPath?.type).toBe("Rect");
  expect(exportedGroup.clipPath?.width).toBeCloseTo(100, 6);
  expect(exportedGroup.clipPath?.height).toBeCloseTo(50, 6);
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
  expect(LocalStoragePersistence.saveLabels([exported])).toEqual({ zodErrors: [], otherErrors: [] });

  await pressEditorButton("Library");
  await click(".thumb");
  await click(discard);
  await settle();
  expect(types()).toEqual(["group"]);
  const fromLibrary = canvas.getObjects()[0] as Group;
  expect(fromLibrary.getObjects().map(object => object.type)).toEqual(["circle", "rect"]);
  expect(fromLibrary.clipPath).toBeInstanceOf(Rect);
  expectBounds(fromLibrary, originalBounds);

  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  if (document.querySelector(discard)) await click(discard);
  await settle();
  expect(types()).toEqual(["group"]);
  const fromJson = canvas.getObjects()[0] as Group;
  expect(fromJson.getObjects().map(object => object.type)).toEqual(["circle", "rect"]);
  expect(fromJson.clipPath).toBeInstanceOf(Rect);
  expectBounds(fromJson, originalBounds);
});

it("keeps the imported viewport crop only on children that cross it", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
    svgFile("framed.svg", clippedSvg),
  ] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));

  const original = canvas.getObjects()[0] as Group;
  const parentClip = relativeClipMatrix(original);
  const before = original.getObjects();
  // The circle really starts left of the source viewport; the group clip is
  // what keeps that ink off the label.
  expect(worldBoundsOf(before[0]).left).toBeLessThan(24);
  const positions = before.map(child => child.calcTransformMatrix());

  await pressEditButton(activeProps().ungroup);
  expect(types()).toEqual(["circle", "rect"]);
  const ungrouped = canvas.getObjects();
  expect(ungrouped.map(child => child.type)).toEqual(["circle", "rect"]);
  ungrouped.forEach((child, index) => expectMatrixClose(child.calcTransformMatrix(), positions[index]));
  // Only the circle crosses the source viewport. The rectangle keeps its
  // visible range without a second, redundant copy of the parent crop.
  expectMatrixClose(relativeClipMatrix(ungrouped[0]), parentClip!);
  expect(ungrouped[1].clipPath).toBeUndefined();

  await click(undo);
  expect(types()).toEqual(["group"]);
  expectMatrixClose(relativeClipMatrix(canvas.getObjects()[0]), parentClip!);
  await click(redo);
  expect(types()).toEqual(["circle", "rect"]);
  const redone = canvas.getObjects();
  expectMatrixClose(relativeClipMatrix(redone[0]), parentClip!);
  expect(redone[1].clipPath).toBeUndefined();

  // JSON stores the transferred crop on the child that needs it, not a
  // rasterized group and not a redundant mask on the enclosed rectangle.
  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 128 } },
    false,
  );
  const exportedChildren = exported.canvas.objects as unknown as { type: string; clipPath?: { type: string } }[];
  expect(exportedChildren.map(child => child.type)).toEqual(["Circle", "Rect"]);
  expect(exportedChildren[0].clipPath?.type).toBe("Rect");
  expect(exportedChildren[1].clipPath).toBeUndefined();
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();

  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  if (document.querySelector(discard)) await click(discard);
  await settle();
  expect(types()).toEqual(["circle", "rect"]);
  const reopenedChildren = canvas.getObjects();
  expectMatrixClose(relativeClipMatrix(reopenedChildren[0]), parentClip!);
  expect(reopenedChildren[1].clipPath).toBeUndefined();
});

it("keeps the crop when a saved SVG group is ungrouped after a library reopen", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
    svgFile("framed.svg", clippedSvg),
  ] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));

  const original = canvas.getObjects()[0] as Group;
  const parentClip = relativeClipMatrix(original);
  const positions = original.getObjects().map(child => child.calcTransformMatrix());
  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 128 } },
    false,
  );
  expect(LocalStoragePersistence.saveLabels([exported])).toEqual({ zodErrors: [], otherErrors: [] });

  await pressEditorButton("Library");
  await click(".thumb");
  await click(discard);
  await settle();
  expect(types()).toEqual(["group"]);
  const reopened = canvas.getObjects()[0] as Group;
  expect(reopened.clipPath).toBeInstanceOf(Rect);
  expectMatrixClose(relativeClipMatrix(reopened), parentClip!);
  expect(reopened.getObjects().map(child => child.calcTransformMatrix()))
    .toHaveLength(positions.length);

  // Reopen clears selection. Select the group before ungrouping it.
  selectObject(object => object.type === "group");
  await settle();
  expect(canvas.getActiveObject()).toBe(reopened);
  await pressEditButton(activeProps().ungroup);
  expect(types()).toEqual(["circle", "rect"]);
  const children = canvas.getObjects();
  children.forEach((child, index) => expectMatrixClose(child.calcTransformMatrix(), positions[index]));
  expectMatrixClose(relativeClipMatrix(children[0]), parentClip!);
  expect(children[1].clipPath).toBeUndefined();
  expect(worldBoundsOf(children[0]).left).toBeCloseTo(-4.8, 6);
});

it("keeps a child's own clip and crops only the crossing child after ungrouping", async () => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
    svgFile("clipped-child.svg", clippedChildSvg),
  ] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));

  const group = canvas.getObjects()[0] as Group;
  const [circle, rect] = group.getObjects();
  const parentClip = relativeClipMatrix(group)!;
  const childClip = util.multiplyTransformMatrices(rect.calcTransformMatrix(), rect.clipPath!.calcOwnMatrix());
  const positions = group.getObjects().map(child => child.calcTransformMatrix());

  await pressEditButton(activeProps().ungroup);
  expect(types()).toEqual(["circle", "rect"]);
  const [plain, masked] = canvas.getObjects();
  expectMatrixClose(plain.calcTransformMatrix(), positions[0]);
  expectMatrixClose(relativeClipMatrix(plain), parentClip);
  expectMatrixClose(masked.calcTransformMatrix(), positions[1]);
  // The rectangle is already inside the source viewport, so its own mask is
  // kept alone; the parent viewport crop is not copied redundantly.
  expect(masked.clipPath).toBeInstanceOf(Rect);
  expectMatrixClose(relativeClipMatrix(masked), childClip);
  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 128 } },
    false,
  );
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
});


it.each([
  { name: "wide-left.svg", source: wideSvg, rectLeft: 24, circleLeft: 81.6, width: 28.8, clip: false },
  { name: "wide-default.svg", source: wideDefaultSvg, rectLeft: 72, circleLeft: 129.6, width: 28.8, clip: false },
  { name: "wide-slice.svg", source: wideSliceSvg, rectLeft: 24, circleLeft: 139.2, width: 57.6, clip: true },
])("keeps the declared SVG viewport through import and JSON reopen ($name)", async (example) => {
  await openEmptyLabel(240, 128);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
    svgFile(example.name, example.source),
  ] as unknown as FileList);
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["group"]));

  const imported = canvas.getObjects()[0] as Group;
  const importedClip = relativeClipMatrix(imported);
  const importedBounds = imported.getObjects().map(worldBoundsOf);
  expect(importedBounds[0].left).toBeCloseTo(example.rectLeft, 6);
  expect(importedBounds[0].width).toBeCloseTo(example.width, 6);
  expect(importedBounds[1].left).toBeCloseTo(example.circleLeft, 6);
  expect(importedBounds[1].width).toBeCloseTo(example.width, 6);
  if (example.clip) expect(importedClip).toBeDefined();
  else expect(importedClip).toBeUndefined();

  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 128 } },
    false,
  );
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  if (document.querySelector(discard)) await click(discard);
  await settle();
  expect(types()).toEqual(["group"]);
  const reopened = canvas.getObjects()[0] as Group;
  const reopenedBounds = reopened.getObjects().map(worldBoundsOf);
  reopenedBounds.forEach((bounds, index) => {
    expect(bounds.left).toBeCloseTo(importedBounds[index].left, 6);
    expect(bounds.top).toBeCloseTo(importedBounds[index].top, 6);
    expect(bounds.width).toBeCloseTo(importedBounds[index].width, 6);
    expect(bounds.height).toBeCloseTo(importedBounds[index].height, 6);
  });
  if (example.clip) expectMatrixClose(relativeClipMatrix(reopened), importedClip!);
  else expect(relativeClipMatrix(reopened)).toBeUndefined();
});

// P1-073: image replacement and Fit to label through the properties panel.
// The visible short name follows the live interface language.
type ImageAction = "replace" | "fit" | "flipH" | "flipV" | "invert" | "blackWhite";
const imageFold = (part: "crop" | "tone") =>
  document.querySelector<HTMLDetailsElement>(`details[data-section="image-${part}"]`)!;
function openImageFold(part: "crop" | "tone") {
  const fold = imageFold(part);
  if (!fold.open) fold.querySelector("summary")!.click();
  expect(fold.open).toBe(true);
}
const imageAdjusted = (part: "crop" | "tone") =>
  imageFold(part).querySelector("summary small")?.textContent ?? "";

function imageActionButton(action: ImageAction): HTMLButtonElement {
  const label = activeProps().image[action];
  const control = [...document.querySelectorAll<HTMLButtonElement>(".image-actions button")]
    .find(node => node.textContent.trim() === label);
  expect(control, label).toBeTruthy();
  return control!;
}

async function changeField(selector: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(selector)!;
  expect(field, selector).toBeTruthy();
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
}

async function changeSelect(selector: string, value: string) {
  const field = document.querySelector<HTMLSelectElement>(selector)!;
  expect(field, selector).toBeTruthy();
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
}

async function insertTestImage(width = 100, height = 50) {
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("source.png")] as unknown as FileList,
  );
  vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode(width, height));
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["image"]));
}

it("fits a 90-degree rotated image inside the landscape paper and centers it on the label", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  await changeField("#pp-a", "90");
  openImageFold("crop");
  imageActionButton("flipH").click();
  await settle();

  imageActionButton("fit").click();
  await settle();

  const fitted = canvas.getObjects()[0] as FabricImage;
  const label = canvas.getLabelBounds();
  const bounds = fitted.getBoundingRect();
  expect(fitted.angle).toBe(90);
  // A 100x50 image rotated 90 degrees displays as 50x100. It must shrink to
  // 0.96 so the rotated height fills the 96 px paper height, not 1.92 (which
  // would leave the image 192 px tall and 48 px outside each paper edge).
  expect(fitted.scaleX).toBeCloseTo(0.96, 8);
  expect(fitted.scaleY).toBeCloseTo(0.96, 8);
  expect(bounds.left).toBeCloseTo(label.startX + (label.width - 48) / 2, 8);
  expect(bounds.top).toBeCloseTo(label.startY, 8);
  expect(bounds.width).toBeCloseTo(48, 8);
  expect(bounds.height).toBeCloseTo(96, 8);
  const center = fitted.getCenterPoint();
  expect(center.x).toBeCloseTo(label.startX + label.width / 2, 8);
  expect(center.y).toBeCloseTo(label.startY + label.height / 2, 8);
  // The fit changes only the uniform scale and paper position.
  expect(fitted.flipX).toBe(true);
  expect(button(undo).disabled).toBe(false);
});

it("replaces a moved, rotated and cropped image inside its old frame and keeps its centre, layer and settings", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  await changeField("#pp-x", "10");
  await changeField("#pp-y", "10");
  await changeField("#pp-a", "30");
  openImageFold("crop");
  await changeField("#crop-l", "10");
  await changeField("#crop-r", "20");
  await changeField("#crop-t", "10");
  await changeField("#crop-b", "10");
  imageActionButton("flipH").click();
  await settle();

  const target = canvas.getObjects()[0] as FabricImage;
  const layerIndex = canvas.getObjects().indexOf(target);
  const frame = { width: target.getScaledWidth(), height: target.getScaledHeight() };
  const center = target.getCenterPoint();
  const originalSrc = target.getSrc();
  expect({ width: frame.width, height: frame.height }).toEqual({ width: 100, height: 50 });
  expect({ cropX: target.cropX, cropY: target.cropY, width: target.width, height: target.height })
    .toEqual({ cropX: 10, cropY: 5, width: 70, height: 40 });

  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("new.png", "image/png", [9, 9, 9])] as unknown as FileList,
  );
  vi.mocked(FabricImage.fromURL).mockImplementation(imageDecode(64, 64));
  imageActionButton("replace").click();
  await vi.waitFor(() => expect(target.getSrc()).not.toBe(originalSrc));

  // The old displayed frame (100x50) is the contain box. A 64x64 image
  // becomes 50x50, the crop is gone, and the layer, centre, angle and flip
  // remain on the same object.
  expect(canvas.getObjects()).toHaveLength(1);
  expect(canvas.getObjects()[layerIndex]).toBe(target);
  expect(target.cropX).toBe(0);
  expect(target.cropY).toBe(0);
  expect({ width: target.width, height: target.height }).toEqual({ width: 64, height: 64 });
  expect(target.scaleX).toBeCloseTo(0.78125, 8);
  expect(target.scaleY).toBeCloseTo(0.78125, 8);
  expect(target.getScaledWidth()).toBeCloseTo(50, 8);
  expect(target.getScaledHeight()).toBeCloseTo(50, 8);
  expect(target.angle).toBe(30);
  expect(target.flipX).toBe(true);
  const newCenter = target.getCenterPoint();
  expect(newCenter.x).toBeCloseTo(center.x, 8);
  expect(newCenter.y).toBeCloseTo(center.y, 8);
  expect(target.getSrc()).toMatch(/^data:image\/png;base64,CQkJ$/);

  const exported = FileUtils.makeExportedLabel(canvas, {
    printDirection: "left", dpmm: 8, size: { width: 240, height: 96 },
  }, false);
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
  const saved = exported.canvas.objects.find(node => node.type === "Image") as
    { src?: string; cropX?: number; cropY?: number };
  expect(saved.src).toBe(target.getSrc());
  expect(saved.cropX ?? 0).toBe(0);
  expect(saved.cropY ?? 0).toBe(0);
});

it("keeps a 30x30 crop inside the source and only moves the edited side", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(30, 30);
  openImageFold("crop");
  await changeField("#crop-l", "25");

  const image = () => canvas.getObjects()[0] as FabricImage;
  expect({ cropX: image().cropX, width: image().width }).toEqual({ cropX: 8, width: 22 });
  expect((image().cropX ?? 0) + (image().width ?? 0)).toBeLessThanOrEqual(30);
  const frame = { width: image().getScaledWidth(), height: image().getScaledHeight() };
  const center = image().getCenterPoint();

  // The panel reports the 8 px edge as 27%; editing the top side must keep both
  // horizontal source edges where the user chose them.
  await changeField("#crop-t", "10");
  expect({ cropX: image().cropX, cropY: image().cropY, width: image().width, height: image().height })
    .toEqual({ cropX: 8, cropY: 3, width: 22, height: 27 });
  expect(image().getScaledWidth()).toBeCloseTo(frame.width, 8);
  expect(image().getScaledHeight()).toBeCloseTo(frame.height, 8);
  expect(image().getCenterPoint().x).toBeCloseTo(center.x, 8);
  expect(image().getCenterPoint().y).toBeCloseTo(center.y, 8);

  // The source rectangle is document data: the file keeps the same four edges
  // that the panel chose, without the rounded percentages replacing them.
  const exported = FileUtils.makeExportedLabel(canvas, {
    printDirection: "left", dpmm: 8, size: { width: 240, height: 96 },
  }, false);
  const saved = exported.canvas.objects.find(node => node.type === "Image") as
    { cropX?: number; cropY?: number; width?: number; height?: number };
  expect({ cropX: saved.cropX, cropY: saved.cropY, width: saved.width, height: saved.height })
    .toEqual({ cropX: 8, cropY: 3, width: 22, height: 27 });

  // Reset returns the whole source in the same displayed frame and centre.
  document.querySelector<HTMLButtonElement>(".crop-reset")!.click();
  await settle();
  expect({ cropX: image().cropX, cropY: image().cropY, width: image().width, height: image().height })
    .toEqual({ cropX: 0, cropY: 0, width: 30, height: 30 });
  expect(image().getScaledWidth()).toBeCloseTo(frame.width, 8);
  expect(image().getScaledHeight()).toBeCloseTo(frame.height, 8);
  expect(image().getCenterPoint().x).toBeCloseTo(center.x, 8);
  expect(image().getCenterPoint().y).toBeCloseTo(center.y, 8);
});

it("keeps the original image and history when a replacement cannot be read, reporting it in both languages", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  const target = canvas.getObjects()[0] as FabricImage;
  const before = {
    src: target.getSrc(), width: target.width, height: target.height,
    cropX: target.cropX, cropY: target.cropY, scaleX: target.scaleX, scaleY: target.scaleY,
    left: target.left, top: target.top, angle: target.angle,
  };

  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("broken.png")] as unknown as FileList,
  );
  vi.mocked(FabricImage.fromURL).mockRejectedValueOnce(new Error("broken bytes"));
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

  imageActionButton("replace").click();
  await vi.waitFor(() => expect(document.querySelector(".image-notice")).toBeTruthy());
  const notice = document.querySelector(".image-notice")!;
  expect(notice.textContent).toContain("broken.png");
  expect(notice.textContent).toContain("已损坏");

  // The failed decode never touches the target or adds a history step.
  expect(canvas.getObjects()).toHaveLength(1);
  expect(canvas.getObjects()[0]).toBe(target);
  expect({
    src: target.getSrc(), width: target.width, height: target.height,
    cropX: target.cropX, cropY: target.cropY, scaleX: target.scaleX, scaleY: target.scaleY,
    left: target.left, top: target.top, angle: target.angle,
  }).toEqual(before);
  const replacementLog = errorLog.mock.calls.find(call => call[0] === "Image replacement failed:");
  expect(replacementLog).toBeTruthy();
  expect((replacementLog![1] as { code?: string }).code).toBe("decode");
  expect((replacementLog![2] as Error).message).toBe("broken bytes");

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  const englishNotice = document.querySelector(".image-notice")!;
  expect(englishNotice.textContent).toContain("damaged or not a valid image");

  await click(undo);
  expect(types()).toEqual([]);
});

it("leaves the selected image and its history untouched when replacement is cancelled", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  const target = canvas.getObjects()[0] as FabricImage;
  const before = CanvasUtils.serializeCanvas(canvas, "history");
  const decodeCalls = vi.mocked(FabricImage.fromURL).mock.calls.length;

  vi.spyOn(FileUtils, "pickFileAsync").mockImplementationOnce(async accept => {
    expect(accept).not.toContain("svg");
    return [] as unknown as FileList;
  });
  imageActionButton("replace").click();
  await settle();

  expect(vi.mocked(FabricImage.fromURL).mock.calls.length).toBe(decodeCalls);
  expect(document.querySelector(".image-notice")).toBeNull();
  expect(canvas.getObjects()).toHaveLength(1);
  expect(canvas.getObjects()[0]).toBe(target);
  expect(CanvasUtils.serializeCanvas(canvas, "history")).toEqual(before);

  // A cancelled picker must not add a no-op history step: one Undo still
  // removes the inserted image.
  await click(undo);
  expect(types()).toEqual([]);
});

it("does not apply a late replacement to a document opened while the image was decoding", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  const target = canvas.getObjects()[0] as FabricImage;
  const oldSrc = target.getSrc();
  const held = gate();
  vi.mocked(FabricImage.fromURL).mockImplementationOnce(async url => {
    await held.pending;
    return imageDecode(64, 64)(url);
  });
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("late.png")] as unknown as FileList,
  );

  imageActionButton("replace").click();
  await settle();
  await openEmptyLabel(240, 96);
  await vi.waitFor(() => expect(types()).toEqual([]));

  held.release();
  await settle();
  expect(types()).toEqual([]);
  expect(canvas.getObjects()).not.toContain(target);
  expect(target.getSrc()).toBe(oldSrc);
  expect(document.querySelector(".image-notice")).toBeNull();
});

function placeImageCenter(image: FabricImage, x: number, y: number) {
  image.setPositionByOrigin(new Point(x, y), "center", "center");
  image.setCoords();
}

it("fits a moved raster inside the printable area left of a tail", async () => {
  await openEmptyLabel(240, 128, { tailPos: "left", tailLength: 32 });
  await insertTestImage(96, 32);
  const image = canvas.getObjects()[0] as FabricImage;
  placeImageCenter(image, 60, 64);

  imageActionButton("fit").click();
  await settle();

  const label = canvas.getLabelBounds();
  expect(label).toMatchObject({ startX: 32, startY: 0, width: 208, height: 128 });
  // 208 / 96 is the limiting ratio, so the 96x32 image becomes 208x69.33
  // inside the 32..240 printable area instead of the full 240 px paper width.
  expectBounds(image, {
    left: 32, top: 64 - 208 / 6, width: 208, height: 208 / 3,
  });
  const center = image.getCenterPoint();
  expect(center.x).toBeCloseTo(136, 8);
  expect(center.y).toBeCloseTo(64, 8);
});

it("fits a tall raster inside the printable area above a bottom tail", async () => {
  await openEmptyLabel(240, 128, { tailPos: "bottom", tailLength: 32 });
  await insertTestImage(96, 64);
  const image = canvas.getObjects()[0] as FabricImage;
  placeImageCenter(image, 120, 48);

  imageActionButton("fit").click();
  await settle();

  const label = canvas.getLabelBounds();
  expect(label).toMatchObject({ startX: 0, startY: 0, width: 240, height: 96 });
  // 96 / 64 limits the fit, so the height reaches the printable bottom at 96
  // rather than the physical paper edge at 128.
  expectBounds(image, { left: 48, top: 0, width: 144, height: 96 });
  const center = image.getCenterPoint();
  expect(center.x).toBeCloseTo(120, 8);
  expect(center.y).toBeCloseTo(48, 8);
});

it("fits a raster inside the fold segment that centering uses", async () => {
  await openEmptyLabel(240, 128, { split: "vertical" });
  await insertTestImage(96, 32);
  const image = canvas.getObjects()[0] as FabricImage;
  const fold = canvas.getFoldInfo();
  expect(fold.axis).toBe("vertical");
  expect(fold.segments).toEqual([{ start: 0, end: 120 }, { start: 120, end: 240 }]);

  placeImageCenter(image, 60, 64);
  imageActionButton("fit").click();
  await settle();
  // The centre is in the left 0..120 part, so the fit box is that part rather
  // than the whole 240 px label: 120x40 at x=0..120, centred on x=60.
  expectBounds(image, { left: 0, top: 44, width: 120, height: 40 });
  expect(image.getCenterPoint()).toMatchObject({ x: 60, y: 64 });

  // Starting close to the right edge of the left part must still choose that
  // part before scaling; resolving the segment after the scale would see the
  // enlarged image's moved centre in the right part.
  placeImageCenter(image, 110, 64);
  imageActionButton("fit").click();
  await settle();
  expectBounds(image, { left: 0, top: 44, width: 120, height: 40 });
  expect(image.getCenterPoint()).toMatchObject({ x: 60, y: 64 });

  placeImageCenter(image, 180, 64);
  imageActionButton("fit").click();
  await settle();
  // The right part is 120..240; a whole-label fit here would end at x=300 and
  // clip its right 60 px.
  expectBounds(image, { left: 120, top: 44, width: 120, height: 40 });
  expect(image.getCenterPoint()).toMatchObject({ x: 180, y: 64 });
});

it("fits a raster inside the fold segment height on a horizontally split label", async () => {
  await openEmptyLabel(240, 128, { split: "horizontal" });
  await insertTestImage(96, 32);
  const image = canvas.getObjects()[0] as FabricImage;
  const fold = canvas.getFoldInfo();
  expect(fold.axis).toBe("horizontal");
  expect(fold.segments).toEqual([{ start: 0, end: 64 }, { start: 64, end: 128 }]);

  placeImageCenter(image, 120, 32);
  imageActionButton("fit").click();
  await settle();
  // The top part is 64 px tall, so the 96x32 image becomes 192x64 at y=0..64
  // instead of overflowing to y=-8..72.
  expectBounds(image, { left: 24, top: 0, width: 192, height: 64 });
  expect(image.getCenterPoint()).toMatchObject({ x: 120, y: 32 });

  // A centre near the bottom of the top part must not fall into the lower
  // part merely because the fit enlarged the image before centring.
  placeImageCenter(image, 120, 60);
  imageActionButton("fit").click();
  await settle();
  expectBounds(image, { left: 24, top: 0, width: 192, height: 64 });
  expect(image.getCenterPoint()).toMatchObject({ x: 120, y: 32 });

  placeImageCenter(image, 120, 96);
  imageActionButton("fit").click();
  await settle();
  expectBounds(image, { left: 24, top: 64, width: 192, height: 64 });
  expect(image.getCenterPoint()).toMatchObject({ x: 120, y: 96 });
});

function imageDocumentState() {
  const target = canvas.getObjects()[0] as FabricImage;
  return {
    layer: canvas.getObjects().indexOf(target),
    angle: target.angle,
    cropX: target.cropX,
    cropY: target.cropY,
    width: target.width,
    height: target.height,
    scaleX: target.scaleX,
    scaleY: target.scaleY,
    center: target.getCenterPoint(),
  };
}

// P1-074: flips and image filters are document data, not transient panel state.
it("toggles image flips and serialises both axes for the label file", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  await changeField("#pp-a", "30");
  openImageFold("crop");
  await changeField("#crop-l", "10");
  const image = canvas.getObjects()[0] as FabricImage;
  const before = imageDocumentState();
  expect(before).toMatchObject({ layer: 0, angle: 30, cropX: 10 });
  expect([image.flipX, image.flipY]).toEqual([false, false]);

  imageActionButton("flipH").click();
  await settle();
  expect(image.flipX).toBe(true);
  expect(imageActionButton("flipH").classList.contains("on")).toBe(true);
  expect(imageActionButton("flipV").classList.contains("on")).toBe(false);

  imageActionButton("flipV").click();
  await settle();
  expect(image.flipY).toBe(true);
  expect(imageActionButton("flipV").classList.contains("on")).toBe(true);

  // Pressing again turns the same document property back off.
  imageActionButton("flipH").click();
  await settle();
  expect(image.flipX).toBe(false);
  expect(imageActionButton("flipH").classList.contains("on")).toBe(false);
  imageActionButton("flipH").click();
  await settle();
  expect(image.flipX).toBe(true);
  // Flipping only changes the two axes; layer, crop, angle and scale stay.
  expect(imageDocumentState()).toEqual(before);

  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    false,
  );
  const node = exported.canvas.objects[0] as { flipX?: boolean; flipY?: boolean };
  expect([node.flipX, node.flipY]).toEqual([true, true]);
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
});

it("keeps Invert and BlackWhite as ordered Fabric filters in the label file", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  await changeField("#pp-a", "30");
  openImageFold("crop");
  await changeField("#crop-l", "10");
  const image = canvas.getObjects()[0] as FabricImage;
  const before = imageDocumentState();
  expect(before).toMatchObject({ layer: 0, angle: 30, cropX: 10 });
  // Filter pixels need a real canvas; assert the document data the panel
  // hands to Fabric and serialises, which the browser check renders.
  const applied = vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});
  const kinds = () => image.filters.map(filter => filter.type);

  openImageFold("tone");
  imageActionButton("blackWhite").click();
  await settle();
  expect(kinds()).toEqual(["BlackWhite"]);
  expect(imageActionButton("blackWhite").classList.contains("on")).toBe(true);
  expect(imageActionButton("invert").classList.contains("on")).toBe(false);

  imageActionButton("invert").click();
  await settle();
  expect(kinds()).toEqual(["BlackWhite", "Invert"]);

  // Turning one off leaves the order of the other untouched.
  imageActionButton("blackWhite").click();
  await settle();
  expect(kinds()).toEqual(["Invert"]);
  expect(imageActionButton("blackWhite").classList.contains("on")).toBe(false);

  // Re-adding appends to the end, matching the original panel's filter order.
  imageActionButton("blackWhite").click();
  await settle();
  expect(kinds()).toEqual(["Invert", "BlackWhite"]);
  expect(applied).toHaveBeenCalledTimes(4);
  // Filters are added to the image without changing layer, crop or transform.
  expect(imageDocumentState()).toEqual(before);

  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    false,
  );
  const node = exported.canvas.objects[0] as { filters?: { type: string }[] };
  expect(node.filters?.map(filter => filter.type)).toEqual(["Invert", "BlackWhite"]);
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
  // History snapshots use the same object serialisation, so undo/redo carries
  // the ordered filter list too.
  const historyNode = CanvasUtils.serializeCanvas(canvas, "history").objects[0] as { filters?: { type: string }[] };
  expect(historyNode.filters?.map(filter => filter.type)).toEqual(["Invert", "BlackWhite"]);

  // The locked Fabric version re-creates the same ordered classes from this
  // file data, and BlackWhite still maps dark/light pixels to black/white.
  const restored = await util.enlivenObjects(node.filters ?? []);
  expect(restored.map(filter => (filter as { type: string }).type)).toEqual(["Invert", "BlackWhite"]);
  const pixels = new Uint8ClampedArray([
    0, 0, 0, 255,
    255, 255, 255, 255,
    220, 220, 220, 255,
    40, 40, 40, 255,
  ]);
  const blackWhite = new filters.BlackWhite();
  blackWhite.applyTo2d({ imageData: { data: pixels } } as unknown as Parameters<typeof blackWhite.applyTo2d>[0]);
  expect([...pixels]).toEqual([
    0, 0, 0, 255,
    255, 255, 255, 255,
    255, 255, 255, 255,
    0, 0, 0, 255,
  ]);
});

function mockImageDeserialization() {
  const original = FabricImage.fromObject.bind(FabricImage);
  return vi.spyOn(FabricImage, "fromObject").mockImplementation(async (object: Record<string, unknown>, ...args: unknown[]) => {
    if (object?.type === "Image") {
      const width = Number(object.width) || 100;
      const height = Number(object.height) || 50;
      const cropX = Number(object.cropX) || 0;
      const cropY = Number(object.cropY) || 0;
      const element = {
        src: String(object.src ?? ""), naturalWidth: width + cropX, naturalHeight: height + cropY,
        width: width + cropX, height: height + cropY,
      } as unknown as HTMLImageElement;
      const {
        filters: serializedFilters, resizeFilter: _resizeFilter, src: _src,
        type: _type, version: _version, ...rest
      } = object;
      const image = new FabricImage(element, { ...rest, width, height });
      if (object.labelDeskImageTone) image.labelDeskImageTone = object.labelDeskImageTone as never;
      if (Array.isArray(serializedFilters)) {
        object.filters = serializedFilters;
      }
      if (Array.isArray(object.filters)) {
        for (const filter of object.filters as Array<Record<string, unknown>>) {
          if (filter?.type === "Invert") image.filters.push(new filters.Invert(filter as never));
          else if (filter?.type === "BlackWhite") image.filters.push(new filters.BlackWhite(filter as never));
        }
      }
      return image;
    }
    return original(object as never, ...(args as never[]));
  });
}

it.each(["tone", "crop", "both", "closed"] as const)(
  "retains only the current image's latest disclosure choices across history (%s)", async choice => {
    await openEmptyLabel(240, 96);
    mockImageDeserialization();
    vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});
    await insertTestImage();
    const original = canvas.getActiveObject();
    const folds = () => [imageFold("crop").open, imageFold("tone").open];
    const saved = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    const part = choice === "crop" ? "crop" : "tone";
    openImageFold(part);
    if (choice === "both") openImageFold("crop");
    expect(JSON.stringify(CanvasUtils.serializeCanvas(canvas))).toBe(saved);
    const action = part === "tone" ? "invert" : "flipH";
    const on = () => imageActionButton(action).getAttribute("aria-pressed") === "true";
    imageActionButton(action).click();
    await settle();
    if (part === "tone") await click("#pp-image-tone-reset");
    if (choice === "closed") imageFold("tone").querySelector("summary")!.click();
    const expected = [choice === "crop" || choice === "both", choice === "tone" || choice === "both"];
    expect(folds()).toEqual(expected);
    await click(undo);
    await vi.waitFor(() => expect(canvas.getActiveObject()).not.toBe(original));
    expect(on()).toBe(part === "tone");
    expect(folds()).toEqual(expected);
    expect(imageAdjusted(part)).toBe(on() ? activeProps().image.adjusted : "");
    // Changing a disclosure after undo must not consume the redo.
    imageFold("crop").querySelector("summary")!.click();
    expect(button(redo).disabled).toBe(false);
    await click(redo);
    await vi.waitFor(() => expect(on()).toBe(part !== "tone"));
    expect(folds()).toEqual([!expected[0], expected[1]]);
    expect(imageAdjusted(part)).toBe(on() ? activeProps().image.adjusted : "");
  },
);

it("never lends open image panels to a duplicate, a new selection or a resurrected layer", async () => {
  await openEmptyLabel(240, 96);
  mockImageDeserialization();
  await insertTestImage();
  const first = canvas.getActiveObject()!;
  const closed = () => {
    expect(imageFold("tone").open).toBe(false);
    expect(imageFold("crop").open).toBe(false);
  };
  openImageFold("tone");
  key("d");
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(2));
  await settle();
  closed();
  openImageFold("crop");
  selectObject(o => o === first);
  await settle();
  closed();
  openImageFold("tone");
  canvas.discardActiveObject();
  await settle();
  expect(imageFold("tone")).toBeNull();
  selectObject(o => o === first);
  await settle();
  closed();
  openImageFold("crop");
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(1));
  await click(undo);
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(2));
  if (!canvas.getActiveObject()) selectObject(o => o instanceof FabricImage);
  await settle();
  closed();
});

it.each(["invert", "blackWhite"] as const)("resets %s alone and keeps redo across neutral resets and browsing", async effect => {
  await openEmptyLabel(240, 96);
  mockImageDeserialization();
  vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});
  await insertTestImage();
  await saveAndViewLibrary("Neutral");
  await click(".dialog .x");
  const image = () => canvas.getObjects()[0] as FabricImage;
  expect(imageFold("crop").open).toBe(false);
  expect(imageFold("tone").open).toBe(false);
  openImageFold("tone");
  expect(imageFold("crop").open).toBe(false);
  imageActionButton(effect).click();
  await settle();
  expect(imageAdjusted("tone")).toBe(activeProps().image.adjusted);
  await click("#pp-image-tone-reset");
  expect(image().filters).toHaveLength(0);
  expect(imageAdjusted("tone")).toBe("");
  await click(undo);
  await vi.waitFor(() => expect(image().filters).toHaveLength(1));
  await click(undo);
  await vi.waitFor(() => expect(image().filters).toHaveLength(0));
  await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));
  openImageFold("crop");
  openImageFold("tone");
  imageFold("crop").querySelector("summary")!.click();
  expect(imageFold("tone").open).toBe(true);
  await click("#pp-image-tone-reset");
  expect(hasUnsavedChanges()).toBe(false);
  expect(button(redo).disabled).toBe(false);
  await click(redo);
  await vi.waitFor(() => expect(image().filters).toHaveLength(1));
  expect(imageAdjusted("tone")).toBe(activeProps().image.adjusted);
});

it("ignores a disabled Invert in imported images and preserves a pending flip redo", async () => {
  mockImageDeserialization();
  vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});
  const legacy = { ...target, canvas: { ...target.canvas, objects: [{
    type: "Image", src: "data:image/png;base64,AQID", width: 100, height: 50, left: 100, top: 48,
    filters: [{ type: "Invert", invert: false, alpha: false }],
  }] } };
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(legacy));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  selectObject(o => o instanceof FabricImage);
  await settle();
  const image = () => canvas.getObjects()[0] as FabricImage;
  expect(image().filters[0].isNeutralState()).toBe(true);
  openImageFold("crop");
  imageActionButton("flipH").click();
  await settle();
  await click(undo);
  await vi.waitFor(() => expect(button(redo).disabled).toBe(false));
  expect(imageAdjusted("tone")).toBe("");
  openImageFold("tone");
  expect(imageActionButton("invert").getAttribute("aria-pressed")).toBe("false");
  await click("#pp-image-tone-reset");
  expect(hasUnsavedChanges()).toBe(false);
  expect(button(undo).disabled).toBe(true);
  expect(button(redo).disabled).toBe(false);
  expect(image().filters[0].isNeutralState()).toBe(true);
  await click(redo);
  await vi.waitFor(() => expect(image().flipX).toBe(true));
  openImageFold("tone");
  imageActionButton("invert").click();
  await settle();
  expect(imageAdjusted("tone")).toBe(activeProps().image.adjusted);
  expect(image().filters.some(f => f.type === "Invert" && !f.isNeutralState())).toBe(true);
  await click("#pp-image-tone-reset");
  expect(imageAdjusted("tone")).toBe("");
  expect(image().filters.some(f => !f.isNeutralState())).toBe(false);
});

it("keeps unrelated image filters in order when resetting processing", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage();
  const image = canvas.getObjects()[0] as FabricImage;
  const gray = new filters.Grayscale();
  const light = new filters.Brightness({ brightness: 0.1 });
  vi.spyOn(image, "applyFilters").mockImplementation(() => {});
  image.filters.push(gray);
  openImageFold("tone");
  imageActionButton("blackWhite").click();
  await settle();
  image.filters.push(light);
  imageActionButton("invert").click();
  await settle();
  expect(image.filters.map(f => f.type)).toEqual(["Grayscale", "BlackWhite", "Brightness", "Invert"]);
  await click("#pp-image-tone-reset");
  expect(image.filters).toEqual([gray, light]);
  expect(imageAdjusted("tone")).toBe("");
});

it("shows even a sub-percent crop and keeps flip and filtering when only crop is reset", async () => {
  await openEmptyLabel(500, 240);
  await insertTestImage(400, 100);
  vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});
  openImageFold("crop");
  await changeField("#crop-l", "0.25");
  expect((canvas.getObjects()[0] as FabricImage).cropX).toBe(1);
  expect(imageAdjusted("crop")).toBe(activeProps().image.adjusted);
  expect(imageAdjusted("tone")).toBe("");
  imageActionButton("flipV").click();
  await settle();
  openImageFold("tone");
  imageActionButton("blackWhite").click();
  await settle();
  await click(".crop-reset");
  expect(imageAdjusted("crop")).toBe(activeProps().image.adjusted);
  expect(imageAdjusted("tone")).toBe(activeProps().image.adjusted);
  const image = canvas.getObjects()[0] as FabricImage;
  expect(image.cropX).toBe(0);
  expect(image.flipY).toBe(true);
  expect(image.filters.map(filter => filter.type)).toEqual(["BlackWhite"]);
  imageActionButton("flipV").click();
  await settle();
  expect(imageAdjusted("crop")).toBe("");
});

it("applies independent contrast, threshold and dither to one raster image, serializes them and resets cleanly", async () => {
  await openEmptyLabel(240, 96);
  mockImageDeserialization();
  await insertTestImage(100, 50);
  const image = canvas.getObjects()[0] as FabricImage;
  const labels = activeProps().image;
  await changeField("#pp-a", "30");
  expect(imageAdjusted("crop")).toBe("");
  openImageFold("crop");
  openImageFold("tone");
  expect(imageFold("tone").querySelector("summary span")!.textContent).toBe(labels.tone);
  expect(document.querySelector(`label[for="pp-image-contrast"]`)!.textContent!.trim()).toBe(labels.contrast);
  expect(document.querySelector(`label[for="pp-image-threshold"]`)!.textContent!.trim()).toBe(labels.threshold);
  expect(document.querySelector(`label[for="pp-image-dither"]`)!.textContent!.trim()).toBe(labels.dither);
  expect(document.querySelector("#pp-image-tone-hint")!.textContent!.trim()).toBe(labels.toneHint);
  const resetTone = document.querySelector<HTMLButtonElement>("#pp-image-tone-reset")!;
  expect(resetTone.textContent!.trim()).toBe(labels.resetTone);
  expect(resetTone.getAttribute("aria-label")).toBe(labels.resetTone);
  expect(resetTone.title).toBe(labels.resetToneHint);
  const contrastInput = () => document.querySelector<HTMLInputElement>("#pp-image-contrast")!;
  const thresholdInput = () => document.querySelector<HTMLInputElement>("#pp-image-threshold")!;
  const ditherSelect = () => document.querySelector<HTMLSelectElement>("#pp-image-dither")!;
  for (const input of [contrastInput(), thresholdInput()]) {
    expect(input.type).toBe("number");
    expect(input.getAttribute("aria-describedby")).toBe("pp-image-tone-hint");
    expect(input.closest(".number-field")).toBeTruthy();
    expect(input.closest(".number-field")!.querySelectorAll("button[data-step]")).toHaveLength(2);
  }
  expect(ditherSelect().getAttribute("aria-describedby")).toBe("pp-image-tone-hint");
  expect([...ditherSelect().options].map(option => option.value)).toEqual(["none", "ordered", "diffusion"]);
  expect([...ditherSelect().options].map(option => option.textContent)).toEqual([
    labels.ditherOptions.none, labels.ditherOptions.ordered, labels.ditherOptions.diffusion,
  ]);
  expect({ contrast: contrastInput().value, threshold: thresholdInput().value, dither: ditherSelect().value })
    .toEqual({ contrast: "0", threshold: "0", dither: "none" });
  expect(readImageToneSettings(image)).toEqual({ contrast: 0, threshold: 0, dither: "none" });

  // Preserve the existing image actions while the new local tone settings
  // stay independent of Fabric filters, crop and flips.
  const applied = vi.spyOn(FabricImage.prototype, "applyFilters").mockImplementation(() => {});
  const cropInputNode = document.querySelector<HTMLInputElement>("#crop-l")!;
  const flipButtonNode = imageActionButton("flipH");
  const invertButtonNode = imageActionButton("invert");
  const contrastNode = contrastInput();
  const thresholdNode = thresholdInput();
  const contrastUpNode = contrastNode.closest(".number-field")!.querySelector<HTMLButtonElement>('button[data-step="1"]')!;
  const propsScroll = document.querySelector<HTMLElement>(".props")!;
  propsScroll.scrollTop = 180;
  await changeField("#crop-l", "10");
  imageActionButton("flipH").click();
  await settle();
  imageActionButton("invert").click();
  await settle();
  imageActionButton("blackWhite").click();
  await settle();
  expect(document.querySelector("#crop-l")).toBe(cropInputNode);
  expect(imageActionButton("flipH")).toBe(flipButtonNode);
  expect(imageActionButton("invert")).toBe(invertButtonNode);
  expect(invertButtonNode.getAttribute("aria-pressed")).toBe("true");
  expect(flipButtonNode.getAttribute("aria-pressed")).toBe("true");
  const geometry = imageDocumentState();
  expect(image.filters.map(filter => filter.type)).toEqual(["Invert", "BlackWhite"]);

  contrastNode.focus();
  await changeField("#pp-image-contrast", "35");
  expect(document.querySelector("#pp-image-contrast")).toBe(contrastNode);
  expect(document.querySelector("#pp-image-threshold")).toBe(thresholdNode);
  expect(contrastNode.closest(".number-field")!.querySelector('button[data-step="1"]')).toBe(contrastUpNode);
  expect(document.activeElement).toBe(contrastNode);
  expect(propsScroll.scrollTop).toBe(180);
  expect(readImageToneSettings(image)).toEqual({ contrast: 35, threshold: 0, dither: "none" });
  expect(imageDocumentState()).toEqual(geometry);
  expect(image.filters.map(filter => filter.type)).toEqual(["Invert", "BlackWhite"]);
  expect(applied).toHaveBeenCalledTimes(2);

  await changeField("#pp-image-threshold", "160");
  expect(readImageToneSettings(image)).toEqual({ contrast: 35, threshold: 160, dither: "none" });
  await changeField("#pp-image-dither", "ordered");
  expect(readImageToneSettings(image)).toEqual({ contrast: 35, threshold: 160, dither: "ordered" });
  expect({ contrast: contrastInput().value, threshold: thresholdInput().value, dither: ditherSelect().value })
    .toEqual({ contrast: "35", threshold: "160", dither: "ordered" });
  expect(imageDocumentState()).toEqual(geometry);

  const currentImage = () => canvas.getObjects()[0] as FabricImage;
  const selectRestoredImageForTone = async () => {
    const restored = currentImage();
    canvas.setActiveObject(restored);
    canvas.fire("selection:created", { selected: [restored] });
    canvas.renderAll();
    await settle();
  };
  // Each committed tone edit is one history step.
  await click(undo);
  await vi.waitFor(() => expect(readImageToneSettings(currentImage()))
    .toEqual({ contrast: 35, threshold: 160, dither: "none" }));
  await click(redo);
  await vi.waitFor(() => expect(readImageToneSettings(currentImage()))
    .toEqual({ contrast: 35, threshold: 160, dither: "ordered" }));
  await selectRestoredImageForTone();

  const exported = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    false,
  );
  expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
  expect(fabricCanvasValidationError(exported.canvas.objects)).toBeNull();
  const savedNode = exported.canvas.objects[0] as {
    labelDeskImageTone?: { contrast: number; threshold: number; dither: string };
    filters?: { type: string }[];
  };
  expect(savedNode.labelDeskImageTone).toEqual({ contrast: 35, threshold: 160, dither: "ordered" });
  expect(savedNode.filters?.map(filter => filter.type)).toEqual(["Invert", "BlackWhite"]);
  const historyNode = CanvasUtils.serializeCanvas(canvas, "history").objects[0] as {
    labelDeskImageTone?: { contrast: number; threshold: number; dither: string };
  };
  expect(historyNode.labelDeskImageTone).toEqual(savedNode.labelDeskImageTone);

  // The panel resets both saved filters and local tone in one edit.
  await selectRestoredImageForTone();
  expect(imageAdjusted("crop")).toBe(labels.adjusted);
  expect(imageAdjusted("tone")).toBe(labels.adjusted);
  openImageFold("tone");
  const beforeReset = imageDocumentState();
  const originalSource = currentImage().getSrc();
  document.querySelector<HTMLButtonElement>("#pp-image-tone-reset")!.click();
  await settle();
  const resetImage = currentImage();
  expect(resetImage.labelDeskImageTone).toBeUndefined();
  expect(readImageToneSettings(resetImage)).toEqual({ contrast: 0, threshold: 0, dither: "none" });
  expect(resetImage.filters).toEqual([]);
  expect(imageDocumentState()).toEqual(beforeReset);
  expect(resetImage.getSrc()).toBe(originalSource);
  expect(resetImage.angle).toBe(30);
  expect(imageAdjusted("crop")).toBe(labels.adjusted);
  expect(imageAdjusted("tone")).toBe("");
  expect(imageFold("tone").open).toBe(true);
  expect(resetImage.cropX).toBe(10);
  expect(resetImage.flipX).toBe(true);
  expect({ contrast: contrastInput().value, threshold: thresholdInput().value, dither: ditherSelect().value })
    .toEqual({ contrast: "0", threshold: "0", dither: "none" });

  const cleared = FileUtils.makeExportedLabel(
    canvas,
    { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    false,
  );
  const clearedNode = cleared.canvas.objects[0] as unknown as Record<string, unknown>;
  expect(Object.prototype.hasOwnProperty.call(clearedNode, "labelDeskImageTone")).toBe(false);
  expect(() => ExportedLabelTemplateSchema.parse(cleared)).not.toThrow();

  // Reset is undoable and redoable as one document step.
  await click(undo);
  await vi.waitFor(() => expect(readImageToneSettings(currentImage()))
    .toEqual({ contrast: 35, threshold: 160, dither: "ordered" }));
  await selectRestoredImageForTone();
  expect(currentImage().filters.map(filter => filter.type)).toEqual(["Invert", "BlackWhite"]);
  expect(imageAdjusted("tone")).toBe(labels.adjusted);
  expect(currentImage().flipX).toBe(true);
  expect(imageDocumentState()).toEqual(beforeReset);
  await click(redo);
  await vi.waitFor(() => expect(currentImage().labelDeskImageTone).toBeUndefined());
  await selectRestoredImageForTone();

  expect(currentImage().filters).toEqual([]);
  expect(imageAdjusted("tone")).toBe("");
  expect(currentImage().flipX).toBe(true);
  expect(imageDocumentState()).toEqual(beforeReset);
  openImageFold("tone");

  // Choosing dither enables the default threshold; setting threshold to 0
  // turns black/white conversion and dither off; out-of-range values clamp.
  await changeField("#pp-image-dither", "ordered");
  expect(readImageToneSettings(currentImage())).toEqual({ contrast: 0, threshold: 128, dither: "ordered" });
  expect(thresholdInput().value).toBe("128");
  await changeField("#pp-image-threshold", "0");
  expect(currentImage().labelDeskImageTone).toBeUndefined();
  expect(ditherSelect().value).toBe("none");
  await changeField("#pp-image-contrast", "999");
  expect(readImageToneSettings(currentImage()).contrast).toBe(100);
  await changeField("#pp-image-contrast", "-999");
  expect(readImageToneSettings(currentImage()).contrast).toBe(-100);
  await changeField("#pp-image-contrast", "");
  expect(readImageToneSettings(currentImage()).contrast).toBe(-100);
  expect(contrastInput().value).toBe("-100");
  await changeField("#pp-image-threshold", "999");
  expect(readImageToneSettings(currentImage())).toEqual({ contrast: -100, threshold: 255, dither: "none" });
  expect(thresholdInput().value).toBe("255");
});

it("keeps keyboard stepping and focus for the image tone numeric and select controls", async () => {
  await openEmptyLabel(240, 96);
  mockImageDeserialization();
  await insertTestImage(100, 50);
  openImageFold("tone");
  const current = () => canvas.getObjects()[0] as FabricImage;
  const contrast = () => document.querySelector<HTMLInputElement>("#pp-image-contrast")!;
  const dither = () => document.querySelector<HTMLSelectElement>("#pp-image-dither")!;

  contrast().focus();
  contrast().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
  await settle();
  expect(readImageToneSettings(current()).contrast).toBe(1);
  expect(contrast().value).toBe("1");
  expect(document.activeElement).toBe(contrast());

  contrast().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  await settle();
  expect(readImageToneSettings(current())).toEqual({ contrast: 0, threshold: 0, dither: "none" });
  expect(contrast().value).toBe("0");
  expect(document.activeElement).toBe(contrast());
  // The two keyboard steps are separate history entries.
  await click(undo);
  await vi.waitFor(() => expect(readImageToneSettings(current()).contrast).toBe(1));
  await vi.waitFor(() => expect(contrast().value).toBe("1"));
  await click(redo);
  await vi.waitFor(() => expect(readImageToneSettings(current())).toEqual({ contrast: 0, threshold: 0, dither: "none" }));
  await vi.waitFor(() => expect(contrast().value).toBe("0"));
  const restored = current();
  canvas.setActiveObject(restored);
  canvas.fire("selection:created", { selected: [restored] });
  canvas.renderAll();
  await settle();

  openImageFold("tone");
  const select = dither();
  select.focus();
  select.value = "diffusion";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(readImageToneSettings(current())).toEqual({ contrast: 0, threshold: 128, dither: "diffusion" });
  expect(document.activeElement).toBe(dither());

  const reset = document.querySelector<HTMLButtonElement>("#pp-image-tone-reset")!;
  reset.focus();
  reset.click();
  await settle();
  expect(readImageToneSettings(current())).toEqual({ contrast: 0, threshold: 0, dither: "none" });
  expect(document.getElementById("pp-image-tone-reset")).toBe(document.activeElement);
});

it("keeps holding the image contrast stepper working in place and undoes the whole hold once", async () => {
  await openEmptyLabel(240, 96);
  mockImageDeserialization();
  await insertTestImage(100, 50);
  openImageFold("tone");
  const toneContrast = () =>
    readImageToneSettings(canvas.getObjects()[0] as FabricImage).contrast;
  const contrast = document.querySelector<HTMLInputElement>("#pp-image-contrast")!;
  const up = contrast.closest(".number-field")!.querySelector<HTMLButtonElement>('button[data-step="1"]')!;
  vi.spyOn(document, "elementFromPoint").mockReturnValue(up);
  up.dispatchEvent(new PointerEvent("pointerdown", {
    isPrimary: true, button: 0, bubbles: true, cancelable: true,
  }));
  await settle();
  expect(toneContrast()).toBe(1);
  await new Promise(resolve => setTimeout(resolve, 480));
  window.dispatchEvent(new PointerEvent("pointerup"));
  await settle();
  const held = toneContrast();
  expect(held).toBeGreaterThanOrEqual(2);
  // The panel was not rebuilt during the hold, so the pointer stayed on the
  // same arrow and the focused input stayed mounted.
  expect(document.querySelector("#pp-image-contrast")).toBe(contrast);
  expect(contrast.closest(".number-field")!.querySelector('button[data-step="1"]')).toBe(up);
  await click(undo);
  await vi.waitFor(() => expect(toneContrast()).toBe(0));
  await click(redo);
  await vi.waitFor(() => expect(toneContrast()).toBe(held));
});

it("keeps image tone independent across selected images, copies and replacement failures", async () => {
  await openEmptyLabel(240, 96);
  await insertTestImage(100, 50);
  openImageFold("tone");
  const first = canvas.getObjects()[0] as FabricImage;
  const firstTone = { contrast: 30, threshold: 140, dither: "ordered" as const };
  await changeField("#pp-image-contrast", "30");
  await changeField("#pp-image-threshold", "140");
  await changeField("#pp-image-dither", "ordered");
  openImageFold("crop");
  await changeField("#crop-l", "10");
  expect(readImageToneSettings(first)).toEqual(firstTone);

  // A second image starts with neutral tone; editing it never touches the first.
  vi.spyOn(FabricImage, "fromURL").mockImplementation(imageDecode(100, 50));
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("second.png")] as unknown as FileList,
  );
  await click('.tool[data-tool="image"]');
  await vi.waitFor(() => expect(types()).toEqual(["image", "image"]));
  const second = canvas.getObjects()[1] as FabricImage;
  expect(canvas.getActiveObject()).toBe(second);
  openImageFold("tone");
  expect(document.querySelector<HTMLInputElement>("#pp-image-contrast")!.value).toBe("0");
  await changeField("#pp-image-contrast", "-25");
  expect(readImageToneSettings(second)).toEqual({ contrast: -25, threshold: 0, dither: "none" });
  expect(readImageToneSettings(first)).toEqual(firstTone);

  const select = async (object: FabricObject) => {
    canvas.setActiveObject(object);
    canvas.fire("selection:created", { selected: [object] });
    canvas.renderAll();
    await settle();
  };
  await select(first);
  expect(document.querySelector<HTMLInputElement>("#pp-image-contrast")!.value).toBe("30");
  expect(document.querySelector<HTMLInputElement>("#pp-image-threshold")!.value).toBe("140");
  expect(document.querySelector<HTMLSelectElement>("#pp-image-dither")!.value).toBe("ordered");
  await select(second);
  expect(document.querySelector<HTMLInputElement>("#pp-image-contrast")!.value).toBe("-25");
  expect(document.querySelector<HTMLInputElement>("#pp-image-threshold")!.value).toBe("0");
  expect(document.querySelector<HTMLSelectElement>("#pp-image-dither")!.value).toBe("none");

  // Duplicating the first image copies its tone settings as its own data.
  await select(first);
  const beforeDuplicate = canvas.getObjects().length;
  mockImageDeserialization();
  key("d");
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(beforeDuplicate + 1));
  const copy = canvas.getObjects().at(-1) as FabricImage;
  expect(copy).not.toBe(first);
  expect(readImageToneSettings(copy)).toEqual(firstTone);
  expect(canvas.getActiveObject()).toBe(copy);
  openImageFold("tone");
  await changeField("#pp-image-contrast", "50");
  expect(readImageToneSettings(copy)).toEqual({ ...firstTone, contrast: 50 });
  expect(readImageToneSettings(first)).toEqual(firstTone);
  expect(readImageToneSettings(second)).toEqual({ contrast: -25, threshold: 0, dither: "none" });

  await click("#pp-image-tone-reset");
  expect(copy.labelDeskImageTone).toBeUndefined();
  expect(readImageToneSettings(first)).toEqual(firstTone);
  expect(readImageToneSettings(second).contrast).toBe(-25);

  // A rejected replacement keeps the original bytes, tone, crop and history.
  const oldSrc = first.getSrc();
  const beforeReplacement = {
    tone: readImageToneSettings(first),
    cropX: first.cropX,
    history: CanvasUtils.serializeCanvas(canvas, "history"),
  };
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("broken.png")] as unknown as FileList,
  );
  vi.mocked(FabricImage.fromURL).mockRejectedValueOnce(new Error("broken bytes"));
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  await select(first);
  expect(imageAdjusted("crop")).toBe(activeProps().image.adjusted);
  openImageFold("crop");
  openImageFold("tone");
  imageActionButton("replace").click();
  await vi.waitFor(() => expect(document.querySelector(".image-notice")).toBeTruthy());
  expect(first.getSrc()).toBe(oldSrc);
  expect(readImageToneSettings(first)).toEqual(beforeReplacement.tone);
  expect(first.cropX).toBe(beforeReplacement.cropX);
  expect(imageFold("crop").open).toBe(true);
  expect(imageFold("tone").open).toBe(true);
  expect(CanvasUtils.serializeCanvas(canvas, "history")).toEqual(beforeReplacement.history);
  expect(errorLog.mock.calls.some(call => call[0] === "Image replacement failed:")).toBe(true);

  // A successful replacement resets crop but keeps the object's tone settings.
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
    [rasterFile("replacement.png", "image/png", [9, 9, 9])] as unknown as FileList,
  );
  vi.mocked(FabricImage.fromURL).mockImplementation(imageDecode(64, 64));
  imageActionButton("replace").click();
  await vi.waitFor(() => expect(first.getSrc()).not.toBe(oldSrc));
  expect(imageAdjusted("crop")).toBe("");
  expect(imageAdjusted("tone")).toBe(activeProps().image.adjusted);
  expect(imageFold("crop").open).toBe(false);
  expect(imageFold("tone").open).toBe(false);
  expect(readImageToneSettings(first)).toEqual(beforeReplacement.tone);
  expect({ cropX: first.cropX, cropY: first.cropY }).toEqual({ cropX: 0, cropY: 0 });
  expect(readImageToneSettings(second)).toEqual({ contrast: -25, threshold: 0, dither: "none" });
});

describe("label content icons", () => {
  const iconChar = String.fromCodePoint(0xe88a);
  const iconTemplate = (title: string) => ExportedLabelTemplateSchema.parse({
    title,
    label: { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 96 } },
    canvas: {
      version: "7.4.0",
      objects: [{
        type: "Textbox",
        text: iconChar,
        fontFamily: BUILTIN_ICON_FONT_FAMILY,
        fontSize: 100,
        width: 100,
        height: 100,
        left: 120,
        top: 48,
        originX: "center",
        originY: "center",
        fill: "black",
        textAlign: "center",
        lineHeight: 1,
      }],
    },
  });

  async function remount() {
    await unmount(app);
    app = mount(App, { target: document.body });
    flushSync();
    await settle();
  }

  const iconLayers = () => canvas.getObjects().filter(
    object => (object as { name?: string }).name === "Icon Plus",
  ) as Group[];
  const expectVectorFit = (icon: Group, region: ReturnType<CustomCanvas["getLabelBounds"]>) => {
    const box = icon.getBoundingRect();
    expect(box.width).toBeGreaterThan(0);
    expect(box.width).toBeCloseTo(box.height, 5);
    expect(icon.scaleX).toBeCloseTo(icon.scaleY, 5);
    expect(box.width).toBeLessThanOrEqual(region.width + 1e-6);
    expect(box.height).toBeLessThanOrEqual(region.height + 1e-6);
    expect(icon.getCenterPoint().x).toBeCloseTo((region.startX + region.endX) / 2, 5);
    expect(icon.getCenterPoint().y).toBeCloseTo((region.startY + region.endY) / 2, 5);
  };
  const segmentBounds = (index: number) => {
    const label = canvas.getLabelBounds();
    const fold = canvas.getFoldInfo();
    const segment = fold.segments[index];
    if (fold.axis === "horizontal") {
      return { ...label, startY: segment.start, endY: segment.end, height: segment.end - segment.start };
    }
    if (fold.axis === "vertical") {
      return { ...label, startX: segment.start, endX: segment.end, width: segment.end - segment.start };
    }
    return label;
  };
  const setLabelOption = async (selector: string, value: string) => {
    const element = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
    expect(element, selector).toBeTruthy();
    element!.value = value;
    element!.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };

  async function openPickerAndSearch(name: string) {
    await click('[data-tool="icon"]');
    expect(document.querySelector("#icon-picker-title")).toBeTruthy();
    const input = document.querySelector<HTMLInputElement>("#icon-search")!;
    input.value = name;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  }

  const insertBuiltIn = async () => {
    await openPickerAndSearch("add");
    await click('[data-symbol="add"]');
    await vi.waitFor(() => expect(iconLayers()).toHaveLength(1));
    return iconLayers()[0];
  };

  it("inserts only a vector path as one undoable layer without loading a font", async () => {
    localStorage.setItem("locale", "en");
    const load = vi.spyOn(document.fonts, "load");
    await remount();
    const icon = await insertBuiltIn();
    expect(icon.getObjects().map(object => object.type)).toEqual(["path"]);
    expect(canvas.getActiveObject()).toBe(icon);
    expectVectorFit(icon, canvas.getLabelBounds());
    expect(load).not.toHaveBeenCalledWith('16px "LabelDesk Icons"');
    await click(undo);
    expect(iconLayers()).toHaveLength(0);
    await click(redo);
    expect(iconLayers()).toHaveLength(1);
    const layerNames = CanvasUtils.serializeCanvas(canvas).objects.map(o => (o as { name?: string }).name);
    expect(layerNames).toContain("Icon Plus");
  });

  it.each([[30, 16], [10, 30]])("fits an unstretched SVG inside %i x %i mm", async (width, height) => {
    localStorage.setItem("locale", "en");
    await remount();
    await setLabelOption("#pp-lw", String(width));
    await setLabelOption("#pp-lh", String(height));
    expect(canvas.getLabelBounds()).toMatchObject({ width: width * 8, height: height * 8 });
    expectVectorFit(await insertBuiltIn(), canvas.getLabelBounds());
  });

  it("rejects retired glyph drafts without replacing the current label", async () => {
    localStorage.setItem("locale", "en");
    await remount();
    const previous = CanvasUtils.serializeCanvas(canvas);
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile")
      .mockResolvedValueOnce(JSON.stringify(iconTemplate("IconImport")));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await vi.waitFor(() => expect(document.body.textContent).toContain("retired built-in icon font"));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(previous);
  });

  it("restores the SVG from a cold-start default label", async () => {
    localStorage.setItem("locale", "en");
    await remount();
    await insertBuiltIn();
    const saved = CanvasUtils.serializeCanvas(canvas);
    LocalStoragePersistence.saveDefaultTemplate(ExportedLabelTemplateSchema.parse({
      ...iconTemplate("IconDefault"), canvas: saved,
    }));
    await remount();
    await vi.waitFor(() => expect(chip()).toContain("IconDefault"));
    expect(iconLayers()).toHaveLength(1);
    expect(CanvasUtils.serializeCanvas(canvas).objects).toEqual(saved.objects);
  });

  it("keeps vector geometry through a library save and reopen", async () => {
    localStorage.setItem("locale", "en");
    await remount();
    await insertBuiltIn();
    const before = CanvasUtils.serializeCanvas(canvas);
    await saveAndViewLibrary();
    await click(".dialog .x");
    const storageKey = Object.keys(localStorage).find(key => key.startsWith("saved_label_"))!;
    const saved = JSON.parse(localStorage.getItem(storageKey)!);
    expect(saved.canvas.objects).toEqual(before.objects);
    expect(saved.fonts).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain(BUILTIN_ICON_FONT_FAMILY);
    await pressEditorButton("Library");
    await click(".thumb");
    await vi.waitFor(() => expect(document.querySelector(".thumb")).toBeNull());
    expect(CanvasUtils.serializeCanvas(canvas).objects).toEqual(before.objects);
  });

  it("imports and re-exports a legacy user font named Material Icons", async () => {
    const { readFileSync } = await import("node:fs");
    const { gzipSync } = await import("node:zlib");
    const { userFonts } = await import("./stores");
    const { syncUserFonts } = await import("./utils/font_utils");
    const resource = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
    const legacyFont = {
      family: "Material Icons",
      mimeType: "font/woff2" as const,
      gzippedDataB64: gzipSync(resource).toString("base64"),
    };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    Object.assign(document.fonts, { add() {}, delete() {} });
    try {
      const legacyTemplate = ExportedLabelTemplateSchema.parse({
        ...target,
        title: "LegacyMaterial",
        fonts: [legacyFont],
        canvas: {
          ...target.canvas,
          objects: [{
            type: "Textbox",
            text: "ASSET",
            fontFamily: "Material Icons",
            fontSize: 32,
            width: 120,
            height: 38,
          }],
        },
      });
      vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(legacyTemplate));
      await pressEditorButton("Library");
      await pressEditorButton("Import label");
      await vi.waitFor(() => expect(
        document.querySelector(discard) ??
        canvas.getObjects().some(object => object instanceof TextboxExt && object.text === "ASSET"),
      ).toBeTruthy());
      if (document.querySelector(discard)) await click(discard);
      await vi.waitFor(() => expect(
        canvas.getObjects().some(object => object instanceof TextboxExt && object.text === "ASSET"),
      ).toBe(true));

      const box = canvas.getObjects().find(object => object instanceof TextboxExt) as TextboxExt;
      expect(box.text).toBe("ASSET");
      expect(box.fontFamily).toBe("Material Icons");
      expect(document.querySelector(".menu-btn.warning")).toBeNull();
      expect(get(userFonts).map(font => font.family)).toContain("Material Icons");

      const exported = FileUtils.makeExportedLabel(canvas, target.label, false, true);
      expect(exported.fonts).toEqual([legacyFont]);

      // The exported file must reopen with its own resource, not the bundled glyphs.
      vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(
        ExportedLabelTemplateSchema.parse({ ...exported, title: "LegacyMaterialReopen" }),
      ));
      await pressEditorButton("Library");
      await pressEditorButton("Import label");
      await vi.waitFor(() => expect(
        document.querySelector(discard) ??
        canvas.getObjects().some(object => object instanceof TextboxExt && object.text === "ASSET"),
      ).toBeTruthy());
      if (document.querySelector(discard)) await click(discard);
      await vi.waitFor(() => expect(
        canvas.getObjects().some(object => object instanceof TextboxExt && object.text === "ASSET"),
      ).toBe(true));
      const reopened = canvas.getObjects().find(object => object instanceof TextboxExt) as TextboxExt;
      expect(reopened.text).toBe("ASSET");
      expect(reopened.fontFamily).toBe("Material Icons");
      expect(document.querySelector(".menu-btn.warning")).toBeNull();
    } finally {
      localStorage.removeItem("user_fonts");
      userFonts.refresh();
      await syncUserFonts([]);
      vi.unstubAllGlobals();
    }
  });

  it("sizes and centres a first icon in the leading fold segment", async () => {
    localStorage.setItem("locale", "en");
    await remount();
    await setLabelOption("#pp-lw", "30");
    await setLabelOption("#pp-lh", "20");
    await setLabelOption("#pp-split", "horizontal");
    expect(canvas.getLabelBounds()).toMatchObject({ width: 240, height: 160 });
    const icon = await insertBuiltIn();
    const segment = segmentBounds(0);
    expect(segment.height).toBe(80);
    expectVectorFit(icon, segment);
  });

  it("fits a first icon to a narrow leading fold segment", async () => {
    localStorage.setItem("locale", "en");
    await remount();
    await setLabelOption("#pp-lw", "20");
    await setLabelOption("#pp-lh", "30");
    await setLabelOption("#pp-split", "vertical");
    expect(canvas.getLabelBounds()).toMatchObject({ width: 160, height: 240 });
    const icon = await insertBuiltIn();
    const segment = segmentBounds(0);
    expect(segment.width).toBe(80);
    expectVectorFit(icon, segment);
  });

  it("targets the leading fold segment when a tail moves its start inward", async () => {
    localStorage.setItem("locale", "en");
    LocalStoragePersistence.saveDefaultTemplate(ExportedLabelTemplateSchema.parse({
      title: "Tail split",
      label: {
        printDirection: "left" as const,
        dpmm: 8,
        size: { width: 240, height: 128 },
        split: "vertical",
        tailPos: "left",
        tailLength: 32,
      },
      canvas: { version: "7.4.0", objects: [] },
    }));
    await remount();
    expect(canvas.getLabelBounds()).toMatchObject({ startX: 32, endX: 240, width: 208 });
    const icon = await insertBuiltIn();
    const segment = segmentBounds(0);
    expect(segment).toMatchObject({ startX: 32, endX: 136, width: 104 });
    // The freshly created object sits near x=0, left of the printable area.
    // It must clamp into the leading segment, not fall back to the whole label.
    expect(icon.getCenterPoint().x).toBeCloseTo(84, 5);
    expect(icon.getCenterPoint().y).toBeCloseTo(64, 5);
    expectVectorFit(icon, segment);
  });

  it("keeps a first icon and its Copy mirror inside their fold segments", async () => {
    localStorage.setItem("locale", "en");
    await remount();
    await setLabelOption("#pp-split", "vertical");
    await setLabelOption("#pp-mirror", "copy");
    expect(canvas.getLabelBounds()).toMatchObject({ width: 400, height: 240 });
    const icon = await insertBuiltIn();
    const first = segmentBounds(0);
    expect(icon.getCenterPoint().x).toBeCloseTo(100, 5);
    expectVectorFit(icon, first);

    const [mirror] = canvas.getMirroredObjectCoords(icon);
    expect(mirror?.flip).toBe(false);
    const copy = {
      left: mirror!.pos.x - icon.getScaledWidth() / 2,
      right: mirror!.pos.x + icon.getScaledWidth() / 2,
      top: mirror!.pos.y - icon.getScaledHeight() / 2,
      bottom: mirror!.pos.y + icon.getScaledHeight() / 2,
    };
    const second = segmentBounds(1);
    expect(copy.left).toBeGreaterThanOrEqual(second.startX - 1e-6);
    expect(copy.right).toBeLessThanOrEqual(second.endX + 1e-6);
    expect(copy.top).toBeGreaterThanOrEqual(second.startY - 1e-6);
    expect(copy.bottom).toBeLessThanOrEqual(second.endY + 1e-6);
    expect((copy.left + copy.right) / 2).toBeCloseTo((second.startX + second.endX) / 2, 5);
    expect((copy.top + copy.bottom) / 2).toBeCloseTo((second.startY + second.endY) / 2, 5);
  });
});

describe("own SVG icon library", () => {
  const seedOwnIcon = (name = "star", data = shapesSvg) =>
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name, data }]));

  const denseSvg = (count = MAX_CANVAS_OBJECTS) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="82" height="54" viewBox="0 0 82 54">${
      Array.from({ length: count }, (_, index) =>
        `<rect x="${1 + (index % 40) * 2}" y="${1 + Math.floor(index / 40) * 2}" width="1" height="1"/>`).join("")
    }</svg>`;

  function denseLabelObjects(rectangles = 993) {
    const objects: Record<string, unknown>[] = Array.from({ length: rectangles }, (_, index) => ({
      type: "Rect",
      width: 1,
      height: 1,
      left: (index % 200) + 1,
      top: Math.floor(index / 200) + 1,
      fill: "#000000",
    }));
    // Each top-level rectangle plus this clipped layer serializes as four
    // objects: the group, its two children and the clip path.
    objects.push({
      type: "Group",
      left: 120,
      top: 60,
      width: 10,
      height: 10,
      objects: [
        { type: "Rect", width: 6, height: 6, left: 2, top: 2, fill: "#000000" },
        { type: "Rect", width: 2, height: 2, left: 8, top: 8, fill: "#000000" },
      ],
      clipPath: { type: "Rect", width: 10, height: 10, left: 0, top: 0 },
    });
    return objects;
  }

  async function remountOwnIcons() {
    await unmount(app);
    app = mount(App, { target: document.body });
    flushSync();
    await settle();
  }

  async function openOwnPicker(name = "star") {
    await click('[data-tool="icon"]');
    return vi.waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>(`[aria-label="Insert own icon ${name}"]`);
      expect(button).toBeTruthy();
      return button!;
    });
  }

  async function openDenseLabel(objects: Record<string, unknown>[], expectedTopLevel: number) {
    const template = ExportedLabelTemplateSchema.parse({
      ...target,
      label: { ...target.label, size: { width: 240, height: 96 } },
      canvas: { ...target.canvas, objects },
    });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(expectedTopLevel), { timeout: 15000 });
    expect(fabricCanvasValidationError(CanvasUtils.serializeCanvas(canvas).objects)).toBeNull();
  }

  async function openEmptyLabelFresh(width: number, height: number, extraLabel: Record<string, unknown> = {}) {
    const template = ExportedLabelTemplateSchema.parse({
      ...target,
      label: { ...target.label, size: { width, height }, ...extraLabel },
      canvas: { ...target.canvas, objects: [] },
    });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    expect(types()).toEqual([]);
  }

  it("inserts a stored own icon only on selection as one editable layer with single-step undo", async () => {
    localStorage.setItem("locale", "en");
    seedOwnIcon();
    await remountOwnIcons();
    await openEmptyLabelFresh(240, 96);
    expect(types()).toEqual([]);

    const own = await openOwnPicker();
    expect(document.querySelector("#own-icons-title")?.textContent).toBe("My icons");
    // Opening and browsing the library is not a document edit.
    expect(types()).toEqual([]);

    own.click();
    await vi.waitFor(() => expect(types()).toEqual(["group"]));
    const group = canvas.getObjects()[0] as Group;
    expect(group.getObjects().map(object => object.type)).toEqual(["rect", "circle", "path"]);
    expect((group as { name?: string }).name).toBe("Icon star");
    expect(canvas.getActiveObject()).toBe(group);
    // One history step covers the whole vector group.
    await click(undo);
    expect(types()).toEqual([]);
    await click(redo);
    expect(types()).toEqual(["group"]);
  });

  it("keeps the inserted own icon vector through library and JSON reopen", async () => {
    localStorage.setItem("locale", "en");
    seedOwnIcon();
    await remountOwnIcons();
    await openEmptyLabelFresh(240, 96);
    const own = await openOwnPicker();
    own.click();
    await vi.waitFor(() => expect(types()).toEqual(["group"]));

    const original = canvas.getObjects()[0] as Group;
    const originalBounds = imageBounds(original);
    const label = { printDirection: "left" as const, dpmm: 8, size: { width: 240, height: 96 } };
    const exported = FileUtils.makeExportedLabel(canvas, label, false);
    const exportedGroup = exported.canvas.objects[0] as unknown as {
      type: string;
      name?: string;
      objects: { type: string }[];
    };
    expect(exportedGroup.type).toBe("Group");
    expect(exportedGroup.name).toBe("Icon star");
    expect(exportedGroup.objects.map(object => object.type)).toEqual(["Rect", "Circle", "Path"]);
    expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
    expect(LocalStoragePersistence.saveLabels([exported])).toEqual({ zodErrors: [], otherErrors: [] });

    await pressEditorButton("Library");
    await click(".thumb");
    await click(discard);
    await settle();
    expect(types()).toEqual(["group"]);
    const fromLibrary = canvas.getObjects()[0] as Group;
    expect(fromLibrary.getObjects().map(object => object.type)).toEqual(["rect", "circle", "path"]);
    expect((fromLibrary as { name?: string }).name).toBe("Icon star");
    expectBounds(fromLibrary, originalBounds);

    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(exported));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    expect(types()).toEqual(["group"]);
    const fromJson = canvas.getObjects()[0] as Group;
    expect(fromJson.getObjects().map(object => object.type)).toEqual(["rect", "circle", "path"]);
    expectBounds(fromJson, originalBounds);
  });

  it("places a first own icon inside the leading fold segment", async () => {
    localStorage.setItem("locale", "en");
    seedOwnIcon();
    await remountOwnIcons();
    await openEmptyLabelFresh(240, 96, { split: "vertical" });
    const fold = canvas.getFoldInfo();
    expect(fold.axis).toBe("vertical");
    expect(fold.segments).toEqual([{ start: 0, end: 120 }, { start: 120, end: 240 }]);

    const own = await openOwnPicker();
    own.click();
    await vi.waitFor(() => expect(types()).toEqual(["group"]));
    const bounds = imageBounds(canvas.getObjects()[0]);
    expect(bounds.left).toBeGreaterThanOrEqual(-1e-6);
    expect(bounds.left + bounds.width).toBeLessThanOrEqual(fold.segments[0].end + 1e-6);
    expect(bounds.top).toBeGreaterThanOrEqual(-1e-6);
    expect(bounds.top + bounds.height).toBeLessThanOrEqual(canvas.getLabelBounds().endY + 1e-6);
  });

  it("imports several SVG files in one pick, inserts one, and re-reads them after a reload", async () => {
    localStorage.setItem("locale", "en");
    await remountOwnIcons();
    await openEmptyLabelFresh(240, 96);
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
      svgFile("star.svg", shapesSvg),
      svgFile("mark.svg", paddedSvg),
    ] as unknown as FileList);

    await click('[data-tool="icon"]');
    document.querySelector<HTMLButtonElement>(".add-own")!.click();
    await vi.waitFor(() => expect(document.querySelectorAll(".own-btn")).toHaveLength(2));

    const stored = JSON.parse(localStorage.getItem(USER_ICONS_KEY)!) as { name: string; data: string }[];
    expect(stored.map(entry => entry.name)).toEqual(["star", "mark"]);
    expect(stored.every(entry => entry.data.startsWith("<svg"))).toBe(true);
    const starThumb = document.querySelector('[aria-label="Insert own icon star"] img')?.getAttribute("src");
    const markThumb = document.querySelector('[aria-label="Insert own icon mark"] img')?.getAttribute("src");
    expect(starThumb).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(starThumb).not.toBe(markThumb);

    document.querySelector<HTMLButtonElement>('[aria-label="Insert own icon star"]')!.click();
    await vi.waitFor(() => expect(types()).toEqual(["group"]));
    expect((canvas.getObjects()[0] as Group).getObjects().map(object => object.type))
      .toEqual(["rect", "circle", "path"]);

    // Another tab (or the original editor) may append records while this one
    // is open. Reopening the picker must re-read storage, not only the
    // in-memory list.
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([
      ...stored,
      { name: "external", data: shapesSvg },
    ]));
    await remountOwnIcons();
    await click('[data-tool="icon"]');
    await vi.waitFor(() => expect(document.querySelectorAll(".own-btn")).toHaveLength(3));
    expect(document.querySelector('[aria-label="Insert own icon external"]')).toBeTruthy();
  });

  it("keeps an over-limit stored icon and names the reason before insertion", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("locale", "en");
    seedOwnIcon("dense", denseSvg());
    const stored = localStorage.getItem(USER_ICONS_KEY);
    await remountOwnIcons();
    await openEmptyLabelFresh(240, 96);
    expect(button(undo).disabled).toBe(true);

    const own = await openOwnPicker("dense");
    own.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("dense"));

    const message = document.querySelector(".error")?.textContent ?? "";
    expect(message).toContain("more objects than a label can hold");
    expect(message).not.toContain("damaged");
    expect(types()).toEqual([]);
    expect(button(undo).disabled).toBe(true);
    expect(localStorage.getItem(USER_ICONS_KEY)).toBe(stored);
    expect(consoleError).toHaveBeenCalled();
  });

  it("keeps a valid draft, its multi-selection and redo when the current label has no room", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("locale", "en");
    seedOwnIcon();
    const stored = localStorage.getItem(USER_ICONS_KEY);
    await remountOwnIcons();
    await openDenseLabel(denseLabelObjects(), 994);
    expect(button(undo).disabled).toBe(true);

    // Leave a reusable Redo branch, then select two layers from the draft.
    await click('[data-tool="rect"]');
    expect(canvas.getObjects()).toHaveLength(995);
    await click(undo);
    expect(canvas.getObjects()).toHaveLength(994);
    expect(button(redo).disabled).toBe(false);
    const members = canvas.getObjects().slice(0, 2);
    const multi = new ActiveSelection(members, { canvas });
    canvas.setActiveObject(multi);
    await settle();

    const own = await openOwnPicker();
    own.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("would exceed this label's object limit"));

    const message = document.querySelector(".error")?.textContent ?? "";
    expect(message).toContain("star");
    expect(message).not.toContain("damaged");
    expect(canvas.getObjects()).toHaveLength(994);
    expect(canvas.getActiveObject()).toBe(multi);
    expect(canvas.getActiveObjects()).toEqual(members);
    expect(button(redo).disabled).toBe(false);
    expect(localStorage.getItem(USER_ICONS_KEY)).toBe(stored);
    expect(consoleError).toHaveBeenCalled();

    document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click();
    await settle();

    // The unchanged draft still saves and exports through the normal paths.
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:full-label");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await saveAndViewLibrary();
    await vi.waitFor(() => expect(document.querySelectorAll(".card")).toHaveLength(1), { timeout: 15000 });
    await pressEditorButton("Export JSON");
    const bytes = await (download.mock.lastCall![0] as Blob).text();
    const exported = ExportedLabelTemplateSchema.parse(JSON.parse(bytes));
    expect(exported.canvas.objects).toHaveLength(994);

    await click(redo);
    expect(canvas.getObjects()).toHaveLength(995);
  });

  it("inserts a valid icon at the exact limit with a multi-selection active", async () => {
    localStorage.setItem("locale", "en");
    seedOwnIcon();
    await remountOwnIcons();
    // 992 rectangles + group + 2 children + clip = 996 serialized objects.
    // The star icon adds a group and three children, reaching the limit of
    // 1000 exactly. An active selection must not be counted as product.
    await openDenseLabel(denseLabelObjects(992), 993);
    const members = canvas.getObjects().slice(0, 2);
    const multi = new ActiveSelection(members, { canvas });
    canvas.setActiveObject(multi);
    await settle();

    const own = await openOwnPicker();
    own.click();
    await vi.waitFor(() => expect(types().filter(type => type === "group")).toHaveLength(2));

    const current = CanvasUtils.serializeCanvas(canvas);
    expect(fabricCanvasValidationError(current.objects)).toBeNull();
    const exported = FileUtils.makeExportedLabel(canvas, { ...target.label, size: { width: 240, height: 96 } }, false);
    expect(() => ExportedLabelTemplateSchema.parse(exported)).not.toThrow();
    expect(exported.canvas.objects).toHaveLength(994);
    expect(exported.canvas.objects.flatMap(object => {
      const node = object as unknown as { objects?: unknown[]; clipPath?: unknown };
      return [1, ...(node.objects ?? []).map(() => 1), ...(node.clipPath ? [1] : [])];
    })).toHaveLength(1000);

    await click(undo);
    expect(canvas.getObjects()).toHaveLength(993);
    expect(canvas.getObjects().filter(object => object.type === "group")).toHaveLength(1);
  });

  it("refuses an unsafe stored icon without changing the label or history", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("locale", "en");
    seedOwnIcon("bad", externalSvg);
    await remountOwnIcons();
    await openEmptyLabelFresh(240, 96);
    expect(button(undo).disabled).toBe(true);
    await click('[data-tool="icon"]');

    const own = await vi.waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('[aria-label="Insert own icon bad"]');
      expect(button).toBeTruthy();
      return button!;
    });
    own.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("bad"));

    expect(types()).toEqual([]);
    expect(button(undo).disabled).toBe(true);
    expect(document.querySelector("#icon-picker-title")).toBeTruthy();
    expect(consoleError).toHaveBeenCalled();
  });
});

describe("product naming", () => {
  it("starts a new canvas as NiimDesk and leaves a saved LabelDesk draft unchanged", async () => {
    const { readFileSync } = await import("node:fs");
    const entryHtml = readFileSync("index.html", "utf8");
    expect(entryHtml).toContain("<title>NiimDesk</title>");
    expect(entryHtml).toContain(
      'content="NiimDesk（标签工作台）是一款可在本机设计、预览和打印标签的编辑器。"',
    );
    expect(entryHtml).not.toContain("<title>LabelDesk</title>");
    expect(entryHtml).not.toContain("NiimDeck");
    expect(document.querySelector(".logo img")?.getAttribute("alt")).toBe("NiimDesk");
    const starter = canvas.getObjects()[0] as TextboxExt;
    expect(starter.text).toBe("NiimDesk");

    const legacy = ExportedLabelTemplateSchema.parse({
      title: "LegacyLabelDesk",
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: {
        version: "7.4.0",
        objects: [{ type: "Textbox", text: "LabelDesk", left: 16, top: 16, width: 120, fontSize: 24 }],
      },
    });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(legacy));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await click(discard);

    // Opening an old draft is not a migration: only new starter labels use the
    // current product name, while the employee's authored text stays as saved.
    expect(chip()).toContain("LegacyLabelDesk");
    const texts = canvas.getObjects()
      .filter((object): object is TextboxExt => object instanceof TextboxExt);
    expect(texts.map(object => object.text)).toEqual(["LabelDesk"]);
    const savedBytes = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    expect(savedBytes).toContain("LabelDesk");
    expect(savedBytes).not.toContain("NiimDesk");
  });

  it("imports an old NiimDeck draft without rewriting its saved title or text", async () => {
    const legacy = ExportedLabelTemplateSchema.parse({
      title: "NiimDeck",
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: {
        version: "7.4.0",
        objects: [{ type: "Textbox", text: "NiimDeck", left: 16, top: 16, width: 120, fontSize: 24 }],
      },
    });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(legacy));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await click(discard);

    expect(chip()).toContain("NiimDeck");
    expect(chip()).not.toContain("NiimDesk");
    const texts = canvas.getObjects()
      .filter((object): object is TextboxExt => object instanceof TextboxExt);
    expect(texts.map(object => object.text)).toEqual(["NiimDeck"]);
    const savedBytes = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    expect(savedBytes).toContain("NiimDeck");
    expect(savedBytes).not.toContain("NiimDesk");
  });

  it("keeps an archived NiimDeck name, text and exported bytes unchanged", async () => {
    const legacy = ExportedLabelTemplateSchema.parse({
      title: "NiimDeck",
      timestamp: 5150,
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: {
        version: "7.4.0",
        objects: [{ type: "Textbox", text: "NiimDeck", left: 16, top: 16, width: 120, fontSize: 24 }],
      },
    });
    expect(LocalStoragePersistence.saveLabels([legacy])).toEqual({ zodErrors: [], otherErrors: [] });
    const storageKey = Object.keys(localStorage).find(key => key.startsWith("saved_label_"))!;
    const storedBytes = localStorage.getItem(storageKey)!;
    expect(storedBytes).toContain("NiimDeck");
    expect(storedBytes).not.toContain("NiimDesk");

    await pressEditorButton("Library");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    expect(document.querySelector(".dialog .card .info b")?.textContent).toBe("NiimDeck");
    await click(".thumb");
    await click(discard);
    expect(chip()).toContain("NiimDeck");
    expect(chip()).not.toContain("NiimDesk");
    const texts = canvas.getObjects()
      .filter((object): object is TextboxExt => object instanceof TextboxExt);
    expect(texts.map(object => object.text)).toEqual(["NiimDeck"]);
    const reopened = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    expect(reopened).toContain("NiimDeck");
    expect(reopened).not.toContain("NiimDesk");
    expect(localStorage.getItem(storageKey)).toBe(storedBytes);

    const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:legacy-niimdeck");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await pressEditorButton("Library");
    await pressEditorButton("Export JSON");
    await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());
    const exported = JSON.parse(await (url.mock.lastCall![0] as Blob).text());
    expect(exported.title).toBe("NiimDeck");
    expect(exported.canvas.objects[0].text).toBe("NiimDeck");
    expect(JSON.stringify(exported)).not.toContain("NiimDesk");
    expect(localStorage.getItem(storageKey)).toBe(storedBytes);
  });

  it("applies an existing NiimDeck default template without renaming its title or text", async () => {
    const legacy = ExportedLabelTemplateSchema.parse({
      title: "NiimDeck",
      timestamp: 5151,
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: {
        version: "7.4.0",
        objects: [{ type: "Textbox", text: "NiimDeck", left: 16, top: 16, width: 120, fontSize: 24 }],
      },
    });
    const storedBytes = JSON.stringify(legacy);
    localStorage.setItem("default_template", storedBytes);

    await unmount(app);
    app = mount(App, { target: document.body });
    flushSync();
    await settle();
    await vi.waitFor(() => {
      expect(chip()).toContain("NiimDeck");
      expect((canvas.getObjects()[0] as TextboxExt | undefined)?.text).toBe("NiimDeck");
    });
    expect(chip()).not.toContain("NiimDesk");
    const texts = canvas.getObjects()
      .filter((object): object is TextboxExt => object instanceof TextboxExt);
    expect(texts.map(object => object.text)).toEqual(["NiimDeck"]);
    const restored = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    expect(restored).toContain("NiimDeck");
    expect(restored).not.toContain("NiimDesk");
    expect(localStorage.getItem("default_template")).toBe(storedBytes);
  });
});

describe("about dialog", () => {
  async function openAboutDialog() {
    const more = topbarMore();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    more.click();
    await settle();
    const item = document.querySelector<HTMLButtonElement>('.document-menu [data-more="about"]')!;
    expect(item).toBeTruthy();
    const english = document.documentElement.lang === "en";
    expect(item.textContent?.trim()).toBe(english ? "About NiimDesk" : "关于 NiimDesk");
    expect(item.getAttribute("aria-label")).toBe(english ? "About NiimDesk" : "关于 NiimDesk");
    expect(item.querySelector('svg[data-hugeicon="about"]')).toBeTruthy();
    item.click();
    await settle();
    expect(document.querySelector(".document-menu")).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    return more;
  }

  it("opens the localized About window, closes it from inside with Escape, and leaves the edit intact", async () => {
    const title = chip();
    const objects = CanvasUtils.serializeCanvas(canvas);
    const active = canvas.getActiveObject();
    const undoState = button(undo).disabled;
    const redoState = button(redo).disabled;
    const more = topbarMore();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    const about = await openAboutDialog();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-more="about"]')).toBeNull();
    expect(document.querySelector('[role="dialog"][aria-labelledby="about-title"]')).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')?.getAttribute("lang")).toBe("zh-CN");
    expect(document.querySelector("#about-title")?.textContent).toBe("关于");
    expect(document.querySelector(".product strong img")?.getAttribute("alt")).toBe("NiimDesk");
    expect(document.querySelector(".product > strong + .edition")?.textContent?.trim()).toBe("开发预览版");
    expect(document.body.textContent).toContain("开发预览版");
    expect(document.body.textContent).toContain("编辑器基础");
    expect(document.body.textContent).not.toContain("不是上游 LabelDesk 网站");
    expect(document.body.textContent).toContain("0.1.0");
    expect(document.body.textContent).toContain("NiimBlue 937200f");
    expect(document.body.textContent).toContain("NiimBlueLib 0.50.1");
    expect(document.body.textContent).not.toContain("Rafal Stolarek");
    expect(document.body.textContent).not.toContain("模拟设备");
    const close = document.querySelector<HTMLButtonElement>('[aria-label="关闭关于 NiimDesk"]')!;
    expect(close).toBeTruthy();
    expect(document.activeElement).toBe(close);

    const notices = document.querySelector<HTMLDetailsElement>('[role="dialog"] details.notices')!;
    expect(notices.open).toBe(false);
    expect(notices.querySelector("summary")?.textContent?.trim()).toBe(
      "开源许可与致谢",
    );
    notices.querySelector("summary")!.click();
    await settle();
    expect(notices.open).toBe(true);
    expect(notices.querySelector("pre")).toBeNull();
    expect(notices.textContent).toContain("Hugeicons");
    expect(notices.textContent).not.toMatch(/Lucide|Ko-fi/);
    expect([...notices.querySelectorAll("a")].map(link => link.textContent)).toContain("NiimBlue 许可证");

    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(objects);
    expect(chip()).toBe(title);

    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    close.dispatchEvent(escape);
    await settle();
    expect(escape.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(about);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(objects);
    expect(canvas.getActiveObject()).toBe(active);
    expect(chip()).toBe(title);
    expect(button(undo).disabled).toBe(undoState);
    expect(button(redo).disabled).toBe(redoState);

    // Closing returns to the same document and history.
    await click('[data-tool="line"]');
    expect(types().at(-1)).toBe("polyline");
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(objects);
    expect(chip()).toBe(title);

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    const aboutEnglish = await openAboutDialog();
    expect(document.querySelector("#about-title")?.textContent).toBe("About");
    expect(document.querySelector(".product strong img")?.getAttribute("alt")).toBe("NiimDesk");
    expect(document.querySelector(".product > strong + .edition")?.textContent?.trim()).toBe("Development Preview");
    expect(document.body.textContent).toContain("Development Preview");
    expect(document.body.textContent).toContain("Editor base");
    expect(document.body.textContent).not.toContain("not the upstream LabelDesk website");
    expect(document.body.textContent).not.toContain("Rafal Stolarek");
    expect(document.querySelector('[role="dialog"] details.notices summary')?.textContent?.trim()).toBe(
      "Open-source licenses and acknowledgements",
    );
    expect(document.querySelector('[role="dialog"] details.notices pre')).toBeNull();
    expect(document.querySelector('[role="dialog"] details.notices')?.textContent).toContain("LabelDesk license");
    const closeEnglish = document.querySelector<HTMLButtonElement>('[aria-label="Close About NiimDesk"]')!;
    expect(closeEnglish).toBeTruthy();
    closeEnglish.click();
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(aboutEnglish);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(objects);
    // Only the app-generated placeholder and unit follow the switch; the
    // document title, dimensions and dirty marker are unchanged.
    const englishTitle = title
      .replace("自动 · 未连接", "Auto · Not connected").replace(topbarText.zh_cn.untitled, topbarText.en.untitled)
      .replace(topbarText.zh_cn.millimetres, topbarText.en.millimetres);
    expect(chip()).toBe(englishTitle);
  });
});

it("keeps browser warnings independent, keyboard-safe and out of the document", async () => {
  // This suite mocks canvas drawing without readable image data, so the real
  // one-shot check reports a blocked canvas read next to the missing transports.
  const warnings = () => [...document.querySelectorAll<HTMLElement>(".browser-warning")];
  expect(warnings()).toHaveLength(2);
  expect(warnings()[0].textContent).toContain("不支持蓝牙或 USB 串口直连");
  expect(warnings()[1].textContent).toContain("浏览器无法完整读取测试画布");

  const selected = canvas.getActiveObject()!;
  const left = selected.left;
  const objectsBefore = CanvasUtils.serializeCanvas(canvas);
  const titleBefore = chip();
  const dismissTransport = warnings()[0].querySelector<HTMLButtonElement>("button")!;
  dismissTransport.focus();
  expect(document.activeElement).toBe(dismissTransport);

  // Native button keys must not reach the artwork while a warning control has focus.
  const keydown = (key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
    dismissTransport.dispatchEvent(event);
    return event;
  };
  expect(keydown("Delete").defaultPrevented).toBe(false);
  expect(keydown("ArrowRight").defaultPrevented).toBe(false);
  expect(keydown("z", { ctrlKey: true }).defaultPrevented).toBe(false);
  expect(keydown("?").defaultPrevented).toBe(false);
  await settle();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(objectsBefore);
  expect(canvas.getActiveObject()).toBe(selected);
  expect(selected.left).toBe(left);
  expect(chip()).toBe(titleBefore);
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  // The transport and canvas notices close independently.
  dismissTransport.click();
  await settle();
  expect(warnings()).toHaveLength(1);
  expect(warnings()[0].textContent).toContain("浏览器无法完整读取测试画布");
  warnings()[0].querySelector<HTMLButtonElement>("button")!.click();
  await settle();
  expect(warnings()).toHaveLength(0);

  // Editing continues normally after the notices are dismissed.
  await click('[data-tool="line"]');
  expect(types().at(-1)).toBe("polyline");
  expect(CanvasUtils.serializeCanvas(canvas)).not.toEqual(objectsBefore);
  expect(chip()).toBe(titleBefore);
});

async function chooseCalendarPart(id: string, value: string) {
  await click(id);
  const picker = document.querySelector<HTMLInputElement>(id + "-draft")!;
  picker.value = value;
  picker.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  await click(id + "-apply");
}

it("shows help at the print clock control and dismisses it without changing the date or history", async () => {
  await click('.rail [data-category="time"]');
  await click('.rail [data-tool="datetime"]');
  await click("#pp-date-summary-1");
  const before = CanvasUtils.serializeCanvas(canvas);
  const help = button(".auto-date .date-help");
  const hint = () => document.querySelector('.auto-date [role="tooltip"]');
  expect(hint()).toBeNull();
  help.dispatchEvent(new MouseEvent("mouseenter"));
  await tick();
  expect(hint()?.textContent).toBe(help.getAttribute("aria-label"));
  expect(hint()?.classList.contains("image-key-hint")).toBe(false);
  help.dispatchEvent(new MouseEvent("mouseleave"));
  await tick();
  expect(hint()).toBeNull();

  help.focus();
  await tick();
  expect(hint()?.textContent).toBe(calendarText.zh_cn.autoHint);
  help.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await tick();
  expect(hint()).toBeNull();
  expect(document.activeElement).toBe(help);
  await click(".auto-date .date-help");
  expect(hint()).not.toBeNull();
  button("#pp-date-1-date").focus();
  await tick();
  expect(hint()).toBeNull();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  await click(undo);
  expect(document.querySelector("#pp-date-summary-1")).toBeNull();
});

it("switches the print clock and commits only the chosen component across midnight", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 31, 23, 59, 12).getTime());
  await click('.rail [data-category="time"]');
  await click('.rail [data-tool="datetime"]');
  await click("#pp-date-summary-1");
  const active = () => readCalendarFields(canvas.getActiveObject()!.labelDeskDates)["{date:1}"];
  const original = CanvasUtils.serializeCanvas(canvas);
  expect(active()).toMatchObject({ mode: "fixed", date: "2026-12-31", time: "23:59:12" });
  clock.mockReturnValue(new Date(2027, 0, 1, 0, 1, 9).getTime());
  await click("#pp-date-1-date");
  await click("#pp-date-1-date-now");
  await click("#pp-date-1-date-cancel");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(original);
  await click("#pp-date-1-time");
  await click("#pp-date-1-time-now");
  await click("#pp-date-1-time-apply");
  expect(active()).toMatchObject({ date: "2026-12-31", time: "00:01:09" });
  await click(undo);
  expect(active()).toMatchObject({ date: "2026-12-31", time: "23:59:12" });
  await click("#pp-date-summary-1");
  await click("#pp-date-1-date");
  await click("#pp-date-1-date-apply");
  expect(button(redo).disabled).toBe(false);
  await click("#pp-date-1-date");
  await click("#pp-date-1-date-now");
  await click("#pp-date-1-date-apply");
  expect(active()).toMatchObject({ date: "2027-01-01", time: "23:59:12" });
  await click("#pp-date-1-mode");
  expect(active().mode).toBe("current");
  expect(document.querySelector("#pp-date-1-time")).toBeNull();
  clock.mockReturnValue(new Date(2028, 1, 29, 14, 5, 8).getTime());
  await click("#pp-date-1-mode");
  expect(active()).toMatchObject({ date: "2028-02-29", time: "14:05:08", mode: "fixed" });
  await click(undo);
  expect(active().mode).toBe("current");
  await click(redo);
  expect(active().time).toBe("14:05:08");
});

it("appends each date-time menu field to text, barcode and QR as one undoable edit", async () => {
  vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 28, 10, 11, 12).getTime());
  const reveal = vi.spyOn(Element.prototype, "scrollIntoView");
  const cases = [
    { tool: "text", type: TextboxExt, option: "date", format: "YYYY-MM-DD", expected: "2026-12-28" },
    { tool: "barcode", type: Barcode, option: "time", format: "HH:mm:ss", expected: "10:11:12" },
    { tool: "qrcode", type: QRCode, option: "datetime", format: "YYYY-MM-DD HH:mm:ss", expected: "2026-12-28 10:11:12" },
  ] as const;

  for (const item of cases) {
    await click(`[data-tool="${item.tool}"]`);
    const created = canvas.getActiveObject();
    expect(created).toBeInstanceOf(item.type);
    const before = (created as FabricObject & { text: string }).text;
    const bindingsBefore = created!.labelDeskCsvBindings;

    await click("#pp-date-time");
    const menu = document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement;
    expect(menu.hidden).toBe(false);
    expect(menu.getAttribute("role")).toBe("menu");
    const option = menu.querySelector<HTMLButtonElement>(`[data-date-option="${item.option}"]`)!;
    option.click();
    await settle();

    const inserted = canvas.getActiveObject() as FabricObject & { text: string };
    expect(inserted).toBe(created);
    expect(inserted.text).toBe(before + "{date:1}");
    expect(inserted.labelDeskCsvBindings).toContain("D{date:1}");
    expect(inserted.text).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{2}:\d{2}:\d{2}/);
    const config = readCalendarFields(inserted.labelDeskDates)["{date:1}"];
    expect(config).toMatchObject({ mode: "fixed", offset: "0", prefix: "", format: item.format });
    expect(menu.hidden).toBe(true);
    expect(document.querySelector(".props fieldset.calendar")).toBeNull();
    const summary = document.querySelector<HTMLButtonElement>('.props .date-link[data-date-token="{date:1}"]')!;
    expect(summary).toBeTruthy();
    expect(summary.querySelector("bdi")!.textContent!.trim()).not.toBe("");
    expect(document.activeElement).toBe(summary);
    const scroll = reveal.mock.contexts.lastIndexOf(summary);
    expect(scroll).toBeGreaterThanOrEqual(0);
    expect(reveal.mock.calls[scroll][0]).toMatchObject({ block: "nearest" });
    expect(calendarPlan(canvas.getObjects(), () => "2026-12-28T10:11:12").entries.map(entry => entry.value))
      .toContain(item.expected);

    await click(undo);
    const undone = canvas.getActiveObject() as FabricObject & { text: string };
    expect(undone.text).toBe(before);
    expect(undone.labelDeskCsvBindings).toBe(bindingsBefore);
    expect(undone.labelDeskDates).toBeUndefined();

    await click(redo);
    const redone = canvas.getActiveObject() as FabricObject & { text: string };
    expect(redone.text).toBe(before + "{date:1}");
    expect(redone.labelDeskDates).toBeDefined();
  }
});

it("creates independent date boxes from the rail menu and mirrors the same plain menu in properties", async () => {
  const trigger = document.querySelector<HTMLButtonElement>('.rail [data-category="time"]')!;
  const menu = trigger.nextElementSibling as HTMLElement;
  expect(trigger.getAttribute("aria-label")).toBe(calendarText.zh_cn.menu);
  expect(trigger.querySelector('svg[data-hugeicon="time"]')).toBeTruthy();
  const countBefore = canvas.getObjects().length;
  const serialized = CanvasUtils.serializeCanvas(canvas);
  const dirty = hasUnsavedChanges();
  const history = [button(undo).disabled, button(redo).disabled];
  const now = vi.spyOn(Date, "now");

  trigger.click();
  await settle();
  expect(menu.hidden).toBe(false);
  expect(now).not.toHaveBeenCalled();
  expect(canvas.getObjects()).toHaveLength(countBefore);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
  expect(hasUnsavedChanges()).toBe(dirty);
  expect([button(undo).disabled, button(redo).disabled]).toEqual(history);
  menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  expect(menu.hidden).toBe(true);
  expect(document.activeElement).toBe(trigger);
  expect(canvas.getObjects()).toHaveLength(countBefore);

  const cases = [
    { option: "date", format: "YYYY-MM-DD", sample: /^\d{4}-\d{2}-\d{2}$/ },
    { option: "time", format: "HH:mm:ss", sample: /^\d{2}:\d{2}:\d{2}$/ },
    { option: "datetime", format: "YYYY-MM-DD HH:mm:ss", sample: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/ },
  ] as const;
  for (const item of cases) {
    const calls = now.mock.calls.length;
    trigger.click();
    await settle();
    expect(now.mock.calls.length).toBe(calls);
    expect(menu.hidden).toBe(false);
    const option = menu.querySelector<HTMLButtonElement>(`[data-tool="${item.option}"]`)!;
    expect(option).toBeTruthy();
    expect(option.querySelector("svg")).toBeNull();
    expect(option.textContent!.trim()).toBe(calendarText.zh_cn.menuItems[item.option]);
    option.click();
    await settle();
    const box = canvas.getActiveObject() as TextboxExt;
    expect(box).toBeInstanceOf(TextboxExt);
    expect(box.text).toBe("{date:1}");
    const config = readCalendarFields(box.labelDeskDates)["{date:1}"];
    expect(config).toMatchObject({ mode: "fixed", offset: "0", prefix: "", format: item.format });
    const summary = document.querySelector<HTMLButtonElement>(".props .dynamic-list .date-link")!;
    expect(summary).toBeTruthy();
    expect(summary.querySelector("bdi")!.textContent!.trim()).toMatch(item.sample);
    expect(document.querySelector(".props fieldset.calendar")).toBeNull();
    expect(document.activeElement).toBe(summary);
  }
  expect(canvas.getObjects()).toHaveLength(countBefore + 3);
});

it("edits only the opened date summary and keeps prefix and offset discoverable", async () => {
  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  const append = async (option: "date" | "time") => {
    const details = document.querySelector<HTMLDetailsElement>(".props details.variables")!;
    if (!details.open) {
      document.querySelector<HTMLElement>(".props details.variables > summary")!.click();
      await settle();
    }
    await click("#pp-date-time");
    const trigger = document.querySelector<HTMLButtonElement>("#pp-date-time")!;
    const menu = trigger.nextElementSibling as HTMLElement;
    expect(menu.hidden).toBe(false);
    menu.querySelector<HTMLButtonElement>(`[data-date-option="${option}"]`)!.click();
    await settle();
  };
  const summaries = () => [...document.querySelectorAll<HTMLButtonElement>(".props .date-link")];
  const summaryOne = () => summaries().find(button => button.dataset.dateToken === "{date:1}")!;
  const setSelect = async (selector: string, value: string) => {
    const field = document.querySelector<HTMLSelectElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const setInput = async (selector: string, value: string) => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };

  await append("date");
  await append("time");
  expect(box.text).toBe("Text{date:1}{date:2}");
  const serialized = CanvasUtils.serializeCanvas(canvas);
  expect(summaries().map(button => button.dataset.dateToken)).toEqual(["{date:1}", "{date:2}"]);
  expect(summaries().map(button => button.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
  expect(document.querySelector(".props fieldset.calendar")).toBeNull();
  expect(document.querySelector<HTMLDetailsElement>(".props details.variables")!.open).toBe(false);

  summaries()[0].click();
  await settle();
  expect(summaries()[0].getAttribute("aria-expanded")).toBe("true");
  expect(summaries()[1].getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelectorAll(".props fieldset.calendar")).toHaveLength(1);
  expect(document.querySelector<HTMLElement>(".props fieldset.calendar")!.dataset.calendar).toBe("{date:1}");
  expect(document.activeElement).toBe(document.querySelector("#pp-date-1-mode"));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

  summaries()[1].click();
  await settle();
  expect(document.querySelectorAll(".props fieldset.calendar")).toHaveLength(1);
  expect(document.querySelector<HTMLElement>(".props fieldset.calendar")!.dataset.calendar).toBe("{date:2}");
  expect(document.activeElement).toBe(document.querySelector("#pp-date-2-mode"));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

  summaries()[1].click();
  await settle();
  expect(document.querySelector(".props fieldset.calendar")).toBeNull();
  expect(summaries()[1].getAttribute("aria-expanded")).toBe("false");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

  summaries()[0].click();
  await settle();
  expect(document.querySelector<HTMLInputElement>("#pp-date-1-mode")!.checked).toBe(false);
  await chooseCalendarPart("#pp-date-1-date", "2026-12-28");
  await chooseCalendarPart("#pp-date-1-time", "23:59:59");
  expect(summaryOne().querySelector("bdi")!.textContent!.trim()).toBe("2026-12-28");
  const format = document.querySelector<HTMLSelectElement>("#pp-date-1-format")!;
  expect([...format.options].map(option => option.value)).toEqual(dateFormats);
  expect(format.options[0].textContent!.trim()).toBe("2026-12-28 · YYYY-MM-DD");
  const ddmm = [...format.options].find(option => option.value === "DD/MM/YYYY")!;
  expect(ddmm.textContent).toContain("28/12/2026");
  expect(ddmm.textContent).toContain("DD/MM/YYYY");
  expect(ddmm.textContent).toContain(calendarText.zh_cn.dayMonthOrder);
  const mmdd = [...format.options].find(option => option.value === "MM/DD/YYYY")!;
  expect(mmdd.textContent).toContain("12/28/2026");
  expect(mmdd.textContent).toContain(calendarText.zh_cn.monthDayOrder);
  await setSelect("#pp-date-1-format", "DD/MM/YYYY");
  expect(readCalendarFields(box.labelDeskDates)["{date:1}"].format).toBe("DD/MM/YYYY");
  expect(summaryOne().querySelector("bdi")!.textContent!.trim()).toBe("28/12/2026");
  expect(document.querySelector("#pp-date-1 .calendar-example output")!.textContent).toBe("28/12/2026");
  await setSelect("#pp-date-1-format", "YYYY-MM-DD");

  const other = document.querySelector<HTMLDetailsElement>("#pp-date-1 .calendar-extra")!;
  expect(other.open).toBe(false);
  other.querySelector("summary")!.click();
  await settle();
  expect(other.open).toBe(true);
  await setSelect("#pp-date-1-preset", "生产日期");
  expect(summaryOne().querySelector("bdi")!.textContent).toBe("生产日期2026-12-28");
  await setSelect("#pp-date-1-preset", "custom");
  await setInput("#pp-date-1-prefix", "批 ");
  await setInput("#pp-date-1-offset", "2");
  expect([...document.querySelector<HTMLSelectElement>("#pp-date-1-unit")!.options].map(option => option.value))
    .toEqual(dateUnits);
  expect(summaryOne().textContent).toContain("批 ");
  expect(summaryOne().textContent).toContain("+2 天");
  expect(summaryOne().querySelector("bdi")!.textContent!.trim()).toBe("批 2026-12-30");
  expect(other.querySelector("summary")!.textContent).toContain("批 ");
  expect(other.querySelector("summary")!.textContent).toContain("+2 天");
  await setInput("#pp-date-1-offset", "-1");
  await setSelect("#pp-date-1-unit", "year");
  expect(summaryOne().querySelector("bdi")!.textContent!.trim()).toBe("批 2025-12-28");
  await setInput("#pp-date-1-offset", "1.5");
  expect(summaryOne().dataset.issue).toBe("invalid");
  expect(document.querySelector("#pp-date-1 .calendar-example")).toBeNull();
  await setInput("#pp-date-1-offset", "2");
  await setSelect("#pp-date-1-unit", "day");

  summaries()[0].click();
  await settle();
  expect(document.querySelector(".props fieldset.calendar")).toBeNull();
  expect(summaryOne().textContent).toContain("批 ");
  expect(summaryOne().textContent).toContain("+2 天");
  expect(summaryOne().querySelector("bdi")!.textContent!.trim()).toBe("批 2026-12-30");

  summaries()[0].click();
  await settle();
  // New input rejects impossible dates. A malformed saved field still has
  // to expose the issue and must never show a substitute example.
  readCalendarFields(box.labelDeskDates)["{date:1}"].date = "2026-02-29";
  canvas.fire("object:modified", { target: box });
  await settle();
  expect(summaryOne().dataset.issue).toBe("invalid");
  expect(summaryOne().querySelector("bdi")!.textContent).toContain(calendarText.zh_cn.invalid(1));
  expect(document.querySelector("#pp-date-1 .font-warning")!.textContent).toContain(calendarText.zh_cn.invalid(1));
  expect(document.querySelector("#pp-date-1 .calendar-example")).toBeNull();
  const invalidOptions = [...document.querySelector<HTMLSelectElement>("#pp-date-1-format")!.options];
  expect(invalidOptions.every(option => !option.textContent!.includes("2026"))).toBe(true);
});

describe("property select document history", () => {
  // happy-dom has no picker. Exercise the shortcut routing here and verify real
  // option focus, :open, cancellation and confirmation in the browser.
  const field = (id: string) => {
    const input = document.querySelector<HTMLSelectElement>("#pp-" + id)!;
    input.style.appearance = "base-select";
    input.focus();
    return input;
  };
  const choose = async (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const press = async (target: HTMLElement, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    await settle();
    return event.defaultPrevented;
  };
  const undoKey = { key: "z", metaKey: true };
  const ctrlZ = { key: "z", ctrlKey: true };

  it("restores the confirmed expiry unit and redoes it from a focused choice", async () => {
    await click('[data-tool="text"]');
    document.querySelector<HTMLElement>(".props details.variables > summary")!.click();
    await settle();
    await click("#pp-date-time");
    await click('.props [data-date-option="date"]');
    await click("#pp-date-summary-1");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-mode")!.checked).toBe(false);
    const expiry = [...document.querySelectorAll<HTMLButtonElement>("#pp-date-1 button")]
      .find(el => el.textContent!.trim() === calendarText.zh_cn.appendLinked)!;
    expiry.click();
    await settle();
    const unit = () => readCalendarFields(canvas.getActiveObject()!.labelDeskDates)["{date:2}"].unit;
    expect(unit()).toBe("month");
    await choose("date-2-unit", "year");
    await choose("date-2-unit", "month");
    expect(await press(field("date-2-unit"), undoKey)).toBe(true);
    expect(unit()).toBe("year");
    await click("#pp-date-summary-2");
    expect(await press(field("date-2-base"), { ...undoKey, shiftKey: true })).toBe(true);
    expect(unit()).toBe("month");
  });

  it.each([
    ["qrcode", "qr-level", "H"],
    ["barcode", "bposition", "top"],
    ["image", "image-dither", "ordered"],
  ])("keeps the focused %s choice visible through layer restoration", async (kind, id, value) => {
    if (kind === "image") {
      await openEmptyLabel(400, 240);
      mockImageDeserialization();
      await insertTestImage();
      openImageFold("crop");
      openImageFold("tone");
    } else {
      await click(`[data-tool="${kind}"]`);
      await click(".props button.fit-btn");
      expect(document.getElementById("pp-sequence-start")).toBeTruthy();
    }
    const input = field(id);
    const original = input.value;
    expect(original).not.toBe(value);
    const panel = document.querySelector<HTMLElement>(".props")!;
    const header = panel.querySelector<HTMLElement>(".p-head")!;
    header.style.position = "sticky";
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 300, 500));
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 300, 50));
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 706 - panel.scrollTop, 120, 32));
    await choose(id, value);
    panel.scrollTop = 324;
    expect(await press(input, undoKey)).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(original);
    expect(panel.scrollTop).toBe(324);
    // The same control can move when other fields change height, or the
    // employee can scroll the inspector while the select still owns focus.
    panel.scrollTop = 50;
    expect(await press(input, { key: "y", ctrlKey: true })).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(value);
    expect(input.getBoundingClientRect().bottom).toBeLessThan(600);
    panel.scrollTop = 590;
    expect(await press(input, ctrlZ)).toBe(true);
    expect(input.getBoundingClientRect().top).toBeGreaterThan(150);
    expect(button(redo).disabled).toBe(false);
    if (kind === "image") expect([imageFold("crop").open, imageFold("tone").open]).toEqual([true, true]);
  });

  it("keeps the focused text anchor usable across keyboard undo and redo", async () => {
    selectObject(object => object instanceof TextboxExt);
    await settle();
    const layout = document.querySelector<HTMLDetailsElement>('.props details[data-section="layout"]')!;
    layout.open = true;
    const input = field("anchor");
    const initial = input.value;
    const next = initial === "bottom" ? "top" : "bottom";
    await choose("anchor", next);
    const panel = document.querySelector<HTMLElement>(".props")!;
    // The entire control fits, with only one pixel to spare. Do not move
    // it for decorative padding. An obscured choice still has to be shown.
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 300, 500));
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 687 - panel.scrollTop, 120, 32));
    panel.scrollTop = 120;
    expect(await press(input, undoKey)).toBe(true);
    expect(input.value).toBe(initial);
    expect(document.activeElement).toBe(input);
    expect(panel.scrollTop).toBe(120);
    panel.scrollTop = 0;
    expect(await press(input, { ...undoKey, shiftKey: true })).toBe(true);
    expect(input.value).toBe(next);
    expect(document.activeElement).toBe(input);
    expect(layout.open).toBe(true);
    expect(input.getBoundingClientRect().bottom).toBe(600);
  });

  it("resets scroll for closing date details instead of following the removed choice", async () => {
    await click('[data-tool="qrcode"]');
    await click("#pp-date-time");
    await click('.props [data-date-option="date"]');
    await click("#pp-date-summary-1");
    await choose("date-1-format", "YYYYMMDD");
    const panel = document.querySelector<HTMLElement>(".props")!;
    const format = field("date-1-format");
    panel.scrollTop = 260;
    expect(await press(format, undoKey)).toBe(true);
    expect(panel.scrollTop).toBe(0);
    expect(format.isConnected).toBe(false);
    expect(button("#pp-date-summary-1").getAttribute("aria-expanded")).toBe("false");
    expect(button(redo).disabled).toBe(false);
  });

  it("does not preserve an old choice's scroll or claim focus when a different layer is selected", async () => {
    await click('[data-tool="qrcode"]');
    const first = canvas.getActiveObject()!;
    await click('[data-tool="qrcode"]');
    const panel = document.querySelector<HTMLElement>(".props")!;
    field("qr-level");
    panel.scrollTop = 250;
    canvas.setActiveObject(first);
    await settle();
    expect(panel.scrollTop).toBe(0);
    await choose("qr-level", "H");
    const other = button(undo);
    other.focus();
    panel.scrollTop = 220;
    await click(undo);
    expect(panel.scrollTop).toBe(0);
    expect(document.activeElement).not.toBe(document.getElementById("pp-qr-level"));
  });

  it("moves one QR edit at a time with both undo and redo combinations", async () => {
    await click('[data-tool="qrcode"]');
    const values = () => ["qr-level", "qr-version"].map(id => field(id).value);
    const [level, version] = values();
    const next = level === "L" ? "H" : "L";
    await choose("qr-level", next);
    await choose("qr-version", "3");
    expect(values()).toEqual([next, "3"]);
    expect(await press(field("qr-version"), ctrlZ)).toBe(true);
    expect(values()).toEqual([next, version]);
    expect(await press(field("qr-level"), undoKey)).toBe(true);
    expect(values()).toEqual([level, version]);
    expect(await press(field("qr-mode"), { ...ctrlZ, shiftKey: true })).toBe(true);
    expect(values()).toEqual([next, version]);
    expect(await press(field("qr-version"), { ctrlKey: true, key: "y" })).toBe(true);
    expect(values()).toEqual([next, "3"]);
    expect(button(redo).disabled).toBe(true);
  });

  it("leaves open and fallback pickers, composition, inputs and unrelated keys alone", async () => {
    await click('[data-tool="qrcode"]');
    await choose("qr-version", "3");
    const input = field("qr-version");
    const matches = input.matches.bind(input);
    const open = vi.spyOn(input, "matches").mockImplementation(selector => selector === ":open" || matches(selector));
    expect(await press(input, undoKey)).toBe(false);
    open.mockRestore();
    input.style.appearance = "auto";
    expect(await press(input, ctrlZ)).toBe(false);
    input.style.appearance = "base-select";
    for (const key of [
      { ...undoKey, isComposing: true }, { ...ctrlZ, altKey: true }, { ctrlKey: true, key: "d" },
      { metaKey: true, key: "y" }, { key: "ArrowDown" }, { key: "Escape" }, { key: "Tab" },
    ]) expect(await press(input, key)).toBe(false);
    input.addEventListener("keydown", e => e.preventDefault(), { once: true });
    await press(input, undoKey);
    for (const id of ["pp-qt", "pp-x"]) {
      const target = document.getElementById(id)!;
      target.focus();
      expect(await press(target, ctrlZ)).toBe(false);
    }
    expect(await press(input, ctrlZ)).toBe(false); // The actual focus is still on X.
    expect((canvas.getActiveObject() as QRCode).qrVersion).toBe(3);
    expect(button(redo).disabled).toBe(true);
    expect(await press(field("qr-version"), undoKey)).toBe(true);
    expect((canvas.getActiveObject() as QRCode).qrVersion).not.toBe(3);
  });

  it("keeps table navigation outside history while accepting the table's text color", async () => {
    await click('[data-tool="table"]');
    await choose("table-fill", "red");
    await click('[data-table-select-mode="cells"]');
    for (const id of ["table-cell-row", "table-cell-column", "table-sel-row-end", "table-sel-col-start"]) {
      expect(await press(field(id), ctrlZ)).toBe(false);
    }
    expect(field("table-fill").value).toBe("red");
    expect(await press(field("table-fill"), ctrlZ)).toBe(true);
    expect(field("table-fill").value).toBe("black");
  });
});

it("links an expiry from a fixed date, follows base edits and exposes a broken link", async () => {
  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  const appendDate = async () => {
    document.querySelector<HTMLElement>(".props details.variables > summary")!.click();
    await settle();
    await click("#pp-date-time");
    const menu = document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement;
    menu.querySelector<HTMLButtonElement>('[data-date-option="date"]')!.click();
    await settle();
  };
  const setSelect = async (selector: string, value: string) => {
    const field = document.querySelector<HTMLSelectElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const setInput = async (selector: string, value: string) => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const summary = (token: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".props .date-link")]
      .find(button => button.dataset.dateToken === token)!;
  const values = () => calendarPlan(canvas.getObjects(), () => "2026-12-28T00:00:00").entries.map(entry => entry.value);

  await appendDate();
  summary("{date:1}").click();
  await settle();
  expect(document.querySelector<HTMLInputElement>("#pp-date-1-mode")!.checked).toBe(false);
  await chooseCalendarPart("#pp-date-1-date", "2026-12-28");
  await chooseCalendarPart("#pp-date-1-time", "00:00:00");
  const appendLinked = [...document.querySelectorAll<HTMLButtonElement>("#pp-date-1 button")]
    .find(button => button.textContent!.trim() === calendarText.zh_cn.appendLinked)!;
  appendLinked.click();
  await settle();
  expect(box.text).toBe("Text{date:1}{date:2}");
  expect(document.activeElement).toBe(document.querySelector("#pp-date-2-base"));
  const fields = readCalendarFields(box.labelDeskDates);
  expect(fields["{date:2}"]).toMatchObject({
    mode: "linked", baseId: fields["{date:1}"].id, offset: "1", unit: "month",
  });
  expect(document.querySelector<HTMLElement>(".props fieldset.calendar")!.dataset.calendar).toBe("{date:2}");
  expect(document.querySelector("#pp-date-2-base")).toBeTruthy();
  const detail = document.querySelector<HTMLElement>("#pp-date-2")!;
  expect(detail.querySelectorAll("#pp-date-2-offset")).toHaveLength(1);
  expect(detail.querySelector("#pp-date-2-offset")!.closest(".calendar-extra")).toBeNull();
  expect(detail.querySelector("#pp-date-2-unit")!.closest(".calendar-extra")).toBeNull();
  expect(detail.querySelector("#pp-date-2-preset")!.closest(".calendar-extra")).toBeTruthy();
  expect(values()).toEqual(["2026-12-28", "2027-01-28"]);
  expect(document.querySelector<HTMLSelectElement>("#pp-date-2-format")!.options[0].textContent!.trim())
    .toBe("2027-01-28 · YYYY-MM-DD");
  await setSelect("#pp-date-2-unit", "year");
  expect(values()).toEqual(["2026-12-28", "2027-12-28"]);
  expect(document.querySelector<HTMLSelectElement>("#pp-date-2-format")!.options[0].textContent!.trim())
    .toBe("2027-12-28 · YYYY-MM-DD");

  summary("{date:1}").click();
  await settle();
  await chooseCalendarPart("#pp-date-1-date", "2028-02-29");
  expect(values()).toEqual(["2028-02-29", "2029-02-28"]);

  await click("#pp-date-1-remove");
  expect(document.querySelector(".replace-dialog p")!.textContent).toMatch(/1 (个字段|field)/);
  expect(box.text).toBe("Text{date:1}{date:2}");
  await click(discard);
  expect(box.text).toBe("Text{date:2}");
  expect(calendarPlan([box], () => "2026-12-28T00:00:00").entries.map(entry => entry.issue)).toEqual(["link"]);
  const remaining = document.querySelector<HTMLButtonElement>(".props .date-link")!;
  expect(remaining.dataset.issue).toBe("link");
  expect(document.activeElement).toBe(remaining);
  expect(remaining.querySelector("bdi")!.textContent).toContain(calendarText.zh_cn.link(1));
  expect(document.querySelector(".props .variable-warning")!.textContent).toContain(calendarText.zh_cn.link(1));

  await click(undo);
  const restored = canvas.getObjects().find(object => object instanceof TextboxExt && object.text.includes("{date:1}")) as TextboxExt;
  expect(restored.text).toBe("Text{date:1}{date:2}");
  expect(calendarPlan(canvas.getObjects(), () => "2026-12-28T00:00:00").entries.map(entry => entry.value))
    .toEqual(["2028-02-29", "2029-02-28"]);
});

it.each(["zh_cn", "en"] as const)("keeps date summaries and broken-link warnings visible while text dynamic content is expanded (%s)", async locale => {
  if (locale === "en") {
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
  }
  const labels = calendarText[locale];
  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  const details = () => document.querySelector<HTMLDetailsElement>(".props details.variables")!;
  const toggleDetails = async () => {
    details().querySelector<HTMLElement>(":scope > summary")!.click();
    await settle();
  };
  const appendDate = async () => {
    if (!details().open) await toggleDetails();
    await click("#pp-date-time");
    const menu = document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement;
    expect(menu.hidden).toBe(false);
    menu.querySelector<HTMLButtonElement>('[data-date-option="date"]')!.click();
    await settle();
  };
  const setField = async (selector: string, value: string) => {
    const input = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const summary = (token: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".props .date-link")]
      .find(button => button.dataset.dateToken === token)!;
  const detail = (token: string) =>
    [...document.querySelectorAll<HTMLElement>(".props fieldset.calendar")]
      .find(fieldset => fieldset.dataset.calendar === token);
  const list = () => document.querySelector<HTMLElement>(".props .dynamic-list")!;
  const warning = () => document.querySelector<HTMLElement>(".props .variable-warning");
  const prefix = locale === "en" ? "EXP " : "批 ";

  await appendDate();
  summary("{date:1}").click();
  await settle();
  expect(document.activeElement).toBe(document.querySelector("#pp-date-1-mode"));
  expect(document.querySelector<HTMLInputElement>("#pp-date-1-mode")!.checked).toBe(false);
  await chooseCalendarPart("#pp-date-1-date", "2026-12-29");
  await chooseCalendarPart("#pp-date-1-time", "00:00:00");
  const appendLinked = [...document.querySelectorAll<HTMLButtonElement>(".props fieldset.calendar button")]
    .find(button => button.textContent!.trim() === labels.appendLinked)!;
  appendLinked.click();
  await settle();
  expect(document.activeElement).toBe(document.querySelector("#pp-date-2-base"));
  await setField("#pp-date-2-unit", "year");
  const extra = detail("{date:2}")!.querySelector<HTMLDetailsElement>(".calendar-extra")!;
  expect(extra.open).toBe(false);
  extra.querySelector("summary")!.click();
  await settle();
  expect(extra.open).toBe(true);
  await setField("#pp-date-2-preset", "custom");
  await setField("#pp-date-2-prefix", prefix);
  expect(summary("{date:2}").textContent).toContain(prefix);
  expect(summary("{date:2}").textContent).toContain("+1");

  expect(details().open).toBe(false);
  await toggleDetails();
  expect(details().open).toBe(true);
  expect(list().classList.contains("with-dates")).toBe(true);

  summary("{date:1}").click();
  await settle();
  expect(detail("{date:1}")).toBeTruthy();
  expect(document.activeElement).toBe(detail("{date:1}")!.querySelector("select, input"));
  await click("#pp-date-1-remove");
  expect(document.querySelector(".replace-dialog p")!.textContent).toMatch(/1 (个字段|field)/);
  expect(box.text).toBe("Text{date:1}{date:2}");
  await click(discard);
  expect(box.text).toBe("Text{date:2}");
  expect(details().open).toBe(true);
  expect(summary("{date:2}").dataset.issue).toBe("link");
  expect(document.activeElement).toBe(summary("{date:2}"));
  expect(summary("{date:2}").querySelector("bdi")!.textContent).toContain(labels.link(1));
  expect(summary("{date:2}").textContent).toContain(prefix);
  expect(summary("{date:2}").textContent).toContain("+1");
  expect(summary("{date:2}").textContent).toContain(labels.missing);
  expect(warning()!.textContent).toContain(labels.link(1));
  expect(warning()!.classList.contains("date-issues")).toBe(true);
  expect(warning()!.classList.contains("missing")).toBe(false);

  const serialized = CanvasUtils.serializeCanvas(canvas);
  const dirty = hasUnsavedChanges();
  const history = [button(undo).disabled, button(redo).disabled];
  await click("#pp-date-time");
  const trigger = document.querySelector<HTMLButtonElement>("#pp-date-time")!;
  const menu = trigger.nextElementSibling as HTMLElement;
  expect(menu.hidden).toBe(false);
  menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  expect(menu.hidden).toBe(true);
  expect(details().open).toBe(true);
  expect(summary("{date:2}").dataset.issue).toBe("link");
  expect(warning()!.textContent).toContain(labels.link(1));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
  expect(hasUnsavedChanges()).toBe(dirty);
  expect([button(undo).disabled, button(redo).disabled]).toEqual(history);

  await toggleDetails();
  expect(details().open).toBe(false);
  expect(summary("{date:2}").dataset.issue).toBe("link");
  expect(warning()!.textContent).toContain(labels.link(1));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
  await toggleDetails();
  expect(details().open).toBe(true);
  expect(summary("{date:2}").dataset.issue).toBe("link");
  expect(warning()!.textContent).toContain(labels.link(1));
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);

  summary("{date:2}").click();
  await settle();
  const broken = detail("{date:2}")!;
  expect(broken).toBeTruthy();
  const baseSelect = broken.querySelector<HTMLSelectElement>('select[id$="-base"]')!;
  expect(document.activeElement).toBe(baseSelect);
  expect([...baseSelect.options].some(option => option.disabled && option.textContent === labels.missing)).toBe(true);
  expect(broken.querySelector('[role="switch"]')).toBeNull();
  await click("#pp-date-1-unlink");
  expect(readCalendarFields(box.labelDeskDates)["{date:2}"]).toMatchObject({
    mode: "fixed", date: "", time: "", baseId: "", offset: "0",
  });
  await chooseCalendarPart("#pp-date-1-date", "2027-12-29");
  await chooseCalendarPart("#pp-date-1-time", "00:00:00");
  expect(summary("{date:2}").dataset.issue).toBeUndefined();
  expect(warning()).toBeNull();
  expect(details().open).toBe(true);
  expect(list().classList.contains("with-dates")).toBe(true);
});

it("keeps expanded text variable entries hidden when only shared serial or CSV fields are present", async () => {
  await click('[data-tool="text"]');
  const details = () => document.querySelector<HTMLDetailsElement>(".props details.variables")!;
  const list = () => document.querySelector<HTMLElement>(".props .dynamic-list")!;
  const warning = () => document.querySelector<HTMLElement>(".props .variable-warning")!;
  const openDetails = async () => {
    if (!details().open) {
      details().querySelector<HTMLElement>(":scope > summary")!.click();
      await settle();
    }
    expect(details().open).toBe(true);
  };

  await openDetails();
  const serialButton = [...document.querySelectorAll<HTMLButtonElement>(".props .insert-actions button")]
    .find(button => button.textContent!.trim() === textFieldLabels.zh_cn.sharedSerial)!;
  serialButton.click();
  await settle();
  expect(list().querySelector(".date-link")).toBeNull();
  expect(list().classList.contains("with-dates")).toBe(false);
  const step = document.querySelector<HTMLInputElement>("#pp-sequence-step")!;
  step.value = "0";
  step.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(warning().classList.contains("missing")).toBe(false);
  expect(warning().classList.contains("date-issues")).toBe(false);

  const csvBox = new TextboxExt("Q", { width: 150, left: 60, top: 40 });
  canvas.add(csvBox);
  canvas.setActiveObject(csvBox);
  appendColumnField(csvBox, "SKU");
  canvas.fire("object:modified", { target: csvBox });
  await settle();
  await openDetails();
  expect(list().querySelector(".date-link")).toBeNull();
  expect(list().classList.contains("with-dates")).toBe(false);
  expect(warning().classList.contains("missing")).toBe(true);
  expect(warning().classList.contains("date-issues")).toBe(false);
});

it("returns keyboard focus to a visible date control after removing the last date", async () => {
  const appendDate = async () => {
    const details = document.querySelector<HTMLDetailsElement>(".props details.variables");
    if (details && !details.open) {
      details.querySelector<HTMLElement>(":scope > summary")!.click();
      await settle();
    }
    await click("#pp-date-time");
    const menu = document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement;
    menu.querySelector<HTMLButtonElement>('[data-date-option="date"]')!.click();
    await settle();
  };
  const summary = () => document.querySelector<HTMLButtonElement>(".props .date-link");

  const removeOpened = async () => {
    document.querySelector<HTMLButtonElement>(".props fieldset.calendar button[id$='-remove']")!.click();
    await settle();
  };

  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  await appendDate();
  expect(summary()!.dataset.dateToken).toBeDefined();
  expect(box.text).toContain(summary()!.dataset.dateToken!);
  summary()!.click();
  await settle();
  await removeOpened();
  expect(box.text).not.toContain("{date:");
  expect(summary()).toBeNull();
  const details = document.querySelector<HTMLDetailsElement>(".props details.variables")!;
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(details.querySelector(":scope > summary"));

  await appendDate();
  expect(summary()!.dataset.dateToken).toBeDefined();
  expect(box.text).toContain(summary()!.dataset.dateToken!);
  summary()!.click();
  await settle();
  details.querySelector<HTMLElement>(":scope > summary")!.click();
  await settle();
  expect(details.open).toBe(true);
  await removeOpened();
  expect(summary()).toBeNull();
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(document.querySelector("#pp-date-time"));

  for (const tool of ["barcode", "qrcode"] as const) {
    await click(`[data-tool="${tool}"]`);
    await appendDate();
    const codeSummary = summary()!;
    expect(document.activeElement).toBe(codeSummary);
    codeSummary.click();
    await settle();
    await removeOpened();
    expect(summary()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("#pp-date-time"));
  }
});

it("reuses date summaries for barcode and QR without changing encoding settings or removing shared serial", async () => {
  await click('[data-tool="barcode"]');
  const barcode = canvas.getActiveObject() as Barcode;
  const barcodeBefore = { text: barcode.text, encoding: barcode.encoding };
  const dataButton = document.querySelector<HTMLButtonElement>(".insert-actions #pp-data-field")!;
  expect(dataButton.textContent).toBe(textFieldLabels.zh_cn.insertField);
  expect(dataButton.disabled).toBe(false);
  expect(document.querySelector("#pp-calendar-add")).toBeNull();
  const shared = [...document.querySelectorAll<HTMLButtonElement>(".props button")]
    .find(button => button.textContent!.trim() === textFieldLabels.zh_cn.sharedSerial);
  expect(shared).toBeTruthy();
  expect([...document.querySelectorAll<HTMLButtonElement>(".props button")]
    .some(button => /可设置日期|插入日期和时间变量/.test(button.textContent!))).toBe(false);
  await click("#pp-date-time");
  const trigger = document.querySelector<HTMLButtonElement>("#pp-date-time")!;
  const menu = trigger.nextElementSibling as HTMLElement;
  expect([...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map(item => item.textContent!.trim()))
    .toEqual(Object.values(calendarText.zh_cn.menuItems));
  expect(menu.querySelectorAll("svg")).toHaveLength(0);
  menu.querySelector<HTMLButtonElement>('[data-date-option="date"]')!.click();
  await settle();
  expect(canvas.getObjects().filter(object => object === barcode)).toHaveLength(1);
  expect(barcode.text).toBe(barcodeBefore.text + "{date:1}");
  expect(barcode.encoding).toBe(barcodeBefore.encoding);
  const barcodeSummary = document.querySelector<HTMLButtonElement>('.props .date-link[data-date-token="{date:1}"]')!;
  expect(barcodeSummary).toBeTruthy();
  expect(document.querySelector(".props fieldset.calendar")).toBeNull();
  expect(document.activeElement).toBe(barcodeSummary);

  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  qr.set("text", "123");
  canvas.fire("object:modified", { target: qr });
  await settle();
  const modeSelect = document.querySelector<HTMLSelectElement>("#pp-qr-mode")!;
  modeSelect.value = "Numeric";
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.mode).toBe("Numeric");
  expect(document.querySelector(".props .sec .font-warning[role='status']")).toBeNull();
  const qrBefore = { text: qr.text, mode: qr.mode, ecl: qr.ecl, qrVersion: qr.qrVersion };
  await click("#pp-date-time");
  const qrMenu = document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement;
  qrMenu.querySelector<HTMLButtonElement>('[data-date-option="date"]')!.click();
  await settle();
  expect(canvas.getObjects().filter(object => object === qr)).toHaveLength(1);
  expect(qr.text).toBe(qrBefore.text + "{date:1}");
  expect({ mode: qr.mode, ecl: qr.ecl, qrVersion: qr.qrVersion })
    .toEqual({ mode: qrBefore.mode, ecl: qrBefore.ecl, qrVersion: qrBefore.qrVersion });
  expect(readCalendarFields(qr.labelDeskDates)["{date:1}"].format).toBe("YYYYMMDD");
  expect(document.querySelector(".props .sec .font-warning[role='status']")).toBeNull();
  expect(document.querySelector('.props .date-link[data-date-token="{date:1}"]')).toBeTruthy();
  expect(document.activeElement).toBe(document.querySelector('.props .date-link[data-date-token="{date:1}"]'));
  document.querySelector<HTMLButtonElement>('.props .date-link[data-date-token="{date:1}"]')!.click();
  await settle();
  expect(document.querySelector<HTMLElement>(".props fieldset.calendar")!.dataset.calendar).toBe("{date:1}");
  expect(qr.mode).toBe("Numeric");
  expect(qr.text).toBe(qrBefore.text + "{date:1}");
  const setFormat = (format: string) => {
    const choice = document.querySelector<HTMLSelectElement>(".calendar select[id$=format]")!;
    choice.value = format;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
    return settle();
  };
  await setFormat("YYYY-MM-DD");
  expect(document.querySelector(".props .sec .font-warning[role='status']")!.textContent)
    .toBe(qrText.zh_cn.numeric);
  for (const [option, format] of [["time", "HHmmss"], ["datetime", "YYYYMMDDHHmmss"]]) {
    await click("#pp-date-time");
    await click('.props [data-date-option="' + option + '"]');
    const fields = Object.values(readCalendarFields(qr.labelDeskDates));
    expect(fields.at(-1)!.format).toBe(format);
    expect(fields[0].format).toBe("YYYY-MM-DD");
  }
  modeSelect.value = "Byte";
  modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(Object.values(readCalendarFields(qr.labelDeskDates)).map(field => field.format))
    .toEqual(["YYYY-MM-DD", "HHmmss", "YYYYMMDDHHmmss"]);
});

it("positions the properties date-time menu inside the viewport without dirtying and returns focus on dismissal", async () => {
  await click('[data-tool="text"]');
  const serialized = CanvasUtils.serializeCanvas(canvas);
  const dirty = hasUnsavedChanges();
  const history = [button(undo).disabled, button(redo).disabled];
  document.querySelector<HTMLElement>(".props details.variables > summary")!.click();
  await settle();
  const trigger = document.querySelector<HTMLButtonElement>("#pp-date-time")!;
  const menu = trigger.nextElementSibling as HTMLElement;
  const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
  const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  try {
    Object.defineProperty(menu, "offsetWidth", { configurable: true, value: 140 });
    Object.defineProperty(menu, "offsetHeight", { configurable: true, value: 130 });
    Object.defineProperty(menu, "clientHeight", { configurable: true, value: 130 });
    Object.defineProperty(menu, "scrollHeight", { configurable: true, value: 130 });
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
      x: 1300, y: 860, left: 1300, top: 860, width: 80, height: 32, right: 1380, bottom: 892,
      toJSON: () => ({}),
    } as DOMRect);
    const now = vi.spyOn(Date, "now");
    trigger.click();
    await settle();
    expect(menu.hidden).toBe(false);
    expect(now).not.toHaveBeenCalled();
    expect(parseFloat(menu.style.left)).toBe(1440 - 140 - 6);
    expect(parseFloat(menu.style.top)).toBe(860 - 130 - 4);
    expect(parseFloat(menu.style.top) + 130).toBeLessThanOrEqual(900 - 6);
    expect(menu.style.maxHeight).toBe("130px");
    expect(document.activeElement).toBe(menu.querySelector('[data-date-option="date"]'));

    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items.at(-1));
    items[2].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
    expect(hasUnsavedChanges()).toBe(dirty);
    expect([button(undo).disabled, button(redo).disabled]).toEqual(history);

    trigger.click();
    await settle();
    expect(menu.hidden).toBe(false);
    (document.activeElement as HTMLElement | null)?.blur?.();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serialized);
    expect(hasUnsavedChanges()).toBe(dirty);
    expect([button(undo).disabled, button(redo).disabled]).toEqual(history);
  } finally {
    if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
    else Reflect.deleteProperty(window, "innerWidth");
    if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
    else Reflect.deleteProperty(window, "innerHeight");
  }
});

it("disables date insertion on locked objects and does not write after a selection change", async () => {
  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  const other = canvas.getObjects().find(object => object.type === "rect")!;
  const boxText = box.text;
  const otherSerialized = JSON.stringify(other.toObject());
  document.querySelector<HTMLElement>(".props details.variables > summary")!.click();
  await settle();
  await click("#pp-date-time");
  const firstMenu = document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement;
  firstMenu.querySelector<HTMLButtonElement>('[data-date-option="date"]')!.click();
  await settle();
  const withDate = CanvasUtils.serializeCanvas(canvas);
  document.querySelector<HTMLButtonElement>(".props .date-link")!.click();
  await settle();
  expect(document.querySelector(".props fieldset.calendar")).toBeTruthy();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(withDate);
  canvas.setActiveObject(other);
  await settle();
  expect(document.querySelector("#pp-date-time")).toBeNull();
  expect(document.querySelector(".props fieldset.calendar")).toBeNull();
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(withDate);
  expect(JSON.stringify(other.toObject())).toBe(otherSerialized);

  canvas.setActiveObject(box);
  await settle();
  expect(document.querySelector(".props fieldset.calendar")).toBeNull();
  expect(document.querySelector<HTMLButtonElement>(".props .date-link")!.getAttribute("aria-expanded")).toBe("false");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(withDate);
  await click("#pp-date-time");
  expect((document.querySelector<HTMLButtonElement>("#pp-date-time")!.nextElementSibling as HTMLElement).hidden).toBe(false);
  canvas.setActiveObject(other);
  await settle();
  expect(document.querySelector("#pp-date-time")).toBeNull();
  expect(box.text).toBe(boxText + "{date:1}");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(withDate);

  canvas.discardActiveObject();
  await settle();
  setObjectLocked(box, true);
  canvas.setActiveObject(box);
  await settle();
  const lockedTrigger = document.querySelector<HTMLButtonElement>("#pp-date-time");
  expect(lockedTrigger).toBeTruthy();
  expect(lockedTrigger!.disabled).toBe(true);
  lockedTrigger!.click();
  await settle();
  expect((lockedTrigger!.nextElementSibling as HTMLElement).hidden).toBe(true);
  expect(box.text).toBe(boxText + "{date:1}");
});

describe("canvas press with an unfinished property edit", () => {
  const press = (button = 0) => canvas.upperCanvasEl.dispatchEvent(new PointerEvent("pointerdown", {
    bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button, clientX: 10, clientY: 10,
  }));

  it.each([
    ["barcode", "#pp-bt", "917003"], ["qrcode", "#pp-qt", "REG-112"],
  ])("commits the %s to its original owner before deselection and makes one undo step", async (tool, selector, value) => {
    await click(`[data-tool="${tool}"]`);
    const code = canvas.getActiveObject() as Barcode | QRCode;
    const before = CanvasUtils.serializeCanvas(canvas);
    const field = document.querySelector<HTMLTextAreaElement>(selector)!;
    field.focus();
    field.select();
    field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "insertText" }));
    field.value = value;
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    expect(code.text).not.toBe(value);
    expect(press()).toBe(true);
    expect(code.text).toBe(value);
    canvas.discardActiveObject();
    await settle();
    const after = CanvasUtils.serializeCanvas(canvas);
    expect(after).not.toEqual(before);
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await click(redo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(after);
  });

  it.each([0, 2])("finishes geometry before switching objects on button %i", async (button) => {
    const owner = canvas.getActiveObject()!;
    const other = canvas.getObjects().find(o => o !== owner)!;
    const originalTop = other.top;
    const field = document.querySelector<HTMLInputElement>("#pp-y")!;
    field.focus();
    field.value = "18.5";
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    // happy-dom does not dispatch the browser's number change on focus loss.
    field.addEventListener("blur", () => field.dispatchEvent(new Event("change", { bubbles: true })), { once: true });
    expect(press(button)).toBe(true);
    canvas.setActiveObject(other);
    await settle();
    expect(owner.top).toBe(18.5 * 8);
    expect(other.top).toBe(originalTop);
    expect(canvas.getActiveObject()).toBe(other);
  });

  it.each(["mousedown", "touchstart"])("commits before Fabric receives a standalone %s", async (type) => {
    await click('[data-tool="barcode"]');
    const code = canvas.getActiveObject() as Barcode;
    const input = document.querySelector<HTMLTextAreaElement>("#pp-bt")!;
    input.focus();
    input.value = "CABLE-42";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    const surface = canvas.upperCanvasEl;
    if (type === "mousedown") {
      surface.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, buttons: 1 }));
      surface.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    } else {
      const point = contact(12, surface);
      dispatchTouch("touchstart", surface, [point], [point]);
      dispatchTouch("touchend", surface, [], [point]);
    }
    await settle();
    expect(code.text).toBe("CABLE-42");
    expect(document.activeElement).not.toBe(input);
  });

  it("leaves the preset name to normal browser focus handling", async () => {
    canvas.discardActiveObject();
    await settle();
    const name = document.querySelector<HTMLInputElement>("#pp-preset-name")!;
    name.focus();
    name.value = "Rack preset";
    name.dispatchEvent(new InputEvent("input", { bubbles: true }));
    // Capture must leave this to the browser's normal focus handling.
    expect(press()).toBe(true);
    expect(document.activeElement).toBe(name);
    expect(name.value).toBe("Rack preset");
  });

  it("does not send the initiating press through a linked-date confirmation", async () => {
    await click('[data-tool="qrcode"]');
    const code = canvas.getActiveObject() as QRCode;
    await click("#pp-date-time");
    await click('.props [data-date-option="date"]');
    await click("#pp-date-summary-1");
    const expiry = [...document.querySelectorAll<HTMLButtonElement>("#pp-date-1 button")]
      .find(el => el.textContent!.trim() === calendarText.zh_cn.appendLinked)!;
    expiry.click();
    await settle();
    const before = CanvasUtils.serializeCanvas(canvas);
    const input = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
    input.focus();
    const start = input.value.indexOf("{date:1}");
    expect(start).toBeGreaterThanOrEqual(0);
    input.setSelectionRange(start, start + 8);
    input.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "deleteContentBackward" }));
    input.setRangeText("", start, start + 8, "start");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
    await settle();
    const passed = press();
    await settle();
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
    expect(passed).toBe(false);
    await click(".replace-secondary");
    expect(canvas.getActiveObject()).toBe(code);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });
});

it.each([
  ["barcode", "#pp-bt"], ["qrcode", "#pp-qt"],
])("commits a same-text serial replacement in the %s textarea as a single undoable literal", async (tool, selector) => {
  await click(`[data-tool="${tool}"]`);
  const field = document.querySelector<HTMLTextAreaElement>(selector)!;
  const input = (type: string, text: string, before: [number, number], after: [number, number]) => {
    field.setSelectionRange(...before);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = text;
    field.setSelectionRange(...after);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  input("deleteContentBackward", "", [0, field.value.length], [0, 0]);
  field.blur();
  await settle();
  await pressEditorButton(textFieldLabels.zh_cn.sharedSerial);
  const sequence = () => printSequence(CanvasUtils.serializeCanvas(canvas));
  expect(field.value).toBe("{serial}");
  expect(sequence()).toBeDefined();

  field.focus();
  input("insertText", field.value, [0, 8], [8, 8]);
  field.blur();
  await settle();
  expect(sequence()).toBeUndefined();
  expect(canvas.getActiveObject()!.labelDeskCsvBindings).toBe("!{serial}");
  expect(document.querySelector(".csv-parts mark")).toBeNull();

  field.focus();
  input("historyUndo", field.value, [8, 8], [0, 8]);
  field.blur();
  await settle();
  expect(sequence()).toBeDefined();
  field.focus();
  input("historyRedo", field.value, [0, 8], [8, 8]);
  field.blur();
  await settle();
  expect(sequence()).toBeUndefined();
  field.focus();
  field.blur();
  await settle();
  await click(undo);
  expect(sequence()).toBeDefined();
  await click(redo);
  expect(sequence()).toBeUndefined();
});

it("keeps both selected replacements when equal QR tokens change in one focus session", async () => {
  await click('[data-tool="qrcode"]');
  await pressEditorButton(textFieldLabels.zh_cn.sharedSerial);
  await pressEditorButton(textFieldLabels.zh_cn.sharedSerial);
  await pressEditorButton(textFieldLabels.zh_cn.sharedSerial);
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  field.focus();
  for (const end of [field.value.length, field.value.length - 16]) {
    field.setSelectionRange(end - 8, end);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true }));
    field.setSelectionRange(end, end);
    field.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
  }
  field.blur();
  await settle();
  const qr = canvas.getActiveObject() as QRCode;
  expect(printContent(qr, qr.text, { serial: "wrong" }, undefined, 1)).toBe("https://example.com{serial}0002{serial}");
  expect(document.querySelectorAll(".csv-parts mark")).toHaveLength(1);
  await click(undo);
  expect(document.querySelectorAll(".csv-parts mark")).toHaveLength(3);
});

it("restores a confirmed QR date through native Undo and Redo in the property textarea", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  qr.set("text", "Q{dt+1d|YYYY-MM-DD}");
  qr.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  expect(field.value).toBe("Q{dt+1d|YYYY-MM-DD}");
  const input = (type: string, value: string, start: number, end: number) => {
    field.setSelectionRange(start, end);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(end, end);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  input("insertText", "Q{dt+2d|YYYY-MM-DD}", 5, 6);
  input("historyUndo", "Q{dt+1d|YYYY-MM-DD}", 6, 6);
  input("historyRedo", "Q{dt+2d|YYYY-MM-DD}", 5, 6);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");

  // The native transaction survives the blur commit, so the same object and
  // field can still undo it after refocus.
  field.blur();
  canvas.setActiveObject(qr);
  await settle();
  field.focus();
  input("historyUndo", "Q{dt+1d|YYYY-MM-DD}", 6, 6);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.text).toBe("Q{dt+1d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");

  field.blur();
  field.focus();
  input("historyRedo", "Q{dt+2d|YYYY-MM-DD}", 5, 6);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
});

it("keeps a CRLF QR's stored text when blur withdraws a native undone digit edit", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
  qr.set("text", original);
  qr.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  // A browser's textarea reports LF while the stored label keeps its Windows
  // newline. happy-dom keeps CRLF in the DOM value, so model the reported copy.
  const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
  field.value = shownBefore;
  expect(field.value).toBe(shownBefore);
  const input = (type: string, value: string, after: readonly [number, number], before = after) => {
    field.setSelectionRange(before[0], before[1]);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(after[0], after[1]);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  input("insertText", "Q{dt+2d|YYYY-MM-DD}\nA", [6, 6], [5, 6]);
  input("historyUndo", "Q{dt+1d|YYYY-MM-DD}\nA", [5, 6], [6, 6]);
  // The field is back at its focus value, so no change event fires. The blur
  // commit must keep the stored CRLF and binding instead of the LF copy.
  field.blur();
  await settle();
  expect(qr.text).toBe(original);
  expect(qr.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
});

it("keeps a committed CRLF QR's source when the next focus undoes the digit edit", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
  const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
  const shownAfter = "Q{dt+2d|YYYY-MM-DD}\nA";
  qr.set("text", original);
  qr.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  field.value = shownBefore;
  const input = (type: string, value: string, after: readonly [number, number], before = after) => {
    field.setSelectionRange(before[0], before[1]);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(after[0], after[1]);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  input("insertText", shownAfter, [6, 6], [5, 6]);
  field.blur();
  await settle();
  expect(qr.text).toBe(shownAfter);
  expect(qr.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");

  // The browser keeps the native transaction across the blur. Undoing it after
  // refocus must return the label to the stored CRLF source, not the field's
  // LF copy that the commit would otherwise write back.
  canvas.setActiveObject(qr);
  await settle();
  field.focus();
  input("historyUndo", shownBefore, [5, 6], [6, 6]);
  field.blur();
  await settle();
  expect(qr.text).toBe(original);
  expect(qr.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
  const saved = CanvasUtils.serializeCanvas(canvas).objects.find(object => object.type === "QRCode") as
    (FabricObject & { text: string; labelDeskCsvBindings?: unknown }) | undefined;
  expect(saved?.text).toBe(original);
  expect(saved?.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
});

it("keeps a CRLF QR's source when blur commits a same-text literal retype", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
  const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
  qr.set("text", original);
  qr.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  field.value = shownBefore;
  const input = (type: string, value: string, after: readonly [number, number], before = after) => {
    field.setSelectionRange(before[0], before[1]);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(after[0], after[1]);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  // Retype the whole token with the same characters. The value never really
  // changes, so only the decision becomes literal; the stored CRLF must stay.
  const retyped = "{dt+1d|YYYY-MM-DD}";
  for (let i = 0; i < retyped.length; i++) {
    input("insertText", "Q" + retyped.slice(0, i + 1) + "\nA", [i + 2, i + 2], i === 0 ? [1, 19] : [i + 1, i + 1]);
  }
  field.blur();
  await settle();
  expect(qr.text).toBe(original);
  expect(qr.labelDeskCsvBindings).toBeUndefined();
  const saved = CanvasUtils.serializeCanvas(canvas).objects.find(object => object.type === "QRCode") as
    (FabricObject & { text: string; labelDeskCsvBindings?: unknown }) | undefined;
  expect(saved?.text).toBe(original);
});

it("keeps a grouped property retype's date decision through one native Undo", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  qr.set("text", "Q{dt+1d|YYYY-MM-DD}");
  qr.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  const input = (type: string, value: string, after: readonly [number, number], before = after) => {
    field.setSelectionRange(before[0], before[1]);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(after[0], after[1]);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  input("insertText", "Q{dt+2d|YYYY-MM-DD}", [6, 6], [5, 6]);
  // Replace the whole token one key at a time. The browser groups the typing,
  // and the value passes back through the same text before the final X.
  const retyped = "{dt+2d|YYYY-MM-DD}X";
  for (let i = 0; i < retyped.length; i++) {
    input("insertText", "Q" + retyped.slice(0, i + 1), [i + 2, i + 2], i === 0 ? [1, 19] : [i + 1, i + 1]);
  }
  input("historyUndo", "Q{dt+2d|YYYY-MM-DD}", [1, 19], [20, 20]);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");

  // Redo still restores the literal text that the user actually typed.
  field.blur();
  canvas.setActiveObject(qr);
  await settle();
  field.focus();
  input("historyRedo", "Q{dt+2d|YYYY-MM-DD}X", [20, 20], [1, 19]);
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}X");
  expect(qr.labelDeskCsvBindings).toBeUndefined();
});

it("keeps a grouped property retype's date when the retyped text is unchanged", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  qr.set("text", "Q{dt+1d|YYYY-MM-DD}");
  qr.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  const input = (type: string, value: string, after: readonly [number, number], before = after) => {
    field.setSelectionRange(before[0], before[1]);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(after[0], after[1]);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  input("insertText", "Q{dt+2d|YYYY-MM-DD}", [6, 6], [5, 6]);
  // Retype the whole token without the trailing key. The final input and the
  // digit edit share the same characters, so only the restored selection tells
  // the browser transaction's start from its equal-looking end.
  const retyped = "{dt+2d|YYYY-MM-DD}";
  for (let i = 0; i < retyped.length; i++) {
    input("insertText", "Q" + retyped.slice(0, i + 1), [i + 2, i + 2], i === 0 ? [1, 19] : [i + 1, i + 1]);
  }
  input("historyUndo", "Q{dt+2d|YYYY-MM-DD}", [1, 19], [19, 19]);
  // Undo leaves the retyped text but not the focus value, so change still fires.
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");

  // Redo after refocus restores the literal retype, which is the focus value
  // again, so no change event reaches the field. The blur commit must still
  // restore the literal decision exactly once.
  field.blur();
  canvas.setActiveObject(qr);
  await settle();
  field.focus();
  input("historyRedo", "Q{dt+2d|YYYY-MM-DD}", [19, 19], [1, 19]);
  field.blur();
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBeUndefined();
  await click(undo);
  const restored = canvas.getObjects().find(object => object instanceof QRCode) as QRCode;
  expect(restored.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
});

it("commits a same-text property retype on blur and skips an untouched field", async () => {
  await click('[data-tool="qrcode"]');
  const qr = canvas.getActiveObject() as QRCode;
  qr.set("text", "Q{dt+2d|YYYY-MM-DD}");
  qr.labelDeskCsvBindings = "%{dt+2d|YYYY-MM-DD}";
  canvas.fire("object:modified", { target: qr });
  await settle();
  canvas.setActiveObject(qr);
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
  const input = (type: string, value: string, after: readonly [number, number], before = after) => {
    field.setSelectionRange(before[0], before[1]);
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: type, bubbles: true, cancelable: true }));
    field.value = value;
    field.setSelectionRange(after[0], after[1]);
    field.dispatchEvent(new InputEvent("input", { inputType: type, bubbles: true }));
  };
  field.focus();
  // Replace the confirmed token with the same characters. The field still
  // shows its focus value at the end, so the browser fires no change event,
  // yet the retype really dropped the date decision.
  const retyped = "{dt+2d|YYYY-MM-DD}";
  for (let i = 0; i < retyped.length; i++) {
    input("insertText", "Q" + retyped.slice(0, i + 1), [i + 2, i + 2], i === 0 ? [1, 19] : [i + 1, i + 1]);
  }
  field.blur();
  await settle();
  expect(qr.text).toBe("Q{dt+2d|YYYY-MM-DD}");
  expect(qr.labelDeskCsvBindings).toBeUndefined();

  // Opening and leaving the field without input must not add an identical
  // document history entry: one Undo still restores the confirmed date.
  field.focus();
  field.blur();
  await settle();
  await click(undo);
  const restored = canvas.getObjects().find(object => object instanceof QRCode) as QRCode;
  expect(restored.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
});

it("keeps a blank label clean and treats an explicitly entered former example as real data even when paused", async () => {
  const original = "var1,var2\n123,456\n777,888";
  const done = () => click(".dlg-foot .done");
  const toggle = ".toolbar .enable input";
  await click(newLabel);
  await click(discard);
  expect(hasUnsavedChanges()).toBe(false);
  await pressEditorButton("Data");
  expect(document.querySelector(".dialog .empty")?.textContent).toContain(activeDataDialog().empty);
  expect(document.querySelector(".dialog .fields, .dialog .errors, .dialog table")).toBeNull();
  document.querySelector<HTMLElement>(".dialog summary")!.click();
  await click(".manual");
  const input = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  expect(input.value).toBe("");
  await done();
  expect(hasUnsavedChanges()).toBe(false);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);

  await pressEditorButton("Data");
  await click(".manual");
  const text = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  text.value = original;
  text.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  expect(document.querySelector<HTMLInputElement>(toggle)!.checked).toBe(true);
  await click(toggle);
  await done();
  expect(hasUnsavedChanges()).toBe(true);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await pressEditorButton(activeTopbar().dataCount(2));
  expect(document.querySelector<HTMLInputElement>(toggle)!.checked).toBe(false);
  expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
  await click(toggle);
  await done();
  await saveAndViewLibrary("Real data", true);
  const [saved] = LocalStoragePersistence.loadLabels();
  expect(saved.csv?.data).toBe(original);
  await click(".thumb");
  expect(hasUnsavedChanges()).toBe(false);
  const history = [button(undo).disabled, button(redo).disabled];
  await pressEditorButton(activeTopbar().dataCount(2));
  await click(".source-view");
  expect(document.querySelector<HTMLTextAreaElement>("#csv-editor")!.value).toBe(original);
  await click(".table-view");
  await done();
  expect([button(undo).disabled, button(redo).disabled]).toEqual(history);
  expect(hasUnsavedChanges()).toBe(false);
  await saveAndViewLibrary("No data");
  expect(hasUnsavedChanges()).toBe(true);
  expect(LocalStoragePersistence.loadLabels().find(row => row.title === "No data")?.csv).toBeUndefined();
  await click(".card:has(.editing-badge) .thumb");
  await click(discard);
  await pressEditorButton("Data");
  expect(document.querySelector(".dialog .empty")).toBeTruthy();
  expect(hasUnsavedChanges()).toBe(false);
});

it("preserves enabled empty batch protection after clearing a quantity-only source and reopening", async () => {
  const setup = ".toolbar .enable input";
  await pressEditorButton("Data");
  await click(".manual");
  const editor = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  for (const value of ["code,$times\n0001,2\n0002,3", ""]) {
    editor.value = value;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.querySelector<HTMLInputElement>(setup)!.checked).toBe(true);
  }
  await click(".dlg-foot .done");
  await click(".save-button");
  const option = ".save-dialog input[type=checkbox]";
  expect(document.querySelector<HTMLInputElement>(option)?.checked).toBe(true);
  await click(option);
  expect(document.querySelector(".save-dialog")?.textContent).toContain(activeTopbar().omitData);
  await click(option);
  setSaveName("Quantity only");
  await click(".save-dialog .submit");
  expect(hasUnsavedChanges()).toBe(false);
  const [archive] = LocalStoragePersistence.loadLabels();
  expect(archive.csv?.data).toBe("");
  await click(newLabel);
  await pressEditorButton("Library");
  await click(".thumb");
  await pressEditorButton("Data");
  expect(document.querySelector<HTMLInputElement>(setup)!.checked).toBe(true);
  expect(document.querySelector(".dialog .empty")).toBeTruthy();
  await click(".dlg-foot .done");
  await click(".btn-print");
  expect(document.querySelector(".validation")?.textContent).toContain(activeDataDialog().issue({ code: "empty" }));
  expect(document.querySelector(".dlg-foot .eta")?.textContent).toContain("0 个标签");
  expect(button(".dlg-foot .primary").disabled).toBe(true);
});

it("keeps literal column punctuation and the bound key through table header repair", async () => {
  const key = "箱{号}|A";
  await pressEditorButton("Data");
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(key + "\n0001");
  await click(".toolbar .import");
  expect(button(".fields button").textContent).toBe(key);
  expect(document.querySelector(".append")).toBeNull();
  await click(".fields button");
  const box = canvas.getActiveObject() as TextboxExt;
  expect(box.textAlign).toBe("left");
  const binding = box.labelDeskCsvBindings;
  expect(binding).toBeTruthy();
  const header = document.querySelector<HTMLTextAreaElement>("thead textarea")!;
  for (const name of ["Other", key]) {
    header.value = name;
    header.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(box.labelDeskCsvBindings).toBe(binding);
    expect(document.querySelector("thead textarea")).toBe(header);
    if (name !== key) {
      expect(document.querySelector(".dlg-foot .errors")?.textContent).toContain(key);
      expect(document.querySelector(".dlg-foot .active")).toBeNull();
    } else expect(document.querySelector(".dlg-foot .errors")).toBeNull();
  }
  await click(".toolbar .enable input");
  expect(document.querySelector(".dlg-foot .errors")?.textContent).toContain(activeDataDialog().enableCsv);
  await click(".dlg-foot .done");
  await pressEditorButton(activeTopbar().dataCount(1));
  expect(document.querySelector<HTMLTextAreaElement>("tbody textarea")!.value).toBe("0001");
  await click(".toolbar .enable input");
  await click(".dlg-foot .done");
  expect(box.labelDeskCsvBindings).toBe(binding);
});

describe("code data fields", () => {
  const openSource = async () => {
    await click("#pp-data-field");
    await click(".manual");
    const input = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
    input.value = "sku,no\n001,2\n34567,8";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.querySelector<HTMLInputElement>('[name="append-field"]')?.checked).toBe(true);
  };

  it.each(["barcode", "qrcode"])("replaces only the new %s example, appends and restores the bound template", async tool => {
    await openEmptyLabel(600, 240);
    await click(`[data-tool="${tool}"]`);
    const active = () => canvas.getActiveObject() as Barcode | QRCode;
    const original = active();
    const { text, left, top } = original;
    if (original instanceof QRCode) {
      const mode = document.querySelector<HTMLSelectElement>("#pp-qr-mode")!;
      mode.value = "Numeric";
      mode.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    }
    await openSource();
    expect(document.querySelector(".append")?.textContent).toContain(tool === "barcode"
      ? textFieldLabels.zh_cn.appendBarcode : textFieldLabels.zh_cn.appendQr);
    await pressEditorButton("sku");
    await pressEditorButton("no");
    await pressEditorButton(activeDataDialog().done);
    expect(active()).toBe(original);
    const verify = (code: Barcode | QRCode) => {
      expect(code.text).toBe("{sku}{no}");
      expect(printContent(code, code.text, { sku: "34567", no: "8" })).toBe("345678");
      expect([code.left, code.top]).toEqual([left, top]);
      if (code instanceof Barcode) {
        expect(code.width).toBe(new Barcode({ text: "0012", encoding: "CODE128B", scaleFactor: 2 }).width);
      } else {
        expect(canvas.editorQrDates.get(code)).toBe("0012");
        expect(code.mode).toBe("Numeric");
      }
    };
    verify(original);
    expect(document.querySelector(".csv-field bdi")?.textContent).toContain("001");
    await click(undo);
    expect(active().text).toBe("{sku}");
    await click(undo);
    expect(active().text).toBe(text);
    await click(redo);
    await click(redo);
    verify(active());
    await saveAndViewLibrary("Code example", true);
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    verify(canvas.item(0) as Barcode | QRCode);
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("allows replacing the new example again after undo, but never on a copied code", async () => {
    await click('[data-tool="barcode"]');
    const initial = (canvas.getActiveObject() as Barcode).text;
    await openSource();
    await pressEditorButton("sku");
    await pressEditorButton(activeDataDialog().done);
    await click(undo);
    expect((canvas.getActiveObject() as Barcode).text).toBe(initial);
    await click("#pp-data-field");
    await pressEditorButton("no");
    await pressEditorButton(activeDataDialog().done);
    expect((canvas.getActiveObject() as Barcode).text).toBe("{no}");
    await click(undo);
    key("c");
    await settle();
    key("v");
    await settle();
    expect(canvas.getObjects().filter(item => item instanceof Barcode)).toHaveLength(2);
    await click("#pp-data-field");
    await pressEditorButton("sku");
    await pressEditorButton(activeDataDialog().done);
    expect((canvas.getActiveObject() as Barcode).text).toBe(initial + "{sku}");
  });

  it("refreshes a variable barcode without moving it or writing the sample into the document", async () => {
    await openEmptyLabel(600, 240);
    await click('[data-tool="barcode"]');
    await openSource();
    await pressEditorButton("sku");
    await pressEditorButton(activeDataDialog().done);
    const code = canvas.getActiveObject() as Barcode;
    const original = CanvasUtils.serializeCanvas(canvas);
    const { width, top, left } = code;
    await pressEditorButton(activeTopbar().dataCount(2));
    expect(document.querySelector<HTMLInputElement>('[name="append-field"]')?.checked).toBe(false);
    await click(".source-view");
    const editor = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
    const update = async (data: string) => {
      editor.value = data;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    };
    await update("sku,no\n001234567,2");
    expect(code.width).toBeGreaterThan(width);
    expect([code.top, code.left]).toEqual([top, left]);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(original);
    await update("other,no\n001234567,2");
    expect(code.encodingError).toBe("empty");
    expect(document.querySelector(".variable-warning")?.textContent).toContain("sku");
    await update("sku,no\n001,2");
    expect(code.width).toBe(width);
    expect(code.encodingError).toBeUndefined();
    await pressEditorButton(activeDataDialog().done);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(original);
  });

  it.each(["barcode", "qrcode"])("preserves a retyped %s default when appending a field", async tool => {
    await click(`[data-tool="${tool}"]`);
    const field = document.querySelector<HTMLTextAreaElement>("#pp-bt, #pp-qt")!;
    const initial = field.value;
    field.focus();
    field.select();
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", bubbles: true }));
    field.setSelectionRange(initial.length, initial.length);
    field.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    field.blur();
    await settle();
    await openSource();
    await pressEditorButton("sku");
    await pressEditorButton(activeDataDialog().done);
    const object = canvas.getActiveObject() as Barcode | QRCode;
    expect(object.text).toBe(initial + "{sku}");
    expect(printContent(object, object.text, { sku: "123" })).toBe(initial + "123");
    await click(undo);
    await click("#pp-data-field");
    await pressEditorButton("no");
    await pressEditorButton(activeDataDialog().done);
    expect((canvas.getActiveObject() as Barcode | QRCode).text).toBe(initial + "{no}");
  });

  it("invalidates cached barcode groups even when the new first row has the same width", () => {
    const code = new Barcode({ text: "{sku}", encoding: "CODE128B", height: 56 });
    code.labelDeskCsvBindings = "+{sku}";
    const group = new Group([code, new Barcode({ text: "1234", encoding: "CODE128B", height: 56 })]);
    const outer = new Group([group]);
    code.setEditorExample("01");
    const width = code.width;
    // A rendered group caches its pixels until a descendant invalidates it.
    outer.dirty = group.dirty = code.dirty = false;
    expect(code.setEditorExample("77")).toBe(true);
    expect(code.width).toBe(width);
    expect(code.text).toBe("{sku}");
    expect(group.dirty).toBe(true);
    expect(outer.dirty).toBe(true);
  });

  it("refits the group hit area after a first-row change without moving its children", async () => {
    await openEmptyLabel(600, 240);
    await click('[data-tool="barcode"]');
    await openSource();
    await pressEditorButton("sku");
    await pressEditorButton(activeDataDialog().done);
    const code = canvas.getActiveObject() as Barcode;
    canvas.discardActiveObject();
    canvas.remove(code);
    const neighbor = new QRCode({ text: "sku", left: 40, top: 40, width: 60, height: 60 });
    const inner = new Group([neighbor, code]);
    const outer = new Group([inner]);
    canvas.add(outer);
    canvas.setActiveObject(outer);
    canvas.fire("object:modified", { target: outer });
    await settle();
    const { width } = outer;
    const position = () => [code.getXY(), neighbor.getXY()];
    const before = position();
    await pressEditorButton(activeTopbar().dataCount(2));
    await click(".source-view");
    const editor = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
    for (const sku of ["12345678901", "001"]) {
      editor.value = "sku,no\n" + sku + ",2\n34567,8";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      if (sku === "001") expect(outer.width).toBeCloseTo(width);
      else expect(outer.width).toBeGreaterThan(width);
      expect(position()).toEqual(before);
      const right = code.getCoords()[1];
      expect(outer.containsPoint(new Point(right.x - 2, right.y + 2))).toBe(true);
    }
    await pressEditorButton(activeDataDialog().done);
    await saveAndViewLibrary("Grouped fields", true);
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await click(".dialog .x");
    await pressEditorButton("Library");
    await click(".thumb");
    if (document.querySelector(discard)) await click(discard);
    await settle();
    const restored = canvas.item(0) as Group;
    expect(restored.width).toBeCloseTo(width);
    expect((restored.item(0) as Group).item(1).getXY()).toEqual(before[0]);
    expect(hasUnsavedChanges()).toBe(false);
  });
});

it("appends fields from the dynamic entry, keeps independent examples and resets the next data opener", async () => {
  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  expect(box.textAlign).toBe("left");
  box.set("textAlign", "right");
  const original = box.text;
  const append = () => document.querySelector<HTMLInputElement>('[name="append-field"]')!;
  await click("#pp-data-field");
  await click(".manual");
  const csv = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  csv.value = "sku,code\nB2-{code},M01\nX,M02";
  csv.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  expect(append().checked).toBe(true);
  for (let i = 0; i < 2; i++) await pressEditorButton("sku");
  await pressEditorButton(activeDataDialog().done);
  expect(canvas.getActiveObject()).toBe(box);
  expect(box.text).toBe(original + "{sku}{sku}");
  expect(box.textAlign).toBe("right");
  const samples = () => Array.from(document.querySelectorAll(".variable-link bdi"), node => node.textContent);
  expect(samples()).toEqual(["第 1 行 · B2-{code}", "第 1 行 · B2-{code}"]);
  const before = CanvasUtils.serializeCanvas(canvas);
  const links = document.querySelectorAll<HTMLButtonElement>(".variable-link");
  links[1].click();
  await settle();
  const target = document.querySelectorAll<HTMLButtonElement>(".csv-expand")[1];
  expect(document.activeElement).toBe(target);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  target.click();
  await settle();
  await click(".collapse-variables");
  expect(samples()).toEqual(["第 1 行 · B2-{code}", "第 1 行 · B2-M01"]);
  await pressEditorButton(activeTopbar().dataCount(2));
  expect(append().checked).toBe(false);
  await pressEditorButton(activeDataDialog().done);
  expect(box.text).toBe(original + "{sku}{sku}");
});

it("withholds only ambiguous field samples, including expanded references, and recovers on header repair", async () => {
  await click('[data-tool="text"]');
  await click("#pp-data-field");
  const setCsv = async (value: string) => {
    await click(document.querySelector(".manual") ? ".manual" : ".source-view");
    const editor = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
    editor.value = value;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  };
  const changeSource = async (value: string) => {
    await pressEditorButton(activeTopbar().dataCount(1));
    await setCsv(value);
    await pressEditorButton(activeDataDialog().done);
  };
  const warning = () => document.querySelector(".variable-warning")?.textContent;
  const samples = () => Array.from(document.querySelectorAll(".variable-link bdi"), node => node.textContent);
  await setCsv("sku,ref,code,name\nFIRST,A-{code},{sku},OK");
  for (const name of ["sku", "sku", "ref", "ref", "name"]) await pressEditorButton(name);
  await pressEditorButton(activeDataDialog().done);
  document.querySelectorAll<HTMLButtonElement>(".csv-expand")[3].click();
  await settle();
  await click(".collapse-variables");
  const before = CanvasUtils.serializeCanvas(canvas);
  await changeSource("sku,sku,ref,code,name\nFIRST,SECOND,A-{code},{sku},OK");
  expect(warning()).toBe("表头“sku”重复。");
  expect(samples()).toEqual(["—", "—", "第 1 行 · A-{code}", "—", "第 1 行 · OK"]);
  expect(document.querySelector('.variable-link[title*="SECOND"]')).toBeNull();
  await changeSource("sku,sku,sku,ref,code,other\nFIRST,SECOND,THIRD,A-{code},{sku},OK");
  expect(warning()).toBe("表头“sku”重复。缺少数据字段「name」");
  expect(samples()).toEqual(["—", "—", "第 1 行 · A-{code}", "—", "—"]);
  await changeSource("sku,other,ref,code,name\nFIXED,SECOND,A-{code},{sku},OK");
  expect(warning()).toBeUndefined();
  expect(samples()).toEqual(["第 1 行 · FIXED", "第 1 行 · FIXED", "第 1 行 · A-{code}", "第 1 行 · A-FIXED", "第 1 行 · OK"]);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
});

it("toggles expand references on the real text entry and restores the choice with Undo and Redo", async () => {
  await pressEditorButton("Data");
  await click(".manual");
  const csv = document.querySelector<HTMLTextAreaElement>("#csv-editor")!;
  csv.value = "sku,code\nB2-{code},M01";
  csv.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  await pressEditorButton("sku");
  await pressEditorButton(activeDataDialog().done);
  const box = canvas.getActiveObject() as TextboxExt;
  expect(box.labelDeskCsvBindings).toBe("+{sku}");

  const toggle = () => document.querySelector<HTMLButtonElement>(".csv-expand")!;
  expect(toggle().getAttribute("aria-pressed")).toBe("false");
  expect(toggle().textContent).toContain(textFieldLabels.zh_cn.expandReferences);
  expect(toggle().getAttribute("aria-label")).toContain(textFieldLabels.zh_cn.expandOff);

  toggle().click();
  await settle();
  expect(box.labelDeskCsvBindings).toBe(">{sku}");
  expect(toggle().getAttribute("aria-pressed")).toBe("true");
  expect(toggle().getAttribute("aria-label")).toContain(textFieldLabels.zh_cn.expandOn);

  await click(undo);
  expect((canvas.getObjects().at(-1) as TextboxExt).labelDeskCsvBindings).toBe("+{sku}");
  await click(redo);
  expect((canvas.getObjects().at(-1) as TextboxExt).labelDeskCsvBindings).toBe(">{sku}");

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  const english = toggle();
  expect(english.textContent).toContain(textFieldLabels.en.expandReferences);
  expect(english.getAttribute("aria-label")).toContain(textFieldLabels.en.expandOn);
  expect(english.getAttribute("title")).toBe(textFieldLabels.en.expandHint);
});

it.each([
  { tool: "barcode", selector: "#pp-bt", type: Barcode },
  { tool: "qrcode", selector: "#pp-qt", type: QRCode },
] as const)("offers the same expand control in the $tool property entry", async ({ tool, selector, type }) => {
  await click(`[data-tool="${tool}"]`);
  const object = canvas.getActiveObject() as Barcode | QRCode;
  expect(object).toBeInstanceOf(type);
  object.set("text", "{sku}");
  object.labelDeskCsvBindings = "+{sku}";
  canvas.fire("object:modified", { target: object });
  await settle();
  expect(document.querySelector<HTMLTextAreaElement>(selector)?.value).toBe("{sku}");

  const toggle = () => document.querySelector<HTMLButtonElement>(".csv-expand")!;
  expect(toggle().getAttribute("aria-pressed")).toBe("false");
  toggle().click();
  await settle();
  expect(object.labelDeskCsvBindings).toBe(">{sku}");
  expect(toggle().getAttribute("aria-pressed")).toBe("true");
  toggle().click();
  await settle();
  expect(object.labelDeskCsvBindings).toBe("+{sku}");
  expect(toggle().getAttribute("aria-pressed")).toBe("false");
});

it("replaces the confirmed archive in place and keeps other same-named archives", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(1000);
  await saveAndViewLibrary("Twin");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));

  const originalId = LocalStoragePersistence.loadLabels()[0].id;
  await click(".dialog .x");
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  await settle();
  await saveAndViewLibrary("Twin");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(2));

  await click(".dialog .x");
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  await settle();
  expect(hasUnsavedChanges()).toBe(true);

  await openLinkedSave();
  const before = await LocalStoragePersistence.loadLabelsCoordinated();
  expect(before.labels).toHaveLength(2);
  const first = before.labels.find(row => row.id !== originalId)!;
  const second = before.labels.find(row => row.id === originalId)!;
  const firstRaw = first.storageRaw;
  const secondRaw = second.storageRaw;

  // Escape is a real cancel: the target bytes and the dirty draft stay.
  await click(".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
  expect(document.querySelector(".replace-dialog h3")?.textContent).toContain("Twin");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
  await settle();
  expect((await LocalStoragePersistence.loadLabelsCoordinated())
    .labels.find(label => label.id === first.id)!.storageRaw).toBe(firstRaw);
  expect(hasUnsavedChanges()).toBe(true);

  await click(".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
  document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
  await vi.waitFor(() => expect(document.querySelector(".saved-notice")?.textContent).toContain("Twin"));

  const after = await LocalStoragePersistence.loadLabelsCoordinated();
  expect(after.labels).toHaveLength(2);
  const replaced = after.labels.find(label => label.id === first.id)!;
  const survivor = after.labels.find(label => label.id === second.id)!;
  expect(replaced.storageRaw).not.toBe(firstRaw);
  expect(replaced.title).toBe("Twin");
  expect(replaced.canvas).toEqual(CanvasUtils.serializeCanvas(canvas));
  expect(survivor.storageRaw).toBe(secondRaw);
  expect(hasUnsavedChanges()).toBe(false);
  timestamp.mockRestore();
});

it("keeps the draft and previous bytes on conflict and updates only after reopening the changed archive", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(2000);
  await saveAndViewLibrary("Twin");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));

  await click(".dialog .x");
  focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  focusCanvas().dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }));
  await settle();
  expect(hasUnsavedChanges()).toBe(true);

  await openLinkedSave();
  const target = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];
  const externalRaw = JSON.stringify({
    ...JSON.parse(target.storageRaw),
    title: "External",
    timestamp: 2500,
  });
  localStorage.setItem(target.id, externalRaw);

  await click(".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
  document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
  await vi.waitFor(() => expect(document.querySelector(".save-dialog [role=alert]")?.textContent)
    .toContain(activeTopbar().staleArchive));

  expect(localStorage.getItem(target.id)).toBe(externalRaw);
  expect(hasUnsavedChanges()).toBe(true);

  // Only explicitly reopening the changed record can target its new bytes.
  await click(".save-dialog .dialog-close");
  await pressEditorButton("Library");
  await click(".thumb");
  await click(discard);
  await openLinkedSave();
  await click(".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
  document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
  await vi.waitFor(() => expect(document.querySelector(".saved-notice")?.textContent).toContain("External"));

  const after = await LocalStoragePersistence.loadLabelsCoordinated();
  expect(after.labels).toHaveLength(1);
  expect(after.labels[0].storageRaw).not.toBe(externalRaw);
  expect(hasUnsavedChanges()).toBe(false);
  timestamp.mockRestore();
});

it("does not mark a later edit saved when the replacement waits on storage", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(3000);
  await saveAndViewLibrary("Twin");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));
  await click(".dialog .x");

  const firstMarker = new Rect({ left: 11, top: 12, width: 7, height: 8 });
  canvas.add(firstMarker);
  firstMarker.setCoords();
  canvas.fire("object:modified", { target: firstMarker });
  await settle();
  expect(hasUnsavedChanges()).toBe(true);

  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const requestStarted = new Promise<void>(resolve => {
    requested = resolve;
  });
  const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
  Object.defineProperty(globalThis.navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        requested();
        return gate.then(() => callback());
      },
    },
  });
  try {
    await openLinkedSave();
    await click(".save-dialog .submit");
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    // The template was captured before the lock request; only now is the
    // write waiting on storage.
    await requestStarted;
    await click(".save-dialog .dialog-close");

    // The storage write is still waiting on the lock. This later edit must
    // remain dirty and must not be presented as the saved bytes.
    const secondMarker = new Rect({ left: 31, top: 32, width: 5, height: 6 });
    canvas.add(secondMarker);
    secondMarker.setCoords();
    canvas.fire("object:modified", { target: secondMarker });
    await settle();
    expect(hasUnsavedChanges()).toBe(true);
    release();
    await vi.waitFor(() => expect(document.querySelector(".saved-notice")?.textContent).toContain(activeLibrary().savedWithChanges));
    expect(hasUnsavedChanges()).toBe(true);

    expect(chip()).toContain("Twin");
    expect(document.querySelector(".dialog .notice")).toBeNull();
    const saved = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];
    const savedObjects = saved.canvas.objects as Array<{ left?: number }>;
    expect(savedObjects.some(object => object.left === 11)).toBe(true);
    expect(savedObjects.some(object => object.left === 31)).toBe(false);
  } finally {
    if (originalLocks) Object.defineProperty(globalThis.navigator, "locks", originalLocks);
    else Reflect.deleteProperty(globalThis.navigator, "locks");
    timestamp.mockRestore();
  }
});

it("keeps the saved-archive replacement confirmation in the live language", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(7000);
  // Open an older untitled archive, then name it in the top-bar form.
  LocalStoragePersistence.saveLabels([{ ...target, title: undefined, timestamp: 7000 }]);
  await pressEditorButton("Library");
  await click(".thumb");
  await click(discard);
  const saved = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];
  const originalRaw = localStorage.getItem(saved.id);

  await openLinkedSave();
  setSaveName("Named");
  await click(".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
  const heading = () => document.querySelector(".replace-dialog h3")!.textContent;
  const subject = { timestamp: 7000 };
  expect(heading()).toBe(replacePromptText.zh_cn.title("replace-saved", subject));

  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(heading()).toBe(replacePromptText.en.title("replace-saved", subject));
  expect(heading()).toContain("Untitled");
  expect(heading()).not.toContain("未命名");

  localStorage.setItem("locale", "zh_cn");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
  await settle();
  expect(heading()).toBe(replacePromptText.zh_cn.title("replace-saved", subject));
  expect(heading()).toContain("未命名");
  expect(heading()).not.toContain("Untitled");

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
  // Cancelling, and both language switches, leave the target archive intact.
  expect(localStorage.getItem(saved.id)).toBe(originalRaw);
  timestamp.mockRestore();
});

it("keeps a newer explicit save clean when an older replacement finishes", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(4000);
  await saveAndViewLibrary("Older target");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));
  await click(".dialog .x");
  const older = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];

  // Give the confirmed replacement content that differs from the stored
  // archive, so its later write is observable.
  const firstMarker = new Rect({ left: 11, top: 12, width: 7, height: 8 });
  canvas.add(firstMarker);
  firstMarker.setCoords();
  canvas.fire("object:modified", { target: firstMarker });
  await settle();
  expect(hasUnsavedChanges()).toBe(true);

  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const requestStarted = new Promise<void>(resolve => {
    requested = resolve;
  });
  const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
  Object.defineProperty(globalThis.navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        requested();
        return gate.then(() => callback());
      },
    },
  });
  try {
    await openLinkedSave();
    await click(".save-dialog .submit");
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    await requestStarted;

    // The older replacement is queued on the lock. The employee closes the
    // library, edits the document and explicitly saves it as a new archive.
    await click(".save-dialog .dialog-close");
    const secondMarker = new Rect({ left: 51, top: 52, width: 5, height: 6 });
    canvas.add(secondMarker);
    secondMarker.setCoords();
    canvas.fire("object:modified", { target: secondMarker });
    await settle();
    expect(hasUnsavedChanges()).toBe(true);

    await saveAndViewLibrary("Newer saved");
    // The save itself is synchronous even though the library refresh is
    // queued behind the held lock. The new archive is already stored.
    await vi.waitFor(() => expect(
      Object.values(localStorage).some(raw => raw?.includes('"Newer saved"')),
    ).toBe(true));
    expect(hasUnsavedChanges()).toBe(false);
    await click(".dialog .x");

    // The older replacement still updates its own archive, but it must not
    // dirty the newer draft that already owns a clean archive.
    release();
    await vi.waitFor(() => expect(localStorage.getItem(older.id)).not.toBe(older.storageRaw));
    await settle();
    expect(hasUnsavedChanges()).toBe(false);
    await click(newLabel);
    expect(document.querySelector(".replace-dialog")).toBeNull();

    const after = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(after.labels).toHaveLength(2);
    expect(after.labels.find(label => label.id === older.id)!.storageRaw).not.toBe(older.storageRaw);
    expect(after.labels.some(label => label.title === "Newer saved")).toBe(true);
  } finally {
    if (originalLocks) Object.defineProperty(globalThis.navigator, "locks", originalLocks);
    else Reflect.deleteProperty(globalThis.navigator, "locks");
    timestamp.mockRestore();
  }
});

it("asks before New when Undo leaves an older label behind a waiting replacement", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(5000);
  // The paper fields live in the empty-selection panel.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
  const width = () => document.querySelector<HTMLInputElement>("#pp-lw")!;
  const setWidth = async (value: string) => {
    width().value = value;
    width().dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  await setWidth("37");
  await saveAndViewLibrary("Only copy");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));
  await click(".dialog .x");
  const archive = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];
  expect(archive.label.size.width).toBe(296);

  await setWidth("41");
  expect(canvas.getLabelCrop().width).toBe(328);
  expect(hasUnsavedChanges()).toBe(true);

  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const requestStarted = new Promise<void>(resolve => { requested = resolve; });
  const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
  Object.defineProperty(globalThis.navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        requested();
        return gate.then(() => callback());
      },
    },
  });
  try {
    await openLinkedSave();
    await click(".save-dialog .submit");
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    await requestStarted;

    // Close the library and Undo back to the archive's saved 37 mm content.
    // Nothing was saved again, so this temporary clean state is not proof of a
    // newer explicit save when the waiting write commits the 41 mm archive.
    await click(".save-dialog .dialog-close");
    await click(undo);
    await vi.waitFor(() => expect(canvas.getLabelCrop().width).toBe(296));
    expect(hasUnsavedChanges()).toBe(false);

    // Reopening the same cached card must not detach this version from
    // its pending overwrite or reset the Undo history.
    await pressEditorButton("Library");
    await click(".dialog .card .thumb");
    await vi.waitFor(() => expect(document.querySelector(".dialog [role=alert]")?.textContent)
      .toBe(activeLibrary().problem({ code: "open-target-pending" })));
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(canvas.getLabelCrop().width).toBe(296);
    await click(".dialog .x");

    // The old archive still exists, but the confirmed write will overwrite
    // it. Cancel New while the lock is held and keep the restored draft.
    await click(newLabel);
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
    await click(".replace-dialog .replace-secondary");
    expect(document.querySelector(".replace-dialog")).toBeNull();
    expect(canvas.getLabelCrop().width).toBe(296);
    expect(localStorage.getItem(archive.id)).toBe(archive.storageRaw);

    release();
    await vi.waitFor(() => expect(localStorage.getItem(archive.id)).not.toBe(archive.storageRaw));
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(true));
    expect(canvas.getLabelCrop().width).toBe(296);
    const stored = (await LocalStoragePersistence.loadLabelsCoordinated())
      .labels.find(label => label.id === archive.id)!;
    expect(stored.label.size.width).toBe(328);

    // The only archive now holds the replaced 41 mm bytes while the visible
    // 37 mm label is not stored anywhere. New must ask before discarding it.
    await click(newLabel);
    expect(document.querySelector(".replace-dialog")).toBeTruthy();
  } finally {
    if (originalLocks) Object.defineProperty(globalThis.navigator, "locks", originalLocks);
    else Reflect.deleteProperty(globalThis.navigator, "locks");
    timestamp.mockRestore();
  }
});

it.each(["save", "rename"])("keeps a later title %s against an older replacement write", async action => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(6000);
  await saveAndViewLibrary("Older title");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));
  await click(".dialog .x");
  const archive = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];

  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const requestStarted = new Promise<void>(resolve => { requested = resolve; });
  const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
  Object.defineProperty(globalThis.navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        requested();
        return gate.then(() => callback());
      },
    },
  });
  try {
    // The confirmed replacement captures the same content under "Stale title".
    await openLinkedSave();
    setSaveName("Stale title");
    await click(".save-dialog .submit");
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    await requestStarted;
    await click(".save-dialog .dialog-close");

    if (action === "rename") {
      await click(".doc-name");
      const input = document.querySelector<HTMLInputElement>(".rename-dialog input")!;
      input.value = "Unsaved title";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await click(".rename-dialog .replace-danger");
      release();
      await vi.waitFor(() => expect(localStorage.getItem(archive.id)).not.toBe(archive.storageRaw));
      await settle();
      expect(chip()).toContain("Unsaved title");
      expect(hasUnsavedChanges()).toBe(true);
      expect(JSON.parse(localStorage.getItem(archive.id)!)).toMatchObject({ title: "Stale title" });
      await click(newLabel);
      expect(document.querySelector(".replace-dialog")).toBeTruthy();
      return;
    }

    // Without changing any content, the employee explicitly saves the same
    // revision under a new title while the older write is still waiting.
    await saveAndViewLibrary("Newer title");
    await vi.waitFor(() => expect(
      Object.values(localStorage).some(raw => raw?.includes('"Newer title"')),
    ).toBe(true));
    expect(chip()).toContain("Newer title");
    await click(".dialog .x");

    release();
    await vi.waitFor(() => expect(localStorage.getItem(archive.id)).not.toBe(archive.storageRaw));
    await vi.waitFor(() => expect(chip()).toContain("Newer title"));
    await settle();
    // The older write owns only its target archive; the newer title and clean
    // marker on the live document must not be replaced by the stale capture.
    expect(hasUnsavedChanges()).toBe(false);
    expect(JSON.parse(localStorage.getItem(archive.id)!)).toMatchObject({ title: "Stale title" });
    expect((await LocalStoragePersistence.loadLabelsCoordinated()).labels
      .some(label => label.title === "Newer title")).toBe(true);
  } finally {
    if (originalLocks) Object.defineProperty(globalThis.navigator, "locks", originalLocks);
    else Reflect.deleteProperty(globalThis.navigator, "locks");
    timestamp.mockRestore();
  }
});

it("keeps the last explicit save as the clean baseline through a later edit and Undo", async () => {
  const timestamp = vi.spyOn(FileUtils, "timestamp").mockReturnValue(6500);
  await saveAndViewLibrary("Twin");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));
  await click(".dialog .x");
  const archive = (await LocalStoragePersistence.loadLabelsCoordinated()).labels[0];

  const marker = async (left: number) => {
    const added = new Rect({ left, top: left, width: 5, height: 6 });
    canvas.add(added);
    added.setCoords();
    canvas.fire("object:modified", { target: added });
    await settle();
  };
  await marker(11);
  expect(hasUnsavedChanges()).toBe(true);

  let release!: () => void;
  let requested!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const requestStarted = new Promise<void>(resolve => { requested = resolve; });
  const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");
  Object.defineProperty(globalThis.navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        requested();
        return gate.then(() => callback());
      },
    },
  });
  try {
    await openLinkedSave();
    await click(".save-dialog .submit");
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeNull());
    await requestStarted;
    await click(".save-dialog .dialog-close");

    // A newer explicit save claims the clean baseline for the current content.
    await marker(31);
    await saveAndViewLibrary("Newer saved");
    await vi.waitFor(() => expect(
      Object.values(localStorage).some(raw => raw?.includes('"Newer saved"')),
    ).toBe(true));
    expect(hasUnsavedChanges()).toBe(false);
    await click(".dialog .x");

    // A later edit is still unsaved when the older replacement completes.
    await marker(51);
    expect(hasUnsavedChanges()).toBe(true);
    release();
    await vi.waitFor(() => expect(localStorage.getItem(archive.id)).not.toBe(archive.storageRaw));
    await settle();
    expect(hasUnsavedChanges()).toBe(true);

    // Undo returns to the newer explicit save, not to the temporary clean of
    // the archive's older content, and keeps that save's title and baseline.
    await click(undo);
    await vi.waitFor(() => expect(hasUnsavedChanges()).toBe(false));
    expect(chip()).toContain("Newer saved");
    await click(newLabel);
    expect(document.querySelector(".replace-dialog")).toBeNull();
  } finally {
    if (originalLocks) Object.defineProperty(globalThis.navigator, "locks", originalLocks);
    else Reflect.deleteProperty(globalThis.navigator, "locks");
    timestamp.mockRestore();
  }
});

it("switches a barcode caption between top and bottom without changing its code or history", async () => {
  const changeSelect = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLSelectElement>(selector)!;
    expect(control.tagName).toBe("SELECT");
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  await click('[data-tool="barcode"]');
  const barcode = () => canvas.getObjects().find(object => object instanceof Barcode) as Barcode;
  const encoded = () => barcode() as unknown as { displayText: string; barcodeEncoded: string };
  const value = () => ({ text: barcode().text, encoding: barcode().encoding,
    displayText: encoded().displayText, bandcode: encoded().barcodeEncoded });

  expect(barcode()).toMatchObject({ text: "123456789", encoding: "CODE128B", printText: true, textPosition: "bottom" });
  const original = value();
  expect(document.querySelector<HTMLButtonElement>("#pp-bp")!.getAttribute("aria-pressed")).toBe("true");
  const select = document.querySelector<HTMLSelectElement>("#pp-bposition")!;
  expect(select.tagName).toBe("SELECT");
  expect(select.value).toBe("bottom");
  expect([...select.options].map(option => [option.value, option.textContent!.trim()])).toEqual([
    ["top", barcodeText.zh_cn.positions.top],
    ["bottom", barcodeText.zh_cn.positions.bottom],
  ]);
  expect(document.querySelector('label[for="pp-bposition"]')!.textContent!.trim()).toBe(barcodeText.zh_cn.position);
  select.focus();
  expect(document.activeElement).toBe(select);

  await changeSelect("#pp-bposition", "top");
  expect(barcode()).toMatchObject({ textPosition: "top", printText: true });
  expect(value()).toEqual(original);
  expect(hasUnsavedChanges()).toBe(true);
  expect(CanvasUtils.serializeCanvas(canvas).objects.find(object => object.type === "Barcode"))
    .toMatchObject({ textPosition: "top", text: original.text, encoding: original.encoding });
  await click(undo);
  expect(barcode()).toMatchObject({ textPosition: "bottom", printText: true });
  expect(value()).toEqual(original);
  await click(redo);
  expect(barcode()).toMatchObject({ textPosition: "top", printText: true });
  expect(value()).toEqual(original);

  // Hiding the caption removes the position control but keeps the chosen side
  // for a later re-enable, and never changes the encoded barcode value.
  await click("#pp-bp");
  expect(barcode()).toMatchObject({ printText: false, textPosition: "top" });
  expect(document.querySelector("#pp-bposition")).toBeNull();
  expect(value()).toEqual(original);
  await click("#pp-bp");
  expect(barcode()).toMatchObject({ printText: true, textPosition: "top" });
  expect(document.querySelector<HTMLSelectElement>("#pp-bposition")!.value).toBe("top");
  expect(value()).toEqual(original);

  // Both interface languages label the native position select explicitly.
  localStorage.setItem("locale", "en");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
  await settle();
  expect(document.querySelector('label[for="pp-bposition"]')!.textContent!.trim()).toBe(barcodeText.en.position);
  expect([...document.querySelector<HTMLSelectElement>("#pp-bposition")!.options]
    .map(option => option.textContent!.trim())).toEqual([barcodeText.en.positions.top, barcodeText.en.positions.bottom]);
  localStorage.setItem("locale", "zh_cn");
  window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
  await settle();

  const originalFont = barcode().fontFamily;
  await click("#pp-bfont");
  await click('.font-tools [value="Georgia"]');
  expect(barcode().fontFamily).toBe("Georgia");
  expect(value()).toEqual(original);
  await click(undo);
  expect(barcode().fontFamily).toBe(originalFont);
  await click(redo);
  expect(barcode().fontFamily).toBe("Georgia");
  expect(value()).toEqual(original);

  // Library and exported JSON round trips keep the side and the code value.
  await saveAndViewLibrary("Top caption");
  await vi.waitFor(() => expect(document.querySelectorAll(".dialog .card")).toHaveLength(1));
  const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:caption");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Export JSON");
  const bytes = await (download.mock.lastCall![0] as Blob).text();
  const exported = ExportedLabelTemplateSchema.parse(JSON.parse(bytes));
  expect(exported.canvas.objects.find(object => object.type === "Barcode"))
    .toMatchObject({ textPosition: "top", fontFamily: "Georgia", text: original.text, encoding: original.encoding });
  await click(".dialog .x");

  await changeSelect("#pp-bposition", "bottom");
  expect(barcode().textPosition).toBe("bottom");
  await pressEditorButton("Library");
  await click(".thumb");
  await click(discard);
  await settle();
  expect(barcode()).toMatchObject({ textPosition: "top", fontFamily: "Georgia", text: original.text, encoding: original.encoding });
  expect(value()).toEqual(original);

  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(bytes);
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  if (document.querySelector(discard)) await click(discard);
  await settle();
  expect(barcode()).toMatchObject({ textPosition: "top", fontFamily: "Georgia", text: original.text, encoding: original.encoding });
  expect(value()).toEqual(original);
});

it("keeps panel typing on the live canvas and commits the focus session once", async () => {
  await click('[data-tool="text"]');
  const box = canvas.getActiveObject() as TextboxExt;
  const field = document.querySelector<HTMLTextAreaElement>("#pp-content")!;
  field.focus();
  expect(field.value).toBe("Text");
  field.select();
  for (const value of ["资", "资产A12", "资产A12\n{serial}"]) {
    const init = { inputType: "insertCompositionText", bubbles: true, isComposing: true };
    field.dispatchEvent(new InputEvent("beforeinput", init));
    field.value = value;
    field.setSelectionRange(value.length, value.length);
    field.dispatchEvent(new InputEvent("input", init));
    await settle();
    expect(box.text).toBe(value);
    expect(document.activeElement).toBe(field);
  }
  field.blur();
  await settle();
  expect(box.isEditing).toBe(false);
  expect(printContent(box, box.text, { serial: "wrong" })).toBe("资产A12\n{serial}");
  await click(undo);
  expect((canvas.getObjects().at(-1) as TextboxExt).text).toBe("Text");
  await click(redo);
  expect((canvas.getObjects().at(-1) as TextboxExt).text).toBe("资产A12\n{serial}");
});

it("restores an explicit panel field after refocus and native undo, preserving a literal twin", async () => {
  const box = new TextboxExt("Q", { width: 150, left: 60, top: 40 });
  canvas.add(box);
  canvas.setActiveObject(box);
  appendColumnField(box, "SKU");
  appendColumnField(box, "SKU");
  canvas.fire("object:modified", { target: box });
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-content")!;
  const rendered = () => printContent(box, box.text, { SKU: "42" });
  expect(rendered()).toBe("Q4242");
  expect(document.querySelector(".variable-warning")?.textContent).toContain("SKU");
  const input = (inputType: string, start: number, end: number) => {
    field.dispatchEvent(new InputEvent("beforeinput", { inputType, bubbles: true }));
    field.setSelectionRange(start, end);
    field.dispatchEvent(new InputEvent("input", { inputType, bubbles: true }));
  };
  field.focus();
  field.setSelectionRange(1, 6);
  input("insertFromPaste", 6, 6);
  field.blur();
  await settle();
  expect(rendered()).toBe("Q{SKU}42");
  field.focus();
  input("historyUndo", 1, 6);
  field.blur();
  await settle();
  expect(rendered()).toBe("Q4242");
  field.focus();
  input("historyRedo", 6, 6);
  field.blur();
  await settle();
  expect(rendered()).toBe("Q{SKU}42");
});

it("restores panel CSV identity without undoing intervening size or position edits", async () => {
  const box = new TextboxExt("故障：", { width: 180, fontSize: 24, left: 60, top: 40 });
  canvas.add(box);
  canvas.setActiveObject(box);
  appendColumnField(box, "SKU");
  canvas.fire("object:modified", { target: box });
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-content")!;
  const change = async (inputType: string, text: string) => {
    field.focus();
    if (inputType === "deleteContentBackward") field.setSelectionRange(3, 8);
    const init = { inputType, bubbles: true };
    field.dispatchEvent(new InputEvent("beforeinput", init));
    field.value = text;
    field.setSelectionRange(3, text.length);
    field.dispatchEvent(new InputEvent("input", init));
    field.blur();
    await settle();
  };
  await change("deleteContentBackward", "故障：");
  expect(box.labelDeskCsvBindings).toBeUndefined();
  box.set({ fontSize: 25, left: 80, top: 50 });
  canvas.fire("object:modified", { target: box });
  await settle();
  for (const inputType of ["historyUndo", "historyRedo", "historyUndo"]) {
    const restore = inputType === "historyUndo";
    await change(inputType, restore ? "故障：{SKU}" : "故障：");
    expect(box).toMatchObject({ fontSize: 25, left: 80, top: 50 });
    expect(printContent(box, box.text, { SKU: "M01" })).toBe(restore ? "故障：M01" : "故障：");
    expect(document.querySelector(".variable-warning")?.textContent?.includes("SKU") ?? false).toBe(restore);
  }
});

it.each([true, false])("keeps character paints through trimmed panel history and whole underline (field %s)", async bound => {
  const box = new TextboxExt("A ", { width: 180, fontSize: 24, left: 120, top: 70 });
  canvas.add(box);
  canvas.setActiveObject(box);
  if (bound) appendColumnField(box, "SKU");
  else box.set("text", "A Item");
  const original = box.text;
  box.setSelectionStyles({ underline: true }, 0, 1);
  box.setSelectionStyles({ fill: "#ff0000", underline: false }, 2, original.length);
  canvas.fire("object:modified", { target: box });
  await settle();
  const field = document.querySelector<HTMLTextAreaElement>("#pp-content")!;
  const input = async (inputType: string) => {
    field.focus();
    const init = { inputType, bubbles: true };
    field.dispatchEvent(new InputEvent("beforeinput", init));
    if (inputType === "deleteContentBackward") field.value = "A ";
    // Chromium may deliver an unchanged value after the programmatic trim.
    field.dispatchEvent(new InputEvent("input", init));
    await settle();
  };
  field.focus();
  field.setSelectionRange(2, original.length);
  await input("deleteContentBackward");
  field.blur();
  await settle();
  expect(field.value).toBe("A");
  await click("#pp-underline");
  for (const kind of ["historyUndo", "historyRedo", "historyUndo"]) {
    await input(kind);
    expect(box.underline).toBe(true);
    expect(field.value).toBe(box.text);
    if (kind === "historyRedo") {
      expect(box.text).toBe("A");
      continue;
    }
    expect(printContent(box, box.text, { SKU: "M01" })).toBe(bound ? "A M01" : "A Item");
    expect(box.toObject().styles).toEqual([{ start: 2, end: original.length, style: { fill: "#ff0000" } }]);
  }
  field.blur();
  await settle();
});

describe("R11 alignment menu", () => {
  const open = () => click(editAction("arrange"));
  const quick = (axis: string) => click(`[data-quick="${axis}"]`);
  const select = async (objects: FabricObject[]) => {
    canvas.discardActiveObject();
    canvas.setActiveObject(objects.length === 1 ? objects[0] : new ActiveSelection(objects, { canvas }));
    await settle();
  };
  const positions = () => canvas.getObjects().map(o => o.getCenterPoint());

  const nudgeRight = async () => {
    for (const type of ["keydown", "keyup"]) {
      focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", bubbles: true }));
    }
    await settle();
  };

  it.each([
    "control", "objects-left", "objects-center-h", "objects-right",
    "objects-top", "objects-center-v", "objects-bottom", "safe-left", "fold-left",
    "distribute", "quick", "unsaved",
  ])("keeps the nudge redo branch for an unchanged layout (%s)", async action => {
    const fold = action === "fold-left";
    const single = fold || action === "safe-left";
    const row = ["objects-top", "objects-center-v", "objects-bottom", "quick", "distribute"].includes(action);
    const count = single ? 1 : action === "distribute" ? 3 : 2;
    const objects = Array.from({ length: count }, (_, i) => ({
      type: "Rect", width: 24, height: 16, strokeWidth: 0, originX: "center", originY: "center",
      left: single ? (fold ? 12 : 20) : row ? 60 + i * 80 : 60, top: row ? 40 : 40 + i * 60,
    }));
    const label = { ...target.label, size: { width: 400, height: 240 },
      ...(fold ? { split: "vertical", splitParts: 2 } : {}) };
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
      ...target, label, canvas: { ...target.canvas, objects },
    }));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await click(discard);
    key("a");
    await settle();
    if (action === "quick") {
      await open();
      await quick("horizontal");
    }
    await saveAndViewLibrary();
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await click(".dialog .x");
    expect(hasUnsavedChanges()).toBe(false);
    key("a");
    await settle();
    if (action === "unsaved") await nudgeRight();
    const state = () => ({
      xy: CanvasUtils.serializeCanvas(canvas).objects.map(({ left, top }) => [left, top]),
      selected: canvas.getActiveObjects().length, dirty: hasUnsavedChanges(),
      undo: !button(undo).disabled, redo: !button(redo).disabled,
    });
    const base = state();
    expect(base.selected).toBe(count);
    expect(base.dirty).toBe(action === "unsaved");
    await nudgeRight();
    const moved = state();
    expect(moved.xy).toEqual(base.xy.map(([x, y]) => [Number(x) + 1, y]));
    await click(undo);
    key("a");
    await settle();
    const before = state();
    expect(before).toEqual({ ...base, redo: true });
    if (action !== "control") {
      await open();
      if (action === "quick") await quick("horizontal");
      else if (action === "distribute") await click("[data-distribute=horizontal]");
      else await click(`[data-align="${action === "unsaved" ? "objects-left" : action}"]`);
    }
    expect(state()).toEqual(before);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(!base.dirty);
    await click(redo);
    expect(state()).toEqual(moved);
  });

  it.each([
    { originX: "left", positions: [[62.3, 20, 1, 20], [22.3, 80, 23.9, 25]] },
    { originX: "center", positions: [[92.2, 180.5, 28.4, 20.4], [271.3, 73.2, 36.9, 17.5]] },
  ])("preserves the saved fractional left alignment after nudge and undo ($originX origin)", async fixture => {
    const objects = fixture.positions.map(([left, top, width, height]) => ({
      type: "Rect", left, top, width, height, strokeWidth: 0, originX: fixture.originX, originY: "center",
    }));
    const label = { ...target.label, size: { width: 400, height: 240 } };
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
      ...target, label, canvas: { ...target.canvas, objects },
    }));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await click(discard);
    const alignLeft = async () => {
      key("a");
      await settle();
      await open();
      await click("[data-align=objects-left]");
    };
    await alignLeft();
    expect(canvas.item(0).getBoundingRect().left).toBeCloseTo(canvas.item(1).getBoundingRect().left, 12);
    await saveAndViewLibrary();
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await click(".dialog .x");
    const saved = CanvasUtils.serializeCanvas(canvas);
    expect(hasUnsavedChanges()).toBe(false);
    key("a");
    await settle();
    await nudgeRight();
    const moved = CanvasUtils.serializeCanvas(canvas);
    expect(moved).not.toEqual(saved);
    await click(undo);
    expect(button(redo).disabled).toBe(false);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
    await alignLeft();
    expect(canvas.getActiveObjects()).toHaveLength(2);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(moved);
  });

  it.each(["right", "bottom", "center-h", "center-v"])(
    "preserves saved coordinates and redo for a shared 6.1 mm %s at 8 dots/mm", async edge => {
      const horizontal = edge === "right" || edge === "center-h";
      const dimensions = edge.startsWith("center") ? [[4.6, 3], [4.4, 3.4]] : [[3.1, 3], [1.7, 4.4]];
      const objects = dimensions.map(([start, size], i) => ({
        type: "Rect", originX: "left", originY: "top", strokeWidth: 0,
        ...(horizontal ? { left: start * 8, width: size * 8, top: 50 + i * 40, height: 12 }
          : { top: start * 8, height: size * 8, left: 50 + i * 40, width: 12 }),
      }));
      LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
        ...target, canvas: { ...target.canvas, objects },
      })]);
      await openTarget("library");
      await click(discard);
      key("a");
      await settle();
      const snapshot = () => CanvasUtils.serializeCanvas(canvas);
      const original = snapshot();
      await nudgeRight();
      const moved = snapshot();
      expect(moved).not.toEqual(original);
      await click(undo);
      key("a");
      await settle();
      expect(button(redo).disabled).toBe(false);
      await open();
      await click(`[data-align="objects-${edge}"]`);
      expect(snapshot()).toEqual(original);
      expect(hasUnsavedChanges()).toBe(false);
      expect(button(undo).disabled).toBe(true);
      expect(button(redo).disabled).toBe(false);
      expect(canvas.getActiveObjects()).toHaveLength(2);
      await click(redo);
      expect(snapshot()).toEqual(moved);
    },
  );

  it("moves only the member 0.1 mm short of the common right edge", async () => {
    const objects = [[24.8, 24], [13.6, 35.2], [24, 24]].map(([left, width], i) => ({
      type: "Rect", left, width, top: 40 + 40 * i, height: 12, originX: "left", originY: "top", strokeWidth: 0,
    }));
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
      ...target, canvas: { ...target.canvas, objects },
    })]);
    await openTarget("library");
    await click(discard);
    key("a");
    await settle();
    const xs = () => CanvasUtils.serializeCanvas(canvas).objects.map(o => o.left);
    const original = xs();
    await open();
    await click('[data-align="objects-right"]');
    const aligned = xs();
    expect(aligned.slice(0, 2)).toEqual(original.slice(0, 2));
    expect(aligned[2]).toBeCloseTo(24.8, 12);
    expect(hasUnsavedChanges()).toBe(true);
    await click(undo);
    expect(xs()).toEqual(original);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(xs()).toEqual(aligned);
  });

  it.each(["right", "top", "objects-right"] as const)(
    "retains exact legacy bounds, saved state and redo for %s", async edge => {
      const objects = [edge === "top"
        ? { left: 244.6, top: 7.999999999999988, width: 115.4, height: 43.2, angle: 155, strokeWidth: 2 }
        : { left: 268.20000000000005, top: 120, width: 122.8, height: 66.4, strokeWidth: 1 }];
      if (edge === "objects-right") objects.push({ left: 350, top: 180, width: 42, height: 10, strokeWidth: 0 });
      const saved = ExportedLabelTemplateSchema.parse({
        ...target, label: { ...target.label, size: { width: 400, height: 240 } },
        canvas: { ...target.canvas, objects: objects.map(spec => ({
          ...spec, type: "Rect", originX: "left", originY: "bottom",
        })) },
      });
      LocalStoragePersistence.saveLabels([saved]);
      await openTarget("library");
      await click(discard);
      const snapshot = () => CanvasUtils.serializeCanvas(canvas);
      const original = snapshot();
      for (const object of canvas.getObjects()) {
        const b = object.getBoundingRect();
        if (edge === "top") expect(b.top).toBe(8);
        else expect(b.left + b.width).toBe(392);
      }
      key("a");
      await settle();
      for (const type of ["keydown", "keyup"]) {
        focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: "ArrowDown", bubbles: true }));
      }
      await settle();
      const moved = snapshot();
      expect(moved).not.toEqual(original);
      await click(undo);
      key("a");
      await settle();
      expect(snapshot()).toEqual(original);
      expect(button(redo).disabled).toBe(false);
      await open();
      await click(`[data-align="${edge === "objects-right" ? edge : "safe-" + edge}"]`);
      expect(snapshot()).toEqual(original);
      expect(hasUnsavedChanges()).toBe(false);
      expect(button(undo).disabled).toBe(true);
      expect(canvas.getActiveObjects()).toHaveLength(objects.length);
      await click(redo);
      expect(snapshot()).toEqual(moved);
    },
  );

  it.each([
    { action: "fold-left", axis: "left", delta: -(2 ** -47), moves: true },
    { action: "fold-top", axis: "top", delta: -(2 ** -47), moves: true },
    { action: "fold-left", axis: "left", delta: 2 ** -47, moves: false },
    { action: "fold-left", axis: "left", delta: -1e-17, moves: false },
    { action: "safe-left", axis: "left", delta: 8 - 2 ** -47, moves: true },
    { action: "objects-left", axis: "left", delta: 8, moves: true },
    { action: "objects-top", axis: "top", delta: 8, moves: true },
  ] as const)("uses the printed QR dot for $action at $delta", async ({ action, axis, delta, moves }) => {
    const multi = action.startsWith("objects");
    const label = { ...target.label, size: { width: 400, height: 240 }, dpmm: 8,
      ...(action.startsWith("fold") ? { split: "vertical", splitParts: 2 } : {}) };
    const qr = { type: "QRCode", text: "M00", mode: "Byte", ecl: "M", qrVersion: 0,
      width: 84, height: 84, left: 48, top: 48, [axis]: delta, originX: "left", originY: "top", strokeWidth: 0 };
    const anchor = { type: "Rect", left: 150, top: 150, [axis]: 8 - 2 ** -47, width: 12, height: 12,
      originX: "left", originY: "top", strokeWidth: 0 };
    const objects = multi ? [qr, anchor] : [qr];
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
      ...target, label, canvas: { ...target.canvas, objects },
    })]);
    await openTarget("library");
    await click(discard);
    const snapshot = () => CanvasUtils.serializeCanvas(canvas);
    const original = snapshot();
    expect(original.objects[0][axis]).toBe(delta);
    const selectAll = async () => { key("a"); await settle(); };
    const align = async () => { await open(); await click(`[data-align="${action}"]`); };
    await selectAll();
    await nudgeRight();
    const moved = snapshot();
    await click(undo);
    await selectAll();
    expect(button(redo).disabled).toBe(false);
    await align();
    expect(hasUnsavedChanges()).toBe(moves);
    expect(button(redo).disabled).toBe(moves);
    expect(button(undo).disabled).toBe(!moves);
    expect(canvas.getActiveObjects()).toHaveLength(objects.length);
    if (!moves) {
      expect(snapshot()).toEqual(original);
      await click(redo);
      expect(snapshot()).toEqual(moved);
      return;
    }
    const aligned = snapshot();
    expect(aligned.objects[0][axis]).toBe(multi ? anchor[axis] : action === "safe-left" ? 8 : 0);
    await align();
    expect(snapshot()).toEqual(aligned);
    await click(undo);
    expect(snapshot()).toEqual(original);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(snapshot()).toEqual(aligned);
  });

  // The first offset is from a rectangle aligned and saved by D002. Opening
  // the archive must not normalize that coordinate or consume a redo step.
  it.each([
    { action: "fold-left", delta: -1.7763568394002505e-15 },
    { action: "fold-top", delta: 2 ** -46 },
    { action: "fold-left", delta: 1e-17 },
    { action: "objects-left", delta: -1.7763568394002505e-15 },
    { action: "objects-left", delta: 1e-17 },
    { action: "objects-left", delta: Number.MIN_VALUE, centered: true },
    { action: "objects-center-h", delta: 1e-17, centered: true },
    { action: "objects-right", delta: 1e-17 },
    { action: "objects-top", delta: 1e-17 },
    { action: "objects-center-v", delta: 1e-17, centered: true },
    { action: "objects-bottom", delta: 1e-17 },
  ])("keeps the archive and redo across $action rounding residue ($delta)", async ({ action, delta, centered }) => {
    const fold = action.startsWith("fold");
    const vertical = /top|center-v|bottom/.test(action);
    const objects = (fold ? [delta] : [0, delta]).map((value, i) => ({
      type: "Rect", strokeWidth: 0, width: fold ? 60 : 24, height: fold ? 40 : 12, scaleX: fold ? 0.2667 : 1,
      originX: centered ? "center" : "left", originY: action === "objects-center-v" ? "center" : "top",
      left: vertical ? 48 + 48 * i : value, top: vertical ? value : 48 + 48 * i,
    }));
    const label = { ...target.label, size: { width: 400, height: 240 },
      ...(fold ? { split: "vertical", splitParts: 2 } : {}) };
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
      ...target, label, canvas: { ...target.canvas, objects },
    })]);
    await openTarget("library");
    await click(discard);
    const snapshot = () => CanvasUtils.serializeCanvas(canvas);
    const original = snapshot();
    expect(original.objects.map(o => [o.left, o.top])).toEqual(objects.map(o => [o.left, o.top]));
    key("a");
    await settle();
    for (const type of ["keydown", "keyup"]) {
      focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: vertical ? "ArrowRight" : "ArrowDown", bubbles: true }));
    }
    await settle();
    const moved = snapshot();
    expect(moved).not.toEqual(original);
    await click(undo);
    key("a");
    await settle();
    expect(snapshot()).toEqual(original);
    expect(button(redo).disabled).toBe(false);
    await open();
    await click(`[data-align="${action}"]`);
    expect(snapshot()).toEqual(original);
    expect(canvas.getActiveObjects()).toHaveLength(objects.length);
    expect(hasUnsavedChanges()).toBe(false);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    expect(button(undo).disabled).toBe(true);
    expect(button(redo).disabled).toBe(false);
    await click(redo);
    expect(snapshot()).toEqual(moved);
  });

  const microMove = 2 ** -30;
  it.each([
    { edge: "left", originX: "left", delta: microMove, expected: 0 },
    { edge: "left", originX: "center", delta: microMove, expected: 0 },
    { edge: "center-h", originX: "center", delta: microMove, expected: microMove / 2 },
    { edge: "right", originX: "left", delta: microMove, expected: microMove },
    { edge: "center-v", originX: "center", delta: microMove, expected: microMove / 2 },
    { edge: "bottom", originX: "left", delta: microMove, expected: microMove },
  ])("branches once for a real $edge micro-move ($delta)", async ({ edge, originX, delta, expected }) => {
    const vertical = edge === "center-v" || edge === "bottom";
    const objects = [0, delta].map((value, i) => ({
      type: "Rect", width: 24, height: 12, strokeWidth: 0, originX,
      originY: edge === "center-v" ? "center" : "top",
      left: vertical ? 30 + 30 * i : value, top: vertical ? value : 30 + 30 * i,
    }));
    const saved = ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects } });
    LocalStoragePersistence.saveLabels([saved]);
    await openTarget("library");
    await click(discard);
    const coordinates = () => CanvasUtils.serializeCanvas(canvas).objects.map(o =>
      vertical ? [o.top, o.left] : [o.left, o.top]);
    const selectAll = async () => { key("a"); await settle(); };
    const moveAndUndo = async () => {
      await selectAll();
      for (const type of ["keydown", "keyup"]) {
        focusCanvas().dispatchEvent(new KeyboardEvent(type, { key: vertical ? "ArrowRight" : "ArrowDown", bubbles: true }));
      }
      await settle();
      await click(undo);
      await selectAll();
      expect(button(redo).disabled).toBe(false);
    };
    const align = async () => {
      await open();
      await click(`[data-align="objects-${edge}"]`);
    };
    await moveAndUndo();
    expect(coordinates()).toEqual([[0, 30], [delta, 60]]);
    expect(hasUnsavedChanges()).toBe(false);
    await align();
    const aligned = [[expected, 30], [expected, 60]];
    expect(coordinates()).toEqual(aligned);
    expect(button(redo).disabled).toBe(true);
    expect(hasUnsavedChanges()).toBe(true);
    await click(undo);
    expect(coordinates()).toEqual([[0, 30], [delta, 60]]);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(coordinates()).toEqual(aligned);
    await moveAndUndo();
    await align();
    expect(coordinates()).toEqual(aligned);
    await click(redo);
    expect(coordinates()).toEqual([[expected, 31], [expected, 61]]);
  });

  it("aligns a real subpixel offset to the fold and restores the exact coordinate", async () => {
    const label = { ...target.label, size: { width: 400, height: 240 }, split: "vertical", splitParts: 2 };
    const objects = [{ type: "Rect", left: microMove, top: 60, width: 24, height: 12,
      originX: "left", originY: "top", strokeWidth: 0 }];
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
      ...target, label, canvas: { ...target.canvas, objects },
    })]);
    await openTarget("library");
    await click(discard);
    const align = async () => {
      await select([canvas.item(0)]);
      await open();
      await click("[data-align=fold-left]");
    };
    expect(canvas.item(0).left).toBe(microMove);
    await align();
    expect(canvas.item(0).left).toBe(0);
    expect(hasUnsavedChanges()).toBe(true);
    await align();
    await click(undo);
    expect(canvas.item(0).left).toBe(microMove);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(canvas.item(0).left).toBe(0);
  });

  it.each([1e-17, microMove])("keeps the absolute clip with its owner across left alignment (%s)", async delta => {
    const rect = { type: "Rect", width: 24, height: 12, strokeWidth: 0, originX: "left", originY: "top" };
    const objects = [
      { ...rect, left: 0, top: 30 },
      { ...rect, left: delta, top: 60, clipPath: { ...rect, absolutePositioned: true, left: delta, top: 60 } },
      { ...rect, left: 12, top: 90, originX: "center" },
    ];
    LocalStoragePersistence.saveLabels([ExportedLabelTemplateSchema.parse({
      ...target, canvas: { ...target.canvas, objects },
    })]);
    await openTarget("library");
    await click(discard);
    key("a");
    await settle();
    const check = (x: number) => {
      expect(CanvasUtils.serializeCanvas(canvas).objects.map(o => o.left)).toEqual([0, x, 12]);
      expect(canvas.item(1).clipPath).toMatchObject({ absolutePositioned: true, left: x, top: 60 });
    };
    check(delta);
    await open();
    await click("[data-align=objects-left]");
    if (delta === 1e-17) {
      check(delta);
      expect(button(undo).disabled).toBe(true);
      expect(hasUnsavedChanges()).toBe(false);
      return;
    }
    check(0);
    await click(undo);
    check(delta);
    await click(redo);
    check(0);
  });

  it("branches once for real alignment and restores selected objects, clips and the saved state", async () => {
    const rect = { type: "Rect", width: 24, height: 16, strokeWidth: 0, originX: "center", originY: "center" };
    const objects = [
      { ...rect, left: 60, top: 30 },
      { ...rect, left: 120, top: 60, clipPath: { ...rect, absolutePositioned: true, left: 122, top: 61 } },
      { ...rect, left: 160, top: 90 },
      { ...rect, left: 30, top: 120, labelDeskLocked: true },
    ];
    const saved = ExportedLabelTemplateSchema.parse({ ...target, canvas: { ...target.canvas, objects } });
    LocalStoragePersistence.saveLabels([saved]);
    await openTarget("library");
    await click(discard);
    const selectAll = async () => { key("a"); await settle(); };
    await selectAll();
    const snapshot = () => CanvasUtils.serializeCanvas(canvas);
    const before = snapshot();
    await nudgeRight();
    await click(undo);
    await selectAll();
    expect(button(redo).disabled).toBe(false);
    expect(snapshot()).toEqual(before);
    expect(hasUnsavedChanges()).toBe(false);
    await open();
    await click("[data-align=objects-left]");
    const aligned = snapshot();
    expect(aligned.objects.map(o => o.left)).toEqual([60, 60, 60, 30]);
    expect(canvas.item(1).clipPath).toMatchObject({ left: 62, top: 61 });
    expect(canvas.getActiveObjects()).toEqual(canvas.getObjects().slice(0, 3));
    expect(button(redo).disabled).toBe(true);
    expect(hasUnsavedChanges()).toBe(true);
    await click(undo);
    expect(snapshot()).toEqual(before);
    expect(button(undo).disabled).toBe(true);
    expect(hasUnsavedChanges()).toBe(false);
    await click(redo);
    expect(snapshot()).toEqual(aligned);
    expect(canvas.getActiveObjects()).toEqual(canvas.getObjects().slice(0, 3));
    expect(hasUnsavedChanges()).toBe(true);
  });

  it.each(["vertical", "horizontal"] as const)("keeps 3 + 2 objects in separate %s segments with a leading tail", async split => {
    const vertical = split === "vertical";
    await openEmptyLabel(480, 480, { split, splitParts: 2, tailPos: vertical ? "left" : "top", tailLength: 80 });
    const members = [105, 170, 240, 280, 412].map((p, i) =>
      new Rect({ width: 12 + i, height: 21, left: vertical ? p : 110, top: vertical ? 112 : p,
        originX: "center", originY: "center" }));
    canvas.add(...members);
    await select([members[3]]);
    await open();
    expect(button(".range button[aria-checked=true]").textContent).toBe(activeProps().layout.fold);
    await click('[data-align="fold-' + (vertical ? "center-h" : "center-v") + '"]');
    expect(members[3].getCenterPoint()[vertical ? "x" : "y"]).toBeCloseTo(380);
    await open();
    await click('.range button[aria-checked="false"]');
    await click('[data-align="safe-' + (vertical ? "center-h" : "center-v") + '"]');
    expect(members[3].getCenterPoint()[vertical ? "x" : "y"]).toBeCloseTo(280);
    await select(members);
    await open();
    expect(button("[data-quick=horizontal]").disabled).toBe(true);
    expect(button("[data-quick=vertical]").disabled).toBe(true);
    expect(button("[data-align=objects-left]").disabled).toBe(false);
    expect(button(`[data-distribute=${vertical ? "horizontal" : "vertical"}]`).disabled).toBe(false);
    await open();
    const before = positions();
    await select(members.slice(0, 3));
    await open();
    await quick("horizontal");
    const first = positions();
    expect(first.slice(3)).toEqual(before.slice(3));
    for (const p of first.slice(0, 3)) {
      expect(p.y).toBeCloseTo(vertical ? 240 : 180);
      expect(p.x).toBeGreaterThan(vertical ? 80 : 0);
      expect(p.x).toBeLessThan(vertical ? 280 : 480);
    }
    await select(members.slice(3));
    await open();
    expect(document.querySelector("[data-distribute]")).toBeNull();
    await quick("vertical");
    expect(positions().slice(0, 3)).toEqual(first.slice(0, 3));
    for (const p of positions().slice(3)) {
      expect(p.x).toBeCloseTo(vertical ? 380 : 240);
      expect(p.y).toBeGreaterThan(vertical ? 0 : 280);
    }
  });

  it("keeps overflow atomic and does not replace redo when spacing is already equal", async () => {
    await openEmptyLabel(480, 320, { split: "vertical", splitParts: 3 });
    const members = [20, 63, 84].map((x, i) => new Rect({ left: x, top: 40 + 42 * i, width: 51, height: 22 }));
    canvas.add(...members);
    await select(members);
    const before = CanvasUtils.serializeCanvas(canvas);
    await open();
    await quick("horizontal");
    expect(document.querySelector(".edit-menu [role=status]")!.textContent).toBe(activeProps().layout.overflow);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await quick("vertical");
    const after = CanvasUtils.serializeCanvas(canvas);
    expect(after).not.toEqual(before);
    expect(canvas.getActiveObjects()).toHaveLength(3);
    await open();
    await click('[data-align="objects-top"]');
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(after);
    await open();
    expect(button("[data-distribute=horizontal]").disabled).toBe(true);
    await click("[data-distribute=vertical]");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(after);
    expect(button(redo).disabled).toBe(false);
  });

  it("aligns right to the capped safe area for a 50 × 30 mm 8 dpmm label", async () => {
    await openEmptyLabel(400, 240, { printDpmm: 11.81 });
    const object = new Rect({ left: 30, top: 40, width: 30, height: 20, strokeWidth: 0 });
    canvas.add(object);
    await select([object]);
    await open();
    await click('[data-align="safe-right"]');
    const safe = canvas.getSafeAreaBounds();
    expect(safe.left).toBeCloseTo(8, 6);
    expect(safe.top).toBeCloseTo(8, 6);
    expect(safe.width).toBeCloseTo(384, 6);
    expect(safe.height).toBeCloseTo(224, 6);
    expect(object.getBoundingRect().left + object.getBoundingRect().width).toBeCloseTo(392, 6);
  });

  it("keeps single fold edges raw while fold guides and quick layout use the capped safe area", async () => {
    await openEmptyLabel(480, 288, { split: "vertical", splitParts: 2 });
    const first = new Rect({ left: 60, top: 100, width: 20, height: 20,
      originX: "center", originY: "center", strokeWidth: 0 });
    const second = new Rect({ left: 120, top: 100, width: 20, height: 20,
      originX: "center", originY: "center", strokeWidth: 0 });
    canvas.add(first, second);
    await settle();
    const guides = vi.fn();
    Object.defineProperty(canvas.contextTop, "strokeRect", { value: guides, configurable: true });

    await select([first]);
    await open();
    expect(guides).toHaveBeenLastCalledWith(0, 0, 240, 288);
    await click('[data-align="fold-right"]');
    expect(first.getBoundingRect().left + first.getBoundingRect().width).toBeCloseTo(240, 6);

    first.set({ left: 60, top: 100 });
    first.setCoords();
    await select([first, second]);
    await open();
    expect(guides).toHaveBeenLastCalledWith(8, 8, 224, 272);
    await quick("horizontal");
    const rects = [first, second].map(object => object.getBoundingRect()).sort((a, b) => a.left - b.left);
    const gap = (224 - 40) / 3;
    expect(rects[0].left - 8).toBeCloseTo(gap, 6);
    expect(rects[1].left - (rects[0].left + rects[0].width)).toBeCloseTo(gap, 6);
    expect(8 + 224 - (rects[1].left + rects[1].width)).toBeCloseTo(gap, 6);
    expect(rects[0].top + rects[0].height / 2).toBeCloseTo(8 + 272 / 2, 6);
  });
});

it("shows the current fold during alignment independently of the saved safety guide switch", async () => {
  await openEmptyLabel(480, 288, { split: "vertical", splitParts: 2 });
  const selected = [80, 160].map(left => new Rect({ left, top: 120, width: 24, height: 26, strokeWidth: 0 }));
  canvas.add(...selected);
  canvas.setActiveObject(new ActiveSelection(selected, { canvas }));
  await settle();
  const guides = vi.fn();
  Object.defineProperty(canvas.contextTop, "strokeRect", { value: guides, configurable: true });
  const menu = editAction("arrange");
  const safe = "[data-snap=safe]";
  expect(button(safe).getAttribute("aria-pressed")).toBe("false");
  canvas.renderTop();
  expect(guides).not.toHaveBeenCalled();
  for (const enabled of [false, true]) {
    if (enabled) await click(safe);
    guides.mockClear();
    await click(menu);
    expect(document.querySelector(".alignment small")?.textContent).toBe(activeProps().layout.segment(1, 2));
    expect(button("[data-quick=horizontal]").disabled).toBe(false);
    expect(guides).toHaveBeenLastCalledWith(8, 8, 224, 272);
    guides.mockClear();
    await click(menu);
    expect(button(safe).getAttribute("aria-pressed")).toBe(String(enabled));
    if (enabled) expect(guides).toHaveBeenLastCalledWith(8, 8, 464, 272);
    else expect(guides).not.toHaveBeenCalled();
  }
  await click(safe);
  guides.mockClear();
  canvas.renderTop();
  expect(guides).not.toHaveBeenCalled();
});

it("excludes off-paper objects from save formats while keeping the live draft dirty and editable", async () => {
  const objects = [
    { type: "Rect", left: 40, top: 40, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0 },
    { type: "Rect", left: 360, top: 40, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0 },
    { type: "Rect", left: 312, top: 80, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0 },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, title: "Scope draft", canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  expect(canvas.getObjects()).toHaveLength(3);
  const before = CanvasUtils.serializeCanvas(canvas);
  expect(hasUnsavedChanges()).toBe(false);

  await pressEditorButton("Library");
  expect(document.querySelector(".dialog .outside-paper-note")?.textContent)
    .toBe(activeLibrary().outsidePaperNotSaved);
  await click(".dialog .x");
  await saveAndViewLibrary("Scope archive");
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  const saved = LocalStoragePersistence.loadLabels()[0];
  expect(saved.title).toBe("Scope archive");
  // The fully off-paper object is omitted; the crossing object stays complete.
  expect(saved.canvas.objects.map(object => (object as { left: number }).left)).toEqual([40, 312]);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(hasUnsavedChanges()).toBe(true);

  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { copied.push(text); } },
  });
  try {
    await pressEditorButton("Copy link");
    await vi.waitFor(() => expect(copied).toHaveLength(1));
    const encoded = copied[0].split("#load=")[1];
    const json = new TextDecoder().decode(
      await FileUtils.decompressData(FileUtils.base64toBytes(encoded)),
    );
    expect(JSON.parse(json).canvas.objects.map((object: { left: number }) => object.left))
      .toEqual([40, 312]);
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }

  await pressEditorButton("Set current as default");
  await vi.waitFor(() => expect(localStorage.getItem("default_template")).toBeTruthy());
  expect(JSON.parse(localStorage.getItem("default_template")!).canvas.objects
    .map((object: { left: number }) => object.left)).toEqual([40, 312]);

  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:scope");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await pressEditorButton("Export JSON");
  await vi.waitFor(() => expect(url).toHaveBeenCalledOnce());
  const exported = JSON.parse(await (url.mock.lastCall![0] as Blob).text());
  expect(exported.canvas.objects.map((object: { left: number }) => object.left)).toEqual([40, 312]);
  await click(".dialog .x");

  // The existing topbar save dialog carries the same short explanation.
  await click(".save-button");
  expect(document.querySelector(".save-dialog .outside-paper-note")?.textContent)
    .toBe(activeTopbar().outsidePaperNotSaved);
  await click(".save-dialog .dialog-close");

  // A saved draft that still holds off-paper artwork must keep the existing
  // discard warning before New replaces it.
  await click(newLabel);
  expect(document.querySelector(".replace-dialog")).toBeTruthy();
  await click(".replace-secondary");
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);

  // The excluded object remains live and can still be dragged back onto paper;
  // Undo/Redo move it between the temporary and on-paper positions.
  await click('[data-zoom="actual"]');
  const el = canvas.upperCanvasEl;
  const at = canvas.getObjects()[1].getCenterPoint()
    .transform(canvas.viewportTransform).scalarMultiply(canvas.getRetinaScaling());
  const start = contact(9, el, at.x, at.y);
  const end = contact(9, el, at.x - 80, at.y);
  dispatchTouch("touchstart", el, [start], [start]);
  dispatchTouch("touchmove", el, [end], [end]);
  dispatchTouch("touchend", el, [], [end]);
  await settle();
  const draggedLeft = canvas.getObjects()[1].left;
  expect(draggedLeft).toBeLessThan(320);
  expect(canvas.getObjects()).toHaveLength(3);
  expect(hasUnsavedChanges()).toBe(true);
  await click(undo);
  expect(canvas.getObjects()[1].left).toBe(360);
  await click(redo);
  expect(canvas.getObjects()[1].left).toBeCloseTo(draggedLeft, 8);

  // Once the object is on the paper and saved again, the normal clean state
  // returns because the archive now carries every live object.
  await saveAndViewLibrary();
  await vi.waitFor(() => expect(LocalStoragePersistence.loadLabels().length).toBeGreaterThanOrEqual(2));
  const latest = LocalStoragePersistence.loadLabels()
    .find(label => label.canvas.objects.length === 3);
  expect(latest).toBeTruthy();
  await click(".dialog .x");
  expect(hasUnsavedChanges()).toBe(false);
});

it("keeps saved font sources aligned and collects fonts from the paper-scoped content", async () => {
  const { readFileSync } = await import("node:fs");
  const { gzipSync } = await import("node:zlib");
  const { userFonts } = await import("./stores");
  const { syncUserFonts } = await import("./utils/font_utils");
  const bytes = readFileSync("node_modules/@fontsource/archivo/files/archivo-latin-400-normal.woff2");
  const data = gzipSync(bytes).toString("base64");
  const picked = { family: '"Audit Factory"', mimeType: "font/woff2" as const, gzippedDataB64: data };
  const fallback = { ...picked, family: "'Audit Factory'" };
  const outsideFont = { ...picked, family: '"Outside Only"' };
  vi.stubGlobal("FontFace", class {
    constructor(public family: string) {}
    async load() { return this; }
  });
  Object.assign(document.fonts, { add() {}, delete() {} });
  try {
    await userFonts.add(picked);
    await userFonts.add(fallback);
    await userFonts.add(outsideFont);
    const text = "A🙂\r\nBCDE";
    const implicit = { fontFamily: picked.family };
    const otherSource = { ...implicit, labelDeskFontSources: [picked.family, fallback.family] };
    const ranges = [
      { start: 1, end: 3, style: implicit },
      { start: 3, end: 4, style: otherSource },
      { start: 4, end: 5, style: { fontFamily: "Arial", fill: "navy" } },
    ];
    const objects = [
      { type: "Textbox", left: -240, top: 20, width: 80, fontSize: 20,
        text: "OFF", fontFamily: outsideFont.family },
      { type: "Textbox", text, left: 20, top: 20, width: 160,
        fontFamily: "Arial", styles: ranges },
    ];
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(
      JSON.stringify({ ...target, canvas: { ...target.canvas, objects } }),
    );
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await click(discard);
    expect(canvas.getObjects()).toHaveLength(2);
    expect(canvas.item(0).getBoundingRect().left + canvas.item(0).getBoundingRect().width).toBeLessThan(0);

    await click(".save-button");
    const fontBox = document.querySelector<HTMLInputElement>(".save-dialog input[type=checkbox]")!;
    expect(fontBox.checked).toBe(true);
    setSaveName("Font scope");
    await click(".save-dialog .submit");
    await pressEditorButton("Library");
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    const saved = LocalStoragePersistence.loadLabels()[0];
    expect(saved.canvas.objects).toHaveLength(1);
    const pinned = [
      { ...ranges[0], style: { ...implicit, labelDeskFontSources: [picked.family, picked.family] } },
      ...ranges.slice(1),
    ];
    expect(saved.canvas.objects[0]).toMatchObject({ text, styles: pinned });
    expect(saved.fonts?.map(font => font.family).sort()).toEqual([picked.family, fallback.family].sort());
    expect(saved.fonts?.some(font => font.family === outsideFont.family)).toBe(false);
    const plain = () => FileUtils.makeExportedLabel(canvas, target.label, false).canvas.objects[0];
    expect(plain()).toMatchObject({ text, styles: pinned });
    expect(hasUnsavedChanges()).toBe(true);
  } finally {
    localStorage.removeItem("user_fonts");
    userFonts.refresh();
    await syncUserFonts([]);
    vi.unstubAllGlobals();
  }
});

it("keeps a crossing group complete while filtering its fully off-paper child and staying dirty", async () => {
  const inside = new Rect({ left: 60, top: 60, width: 20, height: 18,
    originX: "center", originY: "center", strokeWidth: 0 });
  const outside = new Rect({ left: 360, top: 60, width: 20, height: 18,
    originX: "center", originY: "center", strokeWidth: 0 });
  const group = new Group([inside, outside]);
  const template = ExportedLabelTemplateSchema.parse({
    ...target,
    title: "Group scope",
    canvas: { ...target.canvas, objects: [group.toObject()] },
  });
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const liveGroup = canvas.getObjects()[0] as Group;
  expect(liveGroup.getObjects()).toHaveLength(2);
  expect(hasUnsavedChanges()).toBe(false);

  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  const saved = LocalStoragePersistence.loadLabels()[0];
  const savedGroup = saved.canvas.objects[0] as unknown as { type: string; objects: unknown[] };
  expect(savedGroup.type).toBe("Group");
  expect(savedGroup.objects).toHaveLength(1);
  expect(localStorage.getItem("default_template")).toBeNull();
  expect((canvas.getObjects()[0] as Group).getObjects()).toHaveLength(2);
  expect(hasUnsavedChanges()).toBe(true);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
  await click(".dialog .x");
  await click(newLabel);
  expect(document.querySelector(".replace-dialog")).toBeTruthy();
  await click(".replace-secondary");
  expect((canvas.getObjects()[0] as Group).getObjects()).toHaveLength(2);
});

it("updates and copies an archive with the paper-scoped template while preserving the off-paper draft", async () => {
  const objects = [
    { type: "Rect", left: 40, top: 40, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0 },
    { type: "Rect", left: 360, top: 40, width: 20, height: 20, originX: "center", originY: "center", strokeWidth: 0 },
  ];
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
    ...target, title: "Scope archive", canvas: { ...target.canvas, objects },
  }));
  await pressEditorButton("Library");
  await pressEditorButton("Import label");
  await click(discard);
  const before = CanvasUtils.serializeCanvas(canvas);

  await saveAndViewLibrary();
  await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
  await click(".dialog .x");
  expect(LocalStoragePersistence.loadLabels()).toHaveLength(1);
  expect(LocalStoragePersistence.loadLabels()[0].canvas.objects).toHaveLength(1);
  expect(hasUnsavedChanges()).toBe(true);

  // Update the linked archive through the existing topbar save dialog.
  await click(".save-button");
  expect(document.querySelector(".save-dialog .outside-paper-note")?.textContent)
    .toBe(activeTopbar().outsidePaperNotSaved);
  await click(".save-dialog .submit");
  await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
  await click(".replace-dialog .replace-danger");
  await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
  expect(document.querySelector(".saved-notice")?.textContent)
    .toContain(activeTopbar().outsidePaperNotSaved);
  expect(document.querySelector(".saved-notice")?.textContent).not.toContain(activeLibrary().savedWithChanges);
  expect(LocalStoragePersistence.loadLabels()).toHaveLength(1);
  expect(LocalStoragePersistence.loadLabels()[0].canvas.objects).toHaveLength(1);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(hasUnsavedChanges()).toBe(true);

  // Save a copy as a new archive; the live draft still keeps the off-paper item.
  await click(".save-button");
  await click(".save-dialog .copy");
  await vi.waitFor(() => expect(LocalStoragePersistence.loadLabels()).toHaveLength(2));
  expect(document.querySelector(".save-dialog")).toBeNull();
  expect(LocalStoragePersistence.loadLabels().every(label => label.canvas.objects.length === 1)).toBe(true);
  expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  expect(hasUnsavedChanges()).toBe(true);
});

describe("independent dates and dependent deletion", () => {
  const pair = async () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date(2028, 0, 31, 15, 8, 9).getTime());
    await click('.rail [data-category="time"]');
    await click('.rail [data-tool="date"]');
    const base = canvas.getActiveObject() as TextboxExt;
    await click("#pp-date-summary-1");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-companion")?.checked).toBe(false);
    await click("#pp-date-1-companion");
    const expiry = canvas.getObjects().at(-1) as TextboxExt;
    expect(base).not.toBe(expiry);
    expect(canvas.getActiveObject()).toBe(base);
    return { base, expiry };
  };
  const values = () => calendarPlan(canvas.getObjects(), () => "").entries.map(entry => entry.value);
  const pick = async (object: FabricObject) => {
    canvas.setActiveObject(object);
    await settle();
  };
  const del = async () => {
    focusCanvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    await settle();
  };
  const prompt = () => document.querySelector<HTMLElement>(".replace-dialog");
  const set = async (id: string, v: string) => {
    const el = document.getElementById(id) as HTMLSelectElement;
    el.value = v;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  it("keeps a moved companion and its custom format through uncheck, undo and redo", async () => {
    const { base, expiry } = await pair();
    expect(values()).toEqual(["2028-01-31", "有效期至2028-02-29"]);
    expect(expiry.top).toBeGreaterThan(base.top);
    const position = [base.left, base.top];
    await set("pp-date-2-unit", "year");
    await set("pp-date-2-preset", "到期时间");
    await pick(expiry);
    expiry.set({ left: 100, top: 88, fontSize: 18, fontWeight: "bold" });
    canvas.fire("object:modified", { target: expiry });
    await settle();
    await click("#pp-date-summary-2");
    expect(document.querySelector("#pp-date-2-mode")).toBeNull();
    await set("pp-date-2-format", "YYYYMMDD");
    expect([base.left, base.top]).toEqual(position);
    await pick(base);
    await click("#pp-date-summary-1");
    await chooseCalendarPart("#pp-date-1-date", "2027-03-01");
    expect(values()).toEqual(["2027-03-01", "到期时间20280301"]);
    expect(expiry).toMatchObject({ left: 100, top: 88, fontSize: 18, fontWeight: "bold" });
    const before = CanvasUtils.serializeCanvas(canvas);
    await click("#pp-date-1-companion");
    expect(values()).toEqual(["2027-03-01"]);
    expect(prompt()).toBeNull();
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await click("#pp-date-summary-1");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-companion")!.checked).toBe(true);
    await click(redo);
    expect(values()).toEqual(["2027-03-01"]);
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("keeps the detached result through another check and uncheck", async () => {
    const { base, expiry } = await pair();
    await pick(expiry);
    await click("#pp-date-summary-2");
    await click("#pp-date-2-unlink");
    expect(readCalendarFields(expiry.labelDeskDates)["{date:1}"]).toMatchObject({
      mode: "fixed", date: "2028-02-29", time: "15:08:09", prefix: "有效期至", offset: "0", baseId: "",
    });
    await pick(base);
    await click("#pp-date-summary-1");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-companion")!.checked).toBe(false);
    await click("#pp-date-1-companion");
    await click("#pp-date-1-companion");
    expect(values()).toEqual(["2028-01-31", "有效期至2028-02-29"]);
    expect(canvas.getObjects()).toContain(expiry);
  });

  it("keeps a duplicate independent from the original checkbox and prompts on keyboard delete", async () => {
    const { base, expiry } = await pair();
    await pick(expiry);
    key("c");
    key("v");
    await settle();
    expect(values()).toHaveLength(3);
    const copy = canvas.getActiveObject();
    await pick(base);
    await click("#pp-date-summary-1");
    await click("#pp-date-1-companion");
    expect(canvas.getObjects()).toContain(copy);
    expect(canvas.getObjects()).not.toContain(expiry);
    const before = CanvasUtils.serializeCanvas(canvas);
    await del();
    expect(prompt()?.textContent).toContain("1 个字段");
    await click(".replace-secondary");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await del();
    await click(discard);
    expect(values()).toEqual([undefined]);
    expect(calendarPlan(canvas.getObjects(), () => "").failure?.issue).toBe("link");
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("confirms once at the end of an inline edit and restores the authored data on cancel", async () => {
    const { base } = await pair();
    const before = CanvasUtils.serializeCanvas(canvas);
    for (const confirm of [false, true]) {
      base.enterEditing();
      typeTextInput(base, "X");
      typeTextInput(base, "XYZ");
      expect(prompt()).toBeNull();
      base.exitEditing();
      await settle();
      expect(prompt()?.textContent).toContain("1 个字段");
      await click(confirm ? discard : ".replace-secondary");
      if (!confirm) expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    }
    expect(base.text).toBe("XYZ");
    expect(values()).toEqual([undefined]);
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("retains only the copied pair across documents, not a matching external ID", async () => {
    const { base, expiry } = await pair();
    const primary = base.labelDeskDatePrimary;
    await pick(new ActiveSelection([base, expiry], { canvas }));
    key("c");
    key("v");
    await settle();
    const [copy, linked] = canvas.getActiveObjects();
    expect(copy.labelDeskDatePrimary).toBeTruthy();
    expect(copy.labelDeskDatePrimary).not.toBe(primary);
    expect(copy.labelDeskDateCompanion).toBe(readCalendarFields(linked.labelDeskDates)["{date:1}"].id);
    expect(readCalendarFields(linked.labelDeskDates)["{date:1}"].baseId).toBe(copy.labelDeskDatePrimary);
    await pick(copy);
    await click("#pp-date-summary-3");
    await click("#pp-date-3-companion");
    expect(values()).toEqual(["2028-01-31", "有效期至2028-02-29", "2028-01-31"]);
    await pick(expiry);
    key("c");
    const file = CanvasUtils.serializeCanvas(canvas);
    const fromSameLabel = { ...target, canvas: file };
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(fromSameLabel));
    await pressEditorButton("Library");
    await pressEditorButton("Import label");
    await click(discard);
    expect(canvas.getObjects().some(item => item.labelDeskDatePrimary === primary)).toBe(true);
    key("v");
    await settle();
    const imported = canvas.getActiveObject()!;
    expect(readCalendarFields(imported.labelDeskDates)["{date:1}"].baseId).not.toBe(primary);
    expect(values().at(-1)).toBeUndefined();
    expect(calendarPlan(canvas.getObjects(), () => "").failure?.issue).toBe("link");
  });

  it("warns for downstream fields, cancels an uncheck, excludes both layers of a removed group", async () => {
    const { base, expiry } = await pair();
    await click('.rail [data-category="time"]');
    await click('.rail [data-tool="date"]');
    const more = canvas.getActiveObject()!;
    await click("#pp-date-summary-3");
    document.querySelector<HTMLElement>("#pp-date-3 .calendar-extra summary")!.click();
    await settle();
    await set("pp-date-3-base", readCalendarFields(expiry.labelDeskDates)["{date:1}"].id);
    expect(values()[2]).toBe("2028-02-29");
    await pick(base);
    await click("#pp-date-summary-1");
    await click("#pp-date-1-companion");
    expect(prompt()?.textContent).toContain("1 个字段");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-companion")!.checked).toBe(true);
    await click(".replace-secondary");
    expect(values()).toHaveLength(3);
    await del();
    expect(prompt()?.textContent).toContain("2 个字段");
    await click(".replace-secondary");
    await pick(new ActiveSelection([base, expiry], { canvas }));
    await del();
    expect(prompt()?.textContent).toContain("1 个字段");
    await click(".replace-secondary");
    button('.edit-strip [data-edit="group"]').click();
    await settle();
    expect(canvas.getActiveObject()).toBeInstanceOf(Group);
    await del();
    expect(prompt()?.textContent).toContain("1 个字段");
    await click(discard);
    expect(canvas.getObjects()).toContain(more);
    expect(values()).toEqual([undefined]);
    await click(undo);
    expect(calendarPlan(canvas.getObjects(), () => "").failure).toBeUndefined();
    await pick(new ActiveSelection(canvas.getObjects().filter(o => o instanceof Group || o.labelDeskDatePrimary), { canvas }));
    await del();
    expect(prompt()).toBeNull();
    expect(values()).toEqual([]);
  });

  it("releases ownership after a reassignment even when the user selects the original again", async () => {
    const { base, expiry } = await pair();
    await click('.rail [data-category="time"]');
    await click('.rail [data-tool="time"]');
    const other = canvas.getActiveObject()!;
    await pick(expiry);
    await click("#pp-date-summary-2");
    await set("pp-date-2-base", other.labelDeskDatePrimary!);
    await set("pp-date-2-base", base.labelDeskDatePrimary!);
    await pick(base);
    await click("#pp-date-summary-1");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-companion")!.checked).toBe(false);
    await click("#pp-date-1-companion");
    await click("#pp-date-1-companion");
    expect(canvas.getObjects()).toContain(expiry);
    expect(other.labelDeskDateCompanion).toBeUndefined();
  });

  it("warns on cut, preserves the clipboard on cancel and removes only the confirmed source", async () => {
    const { base, expiry } = await pair();
    Object.defineProperty(document, "execCommand", { configurable: true, value: nativeClipboardCommand });
    await pick(expiry);
    key("c");
    const saved = systemClipboard;
    await pick(base);
    key("x");
    await settle();
    expect(prompt()?.textContent).toContain("1 个字段");
    await click(".replace-secondary");
    expect(systemClipboard).toBe(saved);
    expect(values()).toHaveLength(2);
    key("x");
    await settle();
    await click(discard);
    expect(values()).toEqual([undefined]);
    expect(systemClipboard).not.toBe(saved);
    await click(undo);
    expect(values()).toEqual(["2028-01-31", "有效期至2028-02-29"]);
  });

  it("removes just the companion from a group, respecting the group's lock", async () => {
    const { base, expiry } = await pair();
    const rect = canvas.getObjects().find(o => o.type === "rect")!;
    await pick(new ActiveSelection([rect, expiry], { canvas }));
    button('.edit-strip [data-edit="group"]').click();
    await settle();
    const group = canvas.getActiveObject() as Group;
    expect(group.size()).toBe(2);
    await click('[data-edit="lock"]');
    await pick(base);
    await click(".props .date-link");
    expect(button(".companion-toggle input").disabled).toBe(true);
    await click(undo);
    const [restored, parent] = [canvas.getObjects().find(o => !!o.labelDeskDatePrimary)!, canvas.getObjects().find(o => o instanceof Group) as Group];
    await pick(restored);
    await click(".props .date-link");
    const before = CanvasUtils.serializeCanvas(canvas);
    const sibling = parent.getObjects().find(o => o.type === "rect")!;
    const bounds = sibling.getBoundingRect();
    const matrix = sibling.calcTransformMatrix();
    await click(".companion-toggle input");
    expect(parent.size()).toBe(1);
    expect(parent.item(0)).toBe(sibling);
    expect(sibling.calcTransformMatrix()).toEqual(matrix);
    expect(sibling.getBoundingRect()).toEqual(bounds);
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("keeps independent ownership when normal text follows the date and leaves legacy boxes alone", async () => {
    const { base, expiry } = await pair();
    base.enterEditing();
    base.hiddenTextarea!.setSelectionRange(base.text.length, base.text.length);
    const input = base.hiddenTextarea!;
    input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: " batch" }));
    input.value += " batch";
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: " batch" }));
    base.exitEditing();
    await settle();
    expect(prompt()).toBeNull();
    expect(values()).toHaveLength(2);
    await pick(expiry);
    await del();
    await pick(base);
    await click("#pp-date-summary-1");
    expect(document.querySelector<HTMLInputElement>("#pp-date-1-companion")!.checked).toBe(false);
    expect(base.text).toBe("{date:1} batch");
    delete base.labelDeskDatePrimary;
    canvas.fire("object:modified", { target: base });
    await settle();
    expect(document.querySelector("#pp-date-1-companion")).toBeNull();
    expect(values()).toEqual(["2028-01-31"]);
  });

  it.each([["qrcode", "#pp-qt"], ["barcode", "#pp-bt"]])("guards the %s content editor at commit, with cancel and undo", async (tool, id) => {
    await click('[data-tool="' + tool + '"]');
    const code = canvas.getActiveObject() as QRCode | Barcode;
    await click("#pp-date-time");
    await click('.props [data-date-option="date"]');
    await click("#pp-date-summary-1");
    const expiry = [...document.querySelectorAll<HTMLButtonElement>("#pp-date-1 button")]
      .find(el => el.textContent!.trim() === calendarText.zh_cn.appendLinked)!;
    expiry.click();
    await settle();
    const before = CanvasUtils.serializeCanvas(canvas);
    const text = code.text;
    for (const confirm of [false, true]) {
      const input = document.querySelector<HTMLTextAreaElement>(id)!;
      input.focus();
      const start = input.value.indexOf("{date:1}");
      input.setSelectionRange(start, start + 8);
      input.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "deleteContentBackward" }));
      input.setRangeText("", start, start + 8, "start");
      expect(input.selectionEnd).toBe(start);
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
      await settle();
      expect(prompt()).toBeNull();
      input.blur();
      await settle();
      expect(prompt()?.textContent).toContain("1 个字段");
      expect(code.text).toBe(text);
      await click(confirm ? discard : ".replace-secondary");
      if (!confirm) expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    }
    expect(values()).toEqual([undefined]);
    expect(code.text).toBe(text.replace("{date:1}", ""));
    await click(undo);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });
});

describe("linked calendar content", () => {
  const choose = async (selector: string, value: string) => {
    const control = document.querySelector<HTMLSelectElement>(selector)!;
    expect([...control.options].some(option => option.value === value && !option.disabled), selector).toBe(true);
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const extra = async () => {
    const details = document.querySelector<HTMLDetailsElement>(".calendar-extra")!;
    if (!details.open) details.querySelector("summary")!.click();
    await settle();
  };
  const append = async (n: number) => {
    await click("#pp-date-" + n + "-append");
  };
  const insert = async () => {
    const variables = document.querySelector<HTMLDetailsElement>(".props .variables");
    if (variables && !variables.open) variables.querySelector("summary")!.click();
    await settle();
    await click("#pp-date-time");
    await click('.props [data-date-option="date"]');
    await click('.props .date-link:last-of-type');
  };
  const output = () => {
    const now = capturePrintTime();
    const objects = canvas.getObjects();
    const plan = calendarPlan(objects, now);
    return objects.filter(o => o.labelDeskDates).map(o =>
      printContent(o, (o as TextboxExt).text, undefined, now, 0, undefined, plan.values.get(o)));
  };

  it("keeps the two codes independent of the checkbox and reverts an edit across the label in one step", async () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date(2027, 0, 1, 23, 59, 55).getTime());
    await click('.rail [data-category="time"]');
    await click('.rail [data-tool="date"]');
    const source = canvas.getActiveObject()!;
    await click("#pp-date-summary-1");
    await extra();
    expect(document.querySelector("#pp-date-1-base")).toBeNull();
    await choose("#pp-date-1-preset", "生产日期");
    await click("#pp-date-1-companion");
    await choose("#pp-date-2-unit", "year");
    for (const [kind, number, content, format] of [
      ["qrcode", 3, "1001", "YYYYMMDD"], ["barcode", 5, "A001", "YYMMDD"],
    ] as const) {
      await click('[data-tool="' + kind + '"]');
      const object = canvas.getActiveObject() as QRCode | Barcode;
      object.set("text", content);
      canvas.fire("object:modified", { target: object });
      await settle();
      if (kind === "qrcode") await choose("#pp-qr-mode", "Numeric");
      else await choose("#pp-be", "CODE128");
      await insert();
      const id = "#pp-date-" + number;
      await choose(id + "-format", format);
      await extra();
      expect(document.querySelector(id + "-base")!.textContent).toContain("生产日期2027-01-01");
      await choose(id + "-base", source.labelDeskDatePrimary!);
      const first = readCalendarFields(object.labelDeskDates)["{date:1}"];
      expect(first).toMatchObject({ mode: "linked", offset: "0", unit: "day", prefix: "", format });
      const count = canvas.getObjects().length;
      await append(number);
      expect(canvas.getObjects()).toHaveLength(count);
      expect(object.text).toBe(content + "{date:1}{date:2}");
      const second = readCalendarFields(object.labelDeskDates)["{date:2}"];
      expect(second).toMatchObject({ mode: "linked", baseId: first.id, offset: "1", unit: "month", prefix: "", format });
      await choose("#pp-date-" + (number + 1) + "-unit", "year");
    }
    const original = ["生产日期2027-01-01", "有效期至2028-01-01", "10012027010120280101", "A001270101280101"];
    expect(output()).toEqual(original);
    canvas.setActiveObject(source);
    await settle();
    await click("#pp-date-summary-1");
    expect(document.querySelector("#pp-date-1-base")).toBeNull();
    await chooseCalendarPart("#pp-date-1-date", "2028-02-29");
    expect(output()).toEqual(["生产日期2028-02-29", "有效期至2029-02-28", "10012028022920290228", "A001280229290228"]);
    await click(undo);
    expect(output()).toEqual(original);
    await click("#pp-date-summary-1");
    await click("#pp-date-1-companion");
    expect(output()).toEqual([original[0], ...original.slice(2)]);
    await click("#pp-date-1-remove");
    expect(document.querySelector(".replace-dialog p")?.textContent).toContain("4 个字段");
    await click(".replace-secondary");
    expect(output()).toEqual([original[0], ...original.slice(2)]);
  });

  it("appends multiple unprefixed linked dates, preserves the full base time and excludes descendants", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 31, 23, 35, 1).getTime());
    await click('[data-tool="text"]');
    const box = canvas.getActiveObject() as TextboxExt;
    await insert();
    await choose("#pp-date-1-format", "HHmmss");
    await extra();
    await choose("#pp-date-1-preset", "生产日期");
    await click("#pp-date-1-mode");
    await append(1);
    await choose("#pp-date-2-unit", "hour");
    await choose("#pp-date-2-format", "YYYYMMDDHHmmss");
    await click("#pp-date-summary-1");
    await append(1);
    expect(box.text).toBe("Text{date:1}{date:2}{date:3}");
    expect(output()).toEqual(["Text生产日期23350120270101003501233501"]);
    await click("#pp-date-summary-1");
    expect(document.querySelector("#pp-date-1-base")).toBeNull();
    await click("#pp-date-summary-2");
    await click("#pp-date-2-unlink");
    clock.mockReturnValue(new Date(2027, 1, 28, 10, 11, 12).getTime());
    expect(output()).toEqual(["Text生产日期10111220270101003501101112"]);
    await click("#pp-date-2-remove");
    expect(box.text).toBe("Text{date:1}{date:3}");
    expect(output()).toEqual(["Text生产日期101112101112"]);
  });
});

describe("editor QR date examples", () => {
  const at = (h: number, m: number, s: number) => new Date(2026, 11, 29, h, m, s).getTime();
  const toast = () => document.querySelector<HTMLElement>(".qr-notice");
  const warning = () => document.querySelector<HTMLElement>(".props .sec .font-warning[role=status]");
  const choose = async (id: string, value: string) => {
    const field = document.querySelector<HTMLSelectElement>(id)!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const numeric = async () => {
    await click('[data-tool="qrcode"]');
    const code = canvas.getActiveObject() as QRCode;
    code.set("text", "00");
    canvas.fire("object:modified", { target: code });
    await settle();
    await choose("#pp-qr-mode", "Numeric");
    return code;
  };
  const insertClock = async () => {
    await click("#pp-date-time");
    await click('.props [data-date-option="time"]');
    await click("#pp-date-summary-1");
    await click("#pp-date-1-mode");
  };
  const value = () => document.querySelector("#pp-date-summary-1 bdi")?.textContent;

  it("keeps a single example through selection, transforms and unrelated edits, and renews it on changes and history", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(at(0, 5, 8));
    const code = await numeric();
    await insertClock();
    expect(value()).toBe("000508");
    clock.mockReturnValue(at(1, 2, 3));
    await choose("#pp-qr-level", "H");
    await choose("#pp-qr-version", "3");
    code.set({ left: 150, top: 90, angle: 90 });
    canvas.fire("object:modified", { target: code });
    await settle();
    expect(value()).toBe("000508");
    await click('[data-tool="text"]');
    canvas.setActiveObject(code);
    await settle();
    expect(value()).toBe("000508");
    await click("#pp-date-summary-1");
    await choose("#pp-date-1-format", "YYYYMMDDHHmmss");
    expect(value()).toBe("20261229010203");
    clock.mockReturnValue(at(1, 8, 30));
    await click(undo);
    expect(value()).toBe("010830");
    clock.mockReturnValue(at(1, 12, 1));
    await click(redo);
    expect(value()).toBe("20261229011201");
    expect(warning()).toBeNull();
  });

  it("distinguishes confirmed time, literal and dt column occurrences without turning a column into a clock", async () => {
    for (const [choice, valid] of [["%", true], ["!", false], ["+", false], ["*", false], ["%", true]] as const) {
      const code = new QRCode({ text: "{dt|HHmmss}", mode: "Numeric", width: 84, height: 84 });
      code.labelDeskCsvBindings = choice + code.text;
      canvas.add(code);
      canvas.setActiveObject(code);
      canvas.fire("object:modified", { target: code });
      await settle();
      expect(!warning(), choice).toBe(valid);
    }
  });

  it.each(["sequence", "column", "numeric text"])("reports definite date errors even beside %s, without guessing row data", async kind => {
    const code = new QRCode({ text: kind === "column" ? "{sku}" : "01", mode: "Numeric", width: 84, height: 84 });
    if (kind === "column") code.labelDeskCsvBindings = "+{sku}";
    if (kind === "sequence") expect(appendSequenceVariable(code)).toBe(true);
    const marker = appendCalendarField(code, "", "HHmmss")!;
    readCalendarFields(code.labelDeskDates)[marker].time = "14:05:08";
    canvas.add(code);
    canvas.setActiveObject(code);
    canvas.fire("object:modified", { target: code });
    await settle();
    const original = code.text;
    const clickCode = () => canvas.fire("mouse:up", { e: new MouseEvent("mouseup"), target: code, isClick: true } as never);
    clickCode();
    await settle();
    expect(toast()).toBeNull();
    await click("#pp-date-summary-1");
    await choose("#pp-date-1-format", "HH:mm:ss");
    expect(toast()?.textContent).toContain("HHmmss");
    await choose("#pp-date-1-format", "HHmmss");
    expect(toast()).toBeNull();
    await choose("#pp-date-1-format", "HH:mm");
    expect(toast()?.textContent).toMatch(/HHmm(?!ss)/);
    await choose("#pp-date-1-format", "HHmm");
    clickCode();
    await settle();
    expect(toast()).toBeNull();
    expect(code.text).toBe(original);
    expect(code.mode).toBe("Numeric");
  });

  it("directs a numeric separator in a prefix or adjacent literal to the content, not the selected format", async () => {
    const code = await numeric();
    await insertClock();
    await choose("#pp-date-1-format", "YYYYMMDD");
    document.querySelector<HTMLElement>(".calendar-extra summary")!.click();
    await settle();
    await choose("#pp-date-1-preset", "custom");
    const prefix = document.querySelector<HTMLInputElement>("#pp-date-1-prefix")!;
    const change = async (next: string) => {
      prefix.value = next;
      prefix.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    };
    await change("1-");
    expect(toast()?.textContent).toContain("前缀");
    expect(toast()?.textContent).not.toContain("YYYYMMDD");
    await change("1");
    expect(toast()).toBeNull();
    const input = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
    input.focus();
    input.value = code.text + ":";
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    input.blur();
    await settle();
    expect(toast()?.textContent).toContain("内容");
    expect(toast()?.textContent).not.toContain("HHmm");
    expect(code.text).toBe("00{date:1}:");
  });

  it("shows a single actionable message on commit or click, clears on fix and never changes focus", async () => {
    const code = await numeric();
    await insertClock();
    const format = document.querySelector<HTMLSelectElement>("#pp-date-1-format")!;
    format.focus();
    await choose("#pp-date-1-format", "HH:mm:ss");
    expect(warning()?.textContent).toBe(qrText.zh_cn.numeric);
    expect(toast()?.textContent).toContain("HHmmss");
    expect(document.activeElement).toBe(format);
    await choose("#pp-date-1-format", "YYYY-MM-DD");
    expect(toast()?.textContent).toContain("YYYYMMDD");
    expect(document.querySelectorAll(".qr-notice")).toHaveLength(1);
    await choose("#pp-date-1-format", "YYYYMMDD");
    expect(toast()).toBeNull();
    expect(warning()).toBeNull();
    const content = document.querySelector<HTMLTextAreaElement>("#pp-qt")!;
    content.focus();
    content.value = "BAD";
    content.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    await settle();
    expect(toast()).toBeNull();
    content.blur();
    await settle();
    expect(toast()?.textContent).toContain("0–9");
    expect(code.text).toBe("BAD");
    await click(undo);
    expect(toast()).toBeNull();
    await click(redo);
    const target = canvas.getActiveObject()!;
    const gesture = (isClick: boolean) => canvas.fire("mouse:up", { e: new MouseEvent("mouseup"), target, isClick } as never);
    gesture(false);
    await settle();
    expect(toast()).toBeNull();
    gesture(true);
    await settle();
    expect(toast()?.textContent).toContain("0–9");
  });
});

describe("desktop save picker exports", () => {
  type PickerOptions = {
    suggestedName: string;
    types: Array<{ accept: Record<string, string[]> }>;
  };

  const installPicker = (implementation: (options: PickerOptions) => Promise<unknown>) => {
    const picker = vi.fn(implementation);
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      writable: true,
      value: picker,
    });
    return picker;
  };

  const fakeHandle = (failure?: "create" | "write" | "close") => {
    const writes: Blob[] = [];
    const write = vi.fn(async (data: Blob) => {
      if (failure === "write") throw new Error("write exploded");
      writes.push(data);
    });
    const close = vi.fn(async () => {
      if (failure === "close") throw new Error("close exploded");
    });
    const abort = vi.fn(async () => {});
    const createWritable = vi.fn(async () => {
      if (failure === "create") throw new Error("create exploded");
      return { write, close, abort };
    });
    return { createWritable, write, close, abort, writes };
  };

  const savedArchive = (title = "Picker Backup", timestamp = 4244) => ({
    canvas: {
      version: "7.4.0",
      objects: [{ type: "Rect", left: 4, top: 4, width: 10, height: 6 }],
    },
    label: { printDirection: "left", dpmm: 8, size: { width: 240, height: 96 } },
    title,
    timestamp,
    csvTemplateVersion: 2,
    csv: { data: "SKU\nA1" },
  });

  const cardFor = async (title: string) => {
    await pressEditorButton("Library");
    const card = await vi.waitFor(() => {
      const node = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
        .find(element => element.textContent?.includes(title));
      expect(node).toBeTruthy();
      return node!;
    });
    return card;
  };

  afterEach(() => {
    Reflect.deleteProperty(window, "showSaveFilePicker");
  });

  it("opens the current JSON picker synchronously and writes the label bytes", async () => {
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const before = CanvasUtils.serializeCanvas(canvas);
    const beforeObjects = canvas.getObjects().map(object => object.type);

    await pressEditorButton("Library");
    await click(".dialog .export-trigger");
    const item = button('[data-library-more="export-json"]');
    item.click();
    if (picker.mock.calls.length === 0) {
      expect(document.querySelector(".attachment-dialog .primary")).toBeTruthy();
      document.querySelector<HTMLButtonElement>(".attachment-dialog .primary")!.click();
    }
    // Picker is opened before the first await of the click call chain.
    expect(picker).toHaveBeenCalledOnce();
    const options = picker.mock.calls[0][0] as PickerOptions;
    expect(options.suggestedName).toMatch(/^label_\d+\.json$/);
    expect(options.types).toEqual([{ accept: { "application/json": [".json"] } }]);

    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    await settle();
    expect(handle.writes).toHaveLength(1);
    const written = JSON.parse(await handle.writes[0].text());
    expect(written.canvas.objects.map((object: { type: string }) => object.type.toLowerCase())).toEqual(beforeObjects);
    expect(written.id).toBeUndefined();
    expect(written.storageRaw).toBeUndefined();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".dialog .notice")).toBeNull();
  });

  it("opens the PNG picker synchronously before encoding and writes the PNG bytes", async () => {
    const handle = fakeHandle();
    const order: string[] = [];
    const picker = installPicker(async (options) => {
      order.push("picker");
      expect(options.suggestedName).toMatch(/^(Untitled|label_\d+|[^/]+)\.png$/);
      expect(options.types).toEqual([{ accept: { "image/png": [".png"] } }]);
      return handle;
    });
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
      order.push("toBlob");
      callback(new Blob(["picked-png"], { type: "image/png" }));
    });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const before = CanvasUtils.serializeCanvas(canvas);
    const active = canvas.getActiveObject();

    await pressEditorButton("Library");
    await click(".dialog .export-trigger");
    button('[data-library-more="export-png"]').click();
    expect(picker).toHaveBeenCalledOnce();
    expect(order).toEqual(["picker"]);

    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    await settle();
    expect(order).toEqual(["picker", "toBlob"]);
    expect(handle.writes).toHaveLength(1);
    expect(handle.writes[0].type).toBe("image/png");
    expect(await handle.writes[0].text()).toBe("picked-png");
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(canvas.getActiveObject()).toBe(active);
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".dialog .notice")).toBeNull();
  });

  it("opens the backup picker synchronously before loading the stored archive and leaves the editor untouched", async () => {
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive()));
    const handle = fakeHandle();
    const order: string[] = [];
    const originalLoad = LocalStoragePersistence.loadLabelForBackup.bind(LocalStoragePersistence);
    const load = vi.spyOn(LocalStoragePersistence, "loadLabelForBackup")
      .mockImplementation((id, raw) => {
        order.push("load");
        return originalLoad(id, raw);
      });
    const picker = installPicker(async (options) => {
      order.push("picker");
      expect(options).toEqual({
        suggestedName: "Picker Backup.json",
        types: [{ accept: { "application/json": [".json"] } }],
      });
      return handle;
    });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const card = await cardFor("Picker Backup");
    const before = CanvasUtils.serializeCanvas(canvas);
    const chipBefore = chip();

    card.querySelector<HTMLButtonElement>("button.backup")!.click();
    expect(picker).toHaveBeenCalledOnce();
    expect(order).toEqual(["picker"]);

    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    await settle();
    expect(order).toEqual(["picker", "load"]);
    expect(load).toHaveBeenCalledOnce();
    expect(handle.writes).toHaveLength(1);
    const written = JSON.parse(await handle.writes[0].text());
    expect(written).toMatchObject({
      title: "Picker Backup",
      timestamp: 4244,
      csv: savedArchive().csv,
    });
    expect(written.id).toBeUndefined();
    expect(written.storageRaw).toBeUndefined();
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(chip()).toBe(chipBefore);
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".dialog .notice")).toBeNull();
  });

  it("stops a cancelled backup picker without loading, downloading, or reporting", async () => {
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive()));
    const load = vi.spyOn(LocalStoragePersistence, "loadLabelForBackup");
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const picker = installPicker(async () => {
      throw new DOMException("cancelled", "AbortError");
    });
    const card = await cardFor("Picker Backup");

    card.querySelector<HTMLButtonElement>("button.backup")!.click();
    expect(picker).toHaveBeenCalledOnce();
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".dialog .notice")).toBeNull();
    expect(document.querySelector("[data-download-fallback-notice]")).toBeNull();
  });

  it("reports a changed archive without touching the chosen target", async () => {
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive("Original backup")));
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const card = await cardFor("Original backup");
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive("Updated backup")));

    card.querySelector<HTMLButtonElement>("button.backup")!.click();
    expect(picker).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(document.querySelector(".dialog .error")?.textContent)
      .toBe(libraryText.zh_cn.backupChanged));
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(handle.writes).toEqual([]);
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(document.querySelector("[data-download-fallback-notice]")).toBeNull();
  });

  it("reports a chosen-location backup write failure without a duplicate download", async () => {
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive()));
    const handle = fakeHandle("write");
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const card = await cardFor("Picker Backup");

    card.querySelector<HTMLButtonElement>("button.backup")!.click();
    expect(picker).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(document.querySelector(".dialog .error")?.textContent)
      .toBe(libraryText.zh_cn.backupFailed("write exploded")));
    expect(handle.abort).toHaveBeenCalledOnce();
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(document.querySelector(".dialog .notice")).toBeNull();
    expect(document.querySelector("[data-download-fallback-notice]")).toBeNull();
    expect(document.querySelector("[data-web-save-late-notice]")).toBeNull();
  });

  it("shows a late backup write failure globally after the library closes", async () => {
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive()));
    let rejectClose!: (reason?: unknown) => void;
    const abort = vi.fn(async () => {});
    const close = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectClose = reject; }));
    const write = vi.fn(async () => {});
    const createWritable = vi.fn(async () => ({ write, close, abort }));
    const handle = { createWritable, write, close, abort };
    installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const card = await cardFor("Picker Backup");

    card.querySelector<HTMLButtonElement>("button.backup")!.click();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    button(".dialog .dialog-close").click();
    await settle();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    rejectClose(new DOMException("network drive disconnected", "NotReadableError"));
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>("[data-web-save-late-notice]")?.textContent?.trim())
      .toBe(webSaveFailedMessage(
        "zh_cn",
        { kind: "library-backup", title: "Picker Backup" },
        "NotReadableError: network drive disconnected",
      )));
    expect(abort).toHaveBeenCalledOnce();
    expect(createUrl).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
  });

  it("does not show a late alert for a backup read failure after the library closes", async () => {
    localStorage.setItem("saved_label_4244_0_archive", JSON.stringify(savedArchive()));
    let rejectLoad!: (reason?: unknown) => void;
    const pendingLoad = new Promise<never>((_resolve, reject) => { rejectLoad = reject; });
    const load = vi.spyOn(LocalStoragePersistence, "loadLabelForBackup")
      .mockReturnValue(pendingLoad as never);
    const handle = fakeHandle();
    installPicker(async () => handle);
    const card = await cardFor("Picker Backup");

    card.querySelector<HTMLButtonElement>("button.backup")!.click();
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    button(".dialog .dialog-close").click();
    await settle();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    rejectLoad(new Error("storage read exploded"));
    await settle();
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(document.querySelector("[data-web-save-late-notice]")).toBeNull();
  });

  it("shows a bilingual floating notice after the ordinary fallback download starts", async () => {
    Reflect.deleteProperty(window, "showSaveFilePicker");
    const downloads: Blob[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return `blob:fallback-${downloads.length}`;
    });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await pressEditorButton("Library");
    await click(".dialog .export-trigger");
    button('[data-library-more="export-json"]').click();
    if (document.querySelector(".attachment-dialog .primary")) {
      await click(".attachment-dialog .primary");
    }
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    await settle();
    expect(anchorClick).toHaveBeenCalledOnce();
    expect(createUrl).toHaveBeenCalledOnce();
    const notice = document.querySelector<HTMLElement>("[data-download-fallback-notice]");
    expect(notice?.textContent?.trim()).toBe(downloadFallbackMessage("zh_cn"));
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.getAttribute("aria-live")).toBe("polite");
    expect(notice?.getAttribute("aria-atomic")).toBe("true");
    expect(notice?.getAttribute("lang")).toBe("zh-CN");
    expect(document.querySelector(".dialog .error")).toBeNull();

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    const english = document.querySelector<HTMLElement>("[data-download-fallback-notice]");
    expect(english?.textContent?.trim()).toBe(downloadFallbackMessage("en"));
    expect(english?.getAttribute("lang")).toBe("en");
  });

  it("falls back to the ordinary download and notice when the picker rejects opening", async () => {
    installPicker(async () => {
      throw new DOMException("blocked", "NotAllowedError");
    });
    const downloads: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return `blob:fallback-${downloads.length}`;
    });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await pressEditorButton("Library");
    await click(".dialog .export-trigger");
    button('[data-library-more="export-json"]').click();
    if (document.querySelector(".attachment-dialog .primary")) {
      await click(".attachment-dialog .primary");
    }
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    await vi.waitFor(() => expect(document.querySelector("[data-download-fallback-notice]")).toBeTruthy());
    expect(anchorClick).toHaveBeenCalledOnce();
    expect(downloads[0].type).toBe("application/json");
    expect(document.querySelector(".dialog .error")).toBeNull();
  });
});
