export type PdfOutputLabels = {
  barLabel: string;
  pageButton: (position: number, sourcePage: number, fileName: string) => string;
  position: (current: number, total: number) => string;
  editingOffPaper: (sourcePage: number) => string;
  output: string;
  sourcePage: (sourcePage: number) => string;
  sourceFile: (fileName: string) => string;
  pageShort: (sourcePage: number) => string;
  countBadge: (count: number) => string;
  previous: string;
  next: string;
  hiddenBase: (sourcePage: number) => string;
  invalidState: string;
  invalidNested: string;
  invalidMetadata: string;
  invalidConflict: string;
  recover: string;
  recoverHint: string;
  added: (count: number) => string;
};

export const pdfOutputText: Record<"zh_cn" | "en", PdfOutputLabels> = {
  zh_cn: {
    barLabel: "PDF 分页",
    editingOffPaper: sourcePage => `正在编辑纸外第 ${sourcePage} 页`,
    output: "输出",
    pageButton: (position, sourcePage, fileName) =>
      `第 ${position} 页，源 PDF 第 ${sourcePage} 页${fileName ? `（${fileName}）` : ""}`,
    position: (current, total) => `第 ${current} / ${total} 页`,
    sourcePage: (sourcePage) => `源 PDF 第 ${sourcePage} 页`,
    sourceFile: (fileName) => `源文件 ${fileName}`,
    pageShort: (sourcePage) => `源 ${sourcePage}`,
    countBadge: (count) => `PDF ${count} 页决定标签数`,
    previous: "上一页",
    next: "下一页",
    hiddenBase: (sourcePage) => `源 PDF 第 ${sourcePage} 页的底图已隐藏，请核对打印预览。`,
    invalidState: "PDF 页底图状态无效，分页输出已暂停。可先恢复为普通图层继续编辑，撤销可还原。",
    invalidNested: "PDF 页底图被编组或放入裁剪，无法安全分页。请取消编组，或恢复为普通图层。",
    invalidMetadata: "PDF 页底图的源页码或排序信息无效。请恢复为普通图层或删除该图层。",
    invalidConflict: "PDF 页底图的源页码或排序信息互相冲突。请恢复为普通图层或删除冲突图层。",
    recover: "恢复为普通图层",
    recoverHint: "移除 PDF 页标记，保留所有图片和对象，之后按普通标签输出",
    added: (count) => `已添加 ${count} 个 PDF 标签页`,
  },
  en: {
    barLabel: "PDF pages",
    editingOffPaper: sourcePage => `Editing page ${sourcePage} outside the label`,
    output: "Output ",
    pageButton: (position, sourcePage, fileName) =>
      `Page ${position}, source PDF page ${sourcePage}${fileName ? ` (${fileName})` : ""}`,
    position: (current, total) => `Page ${current} of ${total}`,
    sourcePage: (sourcePage) => `Source PDF page ${sourcePage}`,
    sourceFile: (fileName) => `Source file ${fileName}`,
    pageShort: (sourcePage) => `src ${sourcePage}`,
    countBadge: (count) => `PDF pages set the label count (${count})`,
    previous: "Previous page",
    next: "Next page",
    hiddenBase: (sourcePage) => `The background for source PDF page ${sourcePage} is hidden. Check the print preview.`,
    invalidState: "PDF page layers are in an invalid state, so paged output is paused. Recover them as ordinary layers to keep editing, or undo to restore them.",
    invalidNested: "A PDF page background is grouped or clipped, so it cannot be output safely. Ungroup it or recover it as an ordinary layer.",
    invalidMetadata: "A PDF page layer has invalid source page or ordering metadata. Recover it as an ordinary layer or delete that layer.",
    invalidConflict: "PDF page layers have conflicting source page or ordering metadata. Recover them as ordinary layers or delete the conflicting layers.",
    recover: "Recover as ordinary layers",
    recoverHint: "Remove PDF page markers while keeping every image and object as an ordinary label",
    added: (count) => `Added ${count} PDF label ${count === 1 ? "page" : "pages"}`,
  },
};
