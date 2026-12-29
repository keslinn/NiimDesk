import type { BatchPrintRow, FabricJson } from "$/types";
import type { BatchPrintPlan, PrintSequence } from "$/utils/batch_data";
import type { PdfOutputProblem } from "$/utils/print_failure";

/**
 * Metadata stored on each PDF page background layer. A paged PDF label keeps
 * every selected page raster embedded in the ordinary Fabric canvas as a
 * separate image layer, so JSON files, the local library, undo/redo and image
 * processing all carry the pages without the source PDF. Shared objects have
 * no page metadata and are overlaid on every page when previewing/printing.
 */
export const PDF_PAGE_PROPERTY = "labelDeskPdfPage" as const;

export interface PdfPageMeta {
  version: 1;
  /** Stable identity of one logical page; copied layers receive a new id. */
  pageId: string;
  /** One-based page number in the source PDF. */
  sourcePage: number;
  /** Total pages of the source PDF when this page was selected. */
  sourcePageCount: number;
  /** One-based output position across all imported page sets. */
  order: number;
  fileName: string;
  importId: string;
}

export type PdfOutputIssueCode =
  | "invalid-metadata"
  | "nested-page-layer"
  | "page-conflict"
  | "duplicate-order";

export interface PdfOutputIssue {
  code: PdfOutputIssueCode;
  index?: number;
  path?: (string | number)[];
  sourcePage?: number;
}

export interface PdfOutputPage {
  pageId: string;
  sourcePage: number;
  sourcePageCount: number;
  order: number;
  fileName: string;
  importId: string;
  layerIndices: number[];
  /** At least one background layer of this page is visible. */
  visibleBase: boolean;
  /** Fingerprint of the page's layer content and geometry. */
  fingerprint: string;
}

export interface PdfOutputInfo {
  paged: boolean;
  pages: PdfOutputPage[];
  issues: PdfOutputIssue[];
  key: string;
}

export const EMPTY_PDF_OUTPUT_INFO: PdfOutputInfo = {
  paged: false,
  pages: [],
  issues: [],
  key: "",
};

export class PdfOutputError extends Error {
  constructor(readonly problem: PdfOutputProblem, message?: string) {
    super(message ?? problem.code);
    this.name = "PdfOutputError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const hasOwn = (value: unknown, key: string): boolean =>
  value !== null && typeof value === "object" &&
  Object.prototype.hasOwnProperty.call(value, key);

export const hasPdfPageProperty = (value: unknown): boolean =>
  hasOwn(value, PDF_PAGE_PROPERTY) &&
  (value as Record<string, unknown>)[PDF_PAGE_PROPERTY] !== undefined;

const nonEmptyText = (value: unknown, maximum: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= maximum;

export const parsePdfPageMeta = (
  value: unknown,
): { ok: true; meta: PdfPageMeta } | { ok: false; sourcePage?: number } => {
  if (!isRecord(value)) return { ok: false };
  const raw = value as Record<string, unknown>;
  const sourcePage = typeof raw.sourcePage === "number" &&
    Number.isInteger(raw.sourcePage) && raw.sourcePage >= 1
    ? raw.sourcePage
    : undefined;
  const sourcePageCount = typeof raw.sourcePageCount === "number" &&
    Number.isInteger(raw.sourcePageCount) && raw.sourcePageCount >= 1
    ? raw.sourcePageCount
    : undefined;
  const order = typeof raw.order === "number" &&
    Number.isInteger(raw.order) && raw.order >= 1
    ? raw.order
    : undefined;
  if (
    raw.version !== 1 ||
    !nonEmptyText(raw.pageId, 128) ||
    sourcePage === undefined ||
    sourcePageCount === undefined ||
    sourcePage > sourcePageCount ||
    order === undefined ||
    typeof raw.fileName !== "string" ||
    raw.fileName.length > 1024 ||
    !nonEmptyText(raw.importId, 128)
  ) {
    return { ok: false, ...(sourcePage === undefined ? {} : { sourcePage }) };
  }
  return {
    ok: true,
    meta: {
      version: 1,
      pageId: raw.pageId,
      sourcePage,
      sourcePageCount,
      order,
      fileName: raw.fileName,
      importId: raw.importId,
    },
  };
};

/** Read valid page metadata from a serialized object or a live Fabric object. */
export const readPdfPageMeta = (value: unknown): PdfPageMeta | null => {
  if (!hasPdfPageProperty(value)) return null;
  const parsed = parsePdfPageMeta((value as Record<string, unknown>)[PDF_PAGE_PROPERTY]);
  return parsed.ok ? parsed.meta : null;
};

const childObjects = (value: unknown): unknown[] => {
  if (!value || typeof value !== "object") return [];
  const node = value as {
    objects?: unknown;
    getObjects?: () => unknown[];
  };
  if (Array.isArray(node.objects)) return node.objects;
  if (typeof node.getObjects === "function") {
    try {
      const children = node.getObjects();
      return Array.isArray(children) ? children : [];
    } catch {
      return [];
    }
  }
  return [];
};

/**
 * True when an object or any nested child/clip carries the PDF page marker.
 * Grouping, duplicating or copying such a layer would either hide it inside a
 * shared group or create another output page, so ordinary editing actions
 * check the whole selected subtree before changing the label.
 */
export const hasPdfPageLayer = (value: unknown): boolean => {
  if (!value || typeof value !== "object") return false;
  const seen = new WeakSet<object>();
  const visit = (node: unknown): boolean => {
    if (!node || typeof node !== "object") return false;
    if (seen.has(node)) return false;
    seen.add(node);
    if (hasPdfPageProperty(node)) return true;
    const children = childObjects(node);
    if (children.some(visit)) return true;
    const clip = (node as { clipPath?: unknown }).clipPath;
    return clip !== undefined && clip !== null && visit(clip);
  };
  return visit(value);
};

const sourceHashCache = new Map<string, string>();

const sourceHash = (value: string): string => {
  const cached = sourceHashCache.get(value);
  if (cached !== undefined) {
    if (sourceHashCache.size > 16) sourceHashCache.clear();
    sourceHashCache.set(value, cached);
    return cached;
  }
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const result = `${value.length}:${hash.toString(16)}`;
  if (sourceHashCache.size >= 32) sourceHashCache.clear();
  sourceHashCache.set(value, result);
  return result;
};

const layerFingerprint = (value: unknown, includeSource: boolean): string => {
  const node = value as Record<string, unknown> | null;
  if (!node || typeof node !== "object") return "";
  let source = "";
  if (includeSource) {
    if (typeof node.src === "string") source = node.src;
    else if (typeof (node as { getSrc?: () => string }).getSrc === "function") {
      try {
        const candidate = (node as { getSrc: () => unknown }).getSrc();
        if (typeof candidate === "string") source = candidate;
      } catch {
        source = "";
      }
    }
  }
  const keys = [
    "type", "width", "height", "left", "top", "scaleX", "scaleY",
    "angle", "skewX", "skewY", "flipX", "flipY", "originX", "originY",
    "cropX", "cropY", "visible", "opacity",
  ];
  const values = keys.map(key => {
    const entry = node[key];
    return typeof entry === "number" && Number.isFinite(entry)
      ? entry.toFixed(4)
      : String(entry ?? "");
  });
  return `${source ? sourceHash(source) : ""}|${values.join(",")}`;
};

const scanNestedPageMetadata = (
  value: unknown,
  path: (string | number)[],
  issues: PdfOutputIssue[],
): void => {
  const children = childObjects(value);
  children.forEach((child, index) => {
    const childPath = [...path, "objects", index];
    if (hasPdfPageProperty(child)) {
      const parsed = parsePdfPageMeta((child as Record<string, unknown>)[PDF_PAGE_PROPERTY]);
      issues.push({
        code: "nested-page-layer",
        path: childPath,
        ...(!parsed.ok && parsed.sourcePage !== undefined ? { sourcePage: parsed.sourcePage } : {}),
        ...(parsed.ok ? { sourcePage: parsed.meta.sourcePage } : {}),
      });
    }
    scanNestedPageMetadata(child, childPath, issues);
  });
  const clip = value && typeof value === "object"
    ? (value as Record<string, unknown>).clipPath
    : undefined;
  if (clip && typeof clip === "object") {
    const clipPath = [...path, "clipPath"];
    if (hasPdfPageProperty(clip)) {
      const parsed = parsePdfPageMeta((clip as Record<string, unknown>)[PDF_PAGE_PROPERTY]);
      issues.push({
        code: "nested-page-layer",
        path: clipPath,
        ...(!parsed.ok && parsed.sourcePage !== undefined ? { sourcePage: parsed.sourcePage } : {}),
        ...(parsed.ok ? { sourcePage: parsed.meta.sourcePage } : {}),
      });
    }
    scanNestedPageMetadata(clip, clipPath, issues);
  }
};

interface PageAccumulator {
  meta: PdfPageMeta;
  layerIndices: number[];
  fingerprints: string[];
  visibleBase: boolean;
  firstIndex: number;
}

export const inspectPdfObjects = (
  objects: readonly unknown[],
  options: { fingerprint?: boolean } = {},
): PdfOutputInfo => {
  const includeFingerprints = options.fingerprint !== false;
  const issues: PdfOutputIssue[] = [];
  const accumulators = new Map<string, PageAccumulator>();
  let paged = false;
  const stack = Array.isArray(objects) ? objects : [];
  stack.forEach((node, index) => {
    if (hasPdfPageProperty(node)) {
      paged = true;
      const parsed = parsePdfPageMeta((node as Record<string, unknown>)[PDF_PAGE_PROPERTY]);
      if (!parsed.ok) {
        issues.push({
          code: "invalid-metadata",
          index,
          ...(parsed.sourcePage !== undefined ? { sourcePage: parsed.sourcePage } : {}),
        });
      } else {
        const meta = parsed.meta;
        const existing = accumulators.get(meta.pageId);
        if (!existing) {
          accumulators.set(meta.pageId, {
            meta,
            layerIndices: [index],
            fingerprints: [includeFingerprints ? layerFingerprint(node, true) : ""],
            visibleBase: (node as { visible?: unknown }).visible !== false &&
              (node as { opacity?: unknown }).opacity !== 0,
            firstIndex: index,
          });
        } else {
          if (
            existing.meta.sourcePage !== meta.sourcePage ||
            existing.meta.sourcePageCount !== meta.sourcePageCount ||
            existing.meta.order !== meta.order ||
            existing.meta.fileName !== meta.fileName ||
            existing.meta.importId !== meta.importId
          ) {
            issues.push({ code: "page-conflict", index, sourcePage: meta.sourcePage });
          }
          existing.layerIndices.push(index);
          if (includeFingerprints) existing.fingerprints.push(layerFingerprint(node, true));
          existing.visibleBase = existing.visibleBase ||
            ((node as { visible?: unknown }).visible !== false &&
              (node as { opacity?: unknown }).opacity !== 0);
        }
      }
    }
    // Metadata nested inside a group or clip cannot be separated from shared
    // objects safely. Report it so the employee can ungroup or recover instead
    // of silently printing a mixed page.
    const issuesBeforeNested = issues.length;
    scanNestedPageMetadata(node, [index], issues);
    if (issues.length > issuesBeforeNested) paged = true;
  });

  const entries = [...accumulators.values()];
  const orderOwners = new Map<number, string>();
  for (const entry of entries) {
    const owner = orderOwners.get(entry.meta.order);
    if (owner !== undefined && owner !== entry.meta.pageId) {
      issues.push({ code: "duplicate-order", sourcePage: entry.meta.sourcePage });
    } else {
      orderOwners.set(entry.meta.order, entry.meta.pageId);
    }
  }

  const sortable = entries.map(entry => ({
    entry,
    fingerprint: entry.fingerprints.join("+"),
  }));
  sortable.sort((left, right) =>
    left.entry.meta.order - right.entry.meta.order ||
    left.entry.firstIndex - right.entry.firstIndex,
  );
  const pages: PdfOutputPage[] = sortable.map(({ entry, fingerprint }) => ({
    pageId: entry.meta.pageId,
    sourcePage: entry.meta.sourcePage,
    sourcePageCount: entry.meta.sourcePageCount,
    order: entry.meta.order,
    fileName: entry.meta.fileName,
    importId: entry.meta.importId,
    layerIndices: entry.layerIndices,
    visibleBase: entry.visibleBase,
    fingerprint,
  }));
  const key = JSON.stringify({
    paged,
    pages: pages.map(page => ({
      pageId: page.pageId,
      sourcePage: page.sourcePage,
      sourcePageCount: page.sourcePageCount,
      order: page.order,
      fileName: page.fileName,
      importId: page.importId,
      layerIndices: page.layerIndices,
      visibleBase: page.visibleBase,
      fingerprint: page.fingerprint,
    })),
    issues,
  });
  return { paged, pages, issues, key };
};

export const inspectPdfOutput = (canvasJson: FabricJson): PdfOutputInfo =>
  inspectPdfObjects(canvasJson.objects, { fingerprint: true });

/**
 * Return a canvas JSON containing one page's background layers plus every
 * shared object, preserving the original layer order. Other page backgrounds
 * are excluded so pages can never cover each other or print into another page.
 */
export const selectPdfPageCanvas = (
  canvasJson: FabricJson,
  pageId: string,
): FabricJson => {
  const info = inspectPdfOutput(canvasJson);
  if (!info.paged) return canvasJson;
  if (info.issues.length > 0 || info.pages.length === 0) {
    const first = info.issues.find(issue => issue.sourcePage !== undefined) ?? info.issues[0];
    throw new PdfOutputError(
      { code: "invalid-state", ...(first?.sourcePage !== undefined ? { page: first.sourcePage } : {}) },
      "PDF page state is invalid.",
    );
  }
  if (!info.pages.some(page => page.pageId === pageId)) {
    throw new PdfOutputError({ code: "missing-page" }, `PDF page "${pageId}" is missing from this label.`);
  }
  const objects = canvasJson.objects.filter((node) => {
    const meta = readPdfPageMeta(node);
    return !meta || meta.pageId === pageId;
  });
  return { ...canvasJson, objects };
};

export const newPdfPageToken = (): string => {
  const cryptoApi = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const buildPdfPagePrintPlan = (
  info: PdfOutputInfo,
  copies: number,
  sequence?: PrintSequence,
): BatchPrintPlan => {
  const valid = info.paged &&
    info.issues.length === 0 &&
    info.pages.length > 0 &&
    !sequence?.issue &&
    Number.isInteger(copies) &&
    copies >= 1 &&
    copies <= 99;
  const rows: BatchPrintRow[] = valid
    ? info.pages.map((page, index) => ({
      sourceRow: index + 1,
      ...(sequence ? { sequenceIndex: index } : {}),
      times: 1,
      quantity: copies,
      values: {},
      pdfPageMode: "pages",
      pdfPageId: page.pageId,
      pdfSourcePage: page.sourcePage,
      pdfPageCount: page.sourcePageCount,
      pdfPageFileName: page.fileName,
    }))
    : [];
  const key = JSON.stringify({
    mode: "pdf-pages",
    pdf: info.key,
    copies,
    sequence: sequence ?? null,
    rows: rows.map(row => ({
      sourceRow: row.sourceRow,
      sequenceIndex: row.sequenceIndex,
      quantity: row.quantity,
      pdfPageId: row.pdfPageId,
      pdfSourcePage: row.pdfSourcePage,
    })),
  });
  return { rows, issues: [], key };
};

/** Explicit CSV-rows mode for a document that also contains PDF pages. Every
 *  CSV row uses the chosen page background that the employee selected. */
export const attachPdfPageToCsvPlan = (
  plan: BatchPrintPlan,
  page: PdfOutputPage,
): BatchPrintPlan => ({
  ...plan,
  rows: plan.rows.map(row => ({
    ...row,
    pdfPageMode: "csv",
    pdfPageId: page.pageId,
    pdfSourcePage: page.sourcePage,
    pdfPageCount: page.sourcePageCount,
    pdfPageFileName: page.fileName,
  })),
  key: JSON.stringify({
    mode: "pdf-csv",
    csv: plan.key,
    page: {
      pageId: page.pageId,
      sourcePage: page.sourcePage,
      sourcePageCount: page.sourcePageCount,
      order: page.order,
      fileName: page.fileName,
      fingerprint: page.fingerprint,
    },
  }),
});
