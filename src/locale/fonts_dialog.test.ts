import { describe, expect, it } from "vitest";
import { fontsDialogText } from "./fonts_dialog";
import { MAX_FONT_FILE_BYTES, MAX_USER_FONTS } from "$/utils/import_safety";
import type { FontProblem } from "$/utils/font_problems";

const zh = fontsDialogText.zh_cn;
const en = fontsDialogText.en;

const allProblems: FontProblem[] = [
  { code: "unsupported-format" },
  { code: "file-too-large", maximumBytes: MAX_FONT_FILE_BYTES },
  { code: "family-required" },
  { code: "family-too-long", maximumLength: 80 },
  { code: "family-control-characters" },
  { code: "family-builtin", family: "Brand Sans" },
  { code: "font-load-failed", detail: "decode failed" },
  { code: "compressed-too-large" },
  { code: "storage-unreadable", detail: "Unexpected token" },
  { code: "storage-record-invalid", family: "Brand Sans" },
  { code: "already-installed", family: "Brand Sans" },
  { code: "font-limit", maximum: MAX_USER_FONTS },
  { code: "storage-changed" },
  { code: "font-changed", family: "Brand Sans" },
  { code: "storage-write-failed", detail: "Quota exceeded" },
  { code: "unknown", detail: "boom" },
];

describe("custom font manager copy", () => {
  it("defines the same complete keys and language in both offline packs", () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    expect(zh.lang).toBe("zh-CN");
    expect(en.lang).toBe("en");
    for (const [name, labels] of [["zh_cn", zh], ["en", en]] as const) {
      for (const [key, value] of Object.entries(labels)) {
        if (key === "lang") continue;
        if (typeof value === "string") expect(value, `${name}.${key}`).not.toBe("");
      }
    }
  });

  it("describes browser-local storage and library embedding accurately in both languages", () => {
    expect(zh.localOnlyHint).toContain("此浏览器");
    expect(zh.localOnlyHint).toContain("标签库");
    expect(zh.localOnlyHint).toContain("嵌入");
    expect(zh.localOnlyHint).toContain("当前标签");
    expect(zh.footer).toContain("本地");
    expect(en.localOnlyHint).toContain("stored only in this browser");
    expect(en.localOnlyHint).toContain("Library");
    expect(en.localOnlyHint).toContain("embed");
    expect(en.localOnlyHint).toContain("current label");
    expect(en.footer).toContain("local");
    // The manager must not imply that imports are shared between profiles.
    expect(zh.localOnlyHint).not.toContain("云");
    expect(en.localOnlyHint).not.toContain("cloud");
  });

  it("keeps font names, staff input and raw browser diagnostics unchanged", () => {
    const family = '品牌 “Review, Press” 1';
    const detail = "FontFace.load: Invalid font data (decode 0x2)";

    for (const labels of [zh, en]) {
      expect(labels.failure("import", { code: "family-builtin", family })).toContain(family);
      expect(labels.failure("import", { code: "family-builtin", family })).not.toContain("“”");
      expect(labels.activationFailed([family])).toContain(family);
      expect(labels.missingList([family])).toContain(family);
      expect(labels.removeAria(family, true)).toContain(family);
      expect(labels.removeAria(family, false)).toContain(family);
    }
    for (const problem of [
      { code: "font-load-failed", detail },
      { code: "storage-unreadable", detail },
      { code: "storage-write-failed", detail },
      { code: "unknown", detail },
    ] as FontProblem[]) {
      expect(zh.failure("import", problem)).toContain(detail);
      expect(en.failure("import", problem)).toContain(detail);
    }
  });

  it("distinguishes import and removal and covers every app-controlled cause", () => {
    for (const problem of allProblems) {
      const zhImport = zh.failure("import", problem);
      const enImport = en.failure("import", problem);
      expect(zhImport.startsWith("无法导入字体：")).toBe(true);
      expect(enImport.startsWith("Could not import the font: ")).toBe(true);
      expect(zhImport).not.toBe(enImport);
      expect(zh.failure("remove", problem).startsWith("无法移除字体：")).toBe(true);
      expect(en.failure("remove", problem).startsWith("Could not remove the font: ")).toBe(true);
    }
    // Both the exact limit and the per-profile count remain visible.
    expect(zh.failure("import", { code: "file-too-large", maximumBytes: MAX_FONT_FILE_BYTES })).toContain("4 MB");
    expect(en.failure("import", { code: "file-too-large", maximumBytes: MAX_FONT_FILE_BYTES })).toContain("4 MB");
    expect(zh.failure("import", { code: "font-limit", maximum: MAX_USER_FONTS })).toContain(String(MAX_USER_FONTS));
    expect(en.failure("import", { code: "font-limit", maximum: MAX_USER_FONTS })).toContain(String(MAX_USER_FONTS));
  });

  it("leaves no untranslated prose in the Simplified Chinese controls and causes", () => {
    const stripTechnical = (text: string) =>
      text.replace(/TTF|OTF|WOFF2?|ESC|KB|MB/g, "").replace(/[“”"']/g, "");
    // Raw browser details are diagnostics and stay verbatim, so check only
    // causes without external text. Dynamic family names are staff/document
    // data; use a Chinese name here so any leftover English prose still fails.
    const proseProblems = allProblems
      .filter(problem => !("detail" in problem))
      .map(problem => "family" in problem
        ? { ...problem, family: "品牌字体" }
        : problem);
    const visible = [
      zh.title,
      zh.close,
      zh.familyLabel,
      zh.familyPlaceholder,
      zh.importFont,
      zh.importing,
      zh.localOnlyHint,
      zh.missingTitle,
      zh.missingFallback,
      zh.used,
      zh.remove,
      zh.empty,
      zh.footer,
      zh.done,
      zh.installed(2),
      zh.activationFailed(["品牌字体"]),
      zh.missingList(["品牌字体"]),
      zh.removeAria("品牌字体", true),
      ...proseProblems.map(problem => zh.failure("import", problem)),
      ...proseProblems.map(problem => zh.failure("remove", problem)),
    ];
    for (const text of visible) {
      expect(stripTechnical(text)).not.toMatch(/[A-Za-z]/);
    }
  });

  it("leaves no Chinese fallback in the English controls and causes", () => {
    const visible = [
      en.title,
      en.close,
      en.familyLabel,
      en.familyPlaceholder,
      en.importFont,
      en.importing,
      en.localOnlyHint,
      en.missingTitle,
      en.missingFallback,
      en.used,
      en.remove,
      en.empty,
      en.footer,
      en.done,
      en.installed(2),
      en.activationFailed(["Brand Sans"]),
      en.missingList(["Brand Sans"]),
      en.removeAria("Brand Sans", true),
      ...allProblems.map(problem => en.failure("import", problem)),
      ...allProblems.map(problem => en.failure("remove", problem)),
    ];
    expect(visible.join(" ")).not.toMatch(/[\u3400-\u9fff]/);
  });

  it("states in-use and missing status in both languages", () => {
    expect(zh.used).toContain("当前标签");
    expect(en.used).toBe("USED BY CURRENT LABEL");
    expect(zh.removeAria("Brand Sans", true)).toContain("当前标签正在使用");
    expect(en.removeAria("Brand Sans", true)).toContain("used by the current label");
    expect(zh.removeAria("Brand Sans", false)).not.toContain("当前标签正在使用");
    expect(en.removeAria("Brand Sans", false)).not.toContain("used by the current label");
    expect(zh.missingTitle).toContain("无法确认");
    expect(zh.missingTitle).not.toContain("缺少");
    expect(en.missingTitle).toContain("unconfirmed");
    expect(en.missingTitle).not.toContain("Missing");
    expect(zh.missingFallback).toContain("无法确认");
    expect(zh.missingFallback).toContain("可能");
    expect(zh.missingFallback).toContain("回退字体");
    expect(zh.missingFallback).not.toContain("当前显示的是回退字体");
    expect(en.missingFallback).toContain("may use a fallback");
    expect(en.missingFallback).not.toContain("would be used");
    expect(en.missingFallback).not.toContain("Fallback fonts are shown");
  });
});
