import { describe, expect, it } from "vitest";
import { tabWrapTarget } from "$/utils/device_focus";

describe("device dialog tab wrapping", () => {
  it("wraps forward from the last control and backward from the first", () => {
    expect(tabWrapTarget(2, 1, false)).toBe(0);
    expect(tabWrapTarget(2, 0, true)).toBe(1);
    expect(tabWrapTarget(2, 0, false)).toBeNull();
    expect(tabWrapTarget(2, 1, true)).toBeNull();
  });

  it("stays on a single usable control in both directions", () => {
    expect(tabWrapTarget(1, 0, false)).toBe(0);
    expect(tabWrapTarget(1, 0, true)).toBe(0);
  });

  it("recovers when the focused control is no longer usable", () => {
    expect(tabWrapTarget(2, -1, false)).toBe(0);
    expect(tabWrapTarget(2, -1, true)).toBe(1);
    expect(tabWrapTarget(1, -1, false)).toBe(0);
    expect(tabWrapTarget(1, -1, true)).toBe(0);
  });

  it("reports no target when there is nothing focusable", () => {
    expect(tabWrapTarget(0, -1, false)).toBeNull();
  });
});
