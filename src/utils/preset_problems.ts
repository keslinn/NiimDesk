// Structured reasons for saved-preset validation, storage, import and export.
// The utilities keep returning the original English `reason` strings for
// diagnostics; these codes let the employee-facing text follow the interface
// language without rewriting names or other dynamic source text.

import type { TailPosition } from "$/types";
import {
  ImportFileError,
  MAX_IMAGE_PIXELS,
  MAX_LABEL_DIMENSION,
} from "$/utils/import_safety";

/** Which preset operation hit an otherwise shared failure. */
export type PresetWriteAction = "save" | "write" | "import";

/** A validation detail from a schema issue or an equivalent check. */
export type PresetIssue =
  | { code: "required" }
  | { code: "type"; expected: string }
  | { code: "too-small"; minimum: number; inclusive: boolean }
  | { code: "too-big"; maximum: number; inclusive: boolean }
  | { code: "option"; options: string[] }
  | { code: "invalid"; detail: string };

/** Every employee-facing saved-preset problem and management notice. */
export type PresetProblem =
  | { code: "unknown"; detail: string }
  | { code: "schema"; path: string; issue: PresetIssue }
  | { code: "stored-read"; detail: string }
  | { code: "stored-json" }
  | { code: "stored-root" }
  | { code: "record"; index: number; name?: string; path: string; issue: PresetIssue }
  | { code: "offset-invalid" }
  | { code: "dpmm-outside"; dpmm: number; min: number; max: number }
  | { code: "size-not-positive" }
  | { code: "raster-empty" }
  | { code: "raster-size"; width: number; height: number; max: number }
  | { code: "raster-pixels"; width: number; height: number; max: number }
  | { code: "tail-range"; edge: TailPosition; axis: number; unit: string }
  | { code: "tail-no-content"; edge: TailPosition }
  | { code: "locks-unavailable"; action: "save" | "write" | "import" }
  | { code: "read-unsafe"; action: "save" | "write" | "import" }
  | { code: "name-conflict"; title: string }
  | { code: "append-failed"; inner: PresetProblem }
  | { code: "storage-quota"; action: PresetWriteAction }
  | { code: "coordination-failed"; action: PresetWriteAction; detail: string }
  | { code: "no-result"; action: "save" | "write" | "import" }
  | { code: "not-array" }
  | { code: "no-name" }
  | { code: "missing"; title: string }
  | { code: "ambiguous"; title: string }
  | { code: "deleted-elsewhere"; title: string }
  | { code: "duplicated-elsewhere"; title: string }
  | { code: "changed-elsewhere"; title: string }
  | { code: "file-json" }
  | { code: "file-empty" }
  | { code: "file-root" }
  | { code: "file-extension"; name: string; expected: string }
  | { code: "file-too-large"; name: string; maximumBytes: number }
  | { code: "file-record"; index: number; path: string; issue: PresetIssue }
  | { code: "file-offset"; index: number; path: string; issue: PresetIssue }
  | { code: "file-unrenderable"; index: number; problem: PresetProblem }
  | { code: "no-import-records" }
  | { code: "export-offset"; path: string; issue: PresetIssue }
  | { code: "export-unrenderable"; problem: PresetProblem }
  | { code: "fixed-paper" }
  | { code: "canvas-not-ready" }
  | { code: "empty-name" }
  | { code: "cannot-apply"; title: string; problem: PresetProblem }
  | { code: "cannot-export"; title: string; problem: PresetProblem }
  | { code: "reload-before-export" }
  | { code: "no-saved-to-export" }
  | { code: "no-exportable"; count: number }
  | { code: "export-failed"; detail: string }
  | { code: "export-single-done"; title: string }
  | { code: "export-all-done"; count: number; skipped: number }
  | { code: "import-failed"; detail: string }
  | { code: "import-done"; count: number; renamed: number }
  | { code: "confirmation-cleared" };

/** The original error text is preserved on the error itself. */
export class PresetProblemError extends Error {
  readonly problem: PresetProblem;

  constructor(message: string, problem: PresetProblem) {
    super(message);
    this.problem = problem;
  }
}

type IssueLike = {
  code?: unknown;
  path?: unknown;
  message?: unknown;
  expected?: unknown;
  minimum?: unknown;
  maximum?: unknown;
  inclusive?: unknown;
  values?: unknown;
};

const issueValues = (values: unknown): string[] =>
  Array.isArray(values) ? values.map((value) => String(value)) : [];

/** Translate the schema-issue shapes used by the preset and offset schemas. */
export const presetIssueFrom = (issue: IssueLike): PresetIssue => {
  if (issue.code === "invalid_type") {
    const expected = typeof issue.expected === "string" ? issue.expected : "";
    return expected === "" ? { code: "required" } : { code: "type", expected };
  }
  if (issue.code === "too_small" && typeof issue.minimum === "number") {
    return {
      code: "too-small",
      minimum: issue.minimum,
      inclusive: issue.inclusive === true,
    };
  }
  if (issue.code === "too_big" && typeof issue.maximum === "number") {
    return {
      code: "too-big",
      maximum: issue.maximum,
      inclusive: issue.inclusive === true,
    };
  }
  if (issue.code === "invalid_value") {
    return { code: "option", options: issueValues(issue.values) };
  }
  if (issue.code === "invalid_union") {
    return { code: "invalid", detail: typeof issue.message === "string" ? issue.message : "" };
  }
  if (issue.code === "custom" && typeof issue.message === "string") {
    return { code: "invalid", detail: issue.message };
  }
  if (issue.code === "invalid_format" && typeof issue.message === "string") {
    return { code: "invalid", detail: issue.message };
  }
  return {
    code: "invalid",
    detail: typeof issue.message === "string" ? issue.message : String(issue.code ?? ""),
  };
};

const pathText = (path: unknown): string =>
  Array.isArray(path) ? path.map((segment) => String(segment)).join(".") : "";

/**
 * Web Storage reports a full origin with a standard DOMException name/code.
 * Do not inspect the message text: only the structured identity distinguishes
 * quota exhaustion from every other write failure.
 */
export const isStorageQuotaError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
};

/** Map a thrown validation/file/storage error to an employee-facing problem. */
export const problemFromError = (
  error: unknown,
  action: PresetWriteAction = "save",
): PresetProblem => {
  if (error instanceof PresetProblemError) return error.problem;
  if (error instanceof ImportFileError) {
    if (error.problem.code === "wrong-extension") {
      return {
        code: "file-extension",
        name: error.problem.name,
        expected: error.problem.expected,
      };
    }
    return {
      code: "file-too-large",
      name: error.problem.name,
      maximumBytes: error.problem.maximumBytes,
    };
  }
  if (isStorageQuotaError(error)) return { code: "storage-quota", action };
  if (typeof error === "object" && error !== null) {
    const issues = (error as { issues?: unknown }).issues;
    if (Array.isArray(issues) && issues.length > 0) {
      const issue = issues[0] as IssueLike;
      return {
        code: "schema",
        path: pathText(issue.path),
        issue: presetIssueFrom(issue),
      };
    }
  }
  return { code: "unknown", detail: error instanceof Error ? error.message : String(error) };
};

/** Build the matching problem for a raster error already detected by its
 *  string-returning helper, without changing that helper's behaviour. */
export const presetRasterProblem = (width: number, height: number): PresetProblem => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return { code: "raster-empty" };
  }
  if (width > MAX_LABEL_DIMENSION || height > MAX_LABEL_DIMENSION) {
    return { code: "raster-size", width, height, max: MAX_LABEL_DIMENSION };
  }
  return {
    code: "raster-pixels",
    width: Math.trunc(width),
    height: Math.trunc(height),
    max: MAX_IMAGE_PIXELS,
  };
};
