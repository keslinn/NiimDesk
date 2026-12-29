// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import {
  USER_ICONS_KEY,
  UserIconStoreError,
  refreshUserIcons,
  userIconLoadError,
  userIcons,
} from "./user_icon_store";

const icon = (name: string) => ({ name, data: `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>` });

const replacementStorage = (storage: Storage): (() => void) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  return () => Object.defineProperty(globalThis, "localStorage", descriptor);
};

const memoryStorage = (
  entries: Record<string, string>,
  behavior: { failWrites?: boolean; readOverride?: (key: string, read: number) => string | undefined } = {},
): Storage => {
  const values = new Map(Object.entries(entries));
  let reads = 0;
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem(key: string) {
      const override = behavior.readOverride?.(key, ++reads);
      return override ?? values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (behavior.failWrites) throw new DOMException("Quota exceeded", "QuotaExceededError");
      values.set(key, value);
    },
    removeItem(key: string) { values.delete(key); },
    clear() { values.clear(); },
  } as Storage;
};

beforeEach(() => {
  localStorage.clear();
  refreshUserIcons();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("user icon store", () => {
  it("reads the NiimBlue user_icons format and appends without rewriting existing bytes", async () => {
    const legacy = `[{"name":"legacy","data":"<svg/>","vendor":{"kept":true}},{"name":"broken","data":42}]`;
    localStorage.setItem(USER_ICONS_KEY, legacy);
    expect(refreshUserIcons()).toBe(true);
    expect(get(userIcons).map(entry => entry.name)).toEqual(["legacy"]);

    const added = await userIcons.add([icon("star.svg")]);
    expect(added.map(entry => entry.name)).toEqual(["star"]);
    expect(get(userIcons).map(entry => entry.name)).toEqual(["legacy", "star"]);

    // Existing rows, unknown fields and the unreadable record stay byte-for-byte
    // intact; only the new entry is appended.
    const raw = localStorage.getItem(USER_ICONS_KEY)!;
    expect(raw.startsWith(legacy.slice(0, -1))).toBe(true);
    expect(raw.endsWith("}]")).toBe(true);
    expect(JSON.parse(raw)).toHaveLength(3);
    expect(JSON.parse(raw)[1]).toEqual({ name: "broken", data: 42 });
  });

  it("creates distinct display names for icons imported together", async () => {
    const added = await userIcons.add([icon("star.svg"), icon("star.svg")]);
    expect(added.map(entry => entry.name)).toEqual(["star", "star (2)"]);
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(2);
  });

  it("refuses to overwrite an unreadable library and reports the read failure", async () => {
    const broken = "{not json";
    localStorage.setItem(USER_ICONS_KEY, broken);

    expect(refreshUserIcons()).toBe(false);
    expect(get(userIcons)).toEqual([]);
    expect(get(userIconLoadError)).toBeTruthy();

    await expect(userIcons.add([icon("star.svg")])).rejects.toMatchObject({
      code: "unreadable",
    } satisfies Partial<UserIconStoreError>);
    expect(localStorage.getItem(USER_ICONS_KEY)).toBe(broken);
    expect(get(userIcons)).toEqual([]);
  });

  it("keeps the existing library and view when storage rejects the write", async () => {
    const existing = JSON.stringify([{ name: "legacy", data: "<svg/>" }]);
    const storage = memoryStorage({ [USER_ICONS_KEY]: existing }, { failWrites: true });
    const restore = replacementStorage(storage);
    try {
      expect(refreshUserIcons()).toBe(true);
      await expect(userIcons.add([icon("star.svg")])).rejects.toMatchObject({
        code: "storage",
      } satisfies Partial<UserIconStoreError>);
      expect(storage.getItem(USER_ICONS_KEY)).toBe(existing);
      expect(get(userIcons).map(entry => entry.name)).toEqual(["legacy"]);
    } finally {
      restore();
    }
  });

  it("refuses a write when another tab changed the library first", async () => {
    const existing = JSON.stringify([{ name: "legacy", data: "<svg/>" }]);
    const storage = memoryStorage({ [USER_ICONS_KEY]: existing }, {
      readOverride: (key, read) =>
        key === USER_ICONS_KEY && read === 2
          ? JSON.stringify([{ name: "other", data: "<svg/>" }])
          : undefined,
    });
    const restore = replacementStorage(storage);
    try {
      expect(refreshUserIcons()).toBe(true);
      await expect(userIcons.add([icon("star.svg")])).rejects.toMatchObject({
        code: "conflict",
      } satisfies Partial<UserIconStoreError>);
      expect(storage.getItem(USER_ICONS_KEY)).toBe(existing);
    } finally {
      restore();
    }
  });

  it("removes exactly the selected record and keeps the other bytes", async () => {
    const kept = `{"name":"keep","data":"<svg id=\\"keep\\"/>","vendor":{"kept":true}}`;
    const removed = ` {"name":"remove","data":"<svg id=\\"remove\\"/>"} `;
    const sameName = `{"name":"keep","data":"<svg id=\\"other\\"/>"}`;
    const broken = `{"name":"broken","data":42}`;
    const existing = `[${kept},${removed},${sameName},${broken}]`;
    localStorage.setItem(USER_ICONS_KEY, existing);
    expect(refreshUserIcons()).toBe(true);

    await userIcons.remove({ name: "remove", data: `<svg id="remove"/>` });

    expect(localStorage.getItem(USER_ICONS_KEY)).toBe(`[${kept},${sameName},${broken}]`);
    expect(get(userIcons).map(entry => `${entry.name}:${entry.data}`)).toEqual([
      `keep:<svg id="keep"/>`,
      `keep:<svg id="other"/>`,
    ]);
  });

  it("keeps one duplicate record and only removes the selected occurrence", async () => {
    const duplicate = icon("same");
    const other = icon("other");
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([duplicate, other, duplicate]));
    refreshUserIcons();

    await userIcons.remove(duplicate);

    const stored = JSON.parse(localStorage.getItem(USER_ICONS_KEY)!) as typeof duplicate[];
    expect(stored).toEqual([other, duplicate]);
    expect(get(userIcons)).toEqual([other, duplicate]);
  });

  it("does not write when the selected record is already gone", async () => {
    const existing = JSON.stringify([icon("legacy")]);
    localStorage.setItem(USER_ICONS_KEY, existing);
    refreshUserIcons();

    await expect(userIcons.remove(icon("absent"))).rejects.toMatchObject({
      code: "missing",
    } satisfies Partial<UserIconStoreError>);
    expect(localStorage.getItem(USER_ICONS_KEY)).toBe(existing);
  });

  it("refuses a removal when another tab changed the library first", async () => {
    const target = icon("legacy");
    const existing = JSON.stringify([target]);
    const storage = memoryStorage({ [USER_ICONS_KEY]: existing }, {
      readOverride: (key, read) =>
        key === USER_ICONS_KEY && read === 2
          ? JSON.stringify([target, icon("other")])
          : undefined,
    });
    const restore = replacementStorage(storage);
    try {
      await expect(userIcons.remove(target)).rejects.toMatchObject({
        code: "conflict",
      } satisfies Partial<UserIconStoreError>);
      expect(storage.getItem(USER_ICONS_KEY)).toBe(existing);
    } finally {
      restore();
    }
  });

  it("keeps the existing library and view when storage rejects a removal", async () => {
    const existing = JSON.stringify([icon("legacy"), icon("keep")]);
    const storage = memoryStorage({ [USER_ICONS_KEY]: existing }, { failWrites: true });
    const restore = replacementStorage(storage);
    try {
      expect(refreshUserIcons()).toBe(true);
      await expect(userIcons.remove(icon("legacy"))).rejects.toMatchObject({
        code: "storage",
      } satisfies Partial<UserIconStoreError>);
      expect(storage.getItem(USER_ICONS_KEY)).toBe(existing);
      expect(get(userIcons).map(entry => entry.name)).toEqual(["legacy", "keep"]);
    } finally {
      restore();
    }
  });

  it("refuses a removal from an unreadable library without overwriting it", async () => {
    const broken = "{not json";
    localStorage.setItem(USER_ICONS_KEY, broken);
    refreshUserIcons();

    await expect(userIcons.remove(icon("legacy"))).rejects.toMatchObject({
      code: "unreadable",
    } satisfies Partial<UserIconStoreError>);
    expect(localStorage.getItem(USER_ICONS_KEY)).toBe(broken);
  });
});
