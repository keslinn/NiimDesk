// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Rect } from "fabric";
import { ExportedLabelTemplateSchema } from "$/types";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { subscribeDownloadStarted } from "./download_notice";
import { FileUtils } from "./file_utils";

type WritableCall = {
  writes: Blob[];
  closed: number;
  aborted: number;
};

type PickerOptions = {
  suggestedName: string;
  types: Array<{ accept: Record<string, string[]> }>;
};

type FakeHandle = {
  createWritable: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
  writable: WritableCall;
};

const label = (title = "车间/标签") =>
  ExportedLabelTemplateSchema.parse({
    title,
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    canvas: { version: "7.4.0", objects: [{ type: "Rect" }] },
    timestamp: 321,
  });

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const fakeHandle = (failure?: "create" | "write" | "close"): FakeHandle => {
  const writable: WritableCall = { writes: [], closed: 0, aborted: 0 };
  const write = vi.fn(async (data: Blob) => {
    if (failure === "write") throw new Error("write exploded");
    writable.writes.push(data);
  });
  const close = vi.fn(async () => {
    if (failure === "close") throw new Error("close exploded");
    writable.closed += 1;
  });
  const abort = vi.fn(async () => { writable.aborted += 1; });
  const createWritable = vi.fn(async () => {
    if (failure === "create") throw new Error("create exploded");
    return { write, close, abort };
  });
  return {
    createWritable: createWritable as unknown as ReturnType<typeof vi.fn>,
    write: write as unknown as ReturnType<typeof vi.fn>,
    close: close as unknown as ReturnType<typeof vi.fn>,
    abort: abort as unknown as ReturnType<typeof vi.fn>,
    writable,
  };
};

type PickerFn = (options: PickerOptions) => Promise<{ createWritable: unknown }>;

const installPicker = (implementation: PickerFn) => {
  const picker = vi.fn(implementation);
  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    writable: true,
    value: picker,
  });
  return picker;
};

const mockCanvasContext = () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix = [1, 0, 0, 1, 0, 0];
    const stack: typeof matrix[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: () => {},
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 }),
    }, { get: (target, property) => Reflect.get(target, property) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
};

const watchToasts = () => {
  const seen: number[] = [];
  const unsubscribe = subscribeDownloadStarted(sequence => { seen.push(sequence); });
  return { seen, unsubscribe };
};

afterEach(() => {
  Reflect.deleteProperty(window, "showSaveFilePicker");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("desktop save picker", () => {
  it("opens synchronously for label JSON and writes the same portable bytes", async () => {
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();
    const source = label();

    const pending = FileUtils.saveLabelAsJson(source);
    // The picker must already be open before awaiting any promise.
    expect(picker).toHaveBeenCalledOnce();
    const options = picker.mock.calls[0][0] as PickerOptions;
    expect(options).toEqual({
      suggestedName: "车间/标签.json",
      types: [{ accept: { "application/json": [".json"] } }],
    });

    expect(await pending).toEqual({ status: "saved" });
    expect(handle.createWritable).toHaveBeenCalledOnce();
    expect(handle.writable.writes).toHaveLength(1);
    const written = handle.writable.writes[0];
    expect(written.type).toBe("application/json");
    const parsed = JSON.parse(await written.text());
    expect(parsed).toEqual({
      canvas: source.canvas,
      label: source.label,
      title: source.title,
      timestamp: source.timestamp,
    });
    expect(parsed.id).toBeUndefined();
    expect(handle.writable.closed).toBe(1);
    expect(click).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    toasts.unsubscribe();
  });

  it("opens synchronously for the whole-library JSON and keeps the original filename and array", async () => {
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();
    const first = ExportedLabelTemplateSchema.parse({
      ...label("Archive A"),
      timestamp: 1001,
      csvTemplateVersion: 2,
      csv: { data: "SKU\nA1" },
      fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
    });
    const records = [
      { ...first, id: "saved_label_1001_0_a", storageRaw: JSON.stringify(first) },
      { ...label("Archive B"), timestamp: 1002, id: "saved_label_1002_0_b", storageRaw: "{}" },
    ];

    const pending = FileUtils.saveLabelsAsJson(records);
    expect(picker).toHaveBeenCalledOnce();
    const options = picker.mock.calls[0][0] as PickerOptions;
    expect(options.suggestedName).toMatch(/^labels_\d+\.json$/);
    expect(options.types).toEqual([{ accept: { "application/json": [".json"] } }]);

    expect(await pending).toEqual({ status: "saved" });
    expect(handle.writable.closed).toBe(1);
    const exported = JSON.parse(await handle.writable.writes[0].text());
    expect(exported.map((item: { title?: string }) => item.title)).toEqual(["Archive A", "Archive B"]);
    expect(exported[0].csv).toEqual(first.csv);
    expect(exported[0].fonts).toEqual(first.fonts);
    expect(exported[0].id).toBeUndefined();
    expect(exported[0].storageRaw).toBeUndefined();
    expect(click).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    toasts.unsubscribe();
  });

  it("opens the PNG picker synchronously before encoding and writes the image bytes", async () => {
    configureFabric();
    const handle = fakeHandle();
    const order: string[] = [];
    const picker = installPicker(async (options) => {
      order.push("picker");
      expect(options).toEqual({
        suggestedName: "车间/图案.png",
        types: [{ accept: { "image/png": [".png"] } }],
      });
      return handle;
    });
    mockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
      order.push("toBlob");
      callback(new Blob(["png-bytes"], { type: "image/png" }));
    });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();
    const canvas = new CustomCanvas(undefined, { width: 100, height: 50 });
    try {
      canvas.add(new Rect({ left: 10, top: 10, width: 20, height: 10, fill: "black" }));

      const pending = FileUtils.saveCanvasAsPng(canvas, "车间/图案");
      expect(picker).toHaveBeenCalledOnce();
      expect(order).toEqual(["picker"]);

      expect(await pending).toEqual({ status: "saved" });
      expect(order).toEqual(["picker", "toBlob"]);
      expect(handle.writable.closed).toBe(1);
      expect(handle.writable.writes[0].type).toBe("image/png");
      expect(await handle.writable.writes[0].text()).toBe("png-bytes");
      expect(click).not.toHaveBeenCalled();
      expect(createUrl).not.toHaveBeenCalled();
      expect(toasts.seen).toEqual([]);
    } finally {
      canvas.cancelRequestedRender();
      await canvas.dispose();
      toasts.unsubscribe();
    }
  });

  it("stops completely on AbortError without a fallback download or notice", async () => {
    installPicker(async () => { throw new DOMException("cancelled", "AbortError"); });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const handle = fakeHandle();
    const toasts = watchToasts();

    expect(await FileUtils.saveLabelAsJson(label())).toEqual({ status: "save-cancelled" });
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(toasts.seen).toEqual([]);
    toasts.unsubscribe();
  });

  it("stops PNG encoding on AbortError without writing or falling back", async () => {
    configureFabric();
    mockCanvasContext();
    installPicker(async () => { throw new DOMException("cancelled", "AbortError"); });
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(() => {});
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const toasts = watchToasts();
    const canvas = new CustomCanvas(undefined, { width: 100, height: 50 });
    try {
      expect(await FileUtils.saveCanvasAsPng(canvas, "图案")).toEqual({ status: "save-cancelled" });
      expect(toBlob).not.toHaveBeenCalled();
      expect(createUrl).not.toHaveBeenCalled();
      expect(toasts.seen).toEqual([]);
    } finally {
      canvas.cancelRequestedRender();
      await canvas.dispose();
      toasts.unsubscribe();
    }
  });

  it("uses the original download and notices after it starts when the picker is missing", async () => {
    vi.useFakeTimers();
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fallback");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    const outcome = FileUtils.saveLabelAsJson(label());
    expect(outcome).toEqual({ status: "downloaded" });
    expect(click).toHaveBeenCalledOnce();
    expect(createUrl).toHaveBeenCalledOnce();
    expect(toasts.seen).toHaveLength(1);
    const [blob] = createUrl.mock.calls[0];
    expect((blob as Blob).type).toBe("application/json");
    toasts.unsubscribe();
  });

  it("falls back to the original download when the picker cannot open", async () => {
    installPicker(async () => { throw new DOMException("blocked", "NotAllowedError"); });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fallback");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toasts = watchToasts();

    const outcome = await FileUtils.saveLabelAsJson(label());
    expect(outcome).toEqual({ status: "downloaded" });
    expect(click).toHaveBeenCalledOnce();
    expect(createUrl).toHaveBeenCalledOnce();
    expect(toasts.seen).toHaveLength(1);
    toasts.unsubscribe();
  });

  it.each(["create", "write", "close"] as const)(
    "reports a %s failure clearly without a duplicate download",
    async (stage) => {
      const handle = fakeHandle(stage);
      installPicker(async () => handle);
      const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const toasts = watchToasts();

      const outcome = await FileUtils.saveLabelAsJson(label());
      expect(outcome).toEqual({ status: "save-failed", detail: `${stage} exploded` });
      expect(createUrl).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(toasts.seen).toEqual([]);
      if (stage === "create") {
        expect(handle.write).not.toHaveBeenCalled();
      } else {
        expect(handle.abort).toHaveBeenCalledOnce();
      }
      toasts.unsubscribe();
    },
  );

  it("keeps schema and size validation ahead of the picker and file target", async () => {
    const handle = fakeHandle();
    const picker = installPicker(async () => handle);

    expect(() => FileUtils.saveLabelAsJson({ title: "invalid" } as never)).toThrow();
    expect(picker).not.toHaveBeenCalled();
    expect(handle.createWritable).not.toHaveBeenCalled();

    configureFabric();
    mockCanvasContext();
    vi.spyOn(Rect, "fromObject").mockRejectedValueOnce(new Error("bad scene"));
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const canvas = new CustomCanvas(undefined, { width: 100, height: 50 });
    try {
      canvas.add(new Rect({ left: 10, top: 10, width: 20, height: 10, fill: "black" }));
      await expect(FileUtils.saveCanvasAsPng(canvas, "图案")).rejects.toThrow("bad scene");
      expect(picker).toHaveBeenCalledOnce();
      expect(handle.createWritable).not.toHaveBeenCalled();
      expect(handle.writable.writes).toEqual([]);
      expect(createUrl).not.toHaveBeenCalled();
    } finally {
      canvas.cancelRequestedRender();
      await canvas.dispose();
    }
  });
});
