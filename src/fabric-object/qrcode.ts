import * as fabric from "fabric";
import { OBJECT_SIZE_DEFAULTS } from "$/defaults";
import { Range } from "$/types";
import { encodeQr, qrGeometry } from "$/utils/qrcode";
import { CanvasUtils } from "$/utils/canvas_utils";
import { hasInlineSequence, sequenceValue } from "$/utils/sequence";
import { serialToken } from "$/utils/column_binding_format";
import type { CustomCanvas } from "./custom_canvas";


export type ErrorCorrectionLevel = "L" | "M" | "Q" | "H";
export type Mode = "Numeric" | "Alphanumeric" | "Byte" /* Default */ | "Kanji";

export type QrVersion = Range<41>; // 0-40, 0 is automatic

export const qrCodeDefaultValues: Partial<fabric.TClassProperties<QRCode>> = {
  text: "Text",
  ecl: "M",
  stroke: "#000000",
  fill: "#ffffff",
  mode: "Byte",
  qrVersion: 0,
  ...OBJECT_SIZE_DEFAULTS,
};

interface UniqueQRCodeProps {
  text: string;
  ecl: ErrorCorrectionLevel;
  mode: Mode;
  qrVersion: QrVersion;
}
export interface QRCodeProps extends fabric.FabricObjectProps, UniqueQRCodeProps {}
export interface SerializedQRCodeProps extends fabric.SerializedObjectProps, UniqueQRCodeProps {}
const QRCODE_PROPS = ["text", "ecl", "size", "mode", "qrVersion"] as const;

export class QRCode<
    Props extends fabric.TOptions<QRCodeProps> = Partial<QRCodeProps>,
    SProps extends SerializedQRCodeProps = SerializedQRCodeProps,
    EventSpec extends fabric.ObjectEvents = fabric.ObjectEvents,
  >
  extends fabric.FabricObject<Props, SProps, EventSpec>
  implements QRCodeProps
{
  static override readonly type = "QRCode";

  /**
   * QRCode text
   */
  declare text: string;

  /**
   * Error Correction Level
   */
  declare ecl: ErrorCorrectionLevel;

  /**
   * Mode
   */
  declare mode: Mode;

  /**
   * Version
   */
  declare qrVersion: QrVersion;

  constructor(options?: Props) {
    super();
    Object.assign(this, qrCodeDefaultValues);
    this.setOptions(options);
    this.objectCaching = false;
    this.lockScalingFlip = true;
    this.setControlsVisibility({
      ml: false,
      mt: false,
      mr: false,
      mb: false,
      tl: false,
      tr: false,
      bl: false,
    });
  }

  static override cacheProperties = [...fabric.FabricObject.cacheProperties, "text", "mode", "ecl", "qrVersion"];
  private encoded?: ReturnType<typeof encodeQr>;

  // Output only. Regenerate modules at the physical size of the design's ink.
  printSide?: number;
  private modules?: HTMLCanvasElement;
  private sample?: { text: string; encoded: ReturnType<typeof encodeQr>; modules?: HTMLCanvasElement };

  // Alignment and output always read encodingResult. The editor and panel
  // can share an example without replacing the original text or its modules.
  editorSample(text: string) {
    if (this.sample?.text !== text) {
      this.sample = { text, encoded: encodeQr(text, this.mode, this.ecl, this.qrVersion) };
    }
    return this.sample;
  }

  override _set(key: string, value: unknown): this {
    if (["text", "mode", "ecl", "qrVersion"].includes(key) && this.get(key) !== value) {
      this.encoded = undefined;
      this.modules = undefined;
      this.sample = undefined;
    }
    return super._set(key, value);
  }

  get encodingResult() {
    return this.encoded ??= encodeQr(this.text, this.mode, this.ecl, this.qrVersion);
  }

  get geometry() {
    return qrGeometry(this.width, this.height, this.calcTransformMatrix());
  }

  get drawableSide() {
    return this.geometry.side;
  }

  override shouldCache() {
    if (this.clipPath) return this.ownCaching = false;
    return super.shouldCache();
  }

  override drawObject(ctx: CanvasRenderingContext2D, forClipping: boolean | undefined, context: DrawContext) {
    if (this.clipPath && !forClipping && !context.parentClipPaths) {
      drawMaskedInPlace(this, ctx, (layer, mask) => super.drawObject(layer, false, mask));
    } else super.drawObject(ctx, forClipping, context);
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    const editor = this.canvas as CustomCanvas | undefined;
    let sample: typeof this.sample;
    if (editor?.isPaintingEditor) {
      const value = editor.editorQrDates.get(this);
      if (value !== undefined) sample = this.editorSample(value);
      else if (this.mode === "Numeric" && this.text === serialToken &&
          this.labelDeskInlineSequence && hasInlineSequence(this)) {
        sample = this.editorSample(sequenceValue(this.labelDeskInlineSequence, 0));
      }
    }
    const qr = (sample?.encoded ?? this.encodingResult).symbol;
    const matrix = this.calcTransformMatrix();
    const { side, cos, sin, handedness, footprint } = this.geometry;
    const count = qr?.getModuleCount() ?? 0;
    const pitch = count ? (footprint === 1 ? Math.floor(side / count) : side / count) : 0;
    if (!qr || side < Math.ceil(count * footprint - 1e-10)) {
      CanvasUtils.renderError(ctx, this.width, this.height);
      super._render(ctx);
      return;
    }

    // Sample a single opaque module bitmap. Drawing adjacent cells through
    // fractional transforms independently blends their edges before thresholding.
    let bitmap = sample ? sample.modules : this.modules;
    if (!bitmap) {
      bitmap = fabric.util.createCanvasElement();
      bitmap.width = bitmap.height = count;
      qr.renderTo2dContext(bitmap.getContext("2d")!, 1);
      if (sample) sample.modules = bitmap;
      else this.modules = bitmap;
    }
    const size = this.printSide ?? count * pitch;
    const [a, b, c, d, x, y] = matrix;
    const det = a * d - b * c;
    ctx.save();
    // Remove the frame's linear transform in label space. The caller's
    // viewport, device transform and frame center still apply.
    ctx.transform(d / det, -b / det, -c / det, a / det, 0, 0);
    if (cos === 0 || sin === 0) {
      ctx.translate(Math.floor(x) - Math.floor(size / 2) + size / 2 - x,
        Math.floor(y) - Math.floor(size / 2) + size / 2 - y);
    }
    ctx.transform(cos, sin, -handedness * sin, handedness * cos, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, -size / 2, -size / 2, size, size);
    ctx.restore();
    super._render(ctx);
  }

  override toObject(propertiesToInclude: any[] = []) {
    return { ...super.toObject([...QRCODE_PROPS, ...propertiesToInclude]), labelDeskQrGeometry: "transform",
      width: this.width, height: this.height, scaleX: this.scaleX, scaleY: this.scaleY,
      left: this.left, top: this.top, angle: this.angle, skewX: this.skewX, skewY: this.skewY, strokeWidth: this.strokeWidth };
  }
}

type DrawContext = Parameters<fabric.FabricObject["drawObject"]>[2];

// Fabric composites masks on an isolated bitmap. Align that bitmap with the
// destination pixels so the masked artwork is copied back without resampling.
// The initial clip ancestor gives Fabric's relative, absolute and inverted
// masks the same coordinate system as the artwork.
function drawMaskedInPlace(owner: fabric.FabricObject, ctx: CanvasRenderingContext2D,
  draw: (layer: CanvasRenderingContext2D, context: DrawContext) => void) {
  const m = ctx.getTransform();
  // Keep Fabric's cache padding: shadows and children of persisted groups
  // may paint outside the nominal selection box.
  const bounds = owner._limitCacheSize(owner._getCacheCanvasDimensions());
  const w = (bounds.width + 2) / bounds.zoomX, h = (bounds.height + 2) / bounds.zoomY;
  const rx = (Math.abs(m.a) * w + Math.abs(m.c) * h) / 2;
  const ry = (Math.abs(m.b) * w + Math.abs(m.d) * h) / 2;
  const x = Math.max(0, Math.floor(m.e - rx) - 2), y = Math.max(0, Math.floor(m.f - ry) - 2);
  const width = Math.min(ctx.canvas.width, Math.ceil(m.e + rx) + 2) - x;
  const height = Math.min(ctx.canvas.height, Math.ceil(m.f + ry) + 2) - y;
  if (width <= 0 || height <= 0) return;
  const bitmap = fabric.util.createCanvasElement();
  bitmap.width = width;
  bitmap.height = height;
  const layer = bitmap.getContext("2d")!;
  const matrix: fabric.TMat2D = [m.a, m.b, m.c, m.d, m.e - x, m.f - y];
  layer.setTransform(...matrix);
  const plane = new fabric.FabricObject();
  fabric.util.applyTransformToObject(plane, matrix);
  draw(layer, { width, height, zoomX: 1, zoomY: 1, cacheTranslationX: 0, cacheTranslationY: 0, parentClipPaths: [plane] });
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(bitmap, x, y);
  ctx.restore();
}

// Optional group bitmaps would rasterize the QR twice, once in each
// rotated coordinate system, even when the final symbol is axis aligned.
function containsQr(object: fabric.FabricObject): boolean {
  return object instanceof QRCode || object instanceof fabric.Group && object.getObjects().some(containsQr);
}

export class LabelGroup extends fabric.Group {
  override shouldCache() {
    if ((this.clipPath || !this.needsItsOwnCache()) && containsQr(this)) return this.ownCaching = false;
    return super.shouldCache();
  }

  override drawObject(ctx: CanvasRenderingContext2D, forClipping: boolean | undefined, context: DrawContext) {
    if (this.clipPath && !forClipping && !context.parentClipPaths && containsQr(this)) {
      drawMaskedInPlace(this, ctx, (layer, mask) => super.drawObject(layer, false, mask));
    } else super.drawObject(ctx, forClipping, context);
  }
}

fabric.classRegistry.setClass(LabelGroup);
fabric.classRegistry.setClass(QRCode, "QRCode");

export default QRCode;
