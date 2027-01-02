// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { createClassComponent } from "svelte/legacy";
import { fromStore, writable } from "svelte/store";
import { LabelType, createPrinterInfo, modelsLibrary, PageColorType, printTaskNames } from "@mmote/niimbluelib";
import { printRefreshPending, outputDevice, cancelPrint, connectionSessionRevision, connectionState, printCancelNotice, printCancellation, printError, printFailure, printerInfo, printerMeta, printerName, printBatch, printLabel, printCurrentRow, printCurrentSourcePage, printProgress, printSendProgress, printStartRevision, printState, renderPrintCanvas, rfidInfo } from "$/printer";
import { readOutputDevice } from "$/utils/print_resolution";
import { planPrintOffset } from "$/utils/print_offset";
import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
import PrintDialog from "./PrintDialog.svelte";
import QuickPrint from "./QuickPrint.svelte";
import { printDialogText } from "$/locale/print_dialog";
import type { PaperArt } from "$/utils/preprint";
import type { FabricJson, LabelProps } from "$/types";
import { AppPrintError, type PrintFailure } from "$/utils/print_failure";

vi.mock("$/printer", async () => {
  const { get, writable } = await import("svelte/store");
  const errorMessage = writable("");
  const failureStore = writable(undefined);
  const cancelMessage = writable("");
  const cancellationStore = writable(undefined);
  const errorRevision = writable(0);
  let errorWrites = 0;
  // Mirror the real stores: a plain write clears a stale structured result
  // and every error write gets a new revision.
  const printError = {
    subscribe: errorMessage.subscribe,
    set(value: string) {
      failureStore.set(undefined);
      errorMessage.set(value);
      errorRevision.set(++errorWrites);
    },
    update(updater: (value: string) => string) {
      printError.set(updater(get(errorMessage)));
    },
  };
  const printCancelNotice = {
    subscribe: cancelMessage.subscribe,
    set(value: string) {
      cancellationStore.set(undefined);
      cancelMessage.set(value);
    },
    update(updater: (value: string) => string) {
      printCancelNotice.set(updater(get(cancelMessage)));
    },
  };
  return {
    connectionSessionRevision: writable(0),
    connectionState: writable("connected"),
    outputDevice: writable(),
    printerInfo: writable<{ modelId?: number; protocolVersion?: number } | undefined>(undefined),
    printerMeta: writable(undefined),
    rfidInfo: writable(undefined),
    printerName: writable("Test printer"),
    printRefreshPending: writable(false),
    printState: writable("idle"),
    printProgress: writable(0),
    printSendProgress: writable<number | null>(null),
    printCurrentRow: writable(0),
    printCurrentSourcePage: writable<number | undefined>(undefined),
    printStartRevision: writable(0),
    printError,
    printErrorRevision: errorRevision,
    printFailure: failureStore,
    printCancelNotice,
    printCancellation: cancellationStore,
    DEFAULT_PRINT_OPTIONS: {
      quantity: 1, postProcess: "threshold", postProcessInvert: false, postProcessMirror: false,
      threshold: 140, thresholdRed: 100, strength: 1, serpentine: true,
      screentoneDotSize: 5, screentoneAngle: 45, contrast: 60, brightness: 128,
    },
    renderPrintCanvas: vi.fn(),
    printBatch: vi.fn(),
    printLabel: vi.fn(),
    cancelPrint: vi.fn(),
    PrintCancelledError: class PrintCancelledError extends Error {
      constructor() {
        super("Print cancelled");
        this.name = "PrintCancelledError";
      }
    },
  };
});

const positiveCsv = "sku,$times\nA,1\nB,1";
const mockDevice = outputDevice as import("svelte/store").Writable<ReturnType<typeof readOutputDevice>>;
let dialog: ReturnType<typeof mount>;
let classDialog: ReturnType<typeof createClassComponent> | undefined;
let renders: Array<() => void>;
let nextRenderSize: { width: number; height: number } | undefined;

beforeEach(() => {
  localStorage.clear();
  printRefreshPending.set(false);
  connectionState.set("connected");
  printerName.set("Test printer");
  printerMeta.set(undefined);
  printerInfo.set(undefined);
  mockDevice.set(readOutputDevice(true, false, 1, {
    printheadWidth: 16384, capabilities: { printheadDpi: 203 },
  } as unknown as NonNullable<Parameters<typeof readOutputDevice>[3]>, undefined));
  rfidInfo.set(undefined);
  printState.set("idle");
  printProgress.set(0);
  printSendProgress.set(null);
  printCurrentRow.set(0);
  printCurrentSourcePage.set(undefined);
  printStartRevision.set(0);
  printError.set("");
  printCancelNotice.set("");
  renders = [];
  nextRenderSize = undefined;
  vi.mocked(renderPrintCanvas).mockImplementation(() => new Promise(resolve => {
    renders.push(() => {
      const canvas = document.createElement("canvas");
      if (nextRenderSize !== undefined) {
        canvas.width = nextRenderSize.width;
        canvas.height = nextRenderSize.height;
      }
      resolve(canvas);
    });
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    putImageData: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(async () => {
  if (classDialog) {
    classDialog.$destroy();
    classDialog = undefined;
  } else {
    await unmount(dialog);
  }
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function openDialog(
  csv = positiveCsv,
  initiallyOpen = true,
  labels?: typeof printDialogText.en,
  batchEnabled = true,
  columnReview: {
    hasPendingColumns?: boolean;
    requiresCsv?: boolean;
    onReviewColumns?: () => void;
  } = {},
  canvasJson: FabricJson = { version: "7", objects: [] },
  autoPrint = false,
  activePdfPageId: string | null = null,
) {
  const open = fromStore(writable(initiallyOpen));
  dialog = mount(PrintDialog, {
    target: document.body,
    props: {
      get open() { return open.current; },
      set open(value) { open.current = value; },
      autoPrint,
      activePdfPageId,
      getCanvasJson: () => canvasJson,
      labelProps: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      dpmm: 8,
      batchEnabled,
      csvText: csv,
      missingFontFamilies: [],
      hasPendingColumns: columnReview.hasPendingColumns ?? false,
      requiresCsv: columnReview.requiresCsv ?? false,
      onReviewColumns: columnReview.onReviewColumns,
      labels,
    },
  });
  flushSync();
  return open;
}

/** Mount with the legacy wrapper so the new P1-121 tests can change the
 *  language prop while the dialog stays open, as the app does cross-window. */
function openClassDialog(
  csv = positiveCsv,
  labels: typeof printDialogText.en = printDialogText.en,
  canvasJson: FabricJson = { version: "7", objects: [] },
  batchEnabled = true,
  returnFocusTo?: HTMLButtonElement,
  overrides: {
    labelProps?: LabelProps;
    getPaperArt?: () => PaperArt | undefined;
    dpmm?: number;
  } = {},
) {
  classDialog = createClassComponent({
    component: PrintDialog,
    target: document.body,
    props: {
      open: true,
      returnFocusTo,
      getCanvasJson: () => canvasJson,
      getPaperArt: overrides.getPaperArt,
      labelProps: overrides.labelProps ?? { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      dpmm: overrides.dpmm ?? 8,
      batchEnabled,
      csvText: csv,
      missingFontFamilies: [],
      labels,
    },
  });
  flushSync();
}

const send = () => document.querySelector<HTMLButtonElement>(".foot-btns .primary")!;
const previewCaption = () => document.querySelector(".preview-caption")!.textContent?.trim();
const button = (text: string) =>
  Array.from(document.querySelectorAll("button")).find(node => node.textContent.trim() === text)!;

const copyStep = (action: "increaseCopies" | "decreaseCopies", locale: "zh_cn" | "en" = "en") => {
  const label = printDialogText[locale][action];
  const control = document.querySelector<HTMLButtonElement>(`.stepper button[aria-label="${label}"]`)!;
  const icon = control.querySelector('svg[aria-hidden="true"]');
  expect(icon?.getAttribute("data-hugeicon")).toBe(action === "increaseCopies" ? "plus" : "minus");
  return control;
};

async function finishPreview() {
  renders.at(-1)!();
  await tick();
}

function changeStart() {
  const input = document.querySelector<HTMLInputElement>(".field.range-fields input")!;
  input.value = "2";
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("preprinted paper in print preview", () => {
  const paper: LabelProps = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "top",
    preprint: { name: "Stock", version: 1, shape: "rect", cornerRadiusMm: 0, widthMm: 30, heightMm: 12,
      pixelWidth: 240, pixelHeight: 96, source: "paper.png", edge: "original", checksum: "12345678" },
  };
  const art = { checksum: "12345678", image: new Image(), png: "preview-only-png" };
  const toggle = () => document.querySelector<HTMLInputElement>(".artwork-toggle input")!;
  const artwork = () => document.querySelector<HTMLCanvasElement>(".preview-artwork")!;
  const blank = () => document.querySelector<HTMLCanvasElement>(".preview-blank")!;

  function setup(batch: boolean, labelProps = paper) {
    const ink = { drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(), putImageData: vi.fn() };
    const brush = () => ({ drawImage: vi.fn(), scale: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
      roundRect: vi.fn(), fill: vi.fn(), fillRect: vi.fn() });
    const layer = brush(), white = brush();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this: HTMLCanvasElement) {
      return (this.matches(".preview-artwork") ? layer : this.matches(".preview-blank") ? white : ink) as unknown as CanvasRenderingContext2D;
    });
    nextRenderSize = labelProps.size;
    openClassDialog(positiveCsv, printDialogText.en, undefined, batch, undefined,
      { labelProps, getPaperArt: () => art });
    return { ink, layer, white };
  }

  it.each([true, false])("keeps artwork out of the published raster and job (batch %s)", async batch => {
    const { ink, layer } = setup(batch);
    await finishPreview();
    expect(toggle().checked).toBe(true);
    expect(artwork().hidden).toBe(false);
    expect(layer.drawImage).toHaveBeenCalledWith(art.image, -120, -48, 240, 96);
    expect(ink.drawImage).toHaveBeenCalledExactlyOnceWith(expect.any(HTMLCanvasElement), 0, 0);
    const count = renders.length;
    toggle().click();
    flushSync();
    expect(artwork().hidden).toBe(true);
    expect(renders.length).toBe(count);
    if (batch) {
      document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
      flushSync();
      await finishPreview();
      expect(toggle().checked).toBe(false);
      expect(artwork().hidden).toBe(true);
      toggle().click();
      flushSync();
    }
    expect(send().disabled).toBe(false);
    send().click();
    const calls = batch ? vi.mocked(printBatch).mock.calls : vi.mocked(printLabel).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].objects).toEqual([]);
    expect(JSON.stringify(calls[0])).not.toContain(art.png);
    expect(calls[0][1]).toEqual(vi.mocked(renderPrintCanvas).mock.lastCall![1]);
    expect(ink.drawImage.mock.calls.every(([frame]) => frame instanceof HTMLCanvasElement)).toBe(true);
  });

  it("shows the original edge alone and uses the editor outline only for the blank view", async () => {
    const { layer, white } = setup(false, { ...paper, shape: "rounded_rect",
      preprint: { ...paper.preprint!, shape: "rounded_rect", cornerRadiusMm: 1.5 } });
    await finishPreview();
    expect(layer.drawImage).toHaveBeenCalledWith(art.image, -120, -48, 240, 96);
    expect(layer.fill).not.toHaveBeenCalled();
    expect(layer.fillRect).not.toHaveBeenCalled();
    expect(layer.clip).not.toHaveBeenCalled();
    expect(white.roundRect).toHaveBeenCalledWith(0, 0, 240, 96, 12);
    expect(white.drawImage).not.toHaveBeenCalled();
    expect(blank().hidden).toBe(true);
    const info = toggle().closest("figcaption")!;
    expect(info.querySelector(".preview-caption")?.nextElementSibling).toBe(toggle().parentElement);
    expect(toggle().closest("label")?.textContent?.trim()).toBe("Show artwork");
    toggle().click();
    flushSync();
    expect(blank().hidden).toBe(false);
    expect(artwork().hidden).toBe(true);
    classDialog!.$set({ labelProps: paper });
    flushSync();
    await finishPreview();
    expect(white.rect).toHaveBeenCalledWith(0, 0, 240, 96);
  });

  it("uses the whole rounded cable body after the left tail, without rounding the tail", async () => {
    const { layer, white } = setup(false, { ...paper, shape: "rounded_rect", paperTurns: 2, tailPos: "left", split: "horizontal",
      preprint: { ...paper.preprint!, shape: "rounded_rect", cornerRadiusMm: 1.5, version: 3,
        cable: { tailSide: "right", artwork: "body", tailMm: 10, foldMm: 6, fold: "horizontal", printedFold: true } },
    });
    nextRenderSize = { width: 320, height: 96 };
    await finishPreview();
    expect(white.translate).toHaveBeenCalledWith(80, 0);
    expect(white.roundRect).toHaveBeenCalledWith(0, 0, 240, 96, 12);
    expect(layer.rect).toHaveBeenCalledWith(0, 0, 320, 96);
    expect(layer.rect).toHaveBeenCalledWith(80, 0, 240, 96);
    expect(layer.fill).toHaveBeenCalledWith("evenodd");
  });

  it("uses the editor clip for a manually rounded image", async () => {
    const { layer } = setup(false, { ...paper, shape: "rounded_rect",
      preprint: { ...paper.preprint!, shape: "rounded_rect", edge: "manual", cornerRadiusMm: 1.5 } });
    await finishPreview();
    expect(layer.roundRect).toHaveBeenCalledWith(-120, -48, 240, 96, 12);
    expect(layer.clip).toHaveBeenCalledOnce();
    expect(layer.drawImage).toHaveBeenCalledWith(art.image, -120, -48, 240, 96);
  });

  it("resets on reopening and never carries artwork onto ordinary paper", async () => {
    setup(false);
    await finishPreview();
    toggle().click();
    flushSync();
    classDialog!.$set({ open: false });
    flushSync();
    classDialog!.$set({ open: true });
    flushSync();
    await finishPreview();
    expect(toggle().checked).toBe(true);
    classDialog!.$set({ labelProps: { ...paper, preprint: undefined } });
    flushSync();
    expect(artwork()).toBeNull();
    expect(blank()).toBeNull();
    expect(toggle()).toBeNull();
  });

  it("fits a rotated cable body after the left tail and clips away head warnings", async () => {
    const { layer } = setup(false, {
      ...paper, paperTurns: 2, tailPos: "left", split: "horizontal",
      preprint: { ...paper.preprint!, version: 3, pixelWidth: 320,
        cable: { tailSide: "right", artwork: "unfolded", tailMm: 10, foldMm: 6, fold: "horizontal", printedFold: true } },
    });
    mockDevice.set(readOutputDevice(true, false, 1, {
      printheadWidth: 304, capabilities: { printheadDpi: 203 },
    } as unknown as NonNullable<Parameters<typeof readOutputDevice>[3]>, undefined));
    flushSync();
    nextRenderSize = { width: 304, height: 96 };
    await finishPreview();
    expect(layer.rect).toHaveBeenCalledWith(8, 0, 304, 96);
    expect(layer.translate).toHaveBeenCalledWith(80, 0);
    expect(layer.rotate).toHaveBeenCalledWith(Math.PI);
    expect(layer.drawImage).toHaveBeenCalledWith(art.image, 0, 0, 240, 96, -120, -48, 240, 96);
  });
});

describe("advanced after-connect auto print", () => {
  it("sends one single label through the normal path ignoring legacy global preferences", async () => {
    localStorage.setItem("saved_preview_props", JSON.stringify({
      quantity: 3,
      threshold: 77,
      postProcessInvert: true,
    }));
    openDialog(positiveCsv, true, undefined, false, {}, undefined, true);
    await finishPreview();
    await tick();

    expect(vi.mocked(printLabel)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(printLabel).mock.calls[0][2]).toMatchObject({
      quantity: 1,
      threshold: 140,
      postProcessInvert: false,
    });
    expect(printBatch).not.toHaveBeenCalled();

    // Late state notifications must not arm a second copy.
    printState.set("sending");
    flushSync();
    printState.set("idle");
    flushSync();
    await tick();
    expect(vi.mocked(printLabel)).toHaveBeenCalledTimes(1);
  });

  it("does not displace a print task that is still waiting for the device", async () => {
    openDialog(positiveCsv, true, undefined, false, {}, undefined, true);
    printState.set("printing");
    printProgress.set(0);
    flushSync();
    await finishPreview();
    await tick();

    expect(printLabel).not.toHaveBeenCalled();

    // The dialog's cancel stays with the existing task; it did not arm a new
    // automatic submission that could take over the cancel handle.
    document.querySelector<HTMLButtonElement>(".foot-btns .ghost")!.click();
    expect(cancelPrint).toHaveBeenCalledTimes(1);
    expect(printLabel).not.toHaveBeenCalled();

    // Becoming idle later is not permission to send the consumed shot.
    printState.set("idle");
    flushSync();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("consumes the shot when an employee print ended while the preview was preparing", async () => {
    openDialog(positiveCsv, true, undefined, false, {}, undefined, true);
    printState.set("sending");
    printStartRevision.set(1);
    flushSync();
    printState.set("idle");
    flushSync();
    await finishPreview();
    await tick();

    expect(printLabel).not.toHaveBeenCalled();

    // The manual task's revision stays ahead of this opening's baseline.
    printState.set("sending");
    flushSync();
    printState.set("idle");
    flushSync();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("does not send when the employee opened the dialog normally", async () => {
    openDialog(positiveCsv, true, undefined, false);
    await finishPreview();
    await tick();

    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("keeps batch rows behind the existing manual confirmation", async () => {
    openDialog(positiveCsv, true, undefined, true, {}, undefined, true);
    await finishPreview();
    await tick();

    expect(printBatch).not.toHaveBeenCalled();
    expect(printLabel).not.toHaveBeenCalled();
    expect(send().disabled).toBe(false);

    send().click();
    await tick();
    expect(printBatch).toHaveBeenCalledTimes(1);
  });

  it("disarms without sending when the connection ends before the preview is ready", async () => {
    openDialog(positiveCsv, true, undefined, false, {}, undefined, true);
    connectionState.set("disconnected");
    await finishPreview();
    await tick();

    expect(printLabel).not.toHaveBeenCalled();
  });

  it("disarms without sending when the preview fails", async () => {
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new Error("Preview failed"));
    openDialog(positiveCsv, true, undefined, false, {}, undefined, true);
    await tick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await tick();

    expect(printLabel).not.toHaveBeenCalled();
  });

  it("does not repeat the automatic send after a device failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(printLabel).mockRejectedValueOnce(new Error("Printer refused"));
    openDialog(positiveCsv, true, undefined, false, {}, undefined, true);
    await finishPreview();
    await tick();

    expect(vi.mocked(printLabel)).toHaveBeenCalledTimes(1);
    printState.set("idle");
    flushSync();
    await tick();
    expect(vi.mocked(printLabel)).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

it("requires a new ready preview and a new click after an import changes the canvas", async () => {
  openClassDialog("", printDialogText.en, { version: "7", objects: [] }, false);
  await finishPreview();
  const oldButton = send();
  expect(oldButton.disabled).toBe(false);

  const imported = { version: "7", objects: [{ type: "Rect", width: 12, height: 8 }] } as FabricJson;
  classDialog!.$set({ canvasRevision: 1, getCanvasJson: () => imported });
  oldButton.click(); // Already queued while the old image was still visible.
  expect(printLabel).not.toHaveBeenCalled();
  flushSync();
  expect(send().disabled).toBe(true);
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[0]).toEqual(imported);
  await finishPreview();
  expect(printLabel).not.toHaveBeenCalled();
  expect(send().disabled).toBe(false);
  send().click();
  expect(printLabel).toHaveBeenCalledTimes(1);
  expect(vi.mocked(printLabel).mock.lastCall?.[0]).toEqual(imported);
});

it.each(["range start", "scope", "copies"])(
  "requires a separate click on the published batch after changing %s",
  async edit => {
    openDialog();
    if (edit !== "copies") {
      button("Row range").click();
      flushSync();
      if (edit === "scope") {
        changeStart();
        button("All rows").click();
        flushSync();
      }
    }
    await finishPreview();
    const old = send();
    expect(old.textContent.trim()).toBe("Print 2 labels");
    expect(old.disabled).toBe(false);

    if (edit === "range start") changeStart();
    if (edit === "scope") button("Row range").click();
    if (edit === "copies") copyStep("increaseCopies").click();
    old.click(); // Same stack, before Svelte has updated the visible button.
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    expect(send().disabled).toBe(true);
    expect(send().textContent.trim()).toBe("Updating preview…");

    await finishPreview();
    expect(send().textContent.trim()).toBe(edit === "copies" ? "Print 4 labels" : "Print 1 label");
    expect(send().disabled).toBe(false);
    expect(printBatch).not.toHaveBeenCalled();
    send().click();
    expect(printBatch).toHaveBeenCalledTimes(1);
    const rows = vi.mocked(printBatch).mock.calls[0][2];
    expect(rows.map(row => [row.sourceRow, row.quantity])).toEqual(
      edit === "copies" ? [[1, 2], [2, 2]] : [[2, 1]],
    );
  },
);

it("previews and steps through the source rows that will print, then reconfirms a narrower range", async () => {
  openDialog("sku,$times\nskip,0\nB,2\nskip,0\nD,1");
  const nav = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label} row"]`)!;
  const rowLabel = () => document.querySelector(".row-nav span")?.textContent;
  const previewSku = () => vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.variables?.sku;
  await finishPreview();
  expect([rowLabel(), previewSku(), nav("Previous").disabled]).toEqual(["ROW 2 OF 4", "B", true]);
  nav("Next").click();
  flushSync();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect([rowLabel(), previewSku(), nav("Next").disabled]).toEqual(["ROW 4 OF 4", "D", true]);
  nav("Previous").click();
  flushSync();
  await finishPreview();
  expect([rowLabel(), previewSku()]).toEqual(["ROW 2 OF 4", "B"]);

  button("Row range").click();
  flushSync();
  await finishPreview();
  const start = document.querySelector<HTMLInputElement>(".field.wide.range-fields input")!;
  start.value = "3";
  start.dispatchEvent(new Event("input", { bubbles: true }));
  send().click();
  flushSync();
  expect(printBatch).not.toHaveBeenCalled();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect([rowLabel(), previewSku(), nav("Previous").disabled]).toEqual(["ROW 4 OF 4", "D", true]);
  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity])).toEqual([[4, 1]]);
});

it("checks the source row and multiplied quantity even on a click queued before the preview updates", async () => {
  openDialog("sku,$times\nA,0\nB,32768");
  await finishPreview();
  const old = send();
  expect(old.disabled).toBe(false);
  copyStep("increaseCopies").click();
  old.click();
  flushSync();
  expect(printBatch).not.toHaveBeenCalled();
  expect(send().disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/Row 2.*65535/);
  await finishPreview();
  expect(send().disabled).toBe(true);
  copyStep("decreaseCopies").click();
  flushSync();
  await finishPreview();
  expect(send().disabled).toBe(false);
  send().click();
  expect(vi.mocked(printBatch).mock.calls[0][2].map(row => row.quantity)).toEqual([32768]);
});

it("revalidates the same large plan when switching between host copies and a 16-bit task", async () => {
  printerMeta.set(modelsLibrary.find(model => model.model === "B21"));
  openDialog("sku,$times\nA,65535\nB,1");
  await finishPreview();
  const old = send();
  expect(old.disabled).toBe(false);
  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  old.click();
  flushSync();
  await finishPreview();
  expect(printBatch).not.toHaveBeenCalled();
  expect(send().disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/Row 2.*B1.*65535/);
});

it("discards a rejected confirmation and its outstanding preview on close", async () => {
  const open = openDialog();
  await finishPreview();
  copyStep("increaseCopies").click();
  send().click();
  flushSync();
  const finishClosedPreview = renders.at(-1)!;
  document.querySelector<HTMLButtonElement>(".dialog-close")!.click();
  flushSync();
  open.current = true;
  flushSync();
  finishClosedPreview();
  await tick();
  expect(send().disabled).toBe(true);
  expect(document.body.textContent).not.toContain("$times is zero");
  expect(document.body.textContent).not.toContain("batch data changed");
  send().click();
  await finishPreview();
  expect(printBatch).not.toHaveBeenCalled();
  expect(send().disabled).toBe(false);
  send().click();
  expect(printBatch).toHaveBeenCalledTimes(1);
});

it("uses one clock reading across preview rows and submission, then takes a fresh one on reopen", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  const open = openDialog();
  await finishPreview();
  const firstPreview = vi.mocked(renderPrintCanvas).mock.lastCall?.[2];
  expect(firstPreview?.formatDate?.("ss")).toBe("01");
  expect(firstPreview?.variables?.sku).toBe("A");

  clock.mockReturnValue(2000);
  document.querySelector<HTMLButtonElement>('[aria-label="Next row"]')!.click();
  flushSync();
  await finishPreview();
  const nextPreview = vi.mocked(renderPrintCanvas).mock.lastCall?.[2];
  expect(nextPreview?.formatDate?.("ss")).toBe("01");
  expect(nextPreview?.variables?.sku).toBe("B");

  clock.mockReturnValue(3000);
  send().click();
  await tick();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]?.formatDate?.("ss")).toBe("01");
  expect(open.current).toBe(false);

  await vi.waitFor(() => expect(document.querySelector('[aria-label="Print"]')).toBeNull());
  open.current = true;
  flushSync();
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.formatDate?.("ss")).toBe("03");
});

it("keeps the latest confirmation when rapid copy edits finish out of order", async () => {
  openDialog();
  await finishPreview();
  copyStep("increaseCopies").click();
  send().click();
  flushSync();
  const firstEdit = renders.at(-1)!;
  copyStep("increaseCopies").click();
  flushSync();
  const secondEdit = renders.at(-1)!;
  copyStep("decreaseCopies").click();
  flushSync();
  secondEdit();
  await tick();
  expect(send().disabled).toBe(true);
  await finishPreview();
  firstEdit();
  await tick();
  expect(send().textContent.trim()).toBe("Print 4 labels");
  expect(send().disabled).toBe(false);
  expect(printBatch).not.toHaveBeenCalled();
  send().click();
  expect(printBatch).toHaveBeenCalledTimes(1);
  const rows = vi.mocked(printBatch).mock.calls[0][2];
  expect(rows.map(row => [row.sourceRow, row.quantity])).toEqual([[1, 2], [2, 2]]);
});

it("opens a positive batch from Quick Print without reporting zero or sending", async () => {
  const open = openDialog(positiveCsv, false);
  const quickPrint = vi.fn();
  const quick = mount(QuickPrint, {
    target: document.body,
    props: { batchEnabled: true, onQuickPrint: quickPrint, onOpenPrintDialog: () => open.current = true },
  });
  try {
    button("Print batch...").click();
    flushSync();
    expect(send().disabled).toBe(true);
    expect(document.body.textContent).not.toContain("$times is zero");
    await finishPreview();
    expect(send().textContent.trim()).toBe("Print 2 labels");
    expect(send().disabled).toBe(false);
    expect(quickPrint).not.toHaveBeenCalled();
    expect(printBatch).not.toHaveBeenCalled();
  } finally {
    await unmount(quick);
  }
});

it.each([
  [positiveCsv, false],
  ["sku,$times\nA,0\nB,0", true],
] as const)("reports zero copies only for a valid all-zero selection (%s)", async (csv, allZero) => {
  openDialog(csv);
  expect(send().disabled).toBe(true);
  expect(document.body.textContent.includes("$times is zero")).toBe(allZero);
  await finishPreview();
  expect(send().disabled).toBe(allZero);
  expect(document.body.textContent.includes("$times is zero")).toBe(allZero);
  expect(printBatch).not.toHaveBeenCalled();
});

it.each([
  { direction: "left", savedAxis: "x", otherAxis: "y" },
  { direction: "top", savedAxis: "y", otherAxis: "x" },
] as const)("keeps every preview resize within budget and redraws after an invalid $direction frame", async ({
  direction, savedAxis, otherAxis,
}) => {
  const size = { width: 240, height: 96 };
  const shift = { x: 16000 - size.width, y: 16000 - size.height };
  const saved = { x: 0, y: 0, offsetType: "outer" as const, [savedAxis]: shift[savedAxis] };
  const drawImage = vi.fn();
  const clearRect = vi.fn();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({ drawImage, clearRect } as unknown as CanvasRenderingContext2D);
  vi.mocked(renderPrintCanvas).mockImplementation(async (_, props) => {
    const result = planPrintOffset(props.size.width, props.size.height, props.offset);
    if (!result.ok) throw new Error(result.reason);
    // Only DOM dimensions are needed for the display buffer; no pixel storage.
    const frame = document.createElement("canvas");
    frame.width = result.plan.width;
    frame.height = result.plan.height;
    return frame;
  });
  dialog = mount(PrintDialog, { target: document.body, props: {
    open: true, dpmm: 8, batchEnabled: false, csvText: "", missingFontFamilies: [],
    getCanvasJson: () => ({ version: "7", objects: [] }),
    labelProps: { size, dpmm: 8, printDirection: direction, offset: saved },
  } });
  flushSync();
  const preview = document.querySelector<HTMLCanvasElement>(".label-prev")!;
  const writes: number[][] = [];
  for (const axis of ["width", "height"] as const) {
    const setter = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, axis)!.set!;
    vi.spyOn(preview, axis, "set").mockImplementation(value => {
      setter.call(preview, value);
      writes.push([preview.width, preview.height]);
    });
  }
  const change = async (axis: string, valuePx: number) => {
    const field = document.querySelector<HTMLInputElement>(`#pd-offset-${axis}`)!;
    // The dialog input is millimetres; keep the same design pixels at 8 dpmm.
    field.value = String(valuePx / 8);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    await tick();
  };
  const expectFrame = (axis: "x" | "y") => {
    const dimensions = axis === "x" ? [16000, size.height] : [size.width, 16000];
    expect([preview.width, preview.height]).toEqual(dimensions);
    const [frame, x, y] = drawImage.mock.lastCall!;
    expect([frame.width, frame.height, x, y]).toEqual([...dimensions, 0, 0]);
    expect(send().disabled).toBe(false);
  };
  await change(savedAxis, 0);
  await change(otherAxis, shift[otherAxis]);
  expectFrame(otherAxis);
  await change(otherAxis, 0);
  await change(savedAxis, shift[savedAxis]);
  expectFrame(savedAxis);

  await change(otherAxis, shift[otherAxis]);
  expect([preview.width, preview.height]).toEqual([1, 1]);
  expect(clearRect).toHaveBeenCalledWith(0, 0, 1, 1);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/pixel limit/);
  expect(send().disabled).toBe(true);
  send().click();
  expect(printLabel).not.toHaveBeenCalled();
  await change(otherAxis, 0);
  expectFrame(savedAxis);
  expect(writes.length).toBeGreaterThan(0);
  for (const [width, height] of writes) {
    expect(Math.max(width, height)).toBeLessThanOrEqual(MAX_LABEL_DIMENSION);
    expect(width * height, `${width} × ${height}`).toBeLessThanOrEqual(MAX_IMAGE_PIXELS);
  }
  send().click();
  expect(printLabel).toHaveBeenCalledTimes(1);
  expect(vi.mocked(printLabel).mock.lastCall?.[1]).toMatchObject({ size, printDirection: direction, offset: saved });
});

it("passes the adjustable Atkinson mode and its parameters to preview and batch print", async () => {
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  expect(mode.value).toBe("threshold");
  expect(document.querySelector("#pd-strength")).toBeNull();

  mode.value = "atkinson";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(send().disabled).toBe(true);

  const strength = document.querySelector<HTMLInputElement>("#pd-strength")!;
  strength.value = "1.5";
  strength.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  const serpentine = button("Serpentine: On");
  expect(serpentine.getAttribute("aria-pressed")).toBe("true");
  serpentine.click();
  flushSync();
  expect(button("Serpentine: Off").getAttribute("aria-pressed")).toBe("false");
  expect(send().disabled).toBe(true);

  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "atkinson",
    threshold: 140,
    strength: 1.5,
    serpentine: false,
  });
  expect(send().disabled).toBe(false);
  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcess: "atkinson",
    threshold: 140,
    strength: 1.5,
    serpentine: false,
  });
});

it.each([
  [
    "bayer", "200", "Bayer 8×8 (adjustable threshold) · 200",
    "1-BIT PREVIEW - BAYER 8×8 (ADJUSTABLE THRESHOLD)",
  ],
  ["bayer8", null, "Bayer 8×8", "1-BIT PREVIEW - BAYER 8×8"],
  ["bayer2", null, "Bayer 2×2", "1-BIT PREVIEW - BAYER 2×2"],
  ["bayer4", null, "Bayer 4×4", "1-BIT PREVIEW - BAYER 4×4"],
] as const)(
  "keeps %s distinct in preview, summary and batch print",
  async (selected, thresholdValue, summary, caption) => {
    openDialog();
    await finishPreview();
    const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
    mode.value = selected;
    mode.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
    expect(document.querySelector("#pd-strength")).toBeNull();
    if (thresholdValue !== null) {
      const threshold = document.querySelector<HTMLInputElement>("#pd-threshold")!;
      expect(threshold.value).toBe("140");
      threshold.value = thresholdValue;
      threshold.dispatchEvent(new Event("input", { bubbles: true }));
      flushSync();
    } else {
      expect(document.querySelector("#pd-threshold")).toBeNull();
    }
    expect(previewCaption()).toBe(caption);
    expect(group("prepress").textContent).toContain(summary);
    expect(send().disabled).toBe(true);
    await finishPreview();
    const expected = {
      postProcess: selected,
      threshold: thresholdValue === null ? 140 : Number(thresholdValue),
    };
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject(expected);
    expect(send().disabled).toBe(false);
    send().click();
    expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject(expected);
  },
);

it("passes the adjustable Atkinson parameters to single-label print", async () => {
  openDialog("", true, undefined, false);
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "atkinson";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  await finishPreview();
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({
    postProcess: "atkinson",
    threshold: 140,
    strength: 1,
    serpentine: true,
  });
});

it.each([
  ["bayer", "140", "1-BIT PREVIEW - BAYER 8×8 (ADJUSTABLE THRESHOLD)"],
  ["bayer", "200", "1-BIT PREVIEW - BAYER 8×8 (ADJUSTABLE THRESHOLD)"],
  ["bayer8", null, "1-BIT PREVIEW - BAYER 8×8"],
] as const)(
  "passes %s (%s) parameters to preview and single-label print",
  async (selected, thresholdValue, caption) => {
    openDialog("", true, undefined, false);
    await finishPreview();
    const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
    mode.value = selected;
    mode.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
    if (thresholdValue !== null) {
      const threshold = document.querySelector<HTMLInputElement>("#pd-threshold")!;
      threshold.value = thresholdValue;
      threshold.dispatchEvent(new Event("input", { bubbles: true }));
      flushSync();
      await finishPreview();
      expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
        postProcess: selected,
        threshold: Number(thresholdValue),
      });
    } else {
      expect(document.querySelector("#pd-threshold")).toBeNull();
      await finishPreview();
      expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
        postProcess: selected,
        threshold: 140,
      });
    }
    expect(previewCaption()).toBe(caption);
    send().click();
    expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({
      postProcess: selected,
      threshold: thresholdValue === null ? 140 : Number(thresholdValue),
    });
  },
);

it("hides the threshold for fixed Bayer and restores the adjustable Bayer threshold", async () => {
  openDialog("", true, undefined, false);
  await finishPreview();
  choosePostProcess("bayer");
  moveRange(thresholdInput(), "200");
  choosePostProcess("bayer8");
  expect(document.querySelector("#pd-threshold")).toBeNull();
  expect(group("prepress").textContent).not.toContain("200");
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "bayer8",
    threshold: 200,
  });
  choosePostProcess("bayer");
  expect(thresholdInput().value).toBe("200");
  expect(group("prepress").textContent).toContain("Bayer 8×8 (adjustable threshold) · 200");
});

it("passes the screentone mode and its four parameters to preview and print", async () => {
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "screentone";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();

  expect(document.querySelector("#pd-threshold")).not.toBeNull();
  expect(document.querySelector("#pd-strength")).toBeNull();
  const dotSize = document.querySelector<HTMLInputElement>("#pd-screentone-dot-size")!;
  const angle = document.querySelector<HTMLInputElement>("#pd-screentone-angle")!;
  const contrast = document.querySelector<HTMLInputElement>("#pd-contrast")!;
  expect(dotSize.value).toBe("5");
  expect(angle.value).toBe("45");
  expect(contrast.value).toBe("60");
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "screentone",
    threshold: 140,
    screentoneDotSize: 5,
    screentoneAngle: 45,
    contrast: 60,
  });
  expect(send().disabled).toBe(false);

  // Each control feeds the preview key, so a change must wait for a new render.
  for (const [input, value] of [[dotSize, "3"], [angle, "30"], [contrast, "30"]] as const) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(send().disabled).toBe(true);
    await finishPreview();
    expect(send().disabled).toBe(false);
  }
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "screentone",
    threshold: 140,
    screentoneDotSize: 3,
    screentoneAngle: 30,
    contrast: 30,
  });

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcess: "screentone",
    threshold: 140,
    screentoneDotSize: 3,
    screentoneAngle: 30,
    contrast: 30,
  });
});

it("toggles whole-page invert and mirror independently for preview and print", async () => {
  openDialog();
  await finishPreview();
  const invert = button("Invert: Off");
  const mirror = button("Horizontal mirror: Off");
  expect(invert.getAttribute("aria-pressed")).toBe("false");
  expect(mirror.getAttribute("aria-pressed")).toBe("false");
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcessInvert: false,
    postProcessMirror: false,
  });

  invert.click();
  flushSync();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcessInvert: true,
    postProcessMirror: false,
  });

  mirror.click();
  flushSync();
  expect(button("Invert: On").getAttribute("aria-pressed")).toBe("true");
  expect(button("Horizontal mirror: On").getAttribute("aria-pressed")).toBe("true");
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcessInvert: true,
    postProcessMirror: true,
  });

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcessInvert: true,
    postProcessMirror: true,
  });
});

it("passes the two pre-press switches to single-label print", async () => {
  openDialog("", true, undefined, false);
  await finishPreview();
  button("Invert: Off").click();
  flushSync();
  await finishPreview();
  button("Horizontal mirror: Off").click();
  flushSync();
  await finishPreview();
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({
    postProcessInvert: true,
    postProcessMirror: true,
  });
});

it("uses the supplied offline Chinese labels and accessible names", async () => {
  openDialog(positiveCsv, true, printDialogText.zh_cn);
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  expect(mode.getAttribute("aria-label")).toBe("处理方式");
  expect(previewCaption()).toBe("单色预览 - 阈值化");
  expect(Array.from(mode.options).map(option => option.textContent)).toEqual([
    "阈值化",
    "红黑双阈值",
    "Atkinson",
    "Floyd–Steinberg",
    "Jarvis–Judice–Ninke",
    "Stucki",
    "Bayer 2×2",
    "Bayer 4×4",
    "Bayer 8×8",
    "Bayer 8×8（可调阈值）",
    "网点",
    "灰度",
  ]);
  mode.value = "bayer";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("单色预览 - Bayer 8×8（可调阈值）");
  expect(group("prepress").textContent).toContain("Bayer 8×8（可调阈值） · 140");
  expect(document.querySelector("#pd-threshold")?.getAttribute("aria-label")).toBe("打印阈值");
  expect(button("反相: 关").getAttribute("aria-pressed")).toBe("false");
  expect(button("反相: 关").getAttribute("aria-label")).toBe("反相: 关");
  expect(button("水平镜像: 关").getAttribute("aria-pressed")).toBe("false");
  expect(button("水平镜像: 关").getAttribute("aria-label")).toBe("水平镜像: 关");

  mode.value = "atkinson";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("单色预览 - Atkinson");
  expect(document.querySelector("#pd-strength")?.getAttribute("aria-label")).toBe("扩散强度");
  expect(button("蛇形扫描: 开").getAttribute("aria-label")).toBe("蛇形扫描: 开");

  mode.value = "jjn";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("单色预览 - Jarvis–Judice–Ninke");
  expect(document.querySelector("#pd-strength")?.getAttribute("aria-label")).toBe("扩散强度");

  mode.value = "screentone";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("单色预览 - 网点");
  expect(document.querySelector("#pd-screentone-dot-size")?.getAttribute("aria-label")).toBe("点尺寸");
  expect(document.querySelector("#pd-screentone-angle")?.getAttribute("aria-label")).toBe("角度");
  expect(document.querySelector("#pd-contrast")?.getAttribute("aria-label")).toBe("对比度");

  mode.value = "grayscale";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("灰度预览");
  expect(document.querySelector("#pd-threshold")).toBeNull();
  expect(document.querySelector("#pd-contrast")?.getAttribute("aria-label")).toBe("对比度");
  expect(document.querySelector("#pd-brightness")?.getAttribute("aria-label")).toBe("亮度");
  expect(document.querySelector("#pd-brightness")?.getAttribute("aria-valuetext")).toBe("128");

  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  flushSync();
  mode.value = "threshold_rb";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("双色预览 - 红黑双阈值");
  expect(document.querySelector("#pd-threshold")?.getAttribute("aria-label")).toBe("打印阈值");
  expect(document.querySelector("#pd-threshold-red")?.getAttribute("aria-label")).toBe("红色阈值");
  expect(document.querySelector("#pd-threshold-red")?.getAttribute("aria-valuetext")).toBe("100");
});

it.each(["en", "zh_cn"] as const)(
  "renders four native optgroups with twelve unique prepress modes in %s",
  async locale => {
    const labels = printDialogText[locale];
    openDialog("", true, labels, false);
    await finishPreview();
    const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
    expect(mode.tagName).toBe("SELECT");
    expect(mode.getAttribute("aria-label")).toBe(labels.processingMode);
    expect(Array.from(mode.querySelectorAll("optgroup")).map(group => group.label)).toEqual(
      locale === "zh_cn"
        ? ["基础处理", "误差扩散", "有序抖动", "其他处理"]
        : ["Basic", "Error diffusion", "Ordered dithering", "Other"],
    );
    expect(Array.from(mode.querySelectorAll("optgroup")).map(group =>
      Array.from(group.querySelectorAll("option")).map(option => option.value))).toEqual([
      ["threshold", "threshold_rb"],
      ["atkinson", "floyd_steinberg", "jjn", "stucki"],
      ["bayer2", "bayer4", "bayer8", "bayer"],
      ["screentone", "grayscale"],
    ]);
    expect(Array.from(mode.options).map(option => option.value)).toEqual([
      "threshold", "threshold_rb",
      "atkinson", "floyd_steinberg", "jjn", "stucki",
      "bayer2", "bayer4", "bayer8", "bayer",
      "screentone", "grayscale",
    ]);
    expect(new Set(Array.from(mode.options).map(option => option.value)).size).toBe(12);
    expect(Array.from(mode.options).map(option => option.textContent)).toEqual(
      locale === "zh_cn"
        ? [
          "阈值化", "红黑双阈值",
          "Atkinson", "Floyd–Steinberg", "Jarvis–Judice–Ninke", "Stucki",
          "Bayer 2×2", "Bayer 4×4", "Bayer 8×8", "Bayer 8×8（可调阈值）",
          "网点", "灰度",
        ]
        : [
          "Threshold", "Threshold (red/black)",
          "Atkinson", "Floyd–Steinberg", "Jarvis–Judice–Ninke", "Stucki",
          "Bayer 2×2", "Bayer 4×4", "Bayer 8×8", "Bayer 8×8 (adjustable threshold)",
          "Screentone", "Grayscale",
        ],
    );
    const groupTitles = Object.values(labels.modeGroups);
    expect(Array.from(mode.options).some(option =>
      groupTitles.includes(option.value) || groupTitles.includes(option.textContent ?? ""))).toBe(false);
    choosePostProcess("bayer");
    expect(previewCaption()).toContain(
      locale === "en" ? labels.modes.bayer.toUpperCase() : labels.modes.bayer,
    );
    expect(group("prepress").textContent).toContain(labels.modes.bayer);
  },
);

it("localizes grouped Bayer options, summary and caption on a live language change", async () => {
  openClassDialog("", printDialogText.en, undefined, false);
  await finishPreview();
  choosePostProcess("bayer");
  expect(previewCaption()).toBe("1-BIT PREVIEW - BAYER 8×8 (ADJUSTABLE THRESHOLD)");
  expect(group("prepress").textContent)
    .toContain("Bayer 8×8 (adjustable threshold) · 140");
  await finishPreview();
  const previewRenders = vi.mocked(renderPrintCanvas).mock.calls.length;

  classDialog!.$set({ labels: printDialogText.zh_cn, interfaceLocale: "zh_cn" });
  flushSync();
  expect(postProcessSelect().value).toBe("bayer");
  expect(previewCaption()).toBe("单色预览 - Bayer 8×8（可调阈值）");
  expect(group("prepress").textContent).toContain("Bayer 8×8（可调阈值） · 140");
  expect(Array.from(postProcessSelect().querySelectorAll("optgroup")).map(item => item.label))
    .toEqual(["基础处理", "误差扩散", "有序抖动", "其他处理"]);
  expect(vi.mocked(renderPrintCanvas).mock.calls.length).toBe(previewRenders);
});

it("previews grayscale with brightness and matches the SDK page color", async () => {
  // D11_H selects D110M_V4, the bundled task that advertises grayscale.
  printerMeta.set(modelsLibrary.find(model => model.model === "D11_H"));
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "grayscale";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();

  expect(document.querySelector("#pd-threshold")).toBeNull();
  expect(document.querySelector("#pd-strength")).toBeNull();
  const contrast = document.querySelector<HTMLInputElement>("#pd-contrast")!;
  const brightness = document.querySelector<HTMLInputElement>("#pd-brightness")!;
  expect(contrast.value).toBe("60");
  expect(brightness.value).toBe("128");
  expect(contrast.getAttribute("aria-label")).toBe("Contrast");
  expect(brightness.getAttribute("aria-label")).toBe("Brightness");
  expect(previewCaption()).toBe("GRAYSCALE PREVIEW");
  expect(send().disabled).toBe(true);

  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "grayscale",
    contrast: 60,
    brightness: 128,
    pageColor: PageColorType.Grayscale,
  });
  expect(send().disabled).toBe(false);

  // Each control feeds the preview key, so a change must wait for a new render.
  brightness.value = "64";
  brightness.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "grayscale",
    contrast: 60,
    brightness: 64,
    pageColor: PageColorType.Grayscale,
  });

  // A device without the SDK grayscale capability keeps the same gray page
  // but the preview checks it as the single-color encoding it will receive.
  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  flushSync();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "grayscale",
    brightness: 64,
    pageColor: PageColorType.SingleColor,
  });

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcess: "grayscale",
    contrast: 60,
    brightness: 64,
  });
});

it("offers red/black only when the SDK task supports double color", async () => {
  // D110 has no double-color capability, so the option must not be selectable
  // and no red control shows.
  printerMeta.set(modelsLibrary.find(model => model.model === "D110"));
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  const redOption = Array.from(mode.options).find(option => option.value === "threshold_rb")!;
  expect(redOption.textContent).toBe("Threshold (red/black)");
  expect(redOption.disabled).toBe(true);
  expect(document.querySelector("#pd-threshold-red")).toBeNull();

  // B1 is the bundled SDK task that advertises SupportDoubleColor.
  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  flushSync();
  expect(redOption.disabled).toBe(false);
  mode.value = "threshold_rb";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();

  expect(document.querySelector("#pd-threshold")?.getAttribute("aria-label")).toBe("Threshold");
  const red = document.querySelector<HTMLInputElement>("#pd-threshold-red")!;
  expect(red.value).toBe("100");
  expect(red.getAttribute("aria-label")).toBe("Red threshold");
  expect(previewCaption()).toBe("DOUBLE-COLOR PREVIEW - THRESHOLD (RED/BLACK)");
  expect(send().disabled).toBe(true);

  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "threshold_rb",
    threshold: 140,
    thresholdRed: 100,
    pageColor: PageColorType.DoubleColor,
  });
  expect(send().disabled).toBe(false);

  red.value = "60";
  red.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "threshold_rb",
    threshold: 140,
    thresholdRed: 60,
    pageColor: PageColorType.DoubleColor,
  });

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcess: "threshold_rb",
    threshold: 140,
    thresholdRed: 60,
  });
});

it("falls back to the plain threshold when the task loses double-color support", async () => {
  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "threshold_rb";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  await finishPreview();
  expect(send().disabled).toBe(false);

  // D11 selects D11_V1, which has no double-color capability. The selected
  // mode returns to the plain threshold before another preview is rendered.
  printerMeta.set(modelsLibrary.find(model => model.model === "D11"));
  flushSync();
  expect(mode.value).toBe("threshold");
  expect(Array.from(mode.options).find(option => option.value === "threshold_rb")!.disabled).toBe(true);
  expect(document.querySelector("#pd-threshold-red")).toBeNull();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "threshold",
    threshold: 140,
    pageColor: PageColorType.SingleColor,
  });

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcess: "threshold",
  });
});

it("passes red/black parameters to single-label print", async () => {
  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  openDialog("", true, undefined, false);
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "threshold_rb";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  const red = document.querySelector<HTMLInputElement>("#pd-threshold-red")!;
  red.value = "55";
  red.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  await finishPreview();
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({
    postProcess: "threshold_rb",
    threshold: 140,
    thresholdRed: 55,
  });
});

const thresholdInput = () => document.querySelector<HTMLInputElement>("#pd-threshold")!;
const thresholdRedInput = () => document.querySelector<HTMLInputElement>("#pd-threshold-red")!;
const moveRange = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};

it("passes grayscale parameters to single-label print", async () => {
  openDialog("", true, undefined, false);
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "grayscale";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  const contrast = document.querySelector<HTMLInputElement>("#pd-contrast")!;
  const brightness = document.querySelector<HTMLInputElement>("#pd-brightness")!;
  contrast.value = "0";
  contrast.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  brightness.value = "255";
  brightness.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  await finishPreview();
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({
    postProcess: "grayscale",
    contrast: 0,
    brightness: 255,
  });
});

it("passes screentone parameters to single-label print", async () => {
  openDialog("", true, undefined, false);
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "screentone";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  const angle = document.querySelector<HTMLInputElement>("#pd-screentone-angle")!;
  angle.value = "0";
  angle.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  await finishPreview();
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({
    postProcess: "screentone",
    threshold: 140,
    screentoneDotSize: 5,
    screentoneAngle: 0,
    contrast: 60,
  });
});

it("passes the new error-diffusion modes and their parameters to preview and print", async () => {
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;

  const titles = {
    floyd_steinberg: "FLOYD–STEINBERG",
    jjn: "JARVIS–JUDICE–NINKE",
    stucki: "STUCKI",
  } as const;
  for (const selected of ["floyd_steinberg", "jjn", "stucki"] as const) {
    mode.value = selected;
    mode.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
    expect(document.querySelector("#pd-threshold")).not.toBeNull();
    expect(document.querySelector("#pd-strength")).not.toBeNull();
    expect(send().disabled).toBe(true);
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
      postProcess: selected,
      threshold: 140,
      strength: 1,
      serpentine: true,
    });
    expect(send().disabled).toBe(false);
    expect(previewCaption()).toBe(`1-BIT PREVIEW - ${titles[selected]}`);
  }

  const strength = document.querySelector<HTMLInputElement>("#pd-strength")!;
  strength.value = "0.7";
  strength.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  button("Serpentine: On").click();
  flushSync();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "stucki",
    threshold: 140,
    strength: 0.7,
    serpentine: false,
  });
  expect(send().disabled).toBe(false);
  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({
    postProcess: "stucki",
    threshold: 140,
    strength: 0.7,
    serpentine: false,
  });
});

it("keeps the original English preview caption", async () => {
  openDialog();
  await finishPreview();
  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  expect(previewCaption()).toBe("1-BIT PREVIEW - THRESHOLD");

  mode.value = "atkinson";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("1-BIT PREVIEW - ATKINSON");

  mode.value = "bayer8";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("1-BIT PREVIEW - BAYER 8×8");

  mode.value = "bayer";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("1-BIT PREVIEW - BAYER 8×8 (ADJUSTABLE THRESHOLD)");

  mode.value = "floyd_steinberg";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("1-BIT PREVIEW - FLOYD–STEINBERG");

  mode.value = "screentone";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(previewCaption()).toBe("1-BIT PREVIEW - SCREENTONE");
});

// P1-092: the original NiimBlue dialog offers speed only on the D110M_V4 task.
const speedTask = () => modelsLibrary.find(model => model.model === "D11_H")!;
const speedSelect = () => document.querySelector<HTMLSelectElement>("#pd-speed");
const chooseSpeed = (value: "0" | "1") => {
  const select = speedSelect()!;
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};

it("hides the speed on an unsupported task and never sends the stored device's value", async () => {
  printerMeta.set(modelsLibrary.find(model => model.model === "B21")!);
  localStorage.setItem("saved_preview_props", JSON.stringify({ speed: 0, future: { keep: true } }));
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();

  expect(speedSelect()).toBeNull();
  expect(localStorage.getItem("saved_preview_props")).toBe(JSON.stringify({ speed: 0, future: { keep: true } }));

  await finishPreview();
  send().click();
  await tick();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ speed: 1 });
});

it("sends one task-level speed for a per-row batch", async () => {
  printerMeta.set(speedTask());
  openDialog(positiveCsv);
  await finishPreview();
  chooseSpeed("0");
  flushSync();

  await finishPreview();
  send().click();
  await tick();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({ speed: 0 });
  expect(vi.mocked(printBatch).mock.calls[0][2].map(row => row.sourceRow)).toEqual([1, 2]);
});

const labelTypeTask = () => modelsLibrary.find(model => model.model === "B1")!;
const labelTypeSelect = () => document.querySelector<HTMLSelectElement>("#pd-label-type");
const labelTypeOptions = () => Array.from(labelTypeSelect()!.options);
const labelTypeOption = (value: LabelType) =>
  labelTypeOptions().find(option => option.value === String(value))!;
const chooseLabelType = (value: LabelType) => {
  const select = labelTypeSelect()!;
  select.value = String(value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};
const setRfidType = (type: LabelType) => rfidInfo.set({
  labelRfidInfo: { tagPresent: true, consumablesType: type },
} as never);

it("lists every numeric label type and marks only the model's supported types", async () => {
  printerMeta.set(labelTypeTask());
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();

  expect(labelTypeSelect()).not.toBeNull();
  expect(labelTypeOptions().map(option => option.value))
    .toEqual(["0", "1", "2", "3", "4", "5", "6", "10", "11"]);
  expect(labelTypeOption(LabelType.Invalid).textContent).toContain("Invalid");
  expect(labelTypeOption(LabelType.WithGaps).textContent).toContain("With gaps");
  expect(labelTypeOption(LabelType.Black).textContent).toContain("Black");
  expect(labelTypeOption(LabelType.Transparent).textContent).toContain("Transparent");
  // B1 supports WithGaps, Black and Transparent. Unsupported values stay
  // selectable, matching the original non-filtered list.
  for (const supported of [LabelType.WithGaps, LabelType.Black, LabelType.Transparent]) {
    expect(labelTypeOption(supported).textContent, String(supported)).toContain("✔");
  }
  for (const unsupported of [LabelType.Invalid, LabelType.Continuous, LabelType.Perforated, LabelType.PvcTag,
    LabelType.BlackMarkGap, LabelType.HeatShrinkTube]) {
    expect(labelTypeOption(unsupported).textContent, String(unsupported)).not.toContain("✔");
  }
});

it("opens at WithGaps for no RFID and ignores an Invalid 0 RFID tag", async () => {
  printerMeta.set(labelTypeTask());
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();
  expect(labelTypeSelect()?.value).toBe(String(LabelType.WithGaps));

  await unmount(dialog);
  setRfidType(LabelType.Invalid);
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();
  expect(labelTypeSelect()?.value).toBe(String(LabelType.WithGaps));
});

it("sends the selected label type as one task-level value for a per-row batch", async () => {
  printerMeta.set(labelTypeTask());
  openDialog(positiveCsv);
  await finishPreview();
  chooseLabelType(LabelType.Transparent);
  flushSync();

  await finishPreview();
  send().click();
  await tick();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({ labelType: LabelType.Transparent });
  expect(vi.mocked(printBatch).mock.calls[0][2].map(row => row.sourceRow)).toEqual([1, 2]);
});

const taskModel = (name: string) => modelsLibrary.find(model => model.model === name)!;
const printerInfoValue = (modelId?: number, protocolVersion?: number) => ({
  ...createPrinterInfo(),
  modelId,
  protocolVersion,
});
const printTaskSelect = () => document.querySelector<HTMLSelectElement>("#pd-print-task");
const printTaskOptions = () => Array.from(printTaskSelect()!.options);
const printTaskOption = (name: string) =>
  printTaskOptions().find(option => option.value === name)!;
const choosePrintTask = (name: string) => {
  const select = printTaskSelect()!;
  select.value = name;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};
it("lists every SDK print task and shows detection separately", async () => {
  printerMeta.set(taskModel("B1"));
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();

  expect(printTaskSelect()).not.toBeNull();
  expect(printTaskOptions().map(option => option.value)).toEqual(["auto", ...printTaskNames]);
  expect(printTaskSelect()?.value).toBe("auto");
  expect(printTaskOption("auto").textContent).toContain("Auto-detect (B1)");
  for (const name of printTaskNames) expect(printTaskOption(name).textContent?.trim()).toBe(name);
});

it("adapts to metadata that arrives after opening unless a task was chosen", async () => {
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();
  // With no model information yet the original B1 default is used.
  expect(taskSummary()).toContain("Default · B1");
  printerMeta.set(taskModel("D11_H"));
  flushSync();
  await finishPreview();
  expect(taskSummary()).toContain("Auto · D110M_V4");
  choosePrintTask("B1");
  printerMeta.set(taskModel("D110"));
  flushSync();
  await finishPreview();
  expect(printTaskSelect()?.value).toBe("B1");
  expect(taskSummary()).toContain("Manual · B1");
  expect(printTaskOption("auto").textContent).toContain("(D110)");
  choosePrintTask("auto");
  expect(taskSummary()).toContain("Auto · D110");
});

it("keeps B1 and every SDK task when the model id has no metadata", async () => {
  // P1-137 / D04: the SDK cannot map an unknown model id to a task. The
  // dialog keeps NiimBlue's B1 default, still offers every manual task, and
  // must not invent a check mark without model metadata.
  printerMeta.set(undefined);
  printerInfo.set(printerInfoValue(65535, 4));
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();

  expect(taskSummary()).toContain("Default · B1");
  expect(printTaskOptions().map(option => option.value)).toEqual(["auto", ...printTaskNames]);

  send().click();
  await tick();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ printTaskName: "B1" });
});

it("follows the model protocol version until a task is chosen", async () => {
  // P1-137 / D04: D110_M is B1 until the protocol version reports 4, then the
  // exact model+protocol rule selects D110M_V4. Only an explicit choice stops
  // the live detection from taking over.
  printerMeta.set(taskModel("D110_M"));
  printerInfo.set(printerInfoValue(2320));
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();
  expect(taskSummary()).toContain("Auto · B1");

  printerInfo.set(printerInfoValue(2320, 4));
  flushSync();
  await finishPreview();
  expect(taskSummary()).toContain("Auto · D110M_V4");
  choosePrintTask("B1");
  printerInfo.set(printerInfoValue(2320, 3));
  flushSync();
  await finishPreview();
  expect(taskSummary()).toContain("Manual · B1");
});

it("sends the explicitly selected task for a single label and a per-row batch", async () => {
  printerMeta.set(taskModel("B21"));
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();
  choosePrintTask("D110M_V4");
  await finishPreview();
  send().click();
  await tick();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ printTaskName: "D110M_V4" });

  await unmount(dialog);
  printerMeta.set(taskModel("B21"));
  openDialog(positiveCsv);
  await finishPreview();
  choosePrintTask("B1");
  await finishPreview();
  send().click();
  await tick();
  expect(vi.mocked(printBatch).mock.lastCall?.[3]).toMatchObject({ printTaskName: "B1" });
});

it("updates capability options and previews when the task changes", async () => {
  printerMeta.set(taskModel("B1"));
  openDialog(positiveCsv, true, undefined, false);
  await finishPreview();
  expect(document.querySelector("#pd-speed")).toBeNull();

  const mode = document.querySelector<HTMLSelectElement>("#pd-post-process")!;
  mode.value = "threshold_rb";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(document.querySelector("#pd-threshold-red")).not.toBeNull();

  // D110M_V4 adds the speed option and still supports red/black.
  choosePrintTask("D110M_V4");
  flushSync();
  await finishPreview();
  expect(document.querySelector("#pd-speed")).not.toBeNull();
  expect(document.querySelector("#pd-threshold-red")).not.toBeNull();
  // The preview is encoded for the selected task, not the connected model.
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "threshold_rb",
    pageColor: PageColorType.DoubleColor,
  });

  // D110 has neither the speed option nor the double-color capability; the
  // selected red/black mode falls back to the plain threshold.
  choosePrintTask("D110");
  flushSync();
  expect(document.querySelector("#pd-speed")).toBeNull();
  expect(mode.value).toBe("threshold");
  expect(Array.from(mode.options).find(option => option.value === "threshold_rb")!.disabled).toBe(true);
  expect(document.querySelector("#pd-threshold-red")).toBeNull();
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
    postProcess: "threshold",
    pageColor: PageColorType.SingleColor,
  });
});

it("applies the selected task's batch quantity limit, not the detected model's", async () => {
  // B21_V1 sends individual copies and accepts a huge host-total; B1 is 16-bit.
  printerMeta.set(taskModel("B21"));
  openDialog("sku,$times\nA,65535\nB,2");
  await finishPreview();
  expect(send().disabled).toBe(false);

  choosePrintTask("B1");
  flushSync();
  expect(send().disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/B1.*65535/);
});

const editCopies = (raw: string, commit = true) => {
  const input = document.querySelector<HTMLInputElement>("#pd-copies")!;
  input.value = raw;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  if (commit) input.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};

it("F35 blocks invalid copies and commits only a finished valid count to single print", async () => {
  localStorage.setItem("saved_preview_props", JSON.stringify({ quantity: 7, density: 4 }));
  openDialog("", true, undefined, false);
  await finishPreview();
  for (const raw of ["", "0", "100", "1.5"]) {
    editCopies(raw);
    expect(send().disabled).toBe(true);
    expect(document.querySelector("#pd-copies-lock")).toBeNull();
    expect(document.querySelector("#pd-invalid-copies")?.textContent).toContain("99");
    send().dispatchEvent(new Event("click", { bubbles: true }));
    expect(printLabel).not.toHaveBeenCalled();
  }
  editCopies("2", false);
  expect(JSON.parse(localStorage.getItem("saved_preview_props")!).quantity).toBe(7);
  editCopies("25");
  await finishPreview();
  expect(JSON.parse(localStorage.getItem("saved_preview_props")!)).toEqual({ quantity: 7, density: 4 });
  expect(send().disabled).toBe(false);
  send().click();
  await tick();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ quantity: 25, density: 3 });
});

it("F35 multiplies typed copies by CSV row quantities while skipping zero", async () => {
  openDialog("sku,$times\nA,1\nB,0\nC,2");
  await finishPreview();
  editCopies("4");
  await finishPreview();
  expect(send().textContent.trim()).toBe("Print 12 labels");
  send().click();
  await tick();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity])).toEqual([
    [1, 4], [3, 8],
  ]);
});

it("F37 pairs density buttons with a read-only number and applies the selected device level to printing", async () => {
  printerMeta.set(taskModel("B1"));
  localStorage.setItem("saved_preview_props", JSON.stringify({ density: 2 }));
  openDialog("", true, undefined, false);
  await finishPreview();

  const value = densityInput();
  const group = value.closest(".stepper")!;
  expect(value.tagName).toBe("OUTPUT");
  expect(group.getAttribute("aria-label")).toBe("Density");
  expect(Array.from(group.children, child => child.tagName)).toEqual(["BUTTON", "OUTPUT", "BUTTON"]);
  expect(group.querySelector("input")).toBeNull();
  expect(group.querySelector("select")).toBeNull();
  expect(group.querySelector("[aria-haspopup]")).toBeNull();
  expect(value.textContent).toBe("3");
  expect(value.getAttribute("aria-label")).toBe("Density 1 to 5");
  const [decrease, increase] = group.querySelectorAll<HTMLButtonElement>("button");
  expect(decrease.getAttribute("aria-label")).toBe("Decrease density");
  expect(increase.getAttribute("aria-label")).toBe("Increase density");
  decrease.click();
  flushSync();
  decrease.click();
  flushSync();
  expect(value.textContent).toBe("1");
  expect(decrease.disabled).toBe(true);
  // Typing, paste, wheel and synthetic input events cannot change the readout.
  value.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true }));
  value.dispatchEvent(new Event("input", { bubbles: true }));
  value.dispatchEvent(new Event("change", { bubbles: true }));
  value.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true }));
  flushSync();
  expect(value.textContent).toBe("1");
  expect(JSON.parse(localStorage.getItem("saved_preview_props")!).density).toBe(2);
  increase.click();
  flushSync();
  increase.click();
  flushSync();
  increase.click();
  flushSync();
  expect(value.textContent).toBe("4");
  expect(JSON.parse(localStorage.getItem("saved_preview_props")!).density).toBe(2);
  increase.click();
  flushSync();
  expect(value.textContent).toBe("5");
  expect(increase.disabled).toBe(true);
  expect(JSON.parse(localStorage.getItem("saved_preview_props")!).density).toBe(2);
  send().click();
  await tick();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ quantity: 1, density: 5 });
});

it("keeps the copies +/- controls out of the tab order while density buttons, copies input and names stay usable", async () => {
  printerMeta.set(taskModel("B1"));
  openDialog("", true, printDialogText.en, false);
  await finishPreview();

  const copies = document.querySelector<HTMLInputElement>("#pd-copies")!;
  const copiesButtons = [...copies.closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button")];
  expect(copiesButtons).toHaveLength(2);
  expect(copiesButtons.map(button => button.tabIndex)).toEqual([-1, -1]);
  expect(copiesButtons[0].getAttribute("aria-label")).toBe(printDialogText.en.decreaseCopies);
  expect(copiesButtons[1].getAttribute("aria-label")).toBe(printDialogText.en.increaseCopies);
  expect(copies.tabIndex).toBe(0);

  const density = document.querySelector<HTMLElement>("#pd-density")!;
  const densityButtons = [...density.closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button")];
  expect(densityButtons).toHaveLength(2);
  expect(densityButtons.map(button => button.tabIndex)).toEqual([0, 0]);
  expect(density.tabIndex).toBe(-1);
});

it("keeps mouse-focused copies step buttons in their DOM neighbor order on Tab without adding them to the keyboard order", async () => {
  connectionState.set("disconnected");
  openDialog("", true, printDialogText.en, false);
  await finishPreview();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const close = dialog.querySelector<HTMLButtonElement>(".dlg-head .x")!;
  const input = copiesInput();
  const [minus, plus] = [...input.closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button")];
  const [densityMinus, densityPlus] = [...densityInput().closest(".stepper")!
    .querySelectorAll<HTMLButtonElement>("button")];
  const cancel = dialog.querySelector<HTMLButtonElement>(".foot-btns .ghost")!;
  expect(send().disabled).toBe(true);
  expect([minus.tabIndex, plus.tabIndex]).toEqual([-1, -1]);
  expect([densityMinus.tabIndex, densityPlus.tabIndex]).toEqual([0, 0]);

  const tabbables = () => [...dialog.querySelectorAll<HTMLElement>(
    "button, input, select, textarea, a[href], [tabindex]",
  )].filter(element => element.tabIndex >= 0 && !element.matches(":disabled") &&
    !element.closest("[hidden], [inert]") && element.getClientRects().length > 0);
  const tabFrom = (source: HTMLElement, shiftKey = false) => {
    const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    source.dispatchEvent(event);
    if (event.defaultPrevented) return event;
    // happy-dom does not move focus by itself; mirror the browser's native
    // traversal to the adjacent enabled tabbable in document order.
    const candidates = tabbables();
    const next = shiftKey
      ? [...candidates].reverse().find(item => source.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING)
      : candidates.find(item => source.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
    next?.focus();
    return event;
  };
  const pressStep = (button: HTMLButtonElement, pointerId: number) => {
    button.dispatchEvent(new PointerEvent("pointerdown", {
      isPrimary: true, button: 0, pointerId, bubbles: true, cancelable: true,
    }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId }));
    flushSync();
  };

  pressStep(plus, 51);
  expect(document.activeElement).toBe(plus);
  expect(input.value).toBe("2");
  let event = tabFrom(plus, true);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
  plus.focus();
  event = tabFrom(plus);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(densityMinus);

  editCopies("9");
  expect(minus.disabled).toBe(false);
  pressStep(minus, 52);
  expect(document.activeElement).toBe(minus);
  expect(input.value).toBe("8");
  expect(minus.disabled).toBe(false);
  event = tabFrom(minus);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
  minus.focus();
  event = tabFrom(minus, true);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(close);

  vi.useFakeTimers();
  try {
    vi.spyOn(document, "elementFromPoint").mockReturnValue(plus);
    plus.dispatchEvent(new PointerEvent("pointerdown", {
      isPrimary: true, button: 0, pointerId: 53, bubbles: true, cancelable: true,
    }));
    vi.advanceTimersByTime(450);
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 53 }));
    flushSync();
  } finally {
    vi.useRealTimers();
  }
  expect(document.activeElement).toBe(plus);
  expect(input.value).toBe("10");
  event = tabFrom(plus);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(densityMinus);

  // Regular keyboard navigation still skips both copies step buttons and reaches both density buttons.
  close.focus();
  event = tabFrom(close);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
  event = tabFrom(input);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(densityMinus);
  event = tabFrom(densityMinus);
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(densityPlus);
  close.focus();
  event = tabFrom(close, true);
  expect(event.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(cancel);
  event = tabFrom(cancel);
  expect(event.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);
  expect(send().disabled).toBe(true);
  expect(printLabel).not.toHaveBeenCalled();
});

it("F37 keeps button-selected density independent of copies and CSV row quantities", async () => {
  openDialog("sku,$times\nA,1\nB,0\nC,2");
  await finishPreview();
  editCopies("3");
  const value = densityInput();
  const [, increase] = value.closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button");
  increase.click();
  flushSync();
  expect(value.textContent).toBe("4");
  await finishPreview();
  send().click();
  await tick();
  const call = vi.mocked(printBatch).mock.lastCall!;
  expect(call[2].map(row => [row.sourceRow, row.quantity])).toEqual([[1, 3], [3, 6]]);
  expect(call[3]).toMatchObject({ density: 4 });
});

it("keeps density button-only across long press and reopen while copies stay editable", async () => {
  printerMeta.set(taskModel("B1"));
  const open = openDialog("", true, printDialogText.en, false);
  await finishPreview();

  const value = densityInput();
  const group = value.closest(".stepper")!;
  expect(value.tagName).toBe("OUTPUT");
  expect(group.querySelector("input")).toBeNull();
  expect(group.querySelector("select")).toBeNull();
  expect(value.getAttribute("aria-label")).toBe("Density 1 to 5");
  const [decrease, increase] = group.querySelectorAll<HTMLButtonElement>("button");
  expect(decrease.getAttribute("aria-label")).toBe("Decrease density");
  expect(increase.getAttribute("aria-label")).toBe("Increase density");

  decrease.click();
  flushSync();
  expect(value.textContent).toBe("2");
  expect(localStorage.getItem("saved_preview_props")).toBeNull();

  // Holding + repeats through the button cadence to the upper model limit.
  vi.useFakeTimers();
  vi.spyOn(document, "elementFromPoint").mockReturnValue(increase);
  increase.dispatchEvent(new PointerEvent("pointerdown", {
    isPrimary: true, button: 0, pointerId: 41, bubbles: true,
  }));
  vi.advanceTimersByTime(560);
  window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 41 }));
  vi.useRealTimers();
  flushSync();
  expect(value.textContent).toBe("5");
  expect(increase.disabled).toBe(true);
  expect(localStorage.getItem("saved_preview_props")).toBeNull();

  // Copies remain a manually editable 1–99 number alongside the readout.
  const copies = document.querySelector<HTMLInputElement>("#pd-copies")!;
  expect(copies.tagName).toBe("INPUT");
  copies.value = "12";
  copies.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(copies.value).toBe("12");

  open.current = false;
  flushSync();
  open.current = true;
  flushSync();
  await finishPreview();
  expect(densityInput().textContent).toBe("5");
  densityInput().closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button")[0].click();
  flushSync();
  expect(densityInput().textContent).toBe("4");
  expect(localStorage.getItem("saved_preview_props")).toBeNull();
  const reopenedCopies = document.querySelector<HTMLInputElement>("#pd-copies")!;
  reopenedCopies.value = "7";
  reopenedCopies.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(reopenedCopies.value).toBe("7");
  await finishPreview();

  send().click();
  await tick();
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ quantity: 7, density: 4 });
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Print"]')).toBeNull());
  expect(open.current).toBe(false);

  open.current = true;
  flushSync();
  await finishPreview();
  expect(densityInput().textContent).toBe("4");
  expect(document.querySelector<HTMLInputElement>("#pd-copies")!.value).toBe("7");
});

it("P1-095 multiplies every row's $times by the remembered copies", async () => {
  localStorage.setItem("saved_preview_props", JSON.stringify({ quantity: 3 }));
  const open = openDialog("sku,$times\nA,1\nB,2");
  editCopies("3");
  await reopen(open);

  expect(send().textContent.trim()).toBe("Print 9 labels");
  send().click();
  await tick();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity])).toEqual([
    [1, 3],
    [2, 6],
  ]);
});

it("P1-095 feeds remembered copies into the task total-copy protection", async () => {
  printerMeta.set(taskModel("B1"));
  localStorage.setItem("saved_preview_props", JSON.stringify({ quantity: 2 }));
  const open = openDialog("sku,$times\nA,32768");
  editCopies("2");
  await reopen(open);

  expect(send().disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/whole number of copies between 0 and 65535 for B1/);
  expect(printBatch).not.toHaveBeenCalled();
});

const postProcessSelect = () => document.querySelector<HTMLSelectElement>("#pd-post-process")!;
const choosePostProcess = (mode: string) => {
  const select = postProcessSelect();
  select.value = mode;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};

const invertToggle = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Invert:"]')!;
const mirrorToggle = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Horizontal mirror:"]')!;
const serpentineToggle = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Serpentine:"]')!;

// UI-012 supersedes the lock controls of P1-092…101 and P1-125. Keep
// coverage at the real dialog, including preview, print, and failed storage.
const group = (id: string) => document.querySelector<HTMLButtonElement>('[aria-controls="pd-' + id + '"]')!;
const taskSummary = () => group("compatibility").textContent;
const fold = (id: string) => { group(id).click(); flushSync(); };
const copiesInput = () => document.querySelector<HTMLInputElement>("#pd-copies")!;
const increaseDensity = () => { densityField().querySelectorAll<HTMLButtonElement>("button")[1].click(); flushSync(); };
const reopen = async (open: { current: boolean }) => {
  open.current = false;
  flushSync();
  open.current = true;
  flushSync();
  await finishPreview();
};
const oldChoices = JSON.stringify({
  quantity: 7, density: 2, printTaskName: "D110", labelType: LabelType.Black, speed: 0,
  postProcess: "threshold_rb", threshold: 77.5, thresholdRed: 51.25, strength: 0.65,
  screentoneAngle: 21.5, screentoneDotSize: 6.5, contrast: 47, brightness: 91,
  postProcessMirror: true, postProcessInvert: true, serpentine: false, future: { opaque: true },
});

describe("draft-local print settings", () => {
  it.each(["en", "zh_cn"] as const)("uses independent groups with live summaries in %s", async locale => {
    const labels = printDialogText[locale];
    const open = openDialog("", true, labels, false);
    await finishPreview();
    expect(document.querySelector('[id$="-lock"], .density-lock-row')).toBeNull();
    expect(offsetInput("x").closest("[hidden]")).toBeNull();
    for (const id of ["prepress", "compatibility"]) {
      expect(group(id).getAttribute("aria-expanded")).toBe("false");
      expect(document.getElementById("pd-" + id)!.hidden).toBe(true);
      fold(id);
      expect(document.getElementById("pd-" + id)!.hidden).toBe(false);
    }
    expect(group("prepress").textContent).toContain(labels.dithering);
    expect(printTaskSelect()!.getAttribute("aria-label")).toBe(labels.taskType);
    expect(taskSummary()).toContain(labels.compatibility);
    moveRange(thresholdInput(), "100");
    choosePrintTask("B1");
    document.querySelector<HTMLButtonElement>("#pd-prepress .dither-toggles button")!.click();
    flushSync();
    fold("prepress");
    expect(group("prepress").textContent).toContain(labels.modes.threshold + " · 100 · " + labels.invert);
    expect(taskSummary()).toContain(labels.manualTask + " · B1");
    expect(group("compatibility").getAttribute("aria-expanded")).toBe("true");
    await reopen(open);
    expect(group("compatibility").getAttribute("aria-expanded")).toBe("false");
    expect(group("prepress").textContent).toContain("100");
  });

  it("keeps changes without printing across edits and resets on every new document identity", async () => {
    printerMeta.set(taskModel("B1"));
    openClassDialog("", printDialogText.en, undefined, false);
    await finishPreview();
    editCopies("5");
    increaseDensity();
    chooseLabelType(LabelType.Continuous);
    fold("prepress");
    moveRange(thresholdInput(), "100");
    fold("compatibility");
    choosePrintTask("D110");
    classDialog!.$set({ open: false });
    flushSync();
    classDialog!.$set({ open: true, canvasRevision: 3 });
    flushSync();
    await finishPreview();
    expect([copiesInput().value, densityInput().textContent, labelTypeSelect()!.value, thresholdInput().value])
      .toEqual(["5", "4", String(LabelType.Continuous), "100"]);
    expect(printTaskSelect()!.value).toBe("D110");
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ threshold: 100 });
    for (const documentIdentity of [1, 2]) {
      editCopies("8");
      classDialog!.$set({ documentIdentity });
      flushSync();
      classDialog!.$set({ open: true });
      flushSync();
      await finishPreview();
      expect([copiesInput().value, densityInput().textContent, labelTypeSelect()!.value, thresholdInput().value])
        .toEqual(["1", "3", String(LabelType.WithGaps), "140"]);
      expect(printTaskSelect()!.value).toBe("auto");
    }
    expect(printLabel).not.toHaveBeenCalled();
    expect(localStorage.getItem("saved_preview_props")).toBeNull();
  });

  it.each([true, false])("resets device overrides on connection change (open %s)", async visible => {
    printerMeta.set(taskModel("B1"));
    const open = openDialog("", true, undefined, false);
    await finishPreview();
    editCopies("5");
    increaseDensity();
    chooseLabelType(LabelType.Continuous);
    choosePrintTask("D110M_V4");
    chooseSpeed("0");
    moveRange(thresholdInput(), "100");
    open.current = visible;
    flushSync();
    connectionSessionRevision.update(n => n + 1);
    setRfidType(LabelType.Black);
    printerMeta.set({ ...speedTask(), densityMin: 1, densityMax: 6, densityDefault: 2 });
    flushSync();
    open.current = true;
    flushSync();
    await finishPreview();
    expect([copiesInput().value, densityInput().textContent, labelTypeSelect()!.value, thresholdInput().value])
      .toEqual(["5", "2", String(LabelType.Black), "100"]);
    expect(taskSummary()).toContain("Auto · D110M_V4");
    expect(speedSelect()?.value).toBe("1");
  });

  it.each([LabelType.WithGaps, LabelType.Black, LabelType.Continuous, LabelType.Invalid, LabelType.Transparent])(
    "uses RFID until an explicit stock selection (%i), including zero", async stock => {
      setRfidType(LabelType.Black);
      localStorage.setItem("saved_preview_props", oldChoices);
      const open = openDialog("", true, undefined, false);
      expect(labelTypeSelect()!.value).toBe(String(LabelType.Black));
      chooseLabelType(stock);
      setRfidType(LabelType.Transparent);
      await reopen(open);
      expect(labelTypeSelect()!.value).toBe(String(stock));
      send().click();
      await tick();
      expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ labelType: stock });
      expect(localStorage.getItem("saved_preview_props")).toBe(oldChoices);
    });

  it.each(printTaskNames)("uses manual task %s until auto is selected again", async name => {
    printerMeta.set(taskModel("B1"));
    const open = openDialog("", true, undefined, false);
    choosePrintTask(name);
    await reopen(open);
    expect(printTaskSelect()!.value).toBe(name);
    expect(taskSummary()).toContain("Manual · " + name);
    expect(!!speedSelect()).toBe(name === "D110M_V4");
    choosePrintTask("auto");
    expect(taskSummary()).toContain("Auto · B1");
    expect(speedSelect()).toBeNull();
  });

  it("keeps low speed through an unsupported task and submits it after reopening", async () => {
    printerMeta.set(speedTask());
    const open = openDialog("", true, undefined, false);
    chooseSpeed("0");
    choosePrintTask("B1");
    expect(speedSelect()).toBeNull();
    choosePrintTask("auto");
    await reopen(open);
    expect(speedSelect()?.value).toBe("0");
    send().click();
    await tick();
    expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ speed: 0, printTaskName: "D110M_V4" });
  });

  it("does not silently submit remembered multiple copies on after-connect", async () => {
    const open = openDialog("", true, undefined, false, {}, undefined, true);
    editCopies("5");
    await reopen(open);
    await tick();
    expect(copiesInput().value).toBe("5");
    expect(printLabel).not.toHaveBeenCalled();
    expect(send().disabled).toBe(false);
  });

  it.each(["", "0", "2.5", "100", "500"])("blocks invalid copies '%s' without overwriting the last valid edit", async bad => {
    const open = openDialog("", true, undefined, false);
    editCopies("5");
    editCopies(bad);
    expect(send().disabled).toBe(true);
    await reopen(open);
    expect(copiesInput().value).toBe("5");
    send().click();
    await tick();
    expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ quantity: 5 });
  });

  // A real number editor dispatches input for the intermediate prefixes, not
  // just a single change containing the invalid value.
  const typeCopies = (text: string) => {
    for (let end = 1; end <= text.length; end++) editCopies(text.slice(0, end), false);
  };

  it.each(["100", "2.5", "500", "99.5"])("discards the entire unfinished edit %s on Escape", async text => {
    const open = openDialog("", true, undefined, false);
    await finishPreview();
    editCopies("5");
    typeCopies(text);
    expect(copiesInput().getAttribute("aria-invalid")).toBe("true");
    expect(send().disabled).toBe(true);
    send().dispatchEvent(new Event("click", { bubbles: true }));
    expect(printLabel).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flushSync();
    expect(open.current).toBe(false);
    await reopen(open);
    expect(copiesInput().value).toBe("5");
    expect(copiesInput().getAttribute("aria-invalid")).toBe("false");
    send().click();
    await tick();
    expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ quantity: 5 });
  });

  it.each(["cancel", "blur", "Enter", "parent"])("retains a valid edit on %s even without a change event", async boundary => {
    const open = openDialog("", true, undefined, false);
    await finishPreview();
    typeCopies("31");
    await finishPreview();
    expect(send().textContent?.trim()).toBe("Print 31 labels");
    if (boundary === "cancel") {
      document.querySelector<HTMLButtonElement>(".foot-btns .ghost")!.click();
      flushSync();
      expect(open.current).toBe(false);
    } else if (boundary !== "parent") {
      copiesInput().dispatchEvent(boundary === "blur"
        ? new Event("blur") : new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      flushSync();
      typeCopies("100");
      copiesInput().dispatchEvent(new Event("blur"));
      flushSync();
      expect(send().disabled).toBe(true);
    }
    await reopen(open);
    expect(copiesInput().value).toBe("31");
  });

  it("steps from the last confirmed count after an invalid edit and keeps the next valid count", async () => {
    const open = openDialog("", true, undefined, false);
    editCopies("5");
    typeCopies("100");
    copyStep("increaseCopies").click();
    flushSync();
    expect(copiesInput().value).toBe("6");
    typeCopies("500");
    copyStep("decreaseCopies").click();
    flushSync();
    await reopen(open);
    expect(copiesInput().value).toBe("5");
  });

  // A pointer press focuses the step button, committing the typed value on
  // blur and stepping in the same turn. Do not flush between those events.
  for (const batch of [false, true]) {
    it.each([
      [5, "4", "increaseCopies"],
      [5, "6", "decreaseCopies"],
      [1, "2", "decreaseCopies"],
      [99, "98", "increaseCopies"],
    ] as const)("synchronizes %i → %s → %s in " + (batch ? "batch" : "single") + " printing",
      async (original, typed, action) => {
        const open = openDialog("sku,$times\nA,1\nB,2", true, undefined, batch);
        editCopies(String(original));
        await finishPreview();
        const input = copiesInput();
        input.focus();
        typeCopies(typed);
        expect(input.value).toBe(typed);
        const step = copyStep(action);
        step.dispatchEvent(new PointerEvent("pointerdown", {
          isPrimary: true, button: 0, pointerId: 23, bubbles: true, cancelable: true,
        }));
        window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 23 }));
        flushSync();
        expect(input.value).toBe(String(original));
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(step.disabled).toBe(original === 1 || original === 99);
        const total = batch ? original * 3 : original;
        expect(document.querySelector(".dlg-foot .eta b")?.textContent)
          .toContain(printDialogText.en.labelCount(total));
        await finishPreview();
        expect(send().textContent?.trim()).toBe(printDialogText.en.printLabelCount(total));
        send().click();
        await tick();
        if (batch) {
          expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => row.quantity))
            .toEqual([original, original * 2]);
        } else {
          expect(vi.mocked(printLabel).mock.lastCall?.[2]?.quantity).toBe(original);
        }
        await reopen(open);
        expect(copiesInput().value).toBe(String(original));
      });
  }

  it("requires confirmation when a user starts typing 100 while after-connect preview is pending", async () => {
    openDialog("", true, undefined, false, {}, undefined, true);
    editCopies("1", false);
    await finishPreview();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
    editCopies("10", false);
    editCopies("100", false);
    await finishPreview();
    expect(send().disabled).toBe(true);
    expect(printLabel).not.toHaveBeenCalled();
    editCopies("1");
    await finishPreview();
    expect(printLabel).not.toHaveBeenCalled();
    expect(send().disabled).toBe(false);
  });

  it("does not multiply CSV rows by a discarded prefix or offer an invalid total", async () => {
    const open = openDialog("sku,$times\nA,1\nB,2");
    editCopies("5");
    await finishPreview();
    typeCopies("100");
    await finishPreview();
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".batch-summary")).toBeNull();
    expect(document.querySelector(".dlg-foot .eta")?.textContent).not.toContain("labels");
    expect(send().textContent).not.toContain("labels");
    send().dispatchEvent(new Event("click", { bubbles: true }));
    expect(printBatch).not.toHaveBeenCalled();
    await reopen(open);
    expect(send().textContent?.trim()).toBe("Print 15 labels");
    send().click();
    await tick();
    expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => row.quantity)).toEqual([5, 10]);
  });


  it("shows the capability fallback even when folded and retains both thresholds independently", async () => {
    const open = openDialog("", true, undefined, false);
    choosePrintTask("B1");
    choosePostProcess("threshold_rb");
    moveRange(thresholdInput(), "155");
    moveRange(thresholdRedInput(), "85");
    expect(group("prepress").textContent).toContain("155 / 85");
    choosePrintTask("D110");
    expect(postProcessSelect().value).toBe("threshold");
    expect(document.querySelector(".groups [role=status]")?.textContent).toBe(printDialogText.en.colorFallback);
    choosePrintTask("B1");
    await reopen(open);
    expect(postProcessSelect().value).toBe("threshold");
    choosePostProcess("threshold_rb");
    expect(thresholdRedInput().value).toBe("85");
    expect(thresholdInput().value).toBe("155");
    choosePostProcess("bayer2");
    expect(thresholdInput()).toBeNull();
    expect(group("prepress").textContent).not.toContain("155");
  });

  for (const batch of [false, true]) {
    it.each([
      ["threshold", "threshold", "threshold", 1, 255],
      ["threshold_rb", "threshold-red", "thresholdRed", 1, 255],
      ["atkinson", "strength", "strength", 0, 1.5],
      ["floyd_steinberg", "strength", "strength", 0.3, 1.2],
      ["jjn", "strength", "strength", 0, 1],
      ["stucki", "strength", "strength", 0.4, 1.4],
      ["screentone", "screentone-dot-size", "screentoneDotSize", 1, 20],
      ["screentone", "screentone-angle", "screentoneAngle", 0, 90],
      ["screentone", "contrast", "contrast", 0, 127],
      ["grayscale", "contrast", "contrast", 0, 127],
      ["grayscale", "brightness", "brightness", 0, 255],
    ] as const)("retains %s / %s through hiding, reopening and " + (batch ? "batch" : "single") + " output",
      async (mode, id, key, low, high) => {
        const open = openDialog(positiveCsv, true, undefined, batch);
        fold("prepress");
        const range = () => document.querySelector<HTMLInputElement>("#pd-" + id)!;
        choosePostProcess(mode);
        moveRange(range(), String(high));
        choosePostProcess("bayer4");
        expect(range()).toBeNull();
        choosePostProcess(mode);
        expect(range().valueAsNumber).toBe(high);
        moveRange(range(), String(low));
        fold("prepress");
        await reopen(open);
        expect(postProcessSelect().value).toBe(mode);
        expect(range().valueAsNumber).toBe(low);
        expect(range().getAttribute("aria-valuetext")).toContain(String(low));
        const expected = { postProcess: mode, [key]: low };
        expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject(expected);
        send().click();
        await tick();
        expect(batch ? vi.mocked(printBatch).mock.lastCall?.[3] : vi.mocked(printLabel).mock.lastCall?.[2])
          .toMatchObject(expected);
        expect(localStorage.getItem("saved_preview_props")).toBeNull();
      });

    it.each(["atkinson", "jjn", "stucki", "floyd_steinberg"])(
      "keeps page switches and serpentine for %s in " + (batch ? "batch" : "single") + " printing", async mode => {
        const open = openDialog(positiveCsv, true, undefined, batch);
        fold("prepress");
        choosePostProcess(mode);
        invertToggle().click();
        mirrorToggle().click();
        serpentineToggle().click();
        flushSync();
        await reopen(open);
        expect(group("prepress").textContent).toContain("Invert · Horizontal mirror");
        expect(serpentineToggle().getAttribute("aria-pressed")).toBe("false");
        const expected = { postProcessInvert: true, postProcessMirror: true, serpentine: false };
        expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject(expected);
        send().click();
        await tick();
        expect(batch ? vi.mocked(printBatch).mock.lastCall?.[3] : vi.mocked(printLabel).mock.lastCall?.[2])
          .toMatchObject(expected);
      });
  }

  it("keeps the shared contrast between screentone and grayscale", async () => {
    const open = openDialog("", true, undefined, false);
    choosePostProcess("grayscale");
    const contrast = () => document.querySelector<HTMLInputElement>("#pd-contrast")!;
    moveRange(contrast(), "45");
    choosePostProcess("screentone");
    expect(contrast().value).toBe("45");
    moveRange(contrast(), "80");
    choosePostProcess("grayscale");
    await reopen(open);
    expect(contrast().value).toBe("80");
  });

  // The previous read/write failure cases now have a stronger contract:
  // the dialog must not even attempt to read, merge or remove the old key.
  for (const locale of ["zh_cn", "en"] as const) {
    it.each([
      ["legacy", oldChoices], ["malformed", "{bad"], ["null", "null"], ["wrong type", '{"density":"x"}'],
      ["unsafe count", '{"quantity":500}'], ["fraction", '{"quantity":2.5}'], ["raw zero", '{"labelType":0}'],
      ["threshold bounds", '{"threshold":0,"thresholdRed":256}'], ["strength", '{"strength":0}'],
      ["screentone", '{"screentoneAngle":-1,"screentoneDotSize":45}'],
      ["grayscale", '{"brightness":260,"contrast":-5}'], ["other window", '{"future":{"keep":1}}'],
      ["denied", oldChoices], ["quota", oldChoices], ["missing", null],
    ])("isolates %s preferences in " + locale, async (scenario, raw) => {
      const key = "saved_preview_props";
      if (raw !== null) localStorage.setItem(key, raw);
      printerMeta.set(speedTask());
      const originalRead = localStorage.getItem.bind(localStorage);
      const read = vi.spyOn(localStorage, "getItem");
      const write = vi.spyOn(localStorage, "setItem");
      const remove = vi.spyOn(localStorage, "removeItem");
      if (scenario === "denied") read.mockImplementation(() => { throw Error("denied"); });
      if (scenario === "quota") write.mockImplementation(() => { throw Error("quota"); });
      try {
        const open = openDialog("", true, printDialogText[locale], false);
        await finishPreview();
        expect(copiesInput().value).toBe("1");
        expect(speedSelect()?.value).toBe("1");
        expect(printTaskSelect()!.value).toBe("auto");
        expect(labelTypeSelect()!.value).toBe(String(LabelType.WithGaps));
        expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
          postProcess: "threshold", threshold: 140, thresholdRed: 100, strength: 1, serpentine: true,
          screentoneDotSize: 5, screentoneAngle: 45, brightness: 128, contrast: 60,
          postProcessInvert: false, postProcessMirror: false,
        });
        if (scenario === "other window") {
          Storage.prototype.setItem.call(localStorage, key, oldChoices);
          raw = oldChoices;
        }
        chooseSpeed("0");
        chooseLabelType(LabelType.Continuous);
        editCopies("3");
        increaseDensity();
        choosePostProcess("atkinson");
        moveRange(thresholdInput(), "90");
        document.querySelector<HTMLButtonElement>("#pd-prepress .dither-toggles button")!.click();
        await reopen(open);
        expect(copiesInput().value).toBe("3");
        expect(thresholdInput().value).toBe("90");
        expect(speedSelect()?.value).toBe("0");
        expect(labelTypeSelect()!.value).toBe(String(LabelType.Continuous));
        expect(document.querySelector(".groups [role=alert]")).toBeNull();
        expect(read).not.toHaveBeenCalledWith(key);
        expect(write).not.toHaveBeenCalledWith(key, expect.anything());
        expect(remove).not.toHaveBeenCalledWith(key);
        expect(originalRead(key)).toBe(raw);
      } finally {
        read.mockRestore();
        write.mockRestore();
        remove.mockRestore();
      }
    });
  }
});


it("P1-119-F01 localizes both print-preview entries into the data window", async () => {
  const onReviewColumns = vi.fn();
  const prompt = () => {
    const node = Array.from(document.querySelectorAll<HTMLElement>(".validation"))
      .find(candidate => candidate.querySelector("button"))!;
    return {
      text: node.querySelector("span")?.textContent?.trim(),
      action: node.querySelector("button")?.textContent?.trim(),
      click: () => node.querySelector<HTMLButtonElement>("button")!.click(),
    };
  };

  openDialog(positiveCsv, true, printDialogText.zh_cn, true, { hasPendingColumns: true, onReviewColumns });
  await finishPreview();
  expect(prompt()).toMatchObject({
    text: printDialogText.zh_cn.reviewAmbiguousText,
    action: printDialogText.zh_cn.reviewAmbiguousAction,
  });
  expect(prompt().text).not.toMatch(/Review label text|ambiguous text/);
  expect(send().disabled).toBe(true);
  prompt().click();
  expect(onReviewColumns).toHaveBeenCalledOnce();

  await unmount(dialog);
  openDialog(positiveCsv, true, printDialogText.zh_cn, false, { requiresCsv: true, onReviewColumns });
  await finishPreview();
  expect(prompt()).toMatchObject({
    text: printDialogText.zh_cn.setupCsvText,
    action: printDialogText.zh_cn.setupCsvAction,
  });
  expect(prompt().text).not.toMatch(/Enable CSV data|Set up CSV/);
  prompt().click();
  expect(onReviewColumns).toHaveBeenCalledTimes(2);

  await unmount(dialog);
  openDialog(positiveCsv, true, printDialogText.en, true, { hasPendingColumns: true, onReviewColumns });
  await finishPreview();
  expect(prompt()).toMatchObject({
    text: printDialogText.en.reviewAmbiguousText,
    action: printDialogText.en.reviewAmbiguousAction,
  });

  await unmount(dialog);
  openDialog(positiveCsv, true, printDialogText.en, false, { requiresCsv: true, onReviewColumns });
  await finishPreview();
  expect(prompt()).toMatchObject({
    text: printDialogText.en.setupCsvText,
    action: printDialogText.en.setupCsvAction,
  });
});

// P1-121: the print-preview batch validation renders structured reasons in the
// live interface language and keeps the existing English helpers/plan intact.
const validationText = () => document.querySelector(".validation")?.textContent ?? "";
const validationSpans = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".validation span"))
    .map(node => node.textContent?.trim() ?? "");

it("P1-121 renders an invalid $times and a missing bound column in Chinese, then English, without reparsing", async () => {
  const token = '{["{sku}"]}';
  const canvas: FabricJson = {
    version: "7",
    objects: [{ type: "Textbox", text: token, labelDeskCsvBindings: "*" + token } as never],
  };
  openClassDialog("sku,$times\nitem,NA", printDialogText.zh_cn, canvas);
  await finishPreview();

  expect(validationSpans()).toContain("第 1 行的 $times 值“NA”无效。");
  expect(validationSpans()).toContain("缺少 CSV 列：{sku}。");
  expect(document.body.textContent).not.toContain('Row 1 has invalid $times value "NA".');
  expect(document.body.textContent).not.toContain("Missing CSV column: {sku}.");
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(validationSpans()).toContain('Row 1 has invalid $times value "NA".');
  expect(validationSpans()).toContain("Missing CSV column: {sku}.");
  expect(document.body.textContent).not.toContain("第 1 行的 $times 值");
  expect(send().disabled).toBe(true);

  // Restoring valid data makes the same row previewable and printable again.
  classDialog!.$set({ csvText: "{sku},$times\nitem,1" });
  flushSync();
  await finishPreview();
  expect(document.body.textContent).not.toContain("Missing CSV column");
  expect(send().disabled).toBe(false);
  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity]))
    .toEqual([[1, 1]]);
});

it("P1-121 keeps the selected row, range, ready snapshot and copies across a language change", async () => {
  openClassDialog("sku,$times\nA,2\nB,3\nC,4", printDialogText.zh_cn);
  await finishPreview();
  document.querySelector<HTMLButtonElement>('[aria-label="下一行"]')!.click();
  flushSync();
  await finishPreview();
  button("行范围").click();
  flushSync();
  const [start, end] = document.querySelectorAll<HTMLInputElement>(".field.wide.range-fields input");
  start.value = "2";
  start.dispatchEvent(new Event("input", { bubbles: true }));
  end.value = "2";
  end.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  await finishPreview();
  copyStep("increaseCopies", "zh_cn").click();
  flushSync();
  await finishPreview();

  const rowLabel = () => document.querySelector(".row-nav span")?.textContent;
  const activeScope = () =>
    Array.from(document.querySelectorAll(".field.wide > .seg button.on")).pop()
      ?.textContent?.trim();
  const scopeTitle = () =>
    Array.from(document.querySelectorAll(".field.wide > .seg")).pop()
      ?.previousElementSibling?.textContent?.trim();
  const fromLabel = () => start.labels?.[0]?.textContent?.trim();
  const copyCount = () => document.querySelector<HTMLInputElement>("#pd-copies")?.value;
  expect([rowLabel(), activeScope(), start.value, copyCount(), send().disabled])
    .toEqual(["第 2 行，共 3 行", "行范围", "2", "2", false]);
  expect([scopeTitle(), fromLabel()]).toEqual(["批量范围", "起始行"]);
  const previewRenders = vi.mocked(renderPrintCanvas).mock.calls.length;

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([rowLabel(), activeScope(), start.value, copyCount(), send().disabled])
    .toEqual(["ROW 2 OF 3", "Row range", "2", "2", false]);
  expect([scopeTitle(), fromLabel()]).toEqual(["Batch scope", "From row"]);
  // A language change re-renders the same structured state; it neither
  // reparses the CSV nor invalidates the snapshot.
  expect(vi.mocked(renderPrintCanvas).mock.calls.length).toBe(previewRenders);

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity]))
    .toEqual([[2, 6]]);
});

it("P1-121 localizes range limits with the entered range and the actual last row", async () => {
  openClassDialog("sku,$times\nA,1\nB,1", printDialogText.zh_cn);
  await finishPreview();
  button("行范围").click();
  flushSync();
  const end = document.querySelectorAll<HTMLInputElement>(".field.wide.range-fields input")[1];
  end.value = "3";
  end.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  await finishPreview();

  expect(validationText()).toContain("结束行必须不晚于最后一个数据行（第 2 行");
  expect(validationText()).toContain("起始行 1");
  expect(validationText()).toContain("结束行 3");
  expect(validationText()).not.toContain("To row must be at or before");
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(validationText()).toContain("To row must be at or before the last data row (2)");
  expect(validationText()).toContain("From 1, To 3");
});

it("P1-121 localizes the task quantity limit with its row, task and limit", async () => {
  printerMeta.set(modelsLibrary.find(model => model.model === "B1"));
  openClassDialog("sku,$times\nA,40000\nB,30000", printDialogText.zh_cn);
  await finishPreview();

  expect(validationText()).toContain("第 2 行");
  expect(validationText()).toContain("B1");
  expect(validationText()).toContain("65535");
  expect(validationText()).not.toContain("would exceed");
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(validationText())
    .toContain("Row 2 would exceed the B1 limit of 65535 labels per print task.");
});

it("P1-121 keeps the exact unsafe $times text from the P1-042-F07 fixture in both preview languages", async () => {
  // The archived fixture's old quoted wrapper resolves to the {sku} column.
  // Replacing its CSV with the valid header below leaves one times-unsafe
  // issue for row FIRST; the exact source text must survive both languages.
  const archivedFixture: FabricJson = {
    version: "7",
    objects: [{ type: "Textbox", text: '{["{sku}"]}' } as never],
  };
  openClassDialog("sku\nM01\nM02", printDialogText.zh_cn, archivedFixture);
  await finishPreview();
  classDialog!.$set({ csvText: "{sku},$times\nFIRST,9007199254740993" });
  flushSync();
  await finishPreview();

  expect(validationSpans())
    .toContain("第 1 行的 $times 值“9007199254740993”超出安全整数范围。");
  expect(document.body.textContent).not.toContain("9007199254740992");
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(validationSpans())
    .toContain('Row 1 has an unsafe $times value "9007199254740993".');
  expect(document.body.textContent).not.toContain("9007199254740992");
  expect(send().disabled).toBe(true);
});

it("P1-121 localizes the zero-$times reason with the selected range", async () => {
  openClassDialog("sku,$times\nA,0\nB,0", printDialogText.zh_cn);
  await finishPreview();

  expect(validationText()).toContain("第 1–2 行");
  expect(validationText()).toContain("$times 为 0");
  expect(validationText()).not.toContain("$times is zero");

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(validationText()).toContain("$times is zero");
});

it("P1-121 localizes a stale click-time batch confirmation and keeps the guard until the new preview", async () => {
  openClassDialog(positiveCsv, printDialogText.zh_cn);
  await finishPreview();
  copyStep("increaseCopies", "zh_cn").click();
  send().click();
  flushSync();

  expect(validationText()).toContain("批量数据已变更。请核对更新后的预览后再次打印。");
  expect(document.body.textContent).not.toContain("The batch data changed.");
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(validationText())
    .toContain("The batch data changed. Review the updated preview and print again.");
  expect(send().disabled).toBe(true);

  await finishPreview();
  expect(validationText()).not.toContain("The batch data changed.");
  expect(send().disabled).toBe(false);
});

// P1-122: the batch row navigation, footer total and ready action follow the
// live dialog language while the selected source row, range and preview stay.
it("P1-122 localizes batch row navigation, the five-label footer and action across a language change", async () => {
  openClassDialog("sku,$times\nA,2\nB,0\nC,3", printDialogText.zh_cn);
  await finishPreview();
  const rowLabel = () => document.querySelector(".row-nav span")?.textContent;
  const rowNav = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>(".row-nav button"));
  const navAria = () => rowNav().map(node => node.getAttribute("aria-label"));
  const footerCount = () => document.querySelector(".dlg-foot .eta b")?.textContent?.trim();
  const previewSku = () => vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.variables?.sku;
  expect([rowLabel(), navAria(), previewSku()])
    .toEqual(["第 1 行，共 3 行", ["上一行", "下一行"], "A"]);
  expect([footerCount(), send().textContent.trim(), send().disabled])
    .toEqual(["· 5 个标签", "打印 5 个标签", false]);

  rowNav()[1].click();
  flushSync();
  await finishPreview();
  // The zero-copy row is skipped, but the source row and total remain actual.
  expect([rowLabel(), previewSku(), rowNav()[1].disabled])
    .toEqual(["第 3 行，共 3 行", "C", true]);

  button("行范围").click();
  flushSync();
  await finishPreview();
  expect([rowLabel(), footerCount(), send().textContent.trim()])
    .toEqual(["第 3 行，共 3 行", "· 5 个标签", "打印 5 个标签"]);
  const previewRenders = vi.mocked(renderPrintCanvas).mock.calls.length;

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([rowLabel(), navAria(), footerCount(), send().textContent.trim(), send().disabled])
    .toEqual(["ROW 3 OF 3", ["Previous row", "Next row"], "· 5 labels", "Print 5 labels", false]);
  // A language change only relabels the ready dialog; the preview and plan stay.
  expect(vi.mocked(renderPrintCanvas).mock.calls.length).toBe(previewRenders);

  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity]))
    .toEqual([[1, 2], [3, 3]]);
});

it("P1-122 localizes zero, singular and plural batch label counts in both languages", async () => {
  openClassDialog("sku,$times\nA,1\nB,0\nC,3", printDialogText.zh_cn);
  await finishPreview();
  const footerCount = () => document.querySelector(".dlg-foot .eta b")?.textContent?.trim();
  expect([footerCount(), send().textContent.trim()])
    .toEqual(["· 4 个标签", "打印 4 个标签"]);

  button("行范围").click();
  flushSync();
  await finishPreview();
  const setRange = async (start: number, end: number) => {
    const [startInput, endInput] = document.querySelectorAll<HTMLInputElement>(
      ".field.wide.range-fields input",
    );
    startInput.value = String(start);
    startInput.dispatchEvent(new Event("input", { bubbles: true }));
    endInput.value = String(end);
    endInput.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await finishPreview();
  };

  await setRange(1, 1);
  expect([footerCount(), send().textContent.trim(), send().disabled])
    .toEqual(["· 1 个标签", "打印 1 个标签", false]);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([footerCount(), send().textContent.trim()])
    .toEqual(["· 1 label", "Print 1 label"]);

  await setRange(2, 2);
  expect([footerCount(), send().textContent.trim(), send().disabled])
    .toEqual(["· 0 labels", "Print 0 labels", true]);

  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect([footerCount(), send().textContent.trim(), send().disabled])
    .toEqual(["· 0 个标签", "打印 0 个标签", true]);
});

it("P1-122 keeps the shared single-label footer count and ready action coherent in both languages", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const footerCount = () => document.querySelector(".dlg-foot .eta b")?.textContent?.trim();
  expect([footerCount(), send().textContent.trim()])
    .toEqual(["· 1 个标签", "打印 1 个标签"]);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([footerCount(), send().textContent.trim()])
    .toEqual(["· 1 label", "Print 1 label"]);
});

it("P1-122 localizes the batch current-row and progress summary while printing", async () => {
  openClassDialog("sku,$times\nA,2\nB,0\nC,3", printDialogText.zh_cn);
  await finishPreview();
  const footerText = () => document.querySelector(".dlg-foot .eta")?.textContent?.trim();

  printCurrentRow.set(3);
  printProgress.set(40);
  printState.set("printing");
  flushSync();
  expect(footerText()).toBe("第 3 行 - 40%");

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(footerText()).toBe("row 3 - 40%");
});

// P1-123: the print dialog's own title, close name, cancel label, connection
// state, preview state and printing progress follow the live dialog language.
it("P1-123 localizes the dialog title, close, cancel, disconnected action and footer fallback", async () => {
  connectionState.set("disconnected");
  printerName.set("");
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();

  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const heading = () => dialog().querySelector(".dlg-head b")?.textContent?.trim();
  const closeButton = () => dialog().querySelector<HTMLButtonElement>(".x")!;
  const cancelButton = () => dialog().querySelector<HTMLButtonElement>(".foot-btns .ghost")!;
  const footer = () => document.querySelector(".dlg-foot .eta")?.textContent?.replace(/\s+/g, " ").trim();
  const sizeHint = () =>
    document.querySelector(".resolution-panel .hint")?.textContent?.replace(/\s+/g, " ").trim();
  expect(sizeHint()).toContain("30.0 mm × 12.0 mm · 203 DPI");
  expect([
    dialog().getAttribute("aria-label"),
    heading(),
    closeButton().querySelector("svg")?.getAttribute("data-hugeicon"),
    closeButton().getAttribute("aria-label"),
    closeButton().getAttribute("title"),
    cancelButton().textContent?.trim(),
    send().textContent?.trim(),
    send().disabled,
  ]).toEqual([
    "打印", "打印", "close", "关闭打印对话框", null, "取消", "未连接打印机", true,
  ]);
  expect(footer()).toContain("打印机 - 30.0 mm × 12.0 mm");
  expect(footer()).toContain("· 1 个标签");

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([
    dialog().getAttribute("aria-label"),
    heading(),
    closeButton().querySelector("svg")?.getAttribute("data-hugeicon"),
    closeButton().getAttribute("aria-label"),
    closeButton().getAttribute("title"),
    cancelButton().textContent?.trim(),
    send().textContent?.trim(),
    send().disabled,
  ]).toEqual([
    "Print", "Print", "close", "Close print dialog", null, "Cancel", "No printer", true,
  ]);
  expect(sizeHint()).toContain("30.0 mm × 12.0 mm · 203 DPI");
  expect(footer()).toContain("printer - 30.0 mm × 12.0 mm");
  expect(footer()).toContain("· 1 label");

  // A port name is not a printer identity, even when it remains in the store.
  printerName.set("Serial (VID:3513 PID:2)");
  flushSync();
  expect(footer()).toBe("printer - 30.0 mm × 12.0 mm · 1 label");
  connectionState.set("connected");
  flushSync();
  expect(footer()).toBe("Connected printer · 30.0 mm × 12.0 mm · 1 label");
  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect(footer()).toBe("已连接打印机 · 30.0 mm × 12.0 mm · 1 个标签");
  expect(printLabel).not.toHaveBeenCalled();
});

it("shows the current model and SN like the top bar, including partial replies and disconnect", async () => {
  printerName.set("Serial (VID:3513 PID:2)");
  printerMeta.set(taskModel("M2_H"));
  printerInfo.set({ ...createPrinterInfo(), serial: " 00123\0\0 " });
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const footer = () => document.querySelector(".dlg-foot .eta")?.textContent?.replace(/\s+/g, " ").trim();
  expect(footer()).toBe("M2_H-00123 · 30.0 mm × 12.0 mm · 1 个标签");
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(footer()).toBe("M2_H-00123 · 30.0 mm × 12.0 mm · 1 label");

  connectionState.set("disconnected");
  flushSync();
  expect(footer()).toBe("printer - 30.0 mm × 12.0 mm · 1 label");
  printerName.set("Bluetooth device");
  printerMeta.set(taskModel("B1"));
  printerInfo.set({ ...createPrinterInfo(), serial: "-1" });
  connectionState.set("connected");
  flushSync();
  expect(footer()).toBe("B1 · 30.0 mm × 12.0 mm · 1 label");
  printerMeta.set(undefined);
  printerInfo.set({ ...createPrinterInfo(), serial: "B987" });
  flushSync();
  expect(footer()).toBe("B987 · 30.0 mm × 12.0 mm · 1 label");
  expect(printLabel).not.toHaveBeenCalled();
});

it("P1-123 localizes pending preview status and action, then prints the same ready plan", async () => {
  openClassDialog("sku,$times\nA,2\nB,3", printDialogText.zh_cn);
  const status = () => document.querySelector(".preview-updating")?.textContent?.trim();
  expect([status(), send().textContent?.trim(), send().disabled])
    .toEqual(["正在更新预览…", "正在更新预览…", true]);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([status(), send().textContent?.trim(), send().disabled])
    .toEqual(["Updating preview…", "Updating preview…", true]);
  expect(document.body.textContent).not.toContain("正在更新预览");

  await finishPreview();
  expect(document.querySelector(".preview-updating")).toBeNull();
  expect(send().textContent?.trim()).toBe("Print 5 labels");
  expect(send().disabled).toBe(false);
  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[2].map(row => [row.sourceRow, row.quantity]))
    .toEqual([[1, 2], [2, 3]]);
});

it("P1-123 localizes sending, printing and busy cancel, and keeps the busy guards and cancellation", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const cancelButton = () => document.querySelector<HTMLButtonElement>(".foot-btns .ghost")!;

  printState.set("sending");
  flushSync();
  expect([send().textContent?.trim(), cancelButton().textContent?.trim(), send().disabled])
    .toEqual(["正在发送…", "取消打印", true]);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect([send().textContent?.trim(), cancelButton().textContent?.trim(), send().disabled])
    .toEqual(["Sending...", "Cancel printing", true]);

  printSendProgress.set(45);
  flushSync();
  expect(send().textContent?.trim()).toBe("Sending 45%");
  printSendProgress.set(null);
  printProgress.set(37);
  printState.set("printing");
  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect([send().textContent?.trim(), cancelButton().textContent?.trim(), send().disabled])
    .toEqual(["正在打印 37%", "取消打印", true]);

  // The busy close guard keeps the preview in place for both the button and
  // Escape, while Cancel still aborts just the active print.
  document.querySelector<HTMLButtonElement>(".dialog-close")!.click();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(dialog()).not.toBeNull();
  cancelButton().click();
  flushSync();
  expect(cancelPrint).toHaveBeenCalledTimes(1);
  expect(dialog()).not.toBeNull();
  expect(printLabel).not.toHaveBeenCalled();

  // Returning to idle restores the idle Cancel label and its close action.
  printState.set("idle");
  flushSync();
  expect(cancelButton().textContent?.trim()).toBe("取消");
  cancelButton().click();
  flushSync();
  expect(dialog()).toBeNull();
});

it("P1-123 restores focus to the opener after an idle close and Escape", async () => {
  const opener = document.createElement("button");
  opener.textContent = "Open print";
  document.body.append(opener);
  opener.focus();
  openClassDialog("", printDialogText.en, undefined, false, opener);
  await finishPreview();
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const closeButton = () => document.querySelector<HTMLButtonElement>(".x")!;

  closeButton().focus();
  closeButton().click();
  flushSync();
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(opener);

  classDialog!.$set({ open: true });
  flushSync();
  await finishPreview();
  expect(dialog()).not.toBeNull();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

// P1-124: the dialog's result area uses the printer layer's structured
// cancellation and failure values, so counts, recovery guidance and vendor
// detail follow the live dialog language while the raw text stays available
// for legacy or untagged writes.
it("P1-124 localizes the start-ack cancellation and re-renders it on a live language change", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const status = () => document.querySelector('.dlg-body > div[role="status"]')?.textContent?.trim();

  const raw = "Print cancelled. Submitted 0 of 1 copies.";
  printCancelNotice.set(raw);
  printCancellation.set({ submitted: 0, total: 1, pending: 0, checkPaper: false, reconnect: false });
  flushSync();
  expect(status()).toBe("已取消打印。已提交 0/1 份。");
  expect(document.body.textContent).not.toContain("Print cancelled. Submitted");

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(status()).toBe(raw);

  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect(status()).toBe("已取消打印。已提交 0/1 份。");
  expect(printBatch).not.toHaveBeenCalled();
  expect(printLabel).not.toHaveBeenCalled();
});

it("P1-124 shows pending page-ack copies, then the final submitted count in the live language", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const status = () => document.querySelector('.dlg-body > div[role="status"]')?.textContent?.trim();

  // Page ack is still outstanding: the app cannot say whether the copy will
  // come out, so the pending count and paper check must stay visible.
  printCancelNotice.set(
    "Print cancelled. Submitted 0 of 1 copies. "
      + "A submission for 1 more may have reached the printer. Check the paper before retrying.",
  );
  printCancellation.set({ submitted: 0, total: 1, pending: 1, checkPaper: true, reconnect: false });
  flushSync();
  expect(status()).toBe(
    "已取消打印。已提交 0/1 份。另有 1 份的提交请求可能已到达打印机。重试前请核对纸面。",
  );

  // The device acknowledges the page in the same job: keep the same reading
  // language and replace the count without reopening the dialog.
  const finalRaw = "Print cancelled. Submitted 1 of 1 copies. Check the paper before retrying.";
  printCancelNotice.set(finalRaw);
  printCancellation.set({ submitted: 1, total: 1, pending: 0, checkPaper: true, reconnect: false });
  flushSync();
  expect(status()).toBe("已取消打印。已提交 1/1 份。重试前请核对纸面。");
  expect(status()).not.toContain("另有 1 份");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(status()).toBe(finalRaw);
  expect(printBatch).not.toHaveBeenCalled();
  expect(printLabel).not.toHaveBeenCalled();
});

it("P1-124 localizes a chained print failure, keeps vendor detail and follows a live language change", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const error = () => document.querySelector('.dlg-body > div.error')?.textContent?.trim();

  const vendor = "SDK rejected packet 0x1f: CRC mismatch";
  const raw = "Printer disconnected during printing. "
    + `${vendor}. Paper may have been printed. Check the paper. `
    + "Disconnect and reconnect the printer before starting another print. "
    + "The printer rejected the request to end the print task. Check the paper before starting another print.";
  printError.set(raw);
  printFailure.set({
    reason: { code: "disconnected" },
    detail: vendor,
    recovery: "check-paper-reconnect",
    next: { reason: { code: "end-rejected" } },
  });
  flushSync();

  const zh = error()!;
  expect(zh).toContain("打印过程中打印机已断开连接");
  expect(zh).toContain(vendor);
  expect(zh).toContain("纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。");
  expect(zh).toContain("打印机拒绝了结束打印任务的请求。再次打印前请核对纸面。");
  expect(zh).not.toContain("Printer disconnected during printing");
  expect(zh).not.toContain("The printer rejected the request");

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(error()).toBe(raw);

  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect(error()).toBe(zh);
});

it("P1-124 keeps raw legacy results, shows cancellation with a cleanup failure, and clears both", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const status = () => document.querySelector('.dlg-body > div[role="status"]')?.textContent?.trim();
  const error = () => document.querySelector('.dlg-body > div.error')?.textContent?.trim();

  // An untagged cancellation from a device/legacy path has no app-owned
  // counts to rebuild; show it verbatim in every language.
  const rawCancellation = "Print stopped by the device: cover open.";
  printCancelNotice.set(rawCancellation);
  flushSync();
  expect(status()).toBe(rawCancellation);
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(status()).toBe(rawCancellation);

  // A real cancelled job can also publish a cleanup failure. Both results
  // stay visible, and the untagged error text stays verbatim.
  const rawError = "Write timeout on the device connection.";
  printError.set(rawError);
  flushSync();
  expect(status()).toBe(rawCancellation);
  expect(error()).toBe(rawError);

  // Starting the next attempt clears the stores; the result area disappears
  // and no stale structured value keeps rendering.
  printCancelNotice.set("");
  printError.set("");
  flushSync();
  expect(status()).toBeUndefined();
  expect(error()).toBeUndefined();

  // A tagged failure replaces the raw fallback while preserving its detail,
  // in whichever language is showing when the failure is reported.
  classDialog!.$set({ labels: printDialogText.zh_cn });
  printError.set(rawError);
  printFailure.set({ detail: rawError, recovery: "page-unconfirmed" });
  flushSync();
  expect(error()).toBe(
    `${rawError} 无法确认打印机是否完成该页。纸面可能已经打印。请核对纸面。再次打印前请断开并重连打印机。`,
  );
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(error()).toBe(
    `${rawError} The printer's page completion could not be confirmed. Paper may have been printed. `
      + "Check the paper. Disconnect and reconnect the printer before starting another print.",
  );
  expect(printBatch).not.toHaveBeenCalled();
  expect(printLabel).not.toHaveBeenCalled();
});

// P1-125 / P2-003-PAPER02: the density and offset controls share the dialog.
// Offset is now a per-label value with a same-draft temporary value; the old
// saved_preview_props.offset lock is never read, applied or written.
const densityField = () =>
  document.querySelector<HTMLInputElement>("#pd-density")!.closest(".field") as HTMLElement;
const densityInput = () => document.querySelector<HTMLElement>("#pd-density")!;
const densityFieldLabel = () =>
  densityField().querySelector(".lbl")!.textContent!.replace(/\s+/g, " ").trim();
const offsetField = () =>
  document.querySelector<HTMLInputElement>("#pd-offset-x")!.closest(".field") as HTMLElement;
const offsetInput = (axis: "x" | "y") =>
  document.querySelector<HTMLInputElement>(`#pd-offset-${axis}`)!;
const offsetFieldLabel = () =>
  offsetField().querySelector(".offset-title")!.textContent!.replace(/\s+/g, " ").trim();
const offsetError = () =>
  offsetField().querySelector(".validation [role=\"alert\"]")?.textContent ?? "";
const offsetCheckbox = () =>
  offsetField().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const offsetSaveLabel = () =>
  offsetCheckbox().closest("label")!.textContent!.trim();
const commitAxis = (axis: "x" | "y", value: string) => {
  const input = offsetInput(axis);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
};

function openOffsetDialog(options: {
  labels?: typeof printDialogText.zh_cn;
  labelProps?: import("$/types").LabelProps;
  sessionOffset?: import("$/types").PreviewPropsOffset;
  onSessionOffsetChange?: (offset: import("$/types").PreviewPropsOffset | undefined) => void;
  onLabelOffset?: (offset: import("$/types").PreviewPropsOffset | undefined) => boolean;
  documentIdentity?: number;
  getDocumentIdentity?: () => number;
  batchEnabled?: boolean;
  csvText?: string;
  canvasJson?: FabricJson;
  initiallyOpen?: boolean;
  autoPrint?: boolean;
} = {}) {
  const initialLabel: import("$/types").LabelProps = options.labelProps ?? {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left",
  };
  classDialog = createClassComponent({
    component: PrintDialog,
    target: document.body,
    props: {
      open: options.initiallyOpen ?? true,
      autoPrint: options.autoPrint ?? false,
      getCanvasJson: () => options.canvasJson ?? { version: "7", objects: [] },
      labelProps: initialLabel,
      dpmm: initialLabel.dpmm ?? 8,
      batchEnabled: options.batchEnabled ?? false,
      csvText: options.csvText ?? "",
      missingFontFamilies: [],
      sessionOffset: options.sessionOffset,
      onSessionOffsetChange: options.onSessionOffsetChange,
      onLabelOffset: options.onLabelOffset,
      documentIdentity: options.documentIdentity,
      getDocumentIdentity: options.getDocumentIdentity,
      labels: options.labels ?? printDialogText.en,
    },
  });
  flushSync();
  return classDialog;
}

const numericOffsetText = (input: HTMLInputElement) => Number(input.value);

it("P1-125 localizes density and the simplified offset controls in both languages", async () => {
  printerMeta.set(taskModel("B1"));
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();

  expect(densityFieldLabel()).toBe("浓度 1–5");
  expect(densityInput().getAttribute("aria-label")).toBe("浓度 1 到 5");
  expect(document.querySelector('[aria-label="减少浓度"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="增加浓度"]')).not.toBeNull();
  document.querySelector<HTMLButtonElement>('[aria-label="增加浓度"]')!.click();
  flushSync();
  expect(densityInput().textContent).toBe("4");

  expect(offsetFieldLabel()).toBe("打印偏移");
  expect(offsetInput("x").labels?.[0]?.textContent?.trim()).toBe("X · mm");
  expect(offsetInput("y").labels?.[0]?.textContent?.trim()).toBe("Y · mm");
  expect(offsetInput("x").getAttribute("aria-label")).toBe("偏移 X");
  expect(offsetInput("y").getAttribute("aria-label")).toBe("偏移 Y");
  expect(offsetSaveLabel()).toBe("随当前标签保存");
  expect(offsetCheckbox().checked).toBe(false);
  expect(offsetField().querySelector(".offset-reset, .offset-type-label")).toBeNull();
  expect(offsetField().querySelectorAll(".seg button").length).toBe(0);
  expect(offsetError()).toBe("");

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(densityFieldLabel()).toBe("Density 1–5");
  expect(densityInput().getAttribute("aria-label")).toBe("Density 1 to 5");
  expect(document.querySelector('[aria-label="Decrease density"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="Increase density"]')).not.toBeNull();
  expect(offsetFieldLabel()).toBe("Print offset");
  expect(offsetInput("x").labels?.[0]?.textContent?.trim()).toBe("X · mm");
  expect(offsetInput("y").labels?.[0]?.textContent?.trim()).toBe("Y · mm");
  expect(offsetInput("x").getAttribute("aria-label")).toBe("Offset X");
  expect(offsetInput("y").getAttribute("aria-label")).toBe("Offset Y");
  expect(offsetSaveLabel()).toBe("Save with current label");
  expect(offsetCheckbox().checked).toBe(false);
});

it("P1-125 shows a single-level density range with the current language", async () => {
  printerMeta.set(taskModel("ET10"));
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  expect(densityFieldLabel()).toBe("浓度 仅 3");
  expect(densityInput().getAttribute("aria-label")).toBe("浓度 3 到 3");
  expect(densityInput().textContent).toBe("3");
  const singleButtons = densityInput().closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button");
  expect([...singleButtons].map(button => button.disabled)).toEqual([true, true]);

  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(densityFieldLabel()).toBe("Density 3 only");
  expect(densityInput().getAttribute("aria-label")).toBe("Density 3 to 3");
  expect([...densityInput().closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button")]
    .map(button => button.disabled)).toEqual([true, true]);
});

it("P1-125 keeps button density and an uncommitted offset draft across a language change and commits the offset on blur", async () => {
  printerMeta.set(taskModel("B1"));
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const labelWrites: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { labelWrites.push(offset); return true; },
  });
  await finishPreview();

  const value = densityInput();
  const [, increase] = value.closest(".stepper")!.querySelectorAll<HTMLButtonElement>("button");
  increase.click();
  flushSync();
  increase.click();
  flushSync();
  expect(value.textContent).toBe("5");
  // An employee is typing the offset in millimetres but has not left the field yet.
  offsetInput("x").value = "-0.875";
  offsetInput("x").dispatchEvent(new Event("input", { bubbles: true }));
  const rendersBefore = vi.mocked(renderPrintCanvas).mock.calls.length;

  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect(densityInput().textContent).toBe("5");
  expect(offsetInput("x").value).toBe("-0.875");
  // Switching language must not commit a draft, invalidate the preview or send.
  expect(vi.mocked(renderPrintCanvas).mock.calls.length).toBe(rendersBefore);
  expect(printLabel).not.toHaveBeenCalled();
  expect(printBatch).not.toHaveBeenCalled();
  expect(sessions).toEqual([]);
  expect(labelWrites).toEqual([]);

  offsetInput("x").dispatchEvent(new Event("blur"));
  flushSync();
  expect(densityInput().textContent).toBe("5");
  expect(sessions).toEqual([{ x: -7, y: 0, offsetType: "inner" }]);
  expect(labelWrites).toEqual([]);
  expect(localStorage.getItem("saved_preview_props")).toBeNull();
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[1]).toMatchObject({
    offset: { x: -7, y: 0, offsetType: "inner" },
  });
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[1]).toMatchObject({
    offset: { x: -7, y: 0, offsetType: "inner" },
  });
  expect(vi.mocked(printLabel).mock.lastCall?.[2]).toMatchObject({ density: 5 });
});

it("P1-125 localizes an invalid axis value, recovery and the preview failure in both languages", async () => {
  printerMeta.set(taskModel("B1"));
  openClassDialog("", printDialogText.en, undefined, false);
  await finishPreview();

  commitAxis("x", "");
  expect(offsetError()).toBe("Print offset X cannot be empty.");
  expect(offsetInput("x").value).toBe("0");
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect(offsetError()).toBe("偏移 X 不能为空。");
  commitAxis("x", "0");
  expect(offsetError()).toBe("");
  expect(offsetInput("x").value).toBe("0");

  commitAxis("x", "1e309");
  expect(offsetError()).toBe("偏移 X 不是有效数字。");
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(offsetError()).toBe("Print offset X is not a valid number.");

  // A structured app failure from the preview re-renders in the live language.
  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  const failure = new AppPrintError("raw offset expansion", {
    reason: {
      code: "raster",
      problem: {
        code: "offset-expand",
        width: 20000,
        height: 96,
        cause: { code: "dimension", width: 20000, height: 96, limit: 16384 },
      },
    },
  });
  vi.mocked(renderPrintCanvas).mockRejectedValueOnce(failure);
  commitAxis("x", "2000");
  await tick();
  await tick();
  expect(document.querySelector(".preview-pane > .preview-error[role=alert]")?.textContent)
    .toContain("标签偏移会把打印光栅扩大到 20000 × 96 px。");
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(document.querySelector(".preview-pane > .preview-error[role=alert]")?.textContent)
    .toContain("Label offset expands the print raster to 20000 × 96 px.");
});

it("P1-125 re-renders the rendered cross-head warning in the employee language without running the preview again", async () => {
  printerMeta.set(taskModel("B1"));
  mockDevice.set(readOutputDevice(true, false, 1, undefined, taskModel("B1")));
  nextRenderSize = { width: 240, height: 96 };
  const outer = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: 0, y: 0, offsetType: "outer" as const },
  };
  openOffsetDialog({ labels: printDialogText.zh_cn, labelProps: outer });
  await finishPreview();

  // 240 x 96 with a 600 px outer Y offset (75 mm at 8 dpmm) renders 696 px
  // across the 384 px printhead. The warning text comes from those rendered facts.
  nextRenderSize = { width: 240, height: 696 };
  commitAxis("y", "75");
  await finishPreview();

  const headWarning = () =>
    document.querySelector(".head-warning")?.textContent?.trim() ?? "";
  expect(headWarning()).toBe(
    "渲染后的横向宽度 696 px 超出 384 px 打印头（编码为 696 列）。",
  );
  expect(headWarning()).not.toContain("Rendered cross-head width");
  expect(send().disabled).toBe(true);

  const rendersBefore = vi.mocked(renderPrintCanvas).mock.calls.length;
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(headWarning()).toBe(
    "Rendered cross-head width 696 px exceeds the 384 px printhead (696 encoded columns).",
  );
  expect(headWarning()).not.toContain("渲染后的横向宽度");
  expect(vi.mocked(renderPrintCanvas).mock.calls.length).toBe(rendersBefore);
  expect(send().disabled).toBe(true);

  classDialog!.$set({ labels: printDialogText.zh_cn });
  flushSync();
  expect(headWarning()).toBe(
    "渲染后的横向宽度 696 px 超出 384 px 打印头（编码为 696 列）。",
  );
  expect(vi.mocked(renderPrintCanvas).mock.calls.length).toBe(rendersBefore);
});

it("P2-003-UNIT01 accepts off-step millimetre offsets and steps them by 0.5 with the arrow buttons", async () => {
  openClassDialog("", printDialogText.zh_cn, undefined, false);
  await finishPreview();
  const x = offsetInput("x");
  const y = offsetInput("y");
  expect(x.step).toBe("any");
  expect(y.step).toBe("any");
  const step = (input: HTMLInputElement, direction: 1 | -1) => {
    input.closest(".number-field")!
      .querySelector<HTMLButtonElement>(`button[data-step="${direction}"]`)!.click();
    flushSync();
  };

  commitAxis("x", "-0.25");
  expect(x.value).toBe("-0.25");
  expect(x.validity.stepMismatch).toBe(false);
  step(x, 1);
  expect(x.value).toBe("0.25");
  step(x, -1);
  expect(x.value).toBe("-0.25");

  commitAxis("x", "1.2");
  expect(x.value).toBe("1.2");
  expect(x.validity.stepMismatch).toBe(false);
  step(x, 1);
  expect(x.value).toBe("1.7");
  step(x, -1);
  expect(x.value).toBe("1.2");
});

it("P2-003-PAPER02 reads the label offset in design millimetres, preserves old pixels and keeps offsetType", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: 16.1, y: -3, offsetType: "outer" as const },
  };
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const labelWrites: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  localStorage.setItem("saved_preview_props", JSON.stringify({
    offset: { x: 99, y: 99, offsetType: "inner" },
    threshold: 160,
  }));
  openOffsetDialog({
    labels: printDialogText.zh_cn,
    labelProps: label,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { labelWrites.push(offset); return true; },
  });
  await finishPreview();

  // The label value wins in design mm; the old stored lock is not applied.
  expect(numericOffsetText(offsetInput("x"))).toBe(2.0125);
  expect(numericOffsetText(offsetInput("y"))).toBe(-0.375);
  expect(offsetInput("x").value).toBe("2.0125");
  expect(offsetInput("y").value).toBe("-0.375");
  expect(offsetCheckbox().checked).toBe(false);
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[1]).toMatchObject({
    offset: { x: 16.1, y: -3, offsetType: "outer" },
  });

  // Unchanged change+blur keeps exact old fractional pixels and writes nothing.
  const beforeStored = localStorage.getItem("saved_preview_props");
  commitAxis("x", "2.0125");
  offsetInput("x").dispatchEvent(new Event("blur"));
  flushSync();
  expect(sessions).toEqual([]);
  expect(labelWrites).toEqual([]);
  expect(localStorage.getItem("saved_preview_props")).toBe(beforeStored);

  // Editing one axis preserves the untouched fractional pixel and old type.
  commitAxis("y", "0.625");
  expect(sessions.at(-1)).toEqual({ x: 16.1, y: 5, offsetType: "outer" });
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[1]).toMatchObject({
    offset: { x: 16.1, y: 5, offsetType: "outer" },
  });
  expect(localStorage.getItem("saved_preview_props")).toBe(beforeStored);
  expect(labelWrites).toEqual([]);

  // Empty/invalid recovery restores the shown millimetres without touching the document.
  offsetInput("x").value = "";
  offsetInput("x").dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  expect(offsetInput("x").value).toBe("2.0125");
  expect(offsetError()).toContain("偏移 X 不能为空。");
  expect(offsetInput("x").value).toBe("2.0125");

  // Switching axes in the same tick keeps both newly entered design pixels.
  commitAxis("x", "-0.3");
  commitAxis("y", "0.7");
  expect(numericOffsetText(offsetInput("x"))).toBe(-0.3);
  expect(numericOffsetText(offsetInput("y"))).toBe(0.7);
  await finishPreview();
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[1]).toMatchObject({
    offset: { x: -2.4, y: 5.6, offsetType: "outer" },
  });
});

it("P2-003-PAPER02 keeps unchecked edits temporary and commits an opt-in write once on close", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: 16.1, y: -3, offsetType: "outer" as const },
  };
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const labelWrites: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { labelWrites.push(offset); return true; },
  });
  await finishPreview();

  // Check then uncheck without an edit is a no-op: no dirty write, no session value.
  offsetCheckbox().click();
  flushSync();
  expect(offsetCheckbox().checked).toBe(true);
  expect(labelWrites).toEqual([]);
  offsetCheckbox().click();
  flushSync();
  expect(offsetCheckbox().checked).toBe(false);
  expect(labelWrites).toEqual([]);
  expect(sessions).toEqual([]);

  // Unchecked edits only change the same-draft temporary value.
  commitAxis("y", "0.625");
  expect(sessions.at(-1)).toEqual({ x: 16.1, y: 5, offsetType: "outer" });
  expect(labelWrites).toEqual([]);
  expect(offsetCheckbox().checked).toBe(false);

  // Checking keeps the value pending without writing a history entry yet.
  offsetCheckbox().click();
  flushSync();
  expect(offsetCheckbox().checked).toBe(true);
  expect(labelWrites).toEqual([]);
  expect(sessions.at(-1)).toBeUndefined();

  // Further edits while checked stay in the same pending preview transaction.
  commitAxis("x", "0.5");
  expect(labelWrites).toEqual([]);
  expect(sessions.at(-1)).toBeUndefined();

  // Unchecking cancels the pending writeback and keeps the draft temp value.
  offsetCheckbox().click();
  flushSync();
  expect(offsetCheckbox().checked).toBe(false);
  expect(labelWrites).toEqual([]);
  expect(sessions.at(-1)).toEqual({ x: 4, y: 5, offsetType: "outer" });

  // Checking again and closing commits the exact pixels once.
  offsetCheckbox().click();
  flushSync();
  expect(labelWrites).toEqual([]);
  document.querySelector<HTMLButtonElement>(".dialog-close")!.click();
  flushSync();
  expect(labelWrites).toEqual([{ x: 4, y: 5, offsetType: "outer" }]);
});

it("P2-003-PAPER02 initializes from a same-draft session value and writes zero when opted in", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: 24, y: 4, offsetType: "inner" as const },
  };
  const writeback: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    sessionOffset: { x: 8, y: -16, offsetType: "outer" },
    onLabelOffset: offset => { writeback.push(offset); return true; },
  });
  await finishPreview();

  // Reopening the preview shows the same-draft temporary value, checkbox still off.
  expect(numericOffsetText(offsetInput("x"))).toBe(1);
  expect(numericOffsetText(offsetInput("y"))).toBe(-2);
  expect(offsetCheckbox().checked).toBe(false);
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[1]).toMatchObject({
    offset: { x: 8, y: -16, offsetType: "outer" },
  });

  commitAxis("x", "0");
  commitAxis("y", "0");
  offsetCheckbox().click();
  flushSync();
  expect(offsetCheckbox().checked).toBe(true);
  expect(writeback).toEqual([]);
  document.querySelector<HTMLButtonElement>(".dialog-close")!.click();
  flushSync();
  expect(writeback).toEqual([{ x: 0, y: 0, offsetType: "outer" }]);
});

it("P2-003-PAPER02 commits a checked offset once when an automatic print closes the preview", async () => {
  printerMeta.set(taskModel("B1"));
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: {
      size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left",
      offset: { x: 8, y: -4, offsetType: "inner" },
    },
    onLabelOffset: offset => { writes.push(offset); return true; },
    autoPrint: true,
  });
  offsetCheckbox().click();
  flushSync();
  commitAxis("x", "2");
  expect(writes).toEqual([]);

  await finishPreview();
  await tick();
  expect(vi.mocked(printLabel)).toHaveBeenCalledTimes(1);
  expect(writes).toEqual([{ x: 16, y: -4, offsetType: "inner" }]);
});

it("P2-003-PAPER02-F01 commits the focused X value once on Escape and ignores late events", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -12, y: 4, offsetType: "inner" as const },
  };
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const labelWrites: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { labelWrites.push(offset); return true; },
  });
  await finishPreview();

  offsetCheckbox().click();
  flushSync();
  expect(offsetCheckbox().checked).toBe(true);
  const x = offsetInput("x");
  x.focus();
  x.value = "4";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  expect(labelWrites).toEqual([]);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(document.querySelector("#pd-offset-x")).toBeNull();
  expect(labelWrites).toEqual([{ x: 32, y: 4, offsetType: "inner" }]);
  expect(sessions).toEqual([]);

  // Late change/blur events for the closed input must not replay the edit.
  x.dispatchEvent(new Event("change", { bubbles: true }));
  x.dispatchEvent(new Event("blur"));
  flushSync();
  expect(labelWrites).toEqual([{ x: 32, y: 4, offsetType: "inner" }]);
  expect(sessions).toEqual([]);
});

it("P2-003-PAPER02-F01 commits focused Y and zero values before Escape close", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -12, y: 4, offsetType: "inner" as const },
  };
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { writes.push(offset); return true; },
  });
  await finishPreview();

  offsetCheckbox().click();
  flushSync();
  const y = offsetInput("y");
  y.focus();
  y.value = "2";
  y.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(writes).toEqual([{ x: -12, y: 16, offsetType: "inner" }]);
  expect(sessions).toEqual([]);
});

it("P2-003-PAPER02-F01 commits zero for both focused axes once on Escape", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: 16.1, y: -3, offsetType: "outer" as const },
  };
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    onLabelOffset: offset => { writes.push(offset); return true; },
  });
  await finishPreview();

  offsetCheckbox().click();
  flushSync();
  const x = offsetInput("x");
  const y = offsetInput("y");
  x.focus();
  x.value = "0";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  y.focus();
  y.value = "0";
  y.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(writes).toEqual([{ x: 0, y: 0, offsetType: "outer" }]);
});

it("P2-003-PAPER02-F01 keeps an unchecked focused edit temporary on Escape without replay", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -12, y: 4, offsetType: "inner" as const },
  };
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { writes.push(offset); return true; },
  });
  await finishPreview();

  const x = offsetInput("x");
  x.focus();
  x.value = "3";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(sessions).toEqual([{ x: 24, y: 4, offsetType: "inner" }]);
  expect(writes).toEqual([]);
  expect(document.querySelector("#pd-offset-x")).toBeNull();

  x.dispatchEvent(new Event("change", { bubbles: true }));
  x.dispatchEvent(new Event("blur"));
  flushSync();
  expect(sessions).toEqual([{ x: 24, y: 4, offsetType: "inner" }]);
  expect(writes).toEqual([]);
});

it("P2-003-PAPER02-F01 rejects empty focused text and keeps the last valid value on Escape", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -12, y: 4, offsetType: "inner" as const },
  };
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    onLabelOffset: offset => { writes.push(offset); return true; },
  });
  await finishPreview();

  commitAxis("x", "3");
  offsetCheckbox().click();
  flushSync();
  const x = offsetInput("x");
  x.focus();
  x.value = "";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(writes).toEqual([{ x: 24, y: 4, offsetType: "inner" }]);
  expect(writes.every(value => Number.isFinite(value!.x) && Number.isFinite(value!.y))).toBe(true);
});

it("P2-003-PAPER02-F01 closes an invalidated document preview without writing or publishing old values", async () => {
  printerMeta.set(taskModel("B1"));
  const labelA = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -12, y: 4, offsetType: "inner" as const },
  };
  const labelB = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: 8, y: -8, offsetType: "outer" as const },
  };
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: labelA,
    documentIdentity: 0,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { writes.push(offset); return true; },
  });
  await finishPreview();

  commitAxis("x", "3");
  offsetCheckbox().click();
  flushSync();
  const x = offsetInput("x");
  x.focus();
  x.value = "5";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
  expect(writes).toEqual([]);
  const sessionCount = sessions.length;

  classDialog!.$set({ documentIdentity: 1, labelProps: labelB });
  flushSync();
  expect(document.querySelector("#pd-offset-x")).toBeNull();
  expect(writes).toEqual([]);
  expect(sessions).toHaveLength(sessionCount);

  x.dispatchEvent(new Event("change", { bubbles: true }));
  x.dispatchEvent(new Event("blur"));
  flushSync();
  expect(writes).toEqual([]);
  expect(sessions).toHaveLength(sessionCount);

  classDialog!.$set({ open: true });
  flushSync();
  await finishPreview();
  expect(offsetInput("x").value).toBe("1");
  expect(offsetInput("y").value).toBe("-1");
  expect(offsetCheckbox().checked).toBe(false);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  flushSync();
  expect(writes).toEqual([]);
  expect(sessions).toHaveLength(sessionCount);
});

it("P2-003-PAPER02-F01 rejects a queued print action once the live document identity moved", async () => {
  printerMeta.set(taskModel("B1"));
  let identity = 0;
  const labelA = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -12, y: 4, offsetType: "inner" as const },
  };
  const sessions: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  const writes: Array<import("$/types").PreviewPropsOffset | undefined> = [];
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: labelA,
    documentIdentity: 0,
    getDocumentIdentity: () => identity,
    onSessionOffsetChange: offset => sessions.push(offset),
    onLabelOffset: offset => { writes.push(offset); return true; },
  });
  await finishPreview();
  commitAxis("x", "3");
  await finishPreview();
  offsetCheckbox().click();
  flushSync();
  const sessionCount = sessions.length;
  const x = offsetInput("x");
  x.focus();
  x.value = "4";
  x.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();

  identity = 1;
  send().click();
  flushSync();
  expect(printLabel).not.toHaveBeenCalled();
  expect(printBatch).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
  expect(sessions).toHaveLength(sessionCount);
  expect(document.querySelector("#pd-offset-x")).toBeNull();

  x.dispatchEvent(new Event("change", { bubbles: true }));
  x.dispatchEvent(new Event("blur"));
  flushSync();
  expect(writes).toEqual([]);
  expect(sessions).toHaveLength(sessionCount);
});

it("P2-003-PAPER02 leaves invalid old offsets and other global settings untouched", async () => {
  printerMeta.set(taskModel("B1"));
  const legacy = {
    offset: { x: "bad", y: 2, offsetType: "inner" },
    future: { keep: true },
    threshold: 160,
  };
  localStorage.setItem("saved_preview_props", JSON.stringify(legacy));
  openOffsetDialog({ labels: printDialogText.zh_cn });
  await finishPreview();

  expect(thresholdInput().value).toBe("140");
  expect(numericOffsetText(offsetInput("x"))).toBe(0);
  expect(numericOffsetText(offsetInput("y"))).toBe(0);
  densityField().querySelectorAll<HTMLButtonElement>("button")[1].click();
  flushSync();
  expect(JSON.parse(localStorage.getItem("saved_preview_props")!)).toEqual(legacy);
});

it("P2-003-PAPER02 uses the same temporary offset for batch preview and batch print without stacking", async () => {
  printerMeta.set(taskModel("B1"));
  const label = {
    size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" as const,
    offset: { x: -8, y: 4, offsetType: "outer" as const },
  };
  openOffsetDialog({
    labels: printDialogText.en,
    labelProps: label,
    batchEnabled: true,
    csvText: "sku,$times\nA,1\nB,1",
  });
  await finishPreview();
  commitAxis("x", "1.5");
  await finishPreview();
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[1]).toMatchObject({
    offset: { x: 12, y: 4, offsetType: "outer" },
  });
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.variables?.sku).toBeDefined();
  send().click();
  expect(vi.mocked(printBatch).mock.lastCall?.[1]).toMatchObject({
    offset: { x: 12, y: 4, offsetType: "outer" },
  });
  expect(vi.mocked(printLabel)).not.toHaveBeenCalled();
});

describe("NB03 preflight ownership", () => {
  const check = { entry: "quick", scope: "single", documentIdentity: 0 } as const;
  const post = () => {
    printError.set("identical old raw message");
    printFailure.set({ preflight: check, reason: { code: "output-range", problem: "verify", stock: "changed" } });
    flushSync();
  };
  const error = () => document.querySelector(".dlg-body > .error")?.textContent;
  const title = () => document.querySelector(".last-job")?.textContent;
  const revision = (canvasRevision: number) => {
    classDialog!.$set({ canvasRevision });
    flushSync();
  };

  it("only retires an exact prior check after a current valid preview, including identical retries", async () => {
    post();
    openClassDialog("", printDialogText.en, undefined, false);
    expect(error()).toMatch(/not sent.*label type has changed/i);
    expect(send().disabled).toBe(true);
    const stale = renders.at(-1)!;
    revision(1);
    post();
    await finishPreview(); // began before the second rejection
    expect(error()).toMatch(/label type has changed/);
    revision(2);
    expect(send().disabled).toBe(true);
    stale();
    await tick();
    expect(send().disabled).toBe(true);
    expect(error()).toMatch(/label type has changed/);
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new Error("new raster unavailable"));
    revision(3);
    await tick();
    await tick();
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".preview-pane [role=alert]")?.textContent).toContain("new raster unavailable");
    expect(error()).toMatch(/label type has changed/);
    classDialog!.$set({ labels: printDialogText.zh_cn });
    flushSync();
    expect(error()).toMatch(/最近一次尝试未发送.*纸型已变化/);
    revision(4);
    await finishPreview();
    flushSync();
    expect(error()).toBeUndefined();
    expect(send().disabled).toBe(false);
    post();
    expect(error()).toMatch(/纸型已变化/);
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("keeps a device receipt, a cleanup failure and pending copies separate from a later rejected check", async () => {
    printError.set("raw");
    printFailure.set({
      reason: { code: "output-range", problem: "verify", stock: "changed" },
      preflight: { ...check, previous: {
        notice: "cancelled", cancellation: { submitted: 2, total: 3, pending: 1, checkPaper: true, reconnect: true },
        failure: { reason: { code: "cancelled" }, next: { detail: "device cleanup failed", recovery: "reconnect" } },
      } },
    });
    openClassDialog("", printDialogText.en, undefined, false);
    await finishPreview();
    flushSync();
    expect(title()).toBe("Previous print job");
    const body = () => document.querySelector(".dlg-body")!.textContent;
    expect(body()?.match(/Print cancelled/g)).toHaveLength(1);
    expect(body()).toMatch(/2 of 3.*1 more.*Check the paper/);
    expect(error()).toMatch(/device cleanup failed.*reconnect/i);
    expect(body()).not.toMatch(/label type has changed/);
    classDialog!.$set({ labels: printDialogText.zh_cn, documentIdentity: 1 });
    flushSync();
    classDialog!.$set({ open: true });
    flushSync();
    await finishPreview();
    expect(title()).toBe("上次任务");
    expect(body()).toMatch(/已提交 2\/3 份.*1 份.*核对纸面.*重连/);
    expect(error()).toContain("device cleanup failed");
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("never hides a later device error even with the same cause and a successful preview", async () => {
    post();
    openClassDialog("", printDialogText.en, undefined, false);
    await finishPreview();
    flushSync();
    expect(error()).toBeUndefined();
    for (const submitted of [0, 1]) {
      printError.set("identical old raw message");
      printFailure.set({
        reason: { code: "output-range", problem: "verify", stock: "changed" },
        copies: { submitted, pending: 1, total: 2 }, recovery: "check-paper-reconnect",
      });
      revision(submitted + 1);
      await finishPreview();
      expect(title()).toBe("Previous print job");
      expect(error()).toContain("Submitted " + submitted + " of 2");
      expect(error()).toMatch(/1 more.*Check the paper.*reconnect/);
    }
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("does not clear another raster row when previewing, excluding or re-including it", async () => {
    const csv = "sku,$times\nA,1\nzero,0\nC,2";
    printError.set("rejected page");
    printFailure.set({
      preflight: { ...check, entry: "dialog", scope: "csv" },
      reason: { code: "output-range", problem: "offset", row: 3 },
    });
    openClassDialog(csv);
    await finishPreview();
    expect(error()).toMatch(/Row 3.*offset/);
    button("Row range").click();
    flushSync();
    await finishPreview();
    const end = document.querySelector<HTMLInputElement>("#pd-rangeEnd")!;
    const setEnd = async (value: string) => {
      end.value = value;
      end.dispatchEvent(new Event("input", { bubbles: true }));
      flushSync();
      await finishPreview();
    };
    await setEnd("2");
    expect(error()).toBeUndefined();
    await setEnd("3");
    expect(error()).toMatch(/Row 3.*offset/);
    document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
    flushSync();
    await finishPreview();
    flushSync();
    expect(error()).toBeUndefined();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it.each(["barcode", "qr"] as const)("rechecks active %s errors after re-inclusion without double reporting", async code => {
    const doc = { version: "7", objects: [code === "barcode"
      ? { type: "Barcode", text: "{sku}", encoding: "EAN13" }
      : { type: "QRCode", text: "{sku}", mode: "Numeric", width: 120, height: 120, labelDeskCsvBindings: "+" },
    ] } as unknown as FabricJson;
    openClassDialog("sku\n400638133393\nX", printDialogText.en, doc);
    await finishPreview();
    printError.set("invalid code");
    const reason = code === "barcode" ? { code, row: 2, format: "EAN13", issue: "eanDigits" } as const
      : { code, row: 2, issue: "numeric" } as const;
    printFailure.set({ preflight: { ...check, entry: "dialog", scope: "csv" }, reason });
    flushSync();
    expect(error()).toMatch(/Row 2/);
    expect(send().disabled).toBe(true);
    button("Row range").click();
    flushSync();
    await finishPreview();
    const end = document.querySelector<HTMLInputElement>("#pd-rangeEnd")!;
    end.value = "1";
    end.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await finishPreview();
    expect(error()).toBeUndefined();
    expect(send().disabled).toBe(false);
    button("All rows").click();
    flushSync();
    await finishPreview();
    expect(error()).toMatch(/Row 2/);
    expect(send().disabled).toBe(true);
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new AppPrintError("bad", { reason }));
    document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
    flushSync();
    await tick();
    await tick();
    expect(document.querySelector(".preview-pane [role=alert]")?.textContent).toMatch(/Row 2/);
    expect(error()).toBeUndefined();
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });
});

// P2-003-F38: distinguish past print failures from the current preview.
describe("F38 preflight feedback", () => {
  const barcodeFailure = (row?: number) => {
    printError.set("previous EAN-13 failure");
    printFailure.set({ reason: { code: "barcode", row, format: "EAN13", issue: "eanDigits" } });
  };
  const failure = () => document.querySelector(".dlg-body .error")?.textContent;
  const ean = (text: string): FabricJson => ({
    version: "7",
    objects: [{ type: "Barcode", text, encoding: "EAN13" }] as unknown as FabricJson["objects"],
  });

  it("retires a prior manual barcode error on a successful corrected preview without dismissing device errors", async () => {
    barcodeFailure();
    openDialog("", true, printDialogText.en, false, {}, ean("400638133393"));
    await finishPreview();
    expect(failure()).toBeUndefined();
    expect(send().disabled).toBe(false);
    printError.set("SDK disconnected");
    flushSync();
    expect(failure()).toBe("SDK disconnected");
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("keeps a bad second row until excluded and checks corrected data on reopening", async () => {
    const canvas = ean("{sku}");
    const open = openDialog("sku,$times\n400638133393,2\n123,1", true, printDialogText.en, true, {}, canvas);
    await finishPreview();
    barcodeFailure(2);
    flushSync();
    expect(failure()).toMatch(/Row 2.*EAN-13/);
    button("Row range").click();
    flushSync();
    const end = document.querySelector<HTMLInputElement>("#pd-rangeEnd")!;
    end.value = "1";
    end.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await finishPreview();
    expect(failure()).toBeUndefined();
    expect(send().disabled).toBe(false);
    button("All rows").click();
    flushSync();
    await finishPreview();
    expect(failure()).toMatch(/Row 2.*EAN-13/);
    open.current = false;
    flushSync();
    canvas.objects = ean("400638133393").objects;
    open.current = true;
    flushSync();
    await finishPreview();
    expect(failure()).toBeUndefined();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("F39 drops an excluded row's error even when the new preview fails, without losing active failures", async () => {
    openDialog("sku,$times\n400638133393,2\n123,1\n4006381333932,1", true, printDialogText.en, true, {}, ean("{sku}"));
    await finishPreview();
    barcodeFailure(2);
    button("Row range").click();
    flushSync();
    await finishPreview();
    expect(failure()).toMatch(/Row 2.*EAN-13/);

    const start = document.querySelector<HTMLInputElement>("#pd-rangeStart")!;
    const failedPreview = async (from: string) => {
      vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new AppPrintError("bad check digit", {
        reason: { code: "barcode", issue: "eanCheck", format: "EAN13" },
      }));
      start.value = from;
      start.dispatchEvent(new Event("input", { bubbles: true }));
      flushSync();
      await tick();
      await tick();
      expect(document.querySelector(".preview-pane > .preview-error[role=alert]")?.textContent).toMatch(/check digit/);
      expect(send().disabled).toBe(true);
    };
    await failedPreview("3");
    expect(failure()).toBeUndefined();
    await failedPreview("2");
    expect(failure()).toMatch(/Row 2.*EAN-13/);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("shows zero for an empty range even when its inspection preview fails", async () => {
    openDialog("sku,$times\n400638133393,2\n123,1\n5901234123457,0");
    await finishPreview();
    const count = () => document.querySelector(".eta b")?.textContent;
    expect(count()).toContain("3 labels");
    button("Row range").click();
    flushSync();
    await finishPreview();
    const start = document.querySelector<HTMLInputElement>("#pd-rangeStart")!;
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new Error("bad EAN-13"));
    start.value = "3";
    start.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await tick();
    await tick();
    expect(document.body.textContent).toContain("bad EAN-13");
    expect(document.body.textContent).toContain("$times is zero");
    expect(count()).toContain("0 labels");
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it.each(["zh_cn", "en"] as const)("does not persist preference changes in %s without rewriting the old settings", async locale => {
    printerMeta.set(taskModel("D110"));
    const saved = JSON.stringify({ quantity: 100, postProcess: "threshold_rb" });
    localStorage.setItem("saved_preview_props", saved);
    openDialog("", true, printDialogText[locale], false);
    await finishPreview();
    expect(postProcessSelect().value).toBe("threshold");
    editCopies("2");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("test quota"); });
    choosePostProcess("atkinson");
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
    expect(document.querySelector("#pd-copies-error, #pd-post-process-error")).toBeNull();
    expect(document.querySelector("#pd-post-process")?.getAttribute("aria-label"))
      .toBe(printDialogText[locale].processingMode);
    expect(localStorage.getItem("saved_preview_props")).toBe(saved);
    expect(printLabel).not.toHaveBeenCalled();
  });
});

describe("non-contiguous batch selection", () => {
  const box = (row: number) => document.querySelector<HTMLInputElement>(`.picker input[value="${row}"]`)!;
  const pick = () => {
    button("Pick rows").click();
    flushSync();
  };
  const summary = () => document.querySelector(".batch-summary")?.textContent;
  const data = "sku,$times\nM01,2\nM02,1\nM03,3";

  it("marks only the rendered row while preserving checked zero-copy rows and batch totals", async () => {
    openDialog("sku,$times\nM01,2\nM02,0\nM03,3");
    const current = () => document.querySelector<HTMLInputElement>('.picker tr[aria-current="true"] input');
    await finishPreview();
    pick();
    expect(current()).toBeNull();
    for (const n of [1, 2, 3]) box(n).click();
    flushSync();
    await finishPreview();
    expect(current()).toBe(box(1));
    expect(box(2).checked).toBe(true);
    expect(summary()).toBe("3 selected · 2 printable · 5 labels");
    expect(document.querySelector(".preview-pane .batch-summary")).toBeTruthy();
    document.querySelector<HTMLButtonElement>('.row-nav button[aria-label="Next row"]')!.click();
    flushSync();
    expect(current()).toBeNull();
    await finishPreview();
    expect(current()).toBe(box(3));
    expect(box(1).checked).toBe(true);
    expect(box(2).checked).toBe(true);
    expect(summary()).toBe("3 selected · 2 printable · 5 labels");
    expect(printBatch).not.toHaveBeenCalled();
  });

  it.each(["-1", "9007199254740993"])("checks $times %s only when the record is included", async value => {
    openDialog(data.replace("M02,1", "M02," + value), true, undefined, true, {}, undefined, true);
    await finishPreview();
    expect(send().disabled).toBe(true);
    expect(validationSpans().join(" ")).toContain(value);
    pick();
    expect(box(2)).not.toBeNull();
    expect(send().disabled).toBe(true);
    box(3).click();
    box(1).click();
    flushSync();
    await finishPreview();
    expect(summary()).toBe("2 selected · 2 printable · 5 labels");
    expect(send().disabled).toBe(false);
    expect(validationSpans()).toEqual([]);

    // A click queued against the old valid plan must recheck the new selection.
    box(2).click();
    send().click();
    flushSync();
    const search = document.querySelector<HTMLInputElement>(".picker input[type=search]")!;
    search.value = "M01";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(box(2)).toBeNull();
    expect(validationSpans().join(" ")).toContain("Row 2");
    expect(validationSpans().join(" ")).toContain(value);
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".row-nav")).toBeNull();
    expect(printBatch).not.toHaveBeenCalled();

    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(box(2).checked).toBe(true);
    box(2).click();
    flushSync();
    expect(send().disabled).toBe(true);
    await finishPreview();
    expect(send().disabled).toBe(false);
    expect(validationSpans()).toEqual([]);
    expect(printBatch).not.toHaveBeenCalled();
    send().click();
    expect(printBatch).toHaveBeenCalledOnce();
    expect(vi.mocked(printBatch).mock.lastCall?.[2].map(r => [r.sourceRow, r.quantity])).toEqual([[1, 2], [3, 3]]);
  });

  it("keeps an excluded bad quantity out of a range, then blocks it again under All", async () => {
    openDialog("sku,$times\nM01,NA\nM02,0\nM03,3");
    button("Row range").click();
    flushSync();
    changeStart();
    flushSync();
    await finishPreview();
    expect(send().disabled).toBe(false);
    expect(summary()).toBe("2 selected · 1 printable · 3 labels");
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.variables).toMatchObject({ sku: "M03" });
    button("All rows").click();
    send().click();
    flushSync();
    await finishPreview();
    expect(validationSpans().join(" ")).toContain("NA");
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("requires fresh manual confirmation for picked rows even during after-connect automation", async () => {
    const doc = { version: "7", objects: [{ type: "Textbox",
      labelDeskSequence: { start: "01", step: "2", count: "3", prefix: "", suffix: "" } }] } as unknown as FabricJson;
    openDialog(data, true, undefined, true, {}, doc, true);
    const all = renders.at(-1)!;
    pick();
    all();
    await tick();
    expect(document.querySelector(".row-nav")).toBeNull();
    expect(send().disabled).toBe(true);
    copyStep("increaseCopies").click();
    box(3).click();
    flushSync();
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ variables: { sku: "M03" }, sequenceIndex: 0 });
    box(1).click();
    send().click();
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    expect(send().disabled).toBe(true);
    await finishPreview();
    expect(summary()).toBe("2 selected · 2 printable · 10 labels");
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ variables: { sku: "M01" }, sequenceIndex: 0 });
    document.querySelector<HTMLButtonElement>('[aria-label="Next row"]')!.click();
    flushSync();
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ variables: { sku: "M03" }, sequenceIndex: 1 });
    expect(printBatch).not.toHaveBeenCalled();
    expect(printLabel).not.toHaveBeenCalled();
    send().click();
    expect(printBatch).toHaveBeenCalledOnce();
    expect(vi.mocked(printBatch).mock.lastCall?.[2]).toMatchObject([
      { sourceRow: 1, quantity: 4, sequenceIndex: 0, sequenceCsvCount: 2 },
      { sourceRow: 3, quantity: 6, sequenceIndex: 1, sequenceCsvCount: 2 },
    ]);
  });

  it("rejects an equal-total swap with the same first page and ignores a late render after clearing", async () => {
    openDialog("sku\nA\nB\nC");
    pick();
    box(1).click();
    box(2).click();
    flushSync();
    await finishPreview();
    expect(send().disabled).toBe(false);
    box(2).click();
    box(3).click();
    send().click();
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    expect(send().disabled).toBe(true);
    button("Clear selection").click();
    flushSync();
    await finishPreview();
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".row-nav")).toBeNull();
    box(3).click();
    flushSync();
    await finishPreview();
    send().click();
    expect(vi.mocked(printBatch).mock.lastCall?.[2].map(r => r.sourceRow)).toEqual([3]);
  });

  it("preserves hidden rows and the preview across language changes, never across new CSV or reopening", async () => {
    openClassDialog(data);
    pick();
    box(3).click();
    flushSync();
    await finishPreview();
    const count = renders.length;
    const search = document.querySelector<HTMLInputElement>(".picker input[type=search]")!;
    search.value = "m01";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    classDialog!.$set({ labels: printDialogText.zh_cn });
    flushSync();
    expect(box(3)).toBeNull();
    expect(summary()).toBe("已选 1 行 · 有效 1 行 · 共 3 张");
    expect(renders).toHaveLength(count);
    classDialog!.$set({ csvText: data.replace("M03", "another") });
    flushSync();
    expect(box(3).checked).toBe(false);
    expect(send().disabled).toBe(true);
    box(1).click();
    flushSync();
    await finishPreview();
    expect(send().disabled).toBe(false);
    classDialog!.$set({ open: false });
    flushSync();
    classDialog!.$set({ open: true });
    flushSync();
    expect(box(1).checked).toBe(false);
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("only shows the previous QR validation failure while its bad source row is included", async () => {
    const doc = { version: "7", objects: [
      { type: "QRCode", text: "{sku}", labelDeskCsvBindings: "+", width: 84, height: 84, mode: "Numeric" },
    ] } as unknown as FabricJson;
    openDialog("sku\n01\nX\n03", true, undefined, true, {}, doc);
    pick();
    box(2).click();
    box(3).click();
    flushSync();
    await finishPreview();
    printFailure.set({ reason: { code: "qr", row: 2, issue: "numeric" } });
    flushSync();
    expect(document.querySelector(".dlg-body .error")?.textContent).toMatch(/Row 2/);
    box(2).click();
    flushSync();
    await finishPreview();
    expect(document.querySelector(".dlg-body .error")).toBeNull();
    printError.set("SDK disconnected");
    flushSync();
    expect(document.querySelector(".dlg-body .error")?.textContent).toBe("SDK disconnected");
  });

  it("keeps zero copies distinct from no selection and reports the original over-limit row", async () => {
    openDialog("sku,$times\nA,2\nB,0\nC,65535");
    pick();
    expect(document.querySelector(".validation")?.textContent).toContain("Choose rows");
    box(2).click();
    flushSync();
    expect(summary()).toBe("1 selected · 0 printable · 0 labels");
    expect(document.querySelector(".validation")?.textContent).toContain("$times");
    expect(send().disabled).toBe(true);
    box(1).click();
    flushSync();
    await finishPreview();
    expect(summary()).toBe("2 selected · 1 printable · 2 labels");
    box(3).click();
    flushSync();
    await finishPreview();
    expect(document.querySelector(".validation")?.textContent).toMatch(/3.*65535|65535.*3/);
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });
});

describe("independent serial numbers", () => {
  const serial = (step = "2", count = "3") => ({
    version: "7", objects: [{ type: "Textbox", text: "ZC-0001-A",
      labelDeskSequence: { start: "0001", prefix: "ZC-", suffix: "-A", step, count } }],
  }) as unknown as FabricJson;

  it.each([false, true])("locates a rejected second preview by number or original CSV row (CSV %s)", async csv => {
    openClassDialog(csv ? "sku,$times\nA,1\nskip,0\nB,2" : "", printDialogText.en, serial(), csv);
    await finishPreview();
    vi.mocked(renderPrintCanvas).mockImplementationOnce(async (_, __, options, row) => {
      expect(options?.sequenceIndex).toBe(1);
      expect(row).toBe(csv ? 3 : 2);
      throw new AppPrintError("raw", { reason: { code: "output-range", problem: "range", row } });
    });
    document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
    flushSync();
    await tick();
    await tick();
    const error = () => document.querySelector(".preview-pane > .preview-error[role=alert]")?.textContent;
    expect(error()).toMatch(csv ? /^Row 3: Content/ : /^Number 2: Content/);
    classDialog!.$set({ labels: printDialogText.zh_cn });
    flushSync();
    expect(error()).toMatch(csv ? /^第 3 行：部分内容/ : /^编号 2：部分内容/);
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("requires manual confirmation, previews logical pages and submits two copies of each", async () => {
    const open = openDialog("", true, undefined, false, {}, serial(), true);
    await finishPreview();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).not.toHaveBeenCalled();
    for (const index of [0, 1, 2]) {
      if (index) {
        document.querySelector<HTMLButtonElement>('[aria-label="Next serial number"]')!.click();
        flushSync();
        await finishPreview();
      }
      expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.sequenceIndex).toBe(index);
    }
    button("Cancel").click();
    flushSync();
    open.current = true;
    flushSync();
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.sequenceIndex).toBe(0);
    copyStep("increaseCopies").click();
    send().click();
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    await finishPreview();
    expect(send().textContent.trim()).toBe("Print 6 labels");
    send().click();
    expect(vi.mocked(printBatch).mock.lastCall?.[2].map(r => [r.sequenceIndex, r.quantity]))
      .toEqual([[0, 2], [1, 2], [2, 2]]);
  });

  it("rejects the old click when only the step changes, even before a revision notification", async () => {
    const doc = serial();
    openDialog("", true, undefined, false, {}, doc);
    await finishPreview();
    doc.objects = serial("5").objects;
    send().click();
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    expect(send().disabled).toBe(true);
    await finishPreview();
    send().click();
    expect(printBatch).toHaveBeenCalledOnce();
    expect(vi.mocked(printBatch).mock.lastCall?.[0]).toEqual(serial("5"));
  });

  it.each([true, false])("blocks a zero step (CSV enabled %s)", async enabled => {
    openDialog(positiveCsv, true, undefined, enabled, {}, serial("0"), true);
    await tick();
    expect(document.querySelector(".validation")?.textContent).toContain("step");
    expect(send().disabled).toBe(true);
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).not.toHaveBeenCalled();
  });

  const csv = "sku,$times\nM01,2\nM02,0\nM03,3";
  it("numbers effective CSV rows, invalidates a stale range click and restarts at the first selected number", async () => {
    openDialog(csv, true, undefined, true, {}, serial("2", "99"), true);
    await finishPreview();
    expect(document.querySelector(".sequence-source")?.textContent).toContain("2 numbers");
    expect(send().textContent.trim()).toBe("Print 5 labels");
    document.querySelector<HTMLButtonElement>('[aria-label="Next row"]')!.click();
    flushSync();
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ sequenceIndex: 1, variables: { sku: "M03" } });
    button("Row range").click();
    flushSync();
    await finishPreview();
    changeStart();
    send().click();
    flushSync();
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ sequenceIndex: 0, variables: { sku: "M03" } });
    expect(send().textContent.trim()).toBe("Print 3 labels");
    send().click();
    expect(vi.mocked(printBatch).mock.lastCall?.[2]).toMatchObject([{ sourceRow: 3, sequenceIndex: 0, quantity: 3 }]);
  });

  it.each(["sku,$times\nM01,0", "sku,$times\nM01,x", "sku,$times\nM01"])("offers no stale serial preview for %s", async data => {
    openDialog(data, true, undefined, true, {}, serial(), true);
    await tick();
    expect(document.querySelector(".validation")).toBeTruthy();
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".row-nav")).toBeNull();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("blocks the 65536th physical label on D110", async () => {
    openDialog("", true, undefined, false, {}, serial("1", "32768"));
    await finishPreview();
    expect(send().disabled).toBe(false);
    copyStep("increaseCopies").click();
    flushSync();
    await finishPreview();
    expect(document.querySelector(".validation")?.textContent).toContain("65535");
    expect(document.querySelector(".validation")?.textContent).toContain("Number 32768");
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
  });
});

it.each([false, true])("requires another confirmation after a date-only edit before revision notification (CSV %s)", async enabled => {
  const { newCalendarField } = await import("$/utils/calendar_fields");
  const config = { ...newCalendarField(), mode: "fixed", date: "2026-12-14" };
  const doc = { version: "7", objects: [{ type: "Textbox", text: "{date:1}",
    labelDeskCsvBindings: "D{date:1}", labelDeskDates: { "{date:1}": config } }] } as unknown as FabricJson;
  openDialog(positiveCsv, true, undefined, enabled, {}, doc);
  await finishPreview();
  config.date = "2026-12-15";
  send().click();
  flushSync();
  expect(printLabel).not.toHaveBeenCalled();
  expect(printBatch).not.toHaveBeenCalled();
  expect(send().disabled).toBe(true);
  await finishPreview();
  expect(send().disabled).toBe(false);
  send().click();
  expect(enabled ? printBatch : printLabel).toHaveBeenCalledOnce();
});

const tableDrafts = [
  {
    name: "paper table",
    cells: (cell: string) => [["资产名称", cell], ["型号规格", "X-100"], ["资产编号", "ZC-001"]],
  },
  {
    name: "merged paper table",
    cells: (cell: string) => [["资产名称\n型号规格\n资产编号", cell], ["", "X-100"], ["", "ZC-001"]],
    merges: [{ row: 0, column: 0, rowSpan: 3, columnSpan: 1 }],
  },
];

it.each(tableDrafts)("invalidates the published $name preview when its document revision changes", async ({ cells, merges }) => {
  const table = (cell: string) => ({
    version: "7.4.0",
    objects: [{
      type: "PaperTable",
      cells: cells(cell),
      columnWidths: [80, 80],
      rowHeights: [30, 30, 30],
      ...(merges ? { merges } : {}),
      width: 160,
      height: 90,
      fontFamily: "Noto Sans Variable",
      fontSize: 14,
      fontWeight: "normal",
      fontStyle: "normal",
      underline: false,
      textAlign: "left",
      lineHeight: 1.2,
      strokeWidth: 2,
      fill: "#000000",
      stroke: "#000000",
      left: 120,
      top: 48,
      originX: "center",
      originY: "center",
      scaleX: 1,
      scaleY: 1,
    }],
  }) as unknown as FabricJson;
  const initial = table("A12");
  expect("merges" in initial.objects[0]!).toBe(Boolean(merges));
  const edited = table("A13");
  let current = initial;
  let revision = 0;
  classDialog = createClassComponent({
    component: PrintDialog,
    target: document.body,
    props: {
      open: true,
      canvasRevision: revision,
      getCanvasJson: () => current,
      labelProps: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "top" },
      dpmm: 8,
      batchEnabled: false,
      csvText: positiveCsv,
      missingFontFamilies: [],
      labels: printDialogText.en,
    },
  });
  flushSync();
  await finishPreview();
  await tick();
  expect(document.querySelector(".dialog")!.getAttribute("data-preview-stale")).toBe("false");
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[0]).toEqual(initial);

  // The editor edited a table cell: the old ready confirmation no longer matches.
  current = edited;
  revision += 1;
  classDialog.$set({ canvasRevision: revision, getCanvasJson: () => current });
  flushSync();
  await tick();
  expect(document.querySelector(".dialog")!.getAttribute("data-preview-stale")).toBe("true");
  send().click();
  flushSync();
  expect(printLabel).not.toHaveBeenCalled();
  expect(printBatch).not.toHaveBeenCalled();
  await finishPreview();
  await tick();
  expect(document.querySelector(".dialog")!.getAttribute("data-preview-stale")).toBe("false");
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[0]).toEqual(edited);
  send().click();
  flushSync();
  expect(printLabel).toHaveBeenCalledTimes(1);
  expect(vi.mocked(printLabel).mock.lastCall?.[0]).toEqual(edited);
});

describe("paged PDF output in the print dialog", () => {
  const pdfMeta = (pageId: string, sourcePage: number, order: number) => ({
    version: 1,
    pageId,
    sourcePage,
    sourcePageCount: 2,
    order,
    fileName: "doc.pdf",
    importId: "import-1",
  });
  const sharedSequence = {
    type: "Textbox",
    text: "01",
    labelDeskSequence: { prefix: "", start: "01", suffix: "", step: "2", count: "3" },
  };
  const sharedPlain = { type: "Textbox", text: "SHARED" };
  const pagedCanvas = (
    src1 = "data:image/png;base64,AAAA",
    src2 = "data:image/png;base64,BBBB",
    shared: Record<string, unknown> = sharedSequence,
  ) => ({
    version: "7",
    objects: [
      {
        type: "Image", src: src1, width: 240, height: 96, left: 0, top: 0,
        labelDeskPdfPage: pdfMeta("p1", 1, 1),
      },
      {
        type: "Image", src: src2, width: 240, height: 96, left: 0, top: 0,
        labelDeskPdfPage: pdfMeta("p2", 2, 2),
      },
      shared,
    ],
  }) as unknown as FabricJson;
  const onlySecondPage = (shared: Record<string, unknown> = sharedSequence) => ({
    version: "7",
    objects: [
      {
        type: "Image", src: "data:image/png;base64,BBBB", width: 240, height: 96, left: 0, top: 0,
        labelDeskPdfPage: pdfMeta("only-p2", 2, 1),
      },
      shared,
    ],
  }) as unknown as FabricJson;
  const rowNavText = () => document.querySelector(".row-nav span")?.textContent?.replace(/\s+/g, " ").trim();
  const summaryText = () => document.querySelector("[data-pdf-output-summary]")?.textContent?.replace(/\s+/g, " ").trim();

  it.each([false, true])("print time review follows actual PDF output and keeps confirmation (CSV %s)", async csv => {
    const shared = { type: "Textbox", text: "{dt|HHmmss}", labelDeskCsvBindings: "%{dt|HHmmss}" };
    const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2027, 0, 1, 17, 42).getTime());
    openDialog(positiveCsv, true, undefined, csv, {}, pagedCanvas(undefined, undefined, shared));
    const heading = () => document.querySelector(".print-time summary")?.textContent;
    if (csv) {
      await tick();
      expect(heading()).toBeUndefined();
      expect(send().disabled).toBe(true);
      document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
      flushSync();
    }
    await finishPreview();
    expect(heading()).toContain("17:42:00");
    const first = vi.mocked(renderPrintCanvas).mock.lastCall![2]!.formatDate;
    clock.mockReturnValue(new Date(2027, 0, 1, 17, 45).getTime());
    document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
    flushSync();
    expect(heading()).toBeUndefined();
    await finishPreview();
    expect(heading()).toContain("17:42:00");
    expect(printBatch).not.toHaveBeenCalled();
    send().click();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).toHaveBeenCalledOnce();
    const sent = vi.mocked(printBatch).mock.lastCall!;
    expect(sent[3]?.formatDate).toBe(first);
    expect(sent[2].map(row => row.pdfPageId)).toEqual(csv ? ["p1", "p1"] : ["p1", "p2"]);
  });

  it.each(["pages", "pdf-csv"] as const)("only a successful preview at the rejected %s position can clear that failure", async scope => {
    const csv = scope === "pdf-csv";
    const doc = pagedCanvas(undefined, undefined, sharedPlain);
    if (!csv) Object.assign(doc.objects[1], {
      labelDeskPdfPage: { ...pdfMeta("p2", 1, 2), fileName: "B.pdf", importId: "b" },
    });
    printError.set("bitmap read failed");
    printFailure.set({
      preflight: { entry: "dialog", scope, documentIdentity: 0 },
      reason: { code: "pdf-output", problem: { code: "render", page: 1, detail: "bitmap read failed" } },
      ...(csv ? { row: 3, sourceFile: "doc.pdf" } : { outputPosition: 2, outputCount: 2, sourceFile: "B.pdf" }),
    });
    openClassDialog(csv ? "sku,$times\nA,1\nB,0\nC,1" : "", printDialogText.en, doc, csv);
    if (csv) {
      await tick();
      document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
      flushSync();
    }
    await finishPreview();
    flushSync();
    const error = () => document.querySelector(".dlg-body > .error")?.textContent;
    const step = async (dir: "first" | "last") => {
      document.querySelector<HTMLButtonElement>(".row-nav button:" + dir + "-child")!.click();
      flushSync();
      await tick();
    };
    const detail = csv ? /Row 3.*doc.pdf.*bitmap read failed/ : /position 2 of 2.*B.pdf.*bitmap read failed/;
    expect(error()).toMatch(detail);
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new Error("bitmap read failed"));
    await step("last");
    await tick();
    flushSync();
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".preview-error")?.textContent).toMatch(detail);
    expect(error()).toBeUndefined();
    await step("first");
    await finishPreview();
    flushSync();
    expect(error()).toMatch(detail);
    await step("last");
    await finishPreview();
    flushSync();
    expect(error()).toBeUndefined();
    expect(send().disabled).toBe(false);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it.each(["render", "offset"] as const)("follows the same unsent %s failure as earlier PDF pages leave and return", async kind => {
    const doc = (ids: string[]) => ({
      version: "7",
      objects: [...ids.map((id, index) => ({
        type: "Image", src: "data:image/png;base64,AAAA", width: 240, height: 96, left: 0, top: 0,
        labelDeskPdfPage: { ...pdfMeta(id, 1, index + 1), fileName: id + ".pdf", importId: id },
      })), sharedSequence],
    }) as unknown as FabricJson;
    const old: PrintFailure = {
      preflight: { entry: "dialog", scope: "pages", documentIdentity: 0, pdfPageId: "C" },
      reason: kind === "render"
        ? { code: "pdf-output", problem: { code: "render", page: 1, detail: "bitmap failed" } }
        : { code: "output-range", problem: "offset", row: 3, sourcePage: 1 },
      ...(kind === "offset" ? { sourcePage: 1 } : {}),
      outputPosition: 3, outputCount: 3, sourceFile: "C.pdf",
    } as const;
    printError.set("original rejected attempt");
    printFailure.set(old);
    const error = () => document.querySelector(".dlg-body > .error")?.textContent;
    const reopen = async (ids: string[]) => {
      classDialog!.$set({ open: false });
      flushSync();
      const canvas = doc(ids);
      classDialog!.$set({ getCanvasJson: () => canvas, open: true });
      flushSync();
      await finishPreview();
      flushSync();
    };
    const next = () => {
      document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
      flushSync();
    };
    openClassDialog("", printDialogText.en, doc(["A", "B", "C"]), false);
    await finishPreview();
    expect(error()).toMatch(/position 3 of 3.*C.pdf/i);
    await reopen(["A", "B"]);
    expect(error()).toBeUndefined();
    await reopen(["A", "C"]);
    expect(error()).toMatch(/position 2 of 2.*C.pdf/i);
    expect(error()).not.toMatch(/3 of 3|Row 3/);
    expect(error()?.match(/position 2 of 2/gi)).toHaveLength(1);
    expect(error()?.match(/C\.pdf/g)).toHaveLength(1);
    classDialog!.$set({ labels: printDialogText.zh_cn });
    flushSync();
    expect(error()).toMatch(/第 2 \/ 2 个输出位置.*C.pdf/);
    classDialog!.$set({ labels: printDialogText.en });
    flushSync();
    await reopen(["A", "B", "C", "D"]);
    expect(error()).toMatch(/position 3 of 4.*C.pdf/i);
    await reopen(["A", "C"]);
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(kind === "render"
      ? new Error("bitmap failed")
      : new AppPrintError("offset", { reason: { code: "output-range", problem: "offset", row: 2, sourcePage: 1 } }));
    next();
    await tick();
    await tick();
    expect(send().disabled).toBe(true);
    expect(document.querySelector(".preview-error")?.textContent).toMatch(/position 2 of 2.*C.pdf/i);
    expect(document.querySelectorAll(".dlg-body [role=alert]")).toHaveLength(1);
    await reopen(["A", "C"]);
    expect(error()).toMatch(/position 2 of 2.*C.pdf/i);
    next();
    expect(error()).toMatch(/position 2 of 2.*C.pdf/i);
    await finishPreview();
    flushSync();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({ sequenceIndex: 1 });
    expect(error()).toBeUndefined();
    await reopen(["A", "B", "C"]);
    expect(error()).toBeUndefined();
    expect(fromStore(printFailure).current).toEqual(old);
    expect(fromStore(printError).current).toBe("original rejected attempt");

    // A new rejection at the original position also needs a fresh review.
    printError.set("another attempt");
    printFailure.set(old);
    flushSync();
    expect(error()).toMatch(/position 3 of 3.*C.pdf/i);
    await reopen(["C"]);
    expect(rowNavText()).toMatch(/page 1 of 1/);
    expect(error()).toBeUndefined();
    await reopen(["A", "B", "C"]);
    expect(error()).toBeUndefined();

    // A real previous job is historical and never follows the new page order.
    printError.set("device failure");
    printFailure.set({ ...old, preflight: undefined, copies: { submitted: 2, pending: 1, total: 3 },
      recovery: "check-paper-reconnect" });
    await reopen(["A", "C"]);
    expect(error()).toMatch(/position 3 of 3.*Submitted 2 of 3.*reconnect/i);
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("does not acknowledge an unsent CSV error against another PDF background with the same name, page and row", async () => {
    const doc = pagedCanvas(undefined, undefined, sharedPlain);
    Object.assign(doc.objects[1], {
      labelDeskPdfPage: { ...pdfMeta("p2", 1, 2), importId: "import-2" },
    });
    openClassDialog("sku\nA\nB", printDialogText.en, doc, true);
    const choose = async () => {
      await tick();
      document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
      flushSync();
      await finishPreview();
      flushSync();
    };
    const switchPage = async (activePdfPageId: string) => {
      classDialog!.$set({ open: false });
      flushSync();
      classDialog!.$set({ activePdfPageId, open: true });
      flushSync();
      await choose();
    };
    const rowTwo = async () => {
      document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
      flushSync();
      await finishPreview();
      flushSync();
    };
    const error = () => document.querySelector(".dlg-body > .error")?.textContent;
    await choose();
    printError.set("bitmap read failed");
    printFailure.set({
      preflight: { entry: "dialog", scope: "pdf-csv", documentIdentity: 0, pdfPageId: "p1" },
      reason: { code: "pdf-output", problem: { code: "render", page: 1, detail: "bitmap read failed" } },
      sourceFile: "doc.pdf", row: 2,
    });
    flushSync();
    expect(error()).toMatch(/Row 2.*doc.pdf/);
    await switchPage("p2");
    expect(error()).toBeUndefined();
    await rowTwo();
    expect(error()).toBeUndefined();
    await switchPage("p1");
    expect(error()).toMatch(/Row 2.*doc.pdf/);
    await rowTwo();
    expect(error()).toBeUndefined();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("keeps PDF page context but hides discarded copy totals until corrected", async () => {
    const open = openDialog("", true, undefined, false, {}, pagedCanvas());
    editCopies("5");
    await finishPreview();
    const original = summaryText();
    expect(original).toContain("10 labels");
    for (const value of ["1", "10", "100"]) editCopies(value, false);
    await finishPreview();
    expect(summaryText()).toContain(printDialogText.en.checkCopies);
    expect(summaryText()).not.toContain("labels");
    expect(send().disabled).toBe(true);
    expect(printBatch).not.toHaveBeenCalled();
    await reopen(open);
    expect(summaryText()).toBe(original);
    expect(copiesInput().value).toBe("5");
  });

  it("previews each page background separately and submits 1,1,2,2 with sequence 01,01,03,03", async () => {
    openDialog("", true, undefined, false, {}, pagedCanvas(), false);
    await finishPreview();
    await tick();
    copyStep("increaseCopies").click();
    flushSync();
    await finishPreview();
    await tick();

    const firstCall = vi.mocked(renderPrintCanvas).mock.lastCall!;
    const firstObjects = (firstCall[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
    expect(firstObjects.filter(node => node.labelDeskPdfPage).map(node =>
      (node.labelDeskPdfPage as { pageId: string }).pageId)).toEqual(["p1"]);
    expect(firstObjects.some(node => node.type === "Textbox")).toBe(true);
    expect(firstCall[2]).toMatchObject({ sequenceIndex: 0, sourcePage: 1 });
    expect(rowNavText()).toContain("PDF page 1 (page 1 of 2)");
    expect(document.querySelector(".pdf-sequence-position")?.textContent).toContain("Number 1 / 2");
    expect(summaryText()).toContain("PDF pages set the label count: 2 pages, 2 copies each, 4 labels");
    expect(summaryText()).toContain("Source PDF page 1");
    expect(send().textContent.trim()).toBe("Print 4 labels");

    document.querySelectorAll<HTMLButtonElement>(".row-nav button")[1].click();
    flushSync();
    await finishPreview();
    await tick();
    const secondCall = vi.mocked(renderPrintCanvas).mock.lastCall!;
    const secondObjects = (secondCall[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
    expect(secondObjects.filter(node => node.labelDeskPdfPage).map(node =>
      (node.labelDeskPdfPage as { pageId: string }).pageId)).toEqual(["p2"]);
    expect(secondObjects.some(node => node.type === "Textbox")).toBe(true);
    expect(secondCall[2]).toMatchObject({ sequenceIndex: 1, sourcePage: 2 });
    expect(rowNavText()).toContain("PDF page 2 (page 2 of 2)");
    expect(document.querySelector(".pdf-sequence-position")?.textContent).toContain("Number 2 / 2");

    send().click();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).toHaveBeenCalledTimes(1);
    const [submittedCanvas, , rows] = vi.mocked(printBatch).mock.calls[0];
    expect((submittedCanvas as unknown as { objects: Array<Record<string, unknown>> }).objects
      .filter(node => node.labelDeskPdfPage)).toHaveLength(2);
    expect(rows.map(row => ({
      sourceRow: row.sourceRow,
      pdfSourcePage: row.pdfSourcePage,
      pdfPageId: row.pdfPageId,
      sequenceIndex: row.sequenceIndex,
      quantity: row.quantity,
      mode: row.pdfPageMode,
    }))).toEqual([
      { sourceRow: 1, pdfSourcePage: 1, pdfPageId: "p1", sequenceIndex: 0, quantity: 2, mode: "pages" },
      { sourceRow: 2, pdfSourcePage: 2, pdfPageId: "p2", sequenceIndex: 1, quantity: 2, mode: "pages" },
    ]);
  });

  it("previews and prints the remaining page when the selected editor page is temporarily off-paper", async () => {
    // Raw canvas from the editor: page 1 was moved completely outside the
    // paper and is still selected, page 2 remains inside. The dialog applies
    // the paper scope before inspecting pages, so the temporary page neither
    // blocks the preview nor joins the print plan.
    const rawWithTemp = {
      version: "7",
      objects: [
        {
          type: "Image", src: "data:image/png;base64,AAAA", width: 240, height: 96,
          left: 0, top: 300, originX: "left", originY: "top",
          labelDeskPdfPage: pdfMeta("temporary-page", 1, 1),
        },
        {
          type: "Image", src: "data:image/png;base64,BBBB", width: 240, height: 96,
          left: 0, top: 0, originX: "left", originY: "top",
          labelDeskPdfPage: pdfMeta("only-p2", 2, 2),
        },
        sharedPlain,
      ],
    } as unknown as FabricJson;
    openDialog("", true, undefined, false, {}, rawWithTemp, false, "temporary-page");
    await finishPreview();
    await tick();
    expect(document.querySelector(".dialog")!.getAttribute("data-preview-stale")).toBe("false");
    const call = vi.mocked(renderPrintCanvas).mock.lastCall!;
    const objects = (call[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
    expect(objects.filter(node => node.labelDeskPdfPage).map(node =>
      (node.labelDeskPdfPage as { pageId: string; sourcePage: number }).pageId)).toEqual(["only-p2"]);
    expect(objects.some(node => node.type === "Textbox")).toBe(true);
    expect(JSON.stringify(call[0])).not.toContain("data:image/png;base64,AAAA");
    expect(call[2]).toMatchObject({ sourcePage: 2 });
    expect(rowNavText()).toContain("PDF page 2 (page 1 of 1)");
    expect(document.querySelector("[data-pdf-output-invalid]")).toBeNull();
    expect(summaryText()).toContain("Source PDF page 2");
    send().click();
    await tick();
    expect(printBatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(printBatch).mock.calls[0][2].map(row => ({
      sourceRow: row.sourceRow,
      pdfSourcePage: row.pdfSourcePage,
      pdfPageId: row.pdfPageId,
      quantity: row.quantity,
    }))).toEqual([{ sourceRow: 1, pdfSourcePage: 2, pdfPageId: "only-p2", quantity: 1 }]);
  });

  it("keeps source page 2 and restarts numbering at 01 when only the second page is selected", async () => {
    openDialog("", true, undefined, false, {}, onlySecondPage(), false);
    await finishPreview();
    await tick();
    const call = vi.mocked(renderPrintCanvas).mock.lastCall!;
    const objects = (call[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
    expect(objects.filter(node => node.labelDeskPdfPage).map(node =>
      (node.labelDeskPdfPage as { sourcePage: number }).sourcePage)).toEqual([2]);
    expect(call[2]).toMatchObject({ sequenceIndex: 0, sourcePage: 2 });
    expect(rowNavText()).toContain("PDF page 2 (page 1 of 1)");
    expect(document.querySelector(".pdf-sequence-position")?.textContent).toContain("Number 1 / 1");
    expect(summaryText()).toContain("2 copies each".replace("2 copies", "1 copy"));
    expect(summaryText()).toContain("Source PDF page 2");
    send().click();
    await tick();
    expect(printBatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(printBatch).mock.calls[0][2].map(row => ({
      sourceRow: row.sourceRow,
      sequenceIndex: row.sequenceIndex,
      pdfSourcePage: row.pdfSourcePage,
      quantity: row.quantity,
    }))).toEqual([{ sourceRow: 1, sequenceIndex: 0, pdfSourcePage: 2, quantity: 1 }]);
  });

  it("prints multiple pages without any serial number", async () => {
    openDialog("", true, undefined, false, {}, pagedCanvas(undefined, undefined, sharedPlain), false);
    await finishPreview();
    await tick();
    expect(rowNavText()).toContain("PDF page 1 (page 1 of 2)");
    expect(summaryText()).toContain("2 pages, 1 copy each, 2 labels");
    send().click();
    await tick();
    expect(printBatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(printBatch).mock.calls[0][2].map(row => ({
      sourceRow: row.sourceRow,
      sequenceIndex: row.sequenceIndex,
      pdfSourcePage: row.pdfSourcePage,
      quantity: row.quantity,
    }))).toEqual([
      { sourceRow: 1, sequenceIndex: undefined, pdfSourcePage: 1, quantity: 1 },
      { sourceRow: 2, sequenceIndex: undefined, pdfSourcePage: 2, quantity: 1 },
    ]);
  });

  it("requires an explicit choice when CSV data and PDF pages are both present", async () => {
    openDialog(positiveCsv, true, undefined, true, {}, pagedCanvas(undefined, undefined, sharedPlain), false);
    await tick();
    expect(document.querySelector("[data-pdf-csv-conflict]")).toBeTruthy();
    expect(document.querySelector("[data-pdf-output-summary]")).toBeNull();
    expect(send().disabled).toBe(true);
    expect(renderPrintCanvas).not.toHaveBeenCalled();

    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="pages"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    expect(rowNavText()).toContain("PDF page 1 (page 1 of 2)");
    expect(summaryText()).toContain("PDF pages set the label count: 2 pages, 1 copy each, 2 labels");
    expect(send().textContent.trim()).toBe("Print 2 labels");
    send().click();
    await tick();
    expect(vi.mocked(printBatch).mock.calls[0][2]).toEqual([
      expect.objectContaining({ sourceRow: 1, pdfSourcePage: 1, quantity: 1, pdfPageMode: "pages" }),
      expect.objectContaining({ sourceRow: 2, pdfSourcePage: 2, quantity: 1, pdfPageMode: "pages" }),
    ]);
  });

  it("uses CSV rows only with the selected PDF page instead of multiplying rows by pages", async () => {
    openDialog(positiveCsv, true, undefined, true, {}, pagedCanvas(undefined, undefined, sharedPlain), false);
    await tick();
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    expect(summaryText()).toContain("CSV rows set the label count: 2 logical rows, 2 labels");
    expect(summaryText()).toContain("PDF page 1");
    expect(send().textContent.trim()).toBe("Print 2 labels");
    send().click();
    await tick();
    expect(vi.mocked(printBatch).mock.calls[0][2].map(row => ({
      sourceRow: row.sourceRow,
      values: row.values.sku,
      pdfPageMode: row.pdfPageMode,
      pdfSourcePage: row.pdfSourcePage,
      quantity: row.quantity,
    }))).toEqual([
      { sourceRow: 1, values: "A", pdfPageMode: "csv", pdfSourcePage: 1, quantity: 1 },
      { sourceRow: 2, values: "B", pdfPageMode: "csv", pdfSourcePage: 1, quantity: 1 },
    ]);
  });

  it("invalidates an old preview when the same source page is swapped for a new raster", async () => {
    openClassDialog("", printDialogText.en, pagedCanvas(), false);
    await finishPreview();
    await tick();
    document.querySelectorAll<HTMLButtonElement>(".row-nav button")[1].click();
    flushSync();
    await finishPreview();
    await tick();
    const oldButton = send();
    expect(oldButton.disabled).toBe(false);
    const replaced = pagedCanvas(undefined, "data:image/png;base64,CCCC");
    classDialog!.$set({ canvasRevision: 1, getCanvasJson: () => replaced });
    oldButton.click();
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    expect(send().disabled).toBe(true);
    await finishPreview();
    await tick();
    const renderedCall = vi.mocked(renderPrintCanvas).mock.lastCall!;
    const renderedObjects = (renderedCall[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
    expect(renderedObjects.find(node => node.labelDeskPdfPage)?.src).toBe("data:image/png;base64,CCCC");
    expect(send().disabled).toBe(false);
    send().click();
    await tick();
    expect(printBatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(printBatch).mock.calls[0][0]).toEqual(replaced);
  });

  it("rejects an old single-label click when paged pages arrive late", async () => {
    openClassDialog("", printDialogText.en, { version: "7", objects: [] }, false);
    await finishPreview();
    await tick();
    const oldButton = send();
    expect(oldButton.disabled).toBe(false);
    const latePaged = pagedCanvas();
    classDialog!.$set({ canvasRevision: 1, getCanvasJson: () => latePaged });
    oldButton.click();
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).not.toHaveBeenCalled();
    flushSync();
    await finishPreview();
    await tick();
    expect(rowNavText()).toContain("PDF page 1 (page 1 of 2)");
    send().click();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(printBatch).mock.calls[0][2]).toHaveLength(2);
  });

  it("does not arm advanced auto print for paged output", async () => {
    openDialog("", true, undefined, false, {}, pagedCanvas(), true);
    await finishPreview();
    await tick();
    expect(printLabel).not.toHaveBeenCalled();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("shows a recoverable invalid-state message for corrupt page metadata", async () => {
    const broken = {
      version: "7",
      objects: [{ type: "Image", src: "data:image/png;base64,AAAA", labelDeskPdfPage: { version: 1, sourcePage: 2 } }],
    } as unknown as FabricJson;
    openDialog("", true, undefined, false, {}, broken, false);
    await tick();
    expect(document.querySelector("[data-pdf-output-invalid]")?.textContent).toContain("PDF page 2");
    await tick();
    expect(send().disabled).toBe(true);
    expect(renderPrintCanvas).not.toHaveBeenCalled();
  });

  it("lets PDF pages-only ignore a broken CSV without showing CSV row errors", async () => {
    openDialog('sku,$times\n"A,1', true, undefined, true, {}, pagedCanvas(undefined, undefined, sharedPlain), false);
    await tick();
    expect(document.querySelector("[data-pdf-csv-conflict]")).toBeTruthy();
    expect(document.querySelector(".batch-summary")).toBeNull();
    expect(document.querySelector(".validation")?.textContent).not.toContain("Row");
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="pages"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    expect(rowNavText()).toContain("PDF page 1 (page 1 of 2)");
    expect(summaryText()).toContain("PDF pages set the label count");
    expect(send().disabled).toBe(false);
    expect(send().textContent.trim()).toBe("Print 2 labels");
    send().click();
    await tick();
    expect(vi.mocked(printBatch).mock.calls[0][2]).toHaveLength(2);
  });

  it("keeps the CSV choice necessary when shared objects need CSV values", async () => {
    openDialog(positiveCsv, true, undefined, true, { requiresCsv: true }, pagedCanvas(undefined, undefined, sharedPlain), false);
    await tick();
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="pages"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    expect(document.querySelector(".dlg-body")?.textContent).toContain(printDialogText.en.setupCsvText);
    expect(send().disabled).toBe(true);
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    expect(document.querySelector(".dlg-body")?.textContent).not.toContain(printDialogText.en.setupCsvText);
    expect(send().disabled).toBe(false);
    send().click();
    await tick();
    expect(vi.mocked(printBatch).mock.calls[0][2].map(row => row.pdfPageMode)).toEqual(["csv", "csv"]);
  });

  it("previews only the current PDF page when CSV rows cannot produce a plan", async () => {
    openDialog("sku,$times", true, undefined, true, {}, pagedCanvas(undefined, undefined, sharedPlain), false);
    await tick();
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    const call = vi.mocked(renderPrintCanvas).mock.lastCall!;
    const objects = (call[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
    expect(objects.filter(node => node.labelDeskPdfPage).map(node =>
      (node.labelDeskPdfPage as { pageId: string }).pageId)).toEqual(["p1"]);
    expect(call[2]).toMatchObject({ sourcePage: 1 });
    expect(send().disabled).toBe(true);
  });

  it("keeps the PDF page in a barcode failure re-rendered from the current plan", async () => {
    const brokenBarcode = {
      type: "Barcode", text: "123", encoding: "EAN13",
    };
    openDialog("", true, printDialogText.en, false, {}, pagedCanvas(undefined, undefined, brokenBarcode as unknown as Record<string, unknown>), false);
    await finishPreview();
    await tick();
    printFailure.set({ reason: { code: "barcode", row: 2, sourcePage: 2, format: "EAN13", issue: "eanDigits" } });
    flushSync();
    expect(document.querySelector(".dlg-body .error")?.textContent).toContain("PDF page 2");
  });

  it("passes the unique output position and source file to preview and localizes a late page failure", async () => {
    const sameSource = {
      version: "7",
      objects: [
        {
          type: "Image", src: "data:image/png;base64,AAAA", width: 240, height: 96, left: 0, top: 0,
          labelDeskPdfPage: {
            version: 1, pageId: "a1", sourcePage: 1, sourcePageCount: 1, order: 1,
            fileName: "warehouse-A.pdf", importId: "import-a",
          },
        },
        {
          type: "Image", src: "data:image/png;base64,BBBB", width: 240, height: 96, left: 0, top: 0,
          labelDeskPdfPage: {
            version: 1, pageId: "b1", sourcePage: 1, sourcePageCount: 1, order: 2,
            fileName: "warehouse-B.pdf", importId: "import-b",
          },
        },
      ],
    } as unknown as FabricJson;
    openClassDialog("", printDialogText.en, sameSource, false);
    await finishPreview();
    await tick();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
      sourcePage: 1,
      pdfLocation: {
        sourcePage: 1,
        outputPosition: 1,
        outputCount: 2,
        sourceFile: "warehouse-A.pdf",
      },
    });

    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new AppPrintError("raw render failure", {
      reason: {
        code: "pdf-output",
        problem: { code: "render", page: 1, detail: "damaged page one of B" },
      },
    }));
    document.querySelectorAll<HTMLButtonElement>(".row-nav button")[1].click();
    flushSync();
    await vi.waitFor(() => expect(document.querySelector(".dlg-body .hint.warn")?.textContent)
      .toContain("warehouse-B.pdf"));
    expect(document.querySelector(".dlg-body .hint.warn")?.textContent)
      .toContain("PDF page 1 (Output position 2 of 2, warehouse-B.pdf)");
    expect(document.querySelector(".dlg-body .hint.warn")?.textContent)
      .toContain("damaged page one of B");
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
      sourcePage: 1,
      pdfLocation: {
        sourcePage: 1,
        outputPosition: 2,
        outputCount: 2,
        sourceFile: "warehouse-B.pdf",
      },
    });

    classDialog!.$set({ labels: printDialogText.zh_cn });
    flushSync();
    await tick();
    const zh = document.querySelector(".dlg-body .hint.warn")?.textContent ?? "";
    expect(zh).toContain("PDF 第 1 页（第 2 / 2 个输出位置，warehouse-B.pdf）");
    expect(zh).toContain("damaged page one of B");
  });

  it("shows the current source PDF page in the busy footer in both languages", async () => {
    openClassDialog("", printDialogText.en, pagedCanvas(), false);
    await finishPreview();
    await tick();
    const footerText = () => document.querySelector(".dlg-foot .eta")?.textContent?.trim();
    printCurrentRow.set(1);
    printCurrentSourcePage.set(2);
    printProgress.set(40);
    printState.set("printing");
    flushSync();
    expect(footerText()).toBe("row 1 (PDF page 2) - 40%");

    classDialog!.$set({ labels: printDialogText.zh_cn });
    flushSync();
    expect(footerText()).toBe("第 1 行（PDF 第 2 页） - 40%");
  });

  it("keeps the CSV source row in preview locations and localizes shared-page render failures", async () => {
    const csv = "sku,$times\nA,2\nB,0\nC,3";
    openClassDialog(csv, printDialogText.zh_cn, onlySecondPage(sharedPlain), true);
    await tick();
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    const firstCall = vi.mocked(renderPrintCanvas).mock.lastCall!;
    expect(firstCall[2]).toMatchObject({
      sourcePage: 2,
      pdfLocation: { sourcePage: 2, row: 1, sourceFile: "doc.pdf" },
    });
    expect(firstCall[2]?.pdfLocation).not.toHaveProperty("outputPosition");

    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new AppPrintError("raw render failure", {
      reason: {
        code: "pdf-output",
        problem: { code: "render", page: 2, detail: "damaged page two" },
      },
    }));
    document.querySelectorAll<HTMLButtonElement>(".row-nav button")[1].click();
    flushSync();
    await vi.waitFor(() => expect(document.querySelector(".dlg-body .hint.warn")?.textContent)
      .toContain("第 3 行"));
    const zh = document.querySelector(".dlg-body .hint.warn")!.textContent!;
    expect(zh).toBe("第 3 行（PDF 第 2 页，doc.pdf）无法生成印前画面：damaged page two");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]).toMatchObject({
      sourcePage: 2,
      pdfLocation: { sourcePage: 2, row: 3, sourceFile: "doc.pdf" },
    });
    expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.pdfLocation)
      .not.toHaveProperty("outputPosition");

    classDialog!.$set({ labels: printDialogText.en });
    flushSync();
    await tick();
    const en = document.querySelector(".dlg-body .hint.warn")!.textContent!;
    expect(en).toBe("Row 3 (PDF page 2, doc.pdf) could not be prepared for printing: damaged page two");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
  });

  it("localizes a plain preview error with the CSV source row over the shared PDF page", async () => {
    openClassDialog("sku,$times\nA,2\nB,0\nC,3", printDialogText.zh_cn, onlySecondPage(sharedPlain), true);
    await tick();
    document.querySelector<HTMLButtonElement>('[data-pdf-csv-mode="csv"]')!.click();
    flushSync();
    await finishPreview();
    await tick();
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new Error("damaged page two"));
    document.querySelectorAll<HTMLButtonElement>(".row-nav button")[1].click();
    flushSync();
    await vi.waitFor(() => expect(document.querySelector(".dlg-body .hint.warn")?.textContent)
      .toContain("第 3 行"));
    const zh = document.querySelector(".dlg-body .hint.warn")!.textContent!;
    expect(zh).toBe("第 3 行（PDF 第 2 页，doc.pdf）无法生成印前画面：damaged page two");
    expect(zh.match(/第 3 行/g)).toHaveLength(1);
    expect(zh.match(/PDF 第 2 页/g)).toHaveLength(1);
    classDialog!.$set({ labels: printDialogText.en });
    flushSync();
    await tick();
    const en = document.querySelector(".dlg-body .hint.warn")!.textContent!;
    expect(en).toBe("Row 3 (PDF page 2, doc.pdf) could not be prepared for printing: damaged page two");
    expect(en.match(/Row 3/g)).toHaveLength(1);
    expect(en.match(/PDF page 2/g)).toHaveLength(1);
  });

  it("keeps both navigation buttons and the full PDF page and sequence text", async () => {
    openDialog("", true, printDialogText.en, false, {}, pagedCanvas(), false);
    await finishPreview();
    await tick();
    const nav = document.querySelector(".row-nav")!;
    const buttons = Array.from(nav.querySelectorAll<HTMLButtonElement>("button"));
    const spans = Array.from(nav.querySelectorAll("span"));
    expect(buttons.map(button => button.getAttribute("aria-label")))
      .toEqual(["Previous serial number", "Next serial number"]);
    expect(spans.map(span => span.textContent?.replace(/\s+/g, " ").trim()))
      .toEqual(["PDF page 1 (page 1 of 2)", "Number 1 / 2"]);
    buttons[1].focus();
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons[0].disabled).toBe(true);
    expect(buttons[1].disabled).toBe(false);
  });

  it("keeps the normal row navigation layout and lets narrow screens wrap without overflow", () => {
    const source = readFileSync("src/components/PrintDialog.svelte", "utf8");
    const start = source.indexOf("  .row-nav {");
    const rowNav = source.slice(start, source.indexOf("  .opts {", start));
    expect(rowNav).toContain("min-width: 110px;");
    expect(rowNav).toContain("flex: none;");
    expect(rowNav).toMatch(/@media \(max-width: 420px\) \{[\s\S]*\.row-nav span \{[\s\S]*flex: 1 1 0;[\s\S]*min-width: 0;[\s\S]*overflow-wrap: anywhere;/);
  });
});

it("keeps employee guidance separate from head diagnostics, including refresh and language changes", async () => {
  const source = taskModel("M2_H");
  const read = (width?: number) => readOutputDevice(true, false, 1,
    { modelId: 4608, printheadWidth: width } as NonNullable<Parameters<typeof readOutputDevice>[3]>, source);
  mockDevice.set(read(576));
  openClassDialog("", printDialogText.en, undefined, false);
  await finishPreview();
  const hint = () => document.querySelector(".head-notice .hint")?.textContent;
  expect(hint()).toBeUndefined();
  mockDevice.set(read(560));
  await finishPreview();
  expect(hint()).toContain("Check the label edges");
  expect(hint()).not.toContain("560");
  const details = document.querySelector<HTMLDetailsElement>(".head-notice details")!;
  expect(details.open).toBe(false);
  details.querySelector("summary")!.click();
  expect(details.textContent).toMatch(/560 px.*576 px.*560 px/);
  classDialog!.$set({ interfaceLocale: "zh_cn", labels: printDialogText.zh_cn });
  flushSync();
  expect(hint()).toContain("边缘内容");
  expect(details.textContent).toContain("本地型号资料");
  mockDevice.set(read());
  await finishPreview();
  expect(hint()).toContain("未读到");
  mockDevice.set(read(576));
  await finishPreview();
  expect(hint()).toBeUndefined();
  expect(printLabel).not.toHaveBeenCalled();
});

it("centers the head after a DPI override and rechecks a new session without asking for margins", async () => {
  const model = { dpi: 300, model: "A8" } as import("@mmote/niimbluelib").PrinterModelMeta;
  mockDevice.set(readOutputDevice(true, false, 5, undefined, model));
  openClassDialog("", printDialogText.en, undefined, false);
  const original = { size: { width: 400, height: 240 }, dpmm: 8, printDpmm: 8, printDirection: "top" };
  classDialog!.$set({ labelProps: original });
  flushSync();
  await finishPreview();
  expect(send().disabled).toBe(true);
  nextRenderSize = { width: 576, height: 354 };
  button("Use printer resolution (recommended)").click();
  flushSync();
  await finishPreview();
  expect(document.querySelector(".coverage input")).toBeNull();
  expect(document.body.textContent).toContain("printable area is centered");
  const preview = document.querySelector<HTMLCanvasElement>("canvas.label-prev")!;
  expect([preview.width, preview.height]).toEqual([591, 354]);
  const ctx = preview.getContext("2d")!;
  expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 7, 0);
  expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 7, 354);
  expect(ctx.fillRect).toHaveBeenCalledWith(583, 0, 8, 354);
  expect(send().disabled).toBe(false);
  mockDevice.set(readOutputDevice(true, false, 6, undefined, model));
  flushSync();
  await finishPreview();
  expect(send().disabled).toBe(true);
  button("Use printer resolution (recommended)").click();
  flushSync();
  await finishPreview();
  expect(send().disabled).toBe(false);
  send().click();
  expect(vi.mocked(printLabel).mock.lastCall?.[1]).toMatchObject(original);
  expect(vi.mocked(printLabel).mock.lastCall?.[2]?.output).toMatchObject({ dpmm: 11.81, window: { x: 7, width: 576 }, head: 576 });
});

it("disarms automatic printing when resolution is unknown", async () => {
  mockDevice.set(readOutputDevice(true, false, 12));
  openDialog("", true, printDialogText.en, false, {}, undefined, true);
  await finishPreview();
  expect(send().disabled).toBe(true);
  mockDevice.set(readOutputDevice(true, false, 13, undefined, taskModel("B1")));
  flushSync();
  await finishPreview();
  expect(send().disabled).toBe(false);
  expect(printLabel).not.toHaveBeenCalled();
});

it("an ordinary CSV preview relocalizes the range error with its row number", async () => {
  vi.mocked(renderPrintCanvas).mockImplementation(async (_doc, _paper, _options, row) => {
    throw new AppPrintError("raw", { reason: { code: "output-range", problem: "range", row } });
  });
  openClassDialog("sku,$times\nskip,0\nB,2", printDialogText.zh_cn);
  await tick();
  await tick();
  expect(document.querySelector(".row-nav span")?.textContent).toMatch(/2/);
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[2]?.variables?.sku).toBe("B");
  expect(vi.mocked(renderPrintCanvas).mock.lastCall?.[3]).toBe(2);
  const error = () => document.querySelector(".preview-pane > .preview-error[role=alert]")?.textContent;
  expect(error()).toBe("第 2 行：部分内容超出当前打印机的可打印范围，请调整后打印。");
  const renderCount = vi.mocked(renderPrintCanvas).mock.calls.length;
  classDialog!.$set({ labels: printDialogText.en });
  flushSync();
  expect(error()).toBe("Row 2: Content exceeds the printable area. Adjust the label before printing.");
  expect(renderPrintCanvas).toHaveBeenCalledTimes(renderCount);
  expect(send().disabled).toBe(true);
});

it("keeps the rejected paper and shaded margins visible without publishing a printable page", async () => {
  const model = { dpi: 300, model: "A8" } as import("@mmote/niimbluelib").PrinterModelMeta;
  mockDevice.set(readOutputDevice(true, false, 5, undefined, model));
  const paper = { width: 591, height: 354, data: new Uint8ClampedArray(591 * 354 * 4).fill(255) } as ImageData;
  paper.data.fill(0, 6 * 4, 6 * 4 + 3);
  vi.mocked(renderPrintCanvas).mockImplementation(async (_doc, _paper, options, _row, onOverflow) => {
    if (options?.output?.window?.excess) {
      onOverflow?.(paper);
      throw new AppPrintError("x=6", { reason: { code: "output-range", problem: "range" } });
    }
    return document.createElement("canvas");
  });
  openClassDialog("", printDialogText.en, undefined, false);
  classDialog!.$set({ labelProps: { size: { width: 400, height: 240 }, dpmm: 8, printDirection: "top" } });
  flushSync();
  await tick();
  await tick();
  const preview = document.querySelector<HTMLCanvasElement>("canvas.label-prev")!;
  const ctx = preview.getContext("2d")!;
  expect([preview.width, preview.height]).toEqual([591, 354]);
  expect(ctx.putImageData).toHaveBeenCalledWith(paper, 0, 0);
  expect(ctx.fillStyle).toBe("rgba(220, 70, 50, 0.35)");
  expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 7, 354);
  expect(ctx.fillRect).toHaveBeenCalledWith(583, 0, 8, 354);
  expect(document.querySelector(".preview-pane > .preview-error[role=alert]")?.textContent)
    .toBe("Content exceeds the printable area. Adjust the label before printing.");
  expect(send().disabled).toBe(true);
  expect(send().textContent).toContain("Cannot print");
  classDialog!.$set({ labels: printDialogText.zh_cn, interfaceLocale: "zh_cn" });
  flushSync();
  expect(send().textContent).toContain("无法打印");
  expect(send().disabled).toBe(true);
  expect(printLabel).not.toHaveBeenCalled();
  expect(printBatch).not.toHaveBeenCalled();

  const fitting = document.createElement("canvas");
  fitting.width = 576;
  fitting.height = 354;
  vi.mocked(renderPrintCanvas).mockResolvedValue(fitting);
  classDialog!.$set({ canvasRevision: 1 });
  flushSync();
  await tick();
  await tick();
  expect(ctx.drawImage).toHaveBeenLastCalledWith(fitting, 7, 0);
  expect(send().disabled).toBe(false);
  expect(printLabel).not.toHaveBeenCalled();
});

it("selects all on primary double-click in the copies field while density stays a read-only readout", async () => {
  openDialog("", true, undefined, false);
  await finishPreview();
  const input = document.querySelector<HTMLInputElement>("#pd-copies")!;
  const value = input.value;
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const edited = vi.fn();
  input.addEventListener("input", edited);
  input.addEventListener("change", edited);

  const event = new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 });
  input.dispatchEvent(event);
  expect(select).toHaveBeenCalledTimes(1);
  expect(event.defaultPrevented).toBe(true);
  expect(input.value).toBe(value);
  expect(edited).not.toHaveBeenCalled();

  const readout = densityInput();
  expect(readout.tagName).toBe("OUTPUT");
  const before = readout.textContent;
  const readoutEvent = new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 });
  readout.dispatchEvent(readoutEvent);
  expect(readout.textContent).toBe(before);
  expect(printLabel).not.toHaveBeenCalled();
});

it.each([false, true])("keeps the preview available but consumes automatic send during refresh (batch %s)", async batch => {
  printerMeta.set(taskModel("B1"));
  printRefreshPending.set(true);
  openOffsetDialog({ autoPrint: !batch, batchEnabled: batch, csvText: batch ? positiveCsv : "" });
  await finishPreview();
  expect(send().disabled).toBe(true);
  expect(document.querySelector(".resolution-panel")?.textContent).toContain("Refreshing printer information. Please wait.");
  printRefreshPending.set(false);
  await tick();
  expect(send().disabled).toBe(false);
  expect(printLabel).not.toHaveBeenCalled();
  expect(printBatch).not.toHaveBeenCalled();
  send().click();
  await tick();
  expect(batch ? printBatch : printLabel).toHaveBeenCalledTimes(1);
});

describe("print time review", () => {
  const at = (hour: number, minute: number, date = 1) => new Date(2027, 0, date, hour, minute, 0).getTime();
  const doc = (...objects: object[]) => ({ version: "7", objects } as unknown as FabricJson);
  const field = (id: string, mode = "current", baseId = "", offset = "0", unit = "day", format = "YYYYMMDD") => ({
    id, mode, baseId, offset, unit, format, prefix: "", date: "2026-06-05", time: "03:02:01",
  });
  const dateObject = (config = field("base"), extras = {}) => ({
    type: "Textbox", left: 40, top: 40, width: 50, height: 24, text: "{date:1}", labelDeskCsvBindings: "D{date:1}",
    labelDeskDates: { "{date:1}": config }, ...extras,
  });
  const details = () => document.querySelector<HTMLDetailsElement>(".print-time");
  const heading = () => details()?.querySelector("summary")?.textContent?.trim();
  const values = async () => {
    const el = details()!;
    if (!el.open) el.querySelector("summary")!.click();
    await tick();
    return [...el.querySelectorAll("li")].map(row => row.textContent?.trim());
  };

  it("publishes only the ready clock and resolves two generations from a hidden automatic base, even after midnight", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(at(17, 42));
    const json = doc(
      dateObject(field("base"), { visible: false }),
      dateObject(field("a", "linked", "base", "1", "year"), { type: "QRCode", name: "Lot" }),
      dateObject(field("b", "linked", "a", "7", "hour", "YYYYMMDDHHmmss"), { type: "Barcode" }),
      dateObject(field("fixed", "fixed")),
    );
    const opening = openDialog(positiveCsv, true, undefined, false, {}, json);
    expect(details()).toBeNull();
    const formatDate = vi.mocked(renderPrintCanvas).mock.lastCall![2]!.formatDate;
    clock.mockReturnValue(at(17, 45));
    await finishPreview();
    expect(heading()).toContain("2027-01-01 17:42:00");
    expect(details()?.open).toBe(false);
    const fields = await values();
    expect(fields).toHaveLength(2);
    expect(fields[0]).toContain("QR code");
    expect(fields[0]).toContain("Lot");
    expect(fields[0]).toContain("+1 year");
    expect(fields[0]).toContain("20280101");
    expect(fields[1]).toContain("Barcode");
    expect(fields[1]).toContain("+7 hours");
    expect(fields[1]).toContain("20280102004200");
    expect(renderPrintCanvas).toHaveBeenCalledTimes(1);
    send().click();
    await tick();
    expect(printLabel).toHaveBeenCalledOnce();
    expect(vi.mocked(printLabel).mock.lastCall?.[2]?.formatDate).toBe(formatDate);
    expect(opening.current).toBe(false);
    await vi.waitFor(() => expect(document.querySelector("[data-i7-dialog=print]")).toBeNull());
    clock.mockReturnValue(at(0, 1, 2));
    opening.current = true;
    flushSync();
    expect(details()).toBeNull();
    await finishPreview();
    expect(vi.mocked(renderPrintCanvas).mock.lastCall![2]!.formatDate).not.toBe(formatDate);
    expect(heading()).toContain("2027-01-02 00:01:00");
    expect(details()?.open).toBe(false);
  });

  it.each([
    ["ordinary", doc({ type: "Textbox", text: "lot 101" })],
    ["fixed chain", doc(dateObject(field("1", "fixed")), dateObject(field("2", "linked", "1")))],
    ["outside", doc(dateObject(field("a"), { top: 500 }), { type: "Rect", width: 6, height: 6, left: 16, top: 16 })],
    ["invisible", doc(dateObject(field("a"), { opacity: 0 }), { type: "Group", visible: false, objects: [dateObject()] })],
    ["literal", doc({ type: "Textbox", text: "{dt|HHmmss}{date:1}", labelDeskCsvBindings: "!{dt|HHmmss}!{date:1}" })],
  ] as const)("shows no clock for %s output", async (_, json) => {
    openDialog(positiveCsv, true, undefined, false, {}, json);
    await finishPreview();
    expect(details()).toBeNull();
  });

  it("reviews automatic expressions in the actual batch, excluding zero-copy and unpicked rows", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(at(17, 42));
    const json = doc({ type: "Textbox", text: "{cell}", labelDeskCsvBindings: ">{cell}" });
    openDialog("cell,$times\nregular,1\n{dt|YYYYMMDD},0\n{dt+2h|HHmmss},2", true, undefined, true, {}, json);
    await finishPreview();
    expect(heading()).toContain("17:42:00");
    expect((await values()).join(" ")).toContain("194200");
    expect(details()?.textContent).not.toContain("20270101");
    clock.mockReturnValue(at(18, 0));
    button("Pick rows").click();
    flushSync();
    expect(details()).toBeNull();
    const choose = async (row: number) => {
      document.querySelector<HTMLInputElement>('.picker input[value="' + row + '"]')!.click();
      flushSync();
      expect(details()).toBeNull();
      await finishPreview();
    };
    await choose(2);
    expect(send().disabled).toBe(true);
    expect(details()).toBeNull();
    await choose(1);
    expect(details()).toBeNull();
    await choose(3);
    expect(heading()).toContain("17:42:00");
    document.querySelector<HTMLButtonElement>(".row-nav button:last-child")!.click();
    flushSync();
    expect(details()).toBeNull();
    await finishPreview();
    copyStep("increaseCopies").click();
    flushSync();
    await finishPreview();
    expect(heading()).toContain("17:42:00");
    send().click();
    await tick();
    expect(printBatch).toHaveBeenCalledOnce();
    expect(vi.mocked(printBatch).mock.lastCall![2].map(row => [row.sourceRow, row.quantity])).toEqual([[1, 2], [3, 4]]);
    expect(vi.mocked(printBatch).mock.lastCall![3]?.formatDate?.("HHmmss")).toBe("174200");
  });

  it.each([
    ["dt,$times\n019,1", "*{dt|HHmmss}", "{dt|HHmmss}"],
    ["cell,dt,$times\n{dt|HHmmss},029,1", ">{cell}", "{cell}"],
    ["cell,$times\n{dt|HHmmss},1", "+{cell}", "{cell}"],
    ["cell,$times\n{dt|HHmmss},0", ">{cell}", "{cell}"],
  ])("does not treat unexpanded cells, dt columns or inspection fallback as automatic (%s)", async (csv, binding, text) => {
    openDialog(csv, true, undefined, true, {}, doc({ type: "Textbox", text, labelDeskCsvBindings: binding }));
    await finishPreview();
    expect(details()).toBeNull();
  });

  it("hides a failed or superseded preview, keeps language changes out of the job and clears on replacement", async () => {
    vi.spyOn(Date, "now").mockReturnValue(at(17, 42));
    const json = doc({ type: "Textbox", text: "{dt-1h|HH:mm}", labelDeskCsvBindings: "%{dt-1h|HH:mm}" });
    openClassDialog(positiveCsv, printDialogText.en, json);
    await finishPreview();
    expect(heading()).toContain("17:42:00");
    expect((await values()).join(" ")).toContain("16:42");
    const before = renders.length;
    classDialog!.$set({ labels: printDialogText.zh_cn, interfaceLocale: "zh_cn" });
    flushSync();
    expect(heading()).toContain("本次取时");
    expect(renders.length).toBe(before);
    copyStep("increaseCopies", "zh_cn").click();
    flushSync();
    const stale = renders.at(-1)!;
    expect(details()).toBeNull();
    vi.mocked(renderPrintCanvas).mockRejectedValueOnce(new Error("failed raster"));
    copyStep("increaseCopies", "zh_cn").click();
    flushSync();
    await tick();
    stale();
    await tick();
    expect(details()).toBeNull();
    expect(send().disabled).toBe(true);
    copyStep("decreaseCopies", "zh_cn").click();
    flushSync();
    await finishPreview();
    expect(heading()).toContain("17:42:00");
    classDialog!.$set({ documentIdentity: 5 });
    flushSync();
    await tick();
    expect(details()).toBeNull();
    expect(printBatch).not.toHaveBeenCalled();
  });

  it("retains the rendered source, without publishing a delayed replacement or an invalid copies draft", async () => {
    vi.spyOn(Date, "now").mockReturnValue(at(17, 42));
    const cfg = field("A");
    openClassDialog("", printDialogText.en, doc(dateObject(cfg)), false);
    const pending = renders.at(-1)!;
    cfg.offset = "3";
    classDialog!.$set({ canvasRevision: 1 });
    flushSync();
    await finishPreview();
    expect((await values()).join(" ")).toContain("20270104");
    pending();
    await tick();
    expect((await values()).join(" ")).toContain("20270104");
    const copies = document.querySelector<HTMLInputElement>("#pd-copies")!;
    copies.value = "0";
    copies.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(details()).toBeNull();
    expect(send().disabled).toBe(true);
    copies.value = "1";
    copies.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(heading()).toContain("17:42:00");
    expect(printLabel).not.toHaveBeenCalled();
  });

  it("keeps repeated expanded results compact, retaining distinct offsets and source rows", async () => {
    vi.spyOn(Date, "now").mockReturnValue(at(17, 42));
    const json = doc({ type: "Textbox", text: "{cell}", labelDeskCsvBindings: ">{cell}" });
    openDialog("cell,$times\n{dt|HHmm},1\n{dt+1h|HHmm},1\n{dt|HHmm},3", true, undefined, true, {}, json);
    await finishPreview();
    const list = await values();
    expect(list).toHaveLength(2);
    expect(list[0]).toContain("1742");
    expect(list[0]).toContain("Row 1 and 1 more");
    expect(list[1]).toContain("Row 2");
    expect(list[1]).toContain("1842");
  });

  it("withdraws stale field values at a last-moment date change until the new preview is ready", async () => {
    vi.spyOn(Date, "now").mockReturnValue(at(17, 42));
    const cfg = field("1");
    openDialog(positiveCsv, true, undefined, false, {}, doc(dateObject(cfg)));
    await finishPreview();
    expect((await values()).join(" ")).toContain("20270101");
    cfg.offset = "1";
    send().click();
    flushSync();
    expect(details()).toBeNull();
    expect(printLabel).not.toHaveBeenCalled();
    await finishPreview();
    expect((await values()).join(" ")).toContain("20270102");
  });
});
