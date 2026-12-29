import { describe, expect, it } from "vitest";
import {
  DEFAULT_POST_PROCESS,
  POST_PROCESS_GROUPS,
  POST_PROCESS_MODES,
  applyTaskCapability,
  defaultPostProcessSelection,
  initialPostProcessSelection,
  isPostProcessType,
  selectPostProcess,
  togglePostProcessLock,
} from "$/utils/post_process_lock";
import type { StoredPreviewProps, StoredPreviewRead } from "$/utils/preview_lock_storage";

const read = (props: StoredPreviewProps): StoredPreviewRead => ({ ok: true, props, found: true });
const readError: StoredPreviewRead = { ok: false, reason: "TEST_READ" };
const neverWrites = () => {
  throw new Error("must not write");
};

describe("prepress mode values", () => {
  it("lists every dialog mode in grouped order and keeps the threshold default", () => {
    expect(POST_PROCESS_MODES).toEqual([
      "threshold", "threshold_rb",
      "atkinson", "floyd_steinberg", "jjn", "stucki",
      "bayer2", "bayer4", "bayer8", "bayer",
      "screentone", "grayscale",
    ]);
    expect(POST_PROCESS_GROUPS.map(group => [group.id, group.modes.length])).toEqual([
      ["basic", 2], ["diffusion", 4], ["ordered", 4], ["other", 2],
    ]);
    expect(new Set(POST_PROCESS_MODES).size).toBe(12);
    expect(POST_PROCESS_GROUPS.flatMap(group => group.modes)).toEqual(POST_PROCESS_MODES);
    expect(DEFAULT_POST_PROCESS).toBe("threshold");
    expect(isPostProcessType("bayer")).toBe(true);
    expect(isPostProcessType("threshold_rb")).toBe(true);
    expect(isPostProcessType("dither")).toBe(false);
    expect(isPostProcessType("sepia")).toBe(false);
    expect(isPostProcessType(undefined)).toBe(false);
    expect(isPostProcessType(3)).toBe(false);
  });

  it("rejects the retired dither value as a selection and falls back generically", () => {
    const state = { ...defaultPostProcessSelection(), postProcess: "atkinson" as const };
    const next = selectPostProcess(state, "dither", neverWrites, neverWrites);
    expect(next.postProcess).toBe("threshold");
    expect(next.postProcess).not.toBe("dither");
  });
});

describe("prepress mode preference", () => {
  it("opens without a remembered mode", () => {
    expect(defaultPostProcessSelection()).toEqual({
      postProcess: "threshold",
      autoFallback: false,
      postProcessLocked: false,
      savedPostProcess: undefined,
      observation: "none",
      failure: null,
    });
    expect(initialPostProcessSelection(read({}), "B1")).toEqual(defaultPostProcessSelection());
  });

  it("restores a legal saved mode across tasks", () => {
    for (const mode of ["bayer", "bayer8", "atkinson", "screentone", "threshold_rb"] as const) {
      const state = initialPostProcessSelection(read({ postProcess: mode }), "B1");
      expect(state).toMatchObject({
        postProcess: mode,
        autoFallback: false,
        postProcessLocked: true,
        savedPostProcess: mode,
        observation: "saved",
        failure: null,
      });
    }
  });

  it("does not restore the retired dither value as a saved mode", () => {
    const state = initialPostProcessSelection(read({ postProcess: "dither" as never }), "B1");
    expect(state.postProcess).toBe("threshold");
    expect(state.postProcessLocked).toBe(false);
    expect(state.savedPostProcess).toBeUndefined();
    expect(state.observation).toBe("none");
  });

  it("falls back to threshold for a task without double color without changing the saved mode", () => {
    const state = initialPostProcessSelection(read({ postProcess: "threshold_rb" }), "D110");
    expect(state).toMatchObject({
      postProcess: "threshold",
      autoFallback: true,
      postProcessLocked: true,
      savedPostProcess: "threshold_rb",
      observation: "saved",
    });

    // A later supporting task inside the same window clears the fallback mark
    // but keeps the current threshold (NiimBlue's task-change semantics).
    const back = applyTaskCapability(state, "B1");
    expect(back).toMatchObject({ postProcess: "threshold", autoFallback: false, savedPostProcess: "threshold_rb" });
    expect(back.postProcessLocked).toBe(true);
  });

  it("reports a malformed read, keeps the working default and never writes", () => {
    const state = initialPostProcessSelection(readError, "B1");
    expect(state).toMatchObject({
      postProcess: "threshold",
      postProcessLocked: false,
      observation: "unknown",
      failure: { kind: "read", reason: "TEST_READ" },
    });
    expect(togglePostProcessLock(state, () => readError, neverWrites)).toMatchObject({
      postProcessLocked: false,
      observation: "unknown",
      failure: { kind: "read", reason: "TEST_READ" },
    });
  });

  it("changes an unlocked mode without writing and clears a fallback mark", () => {
    const state = {
      ...defaultPostProcessSelection(),
      postProcess: "threshold" as const,
      autoFallback: true,
    };
    const next = selectPostProcess(state, "atkinson", neverWrites, neverWrites);
    expect(next).toMatchObject({ postProcess: "atkinson", autoFallback: false, postProcessLocked: false });
  });

  it("writes a locked change into the latest stored object and keeps other fields", () => {
    const writes: StoredPreviewProps[] = [];
    const state = initialPostProcessSelection(read({ postProcess: "atkinson", density: 3 }), "B1");
    const next = selectPostProcess(
      state,
      "screentone",
      () => read({ postProcess: "bayer", density: 5, future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ postProcess: "screentone", density: 5, future: { keep: true } }]);
    expect(next).toMatchObject({
      postProcess: "screentone",
      postProcessLocked: true,
      savedPostProcess: "screentone",
      failure: null,
    });
  });

  it("keeps the locked state and reports the save failure so a retry can follow", () => {
    const state = initialPostProcessSelection(read({ postProcess: "atkinson" }), "B1");
    const next = selectPostProcess(state, "screentone", () => read({ postProcess: "atkinson" }), () => {
      throw new Error("TEST_SAVE");
    });
    expect(next).toMatchObject({
      postProcess: "screentone",
      postProcessLocked: true,
      savedPostProcess: "atkinson",
      failure: { kind: "write", action: "save", reason: "Error: TEST_SAVE" },
    });
  });

  it("locks the working mode and unlocks only the stored mode", () => {
    const writes: StoredPreviewProps[] = [];
    const unlocked = defaultPostProcessSelection();
    const locked = togglePostProcessLock(
      { ...unlocked, postProcess: "atkinson" },
      () => read({ density: 4 }),
      props => writes.push(props),
    );
    expect(writes).toEqual([{ density: 4, postProcess: "atkinson" }]);
    expect(locked).toMatchObject({
      postProcess: "atkinson",
      postProcessLocked: true,
      savedPostProcess: "atkinson",
      failure: null,
    });

    const unlockedAgain = togglePostProcessLock(
      locked,
      () => read({ density: 4, postProcess: "atkinson", future: { keep: true } }),
      props => writes.push(props),
    );
    expect(writes.at(-1)).toEqual({ density: 4, future: { keep: true } });
    expect(unlockedAgain).toMatchObject({
      postProcess: "atkinson",
      postProcessLocked: false,
      savedPostProcess: undefined,
      observation: "none",
      failure: null,
    });
  });

  it("keeps the lock after a failed unlock and reports the stored mode", () => {
    const locked = initialPostProcessSelection(read({ postProcess: "atkinson" }), "B1");
    const next = togglePostProcessLock(locked, () => read({ postProcess: "atkinson" }), () => {
      throw new Error("TEST_UNLOCK");
    });
    expect(next).toMatchObject({
      postProcess: "atkinson",
      postProcessLocked: true,
      savedPostProcess: "atkinson",
      failure: { kind: "write", action: "unlock", reason: "Error: TEST_UNLOCK" },
    });
  });
});
