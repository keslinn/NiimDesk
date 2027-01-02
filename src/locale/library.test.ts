import { describe, expect, it } from "vitest";
import { libraryBackupText, libraryText, type LibraryText } from "./library";
import type { InterfaceLocale } from "./interface_language";
import type { LibraryProblem, LibraryWarning } from "$/utils/library_problems";
import { MAX_COMPRESSED_FONT_BYTES, MAX_FONT_FILE_BYTES } from "$/utils/import_safety";
import {
  paperTableStructureProblemMessage,
  type PaperTableStructureProblem,
} from "$/utils/paper_table";

const locales: InterfaceLocale[] = ["zh_cn", "en"];

const detail = "QuotaExceededError: storage full";
const employeeTitle = "车间标签 A-17";

const problems: LibraryProblem[] = [
  { code: "library-read-failed", detail },
  { code: "save-failed", detail },
  { code: "default-prepare-failed", detail },
  { code: "default-read-failed", detail },
  { code: "default-save-failed", detail },
  { code: "default-remove-failed", detail },
  { code: "editor-not-ready" },
  { code: "document-changed" },
  { code: "open-failed", detail },
  { code: "file-invalid", detail },
  {
    code: "file-invalid",
    detail,
    raster: { code: "raster-pixels", width: 8000, height: 8000, maximumPixels: 50_000_000 },
    path: "label.size",
  },
  { code: "import-file", problem: { code: "wrong-extension", name: "label.txt", expected: ".json" } },
  { code: "import-file", problem: { code: "too-large", name: "label.json", maximumBytes: 16 * 1024 * 1024, maximumMb: 16 } },
  { code: "import-parse-failed", detail },
  { code: "import-failed", detail },
  { code: "export-json-failed", detail },
  { code: "export-png-failed", detail },
  { code: "clipboard-unavailable" },
  { code: "wait-preparing" },
  { code: "copy-failed", detail },
  {
    code: "link-too-large",
    byteLength: 2_270_026,
    maximumBytes: 2 * 1024 * 1024,
    detail: "Label data size > 2MB",
  },
  {
    code: "embedded-font-failed",
    failure: {
      code: "prepare-failed",
      family: "Offline Fixture Font",
      detail: "InvalidStateError: Invalid font data in ArrayBuffer.",
    },
  },
  {
    code: "embedded-font-failed",
    failure: {
      code: "font-too-large",
      stage: "compressed",
      family: "StoredFixture127",
      maximumBytes: MAX_COMPRESSED_FONT_BYTES,
      detail: "Compressed font data is too large.",
    },
  },
  {
    code: "embedded-font-failed",
    failure: {
      code: "font-too-large",
      stage: "decompressed",
      family: "ReviewFont127",
      maximumBytes: MAX_FONT_FILE_BYTES,
      detail: "DecompressionLimitError: Decompressed data exceeds the allowed size.",
    },
  },
  { code: "save-quota-exceeded", detail },
  { code: "default-save-quota-exceeded", detail },
  { code: "open-target-pending" },
  { code: "open-target-changed" },
  { code: "replace-target-changed" },
  { code: "replace-coordination-unavailable" },
  { code: "replace-coordination-unavailable", detail },
  { code: "replace-state-unreadable", detail },
  { code: "replace-verify-failed", detail },
  { code: "replace-verify-failed", detail, rollback: "preserved" },
  { code: "replace-verify-failed", detail, rollback: "not-restored" },
  { code: "replace-marker-failed", detail },
  { code: "replace-marker-failed", detail, rollback: "preserved" },
  { code: "replace-marker-failed", detail, rollback: "not-restored" },
  { code: "replace-quota-exceeded", detail },
  { code: "replace-failed", detail },
  { code: "delete-coordination-unavailable" },
  { code: "delete-state-unreadable", detail },
  { code: "delete-binding-missing" },
  { code: "delete-pending-unidentified" },
  { code: "delete-pending" },
  { code: "delete-target-changed" },
  { code: "delete-target-missing" },
  { code: "delete-failed", detail },
  { code: "unknown", detail },
];

const warnings: LibraryWarning[] = [
  { code: "coordination-unavailable" },
  { code: "coordination-failed", detail },
  { code: "unsupported-raster-size", count: 2 },
  { code: "legacy-keys-incomplete" },
  { code: "legacy-data-invalid" },
  { code: "migration-state-unreadable", detail, attempted: false },
  { code: "migration-state-unreadable", detail, attempted: true },
  { code: "pending-claim-unidentified" },
  { code: "pending-copy-unreadable", detail },
  { code: "pending-copy-invalid" },
  { code: "migration-write-failed", detail },
  { code: "migration-verify-failed" },
  { code: "migration-prepare-failed", detail },
  { code: "migration-register-failed", detail },
  { code: "possible-copy-unreadable", detail },
  { code: "completion-marker-failed", detail },
  { code: "migrated-copy-unreadable", detail },
  { code: "migrated-copy-invalid" },
  { code: "migration-identity-failed", detail },
];

const cjk = /[\u3400-\u9fff]/;

describe("library backup text", () => {
  it("provides a visible label, description and accessible name in both languages", () => {
    for (const locale of locales) {
      const text = libraryText[locale];
      expect(text.backup.trim()).not.toBe("");
      expect(text.backupDescription.trim()).not.toBe("");
      expect(text.untitled.trim()).not.toBe("");
      expect(text.backupAria(employeeTitle)).toContain(employeeTitle);
    }

    expect(libraryText.zh_cn.backup).toBe("备份");
    expect(libraryText.en.backup).toBe("Backup");
    expect(libraryText.zh_cn.backupAria("车间归档")).toContain("车间归档");
    expect(libraryText.en.backupAria("Shipping archive")).toContain("Shipping archive");
  });

  it("explains the archive backup and keeps raw failure details in both languages", () => {
    const zh = libraryText.zh_cn;
    const en = libraryText.en;

    expect(zh.backupDescription).toMatch(/无需打开归档/);
    expect(zh.backupDescription).toMatch(/完整 JSON/);
    expect(en.backupDescription).toMatch(/without opening it/);
    expect(en.backupDescription).toMatch(/complete JSON/);

    expect(zh.backupFailed(detail)).toContain(detail);
    expect(en.backupFailed(detail)).toContain(detail);
    expect(libraryBackupText(zh, { status: "failed", detail })).toBe(zh.backupFailed(detail));
    expect(libraryBackupText(en, { status: "failed", detail })).toBe(en.backupFailed(detail));
    expect(libraryBackupText(zh, { status: "changed" })).toBe(zh.backupChanged);
    expect(libraryBackupText(en, { status: "changed" })).toBe(en.backupChanged);

    expect(zh.backupChanged).toMatch(/修改或删除/);
    expect(en.backupChanged).toMatch(/changed or was removed/);
  });
});

describe("library replacement and usage text", () => {
  it("describes the exact archive target and actual storage usage in both languages", () => {
    for (const locale of locales) {
      const text = libraryText[locale];
      expect(text).not.toHaveProperty("replace");
      expect(text).not.toHaveProperty("replaceAria");
      expect(text).not.toHaveProperty("saveCurrent");
      expect(text).not.toHaveProperty("namePlaceholder");
      expect(text.replaceDoneDraftKept(employeeTitle)).toContain(employeeTitle);
      expect(text.usedSpace(12)).toContain("12");
      expect(text.usedSpace(12)).toMatch(/KB/);
      expect(text.usedSpaceUnavailable.trim()).not.toBe("");
      expect(text.problem({ code: "replace-target-changed" }).trim()).not.toBe("");
      expect(text.problem({ code: "replace-target-changed" })).not.toMatch(/undefined/);
    }
    expect(libraryText.zh_cn.exportCurrent).toBe("导出当前标签");
    expect(libraryText.en.exportCurrent).toBe("Export current label");
    expect(libraryText.zh_cn.usedSpace(12)).toContain("12 KB");
    expect(libraryText.en.usedSpace(12)).toContain("12 KB");
    expect(libraryText.zh_cn.exportCurrent).not.toBe(libraryText.en.exportCurrent);
    expect(libraryText.zh_cn.usedSpace(12)).not.toBe(libraryText.en.usedSpace(12));
    expect(libraryText.en.exportCurrent).not.toMatch(cjk);
  });
});

describe("library window text", () => {
  it("renders the Simplified Chinese library window and its accessible controls", () => {
    const zh = libraryText.zh_cn;
    expect(zh.lang).toBe("zh-CN");
    expect(zh.title).toBe("标签库");
    expect(zh.close).toBe("关闭标签库");
    expect(zh.exportAll).toBe("备份整个标签库");
    expect(zh.includeBatch()).toMatch(/批量数据/);
    expect(zh.includeFonts(3)).toContain("3");
    expect(zh.includeFonts(3)).toMatch(/自定义字体/);
    expect(zh.includeBatch(3)).toContain("3 行");
    expect(zh.linkHint).toMatch(/复制不会上传/);
    expect(zh.setDefault).toBe("将当前标签设为默认");
    expect(zh.removeDefault).toBe("移除默认标签");
    expect(zh.defaultBadge).toBe("启动时默认");
    expect(zh.exportJson).toBe("导出 JSON");
    expect(zh.exportPng).toBe("导出 PNG");
    expect(zh.copyLink).toBe("复制链接");
    expect(zh.moreActions).toBe("更多操作");
    expect(zh.importLabel).toBe("导入标签");
    expect(zh.importHint).toBe("支持导入单个标签、纸张模板及标签库备份。");
    expect(zh.empty).toMatch(/尚未保存标签/);
    expect(zh.sortLabel).toBe("排序");
    expect(zh.sortAria).toBe("已存标签的排列顺序");
    expect(zh.loadAria(employeeTitle)).toContain(employeeTitle);
    expect(zh.delete).toBe("删除");
    expect(zh.deleteAria(employeeTitle)).toContain(employeeTitle);
    expect(zh.noPreview).toBe("无预览");
    expect(zh.untitled).toBe("未命名");
    expect(zh.batchData).toBe("批量数据");
    expect(zh.fontCount(1)).toContain("1");
    expect(zh.fontCount(2)).toContain("2");
  });

  it("renders the English library window with singular and plural font labels", () => {
    const en = libraryText.en;
    expect(en.lang).toBe("en");
    expect(en.title).toBe("Library");
    expect(en.close).toBe("Close label library");
    expect(en.exportAll).toBe("Back up entire library");
    expect(en.includeBatch()).toMatch(/batch data/);
    expect(en.includeFonts(1)).toContain("1 custom font");
    expect(en.includeFonts(2)).toContain("2 custom fonts");
    expect(en.includeBatch(3)).toContain("3 rows");
    expect(en.linkHint).toMatch(/does not upload them/);
    expect(en.setDefault).toBe("Set current as default");
    expect(en.removeDefault).toBe("Remove default");
    expect(en.defaultBadge).toBe("DEFAULT AT STARTUP");
    expect(en.exportJson).toBe("Export JSON");
    expect(en.exportPng).toBe("Export PNG");
    expect(en.copyLink).toBe("Copy link");
    expect(en.moreActions).toBe("More actions");
    expect(en.importLabel).toBe("Import label");
    expect(en.importHint).toBe("Import a label, a paper template, or a library backup.");
    expect(en.empty).toMatch(/No saved labels yet/);
    expect(en.sortLabel).toBe("Sort");
    expect(en.sortAria).toBe("Order of saved labels");
    expect(en.noPreview).toBe("no preview");
    expect(en.untitled).toBe("Untitled");
    expect(en.batchData).toBe("BATCH DATA");
    expect(en.fontCount(1)).toBe("1 FONT");
    expect(en.fontCount(2)).toBe("2 FONTS");
  });

  it("names the sort control and all four orders in both languages", () => {
    for (const locale of locales) {
      const text = libraryText[locale];
      expect(text.sortLabel.trim()).not.toBe("");
      expect(text.sortAria.trim()).not.toBe("");
      expect(text.sortSaveFailed.trim()).not.toBe("");
      expect(new Set([
        text.sortDateDesc,
        text.sortDateAsc,
        text.sortTitleAsc,
        text.sortTitleDesc,
      ]).size).toBe(4);
    }

    expect(libraryText.zh_cn).toMatchObject({
      sortDateDesc: "从新到旧",
      sortDateAsc: "从旧到新",
      sortTitleAsc: "升序（A–Z）",
      sortTitleDesc: "降序（Z–A）",
    });
    expect(libraryText.en).toMatchObject({
      sortDateDesc: "Newest first",
      sortDateAsc: "Oldest first",
      sortTitleAsc: "Ascending (A–Z)",
      sortTitleDesc: "Descending (Z–A)",
    });
    expect(libraryText.en.sortSaveFailed).toMatch(/could not be saved/);
    expect(libraryText.en.sortSaveFailed).not.toMatch(cjk);
  });

  it("renders every library notice in both languages", () => {
    for (const locale of locales) {
      const text = libraryText[locale];
      for (const notice of ["default-set", "default-removed", "link-copied"] as const) {
        expect(text.notice(notice).trim()).not.toBe("");
      }
    }
    expect(libraryText.zh_cn.notice("link-copied")).toMatch(/剪贴板/);
    expect(libraryText.en.notice("link-copied")).toMatch(/copied to clipboard/);
  });
});

describe("library problem text", () => {
  it("renders every failure in both languages without losing raw diagnostics", () => {
    for (const locale of locales) {
      const text = libraryText[locale];
      for (const problem of problems) {
        const rendered = text.problem(problem);
        expect(rendered.trim()).not.toBe("");
        expect(rendered).not.toMatch(/undefined/);
        if ("detail" in problem && problem.detail) {
          expect(rendered).toContain(problem.detail);
        }
      }
    }

    expect(libraryText.zh_cn.problem({ code: "import-file", problem: { code: "wrong-extension", name: "label.txt", expected: ".json" } }))
      .toContain("label.txt");
    expect(libraryText.zh_cn.problem({ code: "import-file", problem: { code: "wrong-extension", name: "label.txt", expected: ".json" } }))
      .toContain(".json");
    expect(libraryText.en.problem({ code: "import-file", problem: { code: "too-large", name: "label.json", maximumBytes: 1, maximumMb: 16 } }))
      .toContain("16 MB");
    expect(libraryText.en.problem({ code: "save-failed", detail })).toContain(detail);
    expect(libraryText.zh_cn.problem({ code: "save-failed", detail })).toContain(detail);
  });

  it("never claims a restore that could not be verified in either language", () => {
    const zh = libraryText.zh_cn;
    const en = libraryText.en;
    for (const code of ["replace-verify-failed", "replace-marker-failed"] as const) {
      const zhFailed = zh.problem({ code, detail, rollback: "not-restored" });
      expect(zhFailed).toContain(detail);
      expect(zhFailed).toMatch(/未能恢复/);
      expect(zhFailed).not.toMatch(/已恢复/);

      const enFailed = en.problem({ code, detail, rollback: "not-restored" });
      expect(enFailed).toContain(detail);
      expect(enFailed).toMatch(/could not be restored/);
      expect(enFailed).not.toMatch(/was restored/);

      const zhPreserved = zh.problem({ code, detail, rollback: "preserved" });
      expect(zhPreserved).toContain(detail);
      expect(zhPreserved).toMatch(/已保留/);
      expect(zhPreserved).not.toMatch(/已恢复/);

      const enPreserved = en.problem({ code, detail, rollback: "preserved" });
      expect(enPreserved).toContain(detail);
      expect(enPreserved).toMatch(/preserved/);
      expect(enPreserved).not.toMatch(/was restored/);
    }
  });

  it("keeps English problem text free of Chinese for non-employee data", () => {
    for (const problem of problems) {
      const rendered = libraryText.en.problem(problem);
      if (problem.code === "import-file" && problem.problem.code === "wrong-extension") {
        // The picked file name is employee data and is copied verbatim.
        continue;
      }
      expect(rendered).not.toMatch(cjk);
    }
  });
});

describe("library actionable failure causes", () => {
  it("renders exact share, raster, embedded-font and storage values in both languages", () => {
    const zh = libraryText.zh_cn;
    const en = libraryText.en;
    const share = {
      code: "link-too-large" as const,
      byteLength: 2_270_026,
      maximumBytes: 2 * 1024 * 1024,
      detail: "Label data size > 2MB",
    };
    for (const rendered of [zh.problem(share), en.problem(share)]) {
      expect(rendered).toContain("2,270,026");
      expect(rendered).toContain("2,097,152");
      expect(rendered).toContain("2 MiB");
      expect(rendered).toContain("Label data size > 2MB");
    }
    expect(zh.problem(share)).toMatch(/批量数据/);
    expect(en.problem(share)).toMatch(/Uncheck batch data/);

    const rasterDetail = "✖ Label raster 8000 × 8000 exceeds the 50,000,000 pixel limit.\n  → at label.size";
    const raster = {
      code: "file-invalid" as const,
      detail: rasterDetail,
      raster: { code: "raster-pixels" as const, width: 8000, height: 8000, maximumPixels: 50_000_000 },
      path: "label.size",
    };
    for (const rendered of [zh.problem(raster), en.problem(raster)]) {
      expect(rendered).toContain("8000 × 8000");
      expect(rendered).toContain("64,000,000");
      expect(rendered).toContain("50,000,000");
      expect(rendered).toContain("label.size");
      expect(rendered).toContain(rasterDetail);
    }
    expect(zh.problem(raster)).toMatch(/超过.*缩小/);
    expect(en.problem(raster)).toMatch(/above the.*Reduce/);
    const small = {
      ...raster,
      detail: "Label size must produce at least one raster pixel on both axes.",
      raster: { code: "raster-minimum" as const, width: 0.5, height: 96 },
    };
    expect(zh.problem(small)).toMatch(/0\.5 × 96.*增大/);
    expect(zh.problem(small)).not.toContain("缩小");
    expect(en.problem(small)).toMatch(/0\.5 × 96.*Increase/);
    expect(en.problem(small)).not.toContain("Reduce");

    const font = {
      code: "embedded-font-failed" as const,
      failure: {
        code: "prepare-failed" as const,
        family: "Offline Fixture Font",
        detail: "InvalidStateError: Invalid font data in ArrayBuffer.",
      },
    };
    expect(zh.problem(font)).toContain("Offline Fixture Font");
    expect(zh.problem(font)).toMatch(/随附字体/);
    expect(en.problem(font)).toContain("Offline Fixture Font");
    expect(en.problem(font)).toMatch(/embedded font/);
    for (const rendered of [zh.problem(font), en.problem(font)]) {
      expect(rendered).toContain("InvalidStateError: Invalid font data in ArrayBuffer.");
    }

    const fontCeilings = [
      {
        failure: {
          code: "font-too-large" as const,
          stage: "compressed" as const,
          family: "StoredFixture127",
          maximumBytes: MAX_COMPRESSED_FONT_BYTES,
          detail: "Compressed font data is too large.",
        },
        zhCause: "随附字体“StoredFixture127”的压缩数据超过 1,500,000 字节上限",
        enCause: "The compressed data for the embedded font “StoredFixture127” is larger than 1,500,000 bytes",
      },
      {
        failure: {
          code: "font-too-large" as const,
          stage: "decompressed" as const,
          family: "ReviewFont127",
          maximumBytes: MAX_FONT_FILE_BYTES,
          detail: "DecompressionLimitError: Decompressed data exceeds the allowed size.",
        },
        zhCause: "随附字体“ReviewFont127”解压后超过 4 MiB 上限",
        enCause: "The embedded font “ReviewFont127” is larger than 4 MiB after decompression",
      },
    ];
    for (const { failure, zhCause, enCause } of fontCeilings) {
      const ceiling = { code: "embedded-font-failed" as const, failure };
      expect(zh.problem(ceiling)).toContain(zhCause);
      expect(zh.problem(ceiling)).toContain("换用更小的字体或移除");
      expect(zh.problem(ceiling)).toContain(failure.detail);
      expect(en.problem(ceiling)).toContain(enCause);
      expect(en.problem(ceiling)).toContain("Use a smaller font or remove");
      expect(en.problem(ceiling)).toContain(failure.detail);
    }

    const quotaDetail = "QuotaExceededError: Setting the value exceeded the quota.";
    for (const code of ["save-quota-exceeded", "default-save-quota-exceeded"] as const) {
      const zhText = zh.problem({ code, detail: quotaDetail });
      const enText = en.problem({ code, detail: quotaDetail });
      expect(zhText).toMatch(/存储空间已满/);
      expect(enText).toMatch(/storage for this site is full/);
      expect(zhText).toContain(quotaDetail);
      expect(enText).toContain(quotaDetail);
      // Keep the draft, back up from the card in another same-site tab,
      // check the backup, delete only unneeded saved labels, retry. It must
      // stay short enough to read in a 390x480 window and must not suggest
      // clearing all site data.
      expect(zhText).toMatch(/保持原页打开/);
      expect(zhText).toMatch(/另开本站标签页[^。]*标签库/);
      expect(zhText).toMatch(/目标归档卡片上点“备份”/);
      expect(zhText).toMatch(/核对下载文件[^。]*只删除不再需要的已存标签/);
      expect(zhText).toContain("回原页重试");
      expect(zhText).toMatch(/无需清除此站点的全部数据/);
      expect(enText).toMatch(/Keep the original page open/);
      expect(enText).toMatch(/new tab at this site[^.]*same browser[^.]*open the Library/);
      expect(enText).toMatch(/“Backup” on the target archive card/);
      expect(enText).toMatch(/Check the downloaded file[^.]*delete only saved labels you no longer need/);
      expect(enText).toContain("return to the original page and try again");
      expect(enText).toMatch(/Clearing all data for this site is not required/);
    }
    expect(zh.problem({ code: "save-quota-exceeded", detail: quotaDetail })).toMatch(/草稿/);
    expect(zh.problem({ code: "default-save-quota-exceeded", detail: quotaDetail })).toMatch(/默认标签未更改/);
  });
});

describe("library migration warning text", () => {
  it("renders every warning in both languages without losing raw diagnostics", () => {
    for (const locale of locales) {
      const text = libraryText[locale];
      for (const warning of warnings) {
        const rendered = text.warning(warning);
        expect(rendered.trim()).not.toBe("");
        expect(rendered).not.toMatch(/undefined/);
        if ("detail" in warning && warning.detail) {
          expect(rendered).toContain(warning.detail);
        }
      }
    }
  });

  it("keeps the English warning text free of Chinese", () => {
    for (const warning of warnings) {
      expect(libraryText.en.warning(warning)).not.toMatch(cjk);
    }
  });
});

describe("library language coverage", () => {
  it("keeps the two languages distinct", () => {
    const zh = libraryText.zh_cn;
    const en = libraryText.en;
    expect(zh.title).not.toBe(en.title);
    expect(zh.exportCurrent).not.toBe(en.exportCurrent);
    expect(zh.includeBatch()).not.toBe(en.includeBatch());
    expect(zh.includeFonts(1)).not.toBe(en.includeFonts(1));
    expect(zh.linkHint).not.toBe(en.linkHint);
    expect(zh.moreActions).not.toBe(en.moreActions);
    expect(zh.exportAll).not.toBe(en.exportAll);
    expect(zh.exportAllDone(2, 1)).not.toBe(en.exportAllDone(2, 1));
    expect(zh.empty).not.toBe(en.empty);
    expect(zh.sortLabel).not.toBe(en.sortLabel);
    expect(zh.sortDateDesc).not.toBe(en.sortDateDesc);
    expect(zh.sortTitleAsc).not.toBe(en.sortTitleAsc);
    expect(zh.notice("default-set")).not.toBe(en.notice("default-set"));
    expect(zh.problem({ code: "save-failed", detail })).not.toBe(en.problem({ code: "save-failed", detail }));
    expect(zh.warning({ code: "coordination-unavailable" }))
      .not.toBe(en.warning({ code: "coordination-unavailable" }));
  });

  it("reports whole-library exports with actual and skipped counts in both languages", () => {
    const zh = libraryText.zh_cn;
    const en = libraryText.en;
    expect(zh.exportAllDone(2, 0)).toContain("2 个已保存标签");
    expect(zh.exportAllDone(2, 0)).not.toContain("全部");
    expect(zh.exportAllDone(2, 1)).toContain("已跳过 1 个无效或无法读取的记录");
    expect(zh.exportAllEmpty(1)).toContain("已跳过 1 个无效或无法读取的记录");
    expect(en.exportAllDone(2, 0)).toBe("Exported 2 saved labels.");
    expect(en.exportAllDone(2, 0)).not.toContain("all");
    expect(en.exportAllDone(2, 1)).toContain("skipped 1 invalid or unreadable record");
    expect(en.exportAllEmpty(1)).toContain("skipped 1 invalid or unreadable record");
    expect(en.exportAllDone(2, 1)).not.toMatch(cjk);
    expect(en.exportAllEmpty(1)).not.toMatch(cjk);
  });

  it("has the same required fields in both language packs", () => {
    const zhKeys = Object.keys(libraryText.zh_cn).sort();
    expect(Object.keys(libraryText.en).sort()).toEqual(zhKeys);
    for (const key of zhKeys) {
      expect(key in (libraryText.en as LibraryText)).toBe(true);
    }
  });
});

describe("library paper table structure text", () => {
  const rawDetail = "✖ Invalid or unsupported Fabric object\n  → at canvas.objects[0]";
  const tableProblem = (problem: PaperTableStructureProblem): LibraryProblem => ({
    code: "file-invalid",
    detail: rawDetail,
    path: "canvas.objects[0]",
    cause: {
      code: "fabric",
      problem: {
        code: "table-invalid",
        reason: paperTableStructureProblemMessage(problem),
        problem,
      },
    },
  });
  const cases: Array<{
    problem: PaperTableStructureProblem;
    zh: RegExp[];
    en: RegExp;
  }> = [
    {
      problem: { code: "row-length-mismatch", row: 2, actual: 1, expected: 2 },
      zh: [/第 2 行/, /1 个单元格/, /应为 2 个/],
      en: /row 2 has 1 cell, expected 2/,
    },
    {
      problem: { code: "row-height-not-positive", row: 2 },
      zh: [/第 2 行/, /行高/, /有限正数/],
      en: /row 2 height must be a finite positive number/,
    },
    {
      problem: { code: "column-widths-count", expected: 2, actual: 1 },
      zh: [/列宽必须包含 2 个正数/, /当前为 1 个/],
      en: /columnWidths must contain 2 positive numbers \(found 1\)/,
    },
    {
      problem: { code: "cell-too-long", row: 1, column: 1, length: 4097, maximum: 4096 },
      zh: [/第 1 行第 1 列/, /4097 个字符/, /4096 个字符上限/],
      en: /cell 1,1 exceeds 4096 characters \(found 4097\)/,
    },
  ];

  it("renders detailed Chinese reasons and keeps the raw diagnostic separate", () => {
    for (const item of cases) {
      const rendered = libraryText.zh_cn.problem(tableProblem(item.problem));
      const [message, raw] = rendered.split("原始诊断：");
      expect(message).toContain("纸面表格对象结构无效");
      for (const pattern of item.zh) expect(message).toMatch(pattern);
      expect(message).not.toMatch(/[a-zA-Z]{3,}/);
      expect(raw).toContain(rawDetail);
    }
  });

  it("renders the same detailed English causes and keeps the raw diagnostic separate", () => {
    for (const item of cases) {
      const rendered = libraryText.en.problem(tableProblem(item.problem));
      const [message, raw] = rendered.split("Original diagnostic: ");
      expect(message).toContain("The label file is invalid");
      expect(message).toContain("a paper table object has invalid structure");
      expect(message).toMatch(item.en);
      expect(raw).toContain(rawDetail);
    }
  });
});
