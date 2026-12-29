// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { deflateSync } from "node:zlib";
import * as fabric from "fabric";
import {
  MAX_IMAGE_DIMENSION,
  MAX_PDF_DECOMPRESSED_BYTES,
  MAX_PDF_PAGE_COUNT,
  MAX_PDF_SELECTED_PAGES,
  MAX_PDF_SELECTED_PIXELS,
  MAX_PDF_FILE_BYTES,
} from "$/utils/import_safety";
import {
  PdfImportError,
  PdfRenderCancelledError,
  loadPdfFirstPageImage,
  openPdfSession,
  pdfImportNoticeFromError,
  planPdfPageBatch,
  renderPdfFirstPage,
  type PdfJs,
} from "$/utils/pdf_import";

const pdfFile = (name = "sample.pdf", bytes = [37, 80, 68, 70, 45], type = "application/pdf"): File => {
  const data = Uint8Array.from(bytes);
  return {
    name,
    size: Math.max(data.length, 4),
    type,
    arrayBuffer: async () => data.slice().buffer,
  } as unknown as File;
};

const pdfError = (name: string) => Object.assign(new Error(name), { name });

type FakePageConfig = {
  width?: number;
  height?: number;
  renderError?: Error;
  imageFailures?: string[];
  commonImageFailures?: string[];
  imageObjects?: Array<[string, unknown]>;
  workerMessages?: unknown[];
  defer?: { promise: Promise<void>; cancel?: () => void };
  onRender?: (params: { canvas: HTMLCanvasElement; viewport: { width: number; height: number } }) => void;
};

function fakePdfJs(config: {
  pages?: Record<number, FakePageConfig>;
  numPages?: number;
  openError?: unknown;
  workerError?: unknown;
  omitNumPages?: boolean;
} = {}) {
  const pageConfigs = config.pages ?? {};
  const numPages = config.numPages ?? 2;
  const state = {
    params: undefined as Record<string, unknown> | undefined,
    getPage: [] as number[],
    render: [] as { page: number; width: number; height: number; viewportWidth: number }[],
    cleanup: 0,
    taskDestroyed: 0,
    workerCreated: 0,
    workerDestroyed: 0,
    pdfCleanup: 0,
  };
  const workerListeners = new Set<(event: { data: unknown }) => void>();
  const worker = {
    promise: config.workerError ? Promise.reject(config.workerError) : Promise.resolve(),
    port: {
      addEventListener: (_type: "message", listener: (event: { data: unknown }) => void) => {
        workerListeners.add(listener);
      },
      removeEventListener: (_type: "message", listener: (event: { data: unknown }) => void) => {
        workerListeners.delete(listener);
      },
    },
    destroy: vi.fn(() => { state.workerDestroyed++; }),
  };
  // One shared store for the whole document, matching PDF.js's commonObjs.
  const commonObjs = new Map<string, unknown>();
  const makePage = (pageNumber: number) => {
    const pageConfig = pageConfigs[pageNumber] ?? {};
    const objs = new Map<string, unknown>();
    return {
      getViewport: vi.fn(({ scale }: { scale: number }) => ({
        width: (pageConfig.width ?? 200) * scale,
        height: (pageConfig.height ?? 100) * scale,
      })),
      render: vi.fn(({ canvas, viewport }: { canvas: HTMLCanvasElement; viewport: { width: number; height: number } }) => {
        state.render.push({ page: pageNumber, width: canvas.width, height: canvas.height, viewportWidth: viewport.width });
        pageConfig.onRender?.({ canvas, viewport });
        for (const [objId, data] of pageConfig.imageObjects ?? []) objs.set(objId, data);
        for (const objId of pageConfig.imageFailures ?? []) objs.set(objId, null);
        for (const objId of pageConfig.commonImageFailures ?? []) commonObjs.set(objId, null);
        // The real display layer reads every operator-list dependency from the
        // shared store while rendering, even when its resolved value is null.
        for (const objId of pageConfig.commonImageFailures ?? []) commonObjs.get(objId);
        for (const data of pageConfig.workerMessages ?? []) {
          for (const listener of [...workerListeners]) listener({ data });
        }
        if (pageConfig.defer) {
          return {
            promise: pageConfig.defer.promise,
            ...(pageConfig.defer.cancel ? { cancel: pageConfig.defer.cancel } : {}),
          };
        }
        return pageConfig.renderError
          ? { promise: Promise.reject(pageConfig.renderError) }
          : { promise: Promise.resolve() };
      }),
      objs,
      commonObjs,
      cleanup: vi.fn(() => { state.cleanup++; }),
    };
  };
  const pdf = {
    get numPages() { return numPages; },
    getPage: vi.fn(async (pageNumber: number) => {
      state.getPage.push(pageNumber);
      return makePage(pageNumber);
    }),
    cleanup: vi.fn(async () => { state.pdfCleanup++; }),
  };
  if (config.omitNumPages) {
    // Model a malformed proxy without a usable page count.
    Object.defineProperty(pdf, "numPages", { value: undefined });
  }
  const task = {
    promise: config.openError ? Promise.reject(config.openError) : Promise.resolve(pdf),
    destroy: vi.fn(async () => { state.taskDestroyed++; }),
  };
  const PDFWorker = class {
    promise = worker.promise;
    port = worker.port;
    destroy = worker.destroy;
    constructor() { state.workerCreated++; }
  } as unknown as PdfJs["PDFWorker"];
  const pdfjs: PdfJs = {
    GlobalWorkerOptions: { workerSrc: "" },
    PDFWorker,
    getDocument: vi.fn((params: Record<string, unknown>) => {
      state.params = params;
      return task;
    }),
  };
  const loader = vi.fn(async () => pdfjs);
  return { pdfjs, loader, pdf, task, state, workerListeners };
}

const base = "https://example.test/deck/";

const rawPdfWithStreams = (
  streams: Array<{ dictionary: string; data: Uint8Array; directLength?: boolean }>,
): File => {
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  streams.forEach((stream, index) => {
    const length = stream.directLength === false ? "9 0 R" : String(stream.data.byteLength);
    chunks.push(Buffer.from(`${index + 1} 0 obj\n<< /Length ${length} ${stream.dictionary} >>\nstream\n`));
    chunks.push(Buffer.from(stream.data));
    chunks.push(Buffer.from("\nendstream\nendobj\n"));
  });
  chunks.push(Buffer.from("%%EOF\n"));
  return pdfFile("multi-stream.pdf", [...Buffer.concat(chunks)]);
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("multi-page PDF session", () => {
  it("rejects unsupported, oversized and decompression-bomb files before loading PDF.js", async () => {
    const { loader } = fakePdfJs();
    await expect(openPdfSession(pdfFile("notes.txt", [37, 80, 68, 70, 45], "text/plain"), { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "unsupported" });

    const huge = { name: "huge.pdf", size: MAX_PDF_FILE_BYTES + 1, type: "application/pdf" } as File;
    await expect(openPdfSession(huge, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "too-large" });

    const compressed = deflateSync(Buffer.alloc(MAX_PDF_DECOMPRESSED_BYTES + 4096));
    const bombBytes = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF\n"),
    ]);
    const bomb = pdfFile("bomb.pdf", [...bombBytes]);
    await expect(openPdfSession(bomb, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "expanded", fileName: "bomb.pdf" });
    await expect(renderPdfFirstPage(bomb, 240, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "expanded", fileName: "bomb.pdf" });
    expect(loader).not.toHaveBeenCalled();
  });

  it("accepts a small valid Flate stream and passes bundled PDF.js safety options", async () => {
    const compressed = deflateSync(Buffer.from("q Q"));
    const smallBytes = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF\n"),
    ]);
    const { loader, state } = fakePdfJs({ pages: { 1: { width: 480, height: 192 } } });
    const session = await openPdfSession(pdfFile("small-flate.pdf", [...smallBytes]), {
      loader,
      baseUri: base,
    });
    expect(state.params).toMatchObject({
      cMapUrl: `${base}pdfjs/cmaps/`,
      standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
      wasmUrl: `${base}pdfjs/wasm/`,
      iccUrl: `${base}pdfjs/iccs/`,
      useWasm: false,
      stopAtErrors: true,
      maxImageSize: 50_000_000,
      canvasMaxAreaInBytes: 200_000_000,
    });
    await session.close();
  });

  it("inspects each stream's own dictionary and counts cumulative Flate expansions", async () => {
    const first = deflateSync(Buffer.from("q Q"));
    const bomb = deflateSync(Buffer.alloc(MAX_PDF_DECOMPRESSED_BYTES + 4096));
    const otherFilter = rawPdfWithStreams([
      { dictionary: "/Filter /ASCII85Decode", data: Uint8Array.from(Buffer.from("abc~>")) },
      { dictionary: "/Filter /FlateDecode", data: Uint8Array.from(bomb) },
    ]);
    const { loader } = fakePdfJs();
    await expect(openPdfSession(otherFilter, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "expanded", fileName: "multi-stream.pdf" });
    await expect(renderPdfFirstPage(otherFilter, 240, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "expanded", fileName: "multi-stream.pdf" });
    expect(loader).not.toHaveBeenCalled();

    // Two streams under the per-file budget still fail together once their
    // cumulative decompressed payload crosses the limit.
    const half = deflateSync(Buffer.alloc(40 * 1024 * 1024));
    const cumulative = rawPdfWithStreams([
      { dictionary: "/Filter /FlateDecode", data: Uint8Array.from(half) },
      { dictionary: "/Filter /FlateDecode", data: Uint8Array.from(half) },
    ]);
    await expect(openPdfSession(cumulative, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "expanded", fileName: "multi-stream.pdf" });
    expect(loader).not.toHaveBeenCalled();

    // A normal multi-stream PDF with two independent Flate streams is accepted
    // and both streams are counted correctly.
    const small = rawPdfWithStreams([
      { dictionary: "/Filter /FlateDecode", data: Uint8Array.from(first) },
      { dictionary: "/Filter[/FlateDecode]", data: Uint8Array.from(deflateSync(Buffer.from("q 1 0 0 1 0 0 cm Q"))) },
    ]);
    const session = await openPdfSession(small, { loader, baseUri: base });
    await session.close();

    // Old-style non-Flate or compound filters stay with PDF.js validation, and
    // an indirect Length still falls back to the real endstream marker.
    const legacy = rawPdfWithStreams([
      { dictionary: "/Filter /DCTDecode", data: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]) },
      { dictionary: "/Filter [/ASCII85Decode /FlateDecode]", data: Uint8Array.from(first) },
    ]);
    const legacySession = await openPdfSession(legacy, { loader, baseUri: base });
    await legacySession.close();
    const indirectLength = rawPdfWithStreams([
      { dictionary: "/Filter /FlateDecode", data: Uint8Array.from(first), directLength: false },
    ]);
    const indirectSession = await openPdfSession(indirectLength, { loader, baseUri: base });
    await indirectSession.close();
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it("keeps the page number on notices from proxied or detached import errors", () => {
    const original = new PdfImportError("decode", "damaged.pdf", "damaged", undefined, 2);
    expect(pdfImportNoticeFromError(new Proxy(original, {}), "damaged.pdf"))
      .toEqual({ code: "decode", fileName: "damaged.pdf", page: 2 });
    const detached = Object.assign(Object.create(null), {
      name: "PdfImportError",
      code: "render",
      fileName: "damaged.pdf",
      page: 3,
    });
    expect(pdfImportNoticeFromError(detached, "fallback.pdf"))
      .toEqual({ code: "render", fileName: "damaged.pdf", page: 3 });
    expect(pdfImportNoticeFromError(new PdfRenderCancelledError(), "damaged.pdf")).toBeNull();
    expect(pdfImportNoticeFromError(new Error("unexpected"), "fallback.pdf"))
      .toEqual({ code: "render", fileName: "fallback.pdf" });
  });

  it("measures and renders a requested page at the exact label width, then releases it", async () => {
    const { loader, pdf, state, workerListeners } = fakePdfJs({
      numPages: 2,
      pages: {
        1: { width: 480, height: 192 },
        2: { width: 240, height: 240 },
      },
    });
    const session = await openPdfSession(pdfFile("two-pages.pdf"), { loader, baseUri: base });
    expect(session.numPages).toBe(2);
    expect(state.params?.worker).toBeDefined();
    expect(await session.getPageSize(2)).toEqual({ width: 240, height: 240 });
    expect(await session.getPageSize(2)).toEqual({ width: 240, height: 240 });
    expect(pdf.getPage).toHaveBeenCalledTimes(1);

    const canvas = document.createElement("canvas");
    await session.renderPageToCanvas(2, canvas, 480);
    expect(state.getPage).toEqual([2, 2]);
    expect(state.render).toEqual([{ page: 2, width: 480, height: 480, viewportWidth: 480 }]);
    expect([canvas.width, canvas.height]).toEqual([480, 480]);
    expect(state.cleanup).toBeGreaterThanOrEqual(2);
    expect(workerListeners.size).toBe(1);

    await session.close();
    expect(state.pdfCleanup).toBe(1);
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerCreated).toBe(1);
    expect(state.workerDestroyed).toBe(1);
    expect(workerListeners.size).toBe(0);
  });

  it("refuses oversized rasters before assigning canvas dimensions or starting a render", async () => {
    const { loader, state } = fakePdfJs({
      numPages: 1,
      pages: { 1: { width: 100, height: 100 } },
    });
    const session = await openPdfSession(pdfFile("poster.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");
    canvas.width = 7;
    canvas.height = 7;

    await expect(session.renderPageToCanvas(1, canvas, 10000))
      .rejects.toMatchObject({ code: "dimensions", page: 1 });
    expect(state.render).toHaveLength(0);
    expect([canvas.width, canvas.height]).toEqual([7, 7]);

    await expect(session.renderPageToCanvas(1, canvas, MAX_IMAGE_DIMENSION + 1))
      .rejects.toMatchObject({ code: "dimensions", page: 1 });
    expect(state.render).toHaveLength(0);
    await expect(session.renderPageToCanvas(2, canvas, 100))
      .rejects.toMatchObject({ code: "selection", page: 2 });
    await session.close();
  });

  it("keeps F08 page image failures and worker stream errors tied to page 2", async () => {
    const { loader, state, workerListeners } = fakePdfJs({
      numPages: 2,
      pages: {
        1: { width: 480, height: 192 },
        2: { width: 480, height: 192, imageFailures: ["img_p1_1"] },
      },
    });
    const session = await openPdfSession(pdfFile("damaged-page2.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");
    await expect(session.renderPageToCanvas(2, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 2, fileName: "damaged-page2.pdf" });
    // The partial page never leaves drawable dimensions behind.
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    await expect(session.renderPageToCanvas(2, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 2 });

    // Page 1 still renders cleanly after page 2 fails.
    await expect(session.renderPageToCanvas(1, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    expect(workerListeners.size).toBe(1);
    await session.close();
    expect(state.workerDestroyed).toBe(1);
  });

  it("blames a shared damaged common image only on pages that actually depend on it", async () => {
    const shared = "g_shared_img_1";
    const { loader } = fakePdfJs({
      numPages: 3,
      pages: {
        1: { width: 480, height: 192, commonImageFailures: [shared] },
        2: { width: 480, height: 192, commonImageFailures: [shared] },
        3: { width: 480, height: 192 },
      },
    });
    const session = await openPdfSession(pdfFile("shared-damaged.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");

    await expect(session.renderPageToCanvas(1, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 1, fileName: "shared-damaged.pdf" });
    await expect(session.renderPageToCanvas(2, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 2, fileName: "shared-damaged.pdf" });
    // The third page has no dependency on the failed shared image: the null
    // left in commonObjs by pages 1 and 2 must not leak into this page.
    await expect(session.renderPageToCanvas(3, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    await session.close();

    const stillShared = fakePdfJs({
      numPages: 3,
      pages: {
        1: { width: 480, height: 192, commonImageFailures: [shared] },
        2: { width: 480, height: 192, commonImageFailures: [shared] },
        3: { width: 480, height: 192, commonImageFailures: [shared] },
      },
    });
    const allThree = await openPdfSession(pdfFile("shared-all.pdf"), { loader: stillShared.loader, baseUri: base });
    const canvas2 = document.createElement("canvas");
    await expect(allThree.renderPageToCanvas(1, canvas2, 240)).rejects.toMatchObject({ code: "decode", page: 1 });
    await expect(allThree.renderPageToCanvas(2, canvas2, 240)).rejects.toMatchObject({ code: "decode", page: 2 });
    await expect(allThree.renderPageToCanvas(3, canvas2, 240)).rejects.toMatchObject({ code: "decode", page: 3 });
    await allThree.close();
  });

  it("treats an inline worker stream error as a page decode failure and ignores normal closes", async () => {
    const reason = new Error('Unable to decode inline image: "no frame data found".');
    const { loader, state } = fakePdfJs({
      numPages: 2,
      pages: {
        1: { width: 480, height: 192, workerMessages: [{ stream: 3, streamId: 1 }, { stream: 4, chunk: {} }] },
        2: { width: 480, height: 192, workerMessages: [{ stream: 5, reason }] },
      },
    });
    const session = await openPdfSession(pdfFile("inline-page2.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");
    await expect(session.renderPageToCanvas(2, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 2 });
    await expect(session.renderPageToCanvas(1, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    expect(canvas.width).toBe(240);
    expect(state.cleanup).toBeGreaterThanOrEqual(2);
    await session.close();
  });

  it("still renders a genuinely blank page while rejecting a damaged one", async () => {
    const { loader } = fakePdfJs({
      numPages: 2,
      pages: {
        1: { width: 480, height: 192 },
        2: { width: 480, height: 192 },
      },
    });
    const session = await openPdfSession(pdfFile("blank-page2.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");
    await expect(session.renderPageToCanvas(2, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
    await session.close();
  });

  it("cancels an in-flight page render, clears its canvas and keeps later work usable", async () => {
    let rejectDeferred!: (error: Error) => void;
    let cancelCalls = 0;
    const deferred = new Promise<void>((_resolve, reject) => {
      rejectDeferred = reject;
    });
    const { loader, state } = fakePdfJs({
      numPages: 2,
      pages: {
        1: { width: 480, height: 192 },
        2: {
          width: 480, height: 192,
          defer: {
            promise: deferred,
            cancel: () => {
              cancelCalls++;
              rejectDeferred(new Error("late failure"));
            },
          },
        },
      },
    });
    const session = await openPdfSession(pdfFile("slow.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");
    const controller = new AbortController();
    const pending = session.renderPageToCanvas(2, canvas, 240, { signal: controller.signal });
    await vi.waitFor(() => expect(state.render).toHaveLength(1));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(PdfRenderCancelledError);
    expect(cancelCalls).toBe(1);
    expect([canvas.width, canvas.height]).toEqual([0, 0]);

    // The late failure of the cancelled task arrives after a new page renders
    // and must not poison it.
    await expect(session.renderPageToCanvas(1, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    await session.close();
  });

  it("closes an active session immediately on cancellation and destroys its worker", async () => {
    let rejectDeferred!: (error: Error) => void;
    let cancelCalls = 0;
    const deferred = new Promise<void>((_resolve, reject) => {
      rejectDeferred = reject;
    });
    const { loader, state } = fakePdfJs({
      numPages: 1,
      pages: {
        1: {
          width: 480, height: 192,
          defer: {
            promise: deferred,
            cancel: () => {
              cancelCalls++;
              rejectDeferred(new Error("cancelled"));
            },
          },
        },
      },
    });
    const session = await openPdfSession(pdfFile("close-while-rendering.pdf"), { loader, baseUri: base });
    const canvas = document.createElement("canvas");
    const pending = session.renderPageToCanvas(1, canvas, 240);
    await vi.waitFor(() => expect(state.render).toHaveLength(1));
    await session.close();
    await expect(pending).rejects.toBeInstanceOf(PdfRenderCancelledError);
    expect(cancelCalls).toBe(1);
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerDestroyed).toBe(1);
    // Closing twice is idempotent.
    await session.close();
    expect(state.workerDestroyed).toBe(1);
  });

  it("embeds a rendered page as one image and does not embed on decode failure", async () => {
    const { loader } = fakePdfJs({
      numPages: 2,
      pages: {
        1: { width: 480, height: 192 },
        2: { width: 480, height: 192, imageFailures: ["img_p1_1"] },
      },
    });
    const session = await openPdfSession(pdfFile("embed.pdf"), { loader, baseUri: base });
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    const image = { width: 240, height: 96, dispose: vi.fn() } as unknown as fabric.FabricImage;
    const fromURL = vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValue(image);
    await expect(session.loadPageImage(1, 240)).resolves.toBe(image);
    expect(fromURL).toHaveBeenCalledWith("data:image/png;base64,AAAA");

    fromURL.mockClear();
    await expect(session.loadPageImage(2, 240)).rejects.toMatchObject({ code: "decode", page: 2 });
    expect(fromURL).not.toHaveBeenCalled();
    await session.close();
  });

  it("rejects documents above the page-count limit and cleans up on open failures", async () => {
    const { loader, state } = fakePdfJs({ numPages: MAX_PDF_PAGE_COUNT + 1 });
    await expect(openPdfSession(pdfFile("many.pdf"), { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "page-limit" });
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerDestroyed).toBe(1);

    const locked = fakePdfJs({ openError: pdfError("PasswordException") });
    await expect(openPdfSession(pdfFile("locked.pdf"), { loader: locked.loader, baseUri: base }))
      .rejects.toMatchObject({ code: "password" });
    expect(locked.state.taskDestroyed).toBe(1);
    expect(locked.state.workerDestroyed).toBe(1);

    const workerFailure = fakePdfJs({ workerError: new Error("no worker") });
    await expect(openPdfSession(pdfFile("worker.pdf"), { loader: workerFailure.loader, baseUri: base }))
      .rejects.toMatchObject({ code: "render" });
    expect(workerFailure.state.params).toBeUndefined();
    expect(workerFailure.state.workerDestroyed).toBe(1);
  });

  it("keeps close of a bad page and existing first-page embedding API intact", async () => {
    const { loader, state } = fakePdfJs({ pages: { 1: { width: 480, height: 192 } } });
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    vi.spyOn(fabric.FabricImage, "fromURL").mockRejectedValue(new Error("invalid PNG"));
    await expect(loadPdfFirstPageImage(pdfFile(), 240, { loader, baseUri: base }))
      .rejects.toMatchObject({ code: "render", fileName: "sample.pdf" });
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerDestroyed).toBe(1);
  });
});

describe("PDF page batch planning", () => {
  const openWith = async (pages: Record<number, FakePageConfig>, numPages = 2) => {
    const fake = fakePdfJs({ pages, numPages });
    const session = await openPdfSession(pdfFile("plan.pdf"), { loader: fake.loader, baseUri: base });
    return { fake, session };
  };

  it("normalizes a selection into source order with exact dimensions", async () => {
    const { fake, session } = await openWith({
      1: { width: 480, height: 192 },
      2: { width: 300, height: 600 },
      3: { width: 100, height: 100 },
    }, 3);
    const plan = await planPdfPageBatch(session, [3, 1, 2, 1], 240);
    expect(plan.pages).toEqual([
      { page: 1, width: 240, height: 96 },
      { page: 2, width: 240, height: 480 },
      { page: 3, width: 240, height: 240 },
    ]);
    expect(plan.totalPixels).toBe(240 * 96 + 240 * 480 + 240 * 240);
    expect(fake.state.render).toHaveLength(0);
    await session.close();
  });

  it("rejects empty, out-of-range and over-limit selections before rendering", async () => {
    const { fake, session } = await openWith({ 1: { width: 480, height: 192 } }, 2);
    await expect(planPdfPageBatch(session, [], 240)).rejects.toMatchObject({ code: "selection" });
    await expect(planPdfPageBatch(session, [0], 240)).rejects.toMatchObject({ code: "selection", page: 0 });
    await expect(planPdfPageBatch(session, [3], 240)).rejects.toMatchObject({ code: "selection", page: 3 });
    const tooMany = Array.from({ length: MAX_PDF_SELECTED_PAGES + 1 }, (_, index) => index + 1);
    const big = await openWith({ 1: { width: 10, height: 10 } }, MAX_PDF_SELECTED_PAGES + 2);
    await expect(planPdfPageBatch(big.session, tooMany, 10)).rejects.toMatchObject({ code: "selection-limit" });
    expect(big.fake.state.render).toHaveLength(0);
    await big.session.close();
    await session.close();
  });

  it("checks single-page and cumulative pixel budgets before allocating page canvases", async () => {
    const { fake, session } = await openWith({
      1: { width: 6000, height: 5000 },
      2: { width: 6000, height: 5000 },
    });
    await expect(planPdfPageBatch(session, [1, 2], 6000)).rejects.toMatchObject({
      code: "batch-limit",
      fileName: "plan.pdf",
    });
    expect(fake.state.render).toHaveLength(0);

    const single = await openWith({ 1: { width: 100, height: 100 } }, 1);
    await expect(planPdfPageBatch(single.session, [1], 10000)).rejects.toMatchObject({
      code: "dimensions",
      page: 1,
    });
    expect(single.fake.state.render).toHaveLength(0);
    expect(MAX_PDF_SELECTED_PIXELS).toBe(50_000_000);
    await session.close();
    await single.session.close();
  });

  it("stops planning when the signal is aborted and surfaces the cancellation", async () => {
    const { session } = await openWith({ 1: { width: 480, height: 192 } }, 2);
    const controller = new AbortController();
    controller.abort();
    await expect(planPdfPageBatch(session, [1], 240, { signal: controller.signal }))
      .rejects.toBeInstanceOf(PdfRenderCancelledError);
    await session.close();
  });
});
