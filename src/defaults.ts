import { EditorSelection } from "$/fabric-object/editor_selection";
import * as fabric from "fabric";
import type { AppConfig, LabelPreset, LabelProps } from "$/types";
import { TextboxExt, TouchTextbox } from "$/fabric-object/textbox-ext";
import PaperTable from "$/fabric-object/paper_table";
import { DEFAULT_DPMM } from "$/utils/label_resolution";
import {
  ROTATION_SNAP_ANGLE,
  ROTATION_SNAP_THRESHOLD,
  configureSelectionControls,
} from "$/fabric-object/selection_controls";

export const configureFabric = () => {
  fabric.config.disableStyleCopyPaste = true;

  // Every Fabric object uses the quarterly rotation snap, including groups,
  // active selections, imported SVG and image objects.
  fabric.InteractiveFabricObject.ownDefaults.snapAngle = ROTATION_SNAP_ANGLE;
  fabric.InteractiveFabricObject.ownDefaults.snapThreshold = ROTATION_SNAP_THRESHOLD;

  // Preserve legacy names, locks and bindings without changing how
  // ordinary Fabric documents are represented.
  fabric.FabricObject.customProperties = ["name", "labelDeskLocked", "labelDeskCsvBindings", "labelDeskInlineSequence", "labelDeskDates", "labelDeskDatePrimary", "labelDeskDateCompanion", "labelDeskCsvFragments", "labelDeskFontSources", "labelDeskDash", "labelDeskImageTone", "labelDeskPdfPage", "labelDeskCablePair"];

  fabric.classRegistry.setClass(EditorSelection);
  fabric.classRegistry.setClass(EditorSelection, "activeSelection");
  fabric.classRegistry.setClass(TextboxExt, "Textbox");
  fabric.classRegistry.setClass(TouchTextbox, "textbox");
  fabric.classRegistry.setClass(PaperTable, "PaperTable");

  fabric.Line.prototype.setControlsVisibility({
    tl: false,
    bl: false,
    tr: false,
    br: false,
    mt: false,
    mb: false,
  });

  fabric.Polyline.prototype.setControlsVisibility({
    tl: false,
    bl: false,
    tr: false,
    br: false,
    mt: false,
    mb: false,
  });

  configureSelectionControls();
};

/** Built-in roll presets. The order is the roll order shown by New label,
 *  and both design resolutions offer the same roll sizes. Every built-in
 *  preset stores the physical roll width and height and uses the same
 *  upward feed as a manually measured new label. */
export const DEFAULT_LABEL_PRESETS: LabelPreset[] = [
  // 203dpi
  { width: 40, height: 20, unit: "mm", dpmm: 8, printDirection: "top", shape: "rect" },
  { width: 40, height: 30, unit: "mm", dpmm: 8, printDirection: "top", shape: "rect" },
  { width: 50, height: 30, unit: "mm", dpmm: 8, printDirection: "top", shape: "rect" },
  { width: 40, height: 60, unit: "mm", dpmm: 8, printDirection: "top", shape: "rect" },
  { width: 12, height: 30, unit: "mm", dpmm: 8, printDirection: "top", shape: "rect" },
  { width: 12, height: 40, unit: "mm", dpmm: 8, printDirection: "top", shape: "rect" },
  // 300dpi
  { width: 40, height: 20, unit: "mm", dpmm: 11.81, printDirection: "top", shape: "rect" },
  { width: 40, height: 30, unit: "mm", dpmm: 11.81, printDirection: "top", shape: "rect" },
  { width: 50, height: 30, unit: "mm", dpmm: 11.81, printDirection: "top", shape: "rect" },
  { width: 40, height: 60, unit: "mm", dpmm: 11.81, printDirection: "top", shape: "rect" },
  { width: 12, height: 30, unit: "mm", dpmm: 11.81, printDirection: "top", shape: "rect" },
  { width: 12, height: 40, unit: "mm", dpmm: 11.81, printDirection: "top", shape: "rect" },
];

/** Default paper: 50 mm × 30 mm at 203 dpi (8 dpmm), feeding upward. */
export const DEFAULT_LABEL_PROPS: LabelProps = {
  printDirection: "top",
  dpmm: DEFAULT_DPMM,
  size: {
    width: 400,
    height: 240,
  },
};

/** Font families offered in the text font picker (Windows-available + the default). */
export const FONT_FAMILIES: { label: string; value: string }[] = [
  { label: "Sans (default)", value: "Noto Sans Variable" },
  { label: "Segoe UI", value: "Segoe UI" },
  { label: "Arial", value: "Arial" },
  { label: "Georgia", value: "Georgia" },
  { label: "Times New Roman", value: "Times New Roman" },
  { label: "Courier New", value: "Courier New" },
  { label: "Consolas", value: "Consolas" },
  { label: "Impact", value: "Impact" },
];

/** Object movement snapping */
export const GRID_SIZE: number = 5;

/**
 * Editor canvas margin around the label, in label pixels. Selection handles
 * only render and hit-test inside the canvas element, so this margin keeps
 * them reachable when an object sticks out of the label.
 */
export const EDITOR_CANVAS_MARGIN: number = 48;

/** Newly created Fabric object dimensions */
export const OBJECT_SIZE_DEFAULTS = {
  width: 64,
  height: 64,
};

/** Newly created Fabric object common properties */
export const OBJECT_DEFAULTS = {
  snapAngle: ROTATION_SNAP_ANGLE,
  snapThreshold: ROTATION_SNAP_THRESHOLD,
  top: 10,
  left: 10,
  originX: "left" as fabric.TOriginX,
  originY: "top" as fabric.TOriginY,
} as fabric.FabricObjectProps;

/** Newly created Fabric vector object properties */
export const OBJECT_DEFAULTS_VECTOR = {
  ...OBJECT_DEFAULTS,
  fill: "transparent",
  stroke: "black",
  strokeWidth: 3,
  strokeUniform: true,
} as fabric.FabricObjectProps;

/** Newly created Fabric text object properties */
export const OBJECT_DEFAULTS_TEXT = {
  ...OBJECT_DEFAULTS,
  fill: "black",
  fontFamily: "Noto Sans Variable",
  textAlign: "center" as fabric.TextboxProps["textAlign"],
  originX: "center" as fabric.TOriginX,
  originY: "center" as fabric.TOriginY,
  lineHeight: 1,
} as fabric.TextboxProps;

/** Scale image to this height when making a label thumbnail */
export const THUMBNAIL_HEIGHT = 48;

/** Generate thumbnail in jpeg format with this quality */
export const THUMBNAIL_QUALITY = 0.7;

export const APP_CONFIG_DEFAULTS: AppConfig = {
  fitMode: "stretch",
  iconListMode: "both",
  gridEnabled: false
};

export const CSV_DEFAULT = "";
