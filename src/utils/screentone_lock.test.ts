import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCREENTONE_ANGLE,
  DEFAULT_SCREENTONE_DOT_SIZE,
  SCREENTONE_ANGLE_MAX,
  SCREENTONE_ANGLE_MIN,
  SCREENTONE_DOT_SIZE_MAX,
  SCREENTONE_DOT_SIZE_MIN,
  defaultScreentoneSelection,
  formatScreentoneValue,
  initialScreentoneSelection,
  isSupportedScreentone,
  persistScreentoneValue,
  screentoneStep,
  selectScreentoneValue,
  setScreentoneValue,
  toggleScreentoneLock,
} from "$/utils/screentone_lock";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const readError: StoredPreviewRead = { ok: false, reason: "TEST_READ" };
const neverWrites = () => {
  throw new Error("must not write");
};

describe("screentone slider values", () => {
  it("uses the integrated 1-20/5 and 0-90/45 controls", () => {
    expect([SCREENTONE_DOT_SIZE_MIN, SCREENTONE_DOT_SIZE_MAX]).toEqual([1, 20]);
    expect([SCREENTONE_ANGLE_MIN, SCREENTONE_ANGLE_MAX]).toEqual([0, 90]);
    expect([DEFAULT_SCREENTONE_DOT_SIZE, DEFAULT_SCREENTONE_ANGLE]).toEqual([5, 45]);
  });

  it("accepts every integer and legal legacy decimal inside the controls", () => {
    for (const value of [1, 2, 5, 20, 5.5, 19.75]) {
      expect(isSupportedScreentone("screentoneDotSize", value), String(value)).toBe(true);
    }
    for (const value of [0, 1, 45, 90, 44.5, 0.25]) {
      expect(isSupportedScreentone("screentoneAngle", value), String(value)).toBe(true);
    }
    for (const value of [0.5, 20.0001, "5", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isSupportedScreentone("screentoneDotSize", value), String(value)).toBe(false);
    }
    for (const value of [-0.1, 90.0001, "45", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isSupportedScreentone("screentoneAngle", value), String(value)).toBe(false);
    }
  });

  it("keeps the original whole-number step and shows a legacy decimal exactly", () => {
    expect([formatScreentoneValue(5), screentoneStep(5)]).toEqual(["5", "1"]);
    expect([formatScreentoneValue(0), screentoneStep(0)]).toEqual(["0", "1"]);
    expect([formatScreentoneValue(5.5), screentoneStep(5.5)]).toEqual(["5.5", "any"]);
    expect([formatScreentoneValue(44.25), screentoneStep(44.25)]).toEqual(["44.25", "any"]);
  });

  it("clamps a slider value to each parameter's own range without rounding", () => {
    const dot = defaultScreentoneSelection("screentoneDotSize");
    expect(setScreentoneValue(dot, "screentoneDotSize", -1).value).toBe(1);
    expect(setScreentoneValue(dot, "screentoneDotSize", 30).value).toBe(20);
    expect(setScreentoneValue(dot, "screentoneDotSize", 5.5).value).toBe(5.5);
    expect(setScreentoneValue(dot, "screentoneDotSize", Number.NaN)).toBe(dot);

    const angle = defaultScreentoneSelection("screentoneAngle");
    expect(setScreentoneValue(angle, "screentoneAngle", 0).value).toBe(0);
    expect(setScreentoneValue(angle, "screentoneAngle", 120).value).toBe(90);
  });
});

describe("screentone parameter preferences", () => {
  it("opens at the defaults with nothing remembered", () => {
    expect(defaultScreentoneSelection("screentoneDotSize")).toEqual({
      value: 5,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
    expect(defaultScreentoneSelection("screentoneAngle")).toMatchObject({ value: 45 });
    expect(initialScreentoneSelection(read({}), "screentoneDotSize"))
      .toEqual(defaultScreentoneSelection("screentoneDotSize"));
  });

  it("restores saved values as independent locks, including 0 and off-step decimals", () => {
    expect(initialScreentoneSelection(read({
      screentoneDotSize: 5.5,
      screentoneAngle: 0,
    }), "screentoneDotSize")).toMatchObject({
      value: 5.5,
      locked: true,
      savedValue: 5.5,
      observation: { kind: "saved", value: 5.5 },
    });
    expect(initialScreentoneSelection(read({
      screentoneDotSize: 5.5,
      screentoneAngle: 0,
    }), "screentoneAngle")).toMatchObject({
      value: 0,
      locked: true,
      savedValue: 0,
      observation: { kind: "saved", value: 0 },
    });
  });

  it("reports readable values outside the control range without applying or rewriting them", () => {
    expect(initialScreentoneSelection(read({ screentoneDotSize: 30 }), "screentoneDotSize"))
      .toMatchObject({
        value: 5,
        locked: false,
        savedValue: undefined,
        observation: { kind: "outOfRange", value: 30 },
        failure: null,
      });
    expect(initialScreentoneSelection(read({ screentoneAngle: 120 }), "screentoneAngle"))
      .toMatchObject({
        value: 45,
        locked: false,
        savedValue: undefined,
        observation: { kind: "outOfRange", value: 120 },
        failure: null,
      });
  });

  it("reports values outside the wider saved schema as invalid, never as missing", () => {
    expect(initialScreentoneSelection(read({ screentoneAngle: 400 }), "screentoneAngle"))
      .toMatchObject({
        value: 45,
        locked: false,
        observation: { kind: "invalid", value: 400 },
      });
  });

  it("never writes on open, including for an out-of-range readable value", () => {
    const stored = read({ screentoneDotSize: 30, future: { keep: true } });
    const state = initialScreentoneSelection(stored, "screentoneDotSize");
    expect(selectScreentoneValue(state, "screentoneDotSize", 7, neverWrites, neverWrites))
      .toMatchObject({ value: 7, locked: false });
  });

  it("reports a malformed read, keeps the default and never writes", () => {
    const state = initialScreentoneSelection(readError, "screentoneDotSize");
    expect(state).toMatchObject({
      value: 5,
      locked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "TEST_READ" },
    });
    expect(selectScreentoneValue(state, "screentoneDotSize", 8, () => readError, neverWrites))
      .toMatchObject({ value: 8, locked: false, failure: { kind: "read" } });
    expect(toggleScreentoneLock(state, "screentoneDotSize", () => readError, neverWrites))
      .toMatchObject({ locked: false, failure: { kind: "read" } });
  });

  it("writes a locked change of only the operated parameter into the latest object", () => {
    const writes: StoredPreviewProps[] = [];
    const stored = initialScreentoneSelection(read({
      screentoneDotSize: 5,
      screentoneAngle: 45,
      threshold: 120,
    }), "screentoneDotSize");
    const latest = {
      screentoneDotSize: 5,
      screentoneAngle: 30,
      threshold: 120,
      strength: 0.5,
      future: { keep: true },
    };
    const next = selectScreentoneValue(
      stored,
      "screentoneDotSize",
      8,
      () => read(latest),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ ...latest, screentoneDotSize: 8 }]);
    expect(next).toMatchObject({ value: 8, locked: true, savedValue: 8, failure: null });
  });

  it("locks angle 0 as a real value and leaves the dot size field alone", () => {
    const writes: StoredPreviewProps[] = [];
    const initial = defaultScreentoneSelection("screentoneAngle");
    const next = toggleScreentoneLock(
      initial,
      "screentoneAngle",
      () => read({ screentoneDotSize: 7, threshold: 120, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{
      screentoneDotSize: 7,
      threshold: 120,
      future: { keep: true },
      screentoneAngle: 45,
    }]);
    expect(next).toMatchObject({ value: 45, locked: true });

    const zero = setScreentoneValue(initial, "screentoneAngle", 0);
    const zeroNext = toggleScreentoneLock(
      zero,
      "screentoneAngle",
      () => read({}),
      props => writes.push(props),
    );
    expect(writes.at(-1)).toEqual({ screentoneAngle: 0 });
    expect(zeroNext).toMatchObject({
      value: 0,
      locked: true,
      savedValue: 0,
      observation: { kind: "saved", value: 0 },
    });
  });

  it("keeps an out-of-range saved value when locking the other parameter", () => {
    const writes: StoredPreviewProps[] = [];
    const stored = read({
      screentoneDotSize: 30,
      screentoneAngle: 120,
      threshold: 120,
    });
    const initial = initialScreentoneSelection(stored, "screentoneDotSize");
    const next = toggleScreentoneLock(
      initial,
      "screentoneDotSize",
      () => stored,
      props => writes.push(props),
    );
    expect(writes).toEqual([{
      screentoneDotSize: 5,
      screentoneAngle: 120,
      threshold: 120,
    }]);
    expect(next).toMatchObject({ value: 5, locked: true, savedValue: 5 });
  });

  it("unlocks only the operated parameter and keeps its current value", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialScreentoneSelection(read({
      screentoneDotSize: 5.5,
      screentoneAngle: 0,
    }), "screentoneDotSize");
    const latest = {
      screentoneDotSize: 5.5,
      screentoneAngle: 0,
      threshold: 120,
      density: 4,
      future: { keep: true },
    };
    const next = toggleScreentoneLock(state, "screentoneDotSize", () => read(latest), props => writes.push(props));
    expect(writes).toEqual([{
      screentoneAngle: 0,
      threshold: 120,
      density: 4,
      future: { keep: true },
    }]);
    expect(next).toMatchObject({
      value: 5.5,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
  });

  it("keeps the current value and previous lock state after a failed write", () => {
    const state = initialScreentoneSelection(read({ screentoneDotSize: 6 }), "screentoneDotSize");
    const next = selectScreentoneValue(
      state,
      "screentoneDotSize",
      9,
      () => read({ screentoneDotSize: 6, threshold: 120 }),
      () => {
        throw new Error("TEST_STORAGE_WRITE");
      },
    );
    expect(next).toMatchObject({
      value: 9,
      locked: true,
      savedValue: 6,
      observation: { kind: "saved", value: 6 },
      failure: { kind: "write", action: "save", reason: "Error: TEST_STORAGE_WRITE" },
    });

    const unlock = toggleScreentoneLock(state, "screentoneDotSize", () => read({ screentoneDotSize: 6 }), () => {
      throw new Error("TEST_STORAGE_UNLOCK");
    });
    expect(unlock).toMatchObject({
      value: 6,
      locked: true,
      failure: { kind: "write", action: "unlock", reason: "Error: TEST_STORAGE_UNLOCK" },
    });
  });
});
