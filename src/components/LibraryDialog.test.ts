// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, tick } from "svelte";
import { createClassComponent } from "svelte/legacy";
import { fromStore, get, writable } from "svelte/store";
import LibraryDialog, { type LibraryImportResult } from "./LibraryDialog.svelte";
import {
  libraryText,
  type LibraryBackupFailure,
  type LibraryBackupResult,
} from "$/locale/library";
import { fileExportMessage, webSaveFailedMessage, type ExportSubject } from "$/locale/file_export";
import { subscribeDownloadStarted, subscribeWebSaveFailed } from "$/utils/download_notice";
import { FileUtils } from "$/utils/file_utils";
import { ImportFileError } from "$/utils/import_safety";
import { LibraryProblemError, type LibraryProblem } from "$/utils/library_problems";
import type { DesktopExportOutcome } from "$/utils/file_export";
import { LocalStoragePersistence, type LoadedLabelTemplate } from "$/utils/persistence";
import type { ArchiveTarget } from "$/utils/persistence";
import type { ExportedLabelTemplate } from "$/types";
import { appConfig, setSavedLabelsSortMode } from "$/utils/app_config_store";

type DialogLabels = typeof libraryText.en | typeof libraryText.zh_cn;

type MountOptions = {
  labels?: DialogLabels;
  batchAvailable?: boolean;
  currentTitle?: string;
  currentTitleIsAutomatic?: boolean;
  hasDefault?: boolean;
  embeddableFontCount?: number;
  onSetDefault?: (csv: boolean, fonts: boolean, confirmedRaw?: string) => boolean | Promise<boolean>;
  onRemoveDefault?: () => boolean | Promise<boolean>;
  onConfirmDelete?: (template: LoadedLabelTemplate) => Promise<boolean>;
  onLoad?: (template: ExportedLabelTemplate) => boolean | Promise<boolean>;
  onBackup?: (template: LoadedLabelTemplate) =>
    LibraryBackupResult | null | Promise<LibraryBackupResult | null>;
  onExport?: (includeCsv: boolean, includeFonts: boolean) =>
    void | DesktopExportOutcome | Promise<void | DesktopExportOutcome>;
  onExportPng?: () => void | DesktopExportOutcome | Promise<void | DesktopExportOutcome>;
  onCopyLink?: (
    includeCsv: boolean,
    includeFonts: boolean,
    isActive: () => boolean,
  ) => Promise<
    | { status: "copied" }
    | { status: "cancelled" }
    | { status: "superseded" }
    | { status: "failed"; problem: LibraryProblem }
  >;
  onImport?: () => void | Promise<LibraryImportResult | void>;
  linkedArchive?: ArchiveTarget;
};

let mounted: ReturnType<typeof createClassComponent> | undefined;

const settle = async () => {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
};

const template = (title: string | undefined, timestamp: number, extra: Partial<ExportedLabelTemplate> = {}): ExportedLabelTemplate => ({
  canvas: { version: "7.0.0", objects: [] },
  label: { printDirection: "left", dpmm: 8, size: { width: 400, height: 240 } },
  ...(title ? { title } : {}),
  timestamp,
  ...extra,
});

const seed = (labels: ExportedLabelTemplate[]) => {
  const result = LocalStoragePersistence.saveLabels(labels);
  expect(result).toEqual({ zodErrors: [], otherErrors: [] });
};

const mountDialog = (options: MountOptions = {}) => {
  const open = fromStore(writable(true));
  mounted = createClassComponent({
    component: LibraryDialog,
    target: document.body,
    props: {
      get open() { return open.current; },
      set open(value) { open.current = value; },
      batchAvailable: options.batchAvailable ?? true,
      currentTitle: options.currentTitle ?? "Untitled",
      currentTitleIsAutomatic: options.currentTitleIsAutomatic ?? true,
      embeddableFontCount: options.embeddableFontCount ?? 0,
      hasDefault: options.hasDefault ?? false,
      labels: options.labels ?? libraryText.zh_cn,
      batchRowCount: 3,
      linkedArchive: options.linkedArchive,
      onReadDefault: async () => options.hasDefault ? "old" : null,
      onSetDefault: options.onSetDefault ?? (() => true),
      onRemoveDefault: options.onRemoveDefault ?? (() => true),
      onConfirmDelete: options.onConfirmDelete ?? (async () => true),
      onLoad: options.onLoad ?? (() => true),
      onBackup: options.onBackup ?? (() => null),
      onExport: options.onExport ?? (() => {}),
      onExportPng: options.onExportPng ?? (() => {}),
      onCopyLink: options.onCopyLink ?? (async () => ({ status: "copied" as const })),
      onImport: options.onImport ?? (() => {}),
    },
  });
  flushSync();
  return { open };
};

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const heading = () => document.querySelector<HTMLElement>(".dlg-head b")!;
const closeButton = () => document.querySelector<HTMLButtonElement>(".dlg-head .x")!;
const includeBoxes = () => [...document.querySelectorAll<HTMLInputElement>(".attachment-dialog .include input")];
const confirmChoice = async () => {
  document.querySelector<HTMLButtonElement>(".attachment-dialog .primary")!.click();
  await settle();
};
const exportTrigger = () => document.querySelector<HTMLButtonElement>(".export-trigger")!;
const openExport = async () => {
  exportTrigger().click();
  await settle();
};
const chooseExport = async (text: string) => {
  await openExport();
  moreItem(text).click();
  await settle();
};
const ioButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".io-row .btn")]
    .find(button => button.textContent?.trim().startsWith(text))!;
const moreTrigger = () => document.querySelector<HTMLButtonElement>(".io-row .more-trigger")!;
const moreMenu = () => document.querySelector<HTMLElement>(".library-more-menu");
const moreItems = () =>
  [...document.querySelectorAll<HTMLButtonElement>(".library-more-menu [role=\"menuitem\"]")];
const moreItem = (text: string) =>
  moreItems().find(button => button.textContent?.trim() === text)!;
const openMore = async () => {
  if (moreTrigger().getAttribute("aria-expanded") !== "true") {
    moreTrigger().click();
    await settle();
  }
};
const clickMore = async (text: string) => {
  await openMore();
  const button = moreItem(text);
  expect(button, text).toBeTruthy();
  expect(button.disabled).toBe(false);
  button.click();
  await settle();
};
const clickIo = async (text: string) => {
  const direct = ioButton(text);
  if (direct) direct.click();
  else await clickMore(text);
  await settle();
};
const cards = () => [...document.querySelectorAll<HTMLElement>(".dialog .card")];
const cardTitles = () => cards().map(card => card.querySelector(".info b")!.textContent);
const sortSelect = () => document.querySelector<HTMLSelectElement>(".sort-row select")!;
const chooseSort = (value: string) => {
  const select = sortSelect();
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
};
const notice = () => document.querySelector<HTMLElement>(".dialog .notice");
const error = () => document.querySelector<HTMLElement>(".dialog .error");
const usage = () => document.querySelector<HTMLElement>(".dialog .usage")!;
const replaceButtons = () =>
  [...document.querySelectorAll<HTMLButtonElement>(".dialog .card .replace")];


beforeEach(() => {
  localStorage.clear();
  // The config store is shared by the whole test file; clear any order left
  // by the previous case without leaving a stored preference behind.
  appConfig.update((config) => ({ ...config, savedLabelsSortMode: undefined }));
  document.body.innerHTML = "";
});

afterEach(() => {
  mounted?.$destroy();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("LibraryDialog", () => {
  it("uses one import button and reports the detected content in the active language", async () => {
    const onImport = vi.fn<() => Promise<LibraryImportResult | void>>()
      .mockResolvedValueOnce({ kind: "paper" })
      .mockResolvedValueOnce({ kind: "list", count: 1 })
      .mockResolvedValueOnce({ kind: "list", count: 0 })
      .mockResolvedValueOnce(undefined);
    mountDialog({ onImport });
    await settle();
    const { zh_cn: zh, en } = libraryText;
    const toolbar = () => [...document.querySelectorAll(".io-row button")].map(b => b.textContent?.trim());
    expect(toolbar()).toEqual([zh.importLabel, zh.exportCurrent, zh.moreActions]);
    expect(ioButton(zh.importLabel).title).toBe(zh.importHint);
    await clickIo(zh.importLabel);
    expect(onImport).toHaveBeenCalledWith();
    expect(notice()?.textContent).toContain(zh.paperImported);
    mounted!.$set({ labels: en });
    await settle();
    expect(toolbar()).toEqual([en.importLabel, en.exportCurrent, en.moreActions]);
    expect(ioButton(en.importLabel).title).toBe(en.importHint);
    expect(notice()?.textContent).toContain(en.paperImported);
    await clickIo(en.importLabel);
    expect(notice()?.textContent).toContain(en.listImported(1));
    await clickIo(en.importLabel);
    expect(notice()?.textContent).toContain(en.listImported(0));
    await clickIo(en.importLabel);
    expect(notice()).toBeNull();
    expect(onImport.mock.calls).toEqual([[], [], [], []]);
  });

  it("renders the Simplified Chinese library window and accessible controls", async () => {
    mountDialog({ embeddableFontCount: 2, hasDefault: true });
    await settle();

    const zh = libraryText.zh_cn;
    expect(dialog()).toBeTruthy();
    expect(dialog()!.getAttribute("aria-modal")).toBe("true");
    expect(dialog()!.getAttribute("aria-label")).toBe(zh.title);
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(heading().textContent).toBe(zh.title);
    expect(closeButton().getAttribute("aria-label")).toBe(zh.close);
    expect(closeButton().getAttribute("title")).toBeNull();
    expect(closeButton().querySelector('svg[data-hugeicon="close"][aria-hidden="true"]')).toBeTruthy();
    expect(document.querySelector(".save-row, .btn.save, .name, .link-hint, .include")).toBeNull();
    expect(document.querySelector(".default-badge")?.textContent).toBe(zh.defaultBadge);
    expect(ioButton(zh.importLabel)).toBeTruthy();
    expect(ioButton(zh.exportCurrent)).toBeTruthy();
    expect(ioButton(zh.moreActions)).toBeTruthy();
    expect(ioButton(zh.exportJson)).toBeUndefined();
    expect(ioButton(zh.copyLink)).toBeUndefined();
    expect(ioButton(zh.exportAll)).toBeUndefined();
    expect(document.querySelector(".default-set")).toBeNull();
    expect(moreMenu()).toBeNull();
    const trigger = moreTrigger();
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-controls")).toBeNull();
    await openMore();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe("library-more-menu");
    expect(moreMenu()?.getAttribute("role")).toBe("menu");
    expect(moreMenu()?.getAttribute("aria-label")).toBe(zh.moreActions);
    expect(moreItems().map(item => item.textContent?.trim())).toEqual([
      zh.setDefault, zh.removeDefault, zh.exportAll,
    ]);
    expect(moreItems().every(item => item.getAttribute("role") === "menuitem")).toBe(true);
    expect(document.activeElement).toBe(moreItem(zh.setDefault));
    expect(moreItems().every(item => item.getAttribute("tabindex") === "-1")).toBe(true);
    expect(document.querySelector(".empty")?.textContent).toBe(zh.empty);
    await chooseExport(zh.exportJson);
    expect(includeBoxes()).toHaveLength(2);
    expect(document.querySelector(".include")?.textContent).toContain(zh.includeBatch(3));
    expect(document.querySelectorAll(".include")[1]?.textContent).toContain(zh.includeFonts(2));
  });

  it("renders the English empty state without unavailable fonts", async () => {
    mountDialog({ labels: libraryText.en, embeddableFontCount: 0 });
    await settle();

    const en = libraryText.en;
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(heading().textContent).toBe("Library");
    expect(document.querySelector(".empty")?.textContent).toBe(en.empty);
    expect(ioButton(en.exportCurrent)).toBeTruthy();
    expect(ioButton(en.importLabel)).toBeTruthy();
    expect(ioButton(en.moreActions)).toBeTruthy();
    await openMore();
    expect(moreItem(en.setDefault)).toBeTruthy();
    expect(moreItem(en.exportAll)).toBeTruthy();
    expect(moreItem(en.removeDefault)).toBeUndefined();
    await openExport();
    expect(moreItem(en.exportJson)).toBeTruthy();
    expect(moreItem(en.exportPng)).toBeTruthy();
    moreItem(en.copyLink).click();
    await settle();
    expect(document.querySelector(".link-hint")?.textContent).toBe(en.linkHint);
    expect(includeBoxes()).toHaveLength(1);
  });

  it.each([true, false])("uses title provenance in the attachment dialog (automatic %s)", async automatic => {
    mountDialog({ currentTitle: "Untitled", currentTitleIsAutomatic: automatic });
    await chooseExport(libraryText.zh_cn.copyLink);
    expect(document.querySelector(".choice-body bdi")?.textContent).toBe(automatic ? libraryText.zh_cn.untitled : "Untitled");
  });

  function observeCards() {
    const observed = new Map<Element, (visible: boolean) => void>();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(node: Element) {
        observed.set(node, visible => this.callback([{ isIntersecting: visible }]));
      }
      disconnect() {}
    });
    return observed;
  }

  it("redraws visible cards only, without changing stored data or the copy passed to open", async () => {
    const observed = observeCards();
    const thumbnailBase64 = "data:image/png;base64,AAAA";
    seed([template("A", 200, { thumbnailBase64 }), template("B", 100, { thumbnailBase64 })]);
    const initial = LocalStoragePersistence.loadLabels();
    const render = vi.spyOn(FileUtils, "libraryThumbnail").mockImplementation(async copy => {
      copy.label.size.width = 1;
      return "data:image/png;base64,BBBB";
    });
    const onLoad = vi.fn(() => false);
    mountDialog({ onLoad });
    await settle();
    const [first, second] = cards().map(card => card.querySelector("img")!);
    expect(render).not.toHaveBeenCalled();
    observed.get(first)!(true);
    await settle();
    expect(render).toHaveBeenCalledOnce();
    expect(first.src).toBe("data:image/png;base64,BBBB");
    expect(second.src).toBe(thumbnailBase64);
    expect(LocalStoragePersistence.loadLabels()).toEqual(initial);
    first.parentElement!.click();
    await settle();
    expect(onLoad).toHaveBeenCalledWith(expect.objectContaining({
      title: "A", thumbnailBase64, label: expect.objectContaining({ size: { width: 400, height: 240 } }),
    }));
  });

  it("keeps the stored image after a redraw failure and discards work on close", async () => {
    const observed = observeCards();
    const thumbnailBase64 = "data:image/png;base64,AAAA";
    seed(["A", "B", "C"].map((name, i) => template(name, 300 - i, { thumbnailBase64 })));
    let resolve!: (src: string) => void;
    const render = vi.spyOn(FileUtils, "libraryThumbnail")
      .mockRejectedValueOnce(new Error("cannot draw"))
      .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    mountDialog();
    await settle();
    const images = cards().map(card => card.querySelector("img")!);
    for (const image of images) observed.get(image)!(true);
    await settle();
    expect(render).toHaveBeenCalledTimes(2);
    closeButton().click();
    await settle();
    expect(dialog()).toBeNull();
    resolve("data:image/png;base64,BBBB");
    await settle();
    expect(render).toHaveBeenCalledTimes(2);
    for (const image of images) expect(image.src).toBe(thumbnailBase64);
  });

  it("keeps a card usable and localized when an embedded thumbnail cannot be decoded", async () => {
    const title = "主要入口 · " + "Long archive name ".repeat(6);
    const thumbnailBase64 = "data:image/png;base64,iVBORw0KGgo=";
    seed([template(title, 200, { thumbnailBase64 })]);
    const onLoad = vi.fn(() => false);
    mountDialog({ onLoad });
    await settle();
    const card = cards()[0];
    const image = card.querySelector<HTMLImageElement>("img")!;
    const open = card.querySelector<HTMLButtonElement>(".thumb")!;
    expect(card.querySelector(".info b")?.getAttribute("title")).toBe(title);
    expect(dialog()!.querySelector(".attachments, input, .replace")).toBeNull();
    expect(dialog()!.querySelector(".body .card")).toBe(card);
    image.dispatchEvent(new Event("error"));
    expect(image.hidden).toBe(true);
    expect(card.querySelector(".nothumb")?.textContent).toBe(libraryText.zh_cn.noPreview);
    expect(open.getAttribute("aria-label")).toBe(libraryText.zh_cn.loadAria(title));
    open.click();
    await settle();
    expect(onLoad).toHaveBeenCalledWith(expect.objectContaining({ title, thumbnailBase64 }));
  });

  it("keeps employee titles and shows localized card status and accessible names", async () => {
    seed([
      template("车间标签 A-17", 200, {
        csv: { data: "sku\nA" },
        fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
      }),
      template(undefined, 100),
    ]);
    mountDialog();
    await settle();

    const zh = libraryText.zh_cn;
    const card = cards().find(node => node.textContent?.includes("车间标签 A-17"))!;
    expect(card).toBeTruthy();
    expect(card.querySelector(".info b")?.textContent).toBe("车间标签 A-17");
    expect(card.querySelector(".batch")?.textContent).toBe(zh.batchData);
    expect(card.querySelector(".fonts")?.textContent).toBe(zh.fontCount(1));
    expect(card.querySelector(".thumb")?.getAttribute("aria-label")).toBe(zh.loadAria("车间标签 A-17"));
    expect(card.querySelector(".del")?.getAttribute("aria-label")).toBe(zh.deleteAria("车间标签 A-17"));
    expect(card.querySelector(".backup")?.textContent).toBe(zh.backup);
    expect(card.querySelector(".nothumb")?.textContent).toBe(zh.noPreview);

    const untitled = cards().find(node => node !== card)!;
    expect(untitled.querySelector(".info b")?.textContent).toBe(zh.untitled);
    expect(untitled.querySelector(".thumb")?.getAttribute("aria-label")).toBe(zh.loadAria(zh.untitled));

    mounted!.$set({ labels: libraryText.en });
    await settle();
    const en = libraryText.en;
    const translatedCard = cards().find(node => node.textContent?.includes("车间标签 A-17"))!;
    expect(translatedCard.querySelector(".info b")?.textContent).toBe("车间标签 A-17");
    expect(translatedCard.querySelector(".batch")?.textContent).toBe(en.batchData);
    expect(translatedCard.querySelector(".fonts")?.textContent).toBe(en.fontCount(1));
    expect(translatedCard.querySelector(".thumb")?.getAttribute("aria-label"))
      .toBe(en.loadAria("车间标签 A-17"));
    expect(translatedCard.querySelector(".del")?.getAttribute("aria-label"))
      .toBe(en.deleteAria("车间标签 A-17"));
    const translatedUntitled = cards().find(node => node !== translatedCard)!;
    expect(translatedUntitled.querySelector(".info b")?.textContent).toBe(en.untitled);
  });

  it("re-renders a displayed notice on language change without repeating the write", async () => {
    const onSetDefault = vi.fn(() => true);
    mountDialog({ onSetDefault });
    await settle();

    await clickMore(libraryText.zh_cn.setDefault);
    includeBoxes()[0].click();
    await confirmChoice();
    expect(onSetDefault).toHaveBeenCalledWith(true, false, undefined);
    expect(notice()?.textContent).toBe(libraryText.zh_cn.notice("default-set"));

    const loadLabels = vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated");
    mounted!.$set({ labels: libraryText.en });
    await settle();

    expect(notice()?.textContent).toBe(libraryText.en.notice("default-set"));
    expect(loadLabels).not.toHaveBeenCalled();
    expect(onSetDefault).toHaveBeenCalledOnce();
  });

  it("re-renders a callback failure with its raw diagnostic on language change", async () => {
    const detail = "QuotaExceededError: storage full";
    mountDialog({
      onExport: () => {
        throw new LibraryProblemError("diagnostic", { code: "save-failed", detail });
      },
    });
    await settle();

    await chooseExport(libraryText.zh_cn.exportJson);
    await confirmChoice();
    await settle();
    expect(error()?.textContent).toBe(libraryText.zh_cn.problem({ code: "save-failed", detail }));

    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(error()?.textContent).toBe(libraryText.en.problem({ code: "save-failed", detail }));
  });

  it("re-renders migration warnings in place when the language changes", async () => {
    const warnings = [
      { code: "coordination-unavailable" as const },
      { code: "unsupported-raster-size" as const, count: 2 },
    ];
    vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated").mockResolvedValue({
      labels: [],
      migrationWarnings: warnings,
    });
    mountDialog();
    await settle();
    expect(notice()?.textContent?.replace(/\s+/g, " ").trim())
      .toBe(warnings.map(warning => libraryText.zh_cn.warning(warning)).join(" "));

    const loadLabels = vi.mocked(LocalStoragePersistence.loadLabelsCoordinated);
    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(notice()?.textContent?.replace(/\s+/g, " ").trim())
      .toBe(warnings.map(warning => libraryText.en.warning(warning)).join(" "));
    expect(loadLabels).toHaveBeenCalledOnce();
  });

  it("localizes an import file rejection while keeping the picked name", async () => {
    mountDialog({
      onImport: () => {
        throw new ImportFileError("Only json allowed", {
          code: "wrong-extension",
          name: "车间数据.txt",
          expected: ".json",
        });
      },
    });
    await settle();

    await clickIo(libraryText.zh_cn.importLabel);
    expect(error()?.textContent).toContain("车间数据.txt");
    expect(error()?.textContent).toContain(".json");
    expect(error()?.textContent).toMatch(/无法导入标签/);

    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(error()?.textContent).toContain("车间数据.txt");
    expect(error()?.textContent).toMatch(/Could not import the label/);
  });

  it("keeps a native read error's name and message in both languages", async () => {
    mountDialog({
      onImport: () => {
        throw new DOMException("fixture diagnostic 127", "NotReadableError");
      },
    });
    await settle();

    await clickIo(libraryText.zh_cn.importLabel);
    expect(error()?.textContent).toContain("NotReadableError: fixture diagnostic 127");
    expect(error()?.textContent).toMatch(/无法导入标签/);

    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(error()?.textContent).toContain("NotReadableError: fixture diagnostic 127");
    expect(error()?.textContent).toMatch(/Could not import the label/);
  });

  it("renders the copy-link notice in the live language", async () => {
    mountDialog();
    await settle();
    await chooseExport(libraryText.zh_cn.copyLink);
    await confirmChoice();
    expect(notice()?.textContent).toBe(libraryText.zh_cn.notice("link-copied"));

    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(notice()?.textContent).toBe(libraryText.en.notice("link-copied"));
  });

  it("has no save action on Enter and cannot replace a different archive", async () => {
    seed([template("A", 100), template("B", 200)]);
    const before = LocalStoragePersistence.loadLabels();
    mountDialog({ embeddableFontCount: 2 });
    await settle();
    const save = vi.spyOn(LocalStoragePersistence, "saveLabels");
    const replace = vi.spyOn(LocalStoragePersistence, "replaceLabel");
    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(replaceButtons()).toHaveLength(0);
    expect(document.querySelector(".save-row, .btn.save, .attachments, .link-hint")).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(LocalStoragePersistence.loadLabels()).toEqual(before);
  });

  it("keeps selected attachments when a pending save refreshes the list", async () => {
    mountDialog();
    await chooseExport(libraryText.zh_cn.exportJson);
    includeBoxes()[0].click();
    seed([template("Saved", 100)]);
    mounted!.$set({ archiveRevision: 1 });
    await settle();
    expect(cardTitles()).toEqual(["Saved"]);
    expect(includeBoxes()[0].checked).toBe(true);
  });

  it("follows the current document name when a save finishes without changing selections", async () => {
    mountDialog();
    await chooseExport(libraryText.zh_cn.copyLink);
    includeBoxes()[0].click();
    mounted!.$set({ currentTitle: "审核样稿一", currentTitleIsAutomatic: false });
    await settle();
    expect(document.querySelector(".choice-body bdi")?.textContent).toBe("审核样稿一");
    expect(includeBoxes()[0].checked).toBe(true);
  });

  it("drops the previous choice when a document switches", async () => {
    const onCopyLink = vi.fn();
    mountDialog({ onCopyLink });
    await chooseExport(libraryText.zh_cn.copyLink);
    includeBoxes()[0].click();
    mounted!.$set({ documentIdentity: 2 });
    await settle();
    expect(document.querySelector(".attachment-dialog")).toBeNull();
    expect(onCopyLink).not.toHaveBeenCalled();
    await chooseExport(libraryText.zh_cn.copyLink);
    expect(includeBoxes()[0].checked).toBe(false);
  });

  it("deletes a card through the stored record and refreshes the list", async () => {
    seed([template("To delete", 300)]);
    let decide!: (confirm: boolean) => void;
    const prompt = vi.fn(() => new Promise<boolean>(resolve => { decide = resolve; }));
    mountDialog({ onConfirmDelete: prompt });
    await settle();
    expect(cards()).toHaveLength(1);

    const original = LocalStoragePersistence.deleteLabel.bind(LocalStoragePersistence);
    const remove = vi.spyOn(LocalStoragePersistence, "deleteLabel")
      .mockImplementation((id, raw) => original(id, raw));
    document.querySelector<HTMLButtonElement>(".card .del")!.click();
    await settle();
    expect(prompt).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalled();
    const [stored] = LocalStoragePersistence.loadLabels();
    expect(stored.title).toBe("To delete");
    decide(true);
    await settle();
    expect(remove).toHaveBeenCalledWith(stored.id, stored.storageRaw);
    expect(remove).toHaveBeenCalledOnce();
    expect(cards()).toHaveLength(0);
  });

  it.each(["write", "refresh"])("keeps the new form and its own feedback when a prior deletion has a %s error", async failure => {
    seed([template("Original", 300)]);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const remove = LocalStoragePersistence.deleteLabel.bind(LocalStoragePersistence);
    vi.spyOn(LocalStoragePersistence, "deleteLabel").mockImplementationOnce(async (id, raw) => {
      await gate;
      if (failure === "write") throw new Error("refused");
      return remove(id, raw);
    });
    mountDialog({ embeddableFontCount: 1, onExport: () => { throw new Error("newer save"); } });
    await settle();
    document.querySelector<HTMLButtonElement>(".card .del")!.click();
    await settle();
    closeButton().click();
    await settle();
    mounted!.$set({ open: true, labels: libraryText.en });
    await settle();
    await chooseExport(libraryText.en.exportJson);
    await confirmChoice();
    expect(error()?.textContent).toContain("newer save");
    await chooseExport(libraryText.en.copyLink);
    for (const box of includeBoxes()) box.click();
    includeBoxes()[0].focus();
    if (failure === "refresh") {
      vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated").mockRejectedValueOnce(new Error("list refused"));
    }
    release();
    await settle();
    const alerts = [...document.querySelectorAll(".dialog .alerts [role=alert]")].map(el => el.textContent);
    expect(alerts).toHaveLength(2);
    expect(alerts.some(text => text?.includes("newer save"))).toBe(true);
    const delayed = alerts.find(text => text?.includes("Original"));
    expect(delayed).toContain(failure === "write" ? "could not be deleted" : libraryText.en.deletedBeforeRefreshError);
    expect(delayed).toContain("refused");
    expect(includeBoxes().map(box => box.checked)).toEqual([true, true]);
    expect(document.activeElement).toBe(includeBoxes()[0]);
  });

  it("carries a committed deletion through a superseded list read only until the library recovers", async () => {
    seed([template("To delete", 300), template("Kept", 200)]);
    mountDialog();
    await settle();
    let finish!: () => void;
    const read = vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated")
      .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ labels: [] }); }))
      .mockRejectedValueOnce(new Error("reopened read"));
    document.querySelector<HTMLButtonElement>(".card .del")!.click();
    await settle();
    expect(read).toHaveBeenCalledOnce();
    expect(LocalStoragePersistence.loadLabels().map(row => row.title)).toEqual(["Kept"]);
    closeButton().click();
    await settle();
    mounted!.$set({ open: true });
    await settle();
    finish();
    await settle();
    expect(error()?.textContent).toContain(libraryText.zh_cn.deletedBeforeRefreshError);
    expect(error()?.textContent).toContain("reopened read");
    expect(document.querySelector(".library-modal .empty")).toBeNull();
    moreTrigger().focus();
    read.mockRejectedValueOnce(new Error("still unavailable"));
    mounted!.$set({ archiveRevision: 1 });
    await settle();
    expect(document.querySelectorAll(".dialog .alerts [role=alert]")).toHaveLength(1);
    expect(error()?.textContent).toContain("still unavailable");
    expect(document.activeElement).toBe(moreTrigger());
    mounted!.$set({ archiveRevision: 2 });
    await settle();
    expect(error()).toBeNull();
    expect(cardTitles()).toEqual(["Kept"]);
    read.mockRejectedValueOnce(new Error("unrelated read"));
    mounted!.$set({ archiveRevision: 3 });
    await settle();
    expect(error()?.textContent).toContain("unrelated read");
    expect(error()?.textContent).not.toContain(libraryText.zh_cn.deletedBeforeRefreshError);
  });

  it("exports the freshly read stored library and reports unreadable records", async () => {
    seed([template("Archive A", 1001)]);
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson")
      .mockReturnValue({ status: "downloaded" } as const);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mountDialog();
      await settle();
      expect(cards()).toHaveLength(1);

      // Records added after the card list was rendered still belong to the
      // whole library; the export must read storage again, not reuse cards.
      seed([template("Archive B", 1002)]);
      localStorage.setItem("saved_label_broken", "{not json");

      await clickMore(libraryText.zh_cn.exportAll);

      expect(saveAll).toHaveBeenCalledOnce();
      const exported = saveAll.mock.calls[0][0];
      expect(exported.map((item) => item.title)).toEqual(["Archive A", "Archive B"]);
      expect(notice()?.textContent).toBe(libraryText.zh_cn.exportAllDone(2, 1));
      expect(localStorage.getItem("saved_label_broken")).toBe("{not json");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("does not write a whole-library file when no stored label is readable", async () => {
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson")
      .mockReturnValue({ status: "downloaded" } as const);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      localStorage.setItem("saved_label_broken", "{not json");
      mountDialog();
      await settle();

      await clickMore(libraryText.zh_cn.exportAll);

      expect(saveAll).not.toHaveBeenCalled();
      expect(notice()?.textContent).toBe(libraryText.zh_cn.exportAllEmpty(1));
      expect(localStorage.getItem("saved_label_broken")).toBe("{not json");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("shows a whole-library native result in the live language with valid and skipped counts", async () => {
    seed([template("Archive A", 1001)]);
    localStorage.setItem("saved_label_broken", "{not json");
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson")
      .mockResolvedValue({ status: "shared" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mountDialog();
      await settle();
      await clickMore(libraryText.zh_cn.exportAll);
      expect(saveAll).toHaveBeenCalledOnce();
      expect(notice()?.textContent).toBe(fileExportMessage("zh_cn", { status: "shared" }, {
        kind: "all-labels", count: 1, skipped: 1,
      }));

      mounted!.$set({ labels: libraryText.en });
      await settle();
      expect(notice()?.textContent).toBe(fileExportMessage("en", { status: "shared" }, {
        kind: "all-labels", count: 1, skipped: 1,
      }));
    } finally {
      consoleError.mockRestore();
    }
  });


  it("sorts by the stored four-mode preference and updates the view from the selector", async () => {
    setSavedLabelsSortMode("title_asc");
    seed([
      template("Bravo", 100),
      template("Alpha", 200),
      template("Charlie", 300),
    ]);
    mountDialog();
    await settle();

    expect(sortSelect().value).toBe("title_asc");
    expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie"]);
    expect([...sortSelect().options].map(option => option.textContent)).toEqual([
      libraryText.zh_cn.sortDateDesc,
      libraryText.zh_cn.sortDateAsc,
      libraryText.zh_cn.sortTitleAsc,
      libraryText.zh_cn.sortTitleDesc,
    ]);
    expect(sortSelect().getAttribute("aria-label")).toBe(libraryText.zh_cn.sortAria);

    chooseSort("date_desc");
    await settle();
    expect(cardTitles()).toEqual(["Charlie", "Alpha", "Bravo"]);
    expect(JSON.parse(localStorage.getItem("config")!).savedLabelsSortMode).toBe("date_desc");

    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(sortSelect().getAttribute("aria-label")).toBe(libraryText.en.sortAria);
    expect(sortSelect().selectedOptions[0].textContent).toBe(libraryText.en.sortDateDesc);

    chooseSort("date_asc");
    await settle();
    expect(cardTitles()).toEqual(["Bravo", "Alpha", "Charlie"]);
    chooseSort("title_desc");
    await settle();
    expect(cardTitles()).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(get(appConfig).savedLabelsSortMode).toBe("title_desc");

    // Closing and opening the library again keeps the stored mode and order.
    mounted!.$destroy();
    mounted = undefined;
    mountDialog({ labels: libraryText.en });
    await settle();
    expect(sortSelect().value).toBe("title_desc");
    expect(cardTitles()).toEqual(["Charlie", "Bravo", "Alpha"]);
  });

  it("keeps sorted card actions on the actual stored record and version guard", async () => {
    setSavedLabelsSortMode("title_asc");
    seed([
      template("Bravo", 100),
      template("Alpha", 200),
      template("Charlie", 300),
    ]);
    const stored = await LocalStoragePersistence.loadLabelsCoordinated();
    const byTitle = new Map(stored.labels.map(label => [label.title, label] as const));
    const onLoad = vi.fn((_template: ExportedLabelTemplate) => false);
    const onBackup = vi.fn((_template: LoadedLabelTemplate) => null);
    const originalDelete = LocalStoragePersistence.deleteLabel.bind(LocalStoragePersistence);
    const remove = vi.spyOn(LocalStoragePersistence, "deleteLabel")
      .mockImplementation((id, raw) => originalDelete(id, raw));
    mountDialog({ onLoad, onBackup });
    await settle();
    expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie"]);

    const alphaCard = cards().find(card => card.textContent?.includes("Alpha"))!;
    alphaCard.querySelector<HTMLButtonElement>(".backup")!.click();
    await settle();
    expect(onBackup).toHaveBeenCalledOnce();
    expect(onBackup.mock.calls[0][0].id).toBe(byTitle.get("Alpha")!.id);
    expect(onBackup.mock.calls[0][0].storageRaw).toBe(byTitle.get("Alpha")!.storageRaw);

    const bravoCard = cards().find(card => card.textContent?.includes("Bravo"))!;
    bravoCard.querySelector<HTMLButtonElement>(".del")!.click();
    await settle();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove.mock.calls[0][0]).toBe(byTitle.get("Bravo")!.id);
    expect(remove.mock.calls[0][1]).toBe(byTitle.get("Bravo")!.storageRaw);
    expect(cardTitles()).toEqual(["Alpha", "Charlie"]);

    const charlieCard = cards().find(card => card.textContent?.includes("Charlie"))!;
    charlieCard.querySelector<HTMLButtonElement>(".thumb")!.click();
    await settle();
    expect(onLoad).toHaveBeenCalledOnce();
    expect(onLoad.mock.calls[0][0].id).toBe(byTitle.get("Charlie")!.id);
  });

  it("keeps the selected order after a save refresh and a whole-library export", async () => {
    setSavedLabelsSortMode("title_asc");
    seed([
      template("Bravo", 100),
      template("Alpha", 200),
      template("Charlie", 300),
    ]);
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson")
      .mockReturnValue({ status: "downloaded" } as const);
    mountDialog();
    await settle();
    expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie"]);

    seed([template("Delta", 50)]);
    mounted!.$set({ archiveRevision: 1 });
    await settle();
    expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie", "Delta"]);

    await clickMore(libraryText.zh_cn.exportAll);
    expect(saveAll).toHaveBeenCalledOnce();
    // The whole-library file keeps the stored record order; sorting is only
    // the view in this window and must not rearrange archive data.
    expect(saveAll.mock.calls[0][0].map(label => label.title)).toEqual([
      "Bravo",
      "Alpha",
      "Charlie",
      "Delta",
    ]);
    expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie", "Delta"]);
  });

  it("shows the actual storage usage and refreshes it after save, replace and delete", async () => {
    seed([template("Alpha", 100)]);
    const usedSpace = vi.spyOn(LocalStoragePersistence, "usedSpace");
    mountDialog();
    await settle();

    const zh = libraryText.zh_cn;
    expect(usage().textContent).toBe(zh.usedSpace(LocalStoragePersistence.usedSpace()));
    expect(usedSpace).toHaveBeenCalled();

    const beforeSave = usedSpace.mock.calls.length;
    seed([template("Beta", 200)]);
    mounted!.$set({ archiveRevision: 1 });
    await settle();
    expect(cardTitles()).toEqual(["Beta", "Alpha"]);
    expect(usedSpace.mock.calls.length).toBeGreaterThan(beforeSave);
    expect(usage().textContent).toBe(zh.usedSpace(LocalStoragePersistence.usedSpace()));

    const beforeReplace = usedSpace.mock.calls.length;
    const alpha = LocalStoragePersistence.loadLabels().find(row => row.title === "Alpha")!;
    localStorage.setItem(alpha.id, JSON.stringify(template("Alpha replaced", 150)));
    mounted!.$set({ archiveRevision: 2 });
    await settle();
    expect(usedSpace.mock.calls.length).toBeGreaterThan(beforeReplace);
    expect(cardTitles()).toEqual(["Beta", "Alpha replaced"]);

    const beforeDelete = usedSpace.mock.calls.length;
    cards().find(card => card.textContent?.includes("Beta"))!
      .querySelector<HTMLButtonElement>(".del")!.click();
    await settle();
    expect(usedSpace.mock.calls.length).toBeGreaterThan(beforeDelete);
    expect(usage().textContent).toBe(zh.usedSpace(LocalStoragePersistence.usedSpace()));
    usedSpace.mockRestore();
  });

  it.each(["Twin", undefined])("keeps the target of a backup after a language change (%s)", async title => {
    seed([template(title, 200)]);
    const onBackup = vi.fn(() => null);
    mountDialog({ onBackup });
    await settle();
    mounted!.$set({ labels: libraryText.en });
    await settle();
    const backup = document.querySelector<HTMLButtonElement>(".backup")!;
    expect(backup.getAttribute("aria-label")).toBe(libraryText.en.backupAria(title ?? libraryText.en.untitled));
    backup.click();
    await settle();
    expect(onBackup).toHaveBeenCalledOnce();
    expect(onBackup).toHaveBeenCalledWith(LocalStoragePersistence.loadLabels()[0]);
    expect(replaceButtons()).toHaveLength(0);
  });

  it("keeps the library usable when the storage usage cannot be read", async () => {
    seed([template("Alpha", 100)]);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const usedSpace = vi.spyOn(LocalStoragePersistence, "usedSpace").mockImplementation(() => {
      throw new Error("ReadDenied");
    });
    mountDialog({ embeddableFontCount: 2 });
    await settle();

    const zh = libraryText.zh_cn;
    expect(usage().textContent).toBe(zh.usedSpaceUnavailable);
    expect(cards()).toHaveLength(1);
    expect(exportTrigger().disabled).toBe(false);
    expect(ioButton(zh.importLabel)).toBeTruthy();
    await openExport();
    expect(moreItem(zh.exportPng)).toBeTruthy();

    expect(moreItem(zh.exportJson)).toBeTruthy();
    await openMore();
    expect(moreItem(zh.exportAll)).toBeTruthy();

    exportTrigger().click();
    await settle();
    expect(cards()).toHaveLength(1);
    expect(usage().textContent).toBe(zh.usedSpaceUnavailable);

    usedSpace.mockRestore();
    consoleError.mockRestore();
  });

  it("targets the clicked archive by id and saved bytes and names its title and time", async () => {
    seed([template("Twin", 100), template("Twin", 200)]);
    const loaded = (await LocalStoragePersistence.loadLabelsCoordinated()).labels;
    const byTimestamp = new Map(loaded.map(label => [label.timestamp, label] as const));
    const onBackup = vi.fn((_target: LoadedLabelTemplate) => null);
    mountDialog({ onBackup, batchAvailable: true, embeddableFontCount: 2 });
    await settle();
    expect(cardTitles()).toEqual(["Twin", "Twin"]);
    expect(replaceButtons()).toHaveLength(0);
    for (const [index, stamp] of [200, 100].entries()) {
      const card = cards()[index];
      expect(card.querySelectorAll("button")).toHaveLength(3);
      card.querySelector<HTMLButtonElement>(".backup")!.click();
      await settle();
      expect(onBackup.mock.calls[index][0]).toEqual(byTimestamp.get(stamp));
    }
    expect(notice()).toBeNull();
    expect(error()).toBeNull();
  });

  it("refreshes a changed backup target without overwriting it", async () => {
    seed([template("Original", 200)]);
    const [target] = LocalStoragePersistence.loadLabels();
    mountDialog({ onBackup: () => ({ status: "changed" }) });
    await settle();
    const raw = JSON.stringify(template("External", 300));
    localStorage.setItem(target.id, raw);
    document.querySelector<HTMLButtonElement>(".backup")!.click();
    await settle();
    expect(error()?.textContent).toBe(libraryText.zh_cn.backupChanged);
    expect(cardTitles()).toEqual(["External"]);
    expect(localStorage.getItem(target.id)).toBe(raw);
  });

  it("confirms the exact existing default alongside the attachment choice", async () => {
    const onSetDefault = vi.fn(() => true);
    mountDialog({ hasDefault: true, onSetDefault });
    await clickMore(libraryText.zh_cn.setDefault);
    expect(document.querySelector(".attachment-dialog .primary")?.textContent.trim()).toBe(libraryText.zh_cn.overwriteDefault);
    expect(onSetDefault).not.toHaveBeenCalled();
    await confirmChoice();
    expect(onSetDefault).toHaveBeenCalledExactlyOnceWith(false, false, "old");
  });

  it("keeps the chosen order for this page and explains a failed preference write", async () => {
    seed([
      template("Bravo", 100),
      template("Alpha", 200),
      template("Charlie", 300),
    ]);
    mountDialog();
    await settle();
    expect(cardTitles()).toEqual(["Charlie", "Alpha", "Bravo"]);

    const originalSaveObject = LocalStoragePersistence.saveObject.bind(LocalStoragePersistence);
    const saveObject = vi.spyOn(LocalStoragePersistence, "saveObject").mockImplementation(
      (key: string, data: unknown) => {
        if (key === "config") {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        }
        return originalSaveObject(key, data);
      },
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      chooseSort("title_asc");
      await settle();
      expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie"]);
      expect(notice()?.textContent).toBe(libraryText.zh_cn.sortSaveFailed);
      expect(get(appConfig).savedLabelsSortMode).toBeUndefined();

      mounted!.$set({ labels: libraryText.en });
      await settle();
      expect(notice()?.textContent).toBe(libraryText.en.sortSaveFailed);
    } finally {
      saveObject.mockRestore();
      consoleError.mockRestore();
    }
  });
});


describe("LibraryDialog more actions", () => {
  const key = (name: string) => new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });

  it.each([[false, false], [true, false], [false, true], [true, true]])(
    "exports current JSON with available data %s and fonts %s when selected",
    async (batch, fonts) => {
      const onExport = vi.fn();
      mountDialog({ batchAvailable: batch, embeddableFontCount: fonts ? 1 : 0, onExport });
      await settle();
      await chooseExport(libraryText.zh_cn.exportJson);
      expect(includeBoxes()).toHaveLength(Number(batch) + Number(fonts));
      for (const box of includeBoxes()) {
        expect(box.checked).toBe(false);
        box.click();
      }
      if (batch || fonts) await confirmChoice();
      expect(document.querySelector(".attachment-dialog")).toBeNull();
      expect(onExport).toHaveBeenCalledWith(batch, fonts);
    },
  );

  it("isolates export, copy and default selections and restores focus on Escape", async () => {
    const onExport = vi.fn();
    const onCopyLink = vi.fn(async () => ({ status: "copied" as const }));
    mountDialog({ embeddableFontCount: 2, onExport, onCopyLink });
    const zh = libraryText.zh_cn;
    await openMore();
    await openExport();
    expect(moreMenu()?.closest('[role="dialog"]')).toBe(dialog());
    expect(moreMenu()?.closest(".body")).toBeNull();
    expect(moreItems().map(item => item.textContent.trim())).toEqual([zh.exportJson, zh.exportPng, zh.copyLink]);
    moreItem(zh.exportJson).click();
    await settle();
    includeBoxes().forEach(box => box.click());
    await confirmChoice();
    expect(onExport).toHaveBeenCalledWith(true, true);
    expect(document.activeElement).toBe(exportTrigger());
    await chooseExport(zh.copyLink);
    expect(document.querySelector(".link-hint")?.textContent).toBe(zh.linkHint);
    expect(includeBoxes().map(box => box.checked)).toEqual([false, false]);
    includeBoxes()[0].click();
    window.dispatchEvent(key("Escape"));
    await settle();
    expect(onCopyLink).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(exportTrigger());
    await chooseExport(zh.copyLink);
    expect(includeBoxes()[0].checked).toBe(false);
    includeBoxes().forEach(box => box.click());
    await confirmChoice();
    expect(onCopyLink).toHaveBeenCalledWith(true, true, expect.any(Function));
    expect(notice()?.textContent).toBe(zh.notice("link-copied"));
    await clickMore(zh.setDefault);
    expect(includeBoxes().map(box => box.checked)).toEqual([false, false]);
  });

  it.each([false, true])("keeps every menu item and keyboard focus in the library modal (default: %s)", async hasDefault => {
    mountDialog({ hasDefault });
    await settle();
    const modal = dialog()!;
    const trigger = moreTrigger();
    expect(modal.getAttribute("aria-modal")).toBe("true");
    expect(modal.contains(trigger)).toBe(true);
    trigger.focus();
    trigger.dispatchEvent(key("ArrowDown"));
    await settle();
    const menu = moreMenu()!;
    expect(trigger.getAttribute("aria-controls")).toBe(menu.id);
    expect(modal.contains(menu)).toBe(true);
    expect(menu.closest(".body")).toBeNull();
    const items = moreItems();
    expect(items).toHaveLength(hasDefault ? 3 : 2);
    for (const item of items) {
      expect(document.activeElement).toBe(item);
      expect(item.closest('[role="dialog"]')).toBe(modal);
      item.dispatchEvent(key("ArrowDown"));
    }
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(key("Escape"));
    await settle();
    expect(document.activeElement).toBe(trigger);
    expect(dialog()).toBe(modal);
  });

  it("supports keyboard navigation, Escape, Tab and outside dismissal with trigger focus", async () => {
    mountDialog({ embeddableFontCount: 2, hasDefault: true });
    await settle();
    const trigger = moreTrigger();
    trigger.focus();
    trigger.dispatchEvent(key("ArrowDown"));
    await settle();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const items = moreItems();
    expect(items.map(item => item.dataset.libraryMore)).toEqual([
      "set-default", "remove-default", "export-all",
    ]);
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(key("ArrowDown"));
    expect(document.activeElement).toBe(items[1]);
    items[1].dispatchEvent(key("End"));
    expect(document.activeElement).toBe(items[2]);
    items[2].dispatchEvent(key("ArrowDown"));
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(key("ArrowUp"));
    expect(document.activeElement).toBe(items[2]);
    items[2].dispatchEvent(key("Home"));
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(key("Escape"));
    await settle();
    expect(moreMenu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    trigger.dispatchEvent(key("ArrowUp"));
    await settle();
    expect(document.activeElement).toBe(moreItems()[2]);
    document.activeElement!.dispatchEvent(key("Tab"));
    await settle();
    expect(moreMenu()).toBeNull();
    expect(document.activeElement).toBe(trigger);

    trigger.click();
    await settle();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(moreMenu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps busy and disabled states for direct PNG and grouped actions", async () => {
    seed([template("Archive", 100)]);
    let releasePng!: (value: { status: "downloaded" }) => void;
    let releaseCopy!: (value: { status: "copied" }) => void;
    let releaseDefault!: (value: boolean) => void;
    let releaseExportAll!: (value: { status: "downloaded" }) => void;
    const onExportPng = vi.fn(() => new Promise<{ status: "downloaded" }>(resolve => { releasePng = resolve; }));
    const onCopyLink = vi.fn(() => new Promise<{ status: "copied" }>(resolve => { releaseCopy = resolve; }));
    const onSetDefault = vi.fn(() => new Promise<boolean>(resolve => { releaseDefault = resolve; }));
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson")
      .mockImplementation(() => new Promise<{ status: "downloaded" }>(resolve => { releaseExportAll = resolve; }));
    const zh = libraryText.zh_cn;
    mountDialog({ hasDefault: true, onExportPng, onCopyLink, onSetDefault });
    await settle();

    await chooseExport(zh.exportPng);
    await openExport();
    const png = moreItem(zh.exportPng);
    await settle();
    expect(png.disabled).toBe(true);
    expect(png.getAttribute("aria-busy")).toBe("true");
    releasePng({ status: "downloaded" });
    await settle();
    expect(png.disabled).toBe(false);
    expect(png.getAttribute("aria-busy")).toBe("false");

    moreItem(zh.copyLink).click();
    await settle();
    await confirmChoice();
    await openExport();
    expect(moreItem(zh.copyLink).disabled).toBe(true);
    expect(moreItem(zh.copyLink).getAttribute("aria-busy")).toBe("true");
    releaseCopy({ status: "copied" });
    await settle();
    expect(moreItem(zh.copyLink).disabled).toBe(false);
    expect(moreItem(zh.copyLink).getAttribute("aria-busy")).toBe("false");

    await clickMore(zh.setDefault);
    await confirmChoice();
    await openMore();
    expect(moreItem(zh.setDefault).disabled).toBe(true);
    expect(moreItem(zh.setDefault).getAttribute("aria-busy")).toBe("true");
    expect(moreItem(zh.removeDefault).disabled).toBe(true);
    releaseDefault(true);
    await settle();
    expect(moreItem(zh.setDefault).disabled).toBe(false);
    expect(moreItem(zh.removeDefault).disabled).toBe(false);

    moreItem(zh.exportAll).click();
    await vi.waitFor(() => expect(saveAll).toHaveBeenCalledOnce());
    await openMore();
    expect(moreItem(zh.exportAll).disabled).toBe(true);
    expect(moreItem(zh.exportAll).getAttribute("aria-busy")).toBe("true");
    releaseExportAll({ status: "downloaded" });
    await settle();
    expect(moreItem(zh.exportAll).disabled).toBe(false);
    expect(moreItem(zh.exportAll).getAttribute("aria-busy")).toBe("false");
  });

  it("renders moved action failures in the live language and keeps the alert discoverable", async () => {
    const detail = "quota detail 42";
    mountDialog({
      onSetDefault: () => {
        throw new LibraryProblemError("diagnostic", { code: "default-save-failed", detail });
      },
    });
    await settle();
    await clickMore(libraryText.zh_cn.setDefault);
    await confirmChoice();
    expect(error()?.getAttribute("role")).toBe("alert");
    expect(error()?.textContent).toBe(libraryText.zh_cn.problem({ code: "default-save-failed", detail }));
    expect(document.activeElement).toBe(document.querySelector(".dialog .body"));
    mounted!.$set({ labels: libraryText.en });
    await settle();
    expect(error()?.textContent).toBe(libraryText.en.problem({ code: "default-save-failed", detail }));
  });

  it("wraps card metadata between entries while keeping a font count together", () => {
    const source = readFileSync("src/components/LibraryDialog.svelte", "utf8");
    expect(source).toMatch(/\.info\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(source).toMatch(/\.info span\.fonts\s*\{[^}]*white-space:\s*nowrap/);
    expect(libraryText.en.fontCount(12)).toBe("12 FONTS");
  });

  it("keeps the fixed more menu inside the viewport without dialog clipping", async () => {
    const source = readFileSync("src/components/LibraryDialog.svelte", "utf8");
    const style = source.slice(source.indexOf("<style>"), source.lastIndexOf("</style>"));
    expect(style).toMatch(/\.library-more-menu\s*\{[^}]*position:\s*fixed/s);
    expect(style).toMatch(/\.library-more-menu\s*\{[^}]*z-index:\s*90/s);
    expect(style).toMatch(/\.library-more-menu\s*\{[^}]*max-width:\s*calc\(100vw - 12px\)/s);
    expect(style).toMatch(/\.library-more-menu\s*\{[^}]*max-height:\s*calc\(100dvh - 12px\)/s);
    expect(style).toMatch(/\.library-more-menu\s*\{[^}]*overflow-y:\s*auto/s);

    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    try {
      mountDialog();
      await settle();
      await openMore();
      const menu = moreMenu()!;
      const trigger = moreTrigger();
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
        left: 800, top: 500, right: 890, bottom: 532, width: 90, height: 32,
        x: 800, y: 500, toJSON: () => ({}),
      } as DOMRect);
      Object.defineProperty(menu, "offsetWidth", { configurable: true, value: 226 });
      Object.defineProperty(menu, "offsetHeight", { configurable: true, value: 260 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      const left = Number.parseFloat(menu.style.left);
      const top = Number.parseFloat(menu.style.top);
      expect(left).toBe(900 - 226 - 6);
      expect(top).toBe(600 - 260 - 6);
      expect(left).toBeGreaterThanOrEqual(6);
      expect(top).toBeGreaterThanOrEqual(6);
      expect(left + 226).toBeLessThanOrEqual(900 - 6);
      expect(top + 260).toBeLessThanOrEqual(600 - 6);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    }
  });

  const dialogTabbables = () => new Set(
    [...document.querySelectorAll<HTMLElement>(
      '.library-modal button, .library-modal input, .library-modal select, .library-modal textarea, .library-modal [tabindex]',
    )].filter(element => !(element as HTMLButtonElement).disabled && element.tabIndex >= 0 &&
      !element.closest("[hidden], .library-more-menu")),
  );
  const cardPress = (key: string, target: Element) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };

  it("keeps the empty library at five tab stops and a populated library at the current card's three actions", async () => {
    mountDialog();
    await settle();
    expect(dialogTabbables().size).toBe(5);
    mounted!.$destroy();
    mounted = undefined;
    document.body.innerHTML = "";

    seed(Array.from({ length: 20 }, (_, index) => template(`Card ${index + 1}`, 300 - index)));
    mountDialog();
    await settle();
    expect(cards()).toHaveLength(20);
    expect(dialogTabbables().size).toBe(8);
    const current = cards().find(card => card.querySelector<HTMLButtonElement>(".thumb")!.tabIndex === 0)!;
    expect(current).toBeTruthy();
    expect([...current.querySelectorAll<HTMLButtonElement>("button")].map(button => button.tabIndex))
      .toEqual([0, 0, 0]);
    expect([...current.querySelectorAll<HTMLButtonElement>("button")].map(button => button.className.split(" ")[0]))
      .toEqual(["thumb", "backup", "del"]);
    for (const card of cards()) {
      if (card === current) continue;
      expect([...card.querySelectorAll<HTMLButtonElement>("button")].map(button => button.tabIndex))
        .toEqual([-1, -1, -1]);
    }
  });

  it("moves focus between cards by their actual columns and lands safely on thumbnails from dangerous actions", async () => {
    seed(Array.from({ length: 6 }, (_, index) => template(`Card ${index + 1}`, 600 - index)));
    const onLoad = vi.fn(() => false);
    const onBackup = vi.fn(() => null);
    const onConfirmDelete = vi.fn(async () => false);
    mountDialog({ onLoad, onBackup, onConfirmDelete });
    await settle();
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    let columns = 4;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("card")) {
        const index = cards().indexOf(this);
        const top = Math.floor(index / columns) * 100;
        const left = (index % columns) * 100;
        return {
          x: left, y: top, top, left, right: left + 120, bottom: top + 110, width: 120, height: 110,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalRect.call(this);
    });
    const thumbs = () => cards().map(card => card.querySelector<HTMLButtonElement>(".thumb")!);
    expect(cards()[0].querySelector<HTMLButtonElement>(".thumb")!.tabIndex).toBe(0);

    thumbs()[0].focus();
    expect(cardPress("ArrowRight", thumbs()[0]).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(thumbs()[1]);
    cardPress("ArrowDown", thumbs()[1]);
    expect(document.activeElement).toBe(thumbs()[5]);
    cardPress("ArrowLeft", thumbs()[5]);
    expect(document.activeElement).toBe(thumbs()[4]);
    cardPress("ArrowUp", thumbs()[4]);
    expect(document.activeElement).toBe(thumbs()[0]);
    await settle();
    expect(thumbs()[0].tabIndex).toBe(0);
    expect(thumbs()[1].tabIndex).toBe(-1);

    // Switching from Delete or Backup always lands on the target thumbnail.
    const firstDelete = cards()[0].querySelector<HTMLButtonElement>(".del")!;
    firstDelete.focus();
    cardPress("ArrowRight", firstDelete);
    expect(document.activeElement).toBe(thumbs()[1]);
    const firstBackup = cards()[0].querySelector<HTMLButtonElement>(".backup")!;
    firstBackup.focus();
    cardPress("ArrowDown", firstBackup);
    expect(document.activeElement).toBe(thumbs()[4]);

    // A layout change to two columns updates the vertical step immediately.
    columns = 2;
    thumbs()[0].focus();
    cardPress("ArrowDown", thumbs()[0]);
    expect(document.activeElement).toBe(thumbs()[2]);
    // A single column moves vertically only and ignores left/right.
    columns = 1;
    thumbs()[0].focus();
    cardPress("ArrowDown", thumbs()[0]);
    expect(document.activeElement).toBe(thumbs()[1]);
    expect(cardPress("ArrowRight", thumbs()[1]).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(thumbs()[1]);
    expect(onLoad).not.toHaveBeenCalled();
    expect(onBackup).not.toHaveBeenCalled();
    expect(onConfirmDelete).not.toHaveBeenCalled();
  });

  it("uses the responsive card columns when layout geometry is unavailable", async () => {
    seed(Array.from({ length: 5 }, (_, index) => template(`Card ${index + 1}`, 500 - index)));
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    try {
      mountDialog();
      await settle();
      const thumbs = () => cards().map(card => card.querySelector<HTMLButtonElement>(".thumb")!);
      thumbs()[0].focus();
      cardPress("ArrowDown", thumbs()[0]);
      expect(document.activeElement).toBe(thumbs()[3]);

      Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      thumbs()[0].focus();
      cardPress("ArrowDown", thumbs()[0]);
      expect(document.activeElement).toBe(thumbs()[1]);
      cardPress("ArrowRight", thumbs()[1]);
      expect(document.activeElement).toBe(thumbs()[1]);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
      window.dispatchEvent(new Event("resize"));
    }
  });

  it("keeps the current card identity and editing badge through sorting without invoking card actions", async () => {
    seed([
      template("Alpha", 100),
      template("Bravo", 200),
      template("Charlie", 300),
      template("Delta", 400),
    ]);
    const loaded = await LocalStoragePersistence.loadLabelsCoordinated();
    const charlie = loaded.labels.find(label => label.title === "Charlie")!;
    const onLoad = vi.fn(() => false);
    const onBackup = vi.fn(() => null);
    const onConfirmDelete = vi.fn(async () => false);
    mountDialog({ linkedArchive: charlie, onLoad, onBackup, onConfirmDelete });
    await settle();
    expect(cardTitles()).toEqual(["Delta", "Charlie", "Bravo", "Alpha"]);
    const charlieCard = () => cards().find(card => card.querySelector(".info b")?.textContent === "Charlie")!;
    expect(charlieCard().querySelector(".editing-badge")).toBeTruthy();
    const charlieThumb = charlieCard().querySelector<HTMLButtonElement>(".thumb")!;
    charlieThumb.focus();
    await settle();
    expect(charlieThumb.tabIndex).toBe(0);

    chooseSort("title_asc");
    await settle();
    expect(cardTitles()).toEqual(["Alpha", "Bravo", "Charlie", "Delta"]);
    expect(document.activeElement).toBe(charlieThumb);
    expect(charlieCard().querySelector(".thumb")).toBe(charlieThumb);
    for (const card of cards()) {
      const expected = card === charlieCard() ? 0 : -1;
      expect([...card.querySelectorAll<HTMLButtonElement>("button")].map(button => button.tabIndex))
        .toEqual([expected, expected, expected]);
    }
    expect(cards().filter(card => card.querySelector(".editing-badge"))).toEqual([charlieCard()]);
    expect(onLoad).not.toHaveBeenCalled();
    expect(onBackup).not.toHaveBeenCalled();
    expect(onConfirmDelete).not.toHaveBeenCalled();
  });

  it("keeps imported cards, delete neighbors, empty state and cancellation reachable", async () => {
    let confirmDelete = false;
    const onImport = vi.fn(async () => {
      seed([template("Imported", 500)]);
      return { kind: "list" as const, count: 1 };
    });
    const onConfirmDelete = vi.fn(async () => confirmDelete);
    mountDialog({ onImport, onConfirmDelete });
    await settle();
    const importButton = ioButton(libraryText.zh_cn.importLabel);
    importButton.focus();
    importButton.click();
    await settle();
    expect(cards()).toHaveLength(1);
    expect(document.activeElement).toBe(importButton);
    expect(document.querySelector<HTMLButtonElement>(".card .thumb")!.tabIndex).toBe(0);

    mounted!.$destroy();
    mounted = undefined;
    document.body.innerHTML = "";
    localStorage.clear();
    seed([
      template("First", 300),
      template("Second", 200),
      template("Third", 100),
    ]);
    mountDialog({ onConfirmDelete });
    await settle();
    expect(cardTitles()).toEqual(["First", "Second", "Third"]);
    const secondDelete = () => cards()[1].querySelector<HTMLButtonElement>(".del")!;
    secondDelete().focus();
    secondDelete().click();
    await settle();
    expect(cards()).toHaveLength(3);
    expect(document.activeElement).toBe(secondDelete());
    expect(secondDelete().tabIndex).toBe(0);

    confirmDelete = true;
    secondDelete().click();
    await settle();
    expect(cardTitles()).toEqual(["First", "Third"]);
    expect(document.activeElement).toBe(cards()[1].querySelector(".thumb"));
    expect(cards()[1].querySelector<HTMLButtonElement>(".thumb")!.tabIndex).toBe(0);
    expect(cards()[0].querySelector<HTMLButtonElement>(".thumb")!.tabIndex).toBe(-1);

    cards()[1].querySelector<HTMLButtonElement>(".del")!.click();
    await settle();
    expect(cardTitles()).toEqual(["First"]);
    expect(document.activeElement).toBe(cards()[0].querySelector(".thumb"));
    cards()[0].querySelector<HTMLButtonElement>(".del")!.click();
    await settle();
    expect(cards()).toHaveLength(0);
    expect(document.activeElement).toBe(moreTrigger());
    expect(dialogTabbables().size).toBe(5);
  });

  it("keeps a pending deletion's disabled card actions out of Tab wrapping and restores the three entries", async () => {
    seed([template("First", 300), template("Second", 200), template("Third", 100)]);
    const stored = await LocalStoragePersistence.loadLabelsCoordinated();
    const third = stored.labels.find(label => label.title === "Third")!;
    let releaseDelete!: () => void;
    const deleteGate = new Promise<void>(resolve => { releaseDelete = resolve; });
    const originalDelete = LocalStoragePersistence.deleteLabel.bind(LocalStoragePersistence);
    const remove = vi.spyOn(LocalStoragePersistence, "deleteLabel")
      .mockImplementationOnce(async (id, raw) => {
        await deleteGate;
        return originalDelete(id, raw);
      });
    const onLoad = vi.fn(() => false);
    const onBackup = vi.fn(() => null);
    const onConfirmDelete = vi.fn(async () => true);
    mountDialog({ onLoad, onBackup, onConfirmDelete });
    await settle();
    expect(cardTitles()).toEqual(["First", "Second", "Third"]);

    const lastCard = () => cards()[2];
    const lastThumb = () => lastCard().querySelector<HTMLButtonElement>(".thumb")!;
    const lastBackup = () => lastCard().querySelector<HTMLButtonElement>(".backup")!;
    const lastDelete = () => lastCard().querySelector<HTMLButtonElement>(".del")!;
    lastThumb().focus();
    await settle();
    expect(lastThumb().tabIndex).toBe(0);
    lastDelete().click();
    await settle();
    expect(onConfirmDelete).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith(third.id, third.storageRaw);
    expect(lastDelete().disabled).toBe(true);
    expect(lastDelete().getAttribute("tabindex")).toBe("0");

    // While the delete is pending, the disabled action stays out of both directions.
    closeButton().focus();
    const backward = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    closeButton().dispatchEvent(backward);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(lastBackup());

    const forward = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    lastBackup().dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeButton());

    // Arrow navigation still moves cards without invoking a pending or new delete.
    lastBackup().focus();
    const arrow = cardPress("ArrowLeft", lastBackup());
    expect(arrow.defaultPrevented).toBe(true);
    const moved = document.activeElement as HTMLElement;
    expect(moved.classList.contains("thumb")).toBe(true);
    expect(moved).not.toBe(lastThumb());
    expect(onLoad).not.toHaveBeenCalled();
    expect(onBackup).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();

    releaseDelete();
    await settle();
    expect(cardTitles()).toEqual(["First", "Second"]);
    expect(LocalStoragePersistence.loadLabels().some(row => row.title === "Third")).toBe(false);
    expect(document.activeElement).toBe(cards()[1].querySelector(".thumb"));
    expect([...cards()[1].querySelectorAll<HTMLButtonElement>("button")].map(button => button.tabIndex))
      .toEqual([0, 0, 0]);
    expect([...cards()[1].querySelectorAll<HTMLButtonElement>("button")].every(button => !button.disabled))
      .toBe(true);
  });

  it("keeps the current card reachable through dynamic refreshes and recovers when it disappears", async () => {
    seed([template("Alpha", 100), template("Bravo", 200)]);
    mountDialog();
    await settle();
    expect(cardTitles()).toEqual(["Bravo", "Alpha"]);
    const alphaThumb = cards()[1].querySelector<HTMLButtonElement>(".thumb")!;
    alphaThumb.focus();
    await settle();
    seed([template("Charlie", 300)]);
    mounted!.$set({ archiveRevision: 1 });
    await settle();
    expect(cardTitles()).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(document.activeElement).toBe(alphaThumb);
    expect(alphaThumb.tabIndex).toBe(0);
    expect(cards()[0].querySelector<HTMLButtonElement>(".thumb")!.tabIndex).toBe(-1);

    const loaded = await LocalStoragePersistence.loadLabelsCoordinated();
    const alpha = loaded.labels.find(label => label.title === "Alpha")!;
    localStorage.removeItem(alpha.id);
    mounted!.$set({ archiveRevision: 2 });
    await settle();
    expect(cardTitles()).toEqual(["Charlie", "Bravo"]);
    const focused = document.activeElement as HTMLElement;
    expect(focused.classList.contains("thumb")).toBe(true);
    expect(focused.closest(".card")).toBeTruthy();
    expect(focused.tabIndex).toBe(0);
  });
});

describe("LibraryDialog desktop save picker", () => {
  type PickerOptions = {
    suggestedName: string;
    types: Array<{ accept: Record<string, string[]> }>;
  };

  const installPicker = (implementation: (options: PickerOptions) => Promise<unknown>) => {
    const picker = vi.fn(implementation);
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      writable: true,
      value: picker,
    });
    return picker;
  };

  const fakeHandle = (failure?: "create" | "write" | "close") => {
    const writes: Blob[] = [];
    const write = vi.fn(async (data: Blob) => {
      if (failure === "write") throw new Error("write exploded");
      writes.push(data);
    });
    const close = vi.fn(async () => {
      if (failure === "close") throw new Error("close exploded");
    });
    const abort = vi.fn(async () => {});
    const createWritable = vi.fn(async () => {
      if (failure === "create") throw new Error("create exploded");
      return { write, close, abort };
    });
    return { createWritable, write, close, abort, writes };
  };

  const watchToasts = () => {
    const seen: number[] = [];
    const unsubscribe = subscribeDownloadStarted(sequence => { seen.push(sequence); });
    return { seen, unsubscribe };
  };

  const watchLate = () => {
    const seen: Array<{ subject: ExportSubject; detail: string }> = [];
    const unsubscribe = subscribeWebSaveFailed((_sequence, notice) => {
      seen.push(notice);
    });
    return { seen, unsubscribe };
  };

  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  it("opens the current JSON picker synchronously on the attachment confirmation and writes the label", async () => {
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const source = template("附件标签", 777);
    mountDialog({
      batchAvailable: true,
      onExport: () => FileUtils.saveLabelAsJson(source),
    });
    await settle();
    await chooseExport(libraryText.zh_cn.exportJson);
    expect(document.querySelector(".attachment-dialog")).toBeTruthy();
    expect(picker).not.toHaveBeenCalled();

    document.querySelector<HTMLButtonElement>(".attachment-dialog .primary")!.click();
    expect(picker).toHaveBeenCalledOnce();
    expect(picker.mock.calls[0][0]).toEqual({
      suggestedName: "附件标签.json",
      types: [{ accept: { "application/json": [".json"] } }],
    });

    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    await settle();
    expect(handle.writes).toHaveLength(1);
    const written = JSON.parse(await handle.writes[0].text());
    expect(written).toMatchObject({
      title: "附件标签",
      timestamp: 777,
      canvas: source.canvas,
      label: source.label,
    });
    expect(written.id).toBeUndefined();
    expect(written.storageRaw).toBeUndefined();
    expect(error()).toBeNull();
    expect(notice()).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("opens the whole-library picker synchronously before reading storage and writes the real records", async () => {
    seed([template("Archive A", 1001), template("Archive B", 1002)]);
    mountDialog();
    await settle();
    const calls: string[] = [];
    const originalLoad = LocalStoragePersistence.loadLabelsCoordinated.bind(LocalStoragePersistence);
    vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated").mockImplementation(async () => {
      calls.push("load");
      return originalLoad();
    });
    const handle = fakeHandle();
    const picker = installPicker(async (options) => {
      calls.push("picker");
      expect(options.suggestedName).toMatch(/^labels_\d+\.json$/);
      expect(options.types).toEqual([{ accept: { "application/json": [".json"] } }]);
      return handle;
    });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    await openMore();
    moreItem(libraryText.zh_cn.exportAll).click();
    expect(calls).toEqual(["picker"]);
    expect(picker).toHaveBeenCalledOnce();

    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    await settle();
    expect(calls).toEqual(["picker", "load"]);
    const exported = JSON.parse(await handle.writes[0].text());
    expect(exported.map((item: { title?: string }) => item.title)).toEqual(["Archive A", "Archive B"]);
    expect(exported[0].id).toBeUndefined();
    expect(exported[0].storageRaw).toBeUndefined();
    expect(notice()?.textContent).toBe(libraryText.zh_cn.exportAllDone(2, 0));
    expect(error()).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    toasts.unsubscribe();
  });

  it("stops a cancelled whole-library picker before reading or reporting anything", async () => {
    seed([template("Archive A", 1001)]);
    mountDialog();
    await settle();
    const load = vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated");
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson");
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();
    const picker = installPicker(async () => {
      throw new DOMException("cancelled", "AbortError");
    });

    await openMore();
    moreItem(libraryText.zh_cn.exportAll).click();
    await settle();
    expect(picker).toHaveBeenCalledOnce();
    expect(load).not.toHaveBeenCalled();
    expect(saveAll).not.toHaveBeenCalled();
    expect(error()).toBeNull();
    expect(notice()).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);

    await openMore();
    expect(moreItem(libraryText.zh_cn.exportAll).disabled).toBe(false);
    expect(moreItem(libraryText.zh_cn.exportAll).getAttribute("aria-busy")).toBe("false");
    toasts.unsubscribe();
  });

  it("never opens the picker or downloads when the whole library is empty", async () => {
    mountDialog();
    await settle();
    expect(cards()).toHaveLength(0);
    const picker = installPicker(async () => {
      throw new Error("empty library must not open a picker");
    });
    const saveAll = vi.spyOn(FileUtils, "saveLabelsAsJson");
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    await openMore();
    moreItem(libraryText.zh_cn.exportAll).click();
    await settle();

    expect(picker).not.toHaveBeenCalled();
    expect(saveAll).not.toHaveBeenCalled();
    expect(notice()?.textContent).toBe(libraryText.zh_cn.exportAllEmpty(0));
    expect(error()).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    toasts.unsubscribe();
  });

  it("exports labels added by another window after an initially empty list", async () => {
    mountDialog();
    await settle();
    expect(cards()).toHaveLength(0);
    seed([template("Other Window", 1003)]);
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    await openMore();
    moreItem(libraryText.zh_cn.exportAll).click();
    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    await settle();

    expect(picker).toHaveBeenCalledOnce();
    const exported = JSON.parse(await handle.writes[0].text());
    expect(exported.map((item: { title?: string }) => item.title)).toEqual(["Other Window"]);
    expect(notice()?.textContent).toBe(libraryText.zh_cn.exportAllDone(1, 0));
    expect(cardTitles()).toEqual(["Other Window"]);
    expect(error()).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    toasts.unsubscribe();
  });

  it("reports a chosen-location write failure for the whole library without fallback downloading", async () => {
    seed([template("Archive A", 1001)]);
    mountDialog();
    await settle();
    const handle = fakeHandle("close");
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    await openMore();
    moreItem(libraryText.zh_cn.exportAll).click();
    await vi.waitFor(() => expect(error()).toBeTruthy());
    expect(picker).toHaveBeenCalledOnce();
    expect(error()?.textContent).toBe(webSaveFailedMessage(
      "zh_cn",
      { kind: "all-labels", count: 1, skipped: 0 },
      "close exploded",
    ));
    expect(notice()).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    await openMore();
    expect(moreItem(libraryText.zh_cn.exportAll).disabled).toBe(false);
    toasts.unsubscribe();
  });

  it("ignores picker cancellation and reports a save failure for current JSON", async () => {
    const late = watchLate();
    mountDialog({
      batchAvailable: false,
      onExport: () => ({ status: "save-cancelled" }),
    });
    await settle();
    await chooseExport(libraryText.zh_cn.exportJson);
    expect(error()).toBeNull();
    expect(notice()).toBeNull();

    mounted!.$set({ onExport: () => ({ status: "save-failed", detail: "denied" }) });
    await settle();
    await chooseExport(libraryText.zh_cn.exportJson);
    expect(error()?.textContent).toBe(webSaveFailedMessage(
      "zh_cn",
      { kind: "label-json" },
      "denied",
    ));
    expect(notice()).toBeNull();
    expect(late.seen).toEqual([]);
    late.unsubscribe();
  });

  it("shows a late current JSON write failure globally with the clicked title and no new dialog error", async () => {
    const pending = deferred<DesktopExportOutcome>();
    mountDialog({
      batchAvailable: false,
      currentTitle: "旧标题",
      currentTitleIsAutomatic: false,
      onExport: () => pending.promise,
    });
    await settle();
    await chooseExport(libraryText.zh_cn.exportJson);
    closeButton().click();
    await settle();
    mounted!.$set({ open: true, currentTitle: "新标题", currentTitleIsAutomatic: false });
    await settle();
    const late = watchLate();

    pending.resolve({ status: "save-failed", detail: "NotReadableError: disk gone" });
    await settle();
    expect(late.seen).toEqual([{
      subject: { kind: "label-json", title: "旧标题" },
      detail: "NotReadableError: disk gone",
    }]);
    expect(error()).toBeNull();
    expect(notice()).toBeNull();
    late.unsubscribe();
  });

  it("reports a PNG write failure inline while open and globally after a late close failure", async () => {
    const late = watchLate();
    mountDialog({
      currentTitle: "旧图案",
      currentTitleIsAutomatic: false,
      onExportPng: () => ({ status: "save-failed", detail: "denied" }),
    });
    await settle();
    await openExport();
    moreItem(libraryText.zh_cn.exportPng).click();
    await settle();
    expect(document.querySelector(".dialog .error")?.textContent).toBe(
      webSaveFailedMessage("zh_cn", { kind: "label-png", title: "旧图案" }, "denied"),
    );
    expect(late.seen).toEqual([]);

    const pending = deferred<DesktopExportOutcome>();
    mounted!.$set({ onExportPng: () => pending.promise });
    await settle();
    await openExport();
    moreItem(libraryText.zh_cn.exportPng).click();
    await settle();
    closeButton().click();
    await settle();
    mounted!.$set({ open: true, currentTitle: "新图案", currentTitleIsAutomatic: false });
    await settle();
    pending.resolve({ status: "save-failed", detail: "close exploded" });
    await settle();
    expect(late.seen).toEqual([{
      subject: { kind: "label-png", title: "旧图案" },
      detail: "close exploded",
    }]);
    expect(error()).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    late.unsubscribe();
  });

  it("shows a late whole-library write failure globally after the library closes", async () => {
    seed([template("Archive A", 1001)]);
    let rejectClose!: (reason?: unknown) => void;
    const abort = vi.fn(async () => {});
    const close = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectClose = reject; }));
    const write = vi.fn(async () => {});
    const createWritable = vi.fn(async () => ({ write, close, abort }));
    const handle = { createWritable, write, close, abort, writes: [] as Blob[] };
    installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    mountDialog();
    await settle();
    const late = watchLate();

    await openMore();
    moreItem(libraryText.zh_cn.exportAll).click();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    closeButton().click();
    await settle();
    mounted!.$set({ open: true });
    await settle();
    rejectClose(new DOMException("network drive disconnected", "NotReadableError"));
    await settle();
    expect(late.seen).toEqual([{
      subject: { kind: "all-labels", count: 1, skipped: 0 },
      detail: "NotReadableError: network drive disconnected",
    }]);
    expect(abort).toHaveBeenCalledOnce();
    expect(error()).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    late.unsubscribe();
  });

  it("blocks duplicate backups and drops a late backup failure after the library closes", async () => {
    seed([template("Archive", 200)]);
    let resolveBackup!: (value: LibraryBackupResult | null) => void;
    const onBackup = vi.fn(() => new Promise<LibraryBackupResult | null>(resolve => {
      resolveBackup = resolve;
    }));
    mountDialog({ onBackup });
    await settle();
    const button = document.querySelector<HTMLButtonElement>(".card .backup")!;
    button.click();
    button.click();
    expect(onBackup).toHaveBeenCalledOnce();

    closeButton().click();
    await settle();
    mounted!.$set({ open: true });
    await settle();
    resolveBackup({ status: "failed", detail: "late failure" });
    await settle();
    expect(error()).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(notice()).toBeNull();
  });

  it("shows a late chosen-location backup write failure globally with the clicked card title", async () => {
    seed([template("Archive", 200)]);
    let resolveBackup!: (value: LibraryBackupResult | null) => void;
    const onBackup = vi.fn(() => new Promise<LibraryBackupResult | null>(resolve => {
      resolveBackup = resolve;
    }));
    mountDialog({ onBackup });
    await settle();
    const late = watchLate();
    document.querySelector<HTMLButtonElement>(".card .backup")!.click();
    await settle();
    closeButton().click();
    await settle();
    seed([template("New Archive", 300)]);
    mounted!.$set({ open: true });
    await settle();
    resolveBackup({
      status: "failed",
      detail: "NotReadableError: network drive disconnected",
      writeFailed: true,
    });
    await settle();
    expect(late.seen).toEqual([{
      subject: { kind: "library-backup", title: "Archive" },
      detail: "NotReadableError: network drive disconnected",
    }]);
    expect(error()).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".dialog .notice")).toBeNull();
    late.unsubscribe();
  });

  it("shows a returned backup write failure once after a pending refresh is interrupted by close and reopen", async () => {
    seed([template("Archive", 200)]);
    const originalLoad = LocalStoragePersistence.loadLabelsCoordinated.bind(LocalStoragePersistence);
    type Loaded = Awaited<ReturnType<typeof LocalStoragePersistence.loadLabelsCoordinated>>;
    let resolveRefresh!: (value: Loaded) => void;
    let loadCount = 0;
    vi.spyOn(LocalStoragePersistence, "loadLabelsCoordinated").mockImplementation(async () => {
      loadCount++;
      if (loadCount === 2) {
        return new Promise<Loaded>(resolve => { resolveRefresh = resolve; });
      }
      return originalLoad();
    });
    const onBackup = vi.fn(async (): Promise<LibraryBackupResult> => ({
      status: "failed",
      detail: "NotReadableError: network drive disconnected",
      writeFailed: true,
    }));
    mountDialog({ onBackup });
    await settle();
    const late = watchLate();
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    document.querySelector<HTMLButtonElement>(".card .backup")!.click();
    await vi.waitFor(() => expect(loadCount).toBe(2));
    expect(onBackup).toHaveBeenCalledOnce();

    closeButton().click();
    await settle();
    localStorage.clear();
    seed([template("New Archive", 300)]);
    mounted!.$set({ open: true });
    await settle();
    expect(loadCount).toBe(3);
    expect(cardTitles()).toEqual(["New Archive"]);

    resolveRefresh(await originalLoad());
    await settle();
    expect(late.seen).toEqual([{
      subject: { kind: "library-backup", title: "Archive" },
      detail: "NotReadableError: network drive disconnected",
    }]);
    expect(error()).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    expect(document.querySelector(".dialog .notice")).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    late.unsubscribe();
    toasts.unsubscribe();
  });

  it("does not emit a late alert for a changed backup after the library closes", async () => {
    seed([template("Archive", 200)]);
    let resolveBackup!: (value: LibraryBackupResult | null) => void;
    const onBackup = vi.fn(() => new Promise<LibraryBackupResult | null>(resolve => {
      resolveBackup = resolve;
    }));
    mountDialog({ onBackup });
    await settle();
    const late = watchLate();
    document.querySelector<HTMLButtonElement>(".card .backup")!.click();
    await settle();
    closeButton().click();
    await settle();
    mounted!.$set({ open: true });
    await settle();
    resolveBackup({ status: "changed" });
    await settle();
    expect(late.seen).toEqual([]);
    expect(error()).toBeNull();
    expect(document.querySelector(".dialog .error")).toBeNull();
    late.unsubscribe();
  });
});
