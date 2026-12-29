// Employee-facing text of the canvas context menu. The rendered shortcut keys
// mirror the actions App handles with Ctrl/Cmd pressed; the object clipboard
// entry keeps using the existing clipboard pack so both places share one name.
// The menu itself is presentation only: none of these strings are stored in a
// label or change any object.

const shortcutKeys = {
  copy: "Ctrl+C",
  cut: "Ctrl+X",
  paste: "Ctrl+V",
  duplicate: "Ctrl+D",
  group: "Ctrl+G",
  ungroup: "Ctrl+Shift+G",
  delete: "Del",
} as const;

export type CanvasMenuLabels = {
  menuLabel: string;
  copy: string;
  cut: string;
  paste: string;
  duplicate: string;
  group: string;
  ungroup: string;
  front: string;
  back: string;
  lock: string;
  delete: string;
  shortcutKeys: typeof shortcutKeys;
  copyAria: string;
  cutAria: string;
  pasteAria: string;
  duplicateAria: string;
  groupAria: string;
  ungroupAria: string;
  frontAria: string;
  backAria: string;
  lockAria: string;
  deleteAria: string;
};

export const canvasMenuText = {
  zh_cn: {
    menuLabel: "画布菜单",
    copy: "复制",
    cut: "剪切",
    paste: "粘贴",
    duplicate: "创建副本",
    group: "编组",
    ungroup: "解组",
    front: "移到最前",
    back: "移到最后",
    lock: "锁定所选对象",
    delete: "删除",
    shortcutKeys,
    copyAria: `复制，快捷键 ${shortcutKeys.copy}`,
    cutAria: `剪切，快捷键 ${shortcutKeys.cut}`,
    pasteAria: `粘贴，快捷键 ${shortcutKeys.paste}`,
    duplicateAria: `创建副本，快捷键 ${shortcutKeys.duplicate}`,
    groupAria: `编组，快捷键 ${shortcutKeys.group}`,
    ungroupAria: `解组，快捷键 ${shortcutKeys.ungroup}`,
    frontAria: "移到最前",
    backAria: "移到最后",
    lockAria: "锁定所选对象",
    deleteAria: `删除，快捷键 ${shortcutKeys.delete}`,
  },
  en: {
    menuLabel: "Canvas menu",
    copy: "Copy",
    cut: "Cut",
    paste: "Paste",
    duplicate: "Duplicate",
    group: "Group",
    ungroup: "Ungroup",
    front: "Bring to front",
    back: "Send to back",
    lock: "Lock selection",
    delete: "Delete",
    shortcutKeys,
    copyAria: `Copy, shortcut ${shortcutKeys.copy}`,
    cutAria: `Cut, shortcut ${shortcutKeys.cut}`,
    pasteAria: `Paste, shortcut ${shortcutKeys.paste}`,
    duplicateAria: `Duplicate, shortcut ${shortcutKeys.duplicate}`,
    groupAria: `Group, shortcut ${shortcutKeys.group}`,
    ungroupAria: `Ungroup, shortcut ${shortcutKeys.ungroup}`,
    frontAria: "Bring to front",
    backAria: "Send to back",
    lockAria: "Lock selection",
    deleteAria: `Delete, shortcut ${shortcutKeys.delete}`,
  },
} satisfies Record<"zh_cn" | "en", CanvasMenuLabels>;
