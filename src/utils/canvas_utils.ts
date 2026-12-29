import { transferLegacyFrame, hasLegacyFrame, restoreFileGroupFrame, restoreGroupFrame, type MarkerPrecision } from "./legacy_group_frame";
import { authoredPosition, fontOffsets, preserveAuthoredPosition, type FontOffset } from "./font_layout_position";
import { acceptLayoutHistory, captureLayoutHistory, measureLayoutHistory, setMeasuredHistoryWidth } from "./font_layout_history";
import { compactCalendarFields, type CalendarStorage } from "./calendar_fields";
import { MAX_FABRIC_NESTING } from "./import_safety";
import { transferColumnHistory } from "./column_binding_history";
import { TouchTextbox } from "$/fabric-object/textbox-ext";
import { EditorSelection, measureInDocumentPlane, readInDocumentPlane } from "$/fabric-object/editor_selection";
import * as fabric from "fabric";
import { cssFontDependencyKeys, fabricFontFamilyCss, isFontSourceGroups, type FontSourceList } from "$/utils/font_family";
import ArUcoMarker from "$/fabric-object/aruco";
import Barcode from "$/fabric-object/barcode";
import QRCode from "$/fabric-object/qrcode";
import PaperTable from "$/fabric-object/paper_table";
import { OBJECT_DEFAULTS_TEXT } from "$/defaults";
import type { FabricJson } from "$/types";
import { copyFontChoice, fontChoiceAtEdit, fontIdentities, fontIdentity, type FontIdentity } from "./font_edit_history";
export { fontChoiceAtEdit, fontObjectIdentity, type FontChoiceEdit } from "./font_edit_history";

function objectFontDeclarations(object: fabric.BaseFabricObject): Set<string> {
  const declarations = new Set<string>();
  if ("fontFamily" in object && typeof object.fontFamily === "string") {
    declarations.add(object instanceof Barcode ? object.fontFamily : fabricFontFamilyCss(object.fontFamily));
  }
  if (object instanceof fabric.FabricText) {
    for (const line of Object.values(object.styles)) {
      for (const style of Object.values(line)) {
        if (typeof style.fontFamily === "string") declarations.add(fabricFontFamilyCss(style.fontFamily));
      }
    }
  }
  return declarations;
}

/** The characters an object actually asks its font to draw. Passing them to
 *  FontFaceSet.load makes unicode-range faces (such as the bundled Noto Sans
 *  SC fallback) load before Fabric caches measurements. */
function objectFontTextSample(object: fabric.BaseFabricObject): string {
  if (object instanceof fabric.FabricText || object instanceof Barcode) return object.text;
  if (object instanceof PaperTable) return object.cells.flat().join(" ");
  return "";
}

type CanvasFontRequirements = {
  samples: Map<string, Set<string>>;
  requested: Map<FontIdentity, Set<string>>;
};

/** Characters a not-yet-installed row will draw, keyed by the original object
 *  that owns its font declaration. A print scene resolves the row before it
 *  may touch Fabric objects, so this lets the real unicode-range faces load
 *  while the source text and frame are still untouched. */
export type CanvasFontTextOverrides = ReadonlyMap<fabric.BaseFabricObject, string>;

function canvasFontRequirements(canvas: fabric.Canvas, textOverrides?: CanvasFontTextOverrides): CanvasFontRequirements {
  const samples = new Map<string, Set<string>>();
  const requested = new Map<FontIdentity, Set<string>>();
  const collect = (object: fabric.BaseFabricObject) => {
    if (object instanceof fabric.Group) object.getObjects().forEach(collect);
    if (object.clipPath) collect(object.clipPath);
    const declarations = objectFontDeclarations(object);
    if (declarations.size) requested.set(fontIdentity(object), declarations);
    const text = textOverrides?.has(object) ? textOverrides.get(object)! : objectFontTextSample(object);
    for (const declaration of declarations) {
      // A family may now be split across several unicode-range faces (the
      // bundled Noto Sans SC fallback is one). FontFaceSet.load with no text
      // only fetches the Latin face, which leaves canvas text on platform
      // fonts. Ask for exactly the characters this object draws.
      const texts = samples.get(declaration) ?? new Set<string>();
      if (text) texts.add(text);
      samples.set(declaration, texts);
    }
  };
  canvas.getObjects().forEach(collect);
  return { samples, requested };
}

const fontLoadText = (texts: Set<string> | undefined) => [...(texts ?? [])].join(" ") || " ";

type SnapshotMode = "file" | "content" | "history" | "artwork";
type RestoredLayout = { source?: FabricJson; mode: "file" | "history" };
type FontStyle = fabric.TextStyleDeclaration & { labelDeskFontSources?: unknown };
type StyleRange = { start: number; end: number; style: FontStyle };
type SerializedNode = fabric.SerializedObjectProps & { labelDeskDates?: CalendarStorage; styles?: StyleRange[]; type?: string; objects?: SerializedNode[]; clipPath?: SerializedNode; fontLayoutPosition?: string[]; labelDeskArUcoGeometry?: string; labelDeskArUcoFrame?: true };

// A marker read inside an old group may have rounded geometry. Keep that
// provenance through history and unchanged grouped exports. A standalone or
// newly transformed marker must use its full grid and transform on re-import.
const roundedMarkerShapes = new WeakMap<object, string>();
// These identities belong to the in-memory undo history. A file or a cloned
// layer starts with fresh identities even when its artwork is identical.
const historyLayerIds = new WeakMap<object, symbol>();
const selectedHistoryLayers = new WeakSet<object>();
const markerShape = (marker: ArUcoMarker) => [marker.width, marker.height, marker.scaleX, marker.scaleY,
  marker.angle, marker.skewX, marker.skewY, marker.strokeWidth].join("|");

// Font remeasurement and history share the same authored frame. A real resize
// creates a new frame, even if both widths would round to the same file value.
type TextboxFrame = { width: number; saved?: { measured: number; stored: number } };
type TextboxLayout = { frame: TextboxFrame; measured: number };
const textboxLayouts = new WeakMap<object, TextboxLayout>();
function textboxLayout(source: object, width: number): TextboxLayout {
  const previous = textboxLayouts.get(source);
  return previous?.measured === width ? previous : { frame: { width }, measured: width };
}

function positionKey(units: bigint): string {
  const hex = units.toString(16);
  return hex.replace(/0+$/, "") + "/" + hex.length;
}

export function treeContains(object: fabric.BaseFabricObject, matches: (object: fabric.BaseFabricObject) => boolean): boolean {
  return matches(object)
    || (object instanceof fabric.Group && object.getObjects().some(child => treeContains(child, matches)))
    || (!!object.clipPath && treeContains(object.clipPath, matches));
}

const hasExtraDigits = (value: number | undefined) =>
  value !== undefined && fabric.util.toFixed(value, fabric.config.NUM_FRACTION_DIGITS) !== value;

// F01 saved a scaled marker exactly, but still rounded the group containing it.
// F02 also preserved enclosing groups. A later file save can mark either kind.
function readMarkerFramePrecision(root: SerializedNode, frames: Map<SerializedNode, MarkerPrecision>) {
  function visit(node: SerializedNode, reexported: boolean): { marker: boolean; laterWriter: boolean; uniformMiter: boolean } {
    const type = node.type?.toLowerCase();
    const marker = type === "arucomarker";
    const transform = [node.scaleX, node.scaleY, node.angle, node.skewX, node.skewY];
    const unitMarker = marker && (node.scaleX ?? 1) === 1 && (node.scaleY ?? 1) === 1;
    let laterWriter = false;
    let containsMarker = marker;
    let uniformMiter = (type === "polyline" || type === "polygon") && node.strokeUniform &&
      node.strokeLineJoin === "miter" && !!node.stroke && !!node.strokeWidth;
    const marked = reexported || !!node.labelDeskArUcoFrame;
    const include = (child: SerializedNode, relative: boolean) => {
      const info = visit(child, marked);
      containsMarker ||= info.marker;
      laterWriter ||= info.laterWriter;
      uniformMiter ||= relative && info.uniformMiter;
    };
    node.objects?.forEach(child => include(child, true));
    if (node.clipPath) include(node.clipPath, !node.clipPath.absolutePositioned);
    // F01 also preserved ancestor transforms for a relative uniform-miter
    // clip, including the angle/skew of an otherwise rounded unit marker.
    if (marker) {
      const tagged = node.labelDeskArUcoGeometry === "transform";
      const preciseUnit = unitMarker && tagged && (!reexported ||
        [node.width, node.height, node.strokeWidth].some(hasExtraDigits) || (!uniformMiter && transform.some(hasExtraDigits)));
      laterWriter ||= preciseUnit;
      // F04 added the tag even to previously rounded unit markers.
      frames.set(node, tagged && (!unitMarker || preciseUnit) ? "exact" : uniformMiter ? "rounded-size" : "rounded");
    }
    if (type === "group") {
      // A group's own pose does not establish when its local frame was fitted.
      // For example, dragging a handle changes scale without changing that frame.
      frames.set(node, laterWriter ? "exact" : uniformMiter ? "rounded-size" : "rounded");
      // In the parent plane its stroke and transform do contribute. F01 wrote
      // full ancestor transforms only for projecting uniform miter strokes.
      // F02 still rounded ordinary subgroups. Their fitted dimensions take
      // part in the parent layout even when they have no marker descendants.
      if (containsMarker) laterWriter ||= hasExtraDigits(node.strokeWidth) || (!uniformMiter && transform.some(hasExtraDigits));
    }
    return { marker: containsMarker, laterWriter, uniformMiter };
  }
  visit(root, false);
}

function visitLayoutTree(
  object: fabric.BaseFabricObject,
  entry: SerializedNode | undefined,
  visit: (member: fabric.BaseFabricObject, node?: SerializedNode) => void,
) {
  visit(object, entry);
  if (object instanceof fabric.Group) {
    object.getObjects().filter(child => !child.excludeFromExport).forEach((child, i) => visitLayoutTree(child, entry?.objects?.[i], visit));
  }
  if (object.clipPath) visitLayoutTree(object.clipPath, entry?.clipPath, visit);
}

function acceptSavedGeometry(object: fabric.BaseFabricObject, entry?: SerializedNode) {
  if (!entry) return;
  // Font-bearing barcode groups compare authored coordinates. Keep the
  // historical anchor when adopting their newly measured positions.
  const anchor = (fontOffsets.has(object) || fontOffsets.has(entry)) && authoredPosition(entry);
  const previousWidth = entry.width;
  acceptLayoutHistory(object, entry);
  if (anchor) preserveAuthoredPosition(entry, entry, anchor);
  const layout = textboxLayouts.get(entry);
  if (layout && entry.width !== previousWidth) {
    textboxLayouts.set(entry, { frame: layout.frame, measured: entry.width });
  }
}

const hasSymbolSize = (object: fabric.BaseFabricObject) =>
  object instanceof Barcode || object instanceof QRCode || object instanceof ArUcoMarker;

const isEan = (object: fabric.BaseFabricObject) => object instanceof Barcode && object.encoding === "EAN13";

// Fabric file ranges count graphemes across logical lines, excluding line
// breaks. Runtime styles instead use a separate character table per line.
function inlineFontCharacters(text: fabric.FabricText, node?: Pick<SerializedNode, "styles">) {
  if (!Array.isArray(node?.styles) || !node.styles.some(run => typeof run.style?.fontFamily === "string")) return;
  const characters = new Map<number, FontStyle>();
  let offset = 0;
  for (const [line, graphemes] of text._unwrappedTextLines.entries()) {
    for (const [column, style] of Object.entries(text.styles[line] ?? {})) {
      if (typeof style.fontFamily === "string") characters.set(offset + Number(column), style);
    }
    offset += graphemes.length;
  }
  return characters;
}

function snapshotInlineFonts(text: fabric.FabricText, node: Pick<SerializedNode, "styles">, mode: SnapshotMode) {
  const characters = inlineFontCharacters(text, node);
  if (!characters || !node.styles) return;
  const ranges: StyleRange[] = [];
  const historyOrComparison = mode === "history" || mode === "content";
  for (const run of node.styles) {
    if (typeof run.style.fontFamily !== "string") {
      ranges.push(run);
      continue;
    }
    // Fabric combines adjacent styles by visual properties alone. Split a
    // file range if its portable source changes. History tracks each styled
    // character so a later save can update surviving Redo entries individually.
    let previous: StyleRange | undefined;
    let previousKey: string | undefined;
    for (let pos = run.start; pos < run.end; pos++) {
      const live = characters.get(pos);
      const sources = live ? live.labelDeskFontSources : run.style.labelDeskFontSources;
      const key = JSON.stringify(sources);
      if (!historyOrComparison && previous && previousKey === key) {
        previous.end = pos + 1;
        continue;
      }
      const style = { ...run.style };
      if (sources === undefined) delete style.labelDeskFontSources;
      else style.labelDeskFontSources = sources;
      if (historyOrComparison && live) copyFontChoice(live, style);
      previous = { start: pos, end: pos + 1, style };
      previousKey = key;
      ranges.push(previous);
    }
  }
  node.styles = ranges;
}

function recordGeometry(
  object: fabric.BaseFabricObject,
  node: SerializedNode,
  mode: SnapshotMode,
  inFontGroup = false,
  referenceEntry?: SerializedNode,
  inMarkerGroup = false,
  depth = 0,
): boolean {
  if (node.labelDeskDates && depth + 3 > MAX_FABRIC_NESTING) {
    node.labelDeskDates = compactCalendarFields(node.labelDeskDates);
  }
  const fontGroup = (mode === "history" || mode === "content") && object instanceof fabric.Group && treeContains(object, isEan);
  const usesFontLayout = inFontGroup || fontGroup;
  if (object instanceof fabric.FabricText) snapshotInlineFonts(object, node, mode);
  node.left = object.left;
  node.top = object.top;
  const markerGroup = object instanceof fabric.Group && (inMarkerGroup || treeContains(object, member => member instanceof ArUcoMarker));
  // Imported legacy frames have already been repaired. Record the current
  // group coordinate systems so a later file open won't fit them a second time.
  if (markerGroup && mode === "file") node.labelDeskArUcoFrame = true;
  if (object instanceof ArUcoMarker) {
    const shape = roundedMarkerShapes.get(object);
    if (shape !== undefined) {
      if (mode === "history") roundedMarkerShapes.set(node, shape);
      if (mode === "file" && inMarkerGroup && shape === markerShape(object)) delete node.labelDeskArUcoGeometry;
    }
  }
  if (mode === "artwork" || markerGroup) {
    // Keep the full drawing geometry for previews. A marker also inherits
    // every enclosing group's frame and transform when its grid is redrawn.
    for (const key of ["width", "height", "scaleX", "scaleY", "angle", "skewX", "skewY",
      "strokeWidth", "strokeMiterLimit", "opacity"] as const) node[key] = object[key];
  }
  let uniformMiter = object instanceof fabric.Polyline && object.strokeUniform && object.strokeLineJoin === "miter" &&
    !!object.stroke && !!object.strokeWidth;
  // Rounding across a miter threshold can turn a painted tip into a bevel
  // when a file is reopened or its objects are restored from history.
  if ((object instanceof fabric.Rect || object instanceof fabric.Polyline) && object.strokeLineJoin === "miter" &&
    node.strokeMiterLimit !== undefined) node.strokeMiterLimit = object.strokeMiterLimit;
  if (mode === "content" && usesFontLayout) {
    const position = authoredPosition(object);
    node.left = node.top = 0;
    node.fontLayoutPosition = [positionKey(position.x), positionKey(position.y)];
  }
  if (object instanceof fabric.Textbox && (mode === "content" || mode === "history")) {
    const layout = textboxLayout(object, object.width);
    if (mode === "history") {
      // Fabric writes both textbox classes as "Textbox" in files. History
      // must restore the plain legacy editor that created this snapshot.
      if (object.constructor === TouchTextbox) node.type = "textbox";
      const before = textboxLayouts.get(object);
      // Undo must return to the displayed width just before the resize, even
      // if the font which widened that frame has since been removed.
      if (before && before !== layout && referenceEntry && textboxLayouts.get(referenceEntry)?.frame === before.frame) {
        setMeasuredHistoryWidth(referenceEntry, before.measured);
        textboxLayouts.set(referenceEntry, before);
      }
      textboxLayouts.set(object, layout);
      textboxLayouts.set(node, layout);
    } else {
      if (referenceEntry) {
        layout.frame.saved = { measured: object.width, stored: referenceEntry.width };
        textboxLayouts.set(object, layout);
      }
      const saved = layout.frame.saved;
      node.height = 0;
      // The accepted measurement, or a reflow of that same frame, compares
      // against the width actually written. Other authored widths stay exact.
      node.width = saved && (object.width >= saved.measured || node.width === saved.stored)
        ? saved.stored : layout.frame.width;
    }
  }
  if (mode === "history" || mode === "content") {
    const fonts = fontChoiceAtEdit.get(object);
    if (fonts) fontChoiceAtEdit.set(node, fonts);
    if ("fontFamily" in object) fontIdentities.set(node, fontIdentity(object));
  }
  if (mode === "history" && usesFontLayout) {
    const offset = fontOffsets.get(object);
    if (offset) fontOffsets.set(node, offset);
  }
  if (mode === "content" && object instanceof Barcode && object.encoding === "EAN13") {
    node.width = fabric.util.toFixed(object.widthWithoutFontMargins, fabric.config.NUM_FRACTION_DIGITS);
  }

  if (object instanceof fabric.Group && node.objects) {
    if (mode === "history") transferLegacyFrame(object, node);
    const children = object.getObjects().filter(child => !child.excludeFromExport);
    if (mode === "content" && fontGroup) node.width = node.height = 0;
    const nodes = node.objects;
    children.forEach((child, index) => {
      if (recordGeometry(child, nodes[index], mode, usesFontLayout, referenceEntry?.objects?.[index], markerGroup, depth + 1)) uniformMiter = true;
    });
  }
  // Rounding the shared transform of any selection member can separate
  // aligned edges on Undo/Redo. Symbols keep their existing size handling.
  if (mode === "history") {
    for (const key of ["angle", "skewX", "skewY", "strokeWidth"] as const) node[key] = object[key];
    if (usesFontLayout || !hasSymbolSize(object)) {
      for (const key of ["width", "height", "scaleX", "scaleY"] as const) node[key] = object[key];
    }
  }
  if (object.clipPath && node.clipPath) {
    const clipMiter = recordGeometry(object.clipPath, node.clipPath, mode, !object.clipPath.absolutePositioned && usesFontLayout, referenceEntry?.clipPath, markerGroup || inMarkerGroup, depth + 1);
    if (clipMiter && !object.clipPath.absolutePositioned) uniformMiter = true;
  }
  if (uniformMiter) {
    // The scene scale changes the angle between uniform-stroke segments.
    // Rounding even one contributing transform can switch the join on reopen.
    for (const key of ["scaleX", "scaleY", "angle", "skewX", "skewY"] as const) node[key] = object[key];
  }
  return uniformMiter;
}

export class CanvasUtils {
  static textStyleRanges(text: fabric.IText) {
    const { styles } = text.toObject();
    if (!Array.isArray(styles)) return styles;
    const node = { styles };
    snapshotInlineFonts(text, node, "file");
    return node.styles;
  }

  // Accumulate only document movement during the keystroke itself. A font
  // can recenter the group between keys, and selection members can round
  // differently even when the selection box moves by one whole pixel.
  static nudge(target: fabric.FabricObject, dx: number, dy: number, movement: Map<fabric.FabricObject, FontOffset>) {
    const selection = target instanceof fabric.ActiveSelection ? target : undefined;
    const members = selection ? selection.getObjects() : [target];
    const positions = () => members.map(member => authoredPosition(member));
    const before = selection ? readInDocumentPlane(selection, positions) : positions();
    if (target instanceof EditorSelection) target.nudge(dx, dy);
    else target.set({ left: target.left + dx, top: target.top + dy });
    target.setCoords();
    const after = selection ? readInDocumentPlane(selection, positions) : positions();
    members.forEach((member, index) => {
      const prior = movement.get(member);
      const x = (prior?.x ?? 0n) + after[index].x - before[index].x;
      const y = (prior?.y ?? 0n) + after[index].y - before[index].y;
      if (x || y) movement.set(member, { x, y });
      else movement.delete(member);
    });
  }

  // A pointer translation can change only the selected members' positions.
  // Compare their authored coordinates so a font reflow or a round trip
  // leaves an existing Redo branch available, including on touch cancellation.
  static trackSelectionTranslation(selection: fabric.FabricObject): () => boolean {
    if (!(selection instanceof fabric.ActiveSelection)) {
      const start = authoredPosition(selection);
      return () => {
        const end = authoredPosition(selection);
        return start.x !== end.x || start.y !== end.y;
      };
    }
    const positions = readInDocumentPlane(selection, () =>
      new Map(selection.getObjects().map(member => [member, authoredPosition(member)])),
    );
    return () => readInDocumentPlane(selection, () => selection.size() !== positions.size ||
      selection.getObjects().some(member => {
        const start = positions.get(member);
        const end = authoredPosition(member);
        return !start || start.x !== end.x || start.y !== end.y;
      }));
  }

  static visitSavedFontSources(
    canvas: fabric.Canvas, file: FabricJson,
    visit: (target: object, family: string, sources: FontSourceList) => void,
  ) {
    const accept = (target: object, saved: object) => {
      const raw = Reflect.get(target, "fontFamily");
      const sources: unknown = Reflect.get(saved, "labelDeskFontSources");
      const previous: unknown = Reflect.get(target, "labelDeskFontSources");
      if (typeof raw === "string" && Array.isArray(sources) &&
          sources[0] === raw && sources.length > 1 && sources.every((id, i) => typeof id === "string" || (i === sources.length - 1 && isFontSourceGroups(id))) &&
          JSON.stringify(previous) !== JSON.stringify(sources)) {
        visit(target, raw, sources);
      }
    };
    canvas.getObjects().filter(object => !object.excludeFromExport).forEach((object, index) => {
      visitLayoutTree(object, file.objects[index] as SerializedNode, (member, node) => {
        if (!node) return;
        accept(member, node);
        if (!(member instanceof fabric.FabricText)) return;
        const characters = inlineFontCharacters(member, node);
        if (!characters || !node.styles) return;
        for (const run of node.styles) {
          if (!run.style.labelDeskFontSources) continue;
          for (let pos = run.start; pos < run.end; pos++) {
            const live = characters.get(pos);
            if (live) accept(live, run.style);
          }
        }
      });
    });
  }

  /**
   * Serialize top-level canvas coordinates even while an ActiveSelection is active.
   * Fabric stores selected children relative to the temporary selection, so a direct
   * canvas.toJSON() would otherwise corrupt undo, recovery, export, and printing.
   */
  static serializeCanvas(canvas: fabric.Canvas, mode: SnapshotMode = "file", referenceEntry?: FabricJson, savedHistory?: FabricJson): FabricJson {
    const active = canvas.getActiveObject();
    const selected = mode === "history" && active instanceof fabric.ActiveSelection ? new Set(active.getObjects()) : undefined;
    const read = () => {
      const snapshot = canvas.toJSON();
      if (snapshot.objects.length) {
        canvas.getObjects().filter(object => !object.excludeFromExport).forEach((object, index) => {
          const node = snapshot.objects[index];
          if (mode === "history") {
            const id = historyLayerIds.get(object) ?? Symbol();
            historyLayerIds.set(object, id);
            historyLayerIds.set(node, id);
            if (object === active || selected?.has(object)) selectedHistoryLayers.add(node);
          }
          recordGeometry(object, node, mode, false, referenceEntry?.objects[index] as SerializedNode);
          if ((mode === "history" || savedHistory) && treeContains(object, member => member instanceof fabric.Textbox)) {
            if (mode === "history") visitLayoutTree(object, node, (member, entry) => {
              if (entry) captureLayoutHistory(member, entry);
            });
            else visitLayoutTree(object, savedHistory?.objects[index] as SerializedNode, acceptSavedGeometry);
          }
        });
      }
      if (mode === "history") transferColumnHistory(canvas, snapshot as FabricJson, "capture");
      return snapshot as FabricJson;
    };
    return active instanceof fabric.ActiveSelection ? readInDocumentPlane(active, read) : read();
  }

  /**
   * Serialize the current canvas plus detached objects that are about to be
   * added, without touching the live canvas or its selection. The same file
   * snapshot rules (`recordGeometry` and Fabric custom properties) apply to
   * existing and pending layers, so capacity checks match the eventual JSON
   * export byte for byte.
   */
  static serializeCanvasWithObjects(
    canvas: fabric.Canvas,
    extraObjects: readonly fabric.FabricObject[],
    mode: SnapshotMode = "file",
  ): FabricJson {
    const snapshot = this.serializeCanvas(canvas, mode);
    const extras = extraObjects.filter(object => !object.excludeFromExport);
    if (extras.length === 0) return snapshot;
    const nodes = extras.map(object => {
      const node = object.toObject() as SerializedNode;
      if (mode === "history") {
        const id = historyLayerIds.get(object) ?? Symbol();
        historyLayerIds.set(object, id);
        historyLayerIds.set(node, id);
      }
      recordGeometry(object, node, mode, false, undefined);
      return node;
    });
    return { ...snapshot, objects: [...snapshot.objects, ...nodes] } as FabricJson;
  }

  /** Whether the canvas contains text whose face is not available yet. This
   *  is cheap enough to run after an edit and avoids remeasuring a canvas
   *  that already has every needed face. */
  static fontsPendingForCanvas(canvas: fabric.Canvas): boolean {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts?.check) return false;
    const { samples } = canvasFontRequirements(canvas);
    try {
      for (const [declaration, texts] of samples) {
        const text = fontLoadText(texts);
        if (!fonts.check(`16px ${declaration}`, text) ||
            !fonts.check(`bold 16px ${declaration}`, text)) return true;
      }
    } catch {
      // An unusual declaration is left to the load path, which reports the
      // native failure without blocking later text.
      return true;
    }
    return false;
  }

  /**
   * Canvas text does not trigger lazy CSS @font-face loading, so a face used
   * only on the canvas (and not in the page DOM) may never load and its text
   * silently renders with a generic fallback. Explicitly load every family
   * the canvas uses for the characters it draws, then re-measure text with the
   * real metrics.
   */
  static async ensureCanvasFonts(canvas: fabric.Canvas, textOverrides?: CanvasFontTextOverrides): Promise<void> {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts?.load) return;
    const { samples, requested } = canvasFontRequirements(canvas, textOverrides);
    if (samples.size === 0) return;

    const requests: Promise<unknown>[] = [];
    samples.forEach((texts, declaration) => {
      // Load the regular and bold faces; static font packages register
      // each weight as a separate @font-face.
      const text = fontLoadText(texts);
      requests.push(fonts.load(`16px ${declaration}`, text));
      requests.push(fonts.load(`bold 16px ${declaration}`, text));
    });
    await Promise.allSettled(requests);

    if ((canvas as { disposed?: boolean }).disposed) return;
    // The last object using a face may currently exist only in an Undo entry.
    // Consume its invalidation when that identity is next measured, including
    // after history restoration. A replacement document has fresh identities.
    for (const [identity, declarations] of requested) {
      for (const declaration of declarations) identity.completed.add(declaration.toLowerCase());
    }
    const ownsRequest = (object: fabric.BaseFabricObject) => {
      const identity = fontIdentities.get(object);
      const declarations = identity && requested.get(identity);
      return !!declarations && Array.from(objectFontDeclarations(object)).some(family => declarations.has(family));
    };
    if (canvas.getObjects().some(object => treeContains(object, ownsRequest)) &&
      CanvasUtils.refreshFontMetrics(canvas, ownsRequest)) canvas.renderAll();
  }

  static refreshChangedFonts(canvas: fabric.Canvas, changedKeys: Set<string>): void {
    if (!changedKeys.size) return;
    if (CanvasUtils.refreshFontMetrics(canvas, object =>
      Array.from(objectFontDeclarations(object)).some(declaration =>
        cssFontDependencyKeys(declaration).some(key => changedKeys.has(key)),
      ),
    )) canvas.renderAll();
  }

  // Reconcile the stored frames with the objects measured during loading.
  static restoreDocumentLayout(canvas: fabric.Canvas, source?: FabricJson, mode: "file" | "history" = "history"): void {
    CanvasUtils.refreshFontMetrics(canvas, isEan, { source, mode });
    if (mode === "history" && source) {
      canvas.getObjects().forEach((object, index) => {
        const id = historyLayerIds.get(source.objects[index]);
        if (id) historyLayerIds.set(object, id);
      });
    }
  }

  /** Reuse a restored layer's existing identity for transient inspector UI. */
  static historyLayerKey(object: fabric.FabricObject) {
    return historyLayerIds.get(object) ?? object;
  }

  static historySelectionIds(selection: fabric.FabricObject[]) {
    return new Set(selection.map(object => historyLayerIds.get(object)).filter(id => id !== undefined));
  }

  static selectionAfterHistory(previous: fabric.FabricObject[], previousStack: fabric.FabricObject[],
    restored: fabric.FabricObject[], snapshot: FabricJson, selected?: Set<symbol>) {
    const ids = selected ?? this.historySelectionIds(previous);
    const surviving = restored.filter(object => {
      const id = historyLayerIds.get(object);
      return id !== undefined && ids.has(id);
    });
    const selectable = (object: fabric.FabricObject) => object.visible && object.selectable;
    if (selected) return surviving.filter(selectable);
    if (surviving.length && surviving.every(selectable)) return surviving;
    // Hiding or locking a selected layer clears the whole live selection.
    // Replay the selection stored with that edit, including on a later redo.
    const recorded = restored.filter((object, index) => selectable(object) && selectedHistoryLayers.has(snapshot.objects[index]));
    if (previous.length) return recorded;
    const oldLayers = new Set(previousStack.filter(selectable)
      .map(object => historyLayerIds.get(object)));
    // A newly available member restores its entire recorded selection.
    // Otherwise an empty selection stays empty across ordinary geometry edits.
    return recorded.some(object => !oldLayers.has(historyLayerIds.get(object))) ? recorded : [];
  }

  private static refreshFontMetrics(canvas: fabric.Canvas, matches: (object: fabric.BaseFabricObject) => boolean, restored?: RestoredLayout): boolean {
    const selection = canvas.getActiveObject();
    if (selection instanceof fabric.ActiveSelection && selection.getObjects().some(member =>
      treeContains(member, child => child instanceof fabric.Textbox && matches(child)) || (treeContains(member, isEan) && treeContains(member, matches)),
    )) {
      // Reflow in document coordinates so a changed member size does not lose its authored position.
      const members = selection.getObjects().filter(member => treeContains(member, matches));
      try {
        return measureInDocumentPlane(selection, members, () => this.measureFontMetrics(canvas, matches, restored));
      } finally {
        // A live control calculates further movements in its original bounds.
        // Members are already measured; only the control box waits for release.
        if (selection instanceof EditorSelection) selection.refitAfterMeasurement(canvas._currentTransform?.target === selection);
        else selection.triggerLayout();
        canvas.renderAll();
      }
    }
    return this.measureFontMetrics(canvas, matches, restored);
  }

  private static measureFontMetrics(canvas: fabric.Canvas, matches: (object: fabric.BaseFabricObject) => boolean, restored?: RestoredLayout): boolean {
    // A nested group's layout can also recenter its ancestors. Capture the
    // whole affected tree before the first layout runs.
    const before = new Map<fabric.BaseFabricObject, FontOffset>();
    const capture = (object: fabric.BaseFabricObject, node?: SerializedNode) => {
      const reference = node && fontOffsets.get(node);
      if (reference) fontOffsets.set(object, reference);
      before.set(object, authoredPosition(object));
      if (object instanceof fabric.Group) {
        object.getObjects().forEach((child, i) => capture(child, node?.objects?.[i]));
      }
      if (object.clipPath) capture(object.clipPath, node?.clipPath);
    };
    canvas.getObjects().forEach((object, i) => {
      if (treeContains(object, isEan)) capture(object, restored?.source?.objects[i] as SerializedNode);
    });
    // Font-bearing EAN trees have exact history dimensions; file snapshots can be rounded.
    const sameSize = (live: number, saved: number, rounded: boolean) => live === saved ||
      (rounded && fabric.util.toFixed(live, fabric.config.NUM_FRACTION_DIGITS) === saved);
    const markerFrames = new Map<SerializedNode, MarkerPrecision>();
    const clearedFamilies = new Set<string>();
    const refresh = (object: fabric.BaseFabricObject, snapshot?: SerializedNode, markerTree = false): { redraw: boolean; boundsChanged: boolean; legacyFrame: boolean } => {
      if (snapshot && object instanceof ArUcoMarker) {
        const shape = restored?.mode === "file" && object.group && snapshot.labelDeskArUcoGeometry !== "transform"
          ? markerShape(object) : roundedMarkerShapes.get(snapshot);
        if (shape !== undefined) roundedMarkerShapes.set(object, shape);
      }
      const identity = snapshot && fontIdentities.get(snapshot);
      if (identity) fontIdentities.set(object, identity);
      if (identity && object instanceof fabric.FabricText && snapshot?.styles) {
        const characters = inlineFontCharacters(object, snapshot);
        if (characters) {
          for (const run of snapshot.styles) {
            const live = characters.get(run.start);
            const id = fontIdentities.get(run.style);
            if (!id || !live) continue;
            fontIdentities.set(live, id);
            const edit = fontChoiceAtEdit.get(run.style);
            if (edit) fontChoiceAtEdit.set(live, edit);
          }
        }
      }
      const choice = snapshot && fontChoiceAtEdit.get(snapshot);
      if (choice) fontChoiceAtEdit.set(object, choice);
      const left = snapshot?.left ?? object.left;
      const top = snapshot?.top ?? object.top;
      const width = snapshot?.width ?? object.width;
      const height = snapshot?.height ?? object.height;
      // A textbox can restore its saved height after Fabric wraps the text.
      // Measure it before deciding whether its parent needs to reflow.
      const measureText = matches(object) || (snapshot !== undefined && object instanceof fabric.FabricText);
      const clip = object.clipPath && refresh(object.clipPath, snapshot?.clipPath, markerTree);
      let redraw = measureText || !!clip?.redraw;
      let needsLayout = false;
      let legacyFrame = false;
      if (object instanceof fabric.Group) {
        const fromHistory = !!snapshot && transferLegacyFrame(snapshot, object);
        const maskLayout = object.layoutManager.strategy instanceof fabric.ClipPathLayout;
        needsLayout = !!clip?.boundsChanged && maskLayout;
        legacyFrame = hasLegacyFrame(object) || (!!snapshot && (!snapshot.width || !snapshot.height)) || (!!clip?.legacyFrame && maskLayout);
        object.getObjects().forEach((child, index) => {
          const result = refresh(child, snapshot?.objects?.[index], markerTree);
          redraw ||= result.redraw;
          needsLayout ||= result.boundsChanged;
          legacyFrame ||= result.legacyFrame;
        });
        const recover = legacyFrame && !!snapshot && !fromHistory;
        if (recover || (needsLayout && (legacyFrame || maskLayout))) {
          restoreGroupFrame(object, snapshot ?? object, legacyFrame);
          redraw = true;
        } else if (needsLayout) {
          object.triggerLayout({ bubbles: false });
        } else if (snapshot && restored?.mode === "file") {
          const result = restoreFileGroupFrame(object, snapshot, markerTree ? (child, index) => {
            const saved = snapshot.objects?.[index];
            if (!saved) return;
            const precision = markerFrames.get(saved);
            if (precision) return { precision, retagged: child instanceof ArUcoMarker &&
              precision !== "exact" && saved.labelDeskArUcoGeometry === "transform" };
          } : undefined, markerTree && markerFrames.get(snapshot) !== "exact");
          legacyFrame = result.legacyFrame;
          redraw ||= result.redraw;
        }
      }
      const pending = measureText && fontIdentities.get(object)?.completed;
      if (pending && pending.size) {
        for (const family of pending) {
          if (clearedFamilies.has(family)) continue;
          for (const cached of fabric.cache.charWidthsCache.keys()) {
            if (fabricFontFamilyCss(cached).toLowerCase() === family) fabric.cache.clearFontCache(cached);
          }
          clearedFamilies.add(family);
        }
        pending.clear();
      }
      if (measureText && object instanceof fabric.FabricText) {
        // Decoding can already widen the textbox, including when a library
        // label opens with its font active. The input frame predates that layout.
        const layout = object instanceof fabric.Textbox
          ? textboxLayout(snapshot ?? object, snapshot?.width ?? object.width)
          : undefined;
        object.initDimensions();
        if (layout) textboxLayouts.set(object, { frame: layout.frame, measured: object.width });
      }
      if (measureText && object instanceof Barcode) object.refreshFontMetrics(canvas.getContext());

      // Both attachment and this explicit measurement can change geometry.
      // A new face with identical metrics still needs to be painted.
      const rounded = !!snapshot && (restored?.mode === "file" || !before.has(object));
      // An EAN acquires its font margins on attachment. When an older file
      // omitted its measured width, the current width alone cannot detect it.
      const unknownBarcodeWidth = !!snapshot && snapshot.width == null && isEan(object);
      const boundsChanged = (measureText || needsLayout) && (
        unknownBarcodeWidth || (!!restored && !snapshot) || !sameSize(object.width, width, rounded) || !sameSize(object.height, height, rounded) ||
        object.left !== left || object.top !== top
      );
      redraw ||= boundsChanged;
      if (redraw) {
        object.dirty = true;
        object.setCoords();
      }
      return { redraw, boundsChanged, legacyFrame };
    };
    // A group layout can shift siblings after their own font measurement.
    // Record the whole affected tree across that synchronous operation.
    const afterLayout: (() => void)[] = [];
    let redraw = false;
    for (const [index, object] of canvas.getObjects().entries()) {
      const entry = restored?.source?.objects[index] as SerializedNode;
      if (treeContains(object, member =>
        (member instanceof fabric.Textbox && (!!restored || matches(member))) ||
        (member instanceof fabric.IText && member.isEditing),
      )) {
        visitLayoutTree(object, entry, (member, node) => afterLayout.push(measureLayoutHistory(member, node)));
      }
      const markerTree = restored?.mode === "file" && !!entry && treeContains(object, child => child instanceof ArUcoMarker);
      if (markerTree) readMarkerFramePrecision(entry, markerFrames);
      if (refresh(object, entry, markerTree).redraw) redraw = true;
    }
    for (const [object, position] of before) {
      preserveAuthoredPosition(object, object, position);
    }
    afterLayout.forEach(finish => finish());
    return redraw;
  }

  static equalSpacingFillText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, printWidth: number) {
    // calculate every character width, and spacing
    const widths = [];
    for (let i = 0; i < text.length; i++) {
      const char = text.charAt(i);
      const metrics = ctx.measureText(char);
      widths.push(metrics.width);
    }
    const totalWidth = widths.reduce((a, b) => a + b, 0);
    const spacing = (printWidth - totalWidth) / (text.length - 1);

    // print every character with calculated spacing
    let offset = 0;
    for (let i = 0; i < text.length; i++) {
      const char = text.charAt(i);
      ctx.fillText(char, x + offset, y);
      offset += widths[i] + spacing;
    }
  }

  static fixFabricObjectScale(obj: fabric.FabricObject) {
    // Rectangles keep the width/height/scale relation Fabric serialized: the
    // saved stroke is measured in that same local plane, so folding the scale
    // into rounded integers would shrink the geometry and change the pen.
    // Only the symbols with their own legacy size migration are normalized.
    if (hasSymbolSize(obj)) {
      const scaleX = obj.scaleX ?? 1;
      const scaleY = obj.scaleY ?? 1;
      // A relative mask lives in the same local plane as the folded shape.
      // Keep it over the same pixels instead of leaving it at the old scale.
      if (obj.clipPath && !obj.clipPath.absolutePositioned && (scaleX !== 1 || scaleY !== 1)) {
        fabric.util.applyTransformToObject(
          obj.clipPath,
          fabric.util.multiplyTransformMatrices(
            [scaleX, 0, 0, scaleY, 0, 0],
            obj.clipPath.calcOwnMatrix(),
          ),
        );
      }
      obj.set({
        width: Math.round(obj.width * scaleX),
        height: Math.round(obj.height * scaleY),
        scaleX: 1,
        scaleY: 1,
      });

      if (obj instanceof QRCode || obj instanceof ArUcoMarker) {
        const qrMin = 42;
        const size = Math.max(obj.width + (obj.width % 2), qrMin);
        obj.set({
          width: size,
          height: size,
        });
      }
    }
  }

  static fitObjectIntoCanvas(canvas: fabric.Canvas, obj: fabric.FabricObject, xMargin: number, yMarin: number) {
    const widthRatio = canvas.width / (obj.width + xMargin * 2);
    const heightRatio = canvas.height / (obj.height + yMarin * 2);
    const scaleFactor = Math.min(widthRatio, heightRatio);
    obj.set({ left: xMargin, top: yMarin });
    obj.scale(scaleFactor);
    canvas.centerObjectV(obj);
    canvas.centerObjectH(obj);
  }

  static renderError(ctx: CanvasRenderingContext2D, width: number, height: number): void {
      ctx.save();
      ctx.fillStyle = "black";
      ctx.translate(-width / 2, -height / 2); // make top-left origin
      ctx.translate(-0.5, -0.5); // blurry rendering fix
      ctx.fillRect(0, 0, width + 1, height + 1);
      ctx.restore();
      
      ctx.save();
      ctx.fillStyle = "white";
      ctx.textAlign = "center";
      ctx.font = `16px ${OBJECT_DEFAULTS_TEXT.fontFamily}`;
      ctx.fillText("ERR", 0, 0);
      ctx.restore();
    }
}
