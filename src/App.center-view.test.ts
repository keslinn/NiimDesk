// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric, DEFAULT_LABEL_PROPS } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { TextboxExt } from "./fabric-object/textbox-ext";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { LocalStoragePersistence } from "./utils/persistence";
import { ExportedLabelTemplateSchema, type ExportedLabelTemplate } from "./types";
import { topbarText } from "$/locale/topbar";
import { libraryText } from "$/locale/library";
import { pixelsForPoints } from "./utils/font_size_pt";

let app: ReturnType<typeof mount> | undefined;
let canvas: CustomCanvas;
const viewport = { width: 1630, height: 947, margin: 48, scrollLeft: 0, scrollTop: 0 };
const viewportDescriptors = new Map<string, PropertyDescriptor | undefined>();

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const activeTopbar = () => document.documentElement.lang === "en" ? topbarText.en : topbarText.zh_cn;
const activeLibrary = () => document.documentElement.lang === "en" ? libraryText.en : libraryText.zh_cn;
const topButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar button")]
    .find(button => button.textContent!.trim() === text)!;
const toolButton = (kind: string) =>
  document.querySelector<HTMLButtonElement>(`.rail .tool[data-tool="${kind}"]`)!;
const buttonByText = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent!.trim() === text)!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

const click = async (element: HTMLButtonElement | null | undefined) => {
  expect(element).toBeTruthy();
  expect(element!.disabled).toBe(false);
  element!.click();
  await settle();
};

function installViewport() {
  const fallback = (prop: string) =>
    Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop) ??
    Object.getOwnPropertyDescriptor(Element.prototype, prop);
  const descriptors = {
    clientWidth: fallback("clientWidth"),
    clientHeight: fallback("clientHeight"),
    scrollLeft: fallback("scrollLeft"),
    scrollTop: fallback("scrollTop"),
  };
  type AreaProperty = "clientWidth" | "clientHeight" | "scrollLeft" | "scrollTop";
  const isArea = (element: unknown): element is HTMLElement =>
    element instanceof HTMLElement && element.classList.contains("canvas-area");
  for (const prop of Object.keys(descriptors) as AreaProperty[]) {
    viewportDescriptors.set(prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop));
    const original = descriptors[prop];
    const get = function (this: HTMLElement) {
      if (isArea(this)) return prop === "clientWidth" ? viewport.width
        : prop === "clientHeight" ? viewport.height
          : prop === "scrollLeft" ? viewport.scrollLeft : viewport.scrollTop;
      return original?.get?.call(this) ?? 0;
    };
    const set = prop === "scrollLeft" || prop === "scrollTop"
      ? function (this: HTMLElement, value: number) {
          if (isArea(this)) {
            if (prop === "scrollLeft") viewport.scrollLeft = value;
            else viewport.scrollTop = value;
            return;
          }
          original?.set?.call(this, value);
        }
      : undefined;
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get,
      ...(set ? { set } : {}),
    });
  }
  const originalGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    if (element instanceof HTMLElement && element.classList.contains("canvas-stage")) {
      return {
        getPropertyValue: (name: string) =>
          name === "--stage-margin" ? `${viewport.margin}px` : "",
      } as CSSStyleDeclaration;
    }
    return originalGetComputedStyle(element, pseudo);
  });
}

function restoreViewport() {
  for (const [prop, descriptor] of viewportDescriptors) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, prop, descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, prop);
  }
  viewportDescriptors.clear();
}

async function remountApp(setup: () => void = () => {}) {
  if (app) await unmount(app);
  app = undefined;
  document.body.replaceChildren();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
  setup();
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
}

const paperOnScreen = () => {
  const zoom = canvas.getVirtualZoom();
  const crop = canvas.getLabelCrop();
  const left = crop.left * zoom - viewport.scrollLeft;
  const top = crop.top * zoom - viewport.scrollTop;
  const width = crop.width * zoom;
  const height = crop.height * zoom;
  return {
    left, top, width, height,
    centerX: left + width / 2,
    centerY: top + height / 2,
  };
};

const expectCentered = () => {
  const paper = paperOnScreen();
  expect(paper.centerX).toBeCloseTo(viewport.width / 2, 5);
  expect(paper.centerY).toBeCloseTo(viewport.height / 2, 5);
};

function templateWith(
  label: Record<string, unknown>,
  objects: unknown[],
  title = "Center fixture",
): ExportedLabelTemplate {
  return ExportedLabelTemplateSchema.parse({
    title,
    label: {
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
      ...label,
    },
    canvas: { version: "7.4.0", objects },
  });
}

async function importTemplate(template: ExportedLabelTemplate, expectedObjects: number) {
  vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
  await click(topButton(activeTopbar().library));
  await click(buttonByText(activeLibrary().importLabel));
  const discard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
  if (discard) await click(discard);
  await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(expectedObjects));
  await settle();
  if (dialog()) {
    const close = document.querySelector<HTMLButtonElement>(".dialog .x");
    if (close && !close.closest("[inert]")) await click(close);
  }
}

const newLabelInput = (selector: "#new-width" | "#new-height") =>
  document.querySelector<HTMLInputElement>(selector)!;

async function openNewLabel() {
  await click(topButton(activeTopbar().newLabel));
  await vi.waitFor(() => expect(newLabelInput("#new-width")).toBeTruthy());
  await settle();
}

async function setNewLabelSize(width: string, height: string) {
  for (const [selector, value] of [["#new-width", width], ["#new-height", height]] as const) {
    const input = newLabelInput(selector);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  }
}

async function createNewLabel() {
  const create = document.querySelector<HTMLButtonElement>("[data-create-label]")!;
  await click(create);
  const discard = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger");
  if (discard) await click(discard);
  await settle();
}

function holdStartupFonts() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let pendingChecks = 0;
  vi.spyOn(CanvasUtils, "fontsPendingForCanvas").mockImplementation(() => pendingChecks++ === 0);
  const ensure = CanvasUtils.ensureCanvasFonts.bind(CanvasUtils);
  vi.spyOn(CanvasUtils, "ensureCanvasFonts").mockImplementationOnce(async canvas => {
    await pending;
    return ensure(canvas);
  });
  return { release };
}

beforeEach(async () => {
  viewport.width = 1630;
  viewport.height = 947;
  viewport.margin = 48;
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("devicePixelRatio", 2);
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
      measureText: (text: string) => ({
        width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1,
      }),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  installViewport();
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
  if (app) await unmount(app);
  app = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreViewport();
  Reflect.deleteProperty(document, "fonts");
  window.history.replaceState(null, "", "/");
});

describe("canvas Ctrl+wheel zoom", () => {
  const pointer = { clientX: 710, clientY: 405 };
  function wheel(deltaY: number, options: WheelEventInit = {}) {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, ...options });
    // happy-dom's WheelEvent extends UIEvent and omits MouseEvent fields.
    Object.assign(event, pointer, {
      ctrlKey: options.ctrlKey ?? true, shiftKey: !!options.shiftKey,
      altKey: !!options.altKey, metaKey: !!options.metaKey,
    });
    document.querySelector(".canvas-area")!.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("uses the total distance and keeps the paper point under the pointer", async () => {
    const point = () => {
      const { left, top } = paperOnScreen();
      return [(pointer.clientX - left) / canvas.getVirtualZoom(), (pointer.clientY - top) / canvas.getVirtualZoom()];
    };
    const start = point();
    expect(canvas.getVirtualZoom()).toBe(2);
    for (let i = 0; i < 9; i++) expect(wheel(-10)).toBe(true);
    await tick();
    expect(canvas.getVirtualZoom()).toBeCloseTo(2.18);
    expect(document.querySelector(".zoom-cluster .z")?.textContent?.trim()).toBe("218%");
    point().forEach((v, i) => expect(v).toBeCloseTo(start[i], 5));
    wheel(90);
    expect(canvas.getVirtualZoom()).toBeCloseTo(2);
    point().forEach((v, i) => expect(v).toBeCloseTo(start[i], 5));
  });

  it("adds 20 percentage points per 100 pixels at any starting zoom, retaining small deltas", () => {
    const before = CanvasUtils.serializeCanvas(canvas);
    for (const zoom of [1, 2, 3]) {
      canvas.virtualZoom(zoom);
      wheel(-100);
      expect(canvas.getVirtualZoom()).toBeCloseTo(zoom + 0.2);
      wheel(100);
      expect(canvas.getVirtualZoom()).toBeCloseTo(zoom);
      for (let i = 0; i < 10; i++) wheel(-0.5);
      expect(canvas.getVirtualZoom()).toBeCloseTo(zoom + 0.01, 5);
    }
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
  });

  it("leaves ordinary scrolling and horizontal movement alone and converts line and page units", () => {
    expect(wheel(100, { ctrlKey: false })).toBe(false);
    for (const extra of [{ shiftKey: true }, { altKey: true }, { metaKey: true }]) {
      expect(wheel(100, extra)).toBe(false);
    }
    expect(wheel(0, { deltaX: 100 })).toBe(false);
    expect(canvas.getVirtualZoom()).toBe(2);
    wheel(-3, { deltaMode: 1 });
    expect(canvas.getVirtualZoom()).toBeCloseTo(2 + 3 * 32 / 500, 5);
    wheel(0.5, { deltaMode: 2 });
    expect(canvas.getVirtualZoom()).toBeCloseTo(2 + (96 - viewport.height / 2) / 500, 5);
  });

  it("keeps the existing zoom limits and button steps", async () => {
    wheel(-1200);
    expect(canvas.getVirtualZoom()).toBe(4);
    wheel(2000);
    expect(canvas.getVirtualZoom()).toBe(0.25);
    await click(document.querySelector<HTMLButtonElement>('[data-zoom="actual"]'));
    expect(canvas.getVirtualZoom()).toBe(1);
    await click(document.querySelector<HTMLButtonElement>('[data-zoom="in"]'));
    expect(canvas.getVirtualZoom()).toBeCloseTo(1.05);
    await click(document.querySelector<HTMLButtonElement>('[data-zoom="out"]'));
    expect(canvas.getVirtualZoom()).toBeCloseTo(1.05 * 0.95, 5);
  });
});

describe("document establishment and replacement view", () => {
  it("starts with the upward 50 × 30 mm paper centered at desktop 200% and 12 pt sample", async () => {
    expect(DEFAULT_LABEL_PROPS).toMatchObject({
      printDirection: "top", dpmm: 8, size: { width: 400, height: 240 },
    });
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 400, height: 240 }));
    await settle();
    expect(canvas.getVirtualZoom()).toBe(2);
    expect(canvas.getLabelCrop()).toMatchObject({ width: 400, height: 240 });
    expectCentered();
    const starter = canvas.getObjects()[0] as TextboxExt;
    expect(starter.text).toBe("NiimDesk");
    expect(starter.fontSize).toBe(pixelsForPoints(12, 8));
    expect(starter.getCenterPoint().x).toBeCloseTo(200, 6);
    expect(starter.getCenterPoint().y).toBeCloseTo(120, 6);
    expect(document.querySelector(".feed-strip .feed-direction")?.getAttribute("data-edge"))
      .toBe("top");

    await openNewLabel();
    expect(newLabelInput("#new-width").value).toBe("50");
    expect(newLabelInput("#new-height").value).toBe("30");
    newLabelInput("#new-width").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
  });

  it("uses the stored 12 × 40 mm size with fresh upward feed while centering the starter", async () => {
    await remountApp(() => {
      localStorage.setItem("last_label_props", JSON.stringify({
        printDirection: "top",
        reverseFeed: true,
        dpmm: 8,
        size: { width: 96, height: 320 },
        shape: "rounded_rect",
        split: "vertical",
        splitParts: 2,
        tailPos: "bottom",
        tailLength: 80,
        offset: { x: 4, y: -2, offsetType: "inner" },
      }));
    });
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 96, height: 320 }));
    await settle();
    expect(canvas.getVirtualZoom()).toBe(2);
    expect(canvas.getLabelCrop()).toMatchObject({ width: 96, height: 320 });
    expectCentered();
    const starter = canvas.getObjects()[0] as TextboxExt;
    expect(starter.getCenterPoint().x).toBeCloseTo(48, 6);
    expect(starter.getCenterPoint().y).toBeCloseTo(160, 6);
    expect(document.querySelector(".feed-strip .feed-direction")?.getAttribute("data-edge"))
      .toBe("top");
    expect(document.querySelector<HTMLInputElement>(".props #pp-lw")!.value).toBe("12.0");
    expect(document.querySelector<HTMLInputElement>(".props #pp-lh")!.value).toBe("40.0");
    expect(document.querySelector("#pp-tail-length")).toBeNull();
    expect(document.querySelector("#pp-offset-x")).toBeNull();
  });

  it("consumes Escape in the New dialog without clearing the editor selection", async () => {
    await click(toolButton("rect"));
    const selected = canvas.getActiveObject();
    expect(selected?.type).toBe("rect");
    await openNewLabel();
    const close = document.querySelector<HTMLButtonElement>('[aria-labelledby="new-label-title"] header button')!;
    close.focus();
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(canvas.getActiveObject() === selected).toBe(true);
    expect(document.activeElement === topButton(activeTopbar().newLabel)).toBe(true);
  });

  it("returns focus to New after cancelling or confirming a dirty draft replacement", async () => {
    await click(toolButton("rect"));
    const opener = topButton(activeTopbar().newLabel);
    for (const discard of [false, true]) {
      opener.focus();
      await openNewLabel();
      const create = document.querySelector<HTMLButtonElement>("[data-create-label]")!;
      create.focus();
      await click(create);
      const cancel = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-secondary")!;
      expect(document.activeElement === cancel).toBe(true);
      await click(discard ? document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger") : cancel);
      expect(dialog()).toBeNull();
      expect(canvas.getObjects()).toHaveLength(discard ? 0 : 2);
      expect(document.activeElement === opener).toBe(true);
    }
  });

  it("centers each successful new label at the current zoom including the same size", async () => {
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 400, height: 240 }));
    canvas.virtualZoom(3);
    expect(canvas.getVirtualZoom()).toBe(3);

    await openNewLabel();
    await setNewLabelSize("12", "40");
    await createNewLabel();
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 96, height: 320 }));
    expect(canvas.getVirtualZoom()).toBe(3);
    expect(canvas.getObjects()).toHaveLength(0);
    expectCentered();
    expect(LocalStoragePersistence.loadLastLabelProps()).toMatchObject({
      dpmm: 8,
      size: { width: 96, height: 320 },
      printDirection: "top",
    });
    expect(LocalStoragePersistence.loadLastLabelProps()?.reverseFeed).toBeUndefined();

    // Panning within the scrollable tall paper, then creating the same size
    // again still recenters the final paper without changing zoom.
    viewport.scrollTop += 100;
    expect(paperOnScreen().centerY).not.toBeCloseTo(viewport.height / 2, 3);
    await openNewLabel();
    expect(newLabelInput("#new-width").value).toBe("12");
    expect(newLabelInput("#new-height").value).toBe("40");
    await createNewLabel();
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 96, height: 320 }));
    expect(canvas.getVirtualZoom()).toBe(3);
    expectCentered();
  });

  it("centers successful opens at the current zoom but keeps views for inserts, cancels and failures", async () => {
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 400, height: 240 }));
    canvas.virtualZoom(3);
    viewport.scrollTop += 60;
    const manualView = { scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop };

    // A same-document insert does not change the manual view.
    await click(toolButton("rect"));
    expect(viewport.scrollLeft).toBe(manualView.scrollLeft);
    expect(viewport.scrollTop).toBe(manualView.scrollTop);
    expect(canvas.getVirtualZoom()).toBe(3);
    expect(canvas.getObjects()).toHaveLength(2);

    // Declining the replacement prompt also leaves the current view alone.
    await openNewLabel();
    await click(document.querySelector<HTMLButtonElement>("[data-create-label]"));
    const cancel = document.querySelector<HTMLButtonElement>(".replace-dialog .replace-secondary");
    expect(cancel).toBeTruthy();
    await click(cancel);
    expect(canvas.getLabelCrop()).toMatchObject({ width: 400, height: 240 });
    expect(canvas.getObjects()).toHaveLength(2);
    expect(viewport.scrollLeft).toBe(manualView.scrollLeft);
    expect(viewport.scrollTop).toBe(manualView.scrollTop);
    expect(canvas.getVirtualZoom()).toBe(3);

    // A successful JSON open centers the final paper and preserves its
    // template direction at the existing zoom.
    await importTemplate(templateWith(
      { printDirection: "left", reverseFeed: true, size: { width: 320, height: 480 } },
      [{ type: "Circle", radius: 14 }],
      "Centered open",
    ), 1);
    expect(canvas.getLabelCrop()).toMatchObject({ width: 320, height: 480 });
    expect(canvas.getVirtualZoom()).toBe(3);
    expectCentered();
    expect(LocalStoragePersistence.loadLastLabelProps()).toMatchObject({
      dpmm: 8,
      size: { width: 320, height: 480 },
      printDirection: "left",
      reverseFeed: true,
    });
    expect(document.querySelector(".feed-strip .feed-direction")?.getAttribute("data-edge"))
      .toBe("right");

    // A failed replacement rolls the label back without recentering or
    // resetting the current manual view and zoom.
    viewport.scrollTop += 80;
    const beforeFailureScroll = viewport.scrollTop;
    const beforeFailure = paperOnScreen();
    const failed = templateWith(
      { printDirection: "top", reverseFeed: true, size: { width: 96, height: 320 } },
      [{ type: "Rect", width: 12, height: 12 }],
      "Failed open",
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.spyOn(FileUtils, "loadCanvasState").mockRejectedValueOnce(new Error("decode failed"));
    window.history.replaceState(null, "", "#uload=" + btoa(JSON.stringify(failed)));
    window.dispatchEvent(new Event("hashchange"));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog")).toBeTruthy());
    await click(document.querySelector<HTMLButtonElement>(".replace-dialog .replace-danger"));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelector(".replace-dialog.busy")).toBeNull());
    await settle();
    await settle();
    errors.mockRestore();
    expect(canvas.getLabelCrop()).toMatchObject({ width: 320, height: 480 });
    expect(canvas.getObjects()).toHaveLength(1);
    expect(canvas.getObjects()[0].type).toBe("circle");
    expect(canvas.getVirtualZoom()).toBe(3);
    expect(viewport.scrollLeft).toBe(manualView.scrollLeft);
    expect(viewport.scrollTop).toBe(beforeFailureScroll);
    const afterFailure = paperOnScreen();
    expect(afterFailure.centerX).toBeCloseTo(beforeFailure.centerX, 5);
    expect(afterFailure.centerY).toBeCloseTo(beforeFailure.centerY, 5);
    expect(afterFailure.centerY).not.toBeCloseTo(viewport.height / 2, 3);
  });

  it("centers the final custom default template after asynchronous startup fonts", async () => {
    const custom = templateWith(
      { printDirection: "left", reverseFeed: true, size: { width: 320, height: 168 } },
      [{ type: "Circle", radius: 14 }],
      "Async default",
    );
    let releaseFonts!: () => void;
    await remountApp(() => {
      localStorage.setItem("default_template", JSON.stringify(custom));
      const held = holdStartupFonts();
      releaseFonts = held.release;
    });

    expect(canvas.getLabelCrop()).toMatchObject({ width: 400, height: 240 });
    expect(canvas.getVirtualZoom()).toBe(2);
    expect(canvas.getObjects()).toHaveLength(1);
    expect((canvas.getObjects()[0] as TextboxExt).text).toBe("NiimDesk");

    releaseFonts();
    await vi.waitFor(() => expect(canvas.getLabelCrop()).toMatchObject({ width: 320, height: 168 }));
    await vi.waitFor(() => expect(canvas.getObjects()).toHaveLength(1));
    await settle();
    expect(canvas.getObjects()[0].type).toBe("circle");
    expect(canvas.getVirtualZoom()).toBe(2);
    expectCentered();
    expect(LocalStoragePersistence.loadLastLabelProps()).toMatchObject({
      dpmm: 8,
      size: { width: 320, height: 168 },
      printDirection: "left",
      reverseFeed: true,
    });
    expect(document.querySelector(".feed-strip .feed-direction")?.getAttribute("data-edge"))
      .toBe("right");
  });
});
