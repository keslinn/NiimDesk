import * as fabric from "fabric";
import type { RasterPixels } from "$/utils/print_offset";
import { barcodeHeightIssue, encodeBarcode, type BarcodeCoding, type BarcodeIssue } from "$/utils/barcode";
import { CanvasUtils } from "$/utils/canvas_utils";
import { OBJECT_DEFAULTS_TEXT } from "$/defaults";
import { singleColorInk, type RasterInk } from "$/utils/raster_ink";
import type { PrintDirection } from "$/utils/label_geometry";

const EAN13_LONG_BAR_INDEXES: Set<number> = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
export type { BarcodeCoding } from "$/utils/barcode";
export type BarcodeTextPosition = "top" | "bottom";
/** Page axes whose bar-edge half-point rounding follows the pre-turn page. */
type BarSnapReversed = "" | "x" | "y" | "xy";
export type SerializedBarSnapReversed = Exclude<BarSnapReversed, "">;

const normalizeBarSnapReversed = (value: unknown): BarSnapReversed =>
  value === "x" || value === "y" || value === "xy" ? value : "";

export const barcodeDefaultValues: Partial<fabric.TClassProperties<Barcode>> = {
  text: "",
  encoding: "EAN13",
  printText: true,
  textPosition: "bottom",
  scaleFactor: 1,
  fontSize: 12,
  fontFamily: OBJECT_DEFAULTS_TEXT.fontFamily,
};

interface UniqueBarcodeProps {
  text: string;
  encoding: BarcodeCoding;
  printText: boolean;
  textPosition: BarcodeTextPosition;
  scaleFactor: number;
  fontSize: number;
  fontFamily: string;
}
export interface BarcodeProps extends fabric.FabricObjectProps, UniqueBarcodeProps {}
export interface SerializedBarcodeProps extends fabric.SerializedObjectProps, UniqueBarcodeProps {
  labelDeskBarSnapReversed?: SerializedBarSnapReversed;
}
const BARCODE_PROPS = ["text", "encoding", "printText", "textPosition", "scaleFactor", "fontSize", "fontFamily"] as const;

// Thresholding can change black and white widths in opposite directions.
// Within each colour, the measured run widths must still distinguish every
// module count in this symbol.
function distinguishesRuns(edges: number[], pixels: number[]): boolean {
  for (const first of [1, 2]) {
    const widths = new Map<number, { min: number; max: number }>();
    for (let i = first; i < edges.length; i += 2) {
      const units = edges[i] - edges[i - 1];
      const width = pixels[i] - pixels[i - 1];
      const range = widths.get(units);
      if (range) {
        range.min = Math.min(range.min, width);
        range.max = Math.max(range.max, width);
      } else {
        widths.set(units, { min: width, max: width });
      }
    }
    let previous = 0;
    for (const [, range] of [...widths].sort(([a], [b]) => a - b)) {
      if (range.min <= previous) return false;
      previous = range.max;
    }
  }
  return true;
}

export class Barcode<
    Props extends fabric.TOptions<BarcodeProps> = Partial<BarcodeProps>,
    SProps extends SerializedBarcodeProps = SerializedBarcodeProps,
    EventSpec extends fabric.ObjectEvents = fabric.ObjectEvents,
  >
  extends fabric.FabricObject<Props, SProps, EventSpec>
  implements BarcodeProps
{
  static override type = "Barcode";

  /**
   * Barcode text
   * @type string
   * @default ""
   */
  declare text: string;
  /**
   * Barcode encoding
   * @type BarcodeCoding
   * @default "EAN13"
   */
  declare encoding: BarcodeCoding;
  /**
   * Print text
   * @type boolean
   * @default true
   */
  declare printText: boolean;
  /**
   * Print text position
   * @type BarcodeTextPosition
   * @default "bottom"
   */
  declare textPosition: BarcodeTextPosition;
  /**
   * Scale factor
   * @type number
   * @default 1
   */
  declare scaleFactor: number;
  /**
   * Font size
   * @type number
   * @default 12
   */
  declare fontSize: number;
  /**
   * Font family
   * @type string
   * @default "Noto Sans Variable"
   */
  declare fontFamily: string;

  private example?: { value: string; templateWidth: number };
  private barcodeEncoded: string = "";
  private displayText: string = "";
  private sideMargin = 0;
  private barSnapReversed: BarSnapReversed = "";

  encodingError?: BarcodeIssue;

  constructor(options?: Props) {
    super();
    Object.assign(this, barcodeDefaultValues);
    const { text, ...other } = options ?? {};
    // Setting the encoding can already trigger encoding; use the supplied content.
    this.text = text ?? "";
    this.setOptions(other);
    this.set("text", this.text);
    this.setControlsVisibility({
      tl: false,
      tr: false,
      bl: false,
      br: false,
      ml: false,
      mr: false,
      mtr: false,
    });
    this.objectCaching = false;
  }

  override _set(key: string, value?: any): this {
    if (key === "labelDeskBarSnapReversed") {
      this.barSnapReversed = normalizeBarSnapReversed(value);
      return this;
    }
    if (key === "textPosition") value = value === "top" ? "top" : "bottom";
    super._set(key, value);

    if (key === "text" || key == "encoding") {
      if (this.example) {
        this.set("width", this.example.templateWidth);
        this.example = undefined;
      }
      this._createBandCode();
    }

    if (key !== "textPosition" && (this.encoding === "EAN13" || this.barcodeEncoded) &&
        (BARCODE_PROPS.includes(key as any) || key == "canvas")) {
      this.updateWidth(this.encoding === "EAN13" ? this._measureLetterWidth() : 0);
      this.setCoords();
    }

    return this;
  }

  /**
   * Keep the bar-edge half-point rounding direction of the page axes before
   * a synchronized page quarter turn. The page transform decides which axes
   * reverse, independent of the object's own matrix signs, so legacy rotated
   * or flipped barcodes without this record keep their existing snapping.
   */
  rotatePageSnap(from: PrintDirection): void {
    const reversedX = this.barSnapReversed.includes("x");
    const reversedY = this.barSnapReversed.includes("y");
    // top -> left turns counter-clockwise: new x = old y, new y = -old x.
    // left -> top turns clockwise: new x = -old y, new y = old x.
    const nextX = from === "top" ? reversedY : !reversedY;
    const nextY = from === "top" ? !reversedX : reversedX;
    this.barSnapReversed = `${nextX ? "x" : ""}${nextY ? "y" : ""}` as BarSnapReversed;
  }

  private updateWidth(sideMargin: number): void {
    this.sideMargin = sideMargin;
    // Reserve the EAN footprint even while editing an invalid value.
    const modules = this.encoding === "EAN13" ? 95 : this.barcodeEncoded.length;
    this.set("width", (this.scaleFactor ?? 1) * modules + 2 * sideMargin);
  }

  get widthWithoutFontMargins(): number {
    return this.width - 2 * this.sideMargin;
  }

  /** Whether an enabled caption sits above the bars and can be rendered. */
  hasTopCaption(): boolean {
    return this.printText && this.textPosition === "top" &&
      !this.encodingError && this.displayText !== "" &&
      !barcodeHeightIssue(this.height, this.fontSize, this.printText);
  }

  /**
   * Check the real top-caption glyphs against the surviving paper area.
   *
   * The caption is drawn with the same helper, font and object transform as
   * the page, into local off-screen tiles rather than by guessing from object
   * or font boxes. Only glyph-covered pixels outside the paper that become
   * ink after the page's own post-process and differ from the same paper
   * processed without the caption count. That keeps a complete caption whose
   * empty font box extends past the printable paper while rejecting glyphs
   * that the paper edge or an inner print offset cuts off.
   */
  hasTopCaptionInkOutside(
    bounds: { left: number; top: number; right: number; bottom: number },
    process: (image: ImageData, originX: number, originY: number) => ImageData,
    isInk: RasterInk = singleColorInk,
  ): boolean {
    if (!this.hasTopCaption() || typeof document === "undefined") return false;
    if (!this.visible || this.opacity === 0) return false;
    for (let parent = this.group; parent; parent = parent.group) {
      if (!parent.visible || parent.opacity === 0) return false;
    }
    const [a, b, c, d, x, y] = this.calcTransformMatrix();
    const determinant = a * d - b * c;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return false;
    const opacity = this.getObjectOpacity();
    if (!(opacity > 0)) return false;

    // Conservative local region around the caption; the rendered alpha decides.
    const pad = Math.max(1, this.fontSize) * 1.5;
    const shiftX = 0.5 - this.width / 2;
    const shiftY = 0.5 - this.height / 2;
    const corners = [
      [-pad, -pad],
      [this.width + pad, -pad],
      [-pad, this.fontSize * 1.2 + pad],
      [this.width + pad, this.fontSize * 1.2 + pad],
    ].map(([lx, ly]) => {
      const px = lx + shiftX;
      const py = ly + shiftY;
      return [a * px + c * py + x, b * px + d * py + y];
    });
    const cropLeft = Math.floor(Math.min(...corners.map(point => point[0]))) - 1;
    const cropTop = Math.floor(Math.min(...corners.map(point => point[1]))) - 1;
    const cropRight = Math.ceil(Math.max(...corners.map(point => point[0]))) + 1;
    const cropBottom = Math.ceil(Math.max(...corners.map(point => point[1]))) + 1;
    if (cropRight <= cropLeft || cropBottom <= cropTop) return false;

    const checkTile = (tileLeft: number, tileTop: number, tileWidth: number, tileHeight: number) => {
      if (tileLeft >= bounds.left && tileLeft + tileWidth <= bounds.right &&
          tileTop >= bounds.top && tileTop + tileHeight <= bounds.bottom) return false;
      const canvas = document.createElement("canvas");
      canvas.width = tileWidth;
      canvas.height = tileHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.save();
      ctx.setTransform(a, b, c, d, x - tileLeft, y - tileTop);
      ctx.globalAlpha = opacity;
      ctx.fillStyle = "#000000";
      ctx.translate(-this.width / 2, -this.height / 2);
      ctx.translate(0.5, 0.5);
      ctx.font = this._getFont();
      this._renderCaption(ctx);
      ctx.restore();

      const source = ctx.getImageData(0, 0, tileWidth, tileHeight);
      const sourceWidth = source.width || tileWidth;
      const sourceHeight = source.height || tileHeight;
      const pixels = source.data;
      let hasAlpha = false;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i]) {
          hasAlpha = true;
          break;
        }
      }
      if (!hasAlpha) return false;
      // Composite the caption's straight black colour over the white paper so
      // the normal page post-process and ink rule decide every edge pixel.
      const composited = new Uint8ClampedArray(sourceWidth * sourceHeight * 4);
      for (let i = 0; i < composited.length; i += 4) {
        const alpha = pixels[i + 3] / 255;
        composited[i] = pixels[i] * alpha + 255 * (1 - alpha);
        composited[i + 1] = pixels[i + 1] * alpha + 255 * (1 - alpha);
        composited[i + 2] = pixels[i + 2] * alpha + 255 * (1 - alpha);
        composited[i + 3] = 255;
      }
      const analysed = process(new ImageData(composited, sourceWidth, sourceHeight), tileLeft, tileTop);
      const data = analysed.data;
      const outsidePaper = (px: number, py: number) => {
        const pageX = tileLeft + px;
        const pageY = tileTop + py;
        return !(pageX >= bounds.left && pageX < bounds.right &&
          pageY >= bounds.top && pageY < bounds.bottom);
      };
      // Only pixels the glyph actually covered can prove caption ink outside
      // the paper. An uncovered margin is paper even when a post-process such
      // as grayscale turns its white into another delivered value, and error
      // diffusion may alter neighbours the glyph never painted.
      let hasCoveredOutsideInk = false;
      for (let py = 0; py < sourceHeight && !hasCoveredOutsideInk; py++) {
        for (let px = 0; px < sourceWidth; px++) {
          if (!outsidePaper(px, py)) continue;
          const index = (py * sourceWidth + px) * 4;
          if (pixels[index + 3] && isInk(data, index)) {
            hasCoveredOutsideInk = true;
            break;
          }
        }
      }
      if (!hasCoveredOutsideInk) return false;
      // Compare with the same paper post-processed without the caption. If
      // the glyph's processed colour matches the paper's (for example a
      // grayscale level mapping both white paper and the glyph to one value),
      // the glyph adds no ink mark; transparency already excluded the margin.
      const paper = new Uint8ClampedArray(sourceWidth * sourceHeight * 4);
      paper.fill(255);
      const paperData = process(
        new ImageData(paper, sourceWidth, sourceHeight), tileLeft, tileTop,
      ).data;
      for (let py = 0; py < sourceHeight; py++) {
        for (let px = 0; px < sourceWidth; px++) {
          if (!outsidePaper(px, py)) continue;
          const index = (py * sourceWidth + px) * 4;
          if (!pixels[index + 3] || !isInk(data, index)) continue;
          if (data[index] !== paperData[index] || data[index + 1] !== paperData[index + 1] ||
              data[index + 2] !== paperData[index + 2]) return true;
        }
      }
      return false;
    };

    const cropWidth = cropRight - cropLeft;
    const cropHeight = cropBottom - cropTop;
    const maxPixels = 2_000_000;
    if (cropWidth * cropHeight <= maxPixels && cropWidth <= 4096 && cropHeight <= 4096) {
      return checkTile(cropLeft, cropTop, cropWidth, cropHeight);
    }
    const tile = 512;
    for (let top = cropTop; top < cropBottom; top += tile) {
      const height = Math.min(tile, cropBottom - top);
      for (let left = cropLeft; left < cropRight; left += tile) {
        const width = Math.min(tile, cropRight - left);
        if (checkTile(left, top, width, height)) return true;
      }
    }
    return false;
  }

  refreshFontMetrics(ctx: CanvasRenderingContext2D): void {
    if (this.encoding !== "EAN13") return;
    const margin = this._measureLetterWidth(ctx);
    if (margin !== this.sideMargin) this.updateWidth(margin);
  }

  // The editor needs the actual first-row footprint for hit testing and
  // placement. Keep the template text and its serialized geometry independent.
  setEditorExample(value: string | undefined): boolean {
    if (this.example?.value === value) return false;
    const templateWidth = this.example?.templateWidth ?? this.width;
    this.example = value === undefined ? undefined : { value, templateWidth };
    this._createBandCode(value);
    if (this.encoding === "EAN13" || this.barcodeEncoded) {
      this.updateWidth(this.encoding === "EAN13" ? this._measureLetterWidth() : 0);
    } else this.set("width", templateWidth);
    // Equal-width rows change the bars without triggering a group layout.
    this.set("dirty", true);
    this.setCoords();
    return true;
  }

  _createBandCode(value = this.text) {
    const result = encodeBarcode(value, this.encoding);
    this.encodingError = result.issue;
    this.displayText = "text" in result ? result.text : "";
    this.barcodeEncoded = "bandcode" in result ? result.bandcode : "";
  }

  _getFont(): string {
    return `bold ${this.fontSize}px ${this.fontFamily}`;
  }

  _measureLetterWidth(ctx = this.canvas?.getContext()): number {
    let w = 0;

    if (ctx !== undefined) {
      ctx.save();
      ctx.font = this._getFont();
      w = ctx.measureText("0").width;
      ctx.restore();
    }
    return Math.ceil(w);
  }

  private get shortBarHeight(): number {
    if (this.printText) return this.height - this.fontSize * 1.2;
    return this.encoding === "EAN13" ? Math.max(1, this.height - 8) : this.height;
  }

  /** Top caption band in the render origin's top-left coordinates. */
  private get topCaptionOffset(): number {
    return this.printText && this.textPosition === "top" ? this.fontSize * 1.2 : 0;
  }

  /** Centred local y of the common bar band, matching the rendered stripes. */
  private get barTop(): number {
    return 0.5 - this.height / 2 + this.topCaptionOffset;
  }

  private get barStart(): number {
    const start = this.sideMargin + 0.5 - this.width / 2;
    const [a, b, c, d, x, y] = this.calcTransformMatrix();
    // Snap the first module to the label pixel grid at quarter-turn orientations.
    const axis = b === 0 && c === 0
      ? { scale: a, origin: x, reversed: this.barSnapReversed.includes("x") }
      : a === 0 && d === 0
        ? { scale: b, origin: y, reversed: this.barSnapReversed.includes("y") }
        : undefined;
    if (!axis || !axis.scale) return start;
    const edge = axis.origin + axis.scale * start;
    // Legacy paths use Math.round (ties toward +infinity). A reversed page
    // axis keeps the pre-turn tie direction instead (-infinity here).
    const snapped = axis.reversed ? -Math.round(-edge) : Math.round(edge);
    return start + (snapped - edge) / axis.scale;
  }

  fitsPrintArea(left: number, top: number, right: number, bottom: number): boolean {
    return this.printScanRange(left, top, right, bottom) !== undefined;
  }

  /** Local scan heights that cross all modules inside the uncut part of the label. */
  printScanRange(left: number, top: number, right: number, bottom: number) {
    const [a, b, c, d, x, y] = this.calcTransformMatrix();
    // A trailing separator, e.g. after the Code 39 stop, has no ink.
    const origin = this.barStart;
    const start = origin + this.barcodeEncoded.indexOf("1") * this.scaleFactor;
    const end = origin + (this.barcodeEncoded.lastIndexOf("1") + 1) * this.scaleFactor;
    const barTop = this.barTop;
    const barBottom = barTop + this.shortBarHeight;
    // Each end must reach the paper. Their local height intervals may differ
    // when a row or column of the raster cuts obliquely across the bars.
    const endRange = (along: number, pixelMargin: number) => {
      let low = barTop;
      let high = barBottom;
      const intersect = (origin: number, slope: number, min: number, max: number) => {
        if (!slope) return origin >= min && origin <= max;
        const from = (min - origin) / slope;
        const to = (max - origin) / slope;
        low = Math.max(low, Math.min(from, to));
        high = Math.min(high, Math.max(from, to));
        return high > low;
      };
      if (high > low && intersect(x + a * along, c, left - pixelMargin, right + pixelMargin) &&
          intersect(y + b * along, d, top - pixelMargin, bottom + pixelMargin)) {
        return { low, high };
      }
    };
    const exactFirst = endRange(start, 0);
    const exactLast = endRange(end, 0);
    // An antialiased terminal edge can lie outside the geometric page while
    // its complete bar is present in the outermost raster cell. Use a cell of
    // margin only to select possible scans; the final pixels decide validity.
    const first = exactFirst ?? endRange(start, 1);
    const last = exactLast ?? endRange(end, 1);
    if (!first || !last) return;
    const low = Math.max(first.low, last.low);
    const high = Math.min(first.high, last.high);
    // A terminal outside the paper and a bar-height cut are distinct: a
    // horizontal antialiased fringe keeps the full local bar band, while a
    // vertically cut symbol has lost solid bar ink across its height.
    const heightClipped = low > barTop || high < barBottom;
    const clipped = !exactFirst || !exactLast || heightClipped;
    // The terminal edge can lie exactly on (or within one cell of) the paper
    // boundary while the geometric range is complete. Register those candidates
    // so the printer can look for terminal ink in the expanded reference before
    // deciding whether the finite pixel scan is needed. Check both ends of each
    // terminal line so a rotated edge is selected as soon as any part is close.
    const terminalNearEdge = (along: number) => {
      const xs = [x + a * along + c * barTop, x + a * along + c * barBottom];
      const ys = [y + b * along + d * barTop, y + b * along + d * barBottom];
      return Math.min(...xs) - left < 1 || right - Math.max(...xs) < 1 ||
        Math.min(...ys) - top < 1 || bottom - Math.max(...ys) < 1;
    };
    const nearEdge = !clipped && (terminalNearEdge(start) || terminalNearEdge(end));
    return { low, high, clipped, nearEdge, heightClipped };
  }

  /**
   * Look for terminal-bar ink in the expanded reference just outside the
   * deliverable area. A geometrically complete symbol with no such ink cannot
   * have lost a terminal column to the paper edge or an inner print offset.
   */
  hasTerminalInkOutside(left: number, top: number, right: number, bottom: number,
    uncutInk: (x: number, y: number) => boolean | "shared"): boolean {
    const [a, b, c, d, x, y] = this.calcTransformMatrix();
    const origin = this.barStart;
    const first = this.barcodeEncoded.indexOf("1");
    const last = this.barcodeEncoded.lastIndexOf("1");
    if (first < 0) return false;
    const barTop = this.barTop;
    const barBottom = barTop + this.shortBarHeight;
    const inked = (px: number, py: number) => {
      const ink = uncutInk(px, py);
      return ink === true || ink === "shared";
    };
    for (const along of [
      origin + first * this.scaleFactor,
      origin + (last + 1) * this.scaleFactor,
    ]) {
      const xs = [x + a * along + c * barTop, x + a * along + c * barBottom];
      const ys = [y + b * along + d * barTop, y + b * along + d * barBottom];
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const outsideColumns = (from: number, to: number) => {
        for (let px = Math.floor(from); px <= Math.ceil(to); px++) {
          for (let py = Math.floor(minY) - 1; py <= Math.ceil(maxY) + 1; py++) {
            if (inked(px, py)) return true;
          }
        }
        return false;
      };
      const outsideRows = (from: number, to: number) => {
        for (let py = Math.floor(from); py <= Math.ceil(to); py++) {
          for (let px = Math.floor(minX) - 1; px <= Math.ceil(maxX) + 1; px++) {
            if (inked(px, py)) return true;
          }
        }
        return false;
      };
      if (minX - left < 1 && outsideColumns(left - 2, left - 1)) return true;
      if (right - maxX < 1 && outsideColumns(right, right + 1)) return true;
      if (minY - top < 1 && outsideRows(top - 2, top - 1)) return true;
      if (bottom - maxY < 1 && outsideRows(bottom, bottom + 1)) return true;
    }
    return false;
  }

  /** Check the actual ink runs after processing and shifting a paper-edge
   * barcode. `isInk` must match the analysed page: the device dot rule on a
   * normal page, or the pre-invert pure-black bar rule when the whole page is
   * inverted. */
  hasPrintedScan(raster: RasterPixels, low: number, high: number, shiftX: number, shiftY: number,
    sourceSize: Pick<RasterPixels, "width" | "height">, uncutInk: (x: number, y: number) => boolean | "shared",
    onOverlap?: () => void, geometricallyComplete = false, isInk: RasterInk = singleColorInk,
    paperBounds?: { left: number; top: number; right: number; bottom: number }): boolean {
    const [a, b, c, d, x, y] = this.calcTransformMatrix();
    const horizontal = Math.abs(a) >= Math.abs(b);
    const determinant = a * d - b * c;
    if (!determinant) return false;
    const first = this.barcodeEncoded.indexOf("1");
    const last = this.barcodeEncoded.lastIndexOf("1");
    const startX = this.barStart + first * this.scaleFactor;
    const moduleEdges = [0];
    for (let i = first + 1; i <= last; i++) {
      if (this.barcodeEncoded[i] !== this.barcodeEncoded[i - 1]) moduleEdges.push(i - first);
    }
    const length = (last + 1 - first) * this.scaleFactor;
    moduleEdges.push(last + 1 - first);
    const originX = x + shiftX + a * startX;
    const originY = y + shiftY + b * startX;

    // u walks the major pixel axis in encoding order; v locates the row/column.
    // du and dv describe the scan's displacement per unit of local barcode x.
    const matches = (row: boolean, u: number, v: number, du: number, dv: number) => {
      const direction = Math.sign(du);
      const step = Math.abs(du);
      const start = direction * u;
      const end = start + length * step;
      const limit = row ? raster.width : raster.height;
      const shift = row ? shiftX : shiftY;
      const firstCell = paperBounds
        ? Math.max(0, row ? paperBounds.left : paperBounds.top)
        : Math.max(0, shift);
      const pastLastCell = paperBounds
        ? Math.min(limit, row ? paperBounds.right : paperBounds.bottom)
        : Math.min(limit, shift + (row ? sourceSize.width : sourceSize.height));
      const from = Math.min(u, u + length * du);
      const to = Math.max(u, u + length * du);
      if (!step || from < firstCell - 1 || to > pastLastCell + 1) return false;
      // A paper edge can shorten the adjacent terminal bar without removing
      // a transition. Interior runs can vary in width after binarization.
      const nearFirstCell = Math.floor(from) <= firstCell;
      const nearLastCell = Math.ceil(to) >= pastLastCell;
      const checkFirstBar = direction > 0 ? nearFirstCell : nearLastCell;
      const checkLastBar = direction > 0 ? nearLastCell : nearFirstCell;
      let edge = 0;
      let ink = false;
      const uncutAt = (pixel: number) => {
        const major = Math.floor(direction * (pixel + 0.5));
        const minor = Math.floor(v + dv * ((pixel + 0.5 - start) / step));
        return uncutInk((row ? major : minor) - shiftX, (row ? minor : major) - shiftY);
      };
      let sharedTerminal = false;
      const referenceAgrees = (pixel: number, expected: boolean, terminal = false) => {
        const ink = uncutAt(pixel);
        if (ink !== "shared") return ink === expected;
        // For run-width alignment a shared black cell is still printed black.
        // Only an unresolved continuation of a terminal bar prevents delivery.
        if (!terminal) return expected;
        sharedTerminal = true;
        return true;
      };
      // Resampling a cached group can move an otherwise valid edge by a pixel.
      // Confirm the transition against the unclipped reference and check that
      // the observed widths still encode distinct module counts in each colour.
      const measured: number[] | undefined = this.group ? [] : undefined;
      let needsWidthCheck = false;
      const margin = measured ? 1 : 0;
      // Include the far boundary so the terminal run has a measured end.
      for (let pixel = Math.floor(start) - margin; pixel <= Math.ceil(end) + margin; pixel++) {
        const major = Math.floor(direction * (pixel + 0.5));
        const minor = Math.floor(v + dv * ((pixel + 0.5 - start) / step));
        const px = row ? major : minor;
        const py = row ? minor : major;
        const black = px >= 0 && px < raster.width && py >= 0 && py < raster.height &&
          isInk(raster.data, (py * raster.width + px) * 4);
        if (black === ink) continue;
        if (edge >= moduleEdges.length) return false;
        const error = Math.abs(pixel - start - moduleEdges[edge] * this.scaleFactor * step);
        const firstBar = edge === 0 && checkFirstBar;
        const lastBar = edge === moduleEdges.length - 1 && checkLastBar;
        if (error >= 1) {
          if (!measured || error >= this.scaleFactor * step) return false;
          if (!referenceAgrees(pixel, black, lastBar) || !referenceAgrees(pixel - 1, !black, firstBar)) return false;
          needsWidthCheck = true;
        }
        measured?.push(pixel);
        if (firstBar && !referenceAgrees(pixel - 1, false, true)) return false;
        if (lastBar && !referenceAgrees(pixel, false, true)) return false;
        edge++;
        if (edge === moduleEdges.length) {
          if (needsWidthCheck && !distinguishesRuns(moduleEdges, measured!)) return false;
          if (sharedTerminal) onOverlap?.();
          return !sharedTerminal;
        }
        ink = black;
      }
      return false;
    };

    if (high > low) {
      const alongBars = (height: number) => {
        const sx = originX + c * height;
        const sy = originY + d * height;
        return horizontal ? matches(true, sx, sy, a, b) : matches(false, sy, sx, b, a);
      };
      if (alongBars((low + high) / 2)) return true;
      const span = (high - low) * Math.abs(determinant / (horizontal ? a : b));
      const steps = Math.max(1, Math.ceil(span * 2));
      for (let i = 0; i <= steps; i++) {
        if (alongBars(low + (high - low) * i / steps)) return true;
      }
    }

    // A trace sampled at fixed fractions of the bar height can step over a
    // narrow readable band: when the outer antialiased cell of a geometrically
    // complete symbol is clipped, the adjacent fringe row can still be complete.
    // This only applies to symbols whose terminal edges are already inside the
    // paper (F14 nearEdge); a clipped symbol has lost whole rows and must keep
    // the pre-existing rejection. The pixel path only changes where a sampled
    // cell crosses a row/column boundary, so keep the intercepts whose cells
    // outside the deliverable area are blank in the uncut reference. All other
    // intercepts leave terminal ink outside the paper and are not complete.
    const completeTraces = (row: boolean): boolean => {
      const majorLength = row ? raster.width : raster.height;
      const minorLength = row ? raster.height : raster.width;
      const majorShift = row ? shiftX : shiftY;
      const minorShift = row ? shiftY : shiftX;
      const paperMajorFrom = Math.max(0, paperBounds
        ? (row ? paperBounds.left : paperBounds.top)
        : majorShift);
      const paperMajorTo = Math.min(majorLength, paperBounds
        ? (row ? paperBounds.right : paperBounds.bottom)
        : majorShift + (row ? sourceSize.width : sourceSize.height));
      const paperMinorFrom = Math.max(0, paperBounds
        ? (row ? paperBounds.top : paperBounds.left)
        : minorShift);
      const paperMinorTo = Math.min(minorLength, paperBounds
        ? (row ? paperBounds.bottom : paperBounds.right)
        : minorShift + (row ? sourceSize.height : sourceSize.width));
      const cross = row ? d : c;
      const majorDu = row ? a : b;
      const minorDv = row ? b : a;
      if (!cross || !majorDu) return false;
      const baseU = row ? originX : originY;
      const baseV = row ? originY : originX;
      const uPerV = row ? c / d : d / c;
      const vAt = (height: number) => baseV + cross * height;
      const vMin = Math.min(vAt(low), vAt(high));
      const vMax = Math.max(vAt(low), vAt(high));
      if (!(vMax > vMin)) return false;
      const uAt = (v: number) => baseU + uPerV * (v - baseV);
      // matches() samples encoding-order major cell m at
      //   v + (dv/step) * (m + 0.5 - direction * uAt(v)).
      // That minor is affine in v. Using the direction-aware form keeps the
      // projection valid when the major step is negative, i.e. for a mirrored
      // axis, instead of silently flipping the sampled row.
      const direction = Math.sign(majorDu);
      const step = Math.abs(majorDu);
      const slope = 1 - (minorDv / step) * direction * uPerV;
      if (!(slope > 0)) return false;
      const qAt = (major: number, v: number) => slope * v +
        (minorDv / step) * (major + 0.5 - direction * (baseU - uPerV * baseV));
      // matches() walks encoding-order pixels m from direction*uAt(v). That
      // order is reversed for a mirrored major axis, so enumerate m in that
      // same order and map each m back to its raster major cell. Using uAt
      // directly would cover the wrong half of the paper when direction < 0.
      const startAt = (v: number) => direction * uAt(v);
      const from = Math.floor(Math.min(startAt(vMin), startAt(vMax))) - 2;
      const to = Math.ceil(Math.max(startAt(vMin), startAt(vMax)) + length * step) + 2;
      // The geometric bar band can end inside a partially covered raster cell.
      // A scan through that cell keeps every in-paper sample on the terminal
      // row while the cell just beyond the band end reads white in the
      // expanded reference (the F15 shift is such a case). Extend the
      // candidate intercepts only to the outer boundaries of the cells that
      // contain the band ends. This is the raster grid, not a tolerance: the
      // outside-paper white runs and the pixel checks below still decide.
      const vFrom = Math.floor(vMin);
      const vTo = Math.ceil(vMax);
      let feasible: [number, number][] = [[vFrom, vTo]];
      for (let pixel = from; pixel <= to && feasible.length; pixel++) {
        const major = Math.floor(direction * (pixel + 0.5));
        const firstCell = Math.floor(qAt(pixel, vFrom));
        const lastCell = Math.floor(qAt(pixel, vTo));
        if (major >= paperMajorFrom && major < paperMajorTo &&
            firstCell >= paperMinorFrom && lastCell < paperMinorTo) continue;
        const runs: [number, number][] = [];
        let runStart = -1;
        for (let cell = firstCell; cell <= lastCell; cell++) {
          const insidePaper = major >= paperMajorFrom && major < paperMajorTo &&
            cell >= paperMinorFrom && cell < paperMinorTo;
          // Outside the paper only a cell that is definitely white in the
          // uncut reference proves the trace does not rely on clipped ink.
          // A shared, unresolved cell can still be terminal ink, so it must
          // not whitelist the path.
          const ink = insidePaper ? false : uncutInk(
            (row ? major : cell) - shiftX,
            (row ? cell : major) - shiftY,
          ) !== false;
          if (ink) {
            if (runStart >= 0) {
              runs.push([runStart, cell - 1]);
              runStart = -1;
            }
          } else if (runStart < 0) {
            runStart = cell;
          }
        }
        if (runStart >= 0) runs.push([runStart, lastCell]);
        if (!runs.length) return false;
        const offset = qAt(pixel, 0);
        const next: [number, number][] = [];
        for (const [start, end] of feasible) {
          for (const [cellFrom, cellTo] of runs) {
            const cellLow = Math.max(start, (cellFrom - offset) / slope);
            const cellHigh = Math.min(end, (cellTo + 1 - offset) / slope);
            if (cellHigh > cellLow) next.push([cellLow, cellHigh]);
          }
        }
        // The surviving set is normally one interval; keep the search bounded
        // if a comb of tiny allowed cells ever appears.
        if (next.length > 64) return false;
        feasible = next;
      }
      // A fixed fraction of a surviving interval is not stable: widening the
      // interval moves every fraction, and the readable band can be narrower
      // than the step between them. The sampled cell floor(qAt(major, v))
      // changes only where qAt crosses an integer, so split v at exactly those
      // intercepts. Test one point inside each resulting cell pattern and skip
      // the rest of that pattern after a miss. The number of patterns is
      // bounded by the number of sampled raster cells in the interval.
      // Both projected ends must stay inside the valid minor-axis paper band;
      // otherwise a trace that starts outside the paper could claim the inked
      // cells merely because the reference cannot paint past the boundary.
      const inMinorBand = (v: number) => v >= paperMinorFrom && v < paperMinorTo;
      const firstPixel = from - 2;
      const lastPixel = to + 2;
      const nextChange = (v: number) => {
        let next = Infinity;
        for (let major = firstPixel; major <= lastPixel; major++) {
          const q = qAt(major, v);
          const below = Math.floor(q);
          let after = v + (below + 1 - q) / slope;
          // A sample that lands within rounding distance below an integer cell
          // boundary yields a zero-width interval at v. That boundary is behind
          // the current trace; the next distinct cell pattern starts at the
          // following boundary, so skipping only the empty interval keeps the
          // walk strictly forward.
          if (!(after > v)) after = v + (below + 2 - q) / slope;
          if (after < next) next = after;
        }
        return next;
      };
      for (const [start, end] of feasible) {
        if (!(end > start)) continue;
        const limit = (lastPixel - firstPixel + 1) *
          (Math.ceil(slope * (end - start)) + 1) + 8;
        let lo = start;
        for (let walked = 0; walked < limit && lo < end; walked++) {
          const hi = Math.min(end, nextChange(lo));
          if (!(hi > lo)) break;
          const v = (lo + hi) / 2;
          if (inMinorBand(v) && inMinorBand(v + minorDv * length) &&
              matches(row, uAt(v), v, majorDu, minorDv)) return true;
          lo = hi;
        }
      }
      return false;
    };

    // The last surviving raster row can contain the entire symbol even when
    // no trace parallel to the object's x axis does. Intersect the two ends
    // of the bar band with actual pixel strips and project module boundaries
    // onto the center of each strip before comparing its black/white runs.
    const acrossPixels = (row: boolean) => {
      const cross = row ? d : c;
      const rise = row ? b : a;
      if (!cross || !rise) return false;
      const origin = row ? originY : originX;
      const top = origin + cross * this.barTop;
      const bottom = top + cross * this.shortBarHeight;
      const drift = rise * length;
      const from = Math.max(0, Math.floor(Math.min(top, bottom) + Math.max(0, drift)));
      const to = Math.min(row ? raster.height : raster.width, Math.ceil(Math.max(top, bottom) + Math.min(0, drift)));
      const stride = (row ? determinant : -determinant) / cross;
      for (let pixel = from; pixel < to; pixel++) {
        const center = pixel + 0.5;
        const height = (center - origin) / cross;
        const start = row ? originX + c * height : originY + d * height;
        if (matches(row, start, center, stride, 0)) return true;
      }
      return false;
    };
    if (acrossPixels(horizontal) || acrossPixels(!horizontal)) return true;
    // Only the axis that actually crosses the bars can recover a parallel
    // trajectory; sampling the other axis would divide by a near-zero major
    // step and walk a disproportionate stretch for no benefit.
    return geometricallyComplete && completeTraces(horizontal);
  }

  override _render(ctx: CanvasRenderingContext2D) {
    if (this.encodingError || barcodeHeightIssue(this.height, this.fontSize, this.printText)) {
      CanvasUtils.renderError(ctx, this.width, this.height);
      super._render(ctx);
      return;
    }

    if (this.barcodeEncoded === "") {
      super._render(ctx);
      return;
    }

    ctx.save();
    ctx.translate(-this.width / 2, -this.height / 2); // make top-left origin
    ctx.translate(0.5, 0.5); // blurry rendering fix

    ctx.font = this._getFont();

    const barTop = this.topCaptionOffset;
    const longBarHeight = this.height - barTop;
    const shortBarHeight = this.shortBarHeight;
    const barcodeStartPos = this.sideMargin;
    ctx.save();
    ctx.translate(this.barStart - (barcodeStartPos + 0.5 - this.width / 2), 0);

    let blackStartPosition = -1;
    let blackCount = 0;
    let isLongBar = false;

    // render barcode
    for (let i = 0; i < this.barcodeEncoded.length; i++) {
      const isBlack = this.barcodeEncoded[i] === "1";
      const xPos = barcodeStartPos + i * this.scaleFactor;

      if (isBlack) {
        blackCount++;

        if (blackStartPosition == -1) {
          blackStartPosition = xPos;
        }

        if (this.encoding === "EAN13" && EAN13_LONG_BAR_INDEXES.has(i)) {
          isLongBar = true;
        }

        if (blackStartPosition != -1 && i === this.barcodeEncoded.length - 1) {
          // last index
          ctx.fillRect(
            blackStartPosition,
            barTop,
            this.scaleFactor * blackCount,
            isLongBar ? longBarHeight : shortBarHeight,
          );
        }
      } else {
        ctx.fillRect(blackStartPosition, barTop, this.scaleFactor * blackCount, isLongBar ? longBarHeight : shortBarHeight);
        blackStartPosition = -1;
        blackCount = 0;
        isLongBar = false;
      }
    }

    ctx.restore();

    // render text
    if (this.printText) this._renderCaption(ctx);

    ctx.restore();

    super._render(ctx);
  }

  /** Draw only the displayed caption in the current top-left coordinate system. */
  private _renderCaption(ctx: CanvasRenderingContext2D): void {
    const captionTop = this.textPosition === "top";
    const textY = captionTop ? 0 : this.height;
    ctx.textBaseline = captionTop ? "top" : "bottom";
    const letterWidth = this.sideMargin;
    if (this.encoding === "EAN13") {
      const parts = [this.displayText[0], this.displayText.slice(1, 7), this.displayText.slice(7, 13), ">"];
      const midPartWidth = 40;
      const longBars1End = 4;
      const longBars2End = 50;

      ctx.fillText(parts[0], 0, textY); // first digit

      CanvasUtils.equalSpacingFillText(
        ctx,
        parts[1],
        letterWidth + longBars1End * this.scaleFactor,
        textY,
        midPartWidth * this.scaleFactor,
      ); // part 1

      CanvasUtils.equalSpacingFillText(
        ctx,
        parts[2],
        letterWidth + longBars2End * this.scaleFactor,
        textY,
        midPartWidth * this.scaleFactor,
      ); // part 2

      ctx.fillText(parts[3], this.width - letterWidth, textY); // last digit
    } else {
      CanvasUtils.equalSpacingFillText(ctx, this.displayText, this.sideMargin, textY, this.width);
    }
  }

  override toObject(propertiesToInclude: any[] = []) {
    return {
      ...super.toObject([...BARCODE_PROPS, ...propertiesToInclude]),
      ...(this.example && this.encoding !== "EAN13"
        ? { width: fabric.util.toFixed(this.example.templateWidth, fabric.config.NUM_FRACTION_DIGITS) } : {}),
      ...(this.barSnapReversed ? { labelDeskBarSnapReversed: this.barSnapReversed } : {}),
      labelDeskBarcodeGeometry: "transform",
      left: this.left, top: this.top, height: this.height,
      scaleX: this.scaleX, scaleY: this.scaleY, angle: this.angle,
      skewX: this.skewX, skewY: this.skewY, strokeWidth: this.strokeWidth,
    };
  }
}

fabric.classRegistry.setClass(Barcode, "Barcode");

export default Barcode;
