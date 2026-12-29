import { get, writable, type Updater, type Writable } from "svelte/store";
import { AppConfigSchema, type AppConfig } from "$/types";
import { APP_CONFIG_DEFAULTS } from "$/defaults";
import { LocalStoragePersistence } from "$/utils/persistence";
import { mergePreservingUnknown } from "$/utils/merge_preserving_unknown";

/** Shared with NiimBlue so the icon list choice survives across the editors. */
export const APP_CONFIG_KEY = "config";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const loadConfig = (): AppConfig => {
  try {
    return (
      LocalStoragePersistence.loadAndValidateObject(APP_CONFIG_KEY, AppConfigSchema) ??
      { ...APP_CONFIG_DEFAULTS }
    );
  } catch {
    return { ...APP_CONFIG_DEFAULTS };
  }
};

/** Read the latest shared object so preferences other windows write are kept. */
const readStoredConfig = (): Record<string, unknown> => {
  const stored = LocalStoragePersistence.loadObject(APP_CONFIG_KEY);
  return isRecord(stored) ? stored : {};
};

/**
 * Start from the current persisted preferences. Valid records keep every
 * field this schema does not model; absent or invalid records fall back to
 * the same defaults used when the store loads.
 */
const latestStoredConfig = (): Record<string, unknown> => {
  const stored = readStoredConfig();
  return AppConfigSchema.safeParse(stored).success
    ? stored
    : { ...APP_CONFIG_DEFAULTS };
};

const configStore = writable<AppConfig>(loadConfig());

/**
 * Save through the latest stored value instead of the loaded snapshot: the
 * other editor, or another tab, may have written preferences since load.
 */
const persistConfig = (value: AppConfig): AppConfig => {
  const validated = AppConfigSchema.parse(value);
  const merged = mergePreservingUnknown(latestStoredConfig(), validated);
  LocalStoragePersistence.saveObject(APP_CONFIG_KEY, merged);
  return validated;
};

/** Change only the given fields and leave every other persisted setting as is. */
const persistConfigPatch = (patch: Partial<AppConfig>): AppConfig => {
  const merged = { ...latestStoredConfig(), ...patch };
  const validated = AppConfigSchema.parse(merged);
  LocalStoragePersistence.saveObject(APP_CONFIG_KEY, merged);
  return validated;
};

export const appConfig: Writable<AppConfig> = {
  subscribe: configStore.subscribe,

  set: (value: AppConfig) => {
    configStore.set(persistConfig(value));
  },

  update: (updater: Updater<AppConfig>) => {
    configStore.set(persistConfig(updater(get(configStore))));
  },
};

export const setIconListMode = (iconListMode: AppConfig["iconListMode"]) => {
  configStore.set(persistConfigPatch({ iconListMode }));
};

/** Persist only the saved-label view order shared with NiimBlue. */
export const setSavedLabelsSortMode = (
  savedLabelsSortMode: AppConfig["savedLabelsSortMode"],
) => {
  configStore.set(persistConfigPatch({ savedLabelsSortMode }));
};

/**
 * Store the optional packet interval shared with NiimBlue. `undefined` removes
 * the key from the persisted object, which is exactly what NiimBlue's
 * `DebugStuff` reset does (the SDK default then applies). The value takes
 * effect when the next client is constructed, not on a live connection.
 */
export const setPacketIntervalMs = (packetIntervalMs: number | undefined) => {
  configStore.set(persistConfigPatch({ packetIntervalMs }));
};
