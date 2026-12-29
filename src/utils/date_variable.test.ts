// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Canvas, Rect, util, type FabricObject, type TMat2D } from "fabric";
import { configureFabric } from "$/defaults";
import type { ExportedLabelTemplate, FabricJson, LabelProps } from "$/types";
import { UndoRedo } from "$/utils/undo_redo";
import Barcode from "$/fabric-object/barcode";
import QRCode from "$/fabric-object/qrcode";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import {
  appendCalendarField,
  appendColumnField,
  canvasPreprocess,
  capturePrintTime,
  initializeTemplateColumns,
  preprocessString,
  printContent,
  rememberTextColumnBindings,
  savedColumnDecisions,
  textFieldParts,
  useTextDate,
} from "./canvas_preprocess";
import { calendarPlan, readCalendarFields } from "./calendar_fields";
import { dateTimeInitialFormats, dateTimeMenuLabels } from "./date_time_options";
import { CanvasUtils } from "./canvas_utils";
import { FileUtils } from "./file_utils";
import { isObjectLocked, setObjectLocked } from "./layer_utils";
import { textFieldLabels } from "$/locale/text_fields";

const fixed = new Date(2024, 4, 6, 7, 8, 9);
const calendarFormats = [
  ["date", "YYYY-MM-DD", "2024-05-06"],
  ["time", "HH:mm:ss", "07:08:09"],
  ["datetime", "YYYY-MM-DD HH:mm:ss", "2024-05-06 07:08:09"],
] as const;
const render = (object: { text: string; labelDeskCsvBindings?: unknown; labelDeskCsvFragments?: string; labelDeskDates?: unknown }) =>
  preprocessString(object.text, { dt: "CSV-ROW" }, object.labelDeskCsvBindings,
    object.labelDeskCsvFragments, capturePrintTime());

const objects = [
  ["text", () => new TextboxExt("A")],
  ["barcode", () => new Barcode({ text: "A", encoding: "CODE128B", height: 30 })],
  ["QR", () => new QRCode({ text: "A" })],
] as const;

beforeEach(() => {
  configureFabric();
  vi.spyOn(Date, "now").mockReturnValue(fixed.getTime());
  vi.stubGlobal("ImageData", class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: TMat2D = [1, 0, 0, 1, 0, 0];
    const stack: TMat2D[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: (...next: TMat2D) => { matrix = util.multiplyTransformMatrices(matrix, next); },
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({
        width: text.length * 8, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1,
      }),
      getImageData: () => new ImageData(new Uint8ClampedArray(this.width * this.height * 4), this.width, this.height),
    }, { get: (context, key) => Reflect.get(context, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("date-time menu calendar fields", () => {
  it("shares the ordered three-option menu, bilingual labels and initial formats", () => {
    for (const locale of ["zh_cn", "en"] as const) {
      const labels = dateTimeMenuLabels(locale);
      expect(labels.title).toMatch(/\S/);
      expect(labels.items.map(item => item.key)).toEqual(["date", "time", "datetime"]);
      expect(labels.items.every(item => item.label.trim().length > 0)).toBe(true);
      expect(labels.items.every(item => item.label === item.label.trim())).toBe(true);
    }
    expect(dateTimeInitialFormats).toEqual({
      date: "YYYY-MM-DD", time: "HH:mm:ss", datetime: "YYYY-MM-DD HH:mm:ss",
    });
    expect(Object.keys(dateTimeInitialFormats)).toEqual(dateTimeMenuLabels("zh_cn").items.map(item => item.key));
  });

  for (const [kind, make] of objects) {
    for (const [, format, expected] of calendarFormats) {
      it(`appends the ${format} menu field to ${kind} at the fixed insert time`, () => {
        const object = make();
        const token = appendCalendarField(object, "", format);
        expect(token).toBe("{date:1}");
        expect(object.text).toBe("A{date:1}");
        expect(object.text).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{2}:\d{2}:\d{2}/);
        const config = readCalendarFields(object.labelDeskDates)[token!];
        expect(config).toMatchObject({ mode: "fixed", date: "2024-05-06", time: "07:08:09", offset: "0", prefix: "", format });
        vi.mocked(Date.now).mockReturnValue(new Date(2027, 0, 1).getTime());
        expect(calendarPlan([object], capturePrintTime()).entries.map(entry => entry.value)).toEqual([expected]);
      });
    }

    it(`keeps two appended dates independent on ${kind}`, () => {
      const object = make();
      const first = appendCalendarField(object, "", "HH:mm:ss");
      const second = appendCalendarField(object, "", "YYYY-MM-DD HH:mm:ss");
      expect([first, second]).toEqual(["{date:1}", "{date:2}"]);
      expect(object.text).toBe("A{date:1}{date:2}");
      const fields = readCalendarFields(object.labelDeskDates);
      object.labelDeskDates = {
        ...fields,
        [first!]: { ...fields[first!], prefix: "A" },
        [second!]: { ...fields[second!], prefix: "B" },
      };
      expect(calendarPlan([object], capturePrintTime()).entries.map(entry => entry.value))
        .toEqual(["A07:08:09", "B2024-05-06 07:08:09"]);
    });
  }

  it("keeps a typed literal, an existing date variable, a CSV column named dt and calendar dates independent", () => {
    const box = new TextboxExt("旧");
    const clock = capturePrintTime();
    const first = appendCalendarField(box, "", "HH:mm:ss");
    const literalStart = box.text.length;
    box.set("text", box.text + "{dt}");
    rememberTextColumnBindings(box, new Set(), undefined, {
      typedRange: { start: literalStart, newEnd: box.text.length },
    });
    appendColumnField(box, "dt");
    const second = appendCalendarField(box, "", "YYYY-MM-DD");
    expect([first, second]).toEqual(["{date:1}", "{date:2}"]);
    const calendar = calendarPlan([box], clock).values.get(box);
    expect(printContent(box, box.text, { dt: "CSV-ROW" }, clock, 0, undefined, calendar))
      .toBe("旧07:08:09{dt}CSV-ROW2024-05-06");
    expect(preprocessString(box.text, { dt: "CSV-ROW" }, box.labelDeskCsvBindings,
      box.labelDeskCsvFragments, clock, undefined, undefined, calendar))
      .toBe("旧07:08:09{dt}CSV-ROW2024-05-06");
    const parts = textFieldParts(box, { row: { dt: "CSV-ROW" }, formatDate: clock });
    expect(parts.filter(part => part.column !== undefined).map(part => part.example)).toEqual(["CSV-ROW"]);
    expect(parts.filter(part => part.date)).toHaveLength(2);
    expect(parts.find(part => part.dateOption !== undefined)?.example).toBeUndefined();
  });

  it("does not change a locked or unsupported object", () => {
    const locked = new TextboxExt("A");
    setObjectLocked(locked, true);
    expect(isObjectLocked(locked)).toBe(true);
    expect(appendCalendarField(locked, "", "YYYY-MM-DD")).toBeUndefined();
    expect(locked.text).toBe("A");
    expect(locked.labelDeskDates).toBeUndefined();
    expect(locked.labelDeskCsvBindings).toBeUndefined();

    const rect = new Rect({ width: 20, height: 20 });
    expect(appendCalendarField(rect, "", "HH:mm:ss")).toBeUndefined();
  });

  it("leaves inline editing before appending to the committed text", async () => {
    const canvas = new Canvas();
    try {
      const box = new TextboxExt("A");
      canvas.add(box);
      canvas.setActiveObject(box);
      box.enterEditing();
      box.set("text", "typed");
      expect(box.isEditing).toBe(true);
      expect(appendCalendarField(box, "", "HH:mm:ss")).toBe("{date:1}");
      expect(box.isEditing).toBe(false);
      expect(box.text).toBe("typed{date:1}");
    } finally {
      await canvas.dispose();
    }
  });
});

describe("date variable persistence and preview", () => {
  it("keeps explicit date variables on all three object types through the file format and fixed-time preprocessing", async () => {
    const canvas = new Canvas();
    const reopened = new Canvas();
    try {
      const text = new TextboxExt("T");
      const barcode = new Barcode({ text: "B", encoding: "CODE128B", height: 30 });
      const qr = new QRCode({ text: "Q" });
      canvas.add(text, barcode, qr);
      const confirm = (object: TextboxExt | Barcode | QRCode, token: string) => {
        object.set("text", object.text + token);
        const start = object.text.length - token.length;
        rememberTextColumnBindings(object, new Set(), undefined, {
          typedRange: { start, newEnd: object.text.length },
        });
        useTextDate(object, start);
        expect(object.labelDeskCsvBindings).toBe("%" + token);
      };
      confirm(text, "{dt|YYYY-MM-DD}");
      confirm(barcode, "{dt|HH:mm:ss}");
      confirm(qr, "{dt}");

      const file = CanvasUtils.serializeCanvas(canvas);
      const saved = file.objects as unknown as Array<Record<string, unknown>>;
      expect(saved.map((object) => object.text))
        .toEqual(["T{dt|YYYY-MM-DD}", "B{dt|HH:mm:ss}", "Q{dt}"]);
      expect(saved.every((object) => typeof object.labelDeskCsvBindings === "string")).toBe(true);

      await FileUtils.loadCanvasState(reopened, file);
      expect(savedColumnDecisions(reopened)).toEqual({ pending: [], requiresCsv: false });
      canvasPreprocess(reopened, { dt: "CSV-ROW" });
      expect(reopened.getObjects().map((object) => (object as FabricObject & { text: string }).text))
        .toEqual(["T2024-05-06", "B07:08:09", "Q2024-05-06 07:08:09"]);
    } finally {
      await canvas.dispose();
      await reopened.dispose();
    }
  });

  it("freezes new dates across preview, reprint and reload alongside a print-time field", async () => {
    const source = new Canvas();
    const reopened = new Canvas();
    try {
      vi.mocked(Date.now).mockReturnValue(new Date(2026, 11, 31, 17).getTime());
      const box = new TextboxExt("");
      source.add(box);
      for (const format of ["YYYY-MM-DD HH:mm:ss", "HHmm", "HHmmss", "YYYYMMDDHHmmss"]) {
        appendCalendarField(box, "", format);
      }
      readCalendarFields(box.labelDeskDates)["{date:4}"].mode = "current";
      const saved = CanvasUtils.serializeCanvas(source);
      const at = (day: number, hour: number, minute: number) => {
        vi.mocked(Date.now).mockReturnValue(new Date(2026, 11, day, hour, minute).getTime());
        return capturePrintTime();
      };
      const preview = at(31, 17, 42);
      const reprint = at(31, 18, 0);
      const nextDay = at(32, 8, 5);
      await FileUtils.loadCanvasState(reopened, saved);
      for (const [time, dynamic] of [[preview, "20261231174200"], [reprint, "20261231180000"],
        [nextDay, "20270101080500"]] as const) {
        const result = calendarPlan(reopened.getObjects(), time);
        expect(result.entries.map(e => e.value)).toEqual(["2026-12-31 17:00:00", "1700", "170000", dynamic]);
        const item = reopened.item(0) as TextboxExt;
        expect(printContent(item, item.text, undefined, time, 0, undefined, result.values.get(item)))
          .toBe("2026-12-31 17:00:001700170000" + dynamic);
      }
    } finally {
      await source.dispose();
      await reopened.dispose();
    }
  });

  it("keeps all three menu calendar formats through save, reopen and fixed-time preprocessing", async () => {
    const canvas = new Canvas();
    const reopened = new Canvas();
    try {
      const text = new TextboxExt("T");
      const barcode = new Barcode({ text: "B", encoding: "CODE128B", height: 30 });
      const qr = new QRCode({ text: "Q" });
      canvas.add(text, barcode, qr);
      expect(appendCalendarField(text, "", "YYYY-MM-DD")).toBe("{date:1}");
      expect(appendCalendarField(barcode, "", "HH:mm:ss")).toBe("{date:1}");
      expect(appendCalendarField(qr, "", "YYYY-MM-DD HH:mm:ss")).toBe("{date:1}");

      const file = CanvasUtils.serializeCanvas(canvas);
      const saved = file.objects as unknown as Array<Record<string, unknown>>;
      expect(saved.map((object) => object.text)).toEqual(["T{date:1}", "B{date:1}", "Q{date:1}"]);
      expect(saved.every((object) => object.labelDeskDates !== undefined)).toBe(true);

      await FileUtils.loadCanvasState(reopened, file);
      expect(savedColumnDecisions(reopened)).toEqual({ pending: [], requiresCsv: false });
      canvasPreprocess(reopened, {});
      expect(reopened.getObjects().map((object) => (object as FabricObject & { text: string }).text))
        .toEqual(["T2024-05-06", "B07:08:09", "Q2024-05-06 07:08:09"]);
    } finally {
      await canvas.dispose();
      await reopened.dispose();
    }
  });

  it("keeps explicitly chosen offset dates on text, barcode and QR through save, reopen and preprocessing", async () => {
    vi.mocked(Date.now).mockReturnValue(new Date(2028, 0, 31, 23, 59, 30).getTime());
    const canvas = new Canvas();
    const reopened = new Canvas();
    try {
      const text = new TextboxExt("T");
      const barcode = new Barcode({ text: "B", encoding: "CODE128B", height: 30 });
      const qr = new QRCode({ text: "Q" });
      canvas.add(text, barcode, qr);
      // The existing text, barcode and QR inputs all write the token verbatim.
      text.set("text", "T{dt+1M|YYYY-MM-DD}");
      rememberTextColumnBindings(text, new Set(), undefined, {
        typedRange: { start: 1, newEnd: text.text.length },
      });
      const option = textFieldParts(text).find(part => part.dateOption !== undefined);
      expect(option).toBeDefined();
      useTextDate(text, option!.dateOption!);
      barcode.set("text", "B{dt-1d|MM/DD}");
      useTextDate(barcode, 1);
      qr.set("text", "Q{dt+45s|HH:mm:ss}");
      useTextDate(qr, 1);

      const file = CanvasUtils.serializeCanvas(canvas);
      const saved = file.objects as unknown as Array<Record<string, unknown>>;
      expect(saved.map((object) => object.text))
        .toEqual(["T{dt+1M|YYYY-MM-DD}", "B{dt-1d|MM/DD}", "Q{dt+45s|HH:mm:ss}"]);
      expect(saved.every((object) => typeof object.labelDeskCsvBindings === "string")).toBe(true);

      await FileUtils.loadCanvasState(reopened, file);
      expect(savedColumnDecisions(reopened)).toEqual({ pending: [], requiresCsv: false });
      canvasPreprocess(reopened, { dt: "CSV-ROW" });
      expect(reopened.getObjects().map((object) => (object as FabricObject & { text: string }).text))
        .toEqual(["T2028-02-29", "B01/30", "Q00:00:15"]);
    } finally {
      await canvas.dispose();
      await reopened.dispose();
    }
  });

  it("keeps the reviewed version 2 QR text literal when the file has no binding", async () => {
    vi.mocked(Date.now).mockReturnValue(new Date(2028, 0, 31, 23, 59, 30).getTime());
    const canvas = new Canvas();
    const reopened = new Canvas();
    try {
      const qr = new QRCode({ text: "Q{dt+1d|YYYY-MM-DD}" });
      canvas.add(qr);
      const file = CanvasUtils.serializeCanvas(canvas);
      expect((file.objects as unknown as Array<Record<string, unknown>>)[0].labelDeskCsvBindings).toBeUndefined();

      await FileUtils.loadCanvasState(reopened, file);
      initializeTemplateColumns(reopened, 2, false);
      expect(savedColumnDecisions(reopened)).toEqual({ pending: [], requiresCsv: false });
      canvasPreprocess(reopened, {});
      expect((reopened.getObjects()[0] as FabricObject & { text: string }).text).toBe("Q{dt+1d|YYYY-MM-DD}");
    } finally {
      await canvas.dispose();
      await reopened.dispose();
    }
  });

  it("keeps typed offset tokens literal through save and reopen until they are explicitly used", async () => {
    vi.mocked(Date.now).mockReturnValue(new Date(2028, 0, 31, 23, 59, 30).getTime());
    const canvas = new Canvas();
    const reopened = new Canvas();
    try {
      const text = new TextboxExt("T");
      const barcode = new Barcode({ text: "B", encoding: "CODE128B", height: 30 });
      const qr = new QRCode({ text: "Q" });
      canvas.add(text, barcode, qr);
      text.set("text", "T{dt+1M|YYYY-MM-DD}");
      rememberTextColumnBindings(text, new Set(), undefined, {
        typedRange: { start: 1, newEnd: text.text.length },
      });
      barcode.set("text", "B{dt-1d|MM/DD}");
      qr.set("text", "Q{dt+45s|HH:mm:ss}");

      const file = CanvasUtils.serializeCanvas(canvas);
      await FileUtils.loadCanvasState(reopened, file);
      expect(savedColumnDecisions(reopened)).toEqual({ pending: [], requiresCsv: false });
      canvasPreprocess(reopened, { dt: "CSV-ROW" });
      expect(reopened.getObjects().map((object) => (object as FabricObject & { text: string }).text))
        .toEqual(["T{dt+1M|YYYY-MM-DD}", "B{dt-1d|MM/DD}", "Q{dt+45s|HH:mm:ss}"]);
    } finally {
      await canvas.dispose();
      await reopened.dispose();
    }
  });
});

describe("editing a confirmed offset date", () => {
  for (const [kind, make] of objects) {
    it(`keeps a digit edit inside the confirmed date on ${kind}`, () => {
      vi.mocked(Date.now).mockReturnValue(new Date(2028, 0, 31, 23, 59, 30).getTime());
      const object = make();
      object.set("text", "X{dt+1d|YYYY-MM-DD}");
      rememberTextColumnBindings(object, new Set(), undefined, {
        typedRange: { start: 1, newEnd: object.text.length },
      });
      expect(useTextDate(object, 1)).toBeUndefined();
      expect(object.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
      expect(render(object)).toBe("X2028-02-01");

      object.set("text", "X{dt+2d|YYYY-MM-DD}");
      rememberTextColumnBindings(object, new Set(), undefined, { selection: [5, 6], caret: 6 });
      expect(object.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
      expect(render(object)).toBe("X2028-02-02");
    });
  }

  it("keeps the edited date through JSON reopen and the shared undo/redo snapshots", async () => {
    vi.mocked(Date.now).mockReturnValue(new Date(2028, 0, 31, 23, 59, 30).getTime());
    const canvas = new Canvas();
    try {
      const qr = new QRCode({ text: "Q{dt+1d|YYYY-MM-DD}" });
      canvas.add(qr);
      rememberTextColumnBindings(qr, new Set(), undefined, { typedRange: { start: 1, newEnd: qr.text.length } });
      useTextDate(qr, 1);

      const undo = new UndoRedo();
      const props: LabelProps = { printDirection: "left", dpmm: 8, size: { width: 720, height: 360 } };
      undo.push(canvas, props);
      qr.set("text", "Q{dt+2d|YYYY-MM-DD}");
      rememberTextColumnBindings(qr, new Set(), undefined, { selection: [5, 6], caret: 6 });
      undo.push(canvas, props);

      const file = CanvasUtils.serializeCanvas(canvas);
      expect((file.objects as unknown as Array<Record<string, unknown>>)[0].labelDeskCsvBindings)
        .toBe("%{dt+2d|YYYY-MM-DD}");

      const read = async (state: FabricJson) => {
        const reopened = new Canvas();
        try {
          await FileUtils.loadCanvasState(reopened, state);
          expect(savedColumnDecisions(reopened)).toEqual({ pending: [], requiresCsv: false });
          canvasPreprocess(reopened, {});
          return (reopened.getObjects()[0] as FabricObject & { text: string }).text;
        } finally {
          await reopened.dispose();
        }
      };

      expect(await read(file)).toBe("Q2028-02-02");
      let restored: ExportedLabelTemplate | undefined;
      undo.onLabelUpdate = async template => { restored = template; };
      await undo.undo();
      expect(restored).toBeDefined();
      expect(await read(restored!.canvas)).toBe("Q2028-02-01");
      await undo.redo();
      expect(await read(restored!.canvas)).toBe("Q2028-02-02");
    } finally {
      await canvas.dispose();
    }
  });
});

it("removes only the addressed calendar field across styled text, CRLF, spaces, separators and a CSV column", async () => {
  const { removeCalendarField } = await import("./canvas_preprocess");
  const box = new TextboxExt("检验 🧰\r\n  ");
  appendColumnField(box, "lot");
  const first = appendCalendarField(box, "", "YYYYMMDD")!;
  const id = readCalendarFields(box.labelDeskDates)[first].id;
  const second = appendCalendarField(box, id, "YYYYMMDD")!;
  box.set("text", box.text + " /  A \nB");
  rememberTextColumnBindings(box, new Set(["lot"]));
  const offset = box.text.split("\n")[1].indexOf("A");
  box.set("styles", { 0: { 0: { fontSize: 24 } }, 1: { [offset]: { fontWeight: "bold" } }, 2: { 0: { underline: true } } });
  const entries = calendarPlan([box], capturePrintTime()).entries;
  expect(entries.map(e => e.token)).toEqual([first, second]);
  expect(removeCalendarField(box, entries[1])).toBe(true);
  expect(box.text).toBe("检验 🧰\r\n  {lot}{date:1} /  A \nB");
  expect(box.styles[0][0].fontSize).toBe(24);
  expect(box.styles[1][offset - second.length]?.fontWeight).toBe("bold");
  expect(box.styles[2][0].underline).toBe(true);
  expect(printContent(box, box.text, { lot: "M1" }, capturePrintTime(), 0, undefined,
    calendarPlan([box], capturePrintTime()).values.get(box))).toBe("检验 🧰\r\n  M120240506 /  A \nB");
});
