import { describe, expect, it } from "vitest";
import {
  crossAxisPixels,
  encodedColumns,
  rasterPixels,
  labelHeadWarnings,
  printPreviewHeadWarning,
  printPreviewHeadWarningState,
  printPreviewHeadWarningText,
} from "$/utils/printhead_warnings";
import { propsPanelText } from "$/locale/props_panel";

const size = { width: 241, height: 97 };

describe("printhead warning geometry", () => {
  it("uses height for left and width for top", () => {
    expect(crossAxisPixels("left", size)).toBe(97);
    expect(crossAxisPixels("top", { width: 97, height: 241 })).toBe(97);
  });

  it("uses the integer pixels the canvas actually rasterises", () => {
    expect(rasterPixels(104.9)).toBe(104);
    expect(rasterPixels(97.9)).toBe(97);
    expect(crossAxisPixels("left", { width: 241, height: 104.9 })).toBe(104);
    expect(crossAxisPixels("top", { width: 104.9, height: 241 })).toBe(104);
    expect(encodedColumns(104.9)).toBe(104);
  });

  it("does not report a fractional 104.9 px cross axis as 112 columns", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size: { width: 241, height: 104.9 },
      head: { pixels: 104, source: "device" },
    });
    expect(warnings).toEqual([]);
    const topWarnings = labelHeadWarnings({
      direction: "top",
      size: { width: 104.9, height: 241 },
      head: { pixels: 104, source: "device" },
    });
    expect(topWarnings).toEqual([]);
  });

  it("truncates 97.9 to 97 before computing padding-only overflow", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size: { width: 241, height: 97.9 },
      head: { pixels: 100, source: "device" },
    });
    expect(warnings.join(" ")).toContain("97 px fits the 100 px printhead");
    expect(warnings.join(" ")).toContain("encodes 104 columns");
    expect(warnings.join(" ")).not.toContain("97.9");
  });

  it("pads the cross axis up to whole 8-dot columns", () => {
    expect(encodedColumns(97)).toBe(104);
    expect(encodedColumns(96)).toBe(96);
    expect(encodedColumns(0)).toBe(0);
  });

  it("distinguishes a width that fits from an encoded width that does not", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size,
      head: { pixels: 100, source: "device" },
    });
    expect(warnings.join(" ")).toContain("97 px fits the 100 px printhead");
    expect(warnings.join(" ")).toContain("encodes 104 columns");
    expect(warnings.join(" ")).toContain("not a multiple of 8");
  });

  it("accepts encoded 104 columns at a 104 px head without overflow", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size,
      head: { pixels: 104, source: "capabilities" },
    });
    expect(warnings.join(" ")).not.toContain("exceeds");
    expect(warnings.join(" ")).toContain("pads it to 104 columns");
  });

  it("treats a width equal to the head as fitting, with padding overflow separately", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size,
      head: { pixels: 97, source: "device" },
    });
    expect(warnings.join(" ")).toContain("97 px fits the 97 px printhead");
    expect(warnings.join(" ")).toContain("encodes 104 columns");
    expect(warnings.join(" ")).not.toContain("97 px exceeds");
    expect(printPreviewHeadWarning(241, 97, "left", 97)).toContain("fits the 97 px printhead");
  });

  it("reports a raw cross-head overflow", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size: { width: 120, height: 120 },
      head: { pixels: 104, source: "model" },
    });
    expect(warnings[0]).toContain("120 px exceeds the 104 px printhead");
  });

  it("flags a direction different from the model recommendation", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size: { width: 96, height: 96 },
      recommendedDirection: "top",
    });
    expect(warnings.join(" ")).toContain("recommends Top direction; this label is Left");
    expect(warnings.join(" ")).not.toContain("multiple of 8");
  });

  it("keeps the alignment warning when no head is known", () => {
    const warnings = labelHeadWarnings({ direction: "top", size: { width: 97, height: 241 } });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("not a multiple of 8");
  });

  it("warns from rendered dimensions and separates padding-only overflow", () => {
    expect(printPreviewHeadWarning(241, 97, "left", 100)).toContain("97 px fits the 100 px printhead");
    expect(printPreviewHeadWarning(97, 241, "top", 100)).toContain("encodes 104 columns");
    const alignedOverflow = printPreviewHeadWarning(120, 120, "left", 104);
    expect(alignedOverflow).toContain("120 px exceeds the 104 px printhead (120 encoded columns)");
    expect(alignedOverflow).not.toContain("pads");
    expect(printPreviewHeadWarning(241, 104, "left", 104)).toBe("");
    expect(printPreviewHeadWarning(241, 97, "left", undefined)).toBe("");
  });
});

describe("rendered preview warning facts", () => {
  it("keeps the rendered values so the text can follow a later language change", () => {
    expect(printPreviewHeadWarningState(240, 96, "left", 384)).toBeNull();
    const warning = printPreviewHeadWarningState(240, 696, "left", 384);
    expect(warning).toEqual({
      kind: "crossHeadExceeds",
      cross: 696,
      head: 384,
      encoded: 696,
      padded: false,
    });
    expect(printPreviewHeadWarningText("zh_cn", warning!))
      .toBe("渲染后的横向宽度 696 px 超出 384 px 打印头（编码为 696 列）。");
    expect(printPreviewHeadWarningText("en", warning!))
      .toBe("Rendered cross-head width 696 px exceeds the 384 px printhead (696 encoded columns).");
  });

  it("separates padding-only and padded overflows in both languages", () => {
    const padding = printPreviewHeadWarningState(241, 97, "left", 100);
    expect(padding).toEqual({
      kind: "paddingExceeds",
      cross: 97,
      head: 100,
      encoded: 104,
    });
    expect(printPreviewHeadWarningText("zh_cn", padding!))
      .toBe("渲染后的横向宽度 97 px 未超出 100 px 打印头，但按 8 点补齐后编码为 104 列，仍然超出。");
    expect(printPreviewHeadWarningText("en", padding!))
      .toBe("Rendered cross-head width 97 px fits the 100 px printhead, but 8-dot padding encodes 104 columns, exceeding it.");

    const padded = printPreviewHeadWarningState(120, 100, "left", 95);
    expect(padded).toMatchObject({ kind: "crossHeadExceeds", cross: 100, encoded: 104, padded: true });
    expect(printPreviewHeadWarningText("zh_cn", padded!))
      .toBe("渲染后的横向宽度 100 px 超出 95 px 打印头；编码时会补齐到 104 列。");
    expect(printPreviewHeadWarningText("en", padded!))
      .toBe("Rendered cross-head width 100 px exceeds the 95 px printhead; the encoder pads it to 104 columns.");
  });
});

describe("localized printhead warnings", () => {
  const zh = propsPanelText.zh_cn.paper.warnings;

  it("uses the supplied language for every inline label warning", () => {
    const overflow = labelHeadWarnings({
      direction: "left",
      size: { width: 120, height: 120 },
      head: { pixels: 104, source: "model" },
    }, zh);
    expect(overflow[0]).toBe("标签横向宽度 120 px 超出 104 px 打印头（本地型号资料）。");

    const padding = labelHeadWarnings({
      direction: "left",
      size,
      head: { pixels: 100, source: "capabilities" },
    }, zh);
    expect(padding.join(" ")).toContain("标签横向宽度 97 px 未超出 100 px 打印头（打印机能力）");
    expect(padding.join(" ")).toContain("编码为 104 列");
    expect(padding.join(" ")).toContain("不是 8 的倍数");

    const direction = labelHeadWarnings({
      direction: "left",
      size: { width: 96, height: 96 },
      recommendedDirection: "top",
    }, zh);
    expect(direction.join(" ")).toContain("设备型号建议出纸方向为向上；当前标签为向左");

    const alignment = labelHeadWarnings({
      direction: "top",
      size: { width: 97, height: 241 },
    }, zh);
    expect(alignment).toHaveLength(1);
    expect(alignment[0]).toBe("标签横向宽度 97 px 不是 8 的倍数；编码时会补齐到 104 列。");
  });

  it("keeps the original English wording when no language is supplied", () => {
    const warnings = labelHeadWarnings({
      direction: "left",
      size,
      head: { pixels: 100, source: "device" },
    });
    expect(warnings.join(" ")).toContain("Cross-head width 97 px fits the 100 px printhead (device)");
  });
});
