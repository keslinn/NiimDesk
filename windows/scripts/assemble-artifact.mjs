#!/usr/bin/env node
// Verify both variant ZIPs, run the default-profile coexistence check on the
// unpacked release EXEs, and assemble the single immutable build artifact with
// SHA256SUMS.txt and release-manifest.json. No recompilation or repacking.
// Usage: node windows/scripts/assemble-artifact.mjs --standard-dir <dir> --native-dir <dir> --out <dir> --version <v> --commit <sha> --run-id <id> --run-attempt <n>

import { ACTION_PINS } from "./lib/workflow-checks.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractZip, readZip, sha256 } from "./lib/zip.mjs";
import {
  RELEASE_CONFIG, variantConfig,
} from "./lib/package-layout.mjs";
import { verifyPackage } from "./verify-package.mjs";
import {
  validateCoexistenceCloseEvidence, validateRuntimeCloseEvidence,
} from "./lib/close-evidence.mjs";
import { compareMsvcEvidence, validateMsvcEvidence } from "./lib/toolchain.mjs";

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

function listFiles(root, base = root, output = []) {
  for (const name of readdirSync(root).sort()) {
    const full = resolve(root, name);
    if (statSync(full).isDirectory()) listFiles(full, base, output);
    else output.push(relative(base, full).replaceAll("\\", "/"));
  }
  return output;
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function fileEntry(path) {
  const data = readFileSync(path);
  return { size: data.length, sha256: sha256(data) };
}

function locateArtifactRoot(dir, expectedZipName) {
  const root = resolve(dir);
  if (existsSync(resolve(root, expectedZipName))) return root;
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const name of readdirSync(current)) {
      const full = resolve(current, name);
      if (statSync(full).isDirectory()) stack.push(full);
      else if (name === expectedZipName) return dirname(full);
    }
  }
  throw new Error(`Downloaded artifact is missing ${expectedZipName}: ${root}`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const required of ["standard-dir", "native-dir", "out", "version", "commit", "run-id", "run-attempt"]) {
    if (!args[required]) throw new Error(`--${required} is required`);
  }
  const version = args.version;
  const commit = args.commit;
  requireCondition(version === RELEASE_CONFIG.version, `Version mismatch: ${version}`);
  requireCondition(/^[0-9a-f]{40}$/.test(commit), "Invalid commit SHA");
  const outDir = resolve(args.out);
  const work = join(tmpdir(), `niimdesk-assemble-${process.pid}-${Date.now()}`);
  const dirs = {
    standard: locateArtifactRoot(args["standard-dir"], variantConfig("standard").zipName),
    native: locateArtifactRoot(args["native-dir"], variantConfig("native").zipName),
  };
  const packages = {};
  const evidenceFiles = [];
  let environment = {};
  try {
    for (const variant of ["standard", "native"]) {
      const config = variantConfig(variant);
      const zipPath = resolve(dirs[variant], config.zipName);
      requireCondition(existsSync(zipPath), `${variant} ZIP missing from downloaded build artifact: ${zipPath}`);
      const extractDir = join(work, `extract-${variant}`);
      const packageEvidence = verifyPackage({ variant, zipPath, extractDir });
      const packageEvidencePath = join(work, `evidence-${variant}-package.json`);
      writeFileSync(packageEvidencePath, `${JSON.stringify(packageEvidence, null, 2)}\n`);
      evidenceFiles.push({
        source: packageEvidencePath,
        name: `evidence/${variant}-package.json`,
      });
      packages[variant] = {
        zipName: config.zipName,
        zipSha256: packageEvidence.zipSha256,
        zipSize: packageEvidence.zipSize,
        exeName: config.binaryName,
        exeSha256: packageEvidence.exeSha256,
        exeSize: packageEvidence.exeSize,
      };
      for (const evidenceName of [`${variant}-runtime.json`, `${variant}-environment.json`]) {
        const source = resolve(dirs[variant], "evidence", evidenceName);
        requireCondition(existsSync(source), `${variant} evidence missing from build artifact: evidence/${evidenceName}`);
        evidenceFiles.push({ source, name: `evidence/${evidenceName}` });
      }
      const env = JSON.parse(readFileSync(resolve(dirs[variant], "evidence", `${variant}-environment.json`), "utf8"));
      environment[variant] = env;
      requireCondition(env.commit === commit, `${variant} environment commit mismatch`);
      requireCondition(env.version === version, `${variant} environment version mismatch`);
      requireCondition(env.runId === Number(args["run-id"]), `${variant} environment run id mismatch`);
      requireCondition(env.locks.cargoLockSha256 === fileEntry(resolve(WINDOWS_DIR, "Cargo.lock")).sha256,
        `${variant} Cargo.lock hash differs from checked source`);
      requireCondition(env.locks.packageLockSha256 === fileEntry(resolve(REPO_ROOT, "package-lock.json")).sha256,
        `${variant} package-lock.json hash differs from checked source`);
      requireCondition(env.actions.uploadArtifact === ACTION_PINS.uploadArtifact,
        `${variant} upload-artifact pin mismatch`);
      validateMsvcEvidence(env.toolchain?.msvc, `${variant} environment MSVC/SDK toolchain`);
    }
    requireCondition(packages.standard.exeSha256 !== packages.native.exeSha256, "Standard and Native EXEs are identical");
    requireCondition(packages.standard.zipSha256 !== packages.native.zipSha256, "Standard and Native ZIPs are identical");
    requireCondition(environment.standard.toolchain.rustc === environment.native.toolchain.rustc,
      "Standard and Native were built with different Rust toolchains");
    requireCondition(environment.standard.toolchain.node === environment.native.toolchain.node,
      "Standard and Native were built with different Node versions");
    compareMsvcEvidence(environment.standard.toolchain.msvc, environment.native.toolchain.msvc);

    const coexistenceEvidencePath = join(work, "coexistence-runtime.json");
    const coexistence = spawnSync(process.execPath, [
      resolve(HERE, "coexistence-verify.mjs"),
      "--standard-exe", join(work, "extract-standard", variantConfig("standard").binaryName),
      "--native-exe", join(work, "extract-native", variantConfig("native").binaryName),
      "--evidence", coexistenceEvidencePath,
    ], { stdio: "inherit", env: process.env });
    requireCondition(coexistence.status === 0 && existsSync(coexistenceEvidencePath),
      `Coexistence verification failed (exit ${coexistence.status})`);
    evidenceFiles.push({ source: coexistenceEvidencePath, name: "evidence/coexistence-runtime.json" });

    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(join(outDir, "evidence"), { recursive: true });
    const zipNames = [variantConfig("standard").zipName, variantConfig("native").zipName];
    const sums = [];
    for (const variant of ["standard", "native"]) {
      const name = variantConfig(variant).zipName;
      copyFileSync(resolve(dirs[variant], name), resolve(outDir, name));
      const hash = sha256(readFileSync(resolve(outDir, name)));
      requireCondition(hash === packages[variant].zipSha256, `${name} changed while copying`);
      sums.push({ name, hash });
    }
    sums.sort((a, b) => a.name.localeCompare(b.name, "en"));
    writeFileSync(resolve(outDir, "SHA256SUMS.txt"), `${sums.map(item => `${item.hash}  ${item.name}`).join("\n")}\n`);
    for (const item of evidenceFiles) {
      const target = resolve(outDir, item.name);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(item.source, target);
    }

    const runtimeEvidencePaths = {
      standard: "evidence/standard-runtime.json",
      native: "evidence/native-runtime.json",
      coexistence: "evidence/coexistence-runtime.json",
    };
    const runtime = {};
    for (const [variant, file] of Object.entries(runtimeEvidencePaths)) {
      const data = readFileSync(resolve(outDir, file));
      const parsed = JSON.parse(data.toString("utf8"));
      requireCondition(parsed.passed === true, `${variant} runtime evidence did not pass`);
      if (variant === "coexistence") validateCoexistenceCloseEvidence(parsed);
      else validateRuntimeCloseEvidence(variant, parsed);
      runtime[variant] = { passed: true, file, sha256: sha256(data) };
    }

    const files = {};
    for (const name of listFiles(outDir).sort((a, b) => a.localeCompare(b, "en"))) {
      files[name] = fileEntry(resolve(outDir, name));
    }
    const manifest = {
      schemaVersion: 1,
      version,
      tag: `v${version}`,
      title: RELEASE_CONFIG.title,
      prerelease: true,
      commit,
      repository: process.env.GITHUB_REPOSITORY ?? "",
      workflow: ".github/workflows/windows-build.yml",
      runId: Number(args["run-id"]),
      runAttempt: Number(args["run-attempt"]),
      builtAt: new Date().toISOString(),
      toolchain: environment.standard.toolchain,
      actions: environment.standard.actions,
      source: {
        packageJsonVersion: JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")).version,
        packageLockSha256: fileEntry(resolve(REPO_ROOT, "package-lock.json")).sha256,
        cargoLockSha256: fileEntry(resolve(WINDOWS_DIR, "Cargo.lock")).sha256,
        rustToolchainSha256: fileEntry(resolve(WINDOWS_DIR, "rust-toolchain.toml")).sha256,
        releaseConfigSha256: fileEntry(resolve(WINDOWS_DIR, "release-config.json")).sha256,
        releaseNotes: RELEASE_CONFIG.releaseNotes,
        releaseNotesSha256: fileEntry(resolve(REPO_ROOT, RELEASE_CONFIG.releaseNotes)).sha256,
      },
      packages,
      runtime,
      files,
    };
    writeFileSync(resolve(outDir, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(JSON.stringify({
      outDir,
      version,
      commit,
      runId: manifest.runId,
      packages,
      runtime,
      fileCount: Object.keys(files).length + 1,
    }, null, 2));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
