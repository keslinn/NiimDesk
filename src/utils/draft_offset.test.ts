import { describe, expect, it } from "vitest";
import {
  rotateDraftOffsetBetweenTurns,
  rotateDraftOffsetByTurns,
} from "$/utils/draft_offset";

describe("draft offset paper-turn conversion", () => {
  const offset = { x: 24, y: 4, offsetType: "outer" as const };

  it("rotates a temporary offset between paper frames and preserves its type", () => {
    expect(rotateDraftOffsetByTurns(offset, 1)).toEqual({ x: -4, y: 24, offsetType: "outer" });
    expect(rotateDraftOffsetByTurns(offset, 2)).toEqual({ x: -24, y: -4, offsetType: "outer" });
    expect(rotateDraftOffsetByTurns(offset, 3)).toEqual({ x: 4, y: -24, offsetType: "outer" });
    expect(rotateDraftOffsetByTurns(offset, 4)).toEqual(offset);
    expect(rotateDraftOffsetByTurns(offset, -1)).toEqual({ x: 4, y: -24, offsetType: "outer" });
  });

  it("converts across the 3 and 0 paper turn boundary in both directions", () => {
    expect(rotateDraftOffsetBetweenTurns(offset, 3, 0)).toEqual({ x: -4, y: 24, offsetType: "outer" });
    expect(rotateDraftOffsetBetweenTurns(offset, 0, 3)).toEqual({ x: 4, y: -24, offsetType: "outer" });
    const clockwise = rotateDraftOffsetBetweenTurns(offset, 0, 1);
    expect(rotateDraftOffsetBetweenTurns(clockwise, 1, 0)).toEqual(offset);
    const back = rotateDraftOffsetBetweenTurns(offset, 0, 3);
    expect(rotateDraftOffsetBetweenTurns(back, 3, 0)).toEqual(offset);
  });
});
