// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import {
  openPdfSession,
  type PdfJs,
} from "$/utils/pdf_import";

/**
 * Regression coverage against the locked PDF.js build and packaged worker
 * using real two-page PDFs. Node uses PDF.js's loopback fake worker, but the
 * display/worker protocol is the same as the browser's local worker. The mock
 * 2D context records Path2D geometry so page 1 and page 2 can be checked for
 * their different black-block positions.
 */

const assetsBase = pathToFileURL(`${resolve(process.cwd(), "public")}/`).href;

const VALID_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAgAFADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAkI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwDGQAAACzCM6zAAAAAIzgAAALMIzrMAAAAA/9k=";

const validJpeg = () => Uint8Array.from(Buffer.from(VALID_JPEG_BASE64, "base64"));
const damagedJpeg = () => Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

const inlineJpegContent = (jpeg: Uint8Array): Uint8Array =>
  Uint8Array.from(Buffer.concat([
    Buffer.from("q 480 0 0 192 0 0 cm BI /W 80 /H 32 /CS /RGB /BPC 8 /F /DCT ID\n"),
    Buffer.from(jpeg),
    Buffer.from("\nEI Q"),
  ]));

const makeMultiPagePdf = (
  contents: Uint8Array[],
  mediaBox = [0, 0, 480, 192],
  compress = false,
): Uint8Array => {
  const entries: Buffer[] = [];
  const contentStart = 3 + contents.length;
  entries.push(Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"));
  entries.push(Buffer.from(
    `<< /Type /Pages /Kids [${contents.map((_, index) => `${3 + index} 0 R`).join(" ")}] /Count ${contents.length} >>`,
  ));
  for (let index = 0; index < contents.length; index++) {
    entries.push(Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [${mediaBox.join(" ")}] /Resources << >> /Contents ${contentStart + index} 0 R >>`,
    ));
  }
  for (const content of contents) {
    const payload = compress ? new Uint8Array(deflateSync(content)) : content;
    entries.push(Buffer.concat([
      Buffer.from(`<< /Length ${payload.length}${compress ? " /Filter /FlateDecode" : ""} >>\nstream\n`),
      Buffer.from(payload),
      Buffer.from("\nendstream"),
    ]));
  }
  let offsets = "";
  let result = Buffer.from("%PDF-1.4\n");
  entries.forEach((entry, index) => {
    offsets += `${String(result.length).padStart(10, "0")} 00000 n \n`;
    result = Buffer.concat([
      result,
      Buffer.from(`${index + 1} 0 obj\n`),
      entry,
      Buffer.from("\nendobj\n"),
    ]);
  });
  return Uint8Array.from(Buffer.concat([
    result,
    Buffer.from(
      `xref\n0 ${entries.length + 1}\n0000000000 65535 f \n${offsets}` +
        `trailer\n<< /Size ${entries.length + 1} /Root 1 0 R >>\nstartxref\n${result.length}\n%%EOF\n`,
    ),
  ]));
};

const serializePdfObjects = (objects: Buffer[]): Uint8Array => {
  let offsets = "";
  let result = Buffer.from("%PDF-1.4\n");
  objects.forEach((entry, index) => {
    offsets += `${String(result.length).padStart(10, "0")} 00000 n \n`;
    result = Buffer.concat([
      result,
      Buffer.from(`${index + 1} 0 obj\n`),
      entry,
      Buffer.from("\nendobj\n"),
    ]);
  });
  return Uint8Array.from(Buffer.concat([
    result,
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${result.length}\n%%EOF\n`,
    ),
  ]));
};

/** Pages share one image XObject (`/Scan`), like a scanned multi-page document. */
const makeSharedImagePdf = (
  commands: string[],
  image: Uint8Array,
  width = 480,
  height = 192,
): Uint8Array => {
  const imageRef = 3 + commands.length * 2;
  const objects: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from(
      `<< /Type /Pages /Kids [${commands.map((_, index) => `${3 + index * 2} 0 R`).join(" ")}] /Count ${commands.length} >>`,
    ),
  ];
  commands.forEach((command, index) => {
    const contentRef = 4 + index * 2;
    objects.push(Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /XObject << /Scan ${imageRef} 0 R >> >> /Contents ${contentRef} 0 R >>`,
    ));
    objects.push(Buffer.from(`<< /Length ${command.length} >>\nstream\n${command}\nendstream`));
  });
  objects.push(Buffer.from(
    `<< /Type /XObject /Subtype /Image /Width 80 /Height 32 /ColorSpace /DeviceRGB ` +
      `/BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n` +
      Buffer.from(image).toString("latin1") + "\nendstream",
  ));
  return serializePdfObjects(objects);
};

const pdfFile = (name: string, bytes: Uint8Array): File =>
  new File([
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  ], name, { type: "application/pdf" });

type FilledPath = { minX: number; maxX: number; minY: number; maxY: number };

class RecordingPath2D {
  points: [number, number][] = [];
  moveTo(x: number, y: number) { this.points.push([x, y]); }
  lineTo(x: number, y: number) { this.points.push([x, y]); }
  bezierCurveTo(_a: number, _b: number, _c: number, _d: number, x: number, y: number) {
    this.points.push([x, y]);
  }
  quadraticCurveTo(_a: number, _b: number, x: number, y: number) { this.points.push([x, y]); }
  closePath() {}
  addPath() {}
  rect(x: number, y: number, width: number, height: number) {
    this.points.push([x, y], [x + width, y + height]);
  }
}

const fills: FilledPath[] = [];

const contextFor = function (this: HTMLCanvasElement): CanvasRenderingContext2D {
  let matrix = [1, 0, 0, 1, 0, 0] as number[];
  const stack: number[][] = [];
  return new Proxy({
    canvas: this,
    save() { stack.push([...matrix]); },
    restore() { matrix = stack.pop() ?? matrix; },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      matrix = [
        matrix[0] * a + matrix[2] * b,
        matrix[1] * a + matrix[3] * b,
        matrix[0] * c + matrix[2] * d,
        matrix[1] * c + matrix[3] * d,
        matrix[0] * e + matrix[2] * f + matrix[4],
        matrix[1] * e + matrix[3] * f + matrix[5],
      ];
    },
    getTransform: () => new DOMMatrix(),
    fill(path?: unknown) {
      if (!(path instanceof RecordingPath2D) || path.points.length === 0) return;
      const points = path.points.map(([x, y]) => [
        matrix[0] * x + matrix[2] * y + matrix[4],
        matrix[1] * x + matrix[3] * y + matrix[5],
      ]);
      fills.push({
        minX: Math.min(...points.map(point => point[0])),
        maxX: Math.max(...points.map(point => point[0])),
        minY: Math.min(...points.map(point => point[1])),
        maxY: Math.max(...points.map(point => point[1])),
      });
    },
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
  }, {
    get(target, key) {
      if (key === "getTransform") {
        return () => ({
          a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5],
          invertSelf: () => ({ multiplySelf: () => ({}) }),
          multiplySelf: () => ({}),
        });
      }
      return Reflect.get(target, key) ?? (() => {});
    },
    set(target, key, value) {
      Reflect.set(target, key, value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
};

class TestCanvasFactory {
  create(width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return { canvas, context: canvas.getContext("2d")! };
  }
  reset(target: { canvas: HTMLCanvasElement }, width: number, height: number) {
    target.canvas.width = width;
    target.canvas.height = height;
  }
  destroy(target: { canvas: HTMLCanvasElement }) {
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
        CanvasFactory: TestCanvasFactory,
        isOffscreenCanvasSupported: false,
        isImageDecoderSupported: false,
      }),
  };
};
const loader = () => loadLockedPdfJs();

let originalPath2D: typeof Path2D | undefined;

beforeEach(() => {
  fills.length = 0;
  originalPath2D = globalThis.Path2D;
  vi.stubGlobal("Path2D", RecordingPath2D);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(contextFor);
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalPath2D) globalThis.Path2D = originalPath2D;
  vi.restoreAllMocks();
});

describe("multi-page PDF with the real locked worker", () => {
  it("renders page 2 with its own black-block position using the bundled assets", async () => {
    const leftBlock = Uint8Array.from(Buffer.from("q 0 g 0 0 60 96 re f Q"));
    const rightBlock = Uint8Array.from(Buffer.from("q 0 g 420 0 60 96 re f Q"));
    const session = await openPdfSession(
      pdfFile("two-blocks.pdf", makeMultiPagePdf([leftBlock, rightBlock])),
      { loader, baseUri: assetsBase },
    );
    expect(session.numPages).toBe(2);

    const canvas = document.createElement("canvas");
    await session.renderPageToCanvas(1, canvas, 240);
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
    expect(fills).toHaveLength(1);
    expect(fills[0].minX).toBeCloseTo(0, 1);
    expect(fills[0].maxX).toBeCloseTo(30, 1);

    fills.length = 0;
    await session.renderPageToCanvas(2, canvas, 240);
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
    expect(fills).toHaveLength(1);
    expect(fills[0].minX).toBeCloseTo(210, 1);
    expect(fills[0].maxX).toBeCloseTo(240, 1);
    // The page-2 block stays in its original vertical half, just like page 1.
    expect(fills[0].minY).toBeCloseTo(48, 1);
    expect(fills[0].maxY).toBeCloseTo(96, 1);
    await session.close();
  });

  it("rejects a damaged inline JPEG only when page 2 is rendered", async () => {
    const page1 = inlineJpegContent(validJpeg());
    const page2 = inlineJpegContent(damagedJpeg());
    const session = await openPdfSession(
      pdfFile("damaged-second.pdf", makeMultiPagePdf([page1, page2])),
      { loader, baseUri: assetsBase },
    );
    const canvas = document.createElement("canvas");
    await expect(session.renderPageToCanvas(2, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 2, fileName: "damaged-second.pdf" });
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    await expect(session.renderPageToCanvas(1, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    await session.close();
  });

  it("still accepts genuinely blank pages and page 2 when only page 1 is damaged", async () => {
    const blank = Uint8Array.from(Buffer.from("q Q"));
    const valid = inlineJpegContent(validJpeg());
    const session = await openPdfSession(
      pdfFile("blank-second.pdf", makeMultiPagePdf([valid, blank])),
      { loader, baseUri: assetsBase },
    );
    const canvas = document.createElement("canvas");
    await expect(session.renderPageToCanvas(2, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    await session.close();

    const damagedFirst = await openPdfSession(
      pdfFile("damaged-first.pdf", makeMultiPagePdf([inlineJpegContent(damagedJpeg()), valid])),
      { loader, baseUri: assetsBase },
    );
    const canvas2 = document.createElement("canvas");
    await expect(damagedFirst.renderPageToCanvas(2, canvas2, 240)).resolves.toEqual({ width: 240, height: 96 });
    await damagedFirst.close();
  });

  it("reports a shared damaged JPEG on pages 1 and 2 but renders clean page 3", async () => {
    const scan = "q 480 0 0 192 0 0 cm /Scan Do Q";
    const vector = "q 0 g 420 0 60 96 re f Q";
    const file = pdfFile("shared-damaged.pdf", makeSharedImagePdf([scan, scan, vector], damagedJpeg()));
    const session = await openPdfSession(file, { loader, baseUri: assetsBase });
    expect(session.numPages).toBe(3);
    const canvas = document.createElement("canvas");

    // Page 1 fails locally first, then page 2's globally cached copy lands as
    // null in the document-wide commonObjs store.
    await expect(session.renderPageToCanvas(1, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 1, fileName: "shared-damaged.pdf" });
    await expect(session.renderPageToCanvas(2, canvas, 240))
      .rejects.toMatchObject({ code: "decode", page: 2, fileName: "shared-damaged.pdf" });

    // Page 3 only paints a vector block; the shared null from pages 1 and 2 is
    // not one of this page's rendering dependencies.
    fills.length = 0;
    await expect(session.renderPageToCanvas(3, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    expect(fills).toHaveLength(1);
    expect(fills[0].minX).toBeCloseTo(210, 1);
    expect(fills[0].maxX).toBeCloseTo(240, 1);
    // A second render still succeeds after the failure cache is populated.
    await expect(session.renderPageToCanvas(3, canvas, 240)).resolves.toEqual({ width: 240, height: 96 });
    await session.close();
  });

  it("still rejects page 3 when it depends on the same damaged shared JPEG", async () => {
    const scan = "q 480 0 0 192 0 0 cm /Scan Do Q";
    const file = pdfFile("shared-all-damaged.pdf", makeSharedImagePdf([scan, scan, scan], damagedJpeg()));
    const session = await openPdfSession(file, { loader, baseUri: assetsBase });
    const canvas = document.createElement("canvas");
    await expect(session.renderPageToCanvas(1, canvas, 240)).rejects.toMatchObject({ code: "decode", page: 1 });
    await expect(session.renderPageToCanvas(2, canvas, 240)).rejects.toMatchObject({ code: "decode", page: 2 });
    await expect(session.renderPageToCanvas(3, canvas, 240)).rejects.toMatchObject({ code: "decode", page: 3 });
    await session.close();
  });

  it("renders a valid FlateDecode content stream after the bounded preflight", async () => {
    const rightBlock = Uint8Array.from(Buffer.from("q 0 g 420 0 60 96 re f Q"));
    const session = await openPdfSession(
      pdfFile("flate-content.pdf", makeMultiPagePdf([rightBlock], [0, 0, 480, 192], true)),
      { loader, baseUri: assetsBase },
    );
    const canvas = document.createElement("canvas");
    await session.renderPageToCanvas(1, canvas, 240);
    expect([canvas.width, canvas.height]).toEqual([240, 96]);
    expect(fills).toHaveLength(1);
    expect(fills[0].minX).toBeCloseTo(210, 1);
    expect(fills[0].maxX).toBeCloseTo(240, 1);
    await session.close();
  });

  it("renders every page of a multi-stream Flate PDF with different stream lengths", async () => {
    const leftBlock = Uint8Array.from(Buffer.from("q 0 g 0 0 60 96 re f Q"));
    const rightBlock = Uint8Array.from(Buffer.from("q 0 g 420 0 60 96 re f Q extra tokens to differ"));
    const session = await openPdfSession(
      pdfFile("flate-multi.pdf", makeMultiPagePdf([leftBlock, rightBlock], [0, 0, 480, 192], true)),
      { loader, baseUri: assetsBase },
    );
    const canvas = document.createElement("canvas");
    await session.renderPageToCanvas(1, canvas, 240);
    expect(fills).toHaveLength(1);
    expect(fills[0].minX).toBeCloseTo(0, 1);
    expect(fills[0].maxX).toBeCloseTo(30, 1);
    fills.length = 0;
    await session.renderPageToCanvas(2, canvas, 240);
    expect(fills).toHaveLength(1);
    expect(fills[0].minX).toBeCloseTo(210, 1);
    expect(fills[0].maxX).toBeCloseTo(240, 1);
    await session.close();
  });
});
