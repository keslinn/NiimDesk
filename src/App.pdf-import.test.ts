// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import * as fabric from "fabric";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { CanvasUtils } from "./utils/canvas_utils";
import { FileUtils } from "./utils/file_utils";
import { PdfImportError } from "./utils/pdf_import";

const pdfMock = vi.hoisted(() => ({ loadPdfFirstPageImage: vi.fn() }));

vi.mock("$/utils/pdf_import", async (importOriginal) => {
  const actual = await importOriginal<typeof import("$/utils/pdf_import")>();
  return { ...actual, loadPdfFirstPageImage: pdfMock.loadPdfFirstPageImage };
});

let app: ReturnType<typeof mount>;
let canvas: CustomCanvas;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const pdfFile = (name = "sample.pdf") => ({
  name,
  size: 4,
  type: "application/pdf",
  arrayBuffer: async () => new Uint8Array([37, 80, 68, 70, 45]).buffer,
}) as unknown as File;

const pdfTool = () =>
  document.querySelector<HTMLButtonElement>('[data-tool="pdf"]');

const clickPdf = async () => {
  const trigger = document.querySelector<HTMLButtonElement>('[data-category="pdf"]')!;
  trigger.click();
  await tick();
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const button = pdfTool();
  expect(button).toBeTruthy();
  button!.click();
  await settle();
};

const imageDecode = (width = 240, height = 96) =>
  new fabric.FabricImage(
    { src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", naturalWidth: width, naturalHeight: height } as unknown as HTMLImageElement,
    { width, height },
  );

const rasterFile = (name = "source.png", type = "image/png", bytes = [1, 2, 3]): File =>
  new File([new Uint8Array(bytes)], name, { type });

const types = () => canvas.getObjects().map(object => object.type);
const undoButton = () => document.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!;
const redoButton = () => document.querySelector<HTMLButtonElement>('[aria-label="Redo"]')!;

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

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("locale", "en");
  configureFabric();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  // The PDF test checks document/history integration, not canvas drawing.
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
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
});

afterEach(async () => {
  await unmount(app);
  pdfMock.loadPdfFirstPageImage.mockReset();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

describe("PDF import integration", () => {
  it("inserts the first page at natural size with its upper-left on (0,0)", async () => {
    const before = types();
    const label = canvas.getLabelCrop();
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([pdfFile()] as unknown as FileList);
    pdfMock.loadPdfFirstPageImage.mockResolvedValueOnce(imageDecode(label.width, label.height));

    await clickPdf();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
    expect(pdfMock.loadPdfFirstPageImage).toHaveBeenCalledWith(
      expect.objectContaining({ name: "sample.pdf" }),
      label.width,
    );

    const image = canvas.getObjects().at(-1) as fabric.FabricImage;
    const geometry = {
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
    };
    expect(image.getSrc()).toBe("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");
    expect(geometryOf(image)).toEqual(geometry);

    // File data keeps the same natural geometry for a library/JSON reopen.
    const saved = CanvasUtils.serializeCanvas(canvas).objects.at(-1) as unknown as Record<string, unknown>;
    expect(saved).toMatchObject({
      type: "Image",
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

    // happy-dom never fires image load events, so restore the serialized
    // image from the same fields the real enliven path reads.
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
      };
      return new fabric.FabricImage(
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
    });
    redoButton().click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
    expect(geometryOf(canvas.getObjects().at(-1) as fabric.FabricImage)).toEqual(geometry);
  });

  it("keeps ordinary raster insertion contained and centered", async () => {
    const before = types();
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([rasterFile()] as unknown as FileList);
    vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValueOnce(imageDecode(400, 200));

    document.querySelector<HTMLButtonElement>('[data-tool="image"]')!.click();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));

    const image = canvas.getObjects().at(-1) as fabric.FabricImage;
    // 400x200 stays inside the 400x240 label at the 80% contain box (320x192)
    // and keeps the existing centre placement.
    expect(image.scaleX).toBeCloseTo(0.8, 12);
    expect(image.scaleY).toBeCloseTo(0.8, 12);
    expect({ left: image.left, top: image.top, originX: image.originX, originY: image.originY })
      .toEqual({ left: 200, top: 120, originX: "center", originY: "center" });
  });

  it("leaves the draft and history untouched when the picker is cancelled", async () => {
    const before = types();
    const undoDisabled = undoButton().disabled;
    const redoDisabled = redoButton().disabled;
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([] as unknown as FileList);

    await clickPdf();
    expect(types()).toEqual(before);
    expect(pdfMock.loadPdfFirstPageImage).not.toHaveBeenCalled();
    expect(document.querySelector(".image-notice")).toBeNull();
    expect({ undo: undoButton().disabled, redo: redoButton().disabled })
      .toEqual({ undo: undoDisabled, redo: redoDisabled });
  });

  it("shows a localized failure and keeps an existing redo branch", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const before = types();
    vi.spyOn(FileUtils, "pickFileAsync")
      .mockResolvedValueOnce([pdfFile()] as unknown as FileList)
      .mockResolvedValueOnce([pdfFile("broken.pdf")] as unknown as FileList);
    pdfMock.loadPdfFirstPageImage
      .mockResolvedValueOnce(imageDecode())
      .mockRejectedValueOnce(new PdfImportError("decode", "broken.pdf", "damaged"));

    await clickPdf();
    await vi.waitFor(() => expect(types()).toEqual([...before, "image"]));
    undoButton().click();
    await settle();
    expect(types()).toEqual(before);
    expect(redoButton().disabled).toBe(false);

    await clickPdf();
    await vi.waitFor(() => expect(document.querySelector(".image-notice")?.textContent).toContain("broken.pdf"));
    const notice = document.querySelector(".image-notice")!.textContent!;
    expect(notice).toContain("not a valid PDF file");
    expect(notice).toContain("label was not changed");
    expect(types()).toEqual(before);
    expect(redoButton().disabled).toBe(false);
  });
});
