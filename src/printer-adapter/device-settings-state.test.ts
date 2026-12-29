import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DeviceSettingsSnapshot } from "./device";
import type { AutoShutdownDelay, SettingWriteOutcome } from "./protocol";
import {
  applySettingWriteOutcome,
  deviceSettingValuesFromSnapshot,
  invalidateSettingValue,
  parseDeviceSettingsSnapshot,
  withSettingValue,
} from "./device-settings-state";

const guard = {
  operation: "setting-write" as const,
  sessionId: "session-1",
  sessionRevision: 1,
  token: "token-1",
};

const snapshot = (values: {
  powerSound?: boolean;
  connectionSound?: boolean;
  autoShutdownTime?: AutoShutdownDelay;
} = {}): DeviceSettingsSnapshot =>
  parseDeviceSettingsSnapshot({
    connected: true,
    stale: false,
    sessionRevision: 1,
    values,
  }).snapshot;

describe("printer-adapter device settings snapshot", () => {
  it("keeps its boundary free of SDK, UI, store and locale imports", () => {
    const source = readFileSync(new URL("./device-settings-state.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map(match => match[1]).sort();
    expect(imports).toEqual(["./device", "./protocol"]);
    expect(source).not.toMatch(/@mmote|svelte|\$\//);
  });

  it("keeps absent fields unread distinct from a real false value", () => {
    const empty = parseDeviceSettingsSnapshot({
      connected: true,
      stale: false,
      sessionRevision: 4,
    });
    expect(empty.sessionValid).toBe(true);
    expect(empty.sessionRevision).toBe(4);
    for (const value of [
      empty.snapshot.powerSound,
      empty.snapshot.connectionSound,
      empty.snapshot.autoShutdownTime,
    ]) {
      expect(value).toEqual({
        known: false,
        source: "device",
        reason: "unread",
        stale: false,
      });
    }

    const known = snapshot({
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: "45-or-60-minutes",
    });
    expect(known.powerSound).toEqual({
      known: true,
      value: false,
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(known.connectionSound).toMatchObject({ known: true, value: true });
    expect(known.autoShutdownTime).toEqual({
      known: true,
      value: "45-or-60-minutes",
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(deviceSettingValuesFromSnapshot(known)).toEqual({
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: "45-or-60-minutes",
    });
  });

  it("drops values on disconnect/stale and marks unconfirmed fields distinctly", () => {
    const values = {
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: "15-minutes" as const,
    };
    const disconnected = parseDeviceSettingsSnapshot({
      connected: false,
      stale: false,
      sessionRevision: 2,
      values,
    });
    expect(disconnected.sessionValid).toBe(false);
    for (const value of [
      disconnected.snapshot.powerSound,
      disconnected.snapshot.connectionSound,
      disconnected.snapshot.autoShutdownTime,
    ]) {
      expect(value).toMatchObject({ known: false, reason: "unread", stale: false });
    }

    const stale = parseDeviceSettingsSnapshot({
      connected: true,
      stale: true,
      sessionRevision: 2,
      values,
    });
    expect(stale.snapshot.powerSound).toMatchObject({
      known: false,
      reason: "refresh-failed",
      stale: true,
    });

    const unconfirmed = parseDeviceSettingsSnapshot({
      connected: true,
      stale: false,
      sessionRevision: 2,
      values,
      unconfirmed: ["connectionSound"],
    });
    expect(unconfirmed.snapshot.powerSound).toMatchObject({ known: true, value: true });
    expect(unconfirmed.snapshot.connectionSound).toEqual({
      known: false,
      source: "device",
      reason: "write-unconfirmed",
      stale: false,
    });
    expect(unconfirmed.snapshot.autoShutdownTime).toMatchObject({ known: true });

    const resetUnknown = parseDeviceSettingsSnapshot({
      connected: true,
      stale: false,
      sessionRevision: 2,
      values,
      unconfirmed: ["reset"],
    });
    for (const value of [
      resetUnknown.snapshot.powerSound,
      resetUnknown.snapshot.connectionSound,
      resetUnknown.snapshot.autoShutdownTime,
    ]) {
      expect(value).toMatchObject({ known: false, reason: "write-unconfirmed" });
    }
  });

  it("updates, invalidates and applies protocol outcomes without touching unrelated values", () => {
    const base = snapshot({
      powerSound: false,
      connectionSound: true,
      autoShutdownTime: "30-minutes",
    });
    const updated = withSettingValue(base, "powerSound", true);
    expect(updated.powerSound).toMatchObject({ known: true, value: true });
    expect(updated.connectionSound).toBe(base.connectionSound);
    expect(updated.autoShutdownTime).toBe(base.autoShutdownTime);

    const invalidOne = invalidateSettingValue(base, "connectionSound", "Timeout");
    expect(invalidOne.powerSound).toBe(base.powerSound);
    expect(invalidOne.autoShutdownTime).toBe(base.autoShutdownTime);
    expect(invalidOne.connectionSound).toEqual({
      known: false,
      source: "device",
      reason: "write-unconfirmed",
      stale: false,
      detail: "Timeout",
    });

    const invalidAll = invalidateSettingValue(base, "reset", "Reset timeout");
    expect(invalidAll.powerSound).toMatchObject({ known: false, reason: "write-unconfirmed" });
    expect(invalidAll.connectionSound).toMatchObject({ known: false, reason: "write-unconfirmed" });
    expect(invalidAll.autoShutdownTime).toMatchObject({ known: false, reason: "write-unconfirmed" });

    const confirmedAuto: SettingWriteOutcome = {
      field: "autoShutdownTime",
      guard,
      status: "confirmed",
      boundary: "write-started",
      value: "60-minutes-or-never",
    };
    const afterConfirm = applySettingWriteOutcome(base, confirmedAuto);
    expect(afterConfirm.autoShutdownTime).toEqual({
      known: true,
      value: "60-minutes-or-never",
      source: "device",
      confirmed: true,
      stale: false,
    });
    expect(afterConfirm.powerSound).toBe(base.powerSound);

    const confirmedReset: SettingWriteOutcome = {
      field: "reset",
      guard,
      status: "confirmed",
      boundary: "write-started",
    };
    const afterReset = applySettingWriteOutcome(base, confirmedReset);
    expect(deviceSettingValuesFromSnapshot(afterReset)).toEqual({});
    expect(afterReset.powerSound).toMatchObject({ known: false, reason: "unread" });

    const rejected: SettingWriteOutcome = {
      field: "powerSound",
      guard,
      status: "explicitly-rejected",
      boundary: "write-started",
      error: { kind: "explicit-rejection", detail: "Feature not supported", writeStarted: true },
    };
    expect(applySettingWriteOutcome(base, rejected)).toBe(base);

    const notSubmitted: SettingWriteOutcome = {
      field: "connectionSound",
      guard,
      status: "not-submitted",
      boundary: "not-submitted",
    };
    expect(applySettingWriteOutcome(base, notSubmitted)).toBe(base);

    const unconfirmed: SettingWriteOutcome = {
      field: "connectionSound",
      guard,
      status: "unconfirmed",
      boundary: "write-started",
      error: { kind: "timeout", detail: "Timeout waiting response", writeStarted: true },
    };
    const afterUnconfirmed = applySettingWriteOutcome(base, unconfirmed);
    expect(afterUnconfirmed.powerSound).toBe(base.powerSound);
    expect(afterUnconfirmed.autoShutdownTime).toBe(base.autoShutdownTime);
    expect(afterUnconfirmed.connectionSound).toMatchObject({
      known: false,
      reason: "write-unconfirmed",
      detail: "Timeout waiting response",
    });

    const unconfirmedReset: SettingWriteOutcome = {
      field: "reset",
      guard,
      status: "unconfirmed",
      boundary: "write-started",
      error: { kind: "timeout", detail: "Reset timeout", writeStarted: true },
    };
    const afterUnknownReset = applySettingWriteOutcome(base, unconfirmedReset);
    expect(deviceSettingValuesFromSnapshot(afterUnknownReset)).toEqual({});
    expect(afterUnknownReset.powerSound).toMatchObject({ reason: "write-unconfirmed" });
  });
});
