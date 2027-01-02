// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildZip, crc32, extractZip, readZip, sha256, writeZip,
} from "../scripts/lib/zip.mjs";
import {
  checkExecutionManifest, parseVersionResource,
} from "../scripts/lib/pe.mjs";
import {
  packageRecordFromMetadata, parseLicenseExpression, reachablePackages, renderRustNotices,
  standardLicenseTexts, unresolvedLicensePackages,
} from "../scripts/lib/notices.mjs";
import { RELEASE_CONFIG, REPO_ROOT, variantConfig } from "../scripts/lib/package-layout.mjs";
import { verifyArtifact } from "../scripts/verify-artifact.mjs";
import { verifyPackage } from "../scripts/verify-package.mjs";

const tempDirs: string[] = [];
function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const normalHelperClose = (pid: number) => ({
  method: "WM_CLOSE", pid, posted: true, exited: true, alreadyExited: false,
  timedOut: false, processAlive: false, exitCode: 0,
});
const normalClose = (pid: number) => ({
  pid, closed: true, graceful: true, posted: true, exited: true,
  alreadyExited: false, timedOut: false, forced: false, closeMethod: "WM_CLOSE",
  processAlive: false, exitCode: 0, closeAction: normalHelperClose(pid), durationMs: 20,
});
const msvcToolProfile = "C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Tools\\MSVC\\14.44.35207";
const sdkRoot = "C:\\Program Files (x86)\\Windows Kits\\10";
function msvcEvidence() {
  const cl = `${msvcToolProfile}\\bin\\Hostx64\\x64\\cl.exe`;
  const link = `${msvcToolProfile}\\bin\\Hostx64\\x64\\link.exe`;
  const rc = `${sdkRoot}\\bin\\10.0.26100.0\\x64\\rc.exe`;
  return {
    targetTriple: "x86_64-pc-windows-msvc",
    vsInstallation: "C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise",
    vsInstallationVersion: "17.14.36301.6",
    configuredVia: "VsDevCmd.bat -no_logo -arch=amd64 -host_arch=amd64 -winsdk=10.0.26100.0 -vcvars_ver=14.44.35207",
    toolsetFamily: "14.44",
    toolsetVersion: "14.44.35207",
    tools: {
      cl: { path: cl, sha256: "a".repeat(64), fileVersion: "19.44.35207.1", productVersion: "19.44.35207.1" },
      link: { path: link, sha256: "b".repeat(64), fileVersion: "14.44.35207.1", productVersion: "14.44.35207.1" },
      rc: { path: rc, sha256: "c".repeat(64), fileVersion: "10.0.26100.1", productVersion: "10.0.26100.1" },
    },
    sdk: {
      version: "10.0.26100.0",
      root: sdkRoot,
      includeDir: `${sdkRoot}\\Include\\10.0.26100.0`,
      libDir: `${sdkRoot}\\Lib\\10.0.26100.0`,
      binDir: `${sdkRoot}\\bin\\10.0.26100.0\\x64`,
    },
    environment: {
      cc: cl, cargoLinker: link, rc,
      vctoolsVersion: "14.44.35207",
      windowsSdkVersion: "10.0.26100.0",
      pathPinnedToolset: true, pathPinnedSdk: true,
      includePinnedToolset: true, includePinnedSdk: true,
      libPinnedToolset: true, libPinnedSdk: true,
    },
  };
}
function environmentEvidence(variant: "standard" | "native") {
  return {
    schemaVersion: 1, variant, version: "0.1.0", commit: "a".repeat(40), runId: 4242, runAttempt: 1,
    toolchain: {
      node: "v22.22.0", npm: "10.9.4",
      rustc: "rustc 1.90.0 (1159e78c4 2025-09-14)", cargo: "cargo 1.90.0 (f5c42b58e 2025-09-14)",
      msvc: msvcEvidence(),
    },
  };
}

const pad4 = buffer => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);
function versionNode(key, value, type, children = []) {
  const keyBytes = Buffer.from(`${key}\0`, "utf16le");
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(type === 1 ? value.length / 2 : value.length, 2);
  header.writeUInt16LE(type, 4);
  const body = Buffer.concat([pad4(Buffer.concat([header, keyBytes])), value]);
  const childBytes = pad4(Buffer.concat(children));
  const full = pad4(Buffer.concat([body, childBytes]));
  full.writeUInt16LE(full.length, 0);
  return full;
}
function versionString(name, text) {
  return versionNode(name, Buffer.from(`${text}\0`, "utf16le"), 1);
}
function makeVersionResource() {
  const fixed = Buffer.alloc(52);
  fixed.writeUInt32LE(0xfeef04bd, 0);
  fixed.writeUInt32LE(0x00010000, 4);
  fixed.writeUInt32LE((0 << 16) | 1, 8);
  fixed.writeUInt32LE((0 << 16) | 0, 12);
  fixed.writeUInt32LE((0 << 16) | 1, 16);
  fixed.writeUInt32LE((0 << 16) | 0, 20);
  const strings = versionNode("040904b0", Buffer.alloc(0), 1, [
    versionString("CompanyName", "Keslinn"),
    versionString("FileDescription", "NiimDesk Native"),
    versionString("FileVersion", "0.1.0"),
    versionString("ProductName", "NiimDesk Native"),
    versionString("ProductVersion", "0.1.0"),
    versionString("LegalCopyright", "Copyright (c) 2026 Rafal Stolarek and Keslinn"),
  ]);
  const stringFileInfo = versionNode("StringFileInfo", Buffer.alloc(0), 1, [strings]);
  return versionNode("VS_VERSION_INFO", fixed, 0, [stringFileInfo]);
}

function runPackage(variant: "standard" | "native", exeDir: string, outDir: string) {
  const exe = join(exeDir, variantConfig(variant).binaryName);
  writeFileSync(exe, Buffer.from(`fake-${variant}-exe-${createHash("sha256").update(variant).digest("hex")}`, "utf8"));
  const notices = join(exeDir, `rust-${variant}.txt`);
  writeFileSync(notices, `NiimDesk v${RELEASE_CONFIG.version} Windows x64 (${variant})\nCargo.lock SHA-256: abc\nCrate notices\n`);
  const script = resolve(REPO_ROOT, "windows", "scripts", "package-release.mjs");
  const result = spawnSync(process.execPath, [
    script,
    "--variant", variant,
    "--exe", exe,
    "--rust-notices", notices,
    "--out", outDir,
  ], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

describe("ZIP packaging helpers", () => {
  it("round-trips deterministic ZIPs and rejects unsafe names", () => {
    const entries = [
      { name: "NiimDesk.exe", data: Buffer.from([0, 1, 2, 255, 254]) },
      { name: "Notices/LabelDesk-MIT.txt", data: "MIT License\n" },
      { name: "README.txt", data: "文本\n" + "x".repeat(1000) },
    ];
    const first = buildZip(entries);
    const second = buildZip([...entries].reverse());
    expect(first.equals(second)).toBe(true);
    expect(sha256(first)).toBe(sha256(second));
    const parsed = readZip(first);
    expect(parsed.map(entry => entry.name)).toEqual([
      "NiimDesk.exe", "Notices/LabelDesk-MIT.txt", "README.txt",
    ]);
    expect(parsed.every(entry => crc32(entry.data) === entry.crc)).toBe(true);
    const dir = tempDir("niimdesk-zip-");
    const zipPath = join(dir, "test.zip");
    writeZip(entries, zipPath);
    const extracted = extractZip(zipPath, join(dir, "out"));
    expect(extracted.map(entry => entry.name)).toEqual(parsed.map(entry => entry.name));
    expect(readFileSync(join(dir, "out", "README.txt"), "utf8")).toBe("文本\n" + "x".repeat(1000));
    expect(() => buildZip([{ name: "../escape.txt", data: "x" }])).toThrow(/Invalid ZIP entry/);
    expect(() => buildZip([{ name: "a.txt", data: "1" }, { name: "a.txt", data: "2" }])).toThrow(/Duplicate/);
    const corrupted = Buffer.from(first);
    corrupted[43] ^= 0xff;
    expect(() => readZip(corrupted)).toThrow();
  });
});

describe("PE version and manifest parsers", () => {
  it("parses VS_VERSIONINFO fixed versions and string tables", () => {
    const parsed = parseVersionResource(makeVersionResource());
    expect(parsed.fixedFileVersion).toEqual([0, 1, 0, 0]);
    expect(parsed.fixedProductVersion).toEqual([0, 1, 0, 0]);
    expect(parsed.strings.ProductName).toBe("NiimDesk Native");
    expect(parsed.strings.FileVersion).toBe("0.1.0");
    expect(parsed.strings.LegalCopyright).toContain("Rafal Stolarek");
    expect(parsed.strings["040904b0"]).toBeUndefined();
  });

  it("requires asInvoker ordinary-user manifest and rejects elevation", () => {
    expect(checkExecutionManifest("<requestedExecutionLevel level=\"asInvoker\" uiAccess=\"false\"/>"))
      .toMatchObject({ ok: true, level: "asInvoker", hasAdmin: false });
    expect(checkExecutionManifest("<requestedExecutionLevel level=\"requireAdministrator\"/>").ok).toBe(false);
    expect(checkExecutionManifest("<requestedExecutionLevel level=\"highestAvailable\"/>").ok).toBe(false);
    expect(checkExecutionManifest("<requestedExecutionLevel level=\"asInvoker\" uiAccess=\"true\"/>").ok).toBe(false);
    expect(checkExecutionManifest("").ok).toBe(false);
  });
});

describe("Rust notices generation", () => {
  it("collects only reachable third-party packages and includes bundled license texts", () => {
    const root = tempDir("niimdesk-notices-");
    const makePkg = (name: string, version: string, license: string, licenseText?: string) => {
      const dir = join(root, "crates", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "Cargo.toml"), "[package]\n");
      if (licenseText !== undefined) writeFileSync(join(dir, "LICENSE"), licenseText);
      return {
        id: `${name}-id`, name, version, license, license_file: "",
        repository: `https://example.invalid/${name}`, homepage: "", authors: ["Author"],
        manifest_path: join(dir, "Cargo.toml"), source: "registry+https://github.com/rust-lang/crates.io-index",
      };
    };
    const rootPkg = {
      id: "root", name: "niimdesk", version: "0.1.0", license: "MIT", license_file: "",
      repository: "", homepage: "", authors: [], manifest_path: join(root, "Cargo.toml"), source: null,
    };
    const depA = makePkg("alpha", "1.0.0", "MIT OR Apache-2.0", "Alpha license text\n");
    const depB = makePkg("beta", "2.0.0", "BSD-3-Clause");
    const unrelated = makePkg("orphan", "9.0.0", "MIT", "Orphan\n");
    const metadata = {
      packages: [rootPkg, depA, depB, unrelated],
      resolve: {
        nodes: [
          { id: "root", dependencies: ["alpha-id"] },
          { id: "alpha-id", dependencies: ["beta-id"] },
          { id: "beta-id", dependencies: [] },
          { id: "orphan-id", dependencies: [] },
        ],
      },
    };
    const packages = reachablePackages(metadata, rootPkg.manifest_path);
    expect(packages.map(pkg => pkg.name)).toEqual(["alpha", "beta"]);
    expect(packageRecordFromMetadata(depA).licenseTexts[0]).toMatchObject({ name: "LICENSE", text: "Alpha license text\n" });
    const text = renderRustNotices({
      variant: "native", version: "0.1.0", packages, lockSha256: "deadbeef",
    });
    expect(text).toContain("NiimDesk v0.1.0 Windows x64 (native)");
    expect(text).toContain("Components (2):");
    expect(text.indexOf("alpha 1.0.0")).toBeLessThan(text.indexOf("beta 2.0.0"));
    expect(text).toContain("Alpha license text");
    expect(text).toContain("No license file was bundled");
    expect(text).toContain("BSD 3-Clause License");
    expect(text).toContain("Redistribution and use in source and binary forms");
    expect(text).toContain("standard license texts for the declared SPDX expression are included below");
    expect(text).toContain("deadbeef");
    expect(text).not.toContain("orphan");
    expect(unresolvedLicensePackages(packages)).toEqual([]);
  });

  it("maps SPDX expressions to standard license texts and reports unresolved crates", () => {
    const pkg = {
      name: "apache-crate", version: "1.0.0", license: "Apache-2.0 OR MIT", authors: ["Example Author"],
    };
    expect(parseLicenseExpression(pkg.license).map(component => component.id)).toEqual(["Apache-2.0", "MIT"]);
    const texts = standardLicenseTexts(pkg);
    expect(texts.map(entry => entry.name)).toEqual(["LICENSE-Apache-2.0", "LICENSE-MIT"]);
    expect(texts[0].text).toContain("Apache License");
    expect(texts[0].text).toContain("Version 2.0, January 2004");
    expect(texts[1].text).toContain("Copyright (c) Example Author");
    const mpl = { name: "mpl-crate", version: "1.0.0", license: "MPL-2.0", authors: [] };
    expect(standardLicenseTexts(mpl)[0].text).toContain("Mozilla Public License Version 2.0");
    const unicode = { name: "unicode-crate", version: "1.0.0", license: "(MIT OR Apache-2.0) AND Unicode-3.0", authors: [] };
    expect(standardLicenseTexts(unicode).map(entry => entry.name)).toEqual([
      "LICENSE-MIT", "LICENSE-Apache-2.0", "LICENSE-Unicode-3.0",
    ]);
    expect(unresolvedLicensePackages([{ ...pkg, license: "LicenseRef-Unknown" }])).toHaveLength(1);
    expect(unresolvedLicensePackages([{ ...pkg, license: "MIT OR Apache-2.0" }])).toEqual([]);
  });
});

describe("Package and immutable artifact verification", () => {
  it("packages both variants with bilingual readmes, licenses and exact entries", () => {
    const work = tempDir("niimdesk-package-");
    const standard = runPackage("standard", work, join(work, "out"));
    const native = runPackage("native", work, join(work, "out"));
    expect(standard.zipName).toBe("NiimDesk-v0.1.0-Windows-x64.zip");
    expect(native.zipName).toBe("NiimDesk-v0.1.0-Windows-x64-Native.zip");
    expect(standard.exeSha256).not.toBe(native.exeSha256);
    const entries = readZip(readFileSync(join(work, "out", standard.zipName)));
    expect(entries.map(entry => entry.name)).toEqual([
      "NiimDesk.exe", "Notices/LabelDesk-MIT.txt", "Notices/NiimBlue-MIT.txt",
      "Notices/Rust-components.txt", "Notices/Web-Notices.md", "README.txt",
    ]);
    const readme = entries.find(entry => entry.name === "README.txt")!.data.toString("utf8");
    expect(readme).toContain("NiimDesk v0.1.0");
    expect(readme).toContain("WebView2");
    expect(readme).toContain("标签库不会自动互通");
    const nativeEntries = readZip(readFileSync(join(work, "out", native.zipName)));
    expect(nativeEntries.some(entry => entry.name === "NiimDesk-Native.exe")).toBe(true);
    expect(() => verifyPackage({
      variant: "standard",
      zipPath: join(work, "out", standard.zipName),
      extractDir: join(work, "unpacked"),
    })).toThrow(/PE|MZ/);
  });

  it("verifies manifest, checksums, evidence and detects tampering", () => {
    const work = tempDir("niimdesk-artifact-");
    const out = join(work, "packages");
    const standard = runPackage("standard", work, out);
    const native = runPackage("native", work, out);
    const artifact = join(work, "artifact");
    mkdirSync(join(artifact, "evidence"), { recursive: true });
    copyFileSync(join(out, standard.zipName), join(artifact, standard.zipName));
    copyFileSync(join(out, native.zipName), join(artifact, native.zipName));
    const sums = [
      [standard.zipSha256, standard.zipName],
      [native.zipSha256, native.zipName],
    ].sort((a, b) => a[1].localeCompare(b[1], "en"));
    writeFileSync(join(artifact, "SHA256SUMS.txt"), `${sums.map(([hash, name]) => `${hash}  ${name}`).join("\n")}\n`);
    const packageEvidence = (variant: "standard" | "native", result: typeof standard) => ({
      schemaVersion: 1, variant, version: "0.1.0", zipName: result.zipName, exeName: result.exeName,
      exeSha256: result.exeSha256, zipSha256: result.zipSha256, checks: Array.from({ length: 12 }, (_, i) => `check-${i}`),
    });
    writeFileSync(join(artifact, "evidence", "standard-package.json"), JSON.stringify(packageEvidence("standard", standard)));
    writeFileSync(join(artifact, "evidence", "native-package.json"), JSON.stringify(packageEvidence("native", native)));
    const execution = {
      launcher: "safer-normal-user-restricted-token", usedFallback: false,
      verifiedNonAdmin: true, interactiveSession: true, runnerSessionId: 2, sessionId: 2,
      userInteractive: true, runnerIsAdmin: true,
      token: {
        isAdmin: false, adminGroupPresent: true, adminGroupEnabled: false, isElevated: false,
        integrityLevel: "Medium", elevationType: "Limited", userSid: "S-1-5-21-1",
      },
    };
    const afterState = (variant: "standard" | "native") => ({
      chip: { text: "USB 连接", disabled: false, title: "" },
      connectionState: variant === "standard" ? "打印机未连接" : "打印机未连接",
      connectionDialogPresent: false,
      expectedLabels: { chip: "USB 连接", connectionState: "打印机未连接" },
    });
    const runtimeEvidence = (variant: "standard" | "native", result: typeof standard) => {
      const config = variantConfig(variant);
      const metaCsp = variant === "native"
        ? "default-src 'self'; script-src 'self'; connect-src 'self' https://ipc.localhost; object-src 'none'"
        : "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'";
      const basePid = variant === "standard" ? 1001 : 2001;
      return {
        schemaVersion: 1, variant, version: "0.1.0", passed: true,
        exe: { name: result.exeName, sha256: result.exeSha256 },
        execution,
        launches: [
          { pid: basePid, targetUrl: "https://tauri.localhost/" },
          { pid: basePid + 1, targetUrl: "https://tauri.localhost/" },
        ],
        firstClose: normalClose(basePid),
        secondClose: normalClose(basePid + 1),
        startup: {
          protocol: "https:", origin: "https://tauri.localhost", hostname: "tauri.localhost",
          secureContext: true, metaCsp, tauriInvoke: variant === "native", pageLanguage: "zh-CN",
          cspViolations: [],
          resources: {
            origins: variant === "native"
              ? ["https://ipc.localhost", "https://tauri.localhost"]
              : ["https://tauri.localhost"],
            localIpc: variant === "native" ? ["https://ipc.localhost/serial_ports"] : [],
            external: [],
          },
          product: {
            productName: config.productName, displayName: config.displayName, version: "0.1.0",
            windowTitle: config.windowTitle, expectedWindowTitle: config.windowTitle, windowTitleMatched: true,
          },
          ipc: variant === "native"
            ? { invoked: true, command: "serial_ports", ok: true, portCount: 0, portNames: [], portNamesMatched: true, errorCount: 0 }
            : { invoked: false, ok: false, reason: "standard shell exposes no Tauri IPC commands" },
        },
        persistence: { storedValueMatchedAfterRelaunch: true },
        ...(variant === "standard"
          ? {
              webSerialChooser: {
                found: true, relatedProcess: true, matchesSerial: true, canceled: true,
                windowClosed: true, cancelButtonName: "取消", afterState: afterState("standard"),
              },
            }
          : {
              nativePicker: {
                labelsMatched: true, footerButtons: ["取消", "连接"],
                labels: { title: "连接打印机", ariaLabel: "连接打印机", close: "关闭", cancel: "取消", connect: "连接", diagnostic: "串口诊断" },
                afterState: afterState("native"),
              },
            }),
      };
    };
    writeFileSync(join(artifact, "evidence", "standard-runtime.json"), JSON.stringify(runtimeEvidence("standard", standard)));
    writeFileSync(join(artifact, "evidence", "native-runtime.json"), JSON.stringify(runtimeEvidence("native", native)));
    writeFileSync(join(artifact, "evidence", "standard-environment.json"), JSON.stringify(environmentEvidence("standard")));
    writeFileSync(join(artifact, "evidence", "native-environment.json"), JSON.stringify(environmentEvidence("native")));
    const coexistPids = [3001, 3002, 3003, 3004];
    writeFileSync(join(artifact, "evidence", "coexistence-runtime.json"), JSON.stringify({
      schemaVersion: 1, passed: true,
      executables: {
        standard: { sha256: standard.exeSha256 },
        native: { sha256: native.exeSha256 },
      },
      execution: {
        launcher: "safer-normal-user-restricted-token", verifiedNonAdmin: true, interactiveSession: true,
        token: { isAdmin: false, isElevated: false, integrityLevel: "Medium" },
      },
      closes: [
        { step: "standard-set", ...normalClose(coexistPids[0]) },
        { step: "native-isolated-set", ...normalClose(coexistPids[1]) },
        { step: "standard-persisted", ...normalClose(coexistPids[2]) },
        { step: "native-persisted", ...normalClose(coexistPids[3]) },
      ],
      launches: coexistPids.map(pid => ({ pid, info: { protocol: "https:" } })),
    }));
    const files: Record<string, { size: number; sha256: string }> = {};
    for (const name of [
      standard.zipName, native.zipName, "SHA256SUMS.txt",
      "evidence/standard-package.json", "evidence/native-package.json",
      "evidence/standard-runtime.json", "evidence/native-runtime.json",
      "evidence/coexistence-runtime.json",
      "evidence/standard-environment.json", "evidence/native-environment.json",
    ]) {
      const data = readFileSync(join(artifact, name));
      files[name] = { size: data.length, sha256: sha256(data) };
    }
    const runtime = (file: string) => ({ passed: true, file, sha256: files[file].sha256 });
    const manifest = {
      schemaVersion: 1, version: "0.1.0", tag: "v0.1.0", title: RELEASE_CONFIG.title, prerelease: true,
      commit: "a".repeat(40), repository: "keslinn/NiimDesk",
      workflow: ".github/workflows/windows-build.yml", runId: 4242, runAttempt: 1,
      toolchain: environmentEvidence("standard").toolchain,
      packages: {
        standard: {
          zipName: standard.zipName, zipSha256: standard.zipSha256, zipSize: standard.zipSize,
          exeName: standard.exeName, exeSha256: standard.exeSha256, exeSize: standard.exeSize,
        },
        native: {
          zipName: native.zipName, zipSha256: native.zipSha256, zipSize: native.zipSize,
          exeName: native.exeName, exeSha256: native.exeSha256, exeSize: native.exeSize,
        },
      },
      runtime: {
        standard: runtime("evidence/standard-runtime.json"),
        native: runtime("evidence/native-runtime.json"),
        coexistence: runtime("evidence/coexistence-runtime.json"),
      },
      files,
    };
    writeFileSync(join(artifact, "release-manifest.json"), JSON.stringify(manifest, null, 2));
    const verified = verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    });
    expect(verified.manifest.runId).toBe(4242);
    expect(verified.notesRel).toBe("windows/release-notes/v0.1.0.md");
    expect(() => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "b".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    })).toThrow(/Commit mismatch/);
    expect(() => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "9999", repository: "keslinn/NiimDesk",
    })).toThrow(/run id/);
    const checksumPath = join(artifact, "SHA256SUMS.txt");
    const originalSums = readFileSync(checksumPath, "utf8");
    writeFileSync(checksumPath, originalSums.replace(/^[0-9a-f]/, char => char === "0" ? "1" : "0"));
    expect(() => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    })).toThrow();
    writeFileSync(checksumPath, originalSums);
    const zipPath = join(artifact, standard.zipName);
    const originalZip = readFileSync(zipPath);
    const tampered = Buffer.from(originalZip);
    tampered[tampered.length - 30] ^= 0xff;
    writeFileSync(zipPath, tampered);
    expect(() => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    })).toThrow(/SHA-256 mismatch/);
    writeFileSync(zipPath, originalZip);
    const runtimePath = join(artifact, "evidence", "native-runtime.json");
    const originalRuntime = readFileSync(runtimePath);
    rmSync(runtimePath);
    expect(() => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    })).toThrow(/file list mismatch/);
    writeFileSync(runtimePath, originalRuntime);
    const badManifest = JSON.parse(readFileSync(join(artifact, "release-manifest.json"), "utf8"));
    badManifest.runtime.native.passed = false;
    writeFileSync(join(artifact, "release-manifest.json"), JSON.stringify(badManifest, null, 2));
    expect(() => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    })).toThrow(/not marked passed/);
    badManifest.runtime.native.passed = true;
    writeFileSync(join(artifact, "release-manifest.json"), JSON.stringify(badManifest, null, 2));

    const verifyFinal = () => verifyArtifact({
      dir: artifact, version: "0.1.0", commit: "a".repeat(40), runId: "4242", repository: "keslinn/NiimDesk",
    });
    const runtimeEvidencePath = (variant: "standard" | "native") => join(artifact, "evidence", `${variant}-runtime.json`);
    const manifestPath = join(artifact, "release-manifest.json");
    const originalManifest = readFileSync(manifestPath, "utf8");
    const refreshEvidenceHash = (relative: string, key: string) => {
      const data = readFileSync(join(artifact, relative));
      const hash = sha256(data);
      badManifest.files[relative] = { size: data.length, sha256: hash };
      badManifest.runtime[key].sha256 = hash;
      writeFileSync(manifestPath, JSON.stringify(badManifest, null, 2));
    };
    const mutateRuntime = (variant: "standard" | "native", mutate: (data: any) => void, pattern: RegExp) => {
      const original = readFileSync(runtimeEvidencePath(variant), "utf8");
      const data = JSON.parse(original);
      mutate(data);
      writeFileSync(runtimeEvidencePath(variant), JSON.stringify(data));
      refreshEvidenceHash(`evidence/${variant}-runtime.json`, variant);
      try {
        expect(verifyFinal).toThrow(pattern);
      } finally {
        writeFileSync(runtimeEvidencePath(variant), original);
        writeFileSync(manifestPath, originalManifest);
        Object.assign(badManifest, JSON.parse(originalManifest));
      }
    };
    mutateRuntime("native", data => { data.execution.token.isElevated = true; }, /ordinary-user token/);
    mutateRuntime("native", data => { data.execution.token.isAdmin = true; }, /ordinary-user token/);
    mutateRuntime("native", data => { data.execution.sessionId = 9; }, /interactive runner session/);
    mutateRuntime("native", data => { data.startup.metaCsp = ""; }, /meta CSP/);
    mutateRuntime("native", data => {
      data.startup.metaCsp = data.startup.metaCsp.replace("https://ipc.localhost", "ipc: http://ipc.localhost");
    }, /meta CSP/);
    mutateRuntime("native", data => {
      data.startup.metaCsp = data.startup.metaCsp.replace(
        "connect-src 'self' https://ipc.localhost",
        "connect-src 'self' https://ipc.localhost https://example.com",
      );
    }, /meta CSP/);
    mutateRuntime("standard", data => {
      data.startup.metaCsp = data.startup.metaCsp.replace(
        "connect-src 'self'",
        "connect-src 'self' https://ipc.localhost",
      );
    }, /meta CSP/);
    mutateRuntime("native", data => {
      data.startup.resources.localIpc = ["http://ipc.localhost/serial_ports"];
    }, /local IPC resources/);
    mutateRuntime("native", data => {
      data.startup.resources.external = ["https://example.com/resource.js"];
    }, /external page resources/);
    mutateRuntime("native", data => { data.startup.protocol = "http:"; }, /Tauri HTTPS/);
    mutateRuntime("native", data => { data.startup.product.windowTitle = "NiimDesk 9.9.9"; }, /product\/version/);
    mutateRuntime("native", data => { data.startup.ipc.ok = false; }, /serial_ports IPC/);
    mutateRuntime("native", data => { data.nativePicker.labels.cancel = ""; }, /picker buttons/);
    mutateRuntime("standard", data => { data.webSerialChooser.relatedProcess = false; }, /process-scoped Web Serial chooser/);
    mutateRuntime("standard", data => { data.webSerialChooser.afterState.connectionState = "WRONG"; }, /disconnected labels/);
    mutateRuntime("native", data => { data.firstClose.timedOut = true; }, /normal WM_CLOSE/);
    mutateRuntime("native", data => { data.secondClose.forced = true; }, /normal WM_CLOSE/);
    mutateRuntime("standard", data => { data.firstClose.posted = false; }, /normal WM_CLOSE/);
    mutateRuntime("standard", data => { data.secondClose.alreadyExited = true; }, /normal WM_CLOSE/);
    mutateRuntime("native", data => { data.secondClose.exited = false; }, /normal WM_CLOSE/);
    mutateRuntime("native", data => { data.firstClose.exitCode = 17; }, /normal WM_CLOSE/);
    mutateRuntime("native", data => { data.firstClose.closeAction.exitCode = 17; }, /normal WM_CLOSE/);
    mutateRuntime("standard", data => { delete data.secondClose.closeAction; }, /normal WM_CLOSE/);
    mutateRuntime("standard", data => { data.secondClose.closeAction.timedOut = true; }, /normal WM_CLOSE/);
    mutateRuntime("native", data => { data.firstClose.closeAction.pid = 9999; }, /normal WM_CLOSE/);
    mutateRuntime("standard", data => {
      data.secondClose.pid = 9999;
      data.secondClose.closeAction.pid = 9999;
    }, /does not match launch 2/);

    const mutateEnvironment = (variant: "standard" | "native", mutate: (data: any) => void, pattern: RegExp) => {
      const relative = `evidence/${variant}-environment.json`;
      const original = readFileSync(join(artifact, relative), "utf8");
      const data = JSON.parse(original);
      mutate(data);
      writeFileSync(join(artifact, relative), JSON.stringify(data));
      const changed = readFileSync(join(artifact, relative));
      badManifest.files[relative] = { size: changed.length, sha256: sha256(changed) };
      writeFileSync(manifestPath, JSON.stringify(badManifest, null, 2));
      try {
        expect(verifyFinal).toThrow(pattern);
      } finally {
        writeFileSync(join(artifact, relative), original);
        writeFileSync(manifestPath, originalManifest);
        Object.assign(badManifest, JSON.parse(originalManifest));
      }
    };
    const mutateManifest = (mutate: (data: any) => void, pattern: RegExp) => {
      const data = JSON.parse(originalManifest);
      mutate(data);
      writeFileSync(manifestPath, JSON.stringify(data, null, 2));
      try {
        expect(verifyFinal).toThrow(pattern);
      } finally {
        writeFileSync(manifestPath, originalManifest);
      }
    };
    mutateEnvironment("native", data => { data.toolchain.msvc.tools.cl.sha256 = "d".repeat(64); }, /different MSVC\/SDK tools/);
    mutateEnvironment("native", data => { data.toolchain.msvc.tools.link.fileVersion = "14.44.99999.1"; }, /different MSVC\/SDK tools/);
    mutateEnvironment("standard", data => { data.toolchain.msvc.sdk.version = "10.0.22621.0"; }, /SDK version must be/);
    mutateEnvironment("standard", data => { data.toolchain.msvc.toolsetVersion = "14.43.34808"; }, /toolsetVersion must belong|outside selected MSVC/);
    mutateEnvironment("native", data => { data.commit = "c".repeat(40); }, /environment evidence commit mismatch/);
    mutateManifest(data => { delete data.toolchain.msvc; }, /MSVC\/SDK toolchain/);
    mutateManifest(data => { data.toolchain.msvc.tools.rc.sha256 = "e".repeat(64); }, /does not match the built environment/);

    const coexistPath = join(artifact, "evidence", "coexistence-runtime.json");
    const originalCoexist = readFileSync(coexistPath, "utf8");
    const badCoexist = JSON.parse(originalCoexist);
    badCoexist.execution.token.isElevated = true;
    writeFileSync(coexistPath, JSON.stringify(badCoexist));
    refreshEvidenceHash("evidence/coexistence-runtime.json", "coexistence");
    expect(verifyFinal).toThrow(/ordinary-user non-admin execution/);
    writeFileSync(coexistPath, originalCoexist);
    writeFileSync(manifestPath, originalManifest);
    Object.assign(badManifest, JSON.parse(originalManifest));
    const mutateCoexistence = (mutate: (data: any) => void, pattern: RegExp) => {
      const original = readFileSync(coexistPath, "utf8");
      const data = JSON.parse(original);
      mutate(data);
      writeFileSync(coexistPath, JSON.stringify(data));
      refreshEvidenceHash("evidence/coexistence-runtime.json", "coexistence");
      try {
        expect(verifyFinal).toThrow(pattern);
      } finally {
        writeFileSync(coexistPath, original);
        writeFileSync(manifestPath, originalManifest);
        Object.assign(badManifest, JSON.parse(originalManifest));
      }
    };
    mutateCoexistence(data => { data.closes[2].forced = true; }, /normal WM_CLOSE/);
    mutateCoexistence(data => { data.closes[0].timedOut = true; }, /normal WM_CLOSE/);
    mutateCoexistence(data => { data.closes[3].alreadyExited = true; }, /normal WM_CLOSE/);
    mutateCoexistence(data => { data.closes[0].exitCode = 17; }, /normal WM_CLOSE/);
    mutateCoexistence(data => { data.closes[1].closeAction.exitCode = 17; }, /normal WM_CLOSE/);
    mutateCoexistence(data => { delete data.closes[3].closeAction; }, /normal WM_CLOSE/);
    mutateCoexistence(data => { data.closes.pop(); }, /all 4 normal WM_CLOSE exits/);
    mutateCoexistence(data => { data.launches[1].pid = 999; }, /does not match launch 2/);
  });
});
