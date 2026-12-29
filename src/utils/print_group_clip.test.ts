// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { configureFabric } from "$/defaults";
import { renderPrintCanvas } from "$/printer";
import { loadSvgVector } from "$/utils/svg_import";
import { directPrintGroupClip, installDirectPrintClip, prepareDirectPrintGroups } from "$/utils/print_group_clip";
import type { FabricJson, LabelProps } from "$/types";

const label: LabelProps = { size: { width: 240, height: 128 }, dpmm: 8, printDirection: "left" };

const columns = 38;
const edgeGridSvg = (rows: number): string => {
  const width = 1.65;
  const height = 1.05;
  const inset = 0.45;
  const stroke = 0.35;
  const rects = Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const x = inset + column * (100 - 2 * inset - width) / (columns - 1);
    const y = inset + row * (50 - 2 * inset - height) / (rows - 1);
    return `<rect x="${x.toFixed(6)}" y="${y.toFixed(6)}" width="${width}" height="${height}" fill="none" stroke="#000" stroke-width="${stroke}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><circle cx="1" cy="24.6" r="2"/>${rects}</svg>`;
};

/** Build the same saved group the E13 SVG import produces. */
const gridScene = async (rows = 4): Promise<FabricJson> => {
  const loaded = await loadSvgVector(edgeGridSvg(rows), "grid.svg");
  const group = loaded.object as fabric.Group;
  group.set({ scaleX: 1.92, scaleY: 1.92 });
  group.setPositionByOrigin(new fabric.Point(120, 64), "center", "center");
  group.setCoords();
  expect(group.clipPath).toBeInstanceOf(fabric.Rect);
  return { version: "7.4.0", objects: [group.toObject()] } as unknown as FabricJson;
};

let currentPath: { x: number; y: number }[] = [];
const clipPaths: { x: number; y: number }[][] = [];

beforeEach(() => {
  configureFabric();
  currentPath = [];
  clipPaths.length = 0;
  vi.stubGlobal("ImageData", class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    return new Proxy({
      canvas: this,
      measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
      getImageData: () => new ImageData(new Uint8ClampedArray(this.width * this.height * 4), this.width, this.height),
      getTransform: () => transform,
      beginPath: () => { currentPath = []; },
      moveTo: (x: number, y: number) => { currentPath.push({ x, y }); },
      lineTo: (x: number, y: number) => { currentPath.push({ x, y }); },
      closePath: () => undefined,
      clip: () => { clipPaths.push([...currentPath]); },
    }, { get: (context, key) => Reflect.get(context, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("draws a saved SVG viewport group directly at print coordinates instead of through its group cache", async () => {
  const scene = await gridScene();
  const renderCache = vi.spyOn(fabric.FabricObject.prototype, "renderCache");

  await renderPrintCanvas(scene, label);

  // The parent clip forces Fabric to cache the group; that second sampling
  // drops the thin grid strokes. The print scene must paint the children at
  // the final pixel coordinates and reproduce the frame with a context clip.
  expect(renderCache).not.toHaveBeenCalled();
  expect(clipPaths.some(path => path.length === 4)).toBe(true);
});

/** A minimal group whose rectangular clip is the 100x50 viewport frame. */
const frameGroup = (): fabric.Group => {
  const child = new fabric.Rect({ width: 10, height: 10, left: 5, top: 5, fill: "#000000" });
  const group = new fabric.Group([child], {
    left: 120, top: 64, originX: "center", originY: "center",
    width: 10, height: 10, scaleX: 1.92, scaleY: 1.92,
  });
  const clip = new fabric.Rect({
    width: 100, height: 50, left: 0, top: 0, originX: "center", originY: "center",
    fill: "#000000", strokeWidth: 0,
  });
  clip.setCoords();
  group.clipPath = clip;
  group.setCoords();
  return group;
};

const renderDeviceCorners = (group: fabric.Group, transform: { a: number; b: number; c: number; d: number; e: number; f: number }) => {
  const recorded: { x: number; y: number }[][] = [];
  let path: { x: number; y: number }[] = [];
  const ctx = new Proxy({
    getTransform: () => transform,
    beginPath: () => { path = []; },
    moveTo: (x: number, y: number) => { path.push({ x, y }); },
    lineTo: (x: number, y: number) => { path.push({ x, y }); },
    closePath: () => undefined,
    clip: () => { recorded.push([...path]); },
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  group.render(ctx);
  return recorded.find(candidate => candidate.length === 4);
};

it("maps the saved frame through the current print transform and restores the group", () => {
  const group = frameGroup();
  const clipBefore = group.clipPath;
  const child = group.getObjects()[0];
  child.objectCaching = true;
  const description = directPrintGroupClip(group);
  expect(description).toBeDefined();
  // Group center (120, 64), clip 100x50 at the group plane, scale 1.92.
  expect(description!.corners.map(point => [point.x, point.y])).toEqual([
    [24, 16], [216, 16], [216, 112], [24, 112],
  ]);

  installDirectPrintClip(group, description!);
  const cachingDuringChildRender: boolean[] = [];
  const renderChild = child.render.bind(child);
  child.render = (ctx: CanvasRenderingContext2D) => {
    cachingDuringChildRender.push(child.objectCaching);
    renderChild(ctx);
  };
  const path = renderDeviceCorners(group, { a: 2, b: 0, c: 0, d: 2, e: 10, f: 20 });
  expect(path).toEqual([
    { x: 58, y: 52 }, { x: 442, y: 52 }, { x: 442, y: 244 }, { x: 58, y: 244 },
  ]);
  // The children paint in place; no group cache canvas is built.
  expect(cachingDuringChildRender).toEqual([false]);
  expect((group as unknown as { _cacheCanvas?: HTMLCanvasElement })._cacheCanvas).toBeUndefined();
  expect(group.clipPath).toBe(clipBefore);
  expect(child.objectCaching).toBe(true);
});

it("falls back to the normal cached render for unsafe frame groups", () => {
  const variants: fabric.Group[] = [];
  const withOpacity = frameGroup();
  withOpacity.opacity = 0.5;
  variants.push(withOpacity);
  const withCircleClip = frameGroup();
  withCircleClip.clipPath = new fabric.Circle({ radius: 20, left: 0, top: 0, fill: "#000000" });
  variants.push(withCircleClip);
  const withChildMask = frameGroup();
  withChildMask.getObjects()[0].clipPath = new fabric.Rect({ width: 5, height: 5, left: 0, top: 0 });
  variants.push(withChildMask);
  const withShadow = frameGroup();
  withShadow.getObjects()[0].shadow = new fabric.Shadow({ color: "black" });
  variants.push(withShadow);
  const withComposite = frameGroup();
  withComposite.getObjects()[0].globalCompositeOperation = "multiply";
  variants.push(withComposite);
  const withNestedGroup = frameGroup();
  withNestedGroup.add(new fabric.Group([new fabric.Rect({ width: 2, height: 2 })]));
  variants.push(withNestedGroup);
  const nestedInsideGroup = frameGroup();
  new fabric.Group([nestedInsideGroup]);
  variants.push(nestedInsideGroup);
  const withoutClip = frameGroup();
  withoutClip.clipPath = undefined;
  variants.push(withoutClip);

  for (const group of variants) expect(directPrintGroupClip(group)).toBeUndefined();
  const canvas = { getObjects: () => variants } as unknown as fabric.StaticCanvas;
  expect(prepareDirectPrintGroups(canvas)).toBe(0);
});

it("installs the direct draw only on a safe top-level frame group", () => {
  const safe = frameGroup();
  const canvas = { getObjects: () => [safe] } as unknown as fabric.StaticCanvas;
  expect(prepareDirectPrintGroups(canvas)).toBe(1);
  // A second preparation must not double-wrap the same instance.
  expect(prepareDirectPrintGroups(canvas)).toBe(1);
});
