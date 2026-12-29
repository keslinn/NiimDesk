import type { LegacyPrintTaskName } from "$/printer-adapter/preferences";
import type { ModelSnapshot } from "$/printer-adapter/snapshots";
import {
  DEFAULT_PRINT_ROUTE,
  FALLBACK_PRINT_ROUTE,
  LEGACY_PRINT_TASK_NAMES,
  detectClientPrintRoute,
  detectPrintRoute,
  legacyTaskNameFromPrintRoute,
  printRouteFromLegacyTaskName,
  resolvePrintRoute,
  type PrintTaskClient,
} from "$/printer-adapter/task";
import {
  previewPropsWithPrintTaskName,
  previewPropsWithoutPrintTaskName,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

/**
 * Every SDK print task in the library's declaration order, sourced from the
 * adapter route list. NiimBlue builds its select from the same list and shows
 * the names unchanged, so this list is neither filtered by the connected model
 * nor translated.
 */
export const PRINT_TASK_NAMES: readonly LegacyPrintTaskName[] =
  LEGACY_PRINT_TASK_NAMES;

/** NiimBlue's initial value before detection or a saved lock is applied. */
export const DEFAULT_PRINT_TASK_NAME: LegacyPrintTaskName =
  legacyTaskNameFromPrintRoute(DEFAULT_PRINT_ROUTE);

/**
 * The legacy print path fell back to D110 when the connected task type was
 * unavailable. Calls that do not pass a print task keep that behavior.
 */
export const FALLBACK_PRINT_TASK_NAME: LegacyPrintTaskName =
  legacyTaskNameFromPrintRoute(FALLBACK_PRINT_ROUTE);

export const isPrintTaskName = (value: unknown): value is LegacyPrintTaskName =>
  printRouteFromLegacyTaskName(value) !== undefined;

/** The detected task for the connected model and protocol version. */
export const detectPrintTaskName = (
  meta: Pick<ModelSnapshot, "model"> | undefined,
  protocolVersion: number | undefined,
): LegacyPrintTaskName | undefined => {
  const route = detectPrintRoute(meta, protocolVersion);
  return route === undefined ? undefined : legacyTaskNameFromPrintRoute(route);
};

/** Connected-session detection through the adapter's SDK client boundary. */
export const detectClientPrintTaskName = (
  client: PrintTaskClient | undefined,
): LegacyPrintTaskName | undefined => {
  const route = detectClientPrintRoute(client);
  return route === undefined ? undefined : legacyTaskNameFromPrintRoute(route);
};

/**
 * Task delivered to the SDK print call. An explicit valid selection wins;
 * otherwise the connected task is used and old callers keep D110.
 */
export const resolvePrintTaskName = (
  detected: LegacyPrintTaskName | undefined,
  value: unknown,
): LegacyPrintTaskName => {
  const route = resolvePrintRoute(
    detected === undefined ? undefined : printRouteFromLegacyTaskName(detected),
    printRouteFromLegacyTaskName(value),
  );
  return legacyTaskNameFromPrintRoute(route);
};

export type PrintTaskObservation = "saved" | "none" | "unknown";

export type PrintTaskFailure =
  | { kind: "read"; reason: string }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export interface PrintTaskSelection {
  /**
   * Explicit lock or employee choice for this dialog. `undefined` means the
   * live detected task (or B1) stays authoritative, so metadata that arrives
   * after opening still selects the right task.
   */
  selectedPrintTaskName: LegacyPrintTaskName | undefined;
  printTaskLocked: boolean;
  savedPrintTaskName: LegacyPrintTaskName | undefined;
  observation: PrintTaskObservation;
  failure: PrintTaskFailure | null;
}

export type PrintTaskReader = () => StoredPreviewRead;
export type PrintTaskWriter = (props: StoredPreviewProps) => void;

/** A fresh dialog starts at B1 and follows detection until a choice is made. */
export const defaultPrintTaskSelection = (): PrintTaskSelection => ({
  selectedPrintTaskName: undefined,
  printTaskLocked: false,
  savedPrintTaskName: undefined,
  observation: "none",
  failure: null,
});

/** Current effective task: explicit choice, else live detection, else B1. */
export const effectivePrintTaskName = (
  state: PrintTaskSelection,
  detected: LegacyPrintTaskName | undefined,
): LegacyPrintTaskName =>
  state.selectedPrintTaskName ?? detected ?? DEFAULT_PRINT_TASK_NAME;

/** The stored preference never mistakes a valid name for a missing value. */
export const observeStoredPrintTaskName = (
  props: StoredPreviewProps,
): Pick<PrintTaskSelection, "savedPrintTaskName" | "observation"> => {
  if (props.printTaskName !== undefined) {
    return { savedPrintTaskName: props.printTaskName, observation: "saved" };
  }
  return { savedPrintTaskName: undefined, observation: "none" };
};

/**
 * Opening reads the stored value once. A saved/locked task overrides the
 * connected model's detection (NiimBlue's `loadProps` runs after detection);
 * bad data is reported but never rewritten.
 */
export const initialPrintTaskSelection = (stored: StoredPreviewRead): PrintTaskSelection => {
  if (!stored.ok) {
    return {
      ...defaultPrintTaskSelection(),
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPrintTaskName(stored.props);
  if (observed.savedPrintTaskName !== undefined) {
    return {
      selectedPrintTaskName: observed.savedPrintTaskName,
      printTaskLocked: true,
      savedPrintTaskName: observed.savedPrintTaskName,
      observation: "saved",
      failure: null,
    };
  }
  return { ...defaultPrintTaskSelection(), ...observed };
};

/**
 * Change the current choice. Only a locked preference writes, and every write
 * starts from the latest stored object so other fields and windows survive.
 */
export const selectPrintTask = (
  state: PrintTaskSelection,
  value: unknown,
  readStored: PrintTaskReader,
  write: PrintTaskWriter,
): PrintTaskSelection => {
  const printTaskName = isPrintTaskName(value) ? value : DEFAULT_PRINT_TASK_NAME;
  const selected: PrintTaskSelection = { ...state, selectedPrintTaskName: printTaskName };
  if (!state.printTaskLocked) return selected;

  const stored = readStored();
  if (!stored.ok) {
    return {
      ...selected,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPrintTaskName(stored.props);
  try {
    write(previewPropsWithPrintTaskName(stored.props, printTaskName));
  } catch (error) {
    return {
      ...selected,
      savedPrintTaskName: observed.savedPrintTaskName,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...selected,
    printTaskLocked: true,
    savedPrintTaskName: printTaskName,
    observation: "saved",
    failure: null,
  };
};

/**
 * Lock the current effective choice or remove only the stored print task.
 * Unlocking keeps this print's task; a later open falls back to the task
 * detected then (or B1).
 */
export const togglePrintTaskLock = (
  state: PrintTaskSelection,
  current: LegacyPrintTaskName,
  readStored: PrintTaskReader,
  write: PrintTaskWriter,
): PrintTaskSelection => {
  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPrintTaskName(stored.props);

  if (state.printTaskLocked) {
    try {
      write(previewPropsWithoutPrintTaskName(stored.props));
    } catch (error) {
      return {
        ...state,
        savedPrintTaskName: observed.savedPrintTaskName,
        observation: observed.observation,
        failure: { kind: "write", action: "unlock", reason: String(error) },
      };
    }
    return {
      selectedPrintTaskName: current,
      printTaskLocked: false,
      savedPrintTaskName: undefined,
      observation: "none",
      failure: null,
    };
  }

  try {
    write(previewPropsWithPrintTaskName(stored.props, current));
  } catch (error) {
    return {
      ...state,
      savedPrintTaskName: observed.savedPrintTaskName,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    selectedPrintTaskName: current,
    printTaskLocked: true,
    savedPrintTaskName: current,
    observation: "saved",
    failure: null,
  };
};
