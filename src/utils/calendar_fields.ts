import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import type { FabricObject } from "fabric";
import { calendarToken, readColumnHistory, templateTokens } from "./column_binding_format";

dayjs.extend(utc);

export const dateUnits = ["year", "month", "week", "day", "hour", "minute", "second"] as const;
export const dateFormats = [
  "YYYY-MM-DD", "YYYY/MM/DD", "YYYY.MM.DD", "YYYYMMDD", "DD/MM/YYYY", "MM/DD/YYYY", "YYMMDD",
  "YYYY年MM月DD日", "HH:mm", "HH:mm:ss", "HHmm", "HHmmss", "YYYY-MM-DD HH:mm", "YYYY-MM-DD HH:mm:ss", "YYYYMMDDHHmmss",
];
export type CalendarField = {
  id: string;
  mode: "current" | "fixed" | "linked";
  date: string;
  time: string;
  baseId: string;
  offset: string;
  unit: typeof dateUnits[number];
  format: string;
  prefix: string;
};

type CalendarFields = Record<string, CalendarField>;
export type CalendarStorage = CalendarFields | string[];

// A nested map costs three levels (map, field, value). A flat row costs
// two and keeps every string visible to the normal Fabric safety scan.
const columns = ["id", "mode", "date", "time", "baseId", "offset", "unit", "format", "prefix"] as const;
const rowSize = columns.length + 1;

export function compactCalendarFields(fields: CalendarStorage): CalendarStorage {
  if (Array.isArray(fields)) return fields;
  const rows: string[] = [];
  for (const [token, field] of Object.entries(fields)) {
    if (!calendarToken.test(token) || !field || Object.keys(field).length !== columns.length ||
        !columns.every(key => typeof field[key] === "string")) return fields;
    rows.push(token, ...columns.map(key => field[key]));
  }
  return rows;
}

export function readCalendarFields(fields?: CalendarStorage): CalendarFields {
  if (!Array.isArray(fields)) return fields ?? {};
  if (fields.length % rowSize || !fields.every(value => typeof value === "string")) return {};
  const result: CalendarFields = {};
  for (let i = 0; i < fields.length; i += rowSize) {
    const token = fields[i];
    if (!calendarToken.test(token) || Object.hasOwn(result, token)) return {};
    result[token] = Object.fromEntries(columns.map((key, j) => [key, fields[i + 1 + j]])) as CalendarField;
  }
  return result;
}

declare module "fabric" {
  interface FabricObject {
    labelDeskDates?: CalendarStorage;
    /** Only an explicitly created independent text owns these document IDs. */
    labelDeskDatePrimary?: string;
    labelDeskDateCompanion?: string;
  }
}

// Identifiers belong to the document. The short marker in the text only
// addresses a field within that object, so cloning never rewrites styles.
function newId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
}

export function localCalendarTime() {
  const now = dayjs(Date.now());
  return { date: now.format("YYYY-MM-DD"), time: now.format("HH:mm:ss") };
}

export function newCalendarField(baseId = ""): CalendarField {
  return {
    id: newId(), mode: baseId ? "linked" : "fixed", baseId, ...localCalendarTime(),
    prefix: "", format: dateFormats[0], offset: baseId ? "1" : "0", unit: baseId ? "month" : "day",
  };
}

export type CalendarIssue = "invalid" | "link";
type CalendarOwner = {
  text?: unknown; labelDeskDates?: CalendarStorage;
  labelDeskDatePrimary?: string; labelDeskDateCompanion?: string;
  labelDeskCsvBindings?: unknown; labelDeskCsvFragments?: unknown;
  visible?: boolean; opacity?: number; name?: string;
  objects?: unknown[]; getObjects?: () => unknown[]; clipPath?: unknown;
};
export type CalendarEntry = {
  owner: CalendarOwner; token: string; offset: number; visible: boolean;
  config?: CalendarField; number: number; issue?: CalendarIssue; value?: string;
  /** Fully resolved local components, before the prefix and display format. */
  date?: Dayjs;
};

function walk(objects: unknown[], visit: (owner: CalendarOwner, visible: boolean) => void, visible = true) {
  for (const item of objects) {
    if (!item || typeof item !== "object") continue;
    const owner = item as CalendarOwner;
    const shown = visible && owner.visible !== false && owner.opacity !== 0;
    visit(owner, shown);
    const children = typeof owner.getObjects === "function" ? owner.getObjects() : owner.objects;
    if (Array.isArray(children)) walk(children, visit, shown);
    if (owner.clipPath) walk([owner.clipPath], visit, shown);
  }
}

export function calendarEntries(objects: unknown[]) {
  const entries: CalendarEntry[] = [];
  walk(objects, (owner, visible) => {
    const { text, labelDeskCsvBindings, labelDeskCsvFragments } = owner;
    if (typeof text !== "string" || !text.includes("{date:")) return;
    const fields = readCalendarFields(owner.labelDeskDates);
    const { occurrences, fragments } = readColumnHistory(text, labelDeskCsvBindings, labelDeskCsvFragments);
    for (const token of templateTokens(text, occurrences, fragments)) {
      if ((token.fragment ?? occurrences.get(token.offset))?.decision !== "calendar") continue;
      entries.push({ owner, token: token.source, offset: token.offset, visible,
        config: fields[token.source], number: entries.length + 1 });
    }
  });
  return entries;
}

export function calendarSignature(objects: unknown[]) {
  return JSON.stringify(calendarEntries(objects).map(({ owner, offset, visible, config }) =>
    [owner.text, owner.labelDeskCsvBindings, offset, visible, config]));
}

// Dates are local calendar values. Use UTC arithmetic on their wall-clock
// components, without converting a fixed time to the computer's time zone.
const stamp = "YYYY-MM-DDTHH:mm:ss";
function wallTime(value: string) {
  const date = dayjs.utc(value + "Z");
  return date.isValid() && date.format(stamp) === value && date.year() > 0 ? date : undefined;
}

function calculate(config: CalendarField, base?: Dayjs) {
  if (!base || typeof config.prefix !== "string" || !dateFormats.includes(config.format) ||
    !dateUnits.includes(config.unit) || typeof config.offset !== "string" || !/^[+-]?\d+$/.test(config.offset)) return;
  const amount = Number(config.offset);
  if (!Number.isSafeInteger(amount)) return;
  const result = base.add(amount, config.unit);
  return result.isValid() && result.year() >= 1 && result.year() <= 9999 ? result : undefined;
}

// Resolve a date before formatting or adding a prefix. Walk links iteratively
// so even malformed chains cannot recurse indefinitely or use today's date.
export function calendarPlan(objects: unknown[], formatDate: (format?: string) => string) {
  return resolveCalendarEntries(calendarEntries(objects), formatDate);
}

export function resolveCalendarEntries(entries: CalendarEntry[], formatDate: (format?: string) => string) {
  const values = new Map<object, Map<string, string>>();
  const byId = new Map<string, CalendarEntry>();
  const dates = new Map<CalendarEntry, Dayjs>();
  for (const entry of entries) {
    const id = entry.config?.id;
    if (!id || typeof id !== "string") entry.issue = "invalid";
    else if (byId.has(id)) entry.issue = byId.get(id)!.issue = "link";
    else byId.set(id, entry);
  }
  let now: Dayjs | undefined;
  for (const entry of entries) {
    const chain: CalendarEntry[] = [];
    const seen = new Set<CalendarEntry>();
    let current: CalendarEntry | undefined = entry;
    while (current && !current.issue && !dates.has(current)) {
      if (seen.has(current)) break;
      seen.add(current);
      chain.push(current);
      const config: CalendarField = current.config!;
      current = config.mode === "linked" ? byId.get(config.baseId) : undefined;
    }
    while (chain.length) {
      const field = chain.pop()!;
      const config = field.config!;
      let base: Dayjs | undefined;
      if (config.mode === "linked") {
        const source = byId.get(config.baseId);
        base = source && dates.get(source);
        if (!base) field.issue = "link";
      } else if (config.mode === "current") {
        base = now ??= wallTime(formatDate(stamp));
      } else if (config.mode === "fixed" && /^\d{4}-\d\d-\d\d$/.test(config.date) &&
          /^\d\d:\d\d(:\d\d)?$/.test(config.time)) {
        base = wallTime(config.date + "T" + config.time + (config.time.length === 5 ? ":00" : ""));
      }
      const date = calculate(config, base);
      if (!date) {
        field.issue ??= "invalid";
        continue;
      }
      dates.set(field, date);
      field.date = date;
      field.value = config.prefix + date.format(config.format);
      const resolved = values.get(field.owner) ?? new Map<string, string>();
      resolved.set(field.token, field.value);
      values.set(field.owner, resolved);
    }
  }
  return { entries, values, failure: entries.find(field => field.visible && field.issue) };
}

export function calendarDescendants(entries: CalendarEntry[], roots: string[]) {
  const children = new Map<string, string[]>();
  for (const { config } of entries) {
    if (config?.mode !== "linked") continue;
    if (!children.has(config.baseId)) children.set(config.baseId, []);
    children.get(config.baseId)!.push(config.id);
  }
  const visited = new Set(roots);
  for (const id of visited) {
    for (const child of children.get(id) ?? []) visited.add(child);
  }
  return visited;
}

// A valid source cannot depend on the field we are about to redirect.
export function calendarBases(entries: CalendarEntry[], entry: CalendarEntry) {
  const excluded = calendarDescendants(entries, entry.config?.id ? [entry.config.id] : []);
  return entries.filter(base => !base.issue && !!base.config?.id && !excluded.has(base.config.id));
}

/** Only count other fields that survive the operation. An indirect dependency
 * also loses its value. Unbound tokens and dormant saved settings don't count. */
export function affectedCalendarCount(entries: CalendarEntry[], removed: CalendarEntry[]) {
  const ids = removed.flatMap(entry => entry.config?.id ? [entry.config.id] : []);
  return ids.length ? calendarDescendants(entries, ids).size - new Set(ids).size : 0;
}

export function calendarCompanion(entries: CalendarEntry[], base: CalendarEntry) {
  const { labelDeskDatePrimary: primary, labelDeskDateCompanion: child } = base.owner;
  if (!child || !primary || base.config?.id !== primary || child === primary) return;
  const matches = entries.filter(item => item.config?.id === child);
  const linked = matches[0];
  if (matches.length === 1 && linked.owner !== base.owner && linked.config?.mode === "linked" &&
      linked.config.baseId === primary) return linked;
}

export function unlinkCalendar(entry: CalendarEntry): Partial<CalendarField> {
  // A broken link requires an explicit new value. Never reuse its unused
  // creation timestamp, or apply its offset a second time.
  return { mode: "fixed", baseId: "", offset: "0", unit: "day",
    date: entry.date?.format("YYYY-MM-DD") ?? "", time: entry.date?.format("HH:mm:ss") ?? "" };
}

// Copying a pair keeps the pair together. Copying just the expiry keeps
// its link to the original base. Never assign a new identity on load/undo.
export function remapCalendarClone(clone: FabricObject, sameDocument = true) {
  const ids = new Map<string, string>();
  const owners = new Map<CalendarOwner, CalendarFields>();
  walk([clone], owner => {
    if (!owner.labelDeskDates) return;
    const fields = readCalendarFields(owner.labelDeskDates);
    owners.set(owner, fields);
    for (const config of Object.values(fields)) {
      if (config?.id) ids.set(config.id, newId());
    }
  });
  for (const [owner, fields] of owners) {
    if (owner.labelDeskDatePrimary) owner.labelDeskDatePrimary = ids.get(owner.labelDeskDatePrimary);
    if (owner.labelDeskDateCompanion) owner.labelDeskDateCompanion = ids.get(owner.labelDeskDateCompanion);
    owner.labelDeskDates = Object.fromEntries(Object.entries(fields).map(([token, config]) => {
      if (!config?.id) return [token, config];
      // A different document can be a saved copy with identical IDs but
      // unrelated edited values. Never silently reconnect an external link.
      const baseId = ids.get(config.baseId) ?? (sameDocument || !config.baseId ? config.baseId : newId());
      return [token, { ...config, id: ids.get(config.id)!, baseId }];
    }));
  }
}
