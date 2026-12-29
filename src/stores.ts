import { writable } from "svelte/store";
import type { CsvParams } from "$/types";
import { CSV_DEFAULT } from "$/defaults";
export { userFonts } from "$/utils/user_font_store";

/** Fonts loaded from user-provided font files */
export const loadedFonts = writable<FontFace[]>([]);
export const loadedFontFamilies = writable<string[]>([]);
export const fontLoadErrors = writable<string[]>([]);

/** CSV data belongs to the current editor document; it is never auto-persisted. */
export const csvData = writable<CsvParams>({ data: CSV_DEFAULT });

/** Only this exact unsent attempt has been verified by a later, matching preview. */
export const verifiedPreflightRevision = writable(-1);
