// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import {
  ExportedLabelTemplateSchema,
  LabelPresetSchema,
  StoredLabelTemplateSchema,
} from "$/types";
import { Rect } from "fabric";
import { configureFabric } from "$/defaults";
import { CustomCanvas } from "$/fabric-object/custom_canvas";
import { base64ToBytes } from "./binary_utils";
import { FileUtils } from "./file_utils";

type WriteOptions = {
  path: string;
  data: string;
  directory: string;
  recursive?: boolean;
};

const runtime = Capacitor as unknown as { Plugins?: Record<string, unknown> };
let writeFile: ReturnType<typeof vi.fn>;
let share: ReturnType<typeof vi.fn>;

const useNative = (available = { filesystem: true, share: true }) => {
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
  vi.spyOn(Capacitor, "isPluginAvailable").mockImplementation(
    (name: string) =>
      (name === "Filesystem" && available.filesystem) ||
      (name === "Share" && available.share),
  );
  vi.spyOn(Capacitor, "registerPlugin").mockImplementation(((name: string) => {
    const plugin =
      name === "Filesystem"
        ? { writeFile }
        : name === "Share"
          ? { share }
          : undefined;
    if (!plugin) throw new Error(`Unexpected plugin ${name}`);
    (runtime.Plugins ??= {})[name] = plugin;
    return plugin;
  }) as unknown as typeof Capacitor.registerPlugin);
};

const useWeb = () => {
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web");
};

const label = (title = "车间/标签") =>
  ExportedLabelTemplateSchema.parse({
    title,
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    canvas: { version: "7.4.0", objects: [] },
    timestamp: 123,
  });

const jsonFromWrite = (call: [WriteOptions]) =>
  JSON.parse(new TextDecoder().decode(base64ToBytes(call[0].data)));

const visibleName = (path: string): string => path.split("/").pop() ?? "";

const cacheFolder = (path: string): string => path.split("/")[1] ?? "";

beforeEach(() => {
  runtime.Plugins = {};
  writeFile = vi.fn().mockResolvedValue({ uri: "file:///cache/export.json" });
  share = vi.fn().mockResolvedValue({ activityType: "" });
});

afterEach(() => {
  runtime.Plugins = {};
  vi.restoreAllMocks();
});

describe("native label export", () => {
  it("writes the unchanged JSON to cache and hands the URI and safe filename to Share", async () => {
    useNative();
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");

    const outcome = await FileUtils.saveLabelAsJson(label());

    expect(outcome).toEqual({ status: "shared" });
    expect(writeFile).toHaveBeenCalledOnce();
    const call = writeFile.mock.calls[0] as [WriteOptions];
    expect(call[0].directory).toBe("CACHE");
    expect(call[0].path).toMatch(/^labeldesk-exports\/[^/]+\/车间_标签\.json$/);
    expect(visibleName(call[0].path)).toBe("车间_标签.json");
    expect(call[0].recursive).toBe(true);
    expect(jsonFromWrite(call)).toEqual(StoredLabelTemplateSchema.parse(label()));
    expect(share).toHaveBeenCalledOnce();
    expect(share).toHaveBeenCalledWith({
      title: "车间_标签.json",
      text: "车间_标签.json",
      url: "file:///cache/export.json",
    });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("keeps each same-name export under its own cache directory for a delayed receiver", async () => {
    useNative();
    const cache = new Map<string, string>();
    const received: number[] = [];
    let releaseReads!: () => void;
    const bothWritesDone = new Promise<void>(resolve => { releaseReads = resolve; });
    let writeCount = 0;
    writeFile.mockImplementation(async (options: WriteOptions) => {
      const uri = `file:///cache/${options.path}`;
      cache.set(uri, options.data);
      writeCount += 1;
      if (writeCount === 2) releaseReads();
      return { uri };
    });
    share.mockImplementation(async (options: { url: string }) => {
      await bothWritesDone;
      const stored = cache.get(options.url);
      if (stored === undefined) throw new Error("share URI has no cached bytes");
      received.push(JSON.parse(
        new TextDecoder().decode(base64ToBytes(stored)),
      ).canvas.objects.length);
      return { activityType: "test-receiver" };
    });

    const one = ExportedLabelTemplateSchema.parse({
      title: "Same name",
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "Rect" }] },
      timestamp: 123,
    });
    const two = ExportedLabelTemplateSchema.parse({
      title: "Same name",
      label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
      canvas: { version: "7.4.0", objects: [{ type: "Rect" }, { type: "Rect" }] },
      timestamp: 124,
    });

    await Promise.all([FileUtils.saveLabelAsJson(one), FileUtils.saveLabelAsJson(two)]);

    const calls = writeFile.mock.calls as [WriteOptions][];
    expect(calls).toHaveLength(2);
    expect(calls[0][0].path).not.toBe(calls[1][0].path);
    expect(visibleName(calls[0][0].path)).toBe("Same name.json");
    expect(visibleName(calls[1][0].path)).toBe("Same name.json");
    expect(cacheFolder(calls[0][0].path)).not.toBe(cacheFolder(calls[1][0].path));
    expect(received).toEqual([1, 2]);
  });

  it("keeps the ordinary web download and its original filename", async () => {
    useWeb();
    const anchor = { download: "", href: "", click: vi.fn(), remove: vi.fn() };
    vi.spyOn(document, "createElement").mockReturnValue(anchor as unknown as HTMLElement);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:label");

    const outcome = await FileUtils.saveLabelAsJson(label());

    expect(outcome).toEqual({ status: "downloaded" });
    expect(anchor.download).toBe("车间/标签.json");
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(writeFile).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  });

  it("reports a native host with either plugin missing instead of downloading", async () => {
    useNative({ filesystem: true, share: false });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");

    const outcome = await FileUtils.saveLabelAsJson(label());

    expect(outcome).toEqual({ status: "unavailable" });
    expect(writeFile).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("reports cache-write failure without calling Share", async () => {
    useNative();
    writeFile.mockRejectedValueOnce(new Error("No space left on device"));

    const outcome = await FileUtils.saveLabelAsJson(label());

    expect(outcome).toEqual({
      status: "write-failed",
      detail: "No space left on device",
    });
    expect(share).not.toHaveBeenCalled();
  });

  it("distinguishes cancellation from other Share failures", async () => {
    useNative();
    share.mockRejectedValueOnce(new Error("Share canceled"));
    const cancelled = await FileUtils.saveLabelAsJson(label());
    expect(cancelled).toEqual({ status: "cancelled" });

    share.mockRejectedValueOnce(new Error("No share target"));
    const failed = await FileUtils.saveLabelAsJson(label());
    expect(failed).toEqual({
      status: "share-failed",
      detail: "No share target",
    });
  });

  it("exports presets and multi-preset files with the same file content", async () => {
    useNative();
    const preset = {
      title: "车间/预设",
      width: 40,
      height: 12,
      unit: "mm" as const,
      dpmm: 8,
      printDirection: "left" as const,
    };

    expect(await FileUtils.saveLabelPresetAsJson(preset)).toEqual({ status: "shared" });
    const single = writeFile.mock.calls[0] as [WriteOptions];
    expect(single[0].path).toMatch(/^labeldesk-exports\/[^/]+\/车间_预设\.json$/);
    expect(visibleName(single[0].path)).toBe("车间_预设.json");
    expect(jsonFromWrite(single)).toEqual(LabelPresetSchema.parse(preset));

    expect(await FileUtils.saveLabelPresetsAsJson([preset])).toEqual({ status: "shared" });
    const multi = writeFile.mock.calls[1] as [WriteOptions];
    expect(multi[0].path).toMatch(/^labeldesk-exports\/[^/]+\/presets_\d+\.json$/);
    expect(visibleName(multi[0].path)).toMatch(/^presets_\d+\.json$/);
    expect(jsonFromWrite(multi)).toEqual([LabelPresetSchema.parse(preset)]);
  });

  it("exports the stored library as one labels file without runtime storage fields", async () => {
    useNative();
    const first = StoredLabelTemplateSchema.parse({
      ...label("Archive A"),
      canvas: { version: "7.4.0", objects: [{ type: "Rect" }] },
      csvTemplateVersion: 2,
      csv: { data: "SKU,Warehouse\nA1,North" },
      fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
    });
    const second = StoredLabelTemplateSchema.parse({
      ...label("Archive B"),
      timestamp: 124,
      canvas: { version: "7.4.0", objects: [{ type: "Rect" }, { type: "Rect" }] },
    });

    const outcome = await FileUtils.saveLabelsAsJson([first, second]);

    expect(outcome).toEqual({ status: "shared" });
    expect(writeFile).toHaveBeenCalledOnce();
    const call = writeFile.mock.calls[0] as [WriteOptions];
    expect(call[0].path).toMatch(/^labeldesk-exports\/[^/]+\/labels_\d+\.json$/);
    expect(visibleName(call[0].path)).toMatch(/^labels_\d+\.json$/);
    expect(call[0].recursive).toBe(true);
    const exported = jsonFromWrite(call);
    expect(exported.map((item: { title?: string }) => item.title)).toEqual(["Archive A", "Archive B"]);
    expect(exported[0].csv).toEqual(first.csv);
    expect(exported[0].fonts).toEqual(first.fonts);
    expect(exported[0].id).toBeUndefined();
    expect(exported[0].storageRaw).toBeUndefined();
    expect(share).toHaveBeenCalledWith({
      title: visibleName(call[0].path),
      text: visibleName(call[0].path),
      url: "file:///cache/export.json",
    });
  });
});

describe("native PNG export", () => {
  it("writes the encoded PNG bytes and uses a safe title for the cache path", async () => {
    configureFabric();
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
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
      callback(new Blob(["png-bytes"], { type: "image/png" }));
    });
    useNative();
    const canvas = new CustomCanvas(undefined, { width: 100, height: 50 });
    try {
      canvas.add(new Rect({ left: 10, top: 10, width: 20, height: 10, fill: "black" }));

      const outcome = await FileUtils.saveCanvasAsPng(canvas, "车间/图案");

      expect(outcome).toEqual({ status: "shared" });
      const call = writeFile.mock.calls[0] as [WriteOptions];
      expect(call[0].path).toMatch(/^labeldesk-exports\/[^/]+\/车间_图案\.png$/);
      expect(visibleName(call[0].path)).toBe("车间_图案.png");
      expect(new TextDecoder().decode(base64ToBytes(call[0].data))).toBe("png-bytes");
      expect(share).toHaveBeenCalledWith({
        title: "车间_图案.png",
        text: "车间_图案.png",
        url: "file:///cache/export.json",
      });
    } finally {
      await canvas.dispose();
    }
  });
});
