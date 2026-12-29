// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import { MAX_IMAGE_DIMENSION, MAX_PDF_FILE_BYTES } from "$/utils/import_safety";
import {
  PdfImportError,
  loadPdfFirstPageImage,
  pdfAssetUrls,
  renderPdfFirstPage,
  type PdfImportErrorCode,
  type PdfJs,
} from "$/utils/pdf_import";
import { pdfImportText } from "$/locale/pdf_import";

const pdfFile = (name = "sample.pdf", size = 4, type = "application/pdf"): File => ({
  name,
  size,
  type,
  arrayBuffer: async () => new Uint8Array([37, 80, 68, 70, 45]).buffer,
}) as unknown as File;

const pdfError = (name: string) => Object.assign(new Error(name), { name });

function fakePdf(options: {
  width?: number;
  height?: number;
  openError?: unknown;
  pageError?: unknown;
  renderError?: unknown;
  /** Image dependencies the bundled worker would resolve with null. */
  imageFailures?: string[];
  /** Globally cached image dependencies resolved with null. */
  commonImageFailures?: string[];
  /** Successfully decoded page image dependencies. */
  imageObjects?: Array<[string, unknown]>;
  /** Raw messages the worker port emits while the first page renders. */
  workerMessages?: unknown[];
  /** Worker startup failure before a document can be opened. */
  workerError?: unknown;
} = {}) {
  const state: {
    params?: Record<string, unknown>;
    getPage: number[];
    render?: { width: number; height: number; viewportWidth: number };
    cleanup: number;
    taskDestroyed: number;
    workerCreated: number;
    workerDestroyed: number;
  } = { getPage: [], cleanup: 0, taskDestroyed: 0, workerCreated: 0, workerDestroyed: 0 };
  const workerListeners = new Set<(event: { data: unknown }) => void>();
  const worker = {
    promise: options.workerError ? Promise.reject(options.workerError) : Promise.resolve(),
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
  const objs = new Map<string, unknown>();
  const commonObjs = new Map<string, unknown>();
  const page = {
    getViewport: vi.fn(({ scale }: { scale: number }) => ({
      width: (options.width ?? 200) * scale,
      height: (options.height ?? 100) * scale,
    })),
    render: vi.fn(({ canvas, viewport }: { canvas: HTMLCanvasElement; viewport: { width: number; height: number } }) => {
      state.render = { width: canvas.width, height: canvas.height, viewportWidth: viewport.width };
      for (const [objId, data] of options.imageObjects ?? []) objs.set(objId, data);
      for (const objId of options.imageFailures ?? []) objs.set(objId, null);
      for (const objId of options.commonImageFailures ?? []) commonObjs.set(objId, null);
      // The real display layer reads every operator-list dependency from the
      // shared store while rendering, even when its resolved value is null.
      for (const objId of options.commonImageFailures ?? []) commonObjs.get(objId);
      for (const data of options.workerMessages ?? []) {
        for (const listener of [...workerListeners]) listener({ data });
      }
      return options.renderError
        ? { promise: Promise.reject(options.renderError) }
        : { promise: Promise.resolve() };
    }),
    objs,
    commonObjs,
    cleanup: vi.fn(() => { state.cleanup++; }),
  };
  // pdfjs-dist 6.2.108 PDFDocumentProxy exposes getPage()/cleanup() but no
  // destroy(); only the loading task can tear down the worker and transport.
  const pdf = {
    getPage: vi.fn(async (pageNumber: number) => {
      state.getPage.push(pageNumber);
      if (options.pageError) throw options.pageError;
      return page;
    }),
  };
  const task = {
    promise: options.openError ? Promise.reject(options.openError) : Promise.resolve(pdf),
    destroy: vi.fn(async () => { state.taskDestroyed++; }),
  };
  const PDFWorker = class {
    promise = worker.promise;
    port = worker.port;
    destroy = worker.destroy;
    constructor() {
      state.workerCreated++;
    }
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
  return { pdfjs, loader, page, pdf, task, state };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PDF first-page import", () => {
  it("resolves packaged worker and glyph assets relative to the deployment base", () => {
    expect(pdfAssetUrls("https://example.test/labels/deck/index.html")).toEqual({
      workerSrc: "https://example.test/labels/deck/pdfjs/pdf.worker.mjs",
      cMapUrl: "https://example.test/labels/deck/pdfjs/cmaps/",
      standardFontDataUrl: "https://example.test/labels/deck/pdfjs/standard_fonts/",
      wasmUrl: "https://example.test/labels/deck/pdfjs/wasm/",
      iccUrl: "https://example.test/labels/deck/pdfjs/iccs/",
    });
  });

  it("renders only page 1 at the document pixel width and hands it the offline resources", async () => {
    const { loader, page, pdf, state } = fakePdf({ width: 200, height: 100 });
    const canvas = await renderPdfFirstPage(pdfFile(), 400, {
      loader,
      baseUri: "https://example.test/deck/",
    });

    expect(state.params).toMatchObject({
      cMapUrl: "https://example.test/deck/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "https://example.test/deck/pdfjs/standard_fonts/",
      wasmUrl: "https://example.test/deck/pdfjs/wasm/",
      iccUrl: "https://example.test/deck/pdfjs/iccs/",
      useWasm: false,
      stopAtErrors: true,
      maxImageSize: 50_000_000,
      canvasMaxAreaInBytes: 200_000_000,
    });
    expect(state.params?.data).toBeInstanceOf(Uint8Array);
    expect(state.getPage).toEqual([1]);
    expect(page.getViewport).toHaveBeenNthCalledWith(1, { scale: 1 });
    expect(page.getViewport).toHaveBeenNthCalledWith(2, { scale: 2 });
    expect(state.render).toEqual({ width: 400, height: 200, viewportWidth: 400 });
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(200);
    expect(state.cleanup).toBe(1);
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerCreated).toBe(1);
    expect(state.workerDestroyed).toBe(1);
    expect(state.params?.worker).toBeDefined();
    expect(pdf.getPage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["unsupported", pdfFile("notes.txt", 4, "text/plain"), {}],
    ["too-large", pdfFile("book.pdf", MAX_PDF_FILE_BYTES + 1), {}],
    ["password", pdfFile("locked.pdf"), { openError: pdfError("PasswordException") }],
    ["decode", pdfFile("broken.pdf"), { openError: pdfError("InvalidPDFException") }],
    ["decode", pdfFile("page.pdf"), { pageError: new Error("missing page") }],
    [
      "dimensions",
      pdfFile("poster.pdf"),
      { width: 100, height: MAX_IMAGE_DIMENSION + 1 },
    ],
  ] as const)("classifies %s without producing a canvas", async (code, file, options) => {
    const { loader, state } = fakePdf(options as Parameters<typeof fakePdf>[0]);
    let failure: unknown;
    try {
      await renderPdfFirstPage(file, 100, { loader, baseUri: "https://example.test/" });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(PdfImportError);
    expect((failure as PdfImportError).code).toBe(code as PdfImportErrorCode);
    expect((failure as PdfImportError).fileName).toBe(file.name);
    // Files refused before loading never own a loading task; every failure
    // after getDocument() still releases the real worker/transport.
    expect(state.taskDestroyed).toBe(loader.mock.calls.length === 0 ? 0 : 1);
  });

  it("reports a render failure and still destroys the loading task", async () => {
    const { loader, state } = fakePdf({ renderError: new Error("canvas failed") });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).rejects.toMatchObject({ code: "render" });
    expect(state.cleanup).toBe(1);
    expect(state.taskDestroyed).toBe(1);
  });

  it("rejects a first-page image dependency the worker could not decode", async () => {
    const { loader, state } = fakePdf({ imageFailures: ["img_p0_1"] });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).rejects.toMatchObject({ code: "decode", fileName: "sample.pdf" });
    expect(state.render).toBeDefined();
    expect(state.cleanup).toBe(1);
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerDestroyed).toBe(1);
  });

  it("rejects an operator-list stream error that the display layer loses", async () => {
    const reason = new Error('Unable to decode inline image: "no frame data found".');
    const { loader, state } = fakePdf({ workerMessages: [{ stream: 5, reason }] });
    let failure: unknown;
    try {
      await renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(PdfImportError);
    expect((failure as PdfImportError).code).toBe("decode");
    expect(((failure as PdfImportError).cause as Error).message).toBe(reason.message);
    // The page still reached a drawable state; the explicit worker error must
    // prevent that partial canvas from becoming an image.
    expect(state.render).toBeDefined();
    expect(state.cleanup).toBe(1);
    expect(state.taskDestroyed).toBe(1);
    expect(state.workerCreated).toBe(1);
    expect(state.workerDestroyed).toBe(1);
  });

  it("does not treat a normally closed worker stream as a decode failure", async () => {
    const { loader } = fakePdf({ workerMessages: [{ stream: 3, streamId: 1 }, { stream: 4, chunk: {} }] });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).resolves.toBeInstanceOf(HTMLCanvasElement);
  });

  it("reports a worker startup failure as a render error", async () => {
    const { loader, state } = fakePdf({ workerError: new Error("worker unavailable") });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).rejects.toMatchObject({ code: "render", fileName: "sample.pdf" });
    expect(state.params).toBeUndefined();
    expect(state.taskDestroyed).toBe(0);
    expect(state.workerDestroyed).toBe(1);
  });

  it("rejects a globally cached first-page image that could not be decoded", async () => {
    const { loader } = fakePdf({ commonImageFailures: ["g_img_p0_1"] });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).rejects.toMatchObject({ code: "decode" });
  });

  it("accepts a first page whose image dependency decoded to real pixels", async () => {
    const { loader } = fakePdf({
      imageObjects: [["img_p0_1", { width: 200, height: 100, data: new Uint8ClampedArray(4) }]],
    });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).resolves.toBeInstanceOf(HTMLCanvasElement);
  });

  it("destroys the loading task when opening the document fails", async () => {
    const { loader, state } = fakePdf({ openError: pdfError("InvalidPDFException") });
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).rejects.toMatchObject({ code: "decode" });
    expect(state.cleanup).toBe(0);
    expect(state.taskDestroyed).toBe(1);
  });

  it("does not require a destroy method on the PDF document proxy", async () => {
    const { loader, pdf } = fakePdf();
    expect("destroy" in pdf).toBe(false);
    await expect(
      renderPdfFirstPage(pdfFile(), 200, { loader, baseUri: "https://example.test/" }),
    ).resolves.toBeInstanceOf(HTMLCanvasElement);
  });

  it("does not call the renderer for a file that is not a PDF", async () => {
    const { loader } = fakePdf();
    await expect(
      renderPdfFirstPage(pdfFile("notes.txt", 4, "text/plain"), 200, { loader }),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(loader).not.toHaveBeenCalled();
  });

  it("reports an embed failure as a render error instead of returning a draft change", async () => {
    const { loader } = fakePdf();
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
    vi.spyOn(fabric.FabricImage, "fromURL").mockRejectedValue(new Error("invalid PNG"));

    await expect(
      loadPdfFirstPageImage(pdfFile(), 400, { loader, baseUri: "https://example.test/" }),
    ).rejects.toMatchObject({ code: "render", fileName: "sample.pdf" });
  });

  it("embeds the rendered page as one ordinary image", async () => {
    const { loader } = fakePdf();
    const image = { width: 400, height: 200, dispose: vi.fn() } as unknown as fabric.FabricImage;
    const fromURL = vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValue(image);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");

    const result = await loadPdfFirstPageImage(pdfFile(), 400, {
      loader,
      baseUri: "https://example.test/",
    });

    expect(result).toBe(image);
    expect(fromURL).toHaveBeenCalledWith("data:image/png;base64,AAAA");
  });
});

describe("localized PDF notices", () => {
  it.each(["zh_cn", "en"] as const)("covers every failure in %s and names the file", (locale) => {
    const labels = pdfImportText[locale];
    const codes: PdfImportErrorCode[] = [
      "unsupported", "too-large", "expanded", "password", "decode", "dimensions", "render",
      "selection", "selection-limit", "batch-limit", "page-limit", "label-limit",
    ];
    for (const code of codes) {
      const message = labels[code]("label.pdf");
      expect(message).toContain("label.pdf");
      expect(message).toMatch(locale === "zh_cn" ? /未更改/ : /not changed/);
    }
    expect(labels.tool.length).toBeGreaterThan(0);
  });
});
