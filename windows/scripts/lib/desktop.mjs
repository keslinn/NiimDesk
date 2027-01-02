// Thin wrapper around windows/scripts/desktop-ui.ps1 for external UIA/Win32
// checks on the Windows runner. Never invoked by the shipped application.

import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DESKTOP_SCRIPT = resolve(HERE, "..", "desktop-ui.ps1");

export function desktopAction(action, options = {}) {
  if (process.platform !== "win32") {
    throw new Error(`Windows desktop action "${action}" requires Windows`);
  }
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy", "Bypass",
    "-File", DESKTOP_SCRIPT,
    "-Action", action,
  ];
  if (options.processId !== undefined) args.push("-ProcessId", String(options.processId));
  if (options.baseline !== undefined) args.push("-Baseline", String(options.baseline));
  if (options.timeoutSeconds !== undefined) args.push("-TimeoutSeconds", String(options.timeoutSeconds));
  if (options.expectedTitle !== undefined) args.push("-ExpectedTitle", String(options.expectedTitle));
  if (options.exePath !== undefined) args.push("-ExePath", String(options.exePath));
  if (options.workingDirectory !== undefined) args.push("-WorkingDirectory", String(options.workingDirectory));
  if (options.environmentJson !== undefined) args.push("-EnvironmentJson", String(options.environmentJson));
  const result = spawnSync("powershell.exe", args, {
    encoding: "utf8",
    timeout: (options.timeoutSeconds ?? 30) * 1000 + 15000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  const lines = (result.stdout ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : "";
  let parsed;
  try {
    parsed = last ? JSON.parse(last) : null;
  } catch (error) {
    throw new Error(`desktop-ui.ps1 ${action} returned invalid JSON: ${last}\n${result.stderr ?? ""}`);
  }
  if (parsed && parsed.error) throw new Error(`desktop-ui.ps1 ${action}: ${parsed.error}`);
  if (result.status !== 0) {
    throw new Error(`desktop-ui.ps1 ${action} failed (exit ${result.status}): ${last}\n${result.stderr ?? ""}`);
  }
  return parsed;
}

export function listWindows() {
  const parsed = desktopAction("list-windows");
  return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
}

export function windowsForProcess(processId) {
  const parsed = desktopAction("window-info", { processId });
  return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
}

export function serialPorts() {
  const parsed = desktopAction("serial-ports");
  return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
}

export function environmentInfo() {
  return desktopAction("environment");
}

export function closeWindow(processId, timeoutSeconds = 10) {
  return desktopAction("close-window", { processId, timeoutSeconds });
}

export function launchNonAdmin({ exePath, workingDirectory, env = {} }) {
  return desktopAction("launch-nonadmin", {
    exePath,
    workingDirectory,
    environmentJson: JSON.stringify(env),
    timeoutSeconds: 45,
  });
}

export function processTokenInfo(processId) {
  return desktopAction("token-info", { processId });
}

export function waitAndCancelChooser({ baseline, timeoutSeconds = 20, processId }) {
  if (!processId) throw new Error("waitAndCancelChooser requires the launched app process id");
  return desktopAction("wait-cancel-chooser", {
    baseline: baseline.join(","),
    timeoutSeconds,
    processId,
  });
}

export function assertOrdinaryUserToken(token, label = "child process") {
  if (!token) {
    throw new Error(`${label} token evidence is missing; refusing to verify without a non-admin token`);
  }
  if (token.isAdmin === true || token.adminGroupEnabled === true) {
    throw new Error(`${label} token has an active Administrators group; refusing to run as administrator`);
  }
  if (token.isElevated === true) {
    throw new Error(`${label} token is elevated; refusing to run an elevated check`);
  }
  if (token.integrityLevel !== "Medium") {
    throw new Error(`${label} token integrity is ${token.integrityLevel}; expected Medium ordinary-user integrity`);
  }
  const elevationType = token.elevationTypeName ?? "";
  if (elevationType === "Full") {
    throw new Error(`${label} token elevation type is Full; expected a non-elevated token`);
  }
  return token;
}

export function buildExecutionEvidence(environment, app, label = "launched release process") {
  if (!environment || environment.userInteractive !== true) {
    throw new Error("Windows runner is not in an interactive session; refusing ordinary-user UI verification");
  }
  if (!Number.isInteger(environment.sessionId) || environment.sessionId <= 0) {
    throw new Error(`Windows runner session is not interactive: ${JSON.stringify(environment.sessionId)}`);
  }
  const token = assertOrdinaryUserToken(app.processToken, label);
  if (!Number.isInteger(app.sessionId) || app.sessionId <= 0) {
    throw new Error(`${label} has no interactive session id: ${JSON.stringify(app.sessionId)}`);
  }
  if (app.sessionId !== environment.sessionId) {
    throw new Error(`${label} session ${app.sessionId} does not match runner session ${environment.sessionId}`);
  }
  return {
    launcher: app.launch?.launcher ?? "safer-normal-user-restricted-token",
    usedFallback: app.launch?.usedFallback === true,
    verifiedNonAdmin: true,
    interactiveSession: true,
    runnerSessionId: environment.sessionId,
    sessionId: app.sessionId,
    userInteractive: true,
    runnerIsAdmin: environment.isAdmin === true,
    token: {
      isAdmin: token.isAdmin === true,
      adminGroupPresent: token.adminGroupPresent === true,
      adminGroupEnabled: token.adminGroupEnabled === true,
      isElevated: token.isElevated === true,
      integrityLevel: token.integrityLevel,
      elevationType: elevationTypeName(token),
      userSid: token.userSid ?? "",
    },
  };
}

function elevationTypeName(token) {
  return token.elevationTypeName ?? String(token.elevationType ?? "");
}
