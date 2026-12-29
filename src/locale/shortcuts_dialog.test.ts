import { describe, expect, it } from "vitest";
import { shortcutsDialogText, type ShortcutsDialogLabels } from "./shortcuts_dialog";

const locales = ["zh_cn", "en"] as const;

const expectedKeys = [
  "Ctrl+C / X / V",
  "Ctrl+D",
  "Del",
  "Ctrl+A",
  "Ctrl+Z / Ctrl+Shift+Z",
  "Ctrl+S / ⌘S",
  "Ctrl+G / Ctrl+Shift+G",
  "方向键",
  "Shift+方向键",
  "Esc",
  "Ctrl+滚轮 / 双指缩放",
  "空格+拖拽 / 中键拖拽",
  "Ctrl+0",
  "Ctrl+1",
  "?",
];

const englishKeys = [
  "Ctrl+C / X / V",
  "Ctrl+D",
  "Del",
  "Ctrl+A",
  "Ctrl+Z / Ctrl+Shift+Z",
  "Ctrl+S / ⌘S",
  "Ctrl+G / Ctrl+Shift+G",
  "Arrow keys",
  "Shift+Arrow",
  "Esc",
  "Ctrl+wheel / Pinch",
  "Space+drag / middle-drag",
  "Ctrl+0",
  "Ctrl+1",
  "?",
];

describe("shortcut help resources", () => {
  it("provides three complete sections and fifteen rows in both languages", () => {
    for (const locale of locales) {
      const labels: ShortcutsDialogLabels = shortcutsDialogText[locale];
      expect(labels.title.trim(), locale).not.toBe("");
      expect(labels.close.trim(), locale).not.toBe("");
      expect(labels.sections).toHaveLength(3);
      const entries = labels.sections.flatMap(section => section.entries);
      expect(entries).toHaveLength(15);
      for (const section of labels.sections) {
        expect(section.title.trim(), `${locale} section title`).not.toBe("");
        expect(section.entries.length, `${locale}.${section.title}`).toBeGreaterThan(0);
      }
      for (const entry of entries) {
        expect(entry.label.trim(), `${locale} entry label`).not.toBe("");
        expect(entry.keys.trim(), `${locale}.${entry.label}`).not.toBe("");
      }
    }
    expect(shortcutsDialogText.zh_cn.lang).toBe("zh-CN");
    expect(shortcutsDialogText.en.lang).toBe("en");
  });

  it("matches the editor and canvas shortcut values exactly", () => {
    expect(shortcutsDialogText.zh_cn.sections.flatMap(section => section.entries.map(entry => entry.keys)))
      .toEqual(expectedKeys);
    expect(shortcutsDialogText.en.sections.flatMap(section => section.entries.map(entry => entry.keys)))
      .toEqual(englishKeys);
  });

  it("uses translated operation names and accessible names instead of English fallbacks", () => {
    const zh = shortcutsDialogText.zh_cn;
    const en = shortcutsDialogText.en;
    expect(zh.title).not.toBe(en.title);
    expect(zh.close).not.toBe(en.close);
    expect(zh.sections.map(section => section.title))
      .not.toEqual(en.sections.map(section => section.title));
    const zhLabels = zh.sections.flatMap(section => section.entries.map(entry => entry.label));
    const enLabels = en.sections.flatMap(section => section.entries.map(entry => entry.label));
    expect(zhLabels).toHaveLength(15);
    expect(enLabels).toHaveLength(15);
    for (let index = 0; index < zhLabels.length; index++) {
      expect(zhLabels[index], `row ${index}`).not.toBe(enLabels[index]);
    }
  });
});
