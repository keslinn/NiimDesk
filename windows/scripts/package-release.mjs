#!/usr/bin/env node
// Assemble one portable Windows ZIP from a built executable, bilingual README,
// license/notices and generated Rust notices.
// Usage: node windows/scripts/package-release.mjs --variant standard|native --exe <path> --rust-notices <path> --out <dir>

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expectedPackageBuffers, RELEASE_CONFIG, validatePackageFiles, variantConfig,
} from "./lib/package-layout.mjs";
import { sha256, writeZip } from "./lib/zip.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WINDOWS_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(WINDOWS_DIR, "..");

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) throw new Error(`Unexpected argument: ${argv[i]}`);
    const key = argv[i].slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${argv[i]}`);
    result[key] = value;
    i += 1;
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
if (!["standard", "native"].includes(args.variant)) throw new Error("--variant standard|native is required");
if (!args.exe) throw new Error("--exe <path> is required");
if (!args["rust-notices"]) throw new Error("--rust-notices <path> is required");
if (!args.out) throw new Error("--out <dir> is required");
const exePath = resolve(args.exe);
const noticesPath = resolve(args["rust-notices"]);
if (!existsSync(exePath)) throw new Error(`Executable not found: ${exePath}`);
if (!existsSync(noticesPath)) throw new Error(`Rust notices not found: ${noticesPath}`);

const config = variantConfig(args.variant);
const entries = expectedPackageBuffers(args.variant, { exePath, rustNoticesPath: noticesPath });
const filesByPath = Object.fromEntries(entries.map(entry => [entry.name, entry.data]));
const validation = validatePackageFiles(args.variant, filesByPath);
const outDir = resolve(args.out);
mkdirSync(outDir, { recursive: true });
const zipPath = resolve(outDir, config.zipName);
const zipBuffer = writeZip(entries, zipPath);
const result = {
  schemaVersion: 1,
  variant: args.variant,
  version: RELEASE_CONFIG.version,
  zipName: config.zipName,
  zipPath,
  zipSize: zipBuffer.length,
  zipSha256: sha256(zipBuffer),
  exeName: config.binaryName,
  exeSize: filesByPath[config.binaryName].length,
  exeSha256: sha256(filesByPath[config.binaryName]),
  entries: validation.entries,
};
if (args["info-out"]) {
  const infoPath = resolve(args["info-out"]);
  mkdirSync(dirname(infoPath), { recursive: true });
  writeFileSync(infoPath, `${JSON.stringify(result, null, 2)}\n`);
}
console.log(JSON.stringify(result, null, 2));
