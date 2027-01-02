// Normal application shutdown evidence for the Windows runtime checks.
// A normal close requires the original desktop helper to prove that WM_CLOSE
// was posted to the same live process, which then exited within the helper's
// wait with exit code 0 and without timeout or forced termination. The direct
// close result and the nested original helper record must both be truthful and
// agree with each other.

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function isNormalHelperClose(action, expectedPid) {
  if (!action || typeof action !== "object") return false;
  if (hasOwn(action, "error") || hasOwn(action, "closeError")) return false;
  return Number.isInteger(action.pid) && action.pid > 0 &&
    (expectedPid === undefined || action.pid === expectedPid) &&
    action.method === "WM_CLOSE" &&
    action.posted === true &&
    action.alreadyExited === false &&
    action.exited === true &&
    action.timedOut === false &&
    action.processAlive === false &&
    typeof action.exitCode === "number" &&
    Number.isFinite(action.exitCode) &&
    action.exitCode === 0;
}

export function isNormalClose(result) {
  if (!result || typeof result !== "object") return false;
  if (hasOwn(result, "error") || hasOwn(result, "closeError")) return false;
  if (!Number.isInteger(result.pid) || result.pid <= 0) return false;
  if (!(
    result.closed === true &&
    result.graceful === true &&
    result.posted === true &&
    result.exited === true &&
    result.alreadyExited === false &&
    result.timedOut === false &&
    result.forced === false &&
    result.closeMethod === "WM_CLOSE" &&
    result.processAlive === false &&
    result.exitCode === 0
  )) return false;
  const action = result.closeAction;
  if (!isNormalHelperClose(action, result.pid)) return false;
  return result.pid === action.pid &&
    result.posted === action.posted &&
    result.exited === action.exited &&
    result.alreadyExited === action.alreadyExited &&
    result.timedOut === action.timedOut &&
    result.processAlive === action.processAlive &&
    result.exitCode === action.exitCode &&
    result.closeMethod === action.method;
}

export function requireNormalClose(result, label = "application close") {
  if (!isNormalClose(result)) {
    throw new Error(
      `${label} did not complete a normal WM_CLOSE with confirmed process exit: ${JSON.stringify(result)}`,
    );
  }
  return result;
}

export function validateRuntimeCloseEvidence(variant, evidence) {
  if (!evidence || typeof evidence !== "object") {
    throw new Error(`${variant} runtime evidence is missing close records`);
  }
  requireNormalClose(evidence.firstClose, `${variant} runtime initial launch close`);
  requireNormalClose(evidence.secondClose, `${variant} runtime relaunch close`);
  const launches = evidence.launches;
  if (!Array.isArray(launches) || launches.length < 2) {
    throw new Error(`${variant} runtime evidence lacks both initial launch and relaunch records`);
  }
  for (const [index, key] of [[0, "firstClose"], [1, "secondClose"]]) {
    const launchPid = launches[index]?.pid;
    if (!Number.isInteger(launchPid) || launchPid <= 0) {
      throw new Error(`${variant} runtime launch ${index + 1} is missing its process id`);
    }
    if (evidence[key].pid !== launchPid) {
      throw new Error(
        `${variant} runtime ${key} pid ${evidence[key].pid} does not match launch ${index + 1} pid ${launchPid}`,
      );
    }
  }
  return evidence;
}

export const COEXISTENCE_CLOSE_STEPS = [
  "standard-set",
  "native-isolated-set",
  "standard-persisted",
  "native-persisted",
];

export function validateCoexistenceCloseEvidence(evidence) {
  if (!evidence || typeof evidence !== "object") {
    throw new Error("coexistence runtime evidence is missing close records");
  }
  const closes = evidence.closes;
  if (!Array.isArray(closes) || closes.length !== COEXISTENCE_CLOSE_STEPS.length) {
    throw new Error(
      `coexistence runtime evidence must record all ${COEXISTENCE_CLOSE_STEPS.length} normal WM_CLOSE exits`,
    );
  }
  const steps = closes.map(entry => entry?.step);
  if (JSON.stringify(steps) !== JSON.stringify(COEXISTENCE_CLOSE_STEPS)) {
    throw new Error(
      `coexistence runtime close steps mismatch: got ${JSON.stringify(steps)}, expected ${JSON.stringify(COEXISTENCE_CLOSE_STEPS)}`,
    );
  }
  for (let index = 0; index < closes.length; index += 1) {
    requireNormalClose(closes[index], `coexistence ${COEXISTENCE_CLOSE_STEPS[index]} close`);
  }
  const launches = evidence.launches;
  if (!Array.isArray(launches) || launches.length !== COEXISTENCE_CLOSE_STEPS.length) {
    throw new Error(
      `coexistence runtime evidence must record all ${COEXISTENCE_CLOSE_STEPS.length} launches with process ids`,
    );
  }
  for (let index = 0; index < launches.length; index += 1) {
    const launchPid = launches[index]?.pid;
    if (!Number.isInteger(launchPid) || launchPid <= 0) {
      throw new Error(`coexistence launch ${index + 1} is missing its process id`);
    }
    if (closes[index].pid !== launchPid) {
      throw new Error(
        `coexistence ${closes[index].step} pid ${closes[index].pid} does not match launch ${index + 1} pid ${launchPid}`,
      );
    }
  }
  return evidence;
}
