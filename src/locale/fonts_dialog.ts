// Employee-facing text of the custom font manager. Font family names, the
// staff-entered override, technical file types, byte counts and raw browser
// diagnostics stay unchanged; only the surrounding reasons and controls
// follow the live interface language.

import type { InterfaceLocale } from "$/locale/interface_language";
import type { FontProblem } from "$/utils/font_problems";

export type FontsDialogAction = "import" | "remove";

export type FontsDialogLabels = {
  readonly lang: "zh-CN" | "en";
  readonly title: string;
  readonly close: string;
  readonly installed: (count: number) => string;
  readonly familyLabel: string;
  readonly familyPlaceholder: string;
  readonly importFont: string;
  readonly importing: string;
  readonly localOnlyHint: string;
  readonly activationFailed: (families: readonly string[]) => string;
  readonly missingTitle: string;
  readonly missingList: (families: readonly string[]) => string;
  readonly missingFallback: string;
  readonly used: string;
  readonly remove: string;
  readonly removeAria: (family: string, used: boolean) => string;
  readonly empty: string;
  readonly footer: string;
  readonly done: string;
  readonly failure: (action: FontsDialogAction, problem: FontProblem) => string;
};

/** Keep the 4 MB-style limit exact without showing a rounded byte count. */
const mebibytes = (bytes: number): string => {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

const rawDetail = (detail: string): string => (detail ? `详情：${detail}` : "");

const renderProblem = (problem: FontProblem): string => {
  switch (problem.code) {
    case "unsupported-format":
      return "请选择 TTF、OTF、WOFF 或 WOFF2 字体文件。";
    case "file-too-large":
      return `字体文件超过 ${mebibytes(problem.maximumBytes)} MB 的上限。`;
    case "family-required":
      return "请输入字体名称。";
    case "family-too-long":
      return `字体名称不能超过 ${problem.maximumLength} 个字符。`;
    case "family-control-characters":
      return "字体名称不能包含控制字符。";
    case "family-builtin":
      return `“${problem.family}”是内置字体。`;
    case "font-load-failed":
      return `浏览器无法加载此字体文件。${rawDetail(problem.detail)}`;
    case "compressed-too-large":
      return "压缩后的字体数据太大，无法存入浏览器本地存储。";
    case "storage-unreadable":
      return `无法读取已保存的字体列表。${rawDetail(problem.detail)}`;
    case "storage-record-invalid":
      return `已保存的字体记录“${problem.family}”无效或重复。`;
    case "already-installed":
      return `“${problem.family}”已安装。`;
    case "font-limit":
      return `每个浏览器配置最多可保存 ${problem.maximum} 个自定义字体。`;
    case "storage-changed":
      return "已保存的字体列表在另一个窗口发生了变化，请重试。";
    case "font-changed":
      return `“${problem.family}”已更改，请核对当前字体后再移除。`;
    case "storage-write-failed":
      return `无法写入浏览器本地存储，空间可能已满或不可用。${rawDetail(problem.detail)}`;
    case "unknown":
      return `发生未识别的字体错误。${rawDetail(problem.detail)}`;
  }
};

export const fontsDialogText = {
  zh_cn: {
    lang: "zh-CN",
    title: "自定义字体",
    close: "关闭自定义字体",
    installed: (count) => `已安装 ${count} 个`,
    familyLabel: "字体名称覆盖（可选）",
    familyPlaceholder: "留空则使用文件名",
    importFont: "导入字体",
    importing: "正在加载…",
    localOnlyHint:
      "TTF、OTF、WOFF 和 WOFF2 文件仅保存在此浏览器中。在标签库保存或导出标签时，可嵌入当前标签正在使用的字体，使其随标签文件携带。",
    activationFailed: (families) => `无法激活字体：${families.join("、")}`,
    missingTitle: "当前标签有字体无法确认可用",
    missingList: (families) => families.join("、"),
    missingFallback: "无法确认这些字体是否可用，打印时可能使用回退字体。",
    used: "当前标签正在使用",
    remove: "移除",
    removeAria: (family, used) => `移除字体“${family}”${used ? "（当前标签正在使用）" : ""}`,
    empty: "尚未安装自定义字体。",
    footer: "除非显式嵌入，否则字体仅保留在本地。",
    done: "完成",
    failure: (action, problem) =>
      `${action === "import" ? "无法导入字体：" : "无法移除字体："}${renderProblem(problem)}`,
  },
  en: {
    lang: "en",
    title: "Custom fonts",
    close: "Close custom fonts",
    installed: (count) => `${count} installed`,
    familyLabel: "Family name override (optional)",
    familyPlaceholder: "Leave blank to use the filename",
    importFont: "Import font",
    importing: "Loading…",
    localOnlyHint:
      "TTF, OTF, WOFF, and WOFF2 files are stored only in this browser. When saving or exporting a label in the Library, you can embed the fonts used by the current label so they travel with the label file.",
    activationFailed: (families) => `Could not activate: ${families.join(", ")}`,
    missingTitle: "Fonts unconfirmed in current label",
    missingList: (families) => families.join(", "),
    missingFallback: "Font availability is unconfirmed. Printing may use a fallback.",
    used: "USED BY CURRENT LABEL",
    remove: "Remove",
    removeAria: (family, used) =>
      `Remove font “${family}”${used ? " (used by the current label)" : ""}`,
    empty: "No custom fonts installed.",
    footer: "Fonts remain local unless explicitly embedded.",
    done: "Done",
    failure: (action, problem) => {
      const detail = (value: string) => (value ? ` Details: ${value}` : "");
      const reason = (() => {
        switch (problem.code) {
          case "unsupported-format":
            return "Choose a TTF, OTF, WOFF, or WOFF2 font file.";
          case "file-too-large":
            return `The font file is larger than ${mebibytes(problem.maximumBytes)} MB.`;
          case "family-required":
            return "Enter a font family name.";
          case "family-too-long":
            return `Font family names are limited to ${problem.maximumLength} characters.`;
          case "family-control-characters":
            return "The font family name contains control characters.";
          case "family-builtin":
            return `“${problem.family}” is already a built-in font.`;
          case "font-load-failed":
            return `The browser could not load this font file.${detail(problem.detail)}`;
          case "compressed-too-large":
            return "The compressed font is too large for local browser storage.";
          case "storage-unreadable":
            return `Could not read the saved font list.${detail(problem.detail)}`;
          case "storage-record-invalid":
            return `The saved record for “${problem.family}” is invalid or ambiguous.`;
          case "already-installed":
            return `“${problem.family}” is already installed.`;
          case "font-limit":
            return `A browser profile can store at most ${problem.maximum} custom fonts.`;
          case "storage-changed":
            return "The saved font list changed in another window. Try again.";
          case "font-changed":
            return `“${problem.family}” has changed. Check the current font before removing it.`;
          case "storage-write-failed":
            return `The browser could not write local storage; storage may be full or unavailable.${detail(problem.detail)}`;
          case "unknown":
            return `Unexpected font error.${detail(problem.detail)}`;
        }
      })();
      return `${action === "import" ? "Could not import the font:" : "Could not remove the font:"} ${reason}`;
    },
  },
} as const satisfies Record<InterfaceLocale, FontsDialogLabels>;
