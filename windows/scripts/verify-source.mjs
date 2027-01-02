#!/usr/bin/env node
// Offline static verification of the Windows packaging source, configs,
// workflow controls, licenses and separation from the Web application.
// Usage: node windows/scripts/verify-source.mjs

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RELEASE_CONFIG, STORED_OLD_IDENTIFIERS, variantConfig,
} from "./lib/package-layout.mjs";
import { verifyWorkflowFiles } from "./lib/workflow-checks.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WINDOWS_DIR = resolve(HERE, "..");
const REPO_ROOT = resolve(WINDOWS_DIR, "..");

const checks = [];
function check(name, condition, detail) {
  if (!condition) throw new Error(`Source check failed: ${name}${detail ? ` — ${detail}` : ""}`);
  checks.push(name);
}
const read = path => readFileSync(path, "utf8");
const readJson = path => JSON.parse(read(path));
const anywhere = (value, predicate) => JSON.stringify(value).split("").length > 0 && predicate(JSON.stringify(value));

function extractCsp(html) {
  const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  return match?.[1];
}

function sectionToml(text, section) {
  const lines = text.split(/\r?\n/);
  const output = [];
  let active = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[.+\]$/.test(trimmed)) {
      active = trimmed === `[${section}]`;
      continue;
    }
    if (active) output.push(line);
  }
  return output.join("\n");
}

function dependencyKeys(section) {
  return [...section.matchAll(/^([A-Za-z0-9_-]+)\s*=/gm)].map(match => match[1]).sort();
}

export function runSourceChecks(repoRoot = REPO_ROOT) {
  const windowsDir = resolve(repoRoot, "windows");
  const packageJson = readJson(resolve(repoRoot, "package.json"));
  const packageLock = readJson(resolve(repoRoot, "package-lock.json"));

  // Release identity and version.
  check("release version is 0.1.0", RELEASE_CONFIG.version === "0.1.0");
  check("release tag is v0.1.0", RELEASE_CONFIG.tag === "v0.1.0");
  check("release is prerelease", RELEASE_CONFIG.prerelease === true);
  check("release platform is windows-x64", RELEASE_CONFIG.platform === "windows-x64");
  check("release title matches", RELEASE_CONFIG.title === "NiimDesk v0.1.0 — Windows x64");
  check("package.json version matches release", packageJson.version === RELEASE_CONFIG.version);
  check("package.json name/license unchanged", packageJson.name === "niimdesk" && packageJson.license === "MIT");
  check("package-lock root version matches", packageLock.version === RELEASE_CONFIG.version &&
    packageLock.packages?.[""]?.version === RELEASE_CONFIG.version);
  check("Web dependency set stays unchanged",
    !Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies }).some(name => /tauri/i.test(name)));
  check("Web scripts stay unchanged", JSON.stringify(Object.keys(packageJson.scripts)) ===
    JSON.stringify(["dev", "build", "build:paper", "preview", "check", "test"]));

  const standard = variantConfig("standard");
  const native = variantConfig("native");
  check("Standard names match task", standard.displayName === "NiimDesk" &&
    standard.productName === "NiimDesk" && standard.windowTitle === "NiimDesk 0.1.0" &&
    standard.binaryName === "NiimDesk.exe" && standard.zipName === "NiimDesk-v0.1.0-Windows-x64.zip");
  check("Native names match task", native.displayName === "NiimDesk Native" &&
    native.productName === "NiimDesk Native" && native.windowTitle === "NiimDesk Native 0.1.0" &&
    native.binaryName === "NiimDesk-Native.exe" && native.zipName === "NiimDesk-v0.1.0-Windows-x64-Native.zip");
  check("identifiers are stable and distinct", standard.identifier === "com.keslinn.niimdesk" &&
    native.identifier === "com.keslinn.niimdesk.native" && standard.identifier !== native.identifier);
  check("identifiers avoid old test packages", !STORED_OLD_IDENTIFIERS.some(old =>
    standard.identifier.includes(old) || native.identifier.includes(old)));

  // Tauri configs.
  const indexHtml = read(resolve(repoRoot, "index.html"));
  const baseCsp = extractCsp(indexHtml);
  check("Web index.html CSP is present", Boolean(baseCsp));
  check("Web index.html CSP has no IPC or origin allowance",
    !/ipc:|ipc\.localhost|https?:\/\//i.test(baseCsp));
  const configs = {};
  for (const variant of ["standard", "native"]) {
    const expected = variantConfig(variant);
    const configPath = resolve(windowsDir, variant, "src-tauri", "tauri.conf.json");
    const config = readJson(configPath);
    configs[variant] = config;
    check(`${variant} config identity`, config.productName === expected.productName &&
      config.version === RELEASE_CONFIG.version && config.identifier === expected.identifier &&
      config.mainBinaryName === expected.binaryName.replace(/\.exe$/, ""));
    check(`${variant} config embeds isolated frontendDist`, config.build?.frontendDist === `../../frontend/${variant}/dist`);
    check(`${variant} config has no dev server or remote URL`, config.build?.devUrl === undefined &&
      config.build?.beforeDevCommand === undefined && config.build?.beforeBuildCommand === undefined &&
      config.build?.proxyUrl === undefined && !config.build?.beforeBundleCommand);
    if (variant === "standard") {
      check("Standard config contains no URLs", !/https?:\/\//.test(JSON.stringify(config)));
    } else {
      const configUrls = JSON.stringify(config).match(/https?:\/\/[^"\s]+/g) ?? [];
      check("Native config allows only the exact HTTPS local IPC origin",
        configUrls.length === 1 && /^https:\/\/ipc\.localhost;?$/.test(configUrls[0]));
    }
    const windows = config.app?.windows ?? [];
    check(`${variant} single main window`, windows.length === 1 && windows[0].label === "main");
    const window = windows[0] ?? {};
    check(`${variant} window title and desktop size`, window.title === expected.windowTitle &&
      window.width === 1280 && window.height === 720 && window.useHttpsScheme === true);
    check(`${variant} window has no remote URL or data override`, window.url === undefined &&
      window.dataDirectory === undefined && window.additionalBrowserArgs === undefined);
    check(`${variant} withGlobalTauri matches bridge need`, config.app?.withGlobalTauri === (variant === "native"));
    check(`${variant} CSP is present and strict`, typeof config.app?.security?.csp === "string" &&
      !/unsafe-eval|script-src[^;]*unsafe-inline|script-src[^;]*\*/.test(config.app.security.csp) &&
      !config.app.security.dangerousDisableAssetCspModification &&
      !config.app.security.dangerousRemoteDomainIpcAccess);
    if (variant === "standard") {
      check("Standard CSP equals Web index CSP", config.app.security.csp === baseCsp);
      check("Standard CSP has no IPC/remote allowances",
        !/ipc:|ipc\.localhost|https?:\/\//i.test(config.app.security.csp));
    } else {
      const expectedNativeCsp = baseCsp.replace(
        "connect-src 'self'", "connect-src 'self' https://ipc.localhost",
      );
      check("Native CSP extends Web CSP only for exact HTTPS local IPC",
        config.app.security.csp === expectedNativeCsp &&
        !/\bipc:/.test(config.app.security.csp) &&
        !config.app.security.csp.includes("http://ipc.localhost"));
    }
    check(`${variant} bundle inactive and icon present`, config.bundle?.active === false &&
      Array.isArray(config.bundle?.icon) && config.bundle.icon.length === 1 &&
      existsSync(resolve(dirname(configPath), config.bundle.icon[0])));
    check(`${variant} publisher/copyright`, config.bundle?.publisher === "Keslinn" &&
      typeof config.bundle?.copyright === "string" && config.bundle.copyright.includes("Rafal Stolarek") &&
      config.bundle.copyright.includes("Keslinn"));

    const capability = readJson(resolve(windowsDir, variant, "src-tauri", "capabilities", "default.json"));
    check(`${variant} capability local main window only`, capability.local === true &&
      JSON.stringify(capability.windows) === JSON.stringify(["main"]) && capability.remote === undefined);
    check(`${variant} capability least privilege`, JSON.stringify(capability.permissions) === JSON.stringify(
      variant === "standard"
        ? ["core:default"]
        : ["core:default", "allow-serial-ports", "allow-serial-open", "allow-serial-read", "allow-serial-write", "allow-serial-close"],
    ));
    const capabilityText = JSON.stringify(capability);
    for (const forbidden of ["opener:", "fs:", "shell:", "dialog:", "http:", "process:", "updater:", "clipboard"]) {
      check(`${variant} capability forbids ${forbidden}`, !capabilityText.includes(forbidden));
    }
    const icon = readFileSyncInclude(resolve(dirname(configPath), "icons", "icon.ico"));
    check(`${variant} icon is valid multi-entry ICO`, icon.readUInt16LE(0) === 0 && icon.readUInt16LE(2) === 1 && icon.readUInt16LE(4) >= 5);
  }

  // Cargo manifests and lock.
  const workspace = read(resolve(windowsDir, "Cargo.toml"));
  check("Cargo workspace includes both shells", /members\s*=\s*\["standard\/src-tauri",\s*"native\/src-tauri"\]/.test(workspace));
  const stdCargo = read(resolve(windowsDir, "standard", "src-tauri", "Cargo.toml"));
  const nativeCargo = read(resolve(windowsDir, "native", "src-tauri", "Cargo.toml"));
  check("Standard crate identity", /^name\s*=\s*"niimdesk"$/m.test(stdCargo) &&
    /^version\s*=\s*"0\.1\.0"$/m.test(stdCargo) && /^name\s*=\s*"NiimDesk"$/m.test(stdCargo));
  check("Native crate identity", /^name\s*=\s*"niimdesk-native"$/m.test(nativeCargo) &&
    /^version\s*=\s*"0\.1\.0"$/m.test(nativeCargo) && /^name\s*=\s*"NiimDesk-Native"$/m.test(nativeCargo));
  check("Standard Cargo dependencies minimal",
    JSON.stringify(dependencyKeys(sectionToml(stdCargo, "dependencies"))) === JSON.stringify(["tauri", "tauri-plugin-window-state"]));
  check("Native Cargo dependencies exact",
    JSON.stringify(dependencyKeys(sectionToml(nativeCargo, "dependencies"))) ===
      JSON.stringify(["serde", "serde_json", "tauri", "tauri-plugin-window-state"]));
  check("Native has windows-sys only for windows serial",
    /windows-sys\s*=\s*\{\s*version\s*=\s*"0\.61"/.test(nativeCargo) &&
    /Win32_Devices_Communication/.test(nativeCargo) && /Win32_Devices_DeviceAndDriverInstallation/.test(nativeCargo));
  check("Standard Cargo omits serial crates", !/windows-sys|serde_json|serde\s*=/.test(stdCargo));
  check("Both crates pin locked build-dependency", /tauri-build\s*=\s*\{\s*version\s*=\s*"2"/.test(stdCargo) &&
    /tauri-build\s*=\s*\{\s*version\s*=\s*"2"/.test(nativeCargo));
  check("No forbidden plugins or updater dependencies",
    !/tauri-plugin-(opener|shell|http|updater|fs|dialog|process)|reqwest|tauri-plugin-single-instance/.test(stdCargo + nativeCargo));
  const stdBuild = read(resolve(windowsDir, "standard", "src-tauri", "build.rs"));
  const nativeBuild = read(resolve(windowsDir, "native", "src-tauri", "build.rs"));
  check("Standard build registers no custom commands", !/AppManifest|commands\(/.test(stdBuild));
  check("Native build registers exact serial commands",
    /"serial_ports",\s*"serial_open",\s*"serial_read",\s*"serial_write",\s*"serial_close"/.test(nativeBuild));
  check("Both builds share asInvoker manifest", /WindowsAttributes::new\(\)/.test(stdBuild) &&
    /WindowsAttributes::new\(\)/.test(nativeBuild) && /\.app_manifest\(/.test(stdBuild) && /\.app_manifest\(/.test(nativeBuild));
  const appManifest = read(resolve(windowsDir, "shared", "windows-app-manifest.xml"));
  check("App manifest requests asInvoker ordinary user", /requestedExecutionLevel\s+level="asInvoker"/.test(appManifest) &&
    /uiAccess="false"/.test(appManifest) && !/requireAdministrator|highestAvailable/.test(appManifest));
  const stdLib = read(resolve(windowsDir, "standard", "src-tauri", "src", "lib.rs"));
  const nativeLib = read(resolve(windowsDir, "native", "src-tauri", "src", "lib.rs"));
  check("Shared startup checks WebView2 runtime and bilingual errors",
    /check_webview2_runtime/.test(read(resolve(windowsDir, "shared", "shell.rs"))) &&
    /tauri::webview_version\(\)/.test(read(resolve(windowsDir, "shared", "shell.rs"))) &&
    /WebView2 Runtime/.test(read(resolve(windowsDir, "shared", "shell.rs"))) &&
    /check_webview2_runtime/.test(stdLib) && /check_webview2_runtime/.test(nativeLib));
  check("Standard library has no serial state/commands", !/mod serial|SerialState|invoke_handler|serial_ports/.test(stdLib));
  check("Native library wires serial state and commands", /mod serial/.test(nativeLib) &&
    /SerialState::default\(\)/.test(nativeLib) && /serial::serial_ports/.test(nativeLib) &&
    /serial::serial_close/.test(nativeLib));
  check("Both libraries use window-state plugin", /tauri_plugin_window_state::Builder::default\(\)\.build\(\)/.test(stdLib) &&
    /tauri_plugin_window_state::Builder::default\(\)\.build\(\)/.test(nativeLib));
  check("No console subsystem on release binaries", /windows_subsystem = "windows"/.test(
    read(resolve(windowsDir, "standard", "src-tauri", "src", "main.rs"))) &&
    /windows_subsystem = "windows"/.test(read(resolve(windowsDir, "native", "src-tauri", "src", "main.rs"))));
  const serialRs = read(resolve(windowsDir, "native", "src-tauri", "src", "serial.rs"));
  check("Native backend keeps protocol-free serial bridge safety",
    /Invalid COM port name/.test(serialRs) && /A serial port is already open/.test(serialRs) &&
    /bytes\.len\(\) > 1_048_576/.test(serialRs) && /Serial connection changed/.test(serialRs) &&
    /the port is busy or access was denied/.test(serialRs) && /the port was not found/.test(serialRs));
  check("Native permissions match generated command list",
    ["ports", "open", "read", "write", "close"].every(name =>
      existsSync(resolve(windowsDir, "native", "src-tauri", "permissions", "autogenerated", `serial_${name}.toml`))));
  const lock = read(resolve(windowsDir, "Cargo.lock"));
  check("Cargo.lock version 4 with workspace members", /^version = 4$/m.test(lock) &&
    /name = "niimdesk"\nversion = "0\.1\.0"/.test(lock) &&
    /name = "niimdesk-native"\nversion = "0\.1\.0"/.test(lock));
  for (const [name, version] of [
    ["tauri", "2.10.3"], ["tauri-build", "2.5.6"], ["tauri-plugin-window-state", "2.4.1"],
    ["wry", "0.54.4"], ["windows-sys", "0.61.2"],
  ]) {
    check(`Cargo.lock pins ${name} ${version}`, new RegExp(`name = "${name}"\\nversion = "${version}"`).test(lock));
  }
  check("Cargo.lock has no upstream niimblues package", !/name = "niimblues"/.test(lock));
  check("Rust toolchain is pinned", /channel\s*=\s*"1\.90\.0"/.test(read(resolve(windowsDir, "rust-toolchain.toml"))));

  // Native frontend files and isolation from the Web source.
  const nativeBridge = read(resolve(windowsDir, "native", "frontend", "windows-serial.ts"));
  const nativeCss = read(resolve(windowsDir, "native", "frontend", "windows-serial.css"));
  check("Native bridge invokes only the five serial commands",
    /serial_ports/.test(nativeBridge) && /serial_open/.test(nativeBridge) && /serial_read/.test(nativeBridge) &&
    /serial_write/.test(nativeBridge) && /serial_close/.test(nativeBridge) &&
    !/eval\(|fetch\(|WebSocket|XMLHttpRequest/.test(nativeBridge));
  check("Native picker retained", /windows-serial-picker/.test(nativeBridge) &&
    /windows-serial-picker/.test(nativeCss) && /chooseWindowsPort/.test(nativeBridge) &&
    /class WindowsSerialPort/.test(nativeBridge));
  check("Web source contains no Windows bridge or files",
    !existsSync(resolve(repoRoot, "src", "printer-adapter", "windows-serial.ts")) &&
    !existsSync(resolve(repoRoot, "src", "printer-adapter", "windows-serial.css")) &&
    !read(resolve(repoRoot, "src", "printer-adapter", "devices.ts")).includes("windows-serial") &&
    !read(resolve(repoRoot, "src", "printer-adapter", "transports.ts")).includes("windows-serial"));
  check("Web entry/index retains CSP and has no Tauri bridge",
    !read(resolve(repoRoot, "src", "main.ts")).includes("TAURI") &&
    !indexHtml.includes("TAURI"));
  const plugin = read(resolve(windowsDir, "native", "vite-plugin.mjs"));
  check("Native Vite plugin guards variant and stages",
    /variant !== "native"/.test(plugin) && /stageRoot/.test(plugin) &&
    /chooseWindowsPort/.test(plugin) && /windowsSerialInvoke/.test(plugin) &&
    /did not transform/.test(plugin));
  check("Native Vite plugin normalizes Windows and POSIX module paths before scope comparison",
    /normalizeModulePath/.test(plugin) && /createStageMatcher/.test(plugin) &&
    plugin.includes('replaceAll("\\\\", "/")') &&
    plugin.includes('split("?")') && /pathApi/.test(plugin) &&
    /prefixKey/.test(plugin));
  const nativeConfig = read(resolve(windowsDir, "native", "vite.native.config.mjs"));
  check("Native Vite config requires stage/out/repo and adds no dev server",
    /NIIMDESK_STAGE_ROOT/.test(nativeConfig) && /NIIMDESK_OUT_DIR/.test(nativeConfig) &&
    !/server\s*:\s*\{/.test(nativeConfig));
  const frontendStage = read(resolve(windowsDir, "scripts", "lib", "frontend-stage.mjs"));
  const verifyFrontends = read(resolve(windowsDir, "scripts", "verify-frontends.mjs"));
  check("Native staging adds only the exact HTTPS local IPC CSP origin",
    /TAURI_LOCAL_IPC_ORIGIN = "https:\/\/ipc\.localhost"/.test(frontendStage) &&
    /applyNativeIndexCsp\(readFileSync\(stagedIndex/.test(frontendStage) &&
    /expectedCsp = variant === "native" \? addNativeLocalIpcCsp\(baseCsp\) : baseCsp/.test(frontendStage) &&
    !frontendStage.includes("http://ipc.localhost"));
  check("Frontend verification enforces actual built Standard/Native HTML CSP",
    /const expectedNativeCsp = addNativeLocalIpcCsp\(baselineCsp\)/.test(verifyFrontends) &&
    /standardCsp !== baselineCsp/.test(verifyFrontends) &&
    /nativeCsp !== expectedNativeCsp/.test(verifyFrontends) &&
    /extractIndexCsp\(nativeIndex\)/.test(verifyFrontends));

  // Package readmes, release notes, licenses.
  for (const variant of ["standard", "native"]) {
    const expected = variantConfig(variant);
    const readme = read(resolve(windowsDir, "package", `README-${variant}.txt`));
    for (const required of [expected.displayName, expected.binaryName, "WebView2", "SmartScreen", "许可证", "Licenses", "Notices/", expected.identifier]) {
      check(`${variant} README includes ${required}`, readme.includes(required));
    }
    check(`${variant} README explains separate data directories and label transfer`,
      /标签库不会自动互通/.test(readme) && /do not\s+share their label library automatically/.test(readme));
  }
  const notesPath = resolve(repoRoot, RELEASE_CONFIG.releaseNotes);
  check("bilingual release notes exist for release version", existsSync(notesPath));
  const notes = read(notesPath);
  for (const required of [
    RELEASE_CONFIG.title, "NiimDesk-v0.1.0-Windows-x64.zip", "NiimDesk-v0.1.0-Windows-x64-Native.zip",
    "NiimDesk.exe", "NiimDesk-Native.exe", "WebView2", "未签名", "SmartScreen", "unsigned",
    "Source code", "源码归档", "https://github.com/keslinn/NiimDesk/issues", "Pre-release", "预发布",
    "真实打印机", "manual hardware acceptance", "蓝牙", "Bluetooth",
  ]) {
    check(`release notes include ${required}`, notes.includes(required));
  }
  check("release notes avoid stale test identifiers", !/D050|D049|USB 测试|usbtest/.test(notes));
  const niimBlueLicense = read(resolve(windowsDir, "LICENSE-NiimBlue"));
  check("NiimBlue MIT license preserved", /MIT License/.test(niimBlueLicense) && /Copyright \(c\) 2024 MultiMote/.test(niimBlueLicense));
  const rootLicense = read(resolve(repoRoot, "LICENSE"));
  check("LabelDesk MIT license preserved", /MIT License/.test(rootLicense) && /Keslinn/.test(rootLicense) &&
    /Rafal Stolarek/.test(rootLicense));
  check("Web third-party notices present", read(resolve(repoRoot, "THIRD_PARTY_NOTICES.md")).includes("Third-party notices"));

  // Shipping text avoids stale test identifiers.
  const shippingFiles = [
    "release-config.json",
    "standard/src-tauri/tauri.conf.json",
    "native/src-tauri/tauri.conf.json",
    "standard/src-tauri/Cargo.toml",
    "native/src-tauri/Cargo.toml",
    "standard/src-tauri/src/lib.rs",
    "standard/src-tauri/src/main.rs",
    "native/src-tauri/src/lib.rs",
    "native/src-tauri/src/main.rs",
    "native/src-tauri/src/serial.rs",
    "shared/shell.rs",
    "shared/windows-app-manifest.xml",
    "native/frontend/windows-serial.ts",
    "native/frontend/windows-serial.css",
    "package/README-standard.txt",
    "package/README-native.txt",
    "release-notes/v0.1.0.md",
  ];
  for (const relativePath of shippingFiles) {
    const text = read(resolve(windowsDir, relativePath));
    for (const old of [...STORED_OLD_IDENTIFIERS, "D050", "D049", "com.niimdesk.d031", "USB 测试"]) {
      check(`${relativePath} avoids stale identifier "${old}"`, !text.includes(old));
    }
  }

  // Workflows and draft preparation controls.
  const workflowChecks = verifyWorkflowFiles(repoRoot);
  const prepareDraft = read(resolve(windowsDir, "scripts", "prepare-draft.mjs"));
  check("prepare-draft uses --draft and --prerelease", /"--draft"/.test(prepareDraft) && /"--prerelease"/.test(prepareDraft));
  check("prepare-draft never publishes or edits live release",
    !/--draft=false/.test(prepareDraft) && !/release",\s*"edit/.test(prepareDraft) &&
    !/releases\/\$\{.*\}.*PATCH/i.test(prepareDraft) && /publishedBy/.test(prepareDraft));
  check("prepare-draft re-checks tag and draft conflicts", /matching-refs\/tags/.test(prepareDraft) &&
    /A release or draft for/.test(prepareDraft));
  check("verify-dispatch gates regular CI success", /actions\/workflows\/ci\.yml\/runs/.test(
    read(resolve(windowsDir, "scripts", "verify-dispatch.mjs"))));

  // Ordinary-user runtime verification, UIA scoping, IPC/CSP and notice coverage.
  const runtimeVerify = read(resolve(windowsDir, "scripts", "runtime-verify.mjs"));
  const desktopLib = read(resolve(windowsDir, "scripts", "lib", "desktop.mjs"));
  const desktopUi = read(resolve(windowsDir, "scripts", "desktop-ui.ps1"));
  const cdpLib = read(resolve(windowsDir, "scripts", "lib", "cdp.mjs"));
  const closeEvidence = read(resolve(windowsDir, "scripts", "lib", "close-evidence.mjs"));
  const coexistence = read(resolve(windowsDir, "scripts", "coexistence-verify.mjs"));
  const assembleArtifact = read(resolve(windowsDir, "scripts", "assemble-artifact.mjs"));
  const verifyArtifact = read(resolve(windowsDir, "scripts", "verify-artifact.mjs"));
  const configureMsvc = read(resolve(windowsDir, "scripts", "configure-msvc.mjs"));
  const toolchainLib = read(resolve(windowsDir, "scripts", "lib", "toolchain.mjs"));
  const collectEnvironment = read(resolve(windowsDir, "scripts", "collect-environment.mjs"));
  const verifyPackageScript = read(resolve(windowsDir, "scripts", "verify-package.mjs"));
  const noticesLib = read(resolve(windowsDir, "scripts", "lib", "notices.mjs"));
  const generateNotices = read(resolve(windowsDir, "scripts", "generate-rust-notices.mjs"));
  for (const variant of ["standard", "native"]) {
    const expected = variantConfig(variant);
    check(`${variant} window title encodes product name and version`,
      expected.windowTitle === `${expected.productName} ${RELEASE_CONFIG.version}`);
  }
  check("runtime verification launches a restricted non-admin child token",
    /SaferCreateLevel\(2, 0x20000, 1/.test(desktopUi) &&
    /SaferComputeTokenFromLevel/.test(desktopUi) &&
    /CreateProcessWithTokenW/.test(desktopUi) &&
    /OpenProcessToken/.test(desktopUi) &&
    /launchNonAdmin/.test(desktopLib) &&
    /launchNonAdmin/.test(cdpLib));
  check("restricted launcher fails closed if admin/elevated/high integrity",
    /createdInfo\.isAdmin \|\| createdInfo\.isElevated \|\| createdInfo\.integrityLevel != "Medium"/.test(desktopUi) &&
    /primaryInfo\.isAdmin \|\| primaryInfo\.isElevated \|\| primaryInfo\.integrityLevel != "Medium"/.test(desktopUi) &&
    /token\.isAdmin === true/.test(desktopLib) &&
    /token\.isElevated === true/.test(desktopLib) &&
    /token\.integrityLevel !== "Medium"/.test(desktopLib) &&
    /assertOrdinaryUserToken/.test(cdpLib) &&
    /assertOrdinaryUserToken/.test(runtimeVerify));
  check("runtime verification records non-admin interactive session evidence",
    /buildExecutionEvidence/.test(desktopLib) &&
    /buildExecutionEvidence/.test(runtimeVerify) &&
    /buildExecutionEvidence/.test(coexistence) &&
    /verifiedNonAdmin: true/.test(desktopLib) &&
    /interactiveSession: true/.test(desktopLib) &&
    /userInteractive !== true/.test(desktopLib));
  check("runtime verification requires Tauri HTTPS, renderer meta CSP and real IPC",
    /protocol === "https:"/.test(runtimeVerify) &&
    /metaCsp/.test(runtimeVerify) &&
    /default-src/.test(runtimeVerify) &&
    /connect-src/.test(runtimeVerify) &&
    /https:\/\/ipc\.localhost/.test(runtimeVerify) &&
    /serial_ports/.test(runtimeVerify) &&
    /windowTitleMatched: true/.test(runtimeVerify));
  check("runtime verification treats only HTTPS local IPC as local resources",
    /const localIpcOrigin = variant === "native" \? "https:\/\/ipc\.localhost" : null/.test(runtimeVerify) &&
    /url\.origin === localIpcOrigin/.test(runtimeVerify) &&
    /localIpc\.push/.test(runtimeVerify));
  check("runtime verification checks actual disconnected labels and picker buttons",
    /waitDisconnected/.test(runtimeVerify) &&
    /pickerCancel/.test(runtimeVerify) &&
    /pickerConnect/.test(runtimeVerify) &&
    /footerButtons/.test(runtimeVerify) &&
    /cancelButtonName/.test(runtimeVerify) &&
    /labelsMatched = true/.test(runtimeVerify));
  check("UIA chooser scan is scoped to the launched process tree",
    /GetDescendantProcessIds\(int rootPid\)/.test(desktopUi) &&
    /allowedSet\.ContainsKey\(\[int\]\$window\.processId\)/.test(desktopUi) &&
    /waitAndCancelChooser\(\{ baseline, timeoutSeconds: 25, processId: app\.pid \}\)/.test(runtimeVerify));
  check("normal close evidence requires original helper exit code 0 and rejects timeout, forced and contradictory paths",
    /isNormalHelperClose/.test(cdpLib) && /isNormalHelperClose\(closeAction, pid\)/.test(cdpLib) &&
    /finishNormal\(closeAction\)/.test(cdpLib) && /close-exit-code-nonzero/.test(cdpLib) &&
    !/setInterval\(/.test(cdpLib) &&
    /alreadyExited: true/.test(cdpLib) && /forced: true/.test(cdpLib) &&
    /closeMethod: "WM_CLOSE"/.test(cdpLib) && /reason: "wm-close-not-posted"/.test(cdpLib) &&
    /reason = "close-timeout-forced-termination"/.test(cdpLib) &&
    /isNormalHelperClose/.test(closeEvidence) && /isNormalClose/.test(closeEvidence) &&
    /requireNormalClose/.test(closeEvidence) && /result\.closeAction/.test(closeEvidence) &&
    /alreadyExited === false/.test(closeEvidence) && /timedOut === false/.test(closeEvidence) &&
    /forced === false/.test(closeEvidence) && /processAlive === false/.test(closeEvidence) &&
    /exitCode === 0/.test(closeEvidence) && /result\.exitCode === action\.exitCode/.test(closeEvidence));
  check("desktop helper reports pid, real WM_CLOSE post result, timeout state, live state and exit code from retained handle",
    /return PostMessage\(new IntPtr\(window\.hwnd\), 0x0010/.test(desktopUi) &&
    /\$process = Get-Process -Id \$ProcessId/.test(desktopUi) &&
    /\$alreadyExited = \$false/.test(desktopUi) &&
    /alreadyExited = \$true/.test(desktopUi) &&
    /\$processHandle = \$process\.Handle/.test(desktopUi) &&
    /\$rawExitCode = \$process\.ExitCode/.test(desktopUi) &&
    /WaitForExit\(8000\)/.test(desktopUi) &&
    /timedOut = \[bool\]\(\$posted -and -not \$exited\)/.test(desktopUi) &&
    /processAlive = \[bool\]\$processAlive/.test(desktopUi) &&
    !/\[int\]\$process\.ExitCode/.test(desktopUi) &&
    /pid = \[int\]\$process\.Id/.test(desktopUi));
  check("desktop helper validates retained process handle before WM_CLOSE and rejects unavailable exit codes without fabricating zero",
    /if \(\$null -eq \$processHandle -or -not \(\$processHandle -is \[IntPtr\]\) -or \$processHandle -eq \[IntPtr\]::Zero -or \$processHandle -eq \[IntPtr\]\(-1\)\)/.test(desktopUi) &&
    desktopUi.indexOf("$processHandle = $process.Handle") >= 0 &&
    desktopUi.indexOf("$processHandle = $process.Handle") < desktopUi.indexOf("CloseMainWindowOfProcess($ProcessId)") &&
    /if \(-not \(\$rawExitCode -is \[int\]\)\) \{/.test(desktopUi) &&
    /throw "close-window could not read exit code for process \$ProcessId"/.test(desktopUi) &&
    !/\[int\]\$process\.ExitCode/.test(desktopUi));
  check("runtime and coexistence verification require normal WM_CLOSE exits for all eight closes",
    /requireNormalClose\(closeResult, `\$\{variant\} initial launch close/.test(runtimeVerify) &&
    /requireNormalClose\(closeResult2, `\$\{variant\} relaunch close/.test(runtimeVerify) &&
    /evidence\.closes\.push/.test(coexistence) &&
    /requireNormalClose\(closeResult, "Standard close after setting probe"\)/.test(coexistence) &&
    /requireNormalClose\(closeResult, "Native close after setting isolated probe"\)/.test(coexistence) &&
    /requireNormalClose\(closeResult, "Standard close after relaunch persistence probe"\)/.test(coexistence) &&
    /requireNormalClose\(closeResult, "Native close after relaunch persistence probe"\)/.test(coexistence));
  check("artifact assembly and draft verification validate normal close evidence",
    /validateRuntimeCloseEvidence/.test(verifyArtifact) &&
    /validateCoexistenceCloseEvidence/.test(verifyArtifact) &&
    /validateRuntimeCloseEvidence/.test(assembleArtifact) &&
    /validateCoexistenceCloseEvidence/.test(assembleArtifact) &&
    /verifyArtifact\(/.test(prepareDraft));
  check("MSVC configuration selects VS 2022 MSVC 14.44 family and Windows SDK 10.0.26100.0 via VsDevCmd or vcvarsall",
    /MSVC_TOOLSET_FAMILY = "14\.44"/.test(toolchainLib) &&
    /WINDOWS_SDK_VERSION = "10\.0\.26100\.0"/.test(toolchainLib) &&
    /VsDevCmd\.bat/.test(configureMsvc) && /vcvarsall\.bat/.test(configureMsvc) &&
    /-vcvars_ver=/.test(configureMsvc) && /-winsdk=/.test(configureMsvc) &&
    /selectToolsetVersion/.test(configureMsvc) && /vswhere\.exe/.test(configureMsvc));
  check("MSVC configuration pins compiler, linker and resource compiler paths through environment",
    /CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER/.test(toolchainLib) &&
    /RC_x86_64_pc_windows_msvc/.test(toolchainLib) &&
    /CC_x86_64_pc_windows_msvc/.test(toolchainLib) &&
    /updates\[RC_ENV\] = rcPath/.test(toolchainLib) &&
    /updates\[CC_ENV\] = clPath/.test(toolchainLib) &&
    /updates\[CARGO_LINKER_ENV\] = linkPath/.test(toolchainLib) &&
    /GITHUB_ENV/.test(configureMsvc) && /cargoLinker/.test(toolchainLib));
  check("environment evidence records actual selected cl, link, rc versions/hashes and SDK",
    /collectMsvcToolchain/.test(collectEnvironment) &&
    /msvc: collectMsvcToolchain\(process\.env\)/.test(collectEnvironment) &&
    /fileSha256/.test(collectEnvironment) &&
    /readWindowsToolVersionInfo/.test(collectEnvironment) &&
    /tools:\s*\{/.test(collectEnvironment) &&
    /fileVersion/.test(collectEnvironment) && /productVersion/.test(collectEnvironment) &&
    /sdk:/.test(collectEnvironment));
  check("assembly and draft verification compare exact MSVC/SDK tool versions across both jobs",
    /compareMsvcEvidence/.test(assembleArtifact) &&
    /compareMsvcEvidence/.test(verifyArtifact) &&
    /validateMsvcEvidence/.test(assembleArtifact) &&
    /validateMsvcEvidence/.test(verifyArtifact) &&
    /environment MSVC\/SDK toolchain/.test(verifyArtifact));
  check("artifact verification requires ordinary-user, CSP and IPC runtime evidence",
    /verifiedNonAdmin === true/.test(verifyArtifact) &&
    /execution\.token\?\.isElevated === false/.test(verifyArtifact) &&
    /execution\.token\?\.integrityLevel === "Medium"/.test(verifyArtifact) &&
    /meta CSP proof/.test(verifyArtifact) &&
    /https:\/\/ipc\.localhost/.test(verifyArtifact) &&
    /external page resources/.test(verifyArtifact) &&
    /local IPC resources/.test(verifyArtifact) &&
    /serial_ports IPC/.test(verifyArtifact) &&
    /actual picker buttons and disconnected labels/.test(verifyArtifact));
  check("verify-package checks PE product and version strings",
    /ProductName matches variant/.test(verifyPackageScript) &&
    /FileDescription matches variant/.test(verifyPackageScript) &&
    /FileVersion is 0\.1\.0/.test(verifyPackageScript) &&
    /ProductVersion is 0\.1\.0/.test(verifyPackageScript));
  check("Rust notices include standard license texts for crates without bundled files",
    /standardLicenseTexts/.test(noticesLib) &&
    /Apache-2\.0\.txt/.test(noticesLib) &&
    /MPL-2\.0\.txt/.test(noticesLib) &&
    existsSync(resolve(windowsDir, "license-texts", "Apache-2.0.txt")) &&
    existsSync(resolve(windowsDir, "license-texts", "MPL-2.0.txt")) &&
    /unresolvedLicensePackages/.test(generateNotices) &&
    /Missing bundled or standard license text/.test(generateNotices));
  return { checks: [...checks, ...workflowChecks], count: checks.length + workflowChecks.length };
}

function readFileSyncInclude(path) {
  return readFileSync(path);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    const result = runSourceChecks();
    console.log(`All ${result.count} Windows release source/workflow checks passed.`);
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
