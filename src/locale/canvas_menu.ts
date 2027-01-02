// Each localized action also names its menu item for assistive technology.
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
  },
} satisfies Record<"zh_cn" | "en", CanvasMenuLabels>;
