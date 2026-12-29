import type { Textbox } from "fabric";

type TextLayout = Pick<Textbox, "_textLines" | "__charBounds" | "path" | "direction" | "_getFontDeclaration" |
  "_getWidthOfCharSpacing" | "getCompleteStyleDeclaration">;

type Cell = { start: number; end: number };
type Layout = { cells: Cell[]; width: number };
const layouts = new WeakMap<object, { direction: string; layout?: Layout }>();
const rtlLetter = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
const otherLetterOrNumber = (s: string) => /\p{Number}/u.test(s) || (/\p{Letter}/u.test(s) && !rtlLetter.test(s));

// Keep the browser's Unicode ordering and shaping context across adjacent text
// nodes. A separate node per Fabric grapheme gives each caret its own affinity
// at a boundary between a left-to-right and a right-to-left run.
export function bidiLine(box: TextLayout, lineIndex: number): Layout | undefined {
  const line = box._textLines[lineIndex];
  const bounds = box.__charBounds[lineIndex];
  if (!bounds || box.path) return;
  const cached = layouts.get(bounds);
  if (cached?.direction === box.direction) return cached.layout;
  const mixed = box.direction === "rtl" ? line.some(otherLetterOrNumber) : line.some(c => rtlLetter.test(c));
  let layout: Layout | undefined;
  if (mixed) {
    const row = document.createElement("span");
    row.style.cssText = "all:initial;position:fixed;left:0;top:0;width:max-content;white-space:pre;visibility:hidden;pointer-events:none";
    row.style.direction = box.direction;
    const defaultFont = box._getFontDeclaration();
    row.style.font = defaultFont;
    const fonts = line.map((_, i) => box._getFontDeclaration(box.getCompleteStyleDeclaration(lineIndex, i)));
    const nodes = line.map((c, i) => {
      const text = document.createTextNode(c);
      const font = fonts[i];
      if (font === defaultFont) row.append(text);
      else {
        const span = document.createElement("span");
        span.style.font = font;
        span.append(text);
        row.append(span);
      }
      return text;
    });
    document.body.append(row);
    try {
      const rect = row.getBoundingClientRect();
      if (rect.width) {
        const range = document.createRange();
        const cells = nodes.map(text => {
          range.setStart(text, 0);
          range.collapse(true);
          const start = range.getBoundingClientRect().x - rect.x;
          range.setStart(text, text.length);
          range.collapse(true);
          return { start, end: range.getBoundingClientRect().x - rect.x };
        });
        let width = rect.width;
        const spacing = box._getWidthOfCharSpacing();
        if (spacing) {
          // CSS and Canvas can apply tracking differently to numbers beside
          // joining scripts. Measure the extra advance on the drawing API.
          const ctx = document.createElement("canvas").getContext("2d")!;
          const order = cells.map((_, i) => i).sort((a, b) =>
            Math.min(cells[a].start, cells[a].end) - Math.min(cells[b].start, cells[b].end));
          let offset = 0;
          for (const i of order) {
            const cell = cells[i], rtl = cell.start > cell.end;
            ctx.font = fonts[i];
            ctx.direction = rtl ? "rtl" : "ltr";
            ctx.letterSpacing = "0px";
            const natural = ctx.measureText(line[i]).width;
            ctx.letterSpacing = spacing + "px";
            const extra = ctx.measureText(line[i]).width - natural;
            cell.start += offset + (rtl ? extra : 0);
            cell.end += offset + (rtl ? 0 : extra);
            offset += extra;
          }
          width += offset;
        }
        layout = { cells, width };
      }
    } finally {
      row.remove();
    }
  }
  layouts.set(bounds, { direction: box.direction, layout });
  return layout;
}

export function caretAt(cells: Cell[], x: number) {
  let nearest = 0, distance = Infinity;
  for (const [i, { start, end }] of cells.entries()) {
    const fromStart = Math.abs(x - start), fromEnd = Math.abs(x - end);
    const index = fromStart <= fromEnd ? i : i + 1;
    if (x >= Math.min(start, end) && x <= Math.max(start, end)) return index;
    if (Math.min(fromStart, fromEnd) < distance) {
      distance = Math.min(fromStart, fromEnd);
      nearest = index;
    }
  }
  return nearest;
}
