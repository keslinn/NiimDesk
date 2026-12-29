import { describe, expect, it } from "vitest";
import { labelPresetsText, type LabelPresetsText } from "./label_presets";
import { MAX_TEMPLATE_FILE_BYTES } from "$/utils/import_safety";
import type { PresetProblem } from "$/utils/preset_problems";

const sampleProblem: PresetProblem = {
  code: "record",
  index: 0,
  name: "车间",
  path: "width",
  issue: { code: "too-small", minimum: 0, inclusive: false },
};

type Leaf = { path: string; text: string };

const samples = ["X", 1, 2, "mm", "left"] as const;

function collectLeaves(value: unknown, path: string[] = []): Leaf[] {
  if (typeof value === "string") return [{ path: path.join("."), text: value }];
  if (typeof value === "function") {
    const args = path[path.length - 1] === "message"
      ? [sampleProblem]
      : samples.slice(0, (value as (...args: unknown[]) => string).length);
    const text = (value as (...args: unknown[]) => string)(...args);
    return [{ path: path.join("."), text }];
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => collectLeaves(child, [...path, key]));
  }
  return [];
}

const actions = ["save", "write", "import"] as const;

const problems: PresetProblem[] = [
  { code: "unknown", detail: "boom" },
  { code: "schema", path: "width", issue: { code: "required" } },
  { code: "stored-read", detail: "denied" },
  { code: "stored-json" },
  { code: "stored-root" },
  sampleProblem,
  { code: "offset-invalid" },
  { code: "dpmm-outside", dpmm: 0.0001, min: 0.001, max: 1000 },
  { code: "size-not-positive" },
  { code: "raster-empty" },
  { code: "raster-size", width: 20000, height: 20000, max: 16384 },
  { code: "raster-pixels", width: 10000, height: 10000, max: 50_000_000 },
  { code: "tail-range", edge: "right", axis: 40, unit: "mm" },
  { code: "tail-no-content", edge: "top" },
  { code: "name-conflict", title: "车间标签" },
  { code: "append-failed", inner: { code: "unknown", detail: "quota" } },
  { code: "not-array" },
  { code: "no-name" },
  { code: "missing", title: "车间标签" },
  { code: "ambiguous", title: "车间标签" },
  { code: "deleted-elsewhere", title: "车间标签" },
  { code: "duplicated-elsewhere", title: "车间标签" },
  { code: "changed-elsewhere", title: "车间标签" },
  { code: "file-json" },
  { code: "file-empty" },
  { code: "file-root" },
  { code: "file-extension", name: "paper-presets.txt", expected: ".json" },
  { code: "file-too-large", name: "too-big.json", maximumBytes: MAX_TEMPLATE_FILE_BYTES },
  { code: "file-record", index: 1, path: "offset.x", issue: { code: "type", expected: "number" } },
  { code: "file-offset", index: 1, path: "offset.y", issue: { code: "type", expected: "number" } },
  { code: "file-unrenderable", index: 1, problem: { code: "size-not-positive" } },
  { code: "no-import-records" },
  { code: "export-offset", path: "offset.x", issue: { code: "type", expected: "number" } },
  { code: "export-unrenderable", problem: { code: "raster-pixels", width: 10, height: 10, max: 1 } },
  { code: "canvas-not-ready" },
  { code: "empty-name" },
  { code: "cannot-apply", title: "车间标签", problem: { code: "size-not-positive" } },
  { code: "cannot-export", title: "车间标签", problem: { code: "size-not-positive" } },
  { code: "reload-before-export" },
  { code: "no-saved-to-export" },
  { code: "no-exportable", count: 2 },
  { code: "export-failed", detail: "quota" },
  { code: "export-single-done", title: "车间标签" },
  { code: "export-all-done", count: 2, skipped: 0 },
  { code: "export-all-done", count: 2, skipped: 1 },
  { code: "import-failed", detail: "quota" },
  { code: "import-done", count: 2, renamed: 0 },
  { code: "import-done", count: 2, renamed: 1 },
  { code: "confirmation-cleared" },
  ...actions.flatMap((action): PresetProblem[] => [
    { code: "locks-unavailable", action },
    { code: "read-unsafe", action },
    { code: "no-result", action },
    { code: "coordination-failed", action, detail: "lock failed" },
    { code: "storage-quota", action },
  ]),
];

describe("paper preset text", () => {
  const zh = labelPresetsText.zh_cn;
  const en = labelPresetsText.en;

  it("localizes all paper edges in both tail validation messages", () => {
    for (const [edge, name] of [["bottom", "下"], ["top", "上"], ["left", "左"], ["right", "右"]] as const) {
      const range = { code: "tail-range", edge, axis: 12, unit: "mm" } as const;
      const empty = { code: "tail-no-content", edge } as const;
      for (const problem of [range, empty]) {
        expect(zh.message(problem)).toContain(name + "边");
        expect(zh.message(problem)).not.toContain(edge);
        expect(en.message(problem)).toContain(edge + " edge");
      }
      expect(zh.message(range)).toContain("12 mm");
    }
  });

  it("covers every preset management string in both languages without an empty fallback", () => {
    const zhLeaves = collectLeaves(zh);
    const enLeaves = collectLeaves(en);
    expect(zhLeaves.map((leaf) => leaf.path)).toEqual(enLeaves.map((leaf) => leaf.path));
    for (const leaf of zhLeaves) {
      expect(leaf.text.trim(), `zh_cn ${leaf.path}`).not.toBe("");
    }
    for (const leaf of enLeaves) {
      expect(leaf.text.trim(), `en ${leaf.path}`).not.toBe("");
    }
  });

  it("renders every problem in both languages while keeping employee names verbatim", () => {
    for (const problem of problems) {
      const zhText = zh.message(problem);
      const enText = en.message(problem);
      expect(zhText.trim(), problem.code).not.toBe("");
      expect(enText.trim(), problem.code).not.toBe("");
      expect(zhText, problem.code).toMatch(/[\u3400-\u9fff]/);
    }

    const withName = zh.message({ code: "name-conflict", title: "{width} 车间" });
    expect(withName).toContain("{width} 车间");
    expect(withName).not.toContain("宽度 车间");
    expect(en.message({ code: "name-conflict", title: "{width} 车间" }))
      .toContain("{width} 车间");
  });

  it("localizes validation paths and inner reasons without treating a title as a template", () => {
    const zhRecord = zh.message({
      code: "record",
      index: 0,
      name: "车间",
      path: "width",
      issue: { code: "too-small", minimum: 0, inclusive: false },
    });
    expect(zhRecord).toContain("车间");
    expect(zhRecord).toContain("宽度");
    expect(zhRecord).toContain("必须大于 0");
    expect(zhRecord).not.toContain("Record");

    const fallback = zh.message({
      code: "record",
      index: 1,
      path: "",
      issue: { code: "required" },
    });
    expect(fallback).toContain("记录 2");
    expect(fallback).toContain("缺少必填值");
  });

  it("keeps values, units, resolution and direction data while localizing their labels", () => {
    const preset = {
      title: "车间标签",
      width: 40,
      height: 12,
      unit: "mm" as const,
      dpmm: 11.81,
      printDirection: "left" as const,
    };
    expect(zh.meta(preset)).toContain("40 × 12 mm");
    expect(zh.meta(preset)).toContain("300 dpi");
    expect(zh.meta(preset)).toContain("向左");
    expect(en.meta(preset)).toContain("40 × 12 mm");
    expect(en.meta(preset)).toContain("Left");
    // Saved px presets show their own dpmm in millimetres; mm stays untouched.
    const pxPreset = {
      title: "车间 px",
      width: 240,
      height: 96,
      unit: "px" as const,
      dpmm: 8,
      printDirection: "top" as const,
    };
    expect(zh.meta(pxPreset)).toContain("30 × 12 mm");
    expect(zh.meta(pxPreset)).toContain("203 dpi");
    expect(zh.meta(pxPreset)).toContain("向上");
    expect(en.meta(pxPreset)).toContain("30 × 12 mm");
    expect(en.meta(pxPreset)).toContain("Top");
    expect(zh.meta(pxPreset)).not.toContain("240");
    expect(zh.meta(pxPreset)).not.toContain("px");
    const densePxPreset = { ...pxPreset, width: 591, height: 354, dpmm: 11.81, printDirection: "left" as const };
    expect(en.meta(densePxPreset)).toContain("50 × 30 mm");
    expect(en.meta(densePxPreset)).toContain("300 dpi");
    expect(en.meta(densePxPreset)).toContain("Left");
    expect(zh.meta(preset)).not.toBe(zh.meta(pxPreset));
  });

  it("keeps the original English empty-name error and its Chinese counterpart", () => {
    expect(en.message({ code: "empty-name" })).toBe("Enter a preset name.");
    expect(zh.message({ code: "empty-name" })).toBe("请输入预设名称。");
  });

  it("explains file and storage failures with safe next steps in both languages", () => {
    const extensionProblem: PresetProblem = {
      code: "file-extension",
      name: "paper-presets.txt",
      expected: ".json",
    };
    const extensionZh = zh.message(extensionProblem);
    const extensionEn = en.message(extensionProblem);
    expect(extensionZh).toContain("paper-presets.txt");
    expect(extensionZh).toContain(".json");
    expect(extensionZh).toContain("扩展名");
    expect(extensionZh).toContain("请选择");
    expect(extensionZh).not.toContain("Only json allowed");
    expect(extensionEn).toContain("paper-presets.txt");
    expect(extensionEn).toContain(".json");
    expect(extensionEn).toContain("Choose");
    expect(extensionEn).not.toContain("Only json allowed");

    const sizeProblem: PresetProblem = {
      code: "file-too-large",
      name: "too-big.json",
      maximumBytes: MAX_TEMPLATE_FILE_BYTES,
    };
    const sizeZh = zh.message(sizeProblem);
    const sizeEn = en.message(sizeProblem);
    expect(sizeZh).toContain("too-big.json");
    expect(sizeZh).toContain("16 MiB");
    expect(sizeZh).toContain("上限");
    expect(sizeZh).toContain("请选择");
    expect(sizeZh).not.toContain("larger than 16 MB");
    expect(sizeEn).toContain("too-big.json");
    expect(sizeEn).toContain("16 MiB");
    expect(sizeEn).toContain("limit");
    expect(sizeEn).toContain("Choose");
    expect(sizeEn).not.toContain("larger than 16 MB");

    const problem: PresetProblem = { code: "storage-quota", action: "save" };
    const zhText = zh.message(problem);
    const enText = en.message(problem);

    // Shared space is the reason removing presets or archives can free room.
    expect(zhText).toMatch(/存储空间已满[^。]*预设和标签库共用/);
    expect(enText).toMatch(/storage for this site is full[^.]*share this space/);

    // Keep the draft, open the site in another tab, and back up the archive
    // directly from its card. Opening the archive could fail on the same full
    // storage, so the advice must not require opening it or installing fonts.
    expect(zhText).toMatch(/保持原页打开[^。]*同一浏览器[^。]*新标签页/);
    expect(zhText).toMatch(/打开标签库[^。]*目标归档卡片上点“备份”/);
    expect(zhText).toMatch(/无需打开归档或安装其中的字体/);
    expect(zhText).toMatch(/完整 JSON/);
    expect(enText).toMatch(/Keep the original page open[^.]*new tab at this site[^.]*same browser/);
    expect(enText).toMatch(/open the Library[^.]*“Backup” on the target archive card/);
    expect(enText).toMatch(/complete JSON[^.]*do not need to open the archive[^.]*install its fonts/);

    // Check the downloaded backup before any deletion; keep an archive only
    // after a safe backup exists.
    expect(zhText).toMatch(/核对下载文件[^。]*删除[^。]*安全备份/);
    expect(zhText).toMatch(/没有备份[^。]*备份并核对后再删除/);
    expect(enText).toMatch(/Check the downloaded file[^.]*delete[^.]*safe backup/);
    expect(enText).toContain("otherwise back it up first as above and check it");

    expect(zhText).toContain("回原页重试");
    expect(enText).toContain("Return to the original page and try again");

    // Presets can hold the shared space too: export all, check that backup, delete unused presets.
    expect(zhText).toMatch(
      /“全部导出”只备份预设[^。]*由预设占用[^。]*核对下载的备份[^。]*删除不再需要的预设[^。]*回原页重试/,
    );
    expect(enText).toMatch(
      /“Export all” in the preset area backs up presets only[^.]*presets are taking up the space[^.]*check the downloaded backup[^.]*delete the presets you no longer need[^.]*return to the original page and try again/,
    );
    expect(zhText).toMatch(/现有预设和草稿未改动[^。]*无需清除站点数据/);
    expect(enText).toMatch(/Existing presets and drafts are unchanged[^.]*clearing site data is not required/);
    expect(zhText).not.toContain("QuotaExceededError");
    expect(zhText).not.toContain("Failed to execute");
    expect(enText).not.toContain("QuotaExceededError");
    expect(enText).not.toContain("Failed to execute");
  });

  it("keeps save, update and import storage failures distinguishable", () => {
    const zhTexts = {
      save: zh.message({ code: "storage-quota", action: "save" }),
      write: zh.message({ code: "storage-quota", action: "write" }),
      import: zh.message({ code: "storage-quota", action: "import" }),
    };
    expect(zhTexts.save.startsWith("无法保存预设：")).toBe(true);
    expect(zhTexts.write.startsWith("无法更新预设：")).toBe(true);
    expect(zhTexts.import.startsWith("无法导入预设：")).toBe(true);
    expect(new Set(Object.values(zhTexts)).size).toBe(3);

    const enTexts = {
      save: en.message({ code: "storage-quota", action: "save" }),
      write: en.message({ code: "storage-quota", action: "write" }),
      import: en.message({ code: "storage-quota", action: "import" }),
    };
    expect(enTexts.save.startsWith("Could not save the preset:")).toBe(true);
    expect(enTexts.write.startsWith("Could not update the preset:")).toBe(true);
    expect(enTexts.import.startsWith("Could not import presets:")).toBe(true);
    expect(new Set(Object.values(enTexts)).size).toBe(3);

    // The recovery advice is the same for every action; only the failure stays specific.
    const zhSuffix = zhTexts.save.slice("无法保存预设：".length);
    expect(zhTexts.write.endsWith(zhSuffix)).toBe(true);
    expect(zhTexts.import.endsWith(zhSuffix)).toBe(true);
    const enSuffix = enTexts.save.slice("Could not save the preset:".length);
    expect(enTexts.write.endsWith(enSuffix)).toBe(true);
    expect(enTexts.import.endsWith(enSuffix)).toBe(true);
  });

  it("renders the same structured problem in the newly selected language", () => {
    const problem: PresetProblem = {
      code: "storage-quota",
      action: "save",
    };
    const zhFirst = zh.message(problem);
    const enAfterSwitch = en.message(problem);
    const zhAfterSwitch = zh.message(problem);
    expect(zhFirst).toBe(zhAfterSwitch);
    expect(zhFirst).toMatch(/[\u3400-\u9fff]/);
    expect(enAfterSwitch).not.toBe(zhFirst);
    expect(enAfterSwitch).not.toMatch(/[\u3400-\u9fff]/);
  });

  it("keeps ordinary unknown errors in the original diagnostic text", () => {
    expect(zh.message({ code: "unknown", detail: "DOMException: hidden failure" }))
      .toContain("DOMException: hidden failure");
    expect(en.message({ code: "unknown", detail: "DOMException: hidden failure" }))
      .toContain("DOMException: hidden failure");
  });

  it("keeps English operation labels and gives Chinese equivalents", () => {
    const expected: Array<keyof Pick<LabelPresetsText,
      "savedHeading" | "namePlaceholder" | "saveCurrent" |
      "saving" | "reload" | "exportAll" | "importPresets" | "importing" |
      "noSaved" | "untitled" | "apply" | "export" | "overwrite" | "delete" |
      "cancel" | "confirmOverwrite" | "confirmDelete">> = [
      "savedHeading", "namePlaceholder", "saveCurrent",
      "saving", "reload", "exportAll", "importPresets", "importing",
      "noSaved", "untitled", "apply", "export", "overwrite", "delete",
      "cancel", "confirmOverwrite", "confirmDelete",
    ];
    for (const key of expected) {
      expect(en[key]).not.toBe("");
      expect(zh[key]).not.toBe(en[key]);
    }
  });
});
