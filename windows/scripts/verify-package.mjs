#!/usr/bin/env node
// Verify an actual release ZIP and its unpacked contents. Intended for the
// Windows runner after packaging, and cross-platform for local regression tests.
// Usage: node windows/scripts/verify-package.mjs --variant standard|native --zip <zip> --extract-dir <dir> [--evidence <file>]

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expectedPackageEntries, RELEASE_CONFIG, STORED_OLD_IDENTIFIERS, validatePackageFiles, variantConfig,
} from "./lib/package-layout.mjs";
import { checkExecutionManifest, inspectPe } from "./lib/pe.mjs";
import { extractZip, readZip, sha256 } from "./lib/zip.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WINDOWS_DIR = resolve(HERE, "..");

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

function listFiles(root, base = root, output = []) {
  for (const name of readdirSync(root).sort()) {
    const full = resolve(root, name);
    if (statSync(full).isDirectory()) listFiles(full, base, output);
    else output.push(full.slice(base.length + 1).replaceAll("\\", "/"));
  }
  return output;
}

export function verifyPackage({ variant, zipPath, extractDir }) {
  const config = variantConfig(variant);
  if (!existsSync(zipPath)) throw new Error(`ZIP not found: ${zipPath}`);
  const zipEntries = readZip(readFileSync(zipPath));
  const zipNames = zipEntries.map(entry => entry.name).sort((a, b) => a.localeCompare(b, "en"));
  const expected = expectedPackageEntries(variant);
  if (JSON.stringify(zipNames) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected ZIP entries: ${zipNames.join(", ")}`);
  }
  const extracted = extractZip(zipPath, extractDir);
  const onDisk = listFiles(resolve(extractDir)).sort((a, b) => a.localeCompare(b, "en"));
  if (JSON.stringify(onDisk) !== JSON.stringify(expected)) {
    throw new Error(`Extracted file list mismatch: ${onDisk.join(", ")}`);
  }
  const filesByPath = Object.fromEntries(expected.map(name => [name, readFileSync(resolve(extractDir, name))]));
  const packageValidation = validatePackageFiles(variant, filesByPath);
  const exe = filesByPath[config.binaryName];
  const pe = inspectPe(exe);
  const checks = [];
  const check = (name, condition, detail) => {
    if (!condition) throw new Error(`PE/package check failed: ${name}${detail ? ` — ${detail}` : ""}`);
    checks.push(name);
  };

  check("PE32+ executable", pe.pe32Plus === true);
  check("AMD64 machine", pe.machine === 0x8664, `0x${pe.machine.toString(16)}`);
  check("Windows GUI subsystem", pe.subsystem === 2, String(pe.subsystem));
  check("not a DLL", pe.isDll === false);
  check("resource table present", pe.resource.size > 0);
  check("version resource present", Boolean(pe.version));
  check("manifest resource present", typeof pe.manifestText === "string");
  check("icon resource present", pe.resource.types.includes(14));
  const manifest = checkExecutionManifest(pe.manifestText);
  check("ordinary-user asInvoker manifest", manifest.ok === true, JSON.stringify(manifest));

  const version = pe.version;
  const strings = version?.strings ?? {};
  check("ProductName matches variant", strings.ProductName === config.productName, strings.ProductName);
  check("FileDescription matches variant", strings.FileDescription === config.productName, strings.FileDescription);
  check("FileVersion is 0.1.0", strings.FileVersion === RELEASE_CONFIG.version, strings.FileVersion);
  check("ProductVersion is 0.1.0", strings.ProductVersion === RELEASE_CONFIG.version, strings.ProductVersion);
  check("fixed FileVersion is 0.1.0.0", version.fixedFileVersion.join(".") === "0.1.0.0", version.fixedFileVersion.join("."));
  check("fixed ProductVersion is 0.1.0.0", version.fixedProductVersion.join(".") === "0.1.0.0", version.fixedProductVersion.join("."));
  check(
    "copyright names the release authors",
    typeof strings.LegalCopyright === "string" &&
      strings.LegalCopyright.includes("Rafal Stolarek") && strings.LegalCopyright.includes("Keslinn"),
    strings.LegalCopyright,
  );
  check(
    "runtime identifier metadata is not an old test package",
    !STORED_OLD_IDENTIFIERS.some(old =>
      Object.values(strings).some(value => typeof value === "string" && value.includes(old))),
  );

  const nativeCommands = ["serial_ports", "serial_open", "serial_read", "serial_write", "serial_close"];
  for (const command of nativeCommands) {
    const present = exe.includes(Buffer.from(command, "ascii"));
    if (variant === "native") {
      check(`native command ${command} present`, present);
    } else {
      check(`standard has no native command ${command}`, !present);
    }
  }
  const textLike = Buffer.concat([
    Buffer.from(Object.values(strings).filter(value => typeof value === "string").join("\n"), "utf8"),
    Buffer.from(pe.manifestText ?? "", "utf8"),
  ]).toString("utf8");
  check(
    "version/manifest resources contain no stale test identifiers",
    !STORED_OLD_IDENTIFIERS.some(old => textLike.includes(old)),
  );
  check("embedded executable size is plausible", exe.length > 1_000_000, String(exe.length));

  return {
    schemaVersion: 1,
    variant,
    version: RELEASE_CONFIG.version,
    zipName: config.zipName,
    zipSize: statSync(zipPath).size,
    zipSha256: sha256(readFileSync(zipPath)),
    exeName: config.binaryName,
    exeSize: exe.length,
    exeSha256: sha256(exe),
    entries: packageValidation.entries,
    pe: {
      size: pe.size,
      machine: "x64",
      subsystem: "windows-gui",
      resourceTypes: pe.resource.types,
      version: {
        fixedFileVersion: version.fixedFileVersion,
        fixedProductVersion: version.fixedProductVersion,
        strings,
      },
      manifest,
    },
    checks,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = parseArgs(process.argv.slice(2));
  if (!["standard", "native"].includes(args.variant)) throw new Error("--variant standard|native is required");
  if (!args.zip) throw new Error("--zip <path> is required");
  if (!args["extract-dir"]) throw new Error("--extract-dir <dir> is required");
  const extractDir = resolve(args["extract-dir"]);
  const evidence = verifyPackage({ variant: args.variant, zipPath: resolve(args.zip), extractDir });
  if (args.evidence) {
    mkdirSync(dirname(resolve(args.evidence)), { recursive: true });
    writeFileSync(resolve(args.evidence), `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(JSON.stringify(evidence, null, 2));
}
