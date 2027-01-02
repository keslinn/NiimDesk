#!/usr/bin/env node
// Generate Notices/Rust-components.txt from the locked Windows dependency graph.
// Runs on the Windows runner after cargo fetch/build.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reachablePackages, renderRustNotices, unresolvedLicensePackages } from "./lib/notices.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const CONFIG = JSON.parse(readFileSync(resolve(REPO_ROOT, "windows", "release-config.json"), "utf8"));

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    result[arg.slice(2)] = argv[i + 1];
    i += 1;
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
if (!["standard", "native"].includes(args.variant)) throw new Error("--variant standard|native is required");
if (!args.out) throw new Error("--out <file> is required");
const manifestPath = resolve(REPO_ROOT, "windows", args.variant, "src-tauri", "Cargo.toml");
const target = "x86_64-pc-windows-msvc";

const metadataResult = spawnSync(
  "cargo",
  [
    "metadata",
    "--locked",
    "--format-version", "1",
    "--filter-platform", target,
    "--manifest-path", manifestPath,
  ],
  { cwd: resolve(REPO_ROOT, "windows"), encoding: "utf8", maxBuffer: 128 * 1024 * 1024 },
);
if (metadataResult.status !== 0) {
  throw new Error(`cargo metadata failed (exit ${metadataResult.status})\n${metadataResult.stdout}\n${metadataResult.stderr}`);
}
const metadata = JSON.parse(metadataResult.stdout);
const packages = reachablePackages(metadata, manifestPath);
const unresolved = unresolvedLicensePackages(packages);
if (unresolved.length) {
  throw new Error(
    `Missing bundled or standard license text for reachable crates: ${unresolved
      .map(pkg => `${pkg.name} ${pkg.version} (${pkg.license || "no SPDX expression"})`)
      .join(", ")}`,
  );
}
const lockPath = resolve(REPO_ROOT, "windows", "Cargo.lock");
if (!existsSync(lockPath)) throw new Error("windows/Cargo.lock is missing");
const lockSha256 = createHash("sha256").update(readFileSync(lockPath)).digest("hex");
const text = renderRustNotices({
  variant: args.variant,
  version: CONFIG.version,
  packages,
  lockSha256,
  target,
});
const outPath = resolve(args.out);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, text, "utf8");
console.log(`Wrote Rust notices: ${outPath} (${packages.length} crates, ${Buffer.byteLength(text)} bytes)`);
