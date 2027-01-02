// Locked Windows native toolchain requirements and evidence helpers.
// The release build locks Visual Studio 2022 MSVC v143 14.44 family and
// Windows SDK 10.0.26100.0, but discovers and records the actual installed
// patch level instead of assuming it.

import { win32 } from "node:path";

export const TARGET_TRIPLE = "x86_64-pc-windows-msvc";
export const MSVC_TOOLSET_FAMILY = "14.44";
export const WINDOWS_SDK_VERSION = "10.0.26100.0";
export const VS_PRODUCT_VERSION_RANGE = "[17.0,18.0)";
export const VSDEVCMD_REQUIRED_COMPONENT = "Microsoft.VisualStudio.Component.VC.Tools.x86.x64";

export const CARGO_LINKER_ENV = "CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER";
export const RC_ENV = "RC";
export const RC_TARGET_ENV = "RC_x86_64_pc_windows_msvc";
export const CC_ENV = "CC";
export const CC_TARGET_ENV = "CC_x86_64_pc_windows_msvc";

const TOOLSET_PATTERN = /^14\.44\.\d+(?:\.\d+)?$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function stripTrailingSeparators(value) {
  const text = String(value ?? "");
  if (/^[A-Za-z]:[/\\]$/.test(text)) return text;
  return text.replace(/[/\\]+$/, "");
}

export function normalizeWindowsPath(value) {
  return stripTrailingSeparators(String(value ?? "").replaceAll("\\", "/"));
}

export function windowsPathKey(value) {
  return normalizeWindowsPath(value).toLowerCase();
}

export function windowsPathsEqual(left, right) {
  return windowsPathKey(left) === windowsPathKey(right);
}

export function isPinnedToolsetVersion(value) {
  return typeof value === "string" && TOOLSET_PATTERN.test(value);
}

export function compareVersionStrings(left, right) {
  const a = String(left).split(".").map(part => Number(part));
  const b = String(right).split(".").map(part => Number(part));
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

export function selectToolsetVersion(entries) {
  const matches = [...new Set((entries ?? []).map(String))]
    .filter(entry => isPinnedToolsetVersion(entry))
    .sort((left, right) => compareVersionStrings(right, left));
  if (matches.length === 0) {
    throw new Error(
      `No MSVC v143 ${MSVC_TOOLSET_FAMILY} toolset directory found; available=${JSON.stringify([...(entries ?? [])].map(String).sort())}`,
    );
  }
  return matches[0];
}

export function getEnvValue(environment, name) {
  if (!environment || typeof environment !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(environment, name)) return environment[name];
  const key = Object.keys(environment).find(candidate => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : environment[key];
}

export function parseEnvironmentOutput(output) {
  const environment = {};
  for (const rawLine of String(output ?? "").split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, "");
    if (!line || line.startsWith("=")) continue;
    const index = line.indexOf("=");
    if (index <= 0) continue;
    const key = line.slice(0, index);
    if (/\s/.test(key)) continue;
    environment[key] = line.slice(index + 1);
  }
  return environment;
}

function splitEnvList(value) {
  return String(value ?? "")
    .split(";")
    .map(entry => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

function readEnvRequired(environment, name) {
  const value = getEnvValue(environment, name);
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Pinned Visual Studio environment is missing ${name}`);
  }
  return value.trim();
}

export function buildPinnedEnvironment(rawEnvironment, {
  vsInstallation,
  vsInstallationVersion,
  toolsetVersion,
  sdkVersion = WINDOWS_SDK_VERSION,
  configuredVia,
}) {
  const environment = typeof rawEnvironment === "string" ? parseEnvironmentOutput(rawEnvironment) : rawEnvironment;
  if (!environment || typeof environment !== "object") throw new Error("Visual Studio environment output is empty");
  if (!isPinnedToolsetVersion(toolsetVersion)) {
    throw new Error(`Selected MSVC toolset ${toolsetVersion} is not part of the pinned ${MSVC_TOOLSET_FAMILY} family`);
  }
  if (sdkVersion !== WINDOWS_SDK_VERSION) {
    throw new Error(`Selected Windows SDK ${sdkVersion} does not match pinned ${WINDOWS_SDK_VERSION}`);
  }
  if (!vsInstallation || !String(vsInstallation).trim()) throw new Error("Visual Studio installation path is missing");
  if (!/^17\./.test(String(vsInstallationVersion ?? ""))) {
    throw new Error(`Visual Studio installation version ${vsInstallationVersion} is not Visual Studio 2022 (17.x)`);
  }
  if (typeof configuredVia !== "string" || !/^(VsDevCmd\.bat|vcvarsall\.bat)\b/.test(configuredVia)) {
    throw new Error(`Unsupported Visual Studio environment command: ${configuredVia}`);
  }
  if (!configuredVia.includes(`-vcvars_ver=${toolsetVersion}`) || !configuredVia.includes(sdkVersion)) {
    throw new Error(`Visual Studio environment command does not pin toolset and SDK: ${configuredVia}`);
  }

  const vcToolsVersion = readEnvRequired(environment, "VCToolsVersion");
  if (vcToolsVersion !== toolsetVersion) {
    throw new Error(`VsDevCmd selected MSVC ${vcToolsVersion}, expected pinned ${toolsetVersion}`);
  }
  const vcToolsInstallDir = stripTrailingSeparators(readEnvRequired(environment, "VCToolsInstallDir"));
  const expectedToolsetDir = win32.join(
    stripTrailingSeparators(vsInstallation), "VC", "Tools", "MSVC", toolsetVersion,
  );
  if (!windowsPathsEqual(vcToolsInstallDir, expectedToolsetDir)) {
    throw new Error(`VsDevCmd VCToolsInstallDir ${vcToolsInstallDir} does not match ${expectedToolsetDir}`);
  }
  const sdkDir = stripTrailingSeparators(readEnvRequired(environment, "WindowsSdkDir"));
  if (!windowsPathKey(sdkDir).endsWith("/windows kits/10")) {
    throw new Error(`Unexpected Windows SDK root: ${sdkDir}`);
  }
  const selectedSdkVersion = stripTrailingSeparators(readEnvRequired(environment, "WindowsSDKVersion"));
  if (!windowsPathsEqual(selectedSdkVersion, sdkVersion)) {
    throw new Error(`VsDevCmd selected Windows SDK ${selectedSdkVersion}, expected pinned ${sdkVersion}`);
  }

  const pathValue = readEnvRequired(environment, "PATH");
  const includeValue = readEnvRequired(environment, "INCLUDE");
  const libValue = readEnvRequired(environment, "LIB");
  const libPathValue = getEnvValue(environment, "LIBPATH");

  const toolsetDir = stripTrailingSeparators(vcToolsInstallDir);
  const clPath = win32.join(toolsetDir, "bin", "Hostx64", "x64", "cl.exe");
  const linkPath = win32.join(toolsetDir, "bin", "Hostx64", "x64", "link.exe");
  const sdkincludeDir = win32.join(sdkDir, "Include", sdkVersion);
  const sdkLibDir = win32.join(sdkDir, "Lib", sdkVersion);
  const sdkBinDir = win32.join(sdkDir, "bin", sdkVersion, "x64");
  const rcPath = win32.join(sdkBinDir, "rc.exe");

  const updates = {
    PATH: pathValue,
    INCLUDE: includeValue,
    LIB: libValue,
  };
  for (const name of [
    "LIBPATH", "VSINSTALLDIR", "VCINSTALLDIR", "VCToolsInstallDir", "VCToolsVersion",
    "WindowsSdkDir", "WindowsSDKVersion", "WindowsSdkBinPath", "WindowsSDKLibVersion",
    "UCRTVersion", "UniversalCRTSdkDir",
  ]) {
    const value = getEnvValue(environment, name);
    if (typeof value === "string" && value.length > 0) updates[name] = value;
  }
  updates.VCToolsVersion = toolsetVersion;
  updates.WindowsSDKVersion = getEnvValue(environment, "WindowsSDKVersion") ?? `${sdkVersion}\\`;
  if (libPathValue) updates.LIBPATH = libPathValue;
  updates[CC_ENV] = clPath;
  updates[CC_TARGET_ENV] = clPath;
  updates[RC_ENV] = rcPath;
  updates[RC_TARGET_ENV] = rcPath;
  updates[CARGO_LINKER_ENV] = linkPath;
  updates.NIIMDESK_VS_INSTALLATION = stripTrailingSeparators(vsInstallation);
  updates.NIIMDESK_VS_INSTALLATION_VERSION = String(vsInstallationVersion);
  updates.NIIMDESK_MSVC_CONFIGURED_VIA = configuredVia;
  for (const [key, value] of Object.entries(updates)) {
    if (/[\r\n]/.test(String(value))) throw new Error(`Pinned environment value for ${key} contains a newline`);
  }

  return {
    updates,
    selected: {
      vsInstallation: stripTrailingSeparators(vsInstallation),
      vsInstallationVersion: String(vsInstallationVersion),
      configuredVia,
      toolsetVersion,
      sdkVersion,
      paths: {
        cl: clPath,
        link: linkPath,
        rc: rcPath,
        toolsetDir,
        toolsetIncludeDir: win32.join(toolsetDir, "include"),
        toolsetLibDir: win32.join(toolsetDir, "lib", "x64"),
        sdkRoot: sdkDir,
        sdkIncludeDir: sdkincludeDir,
        sdkLibDir,
        sdkBinDir,
      },
    },
  };
}

export function evaluatePinnedEnvironment(rawEnvironment, selected) {
  const environment = typeof rawEnvironment === "string" ? parseEnvironmentOutput(rawEnvironment) : rawEnvironment;
  const pathEntries = splitEnvList(getEnvValue(environment, "PATH"));
  const includeEntries = splitEnvList(getEnvValue(environment, "INCLUDE"));
  const libEntries = splitEnvList(getEnvValue(environment, "LIB"));
  const hasPath = dir => pathEntries.some(entry => windowsPathsEqual(entry, dir));
  const hasInclude = dir => includeEntries.some(entry => windowsPathsEqual(entry, dir));
  const hasLib = dir => libEntries.some(entry => windowsPathsEqual(entry, dir));
  const { paths } = selected;
  const sdkVersion = selected.sdkVersion ?? WINDOWS_SDK_VERSION;
  return {
    pathPinnedToolset: hasPath(win32.dirname(paths.cl)),
    pathPinnedSdk: hasPath(win32.dirname(paths.rc)),
    includePinnedToolset: hasInclude(paths.toolsetIncludeDir),
    includePinnedSdk: hasInclude(win32.join(paths.sdkRoot, "Include", sdkVersion, "um")) &&
      hasInclude(win32.join(paths.sdkRoot, "Include", sdkVersion, "ucrt")),
    libPinnedToolset: hasLib(paths.toolsetLibDir),
    libPinnedSdk: hasLib(win32.join(paths.sdkRoot, "Lib", sdkVersion, "um", "x64")) &&
      hasLib(win32.join(paths.sdkRoot, "Lib", sdkVersion, "ucrt", "x64")),
  };
}

export function requirePinnedEnvironmentChecks(checks, label = "pinned MSVC environment") {
  const failed = Object.entries(checks).filter(([, value]) => value !== true).map(([name]) => name);
  if (failed.length) {
    throw new Error(`${label} checks failed: ${failed.join(", ")}; checks=${JSON.stringify(checks)}`);
  }
  return checks;
}

export function validateMsvcEvidence(msvc, label = "MSVC toolchain evidence") {
  const fail = message => { throw new Error(`${label}: ${message}`); };
  if (!msvc || typeof msvc !== "object") fail("is missing");
  if (msvc.targetTriple !== TARGET_TRIPLE) fail(`targetTriple must be ${TARGET_TRIPLE}`);
  if (typeof msvc.vsInstallation !== "string" || !msvc.vsInstallation.trim()) fail("vsInstallation path missing");
  if (!/^17\./.test(String(msvc.vsInstallationVersion ?? ""))) fail("vsInstallationVersion is not Visual Studio 2022 (17.x)");
  if (msvc.toolsetFamily !== MSVC_TOOLSET_FAMILY) fail(`toolsetFamily must be ${MSVC_TOOLSET_FAMILY}`);
  if (!isPinnedToolsetVersion(msvc.toolsetVersion)) {
    fail(`toolsetVersion must belong to ${MSVC_TOOLSET_FAMILY}: ${msvc.toolsetVersion}`);
  }
  if (typeof msvc.configuredVia !== "string" ||
    !/^(VsDevCmd\.bat|vcvarsall\.bat)\b/.test(msvc.configuredVia) ||
    !msvc.configuredVia.includes(`-vcvars_ver=${msvc.toolsetVersion}`) ||
    !msvc.configuredVia.includes(WINDOWS_SDK_VERSION)) {
    fail(`configuredVia does not record pinned VsDevCmd/vcvarsall selection: ${msvc.configuredVia}`);
  }
  const toolsetKey = `/vc/tools/msvc/${String(msvc.toolsetVersion).toLowerCase()}/`;
  const tools = msvc.tools;
  if (!tools || typeof tools !== "object") fail("tools evidence is missing");
  for (const name of ["cl", "link", "rc"]) {
    const info = tools[name];
    if (!info || typeof info !== "object") fail(`${name} evidence is missing`);
    for (const field of ["path", "sha256", "fileVersion", "productVersion"]) {
      if (typeof info[field] !== "string" || !info[field].trim()) fail(`${name}.${field} is empty`);
    }
    if (!SHA256_PATTERN.test(info.sha256)) fail(`${name}.sha256 is not a lowercase SHA-256 hex digest`);
    const pathKey = windowsPathKey(info.path);
    if (name === "cl" || name === "link") {
      if (!pathKey.includes(toolsetKey)) fail(`${name} path is outside selected MSVC ${msvc.toolsetVersion}: ${info.path}`);
      if (!pathKey.endsWith(name === "cl" ? "/bin/hostx64/x64/cl.exe" : "/bin/hostx64/x64/link.exe")) {
        fail(`${name} path is not the x64 host/target tool: ${info.path}`);
      }
    } else {
      const expectedSuffix = `/windows kits/10/bin/${WINDOWS_SDK_VERSION.toLowerCase()}/x64/rc.exe`;
      if (!pathKey.endsWith(expectedSuffix)) {
        fail(`rc path is outside pinned Windows SDK ${WINDOWS_SDK_VERSION}: ${info.path}`);
      }
    }
  }
  const sdk = msvc.sdk;
  if (!sdk || typeof sdk !== "object") fail("SDK evidence is missing");
  if (sdk.version !== WINDOWS_SDK_VERSION) fail(`SDK version must be ${WINDOWS_SDK_VERSION}: ${sdk.version}`);
  for (const field of ["root", "includeDir", "libDir", "binDir"]) {
    if (typeof sdk[field] !== "string" || !sdk[field].trim()) fail(`sdk.${field} is empty`);
  }
  const sdkRootKey = windowsPathKey(sdk.root);
  if (!sdkRootKey.endsWith("/windows kits/10")) fail(`sdk.root is not the Windows Kits 10 root: ${sdk.root}`);
  if (!windowsPathKey(sdk.includeDir).endsWith(`/include/${WINDOWS_SDK_VERSION.toLowerCase()}`)) {
    fail(`sdk.includeDir is not pinned SDK ${WINDOWS_SDK_VERSION}: ${sdk.includeDir}`);
  }
  if (!windowsPathKey(sdk.libDir).endsWith(`/lib/${WINDOWS_SDK_VERSION.toLowerCase()}`)) {
    fail(`sdk.libDir is not pinned SDK ${WINDOWS_SDK_VERSION}: ${sdk.libDir}`);
  }
  if (!windowsPathKey(sdk.binDir).endsWith(`/bin/${WINDOWS_SDK_VERSION.toLowerCase()}/x64`)) {
    fail(`sdk.binDir is not pinned SDK ${WINDOWS_SDK_VERSION} x64: ${sdk.binDir}`);
  }
  const environment = msvc.environment;
  if (!environment || typeof environment !== "object") fail("environment pin evidence is missing");
  if (!windowsPathsEqual(environment.cc, tools.cl.path)) fail("environment.cc does not match selected cl.exe");
  if (!windowsPathsEqual(environment.cargoLinker, tools.link.path)) fail("Cargo linker environment does not match selected link.exe");
  if (!windowsPathsEqual(environment.rc, tools.rc.path)) fail("RC environment does not match selected rc.exe");
  if (environment.vctoolsVersion !== msvc.toolsetVersion) fail("environment VCToolsVersion differs from selected toolset");
  if (!windowsPathsEqual(stripTrailingSeparators(environment.windowsSdkVersion), WINDOWS_SDK_VERSION)) {
    fail("environment WindowsSDKVersion differs from pinned SDK");
  }
  for (const field of [
    "pathPinnedToolset", "pathPinnedSdk", "includePinnedToolset", "includePinnedSdk",
    "libPinnedToolset", "libPinnedSdk",
  ]) {
    if (environment[field] !== true) fail(`environment.${field} must be true`);
  }
  return msvc;
}

export function msvcEvidenceIdentity(msvc) {
  validateMsvcEvidence(msvc);
  return {
    targetTriple: msvc.targetTriple,
    vsInstallationVersion: msvc.vsInstallationVersion,
    toolsetFamily: msvc.toolsetFamily,
    toolsetVersion: msvc.toolsetVersion,
    sdkVersion: msvc.sdk.version,
    tools: Object.fromEntries(["cl", "link", "rc"].map(name => [name, {
      fileVersion: msvc.tools[name].fileVersion,
      productVersion: msvc.tools[name].productVersion,
      sha256: msvc.tools[name].sha256,
    }])),
  };
}

export function compareMsvcEvidence(standard, native) {
  validateMsvcEvidence(standard, "Standard MSVC toolchain evidence");
  validateMsvcEvidence(native, "Native MSVC toolchain evidence");
  const left = msvcEvidenceIdentity(standard);
  const right = msvcEvidenceIdentity(native);
  if (JSON.stringify(left) !== JSON.stringify(right)) {
    throw new Error(
      `Standard and Native were built with different MSVC/SDK tools: standard=${JSON.stringify(left)} native=${JSON.stringify(right)}`,
    );
  }
  return { identity: left };
}
