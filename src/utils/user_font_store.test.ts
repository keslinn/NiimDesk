// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import { get } from "svelte/store";
import { USER_FONTS_KEY, userFonts } from "./user_font_store";
import type { UserFont } from "$/types";

const font = (family: string, bytes = "data"): UserFont => ({ family, mimeType: "font/ttf", gzippedDataB64: bytes });
const save = (rows: unknown[]) => localStorage.setItem(USER_FONTS_KEY, JSON.stringify(rows));
const stored = () => JSON.parse(localStorage.getItem(USER_FONTS_KEY)!);

beforeEach(() => {
  localStorage.clear();
  userFonts.refresh();
});

it("rebases ordinary add and remove on storage even before the storage event", async () => {
  const local = font("Local");
  const foreign = { ...font("PageB"), vendor: { version: 3 } };
  const invalid = { family: "Legacy", unknown: [true] };
  save([foreign, invalid]);
  await userFonts.add(local);
  expect(stored()).toEqual([foreign, invalid, local]);
  const newer = font("AddedLater");
  save([foreign, invalid, local, newer]);
  await userFonts.remove(local);
  expect(stored()).toEqual([foreign, invalid, newer]);
  expect(get(userFonts).map(f => f.family)).toEqual(["PageB", "AddedLater"]);
});

it("replaces same-family embedded bytes while protecting a newer ordinary upload or removal", async () => {
  const original = font("Local");
  const replacement = font("local", "embedded");
  save([{ ...original, extension: 7 }, font("PageB")]);
  await expect(userFonts.add(replacement)).rejects.toThrow(/already installed/);
  await userFonts.installEmbedded([replacement, font("Portable")], () => {});
  const expected = [{ ...replacement, extension: 7 }, font("PageB"), font("Portable")];
  expect(stored()).toEqual(expected);
  await expect(userFonts.remove(original)).rejects.toThrow(/changed/);
  expect(stored()).toEqual(expected);
});

it.each(["{", "null", '{"unexpected":true}', '[{"family":"Protected"}]', JSON.stringify([font("Protected"), font("protected")])])(
  "protects unreadable or conflicting data during installation (%#)", async raw => {
    localStorage.setItem(USER_FONTS_KEY, raw);
    await expect(userFonts.installEmbedded([font("Protected")], () => {})).rejects.toThrow();
    expect(localStorage.getItem(USER_FONTS_KEY)).toBe(raw);
  },
);

it("preserves opaque legacy JSON verbatim when another family changes", async () => {
  const opaque = '{"legacy":9007199254740993,"a":[{"b":"]},["}],"a":1e400}';
  localStorage.setItem(USER_FONTS_KEY, "[" + opaque + "]");
  const added = font("New");
  await userFonts.add(added);
  expect(localStorage.getItem(USER_FONTS_KEY)).toContain("[" + opaque + ",");
  expect(stored()[1]).toEqual(added);
  await userFonts.remove(added);
  expect(localStorage.getItem(USER_FONTS_KEY)).toBe("[" + opaque + "]");
});
