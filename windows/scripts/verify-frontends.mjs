#!/usr/bin/env node
// Compare the untouched Web baseline with the Standard and Native frontend
// builds in isolated temporary directories. Never writes the repository dist.
// Usage: node windows/scripts/verify-frontends.mjs [--evidence <file>]

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  addNativeLocalIpcCsp, assetManifest, buildBaselineForComparison, buildFrontend, cleanupBaseline,
  compareFrontends, extractIndexCsp, REPO_ROOT,
} from "./lib/frontend-stage.mjs";

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--evidence") {
      result.evidence = resolve(argv[++i]);
    } else {
      throw new Error(`Unexpected argument: ${argv[i]}`);
    }
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
const work = mkdtempSync(join(tmpdir(), "niimdesk-frontends-"));
let baseline;
try {
  baseline = buildBaselineForComparison(REPO_ROOT);
  const standard = buildFrontend({
    variant: "standard",
    outDir: resolve(work, "standard", "dist"),
    manifestDir: resolve(work, "standard"),
  });
  const native = buildFrontend({
    variant: "native",
    outDir: resolve(work, "native", "dist"),
    manifestDir: resolve(work, "native"),
  });

  const baselineManifest = assetManifest(baseline.distDir);
  const standardManifest = assetManifest(standard.distDir);
  const baselineNames = Object.keys(baselineManifest).sort();
  const standardNames = Object.keys(standardManifest).sort();
  if (JSON.stringify(baselineNames) !== JSON.stringify(standardNames)) {
    throw new Error("Standard frontend file list differs from the untouched Web baseline");
  }
  for (const name of baselineNames) {
    if (baselineManifest[name].sha256 !== standardManifest[name].sha256) {
      throw new Error(`Standard frontend differs from the untouched Web baseline: ${name}`);
    }
  }
  const comparison = compareFrontends(standard.distDir, native.distDir);
  const codeOrEntry = name => name === "index.html" || /^assets\/.*\.(?:js|css)$/i.test(name);
  const unexpectedOnly = [...comparison.onlyStandard, ...comparison.onlyNative].filter(name => !codeOrEntry(name));
  if (unexpectedOnly.length) {
    throw new Error(
      `Standard and Native differ outside hashed entry/script/style assets: ${unexpectedOnly.join(",")}`,
    );
  }
  const standardCode = Object.keys(comparison.standard).filter(codeOrEntry);
  const nativeCode = Object.keys(comparison.native).filter(codeOrEntry);
  if (standardCode.length !== nativeCode.length) {
    throw new Error(`Native bundle changed the asset count unexpectedly: standard=${standardCode.length} native=${nativeCode.length}`);
  }
  const nonCodeEqual = (() => {
    const standardNonCode = Object.keys(comparison.standard).filter(name => !codeOrEntry(name)).sort();
    const nativeNonCode = Object.keys(comparison.native).filter(name => !codeOrEntry(name)).sort();
    if (JSON.stringify(standardNonCode) !== JSON.stringify(nativeNonCode)) return false;
    return standardNonCode.every(name => comparison.standard[name].sha256 === comparison.native[name].sha256);
  })();
  if (!nonCodeEqual) {
    throw new Error("Non-script/style assets changed between Standard and Native");
  }
  const baselineIndex = readFileSync(resolve(baseline.distDir, "index.html"), "utf8");
  const standardIndex = readFileSync(resolve(standard.distDir, "index.html"), "utf8");
  const nativeIndex = readFileSync(resolve(native.distDir, "index.html"), "utf8");
  const baselineCsp = extractIndexCsp(baselineIndex);
  const standardCsp = extractIndexCsp(standardIndex);
  const nativeCsp = extractIndexCsp(nativeIndex);
  if (!baselineCsp) throw new Error("Web baseline index.html CSP is missing or not unique");
  if (standardCsp !== baselineCsp) {
    throw new Error("Standard frontend changed the Web page CSP meta tag");
  }
  const expectedNativeCsp = addNativeLocalIpcCsp(baselineCsp);
  if (nativeCsp !== expectedNativeCsp) {
    throw new Error(
      `Native frontend CSP must add only the exact local HTTPS IPC origin: expected ${expectedNativeCsp}, got ${nativeCsp ?? "<missing>"}`,
    );
  }
  const nativeTexts = Object.keys(comparison.native)
    .filter(name => /\.(?:js|css)$/i.test(name))
    .map(name => readFileSync(resolve(native.distDir, name), "utf8"))
    .join("\n");
  if (!nativeTexts.includes("windows-serial-picker") || !nativeTexts.includes("serial_ports")) {
    throw new Error("Native built assets do not contain the native bridge/picker");
  }
  const standardTexts = Object.keys(comparison.standard)
    .filter(name => /\.(?:js|css)$/i.test(name))
    .map(name => readFileSync(resolve(standard.distDir, name), "utf8"))
    .join("\n");
  if (standardTexts.includes("windows-serial-picker") || standardTexts.includes("serial_ports")) {
    throw new Error("Standard built assets unexpectedly contain native bridge code");
  }
  const evidence = {
    schemaVersion: 1,
    baseline: { fileCount: baselineNames.length, files: baselineManifest },
    standard: { fileCount: standardNames.length, files: standardManifest },
    native: { fileCount: Object.keys(comparison.native).length, files: comparison.native },
    comparison: {
      same: comparison.same,
      changed: comparison.changed,
      onlyStandard: comparison.onlyStandard,
      onlyNative: comparison.onlyNative,
      nonCodeEqual,
      cspMetaEqual: false,
      standardCspMatchesBaseline: true,
      nativeCspAddsOnlyLocalHttpsIpc: true,
      nativeBridgePresent: true,
      standardBridgeAbsent: true,
      hashedScriptsOrStylesReplaced: comparison.onlyStandard.length > 0 && comparison.onlyNative.length > 0,
    },
    checks: {
      baselineMatchesStandardExactly: true,
      standardHasNoNativeMarkers: true,
      nativeHasSerialBridgeAndPicker: true,
      onlyExpectedScriptStyleFilesChanged: true,
      standardHtmlCspUnchanged: true,
      nativeHtmlCspOnlyAddsHttpsIpcLocalhost: true,
    },
  };
  if (args.evidence) {
    mkdirSync(resolve(args.evidence, ".."), { recursive: true });
    writeFileSync(args.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(`Baseline files: ${baselineNames.length}; Standard matches baseline byte-for-byte.`);
  console.log(`Native files: ${Object.keys(comparison.native).length}; changed: ${comparison.changed.join(", ")}`);
  console.log(`Unchanged assets: ${comparison.same.length}`);
} finally {
  if (baseline) cleanupBaseline(baseline.root);
  rmSync(work, { recursive: true, force: true });
}
