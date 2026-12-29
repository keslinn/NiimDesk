// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FabricJson, LabelProps } from "$/types";
import { FileUtils } from "$/utils/file_utils";

const label = (patch: Partial<LabelProps> = {}): LabelProps => ({
  printDirection: "left",
  dpmm: 8,
  size: { width: 320, height: 168 },
  ...patch,
});

const rect = (left: number, top: number, width = 20, height = 20) => ({
  type: "Rect", left, top, width, height,
  originX: "center", originY: "center", strokeWidth: 0,
});

const makePaperCanvas = (
  objects: Record<string, unknown>[],
  options: { shape?: LabelProps["shape"]; tailLength?: number } = {},
) => {
  const crop = { left: 20, top: 20, width: 320, height: 168 };
  const paint = {
    globalCompositeOperation: "source-over",
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
  };
  const rendered = {
    width: 91,
    height: 48,
    getContext: vi.fn(() => paint),
    toDataURL: vi.fn(() => "data:image/jpeg;base64,AAAA"),
  };
  const maskStyles: string[] = [];
  const mask = { width: 0, height: 0, getContext: vi.fn(() => maskCtx) };
  const maskCtx: Record<string, unknown> = {
    save: vi.fn(),
    restore: vi.fn(),
    transform: vi.fn(),
  };
  Object.defineProperty(maskCtx, "fillStyle", {
    configurable: true,
    set(value: string) { maskStyles.push(value); },
    get() { return maskStyles.at(-1); },
  });
  const toCanvasElementWithObjects = vi.fn(() => rendered);
  const toDataURL = vi.fn(() => "data:image/jpeg;base64,OLD");
  const drawLabelPaper = vi.fn((ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = "#CFCFCF";
    ctx.fillStyle = "white";
  });
  const originalCreateElement = document.createElement.bind(document);
  const createCanvas = vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: unknown) => {
    if (tag === "canvas") return mask as unknown as HTMLElement;
    return originalCreateElement(tag as keyof HTMLElementTagNameMap, options as ElementCreationOptions);
  }) as typeof document.createElement);
  const canvas = {
    getLabelCrop: () => crop,
    getActiveObject: () => null,
    toJSON: () => ({ version: "7.4.0", objects }),
    getObjects: () => [],
    isGridEnabled: () => false,
    setGridEnabled: vi.fn(),
    toDataURL,
    toCanvasElementWithObjects,
    drawLabelPaper,
    getZoom: () => 1,
    viewportTransform: [1, 0, 0, 1, 20, 20],
  } as unknown as import("$/fabric-object/custom_canvas").CustomCanvas;
  return {
    canvas, crop, rendered, paint, mask, maskStyles, createCanvas, toDataURL,
    toCanvasElementWithObjects, drawLabelPaper,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("paper-scoped exported templates and thumbnails", () => {
  it("filters fully off-paper objects from the template and masks the thumbnail", () => {
    const objects = [rect(50, 50), rect(380, 50), rect(315, 50)];
    const fixture = makePaperCanvas(objects);
    const template = FileUtils.makeExportedLabel(fixture.canvas, label(), false);

    expect((template.canvas as FabricJson).objects).toHaveLength(2);
    expect((template.canvas as FabricJson).objects[0]).toMatchObject({ left: 50, top: 50 });
    expect((template.canvas as FabricJson).objects[1]).toMatchObject({ left: 315, top: 50 });
    expect(fixture.toDataURL).not.toHaveBeenCalled();
    expect(fixture.toCanvasElementWithObjects).toHaveBeenCalledTimes(1);
    expect(fixture.toCanvasElementWithObjects).toHaveBeenCalledWith(
      expect.closeTo(48 / 168, 10), fixture.crop, [], 0,
    );
    expect(fixture.drawLabelPaper).toHaveBeenCalledTimes(1);
    // Only the white paper surface stays in the mask; the grey tail is removed.
    expect(fixture.maskStyles).toEqual(["rgba(0, 0, 0, 0)", "white"]);
    expect(fixture.paint.globalCompositeOperation).toBe("destination-in");
    expect(fixture.paint.drawImage).toHaveBeenCalledWith(fixture.mask, 0, 0);
    expect(template.thumbnailBase64).toBe("data:image/jpeg;base64,AAAA");
    expect(fixture.rendered.width).toBe(0);
    expect(fixture.rendered.height).toBe(0);
    expect(fixture.mask.width).toBe(0);
    expect(fixture.mask.height).toBe(0);
  });

  it("masks rounded and tailed paper even when every object is on paper", () => {
    const fixture = makePaperCanvas([rect(50, 50)], { shape: "rounded_rect", tailLength: 20 });
    const template = FileUtils.makeExportedLabel(
      fixture.canvas, label({ shape: "rounded_rect", tailLength: 20 }), false,
    );
    expect(template.thumbnailBase64).toBe("data:image/jpeg;base64,AAAA");
    expect(fixture.toDataURL).not.toHaveBeenCalled();
    expect(fixture.toCanvasElementWithObjects).toHaveBeenCalledTimes(1);
    expect(fixture.drawLabelPaper).toHaveBeenCalledTimes(1);
    expect(fixture.paint.globalCompositeOperation).toBe("destination-in");
    expect((template.canvas as FabricJson).objects).toHaveLength(1);
  });
});
