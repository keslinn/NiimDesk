// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric, DEFAULT_LABEL_PROPS } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { CanvasUtils } from "$/utils/canvas_utils";
import { FileUtils } from "$/utils/file_utils";

const canvases: CustomCanvas[] = [];
const elements: HTMLCanvasElement[] = [];

beforeEach(() => {
  configureFabric();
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
});

afterEach(async () => {
  vi.restoreAllMocks();
  while (canvases.length) await canvases.pop()!.dispose();
  while (elements.length) elements.pop()!.remove();
});

const makeCanvas = () => {
  const element = document.createElement("canvas");
  document.body.appendChild(element);
  elements.push(element);
  const canvas = new CustomCanvas(element, {
    width: 480, height: 360, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  canvases.push(canvas);
  // The state assertions below do not need the painted overlay. Fabric's
  // scheduled repaint would require a real 2D context in happy-dom.
  canvas.requestRenderAll = () => {};
  return canvas;
};

/** Document pixels with the object centre as the origin. */
const rect = (left: number, top: number, width: number, height: number) => {
  const object = new fabric.Rect({
    left, top, width, height, originX: "center", originY: "center", strokeWidth: 0, fill: "#222222",
  });
  object.setCoords();
  return object;
};

const fireMoving = (canvas: CustomCanvas, target: fabric.FabricObject) =>
  canvas.fire("object:moving", { target } as never);

const snapState = (canvas: CustomCanvas) =>
  canvas as unknown as { smartGuideX?: number; smartGuideY?: number };

describe("editor grid and smart snap", () => {
  it("snaps a pointer move to the 5 px grid", () => {
    const canvas = makeCanvas();
    const moving = rect(12, 13, 20, 10);
    canvas.add(moving);
    canvas.setGridSnap(true);

    fireMoving(canvas, moving);

    expect({ left: moving.left, top: moving.top }).toEqual({ left: 10, top: 15 });
  });

  it("keeps the same origin outside the dotted paper and disables grid snapping independently", () => {
    const canvas = makeCanvas();
    const moving = rect(-22, -33, 10, 10);
    canvas.add(moving);
    canvas.setSmartSnap(false);
    canvas.setGridSnap(true);
    fireMoving(canvas, moving);
    expect([moving.left, moving.top]).toEqual([-20, -35]);
    canvas.setGridSnap(false);
    moving.set({ left: -22, top: -33 });
    fireMoving(canvas, moving);
    expect([moving.left, moving.top]).toEqual([-22, -33]);
  });

  it("measures the current pointer position before Fabric refreshes object coordinates", () => {
    const canvas = makeCanvas();
    const moving = rect(121, 110, 20, 20);
    const edgeTarget = rect(240, 70, 60, 40);
    const centreTarget = rect(350, 195, 40, 40);
    canvas.add(moving, edgeTarget, centreTarget);
    [moving, edgeTarget, centreTarget].forEach(object => object.setCoords());
    // Fabric's dragHandler sets left/top, fires object:moving, and only then
    // calls setCoords. Simulate that ordering with the pre-drag aCoords.
    moving.set({ left: 198, top: 193 });
    canvas.setSmartSnap(true);

    fireMoving(canvas, moving);

    // Right edge 208 aligns to the first target's left edge 210; the centre
    // 193 aligns to the second target's centre 195. Both guides are active.
    expect({ left: moving.left, top: moving.top }).toEqual({ left: 200, top: 195 });
    expect(snapState(canvas).smartGuideX).toBe(210);
    expect(snapState(canvas).smartGuideY).toBe(195);

    canvas.fire("mouse:up", {} as never);
    expect(snapState(canvas).smartGuideX).toBeUndefined();
    expect(snapState(canvas).smartGuideY).toBeUndefined();
  });

  it("snaps to the same safe edges with the guide hidden or shown", () => {
    const canvas = makeCanvas();
    const moving = rect(100, 100, 20, 20);
    canvas.add(moving);
    canvas.setSmartSnap(true);
    const { left, top } = canvas.getSafeAreaBounds();
    for (const visible of [false, true]) {
      canvas.setSafeAreaVisible(visible);
      moving.set({ left: left + 12, top: top + 9 });
      fireMoving(canvas, moving);
      expect(moving.getBoundingRect()).toMatchObject({ left, top });
    }
  });

  it("keeps the safe-area switch independent and leaves the document unchanged", () => {
    const canvas = makeCanvas();
    const object = rect(20, 20, 10, 10);
    canvas.add(object);
    const before = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    const state = canvas as unknown as {
      safeAreaVisible: boolean;
      gridEnabled: boolean;
      smartSnap: boolean;
    };

    canvas.setSafeAreaVisible(false);
    canvas.setGridEnabled(true);
    canvas.setSmartSnap(false);

    expect(state.safeAreaVisible).toBe(false);
    expect(state.gridEnabled).toBe(true);
    expect(state.smartSnap).toBe(false);
    expect({ left: object.left, top: object.top }).toEqual({ left: 20, top: 20 });
    expect(JSON.stringify(CanvasUtils.serializeCanvas(canvas))).toBe(before);
  });

  it("keeps the editor grid out of a saved thumbnail and restores its toggle", () => {
    const canvas = makeCanvas();
    canvas.setGridEnabled(true);
    const gridStates: boolean[] = [];
    vi.spyOn(canvas, "toDataURL").mockImplementation(() => {
      gridStates.push(canvas.isGridEnabled());
      return "data:image/jpeg;base64,AAAA";
    });

    const template = FileUtils.makeExportedLabel(canvas, DEFAULT_LABEL_PROPS, false);

    expect(gridStates).toEqual([false]);
    expect(template.thumbnailBase64).toBe("data:image/jpeg;base64,AAAA");
    expect(canvas.isGridEnabled()).toBe(true);
  });

  it("restores the editor grid when thumbnail encoding fails", () => {
    const canvas = makeCanvas();
    canvas.setGridEnabled(true);
    vi.spyOn(canvas, "toDataURL").mockImplementation(() => {
      throw new Error("canvas too large");
    });

    const template = FileUtils.makeExportedLabel(canvas, DEFAULT_LABEL_PROPS, false);

    expect(template).not.toHaveProperty("thumbnailBase64");
    expect(canvas.isGridEnabled()).toBe(true);
  });

  it("moves an object by exactly one pixel through the nudge path used by arrow keys", () => {
    const moving = rect(20, 20, 10, 10);
    CanvasUtils.nudge(moving, 1, -1, new Map());
    expect({ left: moving.left, top: moving.top }).toEqual({ left: 21, top: 19 });
  });
});
