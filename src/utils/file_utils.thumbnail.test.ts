import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gzipSync } from "node:zlib";
import type { FabricObject } from "fabric";
import type { CustomCanvas } from "$/fabric-object/custom_canvas";
import { ExportedLabelTemplateSchema, LabelPropsSchema, StoredLabelTemplateSchema, type ExportedLabelTemplate, type FabricJson, type LabelProps } from "$/types";
import { THUMBNAIL_QUALITY } from "$/defaults";
import { FileUtils } from "$/utils/file_utils";
import { MAX_CANVAS_OBJECTS, MAX_TEMPLATE_COMPRESSED_BYTES, MAX_TEMPLATE_FILE_BYTES } from "$/utils/import_safety";
import { LibraryProblemError, libraryProblemFrom } from "$/utils/library_problems";
import { LabelLinkError } from "$/utils/link_problems";
import { CanvasLoadError } from "$/utils/load_problems";
import { DecompressionLimitError } from "$/utils/binary_utils";
import { InvalidArUcoMarkerError } from "$/fabric-object/aruco";
import { arUcoText } from "$/locale/aruco";
import { csvData } from "$/stores";
import { fingerprintDocument, fingerprintText, newDocumentState, savedWithoutCsvState } from "$/utils/document_state";

const JPEG = "data:image/jpeg;base64,AAAA";

const props = (width: number, height: number): LabelProps =>
  LabelPropsSchema.parse({ printDirection: "left", size: { width, height } });

const makeCanvas = (
  crop: { left: number; top: number; width: number; height: number },
  dataUrl: () => string = () => JPEG,
  gridEnabled = false,
) => {
  const toDataURL = vi.fn((..._args: unknown[]) => dataUrl());
  const setGridEnabled = vi.fn();
  const canvas = {
    getLabelCrop: () => crop,
    getActiveObject: () => null,
    toJSON: () => ({ version: "7.0.0", objects: [] }),
    toDataURL,
    isGridEnabled: () => gridEnabled,
    setGridEnabled,
  } as unknown as CustomCanvas;
  return { canvas, toDataURL, setGridEnabled };
};

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {} as Storage,
  });
});

describe("exported label thumbnails", () => {
  it("builds the New label defaults without carrying the previous document", () => {
    const state = newDocumentState();
    expect(state.title).toBe("Untitled");
    expect(state.label).toEqual({
      printDirection: "top",
      dpmm: 8,
      size: { width: 400, height: 240 },
    });
    expect(state.csv).toEqual({ data: "" });
    expect(state.batchEnabled).toBe(false);
  });

  it("keeps edited and paused CSV state dirty against a saved-without-CSV baseline", () => {
    const canvas = { version: "7.0.0", objects: [] };
    const label = props(240, 96);
    const saved = fingerprintDocument(canvas, label, savedWithoutCsvState());
    const defaultIdle = fingerprintDocument(canvas, label, newDocumentState());
    const formerSample = fingerprintDocument(canvas, label, {
      batchEnabled: false,
      csv: { data: "var1,var2\n123,456\n777,888" },
    });
    const editedIdle = fingerprintDocument(canvas, label, {
      batchEnabled: false,
      csv: { data: "another,name\n7,8" },
    });
    const editedEnabled = fingerprintDocument(canvas, label, {
      batchEnabled: true,
      csv: { data: "another,name\n7,8" },
    });

    expect(defaultIdle).toBe(saved);
    expect(formerSample).not.toBe(saved);
    expect(editedIdle).not.toBe(saved);
    expect(editedEnabled).not.toBe(saved);
    expect(editedEnabled).not.toBe(editedIdle);
  });

  it("treats a save that included CSV as clean at its current state", () => {
    const canvas = { version: "7.0.0", objects: [] };
    const label = props(240, 96);
    const state = { batchEnabled: true, csv: { data: "saved,csv\n1,2" } };
    expect(fingerprintDocument(canvas, label, state)).toBe(
      fingerprintDocument(canvas, label, { ...state }),
    );
  });

  it("rejects a canvas state when Fabric silently omits an object", async () => {
    const state = { version: "7.0.0", objects: [{ type: "Image" }, { type: "Rect" }] } as unknown as FabricJson;
    await expect(
      FileUtils.validateCanvasState(state, async () => [{}]),
    ).rejects.toThrow("could not be loaded");
  });

  it("validates clipPath objects recursively, including failed masks", async () => {
    const state = {
      version: "7.0.0",
      objects: [{ type: "Rect", clipPath: { type: "Image" } }],
    } as unknown as FabricJson;
    let call = 0;
    await expect(
      FileUtils.validateCanvasState(state, async () => {
        call++;
        return call === 1 ? [{}] : [];
      }),
    ).rejects.toThrow("could not be loaded");
  });

  it("validates nested group objects instead of trusting the top-level count", async () => {
    const state = {
      version: "7.0.0",
      objects: [{ type: "Group", objects: [{ type: "Image" }, { type: "Rect" }] }],
    } as unknown as FabricJson;
    let call = 0;
    await expect(
      FileUtils.validateCanvasState(state, async () => {
        call++;
        return call === 1 ? [{}] : [{}];
      }),
    ).rejects.toThrow("could not be loaded");
  });

  it("rejects a canvas state when the object reviver reports an error", async () => {
    const state = { version: "7.0.0", objects: [{ type: "Image" }] } as unknown as FabricJson;
    await expect(
      FileUtils.validateCanvasState(state, async (_objects, options) => {
        options?.reviver?.({}, undefined, new Error("bad image"));
        return [{}];
      }),
    ).rejects.toThrow("bad image");
  });

  it("keeps the app sentence and the raw object detail apart", async () => {
    const state = { version: "7.0.0", objects: [{ type: "Image" }] } as unknown as FabricJson;
    const error = await FileUtils.validateCanvasState(state, async (_objects, options) => {
      options?.reviver?.({}, undefined, new Error("bad image payload"));
      return [{}];
    }).catch(caught => caught);
    expect(error).toBeInstanceOf(CanvasLoadError);
    expect(error.message).toBe(
      "The label contains objects that could not be loaded: bad image payload",
    );
    expect(error.detail).toBe("bad image payload");
  });

  it("keeps the ArUco message and identifies its structured cause", async () => {
    const state = { version: "7.0.0", objects: [{ type: "ArUcoMarker" }] } as unknown as FabricJson;
    const error = await FileUtils.validateCanvasState(state, async (_objects, options) => {
      options?.reviver?.({}, undefined, new InvalidArUcoMarkerError());
      return [{}];
    }).catch(caught => caught);
    expect(error).toBeInstanceOf(CanvasLoadError);
    // Existing callers/logs used to receive exactly the app-written ArUco
    // sentence as `message`; keep that wording while adding the live-language
    // structured cause for the startup notice.
    expect(error.message).toBe(arUcoText.zh_cn.invalid);
    expect(error.detail).toBe(arUcoText.zh_cn.invalid);
    expect(error.problem).toEqual({ code: "aruco-invalid" });
  });

  it("prepares an export without allocating a library ID when storage is unavailable", () => {
    const { canvas } = makeCanvas({ left: 0, top: 0, width: 240, height: 96 });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() { throw new DOMException("Storage disabled", "SecurityError"); },
    });

    const label = FileUtils.makeExportedLabel(canvas, props(240, 96), false);
    expect(label).not.toHaveProperty("id");
    expect(label.canvas).toEqual(canvas.toJSON());
  });

  it("fingerprints the exact exported body and ignores only timestamp and thumbnail", () => {
    const canvas: FabricJson = { version: "7.0.0", objects: [] };
    const label = props(240, 96);
    const template: ExportedLabelTemplate = {
      csvTemplateVersion: 2,
      canvas,
      label,
      thumbnailBase64: JPEG,
      timestamp: 1_700_000_000,
      title: "边界标签",
    };
    const expectedBody = {
      canvas,
      label,
      title: template.title,
      csvTemplateVersion: 2,
    };
    const fingerprint = FileUtils.exportedLabelBodyFingerprint(template);

    expect(fingerprint).toBe(fingerprintText(JSON.stringify(expectedBody)));
    expect(FileUtils.exportedLabelBodyFingerprint({ ...template, timestamp: 1_800_000_000 })).toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({ ...template, timestamp: undefined })).toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({
      ...template,
      thumbnailBase64: "data:image/jpeg;base64,BBBB",
    })).toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({ ...template, thumbnailBase64: undefined })).toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({ ...template, title: "边界标签2" })).not.toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({ ...template, label: props(240, 97) })).not.toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({
      ...template,
      canvas: { ...canvas, objects: [{ type: "Rect", left: 1 }] } as FabricJson,
    })).not.toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({
      ...template,
      csvTemplateVersion: 1,
    })).not.toBe(fingerprint);
    expect(FileUtils.exportedLabelBodyFingerprint({
      ...template,
      csv: { data: "a,b\n1,2" },
    })).not.toBe(fingerprint);
  });

  it("includes the current CSV only when requested and never persists csv_params", () => {
    csvData.set({ data: "save,csv\n7,8" });
    const { canvas } = makeCanvas({ left: 20, top: 20, width: 240, height: 96 });

    const withCsv = FileUtils.makeExportedLabel(canvas, props(240, 96), true);
    const withoutCsv = FileUtils.makeExportedLabel(canvas, props(240, 96), false);

    expect(withCsv.csv).toEqual({ data: "save,csv\n7,8" });
    expect(withoutCsv.csv).toBeUndefined();
    expect((localStorage as unknown as Record<string, unknown>).csv_params).toBeUndefined();
  });

  it("keeps a 1x96 px label positive instead of producing a 0 px preview", () => {
    const { canvas, toDataURL } = makeCanvas({ left: 20, top: 20, width: 1, height: 96 });
    const tpl = FileUtils.makeExportedLabel(canvas, props(1, 96), false);

    expect(toDataURL).toHaveBeenCalledTimes(1);
    expect(toDataURL.mock.calls[0]?.[0]).toMatchObject({ left: 20, top: 20, width: 1, height: 96, multiplier: 1 });
    expect(tpl.thumbnailBase64).toBe(JPEG);
    expect(StoredLabelTemplateSchema.parse(tpl).thumbnailBase64).toBe(JPEG);
  });

  it("keeps the ordinary 240x96 preview at 48 px high", () => {
    const { canvas, toDataURL } = makeCanvas({ left: 20, top: 20, width: 240, height: 96 });
    const tpl = FileUtils.makeExportedLabel(canvas, props(240, 96), false);

    expect((toDataURL.mock.calls[0]?.[0] as { multiplier: number }).multiplier).toBe(0.5);
    expect(tpl.thumbnailBase64).toBe(JPEG);
  });

  it("leaves the editor grid out of the saved preview and restores its toggle", () => {
    const { canvas, toDataURL, setGridEnabled } = makeCanvas(
      { left: 20, top: 20, width: 240, height: 96 }, () => JPEG, true,
    );
    const tpl = FileUtils.makeExportedLabel(canvas, props(240, 96), false);

    expect(tpl.thumbnailBase64).toBe(JPEG);
    expect(setGridEnabled.mock.calls).toEqual([[false], [true]]);
    // The drawing call happens between hiding and restoring the editor grid.
    const hide = setGridEnabled.mock.invocationCallOrder[0];
    const draw = toDataURL.mock.invocationCallOrder[0];
    const restore = setGridEnabled.mock.invocationCallOrder[1];
    expect(hide).toBeLessThan(draw);
    expect(draw).toBeLessThan(restore);
  });

  it("does not touch the grid toggle when it is already off", () => {
    const { canvas, setGridEnabled } = makeCanvas({ left: 20, top: 20, width: 240, height: 96 });
    FileUtils.makeExportedLabel(canvas, props(240, 96), false);
    expect(setGridEnabled).not.toHaveBeenCalled();
  });

  it("bounds very wide and very tall labels to positive, supported pixels", () => {
    const wide = makeCanvas({ left: 0, top: 0, width: 240, height: 1 });
    expect(FileUtils.makeExportedLabel(wide.canvas, props(240, 1), false).thumbnailBase64).toBe(JPEG);
    expect((wide.toDataURL.mock.calls[0]?.[0] as { multiplier: number }).multiplier).toBe(48);

    const tall = makeCanvas({ left: 0, top: 0, width: 1, height: 16384 });
    expect(FileUtils.makeExportedLabel(tall.canvas, props(1, 16384), false).thumbnailBase64).toBe(JPEG);
    expect((tall.toDataURL.mock.calls[0]?.[0] as { multiplier: number }).multiplier).toBe(1);
  });

  it("omits the optional thumbnail when rendering is invalid or throws", () => {
    const invalid = makeCanvas({ left: 0, top: 0, width: 1, height: 96 }, () => "not-a-data-url");
    const invalidTpl = FileUtils.makeExportedLabel(invalid.canvas, props(1, 96), false);
    expect(invalidTpl).not.toHaveProperty("thumbnailBase64");
    expect(() => StoredLabelTemplateSchema.parse(invalidTpl)).not.toThrow();

    const throwing = makeCanvas({ left: 0, top: 0, width: 1, height: 96 }, () => {
      throw new Error("canvas too large");
    });
    const throwingTpl = FileUtils.makeExportedLabel(throwing.canvas, props(1, 96), false);
    expect(throwingTpl).not.toHaveProperty("thumbnailBase64");
    expect(() => StoredLabelTemplateSchema.parse(throwingTpl)).not.toThrow();
  });

  it("does not attempt a preview for an unusable crop", () => {
    const { canvas, toDataURL } = makeCanvas({ left: 0, top: 0, width: 0, height: 96 });
    const tpl = FileUtils.makeExportedLabel(canvas, props(1, 96), false);
    expect(toDataURL).not.toHaveBeenCalled();
    expect(tpl).not.toHaveProperty("thumbnailBase64");
  });

  it("renders pending insertion objects into the exported thumbnail without changing the ordinary path", () => {
    const crop = { left: 20, top: 20, width: 240, height: 96 };
    const pendingPreview = "data:image/jpeg;base64,PENDING";
    const rendered = {
      width: 120,
      height: 48,
      toDataURL: vi.fn(() => pendingPreview),
    } as unknown as HTMLCanvasElement;
    const { canvas, toDataURL, setGridEnabled } = makeCanvas(crop, () => JPEG, true);
    const toCanvasElementWithObjects = vi.fn(() => rendered);
    (canvas as unknown as Record<string, unknown>).toCanvasElementWithObjects = toCanvasElementWithObjects;
    const serializedExtra = { type: "Rect", width: 10, height: 10, left: 0, top: 0 };
    const extra = {
      left: 0,
      top: 0,
      toObject: () => serializedExtra,
    } as unknown as FabricObject;

    const ordinary = FileUtils.makeExportedLabel(canvas, props(240, 96), false, false, [], []);
    expect(ordinary.thumbnailBase64).toBe(JPEG);
    expect(toDataURL).toHaveBeenCalledTimes(1);
    expect(toCanvasElementWithObjects).not.toHaveBeenCalled();

    const withPending = FileUtils.makeExportedLabel(canvas, props(240, 96), false, false, [], [extra]);
    expect(toCanvasElementWithObjects).toHaveBeenCalledTimes(1);
    expect(toCanvasElementWithObjects).toHaveBeenCalledWith(0.5, crop, [extra], 1);
    expect((rendered.toDataURL as ReturnType<typeof vi.fn>).mock.calls)
      .toEqual([["image/jpeg", THUMBNAIL_QUALITY]]);
    expect(withPending.thumbnailBase64).toBe(pendingPreview);
    expect(toDataURL).toHaveBeenCalledTimes(1);
    expect(rendered.width).toBe(0);
    expect(rendered.height).toBe(0);
    expect(setGridEnabled.mock.calls).toEqual([[false], [true], [false], [true]]);
  });

  it("omits a failing pending thumbnail and still clears its detached canvas", () => {
    const crop = { left: 20, top: 20, width: 240, height: 96 };
    const rendered = {
      width: 120,
      height: 48,
      toDataURL: vi.fn(() => {
        throw new Error("pending thumbnail encode failed");
      }),
    } as unknown as HTMLCanvasElement;
    const { canvas } = makeCanvas(crop, () => JPEG);
    (canvas as unknown as Record<string, unknown>).toCanvasElementWithObjects = vi.fn(() => rendered);
    const extra = {
      left: 0,
      top: 0,
      toObject: () => ({ type: "Rect", width: 10, height: 10, left: 0, top: 0 }),
    } as unknown as FabricObject;

    const tpl = FileUtils.makeExportedLabel(canvas, props(240, 96), false, false, [], [extra]);
    expect(tpl).not.toHaveProperty("thumbnailBase64");
    expect(rendered.width).toBe(0);
    expect(rendered.height).toBe(0);
    expect(() => StoredLabelTemplateSchema.parse(tpl)).not.toThrow();
  });
});


describe("shared label links", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const linkTemplate = {
    canvas: { version: "7.0.0", objects: [] },
    label: { printDirection: "left", dpmm: 8, size: { width: 300, height: 150 } },
    title: "From link",
    csv: { data: "a,b\n1,2" },
  };

  it("counts grouped objects and clip paths toward the shareable object limit", async () => {
    const rectangles = Array.from({ length: MAX_CANVAS_OBJECTS - 3 }, () => ({ type: "Rect" }));
    const label = ExportedLabelTemplateSchema.parse({
      ...linkTemplate,
      csv: { ...linkTemplate.csv, bindingMode: "completeLabel" },
      canvas: {
        ...linkTemplate.canvas,
        objects: [...rectangles, { type: "Group", objects: [{ type: "Rect", clipPath: { type: "Rect" } }] }],
      },
    });
    vi.stubGlobal("location", new URL("https://example.invalid/labels/"));
    vi.spyOn(FileUtils, "base64buf").mockImplementation(async bytes => Buffer.from(bytes).toString("base64"));

    expect(label.csv?.bindingMode).toBe("completeLabel");
    const url = await FileUtils.makeLabelUrl(label);
    vi.stubGlobal("location", new URL(url));
    expect(await FileUtils.readLabelFromUrl()).toEqual(label);

    label.canvas.objects.push(label.canvas.objects[0]);
    await expect(FileUtils.makeLabelUrl(label)).rejects.toThrow(/1000 objects/);
  });

  it("reports the exact data size for a valid 2,270,026-byte CSV fixture", async () => {
    const csv = "Item,Quantity,Description\n" + ("Carton-A,2," + "A".repeat(215) + "\n").repeat(10000);
    expect(Buffer.byteLength(csv)).toBe(2_270_026);
    const label = ExportedLabelTemplateSchema.parse({
      ...linkTemplate,
      csv: { data: csv },
    });
    const exactBytes = new TextEncoder().encode(
      JSON.stringify({ ...label, thumbnailBase64: undefined }),
    ).length;
    expect(exactBytes).toBeGreaterThan(2 * 1024 * 1024);

    const error = await FileUtils.makeLabelUrl(label).catch(caught => caught);
    expect(error).toBeInstanceOf(LibraryProblemError);
    if (error instanceof LibraryProblemError) {
      expect(error.problem).toEqual({
        code: "link-too-large",
        byteLength: exactBytes,
        maximumBytes: 2 * 1024 * 1024,
        detail: "Label data size > 2MB",
      });
      expect(error.message).toBe("Label data size > 2MB");
    }
  });

  it("loads plain Base64 uload and compressed load fragments without network", async () => {
    vi.stubGlobal("location", {
      hash: `#uload=${Buffer.from(JSON.stringify(linkTemplate)).toString("base64")}`,
    });
    const plain = await FileUtils.readLabelFromUrl();
    expect(plain?.title).toBe("From link");
    expect(plain?.label.size).toEqual({ width: 300, height: 150 });

    vi.stubGlobal("location", {
      hash: `#load=${gzipSync(Buffer.from(JSON.stringify(linkTemplate))).toString("base64")}`,
    });
    const compressed = await FileUtils.readLabelFromUrl();
    expect(compressed?.title).toBe("From link");
    expect(compressed?.csv).toEqual({ data: "a,b\n1,2" });
  });

  it.each([
    { key: "uload", format: "plain", limit: MAX_TEMPLATE_FILE_BYTES },
    { key: "load", format: "compressed", limit: MAX_TEMPLATE_COMPRESSED_BYTES },
  ])("checks the decoded $format byte count before reading the document", async ({ key, format, limit }) => {
    const json = JSON.stringify(linkTemplate);
    // Isolate the compressed-input ceiling from the existing gzip/expansion tests.
    const inflate = vi.spyOn(FileUtils, "decompressData")
      .mockResolvedValue(new TextEncoder().encode(json).buffer);
    for (const byteLength of [limit, limit + 1]) {
      const data = Buffer.alloc(byteLength, " ");
      data.write(json);
      vi.stubGlobal("location", { hash: `#${key}=${data.toString("base64")}` });
      if (byteLength === limit) {
        expect((await FileUtils.readLabelFromUrl())?.title).toBe(linkTemplate.title);
      } else {
        await expect(FileUtils.readLabelFromUrl()).rejects.toMatchObject({
          problem: { code: "data-too-large", format, maximumBytes: limit },
        });
      }
    }
    expect(inflate).toHaveBeenCalledTimes(key === "load" ? 1 : 0);
  });

  it("returns null for no link rather than inventing a document", async () => {
    vi.stubGlobal("location", { hash: "#nothing=here" });
    await expect(FileUtils.readLabelFromUrl()).resolves.toBeNull();
  });

  it("carries the Fabric cause through both plain and compressed link entries", async () => {
    const invalid = {
      ...linkTemplate,
      canvas: { version: "7.4.0", objects: [{ type: "LocalTestShape127" }] },
    };
    const check = async (hash: string) => {
      vi.stubGlobal("location", { hash });
      const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
      expect(error.name).toBe("ZodError");
      expect(libraryProblemFrom(error)).toMatchObject({
        code: "file-invalid",
        cause: {
          code: "fabric",
          problem: { code: "unsupported-object-type", type: "LocalTestShape127" },
        },
        path: "canvas.objects[0]",
      });
    };
    await check(`#uload=${Buffer.from(JSON.stringify(invalid)).toString("base64")}`);
    await check(`#load=${gzipSync(Buffer.from(JSON.stringify(invalid))).toString("base64")}`);
  });

  it("keeps the schema error type for invalid template structure", async () => {
    vi.stubGlobal("location", {
      hash: `#uload=${Buffer.from("{}").toString("base64")}`,
    });
    await expect(FileUtils.readLabelFromUrl()).rejects.toBeInstanceOf(Error);
    const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
    expect(error.name).toBe("ZodError");
  });

  it("explains an oversized compressed link with its exact share limit", async () => {
    const encoded = "A".repeat(Math.ceil((MAX_TEMPLATE_COMPRESSED_BYTES * 4) / 3) + 5);
    vi.stubGlobal("location", { hash: `#load=${encoded}` });
    const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
    expect(error).toBeInstanceOf(LabelLinkError);
    expect(error.message).toBe("Compressed shared label data is too large.");
    expect(error.problem).toEqual({
      code: "data-too-large",
      format: "compressed",
      maximumBytes: MAX_TEMPLATE_COMPRESSED_BYTES,
    });
  });

  it("keeps the raw Base64 diagnostic in a structured link failure", async () => {
    vi.stubGlobal("location", { hash: "#uload=%%%%" });
    const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
    expect(error).toBeInstanceOf(LabelLinkError);
    expect(error.problem.code).toBe("base64-invalid");
    expect(error.problem.detail).toContain("InvalidCharacterError");
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.problem.detail).toContain("Invalid character");
  });

  it("distinguishes invalid JSON from an invalid template schema", async () => {
    vi.stubGlobal("location", {
      hash: `#uload=${Buffer.from("{broken").toString("base64")}`,
    });
    const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
    expect(error).toBeInstanceOf(LabelLinkError);
    expect(error.problem.code).toBe("json-invalid");
    expect(error.problem.detail).toContain("SyntaxError");
    expect(error.problem.detail).toContain("JSON");
    expect(error.message).toContain("JSON");
  });

  it("reports a corrupt gzip payload, not a generic failure", async () => {
    vi.stubGlobal("location", {
      hash: `#load=${Buffer.from("not a gzip stream").toString("base64")}`,
    });
    const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
    expect(error).toBeInstanceOf(LabelLinkError);
    expect(error.problem.code).toBe("decompress-failed");
    expect(error.problem.detail.length).toBeGreaterThan(0);
  });

  it("reports the decompressed ceiling with its limit", async () => {
    vi.stubGlobal("location", {
      hash: `#load=${Buffer.from("payload").toString("base64")}`,
    });
    vi.spyOn(FileUtils, "decompressData").mockRejectedValue(
      new DecompressionLimitError(16 * 1024 * 1024),
    );
    const error = await FileUtils.readLabelFromUrl().catch(caught => caught);
    expect(error).toBeInstanceOf(LabelLinkError);
    expect(error.problem).toEqual({ code: "decompressed-too-large", maximumBytes: 16 * 1024 * 1024 });
    expect(error.message).toBe("Decompressed data exceeds the allowed size.");
  });
});
