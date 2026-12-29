// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { DEFAULT_LABEL_PROPS, EDITOR_CANVAS_MARGIN, configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { ROTATION_HANDLE_MARGIN, SELECTION_BLUE } from "$/fabric-object/selection_controls";
import PaperTable from "$/fabric-object/paper_table";
import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
import type { LabelProps } from "$/types";

const canvases: CustomCanvas[] = [];
const elements: HTMLElement[] = [];

const labelProps = (width: number, height: number): LabelProps => ({
  ...DEFAULT_LABEL_PROPS,
  size: { width, height },
});

type Viewport = {
  area: HTMLElement;
  stage: HTMLElement;
  state: { width: number; height: number; scrollLeft: number; scrollTop: number };
};

const makeViewport = (width: number, height: number, margin = 48): Viewport => {
  const area = document.createElement("main");
  area.className = "canvas-area";
  const stage = document.createElement("div");
  stage.className = "canvas-stage";
  stage.style.setProperty("--stage-margin", `${margin}px`);
  const holder = document.createElement("div");
  holder.className = "canvas-holder";
  const element = document.createElement("canvas");
  holder.appendChild(element);
  stage.appendChild(holder);
  area.appendChild(stage);
  document.body.appendChild(area);
  elements.push(area);
  const state = { width, height, scrollLeft: 0, scrollTop: 0 };
  Object.defineProperties(area, {
    clientWidth: { get: () => state.width, configurable: true },
    clientHeight: { get: () => state.height, configurable: true },
    scrollLeft: {
      get: () => state.scrollLeft,
      set: (value: number) => { state.scrollLeft = value; },
      configurable: true,
    },
    scrollTop: {
      get: () => state.scrollTop,
      set: (value: number) => { state.scrollTop = value; },
      configurable: true,
    },
  });
  vi.spyOn(area, "getBoundingClientRect").mockImplementation(() => ({
    left: 0, top: 0, x: 0, y: 0,
    width: state.width, height: state.height,
    right: state.width, bottom: state.height,
    toJSON: () => ({}),
  } as DOMRect));
  elements.push(element);
  (area as HTMLElement & { canvasElement?: HTMLCanvasElement }).canvasElement = element;
  return { area, stage, state };
};

/** Viewport whose client box shrinks for classic scrollbars, like real layout. */
const makeScrollbarViewport = (outerWidth: number, outerHeight: number, bar = 15) => {
  const viewport = makeViewport(outerWidth, outerHeight);
  const element = (viewport.area as HTMLElement & { canvasElement: HTMLCanvasElement }).canvasElement;
  const measure = () => {
    const canvasCssWidth = parseFloat(element.style.width) || 0;
    const canvasCssHeight = parseFloat(element.style.height) || 0;
    let width = outerWidth;
    let height = outerHeight;
    for (let pass = 0; pass < 4; pass++) {
      const nextWidth = outerWidth - (canvasCssHeight > height ? bar : 0);
      const nextHeight = outerHeight - (canvasCssWidth > width ? bar : 0);
      if (nextWidth === width && nextHeight === height) break;
      width = nextWidth;
      height = nextHeight;
    }
    return { width, height };
  };
  Object.defineProperties(viewport.area, {
    clientWidth: { get: () => measure().width, configurable: true },
    clientHeight: { get: () => measure().height, configurable: true },
  });
  return viewport;
};

const translateOf = (canvas: CustomCanvas): { x: number; y: number } => {
  const raw = canvas.wrapperEl.style.translate || "";
  if (!raw || raw === "none") return { x: 0, y: 0 };
  const parts = raw.trim().split(/\s+/);
  return { x: parseFloat(parts[0]) || 0, y: parseFloat(parts[1] ?? parts[0]) || 0 };
};

const makeEditor = (
  viewport: Viewport,
  label: { width: number; height: number } = { width: 200, height: 600 },
) => {
  const element = (viewport.area as HTMLElement & { canvasElement: HTMLCanvasElement }).canvasElement;
  const canvas = new CustomCanvas(element, {
    width: label.width, height: label.height, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  canvases.push(canvas);
  canvas.requestRenderAll = () => {};
  canvas.setLabelProps(labelProps(label.width, label.height));
  canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
  const cssRect = () => {
    const width = parseFloat(canvas.lowerCanvasEl.style.width) || canvas.getWidth();
    const height = parseFloat(canvas.lowerCanvasEl.style.height) || canvas.getHeight();
    const translate = translateOf(canvas);
    const left = -viewport.state.scrollLeft + translate.x;
    const top = -viewport.state.scrollTop + translate.y;
    return {
      left, top, x: left, y: top, width, height,
      right: left + width, bottom: top + height,
      toJSON: () => ({}),
    } as DOMRect;
  };
  vi.spyOn(canvas.upperCanvasEl, "getBoundingClientRect").mockImplementation(cssRect);
  vi.spyOn(canvas.lowerCanvasEl, "getBoundingClientRect").mockImplementation(cssRect);
  canvas.calcOffset();
  return canvas;
};

const place = (canvas: CustomCanvas) => {
  canvas.calcOffset();
};

const paperOnScreen = (canvas: CustomCanvas, viewport: Viewport) => {
  const zoom = canvas.getVirtualZoom();
  const crop = canvas.getLabelCrop();
  const left = crop.left * zoom - viewport.state.scrollLeft;
  const top = crop.top * zoom - viewport.state.scrollTop;
  const width = crop.width * zoom;
  const height = crop.height * zoom;
  return { left, top, right: left + width, bottom: top + height, width, height };
};

const clientPointForViewport = (canvas: CustomCanvas, point: fabric.Point) => {
  const rect = canvas.upperCanvasEl.getBoundingClientRect();
  const retina = canvas.getRetinaScaling();
  return {
    clientX: rect.left + point.x * retina / (canvas.upperCanvasEl.width / rect.width),
    clientY: rect.top + point.y * retina / (canvas.upperCanvasEl.height / rect.height),
  };
};

const clientForScene = (canvas: CustomCanvas, point: fabric.Point) => {
  const viewportPoint = fabric.util.sendPointToPlane(point, canvas.viewportTransform, undefined);
  return clientPointForViewport(canvas, viewportPoint);
};

const dragAt = (
  canvas: CustomCanvas,
  from: { clientX: number; clientY: number },
  to: { clientX: number; clientY: number },
) => {
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousedown", {
    bubbles: true, cancelable: true, button: 0, buttons: 1, ...from,
  }));
  document.dispatchEvent(new MouseEvent("mousemove", {
    bubbles: true, cancelable: true, buttons: 1, ...to,
  }));
  document.dispatchEvent(new MouseEvent("mouseup", {
    bubbles: true, cancelable: true, button: 0, ...to,
  }));
};

const clickAt = (canvas: CustomCanvas, client: { clientX: number; clientY: number }) =>
  dragAt(canvas, client, client);

beforeEach(() => {
  configureFabric();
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
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((target, pseudo) => {
    if (target instanceof HTMLElement && target.classList.contains("canvas-stage")) {
      return {
        getPropertyValue: (name: string) =>
          name === "--stage-margin" ? target.style.getPropertyValue("--stage-margin") || "48px" : "",
      } as CSSStyleDeclaration;
    }
    return original(target, pseudo);
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  while (canvases.length) await canvases.pop()!.dispose();
  while (elements.length) elements.pop()!.remove();
});

describe("editor viewport work area", () => {
  it("uses I7 for table guides on the upper canvas while retaining the object selection blue", () => {
    const canvas = makeEditor(makeViewport(800, 520), { width: 400, height: 240 });
    const table = new PaperTable({
      cells: [["a", "b"], ["c", "d"]], columnWidths: [80, 80], rowHeights: [44, 44],
    });
    canvas.add(table);
    const original = table.toObject();
    const top = canvas.contextTop;
    const fills: string[] = [];
    const strokes: string[] = [];
    const labels: Record<string, string> = {};
    top.fillRect = () => { fills.push(String(top.fillStyle)); };
    top.strokeRect = () => { strokes.push(String(top.strokeStyle)); };
    top.fillText = text => { labels[text] = String(top.fillStyle); };
    canvas.setTableEditorOverlay({ table, kind: "cells", rect: { left: 1, top: 0, right: 1, bottom: 0 } });
    expect(fills).toEqual(["#185ec824", "#f9fbfe", "#e1edfd", "#e1edfd", "#f9fbfe", "#e1edfd"]);
    expect(labels).toEqual({ A: "#19293f", B: "#0f52ae", "1": "#0f52ae", "2": "#19293f" });
    expect(new Set(strokes)).toEqual(new Set(["#185ec8", "#9eb2ca", "#0f52ae"]));
    expect(SELECTION_BLUE).toBe("#2456a6");
    canvas.setTableEditorOverlay(null);
    expect(table.toObject()).toEqual(original);
  });

  it("covers the whole visible area while keeping the paper crop and centered layout", () => {
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport);
    canvas.virtualZoom(1);
    expect(canvas.getLabelCrop()).toEqual({ left: 493, top: 96, width: 200, height: 600 });
    expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, 493, 96]);
    expect(viewport.stage.style.padding).toBe("0px");
    // The canvas CSS box covers the entire dot-matrix viewport; it is larger
    // only by the preserved vertical scroll range around the tall paper.
    expect(canvas.getWidth() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(1186);
    expect(canvas.getHeight() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(742);
    expect(viewport.state.scrollLeft).toBe(0);
    expect(viewport.state.scrollTop).toBe(25);
    const paperLeft = canvas.getLabelCrop().left - viewport.state.scrollLeft;
    const paperTop = canvas.getLabelCrop().top - viewport.state.scrollTop;
    expect(paperLeft).toBeCloseTo((1186 - 200) / 2, 6);
    expect(paperTop).toBeCloseTo((742 - 600) / 2, 6);
  });

  it("settles classic scrollbars without adding cross scrollbars or feedback", () => {
    const viewport = makeScrollbarViewport(1186, 742);
    const canvas = makeEditor(viewport);
    canvas.virtualZoom(1);
    const cssWidth = canvas.getWidth();
    const cssHeight = canvas.getHeight();
    // Only the vertical scrollbar required by the tall paper stays; the
    // canvas width matches the narrowed client width.
    expect(cssWidth).toBe(viewport.area.clientWidth);
    expect(cssWidth).toBe(1171);
    expect(cssHeight).toBeGreaterThan(viewport.area.clientHeight);
    expect(cssWidth).toBeLessThanOrEqual(1186);
    expect(viewport.stage.style.padding).toBe("0px");
  });

  it("renders, selects, marquees and transforms objects completely outside the paper", () => {
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport);
    canvas.virtualZoom(1);
    const rect = new fabric.Rect({
      left: 600, top: 100, width: 40, height: 20,
      originX: "center", originY: "center", strokeWidth: 0, fill: "#000000",
    });
    canvas.add(rect);
    const render = vi.spyOn(rect, "render");
    canvas.renderAll();
    expect(render).toHaveBeenCalled();

    place(canvas);
    const center = clientForScene(canvas, new fabric.Point(600, 100));
    clickAt(canvas, center);
    expect(canvas.getActiveObject()).toBe(rect);

    // A marquee started on the off-paper workspace reaches the object.
    canvas.discardActiveObject();
    rect.setCoords();
    place(canvas);
    dragAt(canvas, clientForScene(canvas, new fabric.Point(550, 60)),
      clientForScene(canvas, new fabric.Point(650, 140)));
    expect(canvas.getActiveObjects()).toContain(rect);

    // Drag the selected object further out and back without any correction.
    canvas.discardActiveObject();
    canvas.setActiveObject(rect);
    rect.setCoords();
    place(canvas);
    dragAt(canvas, clientForScene(canvas, new fabric.Point(600, 100)),
      clientForScene(canvas, new fabric.Point(660, 130)));
    expect(rect.left).toBeCloseTo(660, 4);
    expect(rect.top).toBeCloseTo(130, 4);
    expect(canvas.getActiveObject()).toBe(rect);

    // Scale and rotate from handles placed on the off-paper object.
    rect.set({ left: 600, top: 100, scaleX: 1, scaleY: 1, angle: 0 });
    rect.setCoords();
    place(canvas);
    const br = clientPointForViewport(canvas, rect.oCoords.br);
    dragAt(canvas, br, { clientX: br.clientX + 24, clientY: br.clientY + 16 });
    expect(rect.scaleX).toBeGreaterThan(1);
    expect(rect.scaleY).toBeGreaterThan(1);
    rect.set({ scaleX: 1, scaleY: 1, angle: 0 });
    rect.setCoords();
    place(canvas);
    const mtr = clientPointForViewport(canvas, rect.oCoords.mtr);
    dragAt(canvas, mtr, clientForScene(canvas, new fabric.Point(680, 20)));
    expect(rect.angle).not.toBe(0);
    expect(rect.left).toBeGreaterThan(200);
    expect(canvas.getObjects()).toContain(rect);
  });

  it("keeps coordinate mapping through paper-only rotation and viewport resizes", () => {
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport);
    canvas.virtualZoom(1);
    const paperCenter = new fabric.Point(100, 300);
    const centerClient = clientForScene(canvas, paperCenter);
    expect(centerClient).toEqual({ clientX: 593, clientY: 371 });

    canvas.setLabelSize(600, 200);
    expect(canvas.getLabelCrop()).toEqual({ left: 293, top: 271, width: 600, height: 200 });
    expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, 293, 271]);
    expect(canvas.getWidth() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(1186);
    expect(canvas.getHeight() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(742);
    expect(clientForScene(canvas, new fabric.Point(300, 100))).toEqual({ clientX: 593, clientY: 371 });

    const rect = new fabric.Rect({
      left: 300, top: 100, width: 40, height: 20,
      originX: "center", originY: "center", strokeWidth: 0,
    });
    canvas.add(rect);
    place(canvas);
    clickAt(canvas, { clientX: 593, clientY: 371 });
    expect(canvas.getActiveObject()).toBe(rect);

    // Resizing the central area preserves the visible center and coverage.
    viewport.state.width = 900;
    viewport.state.height = 600;
    canvas.ensureZoomVisible();
    expect(canvas.getLabelCrop()).toEqual({ left: 150, top: 200, width: 600, height: 200 });
    expect(canvas.getWidth() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(900);
    expect(canvas.getHeight() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(600);
    expect(rect).toMatchObject({ left: 300, top: 100 });

    viewport.state.width = 1600;
    viewport.state.height = 900;
    canvas.ensureZoomVisible();
    expect(canvas.getLabelCrop()).toEqual({ left: 500, top: 350, width: 600, height: 200 });
    expect(canvas.getWidth() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(1600);
    expect(canvas.getHeight() * canvas.getVirtualZoom()).toBeGreaterThanOrEqual(900);
  });

  it("anchors wheel zoom on off-paper workspace and covers every scroll edge", () => {
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport);
    canvas.virtualZoom(1);
    const pointer = { x: 493 + 600, y: 96 + 300 - 25 };
    const zoomAt = (canvas as unknown as {
      zoomAt(zoom: number, pointer?: { x: number; y: number }): void;
    }).zoomAt.bind(canvas);
    zoomAt(1.5, pointer);
    const zoom = canvas.getVirtualZoom();
    expect(zoom).toBeCloseTo(1.5, 6);
    expect(canvas.getWidth() * zoom).toBeGreaterThanOrEqual(1186);
    expect(canvas.getHeight() * zoom).toBeGreaterThanOrEqual(742);
    const crop = canvas.getLabelCrop();
    expect((pointer.x - (crop.left * zoom - viewport.state.scrollLeft)) / zoom).toBeCloseTo(600, 6);
    expect((pointer.y - (crop.top * zoom - viewport.state.scrollTop)) / zoom).toBeCloseTo(300, 6);

    const cssWidth = canvas.getWidth() * zoom;
    const cssHeight = canvas.getHeight() * zoom;
    for (const [scrollLeft, scrollTop] of [
      [0, 0],
      [Math.max(0, cssWidth - viewport.state.width), Math.max(0, cssHeight - viewport.state.height)],
    ]) {
      viewport.state.scrollLeft = scrollLeft;
      viewport.state.scrollTop = scrollTop;
      expect(cssWidth - scrollLeft).toBeGreaterThanOrEqual(viewport.state.width - 1e-6);
      expect(cssHeight - scrollTop).toBeGreaterThanOrEqual(viewport.state.height - 1e-6);
    }

    // Low zoom keeps fixed rotation handles reachable around the paper.
    canvas.virtualZoom(0.25);
    const lowCrop = canvas.getLabelCrop();
    for (const margin of [lowCrop.left, lowCrop.top, canvas.getWidth() - lowCrop.left - lowCrop.width,
      canvas.getHeight() - lowCrop.top - lowCrop.height]) {
      expect(margin * 0.25).toBeGreaterThanOrEqual(ROTATION_HANDLE_MARGIN - 1e-6);
    }
    expect(canvas.getWidth() * 0.25).toBeGreaterThanOrEqual(1186 - 1e-6);
    expect(canvas.getHeight() * 0.25).toBeGreaterThanOrEqual(742 - 1e-6);
  });

  it("keeps a visible paper edge when zooming far into the top-left workspace", () => {
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport, { width: 240, height: 96 });
    canvas.virtualZoom(1);
    const pointer = { x: 1186 * 0.05, y: 742 * 0.10 };
    const zoomAt = (canvas as unknown as {
      zoomAt(zoom: number, pointer?: { x: number; y: number }): void;
    }).zoomAt.bind(canvas);
    for (let step = 0; step < 22; step++) {
      zoomAt(canvas.getVirtualZoom() * 1.05, pointer);
    }
    const zoom = canvas.getVirtualZoom();
    expect(zoom).toBeCloseTo(1.05 ** 22, 6);
    const paper = paperOnScreen(canvas, viewport);
    const visibleWidth = Math.min(paper.right, viewport.state.width) -
      Math.max(paper.left, 0);
    const visibleHeight = Math.min(paper.bottom, viewport.state.height) -
      Math.max(paper.top, 0);
    expect(visibleWidth).toBeCloseTo(48, 6);
    expect(visibleHeight).toBeCloseTo(48, 6);
    expect(canvas.getWidth() * zoom).toBeGreaterThanOrEqual(viewport.state.width);
    expect(canvas.getHeight() * zoom).toBeGreaterThanOrEqual(viewport.state.height);

    // A smaller viewport must still bring the paper edge back into reach.
    viewport.state.width = 600;
    viewport.state.height = 400;
    canvas.ensureZoomVisible();
    const resized = paperOnScreen(canvas, viewport);
    expect(Math.min(resized.right, 600) - Math.max(resized.left, 0)).toBeCloseTo(48, 6);
    expect(Math.min(resized.bottom, 400) - Math.max(resized.top, 0)).toBeCloseTo(48, 6);
    expect(canvas.getWidth() * zoom).toBeGreaterThanOrEqual(600);
    expect(canvas.getHeight() * zoom).toBeGreaterThanOrEqual(400);
  });

  it("keeps a shrinking paper reachable after zooming far into bottom-right workspace", () => {
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport, { width: 240, height: 96 });
    canvas.virtualZoom(1);
    const pointer = { x: 1186 * 0.95, y: 742 * 0.90 };
    const zoomAt = (canvas as unknown as {
      zoomAt(zoom: number, pointer?: { x: number; y: number }): void;
    }).zoomAt.bind(canvas);
    for (let step = 0; step < 22; step++) {
      zoomAt(canvas.getVirtualZoom() * 1.05, pointer);
    }
    const zoom = canvas.getVirtualZoom();
    const checkReachable = () => {
      const paper = paperOnScreen(canvas, viewport);
      const visibleWidth = Math.min(paper.right, viewport.state.width) -
        Math.max(paper.left, 0);
      const visibleHeight = Math.min(paper.bottom, viewport.state.height) -
        Math.max(paper.top, 0);
      expect(visibleWidth).toBeCloseTo(Math.min(paper.width / 2, 48), 6);
      expect(visibleHeight).toBeCloseTo(Math.min(paper.height / 2, 48), 6);
    };
    checkReachable();

    canvas.setLabelSize(120, 60);
    checkReachable();
    canvas.setLabelSize(24, 12);
    checkReachable();
    expect(canvas.getWidth() * zoom).toBeGreaterThanOrEqual(viewport.state.width);
    expect(canvas.getHeight() * zoom).toBeGreaterThanOrEqual(viewport.state.height);
  });

  it("keeps device-pixel clarity and the existing raster limits for the expanded work area", () => {
    viewportDpr();
    const viewport = makeViewport(1186, 742);
    const canvas = makeEditor(viewport);
    canvas.setLabelSize(200, 600);
    canvas.virtualZoom(0.25);
    const retina = canvas.getRetinaScaling();
    expect(retina).toBeGreaterThan(0);
    expect(canvas.lowerCanvasEl.width).toBe(Math.trunc(canvas.getWidth() * retina));
    expect(canvas.lowerCanvasEl.height).toBe(Math.trunc(canvas.getHeight() * retina));
    expect(canvas.upperCanvasEl.width).toBe(Math.trunc(canvas.getWidth() * retina));
    expect(canvas.upperCanvasEl.height).toBe(Math.trunc(canvas.getHeight() * retina));

    canvas.setLabelSize(16384, 1);
    canvas.virtualZoom(1);
    for (const el of [canvas.lowerCanvasEl, canvas.upperCanvasEl]) {
      expect(Math.max(el.width, el.height)).toBeLessThanOrEqual(MAX_LABEL_DIMENSION);
      expect(el.width * el.height).toBeLessThanOrEqual(MAX_IMAGE_PIXELS);
    }
  });

  it("recenters the final paper at the current zoom after a paper replacement", () => {
    const viewport = makeViewport(1630, 947);
    const canvas = makeEditor(viewport, { width: 400, height: 240 });
    canvas.virtualZoom(2);
    expect(canvas.getVirtualZoom()).toBe(2);

    // A non-swapped size change keeps the old top-left corner, leaving the
    // new paper off-center until the document replacement recenters it.
    canvas.setLabelSize(96, 320);
    const shifted = paperOnScreen(canvas, viewport);
    expect((shifted.left + shifted.right) / 2).not.toBeCloseTo(1630 / 2, 3);

    canvas.centerView();
    const centered = paperOnScreen(canvas, viewport);
    expect((centered.left + centered.right) / 2).toBeCloseTo(1630 / 2, 6);
    expect((centered.top + centered.bottom) / 2).toBeCloseTo(947 / 2, 6);
    expect(canvas.getVirtualZoom()).toBe(2);

    // The same dimensions still recenter after a manual view move.
    viewport.state.scrollLeft += 120;
    viewport.state.scrollTop += 80;
    canvas.setLabelSize(96, 320);
    canvas.centerView();
    const sameSize = paperOnScreen(canvas, viewport);
    expect((sameSize.left + sameSize.right) / 2).toBeCloseTo(1630 / 2, 6);
    expect((sameSize.top + sameSize.bottom) / 2).toBeCloseTo(947 / 2, 6);
    expect(canvas.getVirtualZoom()).toBe(2);
  });

  it("keeps a large replacement paper centered and scrollable without shrinking it", () => {
    const viewport = makeViewport(900, 600);
    const canvas = makeEditor(viewport, { width: 400, height: 240 });
    canvas.virtualZoom(2);
    canvas.setLabelSize(800, 700);
    canvas.centerView();

    const zoom = canvas.getVirtualZoom();
    expect(zoom).toBe(2);
    const paper = paperOnScreen(canvas, viewport);
    expect(paper.width).toBe(1600);
    expect(paper.height).toBe(1400);
    expect((paper.left + paper.right) / 2).toBeCloseTo(900 / 2, 6);
    expect((paper.top + paper.bottom) / 2).toBeCloseTo(600 / 2, 6);
    expect(viewport.state.scrollLeft).toBeGreaterThan(0);
    expect(viewport.state.scrollTop).toBeGreaterThan(0);
    expect(canvas.getWidth() * zoom).toBeGreaterThan(900);
    expect(canvas.getHeight() * zoom).toBeGreaterThan(600);
    expect(canvas.getWidth() * zoom - viewport.state.scrollLeft).toBeGreaterThanOrEqual(900);
    expect(canvas.getHeight() * zoom - viewport.state.scrollTop).toBeGreaterThanOrEqual(600);
  });
});

function viewportDpr() {
  vi.stubGlobal("devicePixelRatio", 2);
}
