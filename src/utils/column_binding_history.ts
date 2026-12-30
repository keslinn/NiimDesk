import { Group, FabricObject, Textbox, util, type BaseFabricObject, type StaticCanvas } from "fabric";
import { bindingMode, hasExplicitColumn, fragmentSpan, innerFields, isQuotedToken, orderedFragments, readColumnHistory, storedBindings, templateTokens, type ColumnBinding, type ColumnOccurrences, type Fragments } from "./column_binding_format";
import { copyInlineStyles } from "./font_edit_history";
import { MAX_FABRIC_NESTING } from "./import_safety";
import type { FabricJson } from "$/types";

declare module "fabric" {
  interface FabricObject {
    labelDeskCsvBindings?: ColumnBinding[] | string;
    labelDeskCsvFragments?: string;
  }
}

// Snapshots of the same object share the resolution of each surviving reference.
// Removing a reference breaks its link to later edits that introduce the same text.
type TextHistory = { text: string; occurrences: ColumnOccurrences; fragments?: Fragments };
const references = new WeakMap<object, TextHistory>();

export type TextEdit = {
  caret?: number;
  selection?: readonly [number, number];
  typedRange?: { start: number; newEnd: number; codeInput?: boolean };
};

// The textarea reports LF and UTF-16 offsets. Fabric files and column metadata
// can still contain CRLF; offsets in those files address the original string.
export const textareaValue = (text: string) => text.replace(/\r\n?/g, "\n");

export function sourceOffset(text: string, textareaOffset: number) {
  let offset = textareaOffset;
  for (let cr = text.indexOf("\r\n"); cr !== -1 && cr < offset; cr = text.indexOf("\r\n", cr + 2)) {
    offset++;
  }
  return offset;
}

export function changedRange(old: string, text: string, { caret, selection }: TextEdit) {
  if (selection && caret !== undefined) {
    const [start, oldEnd] = selection;
    if (caret >= start && text.startsWith(old.slice(0, start)) && text.slice(caret) === old.slice(oldEnd)) {
      return { start, oldEnd, newEnd: caret, confirmed: true };
    }
    if (start === oldEnd) {
      // Backspace reports the caret before the key and removes the preceding
      // character; Delete reports the same caret and removes the next one.
      // Both keep the beforeinput selection collapsed, so confirm the actual
      // before/after text instead of reading the range as a replacement.
      if (caret + 1 === start && text === old.slice(0, caret) + old.slice(start)) {
        return { start: caret, oldEnd: start, newEnd: caret, confirmed: true };
      }
      if (caret === start && start < old.length && text === old.slice(0, start) + old.slice(start + 1)) {
        return { start, oldEnd: start + 1, newEnd: start, confirmed: true };
      }
    }
  }
  // Without a native selection, reserve the suffix after the caret first so
  // inserting/deleting adjacent equal tokens keeps the correct occurrence.
  let oldEnd = old.length;
  let newEnd = text.length;
  if (caret !== undefined && old.endsWith(text.slice(caret))) {
    oldEnd -= text.length - caret;
    newEnd = caret;
  }
  let start = 0;
  while (start < Math.min(oldEnd, newEnd) && old[start] === text[start]) start++;
  while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return { start, oldEnd, newEnd, confirmed: false };
}

function serializedHistory(object: FabricObject & { text: string }): TextHistory {
  return readColumnHistory(object.text, object.labelDeskCsvBindings, object.labelDeskCsvFragments);
}

export type ColumnHistorySnapshot = {
  text: string;
  bindings: FabricObject["labelDeskCsvBindings"];
  fragments: FabricObject["labelDeskCsvFragments"];
  history: TextHistory;
};

/** Capture the stored text, its serialized decisions and the in-memory
 * positions. The textarea will show a normalized LF copy of this text. */
export function snapshotColumnHistory(object: FabricObject & { text: string }): ColumnHistorySnapshot {
  const cached = references.get(object);
  return {
    text: object.text,
    bindings: object.labelDeskCsvBindings,
    fragments: object.labelDeskCsvFragments,
    history: cached?.text === object.text ? cached : serializedHistory(object),
  };
}

/** Restore the exact stored text and decisions captured before normalization,
 * including CRLF line endings the textarea cannot represent. */
export function restoreColumnHistory(object: FabricObject & { text: string }, snapshot: ColumnHistorySnapshot) {
  if (object.text !== snapshot.text) object.set("text", snapshot.text);
  setColumnBindings(object, snapshot.bindings);
  if (snapshot.fragments === undefined) delete object.labelDeskCsvFragments;
  else object.labelDeskCsvFragments = snapshot.fragments;
  references.set(object, snapshot.history);
}

/** Move saved positions onto the textarea's LF text before replaying input.
 * Imported files can still contain CRLF. Keep authored spans that already
 * contain a line break, because those offsets address the original string. */
export function normalizeTextareaHistory(object: FabricObject & { text: string }): boolean {
  const text = textareaValue(object.text);
  const cached = references.get(object);
  const saved = cached?.text === object.text ? cached : serializedHistory(object);
  if (text === object.text) {
    // A freshly loaded object may only have serialized decisions. Seed the
    // before-edit positions even when the input will leave the text unchanged.
    references.set(object, saved);
    return true;
  }
  if ([...saved.occurrences.values(), ...(saved.fragments?.values() ?? [])].some(ref => ref.source.includes("\r"))) {
    return false;
  }
  // A CRLF unit only occupies one textarea offset; a lone CR maps in place.
  const positions = new Uint32Array(object.text.length + 1);
  for (let i = 0; i < object.text.length; i++) {
    positions[i + 1] = positions[i] + (object.text[i] === "\r" && object.text[i + 1] === "\n" ? 0 : 1);
  }
  const occurrences: ColumnOccurrences = new Map();
  for (const [offset, ref] of saved.occurrences) occurrences.set(positions[offset], ref);
  occurrences.boundaries = saved.occurrences.boundaries?.map(offset => positions[offset]);
  const fragments: Fragments = new Map();
  for (const [offset, ref] of saved.fragments ?? []) {
    fragments.set(positions[offset], { ...ref, start: positions[ref.start], end: positions[ref.end],
      possibleStart: ref.possibleStart === undefined ? undefined : positions[ref.possibleStart],
      possibleEnd: ref.possibleEnd === undefined ? undefined : positions[ref.possibleEnd] });
  }
  object.set("text", text);
  references.set(object, { text, occurrences, fragments: orderedFragments(fragments, text, occurrences.boundaries) });
  return true;
}

/** Restore the stored source characters when replay changed only decisions.
 * The object must currently hold the textarea's view of that same source, so
 * every offset can be moved back onto the original UTF-16 positions. */
export function restoreSourceText(object: FabricObject & { text: string }, source: string): boolean {
  if (textareaValue(source) !== object.text) return false;
  const history = columnHistory(object);
  const positions = (offset: number) => sourceOffset(source, offset);
  const occurrences: ColumnOccurrences = new Map();
  for (const [offset, ref] of history.occurrences) occurrences.set(positions(offset), ref);
  occurrences.boundaries = history.occurrences.boundaries?.map(positions);
  const fragments: Fragments = new Map();
  for (const [offset, ref] of history.fragments ?? []) {
    fragments.set(positions(offset), { ...ref, start: positions(ref.start), end: positions(ref.end),
      possibleStart: ref.possibleStart === undefined ? undefined : positions(ref.possibleStart),
      possibleEnd: ref.possibleEnd === undefined ? undefined : positions(ref.possibleEnd) });
  }
  object.set("text", source);
  recordColumnHistory(object, { text: source, occurrences, fragments: orderedFragments(fragments, source, occurrences.boundaries) });
  return true;
}

export function columnHistory(
  object: FabricObject & { text: string }, edit: TextEdit | number = {},
): TextHistory {
  const previous = references.get(object);
  const text = object.text;
  if (!previous) return serializedHistory(object);
  const input = typeof edit === "number" ? { caret: edit } : edit;
  if (previous.text === text && !input.selection) return previous;
  const { start, oldEnd, newEnd, confirmed } = changedRange(previous.text, text, input);
  const interrupted = new Map(previous.fragments);
  const surviving: ColumnOccurrences = new Map();
  for (const [offset, ref] of previous.occurrences) {
    if (offset + ref.source.length <= start) surviving.set(offset, ref);
    else if (offset >= oldEnd) surviving.set(offset + newEnd - oldEnd, ref);
    else if (ref.decision === "date" && !isQuotedToken(ref.source) && confirmed &&
        start > offset && oldEnd < offset + ref.source.length) {
      // Editing a value inside an already confirmed date keeps that decision
      // for this occurrence only. Replacing or deleting the whole token still
      // drops it, so new and retyped brace text stays literal.
      const source = text.slice(offset, offset + ref.source.length + newEnd - oldEnd);
      surviving.set(offset, { ...ref, source });
    } else if (isQuotedToken(ref.source) && (ref.column !== undefined || ref.decision === "literal" ||
        (ref.decision === "nested" && (start < offset + 3 || oldEnd > offset + ref.source.length - 3)))) {
      interrupted.set(offset + 3, { ...ref, start: offset, end: offset + ref.source.length });
    } else if (ref.decision === "nested" && start >= offset + 3 && oldEnd <= offset + ref.source.length - 3) {
      // An edit inside the quoted string keeps its surrounding legacy field layout.
      // Individual children still follow the normal deletion/replacement rules.
      const source = text.slice(offset, offset + ref.source.length + newEnd - oldEnd);
      if (isQuotedToken(source)) surviving.set(offset, { source, decision: "nested" });
    }
  }
  const moved: Fragments = new Map();
  for (const [oldOffset, ref] of interrupted) {
    const length = ref.source.length - 6;
    // Inserting at a quoted body's edge can rename the header without deleting
    // any old characters. Typing a missing delimiter outside the quote does not.
    if (start === oldEnd && newEnd > start &&
        ((start === oldOffset && start > ref.start && previous.text[start - 1] === '"') ||
         (start === oldOffset + length && start < ref.end && previous.text[start] === '"'))) continue;
    let offset = oldOffset;
    if (oldEnd <= offset) offset += newEnd - oldEnd;
    else if (start < offset + length) continue; // The header itself was replaced.
    const delta = newEnd - oldEnd;
    const left = oldEnd <= ref.start ? ref.start + delta : start < ref.start ? newEnd : ref.start;
    const right = start >= ref.end ? ref.end : oldEnd > ref.end ? start : ref.end + delta;
    const span = fragmentSpan(text, offset, length, left, right);

    // Inserting at the very edge may be a repair OR a new literal affix.
    // Extend only across the edit and a still-unresolved previous range.
    const priorLeft = ref.possibleStart ?? ref.start;
    const priorRight = ref.possibleEnd ?? ref.end;
    const outerLeft = oldEnd < priorLeft ? priorLeft + delta : Math.min(priorLeft, start);
    const outerRight = start > priorRight ? priorRight : Math.max(newEnd, priorRight + delta);
    const possible = fragmentSpan(text, offset, length, outerLeft, outerRight);
    const wrapper = text.slice(possible.start, possible.end);
    const needsReview = ref.reviewBeforeRestore && (possible.start < span.start || possible.end > span.end);
    if (wrapper === ref.source && !needsReview && !ref.separate && !ref.enclosures) {
      // Repairing the same delimiters around the same column recovers the
      // stored field, including its per-occurrence expansion choice. A
      // different source or header took the branches below and keeps its own
      // literal/date/nested meaning.
      surviving.set(possible.start, { source: ref.source, column: ref.column, decision: ref.decision, expand: ref.expand });
    } else if (ref.separate || ref.enclosures || wrapper === ref.source || !isQuotedToken(text.slice(outerLeft, outerRight))) {
      moved.set(offset, { ...ref, ...span, possibleStart: possible.start, possibleEnd: possible.end });
    }
  }
  // A pending fragment can hide every ordinary binding that originally
  // established a parse boundary. Keep that boundary through unrelated edits.
  if (moved.size && previous.occurrences.boundaries) {
    surviving.boundaries = previous.occurrences.boundaries
      .filter(pos => pos <= start || pos >= oldEnd)
      .map(pos => pos >= oldEnd ? pos + newEnd - oldEnd : pos)
      .filter(pos => pos > 0 && pos < text.length);
  }
  const fragments = orderedFragments(moved, text, surviving.boundaries);
  // The surrounding syntax may have disappeared in the previous input. Only
  // decisions at surviving character ranges can establish its meaning again.
  const children = [...surviving]
    .filter(([, ref]) => ref.decision && ref.decision !== "nested" && innerFields(ref.source).next().value?.[0] === ref.source)
    .sort(([a], [b]) => a - b);
  if (children.length) {
    let i = 0;
    for (const token of templateTokens(text, surviving, fragments)) {
      if (token.fragment) continue;
      while (i < children.length && children[i][0] <= token.offset) i++;
      if (i === children.length) break;
      const [offset, child] = children[i];
      if (offset + child.source.length <= token.offset + token.source.length && !surviving.get(token.offset)?.decision) {
        surviving.set(token.offset, { source: token.source, decision: "nested" });
      }
    }
  }
  const hidden = new Map([...surviving].filter(([, ref]) => ref.column !== undefined || ref.decision));
  if (hidden.size) {
    for (const { offset, source, fragment } of templateTokens(text, surviving, fragments)) {
      if (fragment) continue;
      if (hidden.get(offset)?.source === source) hidden.delete(offset);
    }
    let end = 0;
    for (const [offset, ref] of [...hidden].sort(([a], [b]) => a - b)) {
      if (offset < end || offset === 0) continue;
      (surviving.boundaries ??= []).push(offset);
      end = offset + ref.source.length;
    }
  }
  if (surviving.boundaries) surviving.boundaries = [...new Set(surviving.boundaries)].sort((a, b) => a - b);
  return { text, occurrences: surviving, fragments };
}

function setColumnBindings(object: FabricObject, bindings: FabricObject["labelDeskCsvBindings"]) {
  const previous = object.labelDeskCsvBindings;
  if (previous === bindings) return;
  if (object instanceof Textbox && hasExplicitColumn(previous) !== hasExplicitColumn(bindings)) {
    object.set("labelDeskCsvBindings", bindings);
  } else {
    object.labelDeskCsvBindings = bindings;
  }
  if (bindings === undefined) delete object.labelDeskCsvBindings;
}

export function recordColumnHistory(object: FabricObject, state: TextHistory, depth?: number) {
  if (state.occurrences.size || state.fragments?.size) references.set(object, state);
  else references.delete(object);
  // A legacy list of pairs adds three levels (property, pair and string).
  const compact = depth === undefined ? typeof object.labelDeskCsvBindings === "string" : depth + 3 > MAX_FABRIC_NESTING;
  setColumnBindings(object, storedBindings(state.occurrences, compact));
  if (state.fragments?.size) {
    const reviewOffsets: number[] = [];
    const encoded = [...state.fragments].map(([offset, ref]) => {
      if (ref.reviewBeforeRestore) reviewOffsets.push(offset);
      return [offset, offset - ref.start, ref.end - offset - (ref.source.length - 6),
       ref.start - (ref.possibleStart ?? ref.start), (ref.possibleEnd ?? ref.end) - ref.end].join(",") + (ref.separate ? "s" : "") + bindingMode(ref) + ref.source;
    }).join("");
    object.labelDeskCsvFragments = reviewOffsets.length ? encoded + "@" + reviewOffsets.join(",") : encoded;
  } else {
    delete object.labelDeskCsvFragments;
  }
}

type TextObject = FabricObject & { text: string };
export type HistorySelection = readonly [number, number];
type Selection = HistorySelection;

/** One boundary a native Undo/Redo can restore, with the selection it carried. */
export type HistoryCandidate = { index: number; selection?: HistorySelection };

/** Pick the history boundary a native Undo/Redo moved to. A browser groups
 * inputs, so the same value can occur inside one transaction. Prefer the
 * recorded redo endpoint, then the selection the field actually restored, and
 * only then the nearest matching value. */
export function selectHistoryTarget<T extends HistoryCandidate>(
  candidates: readonly T[], redoTarget: number | undefined, selection: HistorySelection | undefined,
): T | undefined {
  if (redoTarget !== undefined) {
    const target = candidates.find(candidate => candidate.index === redoTarget);
    if (target) return target;
  }
  if (selection) {
    const target = candidates.find(candidate => candidate.selection?.[0] === selection[0] &&
      candidate.selection[1] === selection[1]);
    if (target) return target;
  }
  return candidates[0];
}

function snapshotInlineStyles(box: Textbox, hasFonts: boolean) {
  if (Object.keys(box.styles).length === 0) return {};
  // File ranges merge visually identical font sources. They also omit an
  // empty paragraph's typing style and count CRLF differently from Fabric's input.
  if (hasFonts || box.text.includes("\r") || box.text.split("\n").some((line, i) => !line && box.styles[i]?.[0])) {
    return copyInlineStyles(box.styles);
  }
  return util.stylesToArray(box.styles, box.text);
}

// Whole-box underline removes only underline overrides, even on text that
// is currently deleted. The marker is local to this object, never serialized.
const underlineResets = new WeakMap<object, object>();
export function resetInlineUnderline(object: Pick<Textbox, "removeStyle">) {
  object.removeStyle("underline");
  underlineResets.set(object, {});
}

function inlineState(object: TextObject) {
  const hasFonts = object instanceof Textbox && Object.values(object.styles).some(line =>
    Object.values(line).some(style => typeof style.fontFamily === "string"));
  return {
    bindings: object.labelDeskCsvBindings,
    fragments: object.labelDeskCsvFragments,
    direction: object instanceof Textbox ? object.direction : undefined,
    frame: object instanceof Textbox ? {
      left: object.left, top: object.top, width: object.width, fontSize: object.fontSize,
    } : undefined,
    underlineReset: object instanceof Textbox ? underlineResets.get(object) : undefined,
    styles: object instanceof Textbox ? snapshotInlineStyles(object, hasFonts) : undefined,
  };
}

type InlineStep = {
  start: number; removed: string; inserted: string;
  before?: Selection; after?: Selection;
  trimmed?: boolean;
  nativeTrim?: string;
  replayedFrom?: number;
  state: ReturnType<typeof inlineState>;
};

// The textarea owns the undo transactions. Keep reversible text edits and
// the decisions at each step only for the lifetime of its editing session.
export class InlineColumnHistory {
  // A panel textarea survives blur and can still deliver native historyUndo
  // after refocus. Its private input host owns that history. A normal Fabric
  // textarea or a different text/binding source starts a fresh chain.
  private static panelHistories = new WeakMap<HTMLElement, InlineColumnHistory>();

  static forInput(object: TextObject, host?: HTMLElement | null) {
    if (!host || host.isConnected) return new InlineColumnHistory(object);
    const previous = this.panelHistories.get(host);
    if (previous?.text === object.text) {
      const state = previous.cursor ? previous.steps[previous.cursor - 1].state : previous.initial;
      const current = inlineState(object);
      if (JSON.stringify(state.bindings) === JSON.stringify(current.bindings) && state.fragments === current.fragments) {
        // Native undo spans focus changes. A separate property edit supersedes
        // old layout snapshots, not the field decisions or the text deltas.
        const layoutChanged = JSON.stringify(state.frame) !== JSON.stringify(current.frame);
        const underlineChanged = state.underlineReset !== current.underlineReset;
        const runsChanged = !underlineChanged && JSON.stringify(state.styles) !== JSON.stringify(current.styles);
        const directionChanged = state.direction !== current.direction;
        if (layoutChanged || runsChanged || directionChanged || underlineChanged) {
          const invalidate = (entry: typeof state) => {
            if (layoutChanged) entry.frame = undefined;
            if (runsChanged) entry.styles = undefined;
            if (directionChanged) entry.direction = undefined;
          };
          invalidate(previous.initial);
          for (const step of previous.steps) invalidate(step.state);
          // Do not attach an intervening number-field transaction to a text
          // redo. Chromium may commit the number change after text refocus.
          Object.assign(state, current, { frame: state.frame });
        }
        return previous;
      }
    }
    const history = new InlineColumnHistory(object);
    this.panelHistories.set(host, history);
    return history;
  }

  // Fabric trims line ends on exit. Fold that change into the same input
  // boundary, preserving the neighbouring texts and their undo/redo ranges.
  static commitTrim(host: HTMLElement, object: TextObject, before: string, native: boolean) {
    const history = this.panelHistories.get(host);
    if (!history || history.text !== before || before === object.text) return;
    const left = history.steps[history.cursor - 1];
    const right = history.steps[history.cursor];
    const rebase = (step: InlineStep, from: string, to: string) => {
      const { start, oldEnd, newEnd } = changedRange(from, to, {});
      step.start = start;
      step.removed = from.slice(start, oldEnd);
      step.inserted = to.slice(start, newEnd);
      step.trimmed = true;
    };
    if (left) {
      rebase(left, history.adjacent(left, true), object.text);
      left.state = inlineState(object);
      left.nativeTrim = native ? textareaValue(before) : undefined;
    } else history.initial = inlineState(object);
    if (right) rebase(right, object.text, history.adjacent(right, false));
    history.text = object.text;
  }

  private adjacent(step: InlineStep, undo: boolean, text = this.text) {
    const removed = undo ? step.inserted : step.removed;
    const inserted = undo ? step.removed : step.inserted;
    return text.slice(0, step.start) + inserted + text.slice(step.start + removed.length);
  }

  // An edit in the middle of native history would discard redo. Recreate
  // only the transactions this textarea actually undid, not each keystroke.
  static replayRedo(host: HTMLElement, before: string, replace: (value: string) => boolean) {
    const history = this.panelHistories.get(host);
    if (!history || history.text !== before) return;
    let text = before;
    let index = history.cursor;
    for (let i = history.redoTargets.length - 1; i >= 0; i--) {
      const from = index;
      const target = history.redoTargets[i];
      while (index < target) text = history.adjacent(history.steps[index++], false, text);
      if (!replace(textareaValue(text))) break;
      const step = history.steps[target - 1];
      // A single replacement already includes any earlier cleanup.
      step.nativeTrim = undefined;
      step.replayedFrom = from;
    }
  }

  // Full replacements select the whole textarea on undo. Use the original
  // transaction's range for Fabric and for the next keyboard edit.
  static replaySelection(host: HTMLElement, kind: "historyUndo" | "historyRedo") {
    const history = this.panelHistories.get(host);
    if (!history) return;
    const undo = kind === "historyUndo";
    const index = undo ? history.cursor : history.redoTargets.at(-1);
    const step = index && history.steps[index - 1];
    if (!step || step.replayedFrom === undefined) return;
    return undo ? history.steps[step.replayedFrom].before : step.after;
  }

  // A native cleanup is its own undo step. The raw value is only a
  // transient stop between two user edits, in either direction.
  static isNativeTrim(host: HTMLElement, value: string, kind: "historyUndo" | "historyRedo") {
    const history = this.panelHistories.get(host);
    if (!history) return false;
    const index = kind === "historyUndo" ? history.cursor : history.redoTargets.at(-1);
    return index !== undefined && history.steps[index - 1]?.nativeTrim === value;
  }

  // Fallback for hosts without native replacement. Only repair an unchanged
  // history input at a known trimmed boundary.
  static recoverTrimmedInput(host: HTMLElement, input: HTMLTextAreaElement, kind: string) {
    if (kind !== "historyUndo" && kind !== "historyRedo") return;
    const history = this.panelHistories.get(host);
    if (!history || input.value !== textareaValue(history.text)) return;
    const undo = kind === "historyUndo";
    const step = history.steps[history.cursor - (undo ? 1 : 0)];
    if (!step?.trimmed || step.nativeTrim !== undefined) return;
    input.value = textareaValue(history.adjacent(step, undo));
    const selection = undo ? step.before : step.after;
    if (selection) input.setSelectionRange(...selection);
  }

  private steps: InlineStep[] = [];
  private cursor = 0;
  private text: string;
  private trackFrame: boolean;
  private initial: ReturnType<typeof inlineState>;
  private redoTargets: number[] = [];

  constructor(object: TextObject) {
    this.text = object.text;
    // Even at a fixed font size, replacing a selection can erase run styles
    // and widen the box. Legacy fields may exist only in the text itself.
    this.initial = inlineState(object);
    this.trackFrame = object instanceof Textbox && !!(Object.keys(object.styles).length || ("fontAutoSize" in object && object.fontAutoSize) ||
      object.labelDeskCsvBindings || object.labelDeskCsvFragments ||
      templateTokens(object.text, new Map()).next().value);
  }

  inputRange(text: string, input: TextEdit) {
    return changedRange(this.text, text, input);
  }

  editFromTextarea(object: TextObject, edit: TextEdit) {
    const previous = textareaValue(this.text);
    const range = changedRange(previous, object.text, edit);
    if (previous === this.text) return { ...edit, typedRange: range };

    const state = this.cursor ? this.steps[this.cursor - 1].state : this.initial;
    const cached = references.get(object);
    const saved = cached?.text === this.text ? cached : readColumnHistory(this.text, state.bindings, state.fragments);
    if (![...saved.occurrences.values(), ...(saved.fragments?.values() ?? [])].some(ref => ref.source.includes("\r"))) {
      // Normal editing uses the textarea's LF text. Move every saved position
      // onto that string before classifying the edit, including partial fields.
      const positions = new Uint32Array(this.text.length + 1);
      for (let i = 0; i < this.text.length; i++) {
        positions[i + 1] = positions[i] + (this.text[i] === "\r" && this.text[i + 1] === "\n" ? 0 : 1);
      }
      const occurrences: ColumnOccurrences = new Map();
      for (const [offset, ref] of saved.occurrences) occurrences.set(positions[offset], ref);
      occurrences.boundaries = saved.occurrences.boundaries?.map(offset => positions[offset]);
      const fragments: Fragments = new Map();
      for (const [offset, ref] of saved.fragments ?? []) {
        fragments.set(positions[offset], { ...ref, start: positions[ref.start], end: positions[ref.end],
          possibleStart: ref.possibleStart === undefined ? undefined : positions[ref.possibleStart],
          possibleEnd: ref.possibleEnd === undefined ? undefined : positions[ref.possibleEnd] });
      }
      references.set(object, { text: previous, occurrences, fragments: orderedFragments(fragments, previous, occurrences.boundaries) });
      return { ...edit, typedRange: range };
    }

    // A newline inside an existing reference can be part of the CSV key.
    // Keep authored spans in that case and translate the actual selection.
    references.set(object, saved);
    const start = sourceOffset(this.text, range.start);
    const oldEnd = sourceOffset(this.text, range.oldEnd);
    const inserted = object.text.slice(range.start, range.newEnd);
    const newEnd = start + inserted.length;
    const text = this.text.slice(0, start) + inserted + this.text.slice(oldEnd);
    if (text !== object.text) object.set("text", text);
    return { caret: newEnd, selection: [start, oldEnd] as const, typedRange: { start, oldEnd, newEnd } };
  }

  append(object: TextObject, before?: Selection, after?: Selection) {
    // Deltas connect stored strings, even when input also normalized newlines.
    const { start, oldEnd, newEnd } = this.inputRange(object.text, { caret: after?.[1], selection: before });
    this.steps.length = this.cursor;
    this.redoTargets.length = 0;
    const state = inlineState(object);
    // A fixed-size textbox may first acquire a styled run by paste.
    // Undo still needs the frame and styles from before that edit.
    this.trackFrame ||= object instanceof Textbox && !!Object.keys(object.styles).length;
    this.steps.push({
      start, removed: this.text.slice(start, oldEnd), inserted: object.text.slice(start, newEnd),
      before, after, state,
    });
    this.cursor++;
    this.text = object.text;
  }

  restore(object: TextObject, inputType?: string, selection?: Selection) {
    if (inputType !== "historyUndo" && inputType !== "historyRedo") return false;
    const undo = inputType === "historyUndo";
    const value = textareaValue(object.text);
    const knownTarget = undo ? this.steps[this.cursor - 1]?.replayedFrom : this.redoTargets.pop();
    // A browser can group several inputs into one transaction. Reconstruct the
    // value at every boundary and keep the selection the field really had, so
    // an equal-looking value inside the group cannot win over its start.
    const candidates: (HistoryCandidate & { text: string })[] = [];
    let text = this.text;
    let i = this.cursor;
    while (undo ? i > 0 : i < this.steps.length) {
      const edit = this.steps[undo ? i - 1 : i];
      i += undo ? -1 : 1;
      text = this.adjacent(edit, undo, text);
      if (textareaValue(text) !== value) continue;
      candidates.push({ index: i, text, selection: undo ? edit.before : edit.after });
    }
    const target = selectHistoryTarget(candidates, knownTarget, selection);
    if (target === undefined) return false;
    if (undo) this.redoTargets.push(this.cursor);
    const state = target.index === 0 ? this.initial : this.steps[target.index - 1].state;
    this.cursor = target.index;
    this.text = target.text;
    if (object.text !== target.text) object.set("text", target.text);
    setColumnBindings(object, state.bindings);
    if (state.fragments === undefined) delete object.labelDeskCsvFragments;
    else object.labelDeskCsvFragments = state.fragments;
    if (state.direction && object instanceof Textbox) {
      object.set("direction", state.direction);
      if (object.hiddenTextarea) object.hiddenTextarea.dir = state.direction;
    }
    // Fabric has already repositioned the box using the pre-restore binding.
    // Restore the frame of the selected history step after its binding reflows.
    if (this.trackFrame && object instanceof Textbox) {
      // Give the live box its own styles, so a later input cannot mutate this step.
      const saved = state.styles;
      const styles = saved && (Array.isArray(saved) ? util.stylesFromArray(saved, object.text) : copyInlineStyles(saved));
      object.set({ ...state.frame, ...(styles && { styles }) });
      if (state.underlineReset !== underlineResets.get(object)) object.removeStyle("underline");
      if (object.hiddenTextarea) object.updateTextareaPosition();
    }
    references.set(object, serializedHistory(object));
    return true;
  }
}

// A new code's example is replaceable again after Undo, never after
// copying, importing or reopening the label, even with identical text.
// A same-value edit does not create a document history step. Share its
// provenance with the corresponding in-memory snapshot so Undo cannot
// turn a user's literal back into disposable sample text.
export const newCodeExamples = new WeakMap<object, { text: string; retyped?: boolean }>();

// Associate only in-memory history JSON with live objects. Imported JSON and
// copies have their own identity and carry only explicitly serialized bindings.
export function transferColumnHistory(canvas: StaticCanvas, json: FabricJson, direction: "capture" | "restore") {
  function visit(object: BaseFabricObject, node: object, depth: number) {
    if (direction === "capture") {
      const example = newCodeExamples.get(object);
      if (example !== undefined) newCodeExamples.set(node, example);
      const current = references.get(object);
      if (current) references.set(node, current);
    } else {
      const example = newCodeExamples.get(node);
      if (example !== undefined) newCodeExamples.set(object, example);
      const saved = references.get(node);
      if (saved && object instanceof FabricObject) {
        recordColumnHistory(object, saved, depth);
      }
    }
    if (object instanceof Group && "objects" in node && Array.isArray(node.objects)) {
      visitChildren(object.getObjects(), node.objects, depth + 1);
    }
    if (object.clipPath && "clipPath" in node && node.clipPath && typeof node.clipPath === "object") {
      visit(object.clipPath, node.clipPath, depth + 1);
    }
  }
  function visitChildren(objects: FabricObject[], nodes: object[], depth: number) {
    const children = direction === "capture" ? objects.filter(obj => !obj.excludeFromExport) : objects;
    children.forEach((object, index) => visit(object, nodes[index], depth));
  }
  if (json.objects.length) visitChildren(canvas.getObjects(), json.objects, 0);
}
