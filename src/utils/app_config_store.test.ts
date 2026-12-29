// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

const loadStore = () => import("./app_config_store");

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("app config store", () => {
  it("defaults the icon source to both without writing", async () => {
    const { appConfig, APP_CONFIG_KEY } = await loadStore();

    expect(get(appConfig).iconListMode).toBe("both");
    expect(localStorage.getItem(APP_CONFIG_KEY)).toBeNull();
  });

  it("reads the shared configuration and remembers the chosen source", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "pack",
      pageDelay: 2.5,
    }));
    const { appConfig, APP_CONFIG_KEY, setIconListMode } = await loadStore();

    expect(get(appConfig).iconListMode).toBe("pack");
    setIconListMode("user");

    expect(get(appConfig).iconListMode).toBe("user");
    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      pageDelay: 2.5,
      iconListMode: "user",
    });
  });

  it("keeps every other shared preference when the icon source changes", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "both",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
      futurePreference: { nested: true },
    }));
    const { APP_CONFIG_KEY, setIconListMode } = await loadStore();

    setIconListMode("user");

    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "user",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
      futurePreference: { nested: true },
    });
  });

  it("merges into preferences another window saved after the store loaded", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "both",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
    }));
    const { APP_CONFIG_KEY, setIconListMode } = await loadStore();

    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "both",
      gridEnabled: false,
      packetIntervalMs: 25,
      savedLabelsSortMode: "date_asc",
    }));
    setIconListMode("pack");

    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: false,
      packetIntervalMs: 25,
      savedLabelsSortMode: "date_asc",
    });
  });

  it("reads the chosen source and preserved preferences after a reload", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "both",
      savedLabelsSortMode: "title_desc",
    }));
    const first = await loadStore();
    first.setIconListMode("user");

    vi.resetModules();
    const second = await loadStore();

    expect(get(second.appConfig).iconListMode).toBe("user");
    expect(JSON.parse(localStorage.getItem(second.APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "user",
      savedLabelsSortMode: "title_desc",
    });
  });

  it("does not update the in-memory value when storage rejects the write", async () => {
    const stored = JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "both",
      savedLabelsSortMode: "title_desc",
    });
    const values = new Map([["config", stored]]);
    const storage = {
      get length() { return values.size; },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); },
      removeItem: (key: string) => { values.delete(key); },
      clear: () => values.clear(),
    } as Storage;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    try {
      const { appConfig, APP_CONFIG_KEY, setIconListMode } = await loadStore();
      expect(() => setIconListMode("user")).toThrow();
      expect(get(appConfig).iconListMode).toBe("both");
      expect(JSON.parse(storage.getItem(APP_CONFIG_KEY)!).iconListMode).toBe("both");
    } finally {
      Object.defineProperty(globalThis, "localStorage", descriptor);
    }
  });

  it("falls back to both when the stored configuration is invalid", async () => {
    localStorage.setItem("config", JSON.stringify({ fitMode: "stretch", iconListMode: "unknown" }));
    const { appConfig } = await loadStore();

    expect(get(appConfig).iconListMode).toBe("both");
  });

  it("stores the packet interval in the shared config without dropping other keys", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
    }));
    const { appConfig, APP_CONFIG_KEY, setPacketIntervalMs } = await loadStore();

    setPacketIntervalMs(25);

    expect(get(appConfig).packetIntervalMs).toBe(25);
    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
      packetIntervalMs: 25,
    });

    vi.resetModules();
    const reloaded = await loadStore();
    expect(get(reloaded.appConfig).packetIntervalMs).toBe(25);
    expect(JSON.parse(localStorage.getItem(reloaded.APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
      packetIntervalMs: 25,
    });
  });

  it("removes the packet interval from storage when reset, leaving the SDK default", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "pack",
      packetIntervalMs: 25,
      futurePreference: { nested: true },
    }));
    const { appConfig, APP_CONFIG_KEY, setPacketIntervalMs } = await loadStore();

    setPacketIntervalMs(undefined);

    expect(get(appConfig).packetIntervalMs).toBeUndefined();
    const stored = JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!);
    expect("packetIntervalMs" in stored).toBe(false);
    // Unknown keys written by NiimBlue or a newer version stay intact.
    expect(stored.futurePreference).toEqual({ nested: true });
    expect(stored.iconListMode).toBe("pack");
  });

  it("rejects a negative packet interval without changing the stored value", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "pack",
      packetIntervalMs: 25,
    }));
    const { appConfig, APP_CONFIG_KEY, setPacketIntervalMs } = await loadStore();

    expect(() => setPacketIntervalMs(-1)).toThrow();
    expect(get(appConfig).packetIntervalMs).toBe(25);
    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!).packetIntervalMs).toBe(25);
  });

  it("loads the shared saved-label order and persists changes without dropping other preferences", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
      futurePreference: { nested: true },
    }));
    const { appConfig, APP_CONFIG_KEY, setSavedLabelsSortMode } = await loadStore();

    expect(get(appConfig).savedLabelsSortMode).toBe("title_desc");
    setSavedLabelsSortMode("date_asc");

    expect(get(appConfig).savedLabelsSortMode).toBe("date_asc");
    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "date_asc",
      futurePreference: { nested: true },
    });

    vi.resetModules();
    const reloaded = await loadStore();
    expect(get(reloaded.appConfig).savedLabelsSortMode).toBe("date_asc");
  });

  it("ignores an old or unrecognized saved-label order without dropping other settings", async () => {
    localStorage.setItem("config", JSON.stringify({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "recent_first",
      futurePreference: { nested: true },
    }));
    const { appConfig, APP_CONFIG_KEY, setSavedLabelsSortMode } = await loadStore();

    expect(get(appConfig).savedLabelsSortMode).toBeUndefined();
    expect(get(appConfig).iconListMode).toBe("pack");
    expect(get(appConfig).gridEnabled).toBe(true);

    setSavedLabelsSortMode("title_asc");

    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      fitMode: "ratio_min",
      iconListMode: "pack",
      gridEnabled: true,
      savedLabelsSortMode: "title_asc",
      futurePreference: { nested: true },
    });
  });
});
