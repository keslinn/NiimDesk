import * as fabric from "fabric";
import QRCode from "$/fabric-object/qrcode";
import Barcode from "$/fabric-object/barcode";
import { calendarPlan, readCalendarFields, newCalendarField, type CalendarEntry } from "./calendar_fields";
import { calendarToken, serialToken, templateTokens, innerFields, columnKey, orderedFragments, readColumnHistory, type TemplateToken, type ColumnReference, type ColumnOccurrences, type Fragments } from "./column_binding_format";
import { changedRange, columnHistory, newCodeExamples, normalizeTextareaHistory, recordColumnHistory, restoreColumnHistory, restoreSourceText, selectHistoryTarget, snapshotColumnHistory, textareaValue, type HistoryCandidate, type HistorySelection, type TextEdit } from "./column_binding_history";
import dayjs, { type Dayjs, type ManipulateType } from "dayjs";
import { defaultSequence, sharedSequence, sequenceValue, type Sequence } from "./sequence";
import { TextboxExt, TouchTextbox } from "$/fabric-object/textbox-ext";
import { isObjectLocked } from "$/utils/layer_utils";

// Keep the original identifier and date-filter syntax. Quoted references preserve
// exact CSV headers, including whitespace, pipes and braces, when inserted from the UI.
const IDENTIFIER = /^\$?[\p{L}\p{M}\p{N}_]+$/u;

export const columnPlaceholder = (column: string): string =>
  column !== "dt" && IDENTIFIER.test(column) ? `{${column}}` : `{[${JSON.stringify(column)}]}`;

export type PrintDateOffset = { value: number; unit: ManipulateType };

// NiimBlue's original grammar: a signed whole number and one unit, optionally
// followed by a Day.js format. Its token grammar only accepts "dt" here, so a
// CSV column with the same offset-shaped name needs an explicit stored binding.
const DATE_OFFSET = /^\s*dt([+-])(\d+)([yMwdhms])\s*(?:\|\s*([\s\S]*?)\s*)?$/;
const DATE_UNITS: Record<string, ManipulateType> = {
  y: "year",
  M: "month",
  w: "week",
  d: "day",
  h: "hour",
  m: "minute",
  s: "second",
};

function parseDateOffset(raw?: string) {
  const match = DATE_OFFSET.exec(raw ?? "");
  if (!match) return;
  return {
    value: Number(match[2]) * (match[1] === "-" ? -1 : 1),
    unit: DATE_UNITS[match[3]]!,
    format: match[4]?.trim(),
  };
}

const isDateSyntax = (identifier: string | undefined, raw?: string) =>
  identifier === "dt" || (identifier === undefined && parseDateOffset(raw) !== undefined);

/** Compact occurrence choices are indexed by equal-source position in the
 * text. A setter that changes one occurrence must keep the positions of its
 * unmarked peers, or its mode would move to an earlier equal token on reopen. */
function includeOccurrencePlaceholders(
  object: TextObject, occurrences: ColumnOccurrences, fragments: Fragments | undefined,
  refs: ColumnOccurrences, source: string,
) {
  for (const token of templateTokens(object.text, occurrences, fragments)) {
    if (!token.fragment && !token.inner && token.source === source && !refs.has(token.offset)) {
      refs.set(token.offset, { source });
    }
  }
}

function resolveToken(
  token: TemplateToken, reference: ColumnReference | undefined,
  hasColumn: (key: string) => boolean,
): { key?: string; date?: boolean; filter?: string; offset?: PrintDateOffset } {
  const { source, quoted, identifier, filter, raw } = token;
  if (reference?.decision === "calendar" || reference?.decision === "sequence" || reference?.decision === "literal" || reference?.decision === "nested") return {};
  const original = source.slice(1, -1);
  const key: string = quoted === undefined ? columnKey(identifier, raw) : JSON.parse(quoted);
  const bound = reference?.column;
  if (bound === original || bound === key) return { key: bound };
  if (quoted !== undefined) return { key };
  if (identifier === "dt") return { key, date: true, filter: filter?.trim() };
  if (reference?.decision === "legacy" && hasColumn(original)) return { key: original };
  // Typed offset syntax is literal until a per-occurrence date decision is
  // stored. Files saved by the integrated editor before this feature have no
  // such decision, so reopening them cannot silently change their printed data.
  const offset = reference?.decision === "date" && !token.fragment && identifier === undefined
    ? parseDateOffset(raw) : undefined;
  if (offset) return { key: "dt", date: true, filter: offset.format, offset: { value: offset.value, unit: offset.unit } };
  if (key !== "dt" && (!identifier || filter !== undefined) && original !== key && !hasColumn(key) && hasColumn(original)) {
    return { key: original };
  }
  if (!identifier && !IDENTIFIER.test(key) && !hasColumn(key)) return {};
  return { key };
}

/** Keep a verbatim reference associated with its column on this object only.
 * The displayed text remains the same. Exact references already carry their key. */
type TextObject = fabric.FabricObject & { text: string };

export function visitTextObjects(
  canvas: fabric.Canvas,
  visit: (object: TextObject, depth: number, path: string) => void,
  include?: (object: fabric.BaseFabricObject) => boolean,
) {
  function walk(obj: fabric.BaseFabricObject, depth: number, path: string) {
    if (include && !include(obj)) return;
    if (obj instanceof TextboxExt && obj.labelDeskSequence !== undefined) return;
    if (obj instanceof fabric.FabricText || obj instanceof Barcode || obj instanceof QRCode) visit(obj, depth, path);
    if (obj instanceof fabric.Group) obj.getObjects().forEach((child, i) => walk(child, depth + 1, path + "." + (i + 1)));
    if (obj.clipPath) walk(obj.clipPath, depth + 1, path + " (mask)");
  }
  canvas.getObjects().forEach((obj, i) => walk(obj, 0, String(i + 1)));
}

/** Inspect only live occurrences, with the same decisions as printContent.
 * Never turn a literal, pending choice or same-named column into a clock. */
export function editorVariables(object: TextObject) {
  const dates: { source: string; filter?: string; offset?: PrintDateOffset }[] = [];
  let row = false, pending = false, serial = false;
  let end = 0, nonDigitLiteral = false;
  const { text, labelDeskCsvBindings, labelDeskCsvFragments } = object;
  if (typeof text === "string" && text.includes("{")) {
    const { occurrences, fragments } = readColumnHistory(text, labelDeskCsvBindings, labelDeskCsvFragments);
    for (const token of templateTokens(text, occurrences, fragments)) {
      const ref = token.fragment ?? occurrences.get(token.offset);
      pending ||= ref?.decision === "pending";
      const { date, key, filter, offset } = resolveToken(token, ref, () => false);
      if (date) dates.push({ source: token.source, filter, offset });
      else if (key !== undefined || ref?.decision === "pending") row = true;
      else if (ref?.decision === "sequence") serial = true;
      else if (ref?.decision !== "calendar") continue;
      nonDigitLiteral ||= /\D/.test(text.slice(end, token.offset));
      end = token.fragment?.end ?? token.offset + token.source.length;
    }
  }
  if (typeof text === "string") nonDigitLiteral ||= /\D/.test(text.slice(end));
  return { dates, row, pending, serial, nonDigitLiteral };
}

// Pre-A07 editors interpreted only the ASCII identifier/filter grammar. Their
// column button wrote raw braces, just like typing. Retain that uncertainty
// even when a matching column first appears in a later CSV.
export function initializeTemplateColumns(canvas: fabric.Canvas, savedVersion: 1 | 2 | "unversioned" | undefined, manualCsv: boolean) {
  visitTextObjects(canvas, (object, depth) => {
    const history = columnHistory(object);
    const refs = history.occurrences;
    let changed = false;
    for (const token of templateTokens(object.text, refs, history.fragments)) {
      if (token.fragment) continue;
      const { source, quoted, identifier, offset, raw } = token;
      const prior = refs.get(offset);
      if (prior?.decision === "legacyDate") {
        // Earlier saves postponed this decision until a matching table appeared.
        refs.set(offset, { source, decision: "pending", column: "dt" });
      } else if (token.inner && identifier !== "dt" && !prior?.decision) {
        // Choosing the old layout explicitly chooses each surviving CSV field.
        refs.set(offset, { source, column: identifier, decision: "field" });
      } else if (prior?.decision || prior?.column !== undefined) {
        continue;
      } else if (identifier === "dt" && (token.inner || savedVersion === 1 || savedVersion === "unversioned")) {
        refs.set(offset, { source, decision: "pending", column: "dt" });
      } else if (quoted !== undefined && savedVersion === "unversioned") {
        refs.set(offset, { source, column: JSON.parse(quoted), decision: "pending" });
      } else if (!quoted && identifier === undefined && (savedVersion === 1 || savedVersion === "unversioned") &&
          parseDateOffset(raw)) {
        // The original editor always evaluated this exact dt-offset grammar as
        // a date, but an integrated label could also have meant a same-shaped
        // column or plain text. Keep the source and every possible meaning.
        refs.set(offset, { source, column: columnKey(undefined, raw), decision: "pending" });
      } else if (identifier !== undefined && identifier !== "dt" && source !== columnPlaceholder(identifier)) {
        refs.set(offset, { source, column: identifier });
      } else if (!quoted && !identifier && savedVersion === "unversioned" && !manualCsv) {
        refs.set(offset, { source, decision: "legacy" });
      } else {
        continue;
      }
      changed = true;
    }
    if (changed) recordColumnHistory(object, history, depth);
  });
}

export function rememberCanvasColumnBindings(canvas: fabric.Canvas, headers: ReadonlySet<string>, sourceHeaders = headers) {
  visitTextObjects(canvas, (obj, depth) => rememberTextColumnBindings(obj, headers, depth, undefined, sourceHeaders));
}

export type PendingColumn = { object: TextObject; offset: number; source: string; columns: string[]; date: boolean; innerKeys: string[]; location: string; bodyOffset?: number; enclosure?: { saved: string[]; adjustable: boolean }; edge?: "prefix" | "suffix" };

export function savedColumnDecisions(
  canvas: fabric.Canvas,
  include?: (object: fabric.BaseFabricObject) => boolean,
) {
  const pending: PendingColumn[] = [];
  let requiresCsv = false;
  visitTextObjects(canvas, (object, _depth, path) => {
    const { occurrences, fragments } = columnHistory(object);
    const enclosures = new Map<number, PendingColumn>();
    for (const token of templateTokens(object.text, occurrences, fragments)) {
      const { source, offset, quoted, identifier, inner, fragment, bodyOffset, raw } = token;
      const ref = fragment ?? occurrences.get(offset);
      if (fragment?.enclosures) {
        requiresCsv = true;
        for (const field of fragment.enclosures) {
          const { start, source: outer, columns, date } = field;
          let choice = enclosures.get(start);
          if (!choice) {
            choice = { object, offset: start, source: outer, bodyOffset, columns, date, innerKeys: [], location: path,
              enclosure: { saved: [], adjustable: false } };
            enclosures.set(start, choice);
            pending.push(choice);
          }
          const option = choice.enclosure!;
          option.saved.push(fragment.column ?? fragment.source);
          option.adjustable ||= fragment.column !== undefined && ((fragment.possibleStart ?? offset) < offset ||
            (fragment.possibleEnd ?? fragment.end) > fragment.end);
        }
        continue;
      }
      if (ref?.decision === "calendar" || ref?.decision === "nested" || ref?.decision === "sequence") continue;
      if (ref?.decision === "field" || (inner && identifier !== "dt" && ref?.decision !== "literal") ||
          (quoted !== undefined && ref?.decision !== "literal")) requiresCsv = true;
      if (fragment?.column !== undefined && fragment.decision !== "pending") {
        for (const edge of ["prefix", "suffix"] as const) {
          const start = edge === "prefix" ? fragment.possibleStart ?? offset : fragment.end;
          const end = edge === "prefix" ? offset : fragment.possibleEnd ?? fragment.end;
          if (start < end) pending.push({ object, offset: start, bodyOffset, edge, source: object.text.slice(start, end),
            columns: [fragment.column], date: false, innerKeys: [], location: path });
        }
      }
      if (ref?.decision === "pending" && ref.column !== undefined) {
        const rawOffset = quoted === undefined && identifier === undefined && parseDateOffset(raw) !== undefined;
        const columns = quoted !== undefined
          ? [source.slice(1, -1), JSON.parse(quoted)]
          : rawOffset
            ? [...new Set([ref.column, raw.split("|", 1)[0].trim(), source.slice(1, -1)].filter(Boolean))]
            : [ref.column];
        const innerKeys = quoted === undefined ? [] : [...new Set(Array.from(innerFields(source), match => match[1]))];
        pending.push({ object, offset, bodyOffset, source: fragment ? object.text.slice(offset, fragment.end) : source, columns,
          date: isDateSyntax(identifier, raw), innerKeys, location: path });
      }
    }
  }, include);
  return { pending, requiresCsv };
}

export type ColumnChoice = { enclosure: "new"; column?: string } | { enclosure: "date" | "separate" | "edges" } | { affix: string } | "literal" | "date" | "nested" | { column: string };

export function resolveColumnChoice(choice: PendingColumn, selection: ColumnChoice) {
  const { object, offset, source } = choice;
  const history = columnHistory(object);
  const fragment = choice.bodyOffset === undefined ? undefined : history.fragments?.get(choice.bodyOffset);
  if (typeof selection === "object" && "enclosure" in selection) {
    const field = fragment?.enclosures?.find(item => item.start === offset && item.source === source);
    if (!choice.enclosure || !field) return false;
    const useCompleteField = selection.enclosure === "new" || selection.enclosure === "date";
    const selectedColumn = selection.enclosure === "new" ? selection.column ?? choice.columns[0] : undefined;
    if (selection.enclosure === "new" && (selectedColumn === undefined || !field.columns.includes(selectedColumn))) return false;
    if (selection.enclosure === "date" && !field.date) return false;
    const fragments = new Map(history.fragments);
    const refs: ColumnOccurrences = new Map(history.occurrences);
    refs.boundaries = history.occurrences.boundaries;
    for (const [body, peer] of fragments) {
      if (!peer.enclosures?.includes(field)) continue;
      if (useCompleteField) fragments.delete(body);
      else {
        const end = body + peer.source.length - 6;
        fragments.set(body, { ...peer, start: body, end, enclosures: undefined, separate: true, reviewBeforeRestore: false,
          possibleStart: selection.enclosure === "edges" ? peer.possibleStart : body,
          possibleEnd: selection.enclosure === "edges" ? peer.possibleEnd : end });
      }
    }
    if (useCompleteField) {
      for (const pos of refs.keys()) if (pos >= offset && pos < offset + source.length) refs.delete(pos);
      refs.boundaries = refs.boundaries?.filter(pos => pos <= offset || pos >= offset + source.length);
      refs.set(offset, selectedColumn !== undefined ? { source, column: selectedColumn, decision: "field" } : { source, decision: "date" });
      // Keep other overlapping interpretations from crossing this confirmed
      // field after reopening or resolving a neighbouring choice.
      const cuts = new Set(refs.boundaries);
      if (offset > 0) cuts.add(offset);
      if (offset + source.length < object.text.length) cuts.add(offset + source.length);
      refs.boundaries = [...cuts].sort((a, b) => a - b);
      // Compact decisions count visible occurrences, including unchanged equal peers.
      for (const token of templateTokens(object.text, refs, fragments)) {
        if (!token.fragment && !refs.has(token.offset)) refs.set(token.offset, { source: token.source });
      }
    }
    recordColumnHistory(object, { ...history, fragments: orderedFragments(fragments, object.text, refs.boundaries), occurrences: refs });
    return true;
  }
  if (typeof selection === "object" && "affix" in selection) {
    if (!choice.edge || !fragment || choice.bodyOffset === undefined || fragment.column !== choice.columns[0]) return false;
    const prefix = choice.edge === "prefix";
    const start = prefix ? fragment.possibleStart ?? fragment.start : fragment.end;
    const end = prefix ? fragment.start : fragment.possibleEnd ?? fragment.end;
    if (start >= end || start !== offset || object.text.slice(start, end) !== source) return false;
    if (!(prefix ? source.startsWith(selection.affix) : source.endsWith(selection.affix))) return false;
    const boundary = prefix ? start + selection.affix.length : end - selection.affix.length;
    const fragments = new Map(history.fragments);
    fragments.set(choice.bodyOffset, prefix ? { ...fragment, start: boundary, possibleStart: boundary }
      : { ...fragment, end: boundary, possibleEnd: boundary });
    // If two interrupted fields touch, neither can claim an affix that the
    // user explicitly chose to print between them.
    for (const [body, peer] of fragments) {
      if (body < choice.bodyOffset && prefix && (peer.possibleEnd ?? peer.end) > start) {
        fragments.set(body, { ...peer, possibleEnd: start });
      } else if (body > choice.bodyOffset && !prefix && (peer.possibleStart ?? peer.start) < end) {
        fragments.set(body, { ...peer, possibleStart: end });
      }
    }
    recordColumnHistory(object, { ...history, fragments: orderedFragments(fragments, object.text, history.occurrences.boundaries) });
    return true;
  }
  const column = typeof selection === "object" ? selection.column : undefined;
  const ref = fragment ?? history.occurrences.get(offset);
  if (ref?.decision !== "pending" || (column !== undefined && !choice.columns.includes(column))) return false;
  if ((fragment ? object.text.slice(fragment.start, fragment.end) : ref.source) !== source) return false;
  if (selection === "nested" && !choice.innerKeys.length) return false;
  if (selection === "date" && !choice.date) return false;
  const decision: ColumnReference = typeof selection === "object"
    ? { source: ref.source, column: selection.column, decision: "field" }
    : { source: ref.source, decision: selection };
  // Replace the occurrence so earlier undo snapshots retain the pending choice.
  if (fragment && choice.bodyOffset !== undefined) {
    const fragments = new Map(history.fragments);
    fragments.set(choice.bodyOffset, { ...fragment, ...decision, column });
    recordColumnHistory(object, { ...history, fragments });
  } else {
    const refs: ColumnOccurrences = new Map(history.occurrences);
    refs.boundaries = history.occurrences.boundaries;
    refs.set(offset, decision);
    includeOccurrencePlaceholders(object, history.occurrences, history.fragments, refs, ref.source);
    recordColumnHistory(object, { ...history, occurrences: refs });
  }
  return true;
}

export function rememberTextColumnBindings(
  obj: TextObject, headers: ReadonlySet<string>, depth?: number, edit?: TextEdit | number, sourceHeaders = headers,
) {
  const hasColumn = (key: string) => headers.has(key);
  const typed = typeof edit === "object" ? edit.typedRange : undefined;
  const matches: ColumnOccurrences = new Map();
  const history = columnHistory(obj, edit);
  const previous = history.occurrences;
  matches.boundaries = previous.boundaries;
  for (const token of templateTokens(obj.text, previous, history.fragments)) {
    if (token.fragment) continue;
    const { source, offset } = token;
    const prior = previous.get(offset);
    if (typed && (!typed.codeInput || source === serialToken || calendarToken.test(source)) && !prior &&
        offset < typed.newEnd && offset + source.length > typed.start && !token.inner) {
      matches.set(offset, { source, decision: "literal" });
      continue;
    }
    const { key } = resolveToken(token, prior, hasColumn);
    const canonical = key !== undefined && !token.inner &&
      (source === columnPlaceholder(key) || source === `{[${JSON.stringify(key)}]}`);
    if (prior?.decision || prior?.column !== undefined || key === undefined ||
        (key !== "dt" && !canonical)) {
      const reference = prior?.source === source ? prior : { source };
      if (reference.decision === "legacy" && key !== undefined) {
        // Non-ASCII identifiers became fields in A07. With an active table,
        // even a missing identifier can change whether the user may print.
        if (hasColumn(key) || (sourceHeaders.size && IDENTIFIER.test(key))) {
          const original = source.slice(1, -1);
          reference.column = sourceHeaders.has(original) ? original : key;
          reference.decision = "pending";
        }
      } else if (!reference.decision && key !== undefined && hasColumn(key)) {
        reference.column = key;
      }
      matches.set(offset, reference);
    } else if (canonical && key !== undefined && hasColumn(key)) {
      // Some version 2 files inserted the canonical column placeholder in the
      // Data panel without per-occurrence metadata. With a matching table it is
      // the same normal field as a newly inserted one: raw by default, with an
      // explicit per-field toggle. Typed text carries a literal decision.
      // An older unmarked occurrence still takes the row value when another
      // equal position was marked explicitly; only that position's own choice
      // may decide whether it prints the cell raw or expands it.
      matches.set(offset, { source, column: key });
    } else {
      // Equal tokens can carry different choices. Keep their positions in the compact encoding.
      matches.set(offset, { source });
    }
  }
  recordColumnHistory(obj, { ...history, occurrences: matches }, depth);
}

export type TextContentStep = {
  text: string;
  edit: TextEdit;
  inputType?: string;
  /** The range the textarea reported after this input, including native Undo/Redo. */
  after?: HistorySelection;
};

type ContentCheckpoint = {
  text: string;
  bindings: TextObject["labelDeskCsvBindings"];
  fragments: TextObject["labelDeskCsvFragments"];
  /** Real textarea selections around the edits touching this boundary:
   * `before` is where the next edit started, `after` where this one ended.
   * Native Undo restores the former while native Redo restores the latter. */
  before?: HistorySelection;
  after?: HistorySelection;
};
type ContentEditHistory = { checkpoints: ContentCheckpoint[]; cursor: number; redoTargets: number[] };

// The browser owns the textarea's undo transactions. Keep the binding state of
// each value the field passed through, so native Undo/Redo restores the decision
// that belonged to that step instead of diffing the restored text as a new edit.
// The history is per object: the same DOM textarea serves other labels, and an
// identical string reached from another object or history must not adopt it.
const contentEditHistories = new WeakMap<object, ContentEditHistory>();

function contentCheckpoint(object: TextObject): ContentCheckpoint {
  return { text: object.text, bindings: object.labelDeskCsvBindings, fragments: object.labelDeskCsvFragments };
}

/** Align the stored checkpoints with the object's committed value. Other
 * controls can change the binding decision without touching the text. */
function resumeContentEditHistory(object: TextObject): ContentEditHistory {
  const current = contentCheckpoint(object);
  const history = contentEditHistories.get(object);
  const checkpoint = history?.checkpoints[history.cursor];
  if (!history || !checkpoint || textareaValue(checkpoint.text) !== textareaValue(current.text)) {
    const fresh = { checkpoints: [current], cursor: 0, redoTargets: [] };
    contentEditHistories.set(object, fresh);
    return fresh;
  }
  // Another control may have refreshed the decision without touching the text.
  // Keep the boundary's recorded selections so its native transactions still
  // resolve, and let the next real edit replace them.
  history.checkpoints[history.cursor] = { ...current, before: checkpoint.before, after: checkpoint.after };
  return history;
}

/** Walk the recorded checkpoints in the native direction. Equal-looking values
 * can occur inside one browser transaction, so the real selection restored by
 * Undo/Redo and the recorded redo endpoint identify the boundary; only a
 * checkpoint from this object's own sequence can supply its decisions. */
function restoreContentCheckpoint(
  object: TextObject, history: ContentEditHistory, text: string, undo: boolean, selection?: HistorySelection,
) {
  const value = textareaValue(text);
  const redoTarget = undo ? undefined : history.redoTargets.pop();
  const candidates: HistoryCandidate[] = [];
  for (let index = history.cursor + (undo ? -1 : 1); index >= 0 && index < history.checkpoints.length; index += undo ? -1 : 1) {
    const checkpoint = history.checkpoints[index];
    if (textareaValue(checkpoint.text) !== value) continue;
    candidates.push({ index, selection: undo ? checkpoint.before : checkpoint.after });
  }
  const target = selectHistoryTarget(candidates, redoTarget, selection);
  if (target === undefined) return false;
  if (undo) history.redoTargets.push(history.cursor);
  const checkpoint = history.checkpoints[target.index];
  object.set("text", checkpoint.text);
  recordColumnHistory(object, readColumnHistory(checkpoint.text, checkpoint.bindings, checkpoint.fragments));
  history.cursor = target.index;
  return true;
}

/** Replay the input events a content textarea saw before it blurred. Each step
 * carries the real selection, so only a confirmed date that was edited inside
 * its own value keeps its date meaning. Without this, the change handler could
 * only diff the final value against the previous one and could not distinguish
 * a digit edit from replacing the whole token with text of the same shape.
 * Native Undo/Redo carries the restored value and selection; that range picks
 * the matching snapshot for this field, including across a blur and refocus.
 * Returns true only when the replay leaves a state different from the one the
 * field opened with. */
export function replayTextContentEdits(object: TextObject, steps: readonly TextContentStep[]): boolean {
  // Imported CRLF text is shown as LF by the textarea. Map the saved positions
  // once, then apply the real input steps in the field's own coordinates.
  const state = () => JSON.stringify([object.text, object.labelDeskCsvBindings ?? null, object.labelDeskCsvFragments ?? null]);
  const before = object.text;
  const prior = state();
  // Keep the stored source and decisions, so a native Undo that returns the
  // field to its opening value can put them back instead of the LF view.
  const stored = snapshotColumnHistory(object);
  if (!normalizeTextareaHistory(object)) return false;
  // Normalization moves the in-memory positions but keeps the serialized
  // bindings in the file's coordinates. Re-encode them so checkpoints address
  // the same text Undo and Redo will hand back.
  if (object.text !== before) recordColumnHistory(object, columnHistory(object));
  const opening = state();
  const history = resumeContentEditHistory(object);
  const openingIndex = history.cursor;
  let atOpening = true;
  if (object.text !== before) {
    // The field opened on a normalized LF view of imported source. Keep the
    // stored characters and decisions at that boundary: a native Undo that
    // returns here must restore them instead of the textarea's copy, even
    // after the opening edit was committed and the field was focused again.
    history.checkpoints[openingIndex] = {
      ...history.checkpoints[openingIndex],
      text: stored.text, bindings: stored.bindings, fragments: stored.fragments,
    };
  }
  for (const step of steps) {
    if (step.inputType === "historyUndo" || step.inputType === "historyRedo") {
      if (restoreContentCheckpoint(object, history, step.text, step.inputType === "historyUndo", step.after)) {
        atOpening = history.cursor === openingIndex;
        continue;
      }
    }
    const sameText = textareaValue(object.text) === step.text;
    const selection = step.edit.selection;
    // An unchanged value only describes a replacement if an insertion
    // consumed a nonempty selection. A stray input or unmatched native
    // history event must not invalidate the binding.
    if (sameText && (!step.inputType?.startsWith("insert") || !selection ||
        selection[0] >= selection[1] || step.edit.caret !== selection[1])) continue;
    // A native Undo may have restored stored source characters. This input
    // belongs to the textarea's LF coordinates, so move the object to that
    // view before classifying the edit.
    if (object.text !== textareaValue(object.text)) normalizeTextareaHistory(object);
    // Preserve the code editor's existing CSV and date syntax. Authored
    // serial and calendar markers need an explicit literal decision, including when a CSV
    // column named serial is loaded later.
    const range = changedRange(object.text, step.text, step.edit);
    if (!sameText) object.set("text", step.text);
    rememberTextColumnBindings(object, new Set(), undefined, {
      ...step.edit, typedRange: { ...range, codeInput: true },
    });
    // A new edit after Undo discards the redo branch, like the textarea itself.
    // Record the real selections with the boundaries they belong to.
    history.checkpoints.length = history.cursor + 1;
    history.checkpoints[history.cursor] = { ...history.checkpoints[history.cursor], before: step.edit.selection };
    history.checkpoints.push({ ...contentCheckpoint(object), after: step.after });
    history.redoTargets.length = 0;
    history.cursor++;
    atOpening = false;
  }
  if (atOpening || state() === opening) {
    // Native Undo withdrew every edit back to this focus's opening boundary.
    // Restore the stored text, bindings and positions exactly, not the LF copy.
    restoreColumnHistory(object, stored);
    return false;
  }
  if (object.text !== stored.text && object.text === textareaValue(stored.text)) {
    // The replay changed only decisions (for example retyping the same token
    // as literal text). Keep the authored characters and move those decisions
    // back onto their original positions instead of committing the LF view.
    restoreSourceText(object, stored.text);
  }
  // Callers skip a document history entry when the field ended exactly where
  // it started, including the binding decision that native Undo restored.
  return state() !== prior;
}

/** Append a resolved variable at the end and record its per-occurrence decision.
 * The offset boundary keeps the new token separate from incomplete literal
 * syntax the user typed before it. */
function appendReference(object: TextObject, source: string, reference: ColumnReference) {
  newCodeExamples.delete(object);
  const history = columnHistory(object);
  const offset = object.text.length;
  const appended = object.text + source;
  const widthBeforeInsert = object instanceof TextboxExt ? object.width : 0;
  if (object instanceof TextboxExt) {
    object.insertChars(source, undefined, object._text.length);
    // Fabric inserts the character styles but rebuilds the text with LF.
    // The prefix still owns its original UTF-16 field and fragment positions.
    if (object.text !== appended) object.set("text", appended);
  } else {
    object.set("text", appended);
  }
  const refs: ColumnOccurrences = new Map(history.occurrences);
  refs.boundaries = [...new Set([...(history.occurrences.boundaries ?? []), offset])].filter(Boolean);
  refs.set(offset, reference);
  // Include all equal peers when writing the compact per-occurrence decisions.
  for (const token of templateTokens(object.text, refs, history.fragments)) {
    if (!token.fragment && !refs.has(token.offset)) refs.set(token.offset, { source: token.source });
  }
  recordColumnHistory(object, { ...history, text: object.text, occurrences: refs });
  if (object instanceof TextboxExt && object.fontAutoSize) object.shrinkText(widthBeforeInsert);
}

export function canAppendField(object: fabric.FabricObject | null | undefined): object is TextboxExt | Barcode | QRCode {
  return (object instanceof Barcode || object instanceof QRCode ||
    (object instanceof TextboxExt && !object.labelDeskSequence)) && !isObjectLocked(object);
}

/** Append to a known character boundary, including after incomplete template syntax. */
export function appendColumnField(box: TextboxExt | Barcode | QRCode, column: string) {
  const example = newCodeExamples.get(box);
  if (example && !example.retyped && example.text === box.text) box.set("text", "");
  const source = columnPlaceholder(column);
  appendReference(box, source, { source, column, decision: "field" });
}

export function appendCalendarField(object: fabric.FabricObject, baseId = "", format?: string) {
  if (!(object instanceof TextboxExt || object instanceof Barcode || object instanceof QRCode)) return;
  if (isObjectLocked(object) || (object instanceof TextboxExt && object.labelDeskSequence)) return;
  if (object instanceof TextboxExt && object.isEditing) object.exitEditing();
  const config = newCalendarField(baseId);
  if (format) config.format = format;
  const fields = readCalendarFields(object.labelDeskDates);
  let i = 1;
  while (fields[`{date:${i}}`]) i++;
  const source = `{date:${i}}`;
  object.labelDeskDates = { ...fields, [source]: config };
  appendReference(object, source, { source, decision: "calendar" });
  return source;
}

export function removeCalendarField(object: fabric.FabricObject, entry: CalendarEntry) {
  if (!(object instanceof TextboxExt || object instanceof Barcode || object instanceof QRCode)) return false;
  if (object !== entry.owner || isObjectLocked(object)) return false;
  if (object instanceof TextboxExt && object.isEditing) object.exitEditing();
  const { offset, token } = entry;
  if (columnHistory(object).occurrences.get(offset)?.decision !== "calendar") return false;
  const end = offset + token.length;
  const text = object.text.slice(0, offset) + object.text.slice(end);
  if (object instanceof TextboxExt) {
    const range = object.fromStringToGraphemeSelection(offset, end, object.text);
    object.removeChars(range.selectionStart, range.selectionEnd);
  }
  if (object.text !== text) object.set("text", text);
  rememberTextColumnBindings(object, new Set(), undefined, { selection: [offset, end], caret: offset });
  return true;
}

export function appendSequenceVariable(object: fabric.FabricObject): boolean {
  if (!(object instanceof TextboxExt || object instanceof Barcode || object instanceof QRCode)) return false;
  if (isObjectLocked(object) || (object instanceof TextboxExt && object.labelDeskSequence)) return false;
  if (object instanceof TextboxExt && object.isEditing) object.exitEditing();
  object.labelDeskInlineSequence = { ...(sharedSequence(object.canvas?.getObjects() ?? [object]) ?? defaultSequence) };
  appendReference(object, serialToken, { source: serialToken, decision: "sequence" });
  return true;
}

/** A confirmed CSV field is either an explicit modern choice or one of the
 * older exact pairs that already printed as a field. Pending, literal, date
 * and nested choices keep their own meaning and are never shown as fields. */
const isConfirmedField = (ref: ColumnReference | undefined) =>
  ref?.column !== undefined && (ref.decision === "field" || ref.decision === undefined);

type FieldSample = { example?: string; duplicateColumn?: string };

export function textFieldParts(box: TextObject, sample?: {
  row?: Record<string, string>;
  formatDate: PrintDateFormatter;
  duplicateHeaders?: ReadonlySet<string>;
}) {
  const { occurrences, fragments } = columnHistory(box);
  const parts: (FieldSample & { text: string; column?: string; expanded?: boolean; fieldOffset?: number; sequence?: boolean; date?: boolean; dateOption?: number })[] = [];
  const expandedCells = new Map<string, FieldSample>();
  const fieldSample = (key: string, expand: boolean): FieldSample => {
    if (sample?.duplicateHeaders?.has(key)) return { duplicateColumn: key };
    if (!sample?.row || !Object.hasOwn(sample.row, key)) return {};
    const raw = sample.row[key];
    if (!expand) return { example: raw };
    const cached = expandedCells.get(key);
    if (cached) return cached;
    const budget: ExpansionBudget = { remaining: EXPAND_CHAR_BUDGET, duplicateHeaders: sample.duplicateHeaders };
    const example = expandCellReferences(raw, sample.row, sample.formatDate, new Set([key]), 0, budget);
    const result = budget.duplicateColumn === undefined ? { example } : { duplicateColumn: budget.duplicateColumn };
    expandedCells.set(key, result);
    return result;
  };
  let end = 0;
  for (const token of templateTokens(box.text, occurrences, fragments)) {
    const ref = token.fragment ?? occurrences.get(token.offset);
    const field = isConfirmedField(ref);
    const dateSyntax = isDateSyntax(token.identifier, token.raw);
    // A typed offset is literal until the user explicitly chooses the date
    // meaning. Offer the same per-occurrence action on text, barcode and QR.
    const typedOffset = token.identifier === undefined && parseDateOffset(token.raw) !== undefined;
    const dateOption = dateSyntax && (ref?.decision === "literal" ||
      (typedOffset && !ref?.column && ref?.decision !== "date" && ref?.decision !== "pending"));
    const date = ref?.decision === "calendar" || (dateSyntax && !ref?.column && ref?.decision !== "pending" && !dateOption);
    const serial = ref?.decision === "sequence";
    if (!field && !dateOption && !date && !serial) continue;
    if (end < token.offset) parts.push({ text: box.text.slice(end, token.offset) });
    end = token.fragment?.end ?? token.offset + token.source.length;
    // Samples are display-only. Reuse the stored decision for this occurrence,
    // including when a literal or a date has the same spelling as a CSV field.
    let display: FieldSample = {};
    if (sample && date && ref?.decision !== "calendar") {
      const example = cellDateValue(token, sample.formatDate);
      if (example !== undefined) display = { example };
    } else if (sample && field && ref?.column !== undefined) {
      display = fieldSample(ref.column, !!ref.expand);
    }
    parts.push({ text: box.text.slice(token.offset, end), column: field ? ref!.column : undefined,
      ...display,
      expanded: field ? ref!.expand === true : undefined,
      fieldOffset: field ? token.fragment ? token.bodyOffset : token.offset : undefined,
      ...(serial && { sequence: true }), date, dateOption: dateOption ? token.offset : undefined });
  }
  if (end < box.text.length) parts.push({ text: box.text.slice(end) });
  return parts;
}

/** Turn "expand references" on or off for exactly one confirmed field. The
 * choice is stored with the object's other per-occurrence CSV decisions, so
 * it takes part in undo, library saves and JSON round trips. */
export function setFieldExpansion(box: TextObject, offset: number, expand: boolean) {
  const history = columnHistory(box);
  const fragment = history.fragments?.get(offset);
  const ref = fragment ?? history.occurrences.get(offset);
  if (!isConfirmedField(ref)) return false;
  const next: ColumnReference = { ...ref!, decision: "field", expand: expand || undefined };
  if (fragment) {
    const fragments = new Map(history.fragments ?? []);
    fragments.set(offset, { ...fragment, ...next });
    recordColumnHistory(box, { ...history, fragments });
  } else {
    const refs: ColumnOccurrences = new Map(history.occurrences);
    refs.boundaries = history.occurrences.boundaries;
    refs.set(offset, next);
    includeOccurrencePlaceholders(box, history.occurrences, history.fragments, refs, ref!.source);
    recordColumnHistory(box, { ...history, occurrences: refs });
  }
  return true;
}

export function useTextDate(box: TextObject, offset: number) {
  const history = columnHistory(box);
  const ref = history.occurrences.get(offset);
  if (ref && (ref.column !== undefined ||
      (ref.decision !== undefined && ref.decision !== "literal"))) return;
  const token = [...templateTokens(box.text, history.occurrences, history.fragments)]
    .find(item => !item.fragment && item.offset === offset && isDateSyntax(item.identifier, item.raw));
  if (!token || (token.identifier === "dt" && ref?.decision !== "literal")) return;
  const refs: ColumnOccurrences = new Map(history.occurrences);
  refs.boundaries = history.occurrences.boundaries;
  refs.set(offset, { source: ref?.source ?? token.source, decision: "date" });
  includeOccurrencePlaceholders(box, history.occurrences, history.fragments, refs, token.source);
  recordColumnHistory(box, { ...history, occurrences: refs });
}

// Capture both wall time and offset so even a zone change cannot alter a confirmed label.
export function capturePrintTime() {
  const local = dayjs(Date.now());
  // Day.js captures the local calendar fields, but format() reads utcOffset()
  // on demand. Pin that getter on this instance without converting its date.
  const offsetMinutes = local.utcOffset();
  const pin = (date: Dayjs) => {
    Object.defineProperty(date, "utcOffset", { value: () => offsetMinutes, configurable: true });
    return date;
  };
  pin(local);
  // Offsets are applied to this one snapshot, never to each other or to now().
  // The shifted result must report the offset in force at the target date: a
  // January label shifted into July prints +02:00 in Europe/Paris, not the
  // captured winter offset.
  return (format?: string, offset?: PrintDateOffset) =>
    (offset ? local.add(offset.value, offset.unit) : local).format(format || "YYYY-MM-DD HH:mm:ss");
}

type RowReplacement = { start: number; end: number; outputStart: number; outputEnd: number; isColumn: boolean };
type PrintDateFormatter = ReturnType<typeof capturePrintTime>;

// NiimBlue stops after ten substitutions. A self or mutual reference would
// otherwise reinsert the same value over and over; remember the keys on the
// current branch and leave a repeated token as written. A small output budget
// additionally keeps a non-cyclic fan-out from growing without bound.
const EXPAND_LIMIT = 10;
const EXPAND_CHAR_BUDGET = 1_000_000;

/** Resolve one token found inside a CSV cell. The original NiimBlue
 * preprocessor let a row value win over the built-in date and otherwise
 * formatted {dt...}; unknown tokens simply stay as written. */
function cellTokenKey(token: TemplateToken, variables: Record<string, string>) {
  const { quoted, identifier, raw } = token;
  if (quoted !== undefined) {
    const key: string = JSON.parse(quoted);
    return Object.hasOwn(variables, key) ? key : undefined;
  }
  if (identifier !== undefined) {
    if (Object.hasOwn(variables, identifier)) return identifier;
    return identifier === "dt" ? "" : undefined;
  }
  const offset = parseDateOffset(raw);
  if (offset) return Object.hasOwn(variables, "dt") ? "dt" : "";
  const key = columnKey(undefined, raw);
  return Object.hasOwn(variables, key) ? key : undefined;
}

function cellDateValue(token: TemplateToken, formatDate: PrintDateFormatter) {
  if (token.identifier === "dt") return formatDate(token.filter?.trim());
  const offset = parseDateOffset(token.raw);
  return offset ? formatDate(offset.format, { value: offset.value, unit: offset.unit }) : undefined;
}

type ExpansionBudget = {
  remaining: number;
  // Only editor examples can receive a table with duplicate headers.
  duplicateHeaders?: ReadonlySet<string>;
  duplicateColumn?: string;
};

/** Expand row references inside one field's cell value. A cycle stops at its
 * raw token, unknown keys stay as written, and the tenth nested substitution
 * is the last one. The budget only guards against pathological fan-out. */
function expandCellReferences(
  value: string, variables: Record<string, string>, formatDate: PrintDateFormatter,
  stack: ReadonlySet<string>, depth: number, budget: ExpansionBudget,
) {
  const { occurrences, fragments } = readColumnHistory(value, undefined, undefined);
  let result = "";
  let end = 0;
  for (const token of templateTokens(value, occurrences, fragments)) {
    const key = cellTokenKey(token, variables);
    if (key === undefined) continue;
    let replacement: string | undefined;
    if (depth >= EXPAND_LIMIT) {
      // The tenth nested substitution already produced this text. Dates and
      // row references found inside it are printed as written, just like the
      // original ten-pass preprocessor stops before another pass.
    } else if (key === "") {
      replacement = cellDateValue(token, formatDate);
    } else if (!stack.has(key) && budget.remaining > 0) {
      if (budget.duplicateHeaders?.has(key)) {
        budget.duplicateColumn = key;
        return "";
      }
      replacement = expandCellReferences(variables[key], variables, formatDate,
        new Set([...stack, key]), depth + 1, budget);
    }
    if (replacement === undefined) continue;
    result += value.slice(end, token.offset) + replacement;
    end = token.offset + token.source.length;
    budget.remaining -= replacement.length;
  }
  return result + value.slice(end);
}

// Use the same final content for encoding checks, layout and rasterization.
// Substitution is single-pass so affixes cannot introduce another variable.
export function printContent(
  object: { labelDeskCsvBindings?: unknown; labelDeskCsvFragments?: unknown; labelDeskInlineSequence?: unknown },
  text: string, variables: Record<string, string> | undefined, formatDate = capturePrintTime(),
  sequenceIndex = 0, replacements?: RowReplacement[], calendar?: ReadonlyMap<string, string>,
) {
  const config = object.labelDeskInlineSequence as Sequence | undefined;
  return preprocessString(text, variables, object.labelDeskCsvBindings, object.labelDeskCsvFragments, formatDate,
    replacements, config && sequenceValue(config, sequenceIndex), calendar);
}

export const preprocessString = (
  input: string, variables?: Record<string, string>, bindings?: unknown, savedFragments?: unknown, formatDate = capturePrintTime(),
  replacements?: RowReplacement[], serial?: string, calendar?: ReadonlyMap<string, string>,
): string => {
  const hasColumn = (key: string) => variables !== undefined && Object.hasOwn(variables, key);
  const { occurrences, fragments } = readColumnHistory(input, bindings, savedFragments);
  let result = "";
  let end = 0;
  for (const token of templateTokens(input, occurrences, fragments)) {
    const reference = token.fragment ?? occurrences.get(token.offset);
    const { key, date, filter, offset } = resolveToken(token, reference, hasColumn);
    let value: string;
    if (reference?.decision === "calendar") {
      value = calendar?.get(token.source) ?? token.source;
    } else if (reference?.decision === "sequence" && serial !== undefined) {
      value = serial;
    } else {
      if (key === undefined || (!date && !hasColumn(key))) continue;
      value = date ? formatDate(filter, offset)
        : reference?.expand ? expandCellReferences(variables![key], variables!, formatDate,
          new Set([key]), 0, { remaining: EXPAND_CHAR_BUDGET }) : variables![key];
    }
    result += input.slice(end, token.offset);
    const outputStart = result.length;
    result += value;
    end = token.fragment?.end ?? token.offset + token.source.length;
    if (replacements && input.slice(token.offset, end) !== value) {
      replacements.push({ start: token.offset, end, outputStart, outputEnd: result.length, isColumn: key !== undefined && !date });
    }
  }
  return result + input.slice(end);
};

export const extractVariableKeys = (input: string, headers?: ReadonlySet<string>, bindings?: unknown, includeDates = true, savedFragments?: unknown): string[] => {
  const result = new Set<string>();
  const { occurrences, fragments } = readColumnHistory(input, bindings, savedFragments);
  const hasColumn = (key: string) => headers?.has(key) ?? false;
  for (const token of templateTokens(input, occurrences, fragments)) {
    const { key, date } = resolveToken(token, token.fragment ?? occurrences.get(token.offset), hasColumn);
    if (key !== undefined && (includeDates || !date)) result.add(key);
  }
  return [...result];
};

// CSV bindings address UTF-16 offsets. Fabric styles address a grapheme on
// an unwrapped line, and one line break can occupy two source characters.
function* stylePositions(box: TextboxExt, text: string) {
  let offset = 0;
  let line = 0;
  for (const paragraph of text.split(/\r?\n/)) {
    let column = 0;
    for (const character of box.graphemeSplit(paragraph)) {
      yield { offset, line, column };
      offset += character.length;
      column++;
    }
    offset += text.startsWith("\r\n", offset) ? 2 : 1;
    line++;
  }
}

function stylesForRow(box: TextboxExt, text: string, replacements: RowReplacement[]) {
  const source = stylePositions(box, box.text);
  let original = source.next().value;
  let next = source.next().value;
  const advance = () => {
    original = next;
    next = source.next().value;
  };
  const styles: fabric.TextStyle = {};
  let replacementIndex = 0;
  let shift = 0;
  for (const cell of stylePositions(box, text)) {
    let field = replacements[replacementIndex];
    while (field && field.outputEnd <= cell.offset) {
      shift = field.end - field.outputEnd;
      field = replacements[++replacementIndex];
    }
    const inside = field && field.outputStart <= cell.offset;
    const offset = inside ? field.start : cell.offset + shift;
    while (next && next.offset <= offset) advance();
    const style = original && box.styles[original.line]?.[original.column];
    if (style) (styles[cell.line] ??= {})[cell.column] = { ...style };
    // Keep successive field styles on the value and extend the last one if
    // the value is longer. The following literal resumes at its own offset.
    if (inside && next && next.offset < field.end) advance();
  }
  return styles;
}

/** Only used for initial companion placement. Measure a detached textbox:
 * spaces in the printed date or its prefix can wrap where the token did not.
 * Keep the editor object's layout, styles and history entirely untouched. */
export function calendarTextBounds(source: TextboxExt, formatDate: PrintDateFormatter, values?: ReadonlyMap<string, string>) {
  const replacements: RowReplacement[] = [];
  const text = printContent(source, source.text, undefined, formatDate, 0, replacements, values);
  const { left, top, originX, originY, angle, scaleX, scaleY, skewX, skewY, flipX, flipY, strokeWidth, strokeUniform,
    fontFamily, fontSize, fontWeight, fontStyle, charSpacing, lineHeight, textAlign, direction, width, fontAutoSize,
    splitByGrapheme, labelDeskAutoWidth, labelDeskAutoHeight, labelDeskColumnHeight } = source;
  const sample = new TextboxExt(source.text, {
    left, top, originX, originY, angle, scaleX, scaleY, skewX, skewY, flipX, flipY, strokeWidth, strokeUniform,
    fontFamily, fontSize, fontWeight, fontStyle, charSpacing, lineHeight, textAlign, direction, width, fontAutoSize,
    splitByGrapheme, labelDeskAutoWidth, labelDeskAutoHeight, labelDeskColumnHeight,
  });
  try {
    if (Object.keys(source.styles).length) sample.styles = stylesForRow(source, text, replacements);
    if (fontAutoSize) sample.setAndShrinkText(text, width);
    else sample.set({ text });
    sample.setCoords();
    return sample.getBoundingRect();
  } finally {
    sample.dispose();
  }
}

/** The row text a print scene will draw in each original text object, before
 *  any object or layout is touched. Pass it to ensureCanvasFonts: the
 *  substituted characters select the packaged unicode-range faces, so the one
 *  real preprocess pass can measure and fit with the same metrics a warm
 *  editor already uses. */
export const printTextOverrides = (
  canvas: fabric.Canvas,
  variables?: Record<string, string>,
  formatDate = capturePrintTime(),
  sequenceIndex = 0,
) => {
  const calendar = calendarPlan(canvas.getObjects?.() ?? [], formatDate);
  const overrides = new Map<fabric.BaseFabricObject, string>();
  function visit(object: fabric.BaseFabricObject) {
    if (object instanceof fabric.FabricText || object instanceof Barcode) {
      const text = object instanceof TextboxExt && object.labelDeskSequence
        ? sequenceValue(object.labelDeskSequence, sequenceIndex)
        : printContent(object, object.text ?? "", variables, formatDate, sequenceIndex, undefined, calendar.values.get(object));
      if (text !== object.text) overrides.set(object, text);
    }
    if (object instanceof fabric.Group) object.getObjects().forEach(visit);
    if (object.clipPath) visit(object.clipPath);
  }
  canvas.forEachObject(visit);
  return overrides;
};

// Fabric can widen a frame for an unbroken value. Keep the aligned edge in
// the parent plane, independent of the object's stored origin and rotation.
function columnAnchor(box: fabric.BaseFabricObject) {
  if (!(box instanceof fabric.FabricText) || (box instanceof TouchTextbox && box.verticalText)) return;
  const align = box.textAlign;
  if (align !== "left" && align !== "center" && align !== "right") return;
  const edge = !box.flipX || align === "center" ? align : align === "left" ? "right" : "left";
  if (edge === box.originX) return;
  const width = box.width;
  const position = box.getPositionByOrigin(edge, box.originY);
  return () => {
    if (box.width !== width) box.setPositionByOrigin(position, edge, box.originY);
  };
}

/** Resolve one row on the temporary canvas, including each group's cached bounds. */
export const canvasPreprocess = (canvas: fabric.Canvas, variables?: Record<string, string>, formatDate = capturePrintTime(), sequenceIndex = 0) => {
  const calendar = calendarPlan(canvas.getObjects?.() ?? [], formatDate);
  function visit(obj: fabric.BaseFabricObject): boolean {
    let changed = false;
    if (obj instanceof fabric.Group) {
      obj.forEachObject(child => {
        if (visit(child)) changed = true;
      });
      if (changed) obj.triggerLayout({ bubbles: false });
    } else if (obj instanceof fabric.FabricText || obj instanceof QRCode || obj instanceof Barcode) {
      const styled = obj instanceof TextboxExt && Object.keys(obj.styles ?? {}).length > 0;
      const replacements: RowReplacement[] | undefined = obj instanceof fabric.FabricText ? [] : undefined;
      const text = obj instanceof TextboxExt && obj.labelDeskSequence
        ? sequenceValue(obj.labelDeskSequence, sequenceIndex)
        : printContent(obj, obj.text ?? "", variables, formatDate, sequenceIndex, replacements, calendar.values.get(obj));
      if (text !== obj.text || (styled && replacements?.length)) {
        const restoreAnchor = replacements?.some(field => field.isColumn) ? columnAnchor(obj) : undefined;
        // Measure the new styles with their row text in the single layout below.
        if (styled && replacements?.length) obj.styles = stylesForRow(obj, text, replacements);
        if (obj instanceof TextboxExt && obj.fontAutoSize) {
          obj.setAndShrinkText(text, obj.width);
        } else {
          obj.set({ text });
          if (obj instanceof TextboxExt) obj.syncTextDirection();
        }
        restoreAnchor?.();
        changed = true;
      }
    }
    if (obj.clipPath && visit(obj.clipPath)) changed = true;
    if (changed) {
      obj.dirty = true;
      obj.setCoords();
    }
    return changed;
  }
  canvas.forEachObject(visit);
};
