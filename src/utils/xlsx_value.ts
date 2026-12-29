import { WorkbookError } from "./xlsx_archive";

export const children = (parent: Element | undefined, name: string) =>
  parent ? Array.from(parent.children).filter(node => node.localName === name) : [];

export function excelText(text: string) {
  // Only lowercase x starts an escape. Uppercase X can be part of a literal SKU.
  // One pass preserves escaped literal sequences such as _x005F_x0041_.
  return text.replace(/_x([0-9a-fA-F]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function richText(node: Element) {
  // Escapes belong to a single text node. Joining first can create a
  // spurious escape at a style boundary. Skip phonetic annotations.
  return Array.from(node.children).map(part => {
    const text = part.localName === "r" ? children(part, "t")[0] : part.localName === "t" ? part : undefined;
    return excelText(text?.textContent ?? "");
  }).join("");
}

const builtins = new Map<number, string>([
  [0, "General"], [1, "0"], [2, "0.00"], [49, "@"],
  ...[14, 15, 16, 17, 27, 30, 31, 36, 50, 57, 58].map(id => [id, "yyyy-mm-dd"] as const),
  ...[18, 20, 32, 34].map(id => [id, "hh:mm"] as const),
  ...[19, 21, 33, 35].map(id => [id, "hh:mm:ss"] as const),
  [22, "yyyy-mm-dd hh:mm"],
]);

export function readFormats(styles: Element | undefined) {
  if (!styles) return ["General"];
  const formats = new Map(builtins);
  for (const fmt of children(children(styles, "numFmts")[0], "numFmt")) {
    const id = Number(fmt.getAttribute("numFmtId"));
    const code = fmt.getAttribute("formatCode");
    if (!Number.isInteger(id) || !code) throw new WorkbookError("archive", "styles.xml");
    formats.set(id, code);
  }
  const xfs = children(children(styles, "cellXfs")[0], "xf");
  return xfs.length ? xfs.map(xf => formats.get(Number(xf.getAttribute("numFmtId") ?? "0"))) : ["General"];
}

type DateFields = { date: boolean; time: boolean; seconds: boolean };

const formatCode = (fmt: string) => fmt.toLowerCase().replace(/^\[\$-[\da-f]+\]/, "");

function dateFields(code: string): DateFields | undefined {
  const dateCode = code.replace(/"([年月日时分秒 .:/-]+)"/g, "$1").replace(/\\([ .:/-])/g, "$1");
  if (!/^[ymdhs年月日时分秒 .:/-]+(am\/pm)?$/.test(dateCode) || !/[ydhs]/.test(dateCode)) return;
  return { date: /[yd]/.test(dateCode), time: /[hs]/.test(dateCode), seconds: dateCode.includes("s") };
}

function displayDate(iso: string, fields: DateFields) {
  const date = iso.slice(0, 10);
  const time = iso.slice(11, fields.seconds ? 19 : 16);
  if (!fields.time) return date;
  return fields.date ? date + " " + time : time;
}

function serialDate(n: number, fields: DateFields, use1904: boolean, at: string) {
  // Excel's 1900 system includes a fictitious 29 February at serial 60.
  const days = Math.floor(n);
  const seconds = (n - days) * 86400;
  const whole = Math.round(seconds);
  const exact = Math.abs(seconds - whole) <= 0.0001;
  if (n < 0 || n >= 3_000_000 || (fields.seconds && !exact) ||
      (fields.date && !use1904 && days === 60)) throw new WorkbookError("value", at);
  const epoch = use1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
  // Correct floating point noise at whole seconds without rounding hidden
  // seconds up to the next minute or changing the calendar day.
  const clock = exact && whole < 86400 ? whole : Math.floor(seconds);
  const date = new Date(epoch + days * 86_400_000 + clock * 1000);
  if (date.getUTCFullYear() > 9999) throw new WorkbookError("value", at);
  return displayDate(date.toISOString(), fields);
}

function numeric(raw: string, fmt: string | undefined, use1904: boolean, at: string) {
  const n = Number(raw);
  if (!fmt || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(n)) {
    throw new WorkbookError("value", at);
  }
  const code = formatCode(fmt);
  const fields = dateFields(code);
  if (fields) return serialDate(n, fields, use1904, at);

  // Text IDs bypass number conversion. For numeric cells do not invent
  // missing digits beyond Excel's precision, or round to fit a display mask.
  const digits = raw.split(/[eE]/)[0].replace(/[+.\-]/g, "").replace(/^0+/, "").replace(/0+$/, "");
  if (Math.abs(n) >= 1e15 || digits.length > 15 || (n === 0 && digits)) throw new WorkbookError("precision", at);
  if (code === "general" || code === "@") return /e/i.test(raw) ? String(n) : raw.replace(/\.0+$/, "");
  const mask = /^(0+)(?:\.(0+))?$/.exec(code);
  if (!mask || code.length > 128) throw new WorkbookError("value", at);
  const places = mask[2]?.length ?? 0;
  if (places > 15) throw new WorkbookError("precision", at);
  const fixed = Math.abs(n).toFixed(places);
  if (Number(fixed) !== Math.abs(n)) throw new WorkbookError("value", at);
  return (n < 0 ? "-" : "") + fixed.padStart(code.length, "0");
}

export function cellText(cell: Element, strings: string[], formats: (string | undefined)[], use1904: boolean,
  at: string, inheritedStyle?: string) {
  if (children(cell, "f").length) throw new WorkbookError("formula", at);
  const type = cell.getAttribute("t") ?? "n";
  if (type === "inlineStr") {
    const inline = children(cell, "is")[0];
    if (!inline && cell.children.length) throw new WorkbookError("value", at);
    return inline ? richText(inline) : "";
  }
  const value = children(cell, "v")[0]?.textContent ?? "";
  if (!value && type === "n") return "";
  const index = cell.getAttribute("s") ?? inheritedStyle ?? "0";
  if (!/^\d+$/.test(index) || Number(index) >= formats.length) throw new WorkbookError("value", at);
  switch (type) {
    case "n": return numeric(value, formats[Number(index)], use1904, at);
    case "s":
      if (/^\d+$/.test(value) && Number(value) < strings.length) return strings[Number(value)];
      break;
    case "str": return excelText(value);
    case "b":
      if (value === "0" || value === "1") return value === "1" ? "TRUE" : "FALSE";
      break;
    case "d": {
      const iso = value.replace(/\.0+$/, "");
      if (/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?$/.test(iso)) {
        const full = iso.length === 10 ? iso + "T00:00:00" : iso;
        const date = new Date(full + "Z");
        if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === full) {
          const fields = dateFields(formatCode(formats[Number(index)] ?? ""));
          return fields ? displayDate(full, fields) : iso.replace("T", " ");
        }
      }
    }
  }
  throw new WorkbookError("value", at);
}
