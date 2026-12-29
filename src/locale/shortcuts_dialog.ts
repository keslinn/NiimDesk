// Employee-facing text of the keyboard shortcut help. The three sections and
// their rows describe the keys the editor actually handles in
// App.svelte and the canvas zoom/pan gestures implemented by CustomCanvas.
// Keys are technical values and stay the same in both languages; only the
// readable operation names, grouping, pointer gestures and accessible names
// are translated.

export type ShortcutDialogEntry = {
  readonly label: string;
  readonly keys: string;
};

export type ShortcutDialogSection = {
  readonly title: string;
  readonly entries: readonly ShortcutDialogEntry[];
};

export type ShortcutsDialogLabels = {
  readonly lang: "zh-CN" | "en";
  readonly title: string;
  readonly close: string;
  readonly editorNote: string;
  readonly sections: readonly ShortcutDialogSection[];
};

export const shortcutsDialogText = {
  zh_cn: {
    lang: "zh-CN",
    title: "键盘快捷键",
    close: "关闭键盘快捷键",
    editorNote: "编辑区也可用 Ctrl+Y 重做。Mac 上可用 ⌘ 代替 Ctrl，滚轮缩放仍用 Ctrl。输入框保留自身快捷键。",
    sections: [
      {
        title: "编辑",
        entries: [
          { label: "复制 / 剪切 / 粘贴", keys: "Ctrl+C / X / V" },
          { label: "创建副本", keys: "Ctrl+D" },
          { label: "删除", keys: "Del" },
          { label: "全选", keys: "Ctrl+A" },
          { label: "撤销 / 重做", keys: "Ctrl+Z / Ctrl+Shift+Z" },
          { label: "保存", keys: "Ctrl+S / ⌘S" },
        ],
      },
      {
        title: "对象",
        entries: [
          { label: "编组 / 解组", keys: "Ctrl+G / Ctrl+Shift+G" },
          { label: "移动 1 像素", keys: "方向键" },
          { label: "移动 10 像素", keys: "Shift+方向键" },
          { label: "取消选择", keys: "Esc" },
        ],
      },
      {
        title: "视图",
        entries: [
          // Ctrl+wheel also covers a trackpad pinch, which browsers deliver
          // as a wheel event with Ctrl held. Touch screens use two fingers.
          { label: "缩放", keys: "Ctrl+滚轮 / 双指缩放" },
          { label: "平移", keys: "空格+拖拽 / 中键拖拽" },
          { label: "适应窗口", keys: "Ctrl+0" },
          { label: "实际大小", keys: "Ctrl+1" },
          { label: "快捷键帮助", keys: "?" },
        ],
      },
    ],
  },
  en: {
    lang: "en",
    title: "Keyboard shortcuts",
    close: "Close keyboard shortcuts",
    editorNote: "In the editor, Ctrl+Y also redoes an edit. On Mac, use ⌘ instead of Ctrl except for wheel zoom. Input fields keep their own shortcuts.",
    sections: [
      {
        title: "Edit",
        entries: [
          { label: "Copy / cut / paste", keys: "Ctrl+C / X / V" },
          { label: "Duplicate", keys: "Ctrl+D" },
          { label: "Delete", keys: "Del" },
          { label: "Select all", keys: "Ctrl+A" },
          { label: "Undo / redo", keys: "Ctrl+Z / Ctrl+Shift+Z" },
          { label: "Save", keys: "Ctrl+S / ⌘S" },
        ],
      },
      {
        title: "Objects",
        entries: [
          { label: "Group / ungroup", keys: "Ctrl+G / Ctrl+Shift+G" },
          { label: "Move 1 px", keys: "Arrow keys" },
          { label: "Move 10 px", keys: "Shift+Arrow" },
          { label: "Clear selection", keys: "Esc" },
        ],
      },
      {
        title: "View",
        entries: [
          // See the Chinese comment: the same gesture maps to touch pinch.
          { label: "Zoom", keys: "Ctrl+wheel / Pinch" },
          { label: "Pan", keys: "Space+drag / middle-drag" },
          { label: "Zoom to fit", keys: "Ctrl+0" },
          { label: "Actual size", keys: "Ctrl+1" },
          { label: "Shortcut help", keys: "?" },
        ],
      },
    ],
  },
} as const satisfies Record<"zh_cn" | "en", ShortcutsDialogLabels>;
