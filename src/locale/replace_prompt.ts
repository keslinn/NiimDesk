// Employee-facing text of the in-app replacement confirmation. It is shown
// when opening a saved label from the library or a link, and when a library
// action changes the startup default or copies a long link. The dialog is
// shared by other editor actions, so every kind follows the same live
// interface language.

import type { InterfaceLocale } from "$/locale/interface_language";
import { archiveSubjectText, type ArchiveSubject } from "$/locale/library";

export type ReplacePromptKind =
  | "replace"
  | "new"
  | "clear"
  | "set-default"
  | "remove-default"
  | "link"
  | "copy-link"
  | "delete-dates"
  | "delete-saved"
  | "replace-saved";

export type ReplacePromptText = {
  readonly lang: "zh-CN" | "en";
  readonly close: string;
  /** `subject` names the selected saved archive for the library replacement
   *  confirmation; the other kinds ignore it. */
  readonly title: (kind: ReplacePromptKind, subject?: ArchiveSubject) => string;
  readonly body: (kind: ReplacePromptKind, subject?: ArchiveSubject, count?: number) => string;
  readonly cancel: (kind: ReplacePromptKind) => string;
  readonly confirm: (kind: ReplacePromptKind) => string;
  readonly busyOpening: string;
  readonly busyLoadingDefault: string;
};

export const replacePromptText = {
  zh_cn: {
    lang: "zh-CN",
    close: "关闭确认窗口",
    title: (kind: ReplacePromptKind, subject?: ArchiveSubject) => {
      switch (kind) {
        case "clear":
          return "清除画布？";
        case "set-default":
          return "替换默认标签？";
        case "remove-default":
          return "移除默认标签？";
        case "link":
          return "打开此链接中的标签？";
        case "copy-link":
          return "复制超长链接？";
        case "new":
          return "放弃未保存的更改？";
        case "replace":
          return "放弃未保存的更改？";
        case "delete-dates":
          return "删除被引用的日期？";
        case "delete-saved":
          return "删除标签归档？";
        case "replace-saved":
          return subject
            ? `替换“${archiveSubjectText("未命名", subject)}”？`
            : "替换已保存的标签？";
      }
    },
    body: (kind: ReplacePromptKind, _subject?: ArchiveSubject, count = 1) => {
      switch (kind) {
        case "clear":
          return "这会移除当前画布上的所有对象。标题、纸张设置和 CSV 会保留，且可以撤销清除。";
        case "set-default":
          return "此标签将成为启动时加载的本地模板。当前画布、未保存的更改、历史记录和已保存的标签库不会改变。";
        case "remove-default":
          return "启动时将重新使用内置示例。当前画布和已保存的标签库不会改变。";
        case "link":
          return "此链接本身包含标签数据。打开它会替换当前标签并放弃当前未保存的更改。继续编辑可留在此标签。";
        case "copy-link":
          return "此链接超过 2,000 个字符。某些浏览器、聊天应用或地址栏可能会截断它。链接本身包含标签数据，将复制到剪贴板，不会上传。";
        case "new":
          return "新建标签会替换当前文档。请继续编辑以保存它，或放弃未保存的更改并开始空白标签。";
        case "replace":
          return "打开其他标签会替换当前文档。选择「继续编辑」可保留当前稿。关闭标签库后，点击顶栏「保存」。也可以放弃更改并打开所选标签。";
        case "delete-dates":
          return `有 ${count} 个字段引用此日期。删除后，需要为它们重新设置基准日期。`;
        case "delete-saved":
          return "删除后无法从标签库恢复。";
        case "replace-saved":
          return "将用当前编辑内容覆盖此归档。其他归档和编辑历史保持不变。替换后无法撤销。";
      }
    },
    cancel: (kind) =>
      kind === "clear" ||
      kind === "set-default" ||
      kind === "remove-default" ||
      kind === "copy-link" ||
      kind === "delete-dates" ||
      kind === "delete-saved" ||
      kind === "replace-saved"
        ? "取消"
        : "继续编辑",
    busyOpening: "正在打开标签…",
    busyLoadingDefault: "正在加载默认标签…",
    confirm: (kind) => {
      switch (kind) {
        case "clear":
          return "清除画布";
        case "set-default":
          return "设为默认";
        case "remove-default":
          return "移除默认";
        case "link":
          return "打开链接";
        case "copy-link":
          return "复制链接";
        case "new":
          return "放弃并新建";
        case "replace":
          return "放弃并打开";
        case "delete-dates":
          return "删除";
        case "delete-saved":
          return "删除归档";
        case "replace-saved":
          return "替换";
      }
    },
  },
  en: {
    lang: "en",
    close: "Close confirmation",
    title: (kind: ReplacePromptKind, subject?: ArchiveSubject) => {
      switch (kind) {
        case "clear":
          return "Clear the canvas?";
        case "set-default":
          return "Replace default template?";
        case "remove-default":
          return "Remove default template?";
        case "link":
          return "Open label from this link?";
        case "copy-link":
          return "Copy long link?";
        case "new":
          return "Discard unsaved changes?";
        case "replace":
          return "Discard unsaved changes?";
        case "delete-dates":
          return "Delete referenced dates?";
        case "delete-saved":
          return "Delete saved label?";
        case "replace-saved":
          return subject
            ? `Replace “${archiveSubjectText("Untitled", subject)}”?`
            : "Replace this saved label?";
      }
    },
    body: (kind: ReplacePromptKind, _subject?: ArchiveSubject, count = 1) => {
      switch (kind) {
        case "clear":
          return "This removes every object from the current canvas. Title, paper settings, and CSV are kept. You can undo the clear.";
        case "set-default":
          return "This label will become the local template loaded at startup. The current canvas, unsaved changes, history, and saved library labels are not changed.";
        case "remove-default":
          return "Startup will use the built-in sample again. The current canvas and saved library labels are not changed.";
        case "link":
          return "This link contains the label data itself. Opening it replaces the current label and discards the current unsaved changes. Keep editing to stay on this label.";
        case "copy-link":
          return "This link is longer than 2,000 characters. Some browsers, chat apps, or address bars may truncate it. It contains the label data itself and will be copied to the clipboard; nothing is uploaded.";
        case "new":
          return "Creating a new label replaces the current document. Keep editing to save it, or discard the unsaved changes and start a blank label.";
        case "replace":
          return "Opening another label replaces the current document. Choose Keep editing to keep this draft, then close Library and click Save in the top bar. Or discard changes and open the selected label.";
        case "delete-dates":
          return `${count} ${count === 1 ? "field depends" : "fields depend"} on the dates being removed. Choose a new base date for each affected field after deletion.`;
        case "delete-saved":
          return "You can’t recover this label from the library after deletion.";
        case "replace-saved":
          return "The current editor content will overwrite this saved archive. Other archives and the edit history are preserved. The replacement cannot be undone.";
      }
    },
    cancel: (kind) =>
      kind === "clear" ||
      kind === "set-default" ||
      kind === "remove-default" ||
      kind === "copy-link" ||
      kind === "delete-dates" ||
      kind === "delete-saved" ||
      kind === "replace-saved"
        ? "Cancel"
        : "Keep editing",
    busyOpening: "OPENING LABEL…",
    busyLoadingDefault: "LOADING DEFAULT TEMPLATE…",
    confirm: (kind) => {
      switch (kind) {
        case "clear":
          return "Clear canvas";
        case "set-default":
          return "Set default";
        case "remove-default":
          return "Remove default";
        case "link":
          return "Open link";
        case "copy-link":
          return "Copy link";
        case "new":
          return "Discard & create";
        case "replace":
          return "Discard & open";
        case "delete-dates":
          return "Delete";
        case "delete-saved":
          return "Delete label";
        case "replace-saved":
          return "Replace";
      }
    },
  },
} as const satisfies Record<InterfaceLocale, ReplacePromptText>;
