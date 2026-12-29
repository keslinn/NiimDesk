import { cache } from "fabric";
import { cssFontDependencyKeys, cssPrimaryFontKey, fabricFontFamilyCss, fontFaceFamilyKeys, fontFaceFamilyNames, isFontSourceGroups, visitFontDeclarations } from "$/utils/font_family";
import { fontFamilyKey as familyKey } from "$/utils/user_font_store";
import { FONT_FAMILIES } from "$/defaults";
import { BUILTIN_ICON_FONT_FAMILY, BUILTIN_ICON_FONT_FAMILY_KEY } from "$/icons/material_icons";
import type { FabricJson, UserFont } from "$/types";
import { fontLoadErrors, loadedFontFamilies, loadedFonts } from "$/stores";
import { base64ToBytes, bufferToBase64, compressBuffer, DecompressionLimitError, decompressBuffer } from "$/utils/binary_utils";
import {
  MAX_COMPRESSED_FONT_BYTES,
  MAX_FONT_FILE_BYTES,
} from "$/utils/import_safety";
import {
  EmbeddedFontError,
  FontProblemError,
  fontErrorDetail,
  fontNativeErrorDetail,
} from "$/utils/font_problems";

export { MAX_COMPRESSED_FONT_BYTES, MAX_FONT_FILE_BYTES } from "$/utils/import_safety";

export const FONT_FILE_ACCEPT = ".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2";
const MIME_BY_EXTENSION: Record<string, UserFont["mimeType"]> = {
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
};


const builtinFamilyKeys = new Set([
  ...FONT_FAMILIES.map((font) => familyKey(font.value)),
  familyKey(BUILTIN_ICON_FONT_FAMILY),
]);

export const fontFamilyFromFilename = (filename: string): string =>
  filename.replace(/\.[^.]+$/, "").trim();

export const validateCustomFontFamily = (family: string): string => {
  const value = family.trim();
  if (!value) {
    throw new FontProblemError("Enter a font family name.", { code: "family-required" });
  }
  if (value.length > 80) {
    throw new FontProblemError("Font family names are limited to 80 characters.", {
      code: "family-too-long",
      maximumLength: 80,
    });
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new FontProblemError("Font family name contains control characters.", {
      code: "family-control-characters",
    });
  }
  if (builtinFamilyKeys.has(familyKey(value))) {
    throw new FontProblemError(`${value} is already a built-in font.`, {
      code: "family-builtin",
      family: value,
    });
  }
  return value;
};

export const fontDependenciesUsedByCanvas = (canvas: FabricJson): Set<string> => {
  const declarations = new Set<string>();
  visitFontDeclarations(canvas.objects, (_raw, css) => declarations.add(css));
  return new Set([...declarations].flatMap(cssFontDependencyKeys));
};

// History needs the order of the storage names and which names had identical
// bytes. Keep that relation without retaining removed font files in the editor.
export type FontBindingProfile = { family: string; contentGroup: number }[];
export function fontBindingProfile(fonts: UserFont[]): FontBindingProfile {
  const groups = new Map<string, number>();
  return fonts.map(({ family, gzippedDataB64 }) => {
    const group = groups.get(gzippedDataB64) ?? groups.size;
    groups.set(gzippedDataB64, group);
    return { family, contentGroup: group };
  });
}
type BindingRecord = UserFont | FontBindingProfile[number];
const contentId = (font: BindingRecord) => "gzippedDataB64" in font ? font.gzippedDataB64 : font.contentGroup;

// FontFace takes a literal name. Keep the original registration for old
// documents, and let a single-family CSS spelling refer to the same bytes.
function fontBindings<T extends BindingRecord>(fonts: T[]) {
  // The bundled icon font is an app-owned built-in resource. Only its own
  // family is reserved; a user font named "Material Icons" stays an ordinary
  // resource so old labels keep their original glyphs.
  const usable = fonts.filter(font =>
    !fontFaceFamilyKeys(font.family).includes(BUILTIN_ICON_FONT_FAMILY_KEY));
  const bindings = new Map(usable.map(font => [familyKey(font.family), { name: font.family, font }]));
  const aliases = new Map<string, { name: string; font: T }[]>();
  const conflicts = new Set<string>();
  for (const font of usable) {
    for (const name of fontFaceFamilyNames(font.family)) {
      const key = name.toLocaleLowerCase();
      if (key === familyKey(font.family)) continue;
      const claims = aliases.get(key) ?? [];
      claims.push({ name, font });
      aliases.set(key, claims);
    }
  }
  for (const [key, claims] of aliases) {
    const original = bindings.get(key);
    const owner = original ?? claims[0];
    if (builtinFamilyKeys.has(key) || claims.some(({ font }) => contentId(font) !== contentId(owner.font))) {
      for (const { font } of claims) {
        if (!original || contentId(font) !== contentId(original.font)) conflicts.add(font.family);
      }
    } else if (!original) {
      bindings.set(key, owner);
    }
  }
  return { bindings, conflicts, aliases };
}

function sourceFamilyKeys(name: string): string[] {
  const literal = familyKey(name);
  return [...new Set(fontFaceFamilyKeys(name))].filter(key => key === literal || !builtinFamilyKeys.has(key));
}

// F34 kept the explicit preference list, then appended the distinct owners
// of the families outside that prefix in CSS order. An appended owner must
// have travelled in an embedded file. Unembedded copies have only the IDs.
function legacyFontSources(
  members: string[], rows: number[], claims: string[][], ids: string[], embeddedIds: ReadonlySet<string>,
): Map<string, string[]> | undefined {
  if (members.length < 2 || new Set(rows.map(i => familyKey(ids[i]))).size !== rows.length) return;
  const first = new Set(members.map(key => rows.find(i => claims[i].includes(key))));
  if (rows.every(i => first.has(i) || (embeddedIds.size > 0 && !embeddedIds.has(familyKey(ids[i]))))) return;

  const prefix = new Map<string, string[]>();
  for (let start = 0; start < rows.length; start++) {
    if (start > 0) {
      const i = rows[start - 1];
      for (const key of claims[i]) {
        const options = prefix.get(key) ?? [];
        options.push(ids[i]);
        prefix.set(key, options);
      }
    }
    if (rows.length - start > members.length - prefix.size) continue;
    const recovered = new Map(prefix);
    let next = start;
    for (const key of members) {
      if (prefix.has(key)) continue;
      const i = rows[next];
      if (i !== undefined && claims[i].includes(key) &&
          (!embeddedIds.size || embeddedIds.has(familyKey(ids[i])))) {
        recovered.set(key, [ids[i]]);
        next++;
      } else {
        // De-duplication could omit a repeated use of an earlier suffix ID.
        const earlier = rows.slice(start, next).find(j => claims[j].includes(key));
        if (earlier !== undefined) recovered.set(key, [ids[earlier]]);
      }
    }
    if (next === rows.length && recovered.size === members.length) return recovered;
  }
}

function savedSourcesByFamily(raw: string, keys: string[], saved: unknown, embeddedIds: ReadonlySet<string>, positional = true) {
  const list = Array.isArray(saved) && saved[0] === raw ? saved.slice(1) : [];
  const explicit = list.filter((id): id is string => typeof id === "string");
  const families = new Set(keys);
  const names = new Map<string, string[]>();
  const scoped = new Set<string>();
  const groups = list.at(-1);
  if (isFontSourceGroups(groups)) {
    for (const [key, ...options] of groups.byFamily) {
      if (families.has(key)) {
        names.set(key, options.filter(name => sourceFamilyKeys(name).includes(key)));
        scoped.add(key);
      }
    }
    return { explicit, names, scoped };
  }

  // F35 wrote positional rows. F34 wrote explicit IDs before those added
  // for other families. A name that can supply only an independent family
  // does not occupy a slot in a different set of overlapping aliases.
  const claims = explicit.map(name => sourceFamilyKeys(name).filter(key => families.has(key)));
  const indices = new Map<string, number[]>();
  claims.forEach((members, i) => {
    for (const key of members) {
      const rows = indices.get(key) ?? [];
      rows.push(i);
      indices.set(key, rows);
    }
  });
  const order = new Map([...families].map((key, i) => [key, i]));
  const visited = new Set<string>();
  for (const first of families) {
    if (visited.has(first) || !indices.has(first)) continue;
    const connected = new Set([first]);
    const positions = new Set<number>();
    for (const key of connected) {
      visited.add(key);
      for (const i of indices.get(key)!) {
        positions.add(i);
        for (const member of claims[i]) connected.add(member);
      }
    }
    const members = [...connected].sort((a, b) => order.get(a)! - order.get(b)!);
    const rows = [...positions].sort((a, b) => a - b);
    if (positional && members.length > 1 && rows.length % members.length === 0 &&
        rows.every((i, j) => claims[i].includes(members[j % members.length]))) {
      members.forEach((key, column) => {
        names.set(key, [...new Set(rows.filter((_, j) => j % members.length === column).map(i => explicit[i]))]);
        scoped.add(key);
      });
    } else {
      const recovered = legacyFontSources(members, rows, claims, explicit, embeddedIds);
      for (const key of members) names.set(key, recovered?.get(key) ?? indices.get(key)!.map(i => explicit[i]));
    }
  }
  return { explicit, names, scoped };
}

function suppliesOtherFamily(name: string, key: string, declarationKeys: string[]) {
  return fontFaceFamilyKeys(name).some(alias => alias !== key && declarationKeys.includes(alias));
}

// Compare what the two declarations ask an unembedded receiver to do when
// preferred files are missing. The sender may never have installed the
// alternative that makes a saved fallback different from the automatic one.
export function groupedFontFallbacksDiffer(raw: string, css: string, before: unknown, after: unknown): boolean {
  const grouped = (value: unknown) =>
    Array.isArray(value) && value[0] === raw && isFontSourceGroups(value.at(-1));
  if (!grouped(before) && !grouped(after)) return false;
  const keys = cssFontDependencyKeys(css);
  const portableChoices = (sources: unknown) => {
    const { names, scoped } = savedSourcesByFamily(raw, keys, sources, new Set());
    return keys.map(key => {
      const options = names.get(key) ?? [];
      // If earlier choices are missing, resolve() skips later unscoped
      // cross-family aliases. A trailing default already wins automatically.
      const ordered = options.filter((name, index) =>
        !index || scoped.has(key) || !suppliesOtherFamily(name, key, keys));
      const ids = [...new Set(ordered.map(familyKey))];
      // Automatic resolution already prefers the literal ID, or the
      // declaration's own spelling when it names the empty face.
      const automaticId = key || raw.toLocaleLowerCase();
      if (ids.at(-1) === automaticId) ids.pop();
      // Mixed bytes can resolve to a binding only when the literal family is
      // installed. A present but mismatched preference does not count as
      // missing. Until the first missing preference, even a shared alias can
      // win. The installed literal itself always matches and ends this search.
      const withLiteral: string[] = [];
      if (key && key === familyKey(key)) {
        for (const id of new Set(options.map(familyKey))) {
          if (id === key) break;
          withLiteral.push(id);
        }
      }
      return [ids, withLiteral];
    });
  };
  return JSON.stringify(portableChoices(before)) !== JSON.stringify(portableChoices(after));
}

export function documentFontResolver<T extends BindingRecord>(fonts: T[], embeddedNames: readonly string[]) {
  const { bindings, aliases } = fontBindings(fonts);
  // Resolve the document's original IDs against today's installed records.
  // Another profile can have an earlier, byte-identical claim to the same
  // draw family. Substituting its storage ID changes downstream replacements.
  const installed = new Map(fonts.map(font => [familyKey(font.family), font]));
  const embedded = new Set<T>();
  for (const name of embeddedNames) {
    const font = installed.get(familyKey(name));
    if (font) embedded.add(font);
  }
  const embeddedIds = new Set(embeddedNames.map(familyKey));
  const documentBindings = fontBindings([...embedded]).bindings;
  const fileClaims = new Map<string, string[]>();
  for (const name of embeddedNames) {
    for (const key of sourceFamilyKeys(name)) {
      const options = fileClaims.get(key) ?? [];
      options.push(name);
      fileClaims.set(key, options);
    }
  }
  function assignFileFallbacks(result: ReturnType<typeof savedSourcesByFamily>, keys: string[]) {
    // The F34 prefix could cover several families while its preferred file
    // was missing. Its actual fallback travelled in fonts, even when the
    // writer never appended its name to the declaration. Reserve the known
    // owners first, then account for distinct embedded fallbacks if possible.
    const reserved = new Set<string>();
    const unresolved = new Map<string, number>();
    for (const key of new Set(keys)) {
      const options = result.names.get(key) ?? [];
      let fallbackAt = options.length;
      let owner: string | undefined;
      for (const [i, name] of options.entries()) {
        if (!embeddedIds.has(familyKey(name))) continue;
        if (i && !result.scoped.has(key) && sourceFamilyKeys(name).some(other => other !== key && keys.includes(other))) {
          fallbackAt = Math.min(fallbackAt, i);
          continue;
        }
        owner = name;
        break;
      }
      if (owner !== undefined) reserved.add(familyKey(owner));
      else if (fileClaims.has(key)) unresolved.set(key, fallbackAt);
    }
    const assigned = new Map<string, string>();
    const take = (key: string, seen: Set<string>): boolean => {
      for (const name of fileClaims.get(key)!) {
        const id = familyKey(name);
        if (reserved.has(id) || seen.has(id)) continue;
        seen.add(id);
        const previous = assigned.get(name);
        if (previous === undefined || take(previous, seen)) {
          assigned.set(name, key);
          return true;
        }
      }
      return false;
    };
    // Start with the document's original binding order. Move an existing
    // assignment only when doing so accounts for another supplied file.
    const defaults = new Map<string, string>();
    const remaining: string[] = [];
    for (const key of unresolved.keys()) {
      const options = fileClaims.get(key)!;
      const name = options.find(id => familyKey(id) === key) ?? options[0];
      defaults.set(key, name);
      if (reserved.has(familyKey(name)) || assigned.has(name)) remaining.push(key);
      else assigned.set(name, key);
    }
    for (const key of remaining) take(key, new Set());
    for (const [name, key] of assigned) {
      if (defaults.get(key) === name) continue;
      const options = result.names.get(key) ?? [];
      const i = unresolved.get(key)!;
      result.names.set(key, [...new Set([...options.slice(0, i), name, ...options.slice(i)])]);
      result.scoped.add(key);
    }
    return reserved.size + assigned.size;
  }
  function sourceChoices(raw: string, keys: string[], saved: unknown) {
    const result = savedSourcesByFamily(raw, keys, saved, embeddedIds);
    if (keys.length < 2 || !result.explicit.length || !embeddedIds.size ||
        (Array.isArray(saved) && isFontSourceGroups(saved.at(-1)))) return result;
    const positional = result.scoped.size > 0;
    const covered = assignFileFallbacks(result, keys);
    // A flat F34 preference list can coincidentally align like a single F35
    // row. Repeated IDs identify genuine positional rows. Otherwise use the
    // older interpretation only if it explains more of the actual file.
    if (positional && covered < embeddedIds.size &&
        new Set(result.explicit.map(familyKey)).size === result.explicit.length) {
      const older = savedSourcesByFamily(raw, keys, saved, embeddedIds, false);
      if (assignFileFallbacks(older, keys) > covered) return older;
    }
    return result;
  }
  // The empty face has no empty storage ID. When several IDs bind the same
  // bytes, a declaration naming one of them should travel with that record.
  const emptySources = new Map(bindings.has("")
    ? aliases.get("")?.map(({ font }) => [familyKey(font.family), font])
    : []);
  function resolve(raw: string, keys: string[], saved: unknown, declarationKeys = keys) {
    const choices = sourceChoices(raw, declarationKeys, saved);
    const { names, scoped } = choices;
    const exactEmpty = emptySources.get(raw.toLocaleLowerCase());
    const owners: T[] = [];
    const byFamily = new Map<string, T>();
    const skippedAlias = new Map<string, string>();
    let ambiguous = false;
    for (const key of keys) {
      const binding = bindings.get(key);
      if (!binding) continue;
      const claims = aliases.get(key) ?? [];
      const matches = (font: T) => contentId(font) === contentId(binding.font) &&
        (font === binding.font || claims.some(claim => claim.font === font));
      // A missing earlier choice still owns this family. Use its document
      // fallback until it returns, even if a later list member shares the alias.
      let owner: T | undefined;
      let missingChoice = false;
      for (const name of names.get(key) ?? []) {
        const font = installed.get(familyKey(name));
        if (!font) {
          missingChoice = true;
        } else if (matches(font)) {
          if (!scoped.has(key) && missingChoice && suppliesOtherFamily(name, key, declarationKeys)) {
            if (!skippedAlias.has(key)) skippedAlias.set(key, name);
            continue;
          }
          owner = font;
          break;
        }
      }
      if (!owner && key === "" && exactEmpty && (embedded.has(exactEmpty) || !documentBindings.has(key))) {
        owner = exactEmpty;
      }
      const original = documentBindings.get(key)?.font;
      owner ??= original && matches(original) ? original : binding.font;
      owners.push(owner);
      byFamily.set(key, owner);
      ambiguous ||= claims.some(({ font }) =>
        font !== binding.font && contentId(font) === contentId(binding.font));
    }
    return { owners, byFamily, skippedAlias, ambiguous, choices };
  }

  function sameActiveSources(raw: string, css: string, before: unknown, after: unknown, resolveAfter = resolve) {
    const keys = cssFontDependencyKeys(css);
    const current = resolve(raw, keys, before).owners;
    const selected = resolveAfter(raw, keys, after).owners;
    return current.length === selected.length && current.every((owner, i) => owner === selected[i]);
  }

  // An unembedded file has no preferred document fonts. Two actual records
  // are sufficient to witness a difference: the one explicitly named and
  // another that can supply the same CSS family when installed first.
  function distinguishesSources(raw: string, css: string, sources: unknown, otherSources?: unknown): boolean {
    if (!Array.isArray(sources) || sources[0] !== raw) return false;
    const selected = new Set(sources.slice(1).filter((id): id is string => typeof id === "string").map(familyKey));
    const keys = cssFontDependencyKeys(css);
    return keys.some(key => {
      const claims = aliases.get(key);
      if (!claims?.length) return false;
      const candidates = claims.map(claim => claim.font);
      const literal = installed.get(key);
      if (literal) candidates.push(literal);
      return candidates.some(pin => selected.has(familyKey(pin.family)) && candidates.some(other => {
        if (pin === other || contentId(pin) !== contentId(other)) return false;
        const receiver = documentFontResolver([other, pin], []);
        return receiver.resolve(raw, [key], sources, keys).owners[0] !== receiver.resolve(raw, [key], otherSources, keys).owners[0];
      }));
    });
  }

  return { bindings, embedded, installed, sourceChoices, resolve, sameActiveSources, distinguishesSources };
}

// Missing fonts can be installed again while older edits are still undoable.
// Remember which storage ID an unannotated declaration inherited. Explicit
// source IDs in a history entry describe the employee's choice even while
// that file is absent. Only names are retained, never the font data.
export class DocumentFontChoices {
  private declarations = new Map<string, {
    key: string;
    inherited?: string;
    claims: Map<string, boolean>;
  }[]>();

  private readonly embedded: Set<string>;

  constructor(embeddedNames: readonly string[] = []) {
    this.embedded = new Set(embeddedNames.map(familyKey));
  }

  identity(raw: string, css: string, sources: unknown, resolver: ReturnType<typeof documentFontResolver<UserFont>>): string {
    return JSON.stringify(this.sourceIds(raw, css, sources, resolver));
  }

  sourceIds(raw: string, css: string, sources: unknown, resolver: ReturnType<typeof documentFontResolver<UserFont>>) {
    const declaration = JSON.stringify([raw, css]);
    let dependencies = this.declarations.get(declaration);
    if (!dependencies) {
      dependencies = cssFontDependencyKeys(css).map(key => ({ key, claims: new Map() }));
      this.declarations.set(declaration, dependencies);
    }
    const { names } = resolver.sourceChoices(raw, dependencies.map(dependency => dependency.key), sources);
    return dependencies.map(dependency => {
      const { key, claims } = dependency;
      const owner = resolver.resolve(raw, [key], undefined).owners[0];
      const active = owner && familyKey(owner.family);
      dependency.inherited ??= active;
      for (const name of names.get(key) ?? []) {
        const id = familyKey(name);
        if (claims.get(id)) return id;
        if (resolver.installed.has(id)) {
          const owner = resolver.resolve(raw, [key], [raw, name]).owners[0];
          const accepted = owner !== undefined && familyKey(owner.family) === id;
          claims.set(id, accepted);
          if (accepted) return id;
        } else if (!claims.has(id)) {
          // Preserve an explicit ID imported before its resource was installed.
          return id;
        }
      }
      // A missing historical source can still be restored by Undo. When it
      // is installed, an unannotated declaration follows the active binding.
      const inherited = dependency.inherited;
      return inherited !== undefined && (this.embedded.has(inherited) || !resolver.installed.has(inherited))
        ? inherited : active;
    });
  }
}

// The overlap can come from a preferred name or from the actual file that
// supplied its fallback. Both participate in the same portable declaration.
function hasCrossFamilySource(keys: string[], explicit: string[], owners: Map<string, UserFont>) {
  const members = new Set(keys);
  const shared = (name: string) => sourceFamilyKeys(name).filter(key => members.has(key)).length > 1;
  return members.size > 1 && (explicit.some(shared) || [...owners.values()].some(font => shared(font.family)));
}

function groupedSources(
  raw: string, explicit: string[], names: Map<string, string[]>, byFamily: Map<string, UserFont>,
  skippedAlias: Map<string, string>, previous: unknown, keys: string[],
) {
  const members = [...new Set(keys)].filter(key => names.has(key) || byFamily.has(key));
  const byKey = members.map(key => {
    const owner = byFamily.get(key)?.family;
    const preferred = names.get(key) ?? [];
    if (!owner) return [key, ...preferred];
    const skipped = skippedAlias.get(key);
    const at = skipped === undefined ? preferred.length : preferred.indexOf(skipped);
    return [key, ...new Set([...preferred.slice(0, at), owner, ...preferred.slice(at)])];
  });
  if (isFontSourceGroups(previous)) {
    byKey.push(...previous.byFamily.filter(([key]) => !members.includes(key)));
  }
  const ids = new Set(explicit);
  for (const font of byFamily.values()) ids.add(font.family);
  return [raw, ...ids, { byFamily: byKey }];
}

// Preserve the file's interpretation when the employee later saves without
// embedding fonts. Work on a file copy: cancelling an open must leave both
// the library entry and the current document untouched.
export function recoverLegacyCanvasFonts(canvas: FabricJson, files: UserFont[]): FabricJson {
  if (!files.length) return canvas;
  const file = documentFontResolver(files, files.map(font => font.family));
  const noFileIds = new Set<string>();
  const replacements = new Map<number, ReturnType<typeof groupedSources>>();
  let index = 0;
  visitFontDeclarations(canvas.objects, (raw, css, style) => {
    const position = index++;
    const saved = style.labelDeskFontSources;
    if (!Array.isArray(saved) || saved[0] !== raw || isFontSourceGroups(saved.at(-1))) return;
    const keys = cssFontDependencyKeys(css);
    if (keys.length < 2) return;
    const { choices: recovered, byFamily, skippedAlias } = file.resolve(raw, keys, saved);
    const plain = savedSourcesByFamily(raw, keys, saved, noFileIds);
    const shared = hasCrossFamilySource(keys, recovered.explicit, byFamily);
    const unchanged = keys.every(key => {
      const options = plain.names.get(key);
      const owner = byFamily.get(key);
      // A flat list can name only missing preferences. Record the actual
      // file owner behind them before an unembedded save loses that evidence.
      if (shared && owner && (!options?.length || familyKey(options[0]) !== familyKey(owner.family))) return false;
      return JSON.stringify(recovered.names.get(key)) === JSON.stringify(options) &&
        recovered.scoped.has(key) === plain.scoped.has(key);
    });
    if (unchanged) return;
    replacements.set(position, groupedSources(raw, recovered.explicit, recovered.names, byFamily, skippedAlias, undefined, keys));
  });
  if (!replacements.size) return canvas;
  const copy: FabricJson = JSON.parse(JSON.stringify(canvas));
  index = 0;
  visitFontDeclarations(copy.objects, (_raw, _css, style) => {
    const sources = replacements.get(index++);
    if (sources) style.labelDeskFontSources = sources;
  });
  return copy;
}

export const fontsUsedByCanvas = (
  canvas: FabricJson,
  fonts: UserFont[],
  embeddedNames: readonly string[] = [],
  rememberSourcesInFile = false,
): UserFont[] => {
  const { bindings, embedded, resolve } = documentFontResolver(fonts, embeddedNames);
  const used = new Set<UserFont>();
  const references = new Set<string>();
  const keysByCss = new Map<string, string[]>();
  visitFontDeclarations(canvas.objects, (raw, css, style) => {
    let keys = keysByCss.get(css);
    if (!keys) {
      keys = cssFontDependencyKeys(css);
      keysByCss.set(css, keys);
    }
    const { owners, byFamily, skippedAlias, ambiguous, choices } = resolve(raw, keys, style.labelDeskFontSources);
    for (const key of keys) references.add(key);
    for (const owner of owners) used.add(owner);
    // A mixed document can contain both aliases. Preserve which one belongs
    // to this declaration when another browser later reopens the download.
    if (!rememberSourcesInFile || (!ambiguous && !choices.explicit.length)) return;
    const saved = style.labelDeskFontSources;
    const { explicit, names } = choices;
    const members = [...new Set(keys)].filter(key => names.has(key) || byFamily.has(key));
    const previous = Array.isArray(saved) && saved[0] === raw ? saved.at(-1) : undefined;
    // A lone installed file can serve two absent preferences. Save that
    // relationship now so the live document accepts exactly what will reopen.
    const needsFallback = [...byFamily].some(([key, owner]) => {
      const first = names.get(key)?.[0];
      return first === undefined || familyKey(first) !== familyKey(owner.family);
    });
    const writeGroups = isFontSourceGroups(previous)
      ? ambiguous
      : (ambiguous || needsFallback) && hasCrossFamilySource(members, explicit, byFamily);
    if (writeGroups) {
      style.labelDeskFontSources = groupedSources(raw, explicit, names, byFamily, skippedAlias, previous, keys);
    } else if (ambiguous) {
      const implicit = members.filter(key => !names.has(key)).flatMap(key => byFamily.get(key)?.family ?? []);
      style.labelDeskFontSources = [raw, ...new Set([...explicit, ...implicit])];
    }
  });
  return [...new Set([...embedded, ...fonts])].filter(font => {
    if (used.has(font)) return true;
    // Keep disputed embedded resources when no file owns the requested name.
    return fontFaceFamilyKeys(font.family).some(key =>
      references.has(key) && !bindings.has(key) && !builtinFamilyKeys.has(key));
  });
};

export const availableFontKeys = (loadedFamilies: string[], localFamilies: string[] = []) =>
  new Set([...builtinFamilyKeys, ...loadedFamilies.map(name => name.toLocaleLowerCase()), ...localFamilies.map(familyKey)]);

export const isMissingFontCss = (css: string, available: ReadonlySet<string>): boolean => {
  const primary = cssPrimaryFontKey(css);
  return primary !== undefined && !available.has(primary);
};

export const missingFontFamilies = (canvas: FabricJson, available: ReadonlySet<string>): string[] => {
  const missing = new Set<string>();
  visitFontDeclarations(canvas.objects, (raw, css) => {
    if (isMissingFontCss(css, available)) missing.add(raw.trim() || css);
  });
  return [...missing].sort((a, b) => a.localeCompare(b));
};

/**
 * Decode and load embedded fonts into temporary FontFace objects without
 * changing the active fonts or persisted user-font list. A failure here must
 * abort a document replacement before any live state is touched.
 */
export const assertUserFontsLoadable = async (fonts: UserFont[]): Promise<void> => {
  for (const font of fonts) {
    try {
      const bytes = base64ToBytes(font.gzippedDataB64);
      if (bytes.byteLength > MAX_COMPRESSED_FONT_BYTES) {
        // This app-owned ceiling is known at the check itself. Throw the
        // structured failure directly so the catch below cannot mistake it for
        // a native decompression/font error; the original English message is
        // kept verbatim as the diagnostic.
        const detail = "Compressed font data is too large.";
        throw new EmbeddedFontError(
          `Could not prepare embedded font ${font.family}: ${detail}`,
          {
            code: "font-too-large",
            stage: "compressed",
            family: font.family,
            maximumBytes: MAX_COMPRESSED_FONT_BYTES,
            detail,
          },
        );
      }
      const data = await decompressBuffer(bytes, MAX_FONT_FILE_BYTES);
      await new FontFace(font.family, data).load();
    } catch (error) {
      // The compressed-data ceiling already carries its structured cause.
      if (error instanceof EmbeddedFontError) throw error;
      const detail = fontNativeErrorDetail(error);
      // The decompression ceiling is an app-owned rejection, not a corrupt
      // stream or a browser font failure. Keep its limit structured so the
      // startup notice can name the exact size in the live language; every
      // other native failure stays an ordinary preparation failure.
      if (error instanceof DecompressionLimitError) {
        throw new EmbeddedFontError(
          `Could not prepare embedded font ${font.family}: ${detail}`,
          {
            code: "font-too-large",
            stage: "decompressed",
            family: font.family,
            maximumBytes: error.maximumBytes,
            detail,
          },
          { cause: error },
        );
      }
      throw new EmbeddedFontError(
        `Could not prepare embedded font ${font.family}: ${detail}`,
        { code: "prepare-failed", family: font.family, detail },
        { cause: error },
      );
    }
  }
};

export const createUserFont = async (file: File, familyOverride = ""): Promise<UserFont> => {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    throw new FontProblemError("Choose a TTF, OTF, WOFF, or WOFF2 font file.", {
      code: "unsupported-format",
    });
  }
  if (file.size > MAX_FONT_FILE_BYTES) {
    throw new FontProblemError("Font file is larger than 4 MB.", {
      code: "file-too-large",
      maximumBytes: MAX_FONT_FILE_BYTES,
    });
  }

  const family = validateCustomFontFamily(familyOverride || fontFamilyFromFilename(file.name));
  const data = await file.arrayBuffer();
  try {
    await new FontFace(family, data).load();
  } catch (caught) {
    throw new FontProblemError("The browser could not load this font file.", {
      code: "font-load-failed",
      detail: fontErrorDetail(caught),
    });
  }

  const compressed = await compressBuffer(data);
  if (compressed.byteLength > MAX_COMPRESSED_FONT_BYTES) {
    throw new FontProblemError("Compressed font is too large for local browser storage.", {
      code: "compressed-too-large",
    });
  }

  return {
    family,
    mimeType,
    gzippedDataB64: await bufferToBase64(compressed),
  };
};

type LoadedFontRecord = { face: FontFace; data: string };
const activeFonts = new Map<string, LoadedFontRecord>();
let syncQueue = Promise.resolve(new Set<string>());
let fontFailureDetails = new Map<string, string>();

/** Raw diagnostic from the most recent sync for this exact family, when the
 *  browser reported one. Alias conflicts have no native error. */
export const fontLoadFailureDetail = (family: string): string | undefined =>
  fontFailureDetails.get(family);

export function failedEmbeddedFonts(canvas: FabricJson, incoming: UserFont[], errors: string[]): string[] {
  const references = fontDependenciesUsedByCanvas(canvas);
  const originals = new Set(incoming.map(font => familyKey(font.family)));
  return incoming.filter(font => {
    if (!errors.some(name => familyKey(name) === familyKey(font.family))) return false;
    if (!activeFonts.has(familyKey(font.family))) return true;
    // A literal reference can still use its resource if only its alias
    // conflicts. An explicit incoming owner resolves that alias on import.
    return fontFaceFamilyKeys(font.family).some(key =>
      references.has(key) && !originals.has(key) && activeFonts.get(key)?.data !== font.gzippedDataB64);
  }).map(font => font.family);
}

const performFontSync = async (fonts: UserFont[]): Promise<Set<string>> => {
  const changedFamilies = new Set<string>();
  const { bindings, conflicts } = fontBindings(fonts);
  activeFonts.forEach((record, key) => {
    const replacement = bindings.get(key);
    if (!replacement || replacement.font.gzippedDataB64 !== record.data) {
      document.fonts.delete(record.face);
      activeFonts.delete(key);
      changedFamilies.add(key);
    }
  });

  const errors = new Set(conflicts);
  const failureDetails = new Map<string, string>();
  for (const [key, { name, font }] of bindings) {
    if (activeFonts.has(key)) continue;
    try {
      const bytes = base64ToBytes(font.gzippedDataB64);
      if (bytes.byteLength > MAX_COMPRESSED_FONT_BYTES) throw new Error("Compressed font data is too large.");
      const data = await decompressBuffer(bytes, MAX_FONT_FILE_BYTES);
      const face = await new FontFace(name, data).load();
      document.fonts.add(face);
      activeFonts.set(key, { face, data: font.gzippedDataB64 });
      changedFamilies.add(key);
    } catch (error) {
      console.error(`Failed to load font ${font.family}:`, error);
      errors.add(font.family);
      failureDetails.set(font.family, fontNativeErrorDetail(error));
    }
  }

  // Fabric indexes character widths by the full fontFamily declaration. Drop
  // affected entries even for labels that will only be opened after this sync.
  if (changedFamilies.size) {
    for (const declaration of cache.charWidthsCache.keys()) {
      if (cssFontDependencyKeys(fabricFontFamilyCss(declaration)).some(key => changedFamilies.has(key))) {
        cache.clearFontCache(declaration);
      }
    }
  }
  const faces = [...activeFonts.values()].map((record) => record.face);
  loadedFonts.set(faces);
  loadedFontFamilies.set(faces.map((face) => face.family));
  fontFailureDetails = failureDetails;
  fontLoadErrors.set([...errors]);
  return changedFamilies;
};

export const syncUserFonts = (fonts: UserFont[]): Promise<Set<string>> => {
  const snapshot = fonts.map((font) => ({ ...font }));
  syncQueue = syncQueue.then(
    () => performFontSync(snapshot),
    () => performFontSync(snapshot),
  );
  return syncQueue;
};
