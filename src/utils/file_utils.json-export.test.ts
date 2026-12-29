import { afterEach, expect, it, vi } from "vitest";
import { ExportedLabelTemplateSchema } from "$/types";
import { FileUtils } from "./file_utils";
import { MAX_CSV_TEXT_CHARS, MAX_TEMPLATE_FILE_BYTES } from "./import_safety";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("can reopen a label at the UTF-8 file limit and refuses one more byte before download", async () => {
  const label = ExportedLabelTemplateSchema.parse({
    title: "边界",
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    canvas: { version: "7.4.0", objects: [{ type: "Textbox", text: "" }] },
    csv: { data: '"名称",备注\n' + "界".repeat(MAX_CSV_TEXT_CHARS - 16) },
  });
  const text = label.canvas.objects[0] as { text?: string };
  text.text = "x".repeat(MAX_TEMPLATE_FILE_BYTES - new Blob([JSON.stringify(label)]).size);
  label.id = "library-only"; // This field is omitted from the file.

  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  const anchor = { download: "", href: "", click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal("document", { createElement: () => anchor });
  vi.useFakeTimers();
  FileUtils.saveLabelAsJson(label);
  const [downloaded] = url.mock.calls[0];
  if (!(downloaded instanceof Blob)) throw new Error("Expected a downloadable JSON blob");
  expect(downloaded.size).toBe(MAX_TEMPLATE_FILE_BYTES);
  expect(downloaded.type).toBe("application/json");
  expect(anchor.download).toBe("边界.json");
  expect(anchor.click).toHaveBeenCalledOnce();
  const file = new File([downloaded], anchor.download);
  vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValue([file] as unknown as FileList);
  const contents = await FileUtils.pickAndReadSingleTextFile("json");
  const reopened = ExportedLabelTemplateSchema.parse(JSON.parse(contents!));
  expect(reopened.csv?.data === label.csv?.data).toBe(true);
  expect((reopened.canvas.objects[0] as { text?: string }).text === text.text).toBe(true);
  expect(reopened.id).toBeUndefined();

  label.csv!.data += "x";
  expect(() => FileUtils.saveLabelAsJson(label)).toThrow(/16 MB/);
  expect(url).toHaveBeenCalledTimes(1);
  expect(anchor.click).toHaveBeenCalledTimes(1);
});

it("downloads every stored label as one labels_ JSON array without runtime storage fields", async () => {
  const first = ExportedLabelTemplateSchema.parse({
    title: "Archive A",
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    canvas: { version: "7.4.0", objects: [{ type: "Rect" }] },
    timestamp: 1001,
    csvTemplateVersion: 2,
    csv: { data: "SKU\nA1" },
    fonts: [{ family: "Archive font", mimeType: "font/woff2", gzippedDataB64: "AAAA" }],
  });
  const second = ExportedLabelTemplateSchema.parse({
    title: "Archive B",
    label: { size: { width: 240, height: 96 }, dpmm: 8, printDirection: "left" },
    canvas: { version: "7.4.0", objects: [{ type: "Rect" }, { type: "Rect" }] },
    timestamp: 1002,
  });
  // Runtime fields from a library card must not reach the file.
  const records = [
    { ...first, id: "saved_label_1001_0_a", storageRaw: JSON.stringify(first) },
    { ...second, id: "saved_label_1002_0_b", storageRaw: JSON.stringify(second) },
  ];

  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:labels");
  const anchor = { download: "", href: "", click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal("document", { createElement: () => anchor });
  vi.useFakeTimers();

  const outcome = FileUtils.saveLabelsAsJson(records);

  expect(outcome).toEqual({ status: "downloaded" });
  expect(anchor.download).toMatch(/^labels_\d+\.json$/);
  expect(anchor.click).toHaveBeenCalledOnce();
  const [downloaded] = url.mock.calls[0];
  if (!(downloaded instanceof Blob)) throw new Error("Expected a downloadable JSON blob");
  const exported = JSON.parse(await downloaded.text());
  expect(exported.map((item: { title?: string }) => item.title)).toEqual(["Archive A", "Archive B"]);
  expect(exported[1].canvas.objects).toHaveLength(2);
  expect(exported[0].csv).toEqual(first.csv);
  expect(exported[0].fonts).toEqual(first.fonts);
  expect(exported[0].id).toBeUndefined();
  expect(exported[0].storageRaw).toBeUndefined();
});
