import { describe, expect, it } from "vitest";
import { parsePresetImport } from "$/utils/preset_import";

const base = {
  title: "中文 Shop",
  width: 40,
  height: 12,
  unit: "mm",
  dpmm: 11.81,
  printDirection: "left",
  shape: "rect",
};

describe("preset import parsing", () => {
  it("parses one object and an array while preserving supported values", () => {
    const single = parsePresetImport(JSON.stringify({ ...base, offset: { x: -2, y: 3, offsetType: "outer" } }));
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    expect(single.presets).toHaveLength(1);
    expect(single.presets[0]).toMatchObject({
      title: "中文 Shop",
      width: 40,
      height: 12,
      unit: "mm",
      dpmm: 11.81,
      printDirection: "left",
      offset: { x: -2, y: 3, offsetType: "outer" },
    });

    const list = parsePresetImport(JSON.stringify([base, { ...base, title: "Second", width: 104.9, unit: "px" }]));
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    expect(list.presets.map((preset) => preset.title)).toEqual(["中文 Shop", "Second"]);
    expect(list.presets[1]).toMatchObject({ width: 104.9, unit: "px" });
  });

  it("strips unknown fields from imported records", () => {
    const parsed = parsePresetImport(JSON.stringify({ ...base, unknown: "drop", nested: { x: 1 } }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.presets[0]).not.toHaveProperty("unknown");
    expect(parsed.presets[0]).not.toHaveProperty("nested");
  });

  it("rejects malformed JSON, wrong roots and empty arrays", () => {
    const malformed = parsePresetImport("{");
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.problem).toEqual({ code: "file-json" });
    expect(parsePresetImport("null").ok).toBe(false);
    expect(parsePresetImport("42").ok).toBe(false);
    const empty = parsePresetImport("[]");
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.problem).toEqual({ code: "file-empty" });
  });

  it("rejects bad fields, unrenderable sizes and invalid offsets with record paths", () => {
    const badField = parsePresetImport(JSON.stringify([{ ...base, width: 0 }]));
    expect(badField.ok).toBe(false);
    if (!badField.ok) {
      expect(badField.reason).toContain("Record 1");
      expect(badField.problem).toEqual({
        code: "file-record",
        index: 0,
        path: "width",
        issue: { code: "too-small", minimum: 0, inclusive: false },
      });
    }
    const tiny = parsePresetImport(JSON.stringify([{ ...base, width: 0.9, unit: "px" }]));
    expect(tiny.ok).toBe(false);
    if (!tiny.ok) {
      expect(tiny.reason).toContain("Record 1");
      expect(tiny.problem).toEqual({
        code: "file-unrenderable",
        index: 0,
        problem: { code: "raster-empty" },
      });
    }
    const badOffset = parsePresetImport(JSON.stringify({ ...base, offset: { x: "1", y: 2, offsetType: "inner" } }));
    expect(badOffset.ok).toBe(false);
    if (!badOffset.ok) {
      expect(badOffset.reason).toContain("offset.x");
      expect(badOffset.problem).toMatchObject({
        code: "file-offset",
        index: 0,
        path: "offset.x",
      });
    }
    const nullOffset = parsePresetImport(JSON.stringify({ ...base, offset: null }));
    expect(nullOffset.ok).toBe(false);
    if (!nullOffset.ok) {
      expect(nullOffset.problem).toMatchObject({
        code: "file-offset",
        index: 0,
        path: "offset",
      });
    }
  });

  it("accepts records without an offset", () => {
    const parsed = parsePresetImport(JSON.stringify(base));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.presets[0]).not.toHaveProperty("offset");
  });
});
