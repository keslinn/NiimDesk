import { describe, expect, it } from "vitest";
import { replacePromptText, type ReplacePromptKind } from "./replace_prompt";
import type { InterfaceLocale } from "./interface_language";

const locales: InterfaceLocale[] = ["zh_cn", "en"];
const kinds: ReplacePromptKind[] = [
  "replace",
  "new",
  "clear",
  "set-default",
  "remove-default",
  "link",
  "copy-link",
  "replace-saved",
  "delete-saved",
  "delete-dates",
];

describe("replacement confirmation text", () => {
  it("localizes every confirmation kind in both languages", () => {
    for (const locale of locales) {
      const text = replacePromptText[locale];
      expect(text.lang).toBe(locale === "en" ? "en" : "zh-CN");
      expect(text.close.trim()).not.toBe("");
      for (const kind of kinds) {
        expect(text.title(kind).trim()).not.toBe("");
        expect(text.body(kind).trim()).not.toBe("");
        expect(text.cancel(kind).trim()).not.toBe("");
        expect(text.confirm(kind).trim()).not.toBe("");
      }
      expect(text.busyOpening.trim()).not.toBe("");
      expect(text.busyLoadingDefault.trim()).not.toBe("");
    }
  });

  it("uses the library confirmation wording for default and long-link actions", () => {
    const zh = replacePromptText.zh_cn;
    const en = replacePromptText.en;

    expect(zh.title("set-default")).toMatch(/默认标签/);
    expect(zh.body("set-default")).toMatch(/当前画布/);
    expect(zh.cancel("set-default")).toBe("取消");
    expect(zh.confirm("set-default")).toBe("设为默认");

    expect(en.title("remove-default")).toMatch(/Remove default/);
    expect(en.body("remove-default")).toMatch(/built-in sample/);
    expect(en.cancel("remove-default")).toBe("Cancel");
    expect(en.confirm("remove-default")).toBe("Remove default");

    expect(zh.title("copy-link")).toMatch(/超长链接/);
    expect(zh.body("copy-link")).toMatch(/2,000/);
    expect(en.title("copy-link")).toMatch(/Copy long link/);
    expect(en.body("copy-link")).toMatch(/clipboard/);
  });

  it("names the exact saved archive in the replacement confirmation", () => {
    const timestamp = Math.floor(new Date(2026, 0, 2, 3, 4, 0).getTime() / 1000);
    const subject = { title: "Twin", timestamp };
    for (const locale of locales) {
      const text = replacePromptText[locale];
      expect(text.title("replace-saved", subject)).toContain("Twin");
      expect(text.title("replace-saved", subject)).toContain("2026-01-02 03:04");
      expect(text.body("replace-saved", subject)).toMatch(
        locale === "en" ? /overwrite this saved archive/i : /覆盖此归档/,
      );
    }
    expect(replacePromptText.zh_cn.title("replace-saved", subject)).toContain("Twin");
    expect(replacePromptText.en.title("replace-saved", subject)).toContain("Twin");
    expect(replacePromptText.zh_cn.cancel("replace-saved")).toBe("取消");
    expect(replacePromptText.en.cancel("replace-saved")).toBe("Cancel");
    expect(replacePromptText.zh_cn.confirm("replace-saved")).toBe("替换");
    expect(replacePromptText.en.confirm("replace-saved")).toBe("Replace");
  });

  it("localizes only a missing archive title at render time", () => {
    const timestamp = Math.floor(new Date(2026, 0, 2, 3, 4, 0).getTime() / 1000);
    const subject = { timestamp };
    expect(replacePromptText.zh_cn.title("replace-saved", subject)).toContain("未命名");
    expect(replacePromptText.zh_cn.title("replace-saved", subject)).not.toContain("Untitled");
    expect(replacePromptText.en.title("replace-saved", subject)).toContain("Untitled");
    expect(replacePromptText.en.title("replace-saved", subject)).not.toContain("未命名");

    // A stored title is employee text. Even the other language's default
    // wording stays exactly as typed and is not translated.
    for (const title of ["Untitled", "未命名", "Eigener Name"]) {
      const stored = { title, timestamp };
      expect(replacePromptText.zh_cn.title("replace-saved", stored)).toContain(title);
      expect(replacePromptText.en.title("replace-saved", stored)).toContain(title);
    }
    expect(replacePromptText.zh_cn.title("replace-saved", { title: "Untitled", timestamp }))
      .not.toContain(`“未命名`);
    expect(replacePromptText.en.title("replace-saved", { title: "未命名", timestamp }))
      .not.toContain(`“Untitled`);
  });

  it("keeps the English text free of Chinese and distinct from Simplified Chinese", () => {
    const zh = replacePromptText.zh_cn;
    const en = replacePromptText.en;
    for (const kind of kinds) {
      expect(zh.title(kind)).not.toBe(en.title(kind));
      expect(zh.body(kind)).not.toBe(en.body(kind));
      expect(zh.cancel(kind)).not.toBe(en.cancel(kind));
      expect(zh.confirm(kind)).not.toBe(en.confirm(kind));
      expect(en.title(kind)).not.toMatch(/[\u3400-\u9fff]/);
      expect(en.body(kind)).not.toMatch(/[\u3400-\u9fff]/);
      expect(en.cancel(kind)).not.toMatch(/[\u3400-\u9fff]/);
      expect(en.confirm(kind)).not.toMatch(/[\u3400-\u9fff]/);
    }
  });
});
