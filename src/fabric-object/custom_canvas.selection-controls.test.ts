// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric, EDITOR_CANVAS_MARGIN } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { EditorSelection } from "$/fabric-object/editor_selection";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import Barcode from "$/fabric-object/barcode";
import QRCode from "$/fabric-object/qrcode";
import ArUcoMarker from "$/fabric-object/aruco";
import { FileUtils } from "$/utils/file_utils";
import { loadSvgVector } from "$/utils/svg_import";
import { CanvasUtils } from "$/utils/canvas_utils";
import {
  ROTATION_CONNECTOR_LENGTH,
  ROTATION_HANDLE_DIAMETER,
  ROTATION_HANDLE_MARGIN,
  ROTATION_HANDLE_OFFSET,
  ROTATION_CURSOR,
  ROTATION_SNAP_ANGLE,
  ROTATION_SNAP_TOLERANCE,
  ROTATION_SNAP_THRESHOLD,
  ROTATION_TOUCH_HIT_RADIUS,
  SCALE_HANDLE_SIZE,
  SELECTION_BLUE,
  SELECTION_WHITE,
  SELECTION_BORDER_WIDTH,
} from "$/fabric-object/selection_controls";

const canvases: CustomCanvas[] = [];
const elements: HTMLElement[] = [];

beforeEach(() => {
  configureFabric();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    const stack: typeof matrix[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: (...next: [number, number, number, number, number, number]) => {
        matrix = fabric.util.multiplyTransformMatrices(matrix, next) as typeof matrix;
      },
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({
        width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1,
      }),
      getImageData: () => new ImageData(1, 1),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  while (canvases.length) await canvases.pop()!.dispose();
  while (elements.length) elements.pop()!.remove();
});

const makeCanvas = (size = { width: 400, height: 300 }) => {
  const element = document.createElement("canvas");
  document.body.appendChild(element);
  elements.push(element);
  const canvas = new CustomCanvas(element, {
    width: size.width, height: size.height, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  canvases.push(canvas);
  canvas.requestRenderAll = () => {};
  return canvas;
};

const centeredRect = (width = 60, height = 40) => new fabric.Rect({
  left: 200, top: 150, width, height, originX: "center", originY: "center",
  strokeWidth: 0, fill: "#222222",
});

type Call = { op: string; args: unknown[]; fillStyle?: string; strokeStyle?: string; lineWidth?: number };

const recordingContext = () => {
  const calls: Call[] = [];
  const state: Record<string, unknown> = { fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1 };
  const record = (op: string, args: unknown[] = []) =>
    calls.push({ op, args, fillStyle: state.fillStyle as string, strokeStyle: state.strokeStyle as string,
      lineWidth: state.lineWidth as number });
  const ctx = new Proxy({
    save: () => record("save"),
    restore: () => record("restore"),
    setTransform: (...args: number[]) => record("setTransform", args),
    translate: (...args: number[]) => record("translate", args),
    rotate: (...args: number[]) => record("rotate", args),
    scale: () => {},
    transform: () => {},
    setLineDash: (...args: unknown[]) => record("setLineDash", args),
    beginPath: () => record("beginPath"),
    moveTo: (...args: number[]) => record("moveTo", args),
    lineTo: (...args: number[]) => record("lineTo", args),
    arc: (...args: number[]) => record("arc", args),
    fill: () => record("fill"),
    stroke: () => record("stroke"),
    fillRect: (...args: number[]) => record("fillRect", args),
    strokeRect: (...args: number[]) => record("strokeRect", args),
  }, {
    get: (target, prop) => {
      const own = Reflect.get(target, prop);
      if (own !== undefined) return own;
      if (typeof prop === "string" && prop in state) return state[prop];
      return () => {};
    },
    set: (target, prop, value) => {
      if (typeof prop === "string") state[prop] = value;
      else Reflect.set(target, prop, value);
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
};

const placeCanvasOnScreen = (canvas: CustomCanvas) => {
  const upper = canvas.upperCanvasEl;
  const rect = {
    x: 120, y: 80, left: 120, top: 80, width: upper.width, height: upper.height,
    right: 120 + upper.width, bottom: 80 + upper.height, toJSON: () => ({}),
  } as DOMRect;
  vi.spyOn(upper, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(canvas.lowerCanvasEl, "getBoundingClientRect").mockReturnValue(rect);
  canvas.calcOffset();
};

const placeCanvasOnScreenAtZoom = (canvas: CustomCanvas) => {
  const upper = canvas.upperCanvasEl;
  const width = parseFloat(upper.style.width) || upper.width;
  const height = parseFloat(upper.style.height) || upper.height;
  const rect = {
    x: 120, y: 80, left: 120, top: 80, width, height,
    right: 120 + width, bottom: 80 + height, toJSON: () => ({}),
  } as DOMRect;
  vi.spyOn(upper, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(canvas.lowerCanvasEl, "getBoundingClientRect").mockReturnValue(rect);
  canvas.calcOffset();
};

const clientPointForViewport = (canvas: CustomCanvas, point: fabric.Point) => {
  const rect = canvas.upperCanvasEl.getBoundingClientRect();
  const retina = canvas.getRetinaScaling();
  return {
    clientX: rect.left + point.x * retina / (canvas.upperCanvasEl.width / rect.width),
    clientY: rect.top + point.y * retina / (canvas.upperCanvasEl.height / rect.height),
  };
};

const clientPointForScene = (canvas: CustomCanvas, point: fabric.Point) => {
  const viewport = fabric.util.sendPointToPlane(point, canvas.viewportTransform, undefined);
  return clientPointForViewport(canvas, viewport);
};

const hoverAt = (canvas: CustomCanvas, point: fabric.Point, init: MouseEventInit = {}) => {
  canvas.upperCanvasEl.dispatchEvent(new MouseEvent("mousemove", {
    bubbles: true, cancelable: true, ...clientPointForViewport(canvas, point), ...init,
  }));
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

const activeRect = (canvas: CustomCanvas, width = 60, height = 40) => {
  const rect = centeredRect(width, height);
  canvas.add(rect);
  canvas.setActiveObject(rect);
  rect.setCoords();
  return rect;
};

const makeEditorCanvas = (width = 400, height = 240) => {
  const canvas = makeCanvas({ width, height });
  canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
  return canvas;
};

const edgeRect = (canvas: CustomCanvas, patch: Partial<fabric.Rect> = {}) => {
  const rect = new fabric.Rect({
    left: 200, top: 24, width: 64, height: 48, originX: "center", originY: "center",
    strokeWidth: 0, fill: "#000000", ...patch,
  });
  canvas.add(rect);
  canvas.setActiveObject(rect);
  rect.setCoords();
  return rect;
};

const touchContact = (target: Element, point: { clientX: number; clientY: number }, identifier = 1) => ({
  identifier, target, clientX: point.clientX, clientY: point.clientY,
  pageX: point.clientX, pageY: point.clientY,
});

const dispatchTouch = (
  type: string,
  target: Element,
  touches: ReturnType<typeof touchContact>[],
  changed: ReturnType<typeof touchContact>[],
) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: touches },
    changedTouches: { value: changed },
  });
  target.dispatchEvent(event);
};

const touchDragAt = (
  canvas: CustomCanvas,
  from: { clientX: number; clientY: number },
  to: { clientX: number; clientY: number },
) => {
  const el = canvas.upperCanvasEl;
  const start = touchContact(el, from);
  dispatchTouch("touchstart", el, [start], [start]);
  const move = touchContact(el, to);
  dispatchTouch("touchmove", el, [move], [move]);
  dispatchTouch("touchend", el, [], [move]);
};

describe("R14 fixed-screen selection controls", () => {
  it("paints 7px squares, a 10px rotation handle and a 20px connector at every zoom", () => {
    const canvas = makeCanvas();
    const rect = activeRect(canvas);
    for (const zoom of [0.5, 1, 2, 3]) {
      canvas.virtualZoom(zoom);
      rect.setCoords();
      const { ctx, calls } = recordingContext();
      rect._renderControls(ctx);

      // The border is 1 CSS px and uses the design blue.
      const border = calls.find(call => call.op === "strokeRect" && Number(call.args[2]) > 20)!;
      expect(border.lineWidth).toBeCloseTo(SELECTION_BORDER_WIDTH / zoom, 9);
      expect(border.strokeStyle).toBe(SELECTION_BLUE);
      expect(Number(border.args[2]) * zoom).toBeCloseTo(rect.width * zoom + SELECTION_BORDER_WIDTH, 6);

      // Eight existing scale controls are 7×7 CSS px white squares with blue 1 px borders.
      const squares = calls.filter(call => call.op === "fillRect");
      expect(squares).toHaveLength(8);
      for (const square of squares) {
        expect(square.fillStyle).toBe(SELECTION_WHITE);
        expect(square.args.slice(2)).toEqual([SCALE_HANDLE_SIZE, SCALE_HANDLE_SIZE]);
      }
      const squareBorders = calls.filter(call => call.op === "strokeRect" && call.args[2] === 6);
      expect(squareBorders).toHaveLength(8);
      for (const border of squareBorders) {
        expect(border.strokeStyle).toBe(SELECTION_BLUE);
        expect(border.lineWidth).toBe(SELECTION_BORDER_WIDTH);
      }

      // The only circular control is the 10 CSS px rotation handle.
      const arcs = calls.filter(call => call.op === "arc");
      expect(arcs.map(call => call.args[2])).toEqual([
        ROTATION_HANDLE_DIAMETER / 2,
        ROTATION_HANDLE_DIAMETER / 2 - SELECTION_BORDER_WIDTH / 2,
      ]);

      // The connector is a 20 CSS px long, 1 px blue line to the circle edge.
      const lines = calls.filter(call => call.op === "moveTo" || call.op === "lineTo");
      expect(lines).toHaveLength(2);
      const start = lines[0].args as number[];
      const end = lines[1].args as number[];
      expect(Math.hypot(end[0] - start[0], end[1] - start[1])).toBeCloseTo(ROTATION_CONNECTOR_LENGTH, 6);
      const connectorStroke = calls.find(call => call.op === "stroke")!;
      expect(connectorStroke.lineWidth).toBe(SELECTION_BORDER_WIDTH);
      expect(connectorStroke.strokeStyle).toBe(SELECTION_BLUE);

      // The handle sits 20 px connector + 5 px radius above the selection top edge.
      const center = rect.getCenterPoint().transform(canvas.viewportTransform);
      const mtr = rect.oCoords.mtr;
      expect((center.y - rect.height / 2 - mtr.y) * zoom).toBeCloseTo(ROTATION_HANDLE_OFFSET, 6);
    }
  });

  it("keeps the rotation-only cursor and hit areas faithful after zoom changes", () => {
    const canvas = makeCanvas();
    const rect = activeRect(canvas);
    placeCanvasOnScreen(canvas);
    for (const zoom of [0.5, 1, 2]) {
      canvas.virtualZoom(zoom);
      placeCanvasOnScreen(canvas);
      rect.setCoords();
      hoverAt(canvas, rect.oCoords.mtr);
      expect(canvas.upperCanvasEl.style.cursor).toBe(ROTATION_CURSOR);
      expect(canvas.upperCanvasEl.style.cursor).not.toBe("crosshair");

      hoverAt(canvas, rect.oCoords.br);
      expect(canvas.upperCanvasEl.style.cursor).not.toBe(ROTATION_CURSOR);
      expect(canvas.upperCanvasEl.style.cursor).toContain("resize");

      // The freshly zoomed handle still starts rotation immediately.
      const center = rect.getCenterPoint();
      const from = clientPointForViewport(canvas, rect.oCoords.mtr);
      const target = new fabric.Point(center.x + 80, center.y - 80);
      dragAt(canvas, from, clientPointForScene(canvas, target));
      expect(rect.angle).not.toBe(0);
      rect.set({ angle: 0 });
      rect.setCoords();
    }
    rect.set({ lockRotation: true });
    rect.setCoords();
    hoverAt(canvas, rect.oCoords.mtr);
    expect(canvas.upperCanvasEl.style.cursor).toBe("not-allowed");
    rect.set({ lockRotation: false });
  });

  it("uses the local 16px rotation icon with an 8px centred hotspot and crosshair fallback", () => {
    const match = /^url\("data:image\/svg\+xml,([^"]+)"\) 8 8, crosshair$/.exec(ROTATION_CURSOR);
    expect(match).not.toBeNull();
    const svg = decodeURIComponent(match![1]);
    expect(svg).toContain('width="16" height="16" viewBox="0 0 24 24"');
    expect(svg).toContain(`stroke="${SELECTION_BLUE}"`);
    expect(svg).toContain(
      '<path d="M20.0092 2V5.13219C20.0092 5.42605 19.6418 5.55908 19.4537 5.33333C17.6226 3.2875 14.9617 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12"/>',
    );
  });

  it("gives exact resize cursors independent of aspect ratio and rotated in 45-degree steps", () => {
    const canvas = makeCanvas();
    placeCanvasOnScreen(canvas);
    const unrotated = {
      tl: "nw-resize", tr: "ne-resize", br: "se-resize", bl: "sw-resize",
      ml: "w-resize", mr: "e-resize", mt: "n-resize", mb: "s-resize",
    };
    const quarterTurn = {
      tl: "ne-resize", tr: "se-resize", br: "sw-resize", bl: "nw-resize",
      ml: "n-resize", mr: "s-resize", mt: "e-resize", mb: "w-resize",
    };
    const thirtyFive = {
      tl: "n-resize", tr: "e-resize", br: "s-resize", bl: "w-resize",
      ml: "nw-resize", mr: "se-resize", mt: "ne-resize", mb: "sw-resize",
    };
    const cases = [
      { width: 160, height: 40, angle: 0, expected: unrotated },
      { width: 40, height: 160, angle: 0, expected: unrotated },
      { width: 160, height: 40, angle: 90, expected: quarterTurn },
      { width: 40, height: 160, angle: 90, expected: quarterTurn },
      { width: 160, height: 40, angle: 35, expected: thirtyFive },
    ];
    for (const { width, height, angle, expected } of cases) {
      const rect = centeredRect(width, height);
      canvas.add(rect);
      canvas.setActiveObject(rect);
      rect.set({ angle });
      rect.setCoords();
      for (const [key, cursor] of Object.entries(expected)) {
        hoverAt(canvas, rect.oCoords[key]);
        expect(canvas.upperCanvasEl.style.cursor, `${width}x${height}@${angle} ${key}`).toBe(cursor);
      }
      canvas.remove(rect);
    }
  });

  it("preserves locked and modifier-skew resize cursors", () => {
    const canvas = makeCanvas();
    const rect = activeRect(canvas, 160, 40);
    placeCanvasOnScreen(canvas);
    const cursorAt = (key: string, init: MouseEventInit = {}) => {
      hoverAt(canvas, rect.oCoords[key], init);
      return canvas.upperCanvasEl.style.cursor;
    };
    for (const lock of ["lockScalingX", "lockScalingY"] as const) {
      rect.set({ [lock]: true });
      rect.setCoords();
      expect(cursorAt("tl")).toBe("not-allowed");
      expect(cursorAt("br")).toBe("not-allowed");
      rect.set({ [lock]: false });
      rect.setCoords();
      expect(cursorAt("tl")).toBe("nw-resize");
      expect(cursorAt("br")).toBe("se-resize");
    }
    const altKey = canvas.altActionKey!;
    expect(cursorAt("mr", { [altKey]: true } as MouseEventInit)).toBe("ns-resize");
    expect(cursorAt("mr")).toBe("e-resize");
  });

  it("resolves crowded handles by nearest centre and keeps rotation off corners", () => {
    const canvas = makeCanvas();
    const rect = activeRect(canvas, 10, 10);
    canvas.virtualZoom(2);
    rect.setCoords();
    const zoom = canvas.getVirtualZoom();
    const tl = rect.oCoords.tl;
    const tr = rect.oCoords.tr;
    const mt = rect.oCoords.mt;
    const mtr = rect.oCoords.mtr;
    expect(rect.findControl(new fabric.Point(tl.x, tl.y), true)?.key).toBe("tl");
    expect(rect.findControl(new fabric.Point(tr.x, tr.y), true)?.key).toBe("tr");
    // Between top-centre and the rotation handle, the nearer handle wins.
    expect(rect.findControl(new fabric.Point(mt.x, mt.y - 4 / zoom), true)?.key).toBe("mt");
    expect(rect.findControl(new fabric.Point(mtr.x, mtr.y + 4 / zoom), true)?.key).toBe("mtr");
    // The corners keep scale activation instead of gaining an outer rotate zone.
    expect(rect.findControl(new fabric.Point(tl.x - 6 / zoom, tl.y - 6 / zoom))?.key).toBe("tl");
    expect(rect.findControl(new fabric.Point(tl.x - 11 / zoom, tl.y - 11 / zoom))).toBeUndefined();
  });

  it("snaps only within 10 degrees of the quarter turns and keeps free angles", () => {
    const canvas = makeCanvas();
    const rect = activeRect(canvas);
    canvas.virtualZoom(2);
    placeCanvasOnScreen(canvas);
    const samples = [5, 17, 45, 85, 96, 135, 175, 353];
    const expected = [0, 17, 45, 90, 90, 135, 180, 0];
    for (let index = 0; index < samples.length; index++) {
      rect.set({ angle: 0 });
      rect.setCoords();
      const center = rect.getCenterPoint();
      const start = clientPointForViewport(canvas, rect.oCoords.mtr);
      const radians = ((-90 + samples[index]) * Math.PI) / 180;
      const pointer = new fabric.Point(center.x + 100 * Math.cos(radians), center.y + 100 * Math.sin(radians));
      dragAt(canvas, start, clientPointForScene(canvas, pointer));
      expect(rect.angle).toBeCloseTo(expected[index], 6);
      if (expected[index] === 0) expect(rect.angle).toBe(0);
    }
    // Strictly below 10 degrees: exact boundary values stay free.
    for (const [sample, expectedAngle] of [[10, 10], [80, 80], [100, 100], [350, 350], [355, 0]] as const) {
      rect.set({ angle: 0 });
      rect.setCoords();
      const center = rect.getCenterPoint();
      const start = clientPointForViewport(canvas, rect.oCoords.mtr);
      const radians = ((-90 + sample) * Math.PI) / 180;
      const pointer = new fabric.Point(center.x + 100 * Math.cos(radians), center.y + 100 * Math.sin(radians));
      dragAt(canvas, start, clientPointForScene(canvas, pointer));
      expect(rect.angle).toBeCloseTo(expectedAngle, 6);
    }
  });

  it("rotates a multi-selection with the same quarter-turn snap and fixed handle", () => {
    const canvas = makeCanvas();
    const a = centeredRect(30, 20);
    a.set({ left: 170, top: 150 });
    a.setCoords();
    const b = centeredRect(30, 20);
    b.set({ left: 230, top: 150 });
    b.setCoords();
    canvas.add(a, b);
    const selection = new EditorSelection([a, b], { canvas });
    canvas.discardActiveObject();
    canvas.setActiveObject(selection);
    selection.setCoords();
    canvas.virtualZoom(2);
    placeCanvasOnScreen(canvas);
    expect(selection.snapAngle).toBe(ROTATION_SNAP_ANGLE);
    expect(selection.snapThreshold).toBeCloseTo(ROTATION_SNAP_TOLERANCE, 6);
    expect(selection.isControlVisible("mtr")).toBe(true);
    const top = selection.oCoords.mt;
    expect((top.y - selection.oCoords.mtr.y) * canvas.getVirtualZoom()).toBeCloseTo(ROTATION_HANDLE_OFFSET, 6);
    for (const [sample, expected] of [[5, 0], [17, 17], [85, 90], [353, 0]] as const) {
      selection.set({ angle: 0 });
      selection.setCoords();
      const center = selection.getCenterPoint();
      const start = clientPointForViewport(canvas, selection.oCoords.mtr);
      const radians = ((-90 + sample) * Math.PI) / 180;
      const pointer = new fabric.Point(center.x + 100 * Math.cos(radians), center.y + 100 * Math.sin(radians));
      dragAt(canvas, start, clientPointForScene(canvas, pointer));
      expect(selection.angle).toBeCloseTo(expected, 6);
    }
  });

  it.each([
    { side: "mb", angle: 0, originY: "bottom" },
    { side: "mt", angle: 30, originY: "top" },
    { side: "mb", angle: 90, originY: "center" },
    { side: "mt", angle: -90, originY: "bottom" },
  ] as const)("reflows vertical text at $side, keeping the opposite midpoint at $angle degrees", ({
    side, angle, originY,
  }) => {
    const canvas = makeCanvas();
    const box = new TextboxExt("财务部档案", { fontSize: 20, originX: "center", originY, angle,
      scaleX: 1.3, scaleY: 1.5, labelDeskAutoWidth: true, strokeWidth: 1 });
    box.setVerticalText(true);
    box.setPositionByOrigin(new fabric.Point(200, 150), "center", "center");
    canvas.add(box);
    canvas.setActiveObject(box);
    canvas.virtualZoom(2);
    placeCanvasOnScreenAtZoom(canvas);
    box.setCoords();
    const modified = vi.fn();
    canvas.on("object:modified", modified);
    const radians = fabric.util.degreesToRadians(angle);
    const opposite = side === "mt" ? "mb" : "mt";
    const anchor = box.oCoords[opposite];
    const handle = box.oCoords[side];
    expect(box.isControlVisible(side)).toBe(true);
    expect(box.isControlVisible("ml")).toBe(false);
    expect(box.isControlVisible("mr")).toBe(false);
    expect(box.findControl(handle)?.key).toBe(side);
    expect(box.findControl(box.oCoords.mtr)?.key).toBe("mtr");
    const from = clientPointForViewport(canvas, handle);
    const step = (x: number, y: number) => clientPointForViewport(canvas,
      handle.add(new fabric.Point(x, y).rotate(radians)));
    const before = box.toObject();
    dragAt(canvas, from, step(8, 0));
    expect(box.toObject()).toEqual(before);
    expect(modified).not.toHaveBeenCalled();
    dragAt(canvas, from, step(5, side === "mt" ? 54 : -54));
    expect(modified).toHaveBeenCalledTimes(1);
    expect(box.autoHeight).toBe(false);
    expect(box.height).toBeCloseTo(64, 6);
    expect(box.textLines).toEqual(["财务部", "档案"]);
    expect(box.oCoords[opposite].distanceFrom(anchor)).toBeCloseTo(0, 6);
    expect(box).toMatchObject({ angle, originY, fontSize: 20, scaleX: 1.3, scaleY: 1.5 });
    const current = box.oCoords[side];
    dragAt(canvas, clientPointForViewport(canvas, current), clientPointForViewport(canvas, handle));
    expect(box.autoHeight).toBe(false);
    expect(box.height).toBeCloseTo(100, 6);
    expect(modified).toHaveBeenCalledTimes(2);
    expect(box.oCoords[opposite].distanceFrom(anchor)).toBeCloseTo(0, 6);
    box.set("lockScalingY", true);
    expect(box.isControlVisible(side)).toBe(false);
    box.set({ lockScalingY: false, editable: false });
    expect(box.isControlVisible(side)).toBe(false);
  });

  it("keeps automatic height when a fractional single glyph already fills the shortest column", () => {
    const canvas = makeCanvas();
    const box = new TextboxExt("字", { fontSize: 12 * 25.4 * 8 / 72, left: 150, top: 140 });
    box.setVerticalText(true);
    canvas.add(box);
    canvas.setActiveObject(box);
    placeCanvasOnScreen(canvas);
    box.setCoords();
    const before = box.toObject();
    const modified = vi.fn();
    canvas.on("object:modified", modified);
    const at = clientPointForViewport(canvas, box.oCoords.mb);
    dragAt(canvas, at, { ...at, clientY: at.clientY - 9 });
    expect(box.toObject()).toEqual(before);
    expect(modified).not.toHaveBeenCalled();
  });

  it("keeps each object type's existing controls, limits and serialized geometry", async () => {
    expect(ROTATION_SNAP_ANGLE).toBe(90);
    expect(ROTATION_SNAP_THRESHOLD).toBeLessThan(ROTATION_SNAP_TOLERANCE);
    expect(ROTATION_SNAP_THRESHOLD).toBeCloseTo(ROTATION_SNAP_TOLERANCE, 6);

    const text = new TextboxExt("Hi");
    expect({ ml: text.isControlVisible("ml"), mr: text.isControlVisible("mr"),
      mt: text.isControlVisible("mt"), mb: text.isControlVisible("mb"), mtr: text.isControlVisible("mtr") })
      .toEqual({ ml: true, mr: true, mt: false, mb: false, mtr: true });
    text.setVerticalText(true);
    expect(text.isControlVisible("mt")).toBe(true);
    expect(text.isControlVisible("mb")).toBe(true);
    expect(text.isControlVisible("ml")).toBe(false);
    expect(text.isControlVisible("mr")).toBe(false);
    expect(text.isControlVisible("mtr")).toBe(true);

    const code = new Barcode({ text: "123456789", encoding: "CODE128B", height: 32 });
    expect(code.isControlVisible("mtr")).toBe(false);
    expect(code.isControlVisible("mt")).toBe(true);
    expect(code.isControlVisible("mb")).toBe(true);
    expect(code.isControlVisible("tl")).toBe(false);
    const qr = new QRCode({ size: 40 });
    expect(qr.isControlVisible("br")).toBe(true);
    expect(qr.isControlVisible("mtr")).toBe(true);
    expect(qr.isControlVisible("ml")).toBe(false);
    expect(qr.isControlVisible("tl")).toBe(false);
    expect(qr.isControlVisible("tr")).toBe(false);
    expect(qr.isControlVisible("bl")).toBe(false);
    expect(qr.isControlVisible("mt")).toBe(false);
    expect(qr.isControlVisible("mr")).toBe(false);
    expect(qr.isControlVisible("mb")).toBe(false);
    const marker = new ArUcoMarker({});
    expect(marker.isControlVisible("br")).toBe(true);
    expect(marker.isControlVisible("mtr")).toBe(true);

    const line = new fabric.Polyline([{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    expect(line.isControlVisible("ml")).toBe(true);
    expect(line.isControlVisible("mtr")).toBe(true);
    expect(line.isControlVisible("tl")).toBe(false);

    const canvas = makeCanvas();
    activeRect(canvas);

    // Old files keep position, size and angle; interaction state is never serialized.
    const state = {
      version: "7.4.0",
      objects: [{ type: "Rect", left: 30, top: 20, width: 41, height: 23, angle: 37, scaleX: 1.25, scaleY: 1 }],
    } as unknown as Parameters<typeof FileUtils.loadCanvasState>[1];
    const reopened = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false } as never);
    await FileUtils.loadCanvasState(reopened, state);
    const loaded = reopened.getObjects()[0] as fabric.Rect;
    expect(loaded).toMatchObject({ left: 30, top: 20, width: 41, height: 23, angle: 37, scaleX: 1.25, scaleY: 1 });
    expect(loaded.snapAngle).toBe(ROTATION_SNAP_ANGLE);
    expect(loaded.snapThreshold).toBeCloseTo(ROTATION_SNAP_TOLERANCE, 6);
    const serialized = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    expect(serialized).not.toMatch(/snapAngle|snapThreshold|borderColor|cornerSize|cornerColor|selection|controls/);
    reopened.dispose();

    const svg = await loadSvgVector(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect x="0" y="0" width="40" height="20"/></svg>`,
      "shape.svg",
    );
    expect(svg.object.snapAngle).toBe(ROTATION_SNAP_ANGLE);
    expect(svg.object.snapThreshold).toBeCloseTo(ROTATION_SNAP_TOLERANCE, 6);
  });

  it("keeps edge-touching rotation handles visible and immediately hittable at 31% zoom", () => {
    const canvas = makeEditorCanvas();
    const rect = edgeRect(canvas);
    expect(canvas.getLabelCrop()).toEqual({
      left: EDITOR_CANVAS_MARGIN, top: EDITOR_CANVAS_MARGIN, width: 400, height: 240,
    });
    canvas.virtualZoom(2);
    expect(canvas.getLabelCrop().left).toBe(EDITOR_CANVAS_MARGIN);
    canvas.virtualZoom(1);
    for (let index = 0; index < 23; index++) canvas.virtualZoomOut();
    const zoom = canvas.getVirtualZoom();
    expect(zoom).toBeLessThan(0.32);
    const padding = canvas.getLabelCrop().left;
    expect(padding).toBeGreaterThan(EDITOR_CANVAS_MARGIN);
    expect(padding * zoom).toBeGreaterThanOrEqual(ROTATION_HANDLE_MARGIN - 1e-6);
    expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, padding, padding]);
    expect(canvas.getWidth()).toBe(400 + padding * 2);
    expect(canvas.getHeight()).toBe(240 + padding * 2);
    const cssWidth = canvas.getWidth() * zoom;
    const cssHeight = canvas.getHeight() * zoom;
    const handle = rect.oCoords.mtr;
    expect(handle.x * zoom).toBeGreaterThanOrEqual(ROTATION_TOUCH_HIT_RADIUS - 1e-6);
    expect(handle.x * zoom).toBeLessThanOrEqual(cssWidth - ROTATION_TOUCH_HIT_RADIUS + 1e-6);
    expect(handle.y * zoom).toBeGreaterThanOrEqual(ROTATION_TOUCH_HIT_RADIUS - 1e-6);
    expect(handle.y * zoom).toBeLessThanOrEqual(cssHeight - ROTATION_TOUCH_HIT_RADIUS + 1e-6);
    expect((rect.getCenterPoint().transform(canvas.viewportTransform).y - rect.height / 2 - handle.y) * zoom)
      .toBeCloseTo(ROTATION_HANDLE_OFFSET, 6);
    expect(rect.findControl(new fabric.Point(handle.x, handle.y), true)?.key).toBe("mtr");

    // No manual setCoords: changing zoom refreshes the handle hit and cursor.
    placeCanvasOnScreen(canvas);
    hoverAt(canvas, handle);
    expect(canvas.upperCanvasEl.style.cursor).toBe(ROTATION_CURSOR);
    const center = rect.getCenterPoint();
    dragAt(canvas, clientPointForViewport(canvas, handle),
      clientPointForScene(canvas, new fabric.Point(center.x + 60, center.y - 60)));
    expect(rect.angle).not.toBe(0);
  });

  it.each([
    { angle: 0, left: 200, top: 24 },
    { angle: 90, left: 376, top: 120 },
    { angle: 180, left: 200, top: 216 },
    { angle: 270, left: 24, top: 120 },
  ])("keeps the rotation handle inside the canvas on all paper edges at $angle degrees", ({ angle, left, top }) => {
    const canvas = makeEditorCanvas();
    const rect = edgeRect(canvas, { angle, left, top });
    canvas.virtualZoom(0.25);
    const zoom = canvas.getVirtualZoom();
    const padding = canvas.getLabelCrop().left;
    expect(padding).toBe(160);
    expect(padding * zoom).toBeCloseTo(ROTATION_HANDLE_MARGIN, 6);
    const handle = rect.oCoords.mtr;
    const cssWidth = canvas.getWidth() * zoom;
    const cssHeight = canvas.getHeight() * zoom;
    expect(handle.x * zoom).toBeGreaterThanOrEqual(ROTATION_TOUCH_HIT_RADIUS - 1e-6);
    expect(handle.x * zoom).toBeLessThanOrEqual(cssWidth - ROTATION_TOUCH_HIT_RADIUS + 1e-6);
    expect(handle.y * zoom).toBeGreaterThanOrEqual(ROTATION_TOUCH_HIT_RADIUS - 1e-6);
    expect(handle.y * zoom).toBeLessThanOrEqual(cssHeight - ROTATION_TOUCH_HIT_RADIUS + 1e-6);
    expect(rect.findControl(new fabric.Point(handle.x, handle.y), false)?.key).toBe("mtr");
    expect(rect.findControl(new fabric.Point(handle.x, handle.y), true)?.key).toBe("mtr");
  });

  it("restores normal padding on zoom round trips and fits low-zoom display margins once", () => {
    const canvas = makeEditorCanvas();
    const rect = edgeRect(canvas);
    const before = CanvasUtils.serializeCanvas(canvas);
    canvas.virtualZoom(2);
    expect(canvas.getLabelCrop()).toEqual({ left: 48, top: 48, width: 400, height: 240 });
    canvas.virtualZoom(0.31);
    const lowPadding = canvas.getLabelCrop().left;
    expect(lowPadding).toBeGreaterThan(48);
    expect(JSON.stringify(CanvasUtils.serializeCanvas(canvas))).toBe(JSON.stringify(before));
    expect(rect).toMatchObject({ left: 200, top: 24, width: 64, height: 48 });
    canvas.resetVirtualZoom();
    expect(canvas.getVirtualZoom()).toBe(1);
    expect(canvas.getLabelCrop()).toEqual({ left: 48, top: 48, width: 400, height: 240 });
    expect(canvas.viewportTransform).toEqual([1, 0, 0, 1, 48, 48]);

    let zoomUpdates = 0;
    canvas.onZoomChange = () => { zoomUpdates++; };
    canvas.virtualZoom(0.25);
    expect(canvas.getLabelCrop().left).toBe(160);
    canvas.fitVirtualZoom(300, 200);
    const fitZoom = canvas.getVirtualZoom();
    expect(zoomUpdates).toBe(2);
    expect(fitZoom).toBeCloseTo(0.5, 6);
    expect(canvas.getLabelCrop().left).toBe(80);
    expect(canvas.getWidth() * fitZoom).toBeLessThanOrEqual(300 + 1e-6);
    expect(canvas.getHeight() * fitZoom).toBeLessThanOrEqual(200 + 1e-6);
  });

  it("keeps the label point under the wheel pointer anchored when low-zoom padding grows", () => {
    const area = document.createElement("main");
    area.className = "canvas-area";
    const stage = document.createElement("div");
    stage.className = "canvas-stage";
    const holder = document.createElement("div");
    holder.className = "canvas-holder";
    const element = document.createElement("canvas");
    holder.appendChild(element);
    stage.appendChild(holder);
    area.appendChild(stage);
    document.body.appendChild(area);
    elements.push(area);
    const canvas = new CustomCanvas(element, {
      width: 400, height: 240, enableRetinaScaling: false, renderOnAddRemove: false,
    });
    canvases.push(canvas);
    canvas.requestRenderAll = () => {};
    const originalComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((target, pseudo) =>
      target === stage
        ? { getPropertyValue: (name: string) => name === "--stage-margin" ? "48px" : "" } as CSSStyleDeclaration
        : originalComputedStyle(target, pseudo));
    const areaRect = {
      left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(area, "getBoundingClientRect").mockReturnValue(areaRect);
    Object.defineProperties(area, {
      clientWidth: { value: 800, configurable: true },
      clientHeight: { value: 600, configurable: true },
      scrollLeft: { value: 0, writable: true, configurable: true },
      scrollTop: { value: 0, writable: true, configurable: true },
    });
    canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    vi.spyOn(canvas.lowerCanvasEl, "getBoundingClientRect").mockImplementation(() => {
      const width = parseFloat(canvas.lowerCanvasEl.style.width) || canvas.getWidth();
      const height = parseFloat(canvas.lowerCanvasEl.style.height) || canvas.getHeight();
      return {
        left: 200, top: 150, width, height, right: 200 + width, bottom: 150 + height,
        toJSON: () => ({}),
      } as DOMRect;
    });
    const zoomAt = (canvas as unknown as {
      zoomAt(zoom: number, pointer?: { x: number; y: number }): void;
    }).zoomAt.bind(canvas);
    // The measured editor viewport owns the whole surface. At 100% the paper
    // is centered, so the pointer sits on label point (150, 70).
    expect(canvas.getLabelCrop()).toMatchObject({ left: 200, top: 180, width: 400, height: 240 });
    zoomAt(0.5, { x: 350, y: 250 });
    expect(canvas.getVirtualZoom()).toBeCloseTo(0.5, 6);
    // The asymmetric work area still covers the visible viewport exactly and
    // keeps the label point under the wheel pointer anchored.
    expect(stage.style.padding).toBe("0px");
    expect(area.scrollLeft).toBe(0);
    expect(area.scrollTop).toBe(0);
    const crop = canvas.getLabelCrop();
    expect(crop.width).toBe(400);
    expect(crop.height).toBe(240);
    expect(canvas.getWidth() * 0.5).toBeGreaterThanOrEqual(800);
    expect(canvas.getHeight() * 0.5).toBeGreaterThanOrEqual(600);
    const left = crop.left * 0.5 - area.scrollLeft;
    const top = crop.top * 0.5 - area.scrollTop;
    expect((350 - left) / 0.5).toBeCloseTo(150, 6);
    expect((250 - top) / 0.5).toBeCloseTo(70, 6);
  });

  it("keeps auxiliary display padding out of crops, files and marginless print canvases", () => {
    const canvas = makeEditorCanvas();
    edgeRect(canvas);
    canvas.virtualZoom(0.25);
    const padding = canvas.getLabelCrop().left;
    expect(padding).toBe(160);
    expect(canvas.getLabelCrop()).toEqual({ left: padding, top: padding, width: 400, height: 240 });
    const serialized = JSON.stringify(CanvasUtils.serializeCanvas(canvas));
    expect(serialized).not.toContain("editorPadding");
    const toDataURL = vi.spyOn(canvas, "toDataURL").mockReturnValue("data:image/jpeg;base64,AAAA");
    const exported = FileUtils.makeExportedLabel(canvas, {
      printDirection: "left", dpmm: 8, size: { width: 400, height: 240 },
    }, false);
    expect(exported.thumbnailBase64).toBe("data:image/jpeg;base64,AAAA");
    expect(toDataURL.mock.calls[0][0]).toMatchObject({ left: padding, top: padding, width: 400, height: 240 });
    const output = canvas.toCanvasElementWithObjects(1, canvas.getLabelCrop(), []);
    expect([output.width, output.height]).toEqual([400, 240]);
    output.width = 0;
    output.height = 0;

    const print = makeCanvas({ width: 400, height: 240 });
    print.virtualZoom(0.25);
    expect(print.getLabelCrop()).toEqual({ left: 0, top: 0, width: 400, height: 240 });
    expect(print.viewportTransform).toEqual([1, 0, 0, 1, 0, 0]);
    expect(print.getWidth()).toBe(400);
    expect(print.getHeight()).toBe(240);
  });

  it("keeps the largest label buffers within raster limits with the low-zoom margin", () => {
    const canvas = makeEditorCanvas();
    canvas.setLabelSize(16384, 1);
    canvas.virtualZoom(0.25);
    expect(canvas.getLabelCrop()).toEqual({ left: 160, top: 160, width: 16384, height: 1 });
    for (const el of [canvas.lowerCanvasEl, canvas.upperCanvasEl]) {
      expect(Math.max(el.width, el.height)).toBeLessThanOrEqual(16384);
      expect(el.width * el.height).toBeLessThanOrEqual(50_000_000);
    }
  });

  it("keeps centre dragging available for small mouse and touch targets while preserving handles", () => {
    const canvas = makeCanvas();
    canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const rect = edgeRect(canvas, { left: 235, top: 110, width: 20, height: 15, originX: "left", originY: "top" });
    canvas.virtualZoom(1);
    rect.setCoords();
    const center = rect.getCenterPoint().transform(canvas.viewportTransform);
    expect(rect.findControl(new fabric.Point(center.x, center.y), false)).toBeUndefined();
    expect(rect.findControl(new fabric.Point(center.x, center.y), true)).toBeUndefined();
    for (const key of ["tl", "tr", "bl", "br", "ml", "mr", "mt", "mb"] as const) {
      const coord = rect.oCoords[key];
      expect(rect.findControl(new fabric.Point(coord.x, coord.y), false)?.key).toBe(key);
      expect(rect.findControl(new fabric.Point(coord.x, coord.y), true)?.key).toBe(key);
    }

    placeCanvasOnScreen(canvas);
    const clientCenter = clientPointForScene(canvas, rect.getCenterPoint());
    dragAt(canvas, clientCenter, { clientX: clientCenter.clientX + 22, clientY: clientCenter.clientY });
    expect(rect.left).toBeCloseTo(257, 6);
    expect(rect.top).toBe(110);
    rect.set({ left: 235, top: 110 });
    rect.setCoords();
    touchDragAt(canvas, clientPointForScene(canvas, rect.getCenterPoint()),
      { ...clientPointForScene(canvas, rect.getCenterPoint()), clientX: clientPointForScene(canvas, rect.getCenterPoint()).clientX + 18 });
    expect(rect.left).toBeGreaterThan(235);
    expect(rect.top).toBe(110);
  });

  it("keeps expanded touch hit areas on normal-size objects and centre drag on narrow text and lines", () => {
    const canvas = makeCanvas();
    canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const rect = activeRect(canvas, 60, 40);
    canvas.virtualZoom(1);
    rect.setCoords();
    const br = rect.oCoords.br;
    // A point outside the 7px visible square but inside the expanded hit box.
    expect(rect.findControl(new fabric.Point(br.x - 6, br.y), false)?.key).toBe("br");
    expect(rect.findControl(new fabric.Point(br.x - 10, br.y), true)?.key).toBe("br");
    const rectCenter = rect.getCenterPoint().transform(canvas.viewportTransform);
    expect(rect.findControl(new fabric.Point(rectCenter.x, rectCenter.y), true)).toBeUndefined();

    const text = new TextboxExt("Hi");
    text.set({ left: 100, top: 100, width: 20 });
    canvas.add(text);
    canvas.setActiveObject(text);
    text.setCoords();
    const textCenter = text.getCenterPoint().transform(canvas.viewportTransform);
    expect(text.findControl(new fabric.Point(textCenter.x, textCenter.y), false)).toBeUndefined();
    expect(text.findControl(new fabric.Point(textCenter.x, textCenter.y), true)).toBeUndefined();
    const textBr = text.oCoords.br;
    expect(text.findControl(new fabric.Point(textBr.x, textBr.y), true)?.key).toBe("br");

    const line = new fabric.Polyline([{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    line.set({ left: 120, top: 180 });
    canvas.add(line);
    canvas.setActiveObject(line);
    line.setCoords();
    const lineCenter = line.getCenterPoint().transform(canvas.viewportTransform);
    expect(line.findControl(new fabric.Point(lineCenter.x, lineCenter.y), false)).toBeUndefined();
    expect(line.findControl(new fabric.Point(lineCenter.x, lineCenter.y), true)).toBeUndefined();
    for (const key of ["ml", "mr", "mtr"] as const) {
      const coord = line.oCoords[key];
      expect(line.findControl(new fabric.Point(coord.x, coord.y), true)?.key).toBe(key);
    }
  });

  it("still scales from a corner after the interior protection is active", () => {
    const canvas = makeCanvas();
    canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const rect = edgeRect(canvas, { left: 235, top: 110, width: 20, height: 15, originX: "left", originY: "top" });
    placeCanvasOnScreen(canvas);
    const br = rect.oCoords.br;
    dragAt(canvas, clientPointForViewport(canvas, br),
      clientPointForViewport(canvas, new fabric.Point(br.x + 10, br.y + 10)));
    expect(rect.scaleX).toBeGreaterThan(1);
    expect(rect.scaleY).toBeGreaterThan(1);
  });

  it("keeps bottom-right drag scaling for QR codes without snapping the size", () => {
    const canvas = makeCanvas();
    canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const qr = new QRCode({ left: 170, top: 110, originX: "left", originY: "top" });
    canvas.add(qr);
    canvas.setActiveObject(qr);
    qr.setCoords();
    placeCanvasOnScreen(canvas);
    const before = { width: qr.getScaledWidth(), height: qr.getScaledHeight() };
    const br = qr.oCoords.br;
    dragAt(canvas, clientPointForViewport(canvas, br),
      clientPointForViewport(canvas, new fabric.Point(br.x + 17, br.y + 13)));
    expect(qr.scaleX).toBeGreaterThan(1);
    expect(qr.scaleY).toBeGreaterThan(1);
    expect(qr.getScaledWidth()).toBeGreaterThan(before.width);
    expect(qr.getScaledHeight()).toBeGreaterThan(before.height);
    // Scaling is continuous, not forced to a grid or fixed step.
    expect(qr.scaleX).not.toBe(Math.round(qr.scaleX * 2) / 2);
  });

  it.each([
    { outs: 18, width: 56, height: 16, zoom: 0.3972 },
    { outs: 23, width: 20, height: 35, zoom: 0.3074 },
    // The centre sits just outside the visible handle footprint, so a
    // half-pixel browser landing can still slip inside a visible handle.
    { outs: 18, width: 56, height: 20, zoom: 0.3972 },
  ])("keeps the centre draggable on narrow and flat low-zoom objects ($width x $height)", ({ outs, width, height, zoom }) => {
    const canvas = makeEditorCanvas(400, 240);
    const rect = centeredRect(width, height);
    rect.set({ left: 200, top: 120 });
    canvas.add(rect);
    canvas.setActiveObject(rect);
    canvas.virtualZoom(1);
    for (let index = 0; index < outs; index++) canvas.virtualZoomOut();
    expect(canvas.getVirtualZoom()).toBeCloseTo(zoom, 3);
    const currentZoom = canvas.getVirtualZoom();
    const center = rect.getCenterPoint().transform(canvas.viewportTransform);
    const at = (x: number, y: number) => new fabric.Point(x, y);

    expect(rect.findControl(at(center.x, center.y), false)).toBeUndefined();
    expect(rect.findControl(at(center.x, center.y), true)).toBeUndefined();
    for (const [dx, dy] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.35, -0.42]] as const) {
      const point = at(center.x + dx / currentZoom, center.y + dy / currentZoom);
      expect(rect.findControl(point, false)).toBeUndefined();
      expect(rect.findControl(point, true)).toBeUndefined();
    }

    // Every visible handle centre keeps its own action for both mouse and touch.
    for (const key of ["tl", "tr", "br", "bl", "ml", "mr", "mt", "mb", "mtr"] as const) {
      const coord = rect.oCoords[key];
      expect(rect.findControl(at(coord.x, coord.y), false)?.key).toBe(key);
      expect(rect.findControl(at(coord.x, coord.y), true)?.key).toBe(key);
    }

    // A mouse centre drag moves the object and leaves its stored size untouched.
    placeCanvasOnScreenAtZoom(canvas);
    const from = clientPointForViewport(canvas, center);
    dragAt(canvas, from, { clientX: from.clientX + 8, clientY: from.clientY + 4 });
    expect(rect.left).toBeCloseTo(200 + 8 / currentZoom, 4);
    expect(rect.top).toBeCloseTo(120 + 4 / currentZoom, 4);
    expect(rect.width).toBe(width);
    expect(rect.height).toBe(height);
    expect(rect.scaleX).toBe(1);
    expect(rect.scaleY).toBe(1);

    // A touch centre drag also moves without scaling.
    rect.set({ left: 200, top: 120 });
    rect.setCoords();
    const touchFrom = clientPointForViewport(canvas, rect.getCenterPoint().transform(canvas.viewportTransform));
    touchDragAt(canvas, touchFrom, { clientX: touchFrom.clientX + 8, clientY: touchFrom.clientY + 4 });
    expect(rect.left).toBeCloseTo(200 + 8 / currentZoom, 4);
    expect(rect.top).toBeCloseTo(120 + 4 / currentZoom, 4);
    expect(rect.width).toBe(width);
    expect(rect.height).toBe(height);
    expect(rect.scaleX).toBe(1);
    expect(rect.scaleY).toBe(1);
  });

  it("scales and rotates from handle centres on crowded low-zoom objects", () => {
    const canvas = makeEditorCanvas(400, 240);
    const rect = centeredRect(56, 16);
    rect.set({ left: 200, top: 120 });
    canvas.add(rect);
    canvas.setActiveObject(rect);
    canvas.virtualZoom(1);
    for (let index = 0; index < 18; index++) canvas.virtualZoomOut();
    rect.setCoords();
    placeCanvasOnScreenAtZoom(canvas);

    const br = rect.oCoords.br;
    const brClient = clientPointForViewport(canvas, br);
    dragAt(canvas, brClient, { clientX: brClient.clientX + 12, clientY: brClient.clientY + 8 });
    expect(rect.scaleX).toBeGreaterThan(1);
    expect(rect.scaleY).toBeGreaterThan(1);
    expect(rect.getScaledWidth()).toBeGreaterThan(56);
    expect(rect.width).toBe(56);

    // Reset size and rotate from the visible rotation handle centre.
    rect.set({ scaleX: 1, scaleY: 1, angle: 0 });
    rect.setCoords();
    const mtr = rect.oCoords.mtr;
    const center = rect.getCenterPoint();
    const mtrClient = clientPointForViewport(canvas, mtr);
    dragAt(canvas, mtrClient, clientPointForScene(canvas, new fabric.Point(center.x + 80, center.y - 80)));
    expect(rect.angle).not.toBe(0);
  });

  it("keeps rotated low-zoom centres draggable while handle centres and rotation work", () => {
    const canvas = makeEditorCanvas(400, 240);
    const rect = centeredRect(56, 16);
    rect.set({ left: 200, top: 120, angle: 35 });
    canvas.add(rect);
    canvas.setActiveObject(rect);
    canvas.virtualZoom(1);
    for (let index = 0; index < 18; index++) canvas.virtualZoomOut();
    const zoom = canvas.getVirtualZoom();
    rect.setCoords();
    const center = rect.getCenterPoint().transform(canvas.viewportTransform);
    const at = (x: number, y: number) => new fabric.Point(x, y);

    expect(rect.findControl(at(center.x, center.y), false)).toBeUndefined();
    expect(rect.findControl(at(center.x, center.y), true)).toBeUndefined();
    for (const [dx, dy] of [[0.4, 0.3], [-0.45, -0.35]] as const) {
      const point = at(center.x + dx / zoom, center.y + dy / zoom);
      expect(rect.findControl(point, false)).toBeUndefined();
      expect(rect.findControl(point, true)).toBeUndefined();
    }
    for (const key of ["tl", "tr", "br", "bl", "ml", "mr", "mt", "mb", "mtr"] as const) {
      const coord = rect.oCoords[key];
      expect(rect.findControl(at(coord.x, coord.y), false)?.key).toBe(key);
      expect(rect.findControl(at(coord.x, coord.y), true)?.key).toBe(key);
    }

    placeCanvasOnScreenAtZoom(canvas);
    const from = clientPointForViewport(canvas, center);
    dragAt(canvas, from, { clientX: from.clientX + 8, clientY: from.clientY + 4 });
    expect(rect.width).toBe(56);
    expect(rect.height).toBe(16);
    expect(rect.scaleX).toBe(1);
    expect(rect.scaleY).toBe(1);
    expect(rect.angle).toBeCloseTo(35, 6);
    expect(rect.left).not.toBe(200);

    // Rotation from the rotated handle centre still works.
    rect.set({ left: 200, top: 120, angle: 35 });
    rect.setCoords();
    const mtr = rect.oCoords.mtr;
    const mtrClient = clientPointForViewport(canvas, mtr);
    dragAt(canvas, mtrClient, clientPointForScene(canvas, at(center.x + 80, center.y - 80)));
    expect(rect.angle).not.toBeCloseTo(35, 3);
  });

  it("keeps tiny objects, lines and hidden handles from stealing the centre", () => {
    const tinyCanvas = makeCanvas();
    tinyCanvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const tiny = activeRect(tinyCanvas, 4, 4);
    tinyCanvas.virtualZoom(1);
    tiny.setCoords();
    const tinyCenter = tiny.getCenterPoint().transform(tinyCanvas.viewportTransform);
    const at = (x: number, y: number) => new fabric.Point(x, y);
    expect(tiny.findControl(at(tinyCenter.x, tinyCenter.y), false)).toBeUndefined();
    expect(tiny.findControl(at(tinyCenter.x, tinyCenter.y), true)).toBeUndefined();
    for (const key of ["tl", "tr", "br", "bl", "ml", "mr", "mt", "mb", "mtr"] as const) {
      const coord = tiny.oCoords[key];
      expect(tiny.findControl(at(coord.x, coord.y), false)?.key).toBe(key);
      expect(tiny.findControl(at(coord.x, coord.y), true)?.key).toBe(key);
    }

    const canvas = makeEditorCanvas(400, 240);
    const line = new fabric.Polyline([{ x: 0, y: 0 }, { x: 40, y: 0 }]);
    line.set({ left: 120, top: 180 });
    canvas.add(line);
    canvas.setActiveObject(line);
    canvas.virtualZoom(1);
    for (let index = 0; index < 23; index++) canvas.virtualZoomOut();
    line.setCoords();
    const lineCenter = line.getCenterPoint().transform(canvas.viewportTransform);
    expect(line.findControl(at(lineCenter.x, lineCenter.y), false)).toBeUndefined();
    expect(line.findControl(at(lineCenter.x, lineCenter.y), true)).toBeUndefined();
    for (const key of ["ml", "mr", "mtr"] as const) {
      const coord = line.oCoords[key];
      expect(line.findControl(at(coord.x, coord.y), false)?.key).toBe(key);
      expect(line.findControl(at(coord.x, coord.y), true)?.key).toBe(key);
    }

    const hiddenCanvas = makeCanvas();
    hiddenCanvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const hidden = activeRect(hiddenCanvas, 20, 15);
    hidden.setControlsVisibility({ tl: false, tr: false, bl: false, br: false, ml: false, mr: false, mb: false });
    hiddenCanvas.virtualZoom(1);
    hidden.setCoords();
    const hiddenCenter = hidden.getCenterPoint().transform(hiddenCanvas.viewportTransform);
    expect(hidden.findControl(at(hiddenCenter.x, hiddenCenter.y), false)).toBeUndefined();
    expect(hidden.findControl(at(hiddenCenter.x, hiddenCenter.y), true)).toBeUndefined();
    for (const key of ["mt", "mtr"] as const) {
      const coord = hidden.oCoords[key];
      expect(hidden.findControl(at(coord.x, coord.y), false)?.key).toBe(key);
      expect(hidden.findControl(at(coord.x, coord.y), true)?.key).toBe(key);
    }
    for (const key of ["tl", "br", "ml"] as const) {
      const coord = hidden.oCoords[key];
      expect(hidden.findControl(at(coord.x, coord.y), false)).toBeUndefined();
    }
  });
});

describe("cable stock linked layer gestures", () => {
  function cableFixture(zoom: number) {
    const canvas = makeEditorCanvas(304, 200);
    canvas.setLabelProps({
      dpmm: 8, size: { width: 304, height: 200 }, printDirection: "top",
      split: "horizontal", splitParts: 2, mirror: "none", shape: "rounded_rect",
      preprint: { version: 2, name: "Cable", source: "test.png", shape: "rounded_rect", cornerRadiusMm: 1,
        edge: "original", pixelWidth: 452, pixelHeight: 297, widthMm: 38, heightMm: 25, checksum: "00000000",
        cable: { tailSide: "right", tailMm: 37, fold: "horizontal", foldMm: 12.5, printedFold: true } },
    });
    canvas.virtualZoom(zoom);
    placeCanvasOnScreenAtZoom(canvas);
    const source = centeredRect(28, 16);
    source.set({ left: 64, top: 40, angle: 17 });
    source.labelDeskCablePair = true;
    const independent = centeredRect(32, 12);
    independent.set({ left: 42, top: 172 });
    canvas.add(source, independent);
    source.setCoords();
    independent.setCoords();
    const at = (x: number, y: number) => clientPointForScene(canvas, new fabric.Point(x, y));
    return { canvas, source, independent, at };
  }

  it.each([1, 4, 5])("uses one body-relative frame when dragging either face at zoom %i", zoom => {
    const { canvas, source, independent, at } = cableFixture(zoom);
    expect(canvas.getFoldInfo().points).toEqual([100]);
    expect(canvas.getMirroredObjectCoords(source)).toEqual([{ pos: new fabric.Point(240, 160), flip: true }]);
    const modified = vi.fn();
    canvas.on("object:modified", modified);
    dragAt(canvas, at(240, 160), at(224, 152));
    expect(canvas.getActiveObject()).toBe(source);
    expect(source.getCenterPoint()).toEqual(new fabric.Point(80, 48));
    dragAt(canvas, at(80, 48), at(86, 52));
    expect(canvas.getMirroredObjectCoords(source)[0].pos).toEqual(new fabric.Point(218, 148));
    dragAt(canvas, at(218, 148), at(206, 64));
    expect(source.getCenterPoint()).toEqual(new fabric.Point(98, 136));
    expect(modified).toHaveBeenCalledTimes(3);
    expect(independent.getCenterPoint()).toEqual(new fabric.Point(42, 172));
    expect(canvas.getMirroredObjectCoords(independent)).toEqual([]);
    expect(canvas.getObjects()).toHaveLength(2);
    expect(canvas.collectObjects({ left: 185, top: 44, width: 44, height: 40 })).toEqual([source]);
    delete source.labelDeskCablePair;
    expect(canvas.searchPossibleTargets(canvas.getObjects(), new fabric.Point(206, 64)).target).toBeUndefined();
    expect(canvas.getMirroredObjectCoords(source)).toEqual([]);
  });

  it("keeps half-dot barcode edges on opposite grid lines without changing their source", async () => {
    const { canvas } = cableFixture(1);
    const barcode = new Barcode({ left: 152, top: 50, text: "123", height: 64, encoding: "CODE128B",
      originX: "center", originY: "center", scaleFactor: 2 });
    barcode.labelDeskCablePair = true;
    canvas.add(barcode);
    await canvas.createMirroredObjects();
    const copy = canvas.getObjects().at(-1)!;
    expect(copy).toBeInstanceOf(Barcode);
    expect(barcode.toObject()).not.toHaveProperty("labelDeskBarSnapReversed");
    expect(copy.toObject()).toMatchObject({ labelDeskBarSnapReversed: "xy", angle: 180 });
    expect(copy.getCenterPoint()).toEqual(new fabric.Point(152, 150));
  });

  it("uses the center of the rounded output raster at 300 dpi", async () => {
    const { canvas, source } = cableFixture(1);
    await canvas.createMirroredObjects(11.81);
    const copy = canvas.getObjects()[1];
    const sum = source.getCenterPoint().add(copy.getCenterPoint()).scalarMultiply(11.81 / 8);
    expect(sum.x).toBeCloseTo(449, 6);
    expect(sum.y).toBeCloseTo(295, 6);
  });

  it("serializes only the originals and clones the resolved layer once for output", async () => {
    const { canvas, source } = cableFixture(1);
    const saved = canvas.toJSON();
    expect(saved.objects).toHaveLength(2);
    expect(saved.objects[0]).toMatchObject({ labelDeskCablePair: true });
    await canvas.createMirroredObjects();
    const objects = canvas.getObjects();
    expect(objects).toHaveLength(3);
    expect(objects[1].getCenterPoint()).toEqual(new fabric.Point(240, 160));
    expect(objects[1].angle).toBe(197);
    expect(objects[1].labelDeskCablePair).toBeUndefined();
    expect(objects[2].getCenterPoint()).toEqual(new fabric.Point(42, 172));
    expect(source.angle).toBe(17);
  });
});
