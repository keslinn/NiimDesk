import { describe, expect, it } from "vitest";
import {
  collectExportablePresets,
  presetExportPayload,
  sanitizePresetFilename,
} from "$/utils/preset_export";
import { validPresetEntries } from "$/utils/named_presets";
import { FileUtils } from "$/utils/file_utils";

const raw = (extra: Record<string, unknown> = {}) => ({
  title: "中文 预设/坏:字符?",
  width: 104.9,
  height: 96,
  unit: "px",
  dpmm: 11.81,
  printDirection: "top",
  shape: "rounded_rect",
  split: "vertical",
  splitParts: 3,
  tailPos: "bottom",
  tailLength: 12,
  mirror: "copy",
  storageOnly: "keep",
  offset: { x: -3, y: 4, offsetType: "inner" },
  ...extra,
});

const withoutOffset = (extra: Record<string, unknown> = {}) => {
  const value = raw(extra);
  delete (value as { offset?: unknown }).offset;
  return value;
};

describe("preset export payloads", () => {
  it("exports only definition fields plus a valid offset", () => {
    const entries = validPresetEntries([raw()]);
    expect(entries).toHaveLength(1);
    const payload = presetExportPayload(entries[0]);
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;
    expect(payload.preset).toMatchObject({
      title: "中文 预设/坏:字符?",
      width: 104.9,
      unit: "px",
      dpmm: 11.81,
      printDirection: "top",
      shape: "rounded_rect",
      split: "vertical",
      splitParts: 3,
      tailPos: "bottom",
      tailLength: 12,
      mirror: "copy",
      offset: { x: -3, y: 4, offsetType: "inner" },
    });
    expect(payload.preset).not.toHaveProperty("storageOnly");
  });

  it("preserves old mm values and an outer offset, and refuses present-but-invalid offsets", () => {
    const old = {
      title: "Old mm",
      width: 40,
      height: 12,
      unit: "mm",
      dpmm: 11.81,
      printDirection: "left",
      offset: { x: 7, y: -2, offsetType: "outer" },
    };
    const entries = validPresetEntries([
      old,
      raw({ title: "Wrong type", offset: { x: 1, y: 2, offsetType: "middle" } }),
      raw({ title: "Null offset", offset: null }),
      raw({ title: "String x", offset: { x: "-8", y: 4, offsetType: "outer" } }),
      withoutOffset({ title: "No offset" }),
    ]);
    const first = presetExportPayload(entries[0]);
    expect(first.ok && first.preset).toMatchObject({
      width: 40,
      height: 12,
      unit: "mm",
      offset: { x: 7, y: -2, offsetType: "outer" },
    });
    const wrongType = presetExportPayload(entries[1]);
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) {
      expect(wrongType.reason).toContain("offset.offsetType");
      expect(wrongType.problem).toEqual({
        code: "export-offset",
        path: "offset.offsetType",
        issue: { code: "option", options: ["inner", "outer"] },
      });
    }
    const nullOffset = presetExportPayload(entries[2]);
    expect(nullOffset.ok).toBe(false);
    if (!nullOffset.ok) {
      expect(nullOffset.reason).toContain("offset");
      expect(nullOffset.problem).toMatchObject({ code: "export-offset", path: "offset" });
    }
    const stringX = presetExportPayload(entries[3]);
    expect(stringX.ok).toBe(false);
    if (!stringX.ok) {
      expect(stringX.reason).toContain("offset.x");
      expect(stringX.problem).toMatchObject({ code: "export-offset", path: "offset.x" });
    }
    expect(presetExportPayload(entries[4]).ok).toBe(true);
  });

  it("missing offsets are fine but present invalid ones count as skipped for all export", () => {
    const entries = validPresetEntries([
      withoutOffset({ title: "Missing" }),
      raw({ title: "Valid", offset: { x: -1, y: 2, offsetType: "inner" } }),
      raw({ title: "Null", offset: null }),
      raw({ title: "Bad x", offset: { x: "3", y: 4, offsetType: "outer" } }),
      raw({ title: "Bad type", offset: { x: 1, y: 2, offsetType: "middle" } }),
    ]);
    const collected = collectExportablePresets(entries);
    expect(collected.presets.map((preset) => preset.title)).toEqual(["Missing", "Valid"]);
    expect(collected.skipped).toBe(3);
  });

  it("download entry points throw instead of silently dropping invalid offsets", () => {
    const valid = {
      title: "Shop",
      width: 40,
      height: 12,
      unit: "mm" as const,
      dpmm: 8,
      printDirection: "left" as const,
    };
    expect(() =>
      FileUtils.saveLabelPresetAsJson({ ...valid, offset: { x: "1", y: 2, offsetType: "inner" } as never }),
    ).toThrow();
    expect(() =>
      FileUtils.saveLabelPresetsAsJson([valid, { ...valid, offset: null as never }]),
    ).toThrow();
  });

  it("refuses unrenderable/out-of-range definitions and keeps legitimate decimals", () => {
    const entries = validPresetEntries([
      raw({ title: "Tiny", width: 0.9, height: 96 }),
      raw({ title: "Decimal", width: 104.9, height: 96 }),
      raw({ title: "Too dpmm", dpmm: 5000 }),
      raw({ title: "Bad", width: 0, height: 96 }),
    ]);
    expect(entries.map((entry) => entry.preset.title)).toEqual(["Tiny", "Decimal", "Too dpmm"]);
    const payloads = entries.map(presetExportPayload);
    expect(payloads[0].ok).toBe(false);
    expect(payloads[1].ok).toBe(true);
    expect(payloads[2].ok).toBe(false);
    const collected = collectExportablePresets(entries);
    expect(collected.presets.map((preset) => preset.title)).toEqual(["Decimal"]);
    expect(collected.skipped).toBe(2);
  });

  it("keeps duplicate titles as independent rows", () => {
    const entries = validPresetEntries([
      raw({ title: "Same", width: 100, unit: "px" }),
      raw({ title: "Same", width: 40, unit: "mm" }),
    ]);
    expect(entries).toHaveLength(2);
    const first = presetExportPayload(entries[0]);
    const second = presetExportPayload(entries[1]);
    expect(first.ok && first.preset.width).toBe(100);
    expect(second.ok && second.preset.unit).toBe("mm");
  });
});

describe("preset export filenames", () => {
  it("keeps Chinese and replaces Windows-invalid characters/trailing dots", () => {
    expect(sanitizePresetFilename("中文 预设", "fallback")).toBe("中文 预设");
    expect(sanitizePresetFilename('a/b\\c:d*e?f"g<h>i|j', "fallback")).toBe("a_b_c_d_e_f_g_h_i_j");
    expect(sanitizePresetFilename("name. ", "fallback")).toBe("name");
  });

  it("uses fallback for empty titles and guards reserved names/length", () => {
    expect(sanitizePresetFilename("   ", "preset_123")).toBe("preset_123");
    expect(sanitizePresetFilename("CON", "fallback")).toBe("_CON");
    expect(sanitizePresetFilename("CON.txt", "fallback")).toBe("_CON.txt");
    expect(sanitizePresetFilename("x".repeat(200), "fallback")).toHaveLength(120);
  });
});
