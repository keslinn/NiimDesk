import type { FontProvider, MonochromeRaster } from "zplr/web";
import type { LabelProps } from "$/types";
import { MAX_TEMPLATE_FILE_BYTES, assertImageDimensions } from "./import_safety";

export type ZplFailure = "file" | "large" | "empty" | "command" | "render" | "paper";

export class ZplImportError extends Error {
  constructor(readonly code: ZplFailure, readonly command = "", cause?: unknown) {
    super(code, { cause });
  }
}

// Keep the renderer's packed one-bit raster and its requested character cell.
// Loading the declared face first avoids measuring an OS fallback on a cold page.
async function residentGlyph(character: string, width: number, height: number): Promise<MonochromeRaster> {
  const font = `${height}px "Noto Sans Variable"`;
  const faces = await document.fonts.load(font, character);
  if (!faces.length) throw new Error("No packaged font face for " + character);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.font = font;
  const metrics = ctx.measureText(character);
  const ascent = metrics.fontBoundingBoxAscent;
  const descent = metrics.fontBoundingBoxDescent;
  ctx.scale(width / metrics.width, height / (ascent + descent));
  ctx.fillText(character, 0, ascent);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const stride = Math.ceil(width / 8);
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] >= 128) data[y * stride + (x >> 3)] |= 128 >> (x & 7);
    }
  }
  return { width, height, stride, bitOrder: "msb-first", data };
}

const fontProvider: FontProvider = {
  resolveFont: async (_name, source) => source?.data,
  residentGlyph,
};

// Inspect the source raster before drawing it onto the employee's current paper.
// Bits beyond raster.width are stride padding, not printable dots.
function inkOutsidePaper(raster: MonochromeRaster, width: number, height: number): boolean {
  if (raster.width <= width && raster.height <= height) return false;
  for (let y = 0; y < raster.height; y++) {
    for (let x = y >= height ? 0 : width; x < raster.width; x++) {
      if (raster.data[y * raster.stride + (x >> 3)] & (128 >> (x & 7))) return true;
    }
  }
  return false;
}

export async function renderZplFirstPage(file: File, label: Pick<LabelProps, "size" | "dpmm">) {
  if (!/\.zpl$/i.test(file.name)) throw new ZplImportError("file");
  if (file.size > MAX_TEMPLATE_FILE_BYTES) throw new ZplImportError("large");
  const { renderZplBytes } = await import("zplr/web");
  const source = new Uint8Array(await file.arrayBuffer());
  const profiles = [6, 8, 12, 24] as const;
  const printDensity = profiles.reduce((best, value) =>
    Math.abs(value - label.dpmm) < Math.abs(best - label.dpmm) ? value : best);
  const width = Math.trunc(label.size.width);
  const height = Math.trunc(label.size.height);
  const job = await renderZplBytes(source, {
    fallbackSize: { width, height, unit: "dots" }, checkImplicitPaper: true,
    printDensity, documentDpmm: label.dpmm, firstPageOnly: true, strict: true, fontProvider,
  });
  const issue = job.diagnostics.find(diagnostic => diagnostic.severity !== "info");
  if (issue) throw new ZplImportError(issue.command ? "command" : "render", issue.command, issue);
  const first = job.labels[0];
  if (!first) throw new ZplImportError("empty");
  assertImageDimensions(first.width, first.height);
  if (first.clippedInk || inkOutsidePaper(first.raster, width, height)) throw new ZplImportError("paper");
  if (first.width === width && first.height === height) return first.canvas;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  context.drawImage(first.canvas, 0, 0);
  return canvas;
}
