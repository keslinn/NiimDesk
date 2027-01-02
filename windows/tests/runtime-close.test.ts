// @vitest-environment node
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { stopApp } from "../scripts/lib/cdp.mjs";
import {
  COEXISTENCE_CLOSE_STEPS, isNormalClose, isNormalHelperClose, requireNormalClose,
  validateCoexistenceCloseEvidence, validateRuntimeCloseEvidence,
} from "../scripts/lib/close-evidence.mjs";

function normalHelper(pid: number, extra: Record<string, unknown> = {}) {
  return {
    method: "WM_CLOSE",
    pid,
    posted: true,
    exited: true,
    alreadyExited: false,
    timedOut: false,
    processAlive: false,
    exitCode: 0,
    ...extra,
  };
}

function normalClose(pid: number, extra: Record<string, unknown> = {}) {
  return {
    pid,
    closed: true,
    graceful: true,
    posted: true,
    exited: true,
    alreadyExited: false,
    timedOut: false,
    forced: false,
    closeMethod: "WM_CLOSE",
    processAlive: false,
    exitCode: 0,
    closeAction: normalHelper(pid),
    durationMs: 25,
    ...extra,
  };
}

describe("normal WM_CLOSE shutdown evidence", () => {
  it("accepts only a successful WM_CLOSE post followed by real process exit with code 0", async () => {
    let alive = true;
    let killed = false;
    const action = normalHelper(4242);
    const result = await stopApp(
      { pid: 4242, cdp: null },
      () => {
        alive = false;
        return action;
      },
      {
        timeoutMs: 500,
        pollIntervalMs: 10,
        isAlive: () => alive,
        kill: () => { killed = true; alive = false; },
      },
    );
    expect(killed).toBe(false);
    expect(result).toMatchObject({
      pid: 4242, closed: true, graceful: true, posted: true, exited: true,
      alreadyExited: false, timedOut: false, forced: false, closeMethod: "WM_CLOSE",
      processAlive: false, exitCode: 0, closeAction: action,
    });
    expect(isNormalClose(result)).toBe(true);
    expect(requireNormalClose(result)).toBe(result);
  });

  it("rejects an already dead process id instead of treating it as a clean close", async () => {
    let killed = false;
    const result = await stopApp(
      { pid: 99, cdp: null },
      () => ({ method: "WM_CLOSE", posted: false, exited: false, alreadyExited: true, timedOut: false }),
      { timeoutMs: 200, pollIntervalMs: 10, isAlive: () => false, kill: () => { killed = true; } },
    );
    expect(killed).toBe(false);
    expect(result).toMatchObject({
      pid: 99, closed: false, processExited: true, graceful: false, posted: false, exited: false,
      alreadyExited: true, timedOut: false, forced: false,
    });
    expect(isNormalClose(result)).toBe(false);
    expect(() => requireNormalClose(result, "already dead")).toThrow(/normal WM_CLOSE/);
  });

  it("rejects a failed WM_CLOSE post even if the process is terminated for cleanup", async () => {
    let alive = true;
    let killed = false;
    let calls = 0;
    const result = await stopApp(
      { pid: 321, cdp: null },
      () => {
        calls += 1;
        return { method: "WM_CLOSE", posted: false, exited: false, alreadyExited: false, timedOut: false, processAlive: true };
      },
      {
        timeoutMs: 500,
        pollIntervalMs: 10,
        isAlive: () => alive,
        kill: () => { killed = true; alive = false; },
      },
    );
    expect(calls).toBe(1);
    expect(killed).toBe(true);
    expect(result).toMatchObject({
      closed: false, processExited: true, graceful: false, posted: false, exited: false,
      timedOut: false, forced: true, closeMethod: null, reason: "wm-close-not-posted",
    });
    expect(isNormalClose(result)).toBe(false);
    expect(() => requireNormalClose(result, "failed post")).toThrow(/normal WM_CLOSE/);
  });

  it("rejects a hung process that only exits after timeout and forced termination", async () => {
    let alive = true;
    let killed = false;
    const result = await stopApp(
      { pid: 555, cdp: null },
      () => normalHelper(555, {
        posted: true, exited: false, alreadyExited: false, timedOut: true,
        processAlive: true, exitCode: null,
      }),
      {
        timeoutMs: 50,
        pollIntervalMs: 5,
        isAlive: () => alive,
        kill: () => { killed = true; alive = false; },
      },
    );
    expect(killed).toBe(true);
    expect(result).toMatchObject({
      closed: false, processExited: true, graceful: false, posted: true, exited: false,
      alreadyExited: false, timedOut: true, forced: true,
      closeMethod: "WM_CLOSE", reason: "close-timeout-forced-termination",
    });
    expect(isNormalClose(result)).toBe(false);
    expect(() => requireNormalClose(result, "hung app")).toThrow(/normal WM_CLOSE/);
  });

  it("rejects a helper timeout followed by process disappearance without polling override", async () => {
    let alive = true;
    let killed = false;
    const result = await stopApp(
      { pid: 606, cdp: null },
      () => {
        const action = normalHelper(606, {
          posted: true, exited: false, timedOut: true, processAlive: false, exitCode: null,
        });
        alive = false;
        return action;
      },
      {
        timeoutMs: 500,
        pollIntervalMs: 10,
        isAlive: () => alive,
        kill: () => { killed = true; alive = false; },
      },
    );
    expect(killed).toBe(false);
    expect(result).toMatchObject({
      closed: false, processExited: true, graceful: false, posted: true, exited: false,
      alreadyExited: false, timedOut: true, forced: true,
      closeMethod: "WM_CLOSE", reason: "close-timeout-forced-termination",
    });
    expect(isNormalClose(result)).toBe(false);
    expect(() => requireNormalClose(result, "timeout then exit")).toThrow(/normal WM_CLOSE/);
  });

  it("rejects an abnormal nonzero exit code even though WM_CLOSE exited the process", async () => {
    let alive = true;
    let killed = false;
    const action = normalHelper(707, { exitCode: 17 });
    const result = await stopApp(
      { pid: 707, cdp: null },
      () => {
        alive = false;
        return action;
      },
      {
        timeoutMs: 500,
        pollIntervalMs: 10,
        isAlive: () => alive,
        kill: () => { killed = true; alive = false; },
      },
    );
    expect(killed).toBe(false);
    expect(result).toMatchObject({
      closed: false, processExited: true, graceful: false, posted: true, exited: true,
      alreadyExited: false, timedOut: false, forced: false,
      closeMethod: "WM_CLOSE", exitCode: 17, reason: "close-exit-code-nonzero",
      closeAction: action,
    });
    expect(isNormalClose(result)).toBe(false);
    expect(() => requireNormalClose(result, "exit 17")).toThrow(/normal WM_CLOSE/);
  });

  it("replays the timeout and forced termination path against an independent child process", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", reject);
    });
    try {
      const result = await stopApp(
        { pid: child.pid, cdp: null },
        () => normalHelper(child.pid!, {
          posted: true, exited: false, timedOut: true, processAlive: true, exitCode: null,
        }),
        {
          timeoutMs: 150,
          pollIntervalMs: 20,
          kill: pid => {
            try { process.kill(pid, "SIGKILL"); } catch { /* already exited */ }
          },
        },
      );
      expect(result.graceful).toBe(false);
      expect(result.timedOut).toBe(true);
      expect(result.forced).toBe(true);
      expect(isNormalClose(result)).toBe(false);
      expect(() => requireNormalClose(result)).toThrow(/normal WM_CLOSE/);
    } finally {
      try { process.kill(child.pid!, "SIGKILL"); } catch { /* already exited */ }
    }
  });

  it("rejects absent, null and contradictory helper close evidence", async () => {
    const missingFields = normalHelper(808) as Record<string, unknown>;
    delete missingFields.processAlive;
    delete missingFields.exitCode;
    const wrongMethod = normalHelper(808, { method: "SendMessage" });
    const cases: Array<[string, unknown]> = [
      ["null", null],
      ["missing fields", missingFields],
      ["null exit code", normalHelper(808, { exitCode: null })],
      ["string exit code", normalHelper(808, { exitCode: "0" })],
      ["nonzero exit code", normalHelper(808, { exitCode: 17 })],
      ["wrong pid", normalHelper(809)],
      ["wrong method", wrongMethod],
      ["error entry", normalHelper(808, { error: "helper failed" })],
      ["process still alive", normalHelper(808, { processAlive: true })],
      ["already exited flag", normalHelper(808, { alreadyExited: true, posted: false })],
    ];
    for (const [name, action] of cases) {
      let alive = true;
      let killed = false;
      const result = await stopApp(
        { pid: 808, cdp: null },
        () => action as any,
        {
          timeoutMs: 200,
          pollIntervalMs: 10,
          isAlive: () => alive,
          kill: () => { killed = true; alive = false; },
        },
      );
      expect(killed, name).toBe(true);
      expect(isNormalClose(result), name).toBe(false);
      expect(() => requireNormalClose(result, name), name).toThrow(/normal WM_CLOSE/);
    }

    let alive = true;
    const contradictory = await stopApp(
      { pid: 909, cdp: null },
      () => normalHelper(909),
      {
        timeoutMs: 200,
        pollIntervalMs: 10,
        isAlive: () => alive,
        kill: () => { alive = false; },
      },
    );
    expect(contradictory).toMatchObject({
      closed: false, graceful: false, forced: true, closeMethod: "WM_CLOSE",
      reason: "close-evidence-contradiction",
    });
    expect(isNormalClose(contradictory)).toBe(false);
    expect(() => requireNormalClose(contradictory, "contradiction")).toThrow(/normal WM_CLOSE/);
  });

  it("rejects missing process ids and close callback failures", async () => {
    const missing = await stopApp({ pid: 0 }, () => ({ posted: true, exited: true }));
    expect(missing).toMatchObject({ closed: false, graceful: false, pid: null });
    expect(isNormalClose(missing)).toBe(false);

    let alive = true;
    const failed = await stopApp(
      { pid: 777 },
      () => { throw new Error("desktop helper failed"); },
      { timeoutMs: 200, pollIntervalMs: 10, isAlive: () => alive, kill: () => { alive = false; } },
    );
    expect(failed).toMatchObject({
      closed: false, processExited: true, graceful: false, posted: false, exited: false, forced: true,
      closeMethod: null, reason: "close-window-failed",
    });
    expect(() => requireNormalClose(failed)).toThrow(/normal WM_CLOSE/);
  });

  it("requires initial and relaunch normal close evidence for both runtime variants", () => {
    expect(isNormalHelperClose(normalHelper(1))).toBe(true);
    expect(isNormalHelperClose(normalHelper(1, { exitCode: 17 }))).toBe(false);
    expect(isNormalHelperClose(normalHelper(1, { exitCode: null }))).toBe(false);
    expect(isNormalHelperClose(normalHelper(1, { timedOut: true }))).toBe(false);
    expect(isNormalHelperClose(normalHelper(1, { processAlive: true }))).toBe(false);
    expect(isNormalHelperClose(normalHelper(1), 2)).toBe(false);
    for (const variant of ["standard", "native"]) {
      const evidence = {
        variant,
        firstClose: normalClose(101),
        secondClose: normalClose(202),
        launches: [{ pid: 101 }, { pid: 202 }],
      };
      expect(validateRuntimeCloseEvidence(variant, evidence)).toBe(evidence);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, firstClose: normalClose(101, { timedOut: true }) }))
        .toThrow(/initial launch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, secondClose: normalClose(202, { forced: true }) }))
        .toThrow(/relaunch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, secondClose: normalClose(202, { alreadyExited: true }) }))
        .toThrow(/relaunch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, secondClose: normalClose(202, { posted: false }) }))
        .toThrow(/relaunch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, secondClose: normalClose(202, { exitCode: 17 }) }))
        .toThrow(/relaunch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, firstClose: { ...normalClose(101), closeAction: undefined } }))
        .toThrow(/initial launch close/);
      expect(() => validateRuntimeCloseEvidence(variant, {
        ...evidence,
        secondClose: { ...normalClose(202), closeAction: normalHelper(202, { exitCode: 17 }) },
      })).toThrow(/relaunch close/);
      expect(() => validateRuntimeCloseEvidence(variant, {
        ...evidence,
        firstClose: { ...normalClose(101), closeAction: normalHelper(999) },
      })).toThrow(/initial launch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, firstClose: normalClose(101, { processAlive: true }) }))
        .toThrow(/initial launch close/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, secondClose: normalClose(999) }))
        .toThrow(/does not match launch 2 pid/);
      expect(() => validateRuntimeCloseEvidence(variant, { ...evidence, launches: [{ pid: 101 }] }))
        .toThrow(/initial launch and relaunch/);
    }
  });

  it("requires all four coexistence exits to be normal WM_CLOSE exits paired with launches", () => {
    const pids = [301, 302, 303, 304];
    const evidence = {
      closes: COEXISTENCE_CLOSE_STEPS.map((step, index) => ({ step, ...normalClose(pids[index]) })),
      launches: pids.map(pid => ({ pid, info: { protocol: "https:" } })),
    };
    expect(validateCoexistenceCloseEvidence(evidence)).toBe(evidence);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence, closes: evidence.closes.slice(0, 3),
    })).toThrow(/all 4 normal WM_CLOSE exits/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      closes: evidence.closes.map((entry, index) => index === 2 ? { ...entry, forced: true } : entry),
    })).toThrow(/standard-persisted close/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      closes: evidence.closes.map((entry, index) => index === 3 ? { ...entry, timedOut: true } : entry),
    })).toThrow(/native-persisted close/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      closes: evidence.closes.map((entry, index) => index === 0 ? { ...entry, exitCode: 17 } : entry),
    })).toThrow(/standard-set close/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      closes: evidence.closes.map((entry, index) => index === 1
        ? { ...entry, closeAction: normalHelper(pids[1], { exitCode: 17 }) }
        : entry),
    })).toThrow(/native-isolated-set close/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      closes: evidence.closes.map((entry, index) => index === 2 ? { ...entry, closeAction: undefined } : entry),
    })).toThrow(/standard-persisted close/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      closes: [evidence.closes[1], evidence.closes[0], evidence.closes[2], evidence.closes[3]],
    })).toThrow(/close steps mismatch/);
    expect(() => validateCoexistenceCloseEvidence({
      ...evidence,
      launches: evidence.launches.map((launch, index) => index === 1 ? { ...launch, pid: 999 } : launch),
    })).toThrow(/does not match launch 2/);
  });
});
