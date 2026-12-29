import * as fabric from "fabric";
import {
  bayer,
  floydSteinberg,
  threshold as thresholdImage,
} from "./post_process";
import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "./import_safety";

export type CropInsets = { left: number; top: number; right: number; bottom: number };
export type CropSide = keyof CropInsets;

const clampPercent = (value: number) => Math.min(45, Math.max(0, value));

export const readCropInsets = (image: fabric.FabricImage): CropInsets => {
  const original = image.getOriginalSize();
  const width = original.width || 1;
  const height = original.height || 1;
  return {
    left: Math.round(((image.cropX ?? 0) / width) * 100),
    top: Math.round(((image.cropY ?? 0) / height) * 100),
    right: Math.round(Math.max(0, (width - (image.cropX ?? 0) - (image.width ?? width)) / width) * 100),
    bottom: Math.round(Math.max(0, (height - (image.cropY ?? 0) - (image.height ?? height)) / height) * 100),
  };
};

const applyCropRect = (
  image: fabric.FabricImage,
  cropX: number,
  cropY: number,
  requestedWidth: number,
  requestedHeight: number,
) => {
  const frameWidth = image.getScaledWidth();
  const frameHeight = image.getScaledHeight();
  const center = image.getCenterPoint();
  const width = Math.max(1, requestedWidth);
  const height = Math.max(1, requestedHeight);
  image.set({ cropX, cropY, width, height });
  image.set({ scaleX: frameWidth / width, scaleY: frameHeight / height });
  image.setPositionByOrigin(center, "center", "center");
  image.setCoords();
};

/** Apply percentage crop insets while preserving the displayed frame size and centre. */
export const applyCropInsets = (image: fabric.FabricImage, requested: CropInsets) => {
  const original = image.getOriginalSize();
  if (!original.width || !original.height) return;
  const insets = {
    left: clampPercent(requested.left),
    top: clampPercent(requested.top),
    right: clampPercent(requested.right),
    bottom: clampPercent(requested.bottom),
  };
  const cropX = Math.round(original.width * insets.left / 100);
  const cropY = Math.round(original.height * insets.top / 100);
  const right = Math.round(original.width * insets.right / 100);
  const bottom = Math.round(original.height * insets.bottom / 100);
  applyCropRect(image, cropX, cropY, original.width - cropX - right, original.height - cropY - bottom);
};

/** Move one crop side, keeping the opposite source edge and the other axis untouched. */
export const applyCropInset = (image: fabric.FabricImage, side: CropSide, percent: number) => {
  const original = image.getOriginalSize();
  if (!original.width || !original.height) return;
  const horizontal = side === "left" || side === "right";
  const extent = horizontal ? original.width : original.height;
  const start = Math.min(
    Math.max(0, horizontal ? (image.cropX ?? 0) : (image.cropY ?? 0)),
    extent - 1,
  );
  const size = Math.max(1, horizontal ? (image.width ?? extent) : (image.height ?? extent));
  const end = Math.min(extent, start + size);
  const inset = Math.min(extent - 1, Math.max(0, Math.round(extent * clampPercent(percent) / 100)));
  let cropX = image.cropX ?? 0;
  let cropY = image.cropY ?? 0;
  let width = image.width ?? original.width;
  let height = image.height ?? original.height;
  if (horizontal) {
    if (side === "left") {
      cropX = Math.min(inset, end - 1);
      width = end - cropX;
    } else {
      cropX = start;
      width = Math.max(1, extent - inset - start);
    }
  } else if (side === "top") {
    cropY = Math.min(inset, end - 1);
    height = end - cropY;
  } else {
    cropY = start;
    height = Math.max(1, extent - inset - start);
  }
  applyCropRect(image, cropX, cropY, width, height);
};


export type ImageToneDither = "none" | "ordered" | "diffusion";

/** Local, non-destructive tone settings stored on one raster image object.
 *  threshold 0 disables black/white conversion; dither only applies with a
 *  positive threshold. */
export interface ImageToneSettings {
  /** -100..100 percent, 0 leaves contrast unchanged. */
  contrast: number;
  /** 0 = off; 1..255 black/white threshold (luminance < threshold is black). */
  threshold: number;
  dither: ImageToneDither;
}

declare module "fabric" {
  interface FabricObject {
    labelDeskImageTone?: ImageToneSettings;
  }
}

export const DEFAULT_IMAGE_TONE: ImageToneSettings = { contrast: 0, threshold: 0, dither: "none" };

const clampInteger = (value: unknown, minimum: number, maximum: number, fallback: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
};

/** Normalize any stored value, including old drafts without the property and
 *  malformed files, into the bounded UI/rendering settings. */
export const normalizeImageToneSettings = (value: unknown): ImageToneSettings => {
  const raw = value !== null && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  const contrast = clampInteger(raw.contrast, -100, 100, 0);
  const threshold = clampInteger(raw.threshold, 0, 255, 0);
  const dither: ImageToneDither = threshold > 0 && (raw.dither === "ordered" || raw.dither === "diffusion")
    ? raw.dither
    : "none";
  return { contrast, threshold, dither };
};

export const isImageToneDither = (value: unknown): value is ImageToneDither =>
  value === "none" || value === "ordered" || value === "diffusion";

export const isDefaultImageTone = (settings: ImageToneSettings): boolean =>
  settings.contrast === 0 && settings.threshold === 0 && settings.dither === "none";

export const hasImageTone = (settings: ImageToneSettings): boolean => !isDefaultImageTone(settings);

/** Black/white conversion is local final ink, so whole-page prepress must not
 *  dither these pixels a second time. */
export const isBinaryImageTone = (settings: ImageToneSettings): boolean => settings.threshold > 0;

export const readImageToneSettings = (image: fabric.FabricImage): ImageToneSettings =>
  normalizeImageToneSettings(image.labelDeskImageTone);

/** Persist only non-default settings so an untouched or reset image keeps the
 *  old label representation byte-for-byte. */
export const writeImageToneSettings = (
  image: fabric.FabricImage,
  value: Partial<ImageToneSettings> | ImageToneSettings,
): ImageToneSettings => {
  const normalized = normalizeImageToneSettings(value);
  if (isDefaultImageTone(normalized)) delete image.labelDeskImageTone;
  else image.labelDeskImageTone = normalized;
  return normalized;
};

export const resetImageToneSettings = (image: fabric.FabricImage) => {
  delete image.labelDeskImageTone;
};

const clampByte = (value: number) => Math.min(255, Math.max(0, value));

/** Raised when a locally toned image cannot be prepared for a strict render
 *  (printing or preview). Callers must fail instead of printing the original
 *  unprocessed bitmap. */
export class ImageToneRenderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ImageToneRenderError";
  }
}

/**
 * Apply the selected raster image's local tone pipeline in place.
 *
 * Order: original (or legacy Fabric Invert/BlackWhite result) -> contrast ->
 * black/white threshold -> optional local dither. Alpha is preserved, and
 * transparent pixels stay transparent, so object opacity and the rest of the
 * mixed label composite normally before whole-page prepress runs.
 */
export const applyImageToneToImageData = (
  image: ImageData,
  settings: ImageToneSettings,
): ImageData => {
  const tone = normalizeImageToneSettings(settings);
  const { data } = image;
  if (tone.contrast !== 0) {
    const factor = (100 + tone.contrast) / 100;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      data[i] = clampByte((data[i] - 128) * factor + 128);
      data[i + 1] = clampByte((data[i + 1] - 128) * factor + 128);
      data[i + 2] = clampByte((data[i + 2] - 128) * factor + 128);
    }
  }
  if (tone.threshold > 0) {
    if (tone.dither === "ordered") {
      // Reuse the shared Bayer 4 matrix; shift luminance so the threshold
      // control still darkens/lightens like the plain threshold.
      const offset = 128 - tone.threshold;
      if (offset !== 0) {
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] === 0) continue;
          data[i] = clampByte(data[i] + offset);
          data[i + 1] = clampByte(data[i + 1] + offset);
          data[i + 2] = clampByte(data[i + 2] + offset);
        }
      }
      bayer(image, 4, 0, 0);
    } else if (tone.dither === "diffusion") {
      // Transparent pixels must not add error to, or receive it from, the
      // visible artwork.
      const solid = new Uint8Array(image.width * image.height);
      let hasTransparent = false;
      for (let index = 0, offset = 0; index < solid.length; index++, offset += 4) {
        if (data[offset + 3] === 0) {
          solid[index] = 1;
          hasTransparent = true;
        }
      }
      floydSteinberg(
        image,
        { threshold: tone.threshold, strength: 1, serpentine: true },
        hasTransparent ? solid : undefined,
      );
    } else {
      thresholdImage(image, tone.threshold);
    }
  }
  return image;
};

type ImageElement = HTMLImageElement | HTMLCanvasElement;

type FabricImageInternals = fabric.FabricImage & {
  _originalElement?: ImageElement;
  _filteredEl?: HTMLCanvasElement;
  _element?: ImageElement;
  _filterScalingX?: number;
  _filterScalingY?: number;
};

type ToneCacheEntry = {
  base: ImageElement;
  origWidth: number;
  origHeight: number;
  destWidth: number;
  destHeight: number;
  scaleX: number;
  scaleY: number;
  signature: string;
  canvas: HTMLCanvasElement;
};

const toneCache = new WeakMap<fabric.FabricImage, ToneCacheEntry>();
const markerCache = new WeakMap<fabric.FabricImage, {
  base: ImageElement;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  color: 0 | 1;
}>();
const lastToneRenderMode = new WeakMap<fabric.FabricImage, string>();

/** A strict print render can change the tone/marker/suppress pass. Marker and
 *  suppress passes must not reuse a Fabric group cache built from the locally
 *  toned bitmap (or the reverse). */
export type ImageToneRenderRequest =
  | { kind: "normal"; strict?: boolean; only?: ReadonlySet<fabric.FabricImage> }
  | { kind: "suppress" }
  | { kind: "marker"; color: 0 | 1; binaryOnly: boolean; strict?: boolean; only?: ReadonlySet<fabric.FabricImage> };

let currentRenderRequest: ImageToneRenderRequest = { kind: "normal" };

/** Run one synchronous canvas render with an explicit local-tone mode. The
 *  previous mode is restored even if rendering throws. */
export const withImageToneRenderMode = <T>(request: ImageToneRenderRequest, render: () => T): T => {
  const previous = currentRenderRequest;
  currentRenderRequest = request;
  try {
    return render();
  } finally {
    currentRenderRequest = previous;
  }
};

/** Visible locally toned raster images in paint order (bottom to top).
 *  Grouped images follow their group's child order; hidden groups and zero
 *  opacity objects are skipped, matching the render tree walk below. */
export const visibleTonedImages = (
  objects: readonly fabric.FabricObject[],
): fabric.FabricImage[] => {
  const images: fabric.FabricImage[] = [];
  const visit = (object: fabric.FabricObject | null | undefined) => {
    if (!object || !object.visible || object.opacity === 0) return;
    if (object instanceof fabric.FabricImage) {
      if (hasImageTone(readImageToneSettings(object))) images.push(object);
    }
    if (object instanceof fabric.Group) object.getObjects().forEach(visit);
  };
  objects.forEach(visit);
  return images;
};

/** Whether the render tree contains visible locally toned raster images, and
 *  which groups of settings they use. Hidden images do not activate the local
 *  rendering/composition path, keeping untouched labels on their old path. */
export const imageToneSceneSummary = (
  objects: readonly fabric.FabricObject[],
): { any: boolean; binary: boolean; contrast: boolean } => {
  const summary = { any: false, binary: false, contrast: false };
  const visit = (object: fabric.FabricObject | null | undefined) => {
    if (!object || !object.visible || object.opacity === 0) return;
    if (object instanceof fabric.FabricImage) {
      const tone = readImageToneSettings(object);
      if (hasImageTone(tone)) {
        summary.any = true;
        if (isBinaryImageTone(tone)) summary.binary = true;
        else summary.contrast = true;
      }
    }
    if (object instanceof fabric.Group) object.getObjects().forEach(visit);
  };
  objects.forEach(visit);
  return summary;
};

/** Derive the visible-contribution mask and the fully opaque solid mask from
 *  marker page renders. Marker black/white pages are composited over white,
 *  so the channel difference is 255 times the actual visible contribution:
 *  0 under an opaque later object, partial under transparency/opacity, and
 *  exactly 255 where the locally toned silhouettes cover the pixel opaquely.
 *  A 255 difference does not prove the composed RGB is already final pure
 *  black or white: transparent binary layers can still mix to gray, so use
 *  filterFinalBinarySolidMask before treating the mask as final ink. */
export const imageToneMasksFromMarkers = (
  black: ImageData,
  white: ImageData,
): { visible?: Uint8Array; solid?: Uint8Array } => {
  const length = Math.min(
    Math.floor(black.data.length / 4),
    Math.floor(white.data.length / 4),
  );
  const visible = new Uint8Array(length);
  const solid = new Uint8Array(length);
  let hasVisible = false;
  let hasSolid = false;
  for (let index = 0; index < length; index++) {
    const offset = index * 4;
    const diff = Math.max(
      Math.abs(black.data[offset] - white.data[offset]),
      Math.abs(black.data[offset + 1] - white.data[offset + 1]),
      Math.abs(black.data[offset + 2] - white.data[offset + 2]),
    );
    if (diff > 0) {
      visible[index] = 1;
      hasVisible = true;
    }
    if (diff === 255) {
      solid[index] = 1;
      hasSolid = true;
    }
  }
  return {
    visible: hasVisible ? visible : undefined,
    solid: hasSolid ? solid : undefined,
  };
};

/** True when an RGBA composite pixel is already final opaque pure black or
 *  pure white. Transparent, partial-alpha and mixed-gray pixels are not final
 *  binary ink even if the toned silhouettes cover them opaquely. */
export const isFinalBinaryPixel = (
  data: Uint8ClampedArray | Uint8Array,
  offset: number,
): boolean => {
  if (data[offset + 3] !== 255) return false;
  const red = data[offset];
  const green = data[offset + 1];
  const blue = data[offset + 2];
  return (red === 0 && green === 0 && blue === 0)
    || (red === 255 && green === 255 && blue === 255);
};

/** Keep marker-solid pixels only where the actual composite is already final
 *  binary ink. Prevents opaque marker coverage over a mixed-gray translucent
 *  overlap from skipping the whole-page algorithm or restoring gray pixels. */
export const filterFinalBinarySolidMask = (
  mask: Uint8Array | undefined,
  composite: { data: Uint8ClampedArray | Uint8Array },
): Uint8Array | undefined => {
  if (!mask) return undefined;
  const length = Math.min(mask.length, Math.floor(composite.data.length / 4));
  let filtered: Uint8Array | undefined;
  for (let index = 0; index < length; index++) {
    if (!mask[index] || !isFinalBinaryPixel(composite.data, index * 4)) continue;
    filtered ??= new Uint8Array(length);
    filtered[index] = 1;
  }
  return filtered;
};

/** Keep whole-page reference pixels everywhere a locally toned image has no
 *  visible contribution, and take the locally toned composited page where it
 *  contributes visibly. */
export const mergeToneProcessedPages = (
  reference: ImageData,
  local: ImageData,
  visible: Uint8Array | undefined,
): ImageData => {
  if (!visible) return reference;
  const length = Math.min(
    visible.length,
    Math.floor(reference.data.length / 4),
    Math.floor(local.data.length / 4),
  );
  for (let index = 0; index < length; index++) {
    if (!visible[index]) continue;
    const offset = index * 4;
    reference.data[offset] = local.data[offset];
    reference.data[offset + 1] = local.data[offset + 1];
    reference.data[offset + 2] = local.data[offset + 2];
    reference.data[offset + 3] = local.data[offset + 3];
  }
  return reference;
};

const legacyFilterSignature = (image: fabric.FabricImage): string => {
  try {
    return JSON.stringify((image.filters ?? []).map(filter => filter?.toObject?.() ?? null));
  } catch {
    return "";
  }
};

const markImageDirty = (image: fabric.FabricImage) => {
  image.dirty = true;
  let group = image.group;
  while (group) {
    group.dirty = true;
    group = group.group;
  }
};

export const outputScaleFromTransform = (
  transform: { a: number; b: number; c: number; d: number } | null | undefined,
): number => {
  if (!transform) return 1;
  const determinant = Math.abs(transform.a * transform.d - transform.b * transform.c);
  if (!(determinant > 0) || !Number.isFinite(determinant)) return 1;
  return Math.sqrt(determinant);
};

const createTonedCanvas = (
  base: ImageElement,
  baseWidth: number,
  baseHeight: number,
  destWidth: number,
  destHeight: number,
  tone: ImageToneSettings,
): HTMLCanvasElement | undefined => {
  if (typeof document === "undefined") return undefined;
  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement("canvas");
  } catch {
    return undefined;
  }
  canvas.width = destWidth;
  canvas.height = destHeight;
  let ctx: CanvasRenderingContext2D | null | undefined;
  try {
    ctx = canvas.getContext("2d", { willReadFrequently: true } as CanvasRenderingContext2DSettings);
  } catch {
    try {
      ctx = canvas.getContext("2d");
    } catch {
      return undefined;
    }
  }
  if (!ctx || typeof ctx.drawImage !== "function" || typeof ctx.getImageData !== "function" ||
      typeof ctx.putImageData !== "function") return undefined;
  try {
    // Keep the source pixels exact instead of blending grayscale bands or
    // transparent cut-out edges before threshold/dither runs.
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(base as CanvasImageSource, 0, 0, baseWidth, baseHeight, 0, 0, destWidth, destHeight);
    const imageData = ctx.getImageData(0, 0, destWidth, destHeight);
    if (!imageData || !imageData.data || imageData.width !== destWidth || imageData.height !== destHeight) {
      return undefined;
    }
    applyImageToneToImageData(imageData, tone);
    ctx.putImageData(imageData, 0, 0);
  } catch {
    return undefined;
  }
  return canvas;
};

const elementSize = (element: ImageElement | undefined): { width: number; height: number } => ({
  width: (element as { naturalWidth?: number } | undefined)?.naturalWidth ||
    (element as { width?: number } | undefined)?.width || 0,
  height: (element as { naturalHeight?: number } | undefined)?.naturalHeight ||
    (element as { height?: number } | undefined)?.height || 0,
});

const failTone = (message: string, strict: boolean): undefined => {
  if (strict) throw new ImageToneRenderError(message);
  return undefined;
};

const markToneRenderChange = (image: fabric.FabricImage, tag: string) => {
  if (lastToneRenderMode.get(image) === tag) return;
  lastToneRenderMode.set(image, tag);
  markImageDirty(image);
};

const prepareImageToneForRender = (
  image: fabric.FabricImage,
  tone: ImageToneSettings,
  outputScale: number,
  strict: boolean,
): (() => void) | undefined => {
  const internals = image as unknown as FabricImageInternals;
  const original = internals._originalElement ?? internals._element;
  const base = internals._filteredEl ?? original;
  if (!base) return failTone("Image tone source is unavailable", strict);
  const originalSize = elementSize(original);
  const baseSize = elementSize(base);
  const origWidth = originalSize.width;
  const origHeight = originalSize.height;
  const baseWidth = baseSize.width || origWidth;
  const baseHeight = baseSize.height || origHeight;
  if (!(origWidth >= 1) || !(origHeight >= 1) || !(baseWidth >= 1) || !(baseHeight >= 1)) {
    return failTone("Image tone source has invalid dimensions", strict);
  }

  const scaling = image.getObjectScaling();
  let sx = Math.abs(scaling.x) * outputScale;
  let sy = Math.abs(scaling.y) * outputScale;
  if (!(sx > 0) || !(sy > 0) || !Number.isFinite(sx) || !Number.isFinite(sy)) {
    return failTone("Image tone scale is unavailable", strict);
  }
  sx = Math.min(sx, MAX_LABEL_DIMENSION / origWidth);
  sy = Math.min(sy, MAX_LABEL_DIMENSION / origHeight);
  // Keep the local raster within the existing label/import pixel budget so a
  // large source or extreme zoom cannot allocate an unbounded temporary canvas.
  const budget = Math.sqrt(MAX_IMAGE_PIXELS / (origWidth * origHeight));
  if (Number.isFinite(budget) && budget > 0) {
    sx = Math.min(sx, budget);
    sy = Math.min(sy, budget);
  }
  let scaleX = sx;
  let scaleY = sy;
  let destWidth = Math.min(MAX_LABEL_DIMENSION, Math.ceil(origWidth * scaleX));
  let destHeight = Math.min(MAX_LABEL_DIMENSION, Math.ceil(origHeight * scaleY));
  if (destWidth * destHeight > MAX_IMAGE_PIXELS) {
    const shrink = Math.sqrt(MAX_IMAGE_PIXELS / (destWidth * destHeight));
    scaleX *= shrink;
    scaleY *= shrink;
    destWidth = Math.min(MAX_LABEL_DIMENSION, Math.max(1, Math.floor(origWidth * scaleX)));
    destHeight = Math.min(MAX_LABEL_DIMENSION, Math.max(1, Math.floor(origHeight * scaleY)));
  }
  if (!(destWidth > 0) || !(destHeight > 0) || destWidth * destHeight > MAX_IMAGE_PIXELS) {
    return failTone("Image tone raster exceeds the pixel budget", strict);
  }

  const signature = `${destWidth}x${destHeight}:${scaleX},${scaleY}:${tone.contrast},${tone.threshold},${tone.dither}:${legacyFilterSignature(image)}`;
  let entry = toneCache.get(image);
  if (!entry || entry.base !== base || entry.origWidth !== origWidth || entry.origHeight !== origHeight ||
      entry.destWidth !== destWidth || entry.destHeight !== destHeight || entry.scaleX !== scaleX ||
      entry.scaleY !== scaleY || entry.signature !== signature) {
    const canvas = createTonedCanvas(base, baseWidth, baseHeight, destWidth, destHeight, tone);
    if (!canvas) return failTone("Image tone canvas could not be created", strict);
    entry = { base, origWidth, origHeight, destWidth, destHeight, scaleX, scaleY, signature, canvas };
    toneCache.set(image, entry);
    markImageDirty(image);
  }
  markToneRenderChange(image, `normal:${signature}`);

  const previous = {
    element: internals._element,
    scalingX: internals._filterScalingX,
    scalingY: internals._filterScalingY,
  };
  internals._element = entry.canvas;
  internals._filterScalingX = entry.scaleX;
  internals._filterScalingY = entry.scaleY;
  // A locally binarized image is final 1-bit ink. Disable interpolation for
  // just this image's draw so fractional positions, scaling, cropping and
  // rotation cannot turn its solid dots back into gray pixels.
  const binary = isBinaryImageTone(tone);
  const previousSmoothing = image.imageSmoothing;
  if (binary) image.imageSmoothing = false;
  // Fabric caches top-level groups. A cached group is resampled a second time
  // when drawn to the page, so draw its children directly while a binary local
  // image is prepared; other children keep their own normal rendering.
  const caching: Array<[fabric.FabricObject, boolean]> = [];
  if (binary) {
    for (let group = image.group; group; group = group.group) {
      caching.push([group, group.objectCaching]);
      group.objectCaching = false;
    }
  }
  return () => {
    internals._element = previous.element;
    internals._filterScalingX = previous.scalingX;
    internals._filterScalingY = previous.scalingY;
    if (binary) image.imageSmoothing = previousSmoothing;
    for (let index = caching.length - 1; index >= 0; index--) {
      const [group, value] = caching[index];
      group.objectCaching = value;
    }
  };
};

const createMarkerCanvas = (
  base: ImageElement,
  width: number,
  height: number,
  color: 0 | 1,
): HTMLCanvasElement | undefined => {
  if (typeof document === "undefined") return undefined;
  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement("canvas");
  } catch {
    return undefined;
  }
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true } as CanvasRenderingContext2DSettings) ??
      canvas.getContext("2d");
    if (!ctx || typeof ctx.drawImage !== "function" || typeof ctx.fillRect !== "function") return undefined;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(base as CanvasImageSource, 0, 0, width, height, 0, 0, width, height);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color ? "#ffffff" : "#000000";
    ctx.fillRect(0, 0, width, height);
  } catch {
    return undefined;
  }
  return canvas;
};

const recolorMarkerCanvas = (canvas: HTMLCanvasElement, color: 0 | 1): boolean => {
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.fillRect !== "function") return false;
    if (typeof ctx.save === "function") ctx.save();
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color ? "#ffffff" : "#000000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (typeof ctx.restore === "function") ctx.restore();
    return true;
  } catch {
    return false;
  }
};

const prepareImageToneMarker = (
  image: fabric.FabricImage,
  color: 0 | 1,
  strict: boolean,
): (() => void) | undefined => {
  const internals = image as unknown as FabricImageInternals;
  const original = internals._originalElement ?? internals._element;
  const base = internals._filteredEl ?? original;
  if (!base) return failTone("Image tone marker source is unavailable", strict);
  const originalSize = elementSize(original);
  const baseSize = elementSize(base);
  const origWidth = originalSize.width;
  const origHeight = originalSize.height;
  const baseWidth = baseSize.width || origWidth;
  const baseHeight = baseSize.height || origHeight;
  if (!(origWidth >= 1) || !(origHeight >= 1) || !(baseWidth >= 1) || !(baseHeight >= 1)) {
    return failTone("Image tone marker source has invalid dimensions", strict);
  }
  let cached = markerCache.get(image);
  if (!cached || cached.base !== base || cached.width !== baseWidth || cached.height !== baseHeight) {
    const canvas = createMarkerCanvas(base, baseWidth, baseHeight, color);
    if (!canvas) return failTone("Image tone marker canvas could not be created", strict);
    cached = { base, width: baseWidth, height: baseHeight, canvas, color };
    markerCache.set(image, cached);
    markImageDirty(image);
  } else if (cached.color !== color) {
    if (!recolorMarkerCanvas(cached.canvas, color)) {
      return failTone("Image tone marker canvas could not be recolored", strict);
    }
    cached.color = color;
  }
  markToneRenderChange(image, `marker:${color}:${baseWidth}x${baseHeight}`);
  const previous = {
    element: internals._element,
    scalingX: internals._filterScalingX,
    scalingY: internals._filterScalingY,
  };
  internals._element = cached.canvas;
  internals._filterScalingX = baseWidth / origWidth;
  internals._filterScalingY = baseHeight / origHeight;
  return () => {
    internals._element = previous.element;
    internals._filterScalingX = previous.scalingX;
    internals._filterScalingY = previous.scalingY;
  };
};

/** Prepare every toned raster image in a render tree and return the cleanup
 *  that restores Fabric's original/filtered element invariants. */
export const prepareImageToneForObjects = (
  objects: readonly fabric.FabricObject[],
  outputScale: number,
  options?: { strict?: boolean },
): (() => void) => {
  const restores: Array<() => void> = [];
  const request = currentRenderRequest;
  const strict = Boolean(
    options?.strict || (request.kind !== "suppress" && request.strict),
  );
  const visit = (object: fabric.FabricObject | null | undefined) => {
    if (!object || !object.visible || object.opacity === 0) return;
    if (object instanceof fabric.FabricImage) {
      const tone = readImageToneSettings(object);
      if (!hasImageTone(tone)) {
        if (toneCache.has(object) || lastToneRenderMode.has(object)) {
          toneCache.delete(object);
          lastToneRenderMode.delete(object);
          markImageDirty(object);
        }
      } else if (request.kind === "suppress" || (request.only !== undefined && !request.only.has(object))) {
        markToneRenderChange(object, "suppress");
      } else if (request.kind === "marker") {
        const binary = isBinaryImageTone(tone);
        const sourceOver = (object.globalCompositeOperation ?? "source-over") === "source-over";
        if (request.binaryOnly && (!binary || !sourceOver)) {
          markToneRenderChange(object, "suppress");
        } else {
          const restore = prepareImageToneMarker(object, request.color, strict);
          if (restore) restores.push(restore);
        }
      } else {
        const restore = prepareImageToneForRender(object, tone, outputScale, strict);
        if (restore) restores.push(restore);
      }
    }
    if (object instanceof fabric.Group) object.getObjects().forEach(visit);
  };
  try {
    objects.forEach(visit);
  } catch (error) {
    for (let index = restores.length - 1; index >= 0; index--) restores[index]();
    throw error;
  }
  return () => {
    for (let index = restores.length - 1; index >= 0; index--) restores[index]();
  };
};
