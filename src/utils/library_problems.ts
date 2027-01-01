// Structured reasons for label-library operations and the non-destructive
// legacy migration that backs the saved-label list. The storage layer and App
// callbacks keep their original English diagnostics; these codes let the
// library window explain what happened in the live interface language without
// rewriting employee titles, file names or raw browser text.

import { z } from "zod";
import { PaperFileError } from "./preprint";
import { embeddedFontFailureFrom, type EmbeddedFontFailure } from "$/utils/font_problems";
import {
  ImportFileError,
  FABRIC_VALIDATION_ISSUE_PARAM,
  LABEL_RASTER_ISSUE_PARAM,
  TEMPLATE_VALIDATION_ISSUE_PARAM,
  type FabricDataProblem,
  type ImportFileProblem,
  type LabelRasterProblem,
  type TemplateValidationProblem,
} from "$/utils/import_safety";

/** Every failure that can be shown in the label library window. */
export type LibraryProblem =
  | { code: "library-read-failed"; detail: string }
  | { code: "save-failed"; detail: string }
  | { code: "default-prepare-failed"; detail: string }
  | { code: "default-read-failed"; detail: string }
  | { code: "default-save-failed"; detail: string }
  | { code: "default-remove-failed"; detail: string }
  | { code: "editor-not-ready" }
  | { code: "document-changed" }
  | { code: "open-target-pending" }
  | { code: "delete-pending" }
  | { code: "open-target-changed" }
  | { code: "open-failed"; detail: string }
  | {
      code: "file-invalid";
      detail: string;
      /** Exact raster cause carried by the schema issue, when present. */
      raster?: LabelRasterProblem;
      /** Other project-owned schema cause, for example an unsupported Fabric
       *  object or a thumbnail/resource limit. */
      cause?: TemplateValidationProblem;
      /** Schema path of that cause, for example label.size or canvas.objects[0]. */
      path?: string;
    }
  | { code: "paper-file"; reason: PaperFileError["reason"] }
  | { code: "import-file"; problem: ImportFileProblem }
  | { code: "import-parse-failed"; detail: string }
  | { code: "import-list-item"; position: number; reason: LibraryProblem }
  | { code: "import-list-write"; quota: boolean; rollbackFailed: boolean; detail: string }
  | { code: "import-failed"; detail: string }
  | { code: "export-json-failed"; detail: string }
  | { code: "export-png-failed"; detail: string }
  | { code: "clipboard-unavailable" }
  | { code: "wait-preparing" }
  | { code: "copy-failed"; detail: string }
  | {
      code: "link-too-large";
      byteLength: number;
      maximumBytes: number;
      detail: string;
    }
  | { code: "embedded-font-failed"; failure: EmbeddedFontFailure }
  | { code: "save-quota-exceeded"; detail: string }
  | { code: "default-save-quota-exceeded"; detail: string }
  | { code: "replace-target-changed" }
  | { code: "replace-coordination-unavailable"; detail?: string }
  | { code: "replace-state-unreadable"; detail: string }
  | {
      code: "replace-verify-failed";
      detail: string;
      /** Whether the previous archive was verified back ("restored"), left
       *  untouched by a rolled-back transaction ("preserved"), or neither
       *  could be confirmed ("not-restored"). */
      rollback?: "restored" | "preserved" | "not-restored";
    }
  | {
      code: "replace-marker-failed";
      detail: string;
      rollback?: "restored" | "preserved" | "not-restored";
    }
  | { code: "replace-quota-exceeded"; detail: string }
  | { code: "replace-failed"; detail: string }
  | { code: "delete-coordination-unavailable" }
  | { code: "delete-state-unreadable"; detail: string }
  | { code: "delete-binding-missing" }
  | { code: "delete-pending-unidentified" }
  | { code: "delete-target-changed" }
  | { code: "delete-target-missing" }
  | { code: "delete-failed"; detail: string }
  | { code: "hybrid-storage-unavailable"; detail: string }
  | { code: "unknown"; detail: string };

/** Notices raised while reading the saved-label list. They never replace a
 *  stored record; the library shows them above the cards over the raw detail. */
export type LibraryWarning =
  | { code: "coordination-unavailable" }
  | { code: "coordination-failed"; detail: string }
  | { code: "unsupported-raster-size"; count: number }
  | { code: "legacy-keys-incomplete" }
  | { code: "legacy-data-invalid" }
  | { code: "migration-state-unreadable"; detail: string; attempted: boolean }
  | { code: "pending-claim-unidentified" }
  | { code: "pending-copy-unreadable"; detail: string }
  | { code: "pending-copy-invalid" }
  | { code: "migration-write-failed"; detail: string }
  | { code: "migration-verify-failed" }
  | { code: "migration-prepare-failed"; detail: string }
  | { code: "migration-register-failed"; detail: string }
  | { code: "possible-copy-unreadable"; detail: string }
  | { code: "completion-marker-failed"; detail: string }
  | { code: "migrated-copy-unreadable"; detail: string }
  | { code: "migrated-copy-invalid" }
  | { code: "migration-identity-failed"; detail: string }
  | { code: "hybrid-indexeddb-unavailable" }
  | { code: "hybrid-indexeddb-blocked"; detail: string }
  | { code: "hybrid-indexeddb-open-failed"; detail: string }
  | { code: "hybrid-migration-coordination-unavailable" }
  | { code: "hybrid-migration-read-failed"; detail: string }
  | { code: "hybrid-migration-write-failed"; detail: string }
  | { code: "hybrid-migration-verify-failed"; detail: string }
  | { code: "hybrid-migration-marker-failed"; detail: string };

/** Keep the original English diagnostic on the error itself for logs and for
 *  callers that still surface `error.message`; the structured cause is what
 *  the library window renders. */
export class LibraryProblemError extends Error {
  readonly problem: LibraryProblem;

  constructor(message: string, problem: LibraryProblem, options?: ErrorOptions) {
    super(message, options);
    this.name = "LibraryProblemError";
    this.problem = problem;
  }
}

/** Keep a native error's distinct name beside its message. A plain Error keeps
 *  the previous message-only form, while a named native failure (for example a
 *  DOMException's NotReadableError) keeps the concrete diagnostic even when its
 *  message is empty. Nothing here is translated or rewritten. */
export const libraryProblemDetail = (error: unknown): string => {
  const named = (value: { name: string; message: string }): string =>
    value.name && value.name !== "Error"
      ? value.message
        ? `${value.name}: ${value.message}`
        : value.name
      : value.message;
  if (error instanceof Error) return named(error);
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return named(error);
  }
  return String(error);
};

type ValidationIssueParams = {
  [LABEL_RASTER_ISSUE_PARAM]?: LabelRasterProblem;
  [FABRIC_VALIDATION_ISSUE_PARAM]?: FabricDataProblem;
  [TEMPLATE_VALIDATION_ISSUE_PARAM]?: TemplateValidationProblem;
};

/** The schema path with array indexes in brackets, matching the prettified
 *  diagnostic (`canvas.objects[0]`) without reading its English sentence. */
const issuePath = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((rendered, segment) => {
    if (typeof segment === "number") return `${rendered}[${segment}]`;
    const key = String(segment);
    return rendered ? `${rendered}.${key}` : key;
  }, "");

interface ValidationCause {
  raster?: LabelRasterProblem;
  cause?: TemplateValidationProblem;
  path: string;
}

/** Classify a built-in size rejection by its structured path and maximum. */
const sizeCause = (issue: z.ZodIssue): TemplateValidationProblem | null => {
  if (issue.code !== "too_big") return null;
  const maximum = (issue as { maximum?: unknown }).maximum;
  if (typeof maximum !== "number") return null;
  switch (issuePath(issue.path)) {
    case "canvas.objects":
      return { code: "too-many-objects", maximum };
    case "fonts":
      return { code: "too-many-fonts", maximum };
    case "thumbnailBase64":
      return { code: "thumbnail-too-large", maximumChars: maximum };
    case "csv.data":
      return { code: "csv-too-long", maximumChars: maximum };
    default:
      return null;
  }
};

/** Read the structured cause attached to a schema issue. The English message
 *  stays a diagnostic; no wording is parsed to discover the actual values. */
const validationCauseFrom = (error: z.ZodError): ValidationCause | null => {
  for (const issue of error.issues) {
    const params = (issue as { params?: ValidationIssueParams }).params;
    const raster = params?.[LABEL_RASTER_ISSUE_PARAM];
    if (raster) return { raster, path: issuePath(issue.path) };
  }
  for (const issue of error.issues) {
    const params = (issue as { params?: ValidationIssueParams }).params;
    const fabric = params?.[FABRIC_VALIDATION_ISSUE_PARAM];
    if (fabric) {
      return {
        cause: { code: "fabric", problem: fabric },
        path: issuePath(issue.path),
      };
    }
    const template = params?.[TEMPLATE_VALIDATION_ISSUE_PARAM];
    if (template) return { cause: template, path: issuePath(issue.path) };
  }
  for (const issue of error.issues) {
    const cause = sizeCause(issue);
    if (cause) return { cause, path: issuePath(issue.path) };
  }
  return null;
};

/** A schema-rejected font entry has no FontFace object to inspect, but the
 *  issue path and the raw input still identify it. Read only a non-empty
 *  `family` string from that same entry: array-level limits and non-object
 *  entries stay general file errors instead of inventing a family. The full
 *  prettified error stays the diagnostic so other issues and their paths are
 *  not lost. */
export const embeddedFontSchemaFailure = (
  error: unknown,
  input: unknown,
): EmbeddedFontFailure | null => {
  if (!(error instanceof z.ZodError)) return null;
  const fonts = (input as { fonts?: unknown } | null)?.fonts;
  if (!Array.isArray(fonts)) return null;
  const indexes = new Set<number>();
  for (const issue of error.issues) {
    const [root, index, field] = issue.path;
    // `fonts` alone is the array limit or total-size check; a font entry is
    // `fonts.<index>.<field>`.
    if (root !== "fonts" || typeof index !== "number" || typeof field !== "string") continue;
    indexes.add(index);
  }
  if (indexes.size === 0) return null;
  const families: string[] = [];
  for (const index of [...indexes].sort((a, b) => a - b)) {
    const entry = fonts[index] as { family?: unknown } | null | undefined;
    const family = entry && typeof entry === "object" ? entry.family : undefined;
    if (typeof family !== "string" || family.trim().length === 0) continue;
    if (!families.includes(family)) families.push(family);
  }
  if (families.length === 0) return null;
  const detail = z.prettifyError(error);
  return families.length === 1
    ? { code: "prepare-failed", family: families[0], detail }
    : { code: "load-failed", families, detail };
};

/** Recognize a structured failure without losing other error kinds. A schema
 *  error is still a developer-facing diagnostic, so only its summary becomes
 *  the detail; employee data inside the file is never rewritten. */
export const libraryProblemFrom = (error: unknown): LibraryProblem | null => {
  if (error instanceof PaperFileError) return { code: "paper-file", reason: error.reason };
  if (error instanceof LibraryProblemError) return error.problem;
  if (error instanceof z.ZodError) {
    const validation = validationCauseFrom(error);
    return validation
      ? {
          code: "file-invalid",
          detail: z.prettifyError(error),
          ...(validation.cause ? { cause: validation.cause } : {}),
          ...(validation.raster ? { raster: validation.raster } : {}),
          path: validation.path,
        }
      : { code: "file-invalid", detail: z.prettifyError(error) };
  }
  const embeddedFont = embeddedFontFailureFrom(error);
  if (embeddedFont) return { code: "embedded-font-failed", failure: embeddedFont };
  return null;
};

/** A real browser storage rejection. Name/code are checked on the native
 *  exception; the raw message is never parsed as the source of truth. */
export const isStorageQuotaError = (error: unknown): boolean => {
  if (error === null || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    // 22 is QUOTA_EXCEEDED_ERR; 1014 is Firefox's NS_ERROR_DOM_QUOTA_REACHED.
    return error.code === 22 || error.code === 1014;
  }
  return false;
};

/** Classify a failed import. File-policy errors keep the picked name and the
 *  expected extension; JSON syntax errors and unknown failures keep their raw
 *  diagnostic. */
export const libraryImportProblemFrom = (error: unknown): LibraryProblem => {
  const structured = libraryProblemFrom(error);
  if (structured) return structured;
  if (error instanceof ImportFileError) {
    return { code: "import-file", problem: error.problem };
  }
  const detail = libraryProblemDetail(error);
  if (error instanceof SyntaxError) return { code: "import-parse-failed", detail };
  return { code: "import-failed", detail };
};
