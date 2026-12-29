// Employee-facing text of the Properties panel quick print entry.
//
// The printer layer reports cancellation and failure as display strings so the
// print dialog and this entry can both show the same result. Alongside those
// raw strings it tags app-owned reasons and their values; this entry keeps the
// exact counts, task ownership and any vendor/device detail, and re-renders
// only the app-owned wording in the live interface language. An untagged
// message is shown verbatim.

import type { PrintCancellation, PrintFailure } from "$/utils/print_failure";
import { printCancellationText, printFailureText } from "./print_failure";

export type QuickPrintText = {
  quickPrint: string;
  noPrinter: string;
  batch: string;
  sending: string;
  sendingProgress: (progress: number) => string;
  printing: (progress: number) => string;
  cancel: string;
  singleTitle: string;
  noPrinterTitle: string;
  batchTitle: string;
  cancelTitle: string;
  cancelAria: string;
  lastJob: string;
  unsent: string;
  cancellation: (details: PrintCancellation) => string;
  failure: (failure: PrintFailure | undefined) => string;
};
export const quickPrintText = {
  zh_cn: {
    quickPrint: "便捷打印",
    noPrinter: "便捷打印 - 未连接打印机",
    batch: "批量打印…",
    sending: "正在发送…",
    sendingProgress: (progress: number) => `正在发送 ${progress}%`,
    printing: (progress: number) => `正在打印 ${progress}%`,
    cancel: "取消",
    singleTitle: "使用默认设置打印一张标签",
    noPrinterTitle: "未连接打印机；连接后可打印一张标签",
    batchTitle: "打开打印对话框，核对内容与份数",
    // Cancelling aborts the app's wait; only the printer can say whether the
    // copies it already accepted will still come out.
    cancelTitle: "取消本次便捷打印；已提交的份可能仍会打印",
    cancelAria: "取消便捷打印",
    lastJob: "上次任务",
    unsent: "最近一次尝试未发送",
    cancellation: (details) => printCancellationText("zh_cn", details),
    failure: (failure: PrintFailure | undefined) => printFailureText("zh_cn", failure),
  },
  en: {
    quickPrint: "Quick Print",
    noPrinter: "Quick Print - no printer",
    batch: "Print batch...",
    sending: "Sending...",
    sendingProgress: (progress: number) => `Sending ${progress}%`,
    printing: (progress: number) => `Printing ${progress}%`,
    cancel: "Cancel",
    singleTitle: "Print one label with default settings",
    noPrinterTitle: "No printer connected; connect one to print a single label",
    batchTitle: "Open the print dialog to check pages and copies",
    cancelTitle: "Cancel this quick print; copies already submitted may still print",
    cancelAria: "Cancel quick print",
    lastJob: "Previous print job",
    unsent: "Latest attempt not sent",
    cancellation: (details) => printCancellationText("en", details),
    failure: (failure: PrintFailure | undefined) => printFailureText("en", failure),
  },
} satisfies Record<"zh_cn" | "en", QuickPrintText>;
