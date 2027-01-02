#!/usr/bin/env node
// Record the pinned toolchain, runner environment and lockfile hashes for a
// Windows variant build. Runs on the Windows runner only.
// Usage: node windows/scripts/collect-environment.mjs --variant standard|native --out <json> [--commit <sha>]

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { environmentInfo, serialPorts } from "./lib/desktop.mjs";
import { RELEASE_CONFIG, variantConfig } from "./lib/package-layout.mjs";
import {
  CARGO_LINKER_ENV, CC_ENV, CC_TARGET_ENV, MSVC_TOOLSET_FAMILY, RC_ENV, RC_TARGET_ENV, TARGET_TRIPLE,
  WINDOWS_SDK_VERSION, evaluatePinnedEnvironment, getEnvValue, isPinnedToolsetVersion,
  requirePinnedEnvironmentChecks, validateMsvcEvidence, windowsPathsEqual,
} from "./lib/toolchain.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WINDOWS_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(WINDOWS_DIR, "..");

export const ACTION_PINS = {
  checkout: "3d3c42e5aac5ba805825da76410c181273ba90b1",
  setupNode: "949feb2413d6458794dcd2491c4babbbce0c15c1",
  uploadArtifact: "ea165f8d65b6e75b540449e92b4886f43607fa02",
};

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

function fileSha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function commandLine(command, args) {
  // npm is npm.cmd on Windows and needs the shell; rustc/cargo are executables.
  const result = spawnSync(command, args, {
    encoding: "utf8",
    shell: process.platform === "win32" && command === "npm",
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return (result.stdout ?? "").trim();
}

function readWindowsToolVersionInfo(path) {
  const script = [
    "$v = (Get-Item -LiteralPath $env:NIIMDESK_VERSION_FILE).VersionInfo",
    "$fileVersion = if ($v.FileVersion) { [string]$v.FileVersion } else { [string]$v.FileVersionRaw }",
    "$productVersion = if ($v.ProductVersion) { [string]$v.ProductVersion } else { [string]$v.ProductVersionRaw }",
    "[pscustomobject]@{ fileVersion = $fileVersion; productVersion = $productVersion; fileDescription = [string]$v.FileDescription } | ConvertTo-Json -Compress",
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env: { ...process.env, NIIMDESK_VERSION_FILE: path },
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Could not read Windows file version info for ${path}: ${result.stderr || result.stdout}`);
  }
  let parsed;
  try {
    parsed = JSON.parse((result.stdout ?? "").trim());
  } catch (error) {
    throw new Error(`Invalid version info for ${path}: ${error?.message ?? error}`);
  }
  return parsed;
}

function inspectWindowsToolFile(path, label) {
  if (typeof path !== "string" || !path.trim()) throw new Error(`${label} path is missing`);
  const resolvedPath = win32.resolve(path);
  if (!existsSync(resolvedPath)) throw new Error(`${label} not found: ${resolvedPath}`);
  const versionInfo = readWindowsToolVersionInfo(resolvedPath);
  const info = {
    path: resolvedPath,
    sha256: fileSha256(resolvedPath),
    fileVersion: String(versionInfo?.fileVersion ?? "").trim(),
    productVersion: String(versionInfo?.productVersion ?? "").trim(),
  };
  if (!info.fileVersion || !info.productVersion) {
    throw new Error(`${label} has no file version information: ${resolvedPath}`);
  }
  return info;
}

export function collectMsvcToolchain(environment = process.env) {
  const get = name => getEnvValue(environment, name);
  const required = name => {
    const value = get(name);
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`Pinned Visual Studio/MSVC environment is missing ${name}; run configure-msvc.mjs first`);
    }
    return value.trim();
  };
  const toolsetVersion = required("VCToolsVersion");
  if (!isPinnedToolsetVersion(toolsetVersion)) {
    throw new Error(`MSVC toolset ${toolsetVersion} is not part of the pinned ${MSVC_TOOLSET_FAMILY} family`);
  }
  const configuredVia = required("NIIMDESK_MSVC_CONFIGURED_VIA");
  const vsInstallation = win32.resolve(required("NIIMDESK_VS_INSTALLATION"));
  const vsInstallationVersion = required("NIIMDESK_VS_INSTALLATION_VERSION");
  const toolsetDir = win32.resolve(required("VCToolsInstallDir"));
  const expectedToolsetDir = win32.join(
    vsInstallation, "VC", "Tools", "MSVC", toolsetVersion,
  );
  if (!windowsPathsEqual(toolsetDir, expectedToolsetDir)) {
    throw new Error(`VCToolsInstallDir ${toolsetDir} does not match Visual Studio 2022 toolset ${expectedToolsetDir}`);
  }
  const sdkRoot = win32.resolve(required("WindowsSdkDir"));
  const selectedSdkVersion = required("WindowsSDKVersion");
  if (!windowsPathsEqual(selectedSdkVersion, WINDOWS_SDK_VERSION)) {
    throw new Error(`WindowsSDKVersion ${selectedSdkVersion} does not match pinned ${WINDOWS_SDK_VERSION}`);
  }
  const expectedCl = win32.join(toolsetDir, "bin", "Hostx64", "x64", "cl.exe");
  const expectedLink = win32.join(toolsetDir, "bin", "Hostx64", "x64", "link.exe");
  const expectedRc = win32.join(sdkRoot, "bin", WINDOWS_SDK_VERSION, "x64", "rc.exe");
  const clPath = get(CC_TARGET_ENV) || get(CC_ENV);
  const linkPath = get(CARGO_LINKER_ENV);
  const rcPath = get(RC_TARGET_ENV) || get(RC_ENV);
  if (!clPath || !windowsPathsEqual(clPath, expectedCl)) {
    throw new Error(`Pinned CC environment ${clPath ?? "<unset>"} does not match selected cl.exe ${expectedCl}`);
  }
  if (!linkPath || !windowsPathsEqual(linkPath, expectedLink)) {
    throw new Error(`Pinned ${CARGO_LINKER_ENV} ${linkPath ?? "<unset>"} does not match selected link.exe ${expectedLink}`);
  }
  if (!rcPath || !windowsPathsEqual(rcPath, expectedRc)) {
    throw new Error(`Pinned RC environment ${rcPath ?? "<unset>"} does not match selected rc.exe ${expectedRc}`);
  }
  const selected = {
    sdkVersion: WINDOWS_SDK_VERSION,
    paths: {
      cl: expectedCl,
      link: expectedLink,
      rc: expectedRc,
      toolsetDir,
      toolsetIncludeDir: win32.join(toolsetDir, "include"),
      toolsetLibDir: win32.join(toolsetDir, "lib", "x64"),
      sdkRoot,
      sdkIncludeDir: win32.join(sdkRoot, "Include", WINDOWS_SDK_VERSION),
      sdkLibDir: win32.join(sdkRoot, "Lib", WINDOWS_SDK_VERSION),
      sdkBinDir: win32.join(sdkRoot, "bin", WINDOWS_SDK_VERSION, "x64"),
    },
  };
  for (const directory of [
    selected.paths.toolsetIncludeDir,
    selected.paths.toolsetLibDir,
    win32.join(selected.paths.sdkIncludeDir, "um"),
    win32.join(selected.paths.sdkIncludeDir, "ucrt"),
    win32.join(selected.paths.sdkLibDir, "um", "x64"),
    win32.join(selected.paths.sdkLibDir, "ucrt", "x64"),
  ]) {
    if (!existsSync(directory)) throw new Error(`Pinned MSVC/SDK directory missing: ${directory}`);
  }
  const checks = requirePinnedEnvironmentChecks(
    evaluatePinnedEnvironment(environment, selected),
    "collected MSVC environment",
  );
  const msvc = {
    targetTriple: TARGET_TRIPLE,
    vsInstallation,
    vsInstallationVersion,
    configuredVia,
    toolsetFamily: MSVC_TOOLSET_FAMILY,
    toolsetVersion,
    tools: {
      cl: inspectWindowsToolFile(expectedCl, "MSVC cl.exe"),
      link: inspectWindowsToolFile(expectedLink, "MSVC link.exe"),
      rc: inspectWindowsToolFile(expectedRc, "Windows SDK rc.exe"),
    },
    sdk: {
      version: WINDOWS_SDK_VERSION,
      root: sdkRoot,
      includeDir: selected.paths.sdkIncludeDir,
      libDir: selected.paths.sdkLibDir,
      binDir: selected.paths.sdkBinDir,
    },
    environment: {
      cc: clPath,
      cargoLinker: linkPath,
      rc: rcPath,
      vctoolsVersion: toolsetVersion,
      windowsSdkVersion: WINDOWS_SDK_VERSION,
      pathPinnedToolset: checks.pathPinnedToolset,
      pathPinnedSdk: checks.pathPinnedSdk,
      includePinnedToolset: checks.includePinnedToolset,
      includePinnedSdk: checks.includePinnedSdk,
      libPinnedToolset: checks.libPinnedToolset,
      libPinnedSdk: checks.libPinnedSdk,
    },
  };
  validateMsvcEvidence(msvc, "environment MSVC toolchain");
  return msvc;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!["standard", "native"].includes(args.variant)) throw new Error("--variant standard|native is required");
  if (!args.out) throw new Error("--out <json> is required");
  const environment = environmentInfo();
  const commit = args.commit || process.env.GITHUB_SHA || "";
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("--commit must be a full 40-character SHA");
  const packageJson = JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8"));
  const data = {
    schemaVersion: 1,
    variant: args.variant,
    version: RELEASE_CONFIG.version,
    commit,
    repository: process.env.GITHUB_REPOSITORY ?? "",
    runId: Number(process.env.GITHUB_RUN_ID || 0),
    runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT || 0),
    identifier: variantConfig(args.variant).identifier,
    platform: process.platform,
    arch: process.arch,
    toolchain: {
      node: process.version,
      npm: commandLine("npm", ["--version"]),
      rustc: commandLine("rustc", ["--version"]),
      cargo: commandLine("cargo", ["--version"]),
      rustupToolchain: process.env.RUSTUP_TOOLCHAIN ?? "",
      webview2: environment.webview2RuntimeVersion,
      os: environment.osVersion,
      msvc: collectMsvcToolchain(process.env),
    },
    privileges: {
      userName: environment.userName,
      isAdmin: environment.isAdmin,
      integrityLevel: environment.integrityLevel,
    },
    serialPorts: serialPorts(),
    locks: {
      packageJsonVersion: packageJson.version,
      packageLockSha256: fileSha256(resolve(REPO_ROOT, "package-lock.json")),
      cargoLockSha256: fileSha256(resolve(WINDOWS_DIR, "Cargo.lock")),
      rustToolchainSha256: fileSha256(resolve(WINDOWS_DIR, "rust-toolchain.toml")),
    },
    actions: ACTION_PINS,
  };
  const outPath = resolve(args.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`Environment recorded: ${outPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
