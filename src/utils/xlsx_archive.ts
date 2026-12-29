import { decompressBuffer, DecompressionLimitError } from "./binary_utils";
import { MAX_CSV_FILE_BYTES } from "./import_safety";

export type WorkbookIssue = "extension" | "encrypted" | "archive" | "limit" | "external" | "formula"
  | "value" | "precision" | "header" | "duplicate" | "empty" | "times" | "merged" | "escape";

export class WorkbookError extends Error {
  constructor(readonly code: WorkbookIssue, readonly location = "") {
    super(code);
  }
}

const maxExpanded = 32 * 1024 * 1024;
const maxPart = 8 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function checksum(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return ~crc >>> 0;
}

// Read only requested OOXML parts. Never extract paths to disk or follow URLs.
// Bound both the directory's declared total and the actual streamed output.
export async function openArchive(file: File) {
  if (!/\.xlsx$/i.test(file.name)) throw new WorkbookError("extension");
  if (file.size > MAX_CSV_FILE_BYTES) throw new WorkbookError("limit");
  const data = await file.arrayBuffer();
  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const corrupt = () => { throw new WorkbookError("archive"); };
  if (bytes.length < 22) corrupt();
  if (u32(0) === 0xe011cfd0) throw new WorkbookError("encrypted");
  let end = bytes.length - 22;
  while (end >= 0 && bytes.length - end <= 65557 &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < 0 || bytes.length - end > 65557 || u32(end + 4) || u16(end + 8) !== u16(end + 10)) corrupt();
  const count = u16(end + 10);
  const start = u32(end + 16);
  if (start + u32(end + 12) !== end) corrupt();
  if (count > 1024) throw new WorkbookError("limit");

  const parts = new Map<string, { offset: number; length: number; size: number; method: number; crc: number }>();
  let pos = start, total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) corrupt();
    const nameLength = u16(pos + 28);
    const next = pos + 46 + nameLength + u16(pos + 30) + u16(pos + 32);
    const local = u32(pos + 42);
    if (next > end || local + 30 > start || u32(local) !== 0x04034b50) corrupt();
    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    const method = u16(pos + 10), flags = u16(pos + 8);
    const crc = u32(pos + 16), length = u32(pos + 20), size = u32(pos + 24);
    const offset = local + 30 + nameLength + u16(local + 28);
    if (flags & 1) throw new WorkbookError("encrypted");
    if (/vbaProject\.bin$|^xl\/(externalLinks|macrosheets)\//i.test(name)) throw new WorkbookError("external");
    if (parts.has(name) || offset + length > start || ![0, 8].includes(method) ||
        method !== u16(local + 8) || flags !== u16(local + 6) || nameLength !== u16(local + 26) ||
        name !== utf8.decode(bytes.subarray(local + 30, local + 30 + nameLength)) ||
        (!(flags & 8) && (crc !== u32(local + 14) || length !== u32(local + 18) || size !== u32(local + 22)))) corrupt();
    total += size;
    if (total > maxExpanded) throw new WorkbookError("limit");
    parts.set(name, { offset, length, size, method, crc });
    pos = next;
  }
  if (pos !== end) corrupt();

  async function xml(path: string, root: string) {
    const part = parts.get(path);
    if (!part) throw new WorkbookError("archive", path);
    const { offset, length, size, method, crc } = part;
    if (size > maxPart) throw new WorkbookError("limit", path);
    try {
      const input = bytes.subarray(offset, offset + length);
      const content = method === 0 ? input : new Uint8Array(await decompressBuffer(input, size, "deflate-raw"));
      if (content.length !== size || checksum(content) !== crc) corrupt();
      const text = utf8.decode(content);
      if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)) corrupt();
      const doc = new DOMParser().parseFromString(text, "application/xml");
      if (doc.documentElement.localName !== root || doc.getElementsByTagName("parsererror").length) corrupt();
      return doc.documentElement;
    } catch (error) {
      throw new WorkbookError(error instanceof DecompressionLimitError ? "limit" : "archive", path);
    }
  }
  return { xml, has: (path: string) => parts.has(path) };
}
