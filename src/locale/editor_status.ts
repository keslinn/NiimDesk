// Employee-facing text of the editor's zoom cluster and bottom status bar.
// The visible symbols (`−`/`+`, `100%`), document DPI and shortcut keys are
// technical values and stay unchanged in both languages. Only the operation
// names, state words and accessible names follow the live interface language.
// None of these strings are stored in a label or change canvas behavior.

export type EditorDocumentState =
  | "restoring"
  | "restoreFailed"
  | "loadingDefault"
  | "starting"
  | "dirty"
  | "clean";

export type EditorStatusLabels = {
  zoomOut: string;
  zoomOutTitle: string;
  zoomIn: string;
  zoomInTitle: string;
  zoomToFit: string;
  zoomToFitTitle: string;
  actualSize: string;
  actualSizeTitle: string;
  gridCaption: string;
  gridSnapName: string;
  gridSnap: (on: boolean) => string;
  gridSnapTitle: string;
  safeAreaName: string;
  safeArea: (on: boolean) => string;
  safeAreaTitle: string;
  smartSnapName: string;
  smartSnap: (on: boolean) => string;
  smartSnapTitle: string;
  documentState: Record<EditorDocumentState, string>;
};

export const editorStatusText = {
  zh_cn: {
    zoomOut: "缩小",
    zoomOutTitle: "缩小画布",
    zoomIn: "放大",
    zoomInTitle: "放大画布",
    zoomToFit: "适应窗口",
    zoomToFitTitle: "适应窗口 (Ctrl+0)",
    actualSize: "100%",
    actualSizeTitle: "实际大小 (Ctrl+1)",
    gridCaption: "网格吸附",
    gridSnapName: "5 像素网格吸附",
    gridSnap: (on) => `5 像素网格吸附：${on ? "开" : "关"}`,
    gridSnapTitle: "开启或关闭 5 像素网格吸附",
    safeAreaName: "安全区",
    safeArea: (on) => `安全区：${on ? "开" : "关"}`,
    safeAreaTitle: "显示或隐藏安全区",
    smartSnapName: "智能吸附",
    smartSnap: (on) => `智能吸附：${on ? "开" : "关"}`,
    smartSnapTitle: "开启或关闭智能吸附",
    documentState: {
      restoring: "正在恢复历史…",
      restoreFailed: "历史恢复失败",
      loadingDefault: "正在加载默认模板…",
      starting: "正在启动编辑器…",
      dirty: "有未保存的修改",
      clean: "没有未保存的修改",
    },
  },
  en: {
    zoomOut: "Zoom out",
    zoomOutTitle: "Zoom out",
    zoomIn: "Zoom in",
    zoomInTitle: "Zoom in",
    zoomToFit: "Fit",
    zoomToFitTitle: "Zoom to fit (Ctrl+0)",
    actualSize: "100%",
    actualSizeTitle: "Actual size (Ctrl+1)",
    gridCaption: "Grid snap",
    gridSnapName: "5 px grid snap",
    gridSnap: (on) => `GRID 5 PX · SNAP ${on ? "ON" : "OFF"}`,
    gridSnapTitle: "Turn 5 px grid snap on or off",
    safeAreaName: "Safe area",
    safeArea: (on) => `SAFE AREA ${on ? "ON" : "OFF"}`,
    safeAreaTitle: "Show or hide the safe area",
    smartSnapName: "Smart snap",
    smartSnap: (on) => `SMART SNAP ${on ? "ON" : "OFF"}`,
    smartSnapTitle: "Turn smart snap on or off",
    documentState: {
      restoring: "RESTORING HISTORY…",
      restoreFailed: "HISTORY RESTORE FAILED",
      loadingDefault: "LOADING DEFAULT TEMPLATE…",
      starting: "STARTING EDITOR…",
      dirty: "UNSAVED CHANGES",
      clean: "NO UNSAVED CHANGES",
    },
  },
} as const satisfies Record<"zh_cn" | "en", EditorStatusLabels>;

/**
 * Resolve the single document-state message shown in the status bar. The
 * order is the editor's existing priority: a restore in progress hides every
 * other transient state, a finished restore failure stays visible, and startup
 * loading comes before ordinary dirty/clean reporting.
 */
export function editorDocumentState(state: {
  historyRestoring: boolean;
  historyRestoreFailed: boolean;
  startupPreparing: boolean;
  hasDefaultTemplate: boolean;
  dirty: boolean;
}): EditorDocumentState {
  if (state.historyRestoring) return "restoring";
  if (state.historyRestoreFailed) return "restoreFailed";
  if (state.startupPreparing) return state.hasDefaultTemplate ? "loadingDefault" : "starting";
  return state.dirty ? "dirty" : "clean";
}
