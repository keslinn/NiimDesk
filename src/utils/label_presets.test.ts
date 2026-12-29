import { describe, expect, it } from "vitest";
import { DEFAULT_LABEL_PRESETS } from "$/defaults";
import { isPresetActive, presetGeometry, presetsForDpmm } from "$/utils/label_presets";

describe("label presets", () => {
  it("offers the same six roll sizes in roll order at both design resolutions", () => {
    const expected = [
      [40, 20],
      [40, 30],
      [50, 30],
      [40, 60],
      [12, 30],
      [12, 40],
    ];
    expect(presetsForDpmm(8).map((p) => [p.width, p.height])).toEqual(expected);
    expect(presetsForDpmm(11.81).map((p) => [p.width, p.height])).toEqual(expected);
    expect(presetsForDpmm(10)).toEqual([]);
    const all = presetsForDpmm(8).concat(presetsForDpmm(11.81));
    expect(all.filter((p) => p.width === 40 && p.height === 20)).toHaveLength(2);
    expect(all).toHaveLength(DEFAULT_LABEL_PRESETS.length);
  });

  it("uses the same upward feed as manual input, including 12 mm narrow rolls", () => {
    for (const dpmm of [8, 11.81]) {
      const presets = presetsForDpmm(dpmm);
      expect(presets.map((p) => p.printDirection)).toEqual([
        "top", "top", "top", "top", "top", "top",
      ]);
      for (const preset of presets) expect(preset.reverseFeed).toBeUndefined();
    }
    const p203 = presetsForDpmm(8);
    expect(presetGeometry(p203[2], 8)).toEqual({ width: 400, height: 240, printDirection: "top" });
    expect(presetGeometry(p203[4], 8)).toEqual({ width: 96, height: 240, printDirection: "top" });
    expect(presetGeometry(p203[5], 8)).toEqual({ width: 96, height: 320, printDirection: "top" });
    const p300 = presetsForDpmm(11.81);
    expect(presetGeometry(p300[0], 11.81)).toEqual({ width: 472, height: 236, printDirection: "top" });
    expect(presetGeometry(p300[2], 11.81)).toEqual({ width: 591, height: 354, printDirection: "top" });
    expect(presetGeometry(p300[4], 11.81)).toEqual({ width: 142, height: 354, printDirection: "top" });
    expect(presetGeometry(p300[5], 11.81)).toEqual({ width: 142, height: 472, printDirection: "top" });
  });

  it("selects by applied integer pixels, current dpmm and direction", () => {
    const p = presetsForDpmm(11.81)[2];
    expect(isPresetActive(p, 11.81, { width: 591, height: 354 }, "top")).toBe(true);
    expect(isPresetActive(p, 11.81, { width: 591, height: 354 }, "left")).toBe(false);
    expect(isPresetActive(p, 11.81, { width: 590, height: 354 }, "top")).toBe(false);
    expect(isPresetActive(p, 11.81, { width: 384, height: 240 }, "top")).toBe(false);
  });
});
