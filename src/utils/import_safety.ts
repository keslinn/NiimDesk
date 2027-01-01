import {
  paperTableStructureIssue,
  paperTableStructureProblemMessage,
  type PaperTableStructureProblem,
} from "$/utils/paper_table";

export const MAX_TEMPLATE_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_TEMPLATE_DECOMPRESSED_BYTES = 16 * 1024 * 1024;
export const MAX_TEMPLATE_COMPRESSED_BYTES = 4 * 1024 * 1024;
export const MAX_CSV_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_CSV_TEXT_CHARS = 5 * 1024 * 1024;
export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_FILE_BYTES = 32 * 1024 * 1024;
/** PDF.js expands compressed streams inside its worker; refuse a document
 *  whose total decompressed stream payload would exceed this app budget. */
export const MAX_PDF_DECOMPRESSED_BYTES = 64 * 1024 * 1024;
export const MAX_PDF_PAGE_COUNT = 1_000;
export const MAX_PDF_SELECTED_PAGES = 32;
/** Cumulative raster budget for one multi-page insertion, in pixels. */
export const MAX_PDF_SELECTED_PIXELS = 50_000_000;
export const MAX_PDF_THUMBNAIL_WIDTH = 96;
export const MAX_PDF_THUMBNAIL_HEIGHT = 120;
export const MAX_PDF_THUMBNAIL_PIXELS = 20_000;
export const MAX_PDF_PREVIEW_WIDTH = 480;
export const MAX_PDF_PREVIEW_HEIGHT = 480;
export const MAX_PDF_PREVIEW_PIXELS = 1_000_000;
export const MAX_IMAGE_DIMENSION = 16_384;
export const MAX_IMAGE_PIXELS = 50_000_000;
export const MAX_LABEL_DIMENSION = 16_384;
export const MAX_CANVAS_OBJECTS = 1_000;
export const MAX_FABRIC_NESTING = 20;
export const MAX_FABRIC_STRING_CHARS = 14 * 1024 * 1024;
export const MAX_THUMBNAIL_CHARS = 2 * 1024 * 1024;
export const MAX_FONT_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_COMPRESSED_FONT_BYTES = 1_500_000;
export const MAX_EMBEDDED_FONT_TOTAL_CHARS = 8 * 1024 * 1024;
export const MAX_USER_FONTS = 16;

/** Document coordinates retain fractions; Canvas rasterizes whole pixels.
 *  The structured form lets the library name the exact raster reason, while
 *  `labelRasterProblemMessage` keeps the original validation text used by
 *  every existing caller. */
export type LabelRasterProblem =
  | { code: "raster-minimum"; width: number; height: number }
  | { code: "raster-dimension"; width: number; height: number; maximumDimension: number }
  | { code: "raster-pixels"; width: number; height: number; maximumPixels: number };

/** Property name carried on a Zod custom issue so the library can distinguish
 *  this validation cause without reading or matching its English message. */
export const LABEL_RASTER_ISSUE_PARAM = "labelDeskRaster" as const;

/** A rejected Fabric value keeps its original app-written diagnostic message
 *  for logs; the structured form lets the startup notice name the exact cause
 *  and object position in the live interface language. */
export type FabricDataProblem =
  | { code: "nesting-limit"; maximum: number }
  | { code: "oversized-string"; maximumChars: number }
  | { code: "non-finite-number" }
  | { code: "unsupported-value" }
  | { code: "unsupported-object-type"; type: string | null }
  | { code: "object-limit"; maximum: number }
  | { code: "image-not-embedded" }
  | { code: "blocked-key"; key: string }
  | { code: "group-not-array" }
  | { code: "table-invalid"; reason: string; problem?: PaperTableStructureProblem };

/** Property name carried on a Zod custom issue for a Fabric value rejection. */
export const FABRIC_VALIDATION_ISSUE_PARAM = "labelDeskFabric" as const;

/** A project-owned template-schema rejection other than a raster or Fabric
 *  scan failure. Third-party Zod issues without this parameter are left as
 *  the original diagnostic instead of being translated one by one. */
export type TemplateValidationProblem =
  | { code: "fabric"; problem: FabricDataProblem }
  | { code: "thumbnail-invalid" }
  | { code: "thumbnail-too-large"; maximumChars: number }
  | { code: "embedded-fonts-too-large"; maximumChars: number }
  | { code: "too-many-objects"; maximum: number }
  | { code: "too-many-fonts"; maximum: number }
  | { code: "csv-too-long"; maximumChars: number };

/** Property name carried on a Zod custom issue for the causes above. Built-in
 *  size issues are classified from their structured `code`/`path`/`maximum`. */
export const TEMPLATE_VALIDATION_ISSUE_PARAM = "labelDeskTemplate" as const;

export const labelRasterProblem = (
  width: number,
  height: number,
): LabelRasterProblem | null => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return { code: "raster-minimum", width, height };
  }
  if (width > MAX_LABEL_DIMENSION || height > MAX_LABEL_DIMENSION) {
    return { code: "raster-dimension", width, height, maximumDimension: MAX_LABEL_DIMENSION };
  }
  if (Math.trunc(width) * Math.trunc(height) > MAX_IMAGE_PIXELS) {
    return { code: "raster-pixels", width, height, maximumPixels: MAX_IMAGE_PIXELS };
  }
  return null;
};

export const labelRasterProblemMessage = (problem: LabelRasterProblem): string => {
  switch (problem.code) {
    case "raster-minimum":
      return "Label size must produce at least one raster pixel on both axes.";
    case "raster-dimension":
      return `Label size ${problem.width} × ${problem.height} px is outside the supported canvas limit (beyond the ${problem.maximumDimension} px limit).`;
    case "raster-pixels":
      return `Label raster ${Math.trunc(problem.width)} × ${Math.trunc(problem.height)} exceeds the ${problem.maximumPixels.toLocaleString()} pixel limit.`;
  }
};

export const labelRasterError = (width: number, height: number): string | null => {
  const problem = labelRasterProblem(width, height);
  return problem ? labelRasterProblemMessage(problem) : null;
};

const ALLOWED_FABRIC_OBJECT_TYPES = new Set([
  "Textbox",
  "textbox",
  "Text",
  "text",
  "Rect",
  "rect",
  "Circle",
  "circle",
  "Ellipse",
  "ellipse",
  "Polyline",
  "polyline",
  "Polygon",
  "polygon",
  "Path",
  "path",
  "Line",
  "line",
  "Image",
  "image",
  "Group",
  "group",
  "Barcode",
  "QRCode",
  "ArUcoMarker",
  "PaperTable",
]);

const IMAGE_OBJECT_TYPES = new Set(["Image", "image"]);
const GROUP_OBJECT_TYPES = new Set(["Group", "group"]);
const BLOCKED_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const EMBEDDED_RASTER_PATTERN = /^data:image\/(?:png|jpeg|gif|bmp|webp);base64,[a-z0-9+/]+={0,2}$/i;

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value);

interface FabricScanState {
  objectCount: number;
}

/** The original app-written message plus the structured cause and a path
 *  relative to the object or objects array that was scanned. */
export interface FabricScanFailure {
  message: string;
  problem: FabricDataProblem;
  path: (string | number)[];
}

const scanValue = (
  value: unknown,
  depth: number,
  state: FabricScanState,
  expectFabricObject: boolean,
  path: (string | number)[],
): FabricScanFailure | null => {
  if (depth > MAX_FABRIC_NESTING) {
    return {
      message: `Fabric data is nested more than ${MAX_FABRIC_NESTING} levels.`,
      problem: { code: "nesting-limit", maximum: MAX_FABRIC_NESTING },
      path,
    };
  }
  if (typeof value === "string") {
    return value.length <= MAX_FABRIC_STRING_CHARS ? null : {
      message: "Fabric data contains an oversized string.",
      problem: { code: "oversized-string", maximumChars: MAX_FABRIC_STRING_CHARS },
      path,
    };
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? null : {
      message: "Fabric data contains a non-finite number.",
      problem: { code: "non-finite-number" },
      path,
    };
  }
  // Fabric's live toObject() result may include optional undefined values;
  // JSON serialization drops them before persistence or export.
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const error = scanValue(value[index], depth + 1, state, false, [...path, index]);
      if (error) return error;
    }
    return null;
  }
  if (!isRecord(value)) {
    return {
      message: "Fabric data contains an unsupported value.",
      problem: { code: "unsupported-value" },
      path,
    };
  }

  let objectType: string | null = null;
  if (expectFabricObject) {
    objectType = typeof value.type === "string" ? value.type : null;
    if (!objectType || !ALLOWED_FABRIC_OBJECT_TYPES.has(objectType)) {
      return {
        message: `Unsupported Fabric object type: ${objectType ?? "missing"}.`,
        problem: { code: "unsupported-object-type", type: objectType },
        path,
      };
    }
    // Nested member and clip placements cannot define their own paper-wide
    // copy. Refuse ambiguous input rather than dropping part of an artwork.
    if (value.labelDeskCablePair !== undefined &&
        (value.labelDeskCablePair !== true || path.length > 1 || value.labelDeskPdfPage !== undefined)) {
      return { message: "Invalid linked cable layer.", problem: { code: "unsupported-value" }, path };
    }
    state.objectCount++;
    if (state.objectCount > MAX_CANVAS_OBJECTS) {
      return {
        message: `A label can contain at most ${MAX_CANVAS_OBJECTS} objects.`,
        problem: { code: "object-limit", maximum: MAX_CANVAS_OBJECTS },
        path,
      };
    }
    if (IMAGE_OBJECT_TYPES.has(objectType)) {
      if (typeof value.src !== "string" || !EMBEDDED_RASTER_PATTERN.test(value.src)) {
        return {
          message: "Images in templates must be embedded PNG, JPEG, GIF, BMP, or WebP data.",
          problem: { code: "image-not-embedded" },
          path,
        };
      }
    }
    if (objectType === "PaperTable") {
      const issue = paperTableStructureIssue(value);
      if (issue) {
        const reason = paperTableStructureProblemMessage(issue);
        return {
          message: `Invalid table structure: ${reason}.`,
          problem: { code: "table-invalid", reason, problem: issue },
          path,
        };
      }
    }
  }

  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key)) {
      return {
        message: `Fabric data contains the blocked key "${key}".`,
        problem: { code: "blocked-key", key },
        path: [...path, key],
      };
    }

    const nestedFabricObjects = expectFabricObject && key === "objects" && GROUP_OBJECT_TYPES.has(objectType ?? "");
    if (nestedFabricObjects) {
      if (!Array.isArray(child)) {
        return {
          message: "A Fabric group must contain an object array.",
          problem: { code: "group-not-array" },
          path: [...path, key],
        };
      }
      for (let index = 0; index < child.length; index++) {
        const error = scanValue(child[index], depth + 1, state, true, [...path, key, index]);
        if (error) return error;
      }
      continue;
    }

    const error = scanValue(
      child,
      depth + 1,
      state,
      expectFabricObject && key === "clipPath",
      [...path, key],
    );
    if (error) return error;
  }

  return null;
};

/** The detailed first rejection for one serialized Fabric object. */
export const fabricObjectValidationProblem = (value: unknown): FabricScanFailure | null =>
  scanValue(value, 0, { objectCount: 0 }, true, []);

/** The detailed first rejection across a canvas objects array. The returned
 *  path starts at the top-level object index, so callers prefix `objects`. */
export const fabricCanvasValidationProblem = (objects: unknown[]): FabricScanFailure | null => {
  const state: FabricScanState = { objectCount: 0 };
  for (let index = 0; index < objects.length; index++) {
    const error = scanValue(objects[index], 0, state, true, [index]);
    if (error) return error;
  }
  return null;
};

export const fabricObjectValidationError = (value: unknown): string | null =>
  fabricObjectValidationProblem(value)?.message ?? null;

export const fabricCanvasValidationError = (objects: unknown[]): string | null =>
  fabricCanvasValidationProblem(objects)?.message ?? null;

export const isEmbeddedRasterDataUrl = (value: string): boolean => EMBEDDED_RASTER_PATTERN.test(value);

export type ImportFileProblem =
  | { code: "wrong-extension"; name: string; expected: string }
  | { code: "too-large"; name: string; maximumBytes: number; maximumMb: number };

/**
 * A file-policy rejection keeps its original diagnostic message while also
 * carrying the structured reason. Employee text must use `problem`, not parse
 * this message or the file name again.
 */
export class ImportFileError extends Error {
  readonly problem: ImportFileProblem;

  constructor(message: string, problem: ImportFileProblem) {
    super(message);
    this.name = "ImportFileError";
    this.problem = problem;
  }
}

/** Reject a file whose picked name does not end in the accepted extension. */
export const assertFileExtension = (
  file: Pick<File, "name">,
  acceptedExtension: string,
): void => {
  const expected = acceptedExtension.toLowerCase().replace(/^\./, "");
  // Keep the previous name split semantics so only the error gains structure.
  const actual = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (actual !== expected) {
    throw new ImportFileError(`Only ${acceptedExtension} allowed`, {
      code: "wrong-extension",
      name: file.name,
      expected: `.${expected}`,
    });
  }
};

export const assertFileSize = (file: Pick<File, "name" | "size">, maximumBytes: number, label: string): void => {
  if (file.size > maximumBytes) {
    const maximumMb = Math.floor(maximumBytes / (1024 * 1024));
    throw new ImportFileError(`${label} "${file.name}" is larger than ${maximumMb} MB.`, {
      code: "too-large",
      name: file.name,
      maximumBytes,
      maximumMb,
    });
  }
};

export const assertImageDimensions = (width: number, height: number): void => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("The image has invalid dimensions.");
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || width * height > MAX_IMAGE_PIXELS) {
    throw new Error(
      `Images are limited to ${MAX_IMAGE_DIMENSION} pixels per side and ${MAX_IMAGE_PIXELS.toLocaleString()} total pixels.`,
    );
  }
};

export const textFileLimit = (extension: string): number => {
  switch (extension.toLowerCase().replace(/^\./, "")) {
    case "csv":
      return MAX_CSV_FILE_BYTES;
    case "json":
      return MAX_TEMPLATE_FILE_BYTES;
    default:
      return MAX_TEMPLATE_FILE_BYTES;
  }
};
