// Structured reasons for custom-font import, storage and removal failures.
// The utilities keep their original English error messages for diagnostics;
// these codes let the custom-font manager explain the cause in the live
// interface language without rewriting font names or raw browser text.

/** Every employee-facing custom-font manager failure. */
export type FontProblem =
  | { code: "unsupported-format" }
  | { code: "file-too-large"; maximumBytes: number }
  | { code: "family-required" }
  | { code: "family-too-long"; maximumLength: number }
  | { code: "family-control-characters" }
  | { code: "family-builtin"; family: string }
  | { code: "font-load-failed"; detail: string }
  | { code: "compressed-too-large" }
  | { code: "storage-unreadable"; detail: string }
  | { code: "storage-record-invalid"; family: string }
  | { code: "already-installed"; family: string }
  | { code: "font-limit"; maximum: number }
  | { code: "storage-changed" }
  | { code: "font-changed"; family: string }
  | { code: "storage-write-failed"; detail: string }
  | { code: "unknown"; detail: string };

/** Keep the app-controlled message on the error itself for callers that only
 *  display `error.message`; the structured cause is for the localized dialog. */
export class FontProblemError extends Error {
  readonly problem: FontProblem;

  constructor(message: string, problem: FontProblem) {
    super(message);
    this.name = "FontProblemError";
    this.problem = problem;
  }
}

export const fontErrorDetail = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A native failure keeps its name beside the raw message; a plain Error
 *  keeps the previous message-only form. Nothing here is translated. */
export const fontNativeErrorDetail = (error: unknown): string => {
  const named = (value: { name?: unknown; message?: unknown }): string => {
    const name = typeof value.name === "string" ? value.name : "";
    const message = typeof value.message === "string" ? value.message : "";
    if (name && name !== "Error") return message ? `${name}: ${message}` : name;
    return message;
  };
  if (error instanceof Error) return named(error);
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return named(error);
  return String(error);
};

/** Embedded fonts travel with a label file and must decode before any live
 *  document state is replaced. This failure stays separate from the custom
 *  font manager's FontProblem so the file-preparation cause can reach the
 *  library window with its family name and raw native diagnostic intact. */
export type EmbeddedFontFailure =
  | { code: "prepare-failed"; family: string; detail: string }
  | {
      /** Both app-owned ceilings share one carrier. `stage` says whether the
       *  compressed image or the decompressed font crossed its limit; the
       *  employee text reads the numeric limit from `maximumBytes` instead of
       *  matching the English diagnostic. */
      code: "font-too-large";
      stage: "compressed" | "decompressed";
      family: string;
      maximumBytes: number;
      detail: string;
    }
  | { code: "load-failed"; families: string[]; detail?: string };

export class EmbeddedFontError extends Error {
  readonly failure: EmbeddedFontFailure;

  constructor(message: string, failure: EmbeddedFontFailure, options?: ErrorOptions) {
    super(message, options);
    this.name = "EmbeddedFontError";
    this.failure = failure;
  }
}

export const embeddedFontFailureFrom = (error: unknown): EmbeddedFontFailure | null =>
  error instanceof EmbeddedFontError ? error.failure : null;

/** Preserve an unexpected browser/JS error as the raw text shown after a
 *  translated cause instead of discarding the developer-facing diagnostic. */
export const fontProblemFrom = (error: unknown): FontProblem =>
  error instanceof FontProblemError ? error.problem : { code: "unknown", detail: fontErrorDetail(error) };
