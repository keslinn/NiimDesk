import { MAX_PDF_SELECTED_PAGES } from "$/utils/import_safety";

/**
 * Parsed employee page-range text. Pages are de-duplicated and always sorted
 * in source order, never in the order they were typed.
 */
export type PdfRangeError =
  | { code: "format" }
  | { code: "order" }
  | { code: "range"; page: number }
  | { code: "limit"; maximum: number };

export type PdfRangeResult =
  | { ok: true; pages: number[] }
  | { ok: false; error: PdfRangeError };

const MAX_RANGE_TEXT_CHARS = 200;
const RANGE_TOKEN = /^([0-9]{1,10})(?:\s*[-–—]\s*([0-9]{1,10}))?$/;

const fail = (error: PdfRangeError): PdfRangeResult => ({ ok: false, error });

/**
 * Parse compact page range text such as `2`, `1-3,5` or `1，3`.
 * Empty text represents an empty selection (`{ ok: true, pages: [] }`); the
 * dialog still asks for at least one page before insertion. Malformed or
 * out-of-range text reports a concrete reason instead of silently selecting
 * or dropping pages.
 */
export const parsePdfPageRange = (input: string, pageCount: number): PdfRangeResult => {
  if (!Number.isInteger(pageCount) || pageCount < 1) return fail({ code: "format" });
  if (input.length > MAX_RANGE_TEXT_CHARS) return fail({ code: "format" });
  const text = input.trim();
  if (text === "") return { ok: true, pages: [] };

  const tokens = text.split(/[,，]/);
  const selected = new Set<number>();
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (token === "") return fail({ code: "format" });
    const match = token.match(RANGE_TOKEN);
    if (!match) return fail({ code: "format" });
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      return fail({ code: "format" });
    }
    if (start < 1 || start > pageCount) return fail({ code: "range", page: start });
    if (end < 1 || end > pageCount) return fail({ code: "range", page: end });
    if (start > end) return fail({ code: "order" });
    for (let page = start; page <= end; page++) {
      selected.add(page);
      if (selected.size > MAX_PDF_SELECTED_PAGES) {
        return fail({ code: "limit", maximum: MAX_PDF_SELECTED_PAGES });
      }
    }
  }
  return { ok: true, pages: [...selected].sort((left, right) => left - right) };
};

/** Compact source-order representation used to keep the range field in sync
 *  with thumbnail checkboxes. */
export const formatPdfPageRange = (pages: readonly number[]): string => {
  const ordered = [...new Set(pages)].filter(page => Number.isInteger(page) && page >= 1)
    .sort((left, right) => left - right);
  const parts: string[] = [];
  for (let index = 0; index < ordered.length; index++) {
    const start = ordered[index];
    let end = start;
    while (index + 1 < ordered.length && ordered[index + 1] === end + 1) {
      end = ordered[++index];
    }
    parts.push(start === end ? String(start) : `${start}-${end}`);
  }
  return parts.join(",");
};
