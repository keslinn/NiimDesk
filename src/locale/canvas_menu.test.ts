import { describe, expect, it } from "vitest";
import { canvasMenuText, type CanvasMenuLabels } from "./canvas_menu";

const visibleKeys = [
  "copy", "cut", "paste", "duplicate", "group", "ungroup", "front", "back",
  "lock", "delete",
] as const;

describe("canvas menu resources", () => {
  it("provides complete Simplified Chinese and English text for every visible entry", () => {
    for (const locale of ["zh_cn", "en"] as const) {
      const labels: CanvasMenuLabels = canvasMenuText[locale];
      for (const key of visibleKeys) expect(labels[key].trim(), `${locale}.${key}`).not.toBe("");
      for (const key of visibleKeys) expect(labels[key], key).not.toMatch(/Ctrl|⌘|Cmd|Del\b/);
      expect(labels.menuLabel.trim()).not.toBe("");
    }
  });

  it("keeps the visible Chinese labels distinct from the English fallback", () => {
    for (const key of visibleKeys) {
      expect(canvasMenuText.zh_cn[key], key).not.toBe(canvasMenuText.en[key]);
    }
    expect(canvasMenuText.zh_cn.menuLabel).not.toBe(canvasMenuText.en.menuLabel);
  });
});
