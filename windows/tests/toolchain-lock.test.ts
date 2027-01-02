// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CARGO_LINKER_ENV, CC_ENV, CC_TARGET_ENV, MSVC_TOOLSET_FAMILY, RC_ENV, RC_TARGET_ENV,
  WINDOWS_SDK_VERSION, buildPinnedEnvironment, compareMsvcEvidence, evaluatePinnedEnvironment,
  parseEnvironmentOutput, requirePinnedEnvironmentChecks, selectToolsetVersion, validateMsvcEvidence,
} from "../scripts/lib/toolchain.mjs";

const VS_INSTALL = "C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise";
const TOOLSET = "14.44.35207";
const SDK_ROOT = "C:\\Program Files (x86)\\Windows Kits\\10";
const TOOLSET_DIR = `${VS_INSTALL}\\VC\\Tools\\MSVC\\${TOOLSET}`;
const CL = `${TOOLSET_DIR}\\bin\\Hostx64\\x64\\cl.exe`;
const LINK = `${TOOLSET_DIR}\\bin\\Hostx64\\x64\\link.exe`;
const RC = `${SDK_ROOT}\\bin\\${WINDOWS_SDK_VERSION}\\x64\\rc.exe`;

function syntheticVsEnvironment() {
  return parseEnvironmentOutput([
    "=C:=C:\\repo",
    "PATH=C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Tools\\MSVC\\14.44.35207\\bin\\Hostx64\\x64;C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.26100.0\\x64;C:\\Windows\\System32",
    "INCLUDE=C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Tools\\MSVC\\14.44.35207\\include;C:\\Program Files (x86)\\Windows Kits\\10\\Include\\10.0.26100.0\\ucrt;C:\\Program Files (x86)\\Windows Kits\\10\\Include\\10.0.26100.0\\um;C:\\Program Files (x86)\\Windows Kits\\10\\Include\\10.0.26100.0\\shared",
    "LIB=C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Tools\\MSVC\\14.44.35207\\lib\\x64;C:\\Program Files (x86)\\Windows Kits\\10\\Lib\\10.0.26100.0\\ucrt\\x64;C:\\Program Files (x86)\\Windows Kits\\10\\Lib\\10.0.26100.0\\um\\x64",
    "VCToolsVersion=14.44.35207",
    "VCToolsInstallDir=C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Tools\\MSVC\\14.44.35207\\",
    "WindowsSdkDir=C:\\Program Files (x86)\\Windows Kits\\10\\",
    "WindowsSDKVersion=10.0.26100.0\\",
    "VSINSTALLDIR=C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\",
    "VCINSTALLDIR=C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\",
    "",
  ].join("\r\n"));
}

function buildFixture() {
  return buildPinnedEnvironment(syntheticVsEnvironment(), {
    vsInstallation: VS_INSTALL,
    vsInstallationVersion: "17.14.36301.6",
    toolsetVersion: TOOLSET,
    sdkVersion: WINDOWS_SDK_VERSION,
    configuredVia: `VsDevCmd.bat -no_logo -arch=amd64 -host_arch=amd64 -winsdk=${WINDOWS_SDK_VERSION} -vcvars_ver=${TOOLSET}`,
  });
}

function msvcFixture() {
  return {
    targetTriple: "x86_64-pc-windows-msvc",
    vsInstallation: VS_INSTALL,
    vsInstallationVersion: "17.14.36301.6",
    configuredVia: `VsDevCmd.bat -no_logo -arch=amd64 -host_arch=amd64 -winsdk=${WINDOWS_SDK_VERSION} -vcvars_ver=${TOOLSET}`,
    toolsetFamily: MSVC_TOOLSET_FAMILY,
    toolsetVersion: TOOLSET,
    tools: {
      cl: { path: CL, sha256: "a".repeat(64), fileVersion: "19.44.35207.1", productVersion: "19.44.35207.1" },
      link: { path: LINK, sha256: "b".repeat(64), fileVersion: "14.44.35207.1", productVersion: "14.44.35207.1" },
      rc: { path: RC, sha256: "c".repeat(64), fileVersion: "10.0.26100.1", productVersion: "10.0.26100.1" },
    },
    sdk: {
      version: WINDOWS_SDK_VERSION,
      root: SDK_ROOT,
      includeDir: `${SDK_ROOT}\\Include\\${WINDOWS_SDK_VERSION}`,
      libDir: `${SDK_ROOT}\\Lib\\${WINDOWS_SDK_VERSION}`,
      binDir: `${SDK_ROOT}\\bin\\${WINDOWS_SDK_VERSION}\\x64`,
    },
    environment: {
      cc: CL, cargoLinker: LINK, rc: RC,
      vctoolsVersion: TOOLSET,
      windowsSdkVersion: WINDOWS_SDK_VERSION,
      pathPinnedToolset: true, pathPinnedSdk: true,
      includePinnedToolset: true, includePinnedSdk: true,
      libPinnedToolset: true, libPinnedSdk: true,
    },
  };
}

describe("pinned Visual Studio 2022 MSVC 14.44 and Windows SDK 10.0.26100.0 selection", () => {
  it("parses VsDevCmd environment output and selects the installed 14.44 patch without assuming it", () => {
    const environment = parseEnvironmentOutput("Path=C:\\tools\r\nInfo=ok\r\n=C:=C:\\repo\r\nWeird Key=1\r\n");
    expect(environment).toEqual({ Path: "C:\\tools", Info: "ok" });
    expect(selectToolsetVersion(["14.43.34808", "14.44.35207", "14.44.34128", "unrelated"]))
      .toBe("14.44.35207");
    expect(selectToolsetVersion(["14.44.40123", "14.44.35207"])).toBe("14.44.40123");
    expect(() => selectToolsetVersion(["14.43.34808"])).toThrow(/No MSVC v143 14\.44/);
  });

  it("locks the selected toolset/SDK and pins cl, link and rc paths through environment variables", () => {
    const { updates, selected } = buildFixture();
    expect(updates.VCToolsVersion).toBe("14.44.35207");
    expect(updates.WindowsSDKVersion).toBe("10.0.26100.0\\");
    expect(updates[CC_ENV]).toBe(CL);
    expect(updates[CC_TARGET_ENV]).toBe(CL);
    expect(updates[CARGO_LINKER_ENV]).toBe(LINK);
    expect(updates[RC_ENV]).toBe(RC);
    expect(updates[RC_TARGET_ENV]).toBe(RC);
    expect(updates.NIIMDESK_MSVC_CONFIGURED_VIA).toContain(`-vcvars_ver=${TOOLSET}`);
    expect(updates.NIIMDESK_MSVC_CONFIGURED_VIA).toContain(`-winsdk=${WINDOWS_SDK_VERSION}`);
    expect(updates.NIIMDESK_VS_INSTALLATION).toBe(VS_INSTALL);
    expect(updates.NIIMDESK_VS_INSTALLATION_VERSION).toBe("17.14.36301.6");
    expect(selected.paths.cl).toBe(CL);
    expect(selected.paths.link).toBe(LINK);
    expect(selected.paths.rc).toBe(RC);
    expect(selected.paths.toolsetIncludeDir).toBe(`${TOOLSET_DIR}\\include`);
    expect(selected.paths.sdkIncludeDir).toBe(`${SDK_ROOT}\\Include\\${WINDOWS_SDK_VERSION}`);

    const checks = evaluatePinnedEnvironment(syntheticVsEnvironment(), selected);
    expect(checks).toEqual({
      pathPinnedToolset: true,
      pathPinnedSdk: true,
      includePinnedToolset: true,
      includePinnedSdk: true,
      libPinnedToolset: true,
      libPinnedSdk: true,
    });
    expect(requirePinnedEnvironmentChecks(checks)).toBe(checks);
    const missingUcrt = {
      ...syntheticVsEnvironment(),
      INCLUDE: syntheticVsEnvironment().INCLUDE.replace(
        `;${SDK_ROOT}\\Include\\${WINDOWS_SDK_VERSION}\\ucrt`, "",
      ),
    };
    const failed = evaluatePinnedEnvironment(missingUcrt, selected);
    expect(failed.includePinnedSdk).toBe(false);
    expect(() => requirePinnedEnvironmentChecks(failed, "test environment")).toThrow(/checks failed: includePinnedSdk/);
  });

  it("rejects environment selections that drift outside the locked toolset or SDK", () => {
    const base = {
      vsInstallation: VS_INSTALL,
      vsInstallationVersion: "17.14.36301.6",
      toolsetVersion: TOOLSET,
      sdkVersion: WINDOWS_SDK_VERSION,
      configuredVia: `VsDevCmd.bat -no_logo -arch=amd64 -host_arch=amd64 -winsdk=${WINDOWS_SDK_VERSION} -vcvars_ver=${TOOLSET}`,
    };
    const wrongToolset = syntheticVsEnvironment();
    wrongToolset.VCToolsVersion = "14.43.34808";
    expect(() => buildPinnedEnvironment(wrongToolset, base)).toThrow(/selected MSVC 14\.43\.34808/);
    const wrongSdk = syntheticVsEnvironment();
    wrongSdk.WindowsSDKVersion = "10.0.22621.0\\";
    expect(() => buildPinnedEnvironment(wrongSdk, base)).toThrow(/selected Windows SDK 10\.0\.22621\.0/);
    expect(() => buildPinnedEnvironment(syntheticVsEnvironment(), { ...base, toolsetVersion: "14.43.34808" }))
      .toThrow(/pinned 14\.44 family/);
    expect(() => buildPinnedEnvironment(syntheticVsEnvironment(), { ...base, sdkVersion: "10.0.22621.0" }))
      .toThrow(/does not match pinned 10\.0\.26100\.0/);
    expect(() => buildPinnedEnvironment(syntheticVsEnvironment(), { ...base, vsInstallationVersion: "16.11.1" }))
      .toThrow(/not Visual Studio 2022/);
  });

  it("validates selected cl/link/rc versions, hashes and SDK evidence", () => {
    const evidence = msvcFixture();
    expect(validateMsvcEvidence(evidence)).toBe(evidence);
    expect(() => validateMsvcEvidence({ ...evidence, toolsetFamily: "14.43" })).toThrow(/toolsetFamily must be 14\.44/);
    expect(() => validateMsvcEvidence({ ...evidence, toolsetVersion: "14.43.34808" }))
      .toThrow(/toolsetVersion must belong to 14\.44/);
    expect(() => validateMsvcEvidence({ ...evidence, sdk: { ...evidence.sdk, version: "10.0.22621.0" } }))
      .toThrow(/SDK version must be 10\.0\.26100\.0/);
    expect(() => validateMsvcEvidence({ ...evidence, tools: { ...evidence.tools, cl: { ...evidence.tools.cl, sha256: "short" } } }))
      .toThrow(/cl\.sha256/);
    expect(() => validateMsvcEvidence({ ...evidence, tools: { ...evidence.tools, rc: { ...evidence.tools.rc, path: `${TOOLSET_DIR}\\rc.exe` } } }))
      .toThrow(/rc path is outside pinned Windows SDK/);
    expect(() => validateMsvcEvidence({
      ...evidence,
      environment: { ...evidence.environment, cargoLinker: "C:\\unexpected\\link.exe" },
    })).toThrow(/Cargo linker environment does not match selected link\.exe/);
    expect(() => validateMsvcEvidence({
      ...evidence,
      environment: { ...evidence.environment, includePinnedSdk: false },
    })).toThrow(/environment\.includePinnedSdk must be true/);
    expect(() => validateMsvcEvidence({
      ...evidence,
      configuredVia: "VsDevCmd.bat -no_logo -arch=amd64",
    })).toThrow(/configuredVia does not record pinned/);
  });

  it("compares exact selected tool versions and hashes across both build jobs", () => {
    const standard = msvcFixture();
    const native = msvcFixture();
    expect(compareMsvcEvidence(standard, native).identity.toolsetVersion).toBe(TOOLSET);
    expect(() => compareMsvcEvidence(standard, {
      ...native, tools: { ...native.tools, cl: { ...native.tools.cl, sha256: "d".repeat(64) } },
    })).toThrow(/different MSVC\/SDK tools/);
    expect(() => compareMsvcEvidence(standard, {
      ...native, tools: { ...native.tools, link: { ...native.tools.link, fileVersion: "14.44.99999.1" } },
    })).toThrow(/different MSVC\/SDK tools/);
    expect(() => compareMsvcEvidence(standard, {
      ...native, tools: { ...native.tools, rc: { ...native.tools.rc, productVersion: "10.0.26100.9" } },
    })).toThrow(/different MSVC\/SDK tools/);
    expect(() => compareMsvcEvidence(standard, {
      ...native, sdk: { ...native.sdk, version: "10.0.26100.0" },
    })).not.toThrow();
    expect(() => compareMsvcEvidence(standard, { ...native, sdk: { ...native.sdk, binDir: `${SDK_ROOT}\\bin\\10.0.26100.0\\x86` } }))
      .toThrow(/sdk\.binDir/);
    expect(() => compareMsvcEvidence(standard, { ...native, vsInstallationVersion: "17.14.99999.1" }))
      .toThrow(/different MSVC\/SDK tools/);
  });
});
