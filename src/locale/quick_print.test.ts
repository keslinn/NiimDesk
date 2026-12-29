import { describe, expect, it } from "vitest";
import { D11_PAGE_RECOVERY_MESSAGE, PRINT_RECOVERY_MESSAGE } from "$/printer";
import { printFailureText } from "./print_failure";
import { withPrintFailurePdfLocation, withPrintFailureSourcePage } from "$/utils/print_failure";
import { quickPrintText } from "./quick_print";

const PAPER_DETAILS = { submitted: 1, total: 1, pending: 0, checkPaper: true, reconnect: false };
const PENDING_DETAILS = { submitted: 0, total: 3, pending: 1, checkPaper: true, reconnect: true };

describe("quick print text", () => {
  const zh = quickPrintText.zh_cn;
  const en = quickPrintText.en;

  it("provides the visible labels, titles and cancel name in both languages", () => {
    for (const text of [zh, en]) {
      for (const value of [
        text.quickPrint,
        text.noPrinter,
        text.batch,
        text.sending,
        text.cancel,
        text.singleTitle,
        text.noPrinterTitle,
        text.batchTitle,
        text.cancelTitle,
        text.cancelAria,
      ]) {
        expect(value.trim()).not.toBe("");
      }
      expect(text.printing(37).trim()).not.toBe("");
    }
    expect(zh.quickPrint).toBe("便捷打印");
    expect(zh.cancel).toBe("取消");
    expect(zh.printing(37)).toContain("37");
    expect(en.quickPrint).toBe("Quick Print");
    expect(en.sending).toBe("Sending...");
    expect(en.printing(37)).toBe("Printing 37%");
  });

  it("does not promise paper for a cancellation the printer has not confirmed", () => {
    // The app can only stop waiting; the device may still be finishing copies
    // it already accepted, so the tooltip must not state that one will come out.
    for (const title of [zh.cancelTitle, en.cancelTitle]) {
      expect(title).not.toMatch(/完成后停止|finishes first/i);
      expect(title).not.toMatch(/will print/i);
    }
    expect(zh.cancelTitle).toContain("可能仍会打印");
    expect(en.cancelTitle).toContain("may still print");
  });

  it("rebuilds the known cancellation result with counts and recovery steps", () => {
    expect(quickPrintText.en.cancellation(PAPER_DETAILS))
      .toBe("Print cancelled. Submitted 1 of 1 copies. Check the paper before retrying.");
    expect(quickPrintText.en.cancellation(PENDING_DETAILS))
      .toBe("Print cancelled. Submitted 0 of 3 copies. A submission for 1 more may have reached the printer. "
        + "Check the paper before retrying. Reconnect the printer before printing again.");

    expect(quickPrintText.zh_cn.cancellation(PAPER_DETAILS))
      .toBe("已取消打印。已提交 1/1 份。重试前请核对纸面。");
    const translated = quickPrintText.zh_cn.cancellation(PENDING_DETAILS);
    expect(translated).toContain("已提交 0/3 份");
    expect(translated).toContain("另有 1 份的提交请求可能已到达打印机。");
    expect(translated).toContain("重试前请核对纸面。");
    expect(translated).toContain("再次打印前请断开并重连打印机。");
    expect(translated).not.toContain("Print cancelled");
  });

  it("keeps the source row, code system and numbers of an invalid barcode in both languages", () => {
    const failure = {
      reason: { code: "barcode", row: 1, issue: "data", format: "CODE128C" },
    } as const;
    expect(printFailureText("en", failure))
      .toBe("Row 1: Invalid CODE128C data. Check the characters, length and any check digit.");
    expect(printFailureText("zh_cn", failure))
      .toBe("第 1 行：内容不符合 CODE128C 的要求。请检查字符、长度和校验位。");
  });

  it("renders QR, barcode edge and raster reasons from the stored values", () => {
    expect(printFailureText("zh_cn", { reason: { code: "qr", row: 2, issue: "numeric" } }))
      .toBe("第 2 行：数字模式仅支持数字 0–9。");
    expect(printFailureText("en", { reason: { code: "qr", row: 3, issue: "small", minimum: 177 } }))
      .toBe("Row 3: This QR code needs a symbol side of at least 177 pixels.");
    expect(printFailureText("zh_cn", { reason: { code: "barcode-edge", row: 4, overlap: false } }))
      .toContain("第 4 行：纸边截断了条码。");
    expect(printFailureText("en", { reason: { code: "barcode-edge", row: 5, overlap: true } }))
      .toContain("Row 5: Ink overlaps the barcode at the label edge.");
    expect(printFailureText("zh_cn", {
      reason: { code: "raster", problem: { code: "dimension", width: 20_000, height: 10, limit: 16_384 } },
    })).toBe("标签尺寸 20000 × 10 px 超出支持上限（不能超过 16384 px）。");
    expect(printFailureText("en", {
      reason: {
        code: "raster",
        problem: {
          code: "offset-expand",
          width: 17_000,
          height: 4,
          cause: { code: "dimension", width: 17_000, height: 4, limit: 16_384 },
        },
      },
    })).toBe("Label offset expands the print raster to 17000 × 4 px. "
      + "Label size 17000 × 4 px is outside the supported canvas limit (beyond the 16384 px limit).");
    expect(printFailureText("zh_cn", { reason: { code: "quantity-limit", row: 2, limit: 65_535, task: "D110M_V4" } }))
      .toBe("第 2 行将超过 D110M_V4 每个打印任务 65535 张的上限。");
  });

  it("keeps PDF source pages and paged output failures localized in both languages", () => {
    const pageBarcode = {
      reason: { code: "barcode", row: 2, sourcePage: 2, issue: "data", format: "CODE128C" },
    } as const;
    expect(printFailureText("en", pageBarcode)).toContain("Row 2 (PDF page 2):");
    expect(printFailureText("zh_cn", pageBarcode)).toContain("第 2 行（PDF 第 2 页）：");
    const missing = { reason: { code: "pdf-output", problem: { code: "missing-page", page: 2 } } } as const;
    expect(printFailureText("en", missing)).toContain("PDF page 2");
    expect(printFailureText("zh_cn", missing)).toContain("PDF 第 2 页");
    const incomplete = { reason: { code: "pdf-output", problem: { code: "incomplete-plan", page: 2 } } } as const;
    expect(printFailureText("en", incomplete)).toContain("PDF page 2");
    expect(printFailureText("zh_cn", incomplete)).toContain("PDF 第 2 页");
    const render = {
      reason: { code: "pdf-output", problem: { code: "render", page: 2, detail: "damaged page two" } },
    } as const;
    expect(printFailureText("en", render)).toContain("PDF page 2");
    expect(printFailureText("zh_cn", render)).toContain("PDF 第 2 页");
    expect(printFailureText("en", render)).toContain("damaged page two");
  });

  it("localizes a page-level failure's source PDF page once in combined messages", () => {
    const failure = {
      sourcePage: 2,
      detail: "Simulated transfer interrupted",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "Simulated transfer interrupted" },
        recovery: "check-paper-reconnect",
      },
    } as const;
    const en = printFailureText("en", failure);
    expect(en).toMatch(/^PDF page 2: /);
    expect(en).toContain("Simulated transfer interrupted");
    expect(en.match(/Disconnect and reconnect/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toMatch(/^PDF 第 2 页：/);
    expect(zh).toContain("Simulated transfer interrupted");
    expect(zh).toContain("请核对纸面");
    expect(zh).toContain("断开并重连");
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);

    const render = {
      sourcePage: 2,
      reason: { code: "pdf-output", problem: { code: "render", page: 2, detail: "damaged" } },
    } as const;
    expect(printFailureText("zh_cn", render).match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(printFailureText("en", render).match(/PDF page 2/g)).toHaveLength(1);
  });

  it("adds the output position and source file for multi-file page failures without losing the source page", () => {
    const failure = {
      sourcePage: 1,
      outputPosition: 2,
      outputCount: 2,
      sourceFile: "warehouse-B.pdf",
      detail: "Simulated transfer interrupted",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "Simulated transfer interrupted" },
        recovery: "check-paper-reconnect",
      },
    } as const;
    const en = printFailureText("en", failure);
    expect(en).toBe(
      "PDF page 1 (Output position 2 of 2, warehouse-B.pdf): Simulated transfer interrupted. "
        + "The printer did not confirm the end of this print task: Simulated transfer interrupted. "
        + "Paper may have been printed. Check the paper. Disconnect and reconnect the printer before starting another print.",
    );
    expect(en.match(/PDF page 1/g)).toHaveLength(1);
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("PDF 第 1 页（第 2 / 2 个输出位置，warehouse-B.pdf）：Simulated transfer interrupted");
    expect(zh).toContain("请核对纸面");
    expect(zh).toContain("断开并重连");
    expect(zh.match(/PDF 第 1 页/g)).toHaveLength(1);

    // Same file names remain uniquely identified by the output position.
    const sameName = { ...failure, sourceFile: "warehouse.pdf" };
    expect(printFailureText("zh_cn", sameName)).toContain("第 2 / 2 个输出位置，warehouse.pdf");
    expect(printFailureText("en", sameName)).toContain("Output position 2 of 2, warehouse.pdf");
  });

  it("keeps the CSV source row, PDF page and file once through generic and combined failures", () => {
    const failure = {
      sourcePage: 2,
      row: 3,
      sourceFile: "two.pdf",
      detail: "Simulated transfer interrupted",
      next: {
        reason: { code: "end-unconfirmed-cause", detail: "Simulated transfer interrupted" },
        recovery: "check-paper-reconnect",
      },
    } as const;
    const zh = printFailureText("zh_cn", failure);
    expect(zh).toContain("第 3 行（PDF 第 2 页，two.pdf）：Simulated transfer interrupted");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(zh).toContain("请核对纸面");
    expect(zh).toContain("断开并重连");
    const en = printFailureText("en", failure);
    expect(en).toContain("Row 3 (PDF page 2, two.pdf): Simulated transfer interrupted");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
    expect(en).toContain("Disconnect and reconnect the printer before starting another print.");

    const render = {
      sourcePage: 2,
      row: 3,
      sourceFile: "two.pdf",
      reason: { code: "pdf-output", problem: { code: "render", page: 2, detail: "damaged" } },
    } as const;
    expect(printFailureText("zh_cn", render))
      .toBe("第 3 行（PDF 第 2 页，two.pdf）无法生成印前画面：damaged");
    expect(printFailureText("en", render))
      .toBe("Row 3 (PDF page 2, two.pdf) could not be prepared for printing: damaged");

    const cancelled = withPrintFailurePdfLocation(
      { reason: { code: "cancelled" } },
      { sourcePage: 2, row: 3, sourceFile: "two.pdf" },
    );
    expect(cancelled).toEqual({ reason: { code: "cancelled" } });
    expect(printFailureText("zh_cn", cancelled)).toBe("已取消打印。");
    // A task-level failure without a row location is left unprefixed.
    expect(printFailureText("en", { detail: "task init failed" })).toBe("task init failed");
  });

  it("does not synthesize a source page for cancellation or non-PDF failures", () => {
    const cancelled = withPrintFailureSourcePage({ reason: { code: "cancelled" } }, 2);
    expect(cancelled).toEqual({ reason: { code: "cancelled" } });
    expect(printFailureText("zh_cn", cancelled)).toBe("已取消打印。");
    expect(printFailureText("en", cancelled)).toBe("Print cancelled.");

    const plain = withPrintFailureSourcePage({ detail: "send failed" }, 2);
    expect(plain).toEqual({ detail: "send failed", sourcePage: 2 });
    expect(printFailureText("en", plain)).toBe("PDF page 2: send failed");
    expect(withPrintFailureSourcePage({ detail: "send failed" }, undefined))
      .toEqual({ detail: "send failed" });
  });

  it("localizes a D11 cancellation reason without hiding the raw device detail", () => {
    // Reproduces the reported block: the app's own "Print cancelled." used to
    // be folded into the vendor detail, so the Chinese panel kept that English
    // sentence. The reason now carries the app sentence and each reading
    // language re-renders only app-owned wording.
    const cancelled = { reason: { code: "cancelled" }, recovery: "page-unconfirmed" } as const;
    expect(printFailureText("en", cancelled)).toBe(
      "Print cancelled. The printer's page completion could not be confirmed. "
        + "Paper may have been printed. Check the paper. Disconnect and reconnect the printer "
        + "before starting another print.",
    );
    expect(printFailureText("zh_cn", cancelled)).toBe(
      "已取消打印。无法确认打印机是否完成该页。纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
    );
    expect(printFailureText("zh_cn", cancelled)).not.toContain("Print cancelled");

    const deviceDetail = "SDK rejected packet 0x1f: CRC mismatch";
    const withCleanup = {
      reason: { code: "cancelled" },
      next: { detail: deviceDetail, recovery: "check-paper-reconnect" },
    } as const;
    const zh = printFailureText("zh_cn", withCleanup);
    expect(zh.indexOf("已取消打印。")).toBeLessThan(zh.indexOf(deviceDetail));
    expect(zh).toContain(deviceDetail);
    expect(zh).not.toContain("Print cancelled");
    expect(printFailureText("en", withCleanup)).toContain(deviceDetail);
  });

  it("keeps the rejected End's paper check through a cleanup failure in both languages", () => {
    // P1-124-F01: D110M_V4 accepted one page, rejected PrintEnd, then the
    // trailing heartbeat cleanup write failed. The structured reason used to
    // drop the rejection's paper check in both languages even though the same
    // connection could be retried explicitly. A confirmed End is distinct and
    // must not imply a paper check.
    const detail = "Device diagnostic: trailing heartbeat write failed";
    const rejected = { reason: { code: "end-rejected-cleanup", detail } } as const;
    expect(printFailureText("en", rejected)).toBe(
      "The printer rejected the request to end the print task. Check the paper before starting another print. "
        + `Subsequent cleanup failed: ${detail}`,
    );
    const zh = printFailureText("zh_cn", rejected);
    expect(zh).toBe(`打印机拒绝了结束打印任务的请求。再次打印前请核对纸面。随后清理失败：${detail}`);
    for (const message of [zh, printFailureText("en", rejected)]) {
      expect(message).toContain(detail);
      // Only an unknown End requires reconnecting; an explicit rejection can
      // be retried on the same connection.
      expect(message).not.toMatch(/reconnect|重连/i);
    }

    const confirmed = { reason: { code: "end-confirmed-cleanup", detail } } as const;
    expect(printFailureText("en", confirmed)).toBe(
      `The printer confirmed the end of the print task. Subsequent cleanup failed: ${detail}`,
    );
    expect(printFailureText("zh_cn", confirmed)).toBe(`打印机已确认打印任务结束。随后清理失败：${detail}`);
  });

  it("localizes the bundled icon-font print failure for a later language change", () => {
    expect(printFailureText("zh_cn", { reason: { code: "icon-font" } })).toContain("已停用的内置图标字体");
    expect(printFailureText("en", { reason: { code: "icon-font" } })).toContain("built-in icon font");
  });

  it("localizes an image-tone failure as a paused print and keeps the batch row", () => {
    const zh = printFailureText("zh_cn", { reason: { code: "image-tone" } });
    const en = printFailureText("en", { reason: { code: "image-tone" } });
    expect(zh).toContain("无法处理所选图片");
    expect(zh).toContain("已暂停打印");
    expect(zh).toContain("请检查打印机和纸面");
    expect(en).toContain("image");
    expect(en).toContain("Printing has been paused");
    expect(en).toContain("check the printer and paper");
    expect(zh).not.toContain("未发送");
    expect(en).not.toContain("Nothing was sent");
    expect(printFailureText("zh_cn", { reason: { code: "image-tone", row: 3 } }))
      .toBe("第 3 行：无法处理所选图片的对比度、阈值或抖动设置，已暂停打印。请检查打印机和纸面。");
    expect(printFailureText("en", { reason: { code: "image-tone", row: 3 } }))
      .toBe("Row 3: The selected image's contrast, threshold or dither settings could not be processed. "
        + "Printing has been paused; check the printer and paper.");
  });

  it("restates app-owned end and page waits with their values in both languages", () => {
    // An unknown PrintEnd reply used to keep only the raw English device
    // sentence in the panel. The stored failure now repeats the same paper
    // check and forced reconnect as the raw diagnostic, once.
    const endFailure = {
      reason: { code: "end-unconfirmed-cause", detail: "Simulated receive failure" },
      recovery: "check-paper-reconnect",
    } as const;
    const enEnd = printFailureText("en", endFailure);
    expect(enEnd).toBe(
      "The printer did not confirm the end of this print task: Simulated receive failure. "
        + "Paper may have been printed. Check the paper. Disconnect and reconnect the printer "
        + "before starting another print.",
    );
    expect(enEnd.match(/Disconnect and reconnect/g)).toHaveLength(1);
    expect(enEnd.match(/Paper may have been printed/g)).toHaveLength(1);
    const zhEnd = printFailureText("zh_cn", endFailure);
    expect(zhEnd).toContain("打印机未确认本次打印任务结束");
    expect(zhEnd).toContain("Simulated receive failure");
    expect(zhEnd).toContain("请核对纸面。再次打印前请断开并重连打印机。");

    expect(printFailureText("zh_cn", {
      reason: { code: "page-status-timeout", expected: 1 },
      recovery: "page-unconfirmed",
    })).toBe(
      "等待打印状态超时（等待第 1 页）。无法确认打印机是否完成该页。"
        + "纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。",
    );

    const stall = {
      reason: { code: "page-status-stall", expected: 1, page: 0, print: 100, feed: 100 },
    } as const;
    expect(printFailureText("en", stall))
      .toBe("Printer did not confirm page 1 (stuck at page 0, print 100%, feed 100%).");
    const zhStall = printFailureText("zh_cn", stall);
    expect(zhStall).toContain("第 1 页");
    expect(zhStall).toContain("页 0");
    expect(zhStall.match(/100%/g)).toHaveLength(2);
    expect(zhStall).not.toContain("Printer did not confirm");
  });

  it("renders the app recovery guidance while keeping the device detail verbatim", () => {
    const detail = "Write timeout on the device connection.";
    for (const recovery of ["page-unconfirmed", "previous-unconfirmed", "check-paper-reconnect"] as const) {
      const translated = printFailureText("zh_cn", { detail, recovery });
      expect(translated).toContain(detail);
      expect(translated).not.toContain("Paper may have been printed");
      expect(translated).not.toContain("Disconnect and reconnect");
    }
    expect(printFailureText("zh_cn", { detail: "Write timeout.", recovery: "page-unconfirmed" }))
      .toBe("Write timeout. 无法确认打印机是否完成该页。纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。");
    expect(printFailureText("zh_cn", {
      reason: { code: "end-unconfirmed-cause", detail: "Timeout waiting response (waited for 3f)" },
    })).toContain("打印机未确认本次打印任务结束：Timeout waiting response (waited for 3f)");
  });

  it("reproduces the stored English recovery text and leaves unknown text untouched", () => {
    expect(printFailureText("en", { reason: { code: "previous-unconfirmed" } })).toBe(PRINT_RECOVERY_MESSAGE);
    expect(printFailureText("en", { reason: { code: "page-unconfirmed" } })).toBe(D11_PAGE_RECOVERY_MESSAGE);

    const unknown = "SDK rejected packet 0x1f: CRC mismatch";
    expect(printFailureText("zh_cn", { detail: unknown })).toBe(unknown);
    expect(printFailureText("en", { detail: unknown })).toBe(unknown);
    expect(printFailureText("zh_cn", undefined)).toBe("");
  });
});
