import { describe, expect, it } from "vitest";
import { fileExportMessage, fileExportText, type ExportSubject } from "./file_export";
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
