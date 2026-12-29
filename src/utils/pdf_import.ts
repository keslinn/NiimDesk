import * as fabric from "fabric";
import {
  MAX_FABRIC_STRING_CHARS,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_PDF_DECOMPRESSED_BYTES,
  MAX_PDF_PAGE_COUNT,
  MAX_PDF_SELECTED_PAGES,
  MAX_PDF_SELECTED_PIXELS,
  MAX_PDF_FILE_BYTES,
} from "$/utils/import_safety";

/**
 * PDF files are imported as ordinary raster image layers rendered at the
 * label's exact pixel width and then handed to the same image insertion path
 * as PNG/JPEG/GIF/BMP/WebP. The PDF itself is never stored in the label file.
 * The single-page quick path keeps its first-page API; the multi-page dialog
 * uses a session that keeps one local worker open while pages are browsed and
 * releases it on close.
 */
export const PDF_FILE_TYPE = "application/pdf";

export type PdfImportErrorCode =
  | "unsupported"
  | "too-large"
  | "expanded"
  | "password"
  | "decode"
  | "dimensions"
  | "render"
  | "selection"
  | "selection-limit"
  | "batch-limit"
  | "page-limit"
  | "label-limit"
  | "page-output";

/** A PDF that was refused before it could reach the canvas. */
export class PdfImportError extends Error {
  constructor(
    readonly code: PdfImportErrorCode,
    readonly fileName: string,
    message: string,
    options?: ErrorOptions,
    readonly page?: number,
  ) {
    super(message, options);
    this.name = "PdfImportError";
  }
}

/** A cancelled PDF render is not a failure the employee should see. */
export class PdfRenderCancelledError extends Error {
  constructor(message = "PDF rendering was cancelled.") {
    super(message);
    this.name = "PdfRenderCancelledError";
  }
}

export type PdfImportNotice = { code: PdfImportErrorCode; fileName: string; page?: number };

const isPdfImportErrorLike = (error: unknown): error is PdfImportError => {
  if (error instanceof PdfImportError) return true;
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    name?: unknown;
    code?: unknown;
    fileName?: unknown;
    page?: unknown;
  };
  return candidate.name === "PdfImportError" &&
    typeof candidate.code === "string" &&
    typeof candidate.fileName === "string" &&
    (candidate.page === undefined ||
      (typeof candidate.page === "number" && Number.isInteger(candidate.page)));
};

/**
 * Copy an import failure into the plain notice used by the UI. Keeping the
 * page number on the notice (instead of storing the Error object in state)
 * preserves the failing page through dialogs and Svelte reactive proxies.
 */
export const pdfImportNoticeFromError = (
  error: unknown,
  fallbackFileName: string,
): PdfImportNotice | null => {
  if (isPdfImportErrorLike(error)) {
    return {
      code: error.code,
      fileName: error.fileName,
      ...(error.page !== undefined ? { page: error.page } : {}),
    };
  }
  if (
    error instanceof PdfRenderCancelledError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { name?: unknown }).name === "PdfRenderCancelledError")
  ) {
    return null;
  }
  return { code: "render", fileName: fallbackFileName || "PDF" };
};

type PdfViewport = { width: number; height: number };
type PdfRenderTask = { promise: Promise<void>; cancel?(): void };
/**
 * PDF.js fills one store per page and a document-wide store for images that
 * the page caches globally. Image operator dependencies land here as decoded
 * image data, or as `null` when the bundled worker caught a decode error.
 */
type PdfObjectStore = {
  has(objId: string): boolean;
  get(objId: string): unknown;
  [Symbol.iterator](): IterableIterator<[string, unknown]>;
};
type PdfPage = {
  getViewport(params: { scale: number }): PdfViewport;
  render(params: { canvas: HTMLCanvasElement; viewport: PdfViewport }): PdfRenderTask;
  readonly objs: PdfObjectStore;
  readonly commonObjs: PdfObjectStore;
  cleanup?(): void;
};
type PdfDocument = {
  getPage(pageNumber: number): Promise<PdfPage>;
  readonly numPages?: number;
  cleanup?(keepLoadedFonts?: boolean): Promise<unknown> | unknown;
};
type PdfLoadingTask = {
  promise: Promise<PdfDocument>;
  destroy(): Promise<void>;
};
/**
 * The worker transport is the only place that still sees a strict image
 * decode error after the display layer has closed a partially rendered
 * operator list. The port is the dedicated worker (or its loopback for the
 * fake-worker path) and is only ever watched for the document of one import.
 */
type PdfWorkerMessage = { data: unknown };
type PdfWorkerPort = {
  addEventListener(type: "message", listener: (event: PdfWorkerMessage) => void): void;
  removeEventListener(type: "message", listener: (event: PdfWorkerMessage) => void): void;
};
type PdfWorker = {
  promise: Promise<unknown>;
  readonly port: PdfWorkerPort | null;
  destroy(): void;
};
export type PdfJs = {
  GlobalWorkerOptions: { workerSrc: string };
  PDFWorker: new (params?: { name?: string }) => PdfWorker;
  getDocument(params: Record<string, unknown>): PdfLoadingTask;
};
export type PdfJsLoader = () => Promise<PdfJs>;

export type PdfRenderOptions = {
  /** Optional in tests; production always uses the packaged, offline worker. */
  loader?: PdfJsLoader;
  /** Allows tests to resolve relative deployment paths without a DOM. */
  baseUri?: string;
};

export type PdfPageOperationOptions = { signal?: AbortSignal };

const loadBundledPdfJs: PdfJsLoader = async () =>
  (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJs;

export const pdfAssetUrls = (baseUri: string) => {
  const root = new URL("pdfjs/", baseUri).href;
  return {
    workerSrc: new URL("pdf.worker.mjs", root).href,
    cMapUrl: new URL("cmaps/", root).href,
    standardFontDataUrl: new URL("standard_fonts/", root).href,
    wasmUrl: new URL("wasm/", root).href,
    iccUrl: new URL("iccs/", root).href,
  };
};

const isPdfFile = (file: File): boolean =>
  file.type === PDF_FILE_TYPE || file.name.toLowerCase().endsWith(".pdf");

const errorDetail = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const wrap = (
  code: PdfImportErrorCode,
  file: File,
  message: string,
  error?: unknown,
  page?: number,
): PdfImportError =>
  new PdfImportError(
    code,
    file.name,
    message,
    error === undefined ? undefined : { cause: error },
    page,
  );

const dimensionsError = (file: File, detail: string, page?: number): PdfImportError =>
  wrap("dimensions", file, detail, undefined, page);

const assertRasterFits = (
  file: File,
  width: number,
  height: number,
  pageNumber?: number,
): void => {
  const page = pageNumber ?? 1;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    throw dimensionsError(file, `PDF page ${page} produced no raster pixels (${width} × ${height}).`, pageNumber);
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw dimensionsError(
      file,
      `PDF page ${page} at ${width} × ${height} px exceeds the ${MAX_IMAGE_DIMENSION} px side limit.`,
      pageNumber,
    );
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw dimensionsError(
      file,
      `PDF page ${page} at ${width} × ${height} px exceeds the ${MAX_IMAGE_PIXELS.toLocaleString()} pixel limit.`,
      pageNumber,
    );
  }
};

const isPasswordError = (error: unknown): boolean =>
  error instanceof Error && error.name === "PasswordException";

/**
 * The bundled worker reports a failed page image decode by resolving the
 * operator dependency with `null` and still completing the render, so a
 * fulfilled render alone cannot tell a damaged scan from a legitimately blank
 * page. After the render has awaited every dependency, a resolved `null` in
 * either image store is the worker's real decode-failure signal. Blank and
 * valid scans store decoded pixels (or the page has no image dependency), so
 * they are not rejected.
 *
 * `page.objs` belongs to one page, but `commonObjs` is shared by the whole
 * document. A globally cached image that failed on pages 1 and 2 stays as a
 * `null` in that shared store, so scanning all of it would wrongly blame a
 * clean page 3 that never references it. Track the common object ids this
 * page's render actually asks for (pdf.js checks every operator-list
 * dependency with `has()` and paints/fetches it with `get()`), and inspect
 * only those shared dependencies. Local page dependencies remain fully
 * scanned because they cannot belong to another page.
 */
type CommonObjectAccess = { readonly accessed: Set<string>; stop(): Set<string> };

const trackCommonObjectAccess = (store: PdfObjectStore): CommonObjectAccess => {
  const accessed = new Set<string>();
  const ownHas = Object.getOwnPropertyDescriptor(store, "has");
  const ownGet = Object.getOwnPropertyDescriptor(store, "get");
  const originalHas = store.has;
  const originalGet = store.get;
  let stopped = false;
  const restore = (key: "has" | "get", descriptor: PropertyDescriptor | undefined) => {
    if (descriptor) Object.defineProperty(store, key, descriptor);
    else Reflect.deleteProperty(store, key);
  };
  Object.defineProperty(store, "has", {
    configurable: true,
    writable: true,
    value: function (this: PdfObjectStore, objId: string): boolean {
      if (typeof objId === "string") accessed.add(objId);
      return originalHas.call(this, objId);
    },
  });
  Object.defineProperty(store, "get", {
    configurable: true,
    writable: true,
    value: function (this: PdfObjectStore, objId: string, ...args: unknown[]): unknown {
      if (typeof objId === "string") accessed.add(objId);
      return (originalGet as (...input: unknown[]) => unknown).call(this, objId, ...args);
    },
  });
  return {
    accessed,
    stop() {
      if (!stopped) {
        stopped = true;
        restore("has", ownHas);
        restore("get", ownGet);
      }
      return accessed;
    },
  };
};

const assertPageImagesDecoded = (
  page: PdfPage,
  accessedCommonIds: ReadonlySet<string>,
  file: File,
  pageNumber?: number,
): void => {
  const failed = new Set<string>();
  for (const [objId, data] of page.objs) {
    if (data === null) failed.add(objId);
  }
  for (const objId of accessedCommonIds) {
    if (failed.has(objId)) continue;
    if (page.commonObjs.has(objId) && page.commonObjs.get(objId) === null) failed.add(objId);
  }
  if (failed.size > 0) {
    const failedIds = [...failed];
    const page = pageNumber ?? 1;
    throw wrap(
      "decode",
      file,
      `PDF page ${page} of "${file.name}" has ${failedIds.length === 1 ? "an image" : `${failedIds.length} images`} ` +
        `that could not be decoded (${failedIds.join(", ")}).`,
      undefined,
      pageNumber,
    );
  }
};

/**
 * Strict page image failures do not always leave a `null` dependency. The
 * locked PDF.js display layer closes the operator list and resolves the
 * render task when the worker's GetOperatorList stream errors, so the
 * rejection is lost after the page has entered its displayable state. The
 * worker still emits that error on its message port. Watch the dedicated
 * worker for this import and reject before the rendered (partial) canvas can
 * become an image layer. Only the error stream counts; a normal close is not
 * a failure. `StreamKind.ERROR` is 5 in the locked pdfjs-dist 6.2.108
 * protocol used by the packaged worker.
 */
const PDFJS_STREAM_ERROR = 5;

const isPdfWorkerStreamError = (data: unknown): data is { reason: unknown } => {
  if (typeof data !== "object" || data === null) return false;
  const message = data as { stream?: unknown; reason?: unknown };
  return message.stream === PDFJS_STREAM_ERROR && "reason" in message;
};

const assertPageStreamDecoded = (
  reasons: unknown[],
  file: File,
  pageNumber?: number,
): void => {
  if (reasons.length === 0) return;
  const page = pageNumber ?? 1;
  throw wrap(
    "decode",
    file,
    `PDF page ${page} of "${file.name}" could not be decoded (${errorDetail(reasons[0])}).`,
    reasons[0],
    pageNumber,
  );
};

/* ------------------------------------------------------------------------- */
/* Bounded PDF stream preflight                                              */
/* ------------------------------------------------------------------------- */

const STREAM_BYTES = [0x73, 0x74, 0x72, 0x65, 0x61, 0x6d] as const; // "stream"
const ENDSTREAM_BYTES = [0x65, 0x6e, 0x64, 0x73, 0x74, 0x72, 0x65, 0x61, 0x6d] as const;

const matchesBytes = (bytes: Uint8Array, at: number, token: readonly number[]): boolean => {
  if (at < 0 || at + token.length > bytes.length) return false;
  for (let index = 0; index < token.length; index++) {
    if (bytes[at + index] !== token[index]) return false;
  }
  return true;
};

const findBytes = (bytes: Uint8Array, token: readonly number[], from: number): number => {
  let at = bytes.indexOf(token[0], from);
  while (at !== -1) {
    if (matchesBytes(bytes, at, token)) return at;
    at = bytes.indexOf(token[0], at + 1);
  }
  return -1;
};

const isPdfWhitespace = (byte: number): boolean =>
  byte === 0x00 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20;

const isPdfTokenByte = (byte: number): boolean =>
  !isPdfWhitespace(byte) && byte !== 0x2f && byte !== 0x3c && byte !== 0x3e &&
  byte !== 0x5b && byte !== 0x5d && byte !== 0x28 && byte !== 0x29;

const latin1 = (bytes: Uint8Array): string => {
  let value = "";
  const chunk = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return value;
};

/** Decompress one Flate stream incrementally, stopping before the budget is
 *  exceeded. Undecodable streams are left for PDF.js to classify. */
const consumeFlateWithinBudget = async (
  file: File,
  data: Uint8Array,
  budget: number,
): Promise<number> => {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value as Uint8Array;
      total += chunk.byteLength;
      if (total > budget) {
        await reader.cancel().catch(() => undefined);
        throw wrap(
          "expanded",
          file,
          `PDF file "${file.name}" decompresses beyond the ${MAX_PDF_DECOMPRESSED_BYTES} byte limit.`,
        );
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already cancelled by the limit path.
    }
  }
  return budget - total;
};

const PDF_DICTIONARY_SCAN_LIMIT = 256 * 1024;

/** Find the opening `<<` of the dictionary that immediately precedes one
 *  stream keyword, matching nested dictionaries instead of reusing the first
 *  dictionary in a fixed look-behind window. */
const findPdfStreamDictionaryStart = (
  bytes: Uint8Array,
  dictionaryEnd: number,
): number | null => {
  if (dictionaryEnd < 1 || bytes[dictionaryEnd] !== 0x3e || bytes[dictionaryEnd - 1] !== 0x3e) {
    return null;
  }
  let depth = 0;
  let index = dictionaryEnd;
  const limit = Math.max(1, dictionaryEnd - PDF_DICTIONARY_SCAN_LIMIT);
  while (index >= limit) {
    if (bytes[index] === 0x3e && bytes[index - 1] === 0x3e) {
      depth++;
      index -= 2;
      continue;
    }
    if (bytes[index] === 0x3c && bytes[index - 1] === 0x3c) {
      depth--;
      if (depth === 0) return index - 1;
      index -= 2;
      continue;
    }
    index--;
  }
  return null;
};

/**
 * Refuse compressed PDF streams whose cumulative decompressed payload expands
 * past the app budget before PDF.js can allocate it. Each stream is inspected
 * against its own dictionary. Only standalone `/Filter /FlateDecode` (or
 * `/Fl`) streams with a direct `/Length` or a valid endstream marker are
 * counted; compound filters, indirect filter references and other filters are
 * left for regular PDF.js validation.
 */
const assertPdfStreamsWithinLimits = async (file: File, bytes: Uint8Array): Promise<void> => {
  if (bytes.length < 16 || typeof DecompressionStream === "undefined") return;
  let budget = MAX_PDF_DECOMPRESSED_BYTES;
  let position = 0;
  while (position < bytes.length) {
    const streamAt = findBytes(bytes, STREAM_BYTES, position);
    if (streamAt < 0) break;
    // Skip the "stream" inside "endstream" and longer token names.
    if (streamAt > 0 && isPdfTokenByte(bytes[streamAt - 1])) {
      position = streamAt + STREAM_BYTES.length;
      continue;
    }
    const afterKeyword = streamAt + STREAM_BYTES.length;
    if (bytes[afterKeyword] !== 0x0a && bytes[afterKeyword] !== 0x0d) {
      position = streamAt + STREAM_BYTES.length;
      continue;
    }
    let dictionaryEnd = streamAt - 1;
    while (dictionaryEnd >= 0 && isPdfWhitespace(bytes[dictionaryEnd])) dictionaryEnd--;
    const dictionaryStart = findPdfStreamDictionaryStart(bytes, dictionaryEnd);
    if (dictionaryStart === null) {
      position = streamAt + STREAM_BYTES.length;
      continue;
    }
    const dictionary = latin1(bytes.subarray(dictionaryStart, dictionaryEnd + 1));
    let dataStart = afterKeyword;
    if (bytes[dataStart] === 0x0d) dataStart++;
    if (bytes[dataStart] === 0x0a) dataStart++;
    let endstreamAt = findBytes(bytes, ENDSTREAM_BYTES, dataStart);
    if (endstreamAt < 0) {
      position = streamAt + STREAM_BYTES.length;
      continue;
    }
    let dataEnd = endstreamAt;
    const lengthMatch = dictionary.match(/\/Length\s+(\d+)(\s+\d+\s+R)?/);
    if (lengthMatch && !lengthMatch[2]) {
      const declared = Number(lengthMatch[1]);
      if (Number.isSafeInteger(declared) && declared >= 0 && dataStart + declared <= bytes.length) {
        let probe = dataStart + declared;
        while (probe < bytes.length && isPdfWhitespace(bytes[probe])) probe++;
        if (matchesBytes(bytes, probe, ENDSTREAM_BYTES)) {
          dataEnd = dataStart + declared;
          endstreamAt = probe;
        }
      }
    }
    const filterMatch = dictionary.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/);
    const filters = filterMatch
      ? [...filterMatch[1].matchAll(/\/([A-Za-z0-9]+)/g)].map(match => match[1])
      : [];
    const flate = filters.some(name => name === "FlateDecode" || name === "Fl");
    const otherFilter = filters.some(name => name !== "FlateDecode" && name !== "Fl");
    if (!flate || otherFilter) {
      position = endstreamAt + ENDSTREAM_BYTES.length;
      continue;
    }
    if (dataEnd > dataStart) {
      try {
        budget = await consumeFlateWithinBudget(file, bytes.subarray(dataStart, dataEnd), budget);
      } catch (error) {
        if (error instanceof PdfImportError) throw error;
        // Undecodable or non-Flate data is left for PDF.js to report.
      }
    }
    position = endstreamAt + ENDSTREAM_BYTES.length;
  }
};

const readPdfBytes = async (file: File): Promise<Uint8Array> => {
  if (!isPdfFile(file)) {
    throw wrap("unsupported", file, `Unsupported PDF type "${file.type || "(none)"}" for "${file.name}".`);
  }
  if (file.size > MAX_PDF_FILE_BYTES) {
    throw wrap(
      "too-large",
      file,
      `PDF file "${file.name}" is ${file.size} bytes, above the ${MAX_PDF_FILE_BYTES} byte limit.`,
    );
  }
  if (file.size <= 0) {
    throw wrap("decode", file, `PDF file "${file.name}" is empty.`);
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    throw wrap("decode", file, `Could not read PDF file "${file.name}": ${errorDetail(error)}`, error);
  }
  if (bytes.byteLength > MAX_PDF_FILE_BYTES) {
    throw wrap(
      "too-large",
      file,
      `PDF file "${file.name}" is ${bytes.byteLength} bytes, above the ${MAX_PDF_FILE_BYTES} byte limit.`,
    );
  }
  await assertPdfStreamsWithinLimits(file, bytes);
  return bytes;
};

const documentParams = (
  bytes: Uint8Array,
  worker: PdfWorker,
  assets: ReturnType<typeof pdfAssetUrls>,
): Record<string, unknown> => ({
  data: bytes,
  worker,
  cMapUrl: assets.cMapUrl,
  cMapPacked: true,
  standardFontDataUrl: assets.standardFontDataUrl,
  wasmUrl: assets.wasmUrl,
  iccUrl: assets.iccUrl,
  // The packaged JavaScript codec fallbacks keep PDF import inside the
  // existing script-src CSP instead of requiring WebAssembly eval.
  useWasm: false,
  // Inline image decode failures are swallowed by the worker when errors are
  // ignored. Propagating them makes a damaged inline image reject the render
  // instead of silently producing a blank label.
  stopAtErrors: true,
  // Reject oversized image XObjects before the worker decodes their pixels.
  maxImageSize: MAX_IMAGE_PIXELS,
  canvasMaxAreaInBytes: MAX_IMAGE_PIXELS * 4,
});

type PdfWorkerWatcher = {
  worker: PdfWorker;
  port?: PdfWorkerPort;
  errors: unknown[];
  stop(): void;
};

const startPdfWorker = async (
  pdfjs: PdfJs,
  file: File,
  name: string,
): Promise<PdfWorkerWatcher> => {
  let worker: PdfWorker | undefined;
  try {
    worker = new pdfjs.PDFWorker({ name });
    await worker.promise;
  } catch (error) {
    try {
      worker?.destroy();
    } catch {
      // Worker startup already failed.
    }
    throw wrap("render", file, `Could not start the offline PDF renderer: ${errorDetail(error)}`, error);
  }
  const errors: unknown[] = [];
  const port = worker.port ?? undefined;
  let listener: ((event: PdfWorkerMessage) => void) | undefined;
  if (port) {
    listener = ({ data }) => {
      if (isPdfWorkerStreamError(data)) errors.push(data.reason);
    };
    port.addEventListener("message", listener);
  }
  return {
    worker,
    port,
    errors,
    stop() {
      if (port && listener) port.removeEventListener("message", listener);
    },
  };
};

/** Embed one rendered canvas as an ordinary image layer. The canvas
 *  is turned into a PNG data URL so library/JSON round trips keep the page
 *  embedded without the source PDF or any network access. */
const embedRenderedPage = async (
  canvas: HTMLCanvasElement,
  file: File,
  pageNumber?: number,
): Promise<fabric.FabricImage> => {
  const page = pageNumber ?? 1;
  let dataUrl: string;
  try {
    dataUrl = canvas.toDataURL("image/png");
  } catch (error) {
    throw wrap(
      "render",
      file,
      `Could not read PDF page ${page} of "${file.name}": ${errorDetail(error)}`,
      error,
      pageNumber,
    );
  }
  if (!/^data:image\/png;base64,/i.test(dataUrl)) {
    throw wrap(
      "render",
      file,
      `PDF page ${page} of "${file.name}" produced no embeddable image.`,
      undefined,
      pageNumber,
    );
  }
  if (dataUrl.length > MAX_FABRIC_STRING_CHARS) {
    throw wrap(
      "render",
      file,
      `PDF page ${page} of "${file.name}" exceeds the embeddable image limit.`,
      undefined,
      pageNumber,
    );
  }
  try {
    const image = await fabric.FabricImage.fromURL(dataUrl);
    if (
      !Number.isFinite(image.width) ||
      !Number.isFinite(image.height) ||
      image.width <= 0 ||
      image.height <= 0
    ) {
      image.dispose();
      throw new Error("The embedded PDF page has no pixels.");
    }
    return image;
  } catch (error) {
    if (error instanceof PdfImportError) throw error;
    throw wrap(
      "render",
      file,
      `Could not embed PDF page ${page} of "${file.name}": ${errorDetail(error)}`,
      error,
      pageNumber,
    );
  }
};

const releaseCanvas = (canvas: HTMLCanvasElement | undefined): void => {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
};

/**
 * Render only the first page of a local PDF to a fresh canvas. The width is
 * the document's raster width, matching the PDF import behavior of the
 * original NiimBlue control. Nothing in the editor is touched here, so an
 * unreadable or over-limit PDF leaves the current draft and history intact.
 */
export const renderPdfFirstPage = async (
  file: File,
  labelWidth: number,
  options: PdfRenderOptions = {},
): Promise<HTMLCanvasElement> => {
  const width = Math.trunc(labelWidth);
  if (!Number.isFinite(labelWidth) || width < 1) {
    // Keep the file-type/size classification ahead of the label-width check
    // for refused files, matching the original quick-path behavior.
    if (!isPdfFile(file)) {
      throw wrap("unsupported", file, `Unsupported PDF type "${file.type || "(none)"}" for "${file.name}".`);
    }
    if (file.size > MAX_PDF_FILE_BYTES) {
      throw wrap(
        "too-large",
        file,
        `PDF file "${file.name}" is ${file.size} bytes, above the ${MAX_PDF_FILE_BYTES} byte limit.`,
      );
    }
    if (file.size <= 0) {
      throw wrap("decode", file, `PDF file "${file.name}" is empty.`);
    }
    throw dimensionsError(file, `Label width ${labelWidth} cannot receive a PDF page.`);
  }
  if (width > MAX_IMAGE_DIMENSION) {
    throw dimensionsError(file, `Label width ${width} is outside the supported PDF raster limit.`);
  }

  const bytes = await readPdfBytes(file);
  const loader = options.loader ?? loadBundledPdfJs;
  const baseUri = options.baseUri ?? globalThis.document.baseURI;
  const assets = pdfAssetUrls(baseUri);

  let pdfjs: PdfJs;
  try {
    pdfjs = await loader();
  } catch (error) {
    throw wrap("render", file, `Could not load the offline PDF renderer: ${errorDetail(error)}`, error);
  }

  pdfjs.GlobalWorkerOptions.workerSrc = assets.workerSrc;

  let watcher: PdfWorkerWatcher | undefined;
  let task: PdfLoadingTask | undefined;
  let pdf: PdfDocument | undefined;
  let page: PdfPage | undefined;
  try {
    // One dedicated worker per import. Watching its own port keeps the error
    // signal scoped to this file and cannot leak into another import.
    watcher = await startPdfWorker(pdfjs, file, "pdf-import");

    try {
      task = pdfjs.getDocument(documentParams(bytes, watcher.worker, assets));
      pdf = await task.promise;
    } catch (error) {
      if (isPasswordError(error)) {
        throw wrap("password", file, `PDF file "${file.name}" is password-protected.`, error);
      }
      throw wrap("decode", file, `Could not open PDF file "${file.name}": ${errorDetail(error)}`, error);
    }

    try {
      page = await pdf.getPage(1);
    } catch (error) {
      throw wrap("decode", file, `Could not read page 1 of "${file.name}": ${errorDetail(error)}`, error);
    }

    let baseViewport: PdfViewport;
    let viewport: PdfViewport;
    try {
      baseViewport = page.getViewport({ scale: 1 });
      if (!Number.isFinite(baseViewport.width) || baseViewport.width <= 0) {
        throw new Error(`Invalid page width ${baseViewport.width}.`);
      }
      viewport = page.getViewport({ scale: width / baseViewport.width });
    } catch (error) {
      throw wrap("decode", file, `Could not measure page 1 of "${file.name}": ${errorDetail(error)}`, error);
    }

    const height = Math.ceil(viewport.height);
    assertRasterFits(file, width, height);

    const canvas = globalThis.document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const commonAccess = trackCommonObjectAccess(page.commonObjs);
    try {
      try {
        await page.render({ canvas, viewport }).promise;
      } catch (error) {
        throw wrap("render", file, `Could not render page 1 of "${file.name}": ${errorDetail(error)}`, error);
      }
      // Check the decoded operator dependencies only after rendering has awaited
      // them, so the worker has had a chance to resolve every image object.
      const accessedCommonIds = commonAccess.stop();
      assertPageImagesDecoded(page, accessedCommonIds, file);
      // A strict inline image failure closes the operator list before its
      // dependency is stored, so it only appears on the worker port. Reject the
      // partial canvas before it can be inserted as a layer.
      assertPageStreamDecoded(watcher.errors, file);
      return canvas;
    } catch (error) {
      releaseCanvas(canvas);
      throw error;
    } finally {
      commonAccess.stop();
    }
  } finally {
    // PDFDocumentProxy has getPage()/cleanup() but no destroy(); the loading
    // task owns the transport, and this import's worker must be released on
    // success and on every failure path (including an open failure where pdf
    // is unset).
    watcher?.stop();
    try {
      page?.cleanup?.();
    } finally {
      try {
        await task?.destroy().catch(() => undefined);
      } finally {
        watcher?.worker.destroy();
      }
    }
  }
};

/**
 * Embed the rendered first page as an ordinary image layer. The canvas is
 * converted to a PNG data URL so library/JSON round trips keep the page
 * embedded without the source PDF or any network access.
 */
export const loadPdfFirstPageImage = async (
  file: File,
  labelWidth: number,
  options: PdfRenderOptions = {},
): Promise<fabric.FabricImage> => {
  const canvas = await renderPdfFirstPage(file, labelWidth, options);
  try {
    return await embedRenderedPage(canvas, file);
  } finally {
    releaseCanvas(canvas);
  }
};

/* ------------------------------------------------------------------------- */
/* Multi-page session                                                        */
/* ------------------------------------------------------------------------- */

export type PdfPagePlanEntry = { page: number; width: number; height: number };
export type PdfPageBatchPlan = { pages: PdfPagePlanEntry[]; totalPixels: number };

/**
 * One local PDF document opened for on-demand page preview and insertion.
 * Renders are serialized so the worker stream-error watcher always belongs
 * to the page currently being rasterized. Every method accepts an AbortSignal;
 * `close()` cancels active work, removes listeners, cleans page caches and
 * destroys the loading task and dedicated worker.
 */
export class PdfPageSession {
  private closed = false;
  private closing: Promise<void> | undefined;
  private tail: Promise<void> = Promise.resolve();
  private activeCancel: (() => void) | undefined;
  private readonly sizes = new Map<number, PdfViewport>();

  private constructor(
    readonly file: File,
    readonly numPages: number,
    private readonly pdf: PdfDocument,
    private readonly task: PdfLoadingTask,
    private readonly watcher: PdfWorkerWatcher,
  ) {}

  static async open(file: File, options: PdfRenderOptions = {}): Promise<PdfPageSession> {
    const bytes = await readPdfBytes(file);
    const loader = options.loader ?? loadBundledPdfJs;
    const baseUri = options.baseUri ?? globalThis.document.baseURI;
    const assets = pdfAssetUrls(baseUri);

    let pdfjs: PdfJs;
    try {
      pdfjs = await loader();
    } catch (error) {
      throw wrap("render", file, `Could not load the offline PDF renderer: ${errorDetail(error)}`, error);
    }
    pdfjs.GlobalWorkerOptions.workerSrc = assets.workerSrc;

    let watcher: PdfWorkerWatcher | undefined;
    let task: PdfLoadingTask | undefined;
    try {
      watcher = await startPdfWorker(pdfjs, file, "pdf-import-pages");
      let pdf: PdfDocument;
      try {
        task = pdfjs.getDocument(documentParams(bytes, watcher.worker, assets));
        pdf = await task.promise;
      } catch (error) {
        if (isPasswordError(error)) {
          throw wrap("password", file, `PDF file "${file.name}" is password-protected.`, error);
        }
        throw wrap("decode", file, `Could not open PDF file "${file.name}": ${errorDetail(error)}`, error);
      }
      const numPages = Number(pdf.numPages);
      if (!Number.isInteger(numPages) || numPages < 1) {
        throw wrap("decode", file, `PDF file "${file.name}" has no readable pages.`);
      }
      if (numPages > MAX_PDF_PAGE_COUNT) {
        throw wrap(
          "page-limit",
          file,
          `PDF file "${file.name}" has ${numPages} pages, above the ${MAX_PDF_PAGE_COUNT} page limit.`,
        );
      }
      return new PdfPageSession(file, numPages, pdf, task, watcher);
    } catch (error) {
      watcher?.stop();
      try {
        await task?.destroy().catch(() => undefined);
      } finally {
        try {
          watcher?.worker.destroy();
        } catch {
          // The worker may already have been destroyed after startup failure.
        }
      }
      throw error;
    }
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private assertPageNumber(pageNumber: number): void {
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > this.numPages) {
      throw wrap(
        "selection",
        this.file,
        `PDF page ${pageNumber} is outside the 1–${this.numPages} range of "${this.file.name}".`,
        undefined,
        Number.isInteger(pageNumber) ? pageNumber : undefined,
      );
    }
  }

  private enqueue<T>(
    signal: AbortSignal | undefined,
    job: (
      setCancel: (cancel: (() => void) | undefined) => void,
      isCancelled: () => boolean,
    ) => Promise<T>,
  ): Promise<T> {
    const run = async (): Promise<T> => {
      if (this.closed) throw new PdfRenderCancelledError("The PDF document was closed.");
      if (signal?.aborted) throw new PdfRenderCancelledError();
      let cancelled = false;
      let cancelJob: (() => void) | undefined;
      const cancel = () => {
        if (cancelled) return;
        cancelled = true;
        try {
          cancelJob?.();
        } catch {
          // Cancellation must not throw into the queue.
        }
      };
      const onAbort = () => cancel();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.activeCancel = cancel;
      try {
        return await job((nextCancel) => {
          cancelJob = nextCancel;
          if (cancelled) nextCancel?.();
        }, () => cancelled || this.closed || Boolean(signal?.aborted));
      } finally {
        signal?.removeEventListener("abort", onAbort);
        if (this.activeCancel === cancel) this.activeCancel = undefined;
      }
    };
    const result = this.tail.then(run, run);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  /** Read one page's base point dimensions without allocating pixels. */
  async getPageSize(
    pageNumber: number,
    options: PdfPageOperationOptions = {},
  ): Promise<PdfViewport> {
    this.assertPageNumber(pageNumber);
    const cached = this.sizes.get(pageNumber);
    if (cached) return { ...cached };
    const size = await this.enqueue(options.signal, async (_setCancel, isCancelled) => {
      if (isCancelled()) throw new PdfRenderCancelledError();
      let page: PdfPage;
      try {
        page = await this.pdf.getPage(pageNumber);
      } catch (error) {
        throw wrap(
          "decode",
          this.file,
          `Could not read page ${pageNumber} of "${this.file.name}": ${errorDetail(error)}`,
          error,
          pageNumber,
        );
      }
      try {
        if (isCancelled()) throw new PdfRenderCancelledError();
        let base: PdfViewport;
        try {
          base = page.getViewport({ scale: 1 });
        } catch (error) {
          throw wrap(
            "decode",
            this.file,
            `Could not measure page ${pageNumber} of "${this.file.name}": ${errorDetail(error)}`,
            error,
            pageNumber,
          );
        }
        if (
          !Number.isFinite(base.width) ||
          !Number.isFinite(base.height) ||
          base.width <= 0 ||
          base.height <= 0
        ) {
          throw wrap(
            "decode",
            this.file,
            `PDF page ${pageNumber} of "${this.file.name}" has invalid dimensions (${base.width} × ${base.height}).`,
            undefined,
            pageNumber,
          );
        }
        return { width: base.width, height: base.height };
      } finally {
        try {
          page.cleanup?.();
        } catch {
          // Releasing a measured placeholder page is best effort.
        }
      }
    });
    if (!this.closed) this.sizes.set(pageNumber, size);
    return { ...size };
  }

  private async renderInto(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    targetWidth: number,
    options: PdfPageOperationOptions,
  ): Promise<PdfViewport> {
    const width = Math.trunc(targetWidth);
    if (!Number.isFinite(targetWidth) || width < 1) {
      throw dimensionsError(
        this.file,
        `Label width ${targetWidth} cannot receive PDF page ${pageNumber}.`,
        pageNumber,
      );
    }
    if (width > MAX_IMAGE_DIMENSION) {
      throw dimensionsError(
        this.file,
        `Label width ${width} is outside the supported PDF raster limit.`,
        pageNumber,
      );
    }
    return this.enqueue(options.signal, async (setCancel, isCancelled) => {
      this.assertPageNumber(pageNumber);
      if (isCancelled()) throw new PdfRenderCancelledError();
      let page: PdfPage;
      try {
        page = await this.pdf.getPage(pageNumber);
      } catch (error) {
        throw wrap(
          "decode",
          this.file,
          `Could not read page ${pageNumber} of "${this.file.name}": ${errorDetail(error)}`,
          error,
          pageNumber,
        );
      }
      let assigned = false;
      let commonAccess: CommonObjectAccess | undefined;
      try {
        if (isCancelled()) throw new PdfRenderCancelledError();
        let viewport: PdfViewport;
        try {
          const base = page.getViewport({ scale: 1 });
          if (
            !Number.isFinite(base.width) ||
            !Number.isFinite(base.height) ||
            base.width <= 0 ||
            base.height <= 0
          ) {
            throw new Error(`Invalid page dimensions ${base.width} × ${base.height}.`);
          }
          viewport = page.getViewport({ scale: width / base.width });
        } catch (error) {
          throw wrap(
            "decode",
            this.file,
            `Could not measure page ${pageNumber} of "${this.file.name}": ${errorDetail(error)}`,
            error,
            pageNumber,
          );
        }
        const height = Math.ceil(viewport.height);
        assertRasterFits(this.file, width, height, pageNumber);
        if (isCancelled()) throw new PdfRenderCancelledError();

        canvas.width = width;
        canvas.height = height;
        assigned = true;
        this.watcher.errors.length = 0;
        commonAccess = trackCommonObjectAccess(page.commonObjs);
        let renderTask: PdfRenderTask;
        try {
          renderTask = page.render({ canvas, viewport });
        } catch (error) {
          throw wrap(
            "render",
            this.file,
            `Could not render page ${pageNumber} of "${this.file.name}": ${errorDetail(error)}`,
            error,
            pageNumber,
          );
        }
        setCancel(() => {
          renderTask.cancel?.();
        });
        try {
          await renderTask.promise;
        } catch (error) {
          if (isCancelled()) throw new PdfRenderCancelledError();
          throw wrap(
            "render",
            this.file,
            `Could not render page ${pageNumber} of "${this.file.name}": ${errorDetail(error)}`,
            error,
            pageNumber,
          );
        }
        if (isCancelled()) throw new PdfRenderCancelledError();
        // Check the decoded operator dependencies only after rendering has
        // awaited them; then inspect worker stream errors before returning.
        const accessedCommonIds = commonAccess.stop();
        assertPageImagesDecoded(page, accessedCommonIds, this.file, pageNumber);
        assertPageStreamDecoded(this.watcher.errors, this.file, pageNumber);
        return { width, height };
      } catch (error) {
        if (assigned) releaseCanvas(canvas);
        throw error;
      } finally {
        commonAccess?.stop();
        try {
          page.cleanup?.();
        } catch {
          // Best-effort release of page caches after each render.
        }
        this.watcher.errors.length = 0;
        setCancel(undefined);
      }
    });
  }

  /** Render a page at an exact raster width into a caller-owned canvas.
   *  Canvas dimensions are assigned only after all size and pixel limits pass. */
  async renderPageToCanvas(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    targetWidth: number,
    options: PdfPageOperationOptions = {},
  ): Promise<PdfViewport> {
    return this.renderInto(pageNumber, canvas, targetWidth, options);
  }

  /** Render a page into a fresh canvas. Callers own releasing it (set both
   *  dimensions to zero) when finished. */
  async renderPageCanvas(
    pageNumber: number,
    targetWidth: number,
    options: PdfPageOperationOptions = {},
  ): Promise<HTMLCanvasElement> {
    const canvas = globalThis.document.createElement("canvas");
    try {
      await this.renderInto(pageNumber, canvas, targetWidth, options);
      return canvas;
    } catch (error) {
      releaseCanvas(canvas);
      throw error;
    }
  }

  /** Render and embed one page as an ordinary Fabric image layer. */
  async loadPageImage(
    pageNumber: number,
    targetWidth: number,
    options: PdfPageOperationOptions = {},
  ): Promise<fabric.FabricImage> {
    const canvas = await this.renderPageCanvas(pageNumber, targetWidth, options);
    try {
      return await embedRenderedPage(canvas, this.file, pageNumber);
    } finally {
      releaseCanvas(canvas);
    }
  }

  async close(): Promise<void> {
    if (this.closed) {
      if (this.closing) await this.closing;
      return;
    }
    this.closed = true;
    this.activeCancel?.();
    this.closing = (async () => {
      await this.tail.catch(() => undefined);
      this.watcher.stop();
      try {
        await Promise.resolve(this.pdf.cleanup?.()).catch(() => undefined);
      } catch {
        // PDFDocumentProxy cleanup is best effort during teardown.
      }
      try {
        await this.task.destroy().catch(() => undefined);
      } finally {
        this.watcher.worker.destroy();
        this.sizes.clear();
      }
    })();
    await this.closing;
  }
}

export const openPdfSession = (
  file: File,
  options: PdfRenderOptions = {},
): Promise<PdfPageSession> => PdfPageSession.open(file, options);

/**
 * Validate a complete page selection before any insertion canvas is allocated.
 * Pages are normalized into source order; the returned plan carries the exact
 * rasters to render and the cumulative pixel total.
 */
export const planPdfPageBatch = async (
  session: PdfPageSession,
  pages: readonly number[],
  targetWidth: number,
  options: PdfPageOperationOptions = {},
): Promise<PdfPageBatchPlan> => {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw wrap("selection", session.file, `No PDF pages were selected for "${session.file.name}".`);
  }
  const width = Math.trunc(targetWidth);
  if (!Number.isFinite(targetWidth) || width < 1) {
    throw dimensionsError(session.file, `Label width ${targetWidth} cannot receive PDF pages.`);
  }
  if (width > MAX_IMAGE_DIMENSION) {
    throw dimensionsError(session.file, `Label width ${width} is outside the supported PDF raster limit.`);
  }
  for (const page of pages) {
    if (!Number.isInteger(page) || page < 1 || page > session.numPages) {
      throw wrap(
        "selection",
        session.file,
        `PDF page ${page} is outside the 1–${session.numPages} range of "${session.file.name}".`,
        undefined,
        Number.isInteger(page) ? page : undefined,
      );
    }
  }
  const ordered = [...new Set(pages)].sort((left, right) => left - right);
  if (ordered.length > MAX_PDF_SELECTED_PAGES) {
    throw wrap(
      "selection-limit",
      session.file,
      `Selected ${ordered.length} PDF pages, above the ${MAX_PDF_SELECTED_PAGES} page limit.`,
    );
  }
  const plan: PdfPagePlanEntry[] = [];
  let totalPixels = 0;
  for (const page of ordered) {
    if (options.signal?.aborted) throw new PdfRenderCancelledError();
    const size = await session.getPageSize(page, options);
    if (options.signal?.aborted) throw new PdfRenderCancelledError();
    const height = Math.ceil(size.height * (width / size.width));
    assertRasterFits(session.file, width, height, page);
    totalPixels += width * height;
    if (totalPixels > MAX_PDF_SELECTED_PIXELS) {
      throw wrap(
        "batch-limit",
        session.file,
        `Selected PDF pages exceed the ${MAX_PDF_SELECTED_PIXELS.toLocaleString()} pixel limit.`,
      );
    }
    plan.push({ page, width, height });
  }
  if (options.signal?.aborted) throw new PdfRenderCancelledError();
  return { pages: plan, totalPixels };
};
