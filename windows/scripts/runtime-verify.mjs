#!/usr/bin/env node
// Verify an unpacked release EXE on a Windows runner:
// - launched under a verified non-admin restricted token in the interactive session
// - real launch, window title/product/version, HTTPS Tauri origin and meta CSP
// - Standard: Web Serial API presence, real browser chooser open and cancel
// - Native: real serial_ports IPC over Tauri HTTPS, real COM enumeration and picker cancel
// - stable data directory persistence across a normal close and relaunch
// No shipped build hooks are used; WebView2 debugging/profile options are
// passed only through the process environment on the ephemeral runner.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launchWithCdp, stopApp } from "./lib/cdp.mjs";
import { requireNormalClose } from "./lib/close-evidence.mjs";
import {
  assertOrdinaryUserToken, buildExecutionEvidence, closeWindow, environmentInfo, listWindows,
  processTokenInfo, serialPorts, waitAndCancelChooser, windowsForProcess,
} from "./lib/desktop.mjs";
import { RELEASE_CONFIG, variantConfig } from "./lib/package-layout.mjs";
import { sha256 } from "./lib/zip.mjs";

const PAGE_READY = `(() => {
  const save = document.querySelector(".save-button");
  const chip = document.querySelector(".topbar .chip");
  if (!save || !chip) return false;
  if (save.disabled) return false;
  return document.readyState === "complete";
})()`;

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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function expectedLabels(chinese) {
  return chinese ? {
    disconnected: "打印机未连接",
    connectChip: "USB 连接",
    pickerTitle: "连接打印机",
    pickerClose: "关闭",
    pickerCancel: "取消",
    pickerConnect: "连接",
    pickerDiagnostic: "串口诊断",
    pickerEmpty: "未找到串口，请检查设备连接后重试。",
  } : {
    disconnected: "NO PRINTER",
    connectChip: "Connect USB",
    pickerTitle: "Connect printer",
    pickerClose: "Close",
    pickerCancel: "Cancel",
    pickerConnect: "Connect",
    pickerDiagnostic: "Serial diagnostics",
    pickerEmpty: "No ports found. Check the connection and try again.",
  };
}

async function pageInfo(cdp) {
  return cdp.evaluate(`(() => {
    const chip = document.querySelector(".topbar .chip");
    const resources = performance.getEntriesByType("resource").map(entry => entry.name);
    const metaCsp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? null;
    return {
      url: location.href,
      origin: location.origin,
      protocol: location.protocol,
      hostname: location.hostname,
      pathname: location.pathname,
      secureContext: isSecureContext,
      documentTitle: document.title,
      lang: document.documentElement.lang,
      userAgent: navigator.userAgent,
      metaCsp,
      serialPresent: typeof navigator.serial !== "undefined",
      serialRequestPort: typeof navigator.serial?.requestPort === "function",
      serialGetPorts: typeof navigator.serial?.getPorts === "function",
      tauriGlobal: typeof window.__TAURI__ !== "undefined",
      tauriInvoke: typeof window.__TAURI__?.core?.invoke === "function",
      saveButtonPresent: Boolean(document.querySelector(".save-button")),
      chip: chip ? {
        text: chip.textContent.replace(/\\s+/g, " ").trim(),
        disabled: chip.disabled,
        title: chip.title,
      } : null,
      connectionState: (document.querySelector("#connection-state")?.textContent ?? "").replace(/\\s+/g, " ").trim(),
      connectionDialogPresent: Boolean(document.querySelector('[data-i7-dialog="connection"]')),
      resources,
    };
  })()`);
}

async function installCspObserver(cdp) {
  return cdp.evaluate(`(() => {
    if (!Array.isArray(window.__niimdeskCspViolations)) window.__niimdeskCspViolations = [];
    if (!window.__niimdeskCspListener) {
      window.__niimdeskCspListener = true;
      document.addEventListener("securitypolicyviolation", event => {
        window.__niimdeskCspViolations.push({
          effectiveDirective: event.effectiveDirective,
          violatedDirective: event.violatedDirective,
          blockedURI: event.blockedURI,
        });
      });
    }
    return true;
  })()`);
}

function resourceOriginSummary(info, variant) {
  const localIpcOrigin = variant === "native" ? "https://ipc.localhost" : null;
  const external = [];
  const localIpc = [];
  const origins = new Set();
  for (const resource of info.resources) {
    try {
      const url = new URL(resource);
      if (url.protocol === "data:" || url.protocol === "blob:") {
        origins.add(url.protocol);
        continue;
      }
      if (url.protocol === "http:" || url.protocol === "https:") {
        origins.add(url.origin);
        if (url.origin === info.origin) continue;
        if (localIpcOrigin && url.origin === localIpcOrigin) {
          localIpc.push(resource);
          continue;
        }
        external.push(resource);
      } else {
        origins.add(url.protocol);
      }
    } catch {
      external.push(resource);
    }
  }
  return { origins: [...origins].sort(), localIpc: localIpc.sort(), external };
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitDisconnected(cdp, chinese) {
  const expected = expectedLabels(chinese);
  return cdp.waitFor(`(() => {
    const chip = document.querySelector(".topbar .chip");
    if (!chip) return false;
    if (chip.disabled) return false;
    const state = (document.querySelector("#connection-state")?.textContent ?? "").replace(/\\s+/g, " ").trim();
    if (state !== ${JSON.stringify(expected.disconnected)}) return false;
    if (document.querySelector('[data-i7-dialog="connection"]')) return false;
    const text = chip.textContent.replace(/\\s+/g, " ").trim();
    if (text !== ${JSON.stringify(expected.connectChip)}) return false;
    return true;
  })()`, { timeoutMs: 15000, label: "disconnected chip state and actual labels after cancel" });
}

async function verifyCommonStartup(cdp, variant, evidence, info) {
  const config = variantConfig(variant);
  const chinese = /^zh/i.test(info.lang ?? "");
  const expected = expectedLabels(chinese);
  const resources = resourceOriginSummary(info, variant);
  evidence.resourceOrigins = resources;
  requireCondition(info.protocol === "https:", `Page is not served over Tauri HTTPS: ${info.url}`);
  requireCondition(info.hostname === "tauri.localhost", `Page is not the Tauri local origin: ${info.url}`);
  requireCondition(info.secureContext === true, "Page is not a secure context");
  requireCondition(info.pathname === "/" || info.pathname === "/index.html", `Unexpected page path: ${info.pathname}`);
  requireCondition(resources.external.length === 0, `Page loaded non-origin resources: ${resources.external.join(", ")}`);
  const metaCsp = info.metaCsp ?? "";
  requireCondition(metaCsp.length > 0, "Page has no meta Content-Security-Policy");
  const directives = metaCsp.split(";").map(entry => entry.trim()).filter(Boolean);
  const directive = name => directives.find(entry => entry.split(/\s+/)[0].toLowerCase() === name) ?? "";
  requireCondition(/^default-src\s+'self'$/i.test(directive("default-src")),
    `Page meta CSP default-src is not 'self': ${metaCsp}`);
  const scriptSrc = directive("script-src");
  requireCondition(scriptSrc.includes("'self'") && !/unsafe-inline|unsafe-eval|\*/.test(scriptSrc),
    `Page meta CSP script-src is not strict: ${scriptSrc}`);
  requireCondition(directive("object-src").includes("'none'"), `Page meta CSP object-src is not 'none': ${metaCsp}`);
  requireCondition(!/unsafe-eval/i.test(metaCsp), `Page meta CSP allows unsafe-eval: ${metaCsp}`);
  const connectDirectives = directives.filter(entry => entry.split(/\s+/)[0].toLowerCase() === "connect-src");
  requireCondition(connectDirectives.length === 1,
    `Page meta CSP must contain exactly one connect-src directive: ${metaCsp}`);
  const connectTokens = connectDirectives[0].trim().split(/\s+/).slice(1);
  if (variant === "native") {
    requireCondition(JSON.stringify(connectTokens) === JSON.stringify(["'self'", "https://ipc.localhost"]) &&
      !/\bipc:/.test(metaCsp) && !metaCsp.includes("http://ipc.localhost"),
      `Native page meta CSP connect-src must be exactly 'self' https://ipc.localhost: ${connectDirectives[0]}`);
  } else {
    requireCondition(JSON.stringify(connectTokens) === JSON.stringify(["'self'"]) &&
      !/\bipc:/.test(metaCsp) && !metaCsp.includes("ipc.localhost"),
      `Standard page meta CSP connect-src must remain exactly 'self': ${connectDirectives[0]}`);
  }
  const expectedProductTitle = `${config.productName} ${RELEASE_CONFIG.version}`;
  requireCondition(config.windowTitle === expectedProductTitle,
    `Window title ${config.windowTitle} does not match product/version ${expectedProductTitle}`);
  evidence.startup = {
    protocol: info.protocol,
    origin: info.origin,
    hostname: info.hostname,
    secureContext: info.secureContext,
    metaCsp,
    resources,
    tauriInvoke: info.tauriInvoke,
    pageLanguage: info.lang,
    product: {
      productName: config.productName,
      displayName: config.displayName,
      version: RELEASE_CONFIG.version,
      windowTitle: config.windowTitle,
      expectedWindowTitle: expectedProductTitle,
      windowTitleMatched: true,
    },
    cspViolations: [],
  };
  return { chinese, expected };
}

async function setProbe(cdp, key, value) {
  const stored = await cdp.evaluate(`(() => {
    localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)});
    return localStorage.getItem(${JSON.stringify(key)});
  })()`);
  requireCondition(stored === value, "localStorage probe was not stored");
}

async function getProbe(cdp, key) {
  return cdp.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
}

async function openAndReady(exePath, profileDir, variant, evidence, environment) {
  const config = variantConfig(variant);
  const expectedTitle = config.windowTitle;
  const app = await launchWithCdp({ exePath, profileDir });
  try {
    await app.cdp.waitFor(PAGE_READY, { timeoutMs: 45000, label: "editor page ready" });
    await installCspObserver(app.cdp);
    const info = await pageInfo(app.cdp);
    const windowList = windowsForProcess(app.pid);
    const titleFound = windowList.some(window => window.title === expectedTitle);
    if (!titleFound) {
      const all = listWindows().map(window => ({ title: window.title, processName: window.processName, processId: window.processId }));
      throw new Error(`Main window title "${expectedTitle}" not found for process ${app.pid}; windows=${JSON.stringify({ windowList, all: all.slice(0, 15) })}`);
    }
    const liveInfo = processTokenInfo(app.pid);
    const liveToken = assertOrdinaryUserToken(liveInfo.token, `${expectedTitle} live process token`);
    if (liveInfo.sessionId !== app.sessionId) {
      throw new Error(`${expectedTitle} live session ${liveInfo.sessionId} differs from launch session ${app.sessionId}`);
    }
    const execution = buildExecutionEvidence(environment, { ...app, processToken: liveToken }, `${expectedTitle} process`);
    evidence.launches.push({
      pid: app.pid,
      targetUrl: app.target.url,
      browserArgs: app.browserArgs,
      windowTitles: windowList.map(window => window.title),
      profileDir,
      profileDirCreated: profileDir ? existsSync(profileDir) : null,
      execution,
      processToken: liveToken,
      info,
    });
    if (!evidence.execution) evidence.execution = execution;
    return app;
  } catch (error) {
    await stopApp(app, pid => closeWindow(pid)).catch(() => undefined);
    throw error;
  }
}

async function verifyStandard(cdp, app, evidence, info) {
  const { chinese, expected } = await verifyCommonStartup(cdp, "standard", evidence, info);
  requireCondition(info.tauriInvoke === false, "Standard shell unexpectedly exposes the global Tauri invoke bridge");
  requireCondition(info.saveButtonPresent, "Standard app did not render the editor UI");
  requireCondition(info.chip && !info.chip.disabled, `Standard connect control unavailable: ${JSON.stringify(info.chip)}`);
  requireCondition(info.chip.text === expected.connectChip || info.chip.title.includes("USB"),
    `Standard connect control is not offering USB serial with the expected label: ${JSON.stringify(info.chip)}`);
  requireCondition(info.chip.text === expected.connectChip,
    `Standard connect control label ${JSON.stringify(info.chip.text)} does not match ${JSON.stringify(expected.connectChip)}`);
  evidence.startup.ipc = { invoked: false, ok: false, reason: "standard shell exposes no Tauri IPC commands" };
  if (!info.serialPresent || !info.serialRequestPort || !info.serialGetPorts) {
    const detail = `Web Serial API is unavailable in this WebView2 runtime (navigator.serial=${info.serialPresent}, requestPort=${info.serialRequestPort}, getPorts=${info.serialGetPorts}); refusing to fake or substitute the native serial path.`;
    evidence.webSerialUnavailable = true;
    throw new Error(detail);
  }
  evidence.webSerialApi = {
    present: info.serialPresent,
    requestPort: info.serialRequestPort,
    getPorts: info.serialGetPorts,
  };
  const baseline = listWindows().map(window => window.hwnd);
  await cdp.click(".topbar .chip");
  await sleep(400);
  const chooser = waitAndCancelChooser({ baseline, timeoutSeconds: 25, processId: app.pid });
  evidence.webSerialChooser = chooser;
  if (!chooser?.found) {
    throw new Error(`Real Web Serial chooser window did not appear; observed=${JSON.stringify(chooser?.observed ?? [])}`);
  }
  requireCondition(chooser.relatedProcess === true, "Detected Web Serial chooser window is not owned by the launched app process tree");
  requireCondition(chooser.matchesSerial === true, "Detected chooser window did not contain serial-port UI text");
  requireCondition(typeof chooser.cancelButtonName === "string" && chooser.cancelButtonName.trim().length > 0,
    "Detected chooser window has no actual Cancel button label");
  requireCondition(/^(cancel|\u53d6\u6d88|\u95dc\u9589|\u9589\u3058\u308b|cancelar|annuler|abbrechen)$/i.test(chooser.cancelButtonName.trim()),
    `Unexpected chooser Cancel button label: ${chooser.cancelButtonName}`);
  requireCondition(chooser.canceled === true, "Could not cancel the real Web Serial chooser");
  requireCondition(chooser.windowClosed === true, "Real Web Serial chooser window did not close after cancel");
  await waitDisconnected(cdp, chinese);
  const after = await pageInfo(cdp);
  evidence.webSerialChooser.afterState = {
    chip: after.chip,
    connectionState: after.connectionState,
    connectionDialogPresent: after.connectionDialogPresent,
    expectedLabels: { chip: expected.connectChip, connectionState: expected.disconnected },
  };
  requireCondition(after.connectionDialogPresent === false, "Standard app left a connection error dialog after chooser cancel");
  requireCondition(after.chip && !after.chip.disabled && after.chip.text === expected.connectChip,
    `Standard connect control did not recover to the actual label ${expected.connectChip}`);
  requireCondition(after.connectionState === expected.disconnected,
    `Standard connection state did not show the actual disconnected label ${expected.disconnected}`);
}

async function verifyNative(cdp, app, evidence, info) {
  const { chinese, expected } = await verifyCommonStartup(cdp, "native", evidence, info);
  requireCondition(info.tauriInvoke === true, "Native shell did not expose the local Tauri invoke bridge");
  requireCondition(info.saveButtonPresent, "Native app did not render the editor UI");
  requireCondition(info.chip && !info.chip.disabled, `Native connect control unavailable: ${JSON.stringify(info.chip)}`);
  requireCondition(info.chip.text === expected.connectChip,
    `Native connect control label ${JSON.stringify(info.chip.text)} does not match ${JSON.stringify(expected.connectChip)}`);

  const actualPorts = serialPorts().sort();
  evidence.deviceConditions = { serialPorts: actualPorts, realDeviceOpened: false };
  const ipcProbe = await cdp.evaluate(`(async () => {
    try {
      const listing = await window.__TAURI__.core.invoke("serial_ports");
      return {
        ok: true,
        keys: listing && typeof listing === "object" ? Object.keys(listing).sort() : [],
        ports: Array.isArray(listing?.ports) ? listing.ports.map(port => String(port.name)).sort() : null,
        unmatchedCount: Array.isArray(listing?.unmatched) ? listing.unmatched.length : null,
        errorCount: Array.isArray(listing?.errors) ? listing.errors.length : null,
      };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  })()`);
  requireCondition(ipcProbe?.ok === true, `Real Tauri IPC serial_ports failed: ${JSON.stringify(ipcProbe)}`);
  requireCondition(Array.isArray(ipcProbe.ports) && ipcProbe.ports.join(",") === actualPorts.join(","),
    `IPC serial_ports ${JSON.stringify(ipcProbe.ports)} does not match Windows COM ports ${JSON.stringify(actualPorts)}`);
  requireCondition(Array.isArray(ipcProbe.keys) && ["errors", "ports", "unmatched"].every(key => ipcProbe.keys.includes(key)),
    `IPC serial_ports response shape is incomplete: ${JSON.stringify(ipcProbe)}`);
  evidence.startup.ipc = {
    invoked: true,
    command: "serial_ports",
    ok: true,
    portCount: ipcProbe.ports.length,
    portNames: ipcProbe.ports,
    portNamesMatched: true,
    errorCount: ipcProbe.errorCount,
  };

  await cdp.click(".topbar .chip");
  await cdp.waitFor(`Boolean(document.querySelector("dialog.windows-serial-picker[open]"))`, {
    timeoutMs: 15000,
    label: "native serial picker dialog",
  });
  const picker = await cdp.evaluate(`(() => {
    const dialog = document.querySelector("dialog.windows-serial-picker");
    if (!dialog) return null;
    return {
      title: dialog.querySelector("h2")?.textContent ?? "",
      ariaLabel: dialog.getAttribute("aria-label"),
      legend: dialog.querySelector("legend")?.textContent ?? "",
      radios: [...dialog.querySelectorAll("input[type=radio]")].map(input => ({
        value: input.value,
        label: input.closest("label")?.textContent?.trim() ?? "",
        feature: input.closest("label")?.classList.contains("feature") ?? false,
      })),
      submitDisabled: dialog.querySelector("button[type=submit]")?.disabled,
      diagnosticsOpen: dialog.querySelector(".windows-serial-diagnostics")?.open,
      diagnosticLabel: dialog.querySelector(".windows-serial-diagnostics summary")?.textContent?.trim() ?? "",
      diagnosticText: dialog.querySelector(".windows-serial-diagnostics pre")?.textContent ?? "",
      footerButtons: [...dialog.querySelectorAll("footer button")].map(button => button.textContent.trim()),
      closeLabel: dialog.querySelector(".dismiss")?.getAttribute("aria-label") ?? "",
    };
  })()`);
  evidence.nativePicker = picker;
  requireCondition(picker && picker.title.length > 0, "Native picker dialog did not render");
  requireCondition(picker.title === expected.pickerTitle, `Native picker title ${JSON.stringify(picker.title)} does not match ${JSON.stringify(expected.pickerTitle)}`);
  requireCondition(picker.ariaLabel === expected.pickerTitle, `Native picker aria-label ${JSON.stringify(picker.ariaLabel)} does not match ${JSON.stringify(expected.pickerTitle)}`);
  requireCondition(picker.closeLabel === expected.pickerClose, `Native picker close label ${JSON.stringify(picker.closeLabel)} does not match ${JSON.stringify(expected.pickerClose)}`);
  requireCondition(picker.diagnosticLabel === expected.pickerDiagnostic, `Native picker diagnostic label ${JSON.stringify(picker.diagnosticLabel)} does not match ${JSON.stringify(expected.pickerDiagnostic)}`);
  requireCondition(JSON.stringify(picker.footerButtons) === JSON.stringify([expected.pickerCancel, expected.pickerConnect]),
    `Native picker buttons ${JSON.stringify(picker.footerButtons)} do not match ${JSON.stringify([expected.pickerCancel, expected.pickerConnect])}`);
  requireCondition(picker.radios.map(radio => radio.value).sort().join(",") === actualPorts.join(","),
    `Native picker ports ${picker.radios.map(radio => radio.value).join(",")} do not match Windows COM ports ${actualPorts.join(",")}`);
  requireCondition(picker.submitDisabled === true, "Native picker Connect should start disabled until a port is selected");
  requireCondition(picker.diagnosticsOpen === false, "Native picker diagnostics should start collapsed");
  requireCondition(picker.diagnosticText.length > 0, "Native picker diagnostics text is empty");
  if (actualPorts.length === 0) {
    requireCondition(picker.legend === expected.pickerEmpty,
      `Native picker empty-port legend ${JSON.stringify(picker.legend)} does not match ${JSON.stringify(expected.pickerEmpty)}`);
    requireCondition(/Windows did not list any COM ports|Windows 没有列出/.test(picker.diagnosticText),
      "Native picker empty-port diagnostic is missing");
  } else {
    requireCondition(picker.legend === (chinese ? "已识别设备" : "Recognized devices") ||
      picker.legend === (chinese ? "可用串口" : "Available ports"),
      `Native picker legend is not a real port-group label: ${JSON.stringify(picker.legend)}`);
    for (const port of actualPorts) {
      requireCondition(picker.diagnosticText.includes(port), `Native diagnostics did not list ${port}`);
    }
  }
  evidence.nativePicker.labels = {
    title: picker.title,
    ariaLabel: picker.ariaLabel,
    close: picker.closeLabel,
    cancel: picker.footerButtons[0],
    connect: picker.footerButtons[1],
    diagnostic: picker.diagnosticLabel,
  };
  evidence.nativePicker.labelsMatched = true;
  await cdp.click(".windows-serial-diagnostics summary");
  await cdp.waitFor(`document.querySelector(".windows-serial-diagnostics")?.open === true`, {
    timeoutMs: 5000,
    label: "native diagnostics expanded",
  });
  evidence.nativePicker.diagnosticsOpened = true;
  await cdp.click(".windows-serial-picker footer button[type=button]");
  await cdp.waitFor(`!document.querySelector("dialog.windows-serial-picker")`, {
    timeoutMs: 8000,
    label: "native picker removed after cancel",
  });
  await waitDisconnected(cdp, chinese);
  const after = await pageInfo(cdp);
  evidence.nativePicker.afterState = {
    chip: after.chip,
    connectionState: after.connectionState,
    connectionDialogPresent: after.connectionDialogPresent,
    expectedLabels: { chip: expected.connectChip, connectionState: expected.disconnected },
  };
  requireCondition(after.connectionDialogPresent === false, "Native app left a connection error dialog after picker cancel");
  requireCondition(after.chip && !after.chip.disabled && after.chip.text === expected.connectChip,
    `Native connect control did not recover to the actual label ${expected.connectChip}`);
  requireCondition(after.connectionState === expected.disconnected,
    `Native connection state did not show the actual disconnected label ${expected.disconnected}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!["standard", "native"].includes(args.variant)) throw new Error("--variant standard|native is required");
  if (!args.exe) throw new Error("--exe <extracted executable> is required");
  if (!args.evidence) throw new Error("--evidence <json> is required");
  const variant = args.variant;
  const config = variantConfig(variant);
  const exePath = resolve(args.exe);
  const evidencePath = resolve(args.evidence);
  const evidence = {
    schemaVersion: 1,
    variant,
    version: RELEASE_CONFIG.version,
    expectedWindowTitle: config.windowTitle,
    startedAt: new Date().toISOString(),
    passed: false,
    exe: {
      path: exePath,
      name: config.binaryName,
      exists: existsSync(exePath),
      size: existsSync(exePath) ? (await import("node:fs")).statSync(exePath).size : 0,
      sha256: existsSync(exePath) ? sha256((await import("node:fs")).readFileSync(exePath)) : null,
    },
    environment: {
      platform: process.platform,
      node: process.version,
      webview2: null,
      privileges: null,
      serialPorts: [],
    },
    launches: [],
    notes: [],
  };
  let tempRoot;
  let app;
  try {
    if (!evidence.exe.exists) throw new Error(`Executable not found: ${exePath}`);
    const environment = environmentInfo();
    evidence.environment.webview2 = environment.webview2RuntimeVersion;
    evidence.environment.privileges = {
      userName: environment.userName,
      isAdmin: environment.isAdmin,
      isElevated: environment.isElevated === true,
      elevationType: environment.elevationType ?? "",
      integrityLevel: environment.integrityLevel,
      tokenIntegrityLevel: environment.tokenIntegrityLevel,
      osVersion: environment.osVersion,
    };
    evidence.environment.runner = {
      localAppData: environment.localAppData,
      appData: environment.appData,
      sessionId: environment.sessionId,
      userInteractive: environment.userInteractive === true,
    };
    requireCondition(environment.userInteractive === true, "Windows runner is not in an interactive session");
    requireCondition(Number.isInteger(environment.sessionId) && environment.sessionId > 0,
      `Windows runner session is not interactive: ${JSON.stringify(environment.sessionId)}`);
    evidence.environment.serialPorts = serialPorts();
    tempRoot = mkdtempSync(join(tmpdir(), `niimdesk-runtime-${variant}-`));
    const profileDir = join(tempRoot, "webview2-profile");
    mkdirSync(profileDir, { recursive: true });
    const key = `niimdesk.release.probe.${variant}`;
    const value = `${variant}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    app = await openAndReady(exePath, profileDir, variant, evidence, environment);
    const initialInfo = await pageInfo(app.cdp);
    if (variant === "standard") await verifyStandard(app.cdp, app, evidence, initialInfo);
    else await verifyNative(app.cdp, app, evidence, initialInfo);
    const cspViolations = await app.cdp.evaluate(`Array.isArray(window.__niimdeskCspViolations) ? window.__niimdeskCspViolations : []`);
    evidence.startup.cspViolations = Array.isArray(cspViolations) ? cspViolations : [];
    requireCondition(evidence.startup.cspViolations.length === 0,
      `Content-Security-Policy violations observed: ${JSON.stringify(evidence.startup.cspViolations)}`);
    await setProbe(app.cdp, key, value);
    const closeResult = await stopApp(app, pid => closeWindow(pid));
    evidence.firstClose = closeResult;
    app = undefined;
    requireNormalClose(closeResult, `${variant} initial launch close`);

    app = await openAndReady(exePath, profileDir, variant, evidence, environment);
    const persisted = await getProbe(app.cdp, key);
    evidence.persistence = {
      profileDir,
      profileDirExistsAfterRelaunch: existsSync(profileDir),
      storedValueMatchedAfterRelaunch: persisted === value,
      storedLength: typeof persisted === "string" ? persisted.length : null,
    };
    requireCondition(persisted === value, "Application data did not persist across a normal close and relaunch");
    const closeResult2 = await stopApp(app, pid => closeWindow(pid));
    evidence.secondClose = closeResult2;
    app = undefined;
    requireNormalClose(closeResult2, `${variant} relaunch close`);

    evidence.deviceConditions = {
      ...(evidence.deviceConditions ?? {}),
      serialPorts: evidence.environment.serialPorts,
      runnerHasPrinters: false,
      realDeviceOpenAttempted: false,
      realPrintAttempted: false,
    };
    evidence.notes.push(
      "Release verification launched each unpacked EXE under a restricted non-admin child token (Safer NORMALUSER level) in the runner's interactive session, without creating accounts or changing system settings, and failed closed if the token was elevated/admin.",
      "External UIA/CDP verification used runner-only WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS and WEBVIEW2_USER_DATA_FOLDER; no test hooks exist in the shipped binary.",
      "The Web Serial chooser UIA scan was scoped to the launched process tree and only touched new windows owned by that tree.",
      variant === "standard"
        ? "Real Web Serial API and browser chooser open/cancel were verified on the runner; no physical serial device was attached, so real device selection/printing remains untested."
        : "Real Windows COM enumeration, serial_ports IPC over Tauri HTTPS, and the retained native picker open/cancel were verified; no physical serial device was attached, so real connection/printing remains untested.",
    );
    evidence.passed = true;
  } catch (error) {
    evidence.error = String(error?.stack ?? error);
    evidence.notes.push("Runtime verification failed; see error for exact step.");
    throw error;
  } finally {
    if (app) {
      try {
        await stopApp(app, pid => closeWindow(pid));
      } catch {
        // ignore cleanup failure during error handling
      }
    }
    evidence.finishedAt = new Date().toISOString();
    mkdirSync(dirname(evidencePath), { recursive: true });
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
    if (tempRoot && !args["keep-temp"]) {
      try {
        rmSync(tempRoot, { recursive: true, force: true });
      } catch {
        // Temp profile cleanup on an ephemeral runner is best effort.
      }
    }
  }
  console.log(`Runtime verification passed for ${variant}: ${evidencePath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch(error => {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  });
}
