import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyImageToneToImageData,
  hasImageTone,
  readImageToneSettings,
  type ImageToneRenderRequest,
  type ImageToneSettings,
} from "$/utils/image_edit";
import type { FabricJson, LabelProps } from "$/types";
import { renderPrintCanvas } from "$/printer";

/**
 * Positive regression for P2-003-A10-F01: whole-page error diffusion must not
 * carry one locally toned image's error into another image, a barcode-like
 * non-target region, or an occluding object.
 *
 * The Fabric renderer is replaced with a deterministic pixel compositor so the
 * real printer prepress path (printRasterCore, the real error-diffusion
 * algorithms, the marker masks and the render-mode requests) runs end to end.
 */

const toneState = vi.hoisted(() => ({
  request: { kind: "normal" } as ImageToneRenderRequest,
  applyTone: null as ((image: ImageData, settings: ImageToneSettings) => ImageData) | null,
  readTone: null as ((object: import("fabric").FabricImage) => ImageToneSettings) | null,
  hasTone: null as ((settings: ImageToneSettings) => boolean) | null,
}));

vi.mock("$/utils/image_edit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("$/utils/image_edit")>();
  return {
    ...actual,
    withImageToneRenderMode: <T,>(request: ImageToneRenderRequest, render: () => T): T => {
      const previous = toneState.request;
      toneState.request = request;
      try {
        return render();
      } finally {
        toneState.request = previous;
      }
    },
  };
});

type RawObject = {
  type?: string;
  name?: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  opacity?: number;
  visible?: boolean;
  globalCompositeOperation?: string;
  labelDeskImageTone?: Partial<ImageToneSettings>;
  testPattern?: string;
};

type FakeData = { data: Uint8ClampedArray; width: number; height: number };

class FakeImageData {
  constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
}

const makeSource = (pattern: string | undefined, width: number, height: number): FakeData => {
  const data = new Uint8ClampedArray(width * height * 4);
  const solid = /^(black|white|gray192)(?:@(\d+))?$/.exec(pattern ?? "");
  if (solid) {
    const gray = solid[1] === "black" ? 0 : solid[1] === "white" ? 255 : 192;
    const alpha = solid[2] === undefined ? 255 : Number(solid[2]);
    for (let index = 0; index < width * height; index++) {
      data.set([gray, gray, gray, alpha], index * 4);
    }
    return new FakeImageData(data, width, height);
  }
  if (pattern === "flat") {
    for (let index = 0; index < width * height; index++) data.set([190, 190, 190, 255], index * 4);
    return new FakeImageData(data, width, height);
  }
  if (pattern === "band192" || pattern === "band64") {
    // 96px-wide source with a 16px middle band whose value differs from the
    // surrounding field; the band is [16,32) in source coordinates.
    const outside = pattern === "band192" ? 192 : 64;
    const inside = pattern === "band192" ? 64 : 192;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const gray = x >= 16 && x < 32 ? inside : outside;
        data.set([gray, gray, gray, 255], (y * width + x) * 4);
      }
    }
    return new FakeImageData(data, width, height);
  }
  if (pattern === "dark") {
    for (let index = 0; index < width * height; index++) data.set([70, 70, 70, 255], index * 4);
    return new FakeImageData(data, width, height);
  }
  if (pattern === "veil") {
    for (let index = 0; index < width * height; index++) data.set([128, 128, 128, 64], index * 4);
    return new FakeImageData(data, width, height);
  }
  if (pattern === "bright") {
    for (let index = 0; index < width * height; index++) data.set([230, 230, 230, 255], index * 4);
    return new FakeImageData(data, width, height);
  }
  if (pattern === "veilLight") {
    for (let index = 0; index < width * height; index++) data.set([245, 245, 245, 64], index * 4);
    return new FakeImageData(data, width, height);
  }
  const palette = [0, 48, 90, 126, 132, 153, 192, 232];
  const cornerWidth = Math.max(2, Math.round(width / 16));
  const cornerHeight = Math.max(2, Math.round(height / 8));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const band = Math.min(7, Math.floor((x * 8) / width));
      let gray = palette[band];
      let alpha = 255;
      if (x < cornerWidth && y < cornerHeight) alpha = 0;
      if (x >= width - Math.max(2, Math.round(width / 16)) && y >= height - Math.max(2, Math.round(height / 8))) {
        gray = 0;
      }
      data.set([gray, gray, gray, alpha], (y * width + x) * 4);
    }
  }
  return new FakeImageData(data, width, height);
};

const composite = (
  page: Uint8ClampedArray,
  pageWidth: number,
  pageHeight: number,
  source: FakeData,
  left: number,
  top: number,
  opacity: number,
  markerColor?: 0 | 1,
) => {
  for (let y = 0; y < source.height; y++) {
    const dy = top + y;
    if (dy < 0 || dy >= pageHeight) continue;
    for (let x = 0; x < source.width; x++) {
      const dx = left + x;
      if (dx < 0 || dx >= pageWidth) continue;
      const si = (y * source.width + x) * 4;
      const alpha = (source.data[si + 3] / 255) * opacity;
      if (alpha <= 0) continue;
      const di = (dy * pageWidth + dx) * 4;
      const value = markerColor === undefined ? 0 : markerColor ? 255 : 0;
      const r = markerColor === undefined ? source.data[si] : value;
      const g = markerColor === undefined ? source.data[si + 1] : value;
      const b = markerColor === undefined ? source.data[si + 2] : value;
      page[di] = Math.round(r * alpha + page[di] * (1 - alpha));
      page[di + 1] = Math.round(g * alpha + page[di + 1] * (1 - alpha));
      page[di + 2] = Math.round(b * alpha + page[di + 2] * (1 - alpha));
      page[di + 3] = 255;
    }
  }
};

vi.mock("$/fabric-object/custom_canvas", async () => {
  const fabricModule = await import("fabric");
  class FakeCustomCanvas {
    width = 0;
    height = 0;
    private objects: Array<import("fabric").FabricImage> = [];

    constructor(_element?: unknown, options?: { width?: number; height?: number }) {
      this.width = options?.width ?? 0;
      this.height = options?.height ?? 0;
    }
    setImageToneStrict() {}
    setCustomBackground() {}
    setHighlightMirror() {}
    setLabelProps() {}
    cancelRequestedRender() {}
    renderAll() {}
    async createMirroredObjects() {}
    dispose() {}
    getObjects() { return this.objects; }
    forEachObject(callback: (object: import("fabric").FabricImage) => void) {
      for (const object of this.objects) callback(object);
    }
    async loadFromJSON(json: unknown) {
      const raw = (json as { objects?: RawObject[] }).objects ?? [];
      this.objects = raw.map((item) => {
        const width = Math.max(1, Math.round(item.width ?? 1));
        const height = Math.max(1, Math.round(item.height ?? 1));
        const element = {
          src: "data:image/png;base64,AA==",
          naturalWidth: width, naturalHeight: height, width, height,
        } as unknown as HTMLImageElement;
        const image = new fabricModule.FabricImage(element, {
          width, height, left: item.left ?? 0, top: item.top ?? 0,
          originX: "left", originY: "top",
        });
        image.visible = item.visible ?? true;
        image.opacity = item.opacity ?? 1;
        if (item.globalCompositeOperation) {
          image.globalCompositeOperation = item.globalCompositeOperation as typeof image.globalCompositeOperation;
        }
        if (item.labelDeskImageTone !== undefined) {
          image.labelDeskImageTone = item.labelDeskImageTone as ImageToneSettings;
        }
        (image as unknown as { __testPattern?: string }).__testPattern = item.testPattern;
        return image;
      });
    }

    private renderPage(request: ImageToneRenderRequest): FakeData {
      const data = new Uint8ClampedArray(this.width * this.height * 4);
      data.fill(255);
      for (const object of this.objects) {
        if (!object.visible || object.opacity === 0) continue;
        const pattern = (object as unknown as { __testPattern?: string }).__testPattern;
        const source = makeSource(pattern, Math.round(object.width), Math.round(object.height));
        const readTone = toneState.readTone!;
        const hasTone = toneState.hasTone!;
        const tone = readTone(object);
        let drawn = source;
        let markerColor: 0 | 1 | undefined;
        if (hasTone(tone)) {
          const suppressed = request.kind !== "suppress" && request.only !== undefined && !request.only.has(object);
          if (request.kind === "marker" && !suppressed) {
            const binary = tone.threshold > 0;
            const sourceOver = ((object.globalCompositeOperation ?? "source-over") === "source-over");
            if (!request.binaryOnly || (binary && sourceOver)) markerColor = request.color;
          } else if (request.kind === "normal" && !suppressed) {
            const toned = new FakeImageData(new Uint8ClampedArray(source.data), source.width, source.height);
            toneState.applyTone!(toned as unknown as ImageData, tone);
            drawn = toned;
          }
        }
        composite(
          data, this.width, this.height, drawn,
          Math.round(object.left), Math.round(object.top), object.opacity, markerColor,
        );
      }
      return new FakeImageData(data, this.width, this.height);
    }

    private surface(data: Uint8ClampedArray, width: number, height: number) {
      const buffer = new FakeImageData(data, width, height);
      return {
        width,
        height,
        getContext: () => ({
          canvas: { width, height },
          globalCompositeOperation: "source-over",
          fillStyle: "#ffffff",
          fillRect: () => undefined,
          getImageData: (x: number, y: number, w: number, h: number) => {
            if (x === 0 && y === 0 && w === buffer.width && h === buffer.height) {
              return new FakeImageData(new Uint8ClampedArray(buffer.data), w, h);
            }
            const cropped = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let cy = 0; cy < h; cy++) {
              for (let cx = 0; cx < w; cx++) {
                const sx = x + cx;
                const sy = y + cy;
                if (sx < 0 || sy < 0 || sx >= buffer.width || sy >= buffer.height) continue;
                const si = (sy * buffer.width + sx) * 4;
                const di = (cy * w + cx) * 4;
                cropped.set(buffer.data.subarray(si, si + 4), di);
              }
            }
            return new FakeImageData(cropped, w, h);
          },
        }),
      };
    }

    toCanvasElement(_multiplier?: number, crop?: { left: number; top: number; width: number; height: number }) {
      const page = this.renderPage(toneState.request);
      if (!crop) return this.surface(page.data, page.width, page.height);
      const cropped = new Uint8ClampedArray(crop.width * crop.height * 4).fill(255);
      for (let cy = 0; cy < crop.height; cy++) {
        for (let cx = 0; cx < crop.width; cx++) {
          const sx = Math.round(crop.left) + cx;
          const sy = Math.round(crop.top) + cy;
          if (sx < 0 || sy < 0 || sx >= page.width || sy >= page.height) continue;
          const si = (sy * page.width + sx) * 4;
          const di = (cy * crop.width + cx) * 4;
          cropped.set(page.data.subarray(si, si + 4), di);
        }
      }
      return this.surface(cropped, crop.width, crop.height);
    }

    toPaintCanvasElement(crop: { left: number; top: number; width: number; height: number }) {
      return this.toCanvasElement(1, crop);
    }
  }
  return { CustomCanvas: FakeCustomCanvas };
});

const LABEL_WIDTH = 240;
const LABEL_HEIGHT = 120;
const IMAGE_WIDTH = 64;
const IMAGE_HEIGHT = 40;
const IMAGE_TOP = 12;
const LEFT_X = 20;
const GAP_LEFT_EDGE = LEFT_X + IMAGE_WIDTH;
const BAR_TOP = 72;
const BAR_HEIGHT = 30;
const props: LabelProps = {
  size: { width: LABEL_WIDTH, height: LABEL_HEIGHT },
  dpmm: 8,
  printDirection: "left",
};

const contrast = (value: number): ImageToneSettings => ({ contrast: value, threshold: 0, dither: "none" });
const binary: ImageToneSettings = { contrast: 0, threshold: 128, dither: "ordered" };

const buildDoc = (
  leftTone: ImageToneSettings | undefined,
  rightTone: ImageToneSettings | undefined,
  gap: number,
  extra: RawObject[] = [],
): FabricJson => ({
  version: "7.4.0",
  objects: [
    {
      type: "Image", name: "PhotoAlpha", left: LEFT_X, top: IMAGE_TOP,
      width: IMAGE_WIDTH, height: IMAGE_HEIGHT, testPattern: "bands",
      ...(leftTone ? { labelDeskImageTone: leftTone } : {}),
    },
    {
      type: "Image", name: "PhotoBeta", left: GAP_LEFT_EDGE + gap, top: IMAGE_TOP,
      width: IMAGE_WIDTH, height: IMAGE_HEIGHT, testPattern: "bands",
      ...(rightTone ? { labelDeskImageTone: rightTone } : {}),
    },
    {
      type: "Image", name: "Bar", left: 20, top: BAR_TOP,
      width: 200, height: BAR_HEIGHT, testPattern: "flat",
    },
    ...extra,
  ],
}) as unknown as FabricJson;

const stagingCanvases: Array<{
  width: number;
  height: number;
  getContext: () => {
    fillStyle: string;
    fillRect: () => void;
    putImageData: (image: FakeData) => void;
    getImageData: () => FakeData;
  };
}> = [];

const installDocument = () => {
  vi.stubGlobal("document", {
    createElement: () => {
      let stored: FakeData | undefined;
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          fillStyle: "",
          fillRect: () => undefined,
          putImageData: (image: FakeData) => {
            stored = new FakeImageData(new Uint8ClampedArray(image.data), image.width, image.height);
          },
          getImageData: () => {
            if (!stored) throw new Error("print canvas was not drawn before reading");
            return stored;
          },
        }),
      };
      stagingCanvases.push(canvas);
      return canvas;
    },
  });
};

const render = async (
  doc: FabricJson,
  postProcess: string,
  threshold = 140,
  strength = 1,
): Promise<FakeData> => {
  const canvas = await renderPrintCanvas(doc, props, { postProcess: postProcess as never, threshold, strength });
  const context = (canvas as unknown as (typeof stagingCanvases)[number]).getContext();
  return context.getImageData();
};

const pixelDiff = (
  before: FakeData,
  after: FakeData,
  x: number,
  y: number,
  width: number,
  height: number,
): number => {
  let changed = 0;
  for (let py = y; py < y + height; py++) {
    for (let px = x; px < x + width; px++) {
      const offset = (py * before.width + px) * 4;
      if (before.data[offset] !== after.data[offset] ||
          before.data[offset + 1] !== after.data[offset + 1] ||
          before.data[offset + 2] !== after.data[offset + 2] ||
          before.data[offset + 3] !== after.data[offset + 3]) {
        changed++;
      }
    }
  }
  return changed;
};

const diagonalDiff = (before: FakeData, after: FakeData): number =>
  pixelDiff(before, after, 0, 0, before.width, before.height);

const blackCount = (image: FakeData, x: number, y: number, width: number, height: number) => {
  let black = 0;
  for (let py = y; py < y + height; py++) {
    for (let px = x; px < x + width; px++) {
      if (image.data[(py * image.width + px) * 4] === 0) black++;
    }
  }
  return black;
};

beforeEach(() => {
  toneState.request = { kind: "normal" };
  toneState.applyTone = applyImageToneToImageData;
  toneState.readTone = readImageToneSettings;
  toneState.hasTone = hasImageTone;
  stagingCanvases.length = 0;
  vi.stubGlobal("ImageData", FakeImageData);
  installDocument();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("independent whole-page error diffusion for multiple toned images", () => {
  const modes = ["atkinson", "jjn", "stucki", "floyd_steinberg"];
  const gaps = [0, 2, 8, 24];

  it("keeps the untouched image and non-target regions pointwise unchanged in both directions", async () => {
    for (const mode of modes) {
      for (const gap of gaps) {
        const rightX = GAP_LEFT_EDGE + gap;
        for (const editLeft of [true, false]) {
          const other = contrast(-60);
          const selected = contrast(-80);
          const baseDoc = editLeft
            ? buildDoc(undefined, other, gap)
            : buildDoc(other, undefined, gap);
          const editedDoc = editLeft
            ? buildDoc(selected, other, gap)
            : buildDoc(other, selected, gap);
          const base = await render(baseDoc, mode);
          const edited = await render(editedDoc, mode);
          const selectedX = editLeft ? LEFT_X : rightX;
          const otherX = editLeft ? rightX : LEFT_X;
          expect(pixelDiff(base, edited, selectedX, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT),
            `${mode} gap=${gap} ${editLeft ? "left" : "right"} selected must change`).toBeGreaterThan(0);
          expect(pixelDiff(base, edited, otherX, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT),
            `${mode} gap=${gap} ${editLeft ? "left" : "right"} other image must stay`).toBe(0);
          expect(pixelDiff(base, edited, 0, BAR_TOP, LABEL_WIDTH, BAR_HEIGHT),
            `${mode} gap=${gap} non-target region must stay`).toBe(0);
          expect(pixelDiff(base, edited, 0, 0, LABEL_WIDTH, IMAGE_TOP)).toBe(0);
          expect(pixelDiff(base, edited, 0, IMAGE_TOP + IMAGE_HEIGHT, LABEL_WIDTH, BAR_TOP - IMAGE_TOP - IMAGE_HEIGHT))
            .toBe(0);

          // The selected image's own result must match a page where only it
          // has settings, independent of the other image's adjustment.
          const soloDoc = editLeft
            ? buildDoc(selected, undefined, gap)
            : buildDoc(undefined, selected, gap);
          const solo = await render(soloDoc, mode);
          const soloTarget = editLeft ? LEFT_X : rightX;
          // Solo page includes the other image at default; diffusing that
          // default page is the same original reference in the isolated pass.
          const defaultPage = await render(buildDoc(undefined, undefined, gap), mode);
          expect(diagonalDiff(solo, defaultPage)).toBeGreaterThan(0);
          expect(pixelDiff(edited, solo, soloTarget, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT),
            `${mode} gap=${gap} selected image must not depend on the other image's setting`).toBe(0);
        }
      }
    }
  });

  it("keeps binary local processing independent and restores the baseline on reset", async () => {
    for (const mode of modes) {
      for (const gap of [2, 8]) {
        const rightX = GAP_LEFT_EDGE + gap;
        for (const editLeft of [true, false]) {
          const other = contrast(-60);
          const baseDoc = editLeft
            ? buildDoc(undefined, other, gap)
            : buildDoc(other, undefined, gap);
          const base = await render(baseDoc, mode);
          const selectedX = editLeft ? LEFT_X : rightX;
          const otherX = editLeft ? rightX : LEFT_X;
          const binaryDoc = editLeft
            ? buildDoc(binary, other, gap)
            : buildDoc(other, binary, gap);
          const binaryRaster = await render(binaryDoc, mode);
          expect(pixelDiff(base, binaryRaster, selectedX, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT),
            `${mode} gap=${gap} binary selected must change`).toBeGreaterThan(0);
          expect(pixelDiff(base, binaryRaster, otherX, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT),
            `${mode} gap=${gap} other must stay with binary selected`).toBe(0);
          expect(pixelDiff(base, binaryRaster, 0, BAR_TOP, LABEL_WIDTH, BAR_HEIGHT)).toBe(0);

          // Binary selected matches the same binary page when the other image
          // is untouched (single-image binary solid-dot protection).
          const binarySolo = editLeft
            ? await render(buildDoc(binary, undefined, gap), mode)
            : await render(buildDoc(undefined, binary, gap), mode);
          expect(pixelDiff(binaryRaster, binarySolo, selectedX, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT),
            `${mode} gap=${gap} binary selected must match its single-image result`).toBe(0);

          const resetDoc = editLeft
            ? buildDoc(undefined, other, gap)
            : buildDoc(other, undefined, gap);
          const reset = await render(resetDoc, mode);
          expect(diagonalDiff(base, reset), `${mode} gap=${gap} reset must restore the baseline`).toBe(0);
        }
      }
    }
  });

  it("uses rendered alpha masks for occlusion and overlapping transparent/opaque images", async () => {
    const other = contrast(-60);
    // An opaque non-toned object above the left image hides its covered pixels.
    const occluder: RawObject = {
      type: "Image", name: "Occluder", left: LEFT_X + 12, top: IMAGE_TOP + 8,
      width: 16, height: 16, testPattern: "flat",
    };
    const baseOccluded = await render(
      buildDoc(undefined, other, 4, [occluder]), "floyd_steinberg",
    );
    const editedOccluded = await render(
      buildDoc(contrast(-80), other, 4, [occluder]), "floyd_steinberg",
    );
    expect(pixelDiff(baseOccluded, editedOccluded, LEFT_X + 12, IMAGE_TOP + 8, 16, 16)).toBe(0);
    expect(pixelDiff(baseOccluded, editedOccluded, GAP_LEFT_EDGE + 4, IMAGE_TOP, IMAGE_WIDTH, IMAGE_HEIGHT))
      .toBe(0);
    expect(pixelDiff(baseOccluded, editedOccluded, LEFT_X, IMAGE_TOP, 12, IMAGE_HEIGHT))
      .toBeGreaterThan(0);

    // An opaque top image overlaps the bottom image: the hidden part of the
    // bottom image is not a visible contribution and stays with the top pass.
    const overlapDoc = (leftTone: ImageToneSettings | undefined, rightTone: ImageToneSettings | undefined) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Bottom", left: 20, top: 12, width: 64, height: 40,
          testPattern: "bands", ...(leftTone ? { labelDeskImageTone: leftTone } : {}),
        },
        {
          type: "Image", name: "Top", left: 60, top: 12, width: 64, height: 40,
          testPattern: "dark", ...(rightTone ? { labelDeskImageTone: rightTone } : {}),
        },
        { type: "Image", name: "Bar", left: 20, top: BAR_TOP, width: 200, height: BAR_HEIGHT, testPattern: "flat" },
      ],
    }) as unknown as FabricJson;
    const baseOverlap = await render(overlapDoc(undefined, other), "floyd_steinberg");
    const editedOverlap = await render(overlapDoc(contrast(-80), other), "floyd_steinberg");
    // Top opaque image spans 60..124; bottom visible only spans 20..60.
    expect(pixelDiff(baseOverlap, editedOverlap, 20, 12, 40, 40)).toBeGreaterThan(0);
    expect(pixelDiff(baseOverlap, editedOverlap, 60, 12, 64, 40)).toBe(0);
    expect(pixelDiff(baseOverlap, editedOverlap, 20, BAR_TOP, 200, BAR_HEIGHT)).toBe(0);

    // A transparent cut-out in the top image reveals the bottom image's tone.
    const cutoutDoc = (leftTone: ImageToneSettings | undefined, rightTone: ImageToneSettings | undefined) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Bottom", left: 20, top: 12, width: 64, height: 40,
          testPattern: "bands", ...(leftTone ? { labelDeskImageTone: leftTone } : {}),
        },
        {
          type: "Image", name: "TopCutout", left: 60, top: 12, width: 64, height: 40,
          // The top source has an opaque body and transparent left corners;
          // its opaque part overlaps the bottom image's right edge.
          testPattern: "bands", ...(rightTone ? { labelDeskImageTone: rightTone } : {}),
        },
        { type: "Image", name: "Bar", left: 20, top: BAR_TOP, width: 200, height: BAR_HEIGHT, testPattern: "flat" },
      ],
    }) as unknown as FabricJson;
    const baseCutout = await render(cutoutDoc(undefined, other), "floyd_steinberg");
    const editedCutout = await render(cutoutDoc(contrast(-80), other), "floyd_steinberg");
    // Top opaque body remains independent from the bottom edit; the top
    // image's transparent cut-out reveals the edited bottom tone.
    expect(pixelDiff(baseCutout, editedCutout, 64, 12, 60, 40)).toBe(0);
    expect(pixelDiff(baseCutout, editedCutout, 60, 17, 4, 35)).toBe(0);
    expect(pixelDiff(baseCutout, editedCutout, 20, 12, 40, 40)).toBeGreaterThan(0);
    expect(pixelDiff(baseCutout, editedCutout, 60, 12, 4, 5)).toBeGreaterThan(0);
  });

  it("keeps a lower tone visible through a translucent toned overlap in every mode", async () => {
    const topTone = contrast(-60);
    const bottomTone: ImageToneSettings = { contrast: 0, threshold: 220, dither: "none" };
    const translucentDoc = (
      bottom: ImageToneSettings | undefined,
      top: ImageToneSettings | undefined,
    ) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Bottom", left: 10, top: 12, width: 64, height: 40,
          testPattern: "flat", ...(bottom ? { labelDeskImageTone: bottom } : {}),
        },
        {
          type: "Image", name: "Top", left: 42, top: 12, width: 64, height: 40,
          testPattern: "veil", ...(top ? { labelDeskImageTone: top } : {}),
        },
        { type: "Image", name: "Bar", left: 20, top: BAR_TOP, width: 200, height: BAR_HEIGHT, testPattern: "flat" },
      ],
    }) as unknown as FabricJson;
    for (const mode of ["threshold", ...modes]) {
      const before = await render(translucentDoc(undefined, topTone), mode);
      const after = await render(translucentDoc(bottomTone, topTone), mode);
      // Bottom spans 10..74, top spans 42..106; the shared band is 42..74.
      expect(pixelDiff(before, after, 10, 12, 32, 40), `${mode} bottom-only must change`)
        .toBeGreaterThan(0);
      expect(pixelDiff(before, after, 42, 12, 32, 40), `${mode} shared band must change`)
        .toBeGreaterThan(0);
      expect(blackCount(after, 42, 12, 32, 40), `${mode} shared band must darken`)
        .toBeGreaterThan(blackCount(before, 42, 12, 32, 40));
      expect(pixelDiff(before, after, 74, 12, 32, 40), `${mode} top-only must stay`).toBe(0);
      expect(pixelDiff(before, after, 20, BAR_TOP, 200, BAR_HEIGHT)).toBe(0);
      expect(pixelDiff(before, after, 0, 0, LABEL_WIDTH, 12)).toBe(0);
      expect(pixelDiff(before, after, 0, 52, LABEL_WIDTH, BAR_TOP - 52)).toBe(0);
      if (mode !== "threshold") {
        // The shared translucent composite is not solid binary ink; whole-page
        // diffusion must still resolve it to pure black/white dots.
        for (let py = 12; py < 52; py++) {
          for (let px = 42; px < 74; px++) {
            const value = after.data[(py * after.width + px) * 4];
            expect(value === 0 || value === 255, `${mode} shared pixel must be binary`).toBe(true);
          }
        }
      }
    }
  });

  it("renders a translucent overlap from the true composite of every contributing tone", async () => {
    const bottomTone: ImageToneSettings = { contrast: -71, threshold: 0, dither: "none" };
    const topTone: ImageToneSettings = { contrast: 0, threshold: 255, dither: "none" };
    const pairDoc = (
      bottom: ImageToneSettings | undefined,
      top: ImageToneSettings | undefined,
    ) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Bottom", left: 10, top: 12, width: 64, height: 40,
          testPattern: "bright", ...(bottom ? { labelDeskImageTone: bottom } : {}),
        },
        {
          type: "Image", name: "Top", left: 42, top: 12, width: 64, height: 40,
          testPattern: "veilLight", ...(top ? { labelDeskImageTone: top } : {}),
        },
        { type: "Image", name: "Bar", left: 20, top: BAR_TOP, width: 200, height: BAR_HEIGHT, testPattern: "flat" },
      ],
    }) as unknown as FabricJson;
    for (const mode of ["threshold", ...modes]) {
      const bottomOnly = await render(pairDoc(bottomTone, undefined), mode);
      const topOnly = await render(pairDoc(undefined, topTone), mode);
      const combined = await render(pairDoc(bottomTone, topTone), mode);
      // In the shared band the two single-tone pages stay light (~180/172)
      // while the true composite of both tones is dark (~118), printing
      // clearly more black dots in every mode.
      const total = 32 * 40;
      const bottomBlack = blackCount(bottomOnly, 42, 12, 32, 40);
      const topBlack = blackCount(topOnly, 42, 12, 32, 40);
      const combinedBlack = blackCount(combined, 42, 12, 32, 40);
      expect(combinedBlack, `${mode} true combined composite`).toBeGreaterThan(bottomBlack + total / 8);
      expect(combinedBlack, `${mode} true combined composite`).toBeGreaterThan(topBlack + total / 8);
      expect(pixelDiff(bottomOnly, combined, 42, 12, 32, 40)).toBeGreaterThan(0);
      expect(pixelDiff(topOnly, combined, 42, 12, 32, 40)).toBeGreaterThan(0);
    }
  });

  it("keeps an unrelated adjusted image from changing an overlapping pair or its own edges", async () => {
    const pairBottom: ImageToneSettings = { contrast: 0, threshold: 220, dither: "none" };
    const pairTop = contrast(-60);
    const thirdTone = contrast(-100);
    const threeDoc = (third: ImageToneSettings | undefined) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Bottom", left: 10, top: 12, width: 64, height: 40,
          testPattern: "flat", labelDeskImageTone: pairBottom,
        },
        {
          type: "Image", name: "Top", left: 42, top: 12, width: 64, height: 40,
          testPattern: "veil", labelDeskImageTone: pairTop,
        },
        {
          type: "Image", name: "Third", left: 108, top: 12, width: 64, height: 40,
          testPattern: "flat", ...(third ? { labelDeskImageTone: third } : {}),
        },
        { type: "Image", name: "Bar", left: 20, top: BAR_TOP, width: 200, height: BAR_HEIGHT, testPattern: "flat" },
      ],
    }) as unknown as FabricJson;
    for (const mode of ["threshold", ...modes]) {
      const base = await render(threeDoc(undefined), mode);
      const changed = await render(threeDoc(thirdTone), mode);
      expect(pixelDiff(base, changed, 108, 12, 64, 40), `${mode} third image must change`)
        .toBeGreaterThan(0);
      expect(pixelDiff(base, changed, 10, 12, 32, 40), `${mode} bottom-only must stay`).toBe(0);
      expect(pixelDiff(base, changed, 42, 12, 32, 40), `${mode} shared band must stay`).toBe(0);
      expect(pixelDiff(base, changed, 74, 12, 32, 40), `${mode} top-only must stay`).toBe(0);
      expect(pixelDiff(base, changed, 20, BAR_TOP, 200, BAR_HEIGHT)).toBe(0);
      expect(pixelDiff(base, changed, 0, 0, LABEL_WIDTH, 12)).toBe(0);
      expect(pixelDiff(base, changed, 0, 52, LABEL_WIDTH, BAR_TOP - 52)).toBe(0);
      expect(pixelDiff(base, changed, 104, 12, 4, 40)).toBe(0);
      expect(pixelDiff(base, changed, 172, 12, LABEL_WIDTH - 172, 40)).toBe(0);
    }
  });

  it("matches the equivalent pure black/white composite pointwise across a translucent binary overlap", async () => {
    const modes = ["threshold", "bayer4", "atkinson", "jjn", "stucki", "floyd_steinberg"];
    const overlap = { x: 96, y: 12, width: 48, height: 64 };
    const twoBinaryDoc = (
      lowerPattern: string,
      lowerTone: ImageToneSettings | undefined,
      upperPattern: string,
      upperTone: ImageToneSettings | undefined,
    ) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Lower", left: 48, top: 12, width: 96, height: 64,
          testPattern: lowerPattern, ...(lowerTone ? { labelDeskImageTone: lowerTone } : {}),
        },
        {
          type: "Image", name: "Upper", left: 96, top: 12, width: 96, height: 64,
          testPattern: upperPattern, ...(upperTone ? { labelDeskImageTone: upperTone } : {}),
        },
      ],
    }) as unknown as FabricJson;
    for (const alpha of [191, 64, 255, 0]) {
      const expectedDoc = twoBinaryDoc("black", undefined, `white@${alpha}`, undefined);
      const actualDoc = twoBinaryDoc(
        "gray192",
        { contrast: 0, threshold: 220, dither: "none" },
        `gray192@${alpha}`,
        { contrast: 0, threshold: 100, dither: "none" },
      );
      for (const mode of modes) {
        const expected = await render(expectedDoc, mode);
        const actual = await render(actualDoc, mode);
        expect(
          pixelDiff(actual, expected, overlap.x, overlap.y, overlap.width, overlap.height),
          `alpha=${alpha} ${mode} overlay must equal the unmarked pure black/white composite`,
        ).toBe(0);
        for (let py = overlap.y; py < overlap.y + overlap.height; py++) {
          for (let px = overlap.x; px < overlap.x + overlap.width; px++) {
            const offset = (py * actual.width + px) * 4;
            const value = actual.data[offset];
            expect(
              value === 0 || value === 255,
              `alpha=${alpha} ${mode} overlay pixel (${px},${py}) must be final binary ink`,
            ).toBe(true);
            expect(actual.data.slice(offset, offset + 3)).toEqual(expected.data.slice(offset, offset + 3));
          }
        }
      }
    }
  });

  it("keeps final local binary ink protected when its shared overlap also has translucent gray", async () => {
    const modes = ["threshold", "bayer4", "atkinson", "jjn", "stucki", "floyd_steinberg"];
    const overlap = { x: 96, y: 4, width: 48, height: 64 };
    const mixedDoc = (inverse: boolean) => ({
      version: "7.4.0",
      objects: [
        {
          type: "Image", name: "Lower", left: 48, top: 4, width: 96, height: 64,
          testPattern: "gray192",
          labelDeskImageTone: { contrast: 0, threshold: inverse ? 100 : 220, dither: "none" },
        },
        {
          type: "Image", name: "Upper", left: 96, top: 4, width: 96, height: 64,
          testPattern: inverse ? "band64" : "band192", opacity: 0.75,
          labelDeskImageTone: { contrast: 0, threshold: 100, dither: "none" },
        },
      ],
    }) as unknown as FabricJson;
    for (const inverse of [false, true]) {
      const bandValue = inverse ? 255 : 0;
      for (const mode of modes) {
        for (const strength of [1, 1.5]) {
          const result = await render(mixedDoc(inverse), mode, 140, strength);
          let grayOutsideBand = 0;
          let blackOutsideBand = 0;
          let whiteOutsideBand = 0;
          for (let py = overlap.y; py < overlap.y + overlap.height; py++) {
            for (let px = overlap.x; px < overlap.x + overlap.width; px++) {
              const offset = (py * result.width + px) * 4;
              expect(result.data[offset + 3]).toBe(255);
              expect(result.data[offset + 1]).toBe(result.data[offset]);
              expect(result.data[offset + 2]).toBe(result.data[offset]);
              const value = result.data[offset];
              if (px >= overlap.x + 16 && px < overlap.x + 32) {
                // The middle band is already final pure ink in both layers.
                expect(
                  value,
                  `${inverse ? "white" : "black"} ${mode} strength=${strength} band (${px},${py})`,
                ).toBe(bandValue);
              } else {
                if (value !== 0 && value !== 255) grayOutsideBand++;
                if (value === 0) blackOutsideBand++;
                if (value === 255) whiteOutsideBand++;
              }
            }
          }
          expect(grayOutsideBand, `${mode} strength=${strength} gray overlap must be diffused`).toBe(0);
          if (mode === "threshold") {
            expect(blackOutsideBand + whiteOutsideBand).toBe(32 * 64);
            expect(blackOutsideBand === 0 || whiteOutsideBand === 0).toBe(true);
          } else {
            expect(
              blackOutsideBand > 0 && whiteOutsideBand > 0,
              `${mode} strength=${strength} gray overlap must keep both ink and paper dots`,
            ).toBe(true);
          }
        }
      }
    }
  });
});
