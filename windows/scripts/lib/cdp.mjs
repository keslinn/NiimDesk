// External CDP driver for the unpacked Windows release executables.
// WebView2 is started with runner-only environment arguments; the shipped
// binary contains no test hook.

import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { dirname } from "node:path";
import {
  assertOrdinaryUserToken, launchNonAdmin, processTokenInfo,
} from "./desktop.mjs";
import { isNormalHelperClose } from "./close-evidence.mjs";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchJson(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export class CdpClient {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.listeners = new Map();
    this.socket = undefined;
  }

  async connect(timeoutMs = 15000) {
    const Socket = globalThis.WebSocket;
    if (!Socket) throw new Error("This Node.js runtime has no global WebSocket");
    await new Promise((resolve, reject) => {
      const socket = new Socket(this.url);
      this.socket = socket;
      const timer = setTimeout(() => reject(new Error(`CDP WebSocket timeout: ${this.url}`)), timeoutMs);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener("error", event => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${event?.message ?? "unknown"}`));
      });
      socket.addEventListener("message", event => {
        let message;
        try {
          message = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
        } catch {
          return;
        }
        if (message.id !== undefined) {
          const pending = this.pending.get(message.id);
          if (!pending) return;
          this.pending.delete(message.id);
          if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
          else pending.resolve(message.result);
        } else if (message.method) {
          this.events.push(message);
          for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
        }
      });
      socket.addEventListener("close", () => {
        for (const pending of this.pending.values()) pending.reject(new Error("CDP WebSocket closed"));
        this.pending.clear();
      });
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Network.enable");
    return this;
  }

  on(method, listener) {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  send(method, params = {}, timeoutMs = 20000) {
    if (!this.socket || this.socket.readyState !== 1) {
      return Promise.reject(new Error("CDP socket is not open"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: value => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: error => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, userGesture = false, timeoutMs = 20000 } = {}) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue,
      userGesture,
    }, timeoutMs);
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "evaluation error";
      throw new Error(`CDP evaluate failed: ${detail}`);
    }
    return result.result?.value;
  }

  async waitFor(expression, { timeoutMs = 20000, intervalMs = 150, label = expression } = {}) {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      try {
        last = await this.evaluate(expression);
        if (last) return last;
      } catch (error) {
        last = String(error);
      }
      await sleep(intervalMs);
    }
    throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(last)}`);
  }

  async click(selector) {
    const point = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    if (!point) throw new Error(`CDP click target not found or invisible: ${selector}`);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1,
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1,
    });
    await sleep(120);
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      // Ignore a already-closed socket.
    }
  }
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function killProcessTree(pid) {
  try {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 15000 });
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Process already exited.
    }
  }
}

export async function launchWithCdp({
  exePath,
  profileDir,
  extraBrowserArgs = [],
  timeoutMs = 45000,
}) {
  if (process.platform !== "win32") throw new Error("Launching the Windows EXE requires Windows");
  const port = await getFreePort();
  const browserArgs = [
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    ...extraBrowserArgs,
  ].join(" ");
  const envAdditions = { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: browserArgs };
  if (profileDir) envAdditions.WEBVIEW2_USER_DATA_FOLDER = profileDir;
  const launch = launchNonAdmin({
    exePath,
    workingDirectory: dirname(exePath),
    env: envAdditions,
  });
  if (!launch || !Number.isInteger(launch.pid) || launch.pid <= 0) {
    throw new Error(`Restricted non-admin launcher did not return a process id: ${JSON.stringify(launch)}`);
  }
  const pid = launch.pid;
  let processToken;
  let tokenInfo;
  try {
    assertOrdinaryUserToken(launch.createdToken, "restricted child token");
    tokenInfo = processTokenInfo(pid);
    processToken = assertOrdinaryUserToken(tokenInfo.token, "launched release process token");
    if (tokenInfo.isAdmin !== false || tokenInfo.isElevated !== false || tokenInfo.integrityLevel !== "Medium") {
      throw new Error(`Launched process token report is not non-admin Medium integrity: ${JSON.stringify(tokenInfo)}`);
    }
    if (launch.sessionId !== undefined && launch.sessionId !== tokenInfo.sessionId) {
      throw new Error(`Launched process session ${tokenInfo.sessionId} differs from launcher session ${launch.sessionId}`);
    }
  } catch (error) {
    if (isProcessAlive(pid)) killProcessTree(pid);
    throw error;
  }

  let target;
  let lastError = "";
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (!isProcessAlive(pid)) {
        throw new Error(
          `Application exited before CDP was ready (pid ${pid}, launcher=${launch.launcher}, ` +
          `fallback=${launch.usedFallback}, token=${JSON.stringify(processToken)})`,
        );
      }
      try {
        const list = await fetchJson(`http://127.0.0.1:${port}/json/list`, 1500);
        const pages = Array.isArray(list) ? list.filter(item => item.type === "page" && item.webSocketDebuggerUrl) : [];
        target = pages.find(item => String(item.url || "").includes("tauri.localhost")) ?? pages[0];
        if (target) break;
      } catch (error) {
        lastError = String(error);
      }
      await sleep(250);
    }
    if (!target) {
      throw new Error(`WebView2 CDP endpoint not available on port ${port} (${lastError})`);
    }
    const cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    return {
      pid,
      port,
      target,
      cdp,
      browserArgs,
      envProfileDir: profileDir,
      launch: {
        launcher: launch.launcher,
        usedFallback: launch.usedFallback === true,
        sessionId: launch.sessionId,
        runnerSessionId: launch.runnerSessionId,
        sessionMatchesRunner: launch.sessionMatchesRunner === true,
      },
      processToken,
      sessionId: tokenInfo.sessionId,
      output: () => ({
        stdout: "",
        stderr: JSON.stringify({ launch: launch.launcher, token: processToken }),
        exited: !isProcessAlive(pid),
        exitCode: null,
      }),
    };
  } catch (error) {
    if (isProcessAlive(pid)) killProcessTree(pid);
    throw error;
  }
}

export async function stopApp(app, closeWindow, options = {}) {
  const isAlive = options.isAlive ?? isProcessAlive;
  const kill = options.kill ?? killProcessTree;
  const startedAt = Date.now();
  const base = pid => ({
    pid: pid ?? null,
    closed: false,
    processExited: false,
    graceful: false,
    posted: false,
    exited: false,
    alreadyExited: false,
    timedOut: false,
    forced: false,
    closeMethod: null,
    durationMs: 0,
  });
  try {
    app?.cdp?.close();
  } catch {
    // ignore
  }
  if (!app || !app.pid) {
    return { ...base(null), closeError: "missing application process id", durationMs: Date.now() - startedAt };
  }
  const pid = app.pid;
  if (!isAlive(pid)) {
    return {
      ...base(pid),
      processExited: true,
      alreadyExited: true,
      reason: "process-not-running-before-close",
      durationMs: Date.now() - startedAt,
    };
  }
  if (typeof closeWindow !== "function") {
    return { ...base(pid), closeError: "closeWindow callback missing", durationMs: Date.now() - startedAt };
  }
  return new Promise(resolve => {
    let finished = false;
    let closeAction = null;
    const finish = extra => {
      if (finished) return;
      finished = true;
      resolve({
        ...base(pid),
        ...(closeAction ? { closeAction } : {}),
        ...extra,
        durationMs: Date.now() - startedAt,
      });
    };
    const cleanupKill = () => {
      let killError = null;
      try {
        kill(pid);
      } catch (error) {
        killError = String(error?.message ?? error);
      }
      return killError;
    };
    const finishNormal = action => finish({
      closed: true,
      processExited: true,
      graceful: true,
      posted: true,
      exited: true,
      alreadyExited: false,
      timedOut: false,
      forced: false,
      closeMethod: "WM_CLOSE",
      processAlive: false,
      exitCode: action.exitCode,
    });
    try {
      closeAction = closeWindow(pid);
    } catch (error) {
      const killError = cleanupKill();
      finish({
        processExited: !isAlive(pid),
        graceful: false,
        posted: false,
        exited: false,
        alreadyExited: false,
        timedOut: false,
        forced: true,
        closeMethod: null,
        reason: "close-window-failed",
        postError: String(error?.message ?? error),
        ...(killError ? { killError } : {}),
      });
      return;
    }
    if (!closeAction || typeof closeAction !== "object") {
      const killError = cleanupKill();
      finish({
        processExited: !isAlive(pid),
        graceful: false,
        posted: false,
        exited: false,
        alreadyExited: false,
        timedOut: false,
        forced: true,
        closeMethod: null,
        reason: "invalid-close-evidence",
        closeError: "closeWindow returned missing or non-object helper evidence",
        ...(killError ? { killError } : {}),
      });
      return;
    }
    if (closeAction.posted !== true) {
      const killError = cleanupKill();
      finish({
        processExited: !isAlive(pid),
        graceful: false,
        posted: false,
        exited: false,
        alreadyExited: closeAction?.alreadyExited === true,
        timedOut: false,
        forced: true,
        closeMethod: null,
        reason: "wm-close-not-posted",
        ...(killError ? { killError } : {}),
      });
      return;
    }
    if (!isNormalHelperClose(closeAction, pid)) {
      const aliveBeforeCleanup = isAlive(pid);
      const killError = aliveBeforeCleanup ? cleanupKill() : null;
      const stillAlive = isAlive(pid);
      const actionTimedOut = closeAction.timedOut === true;
      const actionExited = closeAction.exited === true;
      const exitCodeNumeric = typeof closeAction.exitCode === "number" &&
        Number.isFinite(closeAction.exitCode);
      let reason = "invalid-close-evidence";
      if (actionTimedOut) reason = "close-timeout-forced-termination";
      else if (actionExited && exitCodeNumeric && closeAction.exitCode !== 0) reason = "close-exit-code-nonzero";
      finish({
        processExited: !stillAlive,
        graceful: false,
        posted: true,
        exited: actionExited,
        alreadyExited: closeAction.alreadyExited === true,
        timedOut: actionTimedOut,
        forced: aliveBeforeCleanup || actionTimedOut,
        closeMethod: "WM_CLOSE",
        processAlive: stillAlive,
        ...(exitCodeNumeric ? { exitCode: closeAction.exitCode } : {}),
        reason,
        ...(killError ? { killError } : {}),
      });
      return;
    }
    if (isAlive(pid)) {
      const killError = cleanupKill();
      finish({
        processExited: !isAlive(pid),
        graceful: false,
        posted: true,
        exited: closeAction.exited,
        alreadyExited: false,
        timedOut: false,
        forced: true,
        closeMethod: "WM_CLOSE",
        processAlive: true,
        exitCode: closeAction.exitCode,
        reason: "close-evidence-contradiction",
        ...(killError ? { killError } : {}),
      });
      return;
    }
    finishNormal(closeAction);
  });
}
