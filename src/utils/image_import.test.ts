// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fabric from "fabric";
import {
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
} from "$/utils/import_safety";
import {
  RasterImageImportError,
  SUPPORTED_IMAGE_TYPES,
  dataTransferHasFiles,
  fitRasterImageToLabel,
  imageFilesFromDataTransfer,
  loadRasterImage,
} from "$/utils/image_import";
import { imageImportText } from "$/locale/image_import";

const rasterFile = (name = "tile.png", type = "image/png", bytes = [1, 2, 3]): File =>
  new File([new Uint8Array(bytes)], name, { type });

const asFile = (name: string, type: string, size: number): File =>
  ({ name, type, size }) as File;

const decodeResult = (width: number, height: number): fabric.FabricImage =>
  ({ width, height }) as fabric.FabricImage;

const errorCode = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(RasterImageImportError);
    return (error as RasterImageImportError).code;
  }
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("local raster image import", () => {
  it("accepts the raster formats already supported by the editor", () => {
    expect(SUPPORTED_IMAGE_TYPES).toEqual([
      "image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp",
    ]);
  });

  it("rejects unsupported types before reading the file", async () => {
    const fromUrl = vi.spyOn(fabric.FabricImage, "fromURL");
    const file = asFile("drawing.svg", "image/svg+xml", 10);
    expect(await errorCode(loadRasterImage(file))).toBe("unsupported");
    expect(fromUrl).not.toHaveBeenCalled();
  });

  it("rejects an oversized file before reading it", async () => {
    const file = asFile("huge.png", "image/png", MAX_IMAGE_FILE_BYTES + 1);
    expect(await errorCode(loadRasterImage(file))).toBe("too-large");
  });

  it("rejects a file whose bytes cannot be decoded", async () => {
    vi.spyOn(fabric.FabricImage, "fromURL").mockRejectedValueOnce(new Error("broken bytes"));
    expect(await errorCode(loadRasterImage(rasterFile("broken.png")))).toBe("decode");
  });

  it("rejects an image with no drawable pixels", async () => {
    vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValueOnce(decodeResult(0, 0));
    expect(await errorCode(loadRasterImage(rasterFile("empty.png")))).toBe("decode");
  });

  it("rejects an image beyond the document limits", async () => {
    vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValueOnce(
      decodeResult(MAX_IMAGE_DIMENSION + 1, 1),
    );
    expect(await errorCode(loadRasterImage(rasterFile("wide.png")))).toBe("dimensions");

    vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValueOnce(
      decodeResult(10_000, Math.ceil(MAX_IMAGE_PIXELS / 10_000) + 1),
    );
    expect(await errorCode(loadRasterImage(rasterFile("dense.png")))).toBe("dimensions");
  });

  it("decodes a supported file through its embedded data URL", async () => {
    const fromUrl = vi.spyOn(fabric.FabricImage, "fromURL").mockResolvedValueOnce(
      decodeResult(64, 32),
    );
    const image = await loadRasterImage(rasterFile("tile.png"));
    expect(image.width).toBe(64);
    expect(image.height).toBe(32);
    expect(fromUrl).toHaveBeenCalledOnce();
    expect(fromUrl.mock.calls[0][0]).toMatch(/^data:image\/png;base64,/);
  });

  it("reads files in their transfer order", () => {
    const first = rasterFile("one.png");
    const second = rasterFile("two.jpg", "image/jpeg");
    const data = new DataTransfer();
    data.items.add(first);
    data.items.add(second);
    expect(imageFilesFromDataTransfer(data)).toEqual([first, second]);
    expect(dataTransferHasFiles(data)).toBe(true);
  });

  it("falls back to transfer items when the file list is empty", () => {
    const file = rasterFile("clip.png");
    const data = {
      files: [],
      items: [{ kind: "file", getAsFile: () => file }],
      types: ["Files"],
    } as unknown as DataTransfer;
    expect(imageFilesFromDataTransfer(data)).toEqual([file]);
    expect(dataTransferHasFiles(data)).toBe(true);
    expect(dataTransferHasFiles(null)).toBe(false);
  });

  it("fits an image into the label without changing its ratio or enlarging it", () => {
    const fitted = { width: 200, height: 100, scaleX: 1, scaleY: 1 };
    const set = vi.fn(function (this: typeof fitted, patch: { scaleX: number; scaleY: number }) {
      Object.assign(this, patch);
    });
    fitRasterImageToLabel({ ...fitted, set } as unknown as fabric.FabricImage, 240, 120);
    expect(set).toHaveBeenCalledWith({ scaleX: 0.96, scaleY: 0.96 });

    const small = { width: 10, height: 5, scaleX: 1, scaleY: 1 };
    const setSmall = vi.fn(function (this: typeof small, patch: { scaleX: number; scaleY: number }) {
      Object.assign(this, patch);
    });
    fitRasterImageToLabel({ ...small, set: setSmall } as unknown as fabric.FabricImage, 240, 120);
    expect(setSmall).toHaveBeenCalledWith({ scaleX: 1, scaleY: 1 });
  });

  it("provides complete employee messages in both interface languages", () => {
    for (const code of ["unsupported", "too-large", "decode", "dimensions"] as const) {
      expect(imageImportText.en[code]("tile.png")).toContain("tile.png");
      expect(imageImportText.zh_cn[code]("tile.png")).toContain("tile.png");
      expect(imageImportText.en[code]("tile.png")).not.toBe(imageImportText.zh_cn[code]("tile.png"));
    }
    expect(imageImportText.en.dismiss).toBe("Dismiss");
    expect(imageImportText.zh_cn.dismiss).toBe("关闭");
  });
});
