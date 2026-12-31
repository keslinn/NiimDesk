import { describe, expect, it } from "vitest";
import { propsPanelText } from "./props_panel";

type PaperText = typeof propsPanelText.en.paper;
type Leaf = { path: string; text: string };

/** Call each localized formatter with representative values so the test also
 *  covers the interpolated size, offset and device-warning prompts. */
const samples = ["X", 2, -1, "设备"] as const;

function collectLeaves(value: unknown, path: string[] = []): Leaf[] {
  if (typeof value === "string") return [{ path: path.join("."), text: value }];
  if (typeof value === "function") {
    const args = samples.slice(0, (value as (...args: unknown[]) => string).length);
    const text = (value as (...args: unknown[]) => string)(...args);
    return [{ path: path.join("."), text }];
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => collectLeaves(child, [...path, key]));
  }
  return [];
}

describe("text object settings text", () => {
  const zh = propsPanelText.zh_cn.text;
  const en: typeof propsPanelText.en.text = propsPanelText.en.text;

  it("covers every text control in both languages without an empty fallback", () => {
    const zhLeaves = collectLeaves(zh);
    const enLeaves = collectLeaves(en);
    expect(zhLeaves.map(leaf => leaf.path)).toEqual(enLeaves.map(leaf => leaf.path));
    for (const leaf of zhLeaves) {
      expect(leaf.text.trim(), `zh_cn ${leaf.path}`).not.toBe("");
    }
    for (const leaf of enLeaves) {
      expect(leaf.text.trim(), `en ${leaf.path}`).not.toBe("");
    }
  });

  it("keeps the visible state and spoken action in the selected language", () => {
    expect(zh.state(zh.bold, "on")).toBe("加粗：开");
    expect(zh.state(zh.bold, "off")).toBe("加粗：关");
    expect(zh.state(zh.autoFit, "mixed")).toBe("文字过长时自动缩小：多种");
    expect(zh.state(zh.autoWidth, "off")).toBe("自动宽度：关");
    expect(zh.alignAction(zh.alignOptions.left)).toBe("文本对齐：左");
    expect(zh.alignAction(zh.alignOptions.right)).toBe("文本对齐：右");

    expect(zh.size).toBe("字号 · pt");
    expect(zh.fontSizeOption("50.5")).toBe("50.5 pt");
    expect(en.size).toBe("Size · pt");
    expect(en.fontSizeOption("50.5")).toBe("50.5 pt");
    expect(en.sizeMixed).toBe("Mixed");
    expect(en.on).toBe("ON");
    expect(en.off).toBe("OFF");
    expect(en.mixed).toBe("MIXED");
    expect(en.state(en.bold, "on")).toBe("Bold: on");
    expect(en.state(en.bold, "mixed")).toBe("Bold: mixed");
    expect(en.alignAction(en.alignOptions.center)).toBe("Align text: center");
    expect(zh.autoWidth).toBe("自动宽度");
    expect(en.autoWidth).toBe("Auto width");
    expect(zh.autoFit).toBe("文字过长时自动缩小");
    expect(en.autoFit).toBe("Shrink text when too long");
    expect(zh.spacing).toBe("字间距");
    expect(zh.lineHeight).toBe("行距");
    expect(en.spacing).toBe("Character spacing");
    expect(en.lineHeight).toBe("Line height");
    expect(zh.anchor).toBe("垂直固定位置");
    expect(en.anchor).toBe("Vertical fixed position");
    expect(zh.anchorOptions).toEqual({
      top: "顶部固定，向下扩展",
      center: "中部固定，上下扩展",
      bottom: "底部固定，向上扩展",
    });
    expect(zh.autoHeight).toBe("自动高度");
    expect(en.autoHeight).toBe("Auto height");
    expect(zh.columnSpacing).toBe("列距");
    expect(en.columnSpacing).toBe("Column spacing");
    for (const text of [zh, en]) {
      for (const retired of ["fitLabel", "fitHeightHint", "wrapHeight"]) expect(text).not.toHaveProperty(retired);
    }
    expect(zh.fillLabel).toBe("铺满标签");
    expect(en.fillLabel).toBe("Fill label");
  });
});

describe("paper settings text", () => {
  const zh = propsPanelText.zh_cn.paper;
  const en: PaperText = propsPanelText.en.paper;

  it("covers every paper control in both languages without an empty fallback", () => {
    const zhLeaves = collectLeaves(zh);
    const enLeaves = collectLeaves(en);
    expect(zhLeaves.map(leaf => leaf.path)).toEqual(enLeaves.map(leaf => leaf.path));
    for (const leaf of zhLeaves) {
      expect(leaf.text.trim(), `zh_cn ${leaf.path}`).not.toBe("");
    }
    for (const leaf of enLeaves) {
      expect(leaf.text.trim(), `en ${leaf.path}`).not.toBe("");
    }
  });

  it("keeps limit values inside the localized text", () => {
    expect(zh.sizeError(16384, 50_000_000)).toContain("16384");
    expect(zh.sizeError(16384, 50_000_000)).toContain((50_000_000).toLocaleString());
    expect(zh.tailLength).toBe("纸尾长度 · mm");
    expect(zh.tailLengthError("15.875")).toContain("0 到 15.875 mm");
    expect(zh.tailLengthError("15.875")).toContain("不能占满标签");
    expect(zh.tailLengthError("15.875")).not.toMatch(/像素|px/);
    expect(en.tailLength).toBe("Tail length · mm");
    expect(en.tailLengthError("15.875")).toContain("0 to 15.875 mm");
    expect(en.tailLengthError("15.875")).toContain("whole label");
    expect(en.tailLengthError("15.875")).not.toMatch(/pixel/i);
  });

  it("describes the grey tail as a temporary off-paper area with accurate print and save promises", () => {
    for (const [text, language] of [[zh, "zh_cn"], [en, "en"]] as const) {
      expect(text.tailHint, language).not.toMatch(/[;:；：]/);
      expect(text.tailHint, language).not.toMatch(/印前|prepress/i);
      expect(text.tailHint, language).not.toMatch(/对折段|fold-over/i);
    }
    expect(zh.tailHint).toContain("灰色纸尾是纸外临时区域");
    expect(zh.tailHint).toContain("只保留在当前编辑中");
    expect(zh.tailHint).toContain("不会写入保存的模板");
    expect(zh.tailHint).toContain("也不会打印");
    expect(zh.tailHint).toContain("只打印白色区域内的部分");
    expect(zh.tailHint).toContain("保存时仍会完整保留");
    expect(zh.tailHint).toContain("仍会阻止打印");
    expect(zh.tailHint).toContain("翻转镜像仅用于两折");
    expect(zh.tailHint).toContain("多折请使用复制");

    expect(en.tailHint).toContain("temporary area outside the paper");
    expect(en.tailHint).toContain("stay only in the current edit");
    expect(en.tailHint).toContain("are not included in saved templates");
    expect(en.tailHint).toContain("do not print");
    expect(en.tailHint).toContain("prints only the part over the white area");
    expect(en.tailHint).toContain("still saved in full");
    expect(en.tailHint).toContain("still blocks printing");
    expect(en.tailHint).toContain("Flip mirror is only for two parts");
    expect(en.tailHint).toContain("For more parts use copy");
  });

  it("keeps the original English wording for the empty selection", () => {
    expect(en.size).toBe("Canvas size");
    expect(en.width).toBe("W · mm");
    expect(en.height).toBe("H · mm");
    expect(en.direction).toBe("Feed direction");
    expect(en.directions.bottom).toBe("Bottom");
    expect(en.resolutionHint)
      .toBe("Changing resolution preserves paper and artwork dimensions.");
  });
});

describe("image settings text", () => {
  const zh = propsPanelText.zh_cn.image;
  const en: typeof propsPanelText.en.image = propsPanelText.en.image;

  it("covers every image control in both languages without an empty fallback", () => {
    const zhLeaves = collectLeaves(zh);
    const enLeaves = collectLeaves(en);
    expect(zhLeaves.map(leaf => leaf.path)).toEqual(enLeaves.map(leaf => leaf.path));
    for (const leaf of zhLeaves) {
      expect(leaf.text.trim(), `zh_cn ${leaf.path}`).not.toBe("");
    }
    for (const leaf of enLeaves) {
      expect(leaf.text.trim(), `en ${leaf.path}`).not.toBe("");
    }
  });

  it("pins the visible image action names in both languages", () => {
    expect(zh.replace).toBe("替换图片");
    expect(zh.fit).toBe("适应标签");
    expect(zh.flipH).toBe("水平翻转");
    expect(zh.flipV).toBe("垂直翻转");
    expect(zh.invert).toBe("图片反相");
    expect(zh.blackWhite).toBe("黑白滤镜");
    expect(zh.crop).toBe("裁切（%）");
    expect(zh.cropSides).toEqual({ left: "左", right: "右", top: "上", bottom: "下" });
    expect(zh.resetCrop).toBe("重置裁切");

    expect(en.replace).toBe("Replace");
    expect(en.fit).toBe("Fit to label");
    expect(en.flipH).toBe("Flip H");
    expect(en.flipV).toBe("Flip V");
    expect(en.invert).toBe("Invert image");
    expect(en.blackWhite).toBe("B&W filter");
    expect(en.crop).toBe("Crop (%)");
    expect(en.cropSides).toEqual({ left: "Left", right: "Right", top: "Top", bottom: "Bottom" });
    expect(en.resetCrop).toBe("Reset crop");

    expect(zh.tone).toBe("图像处理");
    expect(zh.contrast).toBe("对比度");
    expect(zh.threshold).toBe("黑白阈值");
    expect(zh.dither).toBe("抖动");
    expect(zh.ditherOptions).toEqual({ none: "关闭", ordered: "有序 · Bayer 4", diffusion: "误差扩散" });
    expect(zh.resetTone).toBe("重置图像处理");
    expect(en.tone).toBe("Image processing");
    expect(en.contrast).toBe("Contrast");
    expect(en.threshold).toBe("Black/white threshold");
    expect(en.dither).toBe("Dither");
    expect(en.ditherOptions).toEqual({ none: "Off", ordered: "Ordered · Bayer 4", diffusion: "Error diffusion" });
    expect(en.resetTone).toBe("Reset image processing");
  });

  it("describes replacement, center-based fitting and source-relative crop without overclaiming", () => {
    expect(zh.replaceHint).toContain("选择本地图片");
    expect(en.replaceHint).toContain("Choose a local image");
    expect(zh.replaceHint).toContain("裁切会重置");
    expect(en.replaceHint).toContain("crop is reset");
    expect(zh.fitHint).toContain("可打印区域");
    expect(zh.fitHint).toContain("图片中心");
    expect(zh.fitHint).toContain("未落入任何段");
    expect(en.fitHint).toContain("printable area");
    expect(en.fitHint).toContain("image center");
    expect(en.fitHint).toContain("outside every segment");
    expect(zh.cropHint).toContain("源图宽高");
    expect(zh.cropHint).toContain("0–45%");
    expect(en.cropHint).toContain("source image width or height");
    expect(en.cropHint).toContain("45%");
    expect(zh.invertHint).toContain("保存");
    expect(zh.blackWhiteHint).toContain("可保留灰度");
    expect(zh.blackWhiteHint).toContain("最终输出随打印设置");
    expect(en.blackWhiteHint).toContain("saved with the label");
    expect(en.blackWhiteHint).toContain("final output follows the print settings");
    for (const text of [zh.toneHint, en.toneHint]) {
      expect(text).toContain("-100");
      expect(text).toContain("255");
      expect(text).toMatch(/整页|whole-page/);
      expect(text).toMatch(/不.*再次抖动|not dithered again/);
    }
    expect(zh.cropFlip).toBe("裁切与翻转");
    expect(en.cropFlip).toBe("Crop & flip");
    expect(zh.adjusted).toBe("已调整");
    expect(en.adjusted).toBe("Adjusted");
    expect(zh.resetToneHint).toContain("关闭图片反相、黑白滤镜");
    expect(zh.resetToneHint).toContain("保留裁切和翻转");
    expect(en.resetToneHint).toContain("Keep crop and flips");
    expect(en.resetToneHint).toContain("Invert");
  });
});

describe("empty selection guidance", () => {
  it("covers adding, selecting and editing in both languages", () => {
    const zh = propsPanelText.zh_cn.emptyHint;
    const en = propsPanelText.en.emptyHint;
    expect(zh.trim()).not.toBe("");
    expect(en.trim()).not.toBe("");
    expect(zh).toContain("从工具栏添加对象");
    expect(zh).toContain("选择与编辑");
    expect(zh).toContain("双击文字");
    expect(en).toBe("Add an object from the tool rail, or click one on the canvas to select and edit it. Double-click text to type.");
    expect(en).toContain("Add an object");
    expect(en).toContain("select and edit");
    expect(en).toContain("Double-click text");
  });
});
