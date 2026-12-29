import { csvFormatRows } from "d3-dsv";
import { parseBatchCsv } from "./batch_data";
import { MAX_CSV_TEXT_CHARS } from "./import_safety";
import { openArchive, WorkbookError } from "./xlsx_archive";
import { cellText, children, excelText, readFormats, richText } from "./xlsx_value";

const maxRows = 10001;
const maxColumns = 256;
const maxCells = 100000;

function columnName(index: number) {
  let name = "";
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

function convertSheet(sheet: Element, strings: string[], formats: (string | undefined)[], use1904: boolean) {
  const merged = children(children(sheet, "mergeCells")[0], "mergeCell")[0];
  if (merged) throw new WorkbookError("merged", merged.getAttribute("ref") ?? "");
  const data = children(sheet, "sheetData");
  if (data.length !== 1) throw new WorkbookError("archive");
  const columnStyles = new Map<number, string>();
  for (const group of children(sheet, "cols")) {
    for (const column of children(group, "col")) {
      const style = column.getAttribute("style");
      if (!style) continue;
      const first = Number(column.getAttribute("min")), last = Number(column.getAttribute("max"));
      if (!Number.isInteger(first) || first < 1 || !Number.isInteger(last) || last < first) throw new WorkbookError("archive");
      for (let c = first; c <= Math.min(maxColumns, last); c++) columnStyles.set(c - 1, style);
    }
  }
  const table: string[][] = [];
  const coordinates: number[] = [];
  let previous = 0, width = 0, chars = 0, count = 0;
  for (const row of children(data[0], "row")) {
    const r = Number(row.getAttribute("r") ?? previous + 1);
    if (!Number.isInteger(r) || r <= previous) throw new WorkbookError("archive", "A" + r);
    previous = r;
    const style = row.getAttribute("s");
    const fields: string[] = [];
    let last = -1;
    for (const cell of children(row, "c")) {
      const at = cell.getAttribute("r") ?? columnName(last + 1) + r;
      const match = /^([A-Z]{1,3})([1-9]\d*)$/.exec(at);
      if (!match || Number(match[2]) !== r) throw new WorkbookError("archive", at);
      let col = 0;
      for (const letter of match[1]) col = col * 26 + letter.charCodeAt(0) - 64;
      col--;
      if (col <= last) throw new WorkbookError("archive", at);
      last = col;
      count++;
      if (count > maxCells) throw new WorkbookError("limit", at);
      const value = cellText(cell, strings, formats, use1904, at, style ?? columnStyles.get(col));
      if (value === "") continue;
      chars += value.length;
      if (r > maxRows || col >= maxColumns || chars > MAX_CSV_TEXT_CHARS) throw new WorkbookError("limit", at);
      if (/[\u0000\uFEFF]/.test(value) || (r > 1 && value.includes("\\n"))) throw new WorkbookError("escape", at);
      if (r > 1 && col >= width) throw new WorkbookError("header", match[1] + "1");
      fields[col] = value;
    }
    if (!fields.length) continue;
    if (r === 1) {
      width = fields.length;
      const seen = new Set<string>();
      for (let i = 0; i < width; i++) {
        if (!fields[i]?.trim()) throw new WorkbookError("header", columnName(i) + "1");
        if (seen.has(fields[i])) throw new WorkbookError("duplicate", columnName(i) + "1");
        seen.add(fields[i]);
      }
    }
    if ((table.length + 1) * width > maxCells) throw new WorkbookError("limit", "A" + r);
    coordinates.push(r);
    table.push(Array.from({ length: width }, (_, col) => fields[col] ?? ""));
  }
  if (table.length < 2) throw new WorkbookError("empty");
  const csv = csvFormatRows(table);
  if (csv.length > MAX_CSV_TEXT_CHARS) throw new WorkbookError("limit");
  const parsed = parseBatchCsv(csv);
  for (const issue of parsed.issues) {
    if (issue.code === "times-invalid" || issue.code === "times-unsafe") {
      throw new WorkbookError("times", columnName(table[0].indexOf("$times")) + coordinates[issue.row]);
    }
    throw new WorkbookError("value");
  }
  return { csv, headers: table[0], rows: parsed.rows.length };
}

export async function readWorkbook(file: File) {
  const zip = await openArchive(file);
  const types = await zip.xml("[Content_Types].xml", "Types");
  const type = children(types, "Override").find(part => part.getAttribute("PartName") === "/xl/workbook.xml");
  if (type?.getAttribute("ContentType") !== "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml") {
    throw new WorkbookError("extension");
  }
  const book = await zip.xml("xl/workbook.xml", "workbook");
  if (children(book, "externalReferences").length) throw new WorkbookError("external");
  const calendar = children(book, "workbookPr")[0]?.getAttribute("date1904") ?? "0";
  if (!["0", "1", "true", "false"].includes(calendar)) throw new WorkbookError("archive");
  const rels = await zip.xml("xl/_rels/workbook.xml.rels", "Relationships");
  const paths = new Map<string, string>();
  for (const rel of children(rels, "Relationship")) {
    if (rel.getAttribute("TargetMode") === "External") throw new WorkbookError("external");
    const type = rel.getAttribute("Type");
    const chart = type?.endsWith("/chartsheet");
    if (!chart && !type?.endsWith("/worksheet")) continue;
    const id = rel.getAttribute("Id"), target = rel.getAttribute("Target");
    const allowed = chart ? /^(?:\/xl\/)?chartsheets\/[^/]+\.xml$/ : /^(?:\/xl\/)?worksheets\/[^/]+\.xml$/;
    if (!id || !target || paths.has(id) || !allowed.test(target)) {
      throw new WorkbookError("archive");
    }
    paths.set(id, target.startsWith("/") ? target.slice(1) : "xl/" + target);
  }
  const names = new Set<string>();
  // Validate every reference before excluding non-data tabs. Never load chart content.
  const sheets = children(children(book, "sheets")[0], "sheet").map(node => {
    const name = excelText(node.getAttribute("name") ?? "");
    const id = Array.from(node.attributes).find(a => a.localName === "id" || a.name === "r:id")?.value;
    const path = paths.get(id ?? "");
    if (!name || names.has(name) || !path || !zip.has(path)) throw new WorkbookError("archive", name);
    names.add(name);
    return { name, path, hidden: ["hidden", "veryHidden"].includes(node.getAttribute("state") ?? "") };
  }).filter(sheet => sheet.path.startsWith("xl/worksheets/"));
  if (!sheets.length) throw new WorkbookError("empty");
  const strings = zip.has("xl/sharedStrings.xml")
    ? children(await zip.xml("xl/sharedStrings.xml", "sst"), "si").map(richText) : [];
  const formats = readFormats(zip.has("xl/styles.xml") ? await zip.xml("xl/styles.xml", "styleSheet") : undefined);
  return {
    sheets,
    async preview(index: number) {
      const xml = await zip.xml(sheets[index].path, "worksheet");
      return convertSheet(xml, strings, formats, calendar === "1" || calendar === "true");
    },
  };
}

export type Workbook = Awaited<ReturnType<typeof readWorkbook>>;
export type SheetPreview = Awaited<ReturnType<Workbook["preview"]>>;
