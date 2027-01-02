// Frontend staging and isolated production builds for the Windows shells.
// The Standard build runs from the untouched repository source. The Native
// build copies that source into windows/.stage/native, injects the native
// serial adapter files, and applies the native-only Vite plugin.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync,
  symlinkSync, unlinkSync, rmdirSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const WINDOWS_DIR = resolve(HERE, "..", "..");
export const REPO_ROOT = resolve(WINDOWS_DIR, "..");

export const NATIVE_MARKERS = [
  "windows-serial-picker",
  "serial_ports",
  "serial_open",
  "serial_read",
  "serial_write",
  "serial_close",
];

export const STANDARD_FORBIDDEN_MARKERS = [
  ...NATIVE_MARKERS,
  "chooseWindowsPort",
  "WindowsSerialPort",
  "__TAURI__",
];

// Tauri 2 with useHttpsScheme serves renderer IPC from this exact HTTPS origin
// on Windows. Native-only HTML/config may allow this single origin in
// connect-src in addition to 'self'; every other added origin is rejected.
export const TAURI_LOCAL_IPC_ORIGIN = "https://ipc.localhost";
const INDEX_CSP_META_PATTERN = /<meta\b[^>]*\bhttp-equiv="Content-Security-Policy"[^>]*\bcontent="([^"]+)"[^>]*>/gi;

export function extractIndexCsp(html) {
  const matches = [...html.matchAll(INDEX_CSP_META_PATTERN)];
  if (matches.length !== 1) return undefined;
  return matches[0][1];
}

export function addNativeLocalIpcCsp(baseCsp) {
  if (typeof baseCsp !== "string" || baseCsp.length === 0) {
    throw new Error("Repository index.html CSP is missing or not unique");
  }
  if (/ipc\.localhost|\bipc:/i.test(baseCsp)) {
    throw new Error("Base index CSP already contains an IPC allowance");
  }
  const anchor = "connect-src 'self'";
  const first = baseCsp.indexOf(anchor);
  if (first < 0 || baseCsp.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error("Base index CSP connect-src anchor is missing or not unique");
  }
  return `${baseCsp.slice(0, first)}${anchor} ${TAURI_LOCAL_IPC_ORIGIN}${baseCsp.slice(first + anchor.length)}`;
}

export function applyNativeIndexCsp(html) {
  const pattern = /(<meta\b[^>]*\bhttp-equiv="Content-Security-Policy"[^>]*\bcontent=")([^"]+)("[^>]*>)/gi;
  const matches = [...html.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error("Native index CSP meta tag is missing or not unique");
  }
  const [full, prefix, csp, suffix] = matches[0];
  const updated = `${prefix}${addNativeLocalIpcCsp(csp)}${suffix}`;
  return html.slice(0, matches[0].index) + updated + html.slice(matches[0].index + full.length);
}

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function walkFiles(root, base = root, output = []) {
  if (!existsSync(root)) return output;
  for (const name of readdirSync(root).sort()) {
    const full = join(root, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walkFiles(full, base, output);
    else if (stat.isFile()) output.push(relative(base, full).replaceAll("\\", "/"));
  }
  return output;
}

export function assetManifest(distDir) {
  const files = {};
  for (const rel of walkFiles(distDir)) {
    const full = join(distDir, rel);
    files[rel] = {
      size: statSync(full).size,
      sha256: sha256File(full),
    };
  }
  return files;
}

function assertSafeOutput(outDir, repoRoot) {
  const root = resolve(repoRoot);
  const dist = resolve(root, "dist");
  const out = resolve(outDir);
  if (out === root) throw new Error("Refusing to use the repository root as build output");
  if (out === dist || out.startsWith(`${dist}${sep}`)) {
    throw new Error("Refusing to overwrite the live web dist directory");
  }
  return out;
}

export function stageNativeSource({
  repoRoot = REPO_ROOT,
  windowsDir = resolve(repoRoot, "windows"),
  stageDir = resolve(windowsDir, ".stage", "native"),
} = {}) {
  const root = resolve(repoRoot);
  const stage = resolve(stageDir);
  const forbiddenRoots = [root, resolve(root, "src"), resolve(root, "public"), resolve(root, "dist"), resolve(windowsDir, "native", "frontend")];
  if (forbiddenRoots.includes(stage)) throw new Error("Refusing to stage into a source directory");
  if (resolve(root, "src", "printer-adapter", "windows-serial.ts") && existsSync(resolve(root, "src", "printer-adapter", "windows-serial.ts"))) {
    throw new Error("Repository src/printer-adapter unexpectedly contains windows-serial.ts; native files must stay under windows/");
  }
  removeStageDir(stage);
  mkdirSync(stage, { recursive: true });
  for (const entry of ["index.html", "package.json", "svelte.config.js", "tsconfig.json"]) {
    cpSync(resolve(root, entry), resolve(stage, entry));
  }
  const stagedIndex = resolve(stage, "index.html");
  writeFileSync(stagedIndex, applyNativeIndexCsp(readFileSync(stagedIndex, "utf8")));
  for (const directory of ["public", "src"]) {
    cpSync(resolve(root, directory), resolve(stage, directory), { recursive: true });
  }
  const nativeDir = resolve(windowsDir, "native", "frontend");
  for (const file of ["windows-serial.ts", "windows-serial.css"]) {
    cpSync(resolve(nativeDir, file), resolve(stage, "src", "printer-adapter", file));
  }
  // qrcode.ts imports ../../node_modules/qrcode-generator/... relative to the
  // staged source tree. Link the repository node_modules into the stage so
  // the untouched relative import resolves without copying dependencies.
  const stageModules = resolve(stage, "node_modules");
  symlinkSync(
    resolve(root, "node_modules"),
    stageModules,
    process.platform === "win32" ? "junction" : "dir",
  );
  return stage;
}

export function removeStageDir(stageDir) {
  const stage = resolve(stageDir);
  const stageModules = resolve(stage, "node_modules");
  if (existsSync(stageModules)) {
    const stat = lstatSync(stageModules);
    if (stat.isSymbolicLink()) {
      if (process.platform === "win32") rmdirSync(stageModules);
      else unlinkSync(stageModules);
    }
  }
  rmSync(stage, { recursive: true, force: true });
  const parent = dirname(stage);
  if (basename(parent) === ".stage") {
    try {
      rmdirSync(parent);
    } catch {
      // Another staged directory may still be in use.
    }
  }
}

export function verifyFrontendOutput(variant, distDir, repoRoot = REPO_ROOT) {
  if (variant !== "standard" && variant !== "native") throw new Error(`Unknown variant ${variant}`);
  const files = assetManifest(distDir);
  const names = Object.keys(files);
  if (!files["index.html"]) throw new Error("Built frontend is missing index.html");
  if (!files["LICENSE"]) throw new Error("Built frontend is missing LICENSE");
  if (!files["THIRD_PARTY_NOTICES.md"]) throw new Error("Built frontend is missing THIRD_PARTY_NOTICES.md");
  const textFiles = names.filter(name => /\.(?:js|mjs|css|html)$/i.test(name));
  const contents = textFiles.map(name => readFileSync(resolve(distDir, name), "utf8")).join("\n");
  if (variant === "standard") {
    for (const marker of STANDARD_FORBIDDEN_MARKERS) {
      if (contents.includes(marker)) throw new Error(`Standard frontend contains forbidden native marker: ${marker}`);
    }
  } else {
    for (const marker of NATIVE_MARKERS) {
      if (!contents.includes(marker)) throw new Error(`Native frontend is missing marker: ${marker}`);
    }
    if (!contents.includes(".windows-serial-picker")) {
      throw new Error("Native frontend is missing the native picker stylesheet");
    }
  }
  const baseCsp = extractIndexCsp(readFileSync(resolve(repoRoot, "index.html"), "utf8"));
  if (!baseCsp) throw new Error("Repository index.html CSP is missing or not unique");
  const expectedCsp = variant === "native" ? addNativeLocalIpcCsp(baseCsp) : baseCsp;
  const html = readFileSync(resolve(distDir, "index.html"), "utf8");
  const builtCsp = extractIndexCsp(html);
  if (builtCsp !== expectedCsp) {
    throw new Error(`Built ${variant} index.html CSP does not match the expected policy: ${builtCsp ?? "<missing>"}`);
  }
  const htmlWithoutCsp = html.replace(
    /<meta\b[^>]*\bhttp-equiv="Content-Security-Policy"[^>]*\bcontent="[^"]+"[^>]*>/gi,
    "",
  );
  if (/https?:\/\/(?!tauri\.localhost)/i.test(htmlWithoutCsp)) {
    throw new Error("Built index.html unexpectedly references a remote URL");
  }
  for (const match of html.matchAll(/\b(?:src|href)="\.\/([^"#?]+)"/g)) {
    const target = resolve(distDir, match[1]);
    if (!existsSync(target)) throw new Error(`Built index.html references missing asset: ${match[1]}`);
  }
  return { files, textFiles };
}

function runVite(repoRoot, args, env, label) {
  const vite = resolve(repoRoot, "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(vite)) throw new Error("vite is not installed; run npm ci first");
  const result = spawnSync(process.execPath, [vite, ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`${label} Vite build failed (exit ${result.status})\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
  }
  return result;
}

export function buildFrontend({
  variant,
  outDir,
  repoRoot = REPO_ROOT,
  windowsDir = resolve(repoRoot, "windows"),
  stageDir = resolve(windowsDir, ".stage", variant),
  manifestDir,
  keepStage = false,
} = {}) {
  if (variant !== "standard" && variant !== "native") throw new Error(`Unknown variant ${variant}`);
  const root = resolve(repoRoot);
  const targetManifestDir = resolve(
    manifestDir ?? resolve(windowsDir, "frontend", variant),
  );
  const distDir = assertSafeOutput(outDir ?? resolve(targetManifestDir, "dist"), root);
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(dirname(distDir), { recursive: true });
  const packageJson = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  const baseEnv = { npm_package_version: packageJson.version };

  let stageInfo;
  if (variant === "standard") {
    const result = runVite(
      root,
      ["build", "--outDir", distDir, "--emptyOutDir"],
      baseEnv,
      "Standard",
    );
    stageInfo = {
      mode: "repository-source",
      config: "vite.config.ts",
      injectedFiles: [],
      stdoutTail: result.stdout.split(/\r?\n/).slice(-12).join("\n"),
    };
  } else {
    const stage = stageNativeSource({ repoRoot: root, windowsDir, stageDir });
    try {
      const result = runVite(
        root,
        [
          "build",
          stage,
          "--config",
          resolve(windowsDir, "native", "vite.native.config.mjs"),
          "--emptyOutDir",
        ],
        {
          ...baseEnv,
          NIIMDESK_STAGE_ROOT: stage,
          NIIMDESK_OUT_DIR: distDir,
          NIIMDESK_REPO_ROOT: root,
        },
        "Native",
      );
      stageInfo = {
        mode: "isolated-native-source-stage",
        config: "windows/native/vite.native.config.mjs",
        plugin: "windows/native/vite-plugin.mjs",
        injectedFiles: [
          "src/printer-adapter/windows-serial.ts",
          "src/printer-adapter/windows-serial.css",
        ],
        transformedFiles: [
          "src/printer-adapter/devices.ts",
          "src/printer-adapter/transports.ts",
        ],
        stdoutTail: result.stdout.split(/\r?\n/).slice(-12).join("\n"),
      };
    } finally {
      if (!keepStage) removeStageDir(stage);
    }
  }

  const verification = verifyFrontendOutput(variant, distDir, root);
  const manifest = {
    schemaVersion: 1,
    variant,
    packageVersion: packageJson.version,
    builtAt: new Date().toISOString(),
    dist: relative(root, distDir).replaceAll("\\", "/"),
    stage: stageInfo,
    files: verification.files,
    fileCount: Object.keys(verification.files).length,
  };
  mkdirSync(targetManifestDir, { recursive: true });
  writeFileSync(resolve(targetManifestDir, "build-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { distDir, manifestDir: targetManifestDir, manifest };
}

export function compareFrontends(standardDir, nativeDir) {
  const standard = assetManifest(standardDir);
  const native = assetManifest(nativeDir);
  const standardNames = new Set(Object.keys(standard));
  const nativeNames = new Set(Object.keys(native));
  const onlyStandard = [...standardNames].filter(name => !nativeNames.has(name)).sort();
  const onlyNative = [...nativeNames].filter(name => !standardNames.has(name)).sort();
  const changed = [...standardNames].filter(name => nativeNames.has(name) && standard[name].sha256 !== native[name].sha256).sort();
  const same = [...standardNames].filter(name => nativeNames.has(name) && standard[name].sha256 === native[name].sha256).sort();
  return { standard, native, onlyStandard, onlyNative, changed, same };
}

export function buildBaselineForComparison(repoRoot = REPO_ROOT) {
  const tmp = mkdtempSync(join(tmpdir(), "niimdesk-frontend-baseline-"));
  const out = resolve(tmp, "dist");
  const packageJson = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
  runVite(repoRoot, ["build", "--outDir", out, "--emptyOutDir"], { npm_package_version: packageJson.version }, "Baseline");
  return { root: tmp, distDir: out };
}

export function cleanupBaseline(tempRoot) {
  rmSync(tempRoot, { recursive: true, force: true });
}
