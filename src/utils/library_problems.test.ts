import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ImportFileError, MAX_EMBEDDED_FONT_TOTAL_CHARS, MAX_USER_FONTS } from "$/utils/import_safety";
import { EmbeddedFontError } from "$/utils/font_problems";
import { ExportedLabelTemplateSchema } from "$/types";
import {
  LibraryProblemError,
  embeddedFontSchemaFailure,
  isStorageQuotaError,
  libraryImportProblemFrom,
  libraryProblemFrom,
} from "$/utils/library_problems";

const archive = (fonts: unknown[]) => ({
  title: "Font fixture",
  label: { printDirection: "left" as const, dpmm: 8, size: { width: 320, height: 168 } },
  canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
  fonts,
});

describe("library problem classification", () => {
  it("keeps a structured library failure", () => {
    const error = new LibraryProblemError("diagnostic", { code: "save-failed", detail: "quota" });
    expect(libraryProblemFrom(error)).toEqual({ code: "save-failed", detail: "quota" });
    expect(libraryImportProblemFrom(error)).toEqual({ code: "save-failed", detail: "quota" });
  });

  it("keeps a schema diagnostic without rewriting employee data", () => {
    const error = z.object({ title: z.string() }).safeParse({ title: 3 }).error!;
    const problem = libraryProblemFrom(error);
    expect(problem?.code).toBe("file-invalid");
    if (problem?.code === "file-invalid") {
      expect(problem.detail).toContain("title");
    }
    expect(libraryImportProblemFrom(error).code).toBe("file-invalid");
  });

  it("classifies a rejected import file with its picked name and extension", () => {
    const error = new ImportFileError("Only json allowed", {
      code: "wrong-extension",
      name: "label.txt",
      expected: ".json",
    });
    expect(libraryImportProblemFrom(error)).toEqual({
      code: "import-file",
      problem: { code: "wrong-extension", name: "label.txt", expected: ".json" },
    });
    expect(libraryProblemFrom(error)).toBeNull();
  });

  it("classifies malformed JSON and unknown failures as raw import diagnostics", () => {
    let syntax: unknown;
    try {
      JSON.parse("{bad");
    } catch (error) {
      syntax = error;
    }
    expect(libraryImportProblemFrom(syntax)).toMatchObject({
      code: "import-parse-failed",
      detail: expect.stringMatching(/JSON/),
    });
    expect(libraryImportProblemFrom(new Error("ReadDenied"))).toEqual({
      code: "import-failed",
      detail: "ReadDenied",
    });
  });

  it("keeps the exact raster cause and path beside the original schema diagnostic", () => {
    const error = z.object({
      label: z.object({
        size: z.object({ width: z.number(), height: z.number() }).superRefine(({ width, height }, ctx) => {
          if (width * height > 50_000_000) {
            ctx.addIssue({
              code: "custom",
              message: `Label raster ${width} × ${height} exceeds the 50,000,000 pixel limit.`,
              params: { labelDeskRaster: { code: "raster-pixels", width, height, maximumPixels: 50_000_000 } },
            });
          }
        }),
      }),
    }).safeParse({ label: { size: { width: 8000, height: 8000 } } }).error!;

    const problem = libraryProblemFrom(error);
    expect(problem).toMatchObject({
      code: "file-invalid",
      raster: { code: "raster-pixels", width: 8000, height: 8000, maximumPixels: 50_000_000 },
      path: "label.size",
    });
    if (problem?.code === "file-invalid") {
      expect(problem.detail).toContain("8000 × 8000");
      expect(problem.detail).toContain("label.size");
    }
    expect(libraryImportProblemFrom(error)).toEqual(problem);
  });

  it("keeps the exact Fabric cause and object path from the Chromium sample", () => {
    const error = ExportedLabelTemplateSchema.safeParse({
      title: "旧稿",
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "LocalTestShape127" }] },
    }).error!;
    const problem = libraryProblemFrom(error);
    expect(problem).toMatchObject({
      code: "file-invalid",
      cause: {
        code: "fabric",
        problem: { code: "unsupported-object-type", type: "LocalTestShape127" },
      },
      path: "canvas.objects[0]",
    });
    if (problem?.code === "file-invalid") {
      expect(problem.detail).toContain("Invalid or unsupported Fabric object");
      expect(problem.detail).toContain("canvas.objects[0]");
    }
  });

  it("keeps a thumbnail cause and the built-in object ceiling as structured reasons", () => {
    const thumbnail = ExportedLabelTemplateSchema.safeParse({
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [] },
      thumbnailBase64: "not-an-image",
    }).error!;
    expect(libraryProblemFrom(thumbnail)).toMatchObject({
      code: "file-invalid",
      cause: { code: "thumbnail-invalid" },
      path: "thumbnailBase64",
    });

    const objects = ExportedLabelTemplateSchema.safeParse({
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: {
        version: "7.4.0",
        objects: Array.from({ length: 1001 }, () => ({ type: "Rect" })),
      },
    }).error!;
    expect(libraryProblemFrom(objects)).toMatchObject({
      code: "file-invalid",
      cause: { code: "too-many-objects", maximum: 1000 },
      path: "canvas.objects",
    });
  });

  it("keeps the project font limits as structured reasons", () => {
    const count = ExportedLabelTemplateSchema.safeParse({
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [] },
      fonts: Array.from({ length: MAX_USER_FONTS + 1 }, (_, index) => ({
        family: `Font ${index}`,
        mimeType: "font/woff2",
        gzippedDataB64: "AA",
      })),
    }).error!;
    expect(libraryProblemFrom(count)).toMatchObject({
      code: "file-invalid",
      cause: { code: "too-many-fonts", maximum: MAX_USER_FONTS },
      path: "fonts",
    });

    const total = ExportedLabelTemplateSchema.safeParse({
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [] },
      fonts: Array.from({ length: 5 }, (_, index) => ({
        family: `Large Font ${index}`,
        mimeType: "font/woff2",
        gzippedDataB64: "A".repeat(1_700_000),
      })),
    }).error!;
    expect(libraryProblemFrom(total)).toMatchObject({
      code: "file-invalid",
      cause: {
        code: "embedded-fonts-too-large",
        maximumChars: MAX_EMBEDDED_FONT_TOTAL_CHARS,
      },
      path: "fonts",
    });
  });

  it("classifies an embedded-font preparation failure with its family and native name", () => {
    const error = new EmbeddedFontError(
      "Could not prepare embedded font Offline Fixture Font: InvalidStateError: Invalid font data in ArrayBuffer.",
      {
        code: "prepare-failed",
        family: "Offline Fixture Font",
        detail: "InvalidStateError: Invalid font data in ArrayBuffer.",
      },
    );
    expect(libraryProblemFrom(error)).toEqual({
      code: "embedded-font-failed",
      failure: {
        code: "prepare-failed",
        family: "Offline Fixture Font",
        detail: "InvalidStateError: Invalid font data in ArrayBuffer.",
      },
    });
    expect(libraryImportProblemFrom(error).code).toBe("embedded-font-failed");
  });

  it("identifies a schema-rejected font entry by issue path and raw family", () => {
    const input = {
      ...archive([{ family: "仓库 Fixture Font", mimeType: "font/woff2", gzippedDataB64: "broken!" }]),
      // Another invalid field must stay in the full diagnostic instead of being
      // replaced by the font cause.
      title: 3,
    };
    const error = ExportedLabelTemplateSchema.safeParse(input).error!;
    const failure = embeddedFontSchemaFailure(error, input);
    expect(failure).toMatchObject({ code: "prepare-failed", family: "仓库 Fixture Font" });
    if (failure?.code === "prepare-failed") {
      expect(failure.detail).toContain("Invalid string: must match pattern");
      expect(failure.detail).toContain("fonts[0].gzippedDataB64");
      expect(failure.detail).toContain("title");
    }
  });

  it("reports all schema-rejected entries whose family is safely present", () => {
    const input = archive([
      { family: "First Font", mimeType: "font/woff2", gzippedDataB64: "broken!" },
      { family: "Second Font", mimeType: "font/woff2", gzippedDataB64: "" },
    ]);
    const error = ExportedLabelTemplateSchema.safeParse(input).error!;
    const failure = embeddedFontSchemaFailure(error, input);
    expect(failure).toMatchObject({ code: "load-failed", families: ["First Font", "Second Font"] });
    if (failure?.code === "load-failed") {
      expect(failure.detail).toContain("fonts[0].gzippedDataB64");
      expect(failure.detail).toContain("fonts[1].gzippedDataB64");
    }
  });

  it("does not invent a family for array-level, non-object or family-less font issues", () => {
    const tooMany = archive(Array.from({ length: MAX_USER_FONTS + 1 }, (_, index) => ({
      family: `Font ${index}`,
      mimeType: "font/woff2",
      gzippedDataB64: "AAAA",
    })));
    expect(embeddedFontSchemaFailure(
      ExportedLabelTemplateSchema.safeParse(tooMany).error!,
      tooMany,
    )).toBeNull();

    const missingFamily = archive([{ mimeType: "font/woff2", gzippedDataB64: "broken!" }]);
    expect(embeddedFontSchemaFailure(
      ExportedLabelTemplateSchema.safeParse(missingFamily).error!,
      missingFamily,
    )).toBeNull();

    const nonObject = archive(["broken!"]);
    expect(embeddedFontSchemaFailure(
      ExportedLabelTemplateSchema.safeParse(nonObject).error!,
      nonObject,
    )).toBeNull();

    expect(embeddedFontSchemaFailure(new Error("not schema"), missingFamily)).toBeNull();
    expect(embeddedFontSchemaFailure(
      ExportedLabelTemplateSchema.safeParse(missingFamily).error!,
      { fonts: "not-an-array" },
    )).toBeNull();
  });

  it("recognizes a real browser quota exception by name or code, not its message", () => {
    expect(isStorageQuotaError(new DOMException("exceeded", "QuotaExceededError"))).toBe(true);
    expect(isStorageQuotaError(new DOMException("filled", "NotReadableError"))).toBe(false);
    expect(isStorageQuotaError(Object.assign(new Error("exceeded"), { name: "QuotaExceededError" }))).toBe(true);
    expect(isStorageQuotaError(new Error("QuotaExceededError: Setting the value exceeded the quota."))).toBe(false);
    expect(isStorageQuotaError(null)).toBe(false);
  });

  it("keeps a native DOMException name and message in import feedback", () => {
    expect(libraryImportProblemFrom(
      new DOMException("fixture diagnostic 127", "NotReadableError"),
    )).toEqual({
      code: "import-failed",
      detail: "NotReadableError: fixture diagnostic 127",
    });
    // An empty message must not hide the only concrete diagnostic: the name.
    expect(libraryImportProblemFrom(
      new DOMException("", "NotReadableError"),
    )).toEqual({
      code: "import-failed",
      detail: "NotReadableError",
    });
    // A plain application error keeps its previous message-only detail.
    expect(libraryImportProblemFrom(new Error("ReadDenied"))).toEqual({
      code: "import-failed",
      detail: "ReadDenied",
    });
  });
});
