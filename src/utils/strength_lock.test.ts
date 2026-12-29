import { describe, expect, it } from "vitest";
import {
  DEFAULT_STRENGTH,
  MAX_STRENGTH,
  MIN_STRENGTH,
  defaultStrengthSelection,
  formatStrength,
  initialStrengthSelection,
  isSupportedStrength,
  persistStrengthValue,
  selectStrengthValue,
  setStrengthValue,
  strengthStep,
  toggleStrengthLock,
} from "$/utils/strength_lock";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const readError: StoredPreviewRead = { ok: false, reason: "TEST_READ" };
const neverWrites = () => {
  throw new Error("must not write");
};

describe("diffusion strength values", () => {
  it("uses NiimBlue's default 1 and the original 0-1.5 range", () => {
    expect(DEFAULT_STRENGTH).toBe(1);
    expect([MIN_STRENGTH, MAX_STRENGTH]).toEqual([0, 1.5]);
    for (const value of [0, 0.1, 0.25, 1, 1.5]) {
      expect(isSupportedStrength(value), String(value)).toBe(true);
    }
    for (const value of [-0.1, 1.5001, "1", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isSupportedStrength(value), String(value)).toBe(false);
    }
  });

  it("keeps the original 0.1 display/step and shows an off-step legacy value exactly", () => {
    expect([formatStrength(0), strengthStep(0)]).toEqual(["0.0", "0.1"]);
    expect([formatStrength(1), strengthStep(1)]).toEqual(["1.0", "0.1"]);
    expect([formatStrength(1.5), strengthStep(1.5)]).toEqual(["1.5", "0.1"]);
    expect([formatStrength(0.25), strengthStep(0.25)]).toEqual(["0.25", "any"]);
    expect([formatStrength(0.33), strengthStep(0.33)]).toEqual(["0.33", "any"]);
    expect([formatStrength(0.30000000000000004), strengthStep(0.30000000000000004)])
      .toEqual(["0.30000000000000004", "any"]);
  });

  it("clamps a slider value to the original range without rounding legacy decimals", () => {
    const base = defaultStrengthSelection();
    expect(setStrengthValue(base, -1).value).toBe(0);
    expect(setStrengthValue(base, 2).value).toBe(1.5);
    expect(setStrengthValue(base, 0.25).value).toBe(0.25);
    expect(setStrengthValue(base, Number.NaN)).toBe(base);
  });
});

describe("diffusion strength preference", () => {
  it("opens without a remembered strength", () => {
    expect(defaultStrengthSelection()).toEqual({
      value: 1,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
    expect(initialStrengthSelection(read({}))).toEqual(defaultStrengthSelection());
  });

  it("restores 0 and off-step legal legacy values exactly as a lock", () => {
    expect(initialStrengthSelection(read({ strength: 0 }))).toMatchObject({
      value: 0,
      locked: true,
      savedValue: 0,
      observation: { kind: "saved", value: 0 },
    });
    expect(initialStrengthSelection(read({ strength: 0.25 }))).toMatchObject({
      value: 0.25,
      locked: true,
      savedValue: 0.25,
      observation: { kind: "saved", value: 0.25 },
    });
    expect(initialStrengthSelection(read({ strength: 1.5 }))).toMatchObject({
      value: 1.5,
      locked: true,
      savedValue: 1.5,
    });
  });

  it("observes a malformed raw value without applying or rewriting it", () => {
    expect(initialStrengthSelection(read({ strength: 1.6 }))).toMatchObject({
      value: 1,
      locked: false,
      savedValue: undefined,
      observation: { kind: "invalid", value: 1.6 },
      failure: null,
    });
  });

  it("reports a malformed read, keeps the default and never writes", () => {
    const state = initialStrengthSelection(readError);
    expect(state).toMatchObject({
      value: 1,
      locked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "TEST_READ" },
    });
    expect(selectStrengthValue(state, 0.4, () => readError, neverWrites)).toMatchObject({
      value: 0.4,
      locked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "TEST_READ" },
    });
    expect(toggleStrengthLock(state, () => readError, neverWrites)).toMatchObject({
      locked: false,
      failure: { kind: "read", reason: "TEST_READ" },
    });
  });

  it("changes an unlocked strength only for this window", () => {
    const state = initialStrengthSelection(read({ threshold: 120 }));
    expect(selectStrengthValue(state, 0.6, neverWrites, neverWrites)).toMatchObject({
      value: 0.6,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
    });
    expect(persistStrengthValue(state, neverWrites, neverWrites)).toBe(state);
  });

  it("writes a locked change into the latest object without touching other fields", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialStrengthSelection(read({ strength: 1 }));
    const latest = {
      strength: 1,
      threshold: 120,
      thresholdRed: 70,
      serpentine: false,
      density: 5,
      future: { keep: true },
    };
    const next = selectStrengthValue(state, 0.3, () => read(latest), props => writes.push(props));
    expect(writes).toEqual([{ ...latest, strength: 0.3 }]);
    expect(next).toMatchObject({
      value: 0.3,
      locked: true,
      savedValue: 0.3,
      observation: { kind: "saved", value: 0.3 },
      failure: null,
    });
  });

  it("keeps the current value but reports a failed locked write", () => {
    const state = initialStrengthSelection(read({ strength: 1 }));
    const next = selectStrengthValue(
      state,
      0.4,
      () => read({ strength: 1, threshold: 120 }),
      () => {
        throw new Error("TEST_STORAGE_WRITE");
      },
    );
    expect(next).toMatchObject({
      value: 0.4,
      locked: true,
      savedValue: 1,
      observation: { kind: "saved", value: 1 },
      failure: { kind: "write", action: "save", reason: "Error: TEST_STORAGE_WRITE" },
    });
  });

  it("unlocks only strength and keeps the current value for this print", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialStrengthSelection(read({ strength: 0.4 }));
    const latest = {
      strength: 0.4,
      threshold: 120,
      thresholdRed: 70,
      serpentine: false,
      density: 4,
      future: { keep: true },
    };
    const next = toggleStrengthLock(state, () => read(latest), props => writes.push(props));
    expect(writes).toEqual([{
      threshold: 120,
      thresholdRed: 70,
      serpentine: false,
      density: 4,
      future: { keep: true },
    }]);
    expect(next).toMatchObject({
      value: 0.4,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
  });

  it("keeps the lock and prior preference when unlocking fails", () => {
    const state = initialStrengthSelection(read({ strength: 0.4 }));
    const next = toggleStrengthLock(
      state,
      () => read({ strength: 0.8 }),
      () => {
        throw new Error("TEST_STORAGE_UNLOCK");
      },
    );
    expect(next).toMatchObject({
      value: 0.4,
      locked: true,
      savedValue: 0.8,
      observation: { kind: "saved", value: 0.8 },
      failure: { kind: "write", action: "unlock", reason: "Error: TEST_STORAGE_UNLOCK" },
    });
  });

  it("locks zero as a real value rather than treating it as missing", () => {
    const writes: StoredPreviewProps[] = [];
    const state = setStrengthValue(defaultStrengthSelection(), 0);
    const next = toggleStrengthLock(
      state,
      () => read({ threshold: 120, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ threshold: 120, future: { keep: true }, strength: 0 }]);
    expect(next).toMatchObject({
      value: 0,
      locked: true,
      savedValue: 0,
      observation: { kind: "saved", value: 0 },
    });
  });

  it("locks the current temporary value and preserves every other field", () => {
    const writes: StoredPreviewProps[] = [];
    const state = setStrengthValue(defaultStrengthSelection(), 0.25);
    const next = toggleStrengthLock(
      state,
      () => read({ postProcess: "stucki", threshold: 120, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{
      postProcess: "stucki",
      threshold: 120,
      future: { keep: true },
      strength: 0.25,
    }]);
    expect(next).toMatchObject({ value: 0.25, locked: true, savedValue: 0.25 });
  });
});
