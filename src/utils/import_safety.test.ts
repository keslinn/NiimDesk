import { describe, expect, it } from "vitest";
import { CsvParamsSchema, ExportedLabelTemplateSchema, FabricJsonSchema, LabelPropsSchema } from "$/types";
import {
  ImportFileError,
  MAX_CANVAS_OBJECTS,
  MAX_CSV_TEXT_CHARS,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_FILE_BYTES,
  MAX_TEMPLATE_FILE_BYTES,
  LABEL_RASTER_ISSUE_PARAM,
  assertFileExtension,
  assertFileSize,
  assertImageDimensions,
  labelRasterProblem,
  labelRasterProblemMessage,
} from "$/utils/import_safety";

const thrownBy = (run: () => void): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the operation to throw");
};

const baseTemplate = {
  canvas: { version: "7.4.0", objects: [] },
  label: { printDirection: "left" as const, size: { width: 240, height: 96 } },
};

describe("template import safety", () => {
  it("accepts supported objects and embedded raster images", () => {
    const parsed = ExportedLabelTemplateSchema.parse({
      ...baseTemplate,
      canvas: {
        version: "7.4.0",
        objects: [
          { type: "Textbox", text: "Hello", name: undefined },
          {
            type: "Group",
            objects: [
              { type: "Image", src: "data:image/png;base64,AA==" },
              { type: "Path", path: [["M", 0, 0], ["L", 10, 10]] },
              { type: "Polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] },
              { type: "Ellipse", rx: 4, ry: 2 },
              { type: "Text", text: "SVG label" },
            ],
          },
        ],
      },
    });

    expect(parsed.canvas.objects).toHaveLength(2);
  });

  it("rejects remote images, including images nested in groups", () => {
    expect(() =>
      FabricJsonSchema.parse({
        version: "7.4.0",
        objects: [{ type: "Group", objects: [{ type: "Image", src: "https://tracker.example/pixel.png" }] }],
      }),
    ).toThrow();
  });

  it("rejects unsupported Fabric types and prototype-related keys", () => {
    expect(() => FabricJsonSchema.parse({ version: "7.4.0", objects: [{ type: "NotAFabricType" }] })).toThrow();

    const polluted = JSON.parse('{"version":"7.4.0","objects":[{"type":"Rect","__proto__":{"admin":true}}]}');
    expect(() => FabricJsonSchema.parse(polluted)).toThrow();
  });

  it("limits canvas complexity, CSV length, and label dimensions", () => {
    const objects = Array.from({ length: MAX_CANVAS_OBJECTS + 1 }, () => ({ type: "Rect" }));
    expect(() => FabricJsonSchema.parse({ version: "7.4.0", objects })).toThrow();
    expect(() => CsvParamsSchema.parse({ data: "x".repeat(MAX_CSV_TEXT_CHARS + 1) })).toThrow();
    expect(() =>
      LabelPropsSchema.parse({
        printDirection: "left",
        size: { width: 240, height: MAX_IMAGE_DIMENSION + 1 },
      }),
    ).toThrow();
  });

  it("keeps the exact raster cause on the schema issue without changing its text", () => {
    expect(labelRasterProblem(8000, 8000)).toEqual({
      code: "raster-pixels",
      width: 8000,
      height: 8000,
      maximumPixels: 50_000_000,
    });
    expect(labelRasterProblemMessage(labelRasterProblem(8000, 8000)!)).toBe(
      "Label raster 8000 × 8000 exceeds the 50,000,000 pixel limit.",
    );
    expect(labelRasterProblem(MAX_IMAGE_DIMENSION + 1, 10)).toEqual({
      code: "raster-dimension",
      width: MAX_IMAGE_DIMENSION + 1,
      height: 10,
      maximumDimension: MAX_IMAGE_DIMENSION,
    });
    expect(labelRasterProblem(0, 10)).toMatchObject({ code: "raster-minimum" });
    expect(labelRasterProblem(240, 96)).toBeNull();

    const error = ExportedLabelTemplateSchema.safeParse({
      ...baseTemplate,
      label: { printDirection: "left", size: { width: 8000, height: 8000 } },
    }).error!;
    const issue = error.issues.find(item => item.path.join(".") === "label.size")!;
    expect((issue as { params?: Record<string, unknown> }).params?.[LABEL_RASTER_ISSUE_PARAM]).toEqual({
      code: "raster-pixels",
      width: 8000,
      height: 8000,
      maximumPixels: 50_000_000,
    });
    expect(issue.message).toBe("Label raster 8000 × 8000 exceeds the 50,000,000 pixel limit.");
  });

  it("limits the total embedded font payload", () => {
    const encodedFont = "AAAA".repeat(400_000);
    const fonts = Array.from({ length: 6 }, (_, index) => ({
      family: `Portable ${index}`,
      mimeType: "font/ttf" as const,
      gzippedDataB64: encodedFont,
    }));

    expect(() => ExportedLabelTemplateSchema.parse({ ...baseTemplate, fonts })).toThrow(/font data/i);
  });
});

describe("local file limits", () => {
  it("rejects oversized files before reading them", () => {
    expect(() =>
      assertFileSize({ name: "huge.png", size: MAX_IMAGE_FILE_BYTES + 1 }, MAX_IMAGE_FILE_BYTES, "Image"),
    ).toThrow(/larger than 10 MB/);
  });

  it("tags extension and size rejections with structured reasons", () => {
    const extensionError = thrownBy(() => assertFileExtension({ name: "paper-presets.txt" }, "json"));
    expect(extensionError).toBeInstanceOf(ImportFileError);
    expect(extensionError instanceof Error ? extensionError.message : "").toBe("Only json allowed");
    if (extensionError instanceof ImportFileError) {
      expect(extensionError.problem).toEqual({
        code: "wrong-extension",
        name: "paper-presets.txt",
        expected: ".json",
      });
    }

    const sizeError = thrownBy(() =>
      assertFileSize({ name: "too-big.json", size: MAX_TEMPLATE_FILE_BYTES + 1 }, MAX_TEMPLATE_FILE_BYTES, "JSON"),
    );
    expect(sizeError).toBeInstanceOf(ImportFileError);
    expect(sizeError instanceof Error ? sizeError.message : "").toBe(
      'JSON "too-big.json" is larger than 16 MB.',
    );
    if (sizeError instanceof ImportFileError) {
      expect(sizeError.problem).toEqual({
        code: "too-large",
        name: "too-big.json",
        maximumBytes: MAX_TEMPLATE_FILE_BYTES,
        maximumMb: 16,
      });
    }
    expect(() =>
      assertFileSize({ name: "exact.json", size: MAX_TEMPLATE_FILE_BYTES }, MAX_TEMPLATE_FILE_BYTES, "JSON"),
    ).not.toThrow();
    expect(() => assertFileExtension({ name: "PRESETS.JSON" }, "json")).not.toThrow();
  });

  it("rejects excessive decoded image dimensions", () => {
    expect(() => assertImageDimensions(MAX_IMAGE_DIMENSION + 1, 10)).toThrow(/limited/);
    expect(() => assertImageDimensions(10_000, 10_000)).toThrow(/limited/);
    expect(() => assertImageDimensions(0, 100)).toThrow(/invalid/);
  });
});
