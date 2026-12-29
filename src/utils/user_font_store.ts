import { writable } from "svelte/store";
import { UserFontSchema, type UserFont } from "$/types";
import { MAX_USER_FONTS } from "$/utils/import_safety";
import { FontProblemError, fontErrorDetail } from "$/utils/font_problems";
import {
  ensureHybridStorage,
  hasHybridStorageMarker,
  hybridCompareAndSet,
  hybridGetRecord,
  notifyHybridChange,
  requiresHybridStorage,
} from "$/utils/hybrid_storage";

export const USER_FONTS_KEY = "user_fonts";
export const fontFamilyKey = (family: string) => family.trim().toLocaleLowerCase();

type Row = { value: unknown; raw: string };

const usesHybridPath = () => requiresHybridStorage();

// The container was validated by JSON.parse. Slice top-level members so large
// vendor IDs, duplicate unknown keys and other opaque data survive unrelated edits.
function splitMembers(raw: string, opening: "[" | "{") {
  const closing = opening === "[" ? "]" : "}";
  const members: string[] = [];
  let start = raw.indexOf(opening) + 1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < raw.length; i++) {
    const char = raw[i];
    if (inString && char === "\\") i++;
    else if (char === '"') inString = !inString;
    else if (!inString) {
      if (depth === 0 && (char === "," || char === closing)) {
        members.push(raw.slice(start, i));
        start = i + 1;
        if (char === closing) break;
      } else if (char === "[" || char === "{") depth++;
      else if (char === "]" || char === "}") depth--;
    }
  }
  return members;
}

function readRows(raw: string | null = localStorage.getItem(USER_FONTS_KEY)): Row[] {
  if (raw === null) return [];
  let values: unknown;
  try {
    values = JSON.parse(raw);
  } catch (caught) {
    const detail = fontErrorDetail(caught);
    throw new FontProblemError(detail, { code: "storage-unreadable", detail });
  }
  if (!Array.isArray(values)) {
    throw new FontProblemError("The stored font list is unreadable.", {
      code: "storage-unreadable",
      detail: "",
    });
  }
  if (!values.length) return [];
  return splitMembers(raw, "[").map((member, index) => ({ raw: member, value: values[index] }));
}

function replaceFont(row: Row, font: UserFont): Row {
  const extensions = splitMembers(row.raw, "{").filter(member => {
    const key = /^\s*("(?:[^"\\]|\\.)*")\s*:/.exec(member)![1];
    return !Object.hasOwn(font, JSON.parse(key));
  });
  const known = JSON.stringify(font);
  const raw = extensions.length ? known.slice(0, -1) + "," + extensions.join(",") + "}" : known;
  return { raw, value: font };
}

function rowKey({ value: row }: Row) {
  if (row && typeof row === "object" && "family" in row && typeof row.family === "string") {
    return fontFamilyKey(row.family);
  }
}

function visibleFonts(rows: Row[]): UserFont[] {
  // Keep ambiguous and malformed records in storage. Only activate unambiguous fonts.
  if (rows.length > MAX_USER_FONTS) return [];
  const keys = rows.map(rowKey);
  return rows.flatMap((row, index) => {
    const parsed = UserFontSchema.safeParse(row.value);
    return parsed.success && keys.indexOf(keys[index]) === keys.lastIndexOf(keys[index]) ? [parsed.data] : [];
  });
}

function matchingIndex(rows: Row[], family: string) {
  const key = fontFamilyKey(family);
  const keys = rows.map(rowKey);
  const index = keys.indexOf(key);
  if (index !== -1 && (index !== keys.lastIndexOf(key) || !UserFontSchema.safeParse(rows[index]?.value).success)) {
    throw new FontProblemError(`The stored record for ${family} is invalid or ambiguous.`, {
      code: "storage-record-invalid",
      family,
    });
  }
  return index;
}

function install(rows: Row[], incoming: UserFont[], replace: boolean) {
  // For duplicate embedded names keep the historical choice: last for an existing
  // family, first for a new family.
  const originalKeys = new Set(rows.map(rowKey));
  for (const item of incoming) {
    const font = UserFontSchema.parse(item);
    const index = matchingIndex(rows, font.family);
    if (index < 0) rows.push({ value: font, raw: JSON.stringify(font) });
    else if (!replace) {
      throw new FontProblemError(`${font.family} is already installed.`, {
        code: "already-installed",
        family: font.family,
      });
    } else if (originalKeys.has(fontFamilyKey(font.family))) {
      rows[index] = replaceFont(rows[index], font);
    }
  }
  if (rows.length > MAX_USER_FONTS) {
    throw new FontProblemError(`A browser profile can store at most ${MAX_USER_FONTS} custom fonts.`, {
      code: "font-limit",
      maximum: MAX_USER_FONTS,
    });
  }
}

const view = writable<UserFont[]>([]);
let localWriteRevision = 0;

const refreshLegacy = () => {
  try {
    view.set(visibleFonts(readRows()));
  } catch {
    view.set([]);
  }
};

const readCurrentRawHybrid = async (
  operation: "read" | "write",
): Promise<{ state: "indexeddb" | "legacy"; raw: string | null }> => {
  let state = await ensureHybridStorage();
  if (
    (state.mode === "legacy" || state.mode === "unavailable") &&
    hasHybridStorageMarker()
  ) {
    state = await ensureHybridStorage(true);
  }
  if (state.mode === "unavailable") {
    const detail = state.detail;
    throw new FontProblemError(detail, {
      code: operation === "write" ? "storage-write-failed" : "storage-unreadable",
      detail,
    });
  }
  if (state.mode === "legacy") {
    return { state: "legacy", raw: localStorage.getItem(USER_FONTS_KEY) };
  }
  try {
    return { state: "indexeddb", raw: await hybridGetRecord(USER_FONTS_KEY) };
  } catch (caught) {
    const detail = fontErrorDetail(caught);
    throw new FontProblemError(detail, {
      code: operation === "write" ? "storage-write-failed" : "storage-unreadable",
      detail,
    });
  }
};

const refreshHybrid = async (): Promise<void> => {
  try {
    const { raw } = await readCurrentRawHybrid("read");
    view.set(visibleFonts(readRows(raw)));
  } catch {
    view.set([]);
  }
};

let refreshPromise: Promise<void> = Promise.resolve();

function refresh(): void {
  if (!usesHybridPath()) {
    refreshLegacy();
    return;
  }
  refreshPromise = refreshHybrid();
}

const change = async (edit: (rows: Row[]) => void, beforeWrite?: () => void | Promise<void>) => {
  if (!usesHybridPath()) {
    const commit = async () => {
      const previous = localStorage.getItem(USER_FONTS_KEY);
      const rows = readRows(previous);
      edit(rows);
      const raw = "[" + rows.map(row => row.raw).join(",") + "]";
      if (localStorage.getItem(USER_FONTS_KEY) !== previous) {
        throw new FontProblemError("The stored font list changed. Please try again.", {
          code: "storage-changed",
        });
      }
      await beforeWrite?.();
      if (localStorage.getItem(USER_FONTS_KEY) !== previous) {
        throw new FontProblemError("The stored font list changed. Please try again.", {
          code: "storage-changed",
        });
      }
      try {
        localStorage.setItem(USER_FONTS_KEY, raw);
      } catch (caught) {
        const detail = fontErrorDetail(caught);
        throw new FontProblemError(detail, { code: "storage-write-failed", detail });
      }
      localWriteRevision++;
      view.set(visibleFonts(rows));
    };
    if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
      await navigator.locks.request("labeldesk-user-fonts", commit);
    } else {
      // Match default-template persistence on origins without Web Locks.
      await commit();
    }
    return;
  }

  const commitHybrid = async () => {
    let state = await ensureHybridStorage();
    if (
      (state.mode === "legacy" || state.mode === "unavailable") &&
      hasHybridStorageMarker()
    ) {
      state = await ensureHybridStorage(true);
    }
    if (state.mode === "unavailable") {
      const detail = state.detail;
      throw new FontProblemError(detail, { code: "storage-unreadable", detail });
    }
    if (state.mode === "indexeddb") {
      let previous: string | null;
      try {
        previous = await hybridGetRecord(USER_FONTS_KEY);
      } catch (caught) {
        const detail = fontErrorDetail(caught);
        throw new FontProblemError(detail, { code: "storage-unreadable", detail });
      }
      const rows = readRows(previous);
      edit(rows);
      const raw = "[" + rows.map(row => row.raw).join(",") + "]";
      await beforeWrite?.();
      let compared: "written" | "changed";
      try {
        compared = await hybridCompareAndSet(USER_FONTS_KEY, previous, raw);
      } catch (caught) {
        const detail = fontErrorDetail(caught);
        throw new FontProblemError(detail, { code: "storage-write-failed", detail });
      }
      if (compared === "changed") {
        throw new FontProblemError("The stored font list changed. Please try again.", {
          code: "storage-changed",
        });
      }
      localWriteRevision++;
      view.set(visibleFonts(rows));
      notifyHybridChange("user_fonts");
      return;
    }
    if (hasHybridStorageMarker()) {
      throw new FontProblemError("The stored font list changed. Please try again.", {
        code: "storage-changed",
      });
    }
    const previous = localStorage.getItem(USER_FONTS_KEY);
    const rows = readRows(previous);
    edit(rows);
    const raw = "[" + rows.map(row => row.raw).join(",") + "]";
    if (localStorage.getItem(USER_FONTS_KEY) !== previous) {
      throw new FontProblemError("The stored font list changed. Please try again.", {
        code: "storage-changed",
      });
    }
    await beforeWrite?.();
    if (hasHybridStorageMarker()) {
      throw new FontProblemError("The stored font list changed. Please try again.", {
        code: "storage-changed",
      });
    }
    try {
      localStorage.setItem(USER_FONTS_KEY, raw);
    } catch (caught) {
      const detail = fontErrorDetail(caught);
      throw new FontProblemError(detail, { code: "storage-write-failed", detail });
    }
    localWriteRevision++;
    view.set(visibleFonts(rows));
  };

  if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
    await navigator.locks.request("labeldesk-user-fonts", commitHybrid);
  } else {
    await commitHybrid();
  }
};

refresh();
export const userFonts = {
  subscribe: view.subscribe,
  get localWriteRevision() { return localWriteRevision; },
  refresh,
  refreshAsync(): Promise<void> {
    if (!usesHybridPath()) {
      refreshLegacy();
      return Promise.resolve();
    }
    refreshPromise = refreshHybrid();
    return refreshPromise;
  },
  ready(): Promise<void> {
    return refreshPromise;
  },
  previewEmbedded(incoming: UserFont[]): UserFont[] | Promise<UserFont[]> {
    if (!usesHybridPath()) {
      const rows = readRows();
      install(rows, incoming, true);
      return visibleFonts(rows);
    }
    return (async () => {
      const { raw } = await readCurrentRawHybrid("read");
      const rows = readRows(raw);
      install(rows, incoming, true);
      return visibleFonts(rows);
    })();
  },
  installEmbedded(incoming: UserFont[], ensureCurrent: () => void | Promise<void>) {
    return change(rows => install(rows, incoming, true), ensureCurrent);
  },
  add(font: UserFont) {
    return change(rows => install(rows, [font], false));
  },
  remove(expected: UserFont) {
    return change(rows => {
      const index = matchingIndex(rows, expected.family);
      const current = UserFontSchema.safeParse(rows[index]?.value);
      if (!current.success || current.data.family !== expected.family ||
        current.data.mimeType !== expected.mimeType || current.data.gzippedDataB64 !== expected.gzippedDataB64) {
        throw new FontProblemError(`${expected.family} has changed. Check the current font before removing it.`, {
          code: "font-changed",
          family: expected.family,
        });
      }
      rows.splice(index, 1);
    });
  },
};
