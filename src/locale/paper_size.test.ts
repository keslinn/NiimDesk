import { describe, expect, it } from "vitest";
import {
  paperSizeAttemptText,
  paperSizeConflictText,
  paperSizeFailureText,
  paperSizeSourceText,
} from "./paper_size";
import type {
  PaperSizeConflict,
  PaperSizeFailure,
  PaperSizeResolutionAttempt,
} from "$/utils/paper_size";

const failures: PaperSizeFailure[] = [
  { code: "no-paper" },
  { code: "invalid-paper" },
  { code: "missing-dimensions" },
  {
    code: "unsupported-resolution",
    details: [
      { kind: "unsupported", value: 400, source: "capabilities" },
      { kind: "unsupported", value: 99, source: "device" },
    ],
    modelledDpi: 203,
  },
  {
    code: "live-unsupported-resolution",
    details: [{ kind: "unsupported", value: 99, source: "device" }],
    modelledDpi: 203,
  },
  { code: "unknown-resolution" },
  { code: "cross-too-small", axis: "height", alignedCross: 4, limited: true, headPixels: 384 },
  { code: "cross-too-small", axis: "width", alignedCross: 0, limited: false },
  { code: "raster", problem: { code: "raster-dimension", width: 20000, height: 120, maximumDimension: 16384 } },
  { code: "raster", problem: { code: "raster-pixels", width: 10000, height: 10000, maximumPixels: 50_000_000 } },
];

const attempts: PaperSizeResolutionAttempt[] = [
  { kind: "valid", dpmm: 8, dpi: 203, source: "device" },
  { kind: "valid", dpmm: 11.81, dpi: 300, source: "model" },
  { kind: "unsupported", value: 99, source: "device" },
  { kind: "unsupported", value: 400, source: "capabilities" },
  { kind: "unsupported", value: undefined, source: "model" },
];

const conflicts: PaperSizeConflict[] = [
  {
    code: "resolution",
    chosen: { source: "device", dpi: 203 },
    other: { source: "capabilities", dpi: 300 },
  },
  {
    code: "unsupported-resolution",
    attempt: { kind: "unsupported", value: 99, source: "device" },
    chosen: { source: "capabilities", dpi: 300 },
  },
  {
    code: "printhead",
    chosen: { source: "device", pixels: 384 },
    other: { source: "model", pixels: 203 },
  },
];

describe("paper size localization", () => {
  it("preserves the English wording used by existing callers", () => {
    expect(paperSizeFailureText("en", { code: "no-paper" }))
      .toBe("No paper information is available from this device.");
    expect(paperSizeFailureText("en", {
      code: "cross-too-small",
      axis: "height",
      alignedCross: 4,
      limited: true,
      headPixels: 384,
    })).toBe("The height across the printhead is only 4 dots after the 384 dot printhead limit and 8-dot alignment; the document was not changed.");
    expect(paperSizeConflictText("en", conflicts[2]))
      .toBe("Printhead width conflict: device reports 384 px but local model data reports 203 px; using device.");
    expect(paperSizeAttemptText("en", attempts[2])).toContain("resolution class 99");
  });

  it("renders every structured failure in both languages without changing values", () => {
    for (const failure of failures) {
      const zh = paperSizeFailureText("zh_cn", failure);
      const en = paperSizeFailureText("en", failure);
      expect(zh.length, failure.code).toBeGreaterThan(0);
      expect(en.length, failure.code).toBeGreaterThan(0);
      expect(zh, failure.code).not.toBe(en);
    }

    const dimension = paperSizeFailureText("zh_cn", failures[8]);
    expect(dimension).toContain("20000");
    expect(dimension).toContain("16384");
    const pixels = paperSizeFailureText("zh_cn", failures[9]);
    expect(pixels).toContain("10000");
    const limited = paperSizeFailureText("zh_cn", failures[6]);
    expect(limited).toContain("384");
    expect(limited).toContain("4");
    expect(limited).toContain("高度");
  });

  it("keeps protocol class numbers and source values while localizing the sentence", () => {
    const classConflict = conflicts[1];
    const zh = paperSizeConflictText("zh_cn", classConflict);
    const en = paperSizeConflictText("en", classConflict);
    expect(zh).toContain("分辨率等级 99");
    expect(zh).not.toContain("99 dpi");
    expect(zh).toContain("打印机能力");
    expect(zh).toContain("300");
    expect(en).toContain("resolution class 99");
    expect(en).not.toContain("99 dpi");
    expect(en).toContain("printer capabilities");
    expect(paperSizeSourceText("zh_cn", "model")).toBe("本地型号资料");
    expect(paperSizeSourceText("en", "model")).toBe("local model data");
  });
});
