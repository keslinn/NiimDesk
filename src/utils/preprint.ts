import { z } from "zod";
import type { LabelProps } from "$/types";
import { base64ToBytes } from "./binary_utils";
import {
  MAX_IMAGE_DIMENSION, MAX_IMAGE_FILE_BYTES, MAX_IMAGE_PIXELS, labelRasterProblem,
} from "./import_safety";
import { DEFAULT_DPMM } from "./label_resolution";

/** The original orientation is always the PNG's. Turning a label never
 *  resamples the asset or rewrites its source dimensions. */
export const PNG_PREFIX = "data:image/png;base64,";
const MAX_URL_CHARS = PNG_PREFIX.length + Math.ceil(MAX_IMAGE_FILE_BYTES / 3) * 4;
export const PreprintPngSchema = z.string().max(MAX_URL_CHARS).startsWith(PNG_PREFIX + "iVBORw0KGgo");
// v1 rectangle, v2 right-tail body PNG. v3 distinguishes the PNG extent
// from the stock's native orientation. Turns never mutate either value.
export const PaperVersionSchema = z.literal([1, 2, 3]);
const CableSchema = z.strictObject({
  fold: z.literal("horizontal"),
  foldMm: z.number().positive(),
  printedFold: z.boolean(),
  tailSide: z.enum(["right", "bottom"]),
  tailMm: z.number().positive(),
  artwork: z.enum(["body", "unfolded"]).optional(),
});
export type CableStock = z.infer<typeof CableSchema>;
export type TailSide = CableStock["tailSide"];

/** Same axes for millimetres and dots. Round the body and tail separately
 * when working in dots. Turning the artwork turns the whole page once. */
export function unfoldedSize(width: number, height: number, side: TailSide, tail: number, turns = 0) {
  if (side === "right") width += tail;
  else height += tail;
  return turns % 2 ? { width: height, height: width } : { width, height };
}

export function validCableSize(w: number, h: number, side: TailSide, tail: number) {
  const x = w * DEFAULT_DPMM, y = h * DEFAULT_DPMM, length = tail * DEFAULT_DPMM;
  const exact = unfoldedSize(x, y, side, length);
  const dots = unfoldedSize(Math.round(x), Math.round(y), side, Math.round(length));
  return Math.round(y) >= 2 && Math.round(length) > 0 &&
    !labelRasterProblem(exact.width, exact.height) && !labelRasterProblem(dots.width, dots.height);
}

/** The original PNG stays intact. Both supported tail directions leave the
 * body at (0,0), even when the user subsequently turns the design. */
export function bodyPixels(px: number, py: number, w: number, h: number, cable?: CableStock) {
  if (cable?.artwork !== "unfolded") return { width: px, height: py };
  const page = unfoldedSize(w, h, cable.tailSide, cable.tailMm);
  return { width: Math.round(px * (w / page.width)), height: Math.round(py * (h / page.height)) };
}

function validAsset(p: {
  version: number; pixelWidth: number; pixelHeight: number; widthMm: number; heightMm: number; cable?: CableStock;
}) {
  const { pixelWidth: px, pixelHeight: py, widthMm: w, heightMm: h, cable } = p;
  if (!cable) return p.version === 1 && matchesAspect(px, py, w, h);
  if (p.version === 1 || (p.version === 2 && (cable.tailSide !== "right" || cable.artwork !== undefined)) ||
      (p.version === 3 && !cable.artwork) || cable.foldMm !== h / 2 ||
      !validCableSize(w, h, cable.tailSide, cable.tailMm)) return false;
  if (cable.artwork !== "unfolded") return matchesAspect(px, py, w, h);
  const size = unfoldedSize(w, h, cable.tailSide, cable.tailMm);
  const body = bodyPixels(px, py, w, h, cable);
  return matchesAspect(px, py, size.width, size.height) &&
    body.width >= 1 && body.height >= 2 && (body.width < px || body.height < py);
}

export const PreprintSchema = z.strictObject({
  version: PaperVersionSchema,
  cable: CableSchema.optional(),
  name: z.string().trim().min(1).max(120),
  material: z.string().trim().min(1).max(60).optional(),
  source: z.string().trim().min(1).max(255),
  pixelWidth: z.number().int().positive().max(MAX_IMAGE_DIMENSION),
  pixelHeight: z.number().int().positive().max(MAX_IMAGE_DIMENSION),
  checksum: z.string().regex(/^[a-f0-9]{8}$/),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  shape: z.enum(["rect", "rounded_rect"]),
  cornerRadiusMm: z.number().nonnegative(),
  edge: z.enum(["original", "manual"]),
}).refine(p => validAsset(p) && p.pixelWidth * p.pixelHeight <= MAX_IMAGE_PIXELS &&
  !labelRasterProblem(p.widthMm * DEFAULT_DPMM, p.heightMm * DEFAULT_DPMM) &&
  !labelRasterProblem(Math.round(p.widthMm * DEFAULT_DPMM), Math.round(p.heightMm * DEFAULT_DPMM)) &&
  (p.shape === "rect") === (p.cornerRadiusMm === 0) &&
  p.cornerRadiusMm < Math.min(p.widthMm, p.heightMm) / 2,
"Invalid preprinted paper dimensions or corners");

export type Preprint = z.infer<typeof PreprintSchema>;
export function stockDimensions(paper: Preprint, turns = 0, expand = false): string {
  const { widthMm: w, heightMm: h, cable } = paper;
  const size = expand && cable
    ? unfoldedSize(w, h, cable.tailSide, cable.tailMm, turns)
    : turns % 2 ? { width: h, height: w } : { width: w, height: h };
  return Number(size.width.toFixed(6)) + " × " + Number(size.height.toFixed(6)) + " mm";
}

export type PaperArt = { image: HTMLImageElement; png: string; checksum: string };
export const PaperFileSchema = z.strictObject({
  format: z.literal("niimdesk-paper"), version: PaperVersionSchema,
  paper: PreprintSchema, png: PreprintPngSchema,
}).refine(file => file.version === file.paper.version, "Mismatched stock version");

/** Allow for the source raster being rounded to whole pixels. */
export function matchesAspect(w: number, h: number, mmW: number, mmH: number): boolean {
  const ratio = w * mmH / (h * mmW);
  return Math.abs(ratio - 1) <= Math.max(0.01, Math.min(0.03, 1 / Math.min(w, h)));
}

export function paperTitle(p: Preprint) {
  return p.material && !p.name.includes(p.material) ? p.name + " · " + p.material : p.name;
}

export function preprintSize(p: Preprint, turns = 0, dpmm = DEFAULT_DPMM) {
  const width = Math.round(p.widthMm * dpmm);
  const height = Math.round(p.heightMm * dpmm);
  return turns % 2 ? { width: height, height: width } : { width, height };
}

/** Rotate the stock specification without changing the source PNG or the design grid. */
export function cableLayout(side: TailSide, turns = 0) {
  return {
    tailPos: (["right", "bottom", "left", "top"] as const)[(turns + (side === "bottom" ? 1 : 0)) % 4],
    split: turns % 2 ? "vertical" as const : "horizontal" as const,
    splitParts: 2,
  };
}

/** Only a disposable output page includes the tail in its size. */
export function expandedCablePage(label: LabelProps, dpmm: number): LabelProps {
  const stock = label.preprint;
  if (!stock?.cable) return label;
  const body = preprintSize(stock, 0, dpmm);
  const { tailPos } = cableLayout(stock.cable.tailSide, label.paperTurns);
  const tailLength = Math.round(stock.cable.tailMm * dpmm);
  // A very low custom resolution must fail the common raster check
  // rather than emit only the tail or silently discard it.
  const size = body.width && body.height && tailLength
    ? unfoldedSize(body.width, body.height, stock.cable.tailSide, tailLength, label.paperTurns)
    : { width: 0, height: 0 };
  return { ...label, dpmm, tailPos, tailLength, size };
}

export function matchesPaper(label: LabelProps): boolean {
  const p = label.preprint;
  if (!p) return true;
  const size = preprintSize(p, label.paperTurns);
  if (label.dpmm !== DEFAULT_DPMM || label.shape !== p.shape ||
      label.size.width !== size.width || label.size.height !== size.height || label.tailLength) return false;
  if (p.cable) {
    const layout = cableLayout(p.cable.tailSide, label.paperTurns);
    return label.split === layout.split && (label.splitParts ?? 2) === 2 &&
      (label.tailPos ?? "right") === layout.tailPos && (!label.mirrorCopyReversed || label.mirror === "copy");
  }
  return (label.split ?? "none") === "none" &&
    (label.mirror ?? "none") === "none" && !label.mirrorCopyReversed;
}

/** Ordinary labels keep their historical ten design dots. */
export function paperRadius(label: LabelProps): number {
  if (label.shape !== "rounded_rect") return 0;
  return label.preprint ? label.preprint.cornerRadiusMm * label.dpmm : 10;
}

/** The editor, its shadow and the preview use the same blank stock outline.
 * A fold on preprinted cable stock does not split the body into two shapes. */
export function tracePreprintBody(
  ctx: { rect(x: number, y: number, w: number, h: number): void;
    roundRect(x: number, y: number, w: number, h: number, radius: number): void },
  label: LabelProps, width: number, height: number, x = 0, y = 0,
) {
  if (label.shape === "rounded_rect") ctx.roundRect(x, y, width, height, paperRadius(label));
  else ctx.rect(x, y, width, height);
}

export function plainPaper(label: LabelProps): LabelProps {
  if (!label.preprint) return label;
  const { preprint, ...plain } = label;
  if (preprint.cable) {
    // The last-size preference must never leak a fold or hidden repetition to a new blank document.
    const { split, splitParts, tailPos, tailLength, mirror, mirrorCopyReversed, ...body } = plain;
    return body;
  }
  return plain;
}

// PNG's own CRC-32. Also record a whole-file checksum so that a different
// intact PNG with identical dimensions cannot silently replace this one.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc >>> 0;
});
function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

export class PaperFileError extends Error {
  constructor(readonly reason: "invalid" | "version" | "limits" | "animated" | "legacy" = "invalid") {
    super("Invalid preprinted paper (" + reason + ")");
  }
}

/** Check bounds before asking the browser to allocate a pixel buffer. */
export function inspectPng(bytes: Uint8Array) {
  if (bytes.length > MAX_IMAGE_FILE_BYTES) throw new PaperFileError("limits");
  if (bytes.length < 45 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) {
    throw new PaperFileError();
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pixelWidth = view.getUint32(16), pixelHeight = view.getUint32(20);
  if (!pixelWidth || !pixelHeight || Math.max(pixelWidth, pixelHeight) > MAX_IMAGE_DIMENSION ||
      pixelWidth * pixelHeight > MAX_IMAGE_PIXELS) throw new PaperFileError("limits");
  let data = false;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const end = at + 8 + length;
    if (end + 4 > bytes.length || crc32(bytes, at + 4, end) !== view.getUint32(end)) throw new PaperFileError();
    const type = view.getUint32(at + 4);
    if (at === 8 ? type !== 0x49484452 || length !== 13 : type === 0x49484452) throw new PaperFileError();
    if (type === 0x6163544c || type === 0x6663544c || type === 0x66644154) throw new PaperFileError("animated");
    if (type === 0x49444154 && length) data = true;
    if (type === 0x49454e44) {
      if (length || !data || end + 4 !== bytes.length) throw new PaperFileError();
      return { pixelWidth, pixelHeight, checksum: crc32(bytes, 0, bytes.length).toString(16).padStart(8, "0") };
    }
    at = end + 4;
  }
  throw new PaperFileError();
}

export function verifyPng(p: Preprint, png: string) {
  if (!PreprintPngSchema.safeParse(png).success) throw new PaperFileError();
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(png.slice(PNG_PREFIX.length));
  } catch {
    throw new PaperFileError();
  }
  const info = inspectPng(bytes);
  if (info.checksum !== p.checksum || info.pixelWidth !== p.pixelWidth || info.pixelHeight !== p.pixelHeight) {
    throw new PaperFileError();
  }
}

export async function decodePaperArt(p: Pick<Preprint, "pixelWidth" | "pixelHeight" | "checksum">, png: string): Promise<PaperArt> {
  // Only previously inspected inline PNGs are accepted. Never load a URL.
  if (!PreprintPngSchema.safeParse(png).success) throw new PaperFileError();
  const image = new Image();
  image.src = png;
  try {
    await image.decode();
  } catch {
    throw new PaperFileError();
  }
  if (image.naturalWidth !== p.pixelWidth || image.naturalHeight !== p.pixelHeight) throw new PaperFileError();
  return { image, png, checksum: p.checksum };
}

/** Display only: editor, thumbnails and the separate print-dialog reference layer. */
export function paintPreprint(
  ctx: CanvasRenderingContext2D, p: Preprint, image: HTMLImageElement, width: number, height: number,
  turns = 0, dpmm = DEFAULT_DPMM,
) {
  const w = turns % 2 ? height : width, h = turns % 2 ? width : height;
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(turns * Math.PI / 2);
  if (p.edge === "manual") {
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w / 2, h / 2, p.cornerRadiusMm * dpmm));
    ctx.clip();
    ctx.fillStyle = "white";
    ctx.fillRect(-w / 2, -h / 2, w, h);
  }
  ctx.imageSmoothingEnabled = true;
  if (p.cable?.artwork === "unfolded") {
    const body = bodyPixels(p.pixelWidth, p.pixelHeight, p.widthMm, p.heightMm, p.cable);
    ctx.drawImage(image, 0, 0, body.width, body.height, -w / 2, -h / 2, w, h);
  } else {
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
  }
  ctx.restore();
}
