import type { LegacyPrintTaskName } from "$/printer-adapter/preferences";
import { POST_PROCESS_GROUPS, POST_PROCESS_MODES, type PostProcessType } from "$/types";
import { taskSupportsDoubleColor } from "$/utils/print_page_color";
import {
  previewPropsWithPostProcess,
  previewPropsWithoutPostProcess,
  type StoredPreviewProps,
  type StoredPreviewRead,
} from "$/utils/preview_lock_storage";

export { POST_PROCESS_GROUPS, POST_PROCESS_MODES };

export const DEFAULT_POST_PROCESS: PostProcessType = "threshold";

export const isPostProcessType = (value: unknown): value is PostProcessType =>
  typeof value === "string" && (POST_PROCESS_MODES as readonly string[]).includes(value);

export type PostProcessObservation = "saved" | "none" | "unknown";

export type PostProcessFailure =
  | { kind: "read"; reason: string }
  | { kind: "write"; action: "save" | "unlock"; reason: string };

export interface PostProcessSelection {
  /** Working mode for this window; red/black becomes threshold when unsupported. */
  postProcess: PostProcessType;
  /** True when the current threshold value came from the capability fallback. */
  autoFallback: boolean;
  postProcessLocked: boolean;
  savedPostProcess: PostProcessType | undefined;
  observation: PostProcessObservation;
  failure: PostProcessFailure | null;
}

export type PostProcessReader = () => StoredPreviewRead;
export type PostProcessWriter = (props: StoredPreviewProps) => void;

/** A fresh dialog opens at the plain threshold with nothing remembered. */
export const defaultPostProcessSelection = (): PostProcessSelection => ({
  postProcess: DEFAULT_POST_PROCESS,
  autoFallback: false,
  postProcessLocked: false,
  savedPostProcess: undefined,
  observation: "none",
  failure: null,
});

/** The stored preference never mistakes a real mode for a missing value. */
export const observeStoredPostProcess = (
  props: StoredPreviewProps,
): Pick<PostProcessSelection, "savedPostProcess" | "observation"> => {
  if (isPostProcessType(props.postProcess)) {
    return { savedPostProcess: props.postProcess, observation: "saved" };
  }
  return { savedPostProcess: undefined, observation: "none" };
};

/**
 * Apply only the actual task's double-color capability. Matching NiimBlue's
 * task-change handler, red/black becomes the plain threshold for this window;
 * the saved value is not touched. Going back to a supporting task inside the
 * same window does not re-apply the saved value (a fresh open does).
 */
export const applyTaskCapability = (
  state: PostProcessSelection,
  taskName: LegacyPrintTaskName,
): PostProcessSelection => {
  if (!taskSupportsDoubleColor(taskName)) {
    if (state.postProcess !== "threshold_rb") return state;
    return { ...state, postProcess: "threshold", autoFallback: true };
  }
  if (!state.autoFallback) return state;
  return { ...state, autoFallback: false };
};

/**
 * Opening reads the stored value once. A legal saved mode is restored and
 * locked, matching NiimBlue's `loadProps`; if the current task cannot print
 * red/black, the working value alone falls back. Bad data is reported but
 * never rewritten.
 */
export const initialPostProcessSelection = (
  stored: StoredPreviewRead,
  taskName: LegacyPrintTaskName,
): PostProcessSelection => {
  if (!stored.ok) {
    return applyTaskCapability({
      ...defaultPostProcessSelection(),
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    }, taskName);
  }
  const observed = observeStoredPostProcess(stored.props);
  if (observed.savedPostProcess === undefined) {
    return applyTaskCapability(
      { ...defaultPostProcessSelection(), ...observed },
      taskName,
    );
  }
  return applyTaskCapability({
    postProcess: observed.savedPostProcess,
    autoFallback: false,
    postProcessLocked: true,
    savedPostProcess: observed.savedPostProcess,
    observation: "saved",
    failure: null,
  }, taskName);
};

/**
 * Change the working mode. Only a locked preference writes, and every write
 * starts from the latest stored object so other fields and windows survive.
 */
export const selectPostProcess = (
  state: PostProcessSelection,
  value: unknown,
  readStored: PostProcessReader,
  write: PostProcessWriter,
): PostProcessSelection => {
  const postProcess = isPostProcessType(value) ? value : DEFAULT_POST_PROCESS;
  if (postProcess === state.postProcess) return state;
  if (!state.postProcessLocked) {
    return { ...state, postProcess, autoFallback: false };
  }

  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      postProcess,
      autoFallback: false,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPostProcess(stored.props);
  try {
    write(previewPropsWithPostProcess(stored.props, postProcess));
  } catch (error) {
    return {
      ...state,
      postProcess,
      autoFallback: false,
      savedPostProcess: observed.savedPostProcess,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    postProcess,
    autoFallback: false,
    postProcessLocked: true,
    savedPostProcess: postProcess,
    observation: "saved",
    failure: null,
  };
};

/**
 * Lock the working mode or remove only the stored mode. Unlocking keeps the
 * working choice for this print; a later open falls back to the threshold.
 */
export const togglePostProcessLock = (
  state: PostProcessSelection,
  readStored: PostProcessReader,
  write: PostProcessWriter,
): PostProcessSelection => {
  const stored = readStored();
  if (!stored.ok) {
    return {
      ...state,
      observation: "unknown",
      failure: { kind: "read", reason: stored.reason },
    };
  }
  const observed = observeStoredPostProcess(stored.props);

  if (state.postProcessLocked) {
    try {
      write(previewPropsWithoutPostProcess(stored.props));
    } catch (error) {
      return {
        ...state,
        savedPostProcess: observed.savedPostProcess,
        observation: observed.observation,
        failure: { kind: "write", action: "unlock", reason: String(error) },
      };
    }
    return {
      ...state,
      autoFallback: false,
      postProcessLocked: false,
      savedPostProcess: undefined,
      observation: "none",
      failure: null,
    };
  }

  try {
    write(previewPropsWithPostProcess(stored.props, state.postProcess));
  } catch (error) {
    return {
      ...state,
      savedPostProcess: observed.savedPostProcess,
      observation: observed.observation,
      failure: { kind: "write", action: "save", reason: String(error) },
    };
  }
  return {
    ...state,
    autoFallback: false,
    postProcessLocked: true,
    savedPostProcess: state.postProcess,
    observation: "saved",
    failure: null,
  };
};
