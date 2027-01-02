#!/usr/bin/env node
// Locate the installed Visual Studio 2022 MSVC v143 14.44 family toolset and
// Windows SDK 10.0.26100.0 on the Windows runner, select them through
// VsDevCmd.bat (or vcvarsall.bat), validate the actual selected paths and
// persist pinned paths for Cargo/rustc, cl.exe and tauri-winres rc.exe.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MSVC_TOOLSET_FAMILY, VSDEVCMD_REQUIRED_COMPONENT, VS_PRODUCT_VERSION_RANGE, WINDOWS_SDK_VERSION,
  buildPinnedEnvironment, compareVersionStrings, evaluatePinnedEnvironment, parseEnvironmentOutput,
  requirePinnedEnvironmentChecks, selectToolsetVersion,
} from "./lib/toolchain.mjs";

function findVisualStudio2022() {
  const programFilesX86 = process.env["ProgramFiles(x86)"] || process.env.ProgramFiles;
  if (!programFilesX86) throw new Error("ProgramFiles(x86) is not set");
  const vswhere = win32.join(programFilesX86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!existsSync(vswhere)) throw new Error(`vswhere.exe not found: ${vswhere}`);
  const result = spawnSync(vswhere, [
    "-products", "*",
    "-version", VS_PRODUCT_VERSION_RANGE,
    "-requires", VSDEVCMD_REQUIRED_COMPONENT,
    "-format", "json",
  ], { encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`vswhere failed (exit ${result.status}): ${result.stderr || result.stdout}`);
  }
  let instances;
  try {
    instances = JSON.parse((result.stdout ?? "").trim() || "[]");
  } catch (error) {
    throw new Error(`Could not parse vswhere JSON: ${error?.message ?? error}`);
  }
  if (!Array.isArray(instances)) throw new Error("vswhere returned an unexpected result");
  const candidates = [];
  for (const instance of instances) {
    const installationPath = instance?.installationPath;
    const installationVersion = instance?.installationVersion;
    if (typeof installationPath !== "string" || !installationPath) continue;
    if (!/^17\./.test(String(installationVersion ?? ""))) continue;
    const msvcRoot = win32.join(installationPath, "VC", "Tools", "MSVC");
    if (!existsSync(msvcRoot)) continue;
    const entries = readdirSync(msvcRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);
    let toolsetVersion;
    try {
      toolsetVersion = selectToolsetVersion(entries);
    } catch {
      continue;
    }
    candidates.push({ installationPath, installationVersion: String(installationVersion), toolsetVersion });
  }
  if (candidates.length === 0) {
    throw new Error(
      `No Visual Studio 2022 installation with MSVC v143 ${MSVC_TOOLSET_FAMILY} toolset was found on this runner`,
    );
  }
  candidates.sort((left, right) =>
    compareVersionStrings(right.toolsetVersion, left.toolsetVersion) ||
    left.installationPath.localeCompare(right.installationPath));
  return candidates[0];
}

function captureVisualStudioEnvironment(candidate) {
  const vsDevCmd = win32.join(candidate.installationPath, "Common7", "Tools", "VsDevCmd.bat");
  const vcvarsall = win32.join(candidate.installationPath, "VC", "Auxiliary", "Build", "vcvarsall.bat");
  let batchPath;
  let batchArgs;
  let configuredVia;
  if (existsSync(vsDevCmd)) {
    batchPath = vsDevCmd;
    batchArgs = `-no_logo -arch=amd64 -host_arch=amd64 -winsdk=${WINDOWS_SDK_VERSION} -vcvars_ver=${candidate.toolsetVersion}`;
    configuredVia = `VsDevCmd.bat ${batchArgs}`;
  } else if (existsSync(vcvarsall)) {
    batchPath = vcvarsall;
    batchArgs = `amd64 ${WINDOWS_SDK_VERSION} -vcvars_ver=${candidate.toolsetVersion}`;
    configuredVia = `vcvarsall.bat ${batchArgs}`;
  } else {
    throw new Error(`Visual Studio 2022 environment script not found under ${candidate.installationPath}`);
  }
  const temp = mkdtempSync(join(tmpdir(), "niimdesk-msvc-"));
  const cmdPath = join(temp, "configure.cmd");
  try {
    writeFileSync(cmdPath, [
      "@echo off",
      "chcp 65001 >nul",
      `call "${batchPath}" ${batchArgs} >nul`,
      "if errorlevel 1 exit /b %errorlevel%",
      "set",
      "",
    ].join("\r\n"), "utf8");
    const result = spawnSync("cmd.exe", ["/d", "/s", "/c", cmdPath], {
      encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(
        `${configuredVia} failed (exit ${result.status}): ${(result.stderr ?? "").trim() || (result.stdout ?? "").trim()}`,
      );
    }
    return { output: result.stdout ?? "", configuredVia };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function main() {
  if (process.platform !== "win32") throw new Error("configure-msvc.mjs requires Windows");
  if (process.env.PINNED_MSVC_TOOLSET_FAMILY !== MSVC_TOOLSET_FAMILY) {
    throw new Error(
      `Workflow toolset family ${process.env.PINNED_MSVC_TOOLSET_FAMILY ?? "<unset>"} does not match ${MSVC_TOOLSET_FAMILY}`,
    );
  }
  if (process.env.PINNED_WINDOWS_SDK_VERSION !== WINDOWS_SDK_VERSION) {
    throw new Error(
      `Workflow SDK version ${process.env.PINNED_WINDOWS_SDK_VERSION ?? "<unset>"} does not match ${WINDOWS_SDK_VERSION}`,
    );
  }
  const candidate = findVisualStudio2022();
  const { output, configuredVia } = captureVisualStudioEnvironment(candidate);
  const environment = parseEnvironmentOutput(output);
  const { updates, selected } = buildPinnedEnvironment(environment, {
    vsInstallation: candidate.installationPath,
    vsInstallationVersion: candidate.installationVersion,
    toolsetVersion: candidate.toolsetVersion,
    sdkVersion: WINDOWS_SDK_VERSION,
    configuredVia,
  });
  for (const path of [selected.paths.cl, selected.paths.link, selected.paths.rc]) {
    if (!existsSync(path)) throw new Error(`Selected toolchain executable missing: ${path}`);
  }
  for (const directory of [
    selected.paths.toolsetIncludeDir,
    selected.paths.toolsetLibDir,
    win32.join(selected.paths.sdkIncludeDir, "um"),
    win32.join(selected.paths.sdkIncludeDir, "ucrt"),
    win32.join(selected.paths.sdkLibDir, "um", "x64"),
    win32.join(selected.paths.sdkLibDir, "ucrt", "x64"),
  ]) {
    if (!existsSync(directory)) throw new Error(`Selected toolchain directory missing: ${directory}`);
  }
  const checks = evaluatePinnedEnvironment(environment, selected);
  requirePinnedEnvironmentChecks(checks, `${configuredVia} environment`);
  if (!process.env.GITHUB_ENV) throw new Error("GITHUB_ENV is required to persist the pinned toolchain environment");
  const envLines = Object.entries(updates).map(([key, value]) => `${key}=${String(value)}`).join("\n");
  appendFileSync(process.env.GITHUB_ENV, `${envLines}\n`, "utf8");
  console.log(JSON.stringify({ configuredVia, checks, selected }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
