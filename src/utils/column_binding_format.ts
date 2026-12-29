// Only the original ASCII filter grammar can consume a left brace in a format.
// Other column names must be flat so they cannot swallow a historical inner tag.
const QUOTED = /\{\[("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")\]\}/;
const QUOTED_FIELDS = new RegExp(QUOTED.source, "gu");
const LEGACY_FIELD = /\{\s*(\$?\w+)\s*(?:\|\s*(.*?)\s*)?\}/gu;
export const TEMPLATE = new RegExp([QUOTED.source, LEGACY_FIELD.source, /\{([^{}]+)\}/.source].join("|"), "gu");

export const isQuotedToken = (text: string) => QUOTED.exec(text)?.[0] === text;
export const innerFields = (source: string) => source.matchAll(LEGACY_FIELD);

export type TemplateToken = {
  source: string;
  offset: number;
  quoted?: string;
  identifier?: string;
  filter?: string;
  raw: string;
  inner?: boolean;
  fragment?: Fragment;
  bodyOffset?: number;
};

// The reader may install a wrapper decision as soon as it sees the outer token.
// Walk the old fields on the original text (including any JSON escape characters).
export function* templateTokens(text: string, references: ColumnOccurrences, fragments?: Fragments): Generator<TemplateToken> {
  let base = 0;
  const boundaries = references.boundaries ?? [];
  let boundaryIndex = 0;
  function* ordinary(end: number) {
    while (boundaryIndex < boundaries.length && boundaries[boundaryIndex] < end) {
      const next = boundaries[boundaryIndex++];
      if (next <= base) continue;
      yield* tokensInRange(text.slice(base, next), base, references);
      base = next;
    }
    if (base < end) yield* tokensInRange(text.slice(base, end), base, references);
    base = end;
  }
  for (const [bodyOffset, fragment] of fragments ?? []) {
    const { source, start, end } = fragment;
    yield* ordinary(start);
    yield { source, offset: start, quoted: source.slice(2, -2), raw: "", fragment, bodyOffset };
    if (fragment.decision === "nested") {
      for (const match of innerFields(source.slice(3, -3))) {
        yield { source: match[0], offset: bodyOffset + match.index, identifier: match[1], filter: match[2], raw: "", inner: true };
      }
    }
    base = end;
  }
  yield* ordinary(text.length);
}

function* tokensInRange(text: string, base: number, references: ColumnOccurrences): Generator<TemplateToken> {
  const frames = [{ matches: text.matchAll(TEMPLATE), base, inner: false }];
  while (frames.length) {
    const frame = frames[frames.length - 1];
    const next = frame.matches.next();
    if (next.done) {
      frames.pop();
      continue;
    }
    const match = next.value;
    const source = match[0];
    const offset = frame.base + match.index;
    if (frame.inner) {
      yield { source, offset, identifier: match[1], filter: match[2], raw: "", inner: true };
    } else {
      yield { source, offset, quoted: match[1], identifier: match[2], filter: match[3], raw: match[4] };
    }
    if (references.get(offset)?.decision === "nested") {
      frames.push({ matches: innerFields(source.slice(1)), base: offset + 1, inner: true });
    }
  }
}

// A verbatim reference can resolve to its entire bracket content or to the
// trimmed name before a filter. Quoted text can also carry an old per-occurrence choice.
export const columnKey = (identifier: string | undefined, raw: string): string =>
  identifier ?? raw.split("|", 1)[0].trim();

export type ColumnBinding = [source: string, column: string];
// `expand` belongs to one confirmed field occurrence: when on, references in
// that occurrence's CSV cell are resolved with the current row at print time.
// Absent means the cell prints exactly as stored, including old label fields.
export const calendarToken = /^\{date:[1-9]\d*\}$/;
export const serialToken = "{serial}";
export type ColumnReference = { source: string; column?: string; decision?: "legacy" | "pending" | "literal" | "field" | "legacyDate" | "date" | "nested" | "sequence" | "calendar"; expand?: boolean };
// A partial filter can otherwise consume part of an adjacent confirmed token.
// Split at that peer only while the ordinary scan would hide its decision.
export type ColumnOccurrences = Map<number, ColumnReference> & { boundaries?: number[] };

type EnclosingField = { start: number; source: string; columns: string[]; date: boolean };

export type Fragment = ColumnReference & {
  start: number; end: number; possibleStart?: number; possibleEnd?: number;
  // A saved body offset cannot establish ownership, even if a later edit
  // makes the surrounding characters look exactly like the original field.
  reviewBeforeRestore?: boolean;
  // A different complete key enclosing an offset-only save has two possible origins.
  enclosures?: EnclosingField[];
  separate?: boolean;
};
export type Fragments = Map<number, Fragment>;

// Find the widest syntactically possible wrapper within the supplied edit range.
export function fragmentSpan(text: string, offset: number, length: number, left = 0, right = text.length) {
  let start = offset;
  let end = offset + length;
  for (const c of '"[{') if (start > left && text[start - 1] === c) start--;
  for (const c of '"]}') if (end < right && text[end] === c) end++;
  return { start, end };
}

export function readFragments(text: string, value: unknown, boundaries?: number[]): Fragments {
  const fragments: Fragments = new Map();
  if (typeof value !== "string") return fragments;
  const reviewOffsets = new Set(/\}@([\d,]+)$/.exec(value)?.[1].split(",").map(Number));
  let last = 0;
  for (const token of value.matchAll(TEMPLATE)) {
    const prefix = value.slice(last, token.index);
    last = token.index + token[0].length;
    const match = /^(\d+)(?:,(\d+),(\d+)(?:,(\d+),(\d+))?)?(s?)([!+*?:=~&<>])$/.exec(prefix);
    if (!match || token[1] === undefined) continue;
    const offset = Number(match[1]);
    const source = token[0];
    const body = source.slice(3, -3);
    if (offset > text.length || !text.startsWith(body, offset)) continue;
    // F10 stored only the body. Even an entire three-character delimiter
    // beside it can be a literal affix left behind by a different edit.
    const span = { start: offset - Number(match[2] ?? 0), end: offset + body.length + Number(match[3] ?? 0) };
    if (span.start < 0 || span.end > text.length) continue;
    const ref = readBindings(source, match[7] + source).get(0);
    if (!ref) continue;
    // F11 recorded only its narrow range, even when a repaired delimiter
    // was indistinguishable from literal punctuation outside that range.
    const left = match[4] === undefined ? 0 : span.start - Number(match[4]);
    const right = match[5] === undefined ? text.length : span.end + Number(match[5]);
    const possible = fragmentSpan(text, offset, body.length, Math.max(0, left), Math.min(text.length, right));
    fragments.set(offset, { ...ref, ...span, possibleStart: possible.start, possibleEnd: possible.end,
      separate: match[6] === "s", reviewBeforeRestore: match[2] === undefined || reviewOffsets.has(offset) });
  }
  return orderedFragments(fragments, text, boundaries);
}

// Match the complete text, and also scan from the end of a preserved body:
// if that body prints separately, a filter which began inside it cannot hide
// the next field. A choice must account for every old span it would consume.
function findEnclosures(text: string, entries: [number, Fragment][], boundaries: number[]) {
  if (!entries.some(([, ref]) => ref.reviewBeforeRestore && !ref.separate)) return;
  const seen = new Set<number>();
  let firstInPart = 0;
  function scan(part: string, base: number, grammar: RegExp) {
    const pattern = new RegExp(grammar);
    let first = firstInPart;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(part))) {
      const start = base + match.index;
      const source = match[0];
      const end = start + source.length;
      while (first < entries.length && entries[first][1].end <= start) first++;
      if (first === entries.length) break;
      const [body, firstRef] = entries[first];
      if (firstRef.start >= end) continue;
      const next = body + firstRef.source.length - 6;
      if (grammar === TEMPLATE && next > start && next < end && entries[first + 1]?.[1].start < end) {
        pattern.lastIndex = next - base;
      }
      if (seen.has(start)) continue;
      seen.add(start);
      const border = match[1] === undefined ? 1 : 3;
      let inside = false;
      let last = first;
      while (last < entries.length && entries[last][1].start < end) {
        const [offset, ref] = entries[last];
        if (!ref.reviewBeforeRestore || ref.separate || ref.decision === "nested" ||
            ref.source === source) break;
        inside ||= start + border <= offset && offset + ref.source.length - 6 <= end - border;
        last++;
      }
      if (!inside || (last < entries.length && entries[last][1].start < end)) continue;
      const columns = match[1] !== undefined ? [JSON.parse(match[1]) as string]
        : [...new Set([columnKey(match[2], match[4]), source.slice(1, -1)].filter(key => key.length))];
      const field = { start, source, columns, date: match[2] === "dt" };
      for (let i = first; i < last; i++) (entries[i][1].enclosures ??= []).push(field);
    }
  }
  let base = 0;
  for (const end of [...boundaries, text.length]) {
    while (firstInPart < entries.length && entries[firstInPart][1].end <= base) firstInPart++;
    if (firstInPart === entries.length) break;
    const part = text.slice(base, end);
    scan(part, base, TEMPLATE);
    // An unfinished filter can overlap a complete quoted key. Both source
    // ranges matter: selecting them leaves different surrounding text.
    scan(part, base, QUOTED_FIELDS);
    base = end;
  }
}

export function orderedFragments(fragments: Fragments, text: string, boundaries: number[] = []): Fragments {
  const ordered: Fragments = new Map();
  let end = 0;
  for (const [offset, ref] of [...fragments].sort(([a], [b]) => a - b)) {
    if (ref.start < end) continue;
    ordered.set(offset, ref);
    end = ref.end;
  }
  if (!ordered.size) return ordered;
  const quotes = text.matchAll(QUOTED_FIELDS);
  let quote = quotes.next().value;
  for (const [offset, ref] of ordered) {
    while (quote && quote.index + quote[0].length - 3 < offset) quote = quotes.next().value;
    // A known same-version rename already establishes the new quoted key.
    if (!ref.reviewBeforeRestore && !ref.separate && ref.decision !== "nested" &&
        quote && quote[0] !== ref.source && quote.index + 3 <= offset &&
        offset + ref.source.length - 6 <= quote.index + quote[0].length - 3) ordered.delete(offset);
    else ordered.set(offset, { ...ref, enclosures: undefined });
  }
  const entries = [...ordered];
  findEnclosures(text, entries, boundaries);
  // An alternative boundary may never take characters owned by a neighbour.
  entries.forEach(([offset, ref], i) => {
    const start = Math.max(ref.possibleStart ?? ref.start, entries[i - 1]?.[1].end ?? 0);
    const end = Math.min(ref.possibleEnd ?? ref.end, entries[i + 1]?.[1].start ?? Infinity);
    const reviewBeforeRestore = !!ref.enclosures || (ref.reviewBeforeRestore && ref.column !== undefined && (start < ref.start || end > ref.end));
    ordered.set(offset, { ...ref, possibleStart: start, possibleEnd: end, reviewBeforeRestore });
  });
  return ordered;
}

function readBoundaries(text: string, bindings: unknown) {
  const suffix = typeof bindings === "string" && /(?:^|\})#([0-9,]+)$/.exec(bindings);
  if (!suffix) return;
  const offsets = suffix[1].split(",").map(Number);
  if (offsets.every((n, i) => n > 0 && n < text.length && (!i || n > offsets[i - 1]))) return offsets;
}

function* storedOccurrenceModes(bindings: string): Generator<[string, string]> {
  let start = 0;
  for (const match of bindings.matchAll(TEMPLATE)) {
    yield [match[0], bindings.slice(start, match.index)];
    start = match.index + match[0].length;
  }
}

export function hasExplicitColumn(bindings: unknown): boolean {
  if (typeof bindings !== "string") return false;
  for (const [, modes] of storedOccurrenceModes(bindings)) {
    if (/[+*<>]/.test(modes)) return true;
  }
  return false;
}

export function readBindings(text: string, bindings: unknown, fragments?: Fragments): ColumnOccurrences {
  const result: ColumnOccurrences = new Map();
  if (!bindings) return result;
  const legacy = new Map<string, string>();
  const choices = new Map<string, string>();
  // Per occurrence, =/~ store the historical exact/normalized key. ?/:
  // keep that same key pending, +/* confirm it, ! prints the source literally.
  // >/< confirm it and expand references inside that occurrence's cell value.
  if (typeof bindings === "string") {
    result.boundaries = readBoundaries(text, bindings);
    for (const [source, modes] of storedOccurrenceModes(bindings)) choices.set(source, modes);
  } else if (Array.isArray(bindings)) {
    for (const entry of bindings) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string") {
        legacy.set(entry[0], entry[1]);
      }
    }
  }
  const seen = new Map<string, number>();
  for (const { source, offset, quoted, identifier, raw, fragment } of templateTokens(text, result, fragments)) {
    if (fragment) continue;
    let column = legacy.get(source);
    let decision: ColumnReference["decision"];
    let expand: boolean | undefined;
    const modes = choices.get(source);
    if (modes) {
      const occurrence = seen.get(source) ?? 0;
      const choice = modes[occurrence];
      seen.set(source, occurrence + 1);
      if (choice === "+" || choice === "*" || choice === ">" || choice === "<") decision = "field";
      if (choice === "&") decision = "nested";
      if (choice === "D" && calendarToken.test(source)) decision = "calendar";
      if (choice === "S" && source === serialToken) decision = "sequence";
      if (choice === "%") decision = "date";
      if (choice === "@") decision = "legacyDate";
      if (choice === "^") decision = "legacy";
      if (choice === "!") decision = "literal";
      if (choice === "?" || choice === ":") decision = "pending";
      if (choice === ">" || choice === "<") expand = true;
      if (choice === "=" || choice === "?" || choice === "+" || choice === ">") column = source.slice(1, -1);
      if (choice === "~" || choice === ":" || choice === "*" || choice === "<") {
        column = quoted === undefined ? columnKey(identifier, raw) : JSON.parse(quoted);
      }
    }
    if (column !== undefined || decision) result.set(offset, { source, column, decision, expand });
  }
  return result;
}

export function bindingMode({ source, column, decision, expand }: ColumnReference): string {
  const exact = column === source.slice(1, -1);
  let mode = column === undefined ? "-" : exact ? "=" : "~";
  if (decision === "nested") mode = "&";
  if (decision === "calendar") mode = "D";
  if (decision === "sequence") mode = "S";
  if (decision === "date") mode = "%";
  if (decision === "legacyDate") mode = "@";
  if (decision === "legacy") mode = "^"; // old text, no matching column yet
  if (decision === "pending") mode = exact ? "?" : ":";
  if (decision === "literal") mode = "!";
  if (decision === "field") mode = exact ? "+" : "*";
  if (expand && column !== undefined) mode = exact ? ">" : "<";
  return mode;
}

// Shallow, uniform bindings keep the existing file format. A scalar records
// occurrence choices for equal tokens with different histories or for deep groups.
export function storedBindings(occurrences: ColumnOccurrences, compact: boolean): ColumnBinding[] | string | undefined {
  const columns = new Map<string, string>();
  const choices = new Map<string, string[]>();
  for (const [, { source, column, decision, expand }] of [...occurrences].sort(([a], [b]) => a - b)) {
    const mode = bindingMode({ source, column, decision, expand });
    if (decision) compact = true;
    const modes = choices.get(source);
    if (modes) {
      if (modes[0] !== mode) compact = true;
      modes.push(mode);
    } else {
      choices.set(source, [mode]);
    }
    if (column !== undefined) columns.set(source, column);
  }
  if (!compact && !occurrences.boundaries?.length) return columns.size ? [...columns] : undefined;
  let encoded = "";
  for (const [source, modes] of choices) {
    if (modes.some(mode => mode !== "-")) encoded += modes.join("") + source;
  }
  if (occurrences.boundaries?.length) encoded += "#" + occurrences.boundaries.join(",");
  return encoded || undefined;
}

export function readColumnHistory(text: string, bindings: unknown, savedFragments: unknown) {
  const fragments = readFragments(text, savedFragments, readBoundaries(text, bindings));
  // Earlier files counted ordinary tokens hidden inside an interrupted choice.
  const positional = typeof savedFragments === "string" && /^\d+,/.test(savedFragments);
  return { text, fragments, occurrences: readBindings(text, bindings, positional ? fragments : undefined) };
}
