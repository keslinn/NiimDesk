import { csvFormatValue, csvParseRows } from "d3-dsv";

// Work with positional fields, before duplicate headers or $times validation.
// The caller checks quote syntax and rectangular shape through parseBatchCsv.
export function tableFields(source: string) {
  return csvParseRows(source.replace(/^\uFEFF/, ""));
}

// Replace just one field in a rectangular CSV. Keep all other quoting, BOM,
// line endings and empty values intact. Doubled quotes toggle twice.
export function editCsvField(source: string, width: number, row: number, column: number, value: string) {
  let remaining = row * width + column;
  let start = source.startsWith("\uFEFF") ? 1 : 0;
  let quoted = false;
  for (let i = start; i <= source.length; i++) {
    const ch = source[i];
    if (ch === '"') quoted = !quoted;
    if (quoted || (i < source.length && ch !== "," && ch !== "\r" && ch !== "\n")) continue;
    if (remaining === 0) {
      // An empty last row in a one-column file would otherwise disappear.
      const field = width === 1 && !value ? '""' : csvFormatValue(value);
      return source.slice(0, start) + field + source.slice(i);
    }
    remaining--;
    if (ch === "\r" && source[i + 1] === "\n") i++;
    start = i + 1;
  }
  throw new RangeError("CSV field outside the source table");
}
