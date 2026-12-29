import { describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLD,
  DEFAULT_THRESHOLD_RED,
  MAX_THRESHOLD,
  MIN_THRESHOLD,
  defaultThresholdSelection,
  initialThresholdSelection,
  isSupportedThreshold,
  persistThresholdValue,
  selectThresholdValue,
  setThresholdValue,
  toggleThresholdLock,
} from "$/utils/threshold_lock";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const readError: StoredPreviewRead = { ok: false, reason: "TEST_READ" };
const neverWrites = () => {
  throw new Error("must not write");
};

describe("threshold values", () => {
  it("uses NiimBlue's 140/100 defaults and accepts the original 1-255 range", () => {
    expect(DEFAULT_THRESHOLD).toBe(140);
    expect(DEFAULT_THRESHOLD_RED).toBe(100);
    expect([MIN_THRESHOLD, MAX_THRESHOLD]).toEqual([1, 255]);
    for (const value of [1, 140, 140.5, 255]) {
      expect(isSupportedThreshold(value), String(value)).toBe(true);
    }
    for (const value of [0, 0.5, 255.5, 256, "140", null, undefined, Number.NaN]) {
      expect(isSupportedThreshold(value), String(value)).toBe(false);
    }
  });

  it("clamps a slider value to the original range without rounding legacy decimals", () => {
    const base = defaultThresholdSelection("threshold");
    expect(setThresholdValue(base, 0).value).toBe(1);
    expect(setThresholdValue(base, 300).value).toBe(255);
    expect(setThresholdValue(base, 140.5).value).toBe(140.5);
    expect(setThresholdValue(base, Number.NaN)).toBe(base);
  });
});

describe("threshold preference", () => {
  it("opens without remembered values", () => {
    expect(defaultThresholdSelection("threshold")).toEqual({
      value: 140,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
    expect(defaultThresholdSelection("thresholdRed")).toMatchObject({
      value: 100,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
    });
    expect(initialThresholdSelection(read({}), "threshold")).toEqual(
      defaultThresholdSelection("threshold"),
    );
    expect(initialThresholdSelection(read({}), "thresholdRed")).toEqual(
      defaultThresholdSelection("thresholdRed"),
    );
  });

  it("restores each original value, including legal decimals, as an independent lock", () => {
    const stored = read({ threshold: 1, thresholdRed: 255 });
    expect(initialThresholdSelection(stored, "threshold")).toMatchObject({
      value: 1,
      locked: true,
      savedValue: 1,
      observation: { kind: "saved", value: 1 },
      failure: null,
    });
    expect(initialThresholdSelection(stored, "thresholdRed")).toMatchObject({
      value: 255,
      locked: true,
      savedValue: 255,
      observation: { kind: "saved", value: 255 },
    });

    const decimal = initialThresholdSelection(read({ threshold: 140.5, thresholdRed: 100.25 }), "thresholdRed");
    expect(decimal).toMatchObject({
      value: 100.25,
      locked: true,
      savedValue: 100.25,
      observation: { kind: "saved", value: 100.25 },
    });
  });

  it("observes a malformed raw value without applying or rewriting it", () => {
    const state = initialThresholdSelection(read({ threshold: 300 }), "threshold");
    expect(state).toMatchObject({
      value: 140,
      locked: false,
      savedValue: undefined,
      observation: { kind: "invalid", value: 300 },
      failure: null,
    });
  });

  it("reports a malformed read, keeps the defaults and never writes", () => {
    const state = initialThresholdSelection(readError, "threshold");
    expect(state).toMatchObject({
      value: 140,
      locked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "TEST_READ" },
    });
    expect(selectThresholdValue(state, "threshold", 150, () => readError, neverWrites))
      .toMatchObject({
        value: 150,
        locked: false,
        observation: { kind: "unknown" },
        failure: { kind: "read", reason: "TEST_READ" },
      });
    expect(toggleThresholdLock(state, "threshold", () => readError, neverWrites))
      .toMatchObject({
        locked: false,
        observation: { kind: "unknown" },
        failure: { kind: "read", reason: "TEST_READ" },
      });
  });

  it("changes an unlocked threshold only for this window", () => {
    const state = initialThresholdSelection(read({ thresholdRed: 70 }), "threshold");
    expect(selectThresholdValue(state, "threshold", 155, neverWrites, neverWrites))
      .toMatchObject({
        value: 155,
        locked: false,
        savedValue: undefined,
        observation: { kind: "none" },
      });
    // Same value is not a change and must not write either.
    expect(persistThresholdValue(state, "threshold", neverWrites, neverWrites)).toBe(state);
  });

  it("writes a locked change into the latest object without touching the red threshold", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialThresholdSelection(read({ threshold: 140, thresholdRed: 70 }), "threshold");
    const latest = { threshold: 120, thresholdRed: 70, density: 5, future: { keep: true } };
    const next = selectThresholdValue(
      state,
      "threshold",
      180,
      () => read(latest),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ threshold: 180, thresholdRed: 70, density: 5, future: { keep: true } }]);
    expect(next).toMatchObject({
      value: 180,
      locked: true,
      savedValue: 180,
      observation: { kind: "saved", value: 180 },
      failure: null,
    });
  });

  it("writes a locked red-threshold change without touching the normal threshold", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialThresholdSelection(read({ threshold: 120, thresholdRed: 70 }), "thresholdRed");
    const next = selectThresholdValue(
      state,
      "thresholdRed",
      60.5,
      () => read({ threshold: 112, thresholdRed: 70, postProcess: "threshold_rb" }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ threshold: 112, thresholdRed: 60.5, postProcess: "threshold_rb" }]);
    expect(next).toMatchObject({ value: 60.5, locked: true, savedValue: 60.5 });
  });

  it("keeps the current value but reports a failed locked write", () => {
    const state = initialThresholdSelection(read({ threshold: 140 }), "threshold");
    const next = selectThresholdValue(
      state,
      "threshold",
      180,
      () => read({ threshold: 140, thresholdRed: 70, future: { keep: true } }),
      () => {
        throw new Error("TEST_STORAGE_WRITE");
      },
    );
    expect(next).toMatchObject({
      value: 180,
      locked: true,
      savedValue: 140,
      observation: { kind: "saved", value: 140 },
      failure: { kind: "write", action: "save", reason: "Error: TEST_STORAGE_WRITE" },
    });
  });

  it("keeps the current value, lock and prior preference when the latest storage is unreadable", () => {
    const state = initialThresholdSelection(read({ threshold: 140 }), "threshold");
    const next = selectThresholdValue(state, "threshold", 180, () => readError, neverWrites);
    expect(next).toMatchObject({
      value: 180,
      locked: true,
      savedValue: 140,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "TEST_READ" },
    });
  });

  it("unlocks only its own threshold and keeps the current value for this print", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialThresholdSelection(read({ threshold: 180, thresholdRed: 70 }), "threshold");
    const next = toggleThresholdLock(
      state,
      "threshold",
      () => read({ threshold: 180, thresholdRed: 70, density: 4, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ thresholdRed: 70, density: 4, future: { keep: true } }]);
    expect(next).toMatchObject({
      value: 180,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
  });

  it("keeps the lock and previous preference when unlocking fails", () => {
    const state = initialThresholdSelection(read({ threshold: 180 }), "threshold");
    const next = toggleThresholdLock(
      state,
      "threshold",
      () => read({ threshold: 160 }),
      () => {
        throw new Error("TEST_STORAGE_WRITE");
      },
    );
    expect(next).toMatchObject({
      value: 180,
      locked: true,
      savedValue: 160,
      observation: { kind: "saved", value: 160 },
      failure: { kind: "write", action: "unlock", reason: "Error: TEST_STORAGE_WRITE" },
    });
  });

  it("locks the current temporary value and preserves the other threshold", () => {
    const writes: StoredPreviewProps[] = [];
    const state = setThresholdValue(
      initialThresholdSelection(read({}), "thresholdRed"),
      150,
    );
    const next = toggleThresholdLock(
      state,
      "thresholdRed",
      () => read({ threshold: 120, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ threshold: 120, future: { keep: true }, thresholdRed: 150 }]);
    expect(next).toMatchObject({
      value: 150,
      locked: true,
      savedValue: 150,
      observation: { kind: "saved", value: 150 },
    });
  });

  it("persists a locked slider change only when the stored value really differs", () => {
    const state = initialThresholdSelection(read({ threshold: 180 }), "threshold");
    const same = selectThresholdValue(state, "threshold", 180, neverWrites, neverWrites);
    expect(same).toBe(state);
  });
});
