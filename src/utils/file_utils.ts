import { decodePaperArt, paintPreprint } from "./preprint";
import { portableLabel, readPortableLabel } from "./paper_file";
import { transferColumnHistory } from "./column_binding_history";
import * as fabric from "fabric";
import {
  ExportedLabelTemplateSchema,
  StoredLabelTemplateSchema,
  LabelPresetSchema,
  PreviewPropsOffsetSchema,
  type ExportedLabelTemplate,
  type FabricJson,
  type LabelProps,
} from "$/types";
import { OBJECT_DEFAULTS, OBJECT_DEFAULTS_VECTOR, THUMBNAIL_HEIGHT, THUMBNAIL_QUALITY } from "$/defaults";
import { z } from "zod";
import Barcode from "$/fabric-object/barcode";
import QRCode from "$/fabric-object/qrcode";
import ArUcoMarker, { InvalidArUcoMarkerError } from "$/fabric-object/aruco";
import PaperTable, { InvalidPaperTableError } from "$/fabric-object/paper_table";
import { CustomCanvas, renderCablePlacement } from "$/fabric-object/custom_canvas";
import type { LayerObject } from "./layer_utils";
import { CanvasUtils } from "$/utils/canvas_utils";
import { inspectPdfObjects } from "./pdf_output";
import { paperScope } from "$/utils/paper_scope";
import { restoreDash } from "$/utils/vector_shape";
import { prepareImageToneForObjects } from "$/utils/image_edit";
import { csvData, loadedFontFamilies, userFonts } from "$/stores";
import { get } from "svelte/store";
import { availableFontKeys, fontsUsedByCanvas, missingFontFamilies } from "$/utils/font_utils";
import { fingerprintText } from "$/utils/document_state";
import {
  sanitizePresetFilename,
  type ExportedLabelPreset,
} from "$/utils/preset_export";
import {
  DecompressionLimitError,
  base64ToBytes,
  bufferToBase64,
  compressBuffer,
  decompressBuffer,
} from "$/utils/binary_utils";
import { LibraryProblemError, libraryProblemDetail } from "$/utils/library_problems";
import { CanvasLoadError } from "$/utils/load_problems";
import { LabelLinkError } from "$/utils/link_problems";
import {
  beginWebSaveFile,
  commitWebSave,
  exportBase64,
  nativeExportAvailability,
  type DesktopExportOutcome,
  type FileExportOutcome,
  type WebSaveTarget,
} from "$/utils/file_export";
import {
  MAX_LABEL_DIMENSION,
  MAX_TEMPLATE_COMPRESSED_BYTES,
  MAX_TEMPLATE_DECOMPRESSED_BYTES,
  MAX_TEMPLATE_FILE_BYTES,
  assertFileExtension,
  assertFileSize,
  isEmbeddedRasterDataUrl,
  textFileLimit,
} from "$/utils/import_safety";

/** The share link carries label JSON before compression. This 2 MiB ceiling
 *  is independent of the 16 MiB import file limit and is reported as an exact
 *  byte count so the library can explain the same limit in either language. */
const MAX_LABEL_LINK_DATA_BYTES = 2 * 1024 * 1024;

const shapeNeedsPaperMask = (label: LabelProps): boolean =>
  label.shape === "rounded_rect" || label.shape === "circle" ||
  (typeof label.tailLength === "number" && label.tailLength > 0);

/** Keep the thumbnail on the white paper surface, excluding the grey tail and
 *  everything outside rounded corners or circular stock. Uses the canvas's
 *  own paper painting so the mask always matches the editor and print shape. */
const maskThumbnailToPaper = (
  canvas: CustomCanvas,
  rendered: HTMLCanvasElement,
  crop: { left: number; top: number; width: number; height: number },
  scale: number,
): void => {
  const source = canvas as unknown as {
    drawLabelPaper?: (ctx: CanvasRenderingContext2D) => void;
    getZoom?: () => number;
    viewportTransform?: fabric.TMat2D;
  };
  if (typeof source.drawLabelPaper !== "function" || typeof source.getZoom !== "function" ||
      !Array.isArray(source.viewportTransform)) return;
  const paint = rendered.getContext("2d");
  if (!paint) return;
  const mask = fabric.util.createCanvasElement();
  mask.width = rendered.width;
  mask.height = rendered.height;
  try {
    const rawMask = mask.getContext("2d");
    if (!rawMask) return;
    // drawLabelPaper paints the grey tail first, then the white label parts.
    // Make only the tail fill transparent so the mask is the white paper only.
    const maskCtx = new Proxy(rawMask, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      set(target, prop, value) {
        if (prop === "fillStyle" && typeof value === "string" && value.toLowerCase() === "#cfcfcf") {
          return Reflect.set(target, prop, "rgba(0, 0, 0, 0)");
        }
        return Reflect.set(target, prop, value);
      },
    });
    const zoom = source.getZoom.call(canvas);
    const [, , , , tx, ty] = source.viewportTransform;
    rawMask.save();
    rawMask.transform(
      zoom * scale, 0, 0, zoom * scale,
      (tx - crop.left) * scale, (ty - crop.top) * scale,
    );
    source.drawLabelPaper.call(canvas, maskCtx);
    rawMask.restore();
    paint.save();
    paint.globalCompositeOperation = "destination-in";
    paint.drawImage(mask, 0, 0);
    paint.restore();
  } finally {
    mask.width = 0;
    mask.height = 0;
  }
};

/**
 * Thumbnail target for a crop. The scale keeps the requested 48 px height for
 * ordinary labels, never scales below one pixel on either axis (so a 1x96
 * label stays positive) and never exceeds the label/canvas dimension cap.
 * Returns undefined when the crop or resulting size is unusable.
 */
const makeThumbnail = (
  canvas: CustomCanvas,
  crop: { left: number; top: number; width: number; height: number },
  extraObjects: readonly fabric.FabricObject[] = [],
  labelProps?: LabelProps,
  paperChanged = false,
): string | undefined => {
  const { left, top, width, height } = crop;
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    return undefined;
  }
  const scale = Math.max(
    Math.min(THUMBNAIL_HEIGHT / height, MAX_LABEL_DIMENSION / width),
    1 / width,
    1 / height,
  );
  const targetWidth = Math.round(width * scale);
  const targetHeight = Math.round(height * scale);
  if (
    !Number.isFinite(targetWidth) ||
    !Number.isFinite(targetHeight) ||
    targetWidth < 1 ||
    targetHeight < 1 ||
    targetWidth > MAX_LABEL_DIMENSION ||
    targetHeight > MAX_LABEL_DIMENSION
  ) {
    return undefined;
  }

  try {
    // The saved preview is label artwork, not an editor screenshot. Exclude
    // the optional grid so its toggle cannot change the stored JSON.
    const gridEnabled = canvas.isGridEnabled();
    if (gridEnabled) canvas.setGridEnabled(false);
    try {
      const canRenderWithObjects = typeof (canvas as unknown as {
        toCanvasElementWithObjects?: unknown;
      }).toCanvasElementWithObjects === "function";
      const needsPaperMask = !!labelProps?.preprint || paperChanged || (labelProps !== undefined && shapeNeedsPaperMask(labelProps));
      if (canRenderWithObjects && (extraObjects.length > 0 || needsPaperMask)) {
        const rendered = canvas.toCanvasElementWithObjects(
          scale,
          crop,
          extraObjects,
          extraObjects.length,
        );
        try {
          if (needsPaperMask) {
            try {
              maskThumbnailToPaper(canvas, rendered, crop, scale);
            } catch {
              // A mask failure must not discard the valid thumbnail.
            }
          }
          const dataUrl = labelProps?.preprint
            ? rendered.toDataURL("image/png")
            : rendered.toDataURL("image/jpeg", THUMBNAIL_QUALITY);
          return isEmbeddedRasterDataUrl(dataUrl) ? dataUrl : undefined;
        } finally {
          rendered.width = 0;
          rendered.height = 0;
        }
      }
      const dataUrl = canvas.toDataURL({
        left,
        top,
        width,
        height,
        multiplier: scale,
        quality: THUMBNAIL_QUALITY,
        format: "jpeg",
      });
      return isEmbeddedRasterDataUrl(dataUrl) ? dataUrl : undefined;
    } finally {
      if (gridEnabled) canvas.setGridEnabled(true);
    }
  } catch {
    // An optional preview must never block saving the actual label.
    return undefined;
  }
};

export class FileUtils {
  static timestamp(): number {
    return Math.floor(Date.now() / 1000);
  }

  static timestampFloat(): number {
    return Date.now() / 1000;
  }

  /** Convert string to base64 string */
  static base64str(str: string): string {
    const bytes = new TextEncoder().encode(str);
    const chunkSize = 32_768;
    let binString = "";
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binString += String.fromCodePoint(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binString);
  }

  /** Convert object to base64 string */
  static base64obj(obj: unknown): string {
    const json: string = JSON.stringify(obj);
    return FileUtils.base64str(json);
  }

  /** Convert object to base64 string */
  static base64buf(buf: ArrayBuffer): Promise<string> {
    return bufferToBase64(buf);
  }

  static async decompressData(buf: BufferSource, maximumOutputBytes?: number): Promise<ArrayBuffer> {
    return decompressBuffer(buf, maximumOutputBytes);
  }

  static async compressData(buf: BufferSource): Promise<ArrayBuffer> {
    return compressBuffer(buf);
  }

  /** Convert base64 string to bytes */
  static base64toBytes(b64str: string): Uint8Array<ArrayBuffer> {
    return base64ToBytes(b64str);
  }

  static async blobToDataUrl(file: Blob): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (readerEvt: ProgressEvent<FileReader>) => {
        if (readerEvt?.target?.result) {
          resolve(readerEvt.target.result as string);
        }
      };
      reader.onerror = (readerEvt: ProgressEvent<FileReader>) => {
        console.error(readerEvt);
        reject(new Error("File read error"));
      };
    });
  }

  static downloadBase64Web(filename: string, mime: string, base64Data: string) {
    const byteChars = atob(base64Data);
    const byteNumbers = new Array(byteChars.length);

    for (let i = 0; i < byteChars.length; i++) {
      byteNumbers[i] = byteChars.charCodeAt(i);
    }

    const arr = new Uint8Array(byteNumbers);
    FileUtils.downloadBlob(filename, new Blob([arr], { type: mime }));
  }

  private static downloadBlob(filename: string, blob: Blob) {
    const a = document.createElement("a");
    a.download = filename;
    a.href = URL.createObjectURL(blob);
    a.click();

    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 10_000);
  }

  static downloadBase64(
    filename: string,
    mime: string,
    base64Data: string,
    fallbackFilename = filename,
  ): FileExportOutcome | Promise<FileExportOutcome> {
    return exportBase64(
      filename,
      mime,
      base64Data,
      fallbackFilename,
      FileUtils.downloadBase64Web,
    );
  }

  /** The library passes a detached copy. This larger PNG is only for display. */
  static async libraryThumbnail(
    tpl: Pick<ExportedLabelTemplate, "label" | "canvas" | "fonts" | "preprintPng">,
  ): Promise<string | undefined> {
    const { label, canvas: state, preprintPng } = tpl;
    const { width, height } = label.size;
    // Supersample the 72 CSS px card for HiDPI screens, bounding long stock.
    const scale = Math.min(4 * 72 / height, 4 * 192 / width);
    if (width * scale < 1 || height * scale < 1) return;
    if (!state.objects.length && !label.preprint) return;
    // Keep the existing image if opening a card would require installing a
    // font, or allocating a very large interactive backing store.
    if (state.objects.length) {
      if (width * height > 4_000_000) return;
      // The archive stores the selected page's thumbnail, but not its active
      // page ID. Replaying all page layers would show the last page instead.
      const pdf = inspectPdfObjects(state.objects, { fingerprint: false });
      if (pdf.pages.length > 1 || pdf.issues.length) return;
      if (tpl.fonts?.some(font => !get(userFonts).some(local =>
        local.family === font.family && local.gzippedDataB64 === font.gzippedDataB64))) return;
      if (missingFontFamilies(state, availableFontKeys(get(loadedFontFamilies))).length) return;
    }

    const art = label.preprint && preprintPng ? await decodePaperArt(label.preprint, preprintPng) : undefined;
    if (label.preprint && !art) return;
    if (!state.objects.length && label.preprint && art) {
      const surface = document.createElement("canvas");
      surface.width = Math.round(width * scale);
      surface.height = Math.round(height * scale);
      const ctx = surface.getContext("2d");
      if (!ctx) return;
      paintPreprint(ctx, label.preprint, art.image, surface.width, surface.height, label.paperTurns, label.dpmm * scale);
      return surface.toDataURL("image/png");
    }

    const scene = new CustomCanvas(undefined, {
      width, height, enableRetinaScaling: false, renderOnAddRemove: false,
    });
    try {
      scene.setLabelProps(label);
      if (art) scene.setPaperArt(art);
      await FileUtils.loadCanvasState(scene, state);
      CanvasUtils.restoreDocumentLayout(scene, state, "file");
      await CanvasUtils.ensureCanvasFonts(scene);
      const crop = scene.getLabelCrop();
      const surface = scene.toCanvasElementWithObjects(scale, crop, []);
      try {
        if (shapeNeedsPaperMask(label)) maskThumbnailToPaper(scene, surface, crop, scale);
        return surface.toDataURL("image/png");
      } finally {
        surface.width = surface.height = 0;
      }
    } finally {
      // No editor frame should run against the released thumbnail canvas.
      scene.cancelRequestedRender();
      await scene.dispose();
    }
  }

  static makeExportedLabel(
    canvas: CustomCanvas,
    labelProps: LabelProps,
    includeCsv: boolean,
    includeFonts = false,
    embeddedFontNames: readonly string[] = [],
    extraObjects: readonly fabric.FabricObject[] = [],
  ): ExportedLabelTemplate {
    const snapshot = CanvasUtils.serializeCanvasWithObjects(canvas, extraObjects);
    const canvasJson = paperScope(snapshot, labelProps);
    const crop = canvas.getLabelCrop();
    const thumbnailBase64 = makeThumbnail(
      canvas, crop, extraObjects, labelProps, canvasJson !== snapshot,
    );
    const tpl: ExportedLabelTemplate = {
      csvTemplateVersion: 2,
      canvas: canvasJson,
      label: labelProps,
      ...(labelProps.preprint ? { preprintPng: canvas.getPreprintPng(labelProps.preprint) } : {}),
      ...(thumbnailBase64 !== undefined ? { thumbnailBase64 } : {}),
      timestamp: FileUtils.timestamp(),
    };

    if (includeCsv) {
      tpl.csv = get(csvData);
    }

    if (includeFonts) {
      const fonts = fontsUsedByCanvas(canvasJson, get(userFonts), embeddedFontNames, true);
      if (fonts.length > 0) tpl.fonts = fonts;
    }

    return tpl;
  }

  /**
   * Fingerprint of the exported label body. Only the timestamp and preview
   * thumbnail are excluded, so a cached thumbnail may be reused solely for
   * the same serialized canvas, label, title and settings.
   */
  static exportedLabelBodyFingerprint(label: ExportedLabelTemplate): string {
    const body = {
      canvas: label.canvas,
      label: label.label,
      ...(label.title !== undefined ? { title: label.title } : {}),
      ...(label.csvTemplateVersion !== undefined ? { csvTemplateVersion: label.csvTemplateVersion } : {}),
      ...(label.csv !== undefined ? { csv: label.csv } : {}),
      ...(label.fonts !== undefined ? { fonts: label.fonts } : {}),
    };
    return fingerprintText(JSON.stringify(body));
  }

  /** Suggested filename shared by the JSON export and pre-opened picker. */
  static labelJsonFilename(
    title: string | undefined,
    timestamp: number | undefined,
  ): { filename: string; fallback: string; timestamp: number } {
    const stamp = timestamp ?? FileUtils.timestamp();
    const fallback = `label_${stamp}.json`;
    const filename = title && title.trim().length > 0 ? `${title}.json` : fallback;
    return { filename, fallback, timestamp: stamp };
  }

  /**
   * Validate and serialize one label exactly as the JSON file export does.
   * Shared by saveLabelAsJson and pre-insert capacity checks so both enforce
   * the same schema and UTF-8 byte count.
   */
  static serializeLabelTemplate(label: ExportedLabelTemplate): {
    parsed: ExportedLabelTemplate;
    filename: string;
    fallback: string;
    json: string;
    file: File;
  } {
    const parsed = StoredLabelTemplateSchema.parse(label);
    const { filename, fallback } = FileUtils.labelJsonFilename(parsed.title, label.timestamp);
    const json = JSON.stringify(portableLabel(parsed));
    const file = new File([json], filename, { type: "application/json" });
    return { parsed, filename, fallback, json, file };
  }

  /** Refuse a label whose exported JSON file would exceed the fixed template limit. */
  static assertExportedLabelWithinFileLimit(label: ExportedLabelTemplate): number {
    // Check the unparsed template first so an oversized embedded string still
    // reports the file-size limit rather than a schema message.
    const fallback = `label_${label.timestamp ?? FileUtils.timestamp()}.json`;
    const filename = label.title && label.title.trim().length > 0
      ? `${label.title}.json`
      : fallback;
    const rawBytes = new TextEncoder().encode(JSON.stringify(label)).length;
    assertFileSize({ name: filename, size: rawBytes }, MAX_TEMPLATE_FILE_BYTES, "Label JSON");
    const { file } = FileUtils.serializeLabelTemplate(label);
    assertFileSize(file, MAX_TEMPLATE_FILE_BYTES, "Label JSON");
    return file.size;
  }

  /** Convert label template to JSON and export it through the host route. */
  static saveLabelAsJson(
    label: ExportedLabelTemplate,
    options?: { webTarget?: WebSaveTarget },
  ): DesktopExportOutcome | Promise<DesktopExportOutcome> {
    const { filename, fallback, json, file } = FileUtils.serializeLabelTemplate(label);
    assertFileSize(file, MAX_TEMPLATE_FILE_BYTES, "Label JSON");

    const route = nativeExportAvailability();
    if (route === "web") {
      // Validation and the picker target both happen synchronously before the
      // promise is returned, so the picker keeps the click activation and an
      // oversized/invalid label never touches the chosen file.
      const target = options?.webTarget ?? beginWebSaveFile(filename, "application/json", ".json");
      return commitWebSave(target, file, () => FileUtils.downloadBlob(filename, file));
    }
    if (route === "unavailable") return { status: "unavailable" };
    return FileUtils.downloadBase64(filename, "application/json", FileUtils.base64str(json), fallback);
  }

  /**
   * Export every stored label to one JSON array, matching the original
   * `labels_<timestamp>.json` file. Runtime storage fields (`id` and the card's
   * raw storage text) are omitted; canvas, paper settings, CSV and embedded
   * fonts stay inside each archive.
   */
  static saveLabelsAsJson(
    labels: ExportedLabelTemplate[],
    options?: { webTarget?: WebSaveTarget; timestamp?: number },
  ): DesktopExportOutcome | Promise<DesktopExportOutcome> {
    const parsed = z.array(StoredLabelTemplateSchema).parse(labels);
    const timestamp = options?.timestamp ?? FileUtils.timestamp();
    const filename = `labels_${timestamp}.json`;
    const json = JSON.stringify(parsed.map(portableLabel));
    const file = new File([json], filename, { type: "application/json" });
    assertFileSize(file, MAX_TEMPLATE_FILE_BYTES, "Labels JSON");

    const route = nativeExportAvailability();
    if (route === "web") {
      const target = options?.webTarget ?? beginWebSaveFile(filename, "application/json", ".json");
      return commitWebSave(target, file, () => FileUtils.downloadBlob(filename, file));
    }
    if (route === "unavailable") return { status: "unavailable" };
    return FileUtils.downloadBase64(
      filename,
      "application/json",
      FileUtils.base64str(json),
      filename,
    );
  }

  /** Render the current artwork at document resolution, independently of editor overlays. */
  static async saveCanvasAsPng(
    canvas: CustomCanvas,
    title?: string,
  ): Promise<DesktopExportOutcome> {
    const timestamp = FileUtils.timestamp();
    const { width, height } = canvas.getLabelCrop();
    const fallback = `label_${timestamp}.png`;
    const filename = title && title !== "Untitled" ? `${title}.png` : fallback;
    const route = nativeExportAvailability();
    const webTarget = route === "web"
      ? beginWebSaveFile(filename, "image/png", ".png")
      : undefined;
    if (webTarget?.kind === "picker") {
      const selection = await webTarget.selection;
      if (selection.kind === "cancelled") return { status: "save-cancelled" };
    }
    const snapshot = CanvasUtils.serializeCanvas(canvas, "artwork");
    const originals = canvas.getObjects().filter(object => !object.excludeFromExport);
    const mirrors = originals.flatMap((object, index) => {
      if (!object.visible || object.labelDeskCablePair) return [];
      const center = object.getCenterPoint();
      return canvas.getMirroredObjectCoords(object).map(({ pos, flip }) => {
        const sign = flip ? -1 : 1;
        return { index, sign, dx: pos.x - sign * center.x, dy: pos.y - sign * center.y };
      });
    });
    const output = new fabric.StaticCanvas(undefined, {
      width, height, enableRetinaScaling: false, renderOnAddRemove: false, skipOffscreen: false,
    });
    try {
      const ctx = output.getContext();
      ctx.save();
      canvas.drawLabelPaper(ctx);
      ctx.restore();
      const objects = await fabric.util.enlivenObjects<fabric.FabricObject>(snapshot.objects, {
        reviver: (_node, _object, error) => { if (error) throw error; },
      });
      output.add(...objects);
      this.assertLoadedStructure(snapshot.objects, objects, "PNG");
      const restoreTone = prepareImageToneForObjects(objects, 1, { strict: true });
      try {
        for (const [index, object] of objects.entries()) {
          object.render(ctx);
          if (originals[index].labelDeskCablePair) renderCablePlacement(ctx, object, width, height);
        }
        // Move the document plane so every clip, including absolute clips inside
        // groups, sees exactly the same artwork as it did in the original.
        for (const { index, sign, dx, dy } of mirrors) {
          ctx.save();
          ctx.transform(sign, 0, 0, sign, dx, dy);
          objects[index].render(ctx);
          ctx.restore();
        }
      } finally {
        restoreTone();
      }
      const png = await new Promise<Blob | null>(resolve => output.getElement().toBlob(resolve, "image/png"));
      if (!png?.size) throw new Error("Could not encode label PNG");
      if (route === "web") {
        // The picker was opened synchronously above; only validated and
        // encoded bytes reach the writable stream.
        return await commitWebSave(webTarget!, png, () => FileUtils.downloadBlob(filename, png));
      }
      if (route === "unavailable") return { status: "unavailable" };
      const base64 = await FileUtils.base64buf(await png.arrayBuffer());
      return FileUtils.downloadBase64(filename, "image/png", base64, fallback);
    } finally {
      await output.dispose();
    }
  }

  /** Validate the optional offset and merge it with the definition fields. */
  private static presetWithOffset(preset: ExportedLabelPreset) {
    const parsed = LabelPresetSchema.parse(preset);
    if (preset.offset === undefined) return parsed;
    const offset = PreviewPropsOffsetSchema.parse(preset.offset);
    return { ...parsed, offset };
  }

  /** Convert one label preset (+ optional valid offset) to JSON and export it */
  static saveLabelPresetAsJson(
    preset: ExportedLabelPreset,
  ): FileExportOutcome | Promise<FileExportOutcome> {
    const output = FileUtils.presetWithOffset(preset);
    const fallback = `preset_${FileUtils.timestamp()}`;
    const filename = sanitizePresetFilename(output.title, fallback);
    return FileUtils.downloadBase64(
      `${filename}.json`,
      "application/json",
      FileUtils.base64obj(output),
      `${fallback}.json`,
    );
  }

  /** Convert label presets (+ optional valid offsets) to JSON and export them */
  static saveLabelPresetsAsJson(
    presets: ExportedLabelPreset[],
  ): FileExportOutcome | Promise<FileExportOutcome> {
    // Validate all offsets before creating any download; invalid offsets throw.
    const output = presets.map((preset) => FileUtils.presetWithOffset(preset));
    const timestamp = FileUtils.timestamp();
    const fallback = `presets_${timestamp}.json`;
    return FileUtils.downloadBase64(
      fallback,
      "application/json",
      FileUtils.base64obj(output),
      fallback,
    );
  }

  /**
   * Open file picker and return file contents
   *
   * fixme: never ends if dialog closed
   *
   **/
  static async pickFileAsync(acceptExtension: string, multiple: boolean): Promise<FileList> {
    return new Promise((resolve) => {
      const input: HTMLInputElement = document.createElement("input");

      input.type = "file";
      input.multiple = multiple;

      if (acceptExtension !== "*") {
        // Pass MIME types, comma lists, or explicit ".ext" through verbatim;
        // otherwise treat a bare word as a file extension.
        const looksLikeAcceptValue =
          acceptExtension.includes("/") || acceptExtension.includes(",") || acceptExtension.startsWith(".");
        input.accept = looksLikeAcceptValue ? acceptExtension : `.${acceptExtension}`;
      }

      const emptyFileList = (): FileList => {
        if (input.files !== null) return input.files;
        try {
          return new DataTransfer().files;
        } catch {
          return [] as unknown as FileList;
        }
      };
      input.onchange = () => resolve(input.files ?? emptyFileList());
      input.oncancel = () => resolve(emptyFileList());
      input.click();
    });
  }

  static async pickAndReadTextFile(
    acceptExtension: string,
    multiple: boolean,
    maximumBytes = textFileLimit(acceptExtension),
  ): Promise<string[]> {
    const fileList = await FileUtils.pickFileAsync(acceptExtension, multiple);

    const result: string[] = [];

    for (const file of fileList) {
      assertFileExtension(file, acceptExtension);
      assertFileSize(file, maximumBytes, acceptExtension.toUpperCase());
      const data = await file.text();
      result.push(data);
    }

    return result;
  }

  static async pickAndReadSingleTextFile(acceptExtension: string, maximumBytes?: number): Promise<string | null> {
    const result = await FileUtils.pickAndReadTextFile(acceptExtension, false, maximumBytes);
    return result[0] ?? null;
  }

  /**
   * Open file picker and return file contents
   * */
  static async pickAndReadBinaryFile(
    acceptExtension: string,
    maximumBytes = MAX_TEMPLATE_FILE_BYTES,
  ): Promise<{ name: string; data: ArrayBuffer }> {
    const fileList = await FileUtils.pickFileAsync(acceptExtension, false);
    const file: File = fileList[0];
    const ext = file.name.split(".").pop();

    if (acceptExtension !== "*" && ext !== acceptExtension) {
      throw new Error(`Only ${acceptExtension} allowed`);
    }

    assertFileSize(file, maximumBytes, "File");
    const data: ArrayBuffer = await file.arrayBuffer();
    return { name: file.name, data };
  }

  private static loadFailureDetail(errors: unknown[]): string {
    const first = errors[0];
    return first instanceof Error
      ? first.message
      : typeof first === "string"
        ? first
        : "one or more objects could not be decoded";
  }

  private static canvasLoadFailure(errors: unknown[]): CanvasLoadError {
    const first = errors[0];
    // Preserve the original app-written ArUco sentence as the error message
    // for existing callers. `problem` lets the startup notice re-render it
    // from the shared ArUco text after a language switch.
    if (first instanceof InvalidArUcoMarkerError) {
      return new CanvasLoadError(first.message, first.message, { code: "aruco-invalid" });
    }
    if (first instanceof InvalidPaperTableError) {
      return new CanvasLoadError(first.message, first.message, {
        code: "table-invalid",
        ...(first.problem ? { problem: first.problem } : {}),
      });
    }
    const detail = this.loadFailureDetail(errors);
    return new CanvasLoadError(
      `The label contains objects that could not be loaded: ${detail}`,
      detail,
    );
  }

  /**
   * Decode every serialized Fabric object, including images, without touching
   * the live canvas. Fabric silently omits objects whose reviver receives an
   * error, so both the error list and the object count are checked.
   */
  static async validateCanvasState(
    state: FabricJson,
    enlivenObjects?: (
      objects: unknown[],
      options?: { reviver?: (serialized: unknown, object: unknown, error?: unknown) => void },
    ) => Promise<unknown[]>,
  ): Promise<void> {
    const util = fabric.util as unknown as {
      enlivenObjects: (
        objects: unknown[],
        options?: { reviver?: (serialized: unknown, object: unknown, error?: unknown) => void },
      ) => Promise<unknown[]>;
    };
    const enliven = enlivenObjects ?? util.enlivenObjects;

    const validateObjects = async (objects: unknown[], depth: number): Promise<void> => {
      if (depth > 64) throw this.canvasLoadFailure(["nested groups are too deep"]);
      const errors: unknown[] = [];
      let enlivened: unknown[];
      try {
        enlivened = await enliven(objects, {
          reviver: (_serialized, _object, error) => {
            if (error) errors.push(error);
          },
        });
      } catch (error) {
        throw this.canvasLoadFailure([error]);
      }
      if (errors.length > 0 || enlivened.length !== objects.length) {
        throw this.canvasLoadFailure(errors);
      }
      for (const serialized of objects) {
        if (serialized === null || typeof serialized !== "object" || Array.isArray(serialized)) continue;
        const record = serialized as Record<string, unknown>;
        if (Array.isArray(record.objects)) await validateObjects(record.objects, depth + 1);
        const clipPath = record.clipPath;
        if (clipPath !== null && typeof clipPath === "object" && !Array.isArray(clipPath)) {
          await validateObjects([clipPath], depth + 1);
        }
      }
    };

    await validateObjects(state.objects, 0);
  }

  private static assertLoadedObject(
    serialized: unknown,
    actual: fabric.FabricObject | undefined,
    path: string,
  ): void {
    if (serialized === null || typeof serialized !== "object" || Array.isArray(serialized)) return;
    if (actual === undefined) {
      throw this.canvasLoadFailure([new Error(`${path} is missing`)]);
    }
    const record = serialized as Record<string, unknown>;
    if (Array.isArray(record.objects)) {
      if (!(actual instanceof fabric.Group)) {
        throw this.canvasLoadFailure([new Error(`${path} is no longer a Group`)]);
      }
      this.assertLoadedStructure(record.objects, actual.getObjects(), path);
    }
    const serializedClipPath = record.clipPath;
    if (
      serializedClipPath !== null &&
      typeof serializedClipPath === "object" &&
      !Array.isArray(serializedClipPath)
    ) {
      const actualClipPath = actual.clipPath;
      if (!(actualClipPath instanceof fabric.FabricObject)) {
        throw this.canvasLoadFailure([new Error(`${path}/clipPath is missing`)]);
      }
      this.assertLoadedObject(serializedClipPath, actualClipPath, `${path}/clipPath`);
    }
  }

  private static assertLoadedStructure(
    serializedObjects: unknown[],
    actualObjects: fabric.FabricObject[],
    path: string,
  ): void {
    if (serializedObjects.length !== actualObjects.length) {
      throw this.canvasLoadFailure([
        new Error(`${path} expected ${serializedObjects.length} objects but loaded ${actualObjects.length}`),
      ]);
    }
    serializedObjects.forEach((serialized, index) => {
      this.assertLoadedObject(serialized, actualObjects[index], `${path}/${index}`);
    });
  }

  static async loadCanvasState(
    canvas: fabric.StaticCanvas,
    state: FabricJson,
  ): Promise<void> {
    const deprecatedLines: fabric.Line[] = [];
    const errors: unknown[] = [];

    await canvas.loadFromJSON(state, (serialized, obj, error) => {
      if (error) {
        errors.push(error);
        return;
      }
      if (obj instanceof fabric.FabricObject) {
        obj.set({
          snapAngle: OBJECT_DEFAULTS.snapAngle,
          snapThreshold: OBJECT_DEFAULTS.snapThreshold,
        });
        if (!(obj instanceof Barcode && serialized.labelDeskBarcodeGeometry === "transform") &&
            !(obj instanceof ArUcoMarker && serialized.labelDeskArUcoGeometry === "transform") &&
            !(obj instanceof QRCode && serialized.labelDeskQrGeometry === "transform") &&
            !(obj instanceof PaperTable && serialized.labelDeskTableGeometry === "transform")) {
          CanvasUtils.fixFabricObjectScale(obj);
        }

        if (obj instanceof fabric.Line) {
          deprecatedLines.push(obj);
        }
      }
    });
    if (errors.length > 0 || canvas.getObjects().length !== state.objects.length) {
      throw this.canvasLoadFailure(errors);
    }
    this.assertLoadedStructure(state.objects, canvas.getObjects(), "canvas");
    transferColumnHistory(canvas, state, "restore");

    // convert deprecated Line to Polyline
    for (const line of deprecatedLines) {
      const poly = new fabric.Polyline(
        [
          { x: line.x1, y: line.y1 },
          { x: line.x2, y: line.y2 },
        ],
        {
          ...OBJECT_DEFAULTS_VECTOR,
          left: line.left,
          top: line.top,
          angle: line.angle,
          scaleX: line.scaleX,
          scaleY: line.scaleY,
          fill: line.fill,
          stroke: line.stroke,
          strokeWidth: line.strokeWidth,
          strokeDashArray: line.strokeDashArray,
          strokeDashOffset: line.strokeDashOffset,
        },
      );

      const layer = line as LayerObject;
      poly.set({ name: layer.name, labelDeskLocked: layer.labelDeskLocked, visible: line.visible,
        labelDeskCablePair: line.labelDeskCablePair });
      const index = canvas.getObjects().indexOf(line);
      canvas.remove(line);
      canvas.insertAt(index, poly);
    }

    // Preserve native patterns across JSON, library and history restores.
    canvas.getObjects().forEach(restoreDash);

    if (canvas instanceof CustomCanvas) {
      canvas.virtualZoom(canvas.getVirtualZoom());
    }

    canvas.requestRenderAll();
  }

  static printImageUrls(sources: string[]) {
    const imgs = sources.map((src) => `<img src="${src}"/>`);

    const html = `
    <html>
      <head>
        <style>
          html, body {
            margin: 0;
            padding: 0;
          }
          img {
            display: block;
            width: 100vw;
            height: 100vh;
            image-rendering: pixelated;
            ${imgs.length > 1 ? "page-break-after: always;" : ""}
          }
        </style>
      </head>
      <body>
        ${imgs.join("\n")}
      </body>
    </html>
    `;

    const iframe = document.createElement("iframe");

    iframe.onload = () => {
      const iframeWindow = iframe.contentWindow!;
      iframeWindow.onafterprint = () => iframe.remove();
      iframeWindow.print();
    };

    iframe.style.display = "none";
    iframe.src = "about:blank";
    iframe.srcdoc = html;

    document.body.appendChild(iframe);
  }

  static async makeLabelUrl(label: ExportedLabelTemplate): Promise<string> {
    const labelStr = JSON.stringify(portableLabel({ ...label, thumbnailBase64: undefined }));

    const encoder = new TextEncoder();
    const data = encoder.encode(labelStr);

    if (data.length > MAX_LABEL_LINK_DATA_BYTES) {
      throw new LibraryProblemError("Label data size > 2MB", {
        code: "link-too-large",
        byteLength: data.length,
        maximumBytes: MAX_LABEL_LINK_DATA_BYTES,
        detail: "Label data size > 2MB",
      });
    }

    // Check the same JSON the receiver will read, after omitting the thumbnail.
    const serialized = JSON.parse(labelStr);
    const result = ExportedLabelTemplateSchema.safeParse(label.label.preprint ? serialized.document : serialized);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new Error(`Cannot share this label (${issue.path.join(".")}): ${issue.message}`);
    }

    const compressed = await FileUtils.compressData(data);
    if (compressed.byteLength > MAX_TEMPLATE_COMPRESSED_BYTES) {
      throw new Error("Compressed label data is too large.");
    }
    const b64data = await FileUtils.base64buf(compressed);
    return `${location.origin}${location.pathname}#load=${b64data}`;
  }

  static urlHashParamsToDict(): Record<string, string> {
    const anchorData = globalThis.location.hash.slice(1);

    if (!anchorData) {
      return {};
    }

    return anchorData.split("&").reduce((res: Record<string, string>, item: string) => {
      const firstEqualsIndex = item.indexOf("=");

      if (firstEqualsIndex === -1) {
        // Handle case without value (e.g., "key" without "=value")
        res[item] = "";
      } else {
        const key = item.slice(0, firstEqualsIndex);
        const value = item.slice(firstEqualsIndex + 1);
        res[key] = value;
      }

      return res;
    }, {});
  }

  static async readLabelFromUrl(): Promise<ExportedLabelTemplate | null> {
    const params = FileUtils.urlHashParamsToDict();

    // Keep the message callers already logged and displayed; the structured
    // detail additionally keeps a named DOMException/native error's name.
    const legacyMessage = (error: unknown): string =>
      error instanceof Error ? error.message : String(error);

    const readLinkBytes = (
      value: string, format: "plain" | "compressed", maximumBytes: number,
    ): Uint8Array<ArrayBuffer> => {
      const tooLarge = () => new LabelLinkError(
        format === "plain" ? "Shared label data is too large." : "Compressed shared label data is too large.",
        { code: "data-too-large", format, maximumBytes },
      );
      if (value.length > Math.ceil((maximumBytes * 4) / 3) + 4) throw tooLarge();
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = FileUtils.base64toBytes(value);
      } catch (error) {
        const detail = libraryProblemDetail(error);
        throw new LabelLinkError(legacyMessage(error), { code: "base64-invalid", detail }, { cause: error });
      }
      if (bytes.byteLength > maximumBytes) throw tooLarge();
      return bytes;
    };

    const parseJson = (value: string): unknown => {
      try {
        return JSON.parse(value);
      } catch (error) {
        const detail = libraryProblemDetail(error);
        throw new LabelLinkError(legacyMessage(error), { code: "json-invalid", detail }, { cause: error });
      }
    };

    if ("uload" in params) {
      const jsonBytes = readLinkBytes(params["uload"], "plain", MAX_TEMPLATE_FILE_BYTES);
      const jsonStr = new TextDecoder().decode(jsonBytes);
      const labelObj = parseJson(jsonStr);
      return readPortableLabel(labelObj);
    }

    if (!("load" in params)) {
      return null;
    }

    const bytes = readLinkBytes(params["load"], "compressed", MAX_TEMPLATE_COMPRESSED_BYTES);
    let decompressed: ArrayBuffer;
    try {
      decompressed = await FileUtils.decompressData(bytes, MAX_TEMPLATE_DECOMPRESSED_BYTES);
    } catch (error) {
      if (error instanceof DecompressionLimitError) {
        throw new LabelLinkError(
          error.message,
          { code: "decompressed-too-large", maximumBytes: error.maximumBytes },
          { cause: error },
        );
      }
      const detail = libraryProblemDetail(error);
      throw new LabelLinkError(legacyMessage(error), { code: "decompress-failed", detail }, { cause: error });
    }
    const decoder = new TextDecoder();

    const decoded = decoder.decode(decompressed);
    const labelObj = parseJson(decoded);
    return readPortableLabel(labelObj);
  }
}
