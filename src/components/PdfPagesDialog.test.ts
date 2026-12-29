// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import PdfPagesDialog from "./PdfPagesDialog.svelte";
import { pdfImportText } from "$/locale/pdf_import";
import { FileUtils } from "$/utils/file_utils";
import {
  PdfImportError,
  PdfRenderCancelledError,
  type PdfPageSession,
} from "$/utils/pdf_import";

const pdfMock = vi.hoisted(() => ({ openPdfSession: vi.fn() }));

vi.mock("$/utils/pdf_import", async importOriginal => {
  const actual = await importOriginal<typeof import("$/utils/pdf_import")>();
  return { ...actual, openPdfSession: pdfMock.openPdfSession };
});

type Locale = "zh_cn" | "en";
let component: ReturnType<typeof mount> | undefined;

afterEach(() => {
  if (component) unmount(component);
  component = undefined;
  document.body.innerHTML = "";
  pdfMock.openPdfSession.mockReset();
  vi.restoreAllMocks();
});

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

const file = (name = "sample.pdf") => ({
  name,
  size: 1024,
  type: "application/pdf",
  arrayBuffer: async () => new ArrayBuffer(8),
}) as unknown as File;

type FakePage = { width: number; height: number };
type RenderRecord = { page: number; width: number; height: number; canvas: HTMLCanvasElement };

function fakeSession(
  options: {
    numPages?: number;
    pages?: Record<number, FakePage>;
    name?: string;
    closed?: () => void;
  } = {},
) {
  const numPages = options.numPages ?? 2;
  const pages: Record<number, FakePage> = options.pages ?? {
    1: { width: 480, height: 192 },
    2: { width: 480, height: 192 },
  };
  const renders: RenderRecord[] = [];
  const sizeOf = (page: number) => pages[page] ?? { width: 480, height: 192 };
  const session = {
    file: file(options.name ?? "sample.pdf"),
    numPages,
    getPageSize: vi.fn(async (page: number, opts?: { signal?: AbortSignal }) => {
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      return { ...sizeOf(page) };
    }),
    renderPageCanvas: vi.fn(async (page: number, width: number, opts?: { signal?: AbortSignal }) => {
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      const size = sizeOf(page);
      const height = Math.ceil(size.height * (width / size.width));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      renders.push({ page, width, height, canvas });
      return canvas;
    }),
    renderPageToCanvas: vi.fn(async (
      page: number,
      canvas: HTMLCanvasElement,
      width: number,
      opts?: { signal?: AbortSignal },
    ) => {
      if (opts?.signal?.aborted) throw new PdfRenderCancelledError();
      const size = sizeOf(page);
      const height = Math.ceil(size.height * (width / size.width));
      canvas.width = width;
      canvas.height = height;
      renders.push({ page, width, height, canvas });
      return { width, height };
    }),
    loadPageImage: vi.fn(),
    close: vi.fn(async () => { options.closed?.(); }),
  };
  return { session: session as unknown as PdfPageSession, raw: session, renders };
}

function mountDialog(
  locale: Locale = "zh_cn",
  options: {
    labelWidth?: number;
    epoch?: number;
    onInsert?: (session: PdfPageSession, pages: number[], epoch: number, signal: AbortSignal, mode?: "layers" | "pages") => Promise<void>;
  } = {},
) {
  const onClose = vi.fn<() => void>();
  const onInsert = vi.fn(options.onInsert ?? (async () => {}));
  const props = {
    open: true,
    labels: pdfImportText[locale],
    labelWidth: options.labelWidth ?? 240,
    getDocumentEpoch: () => options.epoch ?? 0,
    onClose,
    onInsert,
  };
  component = mount(PdfPagesDialog, { target: document.body, props });
  flushSync();
  return { onClose, onInsert, props };
}

const dialog = () => document.querySelector<HTMLElement>("[data-pdf-pages-dialog]")!;
const chooseButton = () => dialog().querySelector<HTMLButtonElement>(".pdf-pages-choose")!;
const insertButton = () => dialog().querySelector<HTMLButtonElement>(".pdf-pages-insert")!;
const cancelButton = () => dialog().querySelector<HTMLButtonElement>(".pdf-pages-cancel")!;
const rangeInput = () => dialog().querySelector<HTMLInputElement>("#pdf-page-range")!;
const previewFrame = () => dialog().querySelector<HTMLElement>("[data-pdf-preview-page]")!;
const thumbItem = (page: number) => dialog().querySelector<HTMLElement>(`[data-pdf-page="${page}"]`)!;
const keydown = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });

async function chooseFile(name = "sample.pdf") {
  const picked = file(name);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([picked] as unknown as FileList);
  chooseButton().click();
  await settle();
  return picked;
}

async function waitReady() {
  await vi.waitFor(() => expect(dialog().querySelector(".pages-layout")).toBeTruthy());
  await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
  await settle();
}

describe.each(["zh_cn", "en"] as const)("PDF pages dialog in %s", (locale) => {
  const labels = pdfImportText[locale];

  it("shows localized controls, focuses the file picker and renders page 2 as the current preview", async () => {
    const { session, renders } = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    const { onInsert } = mountDialog(locale);
    await settle();

    expect(dialog().getAttribute("role")).toBe("dialog");
    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(dialog().getAttribute("lang")).toBe(labels.lang);
    expect(document.getElementById("pdf-pages-title")?.textContent).toBe(labels.title);
    expect(dialog().textContent).toContain(labels.noFileTitle);
    expect(dialog().querySelector(".empty")?.textContent?.trim()).toBe(labels.noFileTitle);
    expect(dialog().querySelector(".empty p")).toBeNull();
    expect(dialog().textContent).toContain(labels.stageNote);
    expect(chooseButton().textContent).toBe(labels.chooseFile);
    expect(insertButton().disabled).toBe(true);
    expect(document.activeElement).toBe(chooseButton());

    const picked = await chooseFile("two-blocks.pdf");
    await waitReady();
    expect(pdfMock.openPdfSession).toHaveBeenCalledWith(picked);
    expect(dialog().textContent).toContain(labels.pageCount(2));
    expect(previewFrame().dataset.pdfPreviewPage).toBe("1");
    expect(previewFrame().querySelector("canvas")?.width).toBe(240);
    expect(renders.some(render => render.page === 1 && render.width === 240)).toBe(true);
    expect(dialog().querySelectorAll("[data-pdf-page]")).toHaveLength(2);
    expect(rangeInput().value).toBe("1");
    expect(insertButton().disabled).toBe(false);

    // Page 2 navigation updates the preview and its aria page label.
    dialog().querySelector<HTMLButtonElement>(`[aria-label="${labels.nextPage}"]`)!.click();
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
    expect(renders.some(render => render.page === 2)).toBe(true);
    expect(previewFrame().querySelector("canvas")?.width).toBe(240);
    expect(dialog().textContent).toContain(labels.currentPage(2, 2));

    // Single page selection: "select current page" then insert only page 2.
    const selectCurrent = [...dialog().querySelectorAll<HTMLButtonElement>(".selection-actions button")]
      .find(button => button.textContent === labels.selectCurrent)!;
    selectCurrent.click();
    await settle();
    expect(rangeInput().value).toBe("2");
    expect(dialog().textContent).toContain(labels.selectionSummary("2", 1));
    insertButton().click();
    await settle();
    expect(onInsert).toHaveBeenCalledTimes(1);
    const [insertSession, pages, epoch, signal] = onInsert.mock.calls[0];
    expect(insertSession).toBe(session);
    expect(pages).toEqual([2]);
    expect(epoch).toBe(0);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it.each(["layers", "pages"])("keeps %s insertion errors with the actions until file replacement", async mode => {
    const rejected = fakeSession({ name: "receipt-40x2000.pdf" }).session;
    const valid = fakeSession().session;
    pdfMock.openPdfSession.mockResolvedValueOnce(rejected).mockResolvedValueOnce(valid);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { onClose, onInsert } = mountDialog(locale, {
      onInsert: async session => {
        if (session === rejected) throw new PdfImportError("dimensions", session.file.name, "too tall", undefined, 1);
      },
    });
    await chooseFile(rejected.file.name);
    await waitReady();
    dialog().querySelector<HTMLInputElement>(`input[name="pdf-output-mode"][value="${mode}"]`)!.click();
    await settle();
    insertButton().focus();
    insertButton().click();
    await settle();

    const error = dialog().querySelector(".insert-error");
    expect(error?.textContent).toBe(labels.dimensions(rejected.file.name, 1));
    expect(error?.closest(".body")).toBeNull();
    expect(error?.closest("footer")).toBe(insertButton().closest("footer"));
    expect(error?.getAttribute("role")).toBe("alert");
    expect(insertButton().getAttribute("aria-describedby")).toBe(error?.id);
    expect(document.activeElement).toBe(insertButton());
    expect(insertButton().disabled).toBe(false);
    expect(cancelButton().disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();

    await chooseFile(valid.file.name);
    await waitReady();
    expect(dialog().querySelector(".insert-error")).toBeNull();
    expect(insertButton().hasAttribute("aria-describedby")).toBe(false);
    insertButton().click();
    await settle();
    expect(onInsert.mock.calls.map(call => call[4] ?? "layers")).toEqual([mode, mode]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers paged output including a single second page and explains reopening without the original PDF", async () => {
    const { session } = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    const { onInsert } = mountDialog(locale);
    await settle();
    await chooseFile("two-pages.pdf");
    await waitReady();
    const pagesRadio = dialog().querySelector<HTMLInputElement>(
      'input[name="pdf-output-mode"][value="pages"]',
    )!;
    pagesRadio.click();
    await settle();
    expect(dialog().querySelector("[data-pdf-output-mode]")?.getAttribute("data-pdf-output-mode"))
      .toBe("pages");
    expect(dialog().textContent).toContain(labels.pagesStageNote);
    expect(dialog().textContent).toContain(labels.outputModePages);
    if (locale === "zh_cn") expect(labels.pagesStageNote).toContain("保存后，重新打开标签无需原 PDF 文件。");
    else expect(labels.pagesStageNote).toContain("After saving, you can reopen the label without the original PDF.");
    expect(insertButton().textContent).toContain(labels.insertPages(1));

    dialog().querySelector<HTMLButtonElement>(`[aria-label="${labels.nextPage}"]`)!.click();
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
    const selectCurrent = [...dialog().querySelectorAll<HTMLButtonElement>(".selection-actions button")]
      .find(button => button.textContent === labels.selectCurrent)!;
    selectCurrent.click();
    await settle();
    expect(insertButton().textContent).toContain(labels.insertPages(1));
    insertButton().click();
    await settle();
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert.mock.calls[0].slice(0, 2)).toEqual([session, [2]]);
    expect(onInsert.mock.calls[0][4]).toBe("pages");

    // Switching back to ordinary layer insertion restores the layer note.
    dialog().querySelector<HTMLInputElement>('input[name="pdf-output-mode"][value="layers"]')!.click();
    await settle();
    expect(dialog().textContent).toContain(labels.stageNote);
    expect(insertButton().textContent).toContain(labels.insert(1));
  });

  it("keeps the range and selection visible for a label capacity failure", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session } = fakeSession({ name: "large.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    mountDialog(locale, {
      onInsert: async () => {
        throw new PdfImportError("label-limit", "large.pdf", "too large for the label JSON");
      },
    });
    await settle();
    await chooseFile("large.pdf");
    await waitReady();
    rangeInput().value = "1-2";
    rangeInput().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    insertButton().click();
    await vi.waitFor(() => expect(dialog().querySelector(".insert-error")).toBeTruthy());
    expect(dialog().querySelector(".insert-error")?.textContent)
      .toBe(labels["label-limit"]("large.pdf"));
    expect(dialog().querySelector(".insert-error")?.textContent).toContain("16 MB");
    expect(dialog().querySelector(".insert-error")?.textContent)
      .toContain(locale === "zh_cn" ? "未更改" : "not changed");
    expect(rangeInput().value).toBe("1-2");
    expect(dialog().textContent).toContain(labels.selectionSummary("1-2", 2));
    expect(insertButton().disabled).toBe(false);
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(consoleError).toHaveBeenCalled();
  });

  it("validates range input, keeps source order and blocks invalid confirmation", async () => {
    const { session } = fakeSession({ numPages: 3, pages: {
      1: { width: 480, height: 192 },
      2: { width: 480, height: 192 },
      3: { width: 480, height: 192 },
    } });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    const { onInsert } = mountDialog(locale);
    await settle();
    await chooseFile("three-pages.pdf");
    await waitReady();

    const input = rangeInput();
    input.value = "3,1-2";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(dialog().textContent).toContain(labels.selectionSummary("1-3", 3));
    expect(insertButton().disabled).toBe(false);

    input.value = "3-2";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(dialog().querySelector(".range-error")?.textContent).toBe(labels.rangeErrors.order);
    expect(insertButton().disabled).toBe(true);
    insertButton().click();
    expect(onInsert).not.toHaveBeenCalled();

    input.value = "4";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(dialog().querySelector(".range-error")?.textContent).toBe(labels.rangeErrors.range(4, 3));

    input.value = "abc";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(dialog().querySelector(".range-error")?.textContent).toBe(labels.rangeErrors.format);
    expect(insertButton().disabled).toBe(true);

    input.value = "2,3";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(rangeInput().value).toBe("2,3");
    expect(insertButton().disabled).toBe(false);
    // Ticking a thumbnail keeps the field in sync and preserves source order.
    const third = thumbItem(3).querySelector<HTMLInputElement>("input[type=checkbox]")!;
    third.checked = false;
    third.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(rangeInput().value).toBe("2");
    const second = thumbItem(2).querySelector<HTMLInputElement>("input[type=checkbox]")!;
    second.checked = false;
    second.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(input.value).toBe("");
    expect(dialog().textContent).toContain(labels.selectionEmpty);
    expect(insertButton().disabled).toBe(true);
  });

  it("closes on Escape or backdrop, keeps editor keys out and wraps Tab", async () => {
    const { onClose } = mountDialog(locale);
    await settle();
    const windowKeys: string[] = [];
    const onWindowKeydown = (event: KeyboardEvent) => windowKeys.push(event.key);
    window.addEventListener("keydown", onWindowKeydown);
    try {
      chooseButton().dispatchEvent(keydown("Delete"));
      chooseButton().dispatchEvent(keydown("z", { ctrlKey: true }));
      expect(windowKeys).toEqual([]);
      expect(onClose).not.toHaveBeenCalled();

      const close = dialog().querySelector<HTMLButtonElement>(".pdf-pages-close")!;
      close.focus();
      // Tabbing backwards from the first focusable control wraps to the last.
      close.dispatchEvent(keydown("Tab", { shiftKey: true }));
      expect(document.activeElement).toBe(cancelButton());
      cancelButton().dispatchEvent(keydown("Tab"));
      expect(document.activeElement).toBe(close);
      expect(windowKeys).toEqual([]);

      close.dispatchEvent(keydown("Escape"));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(windowKeys).toEqual([]);
      dialog().click();
      expect(onClose).toHaveBeenCalledTimes(1);
      document.querySelector<HTMLElement>(".pdf-pages-backdrop")!.click();
      expect(onClose).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("keydown", onWindowKeydown);
    }
  });
});

describe("PDF pages dialog races and errors", () => {
  const zh = pdfImportText.zh_cn;

  it("shows localized file failures without enabling insertion, then accepts another file", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    pdfMock.openPdfSession
      .mockRejectedValueOnce(new PdfImportError("expanded", "bomb.pdf", "too expanded"))
      .mockResolvedValueOnce(fakeSession().session);
    mountDialog("zh_cn");
    await settle();
    await chooseFile("bomb.pdf");
    await vi.waitFor(() => expect(dialog().querySelector(".file-error")).toBeTruthy());
    expect(dialog().querySelector(".file-error")?.textContent)
      .toBe(zh.expanded("bomb.pdf"));
    expect(insertButton().disabled).toBe(true);
    expect(dialog().querySelector(".preview-canvas")).toBeNull();

    await chooseFile("good.pdf");
    await waitReady();
    expect(dialog().querySelector(".file-error")).toBeNull();
    expect(insertButton().disabled).toBe(false);
    expect(consoleError).toHaveBeenCalled();
  });

  it("ignores a late failure of a replaced file and closes the stale session", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let rejectFirst!: (error: unknown) => void;
    const first = new Promise<PdfPageSession>((_resolve, reject) => { rejectFirst = reject; });
    const secondSession = fakeSession({ name: "second.pdf" }).session;
    pdfMock.openPdfSession
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(secondSession);
    mountDialog("en");
    await settle();
    await chooseFile("first.pdf");
    expect(dialog().querySelector(".status")?.textContent).toBe(pdfImportText.en.loading);
    await chooseFile("second.pdf");
    await waitReady();
    expect(dialog().textContent).toContain("second.pdf");

    rejectFirst(new PdfImportError("decode", "first.pdf", "damaged"));
    await settle();
    expect(dialog().querySelector(".file-error")).toBeNull();
    expect(dialog().textContent).toContain("second.pdf");
    expect((secondSession as unknown as { close: ReturnType<typeof vi.fn> }).close).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("closes a session that resolves after the dialog was cancelled", async () => {
    let resolveSession!: (session: PdfPageSession) => void;
    const pending = new Promise<PdfPageSession>(resolve => { resolveSession = resolve; });
    pdfMock.openPdfSession.mockReturnValueOnce(pending);
    const { onClose } = mountDialog("zh_cn");
    await settle();
    await chooseFile("late.pdf");
    cancelButton().click();
    expect(onClose).toHaveBeenCalledTimes(1);
    const late = fakeSession({ name: "late.pdf" });
    resolveSession(late.session);
    await settle();
    expect(late.raw.close).toHaveBeenCalledTimes(1);
    expect(dialog().querySelector(".preview-canvas")).toBeNull();
  });

  it("aborts an in-progress insertion when cancelled and ignores its late failure", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, renders } = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    let rejectInsert!: (error: unknown) => void;
    let insertedSignal: AbortSignal | undefined;
    const { onClose } = mountDialog("zh_cn", {
      onInsert: (_session, _pages, _epoch, signal) => {
        insertedSignal = signal;
        return new Promise<void>((_resolve, reject) => { rejectInsert = reject; });
      },
    });
    await settle();
    await chooseFile("slow-insert.pdf");
    await waitReady();
    insertButton().click();
    await vi.waitFor(() => expect(insertButton().textContent).toBe(zh.inserting));
    expect(insertButton().disabled).toBe(true);
    expect(rangeInput().disabled).toBe(true);
    expect(insertedSignal?.aborted).toBe(false);

    cancelButton().click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(insertedSignal?.aborted).toBe(true);
    rejectInsert(new PdfImportError("decode", "slow-insert.pdf", "late", undefined, 1));
    await settle();
    expect(consoleError).not.toHaveBeenCalled();
    expect(dialog().querySelector(".insert-error")).toBeNull();
    expect(renders.some(render => render.page === 2)).toBe(true);
  });

  it("keeps the original dialog selection and shows a page-numbered insertion failure", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session } = fakeSession();
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    const { onInsert } = mountDialog("zh_cn", {
      onInsert: async () => {
        throw new PdfImportError("decode", "bad-page.pdf", "damaged", undefined, 2);
      },
    });
    await settle();
    await chooseFile("bad-page.pdf");
    await waitReady();
    rangeInput().value = "1-2";
    rangeInput().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    insertButton().click();
    await vi.waitFor(() => expect(dialog().querySelector(".insert-error")).toBeTruthy());
    expect(dialog().querySelector(".insert-error")?.textContent)
      .toBe(zh.decode("bad-page.pdf", 2));
    expect(onInsert).toHaveBeenCalledWith(session, [1, 2], 0, expect.any(AbortSignal));
    expect(insertButton().disabled).toBe(false);
    expect(consoleError).toHaveBeenCalled();
  });

  it("ignores a late preview failure from the page that was left", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, raw } = fakeSession();
    let rejectFirst!: (error: unknown) => void;
    const firstPreview = new Promise<HTMLCanvasElement>((_resolve, reject) => { rejectFirst = reject; });
    raw.renderPageCanvas.mockImplementation((page: number, width: number) => {
      if (page === 1) return firstPreview;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = 96;
      return Promise.resolve(canvas);
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    mountDialog("zh_cn");
    await settle();
    await chooseFile("late-preview.pdf");
    await vi.waitFor(() => expect(dialog().querySelector(".pages-layout")).toBeTruthy());
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("loading"));
    dialog().querySelector<HTMLButtonElement>(`[aria-label="${zh.nextPage}"]`)!.click();
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
    const shown = previewFrame().querySelector("canvas");
    expect(shown).toBeTruthy();

    rejectFirst(new PdfImportError("decode", "late-preview.pdf", "late failure", undefined, 1));
    await settle();
    expect(previewFrame().dataset.pdfPreviewState).toBe("ready");
    expect(dialog().querySelector(".preview-error")).toBeNull();
    expect(previewFrame().querySelector("canvas")).toBe(shown);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("keeps the current file usable when a second file picker is cancelled", async () => {
    const first = fakeSession({ name: "first.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(first.session);
    mountDialog("en");
    await settle();
    await chooseFile("first.pdf");
    await waitReady();
    const pick = vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([] as unknown as FileList);
    const before = pdfMock.openPdfSession.mock.calls.length;
    chooseButton().click();
    await settle();
    expect(pick).toHaveBeenCalled();
    expect(pdfMock.openPdfSession).toHaveBeenCalledTimes(before);
    expect(dialog().textContent).toContain("first.pdf");
    expect(dialog().querySelector(".preview-canvas")).toBeTruthy();
    expect(first.raw.close).not.toHaveBeenCalled();
  });

  it("separates thumbnail rendering from preview and reports a damaged page in preview", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, raw } = fakeSession();
    raw.renderPageCanvas.mockImplementationOnce(async () => {
      throw new PdfImportError("decode", "preview.pdf", "damaged", undefined, 1);
    });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    mountDialog("en");
    await settle();
    await chooseFile("preview.pdf");
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("error"));
    expect(dialog().querySelector(".preview-error")?.textContent)
      .toBe(pdfImportText.en.decode("preview.pdf", 1));
    expect(insertButton().disabled).toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
  });
  it("closes the previous session and clears its preview when switching files", async () => {
    const first = fakeSession({ name: "first.pdf" });
    const second = fakeSession({ name: "second.pdf" });
    let resolveSecond!: (session: PdfPageSession) => void;
    const secondOpen = new Promise<PdfPageSession>(resolve => { resolveSecond = resolve; });
    pdfMock.openPdfSession
      .mockResolvedValueOnce(first.session)
      .mockReturnValueOnce(secondOpen);
    mountDialog("en");
    await settle();
    await chooseFile("first.pdf");
    await waitReady();
    expect(previewFrame().querySelector("canvas")).toBeTruthy();

    const picked = file("second.pdf");
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([picked] as unknown as FileList);
    chooseButton().click();
    await settle();
    await vi.waitFor(() => expect(dialog().textContent).toContain("second.pdf"));
    expect(first.raw.close).toHaveBeenCalledTimes(1);
    expect(dialog().querySelector(".preview-canvas")).toBeNull();
    expect(dialog().querySelector(".status")?.textContent).toBe(pdfImportText.en.loading);
    resolveSecond(second.session);
    await waitReady();
    expect(second.raw.close).not.toHaveBeenCalled();
    expect(previewFrame().dataset.pdfPreviewState).toBe("ready");
    expect(second.raw.renderPageCanvas).toHaveBeenCalled();
  });

  it("keeps focus inside the dialog when reaching the last page disables Next", async () => {
    const { session } = fakeSession({ numPages: 2 });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    const { onClose } = mountDialog("en");
    await settle();
    await chooseFile("last-page.pdf");
    await waitReady();
    const next = dialog().querySelector<HTMLButtonElement>(
      `[aria-label="${pdfImportText.en.nextPage}"]`,
    )!;
    next.focus();
    next.click();
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewPage).toBe("2"));
    await vi.waitFor(() => expect(previewFrame().dataset.pdfPreviewState).toBe("ready"));
    await settle();
    expect(next.disabled).toBe(true);
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect((document.activeElement as HTMLButtonElement).disabled).toBe(false);
    (document.activeElement as HTMLElement).dispatchEvent(keydown("Escape"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Escape working from the body and restores focus after a failed insertion", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session } = fakeSession({ name: "bad-page.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    const { onClose } = mountDialog("en", {
      onInsert: async () => {
        throw new PdfImportError("decode", "bad-page.pdf", "damaged", undefined, 2);
      },
    });
    await settle();
    await chooseFile("bad-page.pdf");
    await waitReady();
    insertButton().focus();
    insertButton().click();
    await vi.waitFor(() => expect(dialog().querySelector(".insert-error")).toBeTruthy());
    expect(dialog().querySelector(".insert-error")?.textContent)
      .toBe(pdfImportText.en.decode("bad-page.pdf", 2));
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    expect(consoleError).toHaveBeenCalled();

    // Simulate focus dropping to the body, then a direct Escape key press.
    (document.activeElement as HTMLElement).blur();
    document.body.focus();
    document.body.dispatchEvent(keydown("Escape"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reserves a stable thumbnail frame for all 40 pages and renders only nearby pages", async () => {
    const { session, raw } = fakeSession({ numPages: 40, name: "forty.pdf" });
    pdfMock.openPdfSession.mockResolvedValueOnce(session);
    mountDialog("en");
    await settle();
    await chooseFile("forty.pdf");
    await waitReady();
    const frames = [...dialog().querySelectorAll<HTMLElement>(".thumb-frame")];
    expect(frames).toHaveLength(40);
    for (const item of dialog().querySelectorAll<HTMLElement>("[data-pdf-page]")) {
      expect(item.querySelector(".thumb-frame")).toBeTruthy();
      expect(item.querySelector(".thumb-frame canvas[data-pdf-thumb]")).toBeTruthy();
    }
    expect(dialog().querySelector<HTMLCanvasElement>('[data-pdf-thumb="40"]')?.width).toBe(0);
    expect(raw.renderPageToCanvas.mock.calls.length).toBeLessThan(40);
  });
});
