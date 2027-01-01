import { LabelCode, LEGACY_PRINT_TASK_NAMES } from "$/printer-adapter/preferences";
import * as fabric from "fabric";
import { z } from "zod";
import { PreprintPngSchema, PreprintSchema, matchesPaper, verifyPng } from "$/utils/preprint";
import {
  MAX_CANVAS_OBJECTS,
  MAX_COMPRESSED_FONT_BYTES,
  MAX_CSV_TEXT_CHARS,
  MAX_EMBEDDED_FONT_TOTAL_CHARS,
  MAX_LABEL_DIMENSION,
  MAX_THUMBNAIL_CHARS,
  MAX_USER_FONTS,
  LABEL_RASTER_ISSUE_PARAM,
  FABRIC_VALIDATION_ISSUE_PARAM,
  TEMPLATE_VALIDATION_ISSUE_PARAM,
  labelRasterProblem,
  labelRasterProblemMessage,
  fabricCanvasValidationProblem,
  fabricObjectValidationError,
  isEmbeddedRasterDataUrl,
} from "$/utils/import_safety";
import { DEFAULT_DPMM, MAX_DPMM, MIN_DPMM } from "$/utils/label_resolution";

declare module "fabric" {
  interface FabricObject {
    /** One top-level layer, with an editable 180° placement on the other face. */
    labelDeskCablePair?: true;
  }
}

export type ConnectionState = "connecting" | "connected" | "disconnected";
export type ConnectionType = "bluetooth" | "serial" | "capacitor-ble";

export type LabelUnit = "mm" | "px";
export type OjectType = "text" | "rectangle" | "line" | "circle" | "image" | "qrcode" | "barcode" | "aruco" | "pdf";
/**
 * Print-raster post-processing entries, grouped in the print-dialog order.
 *
 * This single definition drives the dialog's native optgroups, the saved
 * preference validation and the legal mode checks. `bayer` is the adjustable
 * Bayer 8×8 mode (its threshold changes the output); `bayer2`, `bayer4` and
 * `bayer8` are NiimBlue's fixed matrices.
 */
export const POST_PROCESS_GROUPS = [
  { id: "basic", modes: ["threshold", "threshold_rb"] },
  { id: "diffusion", modes: ["atkinson", "floyd_steinberg", "jjn", "stucki"] },
  { id: "ordered", modes: ["bayer2", "bayer4", "bayer8", "bayer"] },
  { id: "other", modes: ["screentone", "grayscale"] },
] as const;

export type PostProcessGroupId = (typeof POST_PROCESS_GROUPS)[number]["id"];

export type PostProcessType = (typeof POST_PROCESS_GROUPS)[number]["modes"][number];

export const POST_PROCESS_MODES: readonly PostProcessType[] = POST_PROCESS_GROUPS.flatMap(
  group => group.modes,
);
export type MoveDirection = "up" | "down" | "left" | "right";
export type LabelShape = "rect" | "rounded_rect" | "circle";
export type LabelSplit = "none" | "vertical" | "horizontal";
export type TailPosition = "right" | "bottom" | "left" | "top";
export type MirrorType = "none" | "copy" | "flip";

export interface BatchRow {
  /** One-based row number in the source CSV, excluding the header. */
  sourceRow: number;
  values: Record<string, string>;
  times: number;
}

/** A parse or label-compatibility reason, kept apart from its wording so the
 *  employee-facing text can follow the interface language. Employee text
 *  (headers, cells, punctuation) stays verbatim in its own field. */
export type BatchIssue =
  | { code: "quote-in-unquoted"; line?: number }
  | { code: "text-after-quote"; line?: number }
  | { code: "unclosed-quote"; line?: number }
  | { code: "parse"; detail: string }
  | { code: "empty" }
  | { code: "empty-header"; column: number }
  | { code: "duplicate-header"; name: string }
  | { code: "field-count"; row: number; actual: number; expected: number }
  | { code: "times-invalid"; row: number; value: string }
  | { code: "times-unsafe"; row: number; value: string }
  | { code: "header-without-rows" }
  | { code: "missing-columns"; names: string[] };

export interface BatchParseResult {
  columns: string[];
  rows: BatchRow[];
  issues: BatchIssue[];
  /** Original English diagnostics kept for callers that already show raw
   *  text; new employee-facing code renders `issues` in the live language. */
  errors: string[];
  valid: boolean;
}

export interface BatchPrintRow extends BatchRow {
  sequenceIndex?: number;
  /** Number of effective records in the confirmed CSV + serial plan. */
  sequenceCsvCount?: number;
  quantity: number;
  /** Paged PDF output explicit source mode and page identity. */
  pdfPageMode?: "pages" | "csv";
  pdfPageId?: string;
  pdfSourcePage?: number;
  pdfPageCount?: number;
  pdfPageFileName?: string;
}

type _Range<T extends number, R extends unknown[]> = R["length"] extends T ? R[number] : _Range<T, [R["length"], ...R]>;

export type Range<T extends number> = number extends T ? number : _Range<T, []>;

export const CsvParamsSchema = z.object({
  data: z.string().max(MAX_CSV_TEXT_CHARS),
  // Preserve manual-entry semantics when a draft is saved with the label.
  // Older attachments and explicitly imported files use their own column matches.
  bindingMode: z.literal("completeLabel").optional(),
});

export const FabricObjectSchema = z.custom<fabric.FabricObject>(
  (value) => fabricObjectValidationError(value) === null,
  "Invalid or unsupported Fabric object",
);

export const PreviewPropsOffsetSchema = z.object({
  x: z.number(),
  y: z.number(),
  offsetType: z.enum(["inner", "outer"]),
});

export const LabelPropsSchema = z.object({
  preprint: PreprintSchema.optional(),
  printDirection: z.enum(["left", "top"]),
  // Opposite edge on the same SDK axis. Omitted in legacy files.
  reverseFeed: z.boolean().optional(),
  // Clockwise turns relative to this document's original prepress axes.
  // Both legacy SDK directions used screen-horizontal prepress mirroring.
  paperTurns: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  /** Omitted for automatic output. dpmm below is the immutable design grid. */
  printDpmm: z.number().min(MIN_DPMM).max(MAX_DPMM).finite().optional(),
  /** Dots per millimetre for this document. Missing legacy values mean 8. */
  dpmm: z.number().min(MIN_DPMM).max(MAX_DPMM).finite().default(DEFAULT_DPMM),
  size: z.object({
    width: z.number().positive().max(MAX_LABEL_DIMENSION),
    height: z.number().positive().max(MAX_LABEL_DIMENSION),
  }).superRefine(({ width, height }, ctx) => {
    const raster = labelRasterProblem(width, height);
    if (raster) {
      ctx.addIssue({
        code: "custom",
        message: labelRasterProblemMessage(raster),
        // The library renders the live-language cause from this object and
        // keeps the original text above as the validation diagnostic.
        params: { [LABEL_RASTER_ISSUE_PARAM]: raster },
      });
    }
  }),
  shape: z.enum(["rect", "rounded_rect", "circle"]).default("rect").optional(),
  split: z.enum(["none", "vertical", "horizontal"]).default("none").optional(),
  splitParts: z.number().min(1).default(2).optional(),
  tailPos: z.enum(["right", "bottom", "left", "top"]).default("right").optional(),
  tailLength: z.number().default(0).optional(),
  mirror: z.enum(["none", "copy", "flip"]).default("none").optional(),
  /** Internal layout direction for mirror-copy copies after a quarter turn.
   *  Missing/false keeps the original forward copy placement. */
  mirrorCopyReversed: z.boolean().optional(),
  /** Optional printer offset carried by this label/preset. */
  offset: PreviewPropsOffsetSchema.optional(),
});

export const LabelPresetSchema = z.object({
  width: z.number().positive().max(MAX_LABEL_DIMENSION),
  height: z.number().positive().max(MAX_LABEL_DIMENSION),
  unit: z.enum(["mm", "px"]),
  dpmm: z.number().positive(),
  printDirection: z.enum(["left", "top"]),
  // Opposite edge on the same SDK axis. Omitted in legacy files.
  reverseFeed: z.boolean().optional(),
  // Clockwise turns relative to this document's original prepress axes.
  // Both legacy SDK directions used screen-horizontal prepress mirroring.
  paperTurns: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  title: z.string().optional(),
  shape: z.enum(["rect", "rounded_rect", "circle"]).default("rect").optional(),
  split: z.enum(["none", "vertical", "horizontal"]).default("none").optional(),
  splitParts: z.number().min(1).default(2).optional(),
  tailPos: z.enum(["right", "bottom", "left", "top"]).default("right").optional(),
  tailLength: z.number().default(0).optional(),
  mirror: z.enum(["none", "copy", "flip"]).default("none").optional(),
  mirrorCopyReversed: z.boolean().optional(),
});

export const FabricJsonSchema = z.object({
  version: z.string().min(1).max(32),
  objects: z.array(z.custom<fabric.FabricObject>(() => true)).max(MAX_CANVAS_OBJECTS),
}).superRefine((value, context) => {
  // The array length check above keeps the original diagnostic for the
  // top-level object ceiling. Nested objects still need the shared scan.
  if (value.objects.length > MAX_CANVAS_OBJECTS) return;
  const failure = fabricCanvasValidationProblem(value.objects);
  if (failure) {
    context.addIssue({
      code: "custom",
      // Unsupported values kept the generic element message before; the
      // aggregate object ceiling kept its specific app sentence. Preserve both
      // while `params` carries the exact cause without parsing this text.
      message: failure.problem.code === "object-limit"
        ? failure.message
        : "Invalid or unsupported Fabric object",
      path: ["objects", ...failure.path],
      params: { [FABRIC_VALIDATION_ISSUE_PARAM]: failure.problem },
    });
  }
});

export const UserFontSchema = z.object({
  gzippedDataB64: z.string().min(1).max(Math.ceil((MAX_COMPRESSED_FONT_BYTES * 4) / 3) + 4).regex(/^[a-z0-9+/]+={0,2}$/i),
  family: z.string().trim().min(1).max(80),
  mimeType: z.enum(["font/ttf", "font/otf", "font/woff", "font/woff2"]),
});

// Kept unrefined so it can be reshaped: Zod 4 rejects .omit()/.pick() on
// object schemas that already carry refinements.
const ExportedLabelTemplateObjectSchema = z.object({
  // Original bytes are document resources, never a Fabric image or history entry.
  preprintPng: PreprintPngSchema.optional(),
  canvas: FabricJsonSchema,
  label: LabelPropsSchema,
  thumbnailBase64: z.string().max(MAX_THUMBNAIL_CHARS).superRefine((value, context) => {
    // Let the original too-big issue carry the size hint when both apply.
    if (value.length > MAX_THUMBNAIL_CHARS) return;
    if (!isEmbeddedRasterDataUrl(value)) {
      context.addIssue({
        code: "custom",
        message: "Invalid thumbnail data",
        params: { [TEMPLATE_VALIDATION_ISSUE_PARAM]: { code: "thumbnail-invalid" } },
      });
    }
  }).optional(),
  title: z.string().max(200).optional(),
  timestamp: z.number().positive().optional(),
  id: z.string().optional(), // filled with localStorage key, not exported
  csvTemplateVersion: z.literal([1, 2]).optional(),
  csv: CsvParamsSchema.optional(),
  fonts: z.array(UserFontSchema).max(MAX_USER_FONTS).optional(),
});

const checkEmbeddedFontSize = (value: { fonts?: UserFont[] }, context: z.RefinementCtx): void => {
  const totalFontChars = value.fonts?.reduce((total, font) => total + font.gzippedDataB64.length, 0) ?? 0;
  if (totalFontChars > MAX_EMBEDDED_FONT_TOTAL_CHARS) {
    context.addIssue({
      code: "custom",
      message: "Embedded font data is too large.",
      path: ["fonts"],
      params: {
        [TEMPLATE_VALIDATION_ISSUE_PARAM]: {
          code: "embedded-fonts-too-large",
          maximumChars: MAX_EMBEDDED_FONT_TOTAL_CHARS,
        },
      },
    });
  }
};

function checkTemplateResources(value: z.infer<typeof ExportedLabelTemplateObjectSchema>, context: z.RefinementCtx) {
  checkEmbeddedFontSize(value, context);
  const paper = value.label.preprint;
  if (value.canvas.objects.some(object => object?.labelDeskCablePair !== undefined) &&
      (!paper?.cable || (value.label.mirror ?? "none") !== "none")) {
    context.addIssue({ code: "custom", path: ["canvas", "objects"], message: "Conflicting cable layout" });
  }
  if (!paper && value.preprintPng === undefined) return;
  if (paper && value.preprintPng && matchesPaper(value.label)) {
    try {
      verifyPng(paper, value.preprintPng);
      return;
    } catch {
      // Keep the image and its raw data out of error messages.
    }
  }
  context.addIssue({ code: "custom", path: ["preprintPng"], message: "Invalid preprinted paper or PNG" });
}

export const ExportedLabelTemplateSchema = ExportedLabelTemplateObjectSchema.superRefine(checkTemplateResources);

/** Template as written to storage or exported files, without the storage-assigned id. */
export const StoredLabelTemplateSchema = ExportedLabelTemplateObjectSchema.omit({ id: true }).superRefine(
  checkTemplateResources,
);

export const EditorSessionSchema = z.object({
  version: z.literal(1),
  canvas: FabricJsonSchema,
  label: LabelPropsSchema,
  title: z.string().max(200),
  batchEnabled: z.boolean(),
  csv: CsvParamsSchema.optional(),
  dirty: z.boolean(),
});

export const PreviewPropsSchema = z.object({
  postProcess: z.enum(POST_PROCESS_MODES).optional(),
  postProcessInvert: z.boolean().optional(),
  postProcessMirror: z.boolean().optional(),
  threshold: z.number().gte(1).lte(255).optional(),
  /** Second (red) threshold for the red/black mode. */
  thresholdRed: z.number().gte(1).lte(255).optional(),
  strength: z.number().gte(0).lte(1.5).optional(),
  serpentine: z.boolean().optional(),
  screentoneAngle: z.number().gte(0).lte(365).optional(),
  screentoneDotSize: z.number().gte(1).optional(),
  contrast: z.number().gte(0).lte(127).optional(),
  brightness: z.number().gte(0).lte(255).optional(),
  quantity: z.number().gte(1).optional(),
  density: z.number().gte(1).optional(),
  speed: z.union([z.literal(0), z.literal(1)]).optional(),
  labelType: z.enum(LabelCode).optional(),
  printTaskName: z.enum(LEGACY_PRINT_TASK_NAMES).optional(),
  // The old preview offset lock is no longer read or written. Keeping it out
  // of validation lets an old or malformed value stay byte-for-byte while
  // other preview preferences keep working.
});

export const AutomationPropsSchema = z.object({
  /** Request device connect on page load. Works only for Capacitor BLE connection. */
  autoConnect: z.boolean().optional(),
  /** Connect to MAC or device id. Works only for Capacitor BLE connection. */
  autoConnectDeviceId: z.string().optional(),
  /** immediately - just open print preview dialog */
  startPrint: z.enum(["after_connect", "immediately"]).optional(),
});

/** The four saved-label orders shared with NiimBlue. */
export const SavedLabelsSortModeSchema = z.enum([
  "date_desc",
  "date_asc",
  "title_asc",
  "title_desc",
]);

export const AppConfigSchema = z.object({
  /** Keep image aspect ration when using "fit" button */
  fitMode: z.enum(["stretch", "ratio_min", "ratio_max"]),
  pageDelay: z.number().gte(0).optional(),
  iconListMode: z.enum(["user", "pack", "both"]),
  packetIntervalMs: z.number().gte(0).optional(),
  gridEnabled: z.boolean().optional(),
  /**
   * A saved-label view preference, not label content. Older or unknown values
   * are ignored instead of invalidating every other shared preference; the
   * library then uses its existing newest-first order.
   */
  savedLabelsSortMode: SavedLabelsSortModeSchema.optional().catch(undefined),
});

export const UserIconSchema = z.object({
  name: z.string(),
  data: z.string(),
});

export type CsvParams = z.infer<typeof CsvParamsSchema>;
export type UserIcon = z.infer<typeof UserIconSchema>;
export type LabelProps = z.infer<typeof LabelPropsSchema>;
export type LabelPreset = z.infer<typeof LabelPresetSchema>;
export type FabricJson = z.infer<typeof FabricJsonSchema>;
export type ExportedLabelTemplate = z.infer<typeof ExportedLabelTemplateSchema>;
export type EditorSession = z.infer<typeof EditorSessionSchema>;
export type PreviewPropsOffset = z.infer<typeof PreviewPropsOffsetSchema>;
export type PreviewProps = z.infer<typeof PreviewPropsSchema>;
export type AutomationProps = z.infer<typeof AutomationPropsSchema>;
export type AppConfig = z.infer<typeof AppConfigSchema>;
export type SavedLabelsSortMode = z.infer<typeof SavedLabelsSortModeSchema>;
export type UserFont = z.infer<typeof UserFontSchema>;
