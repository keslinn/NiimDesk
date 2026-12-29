// App-owned print failures, re-rendered from the stored reason and values so
// switching the interface language never hides the source row, code system or
// numbers. External/vendor text arrives in `detail` and is shown unchanged.

import { localizedLabels } from "$/locale/interface_language";
import {
  printFailureReasonSourcePage,
  type PdfFailureLocation,
  type PdfOutputProblem,
  type PrintCancellation,
  type PrintFailure,
  type PrintFailureReason,
  type PrintRecovery,
  type RasterProblem,
} from "$/utils/print_failure";
import { calendarText } from "./calendar";
import { barcodeText, barcodeMessage } from "./barcode";
import { iconPickerText } from "./icon_picker";
import { qrText } from "./qrcode";

type Locale = "zh_cn" | "en";

const pdfPageLabel = (locale: Locale, page: number | undefined): string => {
  if (page === undefined) return locale === "zh_cn" ? "PDF 页面" : "PDF page";
  return locale === "zh_cn" ? `PDF 第 ${page} 页` : `PDF page ${page}`;
};

type FailureLocation = PdfFailureLocation & { serial?: true };
const EMPTY_LOCATION: FailureLocation = {};

const readLocation = (value: unknown): PdfFailureLocation => {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.sourcePage === "number" ? { sourcePage: record.sourcePage } : {}),
    ...(typeof record.row === "number" ? { row: record.row } : {}),
    ...(typeof record.outputPosition === "number" ? { outputPosition: record.outputPosition } : {}),
    ...(typeof record.outputCount === "number" ? { outputCount: record.outputCount } : {}),
    ...(typeof record.sourceFile === "string" && record.sourceFile ? { sourceFile: record.sourceFile } : {}),
  };
};

const failureLocation = (failure: PrintFailure): FailureLocation => {
  const fromReason = readLocation(failure.reason);
  const fromFailure = readLocation(failure);
  const fromNext = failure.next ? readLocation(failure.next) : {};
  const sourcePage = fromFailure.sourcePage ?? fromReason.sourcePage ?? fromNext.sourcePage;
  const row = fromFailure.row ?? fromReason.row ?? fromNext.row;
  return {
    ...fromNext,
    ...fromReason,
    ...fromFailure,
    ...(failure.reason && "serial" in failure.reason && failure.reason.serial ? { serial: true } : {}),
    ...(sourcePage === undefined ? {} : { sourcePage }),
    ...(row === undefined ? {} : { row }),
  };
};

const outputPositionLabel = (locale: Locale, location: PdfFailureLocation): string => {
  const position = location.outputPosition;
  if (position === undefined) return "";
  const count = location.outputCount;
  if (count !== undefined && count <= 1) return "";
  if (locale === "zh_cn") {
    return count === undefined ? `第 ${position} 个输出位置` : `第 ${position} / ${count} 个输出位置`;
  }
  return count === undefined
    ? `Output position ${position}`
    : `Output position ${position} of ${count}`;
};

const inlinePageLabel = (
  locale: Locale,
  sourcePage: number,
  location: PdfFailureLocation = EMPTY_LOCATION,
): string => {
  const page = pdfPageLabel(locale, sourcePage);
  if (!location.sourceFile) return page;
  return locale === "zh_cn" ? `${page}，${location.sourceFile}` : `${page}, ${location.sourceFile}`;
};

const rowPageLabel = (
  locale: Locale,
  row: number,
  sourcePage: number,
  location: PdfFailureLocation = EMPTY_LOCATION,
): string => {
  const page = inlinePageLabel(locale, sourcePage, location);
  return locale === "zh_cn" ? `第 ${row} 行（${page}）` : `Row ${row} (${page})`;
};

const pageLabelWithLocation = (
  locale: Locale,
  sourcePage: number,
  location: PdfFailureLocation = EMPTY_LOCATION,
): string => {
  const parts: string[] = [];
  const position = outputPositionLabel(locale, location);
  if (position) parts.push(position);
  if (location.sourceFile) parts.push(location.sourceFile);
  if (parts.length === 0) return pdfPageLabel(locale, sourcePage);
  return locale === "zh_cn"
    ? `${pdfPageLabel(locale, sourcePage)}（${parts.join("，")}）`
    : `${pdfPageLabel(locale, sourcePage)} (${parts.join(", ")})`;
};

const locationLabel = (
  locale: Locale,
  sourcePage: number,
  location: PdfFailureLocation = EMPTY_LOCATION,
): string => {
  if (!outputPositionLabel(locale, location) && location.row !== undefined) {
    return rowPageLabel(locale, location.row, sourcePage, location);
  }
  return pageLabelWithLocation(locale, sourcePage, location);
};

export const printFailurePagePrefix = (
  locale: Locale,
  sourcePage: number,
  location: PdfFailureLocation = EMPTY_LOCATION,
): string => {
  const label = locationLabel(locale, sourcePage, location);
  return locale === "zh_cn" ? `${label}：` : `${label}: `;
};

const serialLabel = (locale: Locale, row: number) => locale === "zh_cn" ? `编号 ${row}` : `Number ${row}`;

const rowSourcePrefix = (
  locale: Locale,
  row: number | undefined,
  sourcePage: number | undefined,
  location: FailureLocation = EMPTY_LOCATION,
): string => {
  if (sourcePage === undefined) {
    if (row === undefined) return "";
    if (location.serial) return serialLabel(locale, row) + (locale === "zh_cn" ? "：" : ": ");
    return localizedLabels(qrText, locale).row(row);
  }
  const position = outputPositionLabel(locale, location);
  if (position) {
    const page = inlinePageLabel(locale, sourcePage, location);
    return locale === "zh_cn" ? `${position}（${page}）：` : `${position} (${page}): `;
  }
  const rowNumber = row ?? location.row;
  if (rowNumber === undefined) {
    const page = inlinePageLabel(locale, sourcePage, location);
    return locale === "zh_cn" ? `${page}：` : `${page}: `;
  }
  const label = rowPageLabel(locale, rowNumber, sourcePage, location);
  return locale === "zh_cn" ? `${label}：` : `${label}: `;
};

const quantityRowLabel = (
  locale: Locale,
  row: number,
  sourcePage: number | undefined,
  location: FailureLocation = EMPTY_LOCATION,
): string => {
  if (sourcePage === undefined && location.serial) return serialLabel(locale, row);
  const position = sourcePage === undefined ? "" : outputPositionLabel(locale, location);
  if (position && sourcePage !== undefined) {
    const page = inlinePageLabel(locale, sourcePage, location);
    return locale === "zh_cn" ? `${position}（${page}）` : `${position} (${page})`;
  }
  const page = sourcePage === undefined ? undefined : inlinePageLabel(locale, sourcePage, location);
  const rowNumber = row ?? location.row;
  if (locale === "zh_cn") {
    return page === undefined
      ? `第 ${rowNumber} 行`
      : `第 ${rowNumber} 行（${page}）`;
  }
  return page === undefined
    ? `Row ${rowNumber}`
    : `Row ${rowNumber} (${page})`;
};

const pdfProblemText = (
  locale: Locale,
  problem: PdfOutputProblem,
  location: PdfFailureLocation = EMPTY_LOCATION,
): string => {
  const page = problem.page;
  const label = page === undefined
    ? pdfPageLabel(locale, undefined)
    : !outputPositionLabel(locale, location) && location.row !== undefined
      ? rowPageLabel(locale, location.row, page, location)
      : pageLabelWithLocation(locale, page, location);
  if (locale === "zh_cn") {
    switch (problem.code) {
      case "invalid-state":
        return page === undefined
          ? "当前稿的 PDF 页底图状态无效，无法输出。请关闭窗口，在画布上方恢复为普通图层。"
          : `${label}的底图状态无效，无法输出。请关闭窗口，在画布上方恢复为普通图层。`;
      case "missing-page":
        return page === undefined
          ? "找不到所选 PDF 页的输出底图，无法打印。"
          : `找不到${label}的输出底图，无法打印。`;
      case "incomplete-plan":
        return page === undefined
          ? "PDF 分页输出必须包含全部所选页面，当前输出计划不完整。"
          : `${label}未包含在当前输出计划中，无法打印。`;
      case "render":
        return `${label}无法生成印前画面：${problem.detail}`;
    }
  }
  switch (problem.code) {
    case "invalid-state":
      return page === undefined
        ? "This label's PDF page layers are in an invalid state and cannot be output. Close this window and recover them as ordinary layers above the canvas."
        : `${label} has an invalid background layer state and cannot be output. Close this window and recover the page layers as ordinary layers above the canvas.`;
    case "missing-page":
      return page === undefined
        ? "The selected PDF page background is missing and cannot be printed."
        : `The background for ${label} is missing and cannot be printed.`;
    case "incomplete-plan":
      return page === undefined
        ? "Paged PDF output must include every selected page; the print plan is incomplete."
        : `${label} is missing from the current print plan.`;
    case "render":
      return `${label} could not be prepared for printing: ${problem.detail}`;
  }
};

const appFailureText = {
  zh_cn: {
    notConnected: "打印机未连接",
    firmwareRunning: "固件更新正在进行，完成后才能打印。",
    deviceRefresh: "正在刷新设备信息，请稍候。",
    alreadyPrinting: "已有打印任务正在进行。",
    batchEmpty: "批量数据中没有可打印的标签",
    cancelled: "已取消打印。",
    disconnected: "打印过程中打印机已断开连接",
    previousUnconfirmed:
      "无法确认上一次打印是否完成。纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
    pageUnconfirmed:
      "无法确认打印机是否完成该页。纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
    pageStatusTimeout: (expected: number) => `等待打印状态超时（等待第 ${expected} 页）。`,
    pageStatusStall: (expected: number, page: number, print: number, feed: number) =>
      `打印机未确认第 ${expected} 页（停在页 ${page}，打印 ${print}%，进纸 ${feed}%）。`,
    endUnconfirmed:
      "打印已结束，但打印机未确认打印任务结束。纸面可能已经打印；再次打印前请检查打印机。",
    endUnconfirmedCause: (detail: string) =>
      `打印机未确认本次打印任务结束：${sentence(detail).trimEnd()}`,
    endDeadline: "打印机在时限内未确认打印任务结束。",
    endRejected: "打印机拒绝了结束打印任务的请求。再次打印前请核对纸面。",
    endConfirmedCleanup: (detail: string) => `打印机已确认打印任务结束。随后清理失败：${detail}`,
    endCleanupDeadline: "结束打印后的清理未在时限内完成。",
    endCleanupCancelled: "结束打印后的清理已取消。",
    quantityRange: (
      row: number,
      limit: number,
      task: string,
      sourcePage?: number,
      location: FailureLocation = EMPTY_LOCATION,
    ) => `${quantityRowLabel("zh_cn", row, sourcePage, location)}的份数必须是 0 到 ${limit} 之间的整数（${task}）。`,
    quantityLimit: (
      row: number,
      limit: number,
      task: string,
      sourcePage?: number,
      location: FailureLocation = EMPTY_LOCATION,
    ) => `${quantityRowLabel("zh_cn", row, sourcePage, location)}将超过 ${task} 每个打印任务 ${limit} 张的上限。`,
    rasterMinimum: "标签尺寸必须在横纵两个方向都至少产生一个光栅像素。",
    imageTone: "无法处理所选图片的对比度、阈值或抖动设置，已暂停打印。请检查打印机和纸面。",
    rasterDimension: (width: number, height: number, limit: number) =>
      `标签尺寸 ${width} × ${height} px 超出支持上限（不能超过 ${limit} px）。`,
    rasterPixels: (width: number, height: number, limit: string) =>
      `标签光栅 ${width} × ${height} 超出 ${limit} 像素上限。`,
    offsetFinite: "标签偏移 x 和 y 必须是有限数值。",
    offsetExpand: (width: number, height: number, cause: string) =>
      `标签偏移会把打印光栅扩大到 ${width} × ${height} px。${cause}`,
    checkPaper: "纸面可能已经打印。请核对纸面。",
    checkPaperReconnect: "纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
    reconnect: "再次打印前请断开并重连打印机。",
  },
  en: {
    notConnected: "Printer not connected",
    firmwareRunning: "A firmware update is in progress; printing is unavailable until it finishes.",
    deviceRefresh: "Refreshing printer information. Please wait.",
    alreadyPrinting: "A print is already in progress.",
    batchEmpty: "Batch has no labels to print",
    cancelled: "Print cancelled.",
    disconnected: "Printer disconnected during printing",
    previousUnconfirmed:
      "The previous print's completion could not be confirmed. " +
      "Paper may have been printed. Check the paper. Disconnect and reconnect the printer before starting another print.",
    pageUnconfirmed:
      "The printer's page completion could not be confirmed. " +
      "Paper may have been printed. Check the paper. Disconnect and reconnect the printer before starting another print.",
    pageStatusTimeout: (expected: number) => `Timeout waiting print status (waiting for page ${expected}).`,
    pageStatusStall: (expected: number, page: number, print: number, feed: number) =>
      `Printer did not confirm page ${expected} (stuck at page ${page}, print ${print}%, feed ${feed}%).`,
    endUnconfirmed:
      "Print finished, but the printer did not confirm the end of the print task. " +
      "Paper may have been printed; check the printer before starting another print.",
    endUnconfirmedCause: (detail: string) =>
      `The printer did not confirm the end of this print task: ${sentence(detail).trimEnd()}`,
    endDeadline: "The printer did not confirm the end of the print task before the deadline.",
    endRejected: "The printer rejected the request to end the print task. Check the paper before starting another print.",
    endConfirmedCleanup: (detail: string) =>
      "The printer confirmed the end of the print task. Subsequent cleanup failed: " + detail,
    endCleanupDeadline: "The print-end cleanup did not finish before the deadline.",
    endCleanupCancelled: "The print-end cleanup was cancelled.",
    quantityRange: (
      row: number,
      limit: number,
      task: string,
      sourcePage?: number,
      location: FailureLocation = EMPTY_LOCATION,
    ) => `${quantityRowLabel("en", row, sourcePage, location)} must have a whole number of copies between 0 and ${limit} for ${task}.`,
    quantityLimit: (
      row: number,
      limit: number,
      task: string,
      sourcePage?: number,
      location: FailureLocation = EMPTY_LOCATION,
    ) => `${quantityRowLabel("en", row, sourcePage, location)} would exceed the ${task} limit of ${limit} labels per print task.`,
    rasterMinimum: "Label size must produce at least one raster pixel on both axes.",
    imageTone: "The selected image's contrast, threshold or dither settings could not be processed. Printing has been paused; check the printer and paper.",
    rasterDimension: (width: number, height: number, limit: number) =>
      `Label size ${width} × ${height} px is outside the supported canvas limit (beyond the ${limit} px limit).`,
    rasterPixels: (width: number, height: number, limit: string) =>
      `Label raster ${width} × ${height} exceeds the ${limit} pixel limit.`,
    offsetFinite: "Label offset x and y must be finite numbers.",
    offsetExpand: (width: number, height: number, cause: string) =>
      `Label offset expands the print raster to ${width} × ${height} px. ${cause}`,
    checkPaper: "Paper may have been printed. Check the paper.",
    checkPaperReconnect:
      "Paper may have been printed. Check the paper. Disconnect and reconnect the printer before starting another print.",
    reconnect: "Disconnect and reconnect the printer before starting another print.",
  },
} satisfies Record<Locale, Record<string, string | ((...args: never[]) => string)>>;

function sentence(detail: string): string {
  return /[.!?。！？]$/.test(detail) ? `${detail} ` : `${detail}. `;
}

function rasterText(locale: Locale, problem: RasterProblem): string {
  const text = localizedLabels(appFailureText, locale);
  switch (problem.code) {
    case "minimum":
      return text.rasterMinimum;
    case "dimension":
      return text.rasterDimension(problem.width, problem.height, problem.limit);
    case "pixels":
      return text.rasterPixels(problem.width, problem.height, problem.limit.toLocaleString());
    case "offset-finite":
      return text.offsetFinite;
    case "offset-expand":
      return text.offsetExpand(problem.width, problem.height, rasterText(locale, problem.cause));
  }
}

function endCleanupText(
  locale: Locale,
  reason: Extract<PrintFailureReason, { code: "end-rejected-cleanup" | "end-confirmed-cleanup" }>,
  base: string,
  text: ReturnType<typeof localizedLabels<typeof appFailureText>>,
): string {
  const detail = reason.interruption === "deadline"
    ? text.endCleanupDeadline
    : reason.interruption === "disconnected"
      ? text.disconnected
      : reason.interruption === "cancelled"
        ? text.endCleanupCancelled
        : reason.detail;
  if (detail === undefined) return base;
  return joinParts(locale, [
    base,
    locale === "zh_cn" ? `随后清理失败：${detail}` : `Subsequent cleanup failed: ${detail}`,
  ]);
}

function reasonText(
  locale: Locale,
  reason: PrintFailureReason,
  location: FailureLocation = EMPTY_LOCATION,
): string {
  const text = localizedLabels(appFailureText, locale);
  switch (reason.code) {
    case "not-connected":
      return text.notConnected;
    case "pdf-output":
      return pdfProblemText(locale, reason.problem, location);
    case "image-tone": {
      const prefix = rowSourcePrefix(locale, reason.row, reason.sourcePage, location);
      return prefix + text.imageTone;
    }
    case "firmware-running":
      return text.firmwareRunning;
    case "device-refresh":
      return text.deviceRefresh;
    case "already-printing":
      return text.alreadyPrinting;
    case "batch-empty":
      return text.batchEmpty;
    case "cancelled":
      return text.cancelled;
    case "output-range": {
      if (reason.stock) {
        const stock = {
          changed: ["自动纸型已变化，请重新预览并确认纸型。", "The automatic label type has changed. Preview again and check the label type."],
          reading: ["正在读取纸张信息，请稍后重新预览并确认纸型。", "Reading label stock. Wait for the reading to finish, then preview again and check the label type."],
          missing: ["打印机报告缺纸，请装纸后重新预览并确认纸型。", "The printer reports no paper. Load paper, then preview again and check the label type."],
        };
        return stock[reason.stock][locale === "zh_cn" ? 0 : 1];
      }
      const messages = {
        qr: ["二维码过小或超出可打印范围，请调整后打印。", "QR code too small or outside the printable area."],
        bars: ["当前分辨率下条码过密，请放大条码。", "Barcode too dense at this resolution. Enlarge it."],
        aruco: ["ArUco 标记超出可打印范围，请调整后打印。", "ArUco marker is outside the printable area."],
        offset: ["偏移后部分内容超出纸张，请调整后打印。", "The offset clips artwork. Adjust it before printing."],
        range: ["部分内容超出当前打印机的可打印范围，请调整后打印。", "Content exceeds the printable area. Adjust the label before printing."],
        verify: ["请重新预览并确认设备分辨率和打印范围。", "Review the printer resolution and printable area in a new preview."],
      };
      return rowSourcePrefix(locale, reason.row, reason.sourcePage, location) + messages[reason.problem][locale === "zh_cn" ? 0 : 1];
    }
    case "icon-font":
      return localizedLabels(iconPickerText, locale).fontUnavailable;
    case "disconnected":
      return text.disconnected;
    case "previous-unconfirmed":
      return text.previousUnconfirmed;
    case "page-unconfirmed":
      return text.pageUnconfirmed;
    case "page-status-timeout":
      return text.pageStatusTimeout(reason.expected);
    case "page-status-stall":
      return text.pageStatusStall(reason.expected, reason.page, reason.print, reason.feed);
    case "end-unconfirmed":
      return text.endUnconfirmed;
    case "end-unconfirmed-cause":
      return text.endUnconfirmedCause(reason.detail);
    case "end-deadline":
      return text.endDeadline;
    case "end-rejected":
      if (reason.beforeContent) return locale === "zh_cn"
        ? "打印机拒绝了结束打印任务的请求。"
        : "The printer rejected the request to end the print task.";
      return text.endRejected;
    case "end-rejected-cleanup":
      // Reuse the rejection instruction so its paper check survives the
      // follow-on cleanup failure, then append app-owned or verbatim detail.
      return endCleanupText(locale, reason, text.endRejected, text);
    case "end-confirmed-cleanup":
      return endCleanupText(locale, reason, locale === "zh_cn"
        ? "打印机已确认打印任务结束。"
        : "The printer confirmed the end of the print task.", text);
    case "calendar":
      return calendarText[locale][reason.issue](reason.number);
    case "barcode": {
      const prefix = rowSourcePrefix(locale, reason.row, reason.sourcePage, location);
      return prefix + barcodeMessage(reason.issue, reason.format, localizedLabels(barcodeText, locale));
    }
    case "qr": {
      const prefix = rowSourcePrefix(locale, reason.row, reason.sourcePage, location);
      return prefix + (reason.issue === "small"
        ? localizedLabels(qrText, locale).small(reason.minimum ?? 0)
        : localizedLabels(qrText, locale)[reason.issue]);
    }
    case "barcode-edge": {
      const prefix = rowSourcePrefix(locale, reason.row, reason.sourcePage, location);
      const labels = localizedLabels(barcodeText, locale);
      return prefix + labels[reason.caption ? "captionClipped" : reason.overlap ? "overlap" : "clipped"];
    }
    case "quantity-range":
      return text.quantityRange(reason.row, reason.limit, reason.task, reason.sourcePage, location);
    case "quantity-limit":
      return text.quantityLimit(reason.row, reason.limit, reason.task, reason.sourcePage, location);
    case "raster":
      return rasterText(locale, reason.problem);
  }
}

function recoveryText(locale: Locale, recovery: PrintRecovery): string {
  const text = localizedLabels(appFailureText, locale);
  return recovery === "check-paper-reconnect"
    ? text.checkPaperReconnect
    : recovery === "check-paper"
      ? text.checkPaper
      : recovery === "page-unconfirmed"
        ? text.pageUnconfirmed
        : recovery === "previous-unconfirmed"
          ? text.previousUnconfirmed
          : text.reconnect;
}

function joinParts(locale: Locale, parts: string[]): string {
  return parts.filter(part => part !== "").reduce((joined, part) => {
    if (!joined) return part;
    if (/[。！？]$/.test(joined)) return `${joined}${part}`;
    if (/[.!?]$/.test(joined)) return `${joined} ${part}`;
    return `${joined}${locale === "zh_cn" ? "。" : ". "}${part}`;
  }, "");
}

function copyText(locale: Locale, { submitted, total, pending }: NonNullable<PrintFailure["copies"]>): string {
  if (locale === "zh_cn") {
    return `已提交 ${submitted}/${total} 份。` + (pending ? `另有 ${pending} 份的提交请求可能已到达打印机。` : "");
  }
  return `Submitted ${submitted} of ${total} copies.` +
    (pending ? ` A submission for ${pending} more may have reached the printer.` : "");
}

/** Render the app-owned cancellation receipt in one interface language. */
export function printCancellationText(locale: Locale, cancellation: PrintCancellation): string {
  const zh = locale === "zh_cn";
  let message = (zh ? "已取消打印。" : "Print cancelled. ") + copyText(locale, cancellation);
  if (cancellation.checkPaper) message += zh ? "重试前请核对纸面。" : " Check the paper before retrying.";
  if (cancellation.reconnect) message += zh ? "再次打印前请断开并重连打印机。" : " Reconnect the printer before printing again.";
  return message;
}

/** Render a stored print failure in one interface language. */
export function printFailureText(locale: Locale, failure: PrintFailure | undefined): string {
  if (!failure) return "";
  const location = failureLocation(failure);
  const parts: string[] = [];
  const reasonIncludesDetail = failure.reason?.code === "end-unconfirmed-cause" ||
    failure.reason?.code === "end-rejected-cleanup" ||
    failure.reason?.code === "end-confirmed-cleanup";
  if (failure.reason) parts.push(reasonText(locale, failure.reason, location));
  if (failure.detail && (!failure.reason || !reasonIncludesDetail)) parts.push(failure.detail);
  if (failure.copies) parts.push(copyText(locale, failure.copies));
  if (failure.recovery) parts.push(recoveryText(locale, failure.recovery));
  if (failure.next) parts.push(printFailureText(locale, failure.next));
  const body = joinParts(locale, parts);
  if (body === "" || failure.sourcePage === undefined) return body;
  // Reasons such as barcode/PDF render already locate their source page; a
  // page-level failure without one gets the localized page prefix once.
  if (printFailureReasonSourcePage(failure.reason) !== undefined) return body;
  return `${printFailurePagePrefix(locale, failure.sourcePage, location)}${body}`;
}
