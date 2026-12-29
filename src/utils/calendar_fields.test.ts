import { describe, expect, it, vi } from "vitest";
import { calendarBases, unlinkCalendar, calendarPlan, compactCalendarFields, readCalendarFields, newCalendarField, type CalendarField } from "./calendar_fields";
import { capturePrintTime, printContent, replayTextContentEdits } from "./canvas_preprocess";
import { codePrintFailure, missingBatchColumns } from "./batch_data";
import QRCode from "$/fabric-object/qrcode";
import type { FabricJson } from "$/types";

const marker = "{date:1}";
function owner(patch: Partial<CalendarField> = {}) {
  return { type: "Textbox", text: marker, labelDeskCsvBindings: "D" + marker,
    labelDeskDates: { [marker]: { ...newCalendarField(), mode: "fixed" as CalendarField["mode"],
      date: "2026-12-14", time: "23:59:30", ...patch } } };
}
const never = () => { throw new Error("Fixed or missing dates must not consult the clock"); };

describe("calendar fields", () => {
  it("can change source without offering descendants or using a display string as the new fixed value", () => {
    const base = owner({ id: "1", date: "2028-01-31", format: "HHmm", prefix: "A" });
    const middle = owner({ id: "2", baseId: "1", mode: "linked", offset: "1", unit: "month", format: "HHmmss", prefix: " B:  " });
    const end = owner({ id: "3", baseId: "2", mode: "linked", offset: "1", unit: "hour" });
    const missing = owner({ id: "4", baseId: "gone", mode: "linked" });
    const items = [base, middle, end, missing, owner({ id: "5" })];
    const { entries } = calendarPlan(items, never);
    expect(calendarBases(entries, entries[0]).map(e => e.number)).toEqual([5]);
    expect(calendarBases(entries, entries[1]).map(e => e.number)).toEqual([1, 5]);
    expect(entries[1].value).toBe(" B:  235930");
    expect(unlinkCalendar(entries[3])).toMatchObject({ mode: "fixed", date: "", time: "" });
    Object.assign(middle.labelDeskDates[marker], unlinkCalendar(entries[1]));
    expect(middle.labelDeskDates[marker]).toMatchObject({ mode: "fixed", date: "2028-02-29",
      time: "23:59:30", prefix: " B:  ", offset: "0", baseId: "", format: "HHmmss" });
    expect(calendarPlan(items, never).entries.map(e => e.value)).toEqual(entries.map(e => e.value));
  });

  it.each([
    ["2026-12-14", "1", "month", "2027-01-14"],
    ["2026-12-15", "1", "month", "2027-01-15"],
    ["2028-01-31", "1", "month", "2028-02-29"],
    ["2027-03-31", "-1", "month", "2027-02-28"],
    ["2028-02-29", "1", "year", "2029-02-28"],
    ["2027-01-01", "-1", "week", "2026-12-25"],
    ["2026-12-31", "30", "second", "2027-01-01"],
  ] as const)("uses the full base even if only time is displayed (%s, %s %s)", (date, offset, unit, expected) => {
    const base = owner({ id: "base", date, format: "HH:mm", prefix: "MFG " });
    const expiry = owner({ mode: "linked", baseId: "base", offset, unit, prefix: "EXP " });
    const plan = calendarPlan([expiry, { type: "Group", objects: [base] }], never);
    expect(plan.entries.map(entry => entry.value)).toEqual(["EXP " + expected, "MFG 23:59"]);
  });

  it("retains every compact field and blocks malformed rows or broken links before printing", () => {
    const base = owner({ id: "base", prefix: "生产 | {dt} ", offset: "-1", unit: "day" });
    const linked = owner({ id: "expiry", mode: "linked", baseId: "base", offset: "1", unit: "month" });
    const row = [marker, "base", "fixed", "2026-12-14", "23:59:30", "", "-1", "day", "YYYY-MM-DD", "生产 | {dt} "];
    expect(compactCalendarFields(base.labelDeskDates)).toEqual(row);
    expect(readCalendarFields(row)).toEqual(base.labelDeskDates);
    const expiry = { ...linked, labelDeskDates: compactCalendarFields(linked.labelDeskDates) };
    const plan = calendarPlan([{ ...base, labelDeskDates: row }, expiry], never);
    expect(plan.entries.map(field => field.value)).toEqual(["生产 | {dt} 2026-12-13", "2027-01-13"]);
    expect(calendarPlan([expiry], never).failure?.issue).toBe("link");
    for (const invalid of [row.slice(1), [...row, ...row], ["bad", ...row.slice(1)], [...row.slice(0, -1), 3]]) {
      expect(calendarPlan([{ ...base, labelDeskDates: invalid }], never).failure?.issue).toBe("invalid");
    }
  });

  it("uses one captured print instant for all pages and a new one on reopen", () => {
    const spy = vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 31, 23, 59, 59).getTime());
    try {
      const clock = capturePrintTime();
      const now = owner({ id: "now", mode: "current", format: "YYYY-MM-DD HH:mm:ss" });
      const next = owner({ mode: "linked", baseId: "now", offset: "1", unit: "second" });
      spy.mockReturnValue(new Date(2027, 0, 2, 1, 2, 3).getTime());
      for (let row = 0; row < 2; row++) {
        expect(calendarPlan([now, next], clock).entries.map(e => e.value)).toEqual(["2026-12-31 23:59:59", "2027-01-01"]);
      }
      expect(calendarPlan([now], capturePrintTime()).entries[0].value).toBe("2027-01-02 01:02:03");
    } finally {
      spy.mockRestore();
    }
  });

  it.each([{ date: "2026-02-29" }, { time: "24:00" }, { time: "" }, { offset: "" }, { offset: "1.2" },
    { offset: "9007199254740993" }, { format: "unknown" }, { date: "9999-12-31", offset: "1" }])(
    "blocks invalid fixed values %o", patch => {
      expect(calendarPlan([owner(patch)], never).failure?.issue).toBe("invalid");
    });

  it("rejects deleted, ambiguous and cyclic bases even without a barcode", () => {
    const linked = owner({ id: "a", mode: "linked", baseId: "b" });
    const other = owner({ id: "b", mode: "linked", baseId: "a" });
    for (const objects of [[linked], [linked, other], [linked, owner({ id: "b" }), owner({ id: "b" })]]) {
      expect(codePrintFailure({ objects } as unknown as FabricJson, [{}], never)?.reason)
        .toMatchObject({ code: "calendar", issue: "link", number: 1 });
    }
  });

  it("keeps literal, CSV, old date, serial and calendar meanings separate, including after an equal replacement", () => {
    const raw = owner({ prefix: "{dt}" });
    const qr = Object.assign(Object.create(QRCode.prototype), raw, {
      text: marker.repeat(3) + "{dt}{serial}",
      labelDeskCsvBindings: "!+D" + marker + "%{dt}S{serial}",
      labelDeskInlineSequence: { prefix: "", start: "01", step: "2", suffix: "", count: "3" },
    }) as QRCode;
    const render = () => printContent(qr, qr.text, { "date:1": "SKU" }, () => "DATE", 1, undefined,
      calendarPlan([qr], never).values.get(qr));
    expect(render()).toBe("{date:1}SKU{dt}2026-12-14DATE03");
    expect(missingBatchColumns({ objects: [raw] } as unknown as FabricJson, new Set())).toEqual([]);
    expect(replayTextContentEdits(qr, [{ text: qr.text, inputType: "insertText",
      edit: { selection: [16, 24], caret: 24 } }])).toBe(true);
    expect(render()).toBe("{date:1}SKU{date:1}DATE03");
  });
});

it("checks actual linked codes without changing the encoding, affixes or chosen date format", () => {
  const production = owner({ id: "base", date: "2027-01-01", prefix: "生产日期" });
  const code = { ...owner({ id: "child", mode: "linked", baseId: "base", format: "YYYYMMDD" }),
    type: "Barcode", text: "1001" + marker, encoding: "EAN13", height: 64 };
  const doc = { objects: [production, code] } as unknown as FabricJson;
  const check = () => codePrintFailure(doc, [{ sourceRow: 7 }], never)?.reason;
  expect(check()).toBeUndefined();
  code.labelDeskDates[marker].format = "YYYY-MM-DD";
  expect(check()).toMatchObject({ code: "barcode", row: 7, format: "EAN13", issue: "eanDigits" });
  expect(code.encoding).toBe("EAN13");
  expect(code.text).toBe("1001{date:1}");
  expect(code.labelDeskDates[marker].format).toBe("YYYY-MM-DD");
  code.encoding = "CODE128B";
  code.text = "A".repeat(220) + marker;
  expect(check()).toMatchObject({ code: "barcode", issue: "length" });
  code.labelDeskDates[marker].format = "YYMMDD";
  expect(check()).toBeUndefined();
});
