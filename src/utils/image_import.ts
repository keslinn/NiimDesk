import * as fabric from "fabric";
import { FileUtils } from "$/utils/file_utils";
import {
  MAX_IMAGE_FILE_BYTES,
  assertFileSize,
  assertImageDimensions,
} from "$/utils/import_safety";

/**
 * Raster formats the editor already accepts for toolbar image insertion and
 * JSON/library round trips. SVG is handled separately and is not part of this
 * path.
 */
export const SUPPORTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"];

export type RasterImageErrorCode = "unsupported" | "too-large" | "decode" | "dimensions";

/** A file that the editor refused before it could reach the canvas. */
export class RasterImageImportError extends Error {
  constructor(
    readonly code: RasterImageErrorCode,
    readonly fileName: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RasterImageImportError";
  }
}

const isSupportedImageType = (type: string): boolean => SUPPORTED_IMAGE_TYPES.includes(type);

const errorDetail = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const wrap = (
  code: RasterImageErrorCode,
  file: File,
  message: string,
  error?: unknown,
): RasterImageImportError =>
  new RasterImageImportError(code, file.name, message, error === undefined ? undefined : { cause: error });

/**
 * Files from a local drop or paste. `files` is populated when the browser
 * exposes the payload there; otherwise items are read lazily, which is the
 * common shape for clipboard images.
 */
export const imageFilesFromDataTransfer = (data: DataTransfer | null | undefined): File[] => {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  if (files.length > 0) return files;
  const items = Array.from(data.items ?? []);
  return items
    .filter(item => item.kind === "file")
    .map(item => item.getAsFile())
    .filter((file): file is File => file !== null);
};

export const dataTransferHasFiles = (data: DataTransfer | null | undefined): boolean => {
  if (!data) return false;
  if ((data.files?.length ?? 0) > 0) return true;
  if (Array.from(data.items ?? []).some(item => item.kind === "file")) return true;
  return Array.from(data.types ?? []).some(type => type === "Files");
};

/**
 * Decode and validate one local raster file without touching the document.
 * Every rejection is a RasterImageImportError so callers can show an employee
 * message while keeping the original cause for the console log.
 */
export const loadRasterImage = async (file: File): Promise<fabric.FabricImage> => {
  if (!isSupportedImageType(file.type)) {
    throw wrap("unsupported", file, `Unsupported image type "${file.type || "(none)"}" for "${file.name}".`);
  }

  try {
    assertFileSize(file, MAX_IMAGE_FILE_BYTES, "Image");
  } catch (error) {
    throw wrap("too-large", file, errorDetail(error), error);
  }

  let dataUrl: string;
  try {
    dataUrl = await FileUtils.blobToDataUrl(file);
  } catch (error) {
    throw wrap("decode", file, `Could not read image file "${file.name}": ${errorDetail(error)}`, error);
  }

  let image: fabric.FabricImage;
  try {
    // A data URL keeps the image embedded, so the label stays usable offline.
    image = await fabric.FabricImage.fromURL(dataUrl);
  } catch (error) {
    throw wrap("decode", file, `Could not decode image file "${file.name}": ${errorDetail(error)}`, error);
  }

  if (!Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
    throw wrap("decode", file, `Image file "${file.name}" produced no drawable pixels.`);
  }

  try {
    assertImageDimensions(image.width, image.height);
  } catch (error) {
    throw wrap("dimensions", file, errorDetail(error), error);
  }

  return image;
};

/** Contain a newly inserted image inside the label while preserving its ratio. */
export const fitRasterImageToLabel = (
  image: fabric.FabricImage,
  labelWidth: number,
  labelHeight: number,
  fraction = 0.8,
): void => {
  const width = image.width || 1;
  const height = image.height || 1;
  const maxWidth = Math.max(1, labelWidth * fraction);
  const maxHeight = Math.max(1, labelHeight * fraction);
  const scale = Math.min(maxWidth / width, maxHeight / height, 1);
  image.set({ scaleX: scale, scaleY: scale });
};
