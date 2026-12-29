import { describe, expect, it } from "vitest";
import {
  editorDocumentState,
  editorStatusText,
  type EditorDocumentState,
  type EditorStatusLabels,
} from "./editor_status";

const locales = ["zh_cn", "en"] as const;
const documentStates: readonly EditorDocumentState[] = [
  "restoring",
  "restoreFailed",
  "loadingDefault",
  "starting",
  "dirty",
  "clean",
];

const idleState = {
  historyRestoring: false,
  historyRestoreFailed: false,
  startupPreparing: false,
  hasDefaultTemplate: false,
  dirty: false,
};

describe("editor status resources", () => {
  it("provides complete visible text, hints and accessible names in both languages", () => {
    for (const locale of locales) {
      const labels: EditorStatusLabels = editorStatusText[locale];
      for (const key of [
        "zoomOut", "zoomOutTitle", "zoomIn", "zoomInTitle", "zoomToFit", "zoomToFitTitle",
        "actualSize", "actualSizeTitle", "gridSnapName", "gridSnapTitle",
        "safeAreaName", "safeAreaTitle", "smartSnapName", "smartSnapTitle",
      ] as const) {
        expect(labels[key].trim(), `${locale}.${key}`).not.toBe("");
      }
      for (const on of [true, false]) {
        expect(labels.gridSnap(on).trim(), `${locale}.gridSnap(${on})`).not.toBe("");
        expect(labels.safeArea(on).trim(), `${locale}.safeArea(${on})`).not.toBe("");
        expect(labels.smartSnap(on).trim(), `${locale}.smartSnap(${on})`).not.toBe("");
      }
      for (const state of documentStates) {
        expect(labels.documentState[state].trim(), `${locale}.${state}`).not.toBe("");
      }
    }
  });

  it("keeps real values, states and shortcut keys while translating the operations", () => {
    const zh = editorStatusText.zh_cn;
    const en = editorStatusText.en;

    // The displayed zoom value and the shortcuts handled by App.svelte stay
    // byte-for-byte the same in both languages.
    expect(zh.actualSize).toBe("100%");
    expect(en.actualSize).toBe("100%");
    expect(zh.zoomToFitTitle).toContain("Ctrl+0");
    expect(en.zoomToFitTitle).toContain("Ctrl+0");
    expect(zh.actualSizeTitle).toContain("Ctrl+1");
    expect(en.actualSizeTitle).toContain("Ctrl+1");

    // The grid step is a real editing value, not a translatable number.
    expect(zh.gridSnap(true)).toContain("5");
    expect(en.gridSnap(true)).toContain("5");
    expect(zh.gridSnap(true)).toMatch(/开/);
    expect(zh.gridSnap(false)).toMatch(/关/);
    expect(en.gridSnap(true)).toMatch(/ON/);
    expect(en.gridSnap(false)).toMatch(/OFF/);
    expect(zh.safeArea(true)).toMatch(/开/);
    expect(en.safeArea(false)).toMatch(/OFF/);
    expect(zh.smartSnap(false)).toMatch(/关/);
    expect(en.smartSnap(true)).toMatch(/ON/);

    // No visible or accessible operation name falls back to English in Chinese.
    for (const key of ["zoomOut", "zoomOutTitle", "zoomIn", "zoomInTitle", "zoomToFit"] as const) {
      expect(zh[key], key).not.toBe(en[key]);
    }
    expect(zh.gridSnapName).not.toBe(en.gridSnapName);
    expect(zh.gridSnap(true)).not.toBe(en.gridSnap(true));
    expect(zh.safeAreaName).not.toBe(en.safeAreaName);
    expect(zh.safeArea(true)).not.toBe(en.safeArea(true));
    expect(zh.smartSnapName).not.toBe(en.smartSnapName);
    expect(zh.smartSnap(true)).not.toBe(en.smartSnap(true));
    for (const state of documentStates) {
      expect(zh.documentState[state], state).not.toBe(en.documentState[state]);
    }
  });

  it("keeps the existing status priority for the six document states", () => {
    expect(editorDocumentState(idleState)).toBe("clean");
    expect(editorDocumentState({ ...idleState, dirty: true })).toBe("dirty");
    expect(editorDocumentState({ ...idleState, startupPreparing: true })).toBe("starting");
    expect(editorDocumentState({ ...idleState, startupPreparing: true, hasDefaultTemplate: true }))
      .toBe("loadingDefault");
    expect(editorDocumentState({ ...idleState, historyRestoreFailed: true })).toBe("restoreFailed");
    expect(editorDocumentState({ ...idleState, historyRestoring: true })).toBe("restoring");

    // The transient states keep their original precedence even when several
    // flags were set by a failed or overlapping operation.
    expect(editorDocumentState({
      historyRestoring: true,
      historyRestoreFailed: true,
      startupPreparing: true,
      hasDefaultTemplate: true,
      dirty: true,
    })).toBe("restoring");
    expect(editorDocumentState({
      historyRestoring: false,
      historyRestoreFailed: true,
      startupPreparing: true,
      hasDefaultTemplate: true,
      dirty: true,
    })).toBe("restoreFailed");
    expect(editorDocumentState({
      historyRestoring: false,
      historyRestoreFailed: false,
      startupPreparing: true,
      hasDefaultTemplate: true,
      dirty: true,
    })).toBe("loadingDefault");
    expect(editorDocumentState({
      historyRestoring: false,
      historyRestoreFailed: false,
      startupPreparing: true,
      hasDefaultTemplate: false,
      dirty: true,
    })).toBe("starting");
  });
});
