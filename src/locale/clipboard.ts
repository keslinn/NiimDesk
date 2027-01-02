export const clipboardText = {
  zh_cn: {
    menuPasteHint:
      "无法在此处读取本次剪贴板。请在画布上使用系统粘贴功能。",
    menuPasteInternal: "粘贴复制的对象",
    dismiss: "关闭",
    dismissLabel: "关闭粘贴提示",
  },
  en: {
    menuPasteHint:
      "This menu cannot read the current clipboard. Use your system's Paste command on the canvas.",
    menuPasteInternal: "Paste copied object",
    dismiss: "Dismiss",
    dismissLabel: "Dismiss paste notice",
  },
} satisfies Record<"zh_cn" | "en", {
  menuPasteHint: string;
  menuPasteInternal: string;
  dismiss: string;
  dismissLabel: string;
}>;
