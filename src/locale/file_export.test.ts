import { describe, expect, it } from "vitest";
import {
  downloadFallbackMessage,
  fileExportMessage,
  fileExportText,
  webFileExportText,
  webSaveFailedMessage,
  type ExportSubject,
} from "./file_export";
import type { NativeExportOutcome } from "$/utils/file_export";

const subjects: ExportSubject[] = [
  { kind: "label-json" },
  { kind: "label-json", title: "车间标签" },
  { kind: "label-png", title: "车间标签" },
  { kind: "library-backup", title: "归档 A" },
  { kind: "all-labels", count: 2, skipped: 0 },
  { kind: "all-labels", count: 1, skipped: 2 },
  { kind: "preset", title: "预设 A" },
  { kind: "presets", count: 2, skipped: 0 },
  { kind: "presets", count: 2, skipped: 1 },
];

const outcomes: NativeExportOutcome[] = [
  { status: "shared" },
  { status: "cancelled" },
  { status: "unavailable" },
  { status: "write-failed", detail: "磁盘已满" },
  { status: "share-failed", detail: "No share target" },
];

describe("native export result text", () => {
  it("has a non-empty sentence for every outcome and subject in both languages", () => {
    for (const locale of ["zh_cn", "en"] as const) {
      const leaves = Object.values(fileExportText[locale]);
      expect(leaves).toHaveLength(5);
      for (const leaf of leaves) expect(leaf("X", "detail").trim()).not.toBe("");
      for (const outcome of outcomes) {
        for (const subject of subjects) {
          const message = fileExportMessage(locale, outcome, subject);
          expect(message.trim()).not.toBe("");
          expect(message).toContain("detail" in outcome ? outcome.detail : "");
        }
      }
    }
  });

  it("never claims a native file was downloaded or delivered", () => {
    const shared = fileExportMessage("zh_cn", { status: "shared" }, { kind: "label-json", title: "A" });
    expect(shared).toContain("系统分享");
    expect(shared).toContain("不会确认交付结果");
    expect(shared).not.toContain("已下载");

    const en = fileExportMessage("en", { status: "shared" }, { kind: "label-json", title: "A" });
    expect(en).toContain("cannot confirm delivery");
    expect(en).not.toContain("downloaded");
  });

  it("reports skipped stored records for an all-label share instead of claiming the whole library", () => {
    const zh = fileExportMessage("zh_cn", { status: "shared" }, {
      kind: "all-labels", count: 2, skipped: 1,
    });
    expect(zh).toContain("2 个可读取的已保存标签");
    expect(zh).toContain("已跳过 1 个无效或无法读取的记录");
    const en = fileExportMessage("en", { status: "shared" }, {
      kind: "all-labels", count: 2, skipped: 1,
    });
    expect(en).toContain("2 readable saved labels");
    expect(en).toContain("skipped 1 invalid or unreadable record");
    expect(fileExportMessage("en", { status: "shared" }, {
      kind: "all-labels", count: 2, skipped: 0,
    })).toContain("2 saved labels");
  });

  it("keeps the failure detail and cancellation wording for the live language", () => {
    expect(fileExportMessage("zh_cn", { status: "cancelled" }, { kind: "preset", title: "A" }))
      .toContain("已取消分享");
    expect(fileExportMessage("en", { status: "cancelled" }, { kind: "preset", title: "A" }))
      .toContain("cancelled");
    expect(fileExportMessage("zh_cn", { status: "share-failed", detail: "No target" }, { kind: "preset" }))
      .toContain("No target");
    expect(fileExportMessage("en", { status: "write-failed", detail: "disk full" }, { kind: "presets", count: 2, skipped: 1 }))
      .toContain("disk full");
  });
});

describe("desktop save picker and fallback download text", () => {
  it("keeps every browser save failure explicit in both languages", () => {
    const subject = { kind: "all-labels" as const, count: 2, skipped: 1 };
    for (const locale of ["zh_cn", "en"] as const) {
      expect(Object.values(webFileExportText[locale])).toHaveLength(2);
      const message = webSaveFailedMessage(locale, subject, "disk full");
      expect(message).toContain("disk full");
      expect(message).toContain(locale === "en" ? "chosen location" : "所选位置");
      expect(message).toContain(locale === "en" ? "not saved" : "未保存");
    }
    expect(webSaveFailedMessage("zh_cn", { kind: "label-png", title: "车间" }, "denied"))
      .toContain("车间");
    expect(webSaveFailedMessage("en", { kind: "library-backup", title: "Archive" }, "denied"))
      .toContain("Archive");
  });

  it("describes the ordinary download fallback without claiming an actual path or browser history", () => {
    const zh = downloadFallbackMessage("zh_cn");
    expect(zh).toBe("已发起下载，通常保存在“下载”文件夹。");
    expect(zh).not.toContain("浏览器");
    expect(zh).not.toContain("下载记录");
    const en = downloadFallbackMessage("en");
    expect(en).toBe("Download started. It is usually saved in the “Downloads” folder.");
    expect(en).not.toMatch(/history|browser/i);
    for (const message of [zh, en]) {
      expect(message).not.toMatch(/已保存到|已保存至|saved to \//i);
    }
  });
});
