import { describe, expect, it } from "vitest";
import {
  parsePreviewPropsText,
  previewPropsReadProblemText,
  previewPropsWithBrightness,
  previewPropsWithContrast,
  previewPropsWithDensity,
  previewPropsWithPostProcess,
  previewPropsWithSerpentine,
  previewPropsWithSpeed,
  previewPropsWithStrength,
  previewPropsWithThreshold,
  previewPropsWithThresholdRed,
  previewPropsWithoutBrightness,
  previewPropsWithoutContrast,
  previewPropsWithoutDensity,
  previewPropsWithoutPostProcess,
  previewPropsWithoutSpeed,
  previewPropsWithoutStrength,
  previewPropsWithoutThreshold,
  previewPropsWithoutThresholdRed,
} from "$/utils/preview_lock_storage";

describe("preview lock storage", () => {
  it("distinguishes a missing key from malformed JSON and invalid schema", () => {
    expect(parsePreviewPropsText(null)).toEqual({ ok: true, props: {}, found: false });
    expect(parsePreviewPropsText("{broken").ok).toBe(false);
    expect(parsePreviewPropsText("null").ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ threshold: 0 })).ok).toBe(false);
  });

  it("ignores the retired offset lock value when validating other preferences", () => {
    for (const offset of [
      { x: "1", y: 2, offsetType: "inner" },
      { x: 1, y: 2, offsetType: "middle" },
      "bad",
      null,
    ]) {
      const parsed = parsePreviewPropsText(JSON.stringify({ density: 4, threshold: 160, offset }));
      expect(parsed.ok, JSON.stringify(offset)).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.props).toMatchObject({ density: 4, threshold: 160, offset });
    }
  });

  it("tags app-owned read problems without changing the original log reason", () => {
    const invalidJson = parsePreviewPropsText("{");
    expect(invalidJson.ok).toBe(false);
    if (!invalidJson.ok) {
      expect(invalidJson.reason).toBe("Saved print-preview settings are not valid JSON.");
      expect(invalidJson.problem).toEqual({ code: "invalidJson" });
    }

    const notObject = parsePreviewPropsText("null");
    expect(notObject.ok).toBe(false);
    if (!notObject.ok) {
      expect(notObject.reason).toBe("Saved print-preview settings must be an object.");
      expect(notObject.problem).toEqual({ code: "notObject" });
    }

    const schema = parsePreviewPropsText(JSON.stringify({ density: "high" }));
    expect(schema.ok).toBe(false);
    if (!schema.ok && schema.problem?.code === "schema") {
      expect(schema.reason).toBe(
        `Saved print-preview settings are invalid: ${schema.problem.detail}`,
      );
      expect(schema.problem.detail.length).toBeGreaterThan(0);
    } else {
      throw new Error("expected a tagged schema failure");
    }
  });

  it("renders the tagged read problem in the employee language", () => {
    expect(previewPropsReadProblemText("zh_cn", { code: "invalidJson" }))
      .toBe("已保存的打印预览设置不是有效的 JSON。");
    expect(previewPropsReadProblemText("zh_cn", { code: "notObject" }))
      .toBe("已保存的打印预览设置必须是对象。");
    expect(previewPropsReadProblemText("zh_cn", { code: "schema", detail: "density: invalid" }))
      .toBe("已保存的打印预览设置无效：density: invalid");
    expect(previewPropsReadProblemText("zh_cn", { code: "unreadable", detail: "Error: denied" }))
      .toBe("无法读取已保存的打印预览设置：Error: denied");

    expect(previewPropsReadProblemText("en", { code: "invalidJson" }))
      .toBe("Saved print-preview settings are not valid JSON.");
    expect(previewPropsReadProblemText("en", { code: "schema", detail: "density: invalid" }))
      .toBe("Saved print-preview settings are invalid: density: invalid");
    expect(previewPropsReadProblemText("en", { code: "unreadable", detail: "Error: denied" }))
      .toBe("Saved print-preview settings could not be read: Error: denied");
  });

  it("accepts every current prepress mode and rejects the retired dither value", () => {
    for (const postProcess of [
      "threshold", "threshold_rb", "atkinson", "floyd_steinberg", "jjn", "stucki",
      "bayer2", "bayer4", "bayer8", "bayer", "screentone", "grayscale",
    ] as const) {
      const parsed = parsePreviewPropsText(JSON.stringify({
        postProcess,
        threshold: 255,
        thresholdRed: 1,
        strength: 1.5,
        serpentine: false,
        screentoneDotSize: 20,
        screentoneAngle: 90,
        contrast: 127,
        offset: { x: 0, y: 0, offsetType: "inner" },
      }));
      expect(parsed.ok, postProcess).toBe(true);
      if (parsed.ok) {
        expect(parsed.props).toMatchObject({
          postProcess, threshold: 255, thresholdRed: 1, strength: 1.5, serpentine: false,
          screentoneDotSize: 20, screentoneAngle: 90, contrast: 127,
        });
      }
    }
    expect(parsePreviewPropsText(JSON.stringify({ postProcess: "dither" })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ strength: 1.6 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ strength: -0.1 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ serpentine: "yes" })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ thresholdRed: 0 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ thresholdRed: 256 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ thresholdRed: "100" })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ screentoneDotSize: 0 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ screentoneAngle: -1 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ screentoneAngle: 366 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ contrast: 128 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ contrast: -1 })).ok).toBe(false);
  });

  it("parses a valid snapshot while keeping the legacy offset key", () => {
    const parsed = parsePreviewPropsText(JSON.stringify({
      threshold: 180,
      density: 3,
      quantity: 4,
      futureOption: { source: "other-tab", enabled: true },
      offset: { x: -1, y: 2, offsetType: "outer" },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.found).toBe(true);
    expect(parsed.props).toMatchObject({
      threshold: 180,
      density: 3,
      quantity: 4,
      futureOption: { source: "other-tab", enabled: true },
      offset: { x: -1, y: 2, offsetType: "outer" },
    });
  });

  it("only adds/replaces or removes the prepress mode and keeps the latest fields", () => {
    const latest = {
      threshold: 160,
      density: 5,
      quantity: 6,
      postProcess: "screentone" as const,
      futureOption: { nested: { keep: true } },
    };
    expect(previewPropsWithPostProcess(latest, "atkinson")).toEqual({
      ...latest,
      postProcess: "atkinson",
    });
    expect(previewPropsWithoutPostProcess(latest)).toEqual({
      threshold: 160,
      density: 5,
      quantity: 6,
      futureOption: { nested: { keep: true } },
    });
  });

  it("only adds/replaces serpentine and keeps every other field", () => {
    const latest = {
      postProcess: "atkinson" as const,
      serpentine: true,
      quantity: 4,
      future: { nested: { keep: true } },
    };
    expect(previewPropsWithSerpentine(latest, false)).toEqual({ ...latest, serpentine: false });
    expect(previewPropsWithSerpentine(latest, true)).toEqual({ ...latest, serpentine: true });
  });

  it("keeps extensions nested inside the legacy offset object untouched", () => {
    const raw = JSON.stringify({
      offset: { x: 1, y: 0, offsetType: "inner", futureCalibration: { profile: "A" } },
      future: { nested: "yes" },
      quantity: 2,
    });
    const parsed = parsePreviewPropsText(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.props.offset).toEqual({
      x: 1,
      y: 0,
      offsetType: "inner",
      futureCalibration: { profile: "A" },
    });
    expect(previewPropsWithDensity(parsed.props, 14)).toMatchObject({
      offset: { x: 1, y: 0, offsetType: "inner", futureCalibration: { profile: "A" } },
      future: { nested: "yes" },
      quantity: 2,
      density: 14,
    });
  });

  it("only adds/removes the density and keeps offset plus extension fields", () => {
    const latest = {
      threshold: 170,
      offset: { x: 2, y: 1, offsetType: "outer" as const },
      futureOption: { nested: { keep: true } },
    };
    const locked = previewPropsWithDensity(latest, 14);
    expect(locked).toEqual({ ...latest, density: 14 });
    expect(previewPropsWithoutDensity(locked)).toEqual(latest);
  });

  it("accepts a NiimBlue grayscale snapshot and keeps its offset, density and brightness", () => {
    const raw = JSON.stringify({
      postProcess: "grayscale",
      brightness: 128,
      contrast: 60,
      density: 4,
      offset: { x: 3, y: 0, offsetType: "inner" },
    });
    const parsed = parsePreviewPropsText(raw);
    expect(parsed).toMatchObject({ ok: true, found: true });
    if (!parsed.ok) return;
    expect(parsed.props).toEqual({
      postProcess: "grayscale",
      brightness: 128,
      contrast: 60,
      density: 4,
      offset: { x: 3, y: 0, offsetType: "inner" },
    });
  });

  it("accepts NiimBlue brightness bounds and keeps unrelated fields", () => {
    for (const brightness of [0, 255]) {
      const parsed = parsePreviewPropsText(JSON.stringify({
        postProcess: "grayscale",
        brightness,
        futureCalibration: { profile: "A" },
        offset: { x: 3, y: 0, offsetType: "inner" },
      }));
      expect(parsed.ok, String(brightness)).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.props).toMatchObject({
        postProcess: "grayscale",
        brightness,
        futureCalibration: { profile: "A" },
        offset: { x: 3, y: 0, offsetType: "inner" },
      });
    }
    expect(parsePreviewPropsText(JSON.stringify({ brightness: 256 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ brightness: -1 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ brightness: "128" })).ok).toBe(false);
  });

  it("accepts both legal speed values and rejects other values or types", () => {
    for (const speed of [0, 1] as const) {
      const parsed = parsePreviewPropsText(JSON.stringify({ speed, future: { keep: true } }));
      expect(parsed.ok, String(speed)).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.props).toMatchObject({ speed, future: { keep: true } });
    }
    expect(parsePreviewPropsText(JSON.stringify({ speed: 2 })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ speed: "0" })).ok).toBe(false);
    expect(parsePreviewPropsText(JSON.stringify({ speed: null })).ok).toBe(false);
  });

  it("only adds/removes the speed and keeps offset, density and extension fields", () => {
    const latest = {
      threshold: 160,
      density: 5,
      quantity: 6,
      futureOption: { nested: { keep: true } },
      offset: { x: 2, y: 1, offsetType: "outer" as const, futureCalibration: { profile: "A" } },
    };
    const locked = previewPropsWithSpeed(latest, 0);
    expect(locked).toEqual({ ...latest, speed: 0 });
    expect(previewPropsWithoutSpeed(locked)).toEqual(latest);
    // A legal 0 is kept as a number, not treated as an absent preference.
    expect(locked.speed).toBe(0);
  });

  it("accepts the original threshold range and decimal legacy values", () => {
    for (const [threshold, thresholdRed] of [[1, 255], [140.5, 100.25], [255, 1]] as const) {
      const parsed = parsePreviewPropsText(JSON.stringify({
        threshold,
        thresholdRed,
        future: { keep: true },
      }));
      expect(parsed.ok, `${threshold}/${thresholdRed}`).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.props).toMatchObject({ threshold, thresholdRed, future: { keep: true } });
    }
    for (const raw of [
      { threshold: 0 },
      { threshold: 256 },
      { threshold: 140.5, thresholdRed: 0 },
      { threshold: "140" },
    ]) {
      expect(parsePreviewPropsText(JSON.stringify(raw)).ok, JSON.stringify(raw)).toBe(false);
    }
  });

  it("adds/removes only the diffusion strength and keeps every other field", () => {
    const latest = {
      strength: 0.25,
      threshold: 160,
      thresholdRed: 90.5,
      serpentine: false,
      density: 5,
      quantity: 6,
      postProcess: "floyd_steinberg" as const,
      futureOption: { nested: { keep: true } },
    };
    expect(previewPropsWithStrength(latest, 0.3)).toEqual({ ...latest, strength: 0.3 });
    expect(previewPropsWithoutStrength(latest)).toEqual({
      threshold: 160,
      thresholdRed: 90.5,
      serpentine: false,
      density: 5,
      quantity: 6,
      postProcess: "floyd_steinberg",
      futureOption: { nested: { keep: true } },
    });
    expect(previewPropsWithStrength(latest, 0).strength).toBe(0);
  });

  it("adds/removes each threshold independently and keeps every other field", () => {
    const latest = {
      threshold: 160,
      thresholdRed: 90.5,
      density: 5,
      quantity: 6,
      postProcess: "threshold_rb" as const,
      futureOption: { nested: { keep: true } },
    };
    expect(previewPropsWithThreshold(latest, 170)).toEqual({ ...latest, threshold: 170 });
    expect(previewPropsWithoutThreshold(latest)).toEqual({
      thresholdRed: 90.5,
      density: 5,
      quantity: 6,
      postProcess: "threshold_rb",
      futureOption: { nested: { keep: true } },
    });
    expect(previewPropsWithThresholdRed(latest, 80.25)).toEqual({ ...latest, thresholdRed: 80.25 });
    expect(previewPropsWithoutThresholdRed(latest)).toEqual({
      threshold: 160,
      density: 5,
      quantity: 6,
      postProcess: "threshold_rb",
      futureOption: { nested: { keep: true } },
    });
    // One threshold helper must never alter the other.
    expect(previewPropsWithThreshold(latest, 255).thresholdRed).toBe(90.5);
    expect(previewPropsWithThresholdRed(latest, 1).threshold).toBe(160);
  });

  it("adds/removes contrast and brightness independently and keeps every other field", () => {
    const latest = {
      contrast: 64,
      brightness: 119,
      threshold: 120,
      density: 5,
      quantity: 6,
      postProcess: "grayscale" as const,
      futureOption: { nested: { keep: true } },
    };
    expect(previewPropsWithContrast(latest, 0)).toEqual({ ...latest, contrast: 0 });
    expect(previewPropsWithoutContrast(latest)).toEqual({
      brightness: 119,
      threshold: 120,
      density: 5,
      quantity: 6,
      postProcess: "grayscale",
      futureOption: { nested: { keep: true } },
    });
    expect(previewPropsWithBrightness(latest, 0.25)).toEqual({ ...latest, brightness: 0.25 });
    expect(previewPropsWithoutBrightness(latest)).toEqual({
      contrast: 64,
      threshold: 120,
      density: 5,
      quantity: 6,
      postProcess: "grayscale",
      futureOption: { nested: { keep: true } },
    });
    // One tone helper must never alter the other.
    expect(previewPropsWithContrast(latest, 127).brightness).toBe(119);
    expect(previewPropsWithBrightness(latest, 255).contrast).toBe(64);
  });

});
