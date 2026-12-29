// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { EditorSelection } from "./fabric-object/editor_selection";
import { CanvasUtils } from "./utils/canvas_utils";
import { setObjectLocked } from "./utils/layer_utils";
import { FileUtils } from "./utils/file_utils";
import { inspectPdfOutput, selectPdfPageCanvas, type PdfPageMeta } from "$/utils/pdf_output";
import type { FabricJson } from "$/types";
import { pdfPageActionText } from "$/locale/pdf_page_actions";
import { canvasMenuText } from "$/locale/canvas_menu";
import { pdfOutputText } from "$/locale/pdf_output";
import { topbarText } from "$/locale/topbar";
import { libraryText } from "$/locale/library";

let app: ReturnType<typeof mount>;
let canvas: CustomCanvas;
let systemClipboard: DataTransfer;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const types = () => canvas.getObjects().map(object => object.type);
const undoButton = () => document.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!;
const redoButton = () => document.querySelector<HTMLButtonElement>('[aria-label="Redo"]')!;
const pageBar = () => document.querySelector<HTMLElement>("[data-pdf-page-bar]")!;
const pageChips = () =>
  [...pageBar().querySelectorAll<HTMLButtonElement>("[data-pdf-page-button]")];
const notice = () => document.querySelector<HTMLElement>(".pdf-page-action-notice");
const dismissNotice = async () => {
  const button = notice()?.querySelector<HTMLButtonElement>(".startup-dismiss");
  if (button) button.click();
  await settle();
};
const pageSrc = (page: number) =>
  `data:image/png;base64,${Buffer.from(`PDFPAGE-${page}`).toString("base64")}`;

const meta = (
  pageId: string,
  sourcePage: number,
  order: number,
  fileName = "doc.pdf",
  importId = "import-1",
): PdfPageMeta => ({
  version: 1,
  pageId,
  sourcePage,
  sourcePageCount: 2,
  order,
  fileName,
  importId,
});

const pdfPageImage = (
  label: { width: number; height: number },
  page: number,
  pageMeta: PdfPageMeta,
) => {
  const image = new fabric.FabricImage(
    { src: pageSrc(page), naturalWidth: label.width, naturalHeight: label.height } as unknown as HTMLImageElement,
    {
      width: label.width,
      height: label.height,
      left: 0,
      top: 0,
      originX: "left",
      originY: "top",
      scaleX: 1,
      scaleY: 1,
    },
  ) as fabric.FabricImage & { labelDeskPdfPage?: PdfPageMeta };
  image.labelDeskPdfPage = pageMeta;
  return image;
};

const mockImageRestore = () => {
  vi.spyOn(fabric.FabricImage, "fromObject").mockImplementation(async serialized => {
    const saved = serialized as unknown as {
      src: string;
      width: number;
      height: number;
      left: number;
      top: number;
      scaleX: number;
      scaleY: number;
      originX: fabric.TOriginX;
      originY: fabric.TOriginY;
      labelDeskPdfPage?: unknown;
    };
    const image = new fabric.FabricImage(
      { src: saved.src, naturalWidth: saved.width, naturalHeight: saved.height } as unknown as HTMLImageElement,
      {
        width: saved.width,
        height: saved.height,
        left: saved.left,
        top: saved.top,
        scaleX: saved.scaleX,
        scaleY: saved.scaleY,
        originX: saved.originX,
        originY: saved.originY,
      },
    );
    if (saved.labelDeskPdfPage !== undefined) {
      (image as unknown as { labelDeskPdfPage?: unknown }).labelDeskPdfPage = saved.labelDeskPdfPage;
    }
    return image;
  });
};

async function seedPagedCanvas() {
  const label = canvas.getLabelCrop();
  canvas.discardActiveObject();
  canvas.remove(...canvas.getObjects());
  const firstName = meta("p1", 1, 1);
  const secondName = meta("p2", 2, 2);
  const page1 = pdfPageImage(label, 1, firstName);
  const page2 = pdfPageImage(label, 2, secondName);
  const rect = new fabric.Rect({
    left: 12, top: 10, originX: "left", originY: "top",
    width: 24, height: 18, fill: "#000000", strokeWidth: 0,
  });
  const text = new fabric.Textbox("Shared", {
    left: 150, top: 24, width: 60, fontSize: 14,
  });
  canvas.add(page1, page2, rect, text);
  canvas.fire("object:modified", { target: rect });
  await settle();
  expect(pageChips()).toHaveLength(2);
  expect(inspectPdfOutput(CanvasUtils.serializeCanvas(canvas))).toMatchObject({ paged: true, issues: [] });
  return { page1, page2, rect, text, label };
}

async function selectOnly(objects: fabric.FabricObject[]) {
  canvas.discardActiveObject();
  const active = objects.length === 1 ? objects[0] : new EditorSelection(objects, { canvas });
  canvas.setActiveObject(active);
  canvas.fire("selection:created", { selected: objects });
  canvas.renderAll();
  await settle();
}

function key(letter: string, options: { shift?: boolean } = {}) {
  const event = new KeyboardEvent("keydown", {
    key: letter,
    ctrlKey: true,
    shiftKey: Boolean(options.shift),
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  if (event.defaultPrevented) return;
  if (letter === "c" || letter === "x") {
    const payload = new DataTransfer();
    const clipboardEvent = new ClipboardEvent(letter === "c" ? "copy" : "cut", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(clipboardEvent, "clipboardData", { value: payload });
    window.dispatchEvent(clipboardEvent);
    if (clipboardEvent.defaultPrevented && payload.types.length > 0) systemClipboard = payload;
  } else if (letter === "v") {
    const clipboardEvent = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(clipboardEvent, "clipboardData", { value: systemClipboard });
    window.dispatchEvent(clipboardEvent);
  }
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

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("locale", "en");
  configureFabric();
  systemClipboard = new DataTransfer();
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: (command: string) => {
      if (command === "paste") {
        const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: systemClipboard });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      }
      if (command !== "copy" && command !== "cut") return false;
      const payload = new DataTransfer();
      const event = new ClipboardEvent(command, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: payload });
      document.body.dispatchEvent(event);
      if (event.defaultPrevented && payload.types.length > 0) systemClipboard = payload;
      return event.defaultPrevented;
    },
  });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({
      canvas: this,
      save() {},
      restore() {},
      transform() {},
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
    }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    canvas = this;
    return setPadding.call(this, padding);
  });
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
});

afterEach(async () => {
  await unmount(app);
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  Reflect.deleteProperty(document, "execCommand");
});

describe("paged PDF background editing protection", () => {
  it("selects the edited off-paper PDF page and visible unlocked shared objects, never the print fallback", async () => {
    const { page1, page2, rect, text, label } = await seedPagedCanvas();
    page1.set({ left: label.width + 200 });
    canvas.fire("object:modified", { target: page1 });
    await settle();
    expect(pageChips().map(b => b.dataset.pdfSourcePage)).toEqual(["2"]);
    const layers: fabric.FabricObject[] = [page1, page2, rect, text];
    const selected = async () => {
      key("a");
      await settle();
      return canvas.getActiveObjects().map(o => layers.indexOf(o));
    };
    expect(await selected()).toEqual([0, 2, 3]);
    canvas.discardActiveObject();
    rect.visible = false;
    setObjectLocked(text, true);
    expect(await selected()).toEqual([0]);
    pageChips()[0].click();
    await settle();
    expect(await selected()).toEqual([1]);
    expect(page2.left).toBe(0);
  });

  it("refuses grouping a page background from the shortcut, menu and properties panel before changing the label", async () => {
    const initialTypes = types();
    await seedPagedCanvas();
    const before = CanvasUtils.serializeCanvas(canvas);
    const historyBefore = { undo: undoButton().disabled, redo: redoButton().disabled };

    key("a");
    await settle();
    expect(canvas.getActiveObjects()).toHaveLength(3);
    key("g");
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(inspectPdfOutput(CanvasUtils.serializeCanvas(canvas))).toMatchObject({
      paged: true, issues: [], pages: [{ sourcePage: 1 }, { sourcePage: 2 }],
    });
    expect(canvas.getActiveObjects()).toHaveLength(3);
    expect(notice()?.textContent).toContain(pdfPageActionText.en.group);
    expect(pageBar().querySelector(".pdf-recover")).toBeNull();
    expect(notice()?.textContent).not.toMatch(/recover|恢复|ordinary layer|普通图层|clipboard|剪贴板/i);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);

    // The notice follows the live interface language.
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.zh_cn.group);
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.group);
    await dismissNotice();
    expect(notice()).toBeNull();

    // The context menu and edit toolbar share the same guarded entry.
    await openCanvasMenu();
    canvasMenuButton(canvasMenuText.en.group).click();
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(notice()?.textContent).toContain(pdfPageActionText.en.group);
    expect(canvas.getActiveObjects()).toHaveLength(3);
    await dismissNotice();

    const toolbarGroup = document.querySelector<HTMLButtonElement>(".edit-strip .group-btn");
    expect(toolbarGroup).toBeTruthy();
    toolbarGroup!.click();
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(notice()?.textContent).toContain(pdfPageActionText.en.group);
    await dismissNotice();

    // No blocked attempt added a history step: one Undo returns to the seed state.
    undoButton().click();
    await settle();
    expect(types()).toEqual(initialTypes);
    mockImageRestore();
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual(["image", "image", "rect", "textbox"]));
    await settle();
    expect(inspectPdfOutput(CanvasUtils.serializeCanvas(canvas))).toMatchObject({
      paged: true, issues: [], pages: [{ sourcePage: 1 }, { sourcePage: 2 }],
    });
  });

  it("keeps ordinary shared grouping, paging, shared overlays and undo/redo working", async () => {
    const { rect, text } = await seedPagedCanvas();
    mockImageRestore();
    await selectOnly([rect, text]);
    expect(document.querySelector(".edit-strip .group-btn")).toBeTruthy();

    key("g");
    await settle();
    expect(notice()).toBeNull();
    expect(types()).toEqual(["image", "image", "group"]);
    const grouped = CanvasUtils.serializeCanvas(canvas);
    const info = inspectPdfOutput(grouped);
    expect(info).toMatchObject({ paged: true, issues: [] });
    expect(info.pages.map(page => page.sourcePage)).toEqual([1, 2]);
    for (const page of info.pages) {
      const selected = selectPdfPageCanvas(grouped, page.pageId);
      expect(selected.objects.map(node => (node as { type: string }).type)).toEqual(["Image", "Group"]);
    }

    undoButton().click();
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual(["image", "image", "group"]));
    await settle();
    expect(inspectPdfOutput(CanvasUtils.serializeCanvas(canvas))).toMatchObject({ paged: true, issues: [] });
  });

  it("refuses duplicating, copying and cutting a page background or a mixed selection without page gain or draft loss", async () => {
    const { page1 } = await seedPagedCanvas();
    const before = CanvasUtils.serializeCanvas(canvas);
    const historyBefore = { undo: undoButton().disabled, redo: redoButton().disabled };

    await selectOnly([page1]);
    key("d");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.duplicate);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(inspectPdfOutput(before).pages).toHaveLength(2);
    expect(canvas.getActiveObject()).toBe(page1);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);
    await dismissNotice();

    key("c");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.copy);
    expect(systemClipboard.getData("application/x-labeldesk-object")).toBe("");
    await dismissNotice();

    key("x");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.cut);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(canvas.getActiveObject()).toBe(page1);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await dismissNotice();

    // The context menu shares the same guarded operations.
    await openCanvasMenu();
    canvasMenuButton(canvasMenuText.en.duplicate).click();
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.duplicate);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await dismissNotice();
    await openCanvasMenu();
    canvasMenuButton(canvasMenuText.en.copy).click();
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.copy);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    await dismissNotice();
    await openCanvasMenu();
    canvasMenuButton(canvasMenuText.en.cut).click();
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.cut);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(canvas.getActiveObject()).toBe(page1);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await dismissNotice();

    // A mixed Select All selection is protected as one operation too.
    key("a");
    await settle();
    expect(canvas.getActiveObjects()).toHaveLength(3);
    key("d");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.duplicate);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(canvas.getActiveObjects()).toHaveLength(3);
    await dismissNotice();

    key("x");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.cut);
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    expect(canvas.getActiveObjects()).toHaveLength(3);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await dismissNotice();

    key("c");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.copy);
    expect(systemClipboard.getData("application/x-labeldesk-object")).toBe("");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    await dismissNotice();
  });

  it("keeps ordinary single/multi duplicate and copy/cut/paste working on shared objects without adding pages", async () => {
    const { page1, page2, rect } = await seedPagedCanvas();
    mockImageRestore();
    const pageIds = [meta("p1", 1, 1).pageId, meta("p2", 2, 2).pageId];
    const outputInfo = () => inspectPdfOutput(CanvasUtils.serializeCanvas(canvas));
    const sharedOverlayOrder = () => {
      const json = CanvasUtils.serializeCanvas(canvas);
      for (const pageId of pageIds) {
        const selected = selectPdfPageCanvas(json, pageId);
        expect((selected.objects[0] as { type: string }).type).toBe("Image");
        expect(selected.objects.slice(1).every(node => (node as { labelDeskPdfPage?: unknown }).labelDeskPdfPage === undefined))
          .toBe(true);
      }
    };

    // Single shared object Duplicate keeps the two pages and layers the copy above the base.
    await selectOnly([rect]);
    key("d");
    await settle();
    expect(notice()).toBeNull();
    expect(types()).toEqual(["image", "image", "rect", "textbox", "rect"]);
    expect(outputInfo().pages).toHaveLength(2);
    expect(notice()).toBeNull();
    sharedOverlayOrder();
    const duplicate = canvas.getActiveObject()!;
    expect(duplicate.type).toBe("rect");
    expect(duplicate.left).toBe(rect.left + 10);
    undoButton().click();
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox"]);
    mockImageRestore();
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual(["image", "image", "rect", "textbox", "rect"]));
    await settle();

    // Multi-selection of shared objects duplicates both as projected shared layers.
    await selectOnly([canvas.getObjects()[2], canvas.getObjects()[3]]);
    key("d");
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox", "rect", "rect", "textbox"]);
    expect(outputInfo().pages).toHaveLength(2);
    sharedOverlayOrder();
    undoButton().click();
    await settle();
    expect(types()).toEqual(["image", "image", "rect", "textbox", "rect"]);

    // Copy/cut/paste of a shared object removes and restores only that shared layer.
    const currentText = canvas.getObjects().find(object => object.type === "textbox")!;
    await selectOnly([currentText]);
    key("x");
    await vi.waitFor(() => expect(types()).toEqual(["image", "image", "rect", "rect"]));
    expect(outputInfo().pages).toHaveLength(2);
    key("v");
    await vi.waitFor(() => expect(types()).toEqual(["image", "image", "rect", "rect", "textbox"]));
    expect(outputInfo().pages).toHaveLength(2);
    sharedOverlayOrder();
    expect(page1).toBeTruthy();
    expect(page2).toBeTruthy();
  });

  it("keeps shared artwork paste working across documents while blocked page copies stay out of the new label", async () => {
    const { page1 } = await seedPagedCanvas();
    await selectOnly([page1]);
    key("c");
    await settle();
    expect(notice()?.textContent).toContain(pdfPageActionText.en.copy);
    await dismissNotice();

    const newLabel = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    newLabel.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(types()).toEqual([]);
    key("v");
    await settle();
    expect(types()).toEqual([]);
    expect(inspectPdfOutput(CanvasUtils.serializeCanvas(canvas)).paged).toBe(false);

    // A shared object copied in the paged document still pastes as normal artwork.
    await seedPagedCanvas();
    const rect = canvas.getObjects().find(object => object.type === "rect")!;
    await selectOnly([canvas.getObjects()[2]]);
    key("c");
    await settle();
    expect(notice()).toBeNull();
    expect(systemClipboard.getData("application/x-labeldesk-object")).toContain("labeldesk-clipboard:");
    newLabel.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(types()).toEqual([]);
    key("v");
    await vi.waitFor(() => expect(types()).toEqual(["rect"]));
    expect(inspectPdfOutput(CanvasUtils.serializeCanvas(canvas)).paged).toBe(false);
    expect((canvas.getActiveObject() as fabric.FabricObject).left).toBe(rect.left + 10);
  });

  it("does not keep the page protection notice after New or opening another document", async () => {
    const newLabel = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    const { page1 } = await seedPagedCanvas();
    await selectOnly([page1]);
    key("d");
    await settle();
    expect(notice()).toBeTruthy();

    newLabel.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(types()).toEqual([]);
    expect(notice()).toBeNull();

    // Opening a JSON replacement follows the same document transition.
    const reopened = await seedPagedCanvas();
    await selectOnly([reopened.page1]);
    key("c");
    await settle();
    expect(notice()).toBeTruthy();
    const library = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.library)!;
    library.click();
    await settle();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify({
      title: "Replacement",
      label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
    }));
    const importButton = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.trim() === libraryText.en.importJson);
    expect(importButton).toBeTruthy();
    importButton!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(types()).toEqual(["circle"]));
    expect(notice()).toBeNull();
  });

  it("keeps the existing invalid nested draft blocked and recoverable as ordinary layers", async () => {
    const label = canvas.getLabelCrop();
    const page = pdfPageImage(label, 1, meta("nested", 2, 1));
    const rect = new fabric.Rect({
      left: 12, top: 10, originX: "left", originY: "top",
      width: 24, height: 18, fill: "#000000", strokeWidth: 0,
    });
    const group = new fabric.Group([page, rect]);
    canvas.add(group);
    canvas.fire("object:modified", { target: group });
    await settle();
    expect(pageBar().classList.contains("active-pages")).toBe(true);
    expect(pageBar().querySelector("[role=alert]")?.textContent)
      .toContain(pdfOutputText.en.invalidNested);

    const recover = pageBar().querySelector<HTMLButtonElement>(".pdf-recover")!;
    expect(recover).toBeTruthy();
    recover.click();
    await settle();
    expect(pageBar().classList.contains("active-pages")).toBe(false);
    const json = CanvasUtils.serializeCanvas(canvas) as FabricJson & {
      objects: Array<{ objects?: Array<{ labelDeskPdfPage?: unknown }> }>;
    };
    expect(JSON.stringify(json)).not.toContain("labelDeskPdfPage");
    expect(inspectPdfOutput(json).paged).toBe(false);
  });
});
