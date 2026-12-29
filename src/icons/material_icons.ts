import { cssFontDependencyKeys, visitFontDeclarations } from "$/utils/font_family";

// Retired development font. Keep this private name reserved so unsupported
// test drafts cannot silently open or print with substituted symbols.
export const BUILTIN_ICON_FONT_FAMILY = "LabelDesk Icons";
export const BUILTIN_ICON_FONT_FAMILY_KEY = BUILTIN_ICON_FONT_FAMILY.toLocaleLowerCase();

// Keep the reason available for localized startup and document errors.
export class BuiltinIconFontError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "BuiltinIconFontError";
  }
}

export const usesBuiltinIconFont = (canvas: unknown): boolean => {
  let uses = false;
  visitFontDeclarations(canvas, (_raw, css) => {
    if (!uses && cssFontDependencyKeys(css).includes(BUILTIN_ICON_FONT_FAMILY_KEY)) uses = true;
  });
  return uses;
};
