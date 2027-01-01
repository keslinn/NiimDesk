// Employee-facing text for the saved-label library. Employee titles, file
// names, timestamps, embedded font/family names and raw browser diagnostics
// are never rewritten; only the surrounding reasons, status and controls
// follow the live interface language.

import dayjs from "dayjs";
import type { InterfaceLocale } from "$/locale/interface_language";
import type { EmbeddedFontFailure } from "$/utils/font_problems";
import type { NativeExportOutcome } from "$/utils/file_export";
import type { ImportFileProblem, LabelRasterProblem } from "$/utils/import_safety";
import type { LibraryProblem, LibraryWarning } from "$/utils/library_problems";
import { paperTableStructureReasonText } from "$/locale/paper_table";

/** A status line produced by a successful library action. */
export type LibraryNotice = "default-set" | "default-removed" | "link-copied";

export type LibraryText = {
  readonly lang: "zh-CN" | "en";
  readonly title: string;
  readonly close: string;
  readonly exportCurrent: string;
  readonly cancel: string;
  readonly overwriteDefault: string;
  readonly overwriteHint: string;
  readonly includeBatch: (count?: number) => string;
  readonly includeFonts: (count: number) => string;
  readonly linkHint: string;
  readonly outsidePaperNotSaved: string;
  readonly setDefault: string;
  readonly removeDefault: string;
  readonly defaultBadge: string;
  readonly exportJson: string;
  readonly exportPng: string;
  readonly exportAll: string;
  readonly exportAllDone: (count: number, skipped: number) => string;
  readonly exportAllEmpty: (skipped: number) => string;
  readonly copyLink: string;
  readonly moreActions: string;
  readonly importPaper: string;
  readonly importPaperHint: string;
  readonly paperImported: string;
  readonly preprint: string;
  readonly importJson: string;
  readonly importHint: string;
  readonly listImported: (count: number) => string;
  readonly empty: string;
  readonly sortLabel: string;
  readonly sortAria: string;
  readonly sortDateDesc: string;
  readonly sortDateAsc: string;
  readonly sortTitleAsc: string;
  readonly sortTitleDesc: string;
  readonly sortSaveFailed: string;
  readonly loadAria: (title: string) => string;
  readonly editing: string;
  readonly keepCanvas: string;
  readonly deletedBeforeRefreshError: string;
  readonly archiveIssue: Record<"changed" | "missing" | "unreadable", string>;
  readonly delete: string;
  readonly deleteAria: (title: string) => string;
  readonly noPreview: string;
  readonly untitled: string;
  readonly batchData: string;
  readonly fontCount: (count: number) => string;
  readonly backup: string;
  readonly backupDescription: string;
  readonly backupAria: (title: string) => string;
  readonly backupChanged: string;
  readonly backupFailed: (detail: string) => string;
  readonly savedWithChanges: string;
  readonly replaceDoneDraftKept: (subject: string) => string;
  readonly usedSpace: (kilobytes: number) => string;
  readonly usedSpaceUnavailable: string;
  readonly notice: (notice: LibraryNotice) => string;
  readonly problem: (problem: LibraryProblem) => string;
  readonly warning: (warning: LibraryWarning) => string;
};

/** Why a card backup stopped. Only the raw failure detail is stored; the
 *  surrounding sentence follows the live interface language at render time. */
export type LibraryBackupFailure =
  | { status: "changed" }
  | { status: "failed"; detail: string };

/** A card backup can also use the native file/share route. Its result is
 *  rendered with the shared export text so cancellation and native failures
 *  keep the same wording as the other export entries. */
export type LibraryBackupResult =
  | LibraryBackupFailure
  | { status: "native"; outcome: NativeExportOutcome };

/** Raw identity of a saved archive. The employee title stays exactly as
 *  stored; only the localized fallback for a missing title is supplied by the
 *  live interface language at display time. The date format is fixed. */
export type ArchiveSubject = { title?: string; timestamp?: number };

/** Render an archive identity in the current interface language. A missing
 *  title uses the localized default; a stored title that happens to read
 *  "Untitled" or "未命名" is employee text and is never translated. */
export const archiveSubjectText = (untitled: string, subject: ArchiveSubject): string => {
  const cardTitle = subject.title || untitled;
  return subject.timestamp
    ? `${cardTitle} · ${dayjs.unix(subject.timestamp).format("YYYY-MM-DD HH:mm:ss")}`
    : cardTitle;
};

/** Result of updating the linked archive from the top bar. */
export type LibraryReplaceResult =
  | { status: "replaced"; subject: ArchiveSubject; applied: boolean; sequence?: number; laterEdits?: boolean }
  | { status: "superseded" }
  | { status: "changed" }
  | { status: "cancelled" };

export const libraryBackupText = (
  labels: LibraryText,
  failure: LibraryBackupFailure,
): string =>
  failure.status === "changed"
    ? labels.backupChanged
    : labels.backupFailed(failure.detail);

const exhaust = (value: never): never => {
  throw new Error(`Unhandled library problem: ${JSON.stringify(value)}`);
};

const importFileText = (
  problem: ImportFileProblem,
  english: boolean,
): string => {
  if (problem.code === "wrong-extension") {
    return english
      ? `Could not import the label: "${problem.name}" is not a ${problem.expected} file. Choose a ${problem.expected} file.`
      : `无法导入标签：文件“${problem.name}”不是 ${problem.expected} 文件。请选择扩展名为 ${problem.expected} 的文件。`;
  }
  return english
    ? `Could not import the label: "${problem.name}" is larger than ${problem.maximumMb} MB.`
    : `无法导入标签：文件“${problem.name}”超过 ${problem.maximumMb} MB。`;
};

/** Format exact counts consistently in both languages; the browser's own
 *  locale must not rewrite the diagnostic values. */
const integer = (value: number): string => value.toLocaleString("en-US");

const mebibytes = (bytes: number): string => {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

const rawDiagnostic = (detail: string, english: boolean): string =>
  detail ? (english ? ` Original diagnostic: ${detail}` : ` 原始诊断：${detail}`) : "";

const rawException = (detail: string, english: boolean): string =>
  detail ? (english ? ` Raw exception: ${detail}` : ` 原始异常：${detail}`) : "";

const rasterCauseText = (problem: LabelRasterProblem, english: boolean): string => {
  const size = `${problem.width} × ${problem.height}`;
  switch (problem.code) {
    case "raster-minimum":
      return english
        ? `the label size ${size} must produce at least one raster pixel on both axes`
        : `标签尺寸 ${size} 必须在两个方向各生成至少 1 个栅格像素`;
    case "raster-dimension":
      return english
        ? `the label size ${size} px exceeds the ${problem.maximumDimension}-pixel-per-side limit`
        : `标签尺寸 ${size} 像素超过 ${problem.maximumDimension} 像素的单边上限`;
    case "raster-pixels": {
      const pixels = Math.trunc(problem.width) * Math.trunc(problem.height);
      return english
        ? `the label raster ${size} contains ${integer(pixels)} pixels, above the ${integer(problem.maximumPixels)}-pixel limit`
        : `标签栅格 ${size} 共 ${integer(pixels)} 像素，超过 ${integer(problem.maximumPixels)} 像素上限`;
    }
  }
};

const embeddedFontText = (failure: EmbeddedFontFailure, english: boolean): string => {
  if (failure.code === "font-too-large") {
    const raw = rawDiagnostic(failure.detail, english);
    // Both app-owned font ceilings share this structured branch. The stage
    // chooses which sentence and unit to use; the limit itself always comes
    // from the structured maximumBytes and never from the English diagnostic.
    if (failure.stage === "compressed") {
      const limit = integer(failure.maximumBytes);
      return english
        ? `The compressed data for the embedded font “${failure.family}” is larger than ${limit} bytes; the label was not replaced. Use a smaller font or remove that font and try again.${raw}`
        : `随附字体“${failure.family}”的压缩数据超过 ${limit} 字节上限，标签未替换。请换用更小的字体或移除该字体后重试。${raw}`;
    }
    const limit = mebibytes(failure.maximumBytes);
    return english
      ? `The embedded font “${failure.family}” is larger than ${limit} MiB after decompression; the label was not replaced. Use a smaller font or remove that font and try again.${raw}`
      : `随附字体“${failure.family}”解压后超过 ${limit} MiB 上限，标签未替换。请换用更小的字体或移除该字体后重试。${raw}`;
  }
  const families = failure.code === "prepare-failed" ? [failure.family] : failure.families;
  const list = families.join(english ? ", " : "、");
  const raw = rawDiagnostic(failure.detail ?? "", english);
  if (english) {
    return families.length === 1
      ? `The embedded font “${list}” could not be prepared; the label was not replaced. Repair or remove that font and try again.${raw}`
      : `The embedded fonts “${list}” could not be prepared; the label was not replaced. Repair or remove those fonts and try again.${raw}`;
  }
  return `随附字体“${list}”无法准备，标签未替换。请修复或移除该字体后重试。${raw}`;
};

const problemText = (problem: LibraryProblem, english: boolean): string => {
  if (problem.code === "paper-file") {
    if (problem.reason === "legacy") return english
      ? "This earlier demo needs a separate PNG. Generate a new paper template from the original."
      : "旧试用文件未携带原始底图。请用原图重新生成纸张模板。";
    if (problem.reason === "version") return english
      ? "Unsupported paper template version. Use a compatible version of NiimDesk."
      : "无法识别这份纸张模板的版本。请使用兼容的 NiimDesk 版本。";
    return english
      ? "Check the paper dimensions and embedded PNG, or select a complete .paper.json file from Paper maker."
      : "请检查纸张规格和随附的 PNG，或重新选择制纸工具生成的完整 .paper.json 文件。";
  }
  if (problem.code === "import-file") return importFileText(problem.problem, english);
  if (problem.code === "import-list-item") {
    const reason = problemText(problem.reason, english);
    return english ? `Item ${problem.position} could not be imported. No labels were added. ${reason}`
      : `第 ${problem.position} 项无法导入，未追加任何标签。${reason}`;
  }
  if (problem.code === "import-list-write") {
    const failure = english
      ? (problem.quota ? "The local library is full." : "Could not write the list to the local library.")
      : (problem.quota ? "本地标签库存储空间已满。" : "无法将列表写入本地标签库。");
    const result = english
      ? (problem.rollbackFailed ? "Check the library before retrying; some items may have been added." : "No labels were added.")
      : (problem.rollbackFailed ? "可能已有部分标签写入，请核对标签库后再试。" : "未追加任何标签。");
    return `${failure} ${result}${rawDiagnostic(problem.detail, english)}`;
  }
  if (english) {
    switch (problem.code) {
      case "library-read-failed":
        return `Could not read the saved labels: ${problem.detail}`;
      case "save-failed":
        return `The label could not be saved to the local library: ${problem.detail}`;
      case "default-prepare-failed":
        return `The default template could not be prepared: ${problem.detail}`;
      case "default-read-failed":
        return `The default template could not be read: ${problem.detail}`;
      case "default-save-failed":
        return `The default template could not be saved: ${problem.detail}`;
      case "default-remove-failed":
        return `The default template could not be removed: ${problem.detail}`;
      case "editor-not-ready":
        return "The editor is not ready.";
      case "document-changed":
        return "The document changed while the label was being prepared; nothing was replaced. Try again when the document is settled.";
      case "open-failed":
        return `The label could not be opened: ${problem.detail}`;
      case "file-invalid":
        if (problem.cause?.code === "fabric" && problem.cause.problem.code === "table-invalid") {
          const table = problem.cause.problem;
          const reason = table.problem
            ? paperTableStructureReasonText(table.problem, "en")
            : table.reason;
          return `The label file is invalid: a paper table object has invalid structure (${reason}).${rawDiagnostic(problem.detail, true)}`;
        }
        if (problem.raster) {
          const at = problem.path ? ` at ${problem.path}` : "";
          const advice = problem.raster.code === "raster-minimum"
            ? "Increase any dimension below 1 pixel to at least 1 pixel and try again."
            : "Reduce the label size and try again.";
          return `The label file is invalid: ${rasterCauseText(problem.raster, true)}${at}. ${advice} Original validation: ${problem.detail}`;
        }
        return `The label file is invalid: ${problem.detail}`;
      case "import-parse-failed":
        return `Could not parse the label file: ${problem.detail}`;
      case "import-failed":
        return `Could not import the label: ${problem.detail}`;
      case "export-json-failed":
        return `Could not export the JSON label file: ${problem.detail}`;
      case "export-png-failed":
        return `Could not export the PNG image: ${problem.detail}`;
      case "clipboard-unavailable":
        return "Clipboard access is not available in this browser.";
      case "wait-preparing":
        return "Wait for the editor to finish preparing the current label.";
      case "copy-failed":
        return `The link could not be copied: ${problem.detail}`;
      case "link-too-large":
        return `The link could not be copied: the label data is ${integer(problem.byteLength)} bytes, above the ${integer(problem.maximumBytes)}-byte (${mebibytes(problem.maximumBytes)} MiB) share limit. Uncheck batch data or reduce the label content and try again.${rawDiagnostic(problem.detail, true)}`;
      case "embedded-font-failed":
        return embeddedFontText(problem.failure, true);
      case "save-quota-exceeded":
        return `The label could not be saved: storage for this site is full and nothing was saved; the draft, name and checkboxes were kept and existing labels were not changed. Keep the original page open, open a new tab at this site in the same browser and open the Library, then choose “Backup” on the target archive card. Check the downloaded file, delete only saved labels you no longer need, then return to the original page and try again. Clearing all data for this site is not required.${rawException(problem.detail, true)}`;
      case "default-save-quota-exceeded":
        return `The default template could not be saved: storage for this site is full and the default template was not changed; the current draft was kept. Keep the original page open, open a new tab at this site in the same browser and open the Library, then choose “Backup” on the target archive card. Check the downloaded file, delete only saved labels you no longer need, then return to the original page and try again. Clearing all data for this site is not required.${rawException(problem.detail, true)}`;
      case "delete-pending":
        return "Deletion is in progress. Check the library again when it finishes.";
      case "open-target-pending":
        return "This archive is being replaced. Your current label is still open. Try opening the archive again after the save finishes.";
      case "open-target-changed":
        return "This archive changed or was removed. Your current label is still open. Check the refreshed library and try again.";
      case "replace-target-changed":
        return "This saved archive changed or was removed in another window; nothing was overwritten and the current draft was kept. The library was refreshed; check the card and try again.";
      case "replace-coordination-unavailable":
        return problem.detail
          ? `Cross-tab coordination failed; the saved label was not replaced and the current draft and archive were preserved.${rawDiagnostic(problem.detail, true)}`
          : "Cross-tab coordination is unavailable; the saved label was not replaced and the current draft and archive were preserved.";
      case "replace-state-unreadable":
        return `The saved migration state could not be read: ${problem.detail}. The label was not replaced; the current draft and archive were preserved.`;
      case "replace-verify-failed":
        if (problem.rollback === "preserved") {
          return `The replacement could not be verified; the previous archive was preserved and the current draft was kept.${rawDiagnostic(problem.detail, true)}`;
        }
        if (problem.rollback === "not-restored") {
          return `The replacement could not be verified and the previous archive could not be restored; check the saved archive before retrying. The current draft was kept.${rawDiagnostic(problem.detail, true)}`;
        }
        return `The replacement could not be verified; the previous archive was restored and the current draft was kept.${rawDiagnostic(problem.detail, true)}`;
      case "replace-marker-failed":
        if (problem.rollback === "preserved") {
          return `The migration binding could not be updated: ${problem.detail}. The previous archive and binding were preserved and the current draft was kept. Check the card and try again.`;
        }
        if (problem.rollback === "not-restored") {
          return `The migration binding could not be updated: ${problem.detail}. The previous archive could not be restored; check the saved archive before retrying. The current draft was kept.`;
        }
        return `The migration binding could not be updated: ${problem.detail}. The previous archive was restored and the current draft was kept. Check the card and try again.`;
      case "replace-quota-exceeded":
        return `The saved label could not be replaced: storage for this site is full and the archive was not changed; the current draft was kept. Keep the original page open, open a new tab at this site in the same browser and open the Library, then choose “Backup” on the target archive card. Check the downloaded file, delete only saved labels you no longer need, then return to the original page and try again. Clearing all data for this site is not required.${rawException(problem.detail, true)}`;
      case "replace-failed":
        return `The saved label could not be replaced: ${problem.detail}`;
      case "delete-coordination-unavailable":
        return "Cross-tab coordination is unavailable; a migrated label was not deleted. Existing data was preserved.";
      case "delete-state-unreadable":
        return `The saved migration state could not be read: ${problem.detail}. The migrated label was not deleted.`;
      case "delete-binding-missing":
        return "This migrated label has no reliable source binding; it was not deleted. Existing data was preserved.";
      case "delete-pending-unidentified":
        return "This historical pending label has no complete copy identity; it was not deleted. Existing data was preserved.";
      case "delete-target-changed":
        return "This label has changed. Nothing was deleted. Check the updated label before trying again.";
      case "delete-target-missing":
        return "This label is no longer in the library. Check the list again.";
      case "delete-failed":
        return `The saved label could not be deleted: ${problem.detail}`;
      case "hybrid-storage-unavailable":
        return `The migrated IndexedDB library could not be read, so no saved labels are shown; the original localStorage copy was not overwritten. Keep this page open, try again, and use any JSON backups you already have.${rawDiagnostic(problem.detail, true)}`;
      case "unknown":
        return `Unexpected error: ${problem.detail}`;
    }
    return exhaust(problem);
  }
  switch (problem.code) {
    case "library-read-failed":
      return `无法读取已保存的标签：${problem.detail}`;
    case "save-failed":
      return `无法将标签保存到本地标签库：${problem.detail}`;
    case "default-prepare-failed":
      return `无法准备默认标签：${problem.detail}`;
    case "default-read-failed":
      return `无法读取默认标签：${problem.detail}`;
    case "default-save-failed":
      return `无法保存默认标签：${problem.detail}`;
    case "default-remove-failed":
      return `无法移除默认标签：${problem.detail}`;
    case "editor-not-ready":
      return "编辑器尚未准备就绪。";
    case "document-changed":
      return "准备标签时文档发生了变化，未替换任何内容。请等文档稳定后重试。";
    case "open-failed":
      return `无法打开标签：${problem.detail}`;
    case "file-invalid":
      if (problem.cause?.code === "fabric" && problem.cause.problem.code === "table-invalid") {
        const table = problem.cause.problem;
        const reason = table.problem
          ? paperTableStructureReasonText(table.problem, "zh-CN")
          : table.reason;
        return `标签文件无效：纸面表格对象结构无效（${reason}）。${rawDiagnostic(problem.detail, false)}`;
      }
      if (problem.raster) {
        const at = problem.path ? `（位置：${problem.path}）` : "";
        const advice = problem.raster.code === "raster-minimum"
          ? "请将不足 1 像素的边增大到至少 1 像素后重试。"
          : "请缩小标签尺寸后重试。";
        return `标签文件无效：${rasterCauseText(problem.raster, false)}${at}。${advice}原始校验信息：${problem.detail}`;
      }
      return `标签文件无效：${problem.detail}`;
    case "import-parse-failed":
      return `无法解析标签文件：${problem.detail}`;
    case "import-failed":
      return `无法导入标签：${problem.detail}`;
    case "export-json-failed":
      return `无法导出 JSON 标签文件：${problem.detail}`;
    case "export-png-failed":
      return `无法导出 PNG 图片：${problem.detail}`;
    case "clipboard-unavailable":
      return "此浏览器无法访问剪贴板。";
    case "wait-preparing":
      return "请等待编辑器完成当前标签的准备。";
    case "copy-failed":
      return `无法复制链接：${problem.detail}`;
    case "link-too-large":
      return `无法复制链接：标签数据为 ${integer(problem.byteLength)} 字节，超过分享链接的 ${integer(problem.maximumBytes)} 字节（${mebibytes(problem.maximumBytes)} MiB）上限。请取消勾选批量数据或精简标签内容后重试。${rawDiagnostic(problem.detail, false)}`;
    case "embedded-font-failed":
      return embeddedFontText(problem.failure, false);
    case "save-quota-exceeded":
      return `无法保存标签：此站点存储空间已满，未保存任何新标签；草稿、名称和勾选项保留，已有标签未改动。请保持原页打开，在同一浏览器另开本站标签页并打开标签库，在目标归档卡片上点“备份”。核对下载文件后，只删除不再需要的已存标签，再回原页重试。无需清除此站点的全部数据。${rawException(problem.detail, false)}`;
    case "default-save-quota-exceeded":
      return `无法保存默认标签：此站点存储空间已满，默认标签未更改；当前草稿保留。请保持原页打开，在同一浏览器另开本站标签页并打开标签库，在目标归档卡片上点“备份”。核对下载文件后，只删除不再需要的已存标签，再回原页重试。无需清除此站点的全部数据。${rawException(problem.detail, false)}`;
    case "delete-pending":
      return "这份归档正在删除，请在操作完成后重新核对标签库。";
    case "open-target-pending":
      return "这份归档正在替换，当前标签仍可继续编辑。请在保存完成后再打开归档。";
    case "open-target-changed":
      return "这份归档已变更或删除，当前标签仍可继续编辑。请核对刷新后的标签库再打开。";
    case "replace-target-changed":
      return "此归档已在其他窗口被修改或删除，未覆盖任何内容；当前编辑稿保留。标签库已刷新，请核对卡片后重试。";
    case "replace-coordination-unavailable":
      return problem.detail
        ? `跨窗口协调失败，未替换已保存的标签；当前编辑稿和归档原内容已保留。${rawDiagnostic(problem.detail, false)}`
        : "跨窗口协调不可用，未替换已保存的标签；当前编辑稿和归档原内容已保留。";
    case "replace-state-unreadable":
      return `无法读取已保存的迁移状态：${problem.detail}。未替换标签，当前编辑稿和归档原内容已保留。`;
    case "replace-verify-failed":
      if (problem.rollback === "preserved") {
        return `替换后的内容无法通过校验，替换前的归档内容已保留；当前编辑稿保留。${rawDiagnostic(problem.detail, false)}`;
      }
      if (problem.rollback === "not-restored") {
        return `替换后的内容无法按预期保存，且未能恢复并核实替换前的归档内容；当前编辑稿保留。请核对已保存的归档后再重试。${rawDiagnostic(problem.detail, false)}`;
      }
      return `替换后的内容无法按预期保存，已恢复替换前的归档内容；当前编辑稿保留。${rawDiagnostic(problem.detail, false)}`;
    case "replace-marker-failed":
      if (problem.rollback === "preserved") {
        return `无法更新迁移记录：${problem.detail}。替换前的归档内容和迁移记录已保留，当前编辑稿保留。请核对卡片后重试。`;
      }
      if (problem.rollback === "not-restored") {
        return `无法更新迁移记录：${problem.detail}。未能恢复并核实替换前的归档内容；当前编辑稿保留。请核对已保存的归档后再重试。`;
      }
      return `无法更新迁移记录：${problem.detail}。已恢复并核实替换前的归档内容，当前编辑稿保留。请核对卡片后重试。`;
    case "replace-quota-exceeded":
      return `无法替换标签：此站点存储空间已满，归档原内容未改动；当前编辑稿保留。请保持原页打开，在同一浏览器另开本站标签页并打开标签库，在目标归档卡片上点“备份”。核对下载文件后，只删除不再需要的已存标签，再回原页重试。无需清除此站点的全部数据。${rawException(problem.detail, false)}`;
    case "replace-failed":
      return `无法替换已保存的标签：${problem.detail}`;
    case "delete-coordination-unavailable":
      return "跨窗口协调不可用；迁移标签未删除，现有数据已保留。";
    case "delete-state-unreadable":
      return `无法读取已保存的迁移状态：${problem.detail}。迁移标签未删除。`;
    case "delete-binding-missing":
      return "此迁移标签没有可靠的来源绑定；未删除，现有数据已保留。";
    case "delete-pending-unidentified":
      return "此历史待处理标签没有完整的副本标识；未删除，现有数据已保留。";
    case "delete-target-changed":
      return "归档已更改，未执行删除。请重新核对后再试。";
    case "delete-target-missing":
      return "归档已不存在，请重新核对标签库。";
    case "delete-failed":
      return `无法删除已保存的标签：${problem.detail}`;
    case "hybrid-storage-unavailable":
      return `无法读取已迁移的 IndexedDB 新标签库，因此未显示已保存标签；原始 localStorage 副本未覆盖。请保持原页打开后重试，并可先使用已有的 JSON 备份。${rawDiagnostic(problem.detail, false)}`;
    case "unknown":
      return `发生未识别的错误：${problem.detail}`;
  }
  return exhaust(problem);
};

const warningText = (warning: LibraryWarning, english: boolean): string => {
  if (english) {
    switch (warning.code) {
      case "coordination-unavailable":
        return "Cross-tab legacy migration coordination is unavailable; old keys were left untouched. Existing labels are shown and migration will be retried when coordination is available.";
      case "coordination-failed":
        return `Legacy label migration could not be coordinated: ${warning.detail}. Existing labels are shown; old keys were left untouched.`;
      case "unsupported-raster-size":
        return `Saved labels with unsupported raster dimensions: ${warning.count}. Their stored originals were preserved.`;
      case "legacy-keys-incomplete":
        return "Legacy label migration is incomplete (only one legacy key remains); the source was left untouched.";
      case "legacy-data-invalid":
        return "Legacy label data is invalid; old keys were preserved.";
      case "migration-state-unreadable":
        return `Saved legacy-migration state is invalid or unreadable: ${warning.detail}.${warning.attempted ? "" : " No legacy migration was attempted."}`;
      case "pending-claim-unidentified":
        return "This historical pending claim has no complete copy identity; the existing row and old source were preserved. Use a later safe retry after manual review.";
      case "pending-copy-unreadable":
        return `A pending migrated copy could not be read (${warning.detail}); no new copy was written and the source was preserved.`;
      case "pending-copy-invalid":
        return "A pending migrated copy exists but could not be parsed; no new copy was written and the source was preserved.";
      case "migration-write-failed":
        return `Legacy label migration could not be written: ${warning.detail}`;
      case "migration-verify-failed":
        return "Legacy label migration could not be verified against its complete expected bytes; the pending target and old source were preserved.";
      case "migration-prepare-failed":
        return `Legacy label migration could not be prepared: ${warning.detail}`;
      case "migration-register-failed":
        return `The migration attempt could not be registered: ${warning.detail}. No copy was written and the source was preserved.`;
      case "possible-copy-unreadable":
        return `A possible migrated copy could not be read (${warning.detail}); no new copy was written and the source was preserved.`;
      case "completion-marker-failed":
        return `The migrated copy was written but its completion marker failed: ${warning.detail}. The copy and old source were preserved.`;
      case "migrated-copy-unreadable":
        return `The migrated copy could not be read (${warning.detail}); no new copy was written and the source was preserved.`;
      case "migrated-copy-invalid":
        return "The migrated copy exists but could not be parsed; no new copy was written and the source was preserved.";
      case "migration-identity-failed":
        return `The migrated copy was verified but its identity could not be recorded: ${warning.detail}`;
      case "hybrid-indexeddb-unavailable":
        return "Original storage is in use, so space is limited. Export a JSON backup first, then enable IndexedDB in the same browser and at the same address and try again.";
      case "hybrid-indexeddb-blocked":
        return `The browser blocked IndexedDB, so the original localStorage library is still in use. Close other NiimDesk tabs or check this site's storage permission and try again.${rawDiagnostic(warning.detail, true)}`;
      case "hybrid-indexeddb-open-failed":
        return `IndexedDB could not be opened, so the original localStorage library is still in use. Check the browser storage settings and try again.${rawDiagnostic(warning.detail, true)}`;
      case "hybrid-migration-coordination-unavailable":
        return "Cross-tab coordination is unavailable, so old labels are still in the original localStorage store and have not been moved to IndexedDB. Try again later.";
      case "hybrid-migration-read-failed":
        return `The original localStorage library could not be read consistently and is still in use; nothing was changed. Close other tabs that are writing and try again.${rawDiagnostic(warning.detail, true)}`;
      case "hybrid-migration-write-failed":
        return `The new IndexedDB library could not be written, so the original localStorage library is still in use and nothing was overwritten. Try the migration again later in the same browser and at the same address.${rawDiagnostic(warning.detail, true)}`;
      case "hybrid-migration-verify-failed":
        return `The new IndexedDB copy could not be verified, so migration was not activated; the original localStorage library is still in use and unchanged. Try again later in the same browser and at the same address.${rawDiagnostic(warning.detail, true)}`;
      case "hybrid-migration-marker-failed":
        return `The migration marker could not be saved, so the new IndexedDB library was not enabled; the original localStorage library is still in use and no data was discarded. Try again later in the same browser and at the same address.${rawDiagnostic(warning.detail, true)}`;
    }
    return exhaust(warning);
  }
  switch (warning.code) {
    case "coordination-unavailable":
      return "跨窗口旧数据迁移协调不可用；旧数据键未改动。现有标签仍会显示，协调可用时会重试迁移。";
    case "coordination-failed":
      return `无法协调旧标签迁移：${warning.detail}。现有标签仍会显示；旧数据键未改动。`;
    case "unsupported-raster-size":
      return `有 ${warning.count} 个已保存标签的栅格尺寸不受支持；其存储的原始内容已保留。`;
    case "legacy-keys-incomplete":
      return "旧标签迁移不完整（只剩一个旧数据键）；源数据未改动。";
    case "legacy-data-invalid":
      return "旧标签数据无效；旧数据键已保留。";
    case "migration-state-unreadable":
      return `保存的旧迁移状态无效或无法读取：${warning.detail}。${warning.attempted ? "" : " 未尝试旧标签迁移。"}`;
    case "pending-claim-unidentified":
      return "此历史待处理记录没有完整的副本标识；现有行和旧源数据已保留。请在人工核对后使用后续安全重试。";
    case "pending-copy-unreadable":
      return `无法读取待处理的迁移副本（${warning.detail}）；未写入新副本，源数据已保留。`;
    case "pending-copy-invalid":
      return "待处理的迁移副本存在但无法解析；未写入新副本，源数据已保留。";
    case "migration-write-failed":
      return `无法写入旧标签迁移：${warning.detail}`;
    case "migration-verify-failed":
      return "旧标签迁移无法按其完整预期字节校验；待处理目标和旧源数据已保留。";
    case "migration-prepare-failed":
      return `无法准备旧标签迁移：${warning.detail}`;
    case "migration-register-failed":
      return `无法登记迁移尝试：${warning.detail}。未写入副本，源数据已保留。`;
    case "possible-copy-unreadable":
      return `无法读取可能的迁移副本（${warning.detail}）；未写入新副本，源数据已保留。`;
    case "completion-marker-failed":
      return `已写入迁移副本，但完成标记保存失败：${warning.detail}。副本和旧源数据已保留。`;
    case "migrated-copy-unreadable":
      return `无法读取迁移副本（${warning.detail}）；未写入新副本，源数据已保留。`;
    case "migrated-copy-invalid":
      return "迁移副本存在但无法解析；未写入新副本，源数据已保留。";
    case "migration-identity-failed":
      return `迁移副本已校验，但无法记录其标识：${warning.detail}`;
    case "hybrid-indexeddb-unavailable":
      return "当前使用原有存储，空间有限。请先导出 JSON 备份，在同一浏览器和地址启用 IndexedDB 后重试。";
    case "hybrid-indexeddb-blocked":
      return `浏览器阻止了 IndexedDB，当前仍使用原始 localStorage 标签库。请关闭其他 NiimDesk 标签页或检查站点存储权限后重试。${rawDiagnostic(warning.detail, false)}`;
    case "hybrid-indexeddb-open-failed":
      return `无法打开 IndexedDB，当前仍使用原始 localStorage 标签库。请检查浏览器存储设置后重试。${rawDiagnostic(warning.detail, false)}`;
    case "hybrid-migration-coordination-unavailable":
      return "跨窗口协调不可用，旧标签暂未迁入 IndexedDB，当前仍使用原始 localStorage 标签库。请稍后重试。";
    case "hybrid-migration-read-failed":
      return `无法稳定读取原始 localStorage 标签库，当前仍使用它，未改动任何数据。请关闭其他正在写入的窗口后重试。${rawDiagnostic(warning.detail, false)}`;
    case "hybrid-migration-write-failed":
      return `新标签库未能写入，当前仍使用原始 localStorage 标签库，未覆盖任何数据。请在同一浏览器和地址稍后重试迁移。${rawDiagnostic(warning.detail, false)}`;
    case "hybrid-migration-verify-failed":
      return `新标签库副本未通过校验，未启用迁移；当前仍使用原始 localStorage 标签库，数据未改动。请稍后在同一浏览器和地址重试。${rawDiagnostic(warning.detail, false)}`;
    case "hybrid-migration-marker-failed":
      return `迁移标记未能保存，新标签库未启用；当前仍使用原始 localStorage 标签库，数据未丢弃。请稍后在同一浏览器和地址重试。${rawDiagnostic(warning.detail, false)}`;
  }
  return exhaust(warning);
};

export const libraryText = {
  zh_cn: {
    lang: "zh-CN",
    title: "标签库",
    close: "关闭标签库",
    exportCurrent: "导出当前标签",
    cancel: "取消",
    overwriteDefault: "覆盖默认标签",
    overwriteHint: "将替换现有的启动模板。当前画布和已保存的标签不会改变。",
    includeBatch: (count?: number) => count === undefined ? "包含批量数据" : `包含批量数据（${count} 行）`,
    includeFonts: count => `包含自定义字体（${count} 个）`,
    linkHint: "链接包含标签内容和所选附件。使用预印纸时也会带上原图。复制不会上传，请谨慎分享。",
    outsidePaperNotSaved: "纸外元素仅保留在当前编辑中，不随模板保存。",
    setDefault: "将当前标签设为默认",
    removeDefault: "移除默认标签",
    defaultBadge: "启动时默认",
    exportJson: "导出 JSON",
    exportPng: "导出 PNG",
    exportAll: "备份整个标签库",
    exportAllDone: (count, skipped) =>
      skipped === 0
        ? `已导出 ${count} 个已保存标签。`
        : `已导出 ${count} 个可读取的已保存标签；已跳过 ${skipped} 个无效或无法读取的记录。`,
    exportAllEmpty: (skipped) =>
      skipped === 0
        ? "没有可导出的已保存标签。"
        : `没有可导出的已保存标签；已跳过 ${skipped} 个无效或无法读取的记录。`,
    copyLink: "复制链接",
    moreActions: "更多操作",
    importPaper: "导入纸张",
    importPaperHint: "将制纸工具生成的 .paper.json 追加到本地标签库。",
    paperImported: "预印纸已加入本地库。点击纸张缩略图即可编辑。",
    preprint: "预印纸",
    importJson: "导入 JSON",
    importHint: "打开单份标签，或将标签列表追加到本地库。",
    listImported: count => count ? `已将 ${count} 份标签追加到本地库。` : "列表为空，未追加标签。",
    empty: "尚未保存标签。编辑完成后，点击顶栏「保存」。",
    sortLabel: "排序",
    sortAria: "已存标签的排列顺序",
    sortDateDesc: "保存时间：从新到旧",
    sortDateAsc: "保存时间：从旧到新",
    sortTitleAsc: "标题：升序（A–Z）",
    sortTitleDesc: "标题：降序（Z–A）",
    sortSaveFailed: "排序偏好无法保存；本页仍按所选顺序显示，刷新后可能恢复原来的顺序。",
    loadAria: (title) => `加载标签“${title}”`,
    delete: "删除",
    editing: "编辑中",
    keepCanvas: "当前画布将保留，并标记为未保存。",
    deletedBeforeRefreshError: "归档已删除，但标签库刷新失败。",
    archiveIssue: {
      changed: "原归档已在其他窗口更改。当前画布已保留，请另存为新归档。",
      missing: "原归档已不存在。当前画布已保留，请另存为新归档。",
      unreadable: "暂时无法核对原归档。请保留当前页面，稍后重新打开标签库或另存副本。",
    },
    deleteAria: (title) => `删除标签“${title}”`,
    noPreview: "无预览",
    untitled: "未命名",
    batchData: "批量数据",
    fontCount: (count) => `${count} 个字体`,
    backup: "备份",
    backupDescription:
      "直接下载此归档的完整 JSON，无需打开归档；包含画布、纸张、CSV 和随附字体，不会改动当前标签。",
    backupAria: (title) => `将“${title}”备份为完整 JSON 文件，不打开归档`,
    backupChanged:
      "此归档已在其他窗口被修改或删除，标签库已刷新；请核对卡片后重试。",
    backupFailed: (detail) => `无法备份此归档：${detail}`,
    savedWithChanges: "已保存，后续修改尚未保存。",
    replaceDoneDraftKept: (subject) =>
      `已用确认时的内容替换归档“${subject}”；写入期间发生了其他编辑或文档切换，当前文档未被标记为已保存。`,
    usedSpace: (kilobytes) => `已用本机存储：${kilobytes} KB`,
    usedSpaceUnavailable: "本机存储用量暂时无法读取；标签库的其他操作仍可使用。",
    notice: (notice) =>
      notice === "default-set"
        ? "已将当前标签设为启动默认。"
        : notice === "default-removed"
          ? "已移除默认标签；启动时将使用内置示例。"
          : "链接已复制到剪贴板。",
    problem: (problem) => problemText(problem, false),
    warning: (warning) => warningText(warning, false),
  },
  en: {
    lang: "en",
    title: "Library",
    close: "Close label library",
    exportCurrent: "Export current label",
    cancel: "Cancel",
    overwriteDefault: "Replace default label",
    overwriteHint: "This replaces the startup template. Your canvas and saved labels stay unchanged.",
    includeBatch: (count?: number) => count === undefined ? "Include batch data" : `Include batch data (${count} ${count === 1 ? "row" : "rows"})`,
    includeFonts: count => `Include ${count} custom ${count === 1 ? "font" : "fonts"}`,
    linkHint: "The link includes your label, any preprinted background and selected attachments. Copying does not upload them. Share with care.",
    outsidePaperNotSaved: "Elements outside the paper stay only in this editing session and are not saved with templates.",
    setDefault: "Set current as default",
    removeDefault: "Remove default",
    defaultBadge: "DEFAULT AT STARTUP",
    exportJson: "Export JSON",
    exportPng: "Export PNG",
    exportAll: "Back up entire library",
    exportAllDone: (count, skipped) =>
      skipped === 0
        ? `Exported ${count} saved label${count === 1 ? "" : "s"}.`
        : `Exported ${count} readable saved label${count === 1 ? "" : "s"}; skipped ${skipped} invalid or unreadable record${skipped === 1 ? "" : "s"}.`,
    exportAllEmpty: (skipped) =>
      skipped === 0
        ? "No saved labels to export."
        : `No saved labels to export; skipped ${skipped} invalid or unreadable record${skipped === 1 ? "" : "s"}.`,
    copyLink: "Copy link",
    moreActions: "More actions",
    importPaper: "Import paper",
    importPaperHint: "Add a finished .paper.json file from Paper maker to the local library.",
    paperImported: "Paper added to the local library. Select its thumbnail to start editing.",
    preprint: "Preprinted",
    importJson: "Import JSON",
    importHint: "Open a single label or append a label list to the local library.",
    listImported: count => count
      ? `Added ${count} ${count === 1 ? "label" : "labels"} to the local library.`
      : "The list is empty. No labels were added.",
    empty: 'No saved labels yet. Click Save in the top bar when you finish editing.',
    sortLabel: "Sort",
    sortAria: "Order of saved labels",
    sortDateDesc: "Save time: newest first",
    sortDateAsc: "Save time: oldest first",
    sortTitleAsc: "Title: ascending (A–Z)",
    sortTitleDesc: "Title: descending (Z–A)",
    sortSaveFailed: "The sort preference could not be saved; this page still uses the selected order, but a refresh may restore the previous one.",
    loadAria: (title) => `Load the label “${title}”`,
    delete: "Delete",
    editing: "Editing",
    keepCanvas: "The current canvas will be kept and marked as unsaved.",
    deletedBeforeRefreshError: "The label was deleted, but the library could not be refreshed.",
    archiveIssue: {
      changed: "The original label changed in another window. Your canvas was kept. Save it as a new label.",
      missing: "The original label is no longer in the library. Your canvas was kept. Save it as a new label.",
      unreadable: "Can’t check the original label right now. Keep this page open and reopen the library later or save a copy.",
    },
    deleteAria: (title) => `Delete the label “${title}”`,
    noPreview: "no preview",
    untitled: "Untitled",
    batchData: "BATCH DATA",
    fontCount: (count) => `${count} FONT${count === 1 ? "" : "S"}`,
    backup: "Backup",
    backupDescription:
      "Download this archive's complete JSON without opening it; the canvas, paper settings, CSV and embedded fonts are included, and the current label is not changed.",
    backupAria: (title) => `Back up “${title}” as a complete JSON file without opening it`,
    backupChanged:
      "This saved archive changed or was removed in another window. The library was refreshed; check the card and try again.",
    backupFailed: (detail) => `The archive could not be backed up: ${detail}`,
    savedWithChanges: "Saved. Later changes are still unsaved.",
    replaceDoneDraftKept: (subject) =>
      `Replaced the saved archive “${subject}” with the content confirmed earlier; because another edit or document switch happened while it was written, the current document was not marked as saved.`,
    usedSpace: (kilobytes) => `Local storage used: ${kilobytes} KB`,
    usedSpaceUnavailable:
      "The local storage usage is temporarily unavailable; the other library actions still work.",
    notice: (notice) =>
      notice === "default-set"
        ? "Default template set for startup."
        : notice === "default-removed"
          ? "Default template removed; startup uses the built-in sample."
          : "Link copied to clipboard.",
    problem: (problem) => problemText(problem, true),
    warning: (warning) => warningText(warning, true),
  },
} as const satisfies Record<InterfaceLocale, LibraryText>;
