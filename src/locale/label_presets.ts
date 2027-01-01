// Employee-facing text for the paper-size presets. Definitions, stored names,
// units, resolution values and directions are never rewritten here; the
// renderer only inserts them into the current language's sentence.

import { localizedLabels } from "$/locale/interface_language";
import { propsPanelText } from "$/locale/props_panel";
import type { LabelPreset, TailPosition } from "$/types";
import { dpiForDpmm, formatCompactMillimetres } from "$/utils/label_resolution";
import type { PresetIssue, PresetProblem } from "$/utils/preset_problems";

type Direction = LabelPreset["printDirection"];
type LockAction = "save" | "write" | "import";

export type LabelPresetsText = {
  savedHeading: string;
  namePlaceholder: string;
  saveCurrent: string;
  saving: string;
  reload: string;
  exportAll: string;
  importPresets: string;
  importing: string;
  noSaved: string;
  untitled: string;
  apply: string;
  export: string;
  overwrite: string;
  delete: string;
  cancel: string;
  confirmOverwrite: string;
  confirmDelete: string;
  meta: (preset: LabelPreset) => string;
  confirmGroup: (kind: "overwrite" | "delete", title: string) => string;
  overwritePrompt: (title: string) => string;
  deletePrompt: (title: string) => string;
  applyAria: (title: string) => string;
  exportAria: (title: string) => string;
  overwriteAria: (title: string) => string;
  deleteAria: (title: string) => string;
  message: (problem: PresetProblem) => string;
};

type IssuePrimitives = {
  required: string;
  type: (expected: string) => string;
  tooSmall: (minimum: number, inclusive: boolean) => string;
  tooBig: (maximum: number, inclusive: boolean) => string;
  option: (options: string[]) => string;
  invalid: (detail: string) => string;
};

const renderIssue = (text: IssuePrimitives, issue: PresetIssue): string => {
  switch (issue.code) {
    case "required":
      return text.required;
    case "type":
      return text.type(issue.expected);
    case "too-small":
      return text.tooSmall(issue.minimum, issue.inclusive);
    case "too-big":
      return text.tooBig(issue.maximum, issue.inclusive);
    case "option":
      return text.option(issue.options);
    case "invalid":
      return text.invalid(issue.detail);
  }
};

/** Keep the 16 MiB-style limit exact without showing a rounded byte count. */
const mebibytes = (bytes: number): string => {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

type MessageCopy = {
  path: (path: string) => string;
  issue: (issue: PresetIssue) => string;
  unknown: (detail: string) => string;
  schema: (path: string, issue: string) => string;
  storedRead: (detail: string) => string;
  storedJson: () => string;
  storedRoot: () => string;
  record: (index: number, name: string | undefined, path: string, issue: string) => string;
  offsetInvalid: () => string;
  dpmmOutside: (dpmm: number, min: number, max: number) => string;
  sizeNotPositive: () => string;
  rasterEmpty: () => string;
  rasterSize: (width: number, height: number, max: number) => string;
  rasterPixels: (width: number, height: number, max: number) => string;
  tailRange: (edge: TailPosition, axis: number, unit: string) => string;
  tailNoContent: (edge: TailPosition) => string;
  locksUnavailable: (action: LockAction) => string;
  readUnsafe: (action: LockAction) => string;
  nameConflict: (title: string) => string;
  appendFailed: (inner: string) => string;
  storageQuota: (action: LockAction) => string;
  coordinationFailed: (action: LockAction, detail: string) => string;
  noResult: (action: LockAction) => string;
  notArray: () => string;
  noName: () => string;
  missing: (title: string) => string;
  ambiguous: (title: string) => string;
  deletedElsewhere: (title: string) => string;
  duplicatedElsewhere: (title: string) => string;
  changedElsewhere: (title: string) => string;
  fileJson: () => string;
  fileEmpty: () => string;
  fileRoot: () => string;
  fileExtension: (name: string, expected: string) => string;
  fileTooLarge: (name: string, maximumBytes: number) => string;
  fileRecord: (index: number, path: string, issue: string) => string;
  fileOffset: (index: number, path: string, issue: string) => string;
  fileUnrenderable: (index: number, inner: string) => string;
  noImportRecords: () => string;
  exportOffset: (path: string, issue: string) => string;
  exportUnrenderable: (inner: string) => string;
  fixedPaper: () => string;
  canvasNotReady: () => string;
  emptyName: () => string;
  cannotApply: (title: string, inner: string) => string;
  cannotExport: (title: string, inner: string) => string;
  reloadBeforeExport: () => string;
  noSavedToExport: () => string;
  noExportable: (count: number) => string;
  exportFailed: (detail: string) => string;
  exportSingleDone: (title: string) => string;
  exportAllDone: (count: number, skipped: number) => string;
  importFailed: (detail: string) => string;
  importDone: (count: number, renamed: number) => string;
  confirmationCleared: () => string;
};

const makeMessage = (copy: MessageCopy): ((problem: PresetProblem) => string) => {
  const render = (problem: PresetProblem): string => {
    switch (problem.code) {
      case "unknown":
        return copy.unknown(problem.detail);
      case "schema":
        return copy.schema(copy.path(problem.path), copy.issue(problem.issue));
      case "stored-read":
        return copy.storedRead(problem.detail);
      case "stored-json":
        return copy.storedJson();
      case "stored-root":
        return copy.storedRoot();
      case "record":
        return copy.record(
          problem.index,
          problem.name,
          copy.path(problem.path),
          copy.issue(problem.issue),
        );
      case "offset-invalid":
        return copy.offsetInvalid();
      case "dpmm-outside":
        return copy.dpmmOutside(problem.dpmm, problem.min, problem.max);
      case "size-not-positive":
        return copy.sizeNotPositive();
      case "raster-empty":
        return copy.rasterEmpty();
      case "raster-size":
        return copy.rasterSize(problem.width, problem.height, problem.max);
      case "raster-pixels":
        return copy.rasterPixels(problem.width, problem.height, problem.max);
      case "tail-range":
        return copy.tailRange(problem.edge, problem.axis, problem.unit);
      case "tail-no-content":
        return copy.tailNoContent(problem.edge);
      case "locks-unavailable":
        return copy.locksUnavailable(problem.action);
      case "read-unsafe":
        return copy.readUnsafe(problem.action);
      case "name-conflict":
        return copy.nameConflict(problem.title);
      case "append-failed":
        return copy.appendFailed(render(problem.inner));
      case "storage-quota":
        return copy.storageQuota(problem.action);
      case "coordination-failed":
        return copy.coordinationFailed(problem.action, problem.detail);
      case "no-result":
        return copy.noResult(problem.action);
      case "not-array":
        return copy.notArray();
      case "no-name":
        return copy.noName();
      case "missing":
        return copy.missing(problem.title);
      case "ambiguous":
        return copy.ambiguous(problem.title);
      case "deleted-elsewhere":
        return copy.deletedElsewhere(problem.title);
      case "duplicated-elsewhere":
        return copy.duplicatedElsewhere(problem.title);
      case "changed-elsewhere":
        return copy.changedElsewhere(problem.title);
      case "file-json":
        return copy.fileJson();
      case "file-empty":
        return copy.fileEmpty();
      case "file-root":
        return copy.fileRoot();
      case "file-extension":
        return copy.fileExtension(problem.name, problem.expected);
      case "file-too-large":
        return copy.fileTooLarge(problem.name, problem.maximumBytes);
      case "file-record":
        return copy.fileRecord(problem.index, copy.path(problem.path), copy.issue(problem.issue));
      case "file-offset":
        return copy.fileOffset(problem.index, copy.path(problem.path), copy.issue(problem.issue));
      case "file-unrenderable":
        return copy.fileUnrenderable(problem.index, render(problem.problem));
      case "no-import-records":
        return copy.noImportRecords();
      case "export-offset":
        return copy.exportOffset(copy.path(problem.path), copy.issue(problem.issue));
      case "export-unrenderable":
        return copy.exportUnrenderable(render(problem.problem));
      case "fixed-paper":
        return copy.fixedPaper();
      case "canvas-not-ready":
        return copy.canvasNotReady();
      case "empty-name":
        return copy.emptyName();
      case "cannot-apply":
        return copy.cannotApply(problem.title, render(problem.problem));
      case "cannot-export":
        return copy.cannotExport(problem.title, render(problem.problem));
      case "reload-before-export":
        return copy.reloadBeforeExport();
      case "no-saved-to-export":
        return copy.noSavedToExport();
      case "no-exportable":
        return copy.noExportable(problem.count);
      case "export-failed":
        return copy.exportFailed(problem.detail);
      case "export-single-done":
        return copy.exportSingleDone(problem.title);
      case "export-all-done":
        return copy.exportAllDone(problem.count, problem.skipped);
      case "import-failed":
        return copy.importFailed(problem.detail);
      case "import-done":
        return copy.importDone(problem.count, problem.renamed);
      case "confirmation-cleared":
        return copy.confirmationCleared();
    }
  };
  return render;
};

const zhFields: Record<string, string> = {
  width: "宽度",
  height: "高度",
  unit: "单位",
  dpmm: "分辨率",
  printDirection: "出纸方向",
  title: "标题",
  shape: "形状",
  split: "分割",
  splitParts: "分割份数",
  tailPos: "尾部位置",
  tailLength: "尾部长度",
  mirror: "镜像",
  offset: "偏移",
  x: "X",
  y: "Y",
  offsetType: "偏移类型",
};

const zhPath = (path: string): string =>
  path
    .split(".")
    .filter((segment) => segment !== "")
    .map((segment) => zhFields[segment] || segment)
    .join(".");

const zhType = (expected: string): string =>
  ({
    number: "数字",
    string: "文本",
    object: "对象",
    array: "数组",
    boolean: "布尔值",
  })[expected] || expected;

const zhIssue: IssuePrimitives = {
  required: "缺少必填值。",
  type: (expected) => `应为${zhType(expected)}。`,
  tooSmall: (minimum, inclusive) =>
    inclusive ? `必须不小于 ${minimum}。` : `必须大于 ${minimum}。`,
  tooBig: (maximum, inclusive) =>
    inclusive ? `必须不大于 ${maximum}。` : `必须小于 ${maximum}。`,
  option: (options) => `必须是以下之一：${options.join("、")}。`,
  invalid: (detail) => `无效：${detail}`,
};

const presetSizeText = (preset: LabelPreset): string => {
  const dimension = (value: number): string =>
    preset.unit === "px" ? formatCompactMillimetres(value, preset.dpmm) : String(value);
  return `${dimension(preset.width)} × ${dimension(preset.height)} mm`;
};

const zhDirection = (direction: Direction): string =>
  direction === "left" ? "向左" : "向上";

const zhCopy: MessageCopy = {
  path: zhPath,
  issue: (issue) => renderIssue(resolvedZhIssue, issue),
  unknown: (detail) => `发生未识别的预设错误：${detail}`,
  schema: (path, issue) => `预设数据无效：${path ? `${path} ` : ""}${issue}`,
  storedRead: (detail) => `无法读取已保存的预设：${detail}`,
  storedJson: () => "已保存的预设不是有效的 JSON；未加载任何预设。",
  storedRoot: () => "已保存的预设不是列表；未加载任何预设。",
  record: (index, name, path, issue) =>
    `${name ?? `记录 ${index + 1}`}：${path || "整条记录"} ${issue}`,
  offsetInvalid: () => "预设偏移无效。",
  dpmmOutside: (dpmm, min, max) =>
    `预设分辨率 ${dpmm} dpmm 超出支持范围（${min} 到 ${max} dpmm）。`,
  sizeNotPositive: () => "预设宽度和高度必须是正数。",
  rasterEmpty: () => "标签尺寸必须在两个方向上都至少产生一个光栅像素。",
  rasterSize: (width, height, max) =>
    `标签尺寸 ${width} × ${height} px 超出支持的画布上限（超出 ${max} px 限制）。`,
  rasterPixels: (width, height, max) =>
    `标签光栅 ${width} × ${height} 超出 ${max.toLocaleString()} 像素上限。`,
  tailRange: (edge, axis, unit) =>
    `纸尾位于${propsPanelText.zh_cn.paper.tailPositions[edge]}边时，长度必须大于或等于 0 且小于 ${axis} ${unit}。`,
  tailNoContent: (edge) => `换算为像素后，${propsPanelText.zh_cn.paper.tailPositions[edge]}边的纸尾占满了标签，没有剩余空间。`,
  locksUnavailable: (action) =>
    action === "save"
      ? "此浏览器不支持跨标签页保存协调；未执行操作。"
      : action === "import"
        ? "此浏览器不支持跨标签页保存协调；未导入预设。"
        : "此浏览器不支持跨标签页保存协调；未执行操作。",
  readUnsafe: (action) =>
    action === "save"
      ? "无法安全读取已保存的预设；未保存任何内容。现有数据未改动。数据可用后请重新加载。"
      : action === "import"
        ? "无法安全读取已保存的预设；未导入任何内容。现有数据未改动。数据可用后请重新加载。"
        : "无法安全读取已保存的预设；未写入任何内容。现有数据未改动。数据可用后请重新加载。",
  nameConflict: (title) => `已存在名为“${title}”的预设；原预设已保留。`,
  appendFailed: (inner) => `无法保存预设：${inner}`,
  storageQuota: (action) => {
    const prefix =
      action === "import"
        ? "无法导入预设"
        : action === "write"
          ? "无法更新预设"
          : "无法保存预设";
    return `${prefix}：此站点的存储空间已满，预设和标签库共用这部分空间。请保持原页打开，在同一浏览器另开本站的新标签页并打开标签库，在目标归档卡片上点“备份”；无需打开归档或安装其中的字体，下载得到的就是该归档的完整 JSON。核对下载文件后再决定是否删除不再需要的归档，只在已有安全备份时删除，没有备份的先按上述步骤备份并核对后再删除。然后回原页重试。预设区的“全部导出”只备份预设；如空间由预设占用，可先点“全部导出”，核对下载的备份后删除不再需要的预设，再回原页重试。现有预设和草稿未改动，无需清除站点数据。`;
  },
  coordinationFailed: (action, detail) =>
    `${action === "import" ? "无法协调预设导入" : action === "write" ? "无法协调预设操作" : "无法协调预设保存"}：${detail}`,
  noResult: (action) =>
    `${action === "import" ? "预设导入" : action === "write" ? "预设操作" : "预设保存"}已完成但没有结果。`,
  notArray: () => "已保存的预设不是数组。",
  noName: () => "此预设没有可用于识别的名称。",
  missing: (title) => `预设“${title}”已不存在。`,
  ambiguous: (title) => `无法唯一识别预设“${title}”。`,
  deletedElsewhere: (title) => `预设“${title}”已在别处删除；未写入任何内容。`,
  duplicatedElsewhere: (title) => `预设“${title}”现在出现多次；未写入任何内容。`,
  changedElsewhere: (title) => `预设“${title}”已在别处更改；未写入任何内容。`,
  fileJson: () => "预设文件不是有效的 JSON。",
  fileEmpty: () => "预设文件不包含任何预设。",
  fileRoot: () => "预设文件必须包含一个对象或一个数组。",
  fileExtension: (name, expected) =>
    `无法导入预设：文件“${name}”的扩展名不是 ${expected}。请选择扩展名为 ${expected} 的预设文件。`,
  fileTooLarge: (name, maximumBytes) =>
    `无法导入预设：文件“${name}”超过 ${mebibytes(maximumBytes)} MiB 上限。请选择不超过 ${mebibytes(maximumBytes)} MiB 的预设 JSON 文件。`,
  fileRecord: (index, path, issue) =>
    `记录 ${index + 1}：${path ? `${path} ` : ""}${issue}`,
  fileOffset: (index, path, issue) =>
    `记录 ${index + 1}：${path ? `${path} ` : ""}${issue}`,
  fileUnrenderable: (index, inner) => `记录 ${index + 1}：${inner}`,
  noImportRecords: () => "未选择要导入的预设。",
  exportOffset: (path, issue) => `已保存的偏移 ${path} 无效：${issue}`,
  exportUnrenderable: (inner) => inner,
  fixedPaper: () => "预印纸的规格已固定。请新建空白纸后再应用预设。",
  canvasNotReady: () => "画布尚未就绪。",
  emptyName: () => "请输入预设名称。",
  cannotApply: (title, inner) => `无法应用“${title || "未命名预设"}”：${inner}`,
  cannotExport: (title, inner) => `无法导出“${title || "未命名预设"}”：${inner}`,
  reloadBeforeExport: () => "导出前请先重新加载已保存的预设。",
  noSavedToExport: () => "没有可导出的已保存预设。",
  noExportable: (count) =>
    `没有可导出的预设；已跳过 ${count} 个无效或无法渲染的项目。`,
  exportFailed: (detail) => `无法导出预设：${detail}`,
  exportSingleDone: (title) => `已导出“${title || "未命名预设"}”。`,
  exportAllDone: (count, skipped) =>
    skipped === 0
      ? `已导出 ${count} 个预设。`
      : `已导出 ${count} 个预设；已跳过 ${skipped} 个无效或无法渲染的项目。`,
  importFailed: (detail) => `无法导入预设：${detail}`,
  importDone: (count, renamed) =>
    `已导入 ${count} 个预设` + (renamed > 0 ? `；重命名了 ${renamed} 个重名。` : "。"),
  confirmationCleared: () =>
    "已确认的预设已被删除、更改或不再唯一；确认已清除。请从更新后的列表重新打开。",
};

const enIssue: IssuePrimitives = {
  required: "is required.",
  type: (expected) => `must be ${expected === "object" || expected === "array" ? "an" : "a"} ${expected}.`,
  tooSmall: (minimum, inclusive) =>
    inclusive ? `must be at least ${minimum}.` : `must be greater than ${minimum}.`,
  tooBig: (maximum, inclusive) =>
    inclusive ? `must be at most ${maximum}.` : `must be less than ${maximum}.`,
  option: (options) => `must be one of ${options.join(", ")}.`,
  invalid: (detail) => `is invalid: ${detail}`,
};

const resolvedZhIssue = localizedLabels({ zh_cn: zhIssue, en: enIssue }, "zh_cn");

const enDirection = (direction: Direction): string =>
  direction === "left" ? "Left" : "Top";

const enCopy: MessageCopy = {
  path: (path) => path,
  issue: (issue) => renderIssue(enIssue, issue),
  unknown: (detail) => `Unexpected preset error: ${detail}`,
  schema: (path, issue) => `Invalid preset data: ${path ? `${path} ` : ""}${issue}`,
  storedRead: (detail) => `Could not read saved presets: ${detail}`,
  storedJson: () => "Saved presets are not valid JSON; no presets were loaded.",
  storedRoot: () => "Saved presets are not a list; no presets were loaded.",
  record: (index, name, path, issue) =>
    `${name ?? `Record ${index + 1}`}: ${path || "record"} ${issue}`,
  offsetInvalid: () => "Preset offset is invalid.",
  dpmmOutside: (dpmm, min, max) =>
    `Preset resolution ${dpmm} dpmm is outside the supported range (${min} to ${max} dpmm).`,
  sizeNotPositive: () => "Preset width and height must be positive finite numbers.",
  rasterEmpty: () => "Label size must produce at least one raster pixel on both axes.",
  rasterSize: (width, height, max) =>
    `Label size ${width} × ${height} px is outside the supported canvas limit (beyond the ${max} px limit).`,
  rasterPixels: (width, height, max) =>
    `Label raster ${width} × ${height} exceeds the ${max.toLocaleString()} pixel limit.`,
  tailRange: (edge, axis, unit) =>
    `Preset tail length must be at least 0 and less than ${axis} ${unit} on the ${edge} edge.`,
  tailNoContent: (edge) =>
    `Preset tail length leaves no content on the ${edge} edge after conversion to pixels.`,
  locksUnavailable: (action) =>
    action === "import"
      ? "Cross-tab save coordination is unavailable in this browser; the presets were not imported."
      : "Cross-tab save coordination is unavailable in this browser; the operation was not performed.",
  readUnsafe: (action) =>
    action === "save"
      ? "Saved presets could not be read safely; nothing was saved. Existing data was left untouched. Use Reload after the data is available."
      : action === "import"
        ? "Saved presets could not be read safely; nothing was imported. Existing data was left untouched. Use Reload after the data is available."
        : "Saved presets could not be read safely; nothing was written. Existing data was left untouched. Use Reload after the data is available.",
  nameConflict: (title) => `A preset named “${title}” already exists; the original was kept.`,
  appendFailed: (inner) => `Could not save presets: ${inner}`,
  storageQuota: (action) => {
    const prefix =
      action === "import"
        ? "Could not import presets"
        : action === "write"
          ? "Could not update the preset"
          : "Could not save the preset";
    return `${prefix}: storage for this site is full; presets and the label library share this space. Keep the original page open, open a new tab at this site in the same browser, open the Library, and choose “Backup” on the target archive card; the downloaded file is that archive's complete JSON and you do not need to open the archive or install its fonts. Check the downloaded file before deleting an archive you no longer need; delete only when you have a safe backup, otherwise back it up first as above and check it. Return to the original page and try again. “Export all” in the preset area backs up presets only; if presets are taking up the space, first choose “Export all”, check the downloaded backup, delete the presets you no longer need, then return to the original page and try again. Existing presets and drafts are unchanged and clearing site data is not required.`;
  },
  coordinationFailed: (action, detail) =>
    `${action === "import" ? "Could not import presets" : "Could not coordinate preset save"}: ${detail}`,
  noResult: (action) =>
    action === "import"
      ? "The preset import completed without a result."
      : action === "write"
        ? "The preset operation completed without a result."
        : "The preset save lock completed without producing a result; nothing was saved.",
  notArray: () => "Stored presets are not an array.",
  noName: () => "This preset has no name to identify.",
  missing: (title) => `The preset “${title}” no longer exists.`,
  ambiguous: (title) => `The preset “${title}” cannot be uniquely identified.`,
  deletedElsewhere: (title) =>
    `The preset “${title}” was deleted elsewhere; nothing was written.`,
  duplicatedElsewhere: (title) =>
    `The preset “${title}” now appears more than once; nothing was written.`,
  changedElsewhere: (title) =>
    `The preset “${title}” was changed elsewhere; nothing was written.`,
  fileJson: () => "The preset file is not valid JSON.",
  fileEmpty: () => "The preset file contains no presets.",
  fileRoot: () => "The preset file must contain one object or an array.",
  fileExtension: (name, expected) =>
    `Could not import presets: the file “${name}” does not have a ${expected} extension. Choose a preset file with the ${expected} extension.`,
  fileTooLarge: (name, maximumBytes) =>
    `Could not import presets: the file “${name}” exceeds the ${mebibytes(maximumBytes)} MiB limit. Choose a preset JSON file no larger than ${mebibytes(maximumBytes)} MiB.`,
  fileRecord: (index, path, issue) =>
    `Record ${index + 1}: ${path ? `${path} ` : ""}${issue}`,
  fileOffset: (index, path, issue) =>
    `Record ${index + 1}: ${path ? `${path} ` : ""}${issue}`,
  fileUnrenderable: (index, inner) => `Record ${index + 1}: ${inner}`,
  noImportRecords: () => "No presets were selected for import.",
  exportOffset: (path, issue) => `Invalid saved ${path}: ${issue}`,
  exportUnrenderable: (inner) => inner,
  fixedPaper: () => "Preprinted stock has fixed dimensions. Create a blank label before applying a preset.",
  canvasNotReady: () => "The canvas is not ready.",
  emptyName: () => "Enter a preset name.",
  cannotApply: (title, inner) => `Cannot apply “${title || "Untitled preset"}”: ${inner}`,
  cannotExport: (title, inner) => `Cannot export “${title || "Untitled preset"}”: ${inner}`,
  reloadBeforeExport: () => "Reload the saved presets before exporting.",
  noSavedToExport: () => "No saved presets to export.",
  noExportable: (count) =>
    `No exportable presets; ${count} invalid or unrenderable item${count === 1 ? "" : "s"} skipped.`,
  exportFailed: (detail) => `Could not export the preset: ${detail}`,
  exportSingleDone: (title) => `Exported “${title || "Untitled preset"}”.`,
  exportAllDone: (count, skipped) =>
    skipped === 0
      ? `Exported ${count} preset${count === 1 ? "" : "s"}.`
      : `Exported ${count} preset${count === 1 ? "" : "s"}; skipped ${skipped} invalid or unrenderable item${skipped === 1 ? "" : "s"}.`,
  importFailed: (detail) => `Could not import presets: ${detail}`,
  importDone: (count, renamed) =>
    `Imported ${count} preset${count === 1 ? "" : "s"}` +
    (renamed > 0
      ? `; renamed ${renamed} duplicate name${renamed === 1 ? "" : "s"}.`
      : "."),
  confirmationCleared: () =>
    "The confirmed preset was removed, changed or is no longer unique; the confirmation was cleared. Re-open it from the updated list.",
};

export const labelPresetsText = {
  zh_cn: {
    savedHeading: "纸张预设",
    namePlaceholder: "预设名称",
    saveCurrent: "存为预设",
    saving: "保存中…",
    reload: "重新加载列表",
    exportAll: "全部导出",
    importPresets: "导入预设",
    importing: "导入中…",
    noSaved: "尚无已保存预设。",
    untitled: "未命名预设",
    apply: "应用",
    export: "导出",
    overwrite: "覆盖",
    delete: "删除",
    cancel: "取消",
    confirmOverwrite: "确认覆盖",
    confirmDelete: "确认删除",
    meta: (preset) =>
      `${presetSizeText(preset)} · ${dpiForDpmm(preset.dpmm)} dpi · ${preset.reverseFeed ? (preset.printDirection === "top" ? "向下" : "向右") : zhDirection(preset.printDirection)}`,
    confirmGroup: (kind, title) =>
      `确认${kind === "overwrite" ? "覆盖" : "删除"}“${title}”`,
    overwritePrompt: (title) =>
      `用当前标签覆盖“${title}”？已保存的名称和位置会保留。`,
    deletePrompt: (title) => `删除“${title}”？只会移除已保存的预设。`,
    applyAria: (title) => `应用预设 ${title}`,
    exportAria: (title) => `导出预设 ${title}`,
    overwriteAria: (title) => `覆盖预设 ${title}`,
    deleteAria: (title) => `删除预设 ${title}`,
    message: makeMessage(localizedLabels({ zh_cn: zhCopy, en: enCopy }, "zh_cn")),
  },
  en: {
    savedHeading: "Paper presets",
    namePlaceholder: "Preset name",
    saveCurrent: "Save preset",
    saving: "Saving…",
    reload: "Reload list",
    exportAll: "Export all",
    importPresets: "Import presets",
    importing: "Importing…",
    noSaved: "No saved presets yet.",
    untitled: "Untitled preset",
    apply: "Apply",
    export: "Export",
    overwrite: "Overwrite",
    delete: "Delete",
    cancel: "Cancel",
    confirmOverwrite: "Confirm overwrite",
    confirmDelete: "Confirm delete",
    meta: (preset) =>
      `${presetSizeText(preset)} · ${dpiForDpmm(preset.dpmm)} dpi · ${preset.reverseFeed ? (preset.printDirection === "top" ? "Bottom" : "Right") : enDirection(preset.printDirection)}`,
    confirmGroup: (kind, title) => `Confirm ${kind} ${title}`,
    overwritePrompt: (title) =>
      `Overwrite “${title}” with the current label? The saved name and position are kept.`,
    deletePrompt: (title) => `Delete “${title}”? This removes only the saved preset.`,
    applyAria: (title) => `Apply preset ${title}`,
    exportAria: (title) => `Export preset ${title}`,
    overwriteAria: (title) => `Overwrite preset ${title}`,
    deleteAria: (title) => `Delete preset ${title}`,
    message: makeMessage(enCopy),
  },
} satisfies Record<"zh_cn" | "en", LabelPresetsText>;
