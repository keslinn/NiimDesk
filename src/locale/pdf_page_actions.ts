export type PdfPageActionNotice = "group" | "duplicate" | "copy" | "cut" | "paste";

export type PdfPageActionLabels = Record<PdfPageActionNotice, string> & {
  dismiss: string;
  dismissLabel: string;
};

// A PDF page background is a document-level page layer, not ordinary shared
// artwork. These notices explain why an ordinary group/duplicate/clipboard
// action is refused before it can nest the layer, add an output page or cover
// the shared objects. Nothing in the label, selection or undo history changes.
export const pdfPageActionText = {
  zh_cn: {
    group:
      "PDF 页底图不能与普通对象编组。原稿、全部 PDF 页面、共享对象和撤销记录均未改变；请取消选中底图，只选择普通对象编组。",
    duplicate:
      "PDF 页底图不能创建副本。页数、分页底图、共享对象和原稿均未改变；请取消选中底图，只选择普通对象复制。",
    copy:
      "PDF 页底图不能复制。页数、分页底图、共享对象和原稿均未改变；请取消选中底图，只选择普通对象复制。",
    cut:
      "PDF 页底图不能剪切。页数、分页底图、共享对象和原稿均未改变；请取消选中底图，只选择普通对象剪切。",
    paste:
      "PDF 页底图不能粘贴。页数、分页底图、共享对象和原稿均未改变；请取消选中底图，只复制并粘贴普通对象。",
    dismiss: "关闭",
    dismissLabel: "关闭 PDF 页底图保护提示",
  },
  en: {
    group:
      "PDF page backgrounds cannot be grouped with ordinary objects. The label, all PDF pages, shared objects and undo history are unchanged; deselect the background and group only ordinary objects.",
    duplicate:
      "PDF page backgrounds cannot be duplicated. The page count, page backgrounds, shared objects and label are unchanged; deselect the background and duplicate only ordinary objects.",
    copy:
      "PDF page backgrounds cannot be copied. The page count, page backgrounds, shared objects and label are unchanged; deselect the background and copy only ordinary objects.",
    cut:
      "PDF page backgrounds cannot be cut. The page count, page backgrounds, shared objects and label are unchanged; deselect the background and cut only ordinary objects.",
    paste:
      "PDF page backgrounds cannot be pasted. The page count, page backgrounds, shared objects and label are unchanged; deselect the background and copy and paste only ordinary objects.",
    dismiss: "Dismiss",
    dismissLabel: "Dismiss PDF page protection notice",
  },
} satisfies Record<"zh_cn" | "en", PdfPageActionLabels>;
