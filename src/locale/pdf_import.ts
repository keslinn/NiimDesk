import {
  MAX_PDF_DECOMPRESSED_BYTES,
  MAX_PDF_FILE_BYTES,
  MAX_PDF_PAGE_COUNT,
  MAX_PDF_SELECTED_PAGES,
  MAX_PDF_SELECTED_PIXELS,
  MAX_TEMPLATE_FILE_BYTES,
} from "$/utils/import_safety";
import type { PdfImportErrorCode } from "$/utils/pdf_import";

const maximumMegabytes = Math.floor(MAX_PDF_FILE_BYTES / (1024 * 1024));
const decompressedMegabytes = Math.floor(MAX_PDF_DECOMPRESSED_BYTES / (1024 * 1024));
const selectedPixels = MAX_PDF_SELECTED_PIXELS.toLocaleString("en-US");
const templateMegabytes = Math.floor(MAX_TEMPLATE_FILE_BYTES / (1024 * 1024));

const pagePrefix = (page: number | undefined, zh: boolean): string => {
  if (page === undefined) return "";
  return zh ? `第 ${page} 页` : `page ${page}`;
};

export type PdfRangeErrorLabels = {
  format: string;
  order: string;
  range: (page: number, total: number) => string;
  limit: (maximum: number) => string;
};

export type PdfImportLabels = Record<PdfImportErrorCode, (fileName: string, page?: number) => string> & {
  lang: "zh-CN" | "en";
  tool: string;
  pagesTool: string;
  dismiss: string;
  dismissLabel: string;
  title: string;
  close: string;
  cancel: string;
  chooseFile: string;
  changeFile: string;
  noFileTitle: string;
  limitsHint: string;
  loading: string;
  pageCount: (count: number) => string;
  currentPage: (current: number, total: number) => string;
  previousPage: string;
  nextPage: string;
  previewTitle: string;
  previewLabel: (page: number) => string;
  previewing: (page: number) => string;
  thumbnails: string;
  thumbnailLabel: (page: number) => string;
  thumbnailPage: (page: number) => string;
  selectPageLabel: (page: number) => string;
  selectionTitle: string;
  selectionHint: string;
  rangeLabel: string;
  rangePlaceholder: string;
  rangeHint: string;
  selectCurrent: string;
  selectAll: string;
  clearSelection: string;
  selectionEmpty: string;
  selectionSummary: (range: string, count: number) => string;
  rangeErrors: PdfRangeErrorLabels;
  outputModeTitle: string;
  outputModeLayers: string;
  outputModeLayersHint: string;
  outputModePages: string;
  outputModePagesHint: string;
  stageNote: string;
  pagesStageNote: string;
  insert: (count: number) => string;
  insertPages: (count: number) => string;
  inserting: string;
};

export const pdfImportText: Record<"zh_cn" | "en", PdfImportLabels> = {
  zh_cn: {
    lang: "zh-CN",
    tool: "导入 PDF 首页",
    pagesTool: "选择 PDF 页面",
    unsupported: (name) => `无法导入“${name}”：请选择 PDF 文件。当前标签未更改。`,
    "too-large": (name) => `“${name}”超过 ${maximumMegabytes} MB，未能导入。当前标签未更改。`,
    expanded: (name) =>
      `“${name}”内嵌压缩内容解压后合计超过 ${decompressedMegabytes} MB，未能导入。当前标签未更改。`,
    password: (name) => `“${name}”受密码保护，无法读取，未能导入。当前标签未更改。`,
    decode: (name, page) => page === undefined
      ? `“${name}”已损坏或不是有效的 PDF 文件，未能导入。当前标签未更改。`
      : `“${name}”${pagePrefix(page, true)}已损坏或无法解码，未能导入。当前标签未更改。`,
    dimensions: (name, page) => page === undefined
      ? `“${name}”首页按标签像素宽度栅格化后超出图像上限，未能导入。当前标签未更改。`
      : `“${name}”${pagePrefix(page, true)}按标签像素宽度栅格化后超出图像上限，未能导入。当前标签未更改。`,
    render: (name, page) => page === undefined
      ? `“${name}”首页无法渲染，未能导入。当前标签未更改。`
      : `“${name}”${pagePrefix(page, true)}无法渲染，未能导入。当前标签未更改。`,
    selection: (name, page) => page === undefined
      ? `“${name}”的页码范围无效，未能导入。当前标签未更改。`
      : `“${name}”的${pagePrefix(page, true)}页码无效，未能导入。当前标签未更改。`,
    "selection-limit": (name) =>
      `“${name}”一次最多选择 ${MAX_PDF_SELECTED_PAGES} 页，未能导入。当前标签未更改。`,
    "batch-limit": (name) =>
      `“${name}”所选页面合计超过 ${selectedPixels} 像素上限，未能导入。当前标签未更改。`,
    "page-limit": (name) =>
      `“${name}”页数超过 ${MAX_PDF_PAGE_COUNT} 页上限，未能导入。当前标签未更改。`,
    "label-limit": (name) =>
      `“${name}”所选页面加入当前标签后无法保存为标签 JSON（上限 ${templateMegabytes} MB），未能插入。当前标签、选择和撤销历史均未更改，请缩小页码范围后重试。`,
    "page-output": (name, page) => page === undefined
      ? `“${name}”无法加入分页输出：当前稿的 PDF 页底图状态无效或包含正在处理的页面。请先在画布上方恢复为普通图层或关闭其他编辑，当前标签未更改。`
      : `“${name}”${pagePrefix(page, true)}无法加入分页输出：当前稿的 PDF 页底图状态无效。请先在画布上方恢复为普通图层，当前标签未更改。`,
    dismiss: "关闭",
    dismissLabel: "关闭 PDF 提示",
    title: "选择 PDF 页面",
    close: "关闭",
    cancel: "取消",
    chooseFile: "选择本地 PDF…",
    changeFile: "更换文件…",
    noFileTitle: "尚未选择 PDF",
    limitsHint:
      `PDF 文件上限 ${maximumMegabytes} MB，最多 ${MAX_PDF_PAGE_COUNT} 页。` +
      `内嵌的 Flate 压缩流解压后合计不超过 ${decompressedMegabytes} MB，其他压缩格式、组合压缩及间接引用不在检查范围内。` +
      `每次最多选择 ${MAX_PDF_SELECTED_PAGES} 页，合计不超过 ${selectedPixels} 像素。`,
    loading: "正在读取 PDF…",
    pageCount: (count) => `共 ${count} 页`,
    currentPage: (current, total) => `第 ${current} / ${total} 页`,
    previousPage: "上一页",
    nextPage: "下一页",
    previewTitle: "页面预览",
    previewLabel: (page) => `第 ${page} 页预览`,
    previewing: (page) => `正在预览第 ${page} 页…`,
    thumbnails: "页面缩略图",
    thumbnailLabel: (page) => `预览第 ${page} 页`,
    thumbnailPage: (page) => `第 ${page} 页`,
    selectPageLabel: (page) => `选择第 ${page} 页`,
    selectionTitle: "选择页面",
    selectionHint: "勾选缩略图，或在页码范围中填写如 1-3,5。所选页面按源页码顺序输出。",
    outputModeTitle: "输出方式",
    outputModeLayers: "按图层插入",
    outputModeLayersHint: "作为图片图层排在同一张标签上，不改动其他对象，也不分页打印。",
    outputModePages: "分页输出（每页一个标签）",
    outputModePagesHint: "每个所选页作为独立标签页，保留真实栅格和源页码元数据，共享文字、对象和序列号叠加到每一页，可逐页预览和按页序送印。单选页也可使用。",
    rangeLabel: "页码范围",
    rangePlaceholder: "例如 1-3,5",
    rangeHint: "支持单页、多个页码及起止范围，用逗号或中文逗号分隔。",
    selectCurrent: "仅选当前页",
    selectAll: "全选",
    clearSelection: "清除选择",
    selectionEmpty: "请至少选择一页。",
    selectionSummary: (range, count) => `将插入第 ${range} 页（按源顺序，共 ${count} 页）`,
    rangeErrors: {
      format: "页码范围格式无效，请填写如 1-3,5 的页码。",
      order: "范围起始页不能大于结束页。",
      range: (page, total) => `第 ${page} 页不在本 PDF 的 1–${total} 页范围内。`,
      limit: (maximum) => `一次最多选择 ${maximum} 页，请缩小范围。`,
    },
    stageNote:
      "所选页面会按源顺序作为独立图片图层排在同一张标签上，等比缩放并留出边距，彼此不会重叠。" +
      "不会自动按页序打印、叠加或编号。",
    pagesStageNote:
      "分页输出会把每个所选页的栅格嵌入本稿并作为独立标签页，按源页码顺序追加到现有分页之后。" +
      "保存后，重新打开标签无需原 PDF 文件。" +
      "插入前会按整稿上限检查现有内容和全部所选页，超限时先提示并保留原稿，不会只保存首页。再次分页导入会追加为新页。",
    insert: (count) => (count > 0 ? `插入所选 ${count} 页` : "插入所选页面"),
    insertPages: (count) => (count > 0 ? `分页输出 ${count} 页` : "分页输出所选页面"),
    inserting: "正在渲染所选页面…",
  },
  en: {
    lang: "en",
    tool: "Import PDF first page",
    pagesTool: "Choose PDF pages",
    unsupported: (name) => `"${name}" is not a PDF file and was not imported. The label was not changed.`,
    "too-large": (name) =>
      `"${name}" is larger than ${maximumMegabytes} MB and was not imported. The label was not changed.`,
    expanded: (name) =>
      `"${name}" expands past the ${decompressedMegabytes} MB decompressed limit and was not imported. The label was not changed.`,
    password: (name) =>
      `"${name}" is password-protected and could not be read. The label was not changed.`,
    decode: (name, page) => page === undefined
      ? `"${name}" is damaged or not a valid PDF file and was not imported. The label was not changed.`
      : `"${name}" ${pagePrefix(page, false)} is damaged or could not be decoded and was not imported. The label was not changed.`,
    dimensions: (name, page) => page === undefined
      ? `"${name}" has a first page that exceeds the image limit at this label's pixel width and was not imported. The label was not changed.`
      : `"${name}" ${pagePrefix(page, false)} exceeds the image limit at this label's pixel width and was not imported. The label was not changed.`,
    render: (name, page) => page === undefined
      ? `"${name}" could not be rendered and was not imported. The label was not changed.`
      : `"${name}" ${pagePrefix(page, false)} could not be rendered and was not imported. The label was not changed.`,
    selection: (name, page) => page === undefined
      ? `"${name}" has an invalid page selection and was not imported. The label was not changed.`
      : `"${name}" has an invalid page selection (page ${page}) and was not imported. The label was not changed.`,
    "selection-limit": (name) =>
      `"${name}" allows at most ${MAX_PDF_SELECTED_PAGES} pages at a time and was not imported. The label was not changed.`,
    "batch-limit": (name) =>
      `"${name}" selected pages exceed the ${selectedPixels} pixel limit and were not imported. The label was not changed.`,
    "page-limit": (name) =>
      `"${name}" has more than ${MAX_PDF_PAGE_COUNT} pages and was not imported. The label was not changed.`,
    "label-limit": (name) =>
      `The selected pages of "${name}" cannot be saved into the label JSON (limit ${templateMegabytes} MB) and were not inserted. The label, selection and undo history were not changed. Narrow the page range and try again.`,
    "page-output": (name, page) => page === undefined
      ? `"${name}" could not be added as paged output because this label's PDF page layers are in an invalid state or busy. Recover them as ordinary layers above the canvas first. The label was not changed.`
      : `"${name}" ${pagePrefix(page, false)} could not be added as paged output because this label's PDF page layers are in an invalid state. Recover them as ordinary layers above the canvas first. The label was not changed.`,
    dismiss: "Dismiss",
    dismissLabel: "Dismiss PDF notice",
    title: "Choose PDF pages",
    close: "Close",
    cancel: "Cancel",
    chooseFile: "Choose local PDF…",
    changeFile: "Change file…",
    noFileTitle: "No PDF selected",
    limitsHint:
      `Up to ${maximumMegabytes} MB per file and ${MAX_PDF_PAGE_COUNT} pages. ` +
      `Embedded Flate streams may expand to ${decompressedMegabytes} MB in total. ` +
      `Other compression formats, combined filters, and indirect references are not checked. ` +
      `At most ${MAX_PDF_SELECTED_PAGES} pages and ${selectedPixels} pixels per insertion.`,
    loading: "Reading PDF…",
    pageCount: (count) => (count === 1 ? "1 page" : `${count} pages`),
    currentPage: (current, total) => `Page ${current} of ${total}`,
    previousPage: "Previous page",
    nextPage: "Next page",
    previewTitle: "Page preview",
    previewLabel: (page) => `Page ${page} preview`,
    previewing: (page) => `Previewing page ${page}…`,
    thumbnails: "Page thumbnails",
    thumbnailLabel: (page) => `Preview page ${page}`,
    thumbnailPage: (page) => `Page ${page}`,
    selectPageLabel: (page) => `Select page ${page}`,
    selectionTitle: "Pages to output",
    selectionHint: "Tick thumbnails or enter a range such as 1-3,5. Selected pages are kept in source page order.",
    outputModeTitle: "Output method",
    outputModeLayers: "Insert as layers",
    outputModeLayersHint: "Place the pages as image layers on the same label without changing other objects and without page-by-page printing.",
    outputModePages: "Paged output (one label per page)",
    outputModePagesHint: "Each selected page becomes its own label page with its real raster and source page metadata. Shared text, objects and serial numbers are overlaid on every page for page-by-page preview and ordered printing. A single selected page also works.",
    rangeLabel: "Page range",
    rangePlaceholder: "e.g. 1-3,5",
    rangeHint: "Use single pages, several page numbers, or start–end ranges separated by commas.",
    selectCurrent: "Select current page",
    selectAll: "Select all",
    clearSelection: "Clear selection",
    selectionEmpty: "Select at least one page.",
    selectionSummary: (range, count) =>
      `Will insert page ${range} (${count === 1 ? "1 page" : `${count} pages`}, source order)`,
    rangeErrors: {
      format: "Invalid page range. Enter pages such as 1-3,5.",
      order: "The range start must not be greater than its end.",
      range: (page, total) => `Page ${page} is outside this PDF's 1–${total} range.`,
      limit: (maximum) => `Select at most ${maximum} pages at a time and narrow the range.`,
    },
    stageNote:
      "The selected pages are placed on the same label as separate image layers in source order, " +
      "scaled proportionally with margins and non-overlapping. " +
      "They are not printed in page order, overlaid, or numbered.",
    pagesStageNote:
      "Paged output embeds every selected page raster in this label as its own label page and appends them in source page order after existing pages. " +
      "After saving, you can reopen the label without the original PDF. " +
      "Before inserting, the whole label plus every selected page is checked against the file limit. If it is over the limit, the original label is kept and no page is dropped. A later paged import appends more pages.",
    insert: (count) => (count > 0 ? `Insert ${count} ${count === 1 ? "page" : "pages"}` : "Insert selected pages"),
    insertPages: (count) => (count > 0 ? `Output ${count} ${count === 1 ? "page" : "pages"}` : "Output selected pages"),
    inserting: "Rendering selected pages…",
  },
};
