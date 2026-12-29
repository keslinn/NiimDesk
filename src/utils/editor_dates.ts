import type { Canvas } from "fabric";
import QRCode from "$/fabric-object/qrcode";
import { calendarDescendants, calendarEntries, resolveCalendarEntries, type CalendarEntry } from "./calendar_fields";
import { capturePrintTime, editorVariables, printContent, visitTextObjects } from "./canvas_preprocess";
import { serialToken } from "./column_binding_format";
import { qrIssue } from "./qrcode";
import { qrText } from "$/locale/qrcode";
import { calendarText } from "$/locale/calendar";
import type { InterfaceLocale } from "$/locale/interface_language";
import { numericDateFormats } from "./date_time_options";

// Suggest a format only for separators in the date itself. A prefix or
// adjacent literal needs an edit even if the date already uses digits only.
function digitsFormat(format = "YYYY-MM-DD HH:mm:ss") {
  if (format === "HH:mm") return "HHmm";
  if (format === "HH:mm:ss") return numericDateFormats.time;
  if (format.includes("H")) return numericDateFormats.datetime;
  return numericDateFormats.date;
}

// Each mounted editor has one sample clock. Object identity, stacking order,
// geometry and unrelated text are deliberately absent from its key. Rebuild
// references on every revision: undo can restore new objects with the same IDs.
export function createEditorDates() {
  let previous: string | undefined;
  let formatDate: ReturnType<typeof capturePrintTime>;
  return (canvas: Canvas | undefined, documentId: number) => {
    const entries = calendarEntries(canvas?.getObjects() ?? []);
    const automatic = calendarDescendants(entries, entries.flatMap(({ config }) => config?.mode === "current" ? [config.id] : []));
    const rules: string[] = [];
    for (const { config } of entries) {
      if (!config || !automatic.has(config.id)) continue;
      const { id, mode, baseId, offset, unit, format, prefix } = config;
      rules.push(JSON.stringify([id, mode, baseId, offset, unit, format, prefix]));
    }
    const variables = new Map<QRCode, ReturnType<typeof editorVariables>>();
    if (canvas) visitTextObjects(canvas, object => {
      if (!(object instanceof QRCode) && (typeof object.text !== "string" || !object.text.includes("dt"))) return;
      const fields = editorVariables(object);
      for (const date of fields.dates) rules.push(date.source);
      if (object instanceof QRCode) variables.set(object, fields);
    });
    const key = JSON.stringify([documentId, rules.sort()]);
    if (previous !== key) {
      previous = key;
      formatDate = capturePrintTime();
    }
    const calendar = resolveCalendarEntries(entries, formatDate);
    const failures = new Map<object, CalendarEntry>();
    const hints = new Map<object, string>();
    for (const entry of entries) {
      if (entry.issue && !failures.has(entry.owner)) failures.set(entry.owner, entry);
      if (entry.owner instanceof QRCode && entry.owner.mode === "Numeric" && entry.value && /\D/.test(entry.value) && entry.config) {
        if (/\D/.test(entry.config.prefix)) hints.set(entry.owner, "digits");
        else if (!hints.has(entry.owner)) hints.set(entry.owner, digitsFormat(entry.config.format));
      }
    }
    const qrDates = new Map<QRCode, string>();
    const codes = new Map<QRCode, EditorCode>();
    for (const [code, fields] of variables) {
      const { text, mode, ecl, qrVersion } = code;
      const failure = failures.get(code);
      const values = calendar.values.get(code);
      const date = !!(values || failure || fields.dates.length);
      const mixed = fields.row || (fields.serial && text !== serialToken);
      // No first-row guess. Keep the existing property check for mixed data,
      // and leave pure serial rendering to the editor's first-number path.
      let content = text;
      if (failure) content = "";
      else if (values || (date && !mixed) || (fields.serial && code.labelDeskInlineSequence)) {
        content = printContent(code, text, undefined, formatDate, 0, undefined, values);
      }
      if (date && !mixed) qrDates.set(code, content);
      // Mixed symbols keep their display policy, but a known bad segment is
      // invalid for every row. Unknown CSV values alone cannot prove an error.
      let hint = hints.get(code);
      if (mode === "Numeric") {
        const serial = fields.serial && code.labelDeskInlineSequence;
        if (fields.nonDigitLiteral || (serial && /\D/.test(serial.prefix + serial.suffix))) hint = "digits";
        for (const { filter, offset } of fields.dates) {
          if (!hint && /\D/.test(formatDate(filter, offset))) hint = digitsFormat(filter);
        }
      }
      const { side, footprint } = code.geometry;
      codes.set(code, { text, mode, ecl, qrVersion, content, row: fields.row, hint, failure, side, footprint });
    }
    return { formatDate, calendar, qrDates, codes };
  };
}

export type EditorCode = Pick<QRCode, "text" | "mode" | "ecl" | "qrVersion"> & {
  content: string; row: boolean; hint?: string; failure?: CalendarEntry; side: number; footprint: number;
};

export function editorQrIssue(code: QRCode, state: EditorCode, locale: InterfaceLocale) {
  const { content, row, hint, failure } = state;
  if (failure?.issue) return { notice: calendarText[locale][failure.issue](failure.number) };
  const result = content === code.text ? code.encodingResult : code.editorSample(content).encoded;
  const labels = qrText[locale];
  const issue = qrIssue(result, code.geometry, labels);
  if (!issue || (row && !(result.issue === "numeric" && hint))) return { issue };
  if (result.issue !== "numeric") return { issue, notice: issue };
  return { issue, notice: hint && hint !== "digits" ? labels.separators(hint) : labels.digits };
}
