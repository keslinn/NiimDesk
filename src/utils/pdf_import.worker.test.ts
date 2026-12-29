// @vitest-environment happy-dom
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import {
  loadPdfFirstPageImage,
  renderPdfFirstPage,
  type PdfJs,
} from "$/utils/pdf_import";

/**
 * Regression tests against the locked PDF.js build and the packaged worker.
 * In Node PDF.js uses its loopback fake worker, but the display/worker message
 * protocol is the same one the browser uses. The display layer closes a
 * damaged page's operator list and resolves the render task, so these tests
 * prove the worker stream error is still turned into a refused import.
 */

const assetsBase = pathToFileURL(`${resolve(process.cwd(), "public")}/`).href;

// The 80x32 half-black JPEG used by the archived valid inline control.
const VALID_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAgAFADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAkI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwDGQAAACzCM6zAAAAAIzgAAALMIzrMAAAAA/9k=";

const validJpeg = () => Uint8Array.from(Buffer.from(VALID_JPEG_BASE64, "base64"));
// A JPEG stream with no frame header: the worker reports the same strict
// "no frame data found" error as the archived truncated-before-frame sample.
const damagedJpeg = () => Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

const makePdf = (content: Uint8Array): Uint8Array => {
  const entries = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 192] /Resources << >> /Contents 4 0 R >>",
    ),
    Buffer.concat([
      Buffer.from(`<< /Length ${content.length} >>\nstream\n`),
      Buffer.from(content),
      Buffer.from("\nendstream"),
    ]),
  ];
  let offsets = "";
  let result = Buffer.from("%PDF-1.4\n");
  entries.forEach((entry, index) => {
    offsets += `${String(result.length).padStart(10, "0")} 00000 n \n`;
    result = Buffer.concat([result, Buffer.from(`${index + 1} 0 obj\n`), entry, Buffer.from("\nendobj\n")]);
  });
  return Uint8Array.from(
    Buffer.concat([
      result,
      Buffer.from(
        `xref\n0 ${entries.length + 1}\n0000000000 65535 f \n${offsets}` +
          `trailer\n<< /Size ${entries.length + 1} /Root 1 0 R >>\nstartxref\n${result.length}\n%%EOF\n`,
      ),
    ]),
  );
};

const inlineJpegContent = (jpeg: Uint8Array): Uint8Array =>
  Uint8Array.from(
    Buffer.concat([
      Buffer.from("q 480 0 0 192 0 0 cm BI /W 80 /H 32 /CS /RGB /BPC 8 /F /DCT ID\n"),
      Buffer.from(jpeg),
      Buffer.from("\nEI Q"),
    ]),
  );

const pdfFile = (name: string, content: Uint8Array): File => {
  const bytes = makePdf(content);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new File([buffer], name, { type: "application/pdf" });
};

const damagedInlinePdf = () => pdfFile("damaged-inline.pdf", inlineJpegContent(damagedJpeg()));
const validInlinePdf = () => pdfFile("valid-inline.pdf", inlineJpegContent(validJpeg()));
const blankPdf = () => pdfFile("blank.pdf", Uint8Array.from(Buffer.from("q Q")));

type TestCanvas = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };

const contextFor = function (this: HTMLCanvasElement): CanvasRenderingContext2D {
  return new Proxy(
    {
      canvas: this,
      save() {},
      restore() {},
      transform() {},
      translate() {},
      scale() {},
      rotate() {},
      beginPath() {},
      rect() {},
      clip() {},
      fill() {},
      stroke() {},
      drawImage() {},
      getTransform: () => new DOMMatrix(),
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
      createImageData: (width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      getImageData: (_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      putImageData() {},
    },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
  ) as unknown as CanvasRenderingContext2D;
};

class TestCanvasFactory {
  create(width: number, height: number): TestCanvas {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return { canvas, context: canvas.getContext("2d")! };
  }
  reset(target: TestCanvas, width: number, height: number): void {
    target.canvas.width = width;
    target.canvas.height = height;
  }
  destroy(target: TestCanvas): void {
    target.canvas.width = 0;
    target.canvas.height = 0;
  }
}

const loadLockedPdfJs = async (): Promise<PdfJs> => {
  const real = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJs;
  return {
    GlobalWorkerOptions: real.GlobalWorkerOptions,
    PDFWorker: real.PDFWorker,
    getDocument: (params) =>
      real.getDocument({
        ...params,
        // Node has no canvas package; only the raster target is substituted.
        CanvasFactory: TestCanvasFactory,
        isOffscreenCanvasSupported: false,
        isImageDecoderSupported: false,
      }),
  };
};

const loader = () => loadLockedPdfJs();

const render = (file: File) => renderPdfFirstPage(file, 240, { loader, baseUri: assetsBase });

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(contextFor);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PDF first-page worker decode signal", () => {
  it("refuses a first-page inline JPEG the worker explicitly cannot decode", async () => {
    await expect(render(damagedInlinePdf())).rejects.toMatchObject({
      code: "decode",
      fileName: "damaged-inline.pdf",
    });
  });

  it("never embeds the partial page produced by that decode failure", async () => {
    const fromUrl = vi.spyOn(fabric.FabricImage, "fromURL");
    await expect(
      loadPdfFirstPageImage(damagedInlinePdf(), 240, { loader, baseUri: assetsBase }),
    ).rejects.toMatchObject({ code: "decode", fileName: "damaged-inline.pdf" });
    expect(fromUrl).not.toHaveBeenCalled();
  });

  it("still imports the same inline JPEG when it decodes", async () => {
    const canvas = await render(validInlinePdf());
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
  });

  it("still imports a genuinely blank first page", async () => {
    const canvas = await render(blankPdf());
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
  });

  it("rejects repeated damaged attempts and then accepts a valid one", async () => {
    await expect(render(damagedInlinePdf())).rejects.toMatchObject({ code: "decode" });
    await expect(render(damagedInlinePdf())).rejects.toMatchObject({ code: "decode" });
    const canvas = await render(validInlinePdf());
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
  });

  it("keeps concurrent damaged and valid imports independent", async () => {
    const [damaged, valid] = await Promise.allSettled([render(damagedInlinePdf()), render(validInlinePdf())]);
    expect(damaged.status).toBe("rejected");
    if (damaged.status === "rejected") expect(damaged.reason).toMatchObject({ code: "decode" });
    expect(valid.status).toBe("fulfilled");
    if (valid.status === "fulfilled") expect([valid.value.width, valid.value.height]).toEqual([240, 96]);
  });
});
