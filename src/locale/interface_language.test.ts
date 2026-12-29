// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_INTERFACE_LOCALE,
  INTERFACE_LOCALE_STORAGE_KEY,
  applyDocumentLanguage,
  htmlLangForLocale,
  interfaceLanguageText,
  interfaceLocaleOptions,
  isInterfaceLocale,
  languageNames,
  localizedLabels,
  readInterfaceLocale,
  saveInterfaceLocale,
  type InterfaceLocale,
} from "./interface_language";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("interface language resources", () => {
  it("defaults a clean profile to Simplified Chinese instead of the browser language", () => {
    // The happy-dom browser language is en-US; no browser guess may be used.
    expect(readInterfaceLocale()).toBe("zh_cn");
    expect(localStorage.getItem(INTERFACE_LOCALE_STORAGE_KEY)).toBeNull();
    applyDocumentLanguage(readInterfaceLocale());
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(DEFAULT_INTERFACE_LOCALE).toBe("zh_cn");
  });

  it("stores and remembers the original NiimBlue locale values", () => {
    saveInterfaceLocale("en");
    expect(localStorage.getItem("locale")).toBe("en");
    expect(readInterfaceLocale()).toBe("en");
    expect(htmlLangForLocale("en")).toBe("en");
    applyDocumentLanguage("en");
    expect(document.documentElement.lang).toBe("en");

    saveInterfaceLocale("zh_cn");
    expect(localStorage.getItem("locale")).toBe("zh_cn");
    expect(readInterfaceLocale()).toBe("zh_cn");
    expect(htmlLangForLocale("zh_cn")).toBe("zh-CN");
    applyDocumentLanguage("zh_cn");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("preserves how previously saved locale values were interpreted", () => {
    localStorage.setItem("locale", "zh_cn");
    expect(readInterfaceLocale()).toBe("zh_cn");
    localStorage.setItem("locale", "");
    expect(readInterfaceLocale()).toBe("zh_cn");
    localStorage.setItem("locale", "en");
    expect(readInterfaceLocale()).toBe("en");
    // The old integration treated any non-zh_cn value as English.
    localStorage.setItem("locale", "pl");
    expect(readInterfaceLocale()).toBe("en");
  });

  it("does not block the live switch when the preference cannot be saved", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage is full");
    });
    expect(() => saveInterfaceLocale("en")).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  it("falls back to English for absent or empty translations and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pack: Record<InterfaceLocale, Record<string, string>> = {
      en: {
        title: "Title",
        missing: "English fallback",
        empty: "English empty fallback",
      },
      zh_cn: {
        title: "标题",
        // `missing` is absent and `empty` is an empty translation.
        empty: "",
      },
    };

    expect(localizedLabels(pack, "zh_cn")).toEqual({
      title: "标题",
      missing: "English fallback",
      empty: "English empty fallback",
    });
    expect(warn).toHaveBeenCalledWith("missing of zh_cn locale is not translated");
    expect(warn).toHaveBeenCalledWith("empty of zh_cn locale is not translated");
    // These two rows are English fallbacks, not translated Simplified Chinese
    // coverage; the English interface returns the English pack unchanged.
    expect(localizedLabels(pack, "en")).toEqual(pack.en);
  });

  it("resolves nested controls and formatters without changing optional text or raw inputs", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pack = {
      en: { items: [{ label: "Import CSV" }], after: " follows", notice: (name: string) => name && `Open ${name}` },
      zh_cn: { items: [{ label: "" }], after: null, notice: (_name: string) => "" },
    };
    const labels = localizedLabels(pack, "zh_cn");
    expect(labels.items[0].label).toBe("Import CSV");
    expect(labels.after).toBeNull();
    expect(labels.notice("{料号}")).toBe("Open {料号}");
    expect(labels.notice("")).toBe("");
    expect(pack.zh_cn.items[0].label).toBe("");
  });

  it("resolves individual parts returned by a label formatter", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pack = {
      zh_cn: { edge: () => ({ before: "", after: null }) },
      en: { edge: (side: string) => ({ before: `Print ${side} `, after: " on the label" }) },
    };
    const labels = localizedLabels(pack, "zh_cn");
    expect(labels.edge("prefix")).toEqual({ before: "Print prefix ", after: null });
    expect(warn).toHaveBeenCalledWith("edge.before of zh_cn locale is not translated");
  });

  it("keeps the switch labels live in both languages", () => {
    expect(interfaceLanguageText.zh_cn.label).toBe("语言");
    expect(interfaceLanguageText.en.label).toBe("Language");
    expect(languageNames.zh_cn).toBe("简体中文");
    expect(languageNames.en).toBe("English");
    expect(interfaceLocaleOptions).toEqual(["en", "zh_cn"]);
    expect(isInterfaceLocale("zh_cn")).toBe(true);
    expect(isInterfaceLocale("en")).toBe(true);
    expect(isInterfaceLocale("fr")).toBe(false);
  });
});
