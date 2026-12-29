import type { BatchPrintRow, FabricJson } from "$/types";
import { textObjects } from "./batch_data";
import { calendarDescendants, calendarPlan, type CalendarField } from "./calendar_fields";
import { printContent, type capturePrintTime } from "./canvas_preprocess";
import { readColumnHistory } from "./column_binding_format";

type DateResult = {
  kind: "text" | "barcode" | "qrCode";
  index: number;
  name?: string;
  field?: number;
  base?: number;
  expression?: number;
  offset: number;
  unit?: CalendarField["unit"];
  value: string;
  row?: number;
  rowCount?: number;
};

export type PrintTimeReview = { captured: string; fields: DateResult[] };

/** The same paper/page snapshot, effective rows and pinned formatter as the
 * published preview. An absent row list means single output. An empty list
 * means inspection only, even if the dialog has a fallback row to display. */
export function reviewPrintTime(
  canvas: FabricJson, rows: readonly BatchPrintRow[] | undefined,
  formatDate: ReturnType<typeof capturePrintTime>, editorNumbers?: ReadonlyMap<string, number>,
): PrintTimeReview | undefined {
  if (rows && !rows.length) return;
  const plan = calendarPlan(canvas.objects, formatDate);
  if (plan.failure) return;
  const automatic = calendarDescendants(plan.entries,
    plan.entries.flatMap(({ config }) => config?.mode === "current" ? [config.id] : []));
  const numbers = new Map<string, number>();
  const byOwner = new Map<object, typeof plan.entries>();
  for (const entry of plan.entries) {
    const id = entry.config?.id;
    if (!id || entry.issue || !automatic.has(id)) continue;
    numbers.set(id, editorNumbers?.get(id) ?? entry.number);
    const list = byOwner.get(entry.owner) ?? [];
    list.push(entry);
    byOwner.set(entry.owner, list);
  }

  const fields: DateResult[] = [];
  const counts = { text: 0, barcode: 0, qrCode: 0 };
  for (const root of canvas.objects) for (const { obj } of textObjects(root, true)) {
    if (typeof obj.text !== "string" || obj.labelDeskSequence !== undefined) continue;
    const type = String(obj.type).toLowerCase();
    const kind: DateResult["kind"] = type === "qrcode" ? "qrCode" : type === "barcode" ? "barcode" : "text";
    const owner = { kind, index: ++counts[kind], name: typeof obj.name === "string" ? obj.name : undefined };
    for (const { config, value } of byOwner.get(obj) ?? []) {
      if (!config || value === undefined) continue;
      fields.push({ ...owner, field: numbers.get(config.id),
        base: config.mode === "linked" ? numbers.get(config.baseId) : undefined,
        offset: Number(config.offset), unit: config.unit, value });
    }

    // Ask the normal single-pass expander which dates it actually used.
    // In particular, a column named dt can shadow a clock in an expanded
    // CSV cell. Ordinary expressions, fixed dates and serials need one pass.
    const { occurrences, fragments } = readColumnHistory(obj.text, obj.labelDeskCsvBindings, obj.labelDeskCsvFragments);
    const perRow = rows && [...occurrences.values(), ...fragments.values()].some(ref => ref.expand);
    const distinct = new Map<string, DateResult>();
    for (const row of perRow ? rows : [rows?.[0]]) {
      let expression = 0;
      printContent(obj, obj.text, row?.values, (format, shift) => {
        const value = formatDate(format, shift);
        expression++;
        const key = JSON.stringify([expression, format, shift, value]);
        const prior = distinct.get(key);
        if (prior) prior.rowCount = (prior.rowCount ?? 1) + 1;
        else distinct.set(key, { ...owner, expression, value, offset: shift?.value ?? 0,
          unit: shift?.unit as CalendarField["unit"], row: perRow ? row?.sourceRow : undefined, rowCount: 1 });
        return value;
      }, row?.sequenceIndex, undefined, plan.values.get(obj));
    }
    for (const result of distinct.values()) fields.push(result);
  }
  if (fields.length) return { captured: formatDate("YYYY-MM-DD HH:mm:ss"), fields };
}
