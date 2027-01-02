#!/usr/bin/env node
// Verify the immutable Windows build artifact before a draft release is created.
// Checks exact file list, hashes, SHA256SUMS, ZIP entries and runtime evidence.
// Usage: node windows/scripts/verify-artifact.mjs --dir <artifact-dir> --version <v> --commit <sha> --run-id <id>

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expectedPackageEntries, RELEASE_CONFIG, variantConfig,
} from "./lib/package-layout.mjs";
import { readZip, sha256 } from "./lib/zip.mjs";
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

function cspDirectiveTokens(metaCsp, name) {
  if (typeof metaCsp !== "string") return null;
  const matches = metaCsp.split(";")
    .map(entry => entry.trim())
    .filter(Boolean)
    .map(entry => entry.split(/\s+/))
    .filter(parts => parts[0].toLowerCase() === name);
  return matches.length === 1 ? matches[0].slice(1) : null;
}

export function verifyArtifact({ dir, version, commit, runId, repository = "" }) {
  const artifactDir = resolve(dir);
  requireCondition(existsSync(artifactDir), `Artifact directory not found: ${artifactDir}`);
  const manifestPath = resolve(artifactDir, "release-manifest.json");
  requireCondition(existsSync(manifestPath), "release-manifest.json is missing from the artifact");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  requireCondition(manifest.schemaVersion === 1, "Unsupported release manifest schema");
  requireCondition(manifest.version === version && version === RELEASE_CONFIG.version, "Version mismatch in release manifest");
  requireCondition(manifest.tag === `v${version}`, "Tag mismatch in release manifest");
  requireCondition(manifest.commit === commit, "Commit mismatch in release manifest");
  requireCondition(manifest.prerelease === true, "Release manifest is not marked prerelease");
  requireCondition(manifest.workflow === ".github/workflows/windows-build.yml", "Release manifest workflow mismatch");
  requireCondition(Number(manifest.runId) === Number(runId), `Release manifest run id ${manifest.runId} does not match ${runId}`);
  if (repository) requireCondition(manifest.repository === repository, `Release manifest repository ${manifest.repository} does not match ${repository}`);

  const files = listFiles(artifactDir).filter(name => name !== "release-manifest.json").sort((a, b) => a.localeCompare(b, "en"));
  const listed = Object.keys(manifest.files ?? {}).sort((a, b) => a.localeCompare(b, "en"));
  requireCondition(JSON.stringify(files) === JSON.stringify(listed), `Artifact file list mismatch: disk=${files.join(",")} manifest=${listed.join(",")}`);
  for (const name of files) {
    const data = readFileSync(resolve(artifactDir, name));
    const info = manifest.files[name];
    requireCondition(info && info.size === data.length, `Size mismatch for ${name}`);
    requireCondition(info.sha256 === sha256(data), `SHA-256 mismatch for ${name}`);
  }

  const standardConfig = variantConfig("standard");
  const nativeConfig = variantConfig("native");
  const checksumPath = resolve(artifactDir, "SHA256SUMS.txt");
  requireCondition(existsSync(checksumPath), "SHA256SUMS.txt is missing");
  const sums = {};
  for (const line of readFileSync(checksumPath, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(/^([0-9a-f]{64})  (.+)$/);
    requireCondition(match, `Invalid SHA256SUMS line: ${line}`);
    requireCondition(!sums[match[2]], `Duplicate SHA256SUMS entry: ${match[2]}`);
    sums[match[2]] = match[1];
  }
  const expectedSumNames = [standardConfig.zipName, nativeConfig.zipName].sort((a, b) => a.localeCompare(b, "en"));
  requireCondition(JSON.stringify(Object.keys(sums).sort((a, b) => a.localeCompare(b, "en"))) === JSON.stringify(expectedSumNames),
    `SHA256SUMS entries mismatch: ${Object.keys(sums).join(",")}`);
  for (const name of expectedSumNames) {
    requireCondition(sums[name] === manifest.files[name]?.sha256, `SHA256SUMS hash mismatch for ${name}`);
  }

  const packages = manifest.packages ?? {};
  for (const [variant, config] of [["standard", standardConfig], ["native", nativeConfig]]) {
    const pkg = packages[variant];
    requireCondition(pkg, `Release manifest is missing ${variant} package`);
    requireCondition(pkg.zipName === config.zipName && pkg.exeName === config.binaryName, `${variant} package names mismatch`);
    requireCondition(pkg.zipSha256 === manifest.files[config.zipName]?.sha256, `${variant} ZIP hash mismatch in manifest`);
    const entries = readZip(readFileSync(resolve(artifactDir, config.zipName)));
    const entryNames = entries.map(entry => entry.name).sort((a, b) => a.localeCompare(b, "en"));
    requireCondition(JSON.stringify(entryNames) === JSON.stringify(expectedPackageEntries(variant)), `${variant} ZIP entries mismatch`);
    const exe = entries.find(entry => entry.name === config.binaryName);
    requireCondition(sha256(exe.data) === pkg.exeSha256, `${variant} executable hash mismatch inside ZIP`);
  }
  requireCondition(packages.standard.exeSha256 !== packages.native.exeSha256, "Standard and Native EXEs must differ");
  requireCondition(packages.standard.zipSha256 !== packages.native.zipSha256, "Standard and Native ZIPs must differ");

  validateMsvcEvidence(manifest.toolchain?.msvc, "release manifest MSVC/SDK toolchain");
  const environments = {};
  for (const key of ["standard", "native"]) {
    const file = `evidence/${key}-environment.json`;
    requireCondition(manifest.files[file], `${key} environment evidence missing from artifact manifest`);
    const envEvidence = JSON.parse(readFileSync(resolve(artifactDir, file), "utf8"));
    requireCondition(envEvidence.schemaVersion === 1 && envEvidence.variant === key && envEvidence.version === version,
      `${key} environment evidence identity mismatch`);
    requireCondition(envEvidence.commit === commit, `${key} environment evidence commit mismatch`);
    requireCondition(Number(envEvidence.runId) === Number(runId), `${key} environment evidence run id mismatch`);
    validateMsvcEvidence(envEvidence.toolchain?.msvc, `${key} environment MSVC/SDK toolchain`);
    environments[key] = envEvidence;
  }
  requireCondition(environments.standard.toolchain.node === environments.native.toolchain.node,
    "Standard and Native environment evidence records different Node versions");
  requireCondition(environments.standard.toolchain.rustc === environments.native.toolchain.rustc,
    "Standard and Native environment evidence records different Rust toolchains");
  compareMsvcEvidence(environments.standard.toolchain.msvc, environments.native.toolchain.msvc);
  requireCondition(JSON.stringify(manifest.toolchain?.msvc) === JSON.stringify(environments.standard.toolchain.msvc),
    "release manifest MSVC/SDK toolchain does not match the built environment evidence");

  const runtime = manifest.runtime ?? {};
  for (const key of ["standard", "native", "coexistence"]) {
    requireCondition(runtime[key]?.passed === true, `Runtime evidence for ${key} is not marked passed`);
    const file = runtime[key].file;
    requireCondition(typeof file === "string" && manifest.files[file], `Runtime evidence file missing from manifest: ${key}`);
    requireCondition(runtime[key].sha256 === manifest.files[file].sha256, `Runtime evidence hash mismatch: ${key}`);
    const evidence = JSON.parse(readFileSync(resolve(artifactDir, file), "utf8"));
    requireCondition(evidence.schemaVersion === 1 && evidence.passed === true, `${key} runtime evidence failed`);
    if (key === "coexistence") validateCoexistenceCloseEvidence(evidence);
    else validateRuntimeCloseEvidence(key, evidence);
    if (key !== "coexistence") {
      const config = key === "standard" ? standardConfig : nativeConfig;
      requireCondition(evidence.variant === key && evidence.version === version, `${key} runtime evidence identity mismatch`);
      requireCondition(evidence.exe?.name === config.binaryName,
        `${key} runtime evidence executable mismatch`);
      requireCondition(evidence.exe?.sha256 === packages[key].exeSha256, `${key} runtime evidence hash mismatch`);
      const execution = evidence.execution ?? {};
      requireCondition(execution.launcher === "safer-normal-user-restricted-token",
        `${key} runtime evidence did not use the restricted ordinary-user launcher`);
      requireCondition(execution.verifiedNonAdmin === true && execution.interactiveSession === true &&
        execution.token?.isAdmin === false && execution.token?.adminGroupEnabled === false &&
        execution.token?.isElevated === false && execution.token?.integrityLevel === "Medium",
        `${key} runtime evidence does not prove a verified non-admin ordinary-user token`);
      requireCondition(execution.userInteractive === true && Number.isInteger(execution.runnerSessionId) &&
        execution.runnerSessionId > 0 && execution.sessionId === execution.runnerSessionId,
        `${key} runtime evidence does not prove execution in the interactive runner session`);
      requireCondition(evidence.startup?.protocol === "https:" && evidence.startup?.hostname === "tauri.localhost" &&
        evidence.startup?.secureContext === true,
        `${key} runtime evidence missing Tauri HTTPS secure-context startup proof`);
      const metaCsp = evidence.startup?.metaCsp;
      const connectTokens = cspDirectiveTokens(metaCsp, "connect-src");
      const expectedConnectTokens = key === "native" ? ["'self'", "https://ipc.localhost"] : ["'self'"];
      requireCondition(typeof metaCsp === "string" &&
        metaCsp.includes("default-src 'self'") &&
        metaCsp.includes("script-src 'self'") &&
        !/unsafe-eval/i.test(metaCsp) &&
        !/\bipc:/.test(metaCsp) &&
        !metaCsp.includes("http://ipc.localhost") &&
        JSON.stringify(connectTokens) === JSON.stringify(expectedConnectTokens) &&
        (key === "native" || !metaCsp.includes("ipc.localhost")),
        `${key} runtime evidence missing renderer meta CSP proof`);
      requireCondition(Array.isArray(evidence.startup?.cspViolations) && evidence.startup.cspViolations.length === 0,
        `${key} runtime evidence recorded CSP violations`);
      requireCondition(Array.isArray(evidence.startup?.resources?.external) &&
        evidence.startup.resources.external.length === 0,
        `${key} runtime evidence recorded external page resources`);
      if (key === "native") {
        requireCondition(Array.isArray(evidence.startup?.resources?.localIpc) &&
          evidence.startup.resources.localIpc.every(resource => {
            try {
              return new URL(resource).origin === "https://ipc.localhost";
            } catch {
              return false;
            }
          }),
          `${key} runtime evidence recorded unexpected local IPC resources`);
      } else {
        requireCondition(Array.isArray(evidence.startup?.resources?.localIpc) &&
          evidence.startup.resources.localIpc.length === 0,
          `${key} runtime evidence unexpectedly recorded local IPC resources`);
      }
      requireCondition(evidence.startup?.product?.productName === config.productName &&
        evidence.startup?.product?.version === version &&
        evidence.startup?.product?.windowTitle === config.windowTitle &&
        evidence.startup?.product?.windowTitleMatched === true,
        `${key} runtime evidence product/version strings mismatch`);
      requireCondition(evidence.persistence?.storedValueMatchedAfterRelaunch === true,
        `${key} runtime evidence did not prove persisted data across relaunch`);
      if (key === "standard") {
        requireCondition(evidence.startup?.tauriInvoke === false && evidence.startup?.ipc?.ok !== true,
          "standard runtime evidence unexpectedly exposes Tauri IPC");
        requireCondition(evidence.webSerialChooser?.found === true && evidence.webSerialChooser?.relatedProcess === true &&
          evidence.webSerialChooser?.matchesSerial === true && evidence.webSerialChooser?.canceled === true &&
          evidence.webSerialChooser?.windowClosed === true &&
          typeof evidence.webSerialChooser?.cancelButtonName === "string" &&
          evidence.webSerialChooser.cancelButtonName.trim().length > 0,
          "standard runtime evidence lacks real process-scoped Web Serial chooser cancellation");
        requireCondition(evidence.webSerialChooser?.afterState?.connectionDialogPresent === false &&
          evidence.webSerialChooser?.afterState?.chip?.text === evidence.webSerialChooser?.afterState?.expectedLabels?.chip &&
          evidence.webSerialChooser?.afterState?.connectionState === evidence.webSerialChooser?.afterState?.expectedLabels?.connectionState,
          "standard runtime evidence lacks actual disconnected labels after chooser cancel");
      } else {
        requireCondition(evidence.startup?.tauriInvoke === true && evidence.startup?.ipc?.ok === true &&
          evidence.startup?.ipc?.command === "serial_ports" && Number.isInteger(evidence.startup?.ipc?.portCount) &&
          evidence.startup?.ipc?.portNamesMatched === true,
          "native runtime evidence lacks real serial_ports IPC over Tauri HTTPS");
        requireCondition(evidence.nativePicker?.labelsMatched === true &&
          Array.isArray(evidence.nativePicker?.footerButtons) && evidence.nativePicker.footerButtons.length === 2 &&
          typeof evidence.nativePicker?.labels?.cancel === "string" && evidence.nativePicker.labels.cancel.length > 0 &&
          typeof evidence.nativePicker?.labels?.connect === "string" && evidence.nativePicker.labels.connect.length > 0 &&
          evidence.nativePicker?.afterState?.connectionDialogPresent === false &&
          evidence.nativePicker?.afterState?.chip?.text === evidence.nativePicker?.afterState?.expectedLabels?.chip &&
          evidence.nativePicker?.afterState?.connectionState === evidence.nativePicker?.afterState?.expectedLabels?.connectionState,
          "native runtime evidence lacks actual picker buttons and disconnected labels");
      }
      const pkgEvidenceName = `evidence/${key}-package.json`;
      requireCondition(manifest.files[pkgEvidenceName], `${key} package evidence missing`);
      const pkgEvidence = JSON.parse(readFileSync(resolve(artifactDir, pkgEvidenceName), "utf8"));
      requireCondition(pkgEvidence.variant === key && pkgEvidence.exeSha256 === packages[key].exeSha256,
        `${key} package evidence identity mismatch`);
      requireCondition(Array.isArray(pkgEvidence.checks) && pkgEvidence.checks.length >= 10,
        `${key} package evidence has too few checks`);
    } else {
      requireCondition(evidence.executables?.standard?.sha256 === packages.standard.exeSha256, "Coexistence Standard EXE hash mismatch");
      requireCondition(evidence.executables?.native?.sha256 === packages.native.exeSha256, "Coexistence Native EXE hash mismatch");
      const execution = evidence.execution ?? {};
      requireCondition(execution.launcher === "safer-normal-user-restricted-token" &&
        execution.verifiedNonAdmin === true && execution.interactiveSession === true &&
        execution.token?.isAdmin === false && execution.token?.isElevated === false &&
        execution.token?.integrityLevel === "Medium",
        "Coexistence runtime evidence does not prove ordinary-user non-admin execution");
      requireCondition(Array.isArray(evidence.launches) && evidence.launches.length >= 4 &&
        evidence.launches.every(launch => launch.info?.protocol === "https:"),
        "Coexistence runtime evidence lacks interactive Tauri HTTPS launches");
    }
  }

  const notesRel = RELEASE_CONFIG.releaseNotes;
  const notesPath = resolve(REPO_ROOT, notesRel);
  requireCondition(existsSync(notesPath), `Release notes file missing: ${notesRel}`);
  const notes = readFileSync(notesPath, "utf8");
  for (const required of [RELEASE_CONFIG.title, "标准版", "原生串口版", "Standard", "Native", "WebView2", "未签名", "unsigned", "NiimDesk-v0.1.0-Windows-x64.zip", "NiimDesk-v0.1.0-Windows-x64-Native.zip", "https://github.com/keslinn/NiimDesk/issues"]) {
    requireCondition(notes.includes(required), `Release notes are missing required bilingual detail: ${required}`);
  }
  return { manifest, notesPath, notesRel, artifactDir, files };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.dir || !args.version || !args.commit || !args["run-id"]) {
      throw new Error("--dir, --version, --commit and --run-id are required");
    }
    const result = verifyArtifact({
      dir: args.dir,
      version: args.version,
      commit: args.commit,
      runId: args["run-id"],
      repository: process.env.GITHUB_REPOSITORY ?? "",
    });
    console.log(JSON.stringify({
      verified: true,
      version: result.manifest.version,
      commit: result.manifest.commit,
      runId: result.manifest.runId,
      files: result.files,
      releaseNotes: result.notesRel,
    }, null, 2));
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
