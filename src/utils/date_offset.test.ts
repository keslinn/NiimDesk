import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextboxExt } from "$/fabric-object/textbox-ext";
import {
  capturePrintTime, extractVariableKeys, initializeTemplateColumns, preprocessString,
  rememberCanvasColumnBindings, rememberTextColumnBindings, replayTextContentEdits,
  resolveColumnChoice, savedColumnDecisions, textFieldParts, useTextDate, type TextContentStep,
} from "./canvas_preprocess";

// Local wall time at a month end, matching NiimBlue's original Day.js example.
const fixed = new Date(2028, 0, 31, 23, 59, 30);
const at = (date: Date) => vi.mocked(Date.now).mockReturnValue(date.getTime());
// Binding helpers only need the text object's prototype; constructing a real
// Fabric text box would measure glyphs against a canvas the unit test lacks.
const makeBox = (text: string) => Object.assign(Object.create(TextboxExt.prototype), { text }) as TextboxExt;

// Date tokens require an explicit per-occurrence date decision. These tests
// exercise the original offset grammar, so mark each source as a date.
const asDate = (input: string) => {
  const counts = new Map<string, number>();
  for (const match of input.matchAll(/\{[^{}]+\}/g)) {
    counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  }
  let bindings = "";
  for (const [source, count] of counts) bindings += "%".repeat(count) + source;
  return preprocessString(input, undefined, bindings);
};

const canvasOf = (objects: TextboxExt[]) => ({ getObjects: () => objects }) as unknown as Parameters<typeof initializeTemplateColumns>[0];
const renderBox = (box: TextboxExt, variables?: Record<string, string>) =>
  preprocessString(box.text, variables, box.labelDeskCsvBindings, box.labelDeskCsvFragments);
const confirmDate = (box: TextboxExt, start = 1) => {
  const option = textFieldParts(box).find(part => part.dateOption !== undefined);
  expect(option).toBeDefined();
  useTextDate(box, option!.dateOption ?? start);
};

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(fixed.getTime());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("built-in date offsets", () => {
  it("evaluates calendar offsets from one local print-time snapshot", () => {
    expect(asDate("{dt+1M|YYYY-MM-DD} {dt+45s|HH:mm:ss}")).toBe("2028-02-29 00:00:15");
  });

  it.each([
    ["+1y", "2029-01-31 23:59:30"],
    ["-1y", "2027-01-31 23:59:30"],
    ["+1M", "2028-02-29 23:59:30"],
    ["-1M", "2027-12-31 23:59:30"],
    ["+1w", "2028-02-07 23:59:30"],
    ["-1w", "2028-01-24 23:59:30"],
    ["+1d", "2028-02-01 23:59:30"],
    ["-1d", "2028-01-30 23:59:30"],
    ["+1h", "2028-02-01 00:59:30"],
    ["-1h", "2028-01-31 22:59:30"],
    ["+1m", "2028-02-01 00:00:30"],
    ["-1m", "2028-01-31 23:58:30"],
    ["+1s", "2028-01-31 23:59:31"],
    ["-1s", "2028-01-31 23:59:29"],
  ])("applies %s to the captured time", (offset, expected) => {
    expect(asDate(`A{dt${offset}}`)).toBe("A" + expected);
  });

  it("uses the requested custom format and the default date-time format", () => {
    expect(asDate("{dt+1d|YYYY/MM/DD HH:mm}")).toBe("2028/02/01 23:59");
    expect(asDate("{dt-2d|YYYY年MM月DD日}")).toBe("2028年01月29日");
    expect(asDate("{dt+1d}")).toBe("2028-02-01 23:59:30");
    expect(asDate("{ dt+1M | YYYY-MM-DD }")).toBe("2028-02-29");
    // The built-in buttons keep the original non-offset identifier grammar.
    expect(preprocessString("{dt|YYYY-MM-DD}")).toBe("2028-01-31");
  });

  it("clamps month and year boundaries to the target month's last day", () => {
    at(new Date(2027, 0, 31, 12));
    expect(asDate("{dt+1M|YYYY-MM-DD}")).toBe("2027-02-28");
    at(new Date(2028, 2, 31, 12));
    expect(asDate("{dt-1M|YYYY-MM-DD}")).toBe("2028-02-29");
    at(new Date(2028, 1, 29, 12));
    expect(asDate("{dt+1y|YYYY-MM-DD}")).toBe("2029-02-28");
  });

  it("applies each token to the same captured time instead of chaining", () => {
    expect(asDate("{dt+1M|YYYY-MM-DD}/{dt+2M|YYYY-MM-DD}/{dt+1M|YYYY-MM-DD}"))
      .toBe("2028-02-29/2028-03-31/2028-02-29");
  });

  it("leaves unsupported or ordinary brace text as written", () => {
    expect(preprocessString("{dt+1x}")).toBe("{dt+1x}");
    expect(preprocessString("{dt +1d}")).toBe("{dt +1d}");
    expect(preprocessString("{dt+1d|YYYY-MM-DD}")).toBe("{dt+1d|YYYY-MM-DD}");
    expect(preprocessString("普通 {dt+1d 文本")).toBe("普通 {dt+1d 文本");
  });

  it("keeps the captured local offset when an offset is applied", () => {
    const format = capturePrintTime();
    expect(format("YYYY-MM-DD HH:mm:ss Z", { value: 45, unit: "second" }))
      .toBe("2028-02-01 00:00:15 " + format("Z"));
  });

  it("uses the offset in force at the shifted date, not the captured winter offset", () => {
    const previous = process.env.TZ;
    process.env.TZ = "Europe/Paris";
    try {
      at(new Date(2028, 0, 31, 12, 0, 0));
      expect(preprocessString("{dt+6M|YYYY-MM-DD HH:mm Z}", undefined, "%{dt+6M|YYYY-MM-DD HH:mm Z}"))
        .toBe("2028-07-31 12:00 +02:00");
      // No-offset formats keep the A08 snapshot offset.
      expect(preprocessString("{dt|YYYY-MM-DD HH:mm Z}", undefined, "%{dt|YYYY-MM-DD HH:mm Z}"))
        .toBe("2028-01-31 12:00 +01:00");
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});

describe("offset tokens and stored CSV decisions", () => {
  it("keeps a typed offset literal until the employee chooses the date meaning", () => {
    const box = makeBox("A{dt+1M|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set());
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(preprocessString(box.text, {}, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("A{dt+1M|YYYY-MM-DD}");
    const option = textFieldParts(box).find(part => part.dateOption !== undefined);
    expect(option?.text).toBe("{dt+1M|YYYY-MM-DD}");
    useTextDate(box, option!.dateOption!);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1M|YYYY-MM-DD}");
    expect(preprocessString(box.text, {}, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("A2028-02-29");
    expect(textFieldParts(box).find(part => part.date)?.text).toBe("{dt+1M|YYYY-MM-DD}");
  });

  it("keeps a version 2 unbound offset token literal, including the reviewed QR sample", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    const canvas = canvasOf([box]);
    initializeTemplateColumns(canvas, 2, false);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(savedColumnDecisions(canvas)).toEqual({ pending: [], requiresCsv: false });
    expect(preprocessString(box.text, {}, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("Q{dt+1d|YYYY-MM-DD}");
    // The same text can still become a date through the shared employee entry.
    const option = textFieldParts(box).find(part => part.dateOption !== undefined);
    useTextDate(box, option!.dateOption!);
    expect(preprocessString(box.text, {}, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("Q2028-02-01");
  });

  it("keeps a version 2 offset-shaped token bound to a known same-name CSV column", () => {
    const box = makeBox("{dt+1d}");
    initializeTemplateColumns(canvasOf([box]), 2, false);
    rememberTextColumnBindings(box, new Set(["dt+1d"]));
    expect(preprocessString(box.text, { "dt+1d": "ROW" }, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("ROW");
  });

  it("asks before a versionless offset-shaped token prints and keeps every meaning", () => {
    const token = "{dt+1d}";
    const pending = (box: TextboxExt) => {
      const canvas = canvasOf([box]);
      initializeTemplateColumns(canvas, "unversioned", false);
      return savedColumnDecisions(canvas).pending[0];
    };

    const dateBox = makeBox(token);
    const dateChoice = pending(dateBox);
    expect(dateChoice.date).toBe(true);
    expect(dateChoice.columns).toEqual(["dt+1d"]);
    expect(resolveColumnChoice(dateChoice, "date")).toBe(true);
    expect(preprocessString(dateBox.text, { "dt+1d": "ROW" }, dateBox.labelDeskCsvBindings, dateBox.labelDeskCsvFragments))
      .toBe("2028-02-01 23:59:30");

    const literalBox = makeBox(token);
    expect(resolveColumnChoice(pending(literalBox), "literal")).toBe(true);
    expect(preprocessString(literalBox.text, { "dt+1d": "ROW" }, literalBox.labelDeskCsvBindings, literalBox.labelDeskCsvFragments))
      .toBe(token);

    const columnBox = makeBox(token);
    expect(resolveColumnChoice(pending(columnBox), { column: "dt+1d" })).toBe(true);
    expect(preprocessString(columnBox.text, { "dt+1d": "ROW" }, columnBox.labelDeskCsvBindings, columnBox.labelDeskCsvFragments))
      .toBe("ROW");

    // A raw token can also have matched a CSV header equal to the whole body.
    const formatted = makeBox("{dt+1d|YYYY-MM-DD}");
    const formattedChoice = pending(formatted);
    expect(formattedChoice.columns).toEqual(["dt+1d", "dt+1d|YYYY-MM-DD"]);
    expect(resolveColumnChoice(formattedChoice, { column: "dt+1d|YYYY-MM-DD" })).toBe(true);
    expect(preprocessString(formatted.text, { "dt+1d|YYYY-MM-DD": "ROW" },
      formatted.labelDeskCsvBindings, formatted.labelDeskCsvFragments)).toBe("ROW");
  });

  it("keeps exact and normalized same-name CSV column bindings", () => {
    const exact = "{dt+1d}";
    const row = { "dt+1d": "ROW" };
    expect(preprocessString(exact, row, "=" + exact)).toBe("ROW");
    expect(preprocessString(exact, row, [[exact, "dt+1d"]])).toBe("ROW");
    const normalized = "{ dt+1d }";
    expect(preprocessString(normalized, row, "~" + normalized)).toBe("ROW");
    expect(preprocessString(normalized, row, [[normalized, "dt+1d"]])).toBe("ROW");
  });

  it("keeps an explicit literal decision and its source text", () => {
    const token = "{dt+1d}";
    expect(preprocessString(token, { "dt+1d": "ROW" }, "!" + token)).toBe(token);
  });

  it("keeps an explicit date decision for an offset token", () => {
    const token = "{dt+1d}";
    expect(preprocessString(token, { "dt+1d": "ROW", dt: "CSV-DT" }, "%" + token))
      .toBe("2028-02-01 23:59:30");
  });

  it("requires CSV only for a stored or known column, not for an unbound offset literal", () => {
    const exact = "{dt+1d}";
    expect(extractVariableKeys(exact, new Set(), "=" + exact, false)).toEqual(["dt+1d"]);
    expect(extractVariableKeys("{dt+1d|YYYY-MM-DD}", new Set(), undefined, false)).toEqual([]);
    expect(extractVariableKeys("{dt+1d|YYYY-MM-DD}", new Set(["dt+1d"]), undefined, false)).toEqual(["dt+1d"]);
    expect(extractVariableKeys("{dt+1d|YYYY-MM-DD}", new Set(), undefined, true)).toEqual([]);
  });

  it("offers the existing date choice for a pending same-name offset token", () => {
    const token = "{dt+1d}";
    const box = makeBox(token);
    box.labelDeskCsvBindings = "?" + token;
    const canvas = { getObjects: () => [box] } as unknown as Parameters<typeof savedColumnDecisions>[0];
    const [choice] = savedColumnDecisions(canvas).pending;
    expect(choice.date).toBe(true);
    expect(resolveColumnChoice(choice, "date")).toBe(true);
    expect(preprocessString(box.text, { "dt+1d": "ROW" }, box.labelDeskCsvBindings, box.labelDeskCsvFragments))
      .toBe("2028-02-01 23:59:30");
  });
});

describe("editing a confirmed offset date", () => {
  it("keeps the date when a digit inside its value is replaced", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);
    expect(renderBox(box)).toBe("Q2028-02-01");

    box.set("text", "Q{dt+2d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { selection: [5, 6], caret: 6 });
    // The shared commit path must keep the replayed decision too.
    initializeTemplateColumns(canvasOf([box]), undefined, false);
    rememberCanvasColumnBindings(canvasOf([box]), new Set());
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-02");
    expect(textFieldParts(box).find(part => part.date)?.text).toBe("{dt+2d|YYYY-MM-DD}");
    expect(textFieldParts(box).find(part => part.dateOption !== undefined)).toBeUndefined();
  });

  it("applies more than one typed digit to the same date", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    box.set("text", "Q{dt+12d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { selection: [6, 6], caret: 7 });
    expect(renderBox(box)).toBe("Q2028-02-12");
  });

  it("keeps the date through a common parameter change inside the token", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    box.set("text", "Q{dt+1w|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { selection: [6, 7], caret: 7 });
    expect(renderBox(box)).toBe("Q2028-02-07");
  });

  it("keeps one date decision while an adjacent CSV field stays bound", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}{sku}");
    box.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}={sku}";
    rememberTextColumnBindings(box, new Set(["sku"]));
    // Replacing one digit with two shifts the following CSV field.
    box.set("text", "Q{dt+12d|YYYY-MM-DD}{sku}");
    rememberTextColumnBindings(box, new Set(["sku"]), undefined, { selection: [5, 6], caret: 7 });
    expect(renderBox(box, { sku: "ROW" })).toBe("Q2028-02-12ROW");
    expect(box.labelDeskCsvBindings).toContain("%{dt+12d|YYYY-MM-DD}");
    expect(box.labelDeskCsvBindings).toContain("={sku}");
  });

  it("keeps two adjacent date decisions independent while one value changes", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}{dt+1d|YYYY-MM-DD}");
    box.labelDeskCsvBindings = "%%{dt+1d|YYYY-MM-DD}";
    rememberTextColumnBindings(box, new Set());
    box.set("text", "Q{dt+2d|YYYY-MM-DD}{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { selection: [5, 6], caret: 6 });
    expect(renderBox(box)).toBe("Q2028-02-022028-02-01");
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}%{dt+1d|YYYY-MM-DD}");
  });

  it("does not turn an explicitly literal offset token into a date", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    box.labelDeskCsvBindings = "!{dt+1d|YYYY-MM-DD}";
    rememberTextColumnBindings(box, new Set());
    expect(renderBox(box)).toBe("Q{dt+1d|YYYY-MM-DD}");

    box.set("text", "Q{dt+2d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { selection: [5, 6], caret: 6 });
    expect(renderBox(box)).toBe("Q{dt+2d|YYYY-MM-DD}");
  });

  it("drops the date when the whole token is replaced with a same-shaped value", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    box.set("text", "Q{dt+2d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { selection: [1, 19], caret: 19 });
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(box)).toBe("Q{dt+2d|YYYY-MM-DD}");
  });

  it("drops the date when the token is deleted and the replacement is retyped", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    replayTextContentEdits(box, [
      { text: "Q", edit: { selection: [1, 19], caret: 1 } },
      { text: "Q{dt+2d|YYYY-MM-DD}", edit: { selection: [1, 1], caret: 19 } },
    ]);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(box)).toBe("Q{dt+2d|YYYY-MM-DD}");
  });

  it("keeps a token newly typed into the content field literal until chosen", () => {
    const box = makeBox("Q");
    replayTextContentEdits(box, [
      { text: "Q{dt+1d|YYYY-MM-DD}", edit: { selection: [1, 1], caret: 19 } },
    ]);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(textFieldParts(box).find(part => part.dateOption !== undefined)?.text).toBe("{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q{dt+1d|YYYY-MM-DD}");

    confirmDate(box);
    expect(renderBox(box)).toBe("Q2028-02-01");
  });

  it("applies a multi-step value edit from the content textarea to the date", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    replayTextContentEdits(box, [
      { text: "Q{dt+d|YYYY-MM-DD}", edit: { selection: [5, 6], caret: 5 } },
      { text: "Q{dt+2d|YYYY-MM-DD}", edit: { selection: [5, 5], caret: 6 } },
    ]);
    expect(renderBox(box)).toBe("Q2028-02-02");
  });

  it("keeps the date when Backspace deletes one digit at a collapsed caret", () => {
    const box = makeBox("Q{dt+12d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);
    expect(renderBox(box)).toBe("Q2028-02-12");

    // The browser reports the caret before the key and the text after it.
    replayTextContentEdits(box, [
      { text: "Q{dt+1d|YYYY-MM-DD}", edit: { selection: [7, 7], caret: 6 } },
    ]);
    expect(renderBox(box)).toBe("Q2028-02-01");
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
  });

  it("keeps the date when forward Delete removes one digit at a collapsed caret", () => {
    const box = makeBox("Q{dt+12d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);
    expect(renderBox(box)).toBe("Q2028-02-12");

    replayTextContentEdits(box, [
      { text: "Q{dt+2d|YYYY-MM-DD}", edit: { selection: [5, 5], caret: 5 } },
    ]);
    expect(renderBox(box)).toBe("Q2028-02-02");
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
  });
});

describe("native undo in a content textarea", () => {
  const date1 = "Q{dt+1d|YYYY-MM-DD}";
  const date2 = "Q{dt+2d|YYYY-MM-DD}";
  const confirmed = () => {
    const box = makeBox(date1);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);
    return box;
  };
  // Chromium reports the ordinary input's selection before the key and a
  // collapsed selection after it, but Undo carries only the restored value.
  const typed = (text: string) => ({ text, edit: { selection: [5, 6] as const, caret: 6 }, inputType: "insertText" });
  const inserted = (text: string) => ({ text, edit: { selection: [5, 5] as const, caret: 6 }, inputType: "insertText" });
  const whole = (text: string) => ({ text, edit: { selection: [1, 19] as const, caret: 19 }, inputType: "insertText" });
  const undo = (text: string) => ({ text, edit: { selection: [6, 6] as const, caret: 6 }, inputType: "historyUndo" });
  const redo = (text: string) => ({ text, edit: { selection: [5, 6] as const, caret: 6 }, inputType: "historyRedo" });

  it("restores the confirmed date through native undo and redo of one digit", () => {
    const box = confirmed();
    expect(renderBox(box)).toBe("Q2028-02-01");

    replayTextContentEdits(box, [typed(date2), undo(date1), redo(date2)]);
    expect(box.text).toBe(date2);
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-02");
  });

  it("commits the pre-edit date when the field is undone without redo", () => {
    const box = confirmed();
    replayTextContentEdits(box, [typed(date2), undo(date1)]);
    expect(box.text).toBe(date1);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-01");
  });

  it("restores the date through native undo after a blur commit and refocus", () => {
    const box = confirmed();
    replayTextContentEdits(box, [typed(date2)]);
    expect(renderBox(box)).toBe("Q2028-02-02");

    // The same field on the same object keeps the browser transaction, so the
    // next focus session only sees the restored value.
    replayTextContentEdits(box, [undo(date1)]);
    expect(renderBox(box)).toBe("Q2028-02-01");
    replayTextContentEdits(box, [redo(date2)]);
    expect(renderBox(box)).toBe("Q2028-02-02");
  });

  it("keeps a literal offset literal through native undo and redo", () => {
    const box = makeBox(date1);
    box.labelDeskCsvBindings = "!{dt+1d|YYYY-MM-DD}";
    rememberTextColumnBindings(box, new Set());
    replayTextContentEdits(box, [typed(date2), undo(date1)]);
    // Undo restores the explicit literal decision of that earlier value.
    expect(box.labelDeskCsvBindings).toBe("!{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe(date1);

    replayTextContentEdits(box, [redo(date2)]);
    expect(renderBox(box)).toBe(date2);
  });

  it("keeps an adjacent CSV field and its date decision through native undo", () => {
    const box = makeBox("Q{dt+1d|YYYY-MM-DD}{sku}");
    box.labelDeskCsvBindings = "%{dt+1d|YYYY-MM-DD}={sku}";
    rememberTextColumnBindings(box, new Set(["sku"]));
    const edited = "Q{dt+2d|YYYY-MM-DD}{sku}";
    replayTextContentEdits(box, [typed(edited), undo(box.text)]);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}={sku}");
    expect(renderBox(box, { sku: "ROW" })).toBe("Q2028-02-01ROW");
  });

  it("restores equal-looking text by its own history position, not by string equality", () => {
    const box = confirmed();
    // Replace and retype the whole token: the same final text is literal now.
    replayTextContentEdits(box, [whole(date2), whole(date1)]);
    expect(renderBox(box)).toBe(date1);
    expect(box.labelDeskCsvBindings).toBeUndefined();

    replayTextContentEdits(box, [undo(date2), undo(date1)]);
    expect(renderBox(box)).toBe("Q2028-02-01");
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");

    replayTextContentEdits(box, [redo(date2), redo(date1)]);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(box)).toBe(date1);
  });

  it("follows a browser-grouped undo and redo to the recorded group boundaries", () => {
    const box = confirmed();
    const two = "Q{dt+12d|YYYY-MM-DD}";
    // Two input events can share one native undo transaction.
    replayTextContentEdits(box, [typed(date2), inserted(two), undo(date1)]);
    expect(renderBox(box)).toBe("Q2028-02-01");
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");

    replayTextContentEdits(box, [redo(two)]);
    expect(box.labelDeskCsvBindings).toBe("%{dt+12d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-12");
  });

  // Replacing the whole confirmed date one key at a time passes back through
  // the same text before the extra final key. The browser still groups the
  // retype as one transaction, so its restored selection points at the date.
  const groupedRetype = (suffix = "X") => {
    const box = confirmed();
    const retyped = date2.slice(1) + suffix;
    const steps: TextContentStep[] = [
      { text: date2, edit: { selection: [5, 6], caret: 6 }, inputType: "insertText", after: [6, 6] },
    ];
    for (let i = 0; i < retyped.length; i++) {
      steps.push({
        text: "Q" + retyped.slice(0, i + 1),
        edit: { selection: i === 0 ? [1, 19] : [i + 1, i + 1], caret: i + 2 },
        inputType: "insertText",
        after: [i + 2, i + 2],
      });
    }
    return { box, steps, final: date2 + suffix };
  };
  const undoGroup = { text: date2, edit: { selection: [20, 20] as const, caret: 19 }, inputType: "historyUndo", after: [1, 19] as const };
  const redoGroup = { text: date2 + "X", edit: { selection: [1, 19] as const, caret: 20 }, inputType: "historyRedo", after: [20, 20] as const };

  it("restores a grouped retype's date on Undo and its literal text on Redo", () => {
    const undone = groupedRetype();
    // One Undo restores the date with the selection that was replaced, not
    // the equal-looking value mid-group.
    undone.steps.push(undoGroup);
    replayTextContentEdits(undone.box, undone.steps);
    expect(undone.box.text).toBe(date2);
    expect(undone.box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
    expect(renderBox(undone.box)).toBe("Q2028-02-02");

    const redone = groupedRetype();
    redone.steps.push(undoGroup, redoGroup);
    replayTextContentEdits(redone.box, redone.steps);
    expect(redone.box.text).toBe(redone.final);
    expect(redone.box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(redone.box)).toBe(redone.final);
  });

  it("restores the date through a grouped retype that ends on the same text", () => {
    // Without the extra key, the retype's final input and the digit edit share
    // the same characters. Only the browser's restored selection tells the
    // grouped transaction's start from its equal-looking end.
    const undoGrouped = { text: date2, edit: { selection: [19, 19] as const, caret: 19 }, inputType: "historyUndo", after: [1, 19] as const };
    const redoGrouped = { text: date2, edit: { selection: [1, 19] as const, caret: 19 }, inputType: "historyRedo", after: [19, 19] as const };
    const undone = groupedRetype("");
    undone.steps.push(undoGrouped);
    replayTextContentEdits(undone.box, undone.steps);
    expect(undone.box.text).toBe(date2);
    expect(undone.box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
    expect(renderBox(undone.box)).toBe("Q2028-02-02");

    const redone = groupedRetype("");
    redone.steps.push(undoGrouped, redoGrouped);
    replayTextContentEdits(redone.box, redone.steps);
    expect(redone.box.text).toBe(date2);
    expect(redone.box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(redone.box)).toBe(date2);
  });

  it("reports whether replay changed the text or its decision", () => {
    const box = confirmed();
    expect(replayTextContentEdits(box, [])).toBe(false);

    // Typing and then undoing back to the opened value restores the decision
    // the field started with, so a blur must not add a document history entry.
    const undo = { text: date1, edit: { selection: [6, 6] as const, caret: 6 }, inputType: "historyUndo", after: [6, 6] as const };
    expect(replayTextContentEdits(box, [typed(date2), undo])).toBe(false);
    expect(box.text).toBe(date1);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");

    // Retyping the opened token keeps the same characters but makes it
    // literal. The field never fires change, yet the decision really changed.
    const same = makeBox(date2);
    rememberTextColumnBindings(same, new Set(), undefined, { typedRange: { start: 1, newEnd: date2.length } });
    confirmDate(same);
    const retype: TextContentStep[] = [];
    for (let i = 0; i < date2.length - 1; i++) {
      retype.push({
        text: "Q" + date2.slice(1, i + 2),
        edit: { selection: i === 0 ? [1, 19] : [i + 1, i + 1], caret: i + 2 },
        inputType: "insertText",
        after: [i + 2, i + 2],
      });
    }
    expect(replayTextContentEdits(same, retype)).toBe(true);
    expect(same.text).toBe(date2);
    expect(same.labelDeskCsvBindings).toBeUndefined();
  });

  it("keeps a grouped retype literal when it is redone after refocus", () => {
    const { box, steps, final } = groupedRetype();
    replayTextContentEdits(box, steps);
    expect(box.text).toBe(final);
    expect(box.labelDeskCsvBindings).toBeUndefined();

    replayTextContentEdits(box, [undoGroup]);
    expect(box.text).toBe(date2);
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");

    replayTextContentEdits(box, [redoGroup]);
    expect(box.text).toBe(final);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(box)).toBe(final);
  });

  it("does not reuse another object's equal text history", () => {
    const dated = confirmed();
    const literal = makeBox(date1);
    replayTextContentEdits(dated, [typed(date2)]);
    replayTextContentEdits(literal, [typed(date2)]);
    replayTextContentEdits(literal, [undo(date1)]);
    expect(literal.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(literal)).toBe(date1);
    expect(renderBox(dated)).toBe("Q2028-02-02");
  });
});

describe("editing a multiline content value", () => {
  it("maps imported CRLF text before replaying a one-digit date edit", () => {
    const box = makeBox("header\r\nQ{dt+12d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 7, newEnd: box.text.length } });
    confirmDate(box);
    expect(renderBox(box)).toBe("header\r\nQ2028-02-12");

    // The textarea shows LF and reports the caret before Backspace.
    replayTextContentEdits(box, [
      { text: "header\nQ{dt+1d|YYYY-MM-DD}", edit: { selection: [14, 14], caret: 13 } },
    ]);
    expect(box.text).toBe("header\nQ{dt+1d|YYYY-MM-DD}");
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("header\nQ2028-02-01");
  });

  it("restores a CRLF content date through native undo after normalization", () => {
    const box = makeBox("header\r\nQ{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 7, newEnd: box.text.length } });
    confirmDate(box);
    const original = "header\r\nQ{dt+1d|YYYY-MM-DD}";
    const shownBefore = "header\nQ{dt+1d|YYYY-MM-DD}";
    const edited = "header\nQ{dt+2d|YYYY-MM-DD}";
    expect(replayTextContentEdits(box, [
      { text: edited, edit: { selection: [12, 13], caret: 13 }, inputType: "insertText" },
      { text: shownBefore, edit: { selection: [13, 13], caret: 13 }, inputType: "historyUndo", after: [12, 13] },
    ])).toBe(false);
    // Undo returned to the field's opening boundary, so the stored CRLF and
    // the checkpoint's binding survive instead of the textarea's LF copy.
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("header\r\nQ2028-02-01");
  });

  it("preserves the exact CRLF source when native undo withdraws a digit edit", () => {
    // F04 regression: a confirmed date before a Windows newline is edited and
    // natively undone in the content textarea. The displayed LF copy must not
    // replace the stored text or its decision.
    const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);
    expect(renderBox(box)).toBe("Q2028-02-01\r\nA");

    expect(replayTextContentEdits(box, [
      { text: "Q{dt+2d|YYYY-MM-DD}\nA", edit: { selection: [5, 6], caret: 6 }, inputType: "insertText", after: [6, 6] },
      { text: "Q{dt+1d|YYYY-MM-DD}\nA", edit: { selection: [6, 6], caret: 6 }, inputType: "historyUndo", after: [5, 6] },
    ])).toBe(false);
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-01\r\nA");
  });

  it("restores the stored CRLF source when a later focus undoes a committed digit edit", () => {
    const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
    const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
    const shownAfter = "Q{dt+2d|YYYY-MM-DD}\nA";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    // First focus: the digit edit is committed on blur, leaving the textarea's
    // LF value on the object like any real edit.
    expect(replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [5, 6], caret: 6 }, inputType: "insertText", after: [6, 6] },
    ])).toBe(true);
    expect(box.text).toBe(shownAfter);
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");

    // Second focus: the browser's native Undo returns the field to the LF view
    // it opened with, so the blur commit must restore the stored CRLF source
    // and the confirmed date of that boundary.
    expect(replayTextContentEdits(box, [
      { text: shownBefore, edit: { selection: [6, 6], caret: 6 }, inputType: "historyUndo", after: [5, 6] },
    ])).toBe(true);
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-01\r\nA");
  });

  it("keeps the CRLF source through redo and another undo across refocus", () => {
    const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
    const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
    const shownAfter = "Q{dt+2d|YYYY-MM-DD}\nA";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [5, 6], caret: 6 }, inputType: "insertText", after: [6, 6] },
    ]);
    // Undo after refocus returns to the authored source.
    replayTextContentEdits(box, [
      { text: shownBefore, edit: { selection: [6, 6], caret: 6 }, inputType: "historyUndo", after: [5, 6] },
    ]);
    expect(box.text).toBe(original);
    // Redo after another refocus restores the committed edit...
    expect(replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [5, 6], caret: 6 }, inputType: "historyRedo", after: [6, 6] },
    ])).toBe(true);
    expect(box.text).toBe(shownAfter);
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
    // ...and a further undo still returns to the authored source.
    expect(replayTextContentEdits(box, [
      { text: shownBefore, edit: { selection: [6, 6], caret: 6 }, inputType: "historyUndo", after: [5, 6] },
    ])).toBe(true);
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-01\r\nA");
  });

  it("restores the CRLF source when a same-text literal retype is undone after refocus", () => {
    const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
    const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    // First focus: replace the whole token and retype the same characters.
    // The text ends where it started but the date decision is now literal.
    const retyped = "{dt+1d|YYYY-MM-DD}";
    const steps: TextContentStep[] = [
      { text: "Q\nA", edit: { selection: [1, 19], caret: 1 }, inputType: "insertText", after: [1, 1] },
    ];
    for (let i = 0; i < retyped.length; i++) {
      steps.push({
        text: "Q" + retyped.slice(0, i + 1) + "\nA",
        edit: { selection: i === 0 ? [1, 1] : [i + 1, i + 1], caret: i + 2 },
        inputType: "insertText",
        after: [i + 2, i + 2],
      });
    }
    expect(replayTextContentEdits(box, steps)).toBe(true);
    // No character was really changed, so the authored CRLF stays on the
    // object; only the date decision becomes literal.
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(box)).toBe(original);

    // Second focus: native Undo restores the same characters, so only the
    // history boundary can bring back the original decisions and source.
    expect(replayTextContentEdits(box, [
      { text: shownBefore, edit: { selection: [19, 19], caret: 19 }, inputType: "historyUndo", after: [1, 19] },
    ])).toBe(true);
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-01\r\nA");
  });

  it("keeps the date when typing after a native undo restores the CRLF source", () => {
    const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
    const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
    const shownAfter = "Q{dt+2d|YYYY-MM-DD}\nA";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);
    replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [5, 6], caret: 6 }, inputType: "insertText", after: [6, 6] },
    ]);

    // Refocus, undo to the authored source, then type a new character. The
    // following edit still belongs to the textarea's LF coordinates.
    expect(replayTextContentEdits(box, [
      { text: shownBefore, edit: { selection: [6, 6], caret: 6 }, inputType: "historyUndo", after: [5, 6] },
      { text: shownBefore + "X", edit: { selection: [21, 21], caret: 22 }, inputType: "insertText", after: [22, 22] },
    ])).toBe(true);
    expect(box.text).toBe(shownBefore + "X");
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-01\nAX");
  });

  it("restores mixed newlines and a date after them when undo withdraws the edit", () => {
    const original = "A\r\nB\nQ{dt+1d|YYYY-MM-DD}\r\nC\rD";
    const shownBefore = "A\nB\nQ{dt+1d|YYYY-MM-DD}\nC\nD";
    const shownAfter = "A\nB\nQ{dt+2d|YYYY-MM-DD}\nC\nD";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 5, newEnd: 24 } });
    confirmDate(box);
    expect(renderBox(box)).toBe("A\r\nB\nQ2028-02-01\r\nC\rD");

    expect(replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [9, 10], caret: 10 }, inputType: "insertText", after: [10, 10] },
      { text: shownBefore, edit: { selection: [10, 10], caret: 10 }, inputType: "historyUndo", after: [9, 10] },
    ])).toBe(false);
    expect(box.text).toBe(original);
    expect(box.labelDeskCsvBindings).toBe("%{dt+1d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("A\r\nB\nQ2028-02-01\r\nC\rD");
  });

  it("keeps the stored CRLF start across a blur and applies a later native redo", () => {
    const original = "Q{dt+1d|YYYY-MM-DD}\r\nA";
    const shownBefore = "Q{dt+1d|YYYY-MM-DD}\nA";
    const shownAfter = "Q{dt+2d|YYYY-MM-DD}\nA";
    const box = makeBox(original);
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 1, newEnd: box.text.length } });
    confirmDate(box);

    // First focus: type and undo, then blur. The stored text stays untouched.
    expect(replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [5, 6], caret: 6 }, inputType: "insertText", after: [6, 6] },
      { text: shownBefore, edit: { selection: [6, 6], caret: 6 }, inputType: "historyUndo", after: [5, 6] },
    ])).toBe(false);
    expect(box.text).toBe(original);

    // The browser keeps the redo transaction; refocusing and redoing still
    // commits the digit that really changed.
    expect(replayTextContentEdits(box, [
      { text: shownAfter, edit: { selection: [5, 6], caret: 6 }, inputType: "historyRedo", after: [6, 6] },
    ])).toBe(true);
    expect(box.labelDeskCsvBindings).toBe("%{dt+2d|YYYY-MM-DD}");
    expect(renderBox(box)).toBe("Q2028-02-02\nA");
  });

  it("still drops the date when the whole multiline token is replaced", () => {
    const box = makeBox("header\r\nQ{dt+1d|YYYY-MM-DD}");
    rememberTextColumnBindings(box, new Set(), undefined, { typedRange: { start: 7, newEnd: box.text.length } });
    confirmDate(box);

    replayTextContentEdits(box, [
      { text: "header\nQ{dt+2d|YYYY-MM-DD}", edit: { selection: [7, 26], caret: 26 } },
    ]);
    expect(box.labelDeskCsvBindings).toBeUndefined();
    expect(renderBox(box)).toBe("header\nQ{dt+2d|YYYY-MM-DD}");
  });
});
