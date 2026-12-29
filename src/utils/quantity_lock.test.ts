import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRINT_QUANTITY,
  MAX_PRINT_QUANTITY,
  MIN_PRINT_QUANTITY,
  defaultQuantitySelection,
  initialQuantitySelection,
  isValidPrintQuantity,
  selectPrintQuantity,
  stepPrintQuantity,
  toggleQuantityLock,
} from "$/utils/quantity_lock";
import {
  previewPropsWithQuantity,
  previewPropsWithoutQuantity,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const denyRead = (): StoredPreviewRead => ({ ok: false, reason: "denied" });

describe("print quantity bounds", () => {
  it("accepts only whole numbers inside the existing 1-99 control range", () => {
    expect([MIN_PRINT_QUANTITY, MAX_PRINT_QUANTITY, DEFAULT_PRINT_QUANTITY]).toEqual([1, 99, 1]);
    expect(isValidPrintQuantity(1)).toBe(true);
    expect(isValidPrintQuantity(99)).toBe(true);
    expect(isValidPrintQuantity(0)).toBe(false);
    expect(isValidPrintQuantity(-1)).toBe(false);
    expect(isValidPrintQuantity(100)).toBe(false);
    expect(isValidPrintQuantity(2.5)).toBe(false);
    expect(isValidPrintQuantity(Number.NaN)).toBe(false);
    expect(isValidPrintQuantity("3")).toBe(false);
    expect(isValidPrintQuantity(undefined)).toBe(false);
  });

  it("steps from a valid value and stops exactly at both bounds", () => {
    expect(stepPrintQuantity(1, -1)).toBe(1);
    expect(stepPrintQuantity(1, 1)).toBe(2);
    expect(stepPrintQuantity(98, 1)).toBe(99);
    expect(stepPrintQuantity(99, 1)).toBe(99);
    expect(stepPrintQuantity(99, -1)).toBe(98);
    // A stale/odd current value must not become a high print run.
    expect(stepPrintQuantity(500, 1)).toBe(2);
    expect(stepPrintQuantity(2.5, -1)).toBe(1);
  });

  it("changes only quantity and removes only quantity", () => {
    const latest = {
      quantity: 2,
      density: 4,
      future: { keep: true },
      offset: { x: 1, y: 2, offsetType: "inner" as const },
    };
    expect(previewPropsWithQuantity(latest, 7)).toEqual({ ...latest, quantity: 7 });
    expect(previewPropsWithoutQuantity(latest)).toEqual({
      density: 4,
      future: { keep: true },
      offset: { x: 1, y: 2, offsetType: "inner" },
    });
  });
});

describe("print quantity preference", () => {
  it("opens at the default with nothing remembered", () => {
    expect(defaultQuantitySelection()).toEqual({
      copies: 1,
      quantityLocked: false,
      savedQuantity: undefined,
      observation: { kind: "none" },
      failure: null,
    });
    expect(initialQuantitySelection(read({}))).toMatchObject({
      copies: 1,
      quantityLocked: false,
      savedQuantity: undefined,
      observation: { kind: "none" },
      failure: null,
    });
  });

  it("restores a saved whole value as locked", () => {
    const state = initialQuantitySelection(read({ quantity: 7, density: 4 }));
    expect(state).toMatchObject({
      copies: 7,
      quantityLocked: true,
      savedQuantity: 7,
      observation: { kind: "saved", value: 7 },
      failure: null,
    });
  });

  it.each([500, 2.5])("never applies an unsafe stored value %s", stored => {
    const state = initialQuantitySelection(read({ quantity: stored, density: 4 }));
    expect(state).toMatchObject({
      copies: 1,
      quantityLocked: false,
      savedQuantity: undefined,
      observation: { kind: "invalid", value: stored },
      failure: null,
    });
  });

  it("reports an unreadable preference without guessing", () => {
    expect(initialQuantitySelection({ ok: false, reason: "not JSON" })).toMatchObject({
      copies: 1,
      quantityLocked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "not JSON" },
    });
  });

  it("changes an unlocked count without writing", () => {
    let writes = 0;
    const next = selectPrintQuantity(
      defaultQuantitySelection(),
      2,
      () => read({ quantity: 4 }),
      () => { writes++; },
    );
    expect(next).toMatchObject({ copies: 2, quantityLocked: false });
    expect(writes).toBe(0);
  });

  it("writes a locked change through the latest object and preserves other fields", () => {
    let written: StoredPreviewProps | undefined;
    const state = initialQuantitySelection(read({ quantity: 2, density: 3 }));
    const next = selectPrintQuantity(
      state,
      3,
      () => read({ quantity: 5, density: 5, future: { keep: true } }),
      props => { written = props; },
    );

    expect(written).toEqual({ quantity: 3, density: 5, future: { keep: true } });
    expect(next).toMatchObject({
      copies: 3,
      quantityLocked: true,
      savedQuantity: 3,
      observation: { kind: "saved", value: 3 },
      failure: null,
    });
  });

  it("keeps the previous stored count after a failed locked write, then retries", () => {
    let stored: StoredPreviewProps = { quantity: 2, density: 3 };
    const state = initialQuantitySelection(read(stored));
    const failed = selectPrintQuantity(state, 4, () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      copies: 4,
      quantityLocked: true,
      savedQuantity: 2,
      observation: { kind: "saved", value: 2 },
      failure: { kind: "write", action: "save", reason: "Error: quota" },
    });
    expect(stored).toEqual({ quantity: 2, density: 3 });

    stored = { quantity: 2, density: 9 };
    const reset = selectPrintQuantity(failed, 5, () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ quantity: 5, density: 9 });
    expect(reset).toMatchObject({ copies: 5, savedQuantity: 5, failure: null });
  });

  it("keeps the new temporary count when a locked write cannot read storage", () => {
    let writes = 0;
    const state = initialQuantitySelection(read({ quantity: 2 }));
    const next = selectPrintQuantity(state, 4, denyRead, () => { writes++; });
    expect(writes).toBe(0);
    expect(next).toMatchObject({
      copies: 4,
      quantityLocked: true,
      savedQuantity: 2,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "denied" },
    });
  });

  it("locks the current count and unlocks by removing only quantity", () => {
    let stored: StoredPreviewProps = { density: 2, future: { keep: true } };
    const readLatest = () => read(stored);
    const write = (props: StoredPreviewProps) => { stored = props; };

    let state = selectPrintQuantity(defaultQuantitySelection(), 6, readLatest, write);
    state = toggleQuantityLock(state, readLatest, write);
    expect(state).toMatchObject({
      copies: 6,
      quantityLocked: true,
      savedQuantity: 6,
      observation: { kind: "saved", value: 6 },
      failure: null,
    });
    expect(stored).toEqual({ density: 2, future: { keep: true }, quantity: 6 });

    state = toggleQuantityLock(state, readLatest, write);
    expect(stored).toEqual({ density: 2, future: { keep: true } });
    expect(state).toMatchObject({
      copies: 6,
      quantityLocked: false,
      savedQuantity: undefined,
      observation: { kind: "none" },
      failure: null,
    });
    // Unlock keeps this print's count; the next open starts at the default.
    expect(initialQuantitySelection(readLatest())).toMatchObject({
      copies: 1,
      quantityLocked: false,
    });
  });

  it("keeps the lock after a failed unlock write and retries", () => {
    let stored: StoredPreviewProps = { quantity: 3, future: { keep: true } };
    const state = initialQuantitySelection(read(stored));
    const failed = toggleQuantityLock(state, () => read(stored), () => {
      throw new Error("quota");
    });
    expect(failed).toMatchObject({
      copies: 3,
      quantityLocked: true,
      savedQuantity: 3,
      observation: { kind: "saved", value: 3 },
      failure: { kind: "write", action: "unlock", reason: "Error: quota" },
    });
    expect(stored).toEqual({ quantity: 3, future: { keep: true } });

    const retried = toggleQuantityLock(failed, () => read(stored), props => { stored = props; });
    expect(stored).toEqual({ future: { keep: true } });
    expect(retried).toMatchObject({ copies: 3, quantityLocked: false, failure: null });
  });

  it("does not write on a lock or unlock when storage cannot be read", () => {
    let writes = 0;
    const unlocked = toggleQuantityLock(defaultQuantitySelection(), denyRead, () => { writes++; });
    expect(writes).toBe(0);
    expect(unlocked).toMatchObject({
      quantityLocked: false,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "denied" },
    });

    const lockedState = initialQuantitySelection(read({ quantity: 2 }));
    const locked = toggleQuantityLock(lockedState, denyRead, () => { writes++; });
    expect(writes).toBe(0);
    expect(locked).toMatchObject({
      copies: 2,
      quantityLocked: true,
      observation: { kind: "unknown" },
      failure: { kind: "read", reason: "denied" },
    });
  });
});
