// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { LocalStoragePersistence } from "./utils/persistence";
import { ExportedLabelTemplateSchema, type ExportedLabelTemplate, type LabelProps } from "./types";
import { propsPanelText } from "$/locale/props_panel";
import { libraryText } from "$/locale/library";
import { labelFlipText } from "$/locale/label_flip";
import { topbarText } from "$/locale/topbar";
import { isObjectLocked } from "./utils/layer_utils";
import { TextboxExt } from "./fabric-object/textbox-ext";
import Barcode from "./fabric-object/barcode";

let app: ReturnType<typeof mount>;
let canvas: CustomCanvas;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const activeTopbar = () => document.documentElement.lang === "en" ? topbarText.en : topbarText.zh_cn;
const activeLibrary = () => document.documentElement.lang === "en" ? libraryText.en : libraryText.zh_cn;
const activeProps = () => document.documentElement.lang === "en" ? propsPanelText.en : propsPanelText.zh_cn;
const activeFlip = () => document.documentElement.lang === "en" ? labelFlipText.en : labelFlipText.zh_cn;

const click = async (element: HTMLButtonElement | null) => {
  expect(element).toBeTruthy();
  expect(element!.disabled).toBe(false);
  element!.click();
  await settle();
};

const topButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar button")]
    .find(button => button.textContent!.trim() === text)!;

async function exportLibraryJson() {
  await click(document.querySelector<HTMLButtonElement>(".dialog .export-trigger"));
  await click(document.querySelector<HTMLButtonElement>('[data-library-more="export-json"]'));
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const swapButton = () => document.querySelector<HTMLButtonElement>(".rotate-paper")!;
const directionButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".props .seg button")]
    .find(button => button.textContent!.trim() === label)!;
const propsInput = (selector: string) =>
  document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
const storedOffset = () => LocalStoragePersistence.loadLastLabelProps()?.offset;

const jsonObject = (object: fabric.FabricObject) => JSON.parse(JSON.stringify(object.toObject()));

function makeFixture() {
  const rect = new fabric.Rect({
    left: 60, top: 80, width: 40, height: 20,
    originX: "left", originY: "top", angle: 30,
    scaleX: 1.25, scaleY: 0.75, skewX: 4,
    fill: "#000000", strokeWidth: 0,
  });
  (rect as unknown as { labelDeskLocked?: boolean }).labelDeskLocked = true;
  rect.selectable = false;
  rect.evented = false;
  const child = new fabric.Rect({
    left: 10, top: 12, width: 18, height: 9,
    originX: "left", originY: "top", angle: 8,
    scaleX: 1.1, scaleY: 0.9, fill: "#000000", strokeWidth: 0,
  });
  const group = new fabric.Group([child], {
    left: 190, top: 120, originX: "center", originY: "center",
    angle: 15, scaleX: 1.2, scaleY: 0.9, strokeWidth: 0,
  });
  const text = new TextboxExt("型号 {sku}", {
    left: 320, top: 70, width: 60, fontSize: 18,
    originX: "center", originY: "center", angle: 7, fill: "#000000",
  });
  (text as unknown as { labelDeskCsvBindings?: string }).labelDeskCsvBindings = "+{sku}";
  const barcode = new Barcode({
    left: 120, top: 190, originX: "center", originY: "center", angle: 2,
    text: "ABC123", encoding: "CODE128B", height: 24, scaleFactor: 2,
    printText: true, textPosition: "top",
  });
  return { rect, child, group, text, barcode };
}

const emptyTemplate = (label: Record<string, unknown>, objects: unknown[]): ExportedLabelTemplate =>
  ExportedLabelTemplateSchema.parse({
    title: "Flip fixture",
    label: {
      printDirection: "top", dpmm: 8, size: { width: 400, height: 240 },
      shape: "rect", split: "vertical", splitParts: 2,
      tailPos: "right", tailLength: 20, mirror: "copy",
      offset: { offsetType: "inner", x: 5, y: -7 },
      ...label,
    },
    canvas: { version: "7.4.0", objects },
  });

async function importTemplate(template: ExportedLabelTemplate, expectedObjects: number) {
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
  await click(topButton(activeTopbar().library));
  const importButton = [...document.querySelectorAll<HTMLButtonElement>(".dialog button")]
    .find(button => button.textContent!.trim() === activeLibrary().importLabel)!;
  await click(importButton);
  const discard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
  if (discard) await click(discard);
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(expectedObjects));
  await settle();
}

async function openSwapDialog() {
  const opener = swapButton();
  await click(opener);
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  await settle();
  return opener;
}

const choices = () => [...dialog()!.querySelectorAll<HTMLButtonElement>(".choice")];
const cancelButton = () => dialog()!.querySelector<HTMLButtonElement>("button.cancel")!;

beforeEach(async () => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  configureFabric();
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [], check: () => true } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: fabric.TMat2D = [1, 0, 0, 1, 0, 0];
    const stack: fabric.TMat2D[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: (...next: fabric.TMat2D) => { matrix = fabric.util.multiplyTransformMatrices(matrix, next); },
      getTransform: () => ({ a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5] }),
      measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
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
});

afterEach(async () => {
  await unmount(app);
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
  window.history.replaceState(null, "", "/");
});

describe("editor paper shadow", () => {
  const layer = () => {
    const image = canvas.wrapperEl.style.backgroundImage;
    const payload = image.match(/data:image\/svg\+xml,([^"')]+)/);
    expect(payload).toBeTruthy();
    return new DOMParser().parseFromString(decodeURIComponent(payload![1]), "image/svg+xml")
      .querySelector("svg")!;
  };

  it("keeps A's six CSS pixel fade behind the editor at every zoom without changing the document", () => {
    expect(canvas.wrapperEl.querySelector("svg")).toBeNull();
    expect(layer().getAttribute("stroke")).toBe("#1b2431");
    const saved = CanvasUtils.serializeCanvas(canvas);
    for (const zoom of [1, 1.5, 2, 4]) {
      canvas.virtualZoom(zoom);
      const shadow = layer();
      const crop = canvas.getLabelCrop();
      const paper = shadow.querySelector("rect")!;
      expect(["x", "y", "width", "height", "rx"].map(k => Number(paper.getAttribute(k))))
        .toEqual([crop.left * zoom, crop.top * zoom, 400 * zoom, 240 * zoom, 0]);
      const opacityAt = (distance: number) => 1 - [...shadow.children]
        .filter(band => Number(band.getAttribute("stroke-width")) > 2 * distance)
        .reduce((remaining, band) => remaining * (1 - Number(band.getAttribute("opacity"))), 1);
      expect(opacityAt(0)).toBeCloseTo(0.10, 5);
      expect(opacityAt(3)).toBeCloseTo(0.0401622, 5); // A at 64% softness
      expect(opacityAt(5.9)).toBeGreaterThan(0);
      expect(opacityAt(6)).toBe(0);
    }
    const image = canvas.wrapperEl.style.backgroundImage;
    canvas.renderAll();
    canvas.toPaintCanvasElement(canvas.getLabelCrop());
    expect(canvas.wrapperEl.style.backgroundImage).toBe(image);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(saved);
    expect(document.querySelector(".dirty-status")).toBeNull();
  });

  it("follows both rounded halves and the physical tail through a quarter turn and undo", async () => {
    await importTemplate(emptyTemplate({ shape: "rounded_rect" }, [jsonObject(makeFixture().rect)]), 1);
    const dimensions = () => {
      canvas.renderAll();
      return [...layer().firstElementChild!.children].map(part =>
        ["width", "height", "rx"].map(k => Number(part.getAttribute(k)) / canvas.getVirtualZoom()));
    };
    const initial = [[30, 40, 0], [190, 240, 10], [190, 240, 10]];
    expect(dimensions()).toEqual(initial);
    await openSwapDialog();
    await click(choices()[1]);
    expect(dimensions()).toEqual([[40, 30, 0], [240, 190, 10], [240, 190, 10]]);
    await click(document.querySelector(".undo-cluster .icon-btn:first-child"));
    await vi.waitFor(() => expect(dimensions()).toEqual(initial));
  });

  it.each([
    { split: "horizontal", width: 400, height: 48, splitParts: 3, radius: 8 },
    { split: "vertical", width: 48, height: 240, splitParts: 4, radius: 6 },
    { split: "none", width: 400, height: 12, splitParts: 1, radius: 6 },
  ])("matches the circular corner of narrow stock with split=$split", async ({ split, width, height, splitParts, radius }) => {
    await importTemplate(emptyTemplate({
      size: { width, height }, shape: "rounded_rect", split, splitParts, tailLength: 0, mirror: "none",
    }, []), 0);
    for (const zoom of [2, 4]) {
      canvas.virtualZoom(zoom);
      const parts = [...layer().firstElementChild!.children];
      expect(parts).toHaveLength(splitParts);
      for (const part of parts) expect(Number(part.getAttribute("rx"))).toBe(radius * zoom);
    }
  });

  it("uses the actual circle, including the preserved diameter after rotation", async () => {
    await importTemplate(emptyTemplate({ shape: "circle", split: "none", tailLength: 0, mirror: "none" },
      [jsonObject(makeFixture().rect)]), 1);
    await openSwapDialog();
    await click(choices()[1]);
    canvas.renderAll();
    const crop = canvas.getLabelCrop();
    const circle = layer().querySelector("circle")!;
    expect(layer().querySelector("rect")).toBeNull();
    expect(["cx", "cy", "r"].map(k => Number(circle.getAttribute(k)) / canvas.getVirtualZoom()))
      .toEqual([crop.left + 120, crop.top + 200, 120]);
  });
});

describe("paper swap dialog integration", () => {
  it("shows localized choices, protects the background and cancels without edits", async () => {
    const template = emptyTemplate({}, [jsonObject(makeFixture().rect)]);
    await importTemplate(template, 1);
    const beforeObjects = CanvasUtils.serializeCanvas(canvas);
    const beforeWidth = propsInput("#pp-lw").value;
    const beforeHeight = propsInput("#pp-lh").value;
    const beforeUndo = document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!.disabled;
    const beforeRedo = document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!.disabled;
    const opener = await openSwapDialog();

    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(document.getElementById("label-flip-title")!.textContent).toBe(activeFlip().title);
    expect(dialog()!.querySelectorAll("canvas, img")).toHaveLength(0);
    expect(dialog()!.querySelectorAll(".choice span")).toHaveLength(2);
    expect(choices().map(button => button.querySelector("strong")!.textContent))
      .toEqual([activeFlip().paperOnly, activeFlip().rotateContent]);
    expect(cancelButton().textContent!.trim()).toBe(activeFlip().cancel);
    expect(document.activeElement).toBe(cancelButton());
    // The covered editor cannot receive focus or editor shortcuts.
    expect(document.querySelector(".topbar")!.hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".main")!.hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".status")!.hasAttribute("inert")).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(canvas.getObjects()).toHaveLength(1);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeObjects);

    // A live language change while open updates the dialog text.
    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(document.getElementById("label-flip-title")!.textContent).toBe(labelFlipText.en.title);
    expect(choices().map(button => button.querySelector("strong")!.textContent))
      .toEqual([labelFlipText.en.paperOnly, labelFlipText.en.rotateContent]);

    cancelButton().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(document.querySelector(".topbar")!.hasAttribute("inert")).toBe(false);
    expect(document.querySelector(".main")!.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeObjects);
    expect(propsInput("#pp-lw").value).toBe(beforeWidth);
    expect(propsInput("#pp-lh").value).toBe(beforeHeight);
    expect(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!.disabled).toBe(beforeUndo);
    expect(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!.disabled).toBe(beforeRedo);
  });

  it("preserves centre offsets on a paper-only turn and still restores it with one undo", async () => {
    const fixture = makeFixture();
    const template = emptyTemplate({}, [fixture.rect, fixture.group, fixture.text, fixture.barcode].map(jsonObject));
    await importTemplate(template, 4);
    const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
    const beforeObjects = canvas.getObjects().map(jsonObject);
    await openSwapDialog();
    await click(choices()[0]);

    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(swapButton());
    expect(propsInput("#pp-lw").value).toBe("30.0");
    expect(propsInput("#pp-lh").value).toBe("50.0");
    expect(directionButton(activeProps().paper.directions.right).getAttribute("aria-pressed")).toBe("true");
    expect(directionButton(activeProps().paper.directions.top).getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe("horizontal");
    expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe("2.5");
    const tailGroup = document.querySelector('[aria-labelledby="pp-tail-position"]')!;
    const tailButtons = [...tailGroup.querySelectorAll<HTMLButtonElement>("button")];
    expect(tailButtons.find(button => button.getAttribute("aria-pressed") === "true")!.textContent!.trim())
      .toBe(activeProps().paper.tailPositions.bottom);
    expect(storedOffset()).toEqual({ offsetType: "inner", x: 7, y: 5 });
    const translated = beforeObjects.map(item => ({ ...item, left: item.left - 80, top: item.top + 80 }));
    expect(canvas.getObjects().map(jsonObject)).toEqual(translated);
    expect(document.querySelector(".feed-strip [role=alert]")?.textContent).toBe(activeFlip().outsidePaper);

    await click(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!);
    expect(propsInput("#pp-lw").value).toBe("50.0");
    expect(propsInput("#pp-lh").value).toBe("30.0");
    expect(directionButton(activeProps().paper.directions.top).getAttribute("aria-pressed")).toBe("true");
    expect(storedOffset()).toEqual({ offsetType: "inner", x: 5, y: -7 });
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeCanvas);

    await click(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!);
    expect(propsInput("#pp-lw").value).toBe("30.0");
    expect(propsInput("#pp-lh").value).toBe("50.0");
    expect(directionButton(activeProps().paper.directions.right).getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe("horizontal");
    expect(canvas.getObjects().map(jsonObject)).toEqual(translated);
    expect(document.querySelector(".feed-strip [role=alert]")?.textContent).toBe(activeFlip().outsidePaper);
  });

  it("rotates content, groups, locked objects, masks and paper layout in one undoable step", async () => {
    const fixture = makeFixture();
    const template = emptyTemplate({}, [fixture.rect, fixture.group, fixture.text, fixture.barcode].map(jsonObject));
    await importTemplate(template, 4);
    const objects = canvas.getObjects();
    const beforeState = objects.map(object => ({
      center: object.getCenterPoint(),
      angle: object.angle,
      local: object instanceof fabric.Group
        ? object.getObjects().map(child => ({ left: child.left, top: child.top, angle: child.angle, scaleX: child.scaleX, scaleY: child.scaleY }))
        : undefined,
      other: {
        originX: object.originX, originY: object.originY,
        scaleX: object.scaleX, scaleY: object.scaleY,
        skewX: object.skewX, skewY: object.skewY,
        flipX: object.flipX, flipY: object.flipY,
        text: (object as { text?: string }).text,
      },
    }));
    const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
    const beforeLabelUI = {
      width: propsInput("#pp-lw").value,
      height: propsInput("#pp-lh").value,
      split: document.querySelector<HTMLSelectElement>("#pp-split")!.value,
      tailLength: document.querySelector<HTMLInputElement>("#pp-tail-length")!.value,
      offset: storedOffset(),
    };
    const beforeDirection = directionButton(activeProps().paper.directions.top).getAttribute("aria-pressed");
    const beforeUndo = document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!.disabled;
    const beforeRedo = document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!.disabled;

    await openSwapDialog();
    await click(choices()[1]);

    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(swapButton());
    expect(propsInput("#pp-lw").value).toBe("30.0");
    expect(propsInput("#pp-lh").value).toBe("50.0");
    expect(directionButton(activeProps().paper.directions.right).getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe("horizontal");
    expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe("2.5");
    const tailGroup = document.querySelector('[aria-labelledby="pp-tail-position"]')!;
    const tailButtons = [...tailGroup.querySelectorAll<HTMLButtonElement>("button")];
    expect(tailButtons.find(button => button.getAttribute("aria-pressed") === "true")!.textContent!.trim())
      .toBe(activeProps().paper.tailPositions.bottom);
    expect(storedOffset()).toEqual({ offsetType: "inner", x: 7, y: 5 });
    expect(document.querySelector<HTMLSelectElement>("#pp-mirror")!.value).toBe("copy");

    const H = 240;
    objects.forEach((object, index) => {
      const before = beforeState[index];
      const center = object.getCenterPoint();
      expect(center.x).toBeCloseTo(H - before.center.y, 8);
      expect(center.y).toBeCloseTo(before.center.x, 8);
      expect(object.angle).toBe(((before.angle + 90) % 360 + 360) % 360);
      expect({
        originX: object.originX, originY: object.originY,
        scaleX: object.scaleX, scaleY: object.scaleY,
        skewX: object.skewX, skewY: object.skewY,
        flipX: object.flipX, flipY: object.flipY,
        text: (object as { text?: string }).text,
      }).toEqual(before.other);
      if (object instanceof fabric.Group && before.local) {
        expect(object.getObjects().map(child => ({
          left: child.left, top: child.top, angle: child.angle,
          scaleX: child.scaleX, scaleY: child.scaleY,
        }))).toEqual(before.local);
      }
    });
    expect(isObjectLocked(objects[0])).toBe(true);
    expect((objects[2] as TextboxExt).text).toBe("型号 {sku}");
    expect((objects[2] as unknown as { labelDeskCsvBindings?: string }).labelDeskCsvBindings).toBe("+{sku}");
    expect(objects[3]).toBeInstanceOf(Barcode);
    expect(objects[3]).toMatchObject({ text: "ABC123", encoding: "CODE128B", printText: true, textPosition: "top" });
    const rotatedCanvas = CanvasUtils.serializeCanvas(canvas);
    expect(rotatedCanvas).not.toEqual(beforeCanvas);

    // One undo restores both paper and artwork; redo restores the rotated state.
    await click(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!);
    expect(propsInput("#pp-lw").value).toBe(beforeLabelUI.width);
    expect(propsInput("#pp-lh").value).toBe(beforeLabelUI.height);
    expect(directionButton(activeProps().paper.directions.top).getAttribute("aria-pressed")).toBe(beforeDirection);
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe(beforeLabelUI.split);
    expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe(beforeLabelUI.tailLength);
    expect(storedOffset()).toEqual(beforeLabelUI.offset);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeCanvas);
    expect(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:first-child")!.disabled).toBe(beforeUndo);
    expect(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!.disabled).toBe(false);
    expect(beforeRedo).toBe(true);

    await click(document.querySelector<HTMLButtonElement>(".undo-cluster .icon-btn:last-child")!);
    expect(propsInput("#pp-lw").value).toBe("30.0");
    expect(propsInput("#pp-lh").value).toBe("50.0");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(rotatedCanvas);

    for (const edge of ["bottom", "left", "top"]) {
      await openSwapDialog();
      await click(choices()[1]);
      expect(document.querySelector(".feed-direction")!.getAttribute("data-edge")).toBe(edge);
    }
    expect(propsInput("#pp-lw").value).toBe("50.0");
    expect(propsInput("#pp-lh").value).toBe("30.0");
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe("vertical");
    expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe("2.5");
    expect(storedOffset()).toEqual({ offsetType: "inner", x: 5, y: -7 });
    canvas.getObjects().forEach((object, index) => {
      const before = beforeState[index];
      const center = object.getCenterPoint();
      expect(center.x).toBeCloseTo(before.center.x, 8);
      expect(center.y).toBeCloseTo(before.center.y, 8);
      expect(object.angle).toBeCloseTo(before.angle, 8);
    });
  });

  it("round-trips the rotated label through the library and JSON export", async () => {
    const fixture = makeFixture();
    const template = emptyTemplate({}, [fixture.rect, fixture.group, fixture.text, fixture.barcode].map(jsonObject));
    await importTemplate(template, 4);
    await openSwapDialog();
    await click(choices()[1]);
    const rotatedObjects = CanvasUtils.serializeCanvas(canvas);
    const rotatedLabelUI = {
      width: propsInput("#pp-lw").value,
      height: propsInput("#pp-lh").value,
      split: document.querySelector<HTMLSelectElement>("#pp-split")!.value,
      tailLength: document.querySelector<HTMLInputElement>("#pp-tail-length")!.value,
      offset: storedOffset(),
    };

    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:label-flip");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await click(topButton(activeTopbar().save));
    const nameInput = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
    nameInput.value = "Rotated label";
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    await click(document.querySelector<HTMLButtonElement>(".save-dialog .submit"));
    await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
    await click(topButton(activeTopbar().library));
    await vi.waitFor(() => expect(document.querySelector(".dialog .card")).toBeTruthy());
    await exportLibraryJson();
    const exported = ExportedLabelTemplateSchema.parse(
      JSON.parse(await (download.mock.lastCall![0] as Blob).text()),
    );
    expect(exported.label).toMatchObject({
      printDirection: "left",
      size: { width: 240, height: 400 },
      split: "horizontal",
      tailPos: "bottom",
      tailLength: 20,
      mirror: "copy",
      reverseFeed: true, paperTurns: 1,
      offset: { offsetType: "inner", x: 7, y: 5 },
    });
    expect(exported.canvas).toEqual(rotatedObjects);

    const stored = (await LocalStoragePersistence.loadLabelsCoordinated())
      .labels.find(label => label.title === "Rotated label")!;
    expect(stored.label).toEqual(exported.label);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(rotatedObjects);
    await click(document.querySelector<HTMLButtonElement>(".dialog button[aria-label]"));

    // Open a different label, then reload the saved card from the library.
    const other = ExportedLabelTemplateSchema.parse({
      title: "Other",
      label: { printDirection: "top", dpmm: 8, size: { width: 240, height: 96 } },
      canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
    });
    await importTemplate(other, 1);
    expect(propsInput("#pp-lw").value).toBe("30.0");
    await click(topButton(activeTopbar().library));
    const card = [...document.querySelectorAll<HTMLElement>(".dialog .card")]
      .find(element => element.textContent?.includes("Rotated label"))!;
    expect(card).toBeTruthy();
    await click(card.querySelector<HTMLButtonElement>("button.thumb"));
    const discardCard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
    if (discardCard) await click(discardCard);
    await vi.waitFor(() => expect(propsInput("#pp-lw").value).toBe(rotatedLabelUI.width));
    await settle();
    expect(propsInput("#pp-lh").value).toBe(rotatedLabelUI.height);
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe(rotatedLabelUI.split);
    expect(document.querySelector<HTMLInputElement>("#pp-tail-length")!.value).toBe(rotatedLabelUI.tailLength);
    expect(storedOffset()).toEqual(rotatedLabelUI.offset);
    expect(directionButton(activeProps().paper.directions.right).getAttribute("aria-pressed")).toBe("true");
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(rotatedObjects);

    // Re-import the exported JSON bytes into the same editor.
    await importTemplate(exported, 4);
    expect(propsInput("#pp-lw").value).toBe(rotatedLabelUI.width);
    expect(propsInput("#pp-lh").value).toBe(rotatedLabelUI.height);
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe(rotatedLabelUI.split);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(rotatedObjects);
  });
});

describe("R12 new paper and rotation preference", () => {
  const edge = () => document.querySelector(".feed-strip .feed-direction")?.getAttribute("data-edge");
  const create = () => document.querySelector<HTMLButtonElement>("[data-create-label]")!;
  const discard = () => document.querySelector<HTMLButtonElement>(".replace-danger");

  it("keeps swap out of the new label tab order but still swaps dimensions on click", async () => {
    await click(topButton(activeTopbar().newLabel));
    const form = dialog()!;
    const width = propsInput("#new-width");
    const height = propsInput("#new-height");
    const before = [width.value, height.value];
    const stops = [...form.querySelectorAll<HTMLElement>("select, input, button")]
      .filter(el => el.tabIndex >= 0 && !el.matches(":disabled"));
    expect(stops).toEqual([
      form.querySelector("header button"), form.querySelector("select"), width, height,
      form.querySelector('footer button[type="button"]'), create(),
    ]);
    await click(form.querySelector("button.swap"));
    expect([width.value, height.value]).toEqual([before[1], before[0]]);
  });

  it("protects the old draft on invalid input, escape and declined replacement", async () => {
    await click(document.querySelector('[data-tool="rect"]'));
    const before = CanvasUtils.serializeCanvas(canvas);
    const stored = localStorage.getItem("last_label_props");
    await click(topButton(activeTopbar().newLabel));
    const width = propsInput("#new-width");
    for (const invalid of ["", "0", "-3", "1e8", "0.001", "2048.1"]) {
      width.value = invalid;
      width.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      expect(create().disabled).toBe(true);
      expect(width.value).toBe(invalid);
      expect(dialog()?.querySelector("[role=alert]")).toBeTruthy();
    }
    width.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
    await click(topButton(activeTopbar().newLabel));
    await click(document.querySelector("button.swap"));
    await click(create());
    expect(discard()).toBeTruthy();
    await click(document.querySelector(".replace-secondary"));
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect(localStorage.getItem("last_label_props")).toBe(stored);
  });

  it("creates blank paper with the explicitly chosen preset, including offset, then pre-fills roll axes", async () => {
    const preset = {
      title: "Line", width: 400, height: 240, dpmm: 8, unit: "px",
      printDirection: "left", reverseFeed: true, offset: { x: -3, y: 4, offsetType: "inner" },
    };
    localStorage.setItem("label_presets", JSON.stringify([preset]));
    await click(topButton(activeTopbar().newLabel));
    const select = dialog()!.querySelector("select")!;
    const option = [...select.options].find(item => item.textContent.includes("Line"))!;
    expect(option.textContent?.trim()).toBe("Line · 30 mm × 50 mm");
    for (const label of [activeFlip().edge.bottom, activeFlip().edge.left, activeFlip().edge.top, activeFlip().edge.right]) {
      expect(option.textContent).not.toContain(label);
    }
    select.value = option.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(propsInput("#new-width").value).toBe("30");
    expect(propsInput("#new-height").value).toBe("50");
    await click(create());
    if (discard()) await click(discard());
    expect(canvas.getObjects()).toHaveLength(0);
    expect(LocalStoragePersistence.loadLastLabelProps()).toMatchObject({
      offset: preset.offset, size: { width: 400, height: 240 }, reverseFeed: true, printDirection: "left",
    });
    expect(edge()).toBe("right");
    for (const direction of ["bottom", "left", "top", "right"]) {
      await click(swapButton());
      expect(dialog()).toBeNull();
      expect(edge()).toBe(direction);
    }
    await click(topButton(activeTopbar().newLabel));
    expect(propsInput("#new-width").value).toBe("30");
    expect(propsInput("#new-height").value).toBe("50");
    await click(create());
    if (discard()) await click(discard());
    expect(edge()).toBe("top");
    expect(document.querySelector('[data-feed="top"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(canvas.getLabelCrop()).toMatchObject({ width: 240, height: 400 });
  });

  it("preserves saved downward presets and old documents, but starts a separate sheet facing up", async () => {
    const old = { printDirection: "top", reverseFeed: true, dpmm: 8, size: { width: 320, height: 160 } };
    await importTemplate(emptyTemplate(old, []), 0);
    expect(edge()).toBe("bottom");
    localStorage.setItem("label_presets", JSON.stringify([{
      title: "Saved down", width: 320, height: 160, dpmm: 8, unit: "px", printDirection: "top", reverseFeed: true,
    }]));
    await click(topButton(activeTopbar().newLabel));
    const select = dialog()!.querySelector("select")!;
    select.value = [...select.options].find(o => o.textContent.includes("Saved down"))!.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(dialog()!.textContent).toContain(`${activeFlip().feed} ${activeFlip().edge.bottom}`);
    expect(dialog()!.querySelector("[data-feed-label]")?.textContent).toBe(activeFlip().measureAlong);
    await click(create());
    if (discard()) await click(discard());
    expect(edge()).toBe("bottom");
    expect(LocalStoragePersistence.loadLastLabelProps()).toMatchObject(old);
    await click(topButton(activeTopbar().newLabel));
    await click(create());
    if (discard()) await click(discard());
    expect(edge()).toBe("top");
    expect(canvas.getLabelCrop()).toMatchObject(old.size);
    for (const direction of ["right", "bottom", "left", "top"]) {
      await click(swapButton());
      expect(edge()).toBe(direction);
    }
  });

  it("creates fresh blank labels from stale last props and keeps built-in roll presets and saved presets", async () => {
    const dpmm = 8;
    const cable = {
      dpmm,
      size: { width: Math.round(dpmm * 25), height: Math.round(dpmm * 75) },
      printDirection: "top" as const,
      shape: "rounded_rect" as const,
      split: "vertical" as const,
      splitParts: 2,
      mirror: "copy" as const,
      tailLength: Math.round(dpmm * 37),
      tailPos: "bottom" as const,
      offset: { x: -12, y: 4, offsetType: "inner" as const },
    };
    const preset = { ...cable, width: cable.size.width, height: cable.size.height, unit: "px" as const, title: "Cable 25x75" };
    await unmount(app);
    localStorage.setItem("last_label_props", JSON.stringify(cable));
    localStorage.setItem("label_presets", JSON.stringify([preset]));
    app = mount(App, { target: document.body });
    flushSync();
    await settle();

    // The starter still shows its sample text but starts from a fresh blank paper.
    expect(canvas.getObjects().map(object => object.type)).toEqual(["textbox"]);
    expect((canvas.getObjects()[0] as TextboxExt).text).toBe("NiimDesk");
    expect(document.querySelector<HTMLSelectElement>("#pp-split")!.value).toBe("none");
    expect(document.querySelector("#pp-tail-length")).toBeNull();
    expect(document.querySelector("#pp-offset-x")).toBeNull();

    const create = () => document.querySelector<HTMLButtonElement>("[data-create-label]")!;
    const setField = async (selector: string, value: string) => {
      const input = propsInput(selector);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    };
    const choose = async (index: number) => {
      const select = dialog()!.querySelector<HTMLSelectElement>("select")!;
      select.value = String(index);
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    };
    const finishCreate = async () => {
      await click(create());
      if (document.querySelector<HTMLButtonElement>(".replace-danger")) {
        await click(document.querySelector<HTMLButtonElement>(".replace-danger"));
      }
    };
    const stored = () => LocalStoragePersistence.loadLastLabelProps()!;

    await click(topButton(activeTopbar().newLabel));
    let select = dialog()!.querySelector<HTMLSelectElement>("select")!;
    const optionTexts = [...select.options].map(option => option.textContent ?? "");
    expect(select.options.length).toBe(8);
    expect(optionTexts[0]).toBe(activeFlip().custom);
    const builtIns = [
      [0, 40, 20, "40 mm × 20 mm"],
      [1, 40, 30, "40 mm × 30 mm"],
      [2, 50, 30, "50 mm × 30 mm"],
      [3, 40, 60, "40 mm × 60 mm"],
      [4, 12, 30, "12 mm × 30 mm"],
      [5, 12, 40, "12 mm × 40 mm"],
    ] as const;
    for (const [choice, width, height, text] of builtIns) {
      if (!dialog()) await click(topButton(activeTopbar().newLabel));
      await choose(choice);
      expect(Number(propsInput("#new-width").value)).toBe(width);
      expect(Number(propsInput("#new-height").value)).toBe(height);
      expect(optionTexts[choice + 1]).toBe(text);
      for (const edgeLabel of [activeFlip().edge.bottom, activeFlip().edge.left, activeFlip().edge.top, activeFlip().edge.right]) {
        expect(optionTexts[choice + 1]).not.toContain(edgeLabel);
      }
      expect(dialog()!.textContent).toContain(`${activeFlip().feed} ${activeFlip().edge.top}`);
      await finishCreate();
      expect(stored()).toMatchObject({
        dpmm,
        size: { width: width * dpmm, height: height * dpmm },
        printDirection: "top",
      });
      expect(stored().reverseFeed).toBeUndefined();
      expect(edge()).toBe("top");
    }
    expect(optionTexts[7]).toBe("Cable 25x75 · 25 mm × 75 mm");

    // Explicitly choosing the saved preset keeps its paper attributes and offset.
    await click(topButton(activeTopbar().newLabel));
    await choose(6);
    expect(propsInput("#new-width").value).toBe("25");
    expect(propsInput("#new-height").value).toBe("75");
    expect(dialog()!.textContent).toContain(`${activeFlip().feed} ${activeFlip().edge.top}`);
    await finishCreate();
    expect(stored()).toMatchObject({
      dpmm,
      size: { width: 200, height: 600 },
      printDirection: "top",
      shape: "rounded_rect",
      split: "vertical",
      splitParts: 2,
      mirror: "copy",
      tailPos: "bottom",
      tailLength: 296,
      offset: { x: -12, y: 4, offsetType: "inner" },
    });
    expect(stored().reverseFeed).toBeUndefined();

    // Manual size input creates a fresh rectangular blank with zero offset.
    await click(topButton(activeTopbar().newLabel));
    expect(propsInput("#new-width").value).toBe("25");
    expect(propsInput("#new-height").value).toBe("75");
    await setField("#new-width", "50");
    await setField("#new-height", "30");
    await finishCreate();
    expect(canvas.getObjects()).toHaveLength(0);
    const blank = stored();
    expect(blank).toMatchObject({
      dpmm,
      size: { width: 400, height: 240 },
      printDirection: "top",
    });
    expect(blank.reverseFeed).toBeUndefined();
    expect(edge()).toBe("top");
    expect(blank.split ?? "none").toBe("none");
    expect(blank.shape ?? "rect").toBe("rect");
    expect(blank.mirror ?? "none").toBe("none");
    expect(blank.tailLength ?? 0).toBe(0);
    expect(blank.offset).toBeUndefined();
    expect(document.querySelector("#pp-offset-x")).toBeNull();
    expect(document.querySelector(".props .presets")).toBeNull();
    expect(document.querySelectorAll(".saved-presets li")).toHaveLength(1);

    // Editing dimensions after selecting a saved preset exits to a fresh blank.
    await click(topButton(activeTopbar().newLabel));
    await choose(6);
    await setField("#new-width", "40");
    await setField("#new-height", "30");
    await finishCreate();
    const editedPreset = stored();
    expect(edge()).toBe("top");
    expect(editedPreset.split ?? "none").toBe("none");
    expect(editedPreset.tailLength ?? 0).toBe(0);
    expect(editedPreset.offset).toBeUndefined();
    expect(editedPreset.size).toEqual({ width: 320, height: 240 });

    // Both design resolutions expose the same six roll sizes and directions.
    const dpmm300 = 11.81;
    localStorage.setItem("last_label_props", JSON.stringify({
      printDirection: "top", dpmm: dpmm300, size: { width: 591, height: 354 },
    }));
    await click(topButton(activeTopbar().newLabel));
    select = dialog()!.querySelector<HTMLSelectElement>("select")!;
    expect(select.options.length).toBe(8);
    const options300 = [...select.options].map(option => option.textContent ?? "");
    for (const [choice, width, height, text] of builtIns) {
      if (!dialog()) await click(topButton(activeTopbar().newLabel));
      await choose(choice);
      expect(Number(propsInput("#new-width").value)).toBeCloseTo(width, 8);
      expect(Number(propsInput("#new-height").value)).toBeCloseTo(height, 8);
      expect(options300[choice + 1]).toBe(text);
      for (const edgeLabel of [activeFlip().edge.bottom, activeFlip().edge.left, activeFlip().edge.top, activeFlip().edge.right]) {
        expect(options300[choice + 1]).not.toContain(edgeLabel);
      }
      expect(dialog()!.textContent).toContain(`${activeFlip().feed} ${activeFlip().edge.top}`);
      await finishCreate();
      expect(stored()).toMatchObject({
        dpmm: dpmm300,
        size: {
          width: Math.round(width * dpmm300),
          height: Math.round(height * dpmm300),
        },
        printDirection: "top",
      });
      expect(stored().reverseFeed).toBeUndefined();
      expect(edge()).toBe("top");
    }
  });

  it("only remembers a confirmed rotation and restores Ask without changing history", async () => {
    const original = edge();
    await openSwapDialog();
    dialog()!.querySelector("input")!.click();
    await settle();
    expect(choices()[0].disabled).toBe(true);
    await click(cancelButton());
    expect(edge()).toBe(original);
    await openSwapDialog();
    expect(choices()[0].disabled).toBe(false);
    dialog()!.querySelector("input")!.click();
    await settle();
    await click(choices()[1]);
    const first = edge();
    await click(swapButton());
    expect(dialog()).toBeNull();
    const second = edge();
    expect(second).not.toBe(first);
    await click(document.querySelector(".rotation-cluster .launcher"));
    await click(document.querySelector('[data-always="false"]'));
    expect(edge()).toBe(second);
    await openSwapDialog();
    await click(cancelButton());
    await click(document.querySelector(".undo-cluster .icon-btn:first-child"));
    expect(edge()).toBe(first);
  });
});

describe("circular stock on a rectangular label", () => {
  it("keeps a completely off-paper temporary object quiet through all four turns", async () => {
    const block = new fabric.Rect({ left: 360, top: 120, width: 12, height: 12,
      originX: "center", originY: "center", strokeWidth: 0, fill: "#000" });
    await importTemplate(emptyTemplate({ reverseFeed: true, shape: "circle", split: "none", tailLength: 0,
      mirror: "none" }, [jsonObject(block)]), 1);
    for (const [x, y] of [[120, 360], [40, 120], [120, 40], [360, 120]]) {
      await openSwapDialog();
      await click(choices()[1]);
      expect(canvas.getPaperFitShape()).toMatchObject({ kind: "circle", radius: 120 });
      expect(canvas.getObjects()[0].getCenterPoint()).toMatchObject({ x, y });
      expect(document.querySelector('.feed-strip [role="alert"]')).toBeNull();
    }
  });

  it("still hints paper-edge clipping when an ordinary object crosses the circle", async () => {
    // After the first quarter turn this object lands at (120, 318), so its
    // ink crosses the circular paper edge instead of staying entirely outside.
    const crossing = new fabric.Rect({ left: 318, top: 120, width: 12, height: 12,
      originX: "center", originY: "center", strokeWidth: 0, fill: "#000" });
    await importTemplate(emptyTemplate({ reverseFeed: true, shape: "circle", split: "none", tailLength: 0,
      mirror: "none" }, [jsonObject(crossing)]), 1);
    await openSwapDialog();
    await click(choices()[1]);
    expect(document.querySelector('.feed-strip [role="alert"]')?.textContent)
      .toBe(activeFlip().outsidePaper);
  });
});

describe("R12 new label measurement diagram", () => {
  const diagram = () => dialog()!.querySelector<SVGSVGElement>(".measure svg");
  const part = <T extends Element = SVGElement>(name: string) =>
    diagram()!.querySelector<T>(`[data-${name}]`)!;
  const attr = (element: Element, name: string) => Number(element.getAttribute(name));
  const numeric = (text: string | null) =>
    (text ?? "").replace(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi, value => String(Number(Number(value).toFixed(6))));

  async function openNewLabel() {
    await click(topButton(activeTopbar().newLabel));
    await vi.waitFor(() => expect(diagram()).toBeTruthy());
    await settle();
  }

  async function setField(selector: string, value: string) {
    const input = propsInput(selector);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  }

  async function setSize(width: string, height: string) {
    await setField("#new-width", width);
    await setField("#new-height", height);
  }

  const parseTransform = (value: string | null) => {
    const match = /^translate\(([^ ]+) ([^)]+)\) scale\(([^)]+)\)$/.exec(value ?? "");
    expect(match).toBeTruthy();
    return { x: Number(match![1]), y: Number(match![2]), scale: Number(match![3]) };
  };

  const expectAlignedGeometry = (width: number, height: number) => {
    const label = part("label-paper");
    const lx = attr(label, "x");
    const ly = attr(label, "y");
    const lw = attr(label, "width");
    const lh = attr(label, "height");
    expect(ly).toBe(70);
    expect(lw / lh).toBeCloseTo(width / height, 8);
    expect(lw).toBeLessThanOrEqual(134 + 1e-9);
    expect(lh).toBeLessThanOrEqual(108 + 1e-9);
    expect(Math.max(lw / 134, lh / 108)).toBeCloseTo(1, 9);

    const paper = part("backing-paper");
    const px = attr(paper, "x");
    const py = attr(paper, "y");
    const pw = attr(paper, "width");
    const ph = attr(paper, "height");
    expect(px).toBeCloseTo(lx - 5, 9);
    expect(px + pw).toBeCloseTo(lx + lw + 5, 9);
    expect(py).toBe(36.5);
    expect(py + ph).toBeCloseTo(ly + lh + 8, 9);

    const face = part("end-face");
    const cx = attr(face, "cx");
    const cy = attr(face, "cy");
    const rx = attr(face, "rx");
    const ry = attr(face, "ry");
    expect(cy).toBe(36.5);
    expect(cy).toBeCloseTo(py, 9);
    expect(cx - rx).toBeCloseTo(px + pw, 9);
    expect(cx).toBeGreaterThan(px + pw);
    const core = part("core");
    expect(attr(core, "cx")).toBeCloseTo(cx, 9);
    expect(attr(core, "cy")).toBeCloseTo(cy, 9);
    expect(attr(core, "cx") - attr(core, "rx")).toBeGreaterThan(px + pw);

    const outline = `M${cx} 13H${px + rx}A${rx} ${ry} 0 0 0 ${px} 36.5V${py + ph}H${px + pw}V36.5`;
    expect(numeric(part("outline").getAttribute("d"))).toBe(numeric(outline));
    expect(numeric(part("roll-bottom").getAttribute("d"))).toBe(numeric(`M${px + pw} 60H${cx}`));

    // The roll rotates as a unit. Labels and dimension text stay upright.
    const top = 52;
    const bottom = top + lh;
    const turn = part("roll-assembly").getAttribute("transform");
    expect(numeric(turn)).toBe(numeric(`rotate(180 110 ${(ly + lh + top) / 2})`));
    expect(label.closest("[data-roll-assembly]")).toBe(part("roll-assembly"));
    expect(face.closest("[data-roll-assembly]")).toBe(part("roll-assembly"));
    expect(part("width-text").closest("[data-roll-assembly]")).toBeNull();
    expect(part("height-text").closest("[data-roll-assembly]")).toBeNull();
    const dimensions =
      `M${lx} ${top - 19}H${lx + lw} M${lx} ${top - 24}v10 ` +
      `M${lx + lw} ${top - 24}v10 M${lx + lw + 18} ${top}V${bottom} ` +
      `M${lx + lw + 13} ${top}h10 M${lx + lw + 13} ${bottom}h10`;
    expect(numeric(part("dimensions").getAttribute("d"))).toBe(numeric(dimensions));
    const widthText = part("width-text");
    expect(attr(widthText, "x")).toBeCloseTo(lx + lw / 2, 9);
    expect(attr(widthText, "y")).toBeCloseTo(top - 31, 9);
    const heightText = part("height-text");
    expect(attr(heightText, "x")).toBeCloseTo(lx + lw + 29, 9);
    expect(attr(heightText, "y")).toBeCloseTo(top + 5 + lh / 2, 9);

    const feedX = px - 2 * rx - 16;
    expect(numeric(part("feed-arrow").getAttribute("d")))
      .toBe(numeric(`M${feedX} 106v-54m-6 6 6 -6 6 6`));
    const feedLabel = part("feed-label");
    if (dialog()!.getAttribute("lang") === "en") {
      expect(feedLabel.getAttribute("transform")).toBe(`translate(${feedX - 4} 116) rotate(90)`);
    } else {
      expect(attr(feedLabel, "x")).toBeCloseTo(feedX, 9);
      expect(attr(feedLabel, "y")).toBe(116);
    }
    // The arrow head and vertical label keep a clear gap from the paper/roll.
    expect(feedX + 6).toBeLessThanOrEqual(px - 2 * rx - 10 + 1e-9);
    expect(116).toBeGreaterThan(106);
    return { lx, ly, lw, lh, px, py, pw, ph, feedX };
  };

  it("keeps roll, paper, label and measurements aligned through sizes, swap and presets", async () => {
    await openNewLabel();
    for (const [width, height] of [["50", "30"], ["30", "50"], ["10", "50"], ["50", "50"]]) {
      await setSize(width, height);
      expect(propsInput("#new-width").value).toBe(width);
      expect(propsInput("#new-height").value).toBe(height);
      expect(diagram()!.getAttribute("aria-label"))
        .toBe(`宽 ${width} mm, 高 ${height} mm`);
      expectAlignedGeometry(Number(width), Number(height));
    }

    await setSize("50", "30");
    const beforeSwap = expectAlignedGeometry(50, 30);
    const controls = [...document.querySelectorAll(".fields input, .fields button.swap")];
    expect(controls).toEqual([propsInput("#new-width"), document.querySelector("button.swap"), propsInput("#new-height")]);
    expect(part("dimensions").parentElement?.getAttribute("stroke")).toBe("#185ec8");
    expect(part("feed-arrow").getAttribute("stroke")).toBe("#425672");
    await click(document.querySelector<HTMLButtonElement>("button.swap")!);
    expect(propsInput("#new-width").value).toBe("30");
    expect(propsInput("#new-height").value).toBe("50");
    const afterSwap = expectAlignedGeometry(30, 50);
    expect(afterSwap.feedX).toBeGreaterThan(beforeSwap.feedX);
    expect(afterSwap.px - afterSwap.feedX).toBe(34);

    const select = dialog()!.querySelector<HTMLSelectElement>("select")!;
    const preset = [...select.options].find(option => Number(option.value) >= 0)!;
    expect(preset).toBeTruthy();
    const presetSize = /(\d+(?:\.\d+)?) mm × (\d+(?:\.\d+)?) mm/.exec(preset.textContent!)!;
    expect(presetSize).toBeTruthy();
    select.value = preset.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(Number(propsInput("#new-width").value)).toBeCloseTo(Number(presetSize[1]), 8);
    expect(Number(propsInput("#new-height").value)).toBeCloseTo(Number(presetSize[2]), 8);
    expectAlignedGeometry(Number(presetSize[1]), Number(presetSize[2]));
  });

  it("centers the measured diagram, scales into the safe margin and remeasures after fonts load", async () => {
    const fonts = Object.assign(new EventTarget(), { ready: Promise.resolve() });
    Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
    const box = (x: number, y: number, width: number, height: number) =>
      ({ x, y, width, height } as DOMRect);
    const measure = vi.spyOn(SVGGraphicsElement.prototype, "getBBox").mockReturnValue(box(40, 50, 200, 100));
    await openNewLabel();
    const frame = part("diagram-frame");
    expectAlignedGeometry(Number(propsInput("#new-width").value), Number(propsInput("#new-height").value));
    let fit = parseTransform(frame.getAttribute("transform"));
    expect(fit.scale).toBeCloseTo(1, 9);
    expect(fit.x).toBeCloseTo(10, 9);
    expect(fit.y).toBeCloseTo(15, 9);
    expect(fit.x + 140 * fit.scale).toBeCloseTo(150, 9);
    expect(fit.y + 100 * fit.scale).toBeCloseTo(115, 9);

    // Environments without a geometry engine leave the natural diagram intact.
    measure.mockReturnValue(box(0, 0, 0, 0));
    await setField("#new-width", "30");
    expect(frame.getAttribute("transform")).toBeNull();

    measure.mockReturnValue(box(40, 50, 200, 100));
    await setField("#new-width", "50");
    fit = parseTransform(frame.getAttribute("transform"));
    expect(fit.scale).toBeCloseTo(1, 9);
    expect(fit.x).toBeCloseTo(10, 9);
    expect(fit.y).toBeCloseTo(15, 9);

    measure.mockReturnValue(box(0, 0, 560, 420));
    await setField("#new-height", "40");
    fit = parseTransform(frame.getAttribute("transform"));
    expect(fit.scale).toBeCloseTo(0.5, 9);
    expect(fit.x).toBeCloseTo(10, 9);
    expect(fit.y).toBeCloseTo(10, 9);

    measure.mockReturnValue(box(20, 30, 100, 50));
    await setField("#new-height", "50");
    fit = parseTransform(frame.getAttribute("transform"));
    expect(fit.scale).toBe(1);
    expect(fit.x).toBeCloseTo(80, 9);
    expect(fit.y).toBeCloseTo(60, 9);

    const beforeFont = measure.mock.calls.length;
    measure.mockReturnValue(box(20, 10, 180, 120));
    fonts.dispatchEvent(new Event("loadingdone"));
    await settle();
    await tick();
    expect(measure.mock.calls.length).toBeGreaterThan(beforeFont);
    fit = parseTransform(frame.getAttribute("transform"));
    expect(fit.x).toBeCloseTo(40, 9);
    expect(fit.y).toBeCloseTo(45, 9);

    const settledCalls = measure.mock.calls.length;
    await settle();
    expect(measure.mock.calls.length).toBe(settledCalls);
  });

  it("keeps the diagram aligned in both languages and restores it after invalid input", async () => {
    await openNewLabel();
    await setSize("50", "30");
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(dialog()!.querySelector(".guide")?.textContent?.split("\n")).toEqual([
      "纸卷放在下方，向上拉出一张标签。",
      "左右量宽度，沿出纸方向量高度。",
      "含纸尾，不含底纸边缘和标签间隙。",
    ]);
    const units = dialog()!.querySelectorAll(".fields label .unit, .measure tspan.unit");
    expect([...units].map(unit => unit.textContent)).toEqual(["mm", "mm", "mm", "mm"]);
    expect(part("feed-label").textContent).toBe(labelFlipText.zh_cn.feed);
    expect(part("width-text").textContent).toBe(`${labelFlipText.zh_cn.width} 50 mm`);
    expect(part("height-text").textContent).toBe(`${labelFlipText.zh_cn.height} 30 mm`);
    expect(diagram()!.getAttribute("aria-label")).toBe("宽 50 mm, 高 30 mm");
    const chinese = expectAlignedGeometry(50, 30);

    localStorage.setItem("locale", "en");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "en" }));
    await settle();
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(dialog()!.querySelector(".guide")?.textContent?.split("\n")).toHaveLength(3);
    expect(part("feed-label").textContent).toBe(labelFlipText.en.feed);
    expect(part("width-text").textContent).toBe(`${labelFlipText.en.width} 50 mm`);
    expect(part("height-text").textContent).toBe(`${labelFlipText.en.height} 30 mm`);
    expect(diagram()!.getAttribute("aria-label")).toBe("Width 50 mm, Height 30 mm");
    const english = expectAlignedGeometry(50, 30);
    expect(english.lx).toBeCloseTo(chinese.lx, 9);
    expect(english.feedX).toBeCloseTo(chinese.feedX, 9);

    await setField("#new-width", "0");
    expect(diagram()).toBeNull();
    expect(dialog()!.querySelector("[role=alert]")).toBeTruthy();
    expect(document.querySelector<HTMLButtonElement>("[data-create-label]")!.disabled).toBe(true);

    await setField("#new-width", "10");
    expect(part("feed-label").textContent).toBe(labelFlipText.en.feed);
    expectAlignedGeometry(10, 30);

    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(part("feed-label").textContent).toBe(labelFlipText.zh_cn.feed);
    expectAlignedGeometry(10, 30);
  });
});
