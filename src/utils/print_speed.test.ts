import { describe, expect, it } from "vitest";
import {
  defaultSpeedSelection,
  initialSpeedSelection,
  normalizePrintSpeed,
  resolveTaskPrintSpeed,
  selectPrintSpeed,
  taskSupportsPrintSpeed,
  toggleSpeedLock,
} from "$/utils/print_speed";
import {
  previewPropsWithSpeed,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });

describe("print speed task routing", () => {
  it("offers speed only on the D110M_V4 task", () => {
    expect(taskSupportsPrintSpeed("D110M_V4")).toBe(true);
    for (const task of ["D110", "B1", "D11_V1", "B21_V1", "B21_L2B", "H1S", undefined]) {
      expect(taskSupportsPrintSpeed(task), String(task)).toBe(false);
    }
  });

  it("keeps a legal 0 and falls back to normal for unsupported tasks", () => {
    expect(normalizePrintSpeed(0)).toBe(0);
    expect(normalizePrintSpeed(1)).toBe(1);
    expect(normalizePrintSpeed(undefined)).toBe(1);
    expect(normalizePrintSpeed("0")).toBe(1);
    expect(normalizePrintSpeed(2)).toBe(1);

    expect(resolveTaskPrintSpeed("D110M_V4", 0)).toBe(0);
    expect(resolveTaskPrintSpeed("D110M_V4", undefined)).toBe(1);
    expect(resolveTaskPrintSpeed("B1", 0)).toBe(1);
    expect(resolveTaskPrintSpeed(undefined, 0)).toBe(1);
  });
});

describe("print speed preference", () => {
  it("opens at normal speed when nothing is stored and restores a legal 0", () => {
    expect(initialSpeedSelection(read({}))).toMatchObject({
      speed: 1,
      speedLocked: false,
      savedSpeed: undefined,
      observation: { kind: "none" },
      failure: null,
    });

    expect(initialSpeedSelection(read({ speed: 0 }))).toMatchObject({
      speed: 0,
      speedLocked: true,
      savedSpeed: 0,
      observation: { kind: "speed", value: 0 },
      failure: null,
    });
  });

  it("reports bad stored data, does not select it and leaves storage for a later fix", () => {
    const state = initialSpeedSelection({ ok: false, reason: "not JSON" });
    expect(state).toMatchObject({
      speed: 1,
      speedLocked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "not JSON" },
    });
  });

  it("changes an unlocked choice without writing anything", () => {
    let writes = 0;
    const state = { ...defaultSpeedSelection(), speed: 1 as const };
    const next = selectPrintSpeed(state, 0, () => read({ quantity: 3 }), () => { writes++; });
    expect(next).toMatchObject({ speed: 0, speedLocked: false, savedSpeed: undefined });
    expect(writes).toBe(0);
  });

  it("writes a locked change through the latest stored object and preserves other fields", () => {
    let written: StoredPreviewProps | undefined;
    const state = initialSpeedSelection(read({ speed: 1, quantity: 4 }));
    const next = selectPrintSpeed(
      state,
      0,
      () => read({ speed: 1, quantity: 4, future: { keep: true } }),
      props => { written = props; },
    );

    expect(written).toEqual({ speed: 0, quantity: 4, future: { keep: true } });
    expect(next).toMatchObject({ speed: 0, speedLocked: true, savedSpeed: 0, failure: null });
  });

  it("keeps the current choice after a failed locked write, then writes a later edit", () => {
    let stored: StoredPreviewProps = { speed: 0, quantity: 4 };
    const state = initialSpeedSelection(read(stored));
    const failed = selectPrintSpeed(state, 1, () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      speed: 1,
      speedLocked: true,
      savedSpeed: 0,
      observation: { kind: "speed", value: 0 },
      failure: { kind: "write", action: "save", reason: "Error: quota" },
    });
    expect(stored).toEqual({ speed: 0, quantity: 4 });

    // Another window updates an unrelated field; the next edit still works and
    // writes only speed into that latest object.
    stored = { speed: 0, quantity: 5 };
    const reset = selectPrintSpeed(failed, 0, () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ speed: 0, quantity: 5 });
    expect(reset).toMatchObject({ speed: 0, savedSpeed: 0, failure: null });

    const retried = selectPrintSpeed(reset, 1, () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ speed: 1, quantity: 5 });
    expect(retried).toMatchObject({ speed: 1, savedSpeed: 1, failure: null });
  });

  it("does not write or guess when a locked change cannot read the preference", () => {
    let writes = 0;
    const state = initialSpeedSelection(read({ speed: 1 }));
    const next = selectPrintSpeed(state, 0, () => ({ ok: false, reason: "denied" }), () => { writes++; });
    expect(writes).toBe(0);
    expect(next).toMatchObject({
      speed: 0,
      savedSpeed: 1,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "denied" },
    });
  });

  it("locks without changing the current value and unlocks by removing only speed", () => {
    let stored: StoredPreviewProps = { quantity: 2 };
    const readLatest = () => read(stored);
    const write = (props: StoredPreviewProps) => { stored = props; };

    let state = defaultSpeedSelection();
    state = toggleSpeedLock(state, readLatest, write);
    expect(state).toMatchObject({ speed: 1, speedLocked: true, savedSpeed: 1, failure: null });
    expect(stored).toEqual({ quantity: 2, speed: 1 });

    state = selectPrintSpeed(state, 0, readLatest, write);
    expect(stored).toEqual({ quantity: 2, speed: 0 });

    state = toggleSpeedLock(state, readLatest, write);
    expect(state).toMatchObject({ speed: 0, speedLocked: false, savedSpeed: undefined, failure: null });
    expect(stored).toEqual({ quantity: 2 });
    // The next open after unlocking keeps the default normal speed.
    expect(initialSpeedSelection(readLatest()).speed).toBe(1);
  });

  it("keeps the old lock on an unlock write failure and re-reads before locking", () => {
    let stored: StoredPreviewProps = { speed: 0, quantity: 2 };
    let writes = 0;
    const state = initialSpeedSelection(read(stored));
    const failed = toggleSpeedLock(state, () => read(stored), () => {
      writes++;
      throw new Error("quota");
    });
    expect(writes).toBe(1);
    expect(failed).toMatchObject({
      speed: 0,
      speedLocked: true,
      savedSpeed: 0,
      failure: { kind: "write", action: "unlock", reason: "Error: quota" },
    });

    // A lock action must observe the other window's latest object, not a copy
    // read when this dialog opened.
    stored = { quantity: 9, future: { keep: true } };
    const locked = toggleSpeedLock(defaultSpeedSelection(), () => read(stored),
      props => { stored = props; });
    expect(stored).toEqual({ quantity: 9, future: { keep: true }, speed: 1 });
    expect(locked).toMatchObject({ speed: 1, speedLocked: true, savedSpeed: 1, failure: null });
  });

  it("removes only speed when the latest object also has a legal 0", () => {
    const latest = previewPropsWithSpeed({ quantity: 1 }, 0);
    expect(latest).toEqual({ quantity: 1, speed: 0 });
    const readLatest = () => read(latest);
    const state = initialSpeedSelection(readLatest());
    const unlocked = toggleSpeedLock(state, readLatest, props => {
      expect(props).toEqual({ quantity: 1 });
    });
    expect(unlocked).toMatchObject({ speed: 0, speedLocked: false });
  });
});
