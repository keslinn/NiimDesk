// Portable PE resource/version reader used by package verification tests.
// It checks the executable format, Windows GUI subsystem, requested execution
// level manifest and VS_VERSIONINFO without requiring Windows tooling.

const RT_VERSION = 16;
const RT_MANIFEST = 24;
const VS_FIXEDFILEINFO_SIGNATURE = 0xfeef04bd;

function readUtf16Z(buffer, offset, end) {
  let cursor = offset;
  const units = [];
  while (cursor + 1 < end) {
    const unit = buffer.readUInt16LE(cursor);
    cursor += 2;
    if (unit === 0) break;
    units.push(unit);
  }
  return { text: String.fromCharCode(...units), next: cursor };
}

function align4(value) {
  return (value + 3) & ~3;
}

function parseVersionNode(buffer, start, limit) {
  if (start + 6 > limit) return undefined;
  const length = buffer.readUInt16LE(start);
  const valueLength = buffer.readUInt16LE(start + 2);
  const type = buffer.readUInt16LE(start + 4);
  if (length < 6 || start + length > limit) return undefined;
  const end = start + length;
  const key = readUtf16Z(buffer, start + 6, end);
  const valueOffset = align4(key.next - start) + start;
  const valueBytes = type === 1 ? valueLength * 2 : valueLength;
  const node = {
    key: key.text,
    type,
    valueLength,
    valueOffset,
    valueBytes,
    end,
    children: [],
  };
  if (valueBytes > 0 && valueOffset + valueBytes <= end) {
    node.value = buffer.subarray(valueOffset, valueOffset + valueBytes);
  }
  let cursor = align4(valueOffset + valueBytes - start) + start;
  while (cursor + 6 <= end) {
    const childLength = buffer.readUInt16LE(cursor);
    if (childLength < 6 || cursor + childLength > end) break;
    const child = parseVersionNode(buffer, cursor, end);
    if (!child) break;
    node.children.push(child);
    cursor = align4(cursor + childLength - start) + start;
  }
  return node;
}

function decodeTextValue(buffer, node) {
  if (!node.value) return "";
  const raw = node.value;
  if (raw.length >= 2 && raw[raw.length - 2] === 0 && raw[raw.length - 1] === 0) {
    return raw.subarray(0, raw.length - 2).toString("utf16le");
  }
  return raw.toString("utf16le").replace(/\0+$/, "");
}

function collectVersionStrings(node, output = {}) {
  if (!node) return output;
  if (node.key && node.key !== "VS_VERSION_INFO" && !node.children.length && node.value) {
    output[node.key] = decodeTextValue(null, node);
  }
  for (const child of node.children) collectVersionStrings(child, output);
  return output;
}

export function parseVersionResource(data) {
  const buffer = Buffer.from(data);
  const root = parseVersionNode(buffer, 0, buffer.length);
  if (!root || root.key !== "VS_VERSION_INFO") throw new Error("Invalid VS_VERSION_INFO root");
  const fixed = root.value && root.value.length >= 52 ? root.value : undefined;
  if (!fixed || fixed.readUInt32LE(0) !== VS_FIXEDFILEINFO_SIGNATURE) {
    throw new Error("VS_FIXEDFILEINFO signature missing");
  }
  const fileMS = fixed.readUInt32LE(8);
  const fileLS = fixed.readUInt32LE(12);
  const productMS = fixed.readUInt32LE(16);
  const productLS = fixed.readUInt32LE(20);
  const quad = (ms, ls) => [
    (ms >>> 16) & 0xffff,
    ms & 0xffff,
    (ls >>> 16) & 0xffff,
    ls & 0xffff,
  ];
  const strings = collectVersionStrings(root);
  return {
    fixedFileVersion: quad(fileMS, fileLS),
    fixedProductVersion: quad(productMS, productLS),
    strings,
  };
}

export function inspectPe(input) {
  const buffer = Buffer.from(input);
  if (buffer.length < 0x100 || buffer.toString("ascii", 0, 2) !== "MZ") {
    throw new Error("Not an MZ executable");
  }
  const peOffset = buffer.readUInt32LE(0x3c);
  if (peOffset + 24 > buffer.length || buffer.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0") {
    throw new Error("PE signature missing");
  }
  const fileHeader = peOffset + 4;
  const machine = buffer.readUInt16LE(fileHeader);
  const sectionCount = buffer.readUInt16LE(fileHeader + 2);
  const optionalSize = buffer.readUInt16LE(fileHeader + 16);
  const characteristics = buffer.readUInt16LE(fileHeader + 18);
  const optionalStart = fileHeader + 20;
  const magic = buffer.readUInt16LE(optionalStart);
  const pe32Plus = magic === 0x20b;
  if (magic !== 0x10b && magic !== 0x20b) throw new Error(`Unknown PE optional magic 0x${magic.toString(16)}`);
  const subsystem = buffer.readUInt16LE(optionalStart + 68);
  const dllCharacteristics = buffer.readUInt16LE(optionalStart + 70);
  const dataDirectoryStart = optionalStart + (pe32Plus ? 112 : 96);
  const sectionTable = optionalStart + optionalSize;
  const sections = [];
  for (let i = 0; i < sectionCount; i += 1) {
    const offset = sectionTable + i * 40;
    sections.push({
      name: buffer.toString("ascii", offset, offset + 8).replace(/\0+$/, ""),
      virtualSize: buffer.readUInt32LE(offset + 8),
      virtualAddress: buffer.readUInt32LE(offset + 12),
      rawSize: buffer.readUInt32LE(offset + 16),
      rawPointer: buffer.readUInt32LE(offset + 20),
      characteristics: buffer.readUInt32LE(offset + 36),
    });
  }
  const rvaToOffset = (rva) => {
    for (const section of sections) {
      const size = Math.max(section.virtualSize, section.rawSize);
      if (rva >= section.virtualAddress && rva < section.virtualAddress + size) {
        const delta = rva - section.virtualAddress;
        if (delta >= section.rawSize) return -1;
        return section.rawPointer + delta;
      }
    }
    return -1;
  };
  const resourceRva = buffer.readUInt32LE(dataDirectoryStart + 2 * 8);
  const resourceSize = buffer.readUInt32LE(dataDirectoryStart + 2 * 8 + 4);
  if (!resourceRva || !resourceSize) {
    throw new Error("PE resource directory missing");
  }
  const resourceBaseOffset = rvaToOffset(resourceRva);
  const resourceTypes = [];
  {
    const rootOffset = resourceBaseOffset;
    if (rootOffset < 0) throw new Error("PE resource root is not mapped");
    const count = buffer.readUInt16LE(rootOffset + 12) + buffer.readUInt16LE(rootOffset + 14);
    for (let i = 0; i < count; i += 1) {
      const id = buffer.readUInt32LE(rootOffset + 16 + i * 8);
      if (!(id & 0x80000000)) resourceTypes.push(id);
    }
  }
  const readResource = (typeId) => {
    const rootOffset = rvaToOffset(resourceRva);
    if (rootOffset < 0) throw new Error("PE resource root is not mapped");
    const count = buffer.readUInt16LE(rootOffset + 12) + buffer.readUInt16LE(rootOffset + 14);
    let foundType;
    for (let i = 0; i < count; i += 1) {
      const entryOffset = rootOffset + 16 + i * 8;
      const id = buffer.readUInt32LE(entryOffset);
      const dataOffsetField = buffer.readUInt32LE(entryOffset + 4);
      if (!(id & 0x80000000) && id === typeId && (dataOffsetField & 0x80000000)) {
        foundType = rootOffset + (dataOffsetField & 0x7fffffff);
        break;
      }
    }
    if (foundType === undefined) return undefined;
    const walk = (directoryOffset, depth) => {
      const entryCount = buffer.readUInt16LE(directoryOffset + 12) + buffer.readUInt16LE(directoryOffset + 14);
      for (let i = 0; i < entryCount; i += 1) {
        const entryOffset = directoryOffset + 16 + i * 8;
        const offsetField = buffer.readUInt32LE(entryOffset + 4);
        if (offsetField & 0x80000000) {
          if (depth >= 1) {
            const found = walk(rootOffset + (offsetField & 0x7fffffff), depth - 1);
            if (found) return found;
          }
        } else {
          const dataEntryOffset = rootOffset + (offsetField & 0x7fffffff);
          const dataRva = buffer.readUInt32LE(dataEntryOffset);
          const size = buffer.readUInt32LE(dataEntryOffset + 4);
          const fileOffset = rvaToOffset(dataRva);
          if (fileOffset < 0 || fileOffset + size > buffer.length) continue;
          return { fileOffset, size };
        }
      }
      return undefined;
    };
    // root -> type (already selected) -> name/id -> language -> data
    return walk(foundType, 2);
  };
  const versionResource = readResource(RT_VERSION);
  const manifestResource = readResource(RT_MANIFEST);
  const version = versionResource
    ? parseVersionResource(buffer.subarray(versionResource.fileOffset, versionResource.fileOffset + versionResource.size))
    : undefined;
  const manifestText = manifestResource
    ? buffer.subarray(manifestResource.fileOffset, manifestResource.fileOffset + manifestResource.size).toString("utf8").replace(/^\ufeff/, "")
    : undefined;
  return {
    size: buffer.length,
    pe32Plus,
    machine,
    subsystem,
    dllCharacteristics,
    characteristics,
    isDll: Boolean(characteristics & 0x2000),
    sections,
    resource: { rva: resourceRva, size: resourceSize, offset: resourceBaseOffset, types: resourceTypes },
    version,
    manifestText,
  };
}

export function checkExecutionManifest(manifestText) {
  if (typeof manifestText !== "string" || !manifestText.trim()) {
    return { ok: false, detail: "manifest resource missing" };
  }
  const level = manifestText.match(/<requestedExecutionLevel\b[^>]*\blevel\s*=\s*["']([^"']+)["']/i);
  const uiAccess = manifestText.match(/<requestedExecutionLevel\b[^>]*\buiAccess\s*=\s*["']([^"']+)["']/i);
  const hasAsInvoker = /<requestedExecutionLevel\b[^>]*\blevel\s*=\s*["']asInvoker["']/i.test(manifestText);
  const hasAdmin = /<requestedExecutionLevel\b[^>]*\blevel\s*=\s*["'](?:requireAdministrator|highestAvailable)["']/i.test(manifestText);
  return {
    ok: hasAsInvoker && !hasAdmin && (!uiAccess || uiAccess[1].toLowerCase() === "false"),
    level: level?.[1],
    uiAccess: uiAccess?.[1],
    hasAdmin,
  };
}
