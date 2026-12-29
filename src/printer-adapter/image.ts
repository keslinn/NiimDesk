import { CanvasImageSource, ImageEncoder, PageColorType } from "@mmote/niimbluelib";
import type { PageColor } from "./preferences";
import type { PrintColorMode, PrintDirection } from "./print";

export interface PageOrientation {
  readonly printDirection: PrintDirection;
  readonly reverseFeed?: boolean;
}

/** The SDK page option and encoder must always use the same channel layout. */
export const sdkPageColor = (mode: PrintColorMode): PageColor => {
  switch (mode) {
    case "double-color": return PageColorType.DoubleColor;
    case "grayscale": return PageColorType.Grayscale;
    case "single-color": return PageColorType.SingleColor;
  }
};

// The SDK already turns a left-feed page clockwise. For the opposite
// edge, read both *unpadded* axes backwards before its usual row packing.
// Keep the preview raster intact and avoid allocating another full canvas.
export function encodePrintPage(canvas: HTMLCanvasElement, color: PageColorType,
  { printDirection, reverseFeed }: PageOrientation) {
  if (!reverseFeed) return ImageEncoder.encodeCanvas(canvas, color, printDirection);
  const source = CanvasImageSource.fromCanvas(canvas);
  const { width, height } = source;
  const cols = printDirection === "top" ? width : height;
  const rows = printDirection === "top" ? height : width;
  return ImageEncoder.encode({
    width, height,
    getPixelColor: (x, y) => x >= cols ? 0xffffff :
      source.getPixelColor(cols - 1 - x, rows - 1 - y, printDirection),
  }, color, printDirection);
}

/**
 * Decide whether one RGBA raster pixel will place a dot on the delivered page.
 *
 * The paper-edge barcode checks must reason about the same pixels the SDK
 * actually encodes. A single-color page prints every pixel that is not exactly
 * white. A double-color page has separate black and red planes. A grayscale
 * page prints a dot only when the SDK's 4-bit level is non-zero, so a
 * near-white gray such as the default grayscale-contrast value for white
 * (247) is already blank.
 *
 * The index is the first byte (red) of the pixel in the RGBA array.
 */
export type RasterInk = (data: Uint8ClampedArray | Uint8Array, index: number) => boolean;

/** Single-color pages: any colour other than pure white becomes a black dot. */
export const singleColorInk: RasterInk = (data, index) =>
  data[index] !== 255 || data[index + 1] !== 255 || data[index + 2] !== 255;

/**
 * Double-color pages: the SDK encoder sends exact red (0xff0000) to the red
 * plane and every other non-white colour to the black plane.
 *
 * The paper-edge check asks whether a barcode bar is present. A barcode paints
 * its stripes black (the renderer uses the context's black fill, not a stored
 * bar colour), so bar evidence is a black-plane dot. Merging in the red plane
 * would turn a red background behind the bars into one continuous stripe and
 * reject a complete symbol; reading only the black plane still exposes a truly
 * truncated black terminal. A red layer is likewise not "shared ink" with a
 * black bar: the existing attribution pause stays limited to the same plane.
 */
const doubleColorInk: RasterInk = (data, index) => {
  const red = data[index];
  const green = data[index + 1];
  const blue = data[index + 2];
  return !(red === 255 && green === 255 && blue === 255)
    && !(red === 255 && green === 0 && blue === 0);
};

/**
 * Grayscale pages: the SDK's {@link ImageEncoder.colorToGrayLevel} maps
 * luminance to 0 (white, no dot) through 15 (black, full dot). Reuse that
 * exact mapping so the copy of the level rounding can never drift from the
 * bundled encoder.
 */
const grayscaleInk: RasterInk = (data, index) => {
  const color = (data[index] << 16) | (data[index + 1] << 8) | data[index + 2];
  return ImageEncoder.colorToGrayLevel(color) !== 0;
};

/**
 * Actual ink for the page color the print task will receive. A double-color
 * page has two planes, so the bar check reads the black one; the red plane is
 * not bar evidence for the black stripes a barcode renders.
 */
export const rasterInk = (pageColor: PageColor): RasterInk => {
  if (pageColor === PageColorType.Grayscale) return grayscaleInk;
  if (pageColor === PageColorType.DoubleColor) return doubleColorInk;
  return singleColorInk;
};

/**
 * Barcode bar evidence on the pre-invert analysis page.
 *
 * NiimBlue's whole-page invert makes every pure black pixel white and every
 * other pixel black. The delivered page therefore carries a barcode bar
 * exactly where the processed page was pure black, independent of the page
 * color or its device ink level. The paper-edge scan deliberately reads the
 * pre-invert page (the delivered page's dark background is a single
 * continuous mark), so this rule identifies those bars; use
 * {@link rasterInk} for the normal, non-inverted page.
 */
export const invertedPageInk: RasterInk = (data, index) =>
  data[index] === 0 && data[index + 1] === 0 && data[index + 2] === 0;
