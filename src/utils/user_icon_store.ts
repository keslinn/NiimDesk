import { readonly, writable } from "svelte/store";
import { UserIconSchema, type UserIcon } from "$/types";
import {
  ensureHybridStorage,
  hasHybridStorageMarker,
  hybridCompareAndSet,
  hybridGetRecord,
  notifyHybridChange,
  requiresHybridStorage,
} from "$/utils/hybrid_storage";

/**
 * Employee-owned SVG icons.
 *
 * The key and the `[{ name, data }]` shape are the ones NiimBlue already uses,
 * so an imported icon remains readable by either editor. `data` holds SVG
 * markup, never a data URL. Existing records are appended to as raw bytes:
 * other tabs, unknown keys and records this version cannot parse are kept
 * untouched instead of being rewritten from a narrowed schema.
 */
export const USER_ICONS_KEY = "user_icons";
export const USER_ICONS_LOCK = "labeldesk-user-icons";
export const MAX_USER_ICON_NAME_LENGTH = 80;

export type UserIconStoreErrorCode = "unreadable" | "conflict" | "storage" | "missing";

export class UserIconStoreError extends Error {
  constructor(
    readonly code: UserIconStoreErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "UserIconStoreError";
  }
}

const usesHybridPath = () => requiresHybridStorage();

const view = writable<UserIcon[]>([]);
const empty = writable(false);
export const userIconLibraryEmpty = readonly(empty);
/** Non-null while the stored library cannot be read. Writes are refused then. */
export const userIconLoadError = writable<unknown>(null);

const parseStoredValues = (raw: string | null): unknown[] => {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new UserIconStoreError("unreadable", "The stored icon library is not valid JSON.", { cause: error });
  }
  if (!Array.isArray(parsed)) {
    throw new UserIconStoreError("unreadable", "The stored icon library is not an array.");
  }
  return parsed;
};

/** Keep malformed or ambiguous records in storage but never show or insert them. */
const visibleIcons = (values: unknown[]): UserIcon[] =>
  values.flatMap(value => {
    const parsed = UserIconSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });

/** Split a validated JSON array into top-level member slices so untouched bytes survive. */
const splitArrayMembers = (raw: string): string[] => {
  const members: string[] = [];
  let start = raw.indexOf("[") + 1;
  let depth = 0;
  let inString = false;
  for (let index = start; index < raw.length; index++) {
    const char = raw[index];
    if (inString && char === "\\") index++;
    else if (char === '"') inString = !inString;
    else if (!inString) {
      if (depth === 0 && (char === "," || char === "]")) {
        members.push(raw.slice(start, index));
        start = index + 1;
        if (char === "]") break;
      } else if (char === "[" || char === "{") depth++;
      else if (char === "]" || char === "}") depth--;
    }
  }
  return members;
};

// Unknown records are retained even when none can be displayed. Only an
// actual empty array qualifies for the picker's empty-library presentation.
const publishLibrary = (values: unknown[]) => {
  view.set(visibleIcons(values));
  empty.set(values.length === 0);
  userIconLoadError.set(null);
};

const refreshLegacy = (): boolean => {
  try {
    publishLibrary(parseStoredValues(localStorage.getItem(USER_ICONS_KEY)));
    return true;
  } catch (error) {
    // Do not clear the stored value: a corrupt or newer library must not be
    // overwritten just because this tab could not read it.
    view.set([]);
    empty.set(false);
    userIconLoadError.set(error);
    return false;
  }
};

const refreshHybrid = async (): Promise<boolean> => {
  try {
    let state = await ensureHybridStorage();
    if (
      (state.mode === "legacy" || state.mode === "unavailable") &&
      hasHybridStorageMarker()
    ) {
      state = await ensureHybridStorage(true);
    }
    if (state.mode === "unavailable") {
      throw new UserIconStoreError("unreadable", state.detail, { cause: state.error });
    }
    const raw = state.mode === "indexeddb"
      ? await hybridGetRecord(USER_ICONS_KEY)
      : localStorage.getItem(USER_ICONS_KEY);
    publishLibrary(parseStoredValues(raw));
    return true;
  } catch (error) {
    const wrapped = error instanceof UserIconStoreError
      ? error
      : new UserIconStoreError("unreadable", "The stored icon library could not be read.", { cause: error });
    view.set([]);
    empty.set(false);
    userIconLoadError.set(wrapped);
    return false;
  }
};

let refreshPromise: Promise<boolean> = Promise.resolve(true);

/** Re-read the library, for startup, opening the picker and cross-tab changes. */
export const refreshUserIcons = (): boolean => {
  if (!usesHybridPath()) return refreshLegacy();
  refreshPromise = refreshHybrid();
  return true;
};

export const refreshUserIconsAsync = (): Promise<boolean> => {
  if (!usesHybridPath()) return Promise.resolve(refreshLegacy());
  refreshPromise = refreshHybrid();
  return refreshPromise;
};

const withLibraryLock = async <T>(action: () => T | Promise<T>): Promise<T> => {
  if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
    return navigator.locks.request(USER_ICONS_LOCK, action) as Promise<T>;
  }
  // Match the user-font store on origins where Web Locks is unavailable.
  return action();
};

const baseName = (name: string): string => {
  const trimmed = name.replace(/\.svg$/i, "").trim().slice(0, MAX_USER_ICON_NAME_LENGTH);
  return trimmed || "icon";
};

const addLegacy = (proposals: { name: string; data: string }[]): UserIcon[] => {
  const previous = localStorage.getItem(USER_ICONS_KEY);
  const values = parseStoredValues(previous);

  const used = new Set<string>();
  for (const value of values) {
    const parsed = UserIconSchema.safeParse(value);
    if (parsed.success) used.add(parsed.data.name);
  }

  const created: UserIcon[] = [];
  for (const proposal of proposals) {
    const base = baseName(proposal.name);
    let name = base;
    let counter = 2;
    while (used.has(name)) name = `${base} (${counter++})`;
    used.add(name);
    created.push(UserIconSchema.parse({ name, data: proposal.data }));
  }
  if (created.length === 0) return [];

  if (localStorage.getItem(USER_ICONS_KEY) !== previous) {
    throw new UserIconStoreError("conflict", "The stored icon library changed in another tab.");
  }

  // Append only: keep every existing byte, including unknown fields and
  // records that are only retained for compatibility.
  const closing = previous === null ? -1 : previous.lastIndexOf("]");
  const serialized = created.map(icon => JSON.stringify(icon)).join(",");
  const raw = values.length > 0 && closing >= 0
    ? `${previous!.slice(0, closing)},${serialized}${previous!.slice(closing)}`
    : `[${serialized}]`;

  try {
    localStorage.setItem(USER_ICONS_KEY, raw);
  } catch (error) {
    // Storage is unchanged when setItem throws. The in-memory list stays as it
    // was, so the previous library remains visible and usable.
    throw new UserIconStoreError("storage", "The icon library could not be saved.", { cause: error });
  }

  publishLibrary([...values, ...created]);
  return created;
};

const add = (proposals: { name: string; data: string }[]): Promise<UserIcon[]> => withLibraryLock(async () => {
  if (!usesHybridPath()) return addLegacy(proposals);

  let state = await ensureHybridStorage();
  if (
    (state.mode === "legacy" || state.mode === "unavailable") &&
    hasHybridStorageMarker()
  ) {
    state = await ensureHybridStorage(true);
  }
  if (state.mode === "unavailable") {
    throw new UserIconStoreError("unreadable", "The stored icon library could not be read.", {
      cause: state.error,
    });
  }
  let previous: string | null;
  if (state.mode === "indexeddb") {
    try {
      previous = await hybridGetRecord(USER_ICONS_KEY);
    } catch (error) {
      throw new UserIconStoreError("unreadable", "The stored icon library could not be read.", { cause: error });
    }
  } else {
    previous = localStorage.getItem(USER_ICONS_KEY);
  }
  const values = parseStoredValues(previous);

  const used = new Set<string>();
  for (const value of values) {
    const parsed = UserIconSchema.safeParse(value);
    if (parsed.success) used.add(parsed.data.name);
  }

  const created: UserIcon[] = [];
  for (const proposal of proposals) {
    const base = baseName(proposal.name);
    let name = base;
    let counter = 2;
    while (used.has(name)) name = `${base} (${counter++})`;
    used.add(name);
    created.push(UserIconSchema.parse({ name, data: proposal.data }));
  }
  if (created.length === 0) return [];

  const closing = previous === null ? -1 : previous.lastIndexOf("]");
  const serialized = created.map(icon => JSON.stringify(icon)).join(",");
  const raw = values.length > 0 && closing >= 0
    ? `${previous!.slice(0, closing)},${serialized}${previous!.slice(closing)}`
    : `[${serialized}]`;

  if (state.mode === "indexeddb") {
    let compared: "written" | "changed";
    try {
      compared = await hybridCompareAndSet(USER_ICONS_KEY, previous, raw);
    } catch (error) {
      throw new UserIconStoreError("storage", "The icon library could not be saved.", { cause: error });
    }
    if (compared === "changed") {
      throw new UserIconStoreError("conflict", "The stored icon library changed in another tab.");
    }
    publishLibrary([...values, ...created]);
    notifyHybridChange("user_icons");
    return created;
  }

  if (localStorage.getItem(USER_ICONS_KEY) !== previous || hasHybridStorageMarker()) {
    throw new UserIconStoreError("conflict", "The stored icon library changed in another tab.");
  }
  try {
    localStorage.setItem(USER_ICONS_KEY, raw);
  } catch (error) {
    throw new UserIconStoreError("storage", "The icon library could not be saved.", { cause: error });
  }
  publishLibrary([...values, ...created]);
  return created;
});

const removeLegacy = (expected: UserIcon): void => {
  const previous = localStorage.getItem(USER_ICONS_KEY);
  const values = parseStoredValues(previous);
  const index = values.findIndex(value => {
    const parsed = UserIconSchema.safeParse(value);
    return parsed.success &&
      parsed.data.name === expected.name &&
      parsed.data.data === expected.data;
  });
  if (index < 0) {
    throw new UserIconStoreError("missing", "The selected icon is no longer in the library.");
  }

  const members = splitArrayMembers(previous!);
  if (members.length !== values.length) {
    throw new UserIconStoreError("unreadable", "The stored icon library could not be split safely.");
  }
  const raw = `[${members.filter((_, memberIndex) => memberIndex !== index).join(",")}]`;

  if (localStorage.getItem(USER_ICONS_KEY) !== previous) {
    throw new UserIconStoreError("conflict", "The stored icon library changed in another tab.");
  }

  try {
    localStorage.setItem(USER_ICONS_KEY, raw);
  } catch (error) {
    // The stored and in-memory libraries stay as they were when setItem throws.
    throw new UserIconStoreError("storage", "The icon library could not be saved.", { cause: error });
  }

  publishLibrary(values.filter((_, valueIndex) => valueIndex !== index));
};

/** Remove exactly the selected record, keeping every other record and its bytes. */
const remove = (expected: UserIcon): Promise<void> => withLibraryLock(async () => {
  if (!usesHybridPath()) {
    removeLegacy(expected);
    return;
  }

  let state = await ensureHybridStorage();
  if (
    (state.mode === "legacy" || state.mode === "unavailable") &&
    hasHybridStorageMarker()
  ) {
    state = await ensureHybridStorage(true);
  }
  if (state.mode === "unavailable") {
    throw new UserIconStoreError("unreadable", "The stored icon library could not be read.", {
      cause: state.error,
    });
  }
  let previous: string | null;
  if (state.mode === "indexeddb") {
    try {
      previous = await hybridGetRecord(USER_ICONS_KEY);
    } catch (error) {
      throw new UserIconStoreError("unreadable", "The stored icon library could not be read.", { cause: error });
    }
  } else {
    previous = localStorage.getItem(USER_ICONS_KEY);
  }
  const values = parseStoredValues(previous);
  const index = values.findIndex(value => {
    const parsed = UserIconSchema.safeParse(value);
    return parsed.success &&
      parsed.data.name === expected.name &&
      parsed.data.data === expected.data;
  });
  if (index < 0) {
    throw new UserIconStoreError("missing", "The selected icon is no longer in the library.");
  }

  const members = splitArrayMembers(previous!);
  if (members.length !== values.length) {
    throw new UserIconStoreError("unreadable", "The stored icon library could not be split safely.");
  }
  const raw = `[${members.filter((_, memberIndex) => memberIndex !== index).join(",")}]`;

  if (state.mode === "indexeddb") {
    let compared: "written" | "changed";
    try {
      compared = await hybridCompareAndSet(USER_ICONS_KEY, previous, raw);
    } catch (error) {
      throw new UserIconStoreError("storage", "The icon library could not be saved.", { cause: error });
    }
    if (compared === "changed") {
      throw new UserIconStoreError("conflict", "The stored icon library changed in another tab.");
    }
    publishLibrary(values.filter((_, valueIndex) => valueIndex !== index));
    notifyHybridChange("user_icons");
    return;
  }

  if (localStorage.getItem(USER_ICONS_KEY) !== previous || hasHybridStorageMarker()) {
    throw new UserIconStoreError("conflict", "The stored icon library changed in another tab.");
  }
  try {
    localStorage.setItem(USER_ICONS_KEY, raw);
  } catch (error) {
    throw new UserIconStoreError("storage", "The icon library could not be saved.", { cause: error });
  }
  publishLibrary(values.filter((_, valueIndex) => valueIndex !== index));
});

refreshUserIcons();

export const userIcons = {
  subscribe: view.subscribe,
  refresh: refreshUserIcons,
  refreshAsync: refreshUserIconsAsync,
  ready: (): Promise<boolean> => refreshPromise,
  add,
  remove,
};
