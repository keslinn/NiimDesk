// Minimal deterministic ZIP writer/reader used for packaging and self-tests.
// No external dependency; supports stored and deflated entries below 4 GiB.

import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const UTF8_FLAG = 0x0800;
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function normalizeEntryName(name) {
  const normalized = name.replaceAll("\\", "/").replace(/^\.?\//, "");
  if (!normalized || normalized.endsWith("/") || normalized.split("/").some(part => part === ".." || part === "." || part === "")) {
    throw new Error(`Invalid ZIP entry name: ${name}`);
  }
  return normalized;
}

/**
 * @param {{name: string, data: Uint8Array | string}[]} entries
 * @returns {Buffer}
 */
export function buildZip(entries) {
  const normalized = entries
    .map(entry => ({
      name: normalizeEntryName(entry.name),
      data: typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : Buffer.from(entry.data),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const seen = new Set();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of normalized) {
    if (seen.has(entry.name)) throw new Error(`Duplicate ZIP entry: ${entry.name}`);
    seen.add(entry.name);
    const nameBytes = Buffer.from(entry.name, "utf8");
    const compressed = deflateRawSync(entry.data, { level: 9 });
    const useDeflate = compressed.length < entry.data.length;
    const body = useDeflate ? compressed : entry.data;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_SIGNATURE, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(normalized.length, 8);
  end.writeUInt16LE(normalized.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

export function writeZip(entries, outputPath) {
  const buffer = buildZip(entries);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, buffer);
  return buffer;
}

/**
 * @param {Buffer | Uint8Array} input
 * @returns {{name: string, data: Buffer, method: number, crc: number}[]}
 */
export function readZip(input) {
  const buffer = Buffer.from(input);
  let endOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === END_SIGNATURE) {
      endOffset = i;
      break;
    }
  }
  if (endOffset < 0) throw new Error("ZIP end directory not found");
  const count = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (centralOffset + centralSize > buffer.length) throw new Error("ZIP central directory out of range");
  const entries = [];
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) throw new Error("Invalid ZIP central entry");
    const flags = buffer.readUInt16LE(cursor + 8);
    if (flags & 1) throw new Error("Encrypted ZIP entries are not supported");
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    if (relativeNameInvalid(name)) throw new Error(`Unsafe ZIP entry: ${name}`);
    if (buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) throw new Error(`Invalid local header for ${name}`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const body = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) data = inflateRawSync(body);
    else throw new Error(`Unsupported ZIP method ${method} for ${name}`);
    if (data.length !== size) throw new Error(`ZIP size mismatch for ${name}`);
    if (crc32(data) !== crc) throw new Error(`ZIP CRC mismatch for ${name}`);
    entries.push({ name, data, method, crc });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function relativeNameInvalid(name) {
  if (isAbsolute(name) || name.includes("\\")) return true;
  return name.split("/").some(part => part === ".." || part === "");
}

export function extractZip(zipPath, destination) {
  const targetRoot = resolve(destination);
  const entries = readZip(readFileSync(zipPath));
  if (!entries.length) throw new Error(`ZIP contains no files: ${zipPath}`);
  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;
    const output = resolve(targetRoot, ...entry.name.split("/"));
    const rel = relative(targetRoot, output);
    if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`Unsafe ZIP entry path: ${entry.name}`);
    }
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, entry.data);
  }
  return entries.map(entry => ({ name: entry.name, size: entry.data.length, sha256: sha256(entry.data) }));
}

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}
