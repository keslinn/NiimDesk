import { describe, expect, it } from "vitest";
import {
  DEFAULT_BRIGHTNESS,
  DEFAULT_CONTRAST,
  MAX_BRIGHTNESS,
  MAX_CONTRAST,
  MIN_BRIGHTNESS,
  MIN_CONTRAST,
  contrastDefault,
  contrastStep,
  defaultContrastSelection,
  formatContrastValue,
  initialContrastSelection,
  isSupportedContrast,
  persistContrastValue,
  selectContrastValue,
  setContrastValue,
  toggleContrastLock,
} from "$/utils/contrast_lock";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const readError: StoredPreviewRead = { ok: false, reason: "TEST_READ" };
const neverWrites = () => {
  throw new Error("must not write");
};

describe("contrast and brightness slider values", () => {
  it("uses the NiimBlue 0-127/60 and 0-255/128 controls", () => {
    expect([MIN_CONTRAST, MAX_CONTRAST, DEFAULT_CONTRAST]).toEqual([0, 127, 60]);
    expect([MIN_BRIGHTNESS, MAX_BRIGHTNESS, DEFAULT_BRIGHTNESS]).toEqual([0, 255, 128]);
    expect([contrastDefault("contrast"), contrastDefault("brightness")]).toEqual([60, 128]);
  });

  it("accepts 0, whole values and legal legacy decimals inside each control", () => {
    for (const value of [0, 1, 64, 127, 63.5, 119.25]) {
      expect(isSupportedContrast("contrast", value), String(value)).toBe(true);
    }
    for (const value of [0, 1, 119, 255, 119.5, 0.25]) {
      expect(isSupportedContrast("brightness", value), String(value)).toBe(true);
    }
    for (const value of [-0.1, 127.0001, "64", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isSupportedContrast("contrast", value), String(value)).toBe(false);
    }
    for (const value of [-0.1, 255.0001, "119", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isSupportedContrast("brightness", value), String(value)).toBe(false);
    }
  });

  it("keeps the original whole-number step and shows a legacy decimal exactly", () => {
    expect([formatContrastValue(60), contrastStep(60)]).toEqual(["60", "1"]);
    expect([formatContrastValue(0), contrastStep(0)]).toEqual(["0", "1"]);
    expect([formatContrastValue(63.5), contrastStep(63.5)]).toEqual(["63.5", "any"]);
    expect([formatContrastValue(119.25), contrastStep(119.25)]).toEqual(["119.25", "any"]);
  });

  it("clamps a slider value to each parameter's own range without rounding", () => {
    const contrast = defaultContrastSelection("contrast");
    expect(setContrastValue(contrast, "contrast", -1).value).toBe(0);
    expect(setContrastValue(contrast, "contrast", 300).value).toBe(127);
    expect(setContrastValue(contrast, "contrast", 63.5).value).toBe(63.5);
    expect(setContrastValue(contrast, "contrast", Number.NaN)).toBe(contrast);

    const brightness = defaultContrastSelection("brightness");
    expect(setContrastValue(brightness, "brightness", 0).value).toBe(0);
    expect(setContrastValue(brightness, "brightness", 300).value).toBe(255);
  });
});

describe("contrast and brightness preferences", () => {
  it("opens at the defaults with nothing remembered", () => {
    expect(defaultContrastSelection("contrast")).toEqual({
      value: 60,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
    expect(defaultContrastSelection("brightness")).toMatchObject({ value: 128 });
    expect(initialContrastSelection(read({}), "contrast"))
      .toEqual(defaultContrastSelection("contrast"));
    expect(initialContrastSelection(read({}), "brightness"))
      .toEqual(defaultContrastSelection("brightness"));
  });

  it("restores saved values as independent locks, including the user's 64/119 example, 0 and decimals", () => {
    expect(initialContrastSelection(read({ contrast: 64, brightness: 119 }), "contrast"))
      .toMatchObject({
        value: 64,
        locked: true,
        savedValue: 64,
        observation: { kind: "saved", value: 64 },
      });
    expect(initialContrastSelection(read({ contrast: 64, brightness: 119 }), "brightness"))
      .toMatchObject({
        value: 119,
        locked: true,
        savedValue: 119,
        observation: { kind: "saved", value: 119 },
      });
    expect(initialContrastSelection(read({ contrast: 0, brightness: 0 }), "contrast"))
      .toMatchObject({ value: 0, locked: true, savedValue: 0 });
    expect(initialContrastSelection(read({ contrast: 63.5, brightness: 119.25 }), "contrast"))
      .toMatchObject({ value: 63.5, locked: true, savedValue: 63.5 });
    expect(initialContrastSelection(read({ brightness: 119.25 }), "brightness"))
      .toMatchObject({ value: 119.25, locked: true, savedValue: 119.25 });
  });

  it("reports values outside the saved control range as invalid, never as missing", () => {
    expect(initialContrastSelection(read({ contrast: 128 }), "contrast"))
      .toMatchObject({
        value: 60,
        locked: false,
        observation: { kind: "invalid", value: 128 },
      });
    expect(initialContrastSelection(read({ brightness: 256 }), "brightness"))
      .toMatchObject({
        value: 128,
        locked: false,
        observation: { kind: "invalid", value: 256 },
      });
  });

  it("does not write just by opening or by adjusting an unlocked value", () => {
    const stored = read({ contrast: 64, brightness: 119, future: { keep: true } });
    const state = initialContrastSelection(stored, "contrast");
    const next = setContrastValue(state, "contrast", 80);
    expect(next).toMatchObject({ value: 80, locked: true, savedValue: 64 });
    expect(state).toMatchObject({ value: 64, locked: true });
    expect(selectContrastValue(
      defaultContrastSelection("contrast"),
      "contrast",
      80,
      neverWrites,
      neverWrites,
    )).toMatchObject({ value: 80, locked: false });
  });

  it("reports a malformed read, keeps the default and never writes", () => {
    const state = initialContrastSelection(readError, "contrast");
    expect(state).toMatchObject({
      value: 60,
      locked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "TEST_READ" },
    });
    expect(selectContrastValue(state, "contrast", 80, () => readError, neverWrites))
      .toMatchObject({ value: 80, locked: false, failure: { kind: "read" } });
    expect(toggleContrastLock(state, "contrast", () => readError, neverWrites))
      .toMatchObject({ locked: false, failure: { kind: "read" } });
  });

  it("writes a locked change of only the operated parameter into the latest object", () => {
    const writes: StoredPreviewProps[] = [];
    const stored = initialContrastSelection(read({
      contrast: 64,
      brightness: 119,
      threshold: 120,
    }), "contrast");
    const latest = {
      contrast: 64,
      brightness: 119,
      threshold: 120,
      strength: 0.5,
      future: { keep: true },
    };
    const next = selectContrastValue(
      stored,
      "contrast",
      80,
      () => read(latest),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ ...latest, contrast: 80 }]);
    expect(next).toMatchObject({ value: 80, locked: true, savedValue: 80, failure: null });

    const brightness = initialContrastSelection(read(latest), "brightness");
    const brightnessNext = persistContrastValue(
      { ...brightness, value: 200 },
      "brightness",
      () => read(latest),
      props => writes.push(props),
    );
    expect(writes.at(-1)).toEqual({ ...latest, brightness: 200 });
    expect(brightnessNext).toMatchObject({ value: 200, locked: true, savedValue: 200 });
  });

  it("locks 0 as a real value and leaves the other parameter alone", () => {
    const writes: StoredPreviewProps[] = [];
    const initial = defaultContrastSelection("contrast");
    const next = toggleContrastLock(
      initial,
      "contrast",
      () => read({ brightness: 119, threshold: 120, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{
      brightness: 119,
      threshold: 120,
      future: { keep: true },
      contrast: 60,
    }]);
    expect(next).toMatchObject({ value: 60, locked: true });

    const zero = setContrastValue(initial, "contrast", 0);
    const zeroNext = toggleContrastLock(
      zero,
      "contrast",
      () => read({}),
      props => writes.push(props),
    );
    expect(writes.at(-1)).toEqual({ contrast: 0 });
    expect(zeroNext).toMatchObject({
      value: 0,
      locked: true,
      savedValue: 0,
      observation: { kind: "saved", value: 0 },
    });
  });

  it("unlocks only the operated parameter and keeps its current value", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialContrastSelection(read({
      contrast: 64,
      brightness: 119,
    }), "brightness");
    const latest = {
      contrast: 64,
      brightness: 119,
      threshold: 120,
      density: 4,
      future: { keep: true },
    };
    const next = toggleContrastLock(
      state,
      "brightness",
      () => read(latest),
      props => writes.push(props),
    );
    expect(writes).toEqual([{
      contrast: 64,
      threshold: 120,
      density: 4,
      future: { keep: true },
    }]);
    expect(next).toMatchObject({
      value: 119,
      locked: false,
      savedValue: undefined,
      observation: { kind: "none" },
      failure: null,
    });
  });

  it("keeps the current value and previous lock state after a failed write", () => {
    const state = initialContrastSelection(read({ brightness: 119 }), "brightness");
    const next = selectContrastValue(
      state,
      "brightness",
      200,
      () => read({ brightness: 119, threshold: 120 }),
      () => {
        throw new Error("TEST_STORAGE_WRITE");
      },
    );
    expect(next).toMatchObject({
      value: 200,
      locked: true,
      savedValue: 119,
      observation: { kind: "saved", value: 119 },
      failure: { kind: "write", action: "save", reason: "Error: TEST_STORAGE_WRITE" },
    });

    const unlock = toggleContrastLock(state, "brightness", () => read({ brightness: 119 }), () => {
      throw new Error("TEST_STORAGE_UNLOCK");
    });
    expect(unlock).toMatchObject({
      value: 119,
      locked: true,
      failure: { kind: "write", action: "unlock", reason: "Error: TEST_STORAGE_UNLOCK" },
    });
  });
});
