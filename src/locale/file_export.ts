// Employee-facing results for exports that leave the browser. The native
// route writes to the app cache and then opens the system share sheet, so the
// wording must never say the file was downloaded, saved or delivered.

import { localizedLabels, type InterfaceLocale } from "$/locale/interface_language";
import type { NativeExportOutcome } from "$/utils/file_export";

/** What was exported, used to keep the sentence specific without repeating
 *  one message per button. Titles and counts are employee data and stay as-is. */
export type ExportSubject =
  | { kind: "label-json"; title?: string }
  | { kind: "label-png"; title?: string }
  | { kind: "library-backup"; title?: string }
  | { kind: "all-labels"; count: number; skipped: number }
  | { kind: "preset"; title?: string }
  | { kind: "presets"; count: number; skipped: number };

export type FileExportText = {
  readonly shared: (subject: string) => string;
  readonly cancelled: (subject: string) => string;
  readonly unavailable: (subject: string) => string;
  readonly writeFailed: (subject: string, detail: string) => string;
  readonly shareFailed: (subject: string, detail: string) => string;
};

const subjectText = (subject: ExportSubject, english: boolean): string => {
  switch (subject.kind) {
    case "label-json":
      return english
        ? `label JSON${subject.title ? ` “${subject.title}”` : ""}`
        : `标签 JSON${subject.title ? `“${subject.title}”` : ""}`;
    case "label-png":
      return english
        ? `label PNG${subject.title ? ` “${subject.title}”` : ""}`
        : `标签 PNG${subject.title ? `“${subject.title}”` : ""}`;
    case "library-backup":
      return english
        ? subject.title
          ? `backup JSON for “${subject.title}”`
          : "archive backup JSON"
        : subject.title
          ? `归档“${subject.title}”的备份 JSON`
          : "归档备份 JSON";
    case "all-labels":
      if (subject.skipped > 0) {
        return english
          ? `${subject.count} readable saved label${subject.count === 1 ? "" : "s"} (skipped ${subject.skipped} invalid or unreadable record${subject.skipped === 1 ? "" : "s"})`
          : `${subject.count} 个可读取的已保存标签（已跳过 ${subject.skipped} 个无效或无法读取的记录）`;
      }
      return english
        ? `${subject.count} saved label${subject.count === 1 ? "" : "s"}`
        : `${subject.count} 个已保存标签`;
    case "preset":
      return english
        ? subject.title
          ? `preset “${subject.title}”`
          : "untitled preset"
        : subject.title
          ? `预设“${subject.title}”`
          : "未命名预设";
    case "presets":
      return english
        ? `${subject.count} preset${subject.count === 1 ? "" : "s"}${subject.skipped > 0 ? ` (${subject.skipped} skipped)` : ""}`
        : `${subject.count} 个预设${subject.skipped > 0 ? `（跳过 ${subject.skipped} 个）` : ""}`;
  }
};

export const fileExportText = {
  zh_cn: {
    shared: (subject) =>
      `${subject}已交给系统分享；请在目标应用中核对文件是否已保存或发送，本页不会确认交付结果。`,
    cancelled: (subject) =>
      `已取消分享${subject}；文件未保存或发送，当前内容未改动。`,
    unavailable: (subject) =>
      `此设备未提供文件写入或系统分享功能，${subject}未导出；当前内容未改动。`,
    writeFailed: (subject, detail) =>
      `无法在设备缓存中准备${subject}的导出文件：${detail}；文件未分享，当前内容未改动。`,
    shareFailed: (subject, detail) =>
      `无法打开${subject}的系统分享：${detail}；文件未交付，当前内容未改动。`,
  },
  en: {
    shared: (subject) =>
      `The system share sheet opened for the ${subject}; check in the chosen app whether the file was saved or sent. This page cannot confirm delivery.`,
    cancelled: (subject) =>
      `Sharing was cancelled for the ${subject}; the file was not saved or sent and the current content was not changed.`,
    unavailable: (subject) =>
      `This device does not provide file writing or system sharing, so nothing was exported for the ${subject}; the current content was not changed.`,
    writeFailed: (subject, detail) =>
      `Could not prepare the export file for the ${subject} in device cache: ${detail}; the file was not shared and the current content was not changed.`,
    shareFailed: (subject, detail) =>
      `Could not open system sharing for the ${subject}: ${detail}; the file was not delivered and the current content was not changed.`,
  },
} as const satisfies Record<InterfaceLocale, FileExportText>;

/** Desktop browser save-picker failure and fallback-download notice. Kept
 *  separate from the native share-sheet text so neither route claims the
 *  other's delivery state. */
export type WebFileExportText = {
  readonly saveFailed: (subject: string, detail: string) => string;
  readonly downloadStarted: string;
};

export const webFileExportText = {
  zh_cn: {
    saveFailed: (subject, detail) =>
      `无法将${subject}写入所选位置：${detail}；文件未保存，当前内容未改动。`,
    downloadStarted: "已发起下载，通常保存在“下载”文件夹。",
  },
  en: {
    saveFailed: (subject, detail) =>
      `Could not write the ${subject} to the chosen location: ${detail}; the file was not saved and the current content was not changed.`,
    downloadStarted:
      "Download started. It is usually saved in the “Downloads” folder.",
  },
} as const satisfies Record<InterfaceLocale, WebFileExportText>;

export const webSaveFailedMessage = (
  locale: InterfaceLocale,
  subject: ExportSubject,
  detail: string,
): string =>
  localizedLabels(webFileExportText, locale).saveFailed(
    subjectText(subject, locale === "en"),
    detail,
  );

export const downloadFallbackMessage = (locale: InterfaceLocale): string =>
  localizedLabels(webFileExportText, locale).downloadStarted;

export const fileExportMessage = (
  locale: InterfaceLocale,
  outcome: NativeExportOutcome,
  subject: ExportSubject,
): string => {
  const labels = localizedLabels(fileExportText, locale);
  const subjectValue = subjectText(subject, locale === "en");
  switch (outcome.status) {
    case "shared":
      return labels.shared(subjectValue);
    case "cancelled":
      return labels.cancelled(subjectValue);
    case "unavailable":
      return labels.unavailable(subjectValue);
    case "write-failed":
      return labels.writeFailed(subjectValue, outcome.detail);
    case "share-failed":
      return labels.shareFailed(subjectValue, outcome.detail);
  }
};
