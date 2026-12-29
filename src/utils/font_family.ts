import { FabricText } from "fabric";

// Older files store only a list of storage names. An optional final record
// gives each participating CSS family its own ordered list of choices.
export type FontSourceGroups = { byFamily: string[][] };
export type FontSourceList = (string | FontSourceGroups)[];

export function isFontSourceGroups(value: unknown): value is FontSourceGroups {
  return !!value && typeof value === "object" && "byFamily" in value &&
    Array.isArray(value.byFamily) && value.byFamily.every(row =>
      Array.isArray(row) && row.length >= 2 && row.every(item => typeof item === "string"));
}

// FabricText._getFontDeclaration wraps a bare name as a CSS string, but passes
// lists, already quoted names and generic families through to Canvas 2D.
export function fabricFontFamilyCss(value: string): string {
  return /['",]/.test(value) || FabricText.genericFonts.includes(value.toLowerCase())
    ? value : `"${value}"`;
}

// A system font is a single family, even when its name contains CSS syntax.
export function literalFontFamily(name: string): string {
  if (!/['",\\]/.test(name) && !FabricText.genericFonts.includes(name.toLowerCase())) return name;
  return '"' + name.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
}

function cssFamilies(
  css: string,
  singleResource = false,
  isGeneric = (name: string) => FabricText.genericFonts.includes(name.toLowerCase()),
) {
  const families: { name: string; generic: boolean }[] = [];
  let name = "";
  let quote = "";
  let quoted = false;
  let space = false;
  const finish = () => {
    // A CSS string token can name the empty family. Whitespace and comments
    // alone contribute no token and must not claim that name.
    if (name || quoted) {
      families.push({ name, generic: !quoted && isGeneric(name) });
    }
    name = "";
    quoted = false;
    space = false;
  };

  // CSS escapes consume a code point or up to six hex digits and an optional
  // whitespace terminator. Neither an escaped nor a quoted comma ends a name.
  const escape = /\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\n\r\f])?|(\r\n|[\s\S]))/iy;
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    if (!quote && char === ",") {
      if (singleResource || (!name && !quoted)) return [];
      finish();
    } else if (!quote && char === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end < 0 ? css.length : end + 1;
      space = !!name;
    } else if (!quote && /[ \t\n\r\f]/.test(char)) {
      space = !!name;
    } else if (!quote && (char === "'" || char === '"')) {
      // A string is a complete family. Another token needs a comma, even
      // when the first string is empty or a comment separates the two.
      if (name || quoted) return [];
      quote = char;
      quoted = true;
    } else if (char === quote) {
      quote = "";
    } else {
      if ((!quote && quoted) || /[\n\r\f]/.test(char)) return [];
      if (space) name += " ";
      space = false;
      if (char !== "\\") {
        name += char;
        continue;
      }
      escape.lastIndex = i;
      const match = escape.exec(css);
      if (!match) {
        // At EOF a CSS identifier consumes U+FFFD. A string ignores the
        // final backslash and ends with the characters already collected.
        if (!quote) name += "\uFFFD";
        break;
      }
      i = escape.lastIndex - 1;
      if (match[1]) {
        const code = parseInt(match[1], 16);
        name += code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
          ? "\uFFFD" : String.fromCodePoint(code);
      } else if (/[\n\r\f]/.test(match[2])) {
        if (!quote) return []; // A line continuation is only valid in a string.
      } else {
        name += match[2];
      }
    }
  }
  // EOF can itself terminate an empty string token (a lone opening quote).
  // Preserve the literal-only handling of other unterminated resource names.
  if (singleResource && quote && name && !css.endsWith("\\")) return [];
  if (families.length && !name && !quoted) return [];
  finish();
  return families;
}

let fontStyle: CSSStyleDeclaration | undefined;
let fontContext: CanvasRenderingContext2D | null | undefined;

// A reserved generic keyword cannot start a multi-word custom family name.
// Ask the current CSS engine, including for vendor keywords unknown to Fabric.
function browserGeneric(name: string): boolean {
  return /^[a-z-]+$/i.test(name) && !CSS.supports("font-family", name + " Font");
}

// Keep comments and escaped delimiters intact. Replace only CSS strings in a
// second parse so a quoted keyword is still identifiable after CSSOM drops
// its quotes. The original parse supplies every actual name.
const cssStringsAndDelimiters = /\/\*[\s\S]*?(?:\*\/|$)|\\[\s\S]|"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|'(?:\\[\s\S]|[^'\\])*(?:'|\\?$)/g;

function drawingFamilies(css: string) {
  if (typeof globalThis.CSS?.supports !== "function" || typeof document === "undefined") {
    return cssFamilies(css);
  }
  if (CSS.supports("font-family", css)) {
    const authored = cssFamilies(css);
    if (authored.length === 1) return authored;
  }
  // Fabric appends this field after its font size. A leading slash can
  // therefore introduce a line-height before the family list.
  fontStyle ??= document.createElement("span").style;
  fontStyle.font = "";
  fontStyle.font = `16px ${css}`;
  if (!fontStyle.fontFamily) return [];
  // Canvas can resolve a platform alias to a different family name, even
  // when CSSOM preserves the authored name (BlinkMacSystemFont on macOS).
  if (fontContext === undefined) {
    fontContext = document.createElement("canvas").getContext?.("2d") ?? null;
  }
  if (fontContext) {
    fontContext.font = "10px sans-serif";
    fontContext.font = `16px ${css}`;
    if (fontContext.font === "10px sans-serif") return [];
    fontStyle.font = fontContext.font;
  }
  const families = cssFamilies(fontStyle.fontFamily, false, browserGeneric);
  if (families.some(family => family.generic)) {
    const masked = css.replace(cssStringsAndDelimiters, token =>
      token.startsWith('"') || token.startsWith("'") ? '""' : token);
    fontStyle.font = `16px ${masked}`;
    const unquoted = cssFamilies(fontStyle.fontFamily, false, browserGeneric);
    for (const [index, family] of families.entries()) {
      family.generic = family.generic && unquoted[index]?.generic === true;
    }
  }
  return families;
}

export function cssFontDependencyKeys(css: string): string[] {
  return drawingFamilies(css).filter(family => !family.generic).map(family => family.name.toLocaleLowerCase());
}

// Missing-font warnings describe substitution of the first requested family.
export function cssPrimaryFontKey(css: string): string | undefined {
  const first = drawingFamilies(css)[0];
  return first && !first.generic ? first.name.toLocaleLowerCase() : undefined;
}

// A FontFace descriptor names one resource. Never turn a stored resource ID
// containing a comma into two IDs or change the persistence replacement policy.
export function fontFaceFamilyName(descriptor: string): string {
  return cssFamilies(descriptor, true)[0]?.name ?? descriptor.trim();
}

export function fontFaceFamilyNames(descriptor: string): string[] {
  const names = new Set([descriptor, fontFaceFamilyName(descriptor)]);
  if (descriptor.endsWith("\\")) {
    // Barcode draws the descriptor directly. Fabric can add quotes, making
    // its closing quote the last escaped character of the text family.
    const css = fabricFontFamilyCss(descriptor);
    if (css !== descriptor) {
      const family = cssFamilies(css)[0];
      if (family) names.add(family.name);
    }
  }
  return [...names];
}

export function fontFaceFamilyKeys(descriptor: string): string[] {
  return fontFaceFamilyNames(descriptor).map(name => name.toLocaleLowerCase());
}

// Serialized objects, nested groups, clip paths and Fabric per-character styles.
export function visitFontDeclarations(
  value: unknown,
  visit: (raw: string, css: string, style: Record<string, unknown>, count: number) => void,
  count = 1,
): void {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "fontFamily" && typeof child === "string") {
      // Fabric quotes even an explicitly empty field. Barcode uses raw CSS.
      const barcode = "type" in value && typeof value.type === "string" && value.type.toLowerCase() === "barcode";
      visit(child, barcode ? child : fabricFontFamilyCss(child), value as Record<string, unknown>, count);
    } else if (key === "styles" && Array.isArray(child) && "text" in value && typeof value.text === "string") {
      for (const run of child) {
        const length = Number.isSafeInteger(run?.start) && Number.isSafeInteger(run.end) &&
          run.start >= 0 && run.end > run.start && run.end <= value.text.length ? run.end - run.start : 1;
        visitFontDeclarations(run, visit, length);
      }
    } else {
      visitFontDeclarations(child, visit, key === "style" ? count : 1);
    }
  }
}
