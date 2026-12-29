import { describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { gzipSync } from "node:zlib";
import { fontLoadErrors, loadedFontFamilies } from "$/stores";
import { cssFontDependencyKeys, cssPrimaryFontKey, fontFaceFamilyName } from "$/utils/font_family";
import type { FabricJson, UserFont } from "$/types";
import { ExportedLabelTemplateSchema, FabricJsonSchema } from "$/types";
import { BUILTIN_ICON_FONT_FAMILY, BUILTIN_ICON_FONT_FAMILY_KEY } from "$/icons/material_icons";
import { EmbeddedFontError } from "$/utils/font_problems";
import {
  MAX_COMPRESSED_FONT_BYTES,
  MAX_FONT_FILE_BYTES,
  assertUserFontsLoadable,
  availableFontKeys,
  documentFontResolver,
  groupedFontFallbacksDiffer,
  DocumentFontChoices,
  failedEmbeddedFonts,
  fontDependenciesUsedByCanvas,
  fontFamilyFromFilename,
  fontsUsedByCanvas,
  missingFontFamilies,
  recoverLegacyCanvasFonts,
  syncUserFonts,
  validateCustomFontFamily,
} from "$/utils/font_utils";

const font = (family: string): UserFont => ({ family, mimeType: "font/ttf", gzippedDataB64: "data" });
const canvas: FabricJson = {
  version: "7.0.0",
  objects: [
    { type: "Textbox", fontFamily: "Custom Sans" },
    { type: "Group", objects: [{ type: "Barcode", fontFamily: "Nested Mono" }] },
    { type: "Textbox", styles: [{ fontFamily: "Styled Serif" }] },
  ] as never[],
};

describe("custom font helpers", () => {
  it("discovers font families recursively, including text styles", () => {
    expect(fontDependenciesUsedByCanvas(canvas)).toEqual(new Set(["custom sans", "nested mono", "styled serif"]));
  });

  it("selects only custom fonts referenced by the canvas", () => {
    expect(fontsUsedByCanvas(canvas, [font("Unused"), font("custom sans")])).toEqual([font("custom sans")]);
  });

  it("matches CSS references in groups and text styles without splitting stored font names", () => {
    const styled = ExportedLabelTemplateSchema.parse({
      canvas: { version: "7.4.0", objects: [{ type: "Group", objects: [
        { type: "Textbox", fontFamily: '"Target font"', styles: [
          { start: 0, end: 1, style: { fontFamily: String.raw`'Maker, Inc.', Other\20 Name, sans-serif` } },
        ] },
        { type: "Barcode", fontFamily: "Bar   Code" },
      ] }] },
      label: { printDirection: "left", size: { width: 240, height: 96 } },
    }).canvas;
    expect(fontDependenciesUsedByCanvas(styled)).toEqual(new Set(["target font", "maker, inc.", "other name", "bar code"]));
    const faces = [font("Target font"), font('"Maker, Inc."'), font("Other Name"), font("Bar Code")];
    expect(fontsUsedByCanvas(styled, [...faces, font("Maker"), font("Inc."), font("Target font, Other Name")])).toEqual(faces);
  });

  it("embeds the original resource when CSS comments surround a quoted family", () => {
    const resource = font('/* meta: " , */ "Review, Press" /* label */');
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{ type: "Textbox", fontFamily: resource.family }] });
    expect(fontsUsedByCanvas(drawing, [resource])).toEqual([resource]);
  });

  it("distinguishes comments from quoted text, CSS escapes and list separators in a resource name", () => {
    expect(fontFaceFamilyName('/* head */ "Desk /*literal*/ \\"A\\", B" /* tail */')).toBe('Desk /*literal*/ "A", B');
    expect(fontFaceFamilyName("Desk\\,Press /* a 'quote' and , */")).toBe("Desk,Press");
    for (const raw of ['"Desk" /*,*/ , serif', '"Desk",', "O'Brien", '"Desk" Other', '"Desk" "Other"']) {
      expect(fontFaceFamilyName(raw)).toBe(raw);
    }
  });

  it("resolves terminal escapes according to the declaration used to draw each object", () => {
    const cases = [
      { family: "/* comma, */ Review\\", text: "Review\uFFFD", barcode: "Review\uFFFD" },
      { family: "Review\\", text: 'Review"', barcode: "Review\uFFFD" },
      { family: '"Review\\', text: "Review", barcode: "Review" },
      { family: "/* comma, */ Review\\\\", text: "Review\\", barcode: "Review\\" },
    ];
    for (const { family, text, barcode } of cases) {
      const resource = font(family);
      for (const [type, expected] of [["Textbox", text], ["Barcode", barcode]]) {
        const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{ type, fontFamily: family }] });
        expect(fontDependenciesUsedByCanvas(drawing)).toEqual(new Set([expected.toLowerCase()]));
        expect(missingFontFamilies(drawing, availableFontKeys([expected]))).toEqual([]);
        expect(fontsUsedByCanvas(drawing, [resource])).toEqual([resource]);
      }
    }
  });

  it("reports fonts unavailable from built-ins or the loaded custom list", () => {
    expect(missingFontFamilies(canvas, availableFontKeys(["Custom Sans", "Nested Mono"]))).toEqual(["Styled Serif"]);
  });

  it("keeps an explicit empty CSS string distinct from an absent family", () => {
    for (const css of ["", "  ", "/* no family */"]) {
      expect(cssFontDependencyKeys(css)).toEqual([]);
      expect(cssPrimaryFontKey(css)).toBeUndefined();
    }
    expect(() => validateCustomFontFamily("")).toThrow();
    const list = font('"", serif');
    expect(fontFaceFamilyName(list.family)).toBe(list.family);
    for (const raw of ['"\\', "'\\", '""', "''", '"', '/* header */ "" /* end */']) {
      const resource = font(raw);
      expect(fontFaceFamilyName(raw)).toBe("");
      expect(cssPrimaryFontKey(raw)).toBe("");
      for (const type of ["Textbox", "Barcode"]) {
        const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{ type, fontFamily: raw }] });
        expect(fontDependenciesUsedByCanvas(drawing)).toEqual(new Set([""]));
        expect(missingFontFamilies(drawing, availableFontKeys([raw]))).toEqual([raw]);
        expect(missingFontFamilies(drawing, availableFontKeys([""]))).toEqual([]);
        expect(fontsUsedByCanvas(drawing, [list, resource])).toEqual([resource]);
      }
    }
  });

  it("requires a complete family list before claiming any embedded font", () => {
    const emptyFace = font('"\\');
    const literal = JSON.stringify(emptyFace.family);
    const label = (...names: string[]) => FabricJsonSchema.parse({
      ...canvas, objects: names.map(fontFamily => ({ type: "Textbox", fontFamily })),
    });
    for (const invalid of [
      '"",', ', ""', 'Portable, /* nothing */ , ""', 'Portable, "", /* end */',
      '"" ""', `"" /**/ ''`, '"" Portable', 'Portable ""', "\\\n" + '""',
    ]) {
      expect(cssFontDependencyKeys(invalid)).toEqual([]);
      expect(cssPrimaryFontKey(invalid)).toBeUndefined();
      expect(fontsUsedByCanvas(label(invalid), [emptyFace, font("Portable")])).toEqual([]);
      expect(fontsUsedByCanvas(label(invalid, literal), [emptyFace])).toEqual([emptyFace]);
    }
    expect(cssFontDependencyKeys('"", ""')).toEqual(["", ""]);
    const valid = String.raw`"", 'A,B', C\,D`;
    expect(cssFontDependencyKeys(valid)).toEqual(["", "a,b", "c,d"]);
    expect(cssPrimaryFontKey(valid)).toBe("");
    expect(fontsUsedByCanvas(label(valid), [emptyFace, font("C,D")])).toEqual([emptyFace, font("C,D")]);
  });

  it("warns on conflicting empty aliases and restores the remaining face after removal", async () => {
    const first = { ...font('"\\'), gzippedDataB64: gzipSync("first").toString("base64") };
    const second = { ...font("'\\"), gzippedDataB64: gzipSync("second").toString("base64") };
    const drawing = (family: string) => FabricJsonSchema.parse({
      ...canvas, objects: [{ type: "Textbox", fontFamily: family }],
    });
    const alias = drawing(second.family);
    const literal = drawing(JSON.stringify(second.family));
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    vi.stubGlobal("document", { fonts: new Set() });
    try {
      await syncUserFonts([first, second]);
      const errors = get(fontLoadErrors);
      expect(errors).toEqual([first.family, second.family]);
      expect(missingFontFamilies(alias, availableFontKeys(get(loadedFontFamilies)))).toEqual([second.family]);
      expect(failedEmbeddedFonts(alias, [second], errors)).toEqual([second.family]);
      expect(failedEmbeddedFonts(literal, [second], errors)).toEqual([]);
      expect(fontsUsedByCanvas(literal, [first, second])).toEqual([second]);
      expect(await syncUserFonts([second])).toContain("");
      expect(get(fontLoadErrors)).toEqual([]);
      expect(missingFontFamilies(alias, availableFontKeys(get(loadedFontFamilies)))).toEqual([]);
      expect(fontsUsedByCanvas(alias, [second])).toEqual([second]);
    } finally {
      await syncUserFonts([]);
      vi.unstubAllGlobals();
    }
  });

  it("uses the browser's resolved shorthand families for warnings and portable resources", () => {
    const empty = font('"\\');
    const emoji = font('"emoji"');
    // These fields are invalid as standalone font-family values. Model the
    // CSSOM longhands recorded by the browser round-trip regression.
    const longhands = new Map([
      ['16px /1 "", -webkit-body', '"", -webkit-body'],
      ['16px /1 "", "-webkit-body"', '"", -webkit-body'],
      ['16px /1 "", ""', '"", ""'],
      ['16px /1 "", "", serif', '"", "", serif'],
      ['16px /1.2 "", Arial', '"", Arial'],
      ['16px /1""', '""'],
      ['16px /1 "", "emoji", serif', '"", emoji, serif'],
    ]);
    let family = "";
    const style = {
      set font(value: string) {
        if (!value) family = "";
        else if (longhands.has(value)) family = longhands.get(value)!;
      },
      get fontFamily() { return family; },
      set fontFamily(value: string) { family = value === '"emoji"' ? "emoji" : value; },
    };
    vi.stubGlobal("CSS", { supports: (_property: string, value: string) =>
      value.endsWith(" Font") && !["serif Font", "-webkit-body Font"].includes(value) });
    vi.stubGlobal("document", { createElement: () => ({ style }) });
    const label = (raw: string) => FabricJsonSchema.parse({
      ...canvas, objects: [{ type: "Textbox", fontFamily: raw }],
    });
    try {
      for (const raw of ['/1.2 "", Arial', '/1""']) {
        const drawing = label(raw);
        expect(cssPrimaryFontKey(raw)).toBe("");
        expect(missingFontFamilies(drawing, availableFontKeys([]))).toEqual([raw]);
        expect(missingFontFamilies(drawing, availableFontKeys([""]))).toEqual([]);
        expect(fontsUsedByCanvas(drawing, [emoji, empty])).toEqual([empty]);
      }
      const system = '/1 "", -webkit-body';
      const literal = '/1 "", "-webkit-body"';
      const mono = font("'-webkit-body'");
      expect(cssFontDependencyKeys(system)).toEqual([""]);
      expect(cssFontDependencyKeys(literal)).toEqual(["", "-webkit-body"]);
      expect(fontsUsedByCanvas(label(system), [mono])).toEqual([]);
      expect(fontsUsedByCanvas(label(literal), [mono])).toEqual([mono]);
      const fallback = '/1 "", "emoji", serif';
      expect(cssFontDependencyKeys(fallback)).toEqual(["", "emoji"]);
      expect(fontsUsedByCanvas(label(fallback), [emoji])).toEqual([emoji]);
      expect(missingFontFamilies(label(fallback), availableFontKeys(["emoji"]))).toEqual([fallback]);
      expect(cssFontDependencyKeys('/1 "" ""')).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses the actual drawing declaration for an explicitly blank Fabric text family", () => {
    const resource = font('"\\');
    const label = (object: object) => FabricJsonSchema.parse({ ...canvas, objects: [object] });
    for (const object of [{ type: "Textbox" }, { type: "Barcode", fontFamily: "" }]) {
      expect(fontDependenciesUsedByCanvas(label(object))).toEqual(new Set());
      expect(fontsUsedByCanvas(label(object), [resource])).toEqual([]);
    }
    for (const object of [{ type: "Textbox", fontFamily: "" }, {
      type: "Textbox", styles: [{ start: 0, end: 1, style: { fontFamily: "" } }],
    }]) {
      expect(fontDependenciesUsedByCanvas(label(object))).toEqual(new Set([""]));
      expect(missingFontFamilies(label(object), availableFontKeys([]))).toEqual(['""']);
      expect(fontsUsedByCanvas(label(object), [resource])).toEqual([resource]);
    }
  });

  it("embeds each referenced original when multiple IDs share the same empty face and bytes", () => {
    const first = font("'\\");
    const second = font('"\\');
    const fonts = [first, second];
    const label = (...names: string[]) => FabricJsonSchema.parse({
      ...canvas, objects: names.map(fontFamily => ({ type: "Textbox", fontFamily })),
    });
    expect(fontsUsedByCanvas(label(second.family), fonts)).toEqual([second]);
    expect(fontsUsedByCanvas(label(second.family, first.family), fonts)).toEqual(fonts);
    expect(fontsUsedByCanvas(label(second.family, JSON.stringify(first.family)), fonts)).toEqual(fonts);
    expect(fontsUsedByCanvas(label('"", serif'), fonts)).toEqual([first]);
  });

  it("keeps the document's matching resource through equal-byte local aliases", () => {
    const label = (family: string) => FabricJsonSchema.parse({
      ...canvas, objects: [{ type: "Textbox", fontFamily: family }],
    });
    for (const [first, second, declaration] of [
      ['"Press"', "'Press'", '"", "Press"'],
      ['"\\', "'\\", "'\\"],
    ]) {
      const original = font(first);
      const local = font(second);
      const unused = font("Unused");
      expect(fontsUsedByCanvas(label(declaration), [local, unused, original], [first, unused.family]))
        .toEqual([original]);
      expect(fontsUsedByCanvas(label(declaration), [local], [first])).toEqual([local]);
    }
  });

  it("preserves separate resource choices for identical drawing declarations on a round trip", () => {
    const original = font("''");
    const picked = font('""');
    // A legacy field can already spell the local alias while the incoming
    // file only contains the original. Another object explicitly selects it.
    const legacy = { type: "Textbox", fontFamily: picked.family };
    const edited = { ...legacy, labelDeskFontSources: [picked.family, picked.family] };
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [legacy, edited] });
    const selected = fontsUsedByCanvas(drawing, [picked, original], [original.family], true);
    expect(selected).toEqual([original, picked]);
    for (const [index, owner] of selected.entries()) {
      const oneObject = { ...drawing, objects: [drawing.objects[index]] };
      expect(fontsUsedByCanvas(oneObject, selected, selected.map(font => font.family))).toEqual([owner]);
    }
  });

  it("keeps a missing source while recording other resolved families and packaging only active resources", () => {
    const requested = font('"Press"');
    const substitute = font("'Press'");
    const alternate = font("Press");
    const caption = font('"Caption"');
    const otherCaption = font("'Caption'");
    const family = '"Press", "Caption"';
    const hint = [family, requested.family];
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{
      type: "Textbox", text: "AB", fontFamily: family, labelDeskFontSources: hint,
      styles: [{ start: 0, end: 1, style: { fontFamily: family, labelDeskFontSources: hint } }],
    }] });
    const installed = [alternate, substitute, caption, otherCaption, font("Unused")];
    const packaged = fontsUsedByCanvas(drawing, installed, [], true);
    expect(packaged).toEqual([alternate, caption]);
    const choice = [family, requested.family, caption.family];
    expect(drawing.objects[0]).toMatchObject({
      labelDeskFontSources: choice, styles: [{ style: { labelDeskFontSources: choice } }],
    });
    // Both the returning source and the independently pinned caption win
    // over earlier equal-byte substitutes on the receiving browser.
    const received = fontsUsedByCanvas(drawing, [otherCaption, substitute, requested, ...packaged], packaged.map(f => f.family));
    expect(received).toEqual(expect.arrayContaining([requested, caption]));
    expect(received).toHaveLength(2);
  });

  it("keeps the embedded fallback when a later family's pinned resource also supplies its alias", () => {
    const preferred = font("'Press'");
    const fallback = font(String.raw`"Pr\65 ss"`);
    const secondary = font('"Press"');
    const family = `"Press", '"Press"'`;
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{
      type: "Textbox", fontFamily: family, labelDeskFontSources: [family, preferred.family],
    }] });
    const packaged = fontsUsedByCanvas(drawing, [fallback, secondary], [], true);
    expect(packaged).toEqual([fallback, secondary]);
    const names = packaged.map(f => f.family);
    expect(fontsUsedByCanvas(drawing, packaged, names, true)).toEqual(packaged);
    expect(fontsUsedByCanvas(drawing, [...packaged, preferred], names)).toEqual([secondary, preferred]);
  });

  it("restores a shared alias to its own list member in either order, including history identity", () => {
    const title = font("'Title'");
    const substitute = font('"Title"');
    const alias = font(String.raw`"Pr\65 ss"`);
    const literal = font('"Press"');
    const installed = [substitute, alias, literal];
    const literalKey = `'"Press"'`;
    for (const members of [[literalKey, '"Press"'], ['"Press"', literalKey]]) {
      const family = [title.family, ...members].join(", ");
      const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{
        type: "Textbox", fontFamily: family, labelDeskFontSources: [family, title.family],
      }] });
      const packaged = fontsUsedByCanvas(drawing, installed, [], true);
      expect(packaged).toEqual(installed);
      const sourceIds = Reflect.get(drawing.objects[0], "labelDeskFontSources");
      const names = packaged.map(f => f.family);
      expect(fontsUsedByCanvas(drawing, packaged, names, true)).toEqual(packaged);
      const perMember = members.map(member => member === literalKey ? literal : alias);
      const resolver = documentFontResolver([...installed, title], names);
      expect(resolver.resolve(family, cssFontDependencyKeys(family), sourceIds).owners).toEqual([title, ...perMember]);
      expect(new DocumentFontChoices(names).sourceIds(family, family, sourceIds, resolver))
        .toEqual([title, ...perMember].map(f => f.family.toLowerCase()));
    }
  });

  it("preserves a shared embedded fallback until the middle family's preferred file returns", () => {
    const primary = font('"Press"');
    const shared = font(`'"Press"'`);
    const missing = font(String.raw`"\"Press\""`);
    const family = ["Press", primary.family, shared.family].map(name => JSON.stringify(name)).join(", ");
    const keys = cssFontDependencyKeys(family);
    const original = [family, missing.family, primary.family, shared.family];
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{
      type: "Textbox", fontFamily: family, labelDeskFontSources: original,
    }] });
    const installed = [primary, shared, font("Press")];
    const embedded = [shared.family];
    const before = documentFontResolver(installed, embedded);
    expect(before.resolve(family, keys, original).owners).toEqual([primary, shared, shared]);
    const files = fontsUsedByCanvas(drawing, installed, embedded, true);
    const hint = Reflect.get(drawing.objects[0], "labelDeskFontSources");
    const names = files.map(file => file.family);
    expect(documentFontResolver(files, names).resolve(family, keys, hint).owners).toEqual([primary, shared, shared]);
    expect(documentFontResolver([...files, missing], names).resolve(family, keys, hint).owners)
      .toEqual([primary, missing, shared]);
  });

  it("reads the F34 explicit prefix even when its family is in the middle of the declaration", () => {
    const title = font("'Title'");
    const substitute = font('"Title"');
    const literal = font('"Press"');
    const alias = font(String.raw`"Pr\65 ss"`);
    const family = [JSON.stringify(literal.family), title.family, '"Press"'].join(", ");
    const legacy = [family, title.family, literal.family, alias.family];
    const keys = cssFontDependencyKeys(family);
    const files = [substitute, alias, literal];
    const embedded = files.map(f => f.family);
    const receiver = documentFontResolver(files, embedded);
    expect(receiver.resolve(family, keys, legacy).owners).toEqual([literal, substitute, alias]);
    const restored = documentFontResolver([...files, title], embedded);
    expect(restored.resolve(family, keys, legacy).owners).toEqual([literal, title, alias]);
    expect(new DocumentFontChoices(embedded).sourceIds(family, family, legacy, restored))
      .toEqual([literal, title, alias].map(f => f.family.toLowerCase()));
  });

  it("restores the F34 explicit prefix and both appended sources in a connected chain", () => {
    const d = font('"Press"');
    const t = font(`'"Press"'`);
    const x = font(JSON.stringify(t.family));
    const family = ["Press", d.family, t.family].map(id => JSON.stringify(id)).join(", ");
    const keys = cssFontDependencyKeys(family);
    const sources = [family, x.family, d.family, t.family];
    const records = [t, x, d];
    const ids = records.map(record => record.family);
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{ type: "Textbox", fontFamily: family, labelDeskFontSources: sources }] });
    const receiver = documentFontResolver(records, ids);
    expect(receiver.resolve(family, keys, sources).owners).toEqual([d, t, x]);
    expect(new DocumentFontChoices(ids).sourceIds(family, family, sources, receiver))
      .toEqual([d, t, x].map(record => record.family.toLowerCase()));
    expect(fontsUsedByCanvas(drawing, records, ids, true)).toEqual(records);
    const hint = Reflect.get(drawing.objects[0], "labelDeskFontSources");
    expect(documentFontResolver([x, d], ids).resolve(family, keys, hint).owners).toEqual([d, d, x]);
    expect(documentFontResolver([x, d, t], ids).resolve(family, keys, hint).owners).toEqual([d, t, x]);
    // A second F34 export could have exactly the same flat IDs while only
    // carrying D and X. Its known shared choice must survive a plain export.
    const sharedFiles = [d, x];
    const shared = documentFontResolver(records, sharedFiles.map(f => f.family));
    expect(shared.resolve(family, keys, sources).owners).toEqual([d, d, x]);
    const input = FabricJsonSchema.parse({ ...canvas, objects: [{ type: "Textbox", fontFamily: family, labelDeskFontSources: sources }] });
    const migrated = recoverLegacyCanvasFonts(input, sharedFiles);
    expect(Reflect.get(input.objects[0], "labelDeskFontSources")).toEqual(sources);
    const plain = Reflect.get(migrated.objects[0], "labelDeskFontSources");
    expect(documentFontResolver(records, []).resolve(family, keys, plain).owners).toEqual([d, d, x]);
  });

  it("keeps the embedded fallback omitted from an F34 prefix and restores the missing choice", () => {
    const d = font('"Press"');
    const missing = font(`'"Press"'`);
    const fallback = font(JSON.stringify(d.family));
    const family = ["Press", d.family, missing.family].map(id => JSON.stringify(id)).join(", ");
    const keys = cssFontDependencyKeys(family);
    const flat = [family, missing.family, d.family];
    const files = [fallback, d];
    const ids = files.map(f => f.family);
    expect(documentFontResolver(files, ids).resolve(family, keys, flat).owners).toEqual([d, fallback]);
    expect(documentFontResolver([...files, missing], ids).resolve(family, keys, flat).owners).toEqual([d, missing, missing]);
  });

  it("compares saved fallback preferences independently of the sender's installed fonts", () => {
    const shared = '"Press"';
    const ordinary = "'Press'";
    const raw = [JSON.stringify(shared), shared].join(", ");
    const keys = cssFontDependencyKeys(raw);
    const first = `'${shared}'`;
    const second = String.raw`"Pr\65 ss"`;
    const flat = [raw, first, second];
    const group = (...ordinaryChoices: string[]) => [
      ...flat, shared, { byFamily: [[keys[0], first, shared], [keys[1], second, ...ordinaryChoices]] },
    ];
    // The literal source already wins by default for the first family. For
    // the ordinary family, fixing that same file can override another alias.
    expect(groupedFontFallbacksDiffer(raw, raw, group(), flat)).toBe(false);
    expect(groupedFontFallbacksDiffer(raw, raw, flat, group(shared))).toBe(true);
    expect(groupedFontFallbacksDiffer(raw, raw, group(shared), flat)).toBe(true);
    expect(groupedFontFallbacksDiffer(raw, raw, group(shared, ordinary), group(ordinary, shared))).toBe(true);
    expect(groupedFontFallbacksDiffer(raw, raw, group(shared, shared), group(shared))).toBe(false);
    const empty = '""';
    expect(groupedFontFallbacksDiffer(empty, empty, [empty, { byFamily: [["", empty]] }], undefined)).toBe(false);
  });

  it("keeps a flat cross-family fallback eligible when the earlier installed file does not match", () => {
    const shared = font('"Press"');
    const preferred = font(`'${shared.family}'`);
    const alternate = font(String.raw`"\"Pr\65 ss\""`);
    const raw = [JSON.stringify(shared.family), shared.family].join(", ");
    const keys = cssFontDependencyKeys(raw);
    const flat = [raw, preferred.family, shared.family, alternate.family];
    const grouped = [...flat, { byFamily: [
      [keys[0], preferred.family, alternate.family, shared.family], [keys[1], shared.family],
    ] }];

    const owners = (installed: UserFont[], sources: unknown) =>
      documentFontResolver(installed, []).resolve(raw, keys, sources).owners;
    for (const sources of [flat, grouped]) {
      expect(owners([shared, alternate], sources)).toEqual([alternate, shared]);
      expect(owners([preferred, shared, alternate], sources)).toEqual([preferred, shared]);
    }
    const receiver = [{ ...preferred, gzippedDataB64: "different" }, shared, alternate];
    expect(owners(receiver, flat)).toEqual([shared, shared]);
    expect(owners(receiver, grouped)).toEqual([alternate, shared]);
    expect(groupedFontFallbacksDiffer(raw, raw, flat, grouped)).toBe(true);
  });

  it("preserves both unlisted F34 fallback owners in a plain file when their preferences are absent", () => {
    const literal = font('"Press"');
    const ordinary = font("'Press'");
    const firstChoice = font(`'"Press"'`);
    const secondChoice = font(String.raw`"Pr\65 ss"`);
    const family = [JSON.stringify(literal.family), '"Press"'].join(", ");
    const keys = cssFontDependencyKeys(family);
    const sources = [family, firstChoice.family, secondChoice.family];
    const drawing = FabricJsonSchema.parse({
      ...canvas, objects: [{ type: "Textbox", fontFamily: family, labelDeskFontSources: sources }],
    });

    const migrated = recoverLegacyCanvasFonts(drawing, [ordinary, literal]);
    const saved = Reflect.get(migrated.objects[0], "labelDeskFontSources");
    for (const installed of [[literal, ordinary], [ordinary, literal]]) {
      const owners = (...returned: UserFont[]) =>
        documentFontResolver([...installed, ...returned], []).resolve(family, keys, saved).owners;
      expect(owners()).toEqual([literal, ordinary]);
      expect(owners(firstChoice)).toEqual([firstChoice, ordinary]);
      expect(owners(secondChoice)).toEqual([literal, secondChoice]);
      expect(owners(secondChoice, firstChoice)).toEqual([firstChoice, secondChoice]);
    }

    // The same declaration saved while only one fallback is available must
    // explicitly share it, even if a receiver later installs the other first.
    expect(fontsUsedByCanvas(drawing, [literal], [], true)).toEqual([literal]);
    const shared = Reflect.get(drawing.objects[0], "labelDeskFontSources");
    expect(documentFontResolver([ordinary, literal], []).resolve(family, keys, shared).owners)
      .toEqual([literal, literal]);
  });

  it("keeps a literal uploaded font and its built-in fallback separate when accepting a saved list", () => {
    const literal = font('"Press"');
    const alias = font(String.raw`"Pr\65 ss"`);
    const fourth = font("'Arial'");
    const family = [JSON.stringify(literal.family), '"Press"', JSON.stringify(fourth.family), "Arial"].join(", ");
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{ type: "Textbox", fontFamily: family }] });
    const fonts = [alias, literal, fourth];
    expect(fontsUsedByCanvas(drawing, fonts, [], true)).toEqual(fonts);
    const hint = Reflect.get(drawing.objects[0], "labelDeskFontSources");
    const resolver = documentFontResolver(fonts, []);
    expect(resolver.resolve(family, cssFontDependencyKeys(family), hint).owners).toEqual([literal, alias, fourth]);
    expect(fontsUsedByCanvas(drawing, fonts, [], true)).toEqual(fonts);
  });

  it("keeps both possible middle-family choices distinct when new files carry the same two fonts", () => {
    const first = font('"Press"');
    const last = font(`'"Press"'`);
    const family = ["Press", first.family, last.family].map(name => JSON.stringify(name)).join(", ");
    const keys = cssFontDependencyKeys(family);
    const installed = [first, last];
    const embedded = [last.family];
    for (const hint of [undefined, [family, first.family, last.family]]) {
      const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{
        type: "Textbox", fontFamily: family, labelDeskFontSources: hint,
      }] });
      const expected = [first, hint ? first : last, last];
      expect(documentFontResolver(installed, embedded).resolve(family, keys, hint).owners).toEqual(expected);
      const files = fontsUsedByCanvas(drawing, installed, embedded, true);
      expect(files).toEqual([last, first]);
      const saved = Reflect.get(drawing.objects[0], "labelDeskFontSources");
      const receiver = documentFontResolver(files, files.map(f => f.family));
      expect(receiver.resolve(family, keys, saved).owners).toEqual(expected);
    }
  });

  it("still tries a later explicit source for the same family when the first file is absent", () => {
    const primary = font("'Press'");
    const alternate = font('"Press"');
    const local = font(String.raw`"Pr\65 ss"`);
    const family = '"Press"';
    const drawing = FabricJsonSchema.parse({ ...canvas, objects: [{
      type: "Textbox", fontFamily: family, labelDeskFontSources: [family, primary.family, alternate.family],
    }] });
    expect(fontsUsedByCanvas(drawing, [local, alternate])).toEqual([alternate]);
  });

  it("warns when the first requested face needs substitution and preserves the authored list", () => {
    const declarations = ['"Maker, Inc.", Missing', '"Missing", "Maker, Inc."', 'Arial, Missing',
      'sans-serif, Missing', '"sans-serif", Arial', String.raw`"M\61 ker, Inc."`];
    const source = FabricJsonSchema.parse({ ...canvas, objects: declarations.map(fontFamily => ({ type: "Textbox", fontFamily })) });
    expect(missingFontFamilies(source, availableFontKeys(["Maker, Inc."]))).toEqual(
      ['"Missing", "Maker, Inc."', '"sans-serif", Arial'].sort((a, b) => a.localeCompare(b)),
    );
  });

  it("derives and validates user-facing family names", () => {
    expect(fontFamilyFromFilename("My.Font.woff2")).toBe("My.Font");
    expect(validateCustomFontFamily("  Workshop Sans  ")).toBe("Workshop Sans");
    expect(() => validateCustomFontFamily("Arial")).toThrow(/built-in/);
  });

  it("keeps an existing user font named Material Icons for old labels", async () => {
    const legacy = { ...font("Material Icons"), gzippedDataB64: gzipSync("archivo").toString("base64") };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    vi.stubGlobal("document", { fonts: new Set() });
    try {
      await syncUserFonts([legacy]);
      expect(get(fontLoadErrors)).toEqual([]);
      expect(get(loadedFontFamilies)).toContain("Material Icons");
      const oldLabel = FabricJsonSchema.parse({
        ...canvas,
        objects: [{ type: "Textbox", text: "ASSET", fontFamily: "Material Icons" }],
      });
      expect(missingFontFamilies(oldLabel, availableFontKeys(get(loadedFontFamilies)))).toEqual([]);
      expect(fontsUsedByCanvas(oldLabel, [legacy])).toEqual([legacy]);
      expect(validateCustomFontFamily("Material Icons")).toBe("Material Icons");

      // New icon records and old Material Icons records coexist in one app,
      // and each declaration keeps its own font resource.
      const newLabel = FabricJsonSchema.parse({
        ...canvas,
        objects: [{ type: "Textbox", text: String.fromCodePoint(0xe88a), fontFamily: BUILTIN_ICON_FONT_FAMILY }],
      });
      expect(fontsUsedByCanvas(newLabel, [legacy])).toEqual([]);
      expect(availableFontKeys(get(loadedFontFamilies)).has(BUILTIN_ICON_FONT_FAMILY_KEY)).toBe(true);
    } finally {
      await syncUserFonts([]);
      vi.unstubAllGlobals();
    }
  });

  it("reserves only the app-owned family for the bundled icon glyphs", () => {
    expect(BUILTIN_ICON_FONT_FAMILY).not.toBe("Material Icons");
    expect(() => validateCustomFontFamily(BUILTIN_ICON_FONT_FAMILY)).toThrow(/built-in/);
    expect(availableFontKeys([]).has(BUILTIN_ICON_FONT_FAMILY_KEY)).toBe(true);
    expect(availableFontKeys([]).has("material icons")).toBe(false);

    const iconLabel = FabricJsonSchema.parse({
      ...canvas,
      objects: [{ type: "Textbox", text: String.fromCodePoint(0xe88a), fontFamily: BUILTIN_ICON_FONT_FAMILY }],
    });
    expect(missingFontFamilies(iconLabel, availableFontKeys([]))).toEqual([]);
    expect(fontsUsedByCanvas(iconLabel, [])).toEqual([]);
  });

  it("preserves exact resource owners and retries disputed CSS registrations after removal", async () => {
    const named = { ...font("Maker, Inc."), gzippedDataB64: gzipSync("original").toString("base64") };
    const quoted = { ...font('"Maker, Inc."'), gzippedDataB64: gzipSync("quoted").toString("base64") };
    const other = { ...font("'Maker, Inc.'"), gzippedDataB64: gzipSync("other").toString("base64") };
    const label = (family: string) => FabricJsonSchema.parse({
      ...canvas, objects: [{ type: "Textbox", fontFamily: family }],
    });
    const namedLabel = label(quoted.family);
    const literalLabel = label(JSON.stringify(quoted.family));
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    vi.stubGlobal("document", { fonts: new Set() });
    try {
      await syncUserFonts([quoted, named]);
      expect(get(fontLoadErrors)).toEqual([quoted.family]);
      expect(fontsUsedByCanvas(namedLabel, [quoted, named])).toEqual([named]);
      expect(fontsUsedByCanvas(literalLabel, [quoted, named])).toEqual([quoted]);
      expect(failedEmbeddedFonts(literalLabel, [quoted], get(fontLoadErrors))).toEqual([]);
      expect(failedEmbeddedFonts(namedLabel, [quoted], get(fontLoadErrors))).toEqual([quoted.family]);
      expect(failedEmbeddedFonts(namedLabel, [quoted, named], get(fontLoadErrors))).toEqual([]);

      await syncUserFonts([quoted, other]);
      expect(get(fontLoadErrors)).toEqual([quoted.family, other.family]);
      expect(missingFontFamilies(namedLabel, availableFontKeys(get(loadedFontFamilies)))).toEqual([quoted.family]);
      expect(fontsUsedByCanvas(namedLabel, [quoted, other])).toEqual([quoted, other]);

      expect(await syncUserFonts([quoted])).toContain("maker, inc.");
      expect(get(loadedFontFamilies)).toEqual(expect.arrayContaining([quoted.family, named.family]));
      expect(get(fontLoadErrors)).toEqual([]);
      for (const drawing of [literalLabel, namedLabel]) {
        expect(missingFontFamilies(drawing, availableFontKeys(get(loadedFontFamilies)))).toEqual([]);
        expect(fontsUsedByCanvas(drawing, [quoted])).toEqual([quoted]);
      }
    } finally {
      await syncUserFonts([]);
      vi.unstubAllGlobals();
    }
  });

  it("keeps the usable text alias when only the barcode alias of an embedded font conflicts", async () => {
    const resource = { ...font("Review\\"), gzippedDataB64: gzipSync("resource").toString("base64") };
    const owner = { ...font("Review\uFFFD"), gzippedDataB64: gzipSync("owner").toString("base64") };
    const drawing = (type: string) => FabricJsonSchema.parse({
      ...canvas, objects: [{ type, fontFamily: resource.family }],
    });
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    vi.stubGlobal("document", { fonts: new Set() });
    try {
      await syncUserFonts([resource, owner]);
      const errors = get(fontLoadErrors);
      expect(errors).toEqual([resource.family]);
      expect(fontsUsedByCanvas(drawing("Textbox"), [resource, owner])).toEqual([resource]);
      expect(fontsUsedByCanvas(drawing("Barcode"), [resource, owner])).toEqual([owner]);
      expect(failedEmbeddedFonts(drawing("Textbox"), [resource], errors)).toEqual([]);
      expect(failedEmbeddedFonts(drawing("Barcode"), [resource], errors)).toEqual([resource.family]);
      await syncUserFonts([resource]);
      expect(get(fontLoadErrors)).toEqual([]);
      expect(fontsUsedByCanvas(drawing("Barcode"), [resource])).toEqual([resource]);
    } finally {
      await syncUserFonts([]);
      vi.unstubAllGlobals();
    }
  });

  it("keeps an embedded font's family and native failure name when preparation rejects", async () => {
    const resource: UserFont = {
      family: "Offline Fixture Font",
      mimeType: "font/woff2",
      gzippedDataB64: gzipSync("invalid WOFF").toString("base64"),
    };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() {
        throw new DOMException("Invalid font data in ArrayBuffer.", "InvalidStateError");
      }
    });
    try {
      const error = await assertUserFontsLoadable([resource]).catch(caught => caught);
      expect(error).toBeInstanceOf(EmbeddedFontError);
      if (error instanceof EmbeddedFontError) {
        expect(error.failure).toEqual({
          code: "prepare-failed",
          family: "Offline Fixture Font",
          detail: "InvalidStateError: Invalid font data in ArrayBuffer.",
        });
        expect(error.message).toContain("Offline Fixture Font");
        expect(error.message).toContain("InvalidStateError: Invalid font data in ArrayBuffer.");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("accepts exactly the decompressed font ceiling", async () => {
    const resource: UserFont = {
      family: "Boundary Fixture Font",
      mimeType: "font/ttf",
      gzippedDataB64: gzipSync(Buffer.alloc(MAX_FONT_FILE_BYTES, 65)).toString("base64"),
    };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    try {
      await expect(assertUserFontsLoadable([resource])).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the decompression ceiling and its exact limit when preparation rejects", async () => {
    const resource: UserFont = {
      family: "ReviewFont127",
      mimeType: "font/ttf",
      gzippedDataB64: gzipSync(Buffer.alloc(MAX_FONT_FILE_BYTES + 1, 65)).toString("base64"),
    };
    vi.stubGlobal("FontFace", class {
      constructor(public family: string) {}
      async load() { return this; }
    });
    try {
      const error = await assertUserFontsLoadable([resource]).catch(caught => caught);
      expect(error).toBeInstanceOf(EmbeddedFontError);
      if (error instanceof EmbeddedFontError) {
        expect(error.failure).toEqual({
          code: "font-too-large",
          stage: "decompressed",
          family: "ReviewFont127",
          maximumBytes: MAX_FONT_FILE_BYTES,
          detail: "DecompressionLimitError: Decompressed data exceeds the allowed size.",
        });
        expect(error.message).toContain("ReviewFont127");
        expect(error.message).toContain("DecompressionLimitError");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the pre-decompression compressed-data ceiling distinct from the decompressed one", async () => {
    // The schema accepts base64 up to this exact boundary, so the shared
    // preparation branch rejects the compressed bytes before inflating. The
    // app-owned limit must keep its own stage and limit instead of degrading
    // to the generic preparation failure used for native errors.
    const resource: UserFont = {
      family: "Compressed Boundary Font",
      mimeType: "font/ttf",
      gzippedDataB64: Buffer.alloc(MAX_COMPRESSED_FONT_BYTES + 1, 0).toString("base64"),
    };
    expect(ExportedLabelTemplateSchema.safeParse({
      label: { printDirection: "left", size: { width: 240, height: 96 } },
      canvas: { version: "7.4.0", objects: [] },
      fonts: [resource],
    }).success).toBe(true);

    const error = await assertUserFontsLoadable([resource]).catch(caught => caught);
    expect(error).toBeInstanceOf(EmbeddedFontError);
    if (error instanceof EmbeddedFontError) {
      expect(error.failure).toEqual({
        code: "font-too-large",
        stage: "compressed",
        family: "Compressed Boundary Font",
        maximumBytes: MAX_COMPRESSED_FONT_BYTES,
        detail: "Compressed font data is too large.",
      });
      expect(error.message).toContain("Compressed Boundary Font");
      expect(error.message).toContain("Compressed font data is too large.");
    }
  });

  it("keeps a corrupt compressed stream as a native preparation failure", async () => {
    const resource: UserFont = {
      family: "Corrupt Fixture Font",
      mimeType: "font/ttf",
      gzippedDataB64: Buffer.from("not a gzip stream").toString("base64"),
    };
    const error = await assertUserFontsLoadable([resource]).catch(caught => caught);
    expect(error).toBeInstanceOf(EmbeddedFontError);
    if (error instanceof EmbeddedFontError) {
      expect(error.failure.code).toBe("prepare-failed");
      if (error.failure.code === "prepare-failed") {
        expect(error.failure.family).toBe("Corrupt Fixture Font");
        expect(error.failure.detail).toContain("TypeError");
      }
    }
  });

  it("accepts embedded fonts in portable templates", () => {
    const parsed = ExportedLabelTemplateSchema.parse({
      canvas: { version: "7.0.0", objects: [] },
      label: { printDirection: "left", size: { width: 240, height: 96 } },
      fonts: [font("Portable")],
    });

    expect(parsed.fonts?.[0].family).toBe("Portable");
  });
});
