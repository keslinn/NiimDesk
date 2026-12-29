// Employee-facing interface language. NiimBlue stores the choice under the
// same `locale` key and always falls back to English for a missing or empty
// translation, so keep both behaviours here for the language entry.

export type InterfaceLocale = "zh_cn" | "en";

export const INTERFACE_LOCALE_STORAGE_KEY = "locale";

/** The integration is for Simplified Chinese staff first; a clean browser
 *  profile must not switch to English just because the OS/browser is English. */
export const DEFAULT_INTERFACE_LOCALE: InterfaceLocale = "zh_cn";

/** Both supported languages are named in themselves, as in NiimBlue's
 *  original language list, so each option stays recognizable in either UI. */
export const languageNames = {
  zh_cn: "简体中文",
  en: "English",
} as const satisfies Record<InterfaceLocale, string>;

export const numberSteps = {
  zh_cn: { increase: "增加", decrease: "减少" },
  en: { increase: "Increase", decrease: "Decrease" },
} as const satisfies Record<InterfaceLocale, { increase: string; decrease: string }>;

/** Order shown in the switch; `en` first mirrors NiimBlue's original list. */
export const interfaceLocaleOptions = ["en", "zh_cn"] as const satisfies ReadonlyArray<InterfaceLocale>;

export const interfaceLanguageText = {
  zh_cn: {
    label: "语言",
  },
  en: {
    label: "Language",
  },
} as const;

export function isInterfaceLocale(value: unknown): value is InterfaceLocale {
  return value === "zh_cn" || value === "en";
}

/** Read the saved choice without guessing from the browser language. Missing
 *  or unreadable storage stays on Simplified Chinese. Values saved by the
 *  original integration (`zh_cn` / anything else) keep their old meaning. */
export function readInterfaceLocale(): InterfaceLocale {
  try {
    const saved = localStorage.getItem(INTERFACE_LOCALE_STORAGE_KEY);
    return !saved || saved === "zh_cn" ? "zh_cn" : "en";
  } catch {
    return DEFAULT_INTERFACE_LOCALE;
  }
}

/** Store the choice with NiimBlue's original key. A storage failure must not
 *  block the same-tab switch; the caller still applies the new language. */
export function saveInterfaceLocale(locale: InterfaceLocale): void {
  try {
    localStorage.setItem(INTERFACE_LOCALE_STORAGE_KEY, locale);
  } catch (error) {
    console.warn("Interface language could not be saved:", error);
  }
}

export function htmlLangForLocale(locale: InterfaceLocale): "zh-CN" | "en" {
  return locale === "zh_cn" ? "zh-CN" : "en";
}

export function applyDocumentLanguage(locale: InterfaceLocale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = htmlLangForLocale(locale);
}

// Only immutable application dictionaries are resolved here. Keep the raw
// packs available to translation audits so fallback never counts as coverage.
const resolvedChinese = new WeakMap<object, unknown>();

function resolveLabel(chinese: unknown, english: unknown, path: string): unknown {
  if (chinese === undefined || (chinese === "" && english !== "")) {
    console.warn(`${path} of zh_cn locale is not translated`);
    return english;
  }
  if (typeof chinese === "function" && typeof english === "function") {
    return (...args: unknown[]) => {
      const value = chinese(...args);
      // A formatter may return translated parts around a verbatim column or
      // punctuation mark. Resolve those parts just like a static label group.
      if (value === "" || value === undefined || (value !== null && typeof value === "object")) {
        return resolveLabel(value, english(...args), path);
      }
      return value;
    };
  }
  if (Array.isArray(english) && Array.isArray(chinese)) {
    // An ordered list with a missing row cannot safely pair later actions
    // with shortcuts by index. The English list keeps each action intact.
    if (chinese.length !== english.length) {
      console.warn(`${path} of zh_cn locale has a different number of entries`);
      return english;
    }
    return english.map((entry, index) => resolveLabel(chinese[index], entry, `${path}[${index}]`));
  }
  if (english && chinese && typeof english === "object" && typeof chinese === "object") {
    const resolved: Record<string, unknown> = { ...chinese };
    for (const [key, fallback] of Object.entries(english)) {
      resolved[key] = resolveLabel(resolved[key], fallback, path ? `${path}.${key}` : key);
    }
    return resolved;
  }
  return chinese;
}

export function localizedLabels<T extends Record<InterfaceLocale, unknown>>(
  pack: T,
  locale: InterfaceLocale,
): T[InterfaceLocale] {
  if (locale === "en") return pack.en;
  if (!resolvedChinese.has(pack)) {
    resolvedChinese.set(pack, resolveLabel(pack.zh_cn, pack.en, ""));
  }
  return resolvedChinese.get(pack) as T[InterfaceLocale];
}
