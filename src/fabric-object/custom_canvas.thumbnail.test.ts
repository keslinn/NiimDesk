// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { FileUtils } from "$/utils/file_utils";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import type { FabricJson, LabelProps } from "$/types";

const label = (patch: Partial<LabelProps> = {}): LabelProps => ({
  printDirection: "left",
  dpmm: 8,
  size: { width: 240, height: 96 },
  shape: "rect",
  split: "vertical",
  splitParts: 2,
  tailPos: "right",
  tailLength: 0,
  mirror: "none",
  ...patch,
});

const rect = (left: number, top: number, fill: string) => {
  const object = new fabric.Rect({
    left,
    top,
    width: 30,
    height: 20,
    originX: "left",
    originY: "top",
    strokeWidth: 0,
    fill,
  });
  object.setCoords();
  return object;
};

let canvases: CustomCanvas[] = [];

beforeEach(() => {
  configureFabric();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({
      canvas: this,
      save() {},
      restore() {},
      transform() {},
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  canvases.forEach(canvas => {
    try {
      canvas.destroy();
    } catch {
      // The happy-dom test canvas may already be torn down.
    }
  });
  canvases = [];
  vi.restoreAllMocks();
});

const makeCanvas = (props: LabelProps = label()) => {
  const element = document.createElement("canvas");
  document.body.appendChild(element);
  const canvas = new CustomCanvas(element, { width: props.size.width, height: props.size.height });
  canvas.setLabelProps(props);
  canvas.setEditorPadding(20);
  canvases.push(canvas);
  return canvas;
};

const stateOf = (canvas: CustomCanvas) => ({
  objects: canvas.getObjects(),
  active: canvas.getActiveObject(),
  viewportTransform: canvas.viewportTransform,
  vptCoords: structuredClone(canvas.vptCoords),
  width: canvas.width,
  height: canvas.height,
  retina: canvas.enableRetinaScaling,
  skipControlsDrawing: (canvas as unknown as { skipControlsDrawing: boolean }).skipControlsDrawing,
});

describe("library display thumbnails", () => {
  it("paints saved objects on an isolated high-resolution surface and disposes the scene", async () => {
    const state = { version: fabric.version, objects: [rect(20, 12, "red").toObject()] } as unknown as FabricJson;
    const cancel = vi.spyOn(CustomCanvas.prototype, "cancelRequestedRender");
    const dispose = vi.spyOn(CustomCanvas.prototype, "dispose");
    const sizes: number[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement, format) {
      expect(format).toBe("image/png");
      sizes.push([this.width, this.height]);
      return "data:image/png;base64,AAAA";
    });
    const source = { canvas: state, label: label({ split: "none" }) };
    const result = await FileUtils.libraryThumbnail(source);
    expect(result).toBe("data:image/png;base64,AAAA");
    expect(sizes).toEqual([[720, 288]]);
    expect(dispose).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledBefore(dispose);
  });

  it("retains the stored page instead of overlaying multiple PDF pages in the library", async () => {
    const objects = [1, 2].map(page => ({
      type: "Image", labelDeskPdfPage: {
        version: 1, pageId: "page-" + page, sourcePage: page, sourcePageCount: 2,
        order: page, fileName: "two-pages.pdf", importId: "import-1",
      },
    }));
    const canvas = { version: fabric.version, objects } as unknown as FabricJson;
    const load = vi.spyOn(FileUtils, "loadCanvasState");
    expect(await FileUtils.libraryThumbnail({ canvas, label: label() })).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it("skips oversized scenes and unavailable embedded fonts before loading objects", async () => {
    const canvas = { version: fabric.version, objects: [rect(20, 12, "red")] };
    const load = vi.spyOn(FileUtils, "loadCanvasState");
    const large = label({ size: { width: 4000, height: 2400 } });
    expect(await FileUtils.libraryThumbnail({ canvas, label: large })).toBeUndefined();
    expect(await FileUtils.libraryThumbnail({
      canvas, label: label(), fonts: [{ family: "Uninstalled", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
    })).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });
});

describe("preprinted paper rendering", () => {
  it("only paints the original in the live editor and explicit thumbnails, never in an output context", () => {
    const props = label({
      split: "none", shape: "rounded_rect",
      preprint: { version: 1, widthMm: 30, heightMm: 12, shape: "rounded_rect", cornerRadiusMm: 3.25,
        name: "Blank", source: "sample.png", pixelWidth: 300, pixelHeight: 120, edge: "original", checksum: "abc12345" },
    });
    const canvas = makeCanvas(props);
    const art = { image: new Image(), png: "original", checksum: "abc12345" };
    canvas.setPaperArt(art);
    const editor = canvas.getContext();
    const draw = vi.fn(), whiteFill = vi.fn();
    editor.drawImage = draw;
    editor.fill = () => { if (editor.fillStyle === "white") whiteFill(); };
    canvas._renderBackground(editor);
    expect(draw).toHaveBeenCalledWith(art.image, -120, -48, 240, 96);
    expect(whiteFill).not.toHaveBeenCalled();
    expect(canvas.getSafeAreaBounds()).toEqual({ left: 0, top: 0, width: 240, height: 96 });
    expect(canvas.getPaperFitShape()).toMatchObject({ radius: 26 });
    expect(canvas.getObjects()).toEqual([]);
    const output = document.createElement("canvas").getContext("2d")!;
    output.drawImage = vi.fn();
    output.roundRect = vi.fn();
    canvas._renderBackground(output);
    expect(output.drawImage).not.toHaveBeenCalled();
    expect(output.roundRect).toHaveBeenCalledWith(0, 0, 240, 96, 26);
    canvas.setPaperArt(art, false);
    canvas._renderBackground(editor);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(whiteFill).toHaveBeenCalledOnce();
    const original = canvas._renderBackground.bind(canvas);
    const thumb = vi.fn();
    canvas._renderBackground = ctx => { ctx.drawImage = thumb; original(ctx); };
    canvas.toCanvasElementWithObjects(0.5, canvas.getLabelCrop(), []);
    expect(thumb).toHaveBeenCalledWith(art.image, -120, -48, 240, 96);
    thumb.mockClear();
    canvas.toCanvasElement();
    expect(thumb).not.toHaveBeenCalled();
    expect(canvas.getPreprintPng(props.preprint!)).toBe("original");
    expect(() => canvas.getPreprintPng({ ...props.preprint!, checksum: "11111111" })).toThrow();
    canvas.virtualZoom(8);
    expect(canvas.getVirtualZoom()).toBe(5);
    canvas.setLabelProps(label());
    canvas.setPaperArt();
    canvas.virtualZoom(8);
    expect(canvas.getVirtualZoom()).toBe(4);
  });
});

describe("pending-object thumbnail rendering", () => {
  it("paints live objects plus pending objects with Fabric's crop view and restores the canvas", () => {
    const canvas = makeCanvas();
    const live = rect(20, 20, "red");
    const pending = rect(120, 40, "blue");
    canvas.add(live);
    canvas.setActiveObject(live);
    const before = stateOf(canvas);
    const original = CustomCanvas.prototype._renderObjects;
    const observed: {
      objects: fabric.FabricObject[];
      width: number;
      height: number;
      activeObjectCount: number | undefined;
      liveActive: unknown;
    }[] = [];
    vi.spyOn(CustomCanvas.prototype, "_renderObjects").mockImplementation(function (
      this: CustomCanvas,
      ctx,
      objects,
    ) {
      observed.push({
        objects: [...objects],
        width: this.width,
        height: this.height,
        activeObjectCount: (this as unknown as { renderActiveObjectCount?: number }).renderActiveObjectCount,
        liveActive: this.getActiveObject(),
      });
      return original.call(this, ctx, objects);
    });

    const crop = canvas.getLabelCrop();
    const rendered = canvas.toCanvasElementWithObjects(0.5, crop, [pending], 2);

    expect(rendered.width).toBe(120);
    expect(rendered.height).toBe(48);
    expect(observed).toHaveLength(1);
    expect(observed[0].objects).toEqual([live, pending]);
    expect(observed[0].width).toBe(120);
    expect(observed[0].height).toBe(48);
    expect(observed[0].activeObjectCount).toBe(2);
    expect(observed[0].liveActive).toBe(live);
    expect(pending.canvas).toBeUndefined();

    const after = stateOf(canvas);
    expect(after.objects).toEqual(before.objects);
    expect(after.active).toBe(before.active);
    expect(after.viewportTransform).toBe(before.viewportTransform);
    expect(after.vptCoords).toEqual(before.vptCoords);
    expect(after.width).toBe(before.width);
    expect(after.height).toBe(before.height);
    expect(after.retina).toBe(before.retina);
    expect(after.skipControlsDrawing).toBe(before.skipControlsDrawing);
  });

  it("skips mirror guides for a multi-page result while preserving the live selection", () => {
    const canvas = makeCanvas(label({ splitParts: 2, mirror: "copy" }));
    const live = rect(20, 20, "red");
    const pending = rect(120, 40, "blue");
    canvas.add(live);
    canvas.setActiveObject(live);
    const before = stateOf(canvas);
    const guides = vi.spyOn(canvas, "getMirroredObjectCoords");
    const crop = canvas.getLabelCrop();

    canvas.toCanvasElementWithObjects(1, crop, [pending], 2);
    expect(guides).not.toHaveBeenCalled();

    canvas.toCanvasElementWithObjects(1, crop, [pending], 1);
    expect(guides).toHaveBeenCalledWith(live);
    expect(guides).toHaveBeenCalledWith(pending);
    expect(canvas.getActiveObject()).toBe(live);
    expect(stateOf(canvas)).toEqual(before);
  });

  it("restores the canvas and clears the detached canvas when painting throws", () => {
    const canvas = makeCanvas();
    const live = rect(20, 20, "red");
    const pending = rect(120, 40, "blue");
    canvas.add(live);
    canvas.setActiveObject(live);
    const before = stateOf(canvas);
    const created: HTMLCanvasElement[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      created.push(this);
      return new Proxy({
        canvas: this,
        save() {},
        restore() {},
        transform() {},
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(CustomCanvas.prototype, "_renderObjects").mockImplementation(() => {
      throw new Error("paint failed");
    });

    expect(() => canvas.toCanvasElementWithObjects(0.5, canvas.getLabelCrop(), [pending]))
      .toThrow("paint failed");
    expect(created).toHaveLength(1);
    expect(created[0].width).toBe(0);
    expect(created[0].height).toBe(0);
    expect(stateOf(canvas)).toEqual(before);
    expect(pending.canvas).toBeUndefined();
  });
});
