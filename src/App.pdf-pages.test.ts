// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric, DEFAULT_LABEL_PROPS } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { pdfImportText } from "$/locale/pdf_import";
import { readPdfPageMeta } from "$/utils/pdf_output";
import { topbarText } from "$/locale/topbar";
import {
  PdfImportError,
  PdfRenderCancelledError,
  type PdfPageSession,
} from "$/utils/pdf_import";
import { LocalStoragePersistence } from "$/utils/persistence";
import {
  ImportFileError,
  MAX_PDF_SELECTED_PIXELS,
  MAX_TEMPLATE_FILE_BYTES,
} from "$/utils/import_safety";
import {
  ExportedLabelTemplateSchema,
  LabelPropsSchema,
  StoredLabelTemplateSchema,
} from "$/types";

const pdfMock = vi.hoisted(() => ({ openPdfSession: vi.fn(), loadPdfFirstPageImage: vi.fn() }));

vi.mock("$/utils/pdf_import", async importOriginal => {
  const actual = await importOriginal<typeof import("$/utils/pdf_import")>();
  return { ...actual, openPdfSession: pdfMock.openPdfSession, loadPdfFirstPageImage: pdfMock.loadPdfFirstPageImage };
});

let app: ReturnType<typeof mount>;
let canvas: CustomCanvas;
let pickSpy: ReturnType<typeof vi.spyOn>;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const pdfFile = (name = "sample.pdf") => ({
  name,
  size: 5,
  type: "application/pdf",
  arrayBuffer: async () => new Uint8Array([37, 80, 68, 70, 45]).buffer,
}) as unknown as File;

const pageSrc = (page: number) =>
  `data:image/png;base64,${Buffer.from(`PDFPAGE-${page}`).toString("base64")}`;

const imageFor = (width: number, height: number, src = pageSrc(1)) =>
  new fabric.FabricImage(
    { src, naturalWidth: width, naturalHeight: height } as unknown as HTMLImageElement,
    { width, height },
  );

const types = () => canvas.getObjects().map(object => object.type);
const undoButton = () => document.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!;
const redoButton = () => document.querySelector<HTMLButtonElement>('[aria-label="Redo"]')!;
const dialog = () => document.querySelector<HTMLElement>("[data-pdf-pages-dialog]");
const previewFrame = () => dialog()!.querySelector<HTMLElement>("[data-pdf-preview-page]")!;
const previewCanvas = () => previewFrame().querySelector<HTMLCanvasElement>("canvas");
const rangeInput = () => dialog()!.querySelector<HTMLInputElement>("#pdf-page-range")!;
const insertButton = () => dialog()!.querySelector<HTMLButtonElement>(".pdf-pages-insert")!;
const cancelButton = () => dialog()!.querySelector<HTMLButtonElement>(".pdf-pages-cancel")!;

const geometryOf = (image: fabric.FabricImage) => ({
  width: image.width,
  height: image.height,
  scaleX: image.scaleX,
  scaleY: image.scaleY,
  left: image.left,
  top: image.top,
  originX: image.originX,
  originY: image.originY,
  scaledWidth: image.getScaledWidth(),
  scaledHeight: image.getScaledHeight(),
});

type SamplePage = { width: number; height: number; block: { x: number; y: number; width: number; height: number } };

const samplePages = (): Record<number, SamplePage> => ({
  1: { width: 480, height: 288, block: { x: 0, y: 0, width: 24, height: 24 } },
  2: { width: 480, height: 288, block: { x: 200, y: 72, width: 24, height: 24 } },
});

/** Track sample black-block positions for fake preview canvases. */
const blockByCanvas = new WeakMap<HTMLCanvasElement, { page: number; block: SamplePage["block"] }>();

function fakeSession(options: {
  name?: string;
  pages?: Record<number, SamplePage>;
  numPages?: number;
  loadFailures?: Record<number, Error>;
  loadGate?: (page: number) => Promise<void> | undefined;
  previewFailures?: Record<number, Error>;
  imageSrc?: (page: number, width: number, height: number) => string;
  onClose?: () => void;
} = {}) {
  const pages = options.pages ?? samplePages();
  const numPages = options.numPages ?? Object.keys(pages).length;
  const sizeOf = (page: number) => pages[page] ?? { width: 480, height: 288, block: { x: 0, y: 0, width: 24, height: 24 } };
  const loads: { page: number; width: number; signal?: AbortSignal }[] = [];
  const previews: { page: number; width: number }[] = [];
  const createdImages: fabric.FabricImage[] = [];
  let closeCalls = 0;
  const session = {
    file: pdfFile(options.name ?? "sample.pdf"),
    numPages,
    getPageSize: vi.fn(async (page: number, opts?: { signal?: AbortSignal }) => {
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      const size = sizeOf(page);
      return { width: size.width, height: size.height };
    }),
    renderPageCanvas: vi.fn(async (page: number, width: number, opts?: { signal?: AbortSignal }) => {
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      previews.push({ page, width });
      const failure = options.previewFailures?.[page];
      if (failure) throw failure;
      const size = sizeOf(page);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = Math.ceil(size.height * (width / size.width));
      blockByCanvas.set(canvas, { page, block: size.block });
      return canvas;
    }),
    renderPageToCanvas: vi.fn(async (
      page: number,
      target: HTMLCanvasElement,
      width: number,
      opts?: { signal?: AbortSignal },
    ) => {
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      const size = sizeOf(page);
      const height = Math.ceil(size.height * (width / size.width));
      target.width = width;
      target.height = height;
      return { width, height };
    }),
    loadPageImage: vi.fn(async (page: number, width: number, opts?: { signal?: AbortSignal }) => {
      loads.push({ page, width, signal: opts?.signal });
      const gate = options.loadGate?.(page);
      if (gate) await gate;
      const failure = options.loadFailures?.[page];
      if (failure) throw failure;
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      const size = sizeOf(page);
      const height = Math.ceil(size.height * (width / size.width));
      const image = imageFor(width, height, options.imageSrc?.(page, width, height) ?? pageSrc(page));
      createdImages.push(image);
      return image;
    }),
    close: vi.fn(async () => {
      closeCalls++;
      options.onClose?.();
    }),
  };
  return {
    session: session as unknown as PdfPageSession,
    raw: session,
    loads,
    previews,
    createdImages,
    closeCalls: () => closeCalls,
  };
}

async function openDialog() {
  const pdf = document.querySelector<HTMLButtonElement>('[data-category="pdf"]')!;
  pdf.click();
  await tick();
  const button = document.querySelector<HTMLButtonElement>('[data-tool="pdf-pages"]')!;
  expect(button.closest<HTMLElement>(".tool-menu")?.hidden).toBe(false);
  button.focus();
  button.click();
  await settle();
  expect(dialog()).toBeTruthy();
}

async function savePdfLabel() {
  document.querySelector<HTMLButtonElement>(".save-button")!.click();
  await settle();
  const input = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
  if (!input.value) {
    input.value = "PDF";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  document.querySelector<HTMLButtonElement>(".save-dialog .submit")!.click();
  await vi.waitFor(() => expect(document.querySelector(".save-dialog")).toBeNull());
}

async function exportCurrentJson(panel: HTMLElement) {
  const trigger = panel.querySelector<HTMLButtonElement>(".export-trigger")!;
  if (trigger.getAttribute("aria-expanded") !== "true") {
    trigger.click();
    await settle();
  }
  const item = document.querySelector<HTMLButtonElement>('[data-library-more="export-json"]')!;
  expect(item).toBeTruthy();
  item.click();
  await settle();
}

async function chooseFile(name: string) {
  pickSpy.mockResolvedValueOnce([pdfFile(name)] as unknown as FileList);
  dialog()!.querySelector<HTMLButtonElement>(".pdf-pages-choose")!.click();
  await settle();
}

async function waitReady() {
  await vi.waitFor(() => expect(previewCanvas()).toBeTruthy());
  await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
  await settle();
}

async function selectRange(text: string) {
  const input = rangeInput();
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

async function clickLabeledButton(container: ParentNode, text: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")]
    .find(element => element.textContent?.trim() === text || element.getAttribute("aria-label") === text);
  expect(button, text).toBeTruthy();
  button!.click();
  await settle();
}

async function chooseOutputMode(mode: "layers" | "pages") {
  const radio = dialog()!.querySelector<HTMLInputElement>(
    `input[name="pdf-output-mode"][value="${mode}"]`,
  )!;
  radio.click();
  await settle();
}

const pageBar = () => document.querySelector<HTMLElement>("[data-pdf-page-bar]")!;
const pageChips = () =>
  [...pageBar().querySelectorAll<HTMLButtonElement>("[data-pdf-page-button]")];

function mockImageRestore() {
  vi.spyOn(fabric.FabricImage, "fromObject").mockImplementation(async serialized => {
    const saved = serialized as unknown as {
      src: string;
      width: number;
      height: number;
      left: number;
      top: number;
      scaleX: number;
      scaleY: number;
      originX: fabric.TOriginX;
      originY: fabric.TOriginY;
      labelDeskPdfPage?: unknown;
    };
    const image = new fabric.FabricImage(
      { src: saved.src, naturalWidth: saved.width, naturalHeight: saved.height } as unknown as HTMLImageElement,
      {
        width: saved.width,
        height: saved.height,
        left: saved.left,
        top: saved.top,
        scaleX: saved.scaleX,
        scaleY: saved.scaleY,
        originX: saved.originX,
        originY: saved.originY,
      },
    );
    if (saved.labelDeskPdfPage !== undefined) {
      (image as unknown as { labelDeskPdfPage?: unknown }).labelDeskPdfPage = saved.labelDeskPdfPage;
    }
    return image;
  });
}

const pngPrefix = "data:image/png;base64,";
const pngOfLength = (length: number, char = "A") => pngPrefix + char.repeat(Math.max(0, length - pngPrefix.length));

async function seedDraftImage(src: string): Promise<fabric.FabricImage> {
  const image = imageFor(120, 48, src);
  vi.spyOn(FileUtils, "blobToDataUrl").mockResolvedValueOnce(src);
  vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValueOnce(image);
  pickSpy.mockResolvedValueOnce([
    { name: "draft.png", size: 4, type: "image/png" } as File,
  ] as unknown as FileList);
  document.querySelector<HTMLButtonElement>('[data-tool="image"]')!.click();
  await vi.waitFor(() => expect(canvas.getObjects().some(object => object.type === "image")).toBe(true));
  await settle();
  return canvas.getObjects().find(object => object.type === "image") as fabric.FabricImage;
}

// Exact capacity checks must include the actual starter paper metadata.
const draftLabelProps = () => LabelPropsSchema.parse(DEFAULT_LABEL_PROPS);

const candidateJsonBytesWithPage = (pageSource: string, thumbnailBase64?: string) => {
  const label = canvas.getLabelCrop();
  const page = imageFor(label.width, label.height, pageSource);
  page.set({ originX: "left", originY: "top", left: 0, top: 0, scaleX: 1, scaleY: 1 });
  const current = CanvasUtils.serializeCanvas(canvas);
  const candidate = {
    csvTemplateVersion: 2,
    canvas: { ...current, objects: [...current.objects, page.toObject()] },
    label: draftLabelProps(),
    ...(thumbnailBase64 ? { thumbnailBase64 } : {}),
    timestamp: 1700000000,
  };
  return new TextEncoder().encode(JSON.stringify(StoredLabelTemplateSchema.parse(candidate))).length;
};

const topbarButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
    .find(button => button.textContent?.trim() === label)!;

const libraryPanel = () =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .find(element => element.querySelector(".io-row"));

async function openLibraryPanel(): Promise<HTMLElement> {
  topbarButton(topbarText.en.library).click();
  await settle();
  const panel = libraryPanel();
  expect(panel).toBeTruthy();
  return panel!;
}

/**
 * Prepare a draft whose PDF capacity preflight fits at exactly 16 MiB with a
 * smaller thumbnail, while the same live canvas later renders a longer
 * thumbnail that would exceed the limit. Mirrors Chromium's first-render and
 * subsequent-render sampling difference without needing a real browser.
 */
async function seedDriftedThumbnailFixture(preflightChars = 2000, driftedChars = 2500) {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const draftImage = await seedDraftImage(pngOfLength(1000));
  const pageSource = pngOfLength(4 * 1024 * 1024, "C");
  const blankThumbnail = pngPrefix.replace("png", "jpeg") + "A".repeat(400);
  const preflightThumbnail = pngPrefix.replace("png", "jpeg") + "B".repeat(preflightChars);
  const driftedThumbnail = pngPrefix.replace("png", "jpeg") + "D".repeat(driftedChars);
  const baseBytes = candidateJsonBytesWithPage(pageSource, preflightThumbnail);
  const delta = MAX_TEMPLATE_FILE_BYTES - baseBytes;
  expect(delta).toBeGreaterThan(0);
  const targetLength = 1000 + delta;
  expect(targetLength).toBeLessThan(14 * 1024 * 1024);
  const element = draftImage.getElement() as unknown as { src: string };
  element.src = pngOfLength(targetLength);
  expect(candidateJsonBytesWithPage(pageSource, preflightThumbnail)).toBe(MAX_TEMPLATE_FILE_BYTES);
  expect(candidateJsonBytesWithPage(pageSource, driftedThumbnail))
    .toBe(MAX_TEMPLATE_FILE_BYTES + driftedChars - preflightChars);

  const renderedPages = new WeakSet<HTMLCanvasElement>();
  const originalRender = fabric.FabricImage.prototype.render;
  vi.spyOn(fabric.FabricImage.prototype, "render").mockImplementation(function (
    this: fabric.FabricImage,
    ctx: CanvasRenderingContext2D,
  ) {
    if (this.getSrc() === pageSource) renderedPages.add(ctx.canvas);
    return originalRender.call(this, ctx);
  });
  let pageThumbnailCalls = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    if (!renderedPages.has(this)) return blankThumbnail;
    pageThumbnailCalls++;
    return pageThumbnailCalls === 1 ? preflightThumbnail : driftedThumbnail;
  });

  const fake = fakeSession({ name: "drift.pdf", imageSrc: () => pageSource });
  pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
  return {
    consoleError,
    preflightThumbnail,
    driftedThumbnail,
    pageSource,
    blankThumbnail,
    targetLength,
    element,
    fake,
    calls: () => pageThumbnailCalls,
  };
}

async function insertDriftedPdfPage(): Promise<string[]> {
  const beforeTypes = types();
  await openDialog();
  await chooseFile("drift.pdf");
  await waitReady();
  insertButton().click();
  await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
  await settle();
  return beforeTypes;
}

function captureDownloadBlobs() {
  const downloads: Blob[] = [];
  const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    downloads.push(blob as Blob);
    return `blob:pdf-replacement-${downloads.length}`;
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return { downloads, createUrl };
}

function libraryImportButton(panel: HTMLElement): HTMLButtonElement {
  const button = [...panel.querySelectorAll<HTMLButtonElement>("button")]
    .find(candidate => candidate.textContent?.trim() === "Import label");
  expect(button).toBeTruthy();
  return button!;
}

async function downloadDefaultArchive(panel: HTMLElement, downloads: Blob[]) {
  const before = downloads.length;
  await exportCurrentJson(panel);
  await vi.waitFor(() => expect(downloads).toHaveLength(before + 1));
  const text = await downloads[before].text();
  return {
    text,
    parsed: StoredLabelTemplateSchema.parse(JSON.parse(text)),
    bytes: new TextEncoder().encode(text).length,
  };
}

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("locale", "en");
  configureFabric();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({
      canvas: this,
      save() {},
      restore() {},
      transform() {},
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
    }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    canvas = this;
    return setPadding.call(this, padding);
  });
  pickSpy = vi.spyOn(FileUtils, "pickFileAsync");
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
});

afterEach(async () => {
  await unmount(app);
  pdfMock.openPdfSession.mockReset();
  pdfMock.loadPdfFirstPageImage.mockReset();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

describe("multi-page PDF dialog integration", () => {
  it("previews page 2 with its own block position and inserts only page 2 at natural size", async () => {
    const fake = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const label = canvas.getLabelCrop();
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);

    await openDialog();
    expect(document.activeElement).toBe(dialog()!.querySelector(".pdf-pages-choose"));
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(dialog()!.querySelector(".pdf-pages-choose")?.textContent).toBe(pdfImportText.en.chooseFile);
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);

    await chooseFile("two-blocks.pdf");
    await waitReady();
    expect(fake.previews.some(preview => preview.page === 1 && preview.width === label.width)).toBe(true);
    const firstBlock = blockByCanvas.get(previewCanvas()!);
    expect(firstBlock?.page).toBe(1);
    expect(firstBlock?.block.x).toBe(0);

    await clickLabeledButton(dialog()!, pdfImportText.en.nextPage);
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
    const secondBlock = blockByCanvas.get(previewCanvas()!);
    expect(secondBlock?.page).toBe(2);
    expect(secondBlock?.block.x).toBe(200);

    // Select only the current (second) page, then insert it.
    await clickLabeledButton(dialog()!, pdfImportText.en.selectCurrent);
    expect(rangeInput().value).toBe("2");
    expect(insertButton().disabled).toBe(false);
    insertButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
    await settle();

    const image = canvas.getObjects().at(-1) as fabric.FabricImage;
    expect(image.getSrc()).toBe(pageSrc(2));
    expect(geometryOf(image)).toEqual({
      width: label.width,
      height: label.height,
      scaleX: 1,
      scaleY: 1,
      left: 0,
      top: 0,
      originX: "left",
      originY: "top",
      scaledWidth: label.width,
      scaledHeight: label.height,
    });
    expect(fake.loads.map(load => [load.page, load.width])).toEqual([[2, label.width]]);
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(fake.closeCalls()).toBe(1));
    expect(document.activeElement).toBe(document.querySelector('[data-category="pdf"]'));

    // Serialized artwork and library/JSON image state keep the same page 2 source and geometry.
    const saved = CanvasUtils.serializeCanvas(canvas).objects.at(-1) as unknown as Record<string, unknown>;
    expect(saved).toMatchObject({
      type: "Image",
      src: pageSrc(2),
      width: label.width,
      height: label.height,
      scaleX: 1,
      scaleY: 1,
      left: 0,
      top: 0,
      originX: "left",
      originY: "top",
    });

    expect(undoButton().disabled).toBe(false);
    undoButton().click();
    await settle();
    expect(types()).toEqual(before);
    expect(redoButton().disabled).toBe(false);
    mockImageRestore();
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
    expect(geometryOf(canvas.getObjects().at(-1) as fabric.FabricImage))
      .toEqual(geometryOf(image));
    expect((canvas.getObjects().at(-1) as fabric.FabricImage).getSrc()).toBe(pageSrc(2));
  });

  it("inserts a range in source order as separate non-overlapping images and undoes in one step", async () => {
    const fake = fakeSession({
      pages: {
        1: { width: 480, height: 288, block: { x: 0, y: 0, width: 24, height: 24 } },
        2: { width: 480, height: 288, block: { x: 200, y: 0, width: 24, height: 24 } },
        3: { width: 480, height: 288, block: { x: 100, y: 0, width: 24, height: 24 } },
      },
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const label = canvas.getLabelCrop();
    const before = types();
    await openDialog();
    await chooseFile("three.pdf");
    await waitReady();
    await selectRange("3,1-2");
    expect(dialog()!.textContent).toContain(pdfImportText.en.selectionSummary("1-3", 3));

    insertButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image", "image", "image"]));
    await settle();
    expect(fake.loads.map(load => load.page)).toEqual([1, 2, 3]);
    const liveImages = canvas.getObjects().slice(-3) as fabric.FabricImage[];
    const savedInserted = CanvasUtils.serializeCanvas(canvas).objects.slice(-3) as unknown as Record<string, unknown>[];
    expect(savedInserted.map(saved => saved.src)).toEqual([pageSrc(1), pageSrc(2), pageSrc(3)]);
    const boxes = savedInserted.map(saved => ({
      left: saved.left as number,
      top: saved.top as number,
      right: (saved.left as number) + (saved.width as number) * (saved.scaleX as number),
      bottom: (saved.top as number) + (saved.height as number) * (saved.scaleY as number),
    }));
    for (const [index, saved] of savedInserted.entries()) {
      expect(saved).toMatchObject({
        type: "Image",
        width: label.width,
        height: label.height,
        originX: "left",
        originY: "top",
      });
      // Pixel material stays intact; the page is scaled proportionally to fit
      // the same label with visible margins instead of being placed off-paper.
      expect(Number(saved.scaleX)).toBeGreaterThan(0);
      expect(Number(saved.scaleX)).toBeLessThan(1);
      expect(saved.scaleY).toBe(saved.scaleX);
      const box = boxes[index];
      expect(box.left).toBeGreaterThan(0);
      expect(box.top).toBeGreaterThan(0);
      expect(box.right).toBeLessThan(label.width);
      expect(box.bottom).toBeLessThan(label.height);
      expect(liveImages[index].visible).not.toBe(false);
      expect(liveImages[index].opacity).toBeGreaterThan(0);
    }
    // No two pages overlap, and row-major reading order matches source order.
    for (let right = 0; right < boxes.length; right++) {
      for (let left = 0; left < right; left++) {
        const a = boxes[left];
        const b = boxes[right];
        expect(a.right <= b.left + 1e-6 || b.right <= a.left + 1e-6 ||
          a.bottom <= b.top + 1e-6 || b.bottom <= a.top + 1e-6).toBe(true);
      }
    }
    const readingOrder = savedInserted
      .map((saved, index) => ({ index, left: saved.left as number, top: saved.top as number }))
      .sort((a, b) => Math.abs(a.top - b.top) > 1e-6 ? a.top - b.top : a.left - b.left)
      .map(item => item.index);
    expect(readingOrder).toEqual([0, 1, 2]);

    undoButton().click();
    await settle();
    expect(types()).toEqual(before);
    mockImageRestore();
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image", "image", "image"]));
    await settle();
    const restored = CanvasUtils.serializeCanvas(canvas).objects.slice(-3) as unknown as Record<string, unknown>[];
    expect(restored.map(saved => [
      saved.src,
      saved.left,
      saved.top,
      saved.width,
      saved.height,
      saved.scaleX,
      saved.scaleY,
    ])).toEqual(savedInserted.map(saved => [
      saved.src,
      saved.left,
      saved.top,
      saved.width,
      saved.height,
      saved.scaleX,
      saved.scaleY,
    ]));
  });

  it("protects the draft and history on invalid ranges and cancelled or failed insertions", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = fakeSession({
      loadFailures: { 2: new PdfImportError("decode", "bad-page.pdf", "damaged", undefined, 2) },
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);
    const historyBefore = { undo: undoButton().disabled, redo: redoButton().disabled };

    await openDialog();
    await chooseFile("bad-page.pdf");
    await waitReady();
    await selectRange("2-1");
    expect(dialog()!.querySelector(".range-error")?.textContent).toBe(pdfImportText.en.rangeErrors.order);
    expect(insertButton().disabled).toBe(true);
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);

    // Range 1-2 fails on page 2: page 1 must not be inserted partially.
    await selectRange("1-2");
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en.decode("bad-page.pdf", 2));
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);
    expect(fake.closeCalls()).toBe(0);

    // Cancel keeps everything and releases the document session.
    cancelButton().click();
    await settle();
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(fake.closeCalls()).toBe(1));
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);
    expect(consoleError).toHaveBeenCalled();
  });

  it("reports the failing page for a damaged second-page preview and still inserts a clean page", async () => {
    const fake = fakeSession({
      name: "damaged-second.pdf",
      previewFailures: {
        2: new PdfImportError("decode", "damaged-second.pdf", "damaged", undefined, 2),
      },
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const label = canvas.getLabelCrop();
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);
    const historyBefore = { undo: undoButton().disabled, redo: redoButton().disabled };
    await openDialog();
    await chooseFile("damaged-second.pdf");
    await waitReady();
    await clickLabeledButton(dialog()!, pdfImportText.en.nextPage);
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("error"));
    expect(dialog()!.querySelector(".preview-error")?.textContent)
      .toBe(pdfImportText.en.decode("damaged-second.pdf", 2));
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);

    // A bad second page must not hurt the clean first page.
    await clickLabeledButton(dialog()!, pdfImportText.en.previousPage);
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("1"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
    await selectRange("1");
    insertButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
    await settle();
    const image = canvas.getObjects().at(-1) as fabric.FabricImage;
    expect(image.getSrc()).toBe(pageSrc(1));
    expect(geometryOf(image)).toMatchObject({
      width: label.width,
      height: label.height,
      scaleX: 1,
      scaleY: 1,
      left: 0,
      top: 0,
    });
    expect(dialog()).toBeNull();
  });

  it("keeps Escape working after a failed insertion and returns focus to the PDF pages tool", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = fakeSession({
      name: "bad-first.pdf",
      loadFailures: {
        1: new PdfImportError("decode", "bad-first.pdf", "damaged", undefined, 1),
      },
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);
    await openDialog();
    await chooseFile("bad-first.pdf");
    await waitReady();
    insertButton().focus();
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en.decode("bad-first.pdf", 1));
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    (document.activeElement as HTMLElement).blur();
    document.body.focus();
    document.body.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await settle();
    expect(document.activeElement).toBe(document.querySelector('[data-category="pdf"]'));
    expect(consoleError).toHaveBeenCalled();
  });

  it("aborts an in-flight insertion on cancel and ignores late success or failure", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let release!: () => void;
    let rejectLoad!: (error: unknown) => void;
    const gate = new Promise<void>((resolve, reject) => {
      release = resolve;
      rejectLoad = reject;
    });
    const fake = fakeSession({ name: "slow-insert.pdf", loadGate: page => (page === 1 ? gate : undefined) });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);
    const historyBefore = { undo: undoButton().disabled, redo: redoButton().disabled };

    await openDialog();
    await chooseFile("slow-insert.pdf");
    await waitReady();
    await selectRange("1");
    insertButton().click();
    await vi.waitFor(() => expect(fake.loads).toHaveLength(1));
    expect(fake.loads[0].signal?.aborted).toBe(false);
    cancelButton().click();
    await settle();
    expect(fake.loads[0].signal?.aborted).toBe(true);
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(fake.closeCalls()).toBe(1));

    // Late success from the cancelled render cannot reach the document.
    release();
    await settle();
    await settle();
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);

    // A late failure after cancellation is ignored too: no insertion or error UI.
    const rejection = new Error("late render failure");
    rejectLoad(rejection);
    await settle();
    expect(types()).toEqual(before);

    let rejectSecond!: (error: unknown) => void;
    const gate2 = new Promise<void>((_resolve, reject) => { rejectSecond = reject; });
    const fake2 = fakeSession({ name: "slow-fail.pdf", loadGate: () => gate2 });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake2.session);
    await openDialog();
    await chooseFile("slow-fail.pdf");
    await waitReady();
    await selectRange("1");
    insertButton().click();
    await vi.waitFor(() => expect(fake2.loads).toHaveLength(1));
    cancelButton().click();
    await settle();
    await vi.waitFor(() => expect(fake2.closeCalls()).toBe(1));
    rejectSecond(new PdfImportError("render", "slow-fail.pdf", "late failure"));
    await settle();
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);
    expect(document.querySelector(".insert-error")).toBeNull();
    expect(consoleError).not.toHaveBeenCalledWith("PDF page insertion failed:", expect.anything());
  });

  it("ignores stale file loads and late failures after switching files", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let rejectFirst!: (error: unknown) => void;
    const firstLoad = new Promise<PdfPageSession>((_resolve, reject) => { rejectFirst = reject; });
    const second = fakeSession({ name: "second.pdf" });
    pdfMock.openPdfSession
      .mockReturnValueOnce(firstLoad)
      .mockResolvedValueOnce(second.session);
    await openDialog();
    await chooseFile("first.pdf");
    await chooseFile("second.pdf");
    await waitReady();
    expect(dialog()!.textContent).toContain("second.pdf");

    rejectFirst(new PdfImportError("decode", "first.pdf", "late damaged"));
    await settle();
    expect(dialog()!.querySelector(".file-error")).toBeNull();
    expect(dialog()!.textContent).toContain("second.pdf");
    expect(previewCanvas()).toBeTruthy();
    expect(second.closeCalls()).toBe(0);
    expect(consoleError).not.toHaveBeenCalled();

    // A late successful open for the replaced file is closed immediately.
    let resolveLate!: (session: PdfPageSession) => void;
    const lateOpen = new Promise<PdfPageSession>(resolve => { resolveLate = resolve; });
    const third = fakeSession({ name: "third.pdf" });
    const fourth = fakeSession({ name: "fourth.pdf" });
    pdfMock.openPdfSession
      .mockReturnValueOnce(lateOpen)
      .mockResolvedValueOnce(fourth.session);
    await chooseFile("third.pdf");
    await chooseFile("fourth.pdf");
    await waitReady();
    expect(dialog()!.textContent).toContain("fourth.pdf");
    resolveLate(third.session);
    await settle();
    expect(third.closeCalls()).toBe(1);
    expect(dialog()!.textContent).toContain("fourth.pdf");
    expect(fourth.closeCalls()).toBe(0);
  });

  it("closes the dialog and releases its session when the document is replaced", async () => {
    const fake = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("switch-doc.pdf");
    await waitReady();
    expect(dialog()).toBeTruthy();

    // New label is blocked visually by the modal, but a programmatic document
    // replacement (or another tab action) must still invalidate the dialog.
    const newButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (dialog()) {
      const discard = document.querySelector<HTMLButtonElement>(".replace-danger");
      if (discard) {
        discard.click();
        await settle();
      }
    }
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await vi.waitFor(() => expect(fake.closeCalls()).toBe(1));
    expect(canvas.getObjects().some(object => object.type === "image")).toBe(false);
  });

  it("keeps a pending insertion from being committed after the document is replaced", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const fake = fakeSession({ loadGate: () => gate });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("replace-during-insert.pdf");
    await waitReady();
    await selectRange("2");
    insertButton().click();
    await vi.waitFor(() => expect(fake.loads).toHaveLength(1));

    const newButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    const discard = document.querySelector<HTMLButtonElement>(".replace-danger");
    if (discard) {
      discard.click();
      await settle();
    }
    await vi.waitFor(() => expect(dialog()).toBeNull());
    release();
    await settle();
    await settle();
    expect(canvas.getObjects().some(object => object.type === "image")).toBe(false);
    expect(fake.loads[0].signal?.aborted).toBe(true);
  });

  it("updates live dialog language without losing the loaded PDF or selection", async () => {
    const fake = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("language.pdf");
    await waitReady();
    await selectRange("2");
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(dialog()!.textContent).toContain(pdfImportText.en.selectionSummary("2", 1));

    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(document.getElementById("pdf-pages-title")?.textContent).toBe(pdfImportText.zh_cn.title);
    expect(dialog()!.textContent).toContain(pdfImportText.zh_cn.selectionSummary("2", 1));
    expect(rangeInput().value).toBe("2");
    expect(previewCanvas()).toBeTruthy();
    expect(fake.closeCalls()).toBe(0);
    expect(dialog()!.textContent).toContain(pdfImportText.zh_cn.stageNote);
  });

  it("closes on Escape and returns focus to the PDF pages entry without touching the draft", async () => {
    const fake = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("keyboard.pdf");
    await waitReady();
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);
    const undoBefore = undoButton().disabled;
    const redoBefore = redoButton().disabled;

    dialog()!.querySelector<HTMLButtonElement>(".pdf-pages-close")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(fake.closeCalls()).toBe(1));
    expect(document.activeElement).toBe(document.querySelector('[data-category="pdf"]'));
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled })
      .toEqual({ undo: undoBefore, redo: redoBefore });
  });

  it("rejects a batch over the cumulative pixel budget before rendering any page", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const pages: Record<number, SamplePage> = {};
    for (let page = 1; page <= 13; page++) {
      pages[page] = {
        width: 1000,
        height: 40000,
        block: { x: 0, y: 0, width: 24, height: 24 },
      };
    }
    const fake = fakeSession({ name: "tall-pages.pdf", pages, numPages: 13 });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const before = types();
    const serializedBefore = CanvasUtils.serializeCanvas(canvas);
    await openDialog();
    await chooseFile("tall-pages.pdf");
    await waitReady();
    await selectRange("1-13");
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en["batch-limit"]("tall-pages.pdf"));
    expect(fake.loads).toHaveLength(0);
    expect(types()).toEqual(before);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(serializedBefore);
    expect(MAX_PDF_SELECTED_PIXELS).toBe(50_000_000);
    expect(consoleError).toHaveBeenCalled();
  });

  it("keeps page 2 image state through library save/reopen and JSON import", async () => {
    const fake = fakeSession({ name: "reopen.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const label = canvas.getLabelCrop();
    await openDialog();
    await chooseFile("reopen.pdf");
    await waitReady();
    await clickLabeledButton(dialog()!, pdfImportText.en.nextPage);
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await clickLabeledButton(dialog()!, pdfImportText.en.selectCurrent);
    insertButton().click();
    await vi.waitFor(() => expect(types()).toContain("image"));
    await settle();
    const savedImage = CanvasUtils.serializeCanvas(canvas).objects.at(-1) as unknown as Record<string, unknown>;
    expect(savedImage.src).toBe(pageSrc(2));

    const libraryButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.library)!;
    await savePdfLabel();
    libraryButton.click();
    await settle();
    const libraryDialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .find(element => element.querySelector(".io-row"))!;
    expect(libraryDialog).toBeTruthy();
    await vi.waitFor(() => expect(libraryDialog.querySelector(".card")).toBeTruthy());
    const storedKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
      .find(key => localStorage.getItem(key)?.includes(pageSrc(2)));
    expect(storedKey).toBeTruthy();
    const stored = JSON.parse(localStorage.getItem(storedKey!)!) as { label: unknown };
    libraryDialog.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();

    // Start a fresh label and reopen the saved card from the library.
    const newButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    expect(canvas.getObjects().some(object => object.type === "image")).toBe(false);
    mockImageRestore();
    libraryButton.click();
    await settle();
    const lib2 = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .find(element => element.querySelector(".io-row"))!;
    lib2.querySelector<HTMLButtonElement>(".card .thumb")!.click();
    await vi.waitFor(() => expect(canvas.getObjects().some(object => object.type === "image")).toBe(true));
    await settle();
    const reopened = CanvasUtils.serializeCanvas(canvas).objects.at(-1) as unknown as Record<string, unknown>;
    expect(reopened).toMatchObject({
      type: "Image",
      src: pageSrc(2),
      width: label.width,
      height: label.height,
      scaleX: 1,
      scaleY: 1,
      left: 0,
      top: 0,
      originX: "left",
      originY: "top",
    });

    // Import the same artwork through the JSON entry into a cleared document.
    const template = {
      canvas: CanvasUtils.serializeCanvas(canvas),
      label: stored.label,
      csvTemplateVersion: 2,
      timestamp: Math.floor(Date.now() / 1000),
    };
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(canvas.getObjects().some(object => object.type === "image")).toBe(false);
    mockImageRestore();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(template));
    libraryButton.click();
    await settle();
    const lib3 = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .find(element => element.querySelector(".io-row"))!;
    const importJson = [...lib3.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.trim() === "Import label")!;
    importJson.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(canvas.getObjects().some(object => object.type === "image")).toBe(true));
    const imported = CanvasUtils.serializeCanvas(canvas).objects.at(-1) as unknown as Record<string, unknown>;
    expect(imported).toMatchObject({
      type: "Image",
      src: pageSrc(2),
      width: label.width,
      height: label.height,
      left: 0,
      top: 0,
    });
  });

  it("protects a newer document from a late quick PDF failure or success", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let rejectQuick!: (error: unknown) => void;
    const quickFailure = new Promise<fabric.FabricImage>((_resolve, reject) => { rejectQuick = reject; });
    pdfMock.loadPdfFirstPageImage.mockReturnValueOnce(quickFailure);
    pickSpy.mockResolvedValueOnce([pdfFile("quick-fail.pdf")] as unknown as FileList);
    document.querySelector<HTMLButtonElement>('[data-tool="pdf"]')!.click();
    await vi.waitFor(() => expect(pdfMock.loadPdfFirstPageImage).toHaveBeenCalledTimes(1));

    const newButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    rejectQuick(new PdfImportError("decode", "quick-fail.pdf", "late damaged"));
    await settle();
    expect(document.querySelector(".image-notice")).toBeNull();
    expect(canvas.getObjects().some(object => object.type === "image")).toBe(false);

    let resolveQuick!: (image: fabric.FabricImage) => void;
    const quickSuccess = new Promise<fabric.FabricImage>(resolve => { resolveQuick = resolve; });
    pdfMock.loadPdfFirstPageImage.mockReturnValueOnce(quickSuccess);
    pickSpy.mockResolvedValueOnce([pdfFile("quick-late.pdf")] as unknown as FileList);
    document.querySelector<HTMLButtonElement>('[data-tool="pdf"]')!.click();
    await vi.waitFor(() => expect(pdfMock.loadPdfFirstPageImage).toHaveBeenCalledTimes(2));
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    resolveQuick(imageFor(400, 240, pageSrc(1)));
    await settle();
    await settle();
    expect(canvas.getObjects().some(object => object.type === "image")).toBe(false);
    expect(consoleError).toHaveBeenCalled();
  });

  it("accepts the exact 16 MiB export boundary with an existing image and rejects one byte over before insertion", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const draftImage = await seedDraftImage(pngOfLength(1000));
    const label = canvas.getLabelCrop();
    const pageSource = pngOfLength(4 * 1024 * 1024, "C");
    const baseBytes = candidateJsonBytesWithPage(pageSource);
    const delta = MAX_TEMPLATE_FILE_BYTES - baseBytes;
    expect(delta).toBeGreaterThan(0);
    const baseLength = 1000;
    const targetLength = baseLength + delta;
    expect(targetLength).toBeLessThan(14 * 1024 * 1024);
    const element = draftImage.getElement() as unknown as { src: string };
    element.src = pngOfLength(targetLength);
    const exactBytes = candidateJsonBytesWithPage(pageSource);
    expect(exactBytes).toBe(MAX_TEMPLATE_FILE_BYTES);

    // One extra byte makes the real JSON export file reject the candidate.
    element.src = pngOfLength(targetLength + 1);
    expect(candidateJsonBytesWithPage(pageSource)).toBe(MAX_TEMPLATE_FILE_BYTES + 1);
    const fake = fakeSession({ name: "limit.pdf", imageSrc: () => pageSource });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const beforeTypes = types();
    const beforeActive = canvas.getActiveObject();
    const beforeHistory = { undo: undoButton().disabled, redo: redoButton().disabled };
    expect(beforeActive).toBe(draftImage);

    await openDialog();
    await chooseFile("limit.pdf");
    await waitReady();
    expect(rangeInput().value).toBe("1");
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en["label-limit"]("limit.pdf"));
    expect(dialog()!.querySelector(".insert-error")?.textContent).toContain("16 MB");
    expect(dialog()!.querySelector(".insert-error")?.textContent).toContain("not changed");
    // Draft, live selection, history, dialog range and session stay intact,
    // while the rendered pending image is released.
    expect(types()).toEqual(beforeTypes);
    expect(canvas.getActiveObject()).toBe(beforeActive);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(beforeHistory);
    expect(dialog()).toBeTruthy();
    expect(rangeInput().value).toBe("1");
    expect(insertButton().disabled).toBe(false);
    expect(fake.closeCalls()).toBe(0);
    expect(fake.createdImages).toHaveLength(1);
    expect(fake.createdImages[0].getElement()).toBeUndefined();
    expect(label.width).toBe(400);

    // The same error text follows a live interface-language switch while the
    // dialog stays open with its range and selection.
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.zh_cn["label-limit"]("limit.pdf"));
    expect(rangeInput().value).toBe("1");

    // Removing the one extra byte now passes before any live canvas change.
    element.src = pngOfLength(targetLength);
    insertButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
    await settle();
    expect(dialog()).toBeNull();
    expect(fake.loads.map(load => load.page)).toEqual([1, 1]);
    expect(fake.createdImages).toHaveLength(2);
    expect(fake.createdImages[1].getElement()).toBeDefined();
    expect(fake.closeCalls()).toBe(1);
    const exported = FileUtils.serializeLabelTemplate(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    expect(exported.file.size).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(consoleError).toHaveBeenCalled();
  });

  it("rejects an over-limit multi-page batch with existing content, keeps selection/history/range and retries with fewer pages", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const draftImage = await seedDraftImage(pageSrc(99));
    // Add a rectangle, then undo it so both Undo and Redo are available while
    // the existing draft image remains in the document.
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await vi.waitFor(() => expect(types()).toContain("rect"));
    await settle();
    mockImageRestore();
    undoButton().click();
    await settle();
    expect(types()).toEqual(["textbox", "image"]);
    expect(redoButton().disabled).toBe(false);
    const restoredDraft = canvas.getObjects().find(object => object.type === "image") as fabric.FabricImage;
    canvas.setActiveObject(restoredDraft);
    await settle();
    const hugePage = pngPrefix + "B".repeat(17 * 1024 * 1024 - pngPrefix.length);
    const fake = fakeSession({
      name: "cumulative.pdf",
      pages: {
        1: { width: 480, height: 288, block: { x: 0, y: 0, width: 24, height: 24 } },
        2: { width: 480, height: 288, block: { x: 200, y: 72, width: 24, height: 24 } },
      },
      imageSrc: page => (page === 2 ? hugePage : pageSrc(page)),
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const beforeTypes = types();
    const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
    const beforeHistory = { undo: undoButton().disabled, redo: redoButton().disabled };
    expect(beforeHistory).toEqual({ undo: false, redo: false });

    await openDialog();
    await chooseFile("cumulative.pdf");
    await waitReady();
    await selectRange("1-2");
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en["label-limit"]("cumulative.pdf"));
    expect(types()).toEqual(beforeTypes);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeCanvas);
    expect(canvas.getActiveObject()).toBe(restoredDraft);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(beforeHistory);
    expect(rangeInput().value).toBe("1-2");
    expect(dialog()!.textContent).toContain(pdfImportText.en.selectionSummary("1-2", 2));
    expect(fake.closeCalls()).toBe(0);
    expect(fake.createdImages).toHaveLength(2);
    expect(fake.createdImages.every(image => image.getElement() === undefined)).toBe(true);
    expect(draftImage).toBeTruthy();

    // Shrinking the range keeps the session and selection; one clean page fits.
    await selectRange("1");
    expect(rangeInput().value).toBe("1");
    insertButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
    await settle();
    expect(dialog()).toBeNull();
    expect(fake.loads.map(load => load.page)).toEqual([1, 2, 1]);
    expect(fake.createdImages).toHaveLength(3);
    expect(fake.createdImages[2].getElement()).toBeDefined();
    const insertedSrc = (canvas.getObjects().at(-1) as fabric.FabricImage).getSrc();
    expect(insertedSrc).toBe(pageSrc(1));

    // The earlier failure never disturbed undo/redo: the new insert is one
    // step and both directions still restore the expected drafts.
    undoButton().click();
    await settle();
    expect(types()).toEqual(beforeTypes);
    mockImageRestore();
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
    await settle();
    const redone = canvas.getObjects().at(-1) as fabric.FabricImage;
    expect(redone.getSrc()).toBe(pageSrc(1));
    expect(consoleError).toHaveBeenCalled();
  });

  it("includes the pending label thumbnail in the capacity preflight and accepts the exact boundary", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const draftImage = await seedDraftImage(pngOfLength(1000));
    const pageSource = pngOfLength(4 * 1024 * 1024, "C");
    const blankThumbnail = pngPrefix.replace("png", "jpeg") + "A".repeat(400);
    const pageThumbnail = pngPrefix.replace("png", "jpeg") + "B".repeat(2000);
    const thumbnailGrowth = pageThumbnail.length - blankThumbnail.length;
    const baseBytes = candidateJsonBytesWithPage(pageSource, blankThumbnail);
    const delta = MAX_TEMPLATE_FILE_BYTES - baseBytes;
    expect(delta).toBeGreaterThan(thumbnailGrowth);
    const baseLength = 1000;
    const targetLength = baseLength + delta - thumbnailGrowth + 1;
    expect(targetLength).toBeLessThan(14 * 1024 * 1024);

    const renderedPages = new WeakSet<HTMLCanvasElement>();
    const originalRender = fabric.FabricImage.prototype.render;
    vi.spyOn(fabric.FabricImage.prototype, "render").mockImplementation(function (
      this: fabric.FabricImage,
      ctx: CanvasRenderingContext2D,
    ) {
      if (this.getSrc() === pageSource) renderedPages.add(ctx.canvas);
      return originalRender.call(this, ctx);
    });
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
      return renderedPages.has(this) ? pageThumbnail : blankThumbnail;
    });

    const element = draftImage.getElement() as unknown as { src: string };
    element.src = pngOfLength(targetLength);
    expect(candidateJsonBytesWithPage(pageSource, blankThumbnail))
      .toBe(MAX_TEMPLATE_FILE_BYTES - thumbnailGrowth + 1);
    expect(candidateJsonBytesWithPage(pageSource, pageThumbnail))
      .toBe(MAX_TEMPLATE_FILE_BYTES + 1);

    const fake = fakeSession({ name: "thumbnail.pdf", imageSrc: () => pageSource });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const beforeTypes = types();
    const beforeActive = canvas.getActiveObject();
    const beforeCanvas = CanvasUtils.serializeCanvas(canvas);
    const beforeHistory = { undo: undoButton().disabled, redo: redoButton().disabled };
    expect(beforeActive).toBe(draftImage);

    await openDialog();
    await chooseFile("thumbnail.pdf");
    await waitReady();
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en["label-limit"]("thumbnail.pdf"));
    expect(dialog()!.querySelector(".insert-error")?.textContent).toContain("16 MB");
    expect(types()).toEqual(beforeTypes);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(beforeCanvas);
    expect(canvas.getActiveObject()).toBe(beforeActive);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(beforeHistory);
    expect(rangeInput().value).toBe("1");
    expect(fake.closeCalls()).toBe(0);
    expect(fake.createdImages).toHaveLength(1);
    expect(fake.createdImages[0].getElement()).toBeUndefined();

    element.src = pngOfLength(targetLength - 1);
    expect(candidateJsonBytesWithPage(pageSource, pageThumbnail)).toBe(MAX_TEMPLATE_FILE_BYTES);
    insertButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
    await settle();
    expect(dialog()).toBeNull();
    expect(fake.closeCalls()).toBe(1);
    expect(fake.createdImages[1].getElement()).toBeDefined();
    const exported = FileUtils.serializeLabelTemplate(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    expect(exported.file.size).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(exported.parsed.thumbnailBase64).toBe(pageThumbnail);
    expect(consoleError).toHaveBeenCalled();
  });

  it("reuses the validated preflight thumbnail while the unchanged label keeps exporting after cancel or a failed insertion", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    expect(fixture.calls()).toBe(1);

    const downloads: Blob[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return "blob:drift-export";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const exportOnce = async () => {
      const before = downloads.length;
      const panel = await openLibraryPanel();
      await exportCurrentJson(panel);
      await vi.waitFor(() => expect(downloads).toHaveLength(before + 1));
      const exported = await downloads.at(-1)!.text();
      const parsed = StoredLabelTemplateSchema.parse(JSON.parse(exported));
      panel.querySelector<HTMLButtonElement>(".dialog-close")!.click();
      await settle();
      return { parsed, bytes: new TextEncoder().encode(exported).length };
    };

    const first = await exportOnce();
    const parsed = first.parsed;
    expect(first.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(parsed.canvas.objects).toHaveLength(beforeTypes.length + 1);
    // The normal export rendered the longer thumbnail first and only the
    // exact-body fallback reused the validated preflight thumbnail.
    expect(fixture.calls()).toBe(2);

    // Merely opening the PDF dialog and cancelling with Escape does not alter
    // the confirmed label body, so its export path stays available.
    await openDialog();
    dialog()!.querySelector<HTMLButtonElement>(".pdf-pages-close")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(dialog()).toBeNull();
    const afterCancel = await exportOnce();
    expect(afterCancel.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(afterCancel.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(afterCancel.parsed.canvas).toEqual(parsed.canvas);
    expect(afterCancel.parsed.label).toEqual(parsed.label);
    expect(afterCancel.parsed.title).toBe(parsed.title);
    expect(fixture.calls()).toBe(3);

    // A rejected new PDF insertion leaves the draft and its confirmed thumbnail
    // untouched; the pending layer's thumbnail is never installed.
    const rejected = fakeSession({
      name: "additional.pdf",
      imageSrc: () => pngOfLength(4 * 1024 * 1024, "E"),
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(rejected.session);
    const liveTypes = types();
    await openDialog();
    await chooseFile("additional.pdf");
    await waitReady();
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    expect(dialog()!.querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en["label-limit"]("additional.pdf"));
    expect(types()).toEqual(liveTypes);
    dialog()!.querySelector<HTMLButtonElement>(".pdf-pages-close")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(dialog()).toBeNull();
    const afterRejection = await exportOnce();
    expect(afterRejection.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(afterRejection.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(afterRejection.parsed.canvas).toEqual(parsed.canvas);
    expect(afterRejection.parsed.canvas.objects).toHaveLength(liveTypes.length);
    expect(createUrl).toHaveBeenCalledTimes(3);
    expect(downloads).toHaveLength(3);
    // The rejected preflight also painted a pending thumbnail, which was
    // discarded rather than installed; the final export used the old one.
    expect(fixture.calls()).toBe(5);
    fixture.consoleError.mockRestore();
  });

  it("rejects a default export when the label changed after a boundary preflight", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    await insertDriftedPdfPage();
    expect(fixture.calls()).toBe(1);

    // Edit the canvas after the preflight; the serialized body no longer
    // matches even though the thumbnail drift alone would exceed the limit.
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await vi.waitFor(() => expect(types()).toContain("rect"));
    await settle();

    const downloads: Blob[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return "blob:changed";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent).toMatch(/larger than 16 MB/);
    expect(createUrl).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    // Only the preflight render and this refused export rendered thumbnails.
    expect(fixture.calls()).toBe(2);
    fixture.consoleError.mockRestore();
  });

  it("does not reuse a preflight thumbnail from a previous document after New and reopening the same label without a thumbnail", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    const savedObjectCount = canvas.getObjects().length;
    const saved = StoredLabelTemplateSchema.parse(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    delete saved.thumbnailBase64;
    const savedTemplate = JSON.stringify(saved);

    topbarButton(topbarText.en.newLabel).click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(canvas.getObjects().length).not.toBe(savedObjectCount);
    expect(types()).toEqual([]);

    mockImageRestore();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(savedTemplate);
    let panel = await openLibraryPanel();
    const importJson = [...panel.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.trim() === "Import label")!;
    importJson.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
    expect(canvas.getObjects().length).toBe(savedObjectCount);
    await vi.waitFor(() => expect(libraryPanel()).toBeUndefined());
    await settle();

    const downloads: Blob[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return "blob:new-document";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent).toMatch(/larger than 16 MB/);
    expect(createUrl).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    fixture.consoleError.mockRestore();
  });

  it("reuses a reopened label's own saved thumbnail for the same unchanged body", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    expect(fixture.calls()).toBe(1);
    const ownThumbnail = pngPrefix.replace("png", "jpeg") + "C".repeat(1800);
    const opened = StoredLabelTemplateSchema.parse(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    opened.thumbnailBase64 = ownThumbnail;
    const openedText = JSON.stringify(opened);
    expect(new TextEncoder().encode(openedText).length)
      .toBe(MAX_TEMPLATE_FILE_BYTES - (fixture.preflightThumbnail.length - ownThumbnail.length));

    topbarButton(topbarText.en.newLabel).click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(types()).toEqual([]);

    mockImageRestore();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(openedText);
    let panel = await openLibraryPanel();
    const importJson = [...panel.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.trim() === "Import label")!;
    importJson.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(types()).toEqual([...beforeTypes, "image"]));
    await vi.waitFor(() => expect(libraryPanel()).toBeUndefined());
    await settle();

    const downloads: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return "blob:reopened-export";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    const exported = await downloads[0].text();
    const parsed = StoredLabelTemplateSchema.parse(JSON.parse(exported));
    expect(new TextEncoder().encode(exported).length)
      .toBe(MAX_TEMPLATE_FILE_BYTES - (fixture.preflightThumbnail.length - ownThumbnail.length));
    expect(parsed.thumbnailBase64).toBe(ownThumbnail);
    expect(parsed.thumbnailBase64).not.toBe(fixture.preflightThumbnail);
    expect(parsed.canvas).toEqual(opened.canvas);
    expect(parsed.label).toEqual(opened.label);
    expect(parsed.title).toBe(opened.title);
    expect(parsed.canvas.objects).toHaveLength(beforeTypes.length + 1);
    expect(fixture.calls()).toBe(3);
    panel.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();

    // Any body edit after reopening keeps protecting the fallback.
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await vi.waitFor(() => expect(types()).toContain("rect"));
    await settle();
    panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent).toMatch(/larger than 16 MB/);
    expect(downloads).toHaveLength(1);
    expect(fixture.calls()).toBe(4);
    fixture.consoleError.mockRestore();
  });

  it("reuses a validated history snapshot after redo and isolates the restored critical draft", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    expect(fixture.calls()).toBe(1);
    const restoredTypes = [...beforeTypes, "image"];

    // Undo the PDF insertion and redo it through real history restoration.
    mockImageRestore();
    undoButton().click();
    await settle();
    expect(types()).toEqual(beforeTypes);
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual(restoredTypes));
    await settle();
    expect(types()).toEqual(restoredTypes);

    const downloads: Blob[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return "blob:history-export";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const exportDefault = async () => {
      const before = downloads.length;
      const panel = await openLibraryPanel();
      await exportCurrentJson(panel);
      await vi.waitFor(() => expect(downloads).toHaveLength(before + 1));
      const text = await downloads.at(-1)!.text();
      const parsed = StoredLabelTemplateSchema.parse(JSON.parse(text));
      panel.querySelector<HTMLButtonElement>(".dialog-close")!.click();
      await settle();
      return { parsed, text, bytes: new TextEncoder().encode(text).length };
    };

    const redone = await exportDefault();
    expect(redone.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(redone.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(redone.parsed.canvas.objects).toHaveLength(restoredTypes.length);
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(fixture.calls()).toBe(2);

    // A changed body cannot borrow the restored snapshot's thumbnail.
    document.querySelector<HTMLButtonElement>('[data-tool="rect"]')!.click();
    await vi.waitFor(() => expect(types()).toContain("rect"));
    await settle();
    let panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent).toMatch(/larger than 16 MB/);
    expect(downloads).toHaveLength(1);
    panel.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();
    expect(fixture.calls()).toBe(3);

    // Undoing the extra edit returns to the same critical history snapshot.
    undoButton().click();
    await settle();
    expect(types()).toEqual(restoredTypes);
    const recovered = await exportDefault();
    expect(recovered.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(recovered.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(recovered.parsed.canvas).toEqual(redone.parsed.canvas);
    expect(fixture.calls()).toBe(4);

    const importJson = async (text: string, expectedTypes: string[]) => {
      topbarButton(topbarText.en.newLabel).click();
      await settle();
      document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
      await settle();
      if (document.querySelector(".replace-danger")) {
        document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
        await settle();
      }
      vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(text);
      const library = await openLibraryPanel();
      const importButton = [...library.querySelectorAll<HTMLButtonElement>("button")]
        .find(button => button.textContent?.trim() === "Import label")!;
      importButton.click();
      await settle();
      if (document.querySelector(".replace-danger")) {
        document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
        await settle();
      }
      await vi.waitFor(() => expect(types()).toEqual(expectedTypes));
      await vi.waitFor(() => expect(libraryPanel()).toBeUndefined());
      await settle();
    };

    // The redone download is a complete archive that reopens with all layers.
    await importJson(redone.text, restoredTypes);
    expect(canvas.getObjects()).toHaveLength(restoredTypes.length);
    expect((canvas.getObjects().at(-1) as fabric.FabricImage).getSrc()).toBe(fixture.pageSource);
    const reopenedExport = await exportDefault();
    expect(reopenedExport.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(reopenedExport.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(reopenedExport.parsed.canvas).toEqual(redone.parsed.canvas);
    expect(createUrl).toHaveBeenCalledTimes(3);
    expect(fixture.calls()).toBe(5);

    // The same body in another document without a thumbnail must not reuse the
    // previous document's historical record.
    const { thumbnailBase64: _omitted, ...withoutThumbnail } = redone.parsed;
    expect(withoutThumbnail).not.toHaveProperty("thumbnailBase64");
    await importJson(JSON.stringify(withoutThumbnail), restoredTypes);
    panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent).toMatch(/larger than 16 MB/);
    expect(downloads).toHaveLength(3);
    panel.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();
    expect(fixture.calls()).toBe(6);
    fixture.consoleError.mockRestore();
  }, 15000);

  it("keeps the default archive after a confirmed retired-font rejection without an earlier download, then reopens it", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    const restoredTypes = [...beforeTypes, "image"];
    const { downloads, createUrl } = captureDownloadBlobs();
    mockImageRestore();
    undoButton().click();
    await settle();
    expect(types()).toEqual(beforeTypes);
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual(restoredTypes));
    await settle();

    const original = StoredLabelTemplateSchema.parse(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    const originalBody = FileUtils.exportedLabelBodyFingerprint(original);
    const originalSources = canvas.getObjects()
      .filter(object => object.type === "image")
      .map(object => (object as fabric.FabricImage).getSrc());
    expect(downloads).toHaveLength(0);

    const legacy = ExportedLabelTemplateSchema.parse({
      title: "Retired icon",
      label: draftLabelProps(),
      timestamp: 4242,
      canvas: {
        version: "7.4.0",
        objects: [{
          type: "Textbox",
          text: String.fromCodePoint(0xe88a),
          fontFamily: "LabelDesk Icons",
          fontSize: 100,
          width: 100,
          height: 100,
          left: 120,
          top: 48,
          originX: "center",
          originY: "center",
          fill: "black",
          textAlign: "center",
          lineHeight: 1,
        }],
      },
    });
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(JSON.stringify(legacy));
    const panel = await openLibraryPanel();
    libraryImportButton(panel).click();
    await vi.waitFor(() => expect(document.querySelector(".replace-danger")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent)
      .toMatch(/retired built-in icon font|icon font/i);
    expect(types()).toEqual(restoredTypes);
    expect(downloads).toHaveLength(0);
    expect(createUrl).not.toHaveBeenCalled();

    const downloaded = await downloadDefaultArchive(panel, downloads);
    expect(downloaded.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(downloaded.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(FileUtils.exportedLabelBodyFingerprint(downloaded.parsed)).toBe(originalBody);
    expect(downloaded.parsed.canvas.objects).toHaveLength(restoredTypes.length);
    expect(downloaded.parsed.canvas.objects
      .filter(object => object.type === "Image")
      .map(object => (object as { src?: string }).src)).toEqual(originalSources);

    panel.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();
    topbarButton(topbarText.en.newLabel).click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(types()).toEqual([]);

    const reopenedPanel = await openLibraryPanel();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile").mockResolvedValueOnce(downloaded.text);
    libraryImportButton(reopenedPanel).click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(types()).toEqual(restoredTypes));
    await vi.waitFor(() => expect(libraryPanel()).toBeUndefined());
    await settle();
    expect(canvas.getObjects()
      .filter(object => object.type === "image")
      .map(object => (object as fabric.FabricImage).getSrc())).toEqual(originalSources);

    const reopenedPanelAgain = await openLibraryPanel();
    const reopenedDownload = await downloadDefaultArchive(reopenedPanelAgain, downloads);
    expect(reopenedDownload.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(reopenedDownload.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(FileUtils.exportedLabelBodyFingerprint(reopenedDownload.parsed)).toBe(originalBody);
    expect(reopenedDownload.parsed.canvas).toEqual(downloaded.parsed.canvas);
    fixture.consoleError.mockRestore();
  });

  it("keeps the direct archive when a library replacement rolls back after its target changes", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    const restoredTypes = [...beforeTypes, "image"];
    const { downloads, createUrl } = captureDownloadBlobs();
    mockImageRestore();
    undoButton().click();
    await settle();
    expect(types()).toEqual(beforeTypes);
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual(restoredTypes));
    await settle();

    const original = StoredLabelTemplateSchema.parse(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    const originalBody = FileUtils.exportedLabelBodyFingerprint(original);
    const originalSources = canvas.getObjects()
      .filter(object => object.type === "image")
      .map(object => (object as fabric.FabricImage).getSrc());
    const targetTemplate = ExportedLabelTemplateSchema.parse({
      title: "Rollback target",
      label: draftLabelProps(),
      timestamp: 4242,
      canvas: {
        version: "7.4.0",
        objects: [{ type: "Circle", radius: 14, left: 10, top: 10 }],
      },
    });
    expect(LocalStoragePersistence.saveLabels([targetTemplate]))
      .toEqual({ zodErrors: [], otherErrors: [] });
    const targetKey = Object.keys(localStorage)
      .find(key => localStorage.getItem(key)?.includes('"Rollback target"'))!;
    expect(targetKey).toBeTruthy();

    const panel = await openLibraryPanel();
    await vi.waitFor(() => expect(panel.querySelectorAll(".card")).toHaveLength(1));
    const load = FileUtils.loadCanvasState.bind(FileUtils);
    vi.spyOn(FileUtils, "loadCanvasState").mockImplementationOnce(async (destination, state) => {
      await load(destination, state);
      localStorage.removeItem(targetKey);
    });
    panel.querySelector<HTMLButtonElement>(".card .thumb")!.click();
    await vi.waitFor(() => expect(document.querySelector(".replace-danger")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent)
      .toContain("This archive changed or was removed");
    expect(types()).toEqual(restoredTypes);
    expect(canvas.getObjects()
      .filter(object => object.type === "image")
      .map(object => (object as fabric.FabricImage).getSrc())).toEqual(originalSources);
    expect(downloads).toHaveLength(0);

    const downloaded = await downloadDefaultArchive(panel, downloads);
    expect(downloaded.bytes).toBe(MAX_TEMPLATE_FILE_BYTES);
    expect(downloaded.parsed.thumbnailBase64).toBe(fixture.preflightThumbnail);
    expect(FileUtils.exportedLabelBodyFingerprint(downloaded.parsed)).toBe(originalBody);
    expect(downloaded.parsed.canvas.objects).toHaveLength(restoredTypes.length);
    expect(createUrl).toHaveBeenCalledTimes(1);
    fixture.consoleError.mockRestore();
  });

  it("does not lend the previous thumbnail when a failed replacement cannot restore the old label", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    const restoredTypes = [...beforeTypes, "image"];
    const { downloads, createUrl } = captureDownloadBlobs();
    mockImageRestore();
    const exported = StoredLabelTemplateSchema.parse(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    const { thumbnailBase64: _thumbnail, ...withoutThumbnail } = exported;
    const load = FileUtils.loadCanvasState.bind(FileUtils);
    const loads = vi.spyOn(FileUtils, "loadCanvasState");
    loads.mockImplementationOnce(async (destination, state) => {
      await load(destination, state);
      throw new Error("failed to finish installing the incoming label");
    });
    loads.mockRejectedValueOnce(new Error("cannot restore original canvas"));
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile")
      .mockResolvedValueOnce(JSON.stringify(withoutThumbnail));
    const panel = await openLibraryPanel();
    libraryImportButton(panel).click();
    await vi.waitFor(() => expect(document.querySelector(".replace-danger")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent)
      .toContain("failed to finish installing the incoming label");
    expect(types()).toEqual(restoredTypes);
    expect(downloads).toHaveLength(0);

    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')?.textContent)
      .toMatch(/larger than 16 MB/));
    expect(createUrl).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    fixture.consoleError.mockRestore();
  });

  it("does not lend a critical draft thumbnail to a successful same-body replacement without its own", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    const beforeTypes = await insertDriftedPdfPage();
    const restoredTypes = [...beforeTypes, "image"];
    const { downloads, createUrl } = captureDownloadBlobs();
    mockImageRestore();
    const exported = StoredLabelTemplateSchema.parse(
      FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []),
    );
    const { thumbnailBase64: _thumbnail, ...withoutThumbnail } = exported;
    let panel = await openLibraryPanel();
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile")
      .mockResolvedValueOnce(JSON.stringify(withoutThumbnail));
    libraryImportButton(panel).click();
    await vi.waitFor(() => expect(document.querySelector(".replace-danger")).toBeTruthy());
    document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
    await vi.waitFor(() => expect(types()).toEqual(restoredTypes));
    await vi.waitFor(() => expect(libraryPanel()).toBeUndefined());
    await settle();

    panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).toBeTruthy());
    expect(panel.querySelector('[role="alert"]')!.textContent).toMatch(/larger than 16 MB/);
    expect(createUrl).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);

    const ownThumbnail = pngPrefix.replace("png", "jpeg") + "O".repeat(1800);
    vi.spyOn(FileUtils, "pickAndReadSingleTextFile")
      .mockResolvedValueOnce(JSON.stringify({ ...withoutThumbnail, thumbnailBase64: ownThumbnail }));
    libraryImportButton(panel).click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(libraryPanel()).toBeUndefined());
    await settle();
    expect(types()).toEqual(restoredTypes);

    const downloadedPanel = await openLibraryPanel();
    const downloaded = await downloadDefaultArchive(downloadedPanel, downloads);
    expect(downloaded.bytes).toBe(MAX_TEMPLATE_FILE_BYTES - 200);
    expect(downloaded.parsed.thumbnailBase64).toBe(ownThumbnail);
    expect(downloaded.parsed.thumbnailBase64).not.toBe(fixture.preflightThumbnail);
    expect(downloaded.parsed.canvas).toEqual(exported.canvas);
    fixture.consoleError.mockRestore();
  });

  it("does not reuse a captured snapshot thumbnail for a late export after the document is replaced", async () => {
    const fixture = await seedDriftedThumbnailFixture();
    await insertDriftedPdfPage();
    const { downloads, createUrl } = captureDownloadBlobs();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const save = vi.spyOn(FileUtils, "saveLabelAsJson").mockImplementationOnce(async () => {
      await pending;
      throw new ImportFileError('Label JSON "late.json" is larger than 16 MB.', {
        code: "too-large",
        name: "late.json",
        maximumBytes: MAX_TEMPLATE_FILE_BYTES,
        maximumMb: 16,
      });
    });
    const panel = await openLibraryPanel();
    await exportCurrentJson(panel);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    topbarButton(topbarText.en.newLabel).click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    await vi.waitFor(() => expect(types()).toEqual([]));
    release();
    await settle();
    await settle();
    expect(createUrl).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    fixture.consoleError.mockRestore();
  });

  it("reports a non-capacity preflight failure without claiming the 16 MB limit", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const draftImage = await seedDraftImage(pageSrc(99));
    const fake = fakeSession({ name: "broken-label.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    vi.spyOn(FileUtils, "assertExportedLabelWithinFileLimit").mockImplementation(() => {
      throw new Error("label schema invalid");
    });
    const beforeTypes = types();
    const beforeActive = canvas.getActiveObject();
    const beforeHistory = { undo: undoButton().disabled, redo: redoButton().disabled };
    expect(beforeActive).toBe(draftImage);

    await openDialog();
    await chooseFile("broken-label.pdf");
    await waitReady();
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    const message = dialog()!.querySelector(".insert-error")?.textContent;
    expect(message).toBe(pdfImportText.en.render("broken-label.pdf"));
    expect(message).not.toContain("16 MB");
    expect(message).not.toMatch(/label JSON/i);
    expect(types()).toEqual(beforeTypes);
    expect(canvas.getActiveObject()).toBe(beforeActive);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(beforeHistory);
    expect(rangeInput().value).toBe("1");
    expect(fake.closeCalls()).toBe(0);
    expect(fake.createdImages).toHaveLength(1);
    expect(fake.createdImages[0].getElement()).toBeUndefined();
    expect(consoleError).toHaveBeenCalled();
  });

  it("adds paged PDF backgrounds with source page metadata behind shared objects and switches pages", async () => {
    const fake = fakeSession({ name: "two-paged.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const shared = new fabric.Rect({
      left: 12, top: 10, width: 20, height: 10, fill: "#000000",
    });
    canvas.add(shared);
    canvas.renderAll();
    canvas.fire("object:modified", { target: shared });
    await settle();
    const beforeTypes = types();
    const label = canvas.getLabelCrop();

    await openDialog();
    await chooseFile("two-paged.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    expect(dialog()!.querySelector("[data-pdf-output-mode]")?.getAttribute("data-pdf-output-mode"))
      .toBe("pages");
    expect(dialog()!.textContent).toContain(pdfImportText.en.pagesStageNote);
    expect(insertButton().textContent).toContain("Output 2 pages");
    insertButton().click();
    await vi.waitFor(() => expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    expect(fake.loads.map(load => [load.page, load.width])).toEqual([[1, label.width], [2, label.width]]);
    // Base layers stay behind existing shared objects.
    const objects = canvas.getObjects();
    expect(objects.at(-1)).toBe(shared);
    const images = objects.slice(0, 2) as fabric.FabricImage[];
    expect(images.map(image => readPdfPageMeta(image)?.sourcePage)).toEqual([1, 2]);
    expect(images.map(image => image.getSrc())).toEqual([pageSrc(1), pageSrc(2)]);
    expect(images.map(image => readPdfPageMeta(image)?.order)).toEqual([1, 2]);
    for (const image of images) {
      expect(geometryOf(image)).toEqual({
        width: label.width,
        height: label.height,
        scaleX: 1,
        scaleY: 1,
        left: 0,
        top: 0,
        originX: "left",
        originY: "top",
        scaledWidth: label.width,
        scaledHeight: label.height,
      });
    }
    const saved = CanvasUtils.serializeCanvas(canvas).objects as unknown as Record<string, unknown>[];
    expect(saved.slice(0, 2).map(node =>
      (node.labelDeskPdfPage as { sourcePage: number; order: number }).sourcePage)).toEqual([1, 2]);
    expect(saved.at(-1)).toMatchObject({ type: "Rect" });

    expect(pageBar().classList.contains("active-pages")).toBe(true);
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["1", "2"]);
    expect(pageBar().querySelector("[data-pdf-page-position]")?.getAttribute("data-pdf-source-page"))
      .toBe("1");
    expect((canvas as unknown as { pdfActivePageId: string }).pdfActivePageId)
      .toBe(readPdfPageMeta(images[0])!.pageId);
    pageChips()[1].click();
    await settle();
    expect(pageBar().querySelector("[data-pdf-page-position]")?.getAttribute("data-pdf-source-page"))
      .toBe("2");
    expect((canvas as unknown as { pdfActivePageId: string }).pdfActivePageId)
      .toBe(readPdfPageMeta(images[1])!.pageId);

    // Both base layers are removed/restored as one undo step.
    undoButton().click();
    await settle();
    expect(types()).toEqual(beforeTypes);
    expect(pageBar().classList.contains("active-pages")).toBe(false);
    mockImageRestore();
    redoButton().click();
    await vi.waitFor(() =>
      expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    const restored = canvas.getObjects().filter(object => object.type === "image");
    expect(restored.map(object => readPdfPageMeta(object)?.sourcePage)).toEqual([1, 2]);
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["1", "2"]);

    // Inactive page backgrounds are neither marquee-selectable nor part of
    // Select All; the current page background and shared objects are.
    const sharedAfter = canvas.getObjects().find(object => object.type === "rect")!;
    const marquee = canvas.collectObjects({
      left: -10, top: -10, width: label.width + 20, height: label.height + 20,
    });
    expect(marquee.filter(object => readPdfPageMeta(object)).map(object =>
      readPdfPageMeta(object)?.sourcePage)).toEqual([1]);
    expect(marquee).toContain(sharedAfter);
    const area = document.querySelector<HTMLElement>(".canvas-area")!;
    area.focus();
    area.dispatchEvent(new KeyboardEvent("keydown", {
      key: "a", ctrlKey: true, bubbles: true, cancelable: true,
    }));
    await settle();
    const selected = canvas.getActiveObjects();
    expect(selected.filter(object => readPdfPageMeta(object)).map(object =>
      readPdfPageMeta(object)?.sourcePage)).toEqual([1]);
    expect(selected).toContain(sharedAfter);
  });

  it("keeps the original draft when a paged output exceeds the whole-label JSON limit", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const huge = pngOfLength(9 * 1024 * 1024, "Q");
    const fake = fakeSession({ name: "huge-paged.pdf", imageSrc: () => huge });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const beforeTypes = types();
    const before = CanvasUtils.serializeCanvas(canvas);
    const historyBefore = { undo: undoButton().disabled, redo: redoButton().disabled };

    await openDialog();
    await chooseFile("huge-paged.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    insertButton().click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".insert-error")).toBeTruthy());
    await settle();
    const message = dialog()!.querySelector(".insert-error")?.textContent ?? "";
    expect(message).toBe(pdfImportText.en["label-limit"]("huge-paged.pdf"));
    expect(message).toContain("16 MB");
    expect(types()).toEqual(beforeTypes);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(before);
    expect({ undo: undoButton().disabled, redo: redoButton().disabled }).toEqual(historyBefore);
    expect(rangeInput().value).toBe("1-2");
    expect(dialog()!.textContent).toContain(pdfImportText.en.selectionSummary("1-2", 2));
    expect(fake.createdImages).toHaveLength(2);
    expect(fake.createdImages.every(image => image.getElement() === undefined)).toBe(true);
    expect(consoleError).toHaveBeenCalled();
  });

  it("saves and reopens every paged PDF background offline through the local library", async () => {
    const fake = fakeSession({ name: "offline-paged.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    const shared = new fabric.Rect({
      left: 30, top: 20, width: 18, height: 12, fill: "#000000",
    });
    await openDialog();
    await chooseFile("offline-paged.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    insertButton().click();
    await vi.waitFor(() => expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    canvas.add(shared);
    canvas.renderAll();

    const libraryButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.library)!;
    await savePdfLabel();
    libraryButton.click();
    await settle();
    const libraryDialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .find(element => element.querySelector(".io-row"))!;
    await vi.waitFor(() => expect(libraryDialog.querySelector(".card")).toBeTruthy());
    const storedKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
      .find(key => localStorage.getItem(key)?.includes("offline-paged.pdf"));
    expect(storedKey).toBeTruthy();
    const stored = JSON.parse(localStorage.getItem(storedKey!)!) as {
      canvas: { objects: Array<Record<string, unknown>> };
    };
    const storedPages = stored.canvas.objects
      .filter(node => node.labelDeskPdfPage)
      .map(node => node.labelDeskPdfPage as { sourcePage: number; order: number; fileName: string });
    expect(storedPages.map(page => [page.sourcePage, page.order, page.fileName]))
      .toEqual([[1, 1, "offline-paged.pdf"], [2, 2, "offline-paged.pdf"]]);
    expect(stored.canvas.objects.some(node => node.type === "Rect")).toBe(true);
    libraryDialog.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();

    const newButton = [...document.querySelectorAll<HTMLButtonElement>(".topbar .menu-btn")]
      .find(button => button.textContent?.trim() === topbarText.en.newLabel)!;
    newButton.click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    expect(canvas.getObjects()).toHaveLength(0);
    expect(pageBar().classList.contains("active-pages")).toBe(false);
    const callsBefore = pdfMock.openPdfSession.mock.calls.length;
    mockImageRestore();
    libraryButton.click();
    await settle();
    const lib2 = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .find(element => element.querySelector(".io-row"))!;
    lib2.querySelector<HTMLButtonElement>(".card .thumb")!.click();
    await vi.waitFor(() =>
      expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    const reopenedImages = canvas.getObjects().filter(object => object.type === "image");
    expect(reopenedImages.map(object => readPdfPageMeta(object)?.sourcePage)).toEqual([1, 2]);
    expect(reopenedImages.map(object => (object as fabric.FabricImage).getSrc()))
      .toEqual([pageSrc(1), pageSrc(2)]);
    expect(canvas.getObjects().some(object => object.type === "rect")).toBe(true);
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["1", "2"]);
    expect(pageBar().classList.contains("active-pages")).toBe(true);
    expect(pdfMock.openPdfSession.mock.calls.length).toBe(callsBefore);
  });

  it("distinguishes the off-paper editing page from the first output page until the user switches", async () => {
    const fake = fakeSession({ name: "chips.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("chips.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    insertButton().click();
    await vi.waitFor(() => expect(pageChips()).toHaveLength(2));
    const first = canvas.getObjects().find(o => readPdfPageMeta(o)?.sourcePage === 1)!;
    const current = () => pageChips().filter(b => b.classList.contains("active") || b.hasAttribute("aria-current"));
    const note = () => pageBar().querySelector("[role=status]")?.textContent?.trim();
    expect(current().map(b => b.dataset.pdfSourcePage)).toEqual(["1"]);
    first.set({ left: canvas.getLabelCrop().width + 200 });
    canvas.fire("object:modified", { target: first });
    await settle();
    expect(pageChips().map(b => b.dataset.pdfSourcePage)).toEqual(["2"]);
    expect(current()).toHaveLength(0);
    expect(note()).toBe("Editing page 1 outside the label");
    localStorage.setItem("locale", "zh_cn");
    window.dispatchEvent(new StorageEvent("storage", { key: "locale", newValue: "zh_cn" }));
    await settle();
    expect(note()).toBe("正在编辑纸外第 1 页");
    pageChips()[0].click();
    await settle();
    expect(note()).toBeUndefined();
    expect(current().map(b => b.dataset.pdfSourcePage)).toEqual(["2"]);
    expect(pageChips()[0].getAttribute("aria-current")).toBe("page");
  });

  it("keeps only in-paper PDF pages in output, history and reopen while the off-paper page stays editable", async () => {
    const fake = fakeSession({ name: "spill.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("spill.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    insertButton().click();
    await vi.waitFor(() => expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    const label = canvas.getLabelCrop();
    const [first, second] = canvas.getObjects()
      .filter(object => object.type === "image") as fabric.FabricImage[];
    const firstMeta = readPdfPageMeta(first)!;
    const secondMeta = readPdfPageMeta(second)!;
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["1", "2"]);

    // Move page 1 completely outside the white paper. The live editor keeps it
    // selected and editable, while output pages contain only page 2.
    first.set({ left: label.width + 200, top: 0 });
    canvas.fire("object:modified", { target: first });
    await settle();
    expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2);
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["2"]);
    expect(pageBar().querySelector("[data-pdf-page-position]")?.getAttribute("data-pdf-source-page"))
      .toBe("2");
    expect((canvas as unknown as { pdfActivePageId: string | null }).pdfActivePageId)
      .toBe(firstMeta.pageId);

    const exported = FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []);
    const exportedPages = (exported.canvas.objects as unknown as Record<string, unknown>[])
      .filter(node => node.labelDeskPdfPage !== undefined);
    expect(exportedPages).toHaveLength(1);
    expect(exportedPages[0]).toMatchObject({ src: pageSrc(2) });
    expect(exportedPages[0].labelDeskPdfPage).toMatchObject({
      pageId: secondMeta.pageId,
      sourcePage: 2,
      order: 2,
      fileName: "spill.pdf",
    });
    const exportedJson = JSON.stringify(exported);
    expect(exportedJson).not.toContain(pageSrc(1));
    expect(exportedJson).not.toContain(firstMeta.pageId);

    // Undo restores the complete paged document; redo excludes page 1 again.
    mockImageRestore();
    undoButton().click();
    await vi.waitFor(() =>
      expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["1", "2"]));
    await settle();
    expect(pageChips()[0].getAttribute("aria-current")).toBe("page");
    expect(pageBar().querySelector("[role=status]")).toBeNull();
    redoButton().click();
    await vi.waitFor(() =>
      expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["2"]));
    await settle();
    expect(pageChips()[0].hasAttribute("aria-current")).toBe(false);
    expect(pageBar().querySelector("[role=status]")?.textContent).toContain("Editing page 1 outside the label");
    expect((canvas as unknown as { pdfActivePageId: string | null }).pdfActivePageId)
      .toBe(firstMeta.pageId);

    // Library save and reopen keep the remaining page identity/order and its
    // PNG, without the temporary page or its metadata.
    const libraryButton = topbarButton(topbarText.en.library);
    await savePdfLabel();
    libraryButton.click();
    await settle();
    const libraryDialog = libraryPanel()!;
    await vi.waitFor(() => expect(libraryDialog.querySelector(".card")).toBeTruthy());
    const storedKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
      .find(key => localStorage.getItem(key)?.includes("spill.pdf"));
    expect(storedKey).toBeTruthy();
    const stored = JSON.parse(localStorage.getItem(storedKey!)!) as {
      canvas: { objects: Array<Record<string, unknown>> };
    };
    const storedPages = stored.canvas.objects
      .filter(node => node.labelDeskPdfPage !== undefined)
      .map(node => node.labelDeskPdfPage as { pageId: string; sourcePage: number; order: number });
    expect(storedPages).toEqual([{
      version: 1,
      pageId: secondMeta.pageId,
      sourcePage: 2,
      sourcePageCount: 2,
      order: 2,
      fileName: "spill.pdf",
      importId: secondMeta.importId,
    }]);
    expect(JSON.stringify(stored)).not.toContain(pageSrc(1));
    libraryDialog.querySelector<HTMLButtonElement>(".dialog-close")!.click();
    await settle();

    topbarButton(topbarText.en.newLabel).click();
    await settle();
    document.querySelector<HTMLButtonElement>("[data-create-label]")!.click();
    await settle();
    if (document.querySelector(".replace-danger")) {
      document.querySelector<HTMLButtonElement>(".replace-danger")!.click();
      await settle();
    }
    expect(canvas.getObjects()).toHaveLength(0);
    mockImageRestore();
    libraryButton.click();
    await settle();
    const reopenedPanel = libraryPanel()!;
    reopenedPanel.querySelector<HTMLButtonElement>(".card .thumb")!.click();
    await vi.waitFor(() => expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(1));
    await settle();
    const reopened = canvas.getObjects().find(object => object.type === "image") as fabric.FabricImage;
    expect(reopened.getSrc()).toBe(pageSrc(2));
    expect(readPdfPageMeta(reopened)).toMatchObject({
      pageId: secondMeta.pageId,
      sourcePage: 2,
      order: 2,
      fileName: "spill.pdf",
    });
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["2"]);
    expect(pageBar().classList.contains("active-pages")).toBe(true);
    expect(pageChips()[0].getAttribute("aria-current")).toBe("page");
    expect(pageBar().querySelector("[role=status]")).toBeNull();
  });

  it("falls back to an ordinary document and keeps every page draggable when all PDF pages are outside paper", async () => {
    const fake = fakeSession({ name: "all-out.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("all-out.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    insertButton().click();
    await vi.waitFor(() => expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    const label = canvas.getLabelCrop();
    const [first, second] = canvas.getObjects()
      .filter(object => object.type === "image") as fabric.FabricImage[];
    first.set({ left: label.width + 200, top: 0 });
    second.set({ left: label.width + 300, top: 0 });
    canvas.fire("object:modified", { target: second });
    await settle();

    expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2);
    expect(pageBar().classList.contains("active-pages")).toBe(false);
    expect((canvas as unknown as { pdfActivePageId: string | null }).pdfActivePageId).toBeNull();
    const exported = FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []);
    const exportedObjects = exported.canvas.objects as unknown as Record<string, unknown>[];
    expect(exportedObjects.some(node => node.labelDeskPdfPage !== undefined)).toBe(false);
    expect(JSON.stringify(exported)).not.toContain(pageSrc(1));
    expect(JSON.stringify(exported)).not.toContain(pageSrc(2));

    // With page isolation released, dragging page 1 back onto the paper restores
    // paged output with the remaining page's original identity.
    first.set({ left: 0, top: 0 });
    canvas.fire("object:modified", { target: first });
    await settle();
    expect(pageBar().classList.contains("active-pages")).toBe(true);
    expect(pageChips().map(button => button.dataset.pdfSourcePage)).toEqual(["1"]);
    expect((canvas as unknown as { pdfActivePageId: string | null }).pdfActivePageId)
      .toBe(readPdfPageMeta(first)!.pageId);
    const restored = FileUtils.makeExportedLabel(canvas, draftLabelProps(), false, false, []);
    const restoredPages = (restored.canvas.objects as unknown as Record<string, unknown>[])
      .filter(node => node.labelDeskPdfPage !== undefined);
    expect(restoredPages).toHaveLength(1);
    expect(restoredPages[0]).toMatchObject({ src: pageSrc(1) });
    expect(restoredPages[0].labelDeskPdfPage).toMatchObject({
      pageId: readPdfPageMeta(first)!.pageId,
      sourcePage: 1,
      order: 1,
    });
    expect(JSON.stringify(restored)).not.toContain(pageSrc(2));
  });

  it("warns about hidden paged backgrounds and recovers invalid metadata as ordinary layers", async () => {
    const fake = fakeSession({ name: "page-state.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(fake.session);
    await openDialog();
    await chooseFile("page-state.pdf");
    await waitReady();
    await selectRange("1-2");
    await chooseOutputMode("pages");
    insertButton().click();
    await vi.waitFor(() => expect(canvas.getObjects().filter(object => object.type === "image")).toHaveLength(2));
    await settle();
    const [first] = canvas.getObjects().filter(object => object.type === "image") as fabric.FabricImage[];
    first.set("visible", false);
    canvas.fire("object:modified", { target: first });
    await settle();
    expect(pageBar().querySelector("[role=status]")?.textContent).toContain("hidden");
    expect(pageBar().querySelector("[role=status]")?.textContent).not.toContain("Restore");
    document.querySelector<HTMLButtonElement>(".topbar-menu > .more")!.click();
    await settle();
    expect(document.querySelector('[data-more="restore-hidden"]')).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(first.visible).toBe(false);
    expect(pageChips()).toHaveLength(2);

    // A malformed background metadata blocks paged output with a recoverable
    // action. Recovering keeps every layer as an ordinary label and undo
    // restores the previous state.
    const broken = new fabric.Rect({
      left: 5, top: 5, width: 12, height: 8, fill: "#000000",
    }) as fabric.FabricObject & { labelDeskPdfPage?: unknown };
    broken.labelDeskPdfPage = { version: 1, sourcePage: 2, pageId: "broken" };
    canvas.add(broken);
    canvas.fire("object:modified", { target: broken });
    await settle();
    expect(pageBar().querySelector("[role=alert]")?.textContent).toContain("invalid");
    const recover = pageBar().querySelector<HTMLButtonElement>(".pdf-recover")!;
    expect(recover).toBeTruthy();
    recover.click();
    await settle();
    expect(pageBar().classList.contains("active-pages")).toBe(false);
    expect((broken as unknown as { labelDeskPdfPage?: unknown }).labelDeskPdfPage).toBeUndefined();
    mockImageRestore();
    undoButton().click();
    await vi.waitFor(() => expect(pageBar().classList.contains("active-pages")).toBe(true));
    await settle();
    const restoredBroken = canvas.getObjects()
      .find(object => object.type === "rect" && readPdfPageMeta(object) === null &&
        (object as unknown as { labelDeskPdfPage?: unknown }).labelDeskPdfPage !== undefined);
    expect(restoredBroken).toBeTruthy();
    expect((restoredBroken as unknown as { labelDeskPdfPage?: { sourcePage: number } }).labelDeskPdfPage?.sourcePage)
      .toBe(2);
  });

  it("opens the dialog from the rail without changing the one-click first-page path", async () => {
    // The quick path remains present and separate; opening the dialog does not
    // invoke the file picker until its own choose button is pressed.
    const pdfButton = document.querySelector<HTMLButtonElement>('[data-tool="pdf"]')!;
    const pagesButton = document.querySelector<HTMLButtonElement>('[data-tool="pdf-pages"]')!;
    expect(pdfButton.getAttribute("title")).toBe(pdfImportText.en.tool);
    expect(pagesButton.getAttribute("title")).toBe(pdfImportText.en.pagesTool);
    expect(pagesButton.getAttribute("aria-haspopup")).toBe("dialog");
    await openDialog();
    expect(pickSpy).not.toHaveBeenCalled();
    expect(dialog()).toBeTruthy();
  });
});
