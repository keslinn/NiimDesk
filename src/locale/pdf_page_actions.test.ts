import { describe, expect, it } from "vitest";
import { pdfPageActionText } from "./pdf_page_actions";

const actions = ["group", "duplicate", "copy", "cut", "paste"] as const;

describe("PDF page action notices", () => {
  it("guides staff to deselect the background and use ordinary objects without recovery or clipboard promises", () => {
    for (const locale of ["zh_cn", "en"] as const) {
      for (const action of actions) {
        const text = pdfPageActionText[locale][action];
        expect(text.trim()).not.toBe("");
        expect(text).not.toMatch(/恢复|普通图层|recover|ordinary layer/i);
        expect(text).not.toMatch(/剪贴板|clipboard/i);
        if (locale === "zh_cn") {
          expect(text).toContain("PDF 页底图");
          expect(text).toContain("取消选中底图");
          expect(text).toContain("普通对象");
        } else {
          expect(text).toContain("PDF page backgrounds");
          expect(text).toContain("deselect the background");
          expect(text).toContain("ordinary objects");
        }
      }
    }
  });
});
