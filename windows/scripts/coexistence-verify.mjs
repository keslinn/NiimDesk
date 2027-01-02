#!/usr/bin/env node
// Verify Standard and Native coexist on a clean Windows runner with separate
// default application data directories and stable persistence across relaunch.
// Both executables are the actual unpacked release files.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchWithCdp, stopApp } from "./lib/cdp.mjs";
import { requireNormalClose } from "./lib/close-evidence.mjs";
import {
  assertOrdinaryUserToken, buildExecutionEvidence, closeWindow, environmentInfo, processTokenInfo,
} from "./lib/desktop.mjs";
import { RELEASE_CONFIG, variantConfig } from "./lib/package-layout.mjs";
import { sha256 } from "./lib/zip.mjs";

const PAGE_READY = `(() => {
  const save = document.querySelector(".save-button");
  const chip = document.querySelector(".topbar .chip");
  return Boolean(save && chip && !save.disabled && document.readyState === "complete");
})()`;

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) throw new Error(`Unexpected argument: ${argv[i]}`);
    result[argv[i].slice(2)] = argv[++i];
  }
  return result;
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

async function launch(exePath, variant, evidence, environment) {
  const config = variantConfig(variant);
  // No WEBVIEW2_USER_DATA_FOLDER: use each application's real stable profile
  // directory chosen by its Tauri identifier on this clean runner.
  const app = await launchWithCdp({ exePath });
  await app.cdp.waitFor(PAGE_READY, { timeoutMs: 45000, label: `${variant} editor ready` });
  const info = await app.cdp.evaluate(`({
    url: location.href,
    origin: location.origin,
    protocol: location.protocol,
    title: document.title,
    chip: document.querySelector(".topbar .chip")?.textContent?.trim() ?? "",
    tauriInvoke: typeof window.__TAURI__?.core?.invoke === "function",
  })`);
  const liveInfo = processTokenInfo(app.pid);
  const liveToken = assertOrdinaryUserToken(liveInfo.token, `${variant} live process token`);
  if (liveInfo.sessionId !== app.sessionId) {
    throw new Error(`${variant} live session ${liveInfo.sessionId} differs from launch session ${app.sessionId}`);
  }
  const execution = buildExecutionEvidence(environment, { ...app, processToken: liveToken }, `${variant} process`);
  if (!evidence.execution) evidence.execution = execution;
  evidence.launches.push({
    variant, exePath, pid: app.pid, info, browserArgs: app.browserArgs,
    execution, processToken: liveToken,
  });
  return { app, config, info };
}

function probeDirs(variant, environment, exePath) {
  const config = variantConfig(variant);
  const candidates = [
    join(environment.localAppData, config.identifier),
    join(environment.appData, config.identifier),
    join(dirname(exePath), `${config.binaryName}.WebView2`),
    join(dirname(exePath), "EBWebView"),
  ];
  return candidates.filter(path => existsSync(path));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args["standard-exe"] || !args["native-exe"] || !args.evidence) {
    throw new Error("--standard-exe, --native-exe and --evidence are required");
  }
  const standardExe = resolve(args["standard-exe"]);
  const nativeExe = resolve(args["native-exe"]);
  const evidencePath = resolve(args.evidence);
  const environment = environmentInfo();
  const evidence = {
    schemaVersion: 1,
    version: RELEASE_CONFIG.version,
    startedAt: new Date().toISOString(),
    passed: false,
    executables: {
      standard: { path: standardExe, size: statSync(standardExe).size, sha256: sha256(readFileSync(standardExe)) },
      native: { path: nativeExe, size: statSync(nativeExe).size, sha256: sha256(readFileSync(nativeExe)) },
    },
    environment: {
      webview2: environment.webview2RuntimeVersion,
      privileges: {
        userName: environment.userName,
        isAdmin: environment.isAdmin,
        isElevated: environment.isElevated === true,
        elevationType: environment.elevationType ?? "",
        integrityLevel: environment.integrityLevel,
        tokenIntegrityLevel: environment.tokenIntegrityLevel,
      },
      sessionId: environment.sessionId,
      userInteractive: environment.userInteractive === true,
      localAppData: environment.localAppData,
      appData: environment.appData,
    },
    execution: null,
    launches: [],
    closes: [],
    sequence: [],
  };
  requireCondition(environment.userInteractive === true, "Windows runner is not in an interactive session");
  requireCondition(Number.isInteger(environment.sessionId) && environment.sessionId > 0,
    `Windows runner session is not interactive: ${JSON.stringify(environment.sessionId)}`);
  requireCondition(evidence.executables.standard.sha256 !== evidence.executables.native.sha256,
    "Standard and Native executables are byte-identical");
  const key = `niimdesk.release.coexist.${Date.now()}`;
  const standardValue = `standard-${Math.random().toString(16).slice(2)}`;
  const nativeValue = `native-${Math.random().toString(16).slice(2)}`;
  let current;
  try {
    // 1. Standard sets its own probe.
    let session = await launch(standardExe, "standard", evidence, environment);
    current = session.app;
    requireCondition(session.info.tauriInvoke === false, "Standard shell unexpectedly exposes global Tauri invoke");
    await session.app.cdp.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(standardValue)})`);
    let closeResult = await stopApp(session.app, pid => closeWindow(pid));
    evidence.closes.push({ step: "standard-set", ...closeResult });
    current = undefined;
    requireNormalClose(closeResult, "Standard close after setting probe");
    evidence.sequence.push({ step: "standard-set", ok: true, normalClose: true });

    // 2. Native launches with its own default data directory and cannot see it.
    session = await launch(nativeExe, "native", evidence, environment);
    current = session.app;
    requireCondition(session.info.tauriInvoke === true, "Native shell is missing global Tauri invoke");
    let seen = await session.app.cdp.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
    requireCondition(seen === null, `Native saw Standard localStorage probe: ${seen}`);
    await session.app.cdp.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(nativeValue)})`);
    closeResult = await stopApp(session.app, pid => closeWindow(pid));
    evidence.closes.push({ step: "native-isolated-set", ...closeResult });
    current = undefined;
    requireNormalClose(closeResult, "Native close after setting isolated probe");
    evidence.sequence.push({ step: "native-isolated-set", ok: true, normalClose: true });

    // 3. Standard relaunches with its own value intact.
    session = await launch(standardExe, "standard", evidence, environment);
    current = session.app;
    seen = await session.app.cdp.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
    requireCondition(seen === standardValue, `Standard lost or overwrote its stored data: ${seen}`);
    closeResult = await stopApp(session.app, pid => closeWindow(pid));
    evidence.closes.push({ step: "standard-persisted", ...closeResult });
    current = undefined;
    requireNormalClose(closeResult, "Standard close after relaunch persistence probe");
    evidence.sequence.push({ step: "standard-persisted", ok: true, normalClose: true });

    // 4. Native relaunches with its own value intact.
    session = await launch(nativeExe, "native", evidence, environment);
    current = session.app;
    seen = await session.app.cdp.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
    requireCondition(seen === nativeValue, `Native lost or overwrote its stored data: ${seen}`);
    closeResult = await stopApp(session.app, pid => closeWindow(pid));
    evidence.closes.push({ step: "native-persisted", ...closeResult });
    current = undefined;
    requireNormalClose(closeResult, "Native close after relaunch persistence probe");
    evidence.sequence.push({ step: "native-persisted", ok: true, normalClose: true });

    evidence.dataDirectories = {
      standard: probeDirs("standard", environment, standardExe),
      native: probeDirs("native", environment, nativeExe),
      identifiers: {
        standard: variantConfig("standard").identifier,
        native: variantConfig("native").identifier,
      },
    };
    const standardDirs = new Set(evidence.dataDirectories.standard);
    const nativeDirs = new Set(evidence.dataDirectories.native);
    const shared = [...standardDirs].filter(path => nativeDirs.has(path));
    requireCondition(shared.length === 0, `Standard and Native share a discovered data directory: ${shared.join(", ")}`);
    requireCondition(evidence.execution?.verifiedNonAdmin === true && evidence.execution?.interactiveSession === true,
      "Coexistence launches did not produce verified ordinary-user interactive-session evidence");
    requireCondition(typeof evidence.launches[0]?.info?.protocol === "string" && evidence.launches[0].info.protocol === "https:",
      "Coexistence launch did not load the Tauri HTTPS origin");
    evidence.notes = [
      "Both editions were launched under verified restricted non-admin child tokens in the interactive session, from the unpacked release executables without WEBVIEW2_USER_DATA_FOLDER overrides, so their real identifier-based default data directories were exercised on a clean ephemeral runner.",
      "Standard and Native keep separate localStorage/WebView2 profiles and stable persistence across a normal close and relaunch; label libraries do not transfer automatically between editions.",
    ];
    evidence.passed = true;
  } catch (error) {
    evidence.error = String(error?.stack ?? error);
    throw error;
  } finally {
    if (current) {
      try {
        await stopApp(current, pid => closeWindow(pid));
      } catch {
        // ignore cleanup error during failure
      }
    }
    evidence.finishedAt = new Date().toISOString();
    mkdirSync(dirname(evidencePath), { recursive: true });
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(`Coexistence verification passed: ${evidencePath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch(error => {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  });
}
