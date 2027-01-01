import { controlIcons } from "$/icons/hugeicons";
import { isObjectLocked } from "$/utils/layer_utils";
import * as fabric from "fabric";
import { TouchTextbox } from "./textbox-ext";
import { EditorSelection } from "./editor_selection";
import { DEFAULT_LABEL_PROPS, GRID_SIZE } from "$/defaults";
import type { LabelProps } from "$/types";
import { paintPreprint, paperRadius, preprintSize, tracePreprintBody, type PaperArt, type Preprint } from "$/utils/preprint";
import { findSmartSnap, insetBounds, SAFE_AREA_INSET_RATIO, SAFE_AREA_MAX_INSET_MM, type EditorBounds } from "$/utils/editor_layout";
import { labelRasterError, MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
import { effectiveTailLength, resolvedTailPosition } from "$/utils/label_geometry";
import { turnLinkedBarEdges } from "$/utils/label_content_rotation";
import { refreshDash } from "$/utils/vector_shape";
import { outputScaleFromTransform, prepareImageToneForObjects } from "$/utils/image_edit";
import type { PaperFitShape, PaperTableRect, PaperTableSelectionKind } from "$/utils/paper_table";
import { TABLE_OVERLAY_HEADER_PX } from "$/utils/table_editor";
import type PaperTable from "./paper_table";
import { readPdfPageMeta } from "$/utils/pdf_output";
import {
  cornerScaleCursor,
  ROTATION_CURSOR,
  ROTATION_HANDLE_MARGIN,
} from "$/fabric-object/selection_controls";

export type TableEditorOverlay = {
  table: PaperTable;
  rect: PaperTableRect;
  kind: PaperTableSelectionKind;
};

// Canvas2D needs resolved colours. Mirror the I7 tokens without a style
// lookup on each repaint. Object selection handles keep their R14 colours.
const TABLE_GUIDES = {
  value: "#f9fbfe",
  active: "#e1edfd",
  edge: "#9eb2ca",
  text: "#19293f",
  selectedText: "#0f52ae",
  focus: "#185ec8",
} as const;

type CanvasSize = { width: number; height: number };
// The editor can follow the stock outline without drawing into an output bitmap.
type PaperBrush = Pick<CanvasRenderingContext2D, "beginPath" | "fillStyle" | "fill" | "rect" | "arc"> & {
  roundRect(x: number, y: number, width: number, height: number, radius: number): void;
};
type EditorMargins = { left: number; top: number; right: number; bottom: number };
type ViewportHost = {
  stage: HTMLElement;
  area: HTMLElement;
  width: number;
  height: number;
  margin: number;
};
type ViewportHostMetrics = { width: number; height: number; margin: number };

/** Whether Fabric would shrink this object's own cache bitmap below display density. */
const cacheIsCapped = (object: fabric.FabricObject): boolean =>
  object._limitCacheSize(object._getCacheCanvasDimensions()).capped === true;

const isPainted = (object: fabric.FabricObject): boolean =>
  object.visible && object.opacity !== 0;

const isEditorText = (object: fabric.FabricObject): object is TouchTextbox =>
  object instanceof TouchTextbox;

/** Only ordinary groups whose full tree is editor text are in scope. */
const isPureTextGroup = (group: fabric.Group): boolean => {
  if (group instanceof fabric.ActiveSelection) return false;
  const children = group.getObjects();
  return children.length > 0 && children.every(child =>
    isEditorText(child) || (child instanceof fabric.Group && isPureTextGroup(child)));
};

/** Any cache or compositing property that relies on Fabric's original isolated draw. */
const reliesOnOriginalComposite = (object: fabric.FabricObject): boolean =>
  !!object.clipPath ||
  object.needsItsOwnCache() ||
  !!object.shadow ||
  object.opacity !== 1 ||
  !!object.backgroundColor ||
  (object.globalCompositeOperation ?? "source-over") !== "source-over";

/** Only direct-draw a pure text tree when every node is equivalent without its cache. */
const pureTextTreeCanDrawDirectly = (group: fabric.Group): boolean =>
  !reliesOnOriginalComposite(group) &&
  group.getObjects().every(child =>
    isEditorText(child)
      ? !reliesOnOriginalComposite(child)
      : child instanceof fabric.Group &&
        isPureTextGroup(child) &&
        pureTextTreeCanDrawDirectly(child));

/** Only drop a group cache when its composite effect is equivalent without it. */
const groupCanDropCache = (group: fabric.Group): boolean =>
  !reliesOnOriginalComposite(group);

/** Mirror Fabric's optional group cache decision for a pure text group. */
const groupUsesOptionalCache = (group: fabric.Group): boolean =>
  group.objectCaching && !group.getObjects().some(child => child.willDrawShadow());

const prepareEditorTextClarity = (objects: fabric.FabricObject[]): (() => void) => {
  const targets = new Set<fabric.FabricObject>();
  const visit = (object: fabric.FabricObject) => {
    if (!isPainted(object)) return;
    if (isEditorText(object)) {
      // Special composition and required caches keep Fabric's normal path.
      if (reliesOnOriginalComposite(object)) return;
      if (object.objectCaching && cacheIsCapped(object)) targets.add(object);
      return;
    }
    if (!(object instanceof fabric.Group)) return;
    // Mixed groups and pure text trees with any descendant that relies on
    // its original cache/compositing keep their entire original path,
    // including every descendant's cache state.
    if (!isPureTextGroup(object) || !pureTextTreeCanDrawDirectly(object)) return;
    if (!groupUsesOptionalCache(object)) {
      object.getObjects().forEach(visit);
      return;
    }
    if (!cacheIsCapped(object) || !groupCanDropCache(object)) return;
    targets.add(object);
    object.getObjects().forEach(visit);
  };
  objects.forEach(visit);
  const original = [...targets].map(object => [object, object.objectCaching] as const);
  try {
    for (const [object] of original) object.objectCaching = false;
  } catch (error) {
    for (let index = original.length - 1; index >= 0; index--) {
      const [object, value] = original[index];
      object.objectCaching = value;
    }
    throw error;
  }
  return () => {
    for (const [object, value] of original) object.objectCaching = value;
  };
};

/** Editor margins and display zoom affect only these two display buffers. */
class LabelCanvasDOMManager extends fabric.CanvasDOMManager {
  override setDimensions({ width, height }: CanvasSize, scale: number) {
    // Fabric first assigns unscaled dimensions, even for a downsampled view.
    // Assign the bounded backing dimensions directly and keep its CSS/scene coordinates.
    const bufferWidth = Math.max(1, Math.trunc(width * scale));
    const bufferHeight = Math.max(1, Math.trunc(height * scale));
    for (const { el, ctx } of [this.lower, this.upper]) {
      // During a tall-to-wide resize the new width and the previous height
      // must not coexist in the same buffer.
      if (bufferWidth * el.height > MAX_IMAGE_PIXELS) el.height = 1;
      el.width = bufferWidth;
      el.height = bufferHeight;
      if (scale !== 1) ctx.scale(scale, scale);
    }
  }

  override cleanupDOM(size: CanvasSize) {
    // Fabric restores logical dimensions here, which include the editor margin.
    super.cleanupDOM(labelRasterError(size.width, size.height)
      ? { width: this.lower.el.width, height: this.lower.el.height }
      : size);
  }
}

// Legacy circles use the original document height, even on rectangular stock.
// A quarter turn moves that diameter onto the other canvas axis.
const circleRadius = (width: number, height: number, turns: LabelProps["paperTurns"]) =>
  (turns === 1 || turns === 3 ? width : height) / 2;

type LabelBounds = {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  width: number;
  height: number;
};
type FoldSegment = { start: number; end: number };
type FoldInfo = {
  axis: "vertical" | "horizontal" | "none";
  points: number[];
  segments: FoldSegment[];
};
type MirrorInfo = { pos: fabric.Point; flip: boolean };

const isIdentity = (matrix: fabric.TMat2D) =>
  matrix.every((value, index) => Math.abs(value - fabric.iMatrix[index]) < 1e-9);

/**
 * Keep a mirrored clone's cached clip layers equivalent to the source's.
 *
 * Fabric's createClipPathLayer draws every mask into the cache root of the
 * content object, in this order: replay the ancestor masks, apply the direct
 * owner's inverse only when the current mask is absolute, then the mask
 * itself. An absolute mask is therefore written in document coordinates and
 * must be carried with the clone; a relative mask is written in its owner's
 * plane and is carried by that owner. Nested levels are not independent: an
 * inner absolute mask cancels its owner, while a relative mask below a moved
 * absolute parent stays in the parent's plane, which moved too. Rather than
 * assuming one document transform for every mask, replay the old and new
 * bases level by level and give each clone mask the transform that restores
 * the source's cache-root composition.
 *
 * Content objects inside a group are visited as content (their direct owner
 * matrix includes the group); a mask that owns another mask is visited as a
 * clip layer. The two must not share the same base. A group used as a mask is
 * still drawn member by member, so those members are content: each is cached
 * on its own and its clip chain starts from that member's cache root.
 */
const followClips = (
  source: fabric.BaseFabricObject,
  clone: fabric.BaseFabricObject,
  sourceBase: fabric.TMat2D = fabric.iMatrix,
  cloneBase: fabric.TMat2D = fabric.iMatrix,
): void => {
  const sourceClip = source.clipPath;
  const cloneClip = clone.clipPath;
  if (!sourceClip || !cloneClip) return;
  const sourcePre = sourceClip.absolutePositioned
    ? fabric.util.multiplyTransformMatrices(
      sourceBase,
      fabric.util.invertTransform(source.calcTransformMatrix()),
    )
    : sourceBase;
  const clonePre = cloneClip.absolutePositioned
    ? fabric.util.multiplyTransformMatrices(
      cloneBase,
      fabric.util.invertTransform(clone.calcTransformMatrix()),
    )
    : cloneBase;
  // createClipPathLayer evaluates clonePre * mask. Solve that for the mask
  // matrix that reproduces the source's cache-root layer.
  const desired = fabric.util.multiplyTransformMatrices(sourcePre, sourceClip.calcOwnMatrix());
  const own = cloneClip.calcOwnMatrix();
  const target = fabric.util.multiplyTransformMatrices(fabric.util.invertTransform(clonePre), desired);
  const delta = fabric.util.multiplyTransformMatrices(target, fabric.util.invertTransform(own));
  if (!isIdentity(delta)) {
    fabric.util.addTransformToObject(cloneClip, delta);
  }
  cloneClip.setCoords();
  followClips(
    sourceClip,
    cloneClip,
    fabric.util.multiplyTransformMatrices(sourceBase, sourceClip.calcOwnMatrix()),
    fabric.util.multiplyTransformMatrices(cloneBase, cloneClip.calcOwnMatrix()),
  );
  // Fabric draws a mask group's members as regular objects, and every object
  // with its own clipPath is rendered through its own cache. Follow those
  // members from their own cache root instead of the enclosing mask layer.
  if (sourceClip instanceof fabric.Group && cloneClip instanceof fabric.Group) {
    const members = sourceClip.getObjects();
    const clones = cloneClip.getObjects();
    for (let index = 0; index < Math.min(members.length, clones.length); index++) {
      followContentClips(members[index], clones[index]);
    }
  }
};

const followContentClips = (source: fabric.BaseFabricObject, clone: fabric.BaseFabricObject): void => {
  followClips(source, clone);
  if (source instanceof fabric.Group && clone instanceof fabric.Group) {
    const children = source.getObjects();
    const clones = clone.getObjects();
    for (let index = 0; index < Math.min(children.length, clones.length); index++) {
      followContentClips(children[index], clones[index]);
    }
  }
};

/** A paired layer projects onto the other face of this stock only.
 * Keep the placement rule independent of a mounted editing canvas. */
function hasCablePair(label: LabelProps, object: object) {
  return "labelDeskCablePair" in object && object.labelDeskCablePair === true &&
    !!label.preprint?.cable && (label.mirror ?? "none") === "none";
}

/** Render a linked placement immediately above its own source, so later
 * independent layers stay on top on both faces. The whole scene transform
 * also carries nested masks. No extra object enters the editable stack. */
export function renderCablePlacement(
  ctx: CanvasRenderingContext2D, object: fabric.FabricObject, width: number, height: number,
) {
  ctx.save();
  try {
    ctx.transform(-1, 0, 0, -1, width, height);
    object.render(ctx);
  } finally { ctx.restore(); }
}

export class CustomCanvas extends fabric.Canvas {
  private lockedOverlay: fabric.FabricObject[] = [];
  private readonly editorDisplay: boolean;
  private paintingEditor = false;

  /** Includes nested group/mask drawing, but never an offscreen export or print. */
  get isPaintingEditor() { return this.paintingEditor; }

  /** Replaced by the editor after resolving the current document's dates. */
  editorQrDates: ReadonlyMap<fabric.FabricObject, string> = new Map();

  private labelProps: LabelProps = DEFAULT_LABEL_PROPS;
  private readonly SEPARATOR_LINE_WIDTH = 2;
  private paperArt?: PaperArt;
  private showPreprint = true;
  private thumbnailContext?: CanvasRenderingContext2D;
  private readonly TAIL_WIDTH = 40;
  private readonly GRAY = "#CFCFCF";
  private readonly MIRROR_GHOST_COLOR = "rgba(0, 0, 0, 0.3)";
  private customBackground: boolean | "transparent" = true;
  private highlightMirror: boolean = true;
  private renderActiveObjectCount: number | undefined;
  private gridEnabled: boolean = false;
  private gridSnap: boolean = false;
  private safeAreaVisible: boolean = false;
  private smartSnap: boolean = false;
  private smartGuideX?: number;
  private smartGuideY?: number;
  private virtualZoomRatio: number = 1;
  private minimumVirtualZoom = 0.25;
  /** Configured margin around the label, in label pixels (0 on print canvases). */
  private editorPaddingBase: number = 0;
  /** Effective display margin, topped up at low zoom so fixed handles fit. */
  private editorPadding: number = 0;
  /** Per-side editing margins when the real editor viewport is measurable. */
  private workArea: EditorMargins | null = null;
  private workAreaHost: ViewportHostMetrics | null = null;
  /** Subpixel scroll correction applied with CSS translate. */
  private viewportOffsetX: number = 0;
  private viewportOffsetY: number = 0;
  private imageToneStrict: boolean = false;
  private labelWidth: number;
  private labelHeight: number;
  private touchText?: TouchTextbox;
  private tableOverlay: TableEditorOverlay | null = null;
  /** Paged PDF documents show only this logical page background in the editor. */
  private pdfActivePageId: string | null = null;
  onZoomChange?: (zoom: number) => void;

  constructor(
    el?: string | HTMLCanvasElement,
    options?: fabric.TOptions<fabric.CanvasOptions>,
  ) {
    if (options?.width !== undefined && options.height !== undefined) {
      const error = labelRasterError(options.width, options.height);
      if (error) throw new Error(error);
    }
    super(el, options);
    this.editorDisplay = el !== undefined;
    this.labelWidth = this.width ?? 1;
    this.labelHeight = this.height ?? 1;
    this.setupZoomAndPan();
    this.preserveObjectStacking = true;

    this.on("mouse:down", ({ e, target, subTargets }) => {
      if (e.type === "touchstart") {
        this.touchText = target instanceof TouchTextbox ? target : subTargets?.find(object => object instanceof TouchTextbox);
      }
    });

    this.on("before:transform", ({ transform }) => {
      if (transform.target instanceof EditorSelection) transform.target.beginPointerDrag(transform);
    });

    // Snap movement to the optional grid, safe area and nearby objects.
    this.on("object:moving", (e) => {
      const target = e.target;
      if (!target) return;
      if (this.gridSnap) {
        target.set({
          left: Math.round((target.left ?? 0) / GRID_SIZE) * GRID_SIZE,
          top: Math.round((target.top ?? 0) / GRID_SIZE) * GRID_SIZE,
        });
        target.setCoords();
      }

      this.smartGuideX = undefined;
      this.smartGuideY = undefined;
      if (this.smartSnap) {
        // Fabric's drag handler sets left/top and fires object:moving before
        // Canvas._performTransformAction refreshes aCoords. Measure the
        // current position here instead of the previous frame's bounding rect.
        target.setCoords();
        const movingObjects = new Set(
          target instanceof fabric.ActiveSelection ? target.getObjects() : [target],
        );
        const targets: EditorBounds[] = [
          this.getSafeAreaBounds(),
          ...this.getObjects()
            .filter((object) => !movingObjects.has(object) && object.visible)
            .map((object) => object.getBoundingRect()),
        ];
        const snap = findSmartSnap(target.getBoundingRect(), targets, 4 / this.virtualZoomRatio);
        if (snap.dx || snap.dy) {
          const position = target.getXY();
          target.setXY(new fabric.Point(position.x + snap.dx, position.y + snap.dy));
          target.setCoords();
        }
        this.smartGuideX = snap.guideX;
        this.smartGuideY = snap.guideY;
      }
      this.requestRenderAll();
    });
    const clearSmartGuides = () => {
      if (this.smartGuideX === undefined && this.smartGuideY === undefined) return;
      this.smartGuideX = undefined;
      this.smartGuideY = undefined;
      this.requestRenderAll();
    };
    this.on("object:scaling", ({ target }) => refreshDash(target));
    this.on("object:modified", clearSmartGuides);
    this.on("mouse:up", clearSmartGuides);
  }

  protected override initElements(el?: string | HTMLCanvasElement) {
    this.elements = new LabelCanvasDOMManager(el, {
      allowTouchScrolling: this.allowTouchScrolling,
      containerClass: this.containerClass,
    });
    this._createCacheCanvas();
  }

  private mouseOwnsTextGesture() {
    const target = this._currentTransform?.target;
    return this.mainTouchId === undefined && target instanceof fabric.IText && target.isEditing;
  }

  override _onTouchStart(event: TouchEvent) {
    // Fabric assigns mainTouchId even when an existing mouse transform makes
    // it skip this press. Leave the mouse listeners and history hold intact.
    if (this.mouseOwnsTextGesture()) {
      event.preventDefault();
      return;
    }
    super._onTouchStart(event);
  }

  override _onTouchEnd(event: TouchEvent) {
    this.finishOwnedTouch(event);
  }

  // Fabric registers touchend itself. App also calls this for touchcancel so
  // both terminal events settle the same contact before the next edit.
  finishOwnedTouch(event: TouchEvent): boolean {
    if (this.mainTouchId === undefined) return false;
    const owner = Array.from(event.changedTouches).find(touch => touch.identifier === this.mainTouchId);
    if (!owner) return false;

    if (event.touches.length === 0 && event.changedTouches[0] === owner) {
      super._onTouchEnd(event);
    } else {
      // Fabric 7.4 uses touches.length for teardown and changedTouches[0] for
      // hit testing. Scope those lists to the object gesture. Leave the original
      // DOM target, modifiers and event methods available to Fabric controls.
      const contacts = new TouchEvent(event.type, { changedTouches: [owner] });
      const gestureEnd = new Proxy(contacts, {
        get(scoped, key) {
          if (key === "touches" || key === "targetTouches" || key === "changedTouches") return scoped[key];
          if (key === "target") return owner.target;
          const value = Reflect.get(event, key, event);
          return typeof value === "function" ? value.bind(event) : value;
        },
      });
      super._onTouchEnd(gestureEnd);
    }
    this.touchText = undefined;
    // Native dragend will emit mouse:up and release its own history hold.
    return !this._currentTransform;
  }

  override _performTransformAction(
    event: fabric.TPointerEvent,
    transform: fabric.Transform,
    pointer: fabric.Point,
  ) {
    super._performTransformAction(event, transform, pointer);
    // Fabric's snapAngles can assign -0 when a drag lands on 0 degrees.
    if (Object.is(transform.target.angle, -0)) transform.target.angle = 0;
  }

  override _setCursorFromEvent(event: fabric.TPointerEvent, target?: fabric.FabricObject) {
    if (!target) {
      this.setCursor(this.defaultCursor);
      return;
    }
    let hoverCursor = target.hoverCursor || this.hoverCursor;
    const activeSelection = this._activeObject instanceof fabric.ActiveSelection ? this._activeObject : null;
    const corner = (!activeSelection || target.group !== activeSelection) &&
      target.findControl(this.getViewportPoint(event));
    if (!corner) {
      const subTargetCheck = (target as fabric.FabricObject & { subTargetCheck?: boolean }).subTargetCheck;
      if (subTargetCheck) {
        const { subTargets } = this.findTarget(event);
        subTargets.concat().reverse().forEach((subTarget) => {
          hoverCursor = subTarget.hoverCursor || hoverCursor;
        });
      }
      this.setCursor(hoverCursor);
      return;
    }
    const { key, control, coord } = corner;
    if (key === "mtr" || control.actionName === "rotate") {
      const baseCursor = control.cursorStyleHandler(event, control, target, coord);
      this.setCursor(baseCursor === "not-allowed" ? baseCursor : ROTATION_CURSOR);
    } else {
      const baseCursor = control.cursorStyleHandler(event, control, target, coord);
      this.setCursor(
        control.cursorStyleHandler === fabric.controlsUtils.scaleCursorStyleHandler
          ? cornerScaleCursor(baseCursor, key, target)
          : baseCursor,
      );
    }
  }

  override _finalizeCurrentTransform(event?: fabric.TPointerEvent) {
    const transform = this._currentTransform;
    if (transform?.target && Object.is(transform.target.angle, -0)) transform.target.angle = 0;
    if (transform?.target instanceof EditorSelection) {
      transform.target.finishPointerDrag();
      transform.target.finishFontLayout();
    }
    super._finalizeCurrentTransform(event);
  }

  private beforeMarquee?: fabric.FabricObject[];

  override __onMouseDown(event: fabric.TPointerEvent) {
    // Fabric clears the previous selection before it starts a marquee.
    const previous = this.getActiveObjects();
    super.__onMouseDown(event);
    this.beforeMarquee = this._groupSelector ? previous : undefined;
  }

  /** Fabric starts a marquee even on a click. Allow small mouse jitter at any zoom. */
  hasDraggedMarquee() {
    const box = this._groupSelector;
    return !!box && Math.hypot(box.deltaX, box.deltaY) * this.getVirtualZoom() > 4;
  }

  cancelMarquee() {
    if (!this._groupSelector || !this.beforeMarquee) return;
    const previous = this.beforeMarquee;
    this._groupSelector = null;
    this.beforeMarquee = undefined;
    this.renderTop();
    return previous.filter(object => this.contains(object));
  }

  override __onMouseUp(event: fabric.TPointerEvent) {
    this.beforeMarquee = undefined;
    this.pairGesture = undefined;
    if (event.type !== "touchcancel") return super.__onMouseUp(event);
    // No click or control activation on cancel. Preserve any transform that
    // already changed geometry via Fabric's normal object:modified event.
    if (this.touchText?.hasNativeTextDrag) return;
    this.touchText?.cancelTouchSelection(event);
    if (this._currentTransform) this.endCurrentTransform(event);
    this._groupSelector = null;
    this.requestRenderAll();
  }

  private setupZoomAndPan() {
    const container = this.getElement().parentElement;
    if (!container) return;

    const canvasTouches = (event: TouchEvent) =>
      Array.from(event.touches).filter(touch => touch.target instanceof Node && container.contains(touch.target));

    let initialPinchDistance: number | undefined;
    let initialZoom = 1;
    let lastMidPoint = { x: 0, y: 0 };

    container.addEventListener(
        "touchstart",
        (e: TouchEvent) => {
          const touches = canvasTouches(e);
          if (touches.length === 2) {
            if (this.mouseOwnsTextGesture()) {
              initialPinchDistance = undefined;
              return;
            }
            this.selection = false;
            this.discardActiveObject();

            const touch1 = touches[0];
            const touch2 = touches[1];

            initialPinchDistance = Math.hypot(
                touch1.clientX - touch2.clientX,
                touch1.clientY - touch2.clientY,
            );
            initialZoom = this.getVirtualZoom();

            lastMidPoint = {
              x: (touch1.clientX + touch2.clientX) / 2,
              y: (touch1.clientY + touch2.clientY) / 2,
            };
          }
        },
        { passive: false },
    );

    container.addEventListener(
        "touchmove",
        (e: TouchEvent) => {
          const touches = canvasTouches(e);
          if (touches.length === 2 && initialPinchDistance !== undefined) {
            e.preventDefault();

            const touch1 = touches[0];
            const touch2 = touches[1];

            const currentPinchDistance = Math.hypot(
                touch1.clientX - touch2.clientX,
                touch1.clientY - touch2.clientY,
            );
            const currentMidPoint = {
              x: (touch1.clientX + touch2.clientX) / 2,
              y: (touch1.clientY + touch2.clientY) / 2,
            };
            const scale = initialPinchDistance > 0
              ? currentPinchDistance / initialPinchDistance * initialZoom
              : this.virtualZoomRatio;
            const zoom = Number.isFinite(scale) && scale > 0 && Math.abs(scale - this.virtualZoomRatio) > 0.02
              ? scale : this.virtualZoomRatio;
            const dx = currentMidPoint.x - lastMidPoint.x;
            const dy = currentMidPoint.y - lastMidPoint.y;

            // Include the moving midpoint before sizing the gutters, even
            // when the pinch hasn't crossed the zoom threshold this frame.
            if (dx || dy || zoom !== this.virtualZoomRatio) {
              this.zoomAt(zoom, lastMidPoint, dx, dy);
            }
            lastMidPoint = currentMidPoint;
          }
        },
        { passive: false },
    );

    const stopTouch = (e: TouchEvent) => {
      if (canvasTouches(e).length === 0) {
        // If not adding this delay, it could happen that objects are selected after zooming/panning
        setTimeout(() => {
          this.selection = true;
        }, 10);
      }
    };
    container.addEventListener("touchend", stopTouch);
    container.addEventListener("touchcancel", stopTouch);
  }

  /** Real editor DOM with measurable viewport; absent for print and no-DOM tests. */
  private viewportHost(): ViewportHost | null {
    if (!this.editorDisplay) return null;
    const element = this.getElement();
    if (!element) return null;
    const stage = element.closest<HTMLElement>(".canvas-stage");
    const area = stage?.parentElement;
    if (!stage || !area) return null;
    const width = area.clientWidth;
    const height = area.clientHeight;
    if (!(width > 0 && height > 0)) return null;
    let margin = 0;
    try {
      const style = getComputedStyle(stage);
      const raw = parseFloat(style.getPropertyValue("--stage-margin"));
      if (Number.isFinite(raw)) margin = raw;
    } catch {
      margin = 0;
    }
    return { stage, area, width, height, margin };
  }

  private editorMargins(): EditorMargins {
    if (this.workArea) return this.workArea;
    const padding = this.editorPadding ?? 0;
    return { left: padding, top: padding, right: padding, bottom: padding };
  }

  private canvasLogicalSize(): { width: number; height: number } {
    const margins = this.editorMargins();
    const width = (this.labelWidth ?? this.width ?? 1) + margins.left + margins.right;
    const height = (this.labelHeight ?? this.height ?? 1) + margins.top + margins.bottom;
    return { width, height };
  }

  private clampZoom(value: number): number {
    return Math.min(Math.max(this.minimumVirtualZoom, value), this.labelProps?.preprint ? 5 : 4);
  }

  private visualScroll(area: HTMLElement): { x: number; y: number } {
    return {
      x: area.scrollLeft - this.viewportOffsetX,
      y: area.scrollTop - this.viewportOffsetY,
    };
  }

  private applyViewportScroll(
    host: ViewportHost,
    logicalWidth: number,
    logicalHeight: number,
    desiredX: number,
    desiredY: number,
  ) {
    const area = host.area;
    const zoom = this.virtualZoomRatio;
    // CSS scrollbars can appear or disappear with the new stage size.
    const liveWidth = area.clientWidth > 0 ? area.clientWidth : host.width;
    const liveHeight = area.clientHeight > 0 ? area.clientHeight : host.height;
    const maxX = Math.max(0, logicalWidth * zoom - liveWidth);
    const maxY = Math.max(0, logicalHeight * zoom - liveHeight);
    const targetX = Math.min(Math.max(0, desiredX), maxX);
    const targetY = Math.min(Math.max(0, desiredY), maxY);
    area.scrollLeft = targetX;
    area.scrollTop = targetY;
    const actualX = area.scrollLeft;
    const actualY = area.scrollTop;
    this.viewportOffsetX = actualX - targetX;
    this.viewportOffsetY = actualY - targetY;
    if (this.viewportOffsetX === 0 && this.viewportOffsetY === 0) {
      this.wrapperEl.style.removeProperty("translate");
    } else {
      // Preserve the subpixel remainder across a sequence of wheel events.
      this.wrapperEl.style.translate = `${this.viewportOffsetX}px ${this.viewportOffsetY}px`;
    }
  }

  private commitViewportLayout(
    host: ViewportHost,
    zoom: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
    scrollX: number,
    scrollY: number,
    notify: boolean,
  ) {
    this.virtualZoomRatio = zoom;
    this.editorPadding = this.paddingForZoom(zoom);
    this.workArea = { left, top, right, bottom };
    this.workAreaHost = { width: host.width, height: host.height, margin: host.margin };
    const logicalWidth = left + this.labelWidth + right;
    const logicalHeight = top + this.labelHeight + bottom;
    // The canvas element itself now owns the whole editing surface, so the
    // stage gutter is folded into the asymmetric margins above.
    host.stage.style.padding = "0px";
    this.setDimensions(
      {
        width: zoom * logicalWidth + "px",
        height: zoom * logicalHeight + "px",
      },
      { cssOnly: true },
    );
    this.setDimensions({ width: logicalWidth, height: logicalHeight }, { backstoreOnly: true });
    const transform = this.viewportTransform;
    if (!transform || transform[4] !== left || transform[5] !== top) {
      this.setViewportTransform([1, 0, 0, 1, left, top]);
    }
    this.applyViewportScroll(host, logicalWidth, logicalHeight, scrollX, scrollY);
    this.getActiveObject()?.setCoords();
    this.renderAll();
    if (notify && this.onZoomChange) this.onZoomChange(this.virtualZoomRatio);
  }

  private centeredViewportMargins(
    host: ViewportHost,
    zoom: number,
  ): { left: number; top: number; right: number; bottom: number; scrollX: number; scrollY: number } {
    const padding = this.paddingForZoom(zoom);
    const gutter = padding + host.margin / zoom;
    let left = Math.max(gutter, (host.width / zoom - this.labelWidth) / 2);
    let right = left;
    let top = Math.max(gutter, (host.height / zoom - this.labelHeight) / 2);
    let bottom = top;
    let totalWidth = left + this.labelWidth + right;
    let totalHeight = top + this.labelHeight + bottom;
    const minimumWidth = host.width / zoom;
    const minimumHeight = host.height / zoom;
    if (totalWidth < minimumWidth) {
      right += minimumWidth - totalWidth;
      totalWidth = minimumWidth;
    }
    if (totalHeight < minimumHeight) {
      bottom += minimumHeight - totalHeight;
      totalHeight = minimumHeight;
    }
    if (totalWidth * zoom < host.width) {
      const add = (host.width - totalWidth * zoom) / zoom;
      right += add;
      totalWidth += add;
    }
    if (totalHeight * zoom < host.height) {
      const add = (host.height - totalHeight * zoom) / zoom;
      bottom += add;
      totalHeight += add;
    }
    return {
      left,
      top,
      right,
      bottom,
      scrollX: Math.max(0, (totalWidth * zoom - host.width) / 2),
      scrollY: Math.max(0, (totalHeight * zoom - host.height) / 2),
    };
  }

  /**
   * Apply the tentative CSS canvas size until the host's client box stops
   * changing. CSS scrollbars reduce the client box; using it for the final
   * margins avoids an extra cross scrollbar and settles without a feedback
   * loop before any resize observer can fire.
   */
  private settleViewportHost(
    host: ViewportHost,
    zoom: number,
    marginsFor: (candidate: ViewportHost) => { left: number; top: number; right: number; bottom: number },
  ): ViewportHost {
    let current = host;
    current.stage.style.padding = "0px";
    for (let pass = 0; pass < 5; pass++) {
      const margins = marginsFor(current);
      const logicalWidth = margins.left + this.labelWidth + margins.right;
      const logicalHeight = margins.top + this.labelHeight + margins.bottom;
      this.setDimensions(
        {
          width: zoom * logicalWidth + "px",
          height: zoom * logicalHeight + "px",
        },
        { cssOnly: true },
      );
      const area = current.area;
      const width = area.clientWidth > 0 ? area.clientWidth : current.width;
      const height = area.clientHeight > 0 ? area.clientHeight : current.height;
      if (width === current.width && height === current.height) return current;
      current = { ...current, width, height };
      current.stage.style.padding = "0px";
    }
    return current;
  }

  private layoutViewportCentered(host: ViewportHost, zoom: number, notify: boolean) {
    const actual = this.settleViewportHost(host, zoom, candidate => this.centeredViewportMargins(candidate, zoom));
    const layout = this.centeredViewportMargins(actual, zoom);
    this.commitViewportLayout(
      actual,
      zoom,
      layout.left,
      layout.top,
      layout.right,
      layout.bottom,
      layout.scrollX,
      layout.scrollY,
      false,
    );
    if (notify && this.onZoomChange) this.onZoomChange(this.virtualZoomRatio);
  }

  private paperViewportMargins(
    host: ViewportHost,
    zoom: number,
    paperLeft: number,
    paperTop: number,
  ) {
    const padding = this.paddingForZoom(zoom);
    const margin = Math.max(0, host.margin);
    const gutter = padding + margin / zoom;
    // Keep the zoomed paper edge reachable like the legacy axis clamp:
    // preserve min(half the paper, stage margin) inside the viewport.
    const paperWidth = this.labelWidth * zoom;
    const paperHeight = this.labelHeight * zoom;
    const visibleX = Math.min(paperWidth / 2, margin);
    const visibleY = Math.min(paperHeight / 2, margin);
    paperLeft = Math.min(Math.max(paperLeft, visibleX - paperWidth), host.width - visibleX);
    paperTop = Math.min(Math.max(paperTop, visibleY - paperHeight), host.height - visibleY);
    let left = Math.max(gutter, paperLeft / zoom);
    let right = Math.max(gutter, (host.width - paperLeft) / zoom - this.labelWidth);
    let top = Math.max(gutter, paperTop / zoom);
    let bottom = Math.max(gutter, (host.height - paperTop) / zoom - this.labelHeight);
    let totalWidth = left + this.labelWidth + right;
    let totalHeight = top + this.labelHeight + bottom;
    const minimumWidth = host.width / zoom;
    const minimumHeight = host.height / zoom;
    if (totalWidth < minimumWidth) {
      const add = minimumWidth - totalWidth;
      right += add;
      totalWidth += add;
    }
    if (totalHeight < minimumHeight) {
      const add = minimumHeight - totalHeight;
      bottom += add;
      totalHeight += add;
    }
    if (totalWidth * zoom < host.width) {
      const add = (host.width - totalWidth * zoom) / zoom;
      right += add;
      totalWidth += add;
    }
    if (totalHeight * zoom < host.height) {
      const add = (host.height - totalHeight * zoom) / zoom;
      bottom += add;
      totalHeight += add;
    }
    return {
      left,
      top,
      right,
      bottom,
      scrollX: Math.max(0, left * zoom - paperLeft),
      scrollY: Math.max(0, top * zoom - paperTop),
    };
  }

  private layoutViewportAtPaper(
    host: ViewportHost,
    zoom: number,
    paperLeft: number,
    paperTop: number,
    notify: boolean,
  ) {
    const actual = this.settleViewportHost(host, zoom, candidate =>
      this.paperViewportMargins(candidate, zoom, paperLeft, paperTop));
    const layout = this.paperViewportMargins(actual, zoom, paperLeft, paperTop);
    this.commitViewportLayout(
      actual,
      zoom,
      layout.left,
      layout.top,
      layout.right,
      layout.bottom,
      layout.scrollX,
      layout.scrollY,
      false,
    );
    if (notify && this.onZoomChange) this.onZoomChange(this.virtualZoomRatio);
  }

  /** Viewport delta applied after a resize whose observer has not fired yet. */
  private hostShift(host: ViewportHost): { x: number; y: number } {
    const previous = this.workAreaHost;
    if (!previous) return { x: 0, y: 0 };
    return {
      x: (host.width - previous.width) / 2,
      y: (host.height - previous.height) / 2,
    };
  }

  private layoutViewportAroundAnchor(
    host: ViewportHost,
    zoom: number,
    anchor: { x: number; y: number },
    dx: number,
    dy: number,
    notify: boolean,
  ) {
    const previousZoom = this.virtualZoomRatio;
    const margins = this.workArea ?? this.editorMargins();
    const scroll = this.visualScroll(host.area);
    const shift = this.hostShift(host);
    const paperLeft = margins.left * previousZoom - scroll.x + shift.x;
    const paperTop = margins.top * previousZoom - scroll.y + shift.y;
    const sceneX = (anchor.x - paperLeft) / previousZoom;
    const sceneY = (anchor.y - paperTop) / previousZoom;
    this.layoutViewportAtPaper(
      host,
      zoom,
      anchor.x + dx - sceneX * zoom,
      anchor.y + dy - sceneY * zoom,
      notify,
    );
  }

  /**
   * Scale the backing store together with the CSS zoom so the canvas stays
   * sharp at any zoom level (fabric multiplies backing size by this factor
   * and compensates all rendering/pointer math automatically).
   */
  override getRetinaScaling(): number {
    const dpr = this.enableRetinaScaling ? (globalThis.devicePixelRatio ?? 1) : 1;
    const requested = dpr * (this.virtualZoomRatio ?? 1);
    const { width, height } = this.canvasLogicalSize();
    // Pointer conversion and both display buffers must use the same density.
    if (requested < 1 && !labelRasterError(width, height)) return 1;
    if (!labelRasterError(width * requested, height * requested)) return requested;
    return Math.min(requested, MAX_LABEL_DIMENSION / width, MAX_LABEL_DIMENSION / height,
      Math.sqrt(MAX_IMAGE_PIXELS / (width * height)));
  }

  private paddingForZoom(zoom: number): number {
    const base = this.editorPaddingBase;
    if (!(base > 0)) return 0;
    // Keep the fixed CSS-size rotation handle and its touch hit area inside
    // the canvas at every zoom, without changing normal 100%+ margins.
    return Math.max(base, Math.ceil(ROTATION_HANDLE_MARGIN / zoom));
  }

  public fitVirtualZoom(width: number, height: number) {
    const base = this.editorPaddingBase > 0 ? this.editorPaddingBase : 0;
    const margin = base > 0 ? ROTATION_HANDLE_MARGIN : 0;
    const fit = Math.min(
      width / (this.labelWidth + base * 2),
      height / (this.labelHeight + base * 2),
      Math.max(1, width - margin * 2) / this.labelWidth,
      Math.max(1, height - margin * 2) / this.labelHeight,
    );
    this.minimumVirtualZoom = Math.min(0.25, fit);
    const host = this.viewportHost();
    if (host) {
      this.layoutViewportCentered(host, this.clampZoom(fit), true);
      return;
    }
    this.virtualZoom(fit);
    this.centerView();
  }

  public virtualZoom(newZoom: number) {
    const host = this.viewportHost();
    if (host) {
      const zoom = this.clampZoom(newZoom);
      if (!this.workArea || !this.workAreaHost) {
        this.layoutViewportCentered(host, zoom, true);
      } else {
        this.layoutViewportAroundAnchor(
          host,
          zoom,
          { x: host.width / 2, y: host.height / 2 },
          0,
          0,
          true,
        );
      }
      return;
    }
    this.workArea = null;
    this.workAreaHost = null;
    this.virtualZoomRatio = this.clampZoom(newZoom);
    const padding = this.paddingForZoom(this.virtualZoomRatio);
    const paddingChanged = padding !== this.editorPadding;
    if (paddingChanged) this.editorPadding = padding;
    const logicalWidth = this.labelWidth + padding * 2;
    const logicalHeight = this.labelHeight + padding * 2;
    this.setDimensions(
      {
        width: this.virtualZoomRatio * logicalWidth + "px",
        height: this.virtualZoomRatio * logicalHeight + "px",
      },
      { cssOnly: true },
    );
    // rebuild the backing store at the new retina scale, then paint synchronously
    this.setDimensions({ width: logicalWidth, height: logicalHeight }, { backstoreOnly: true });
    if (paddingChanged) this.setViewportTransform([1, 0, 0, 1, padding, padding]);
    // Fixed-screen handles keep their CSS size, so their scene offsets and hit
    // areas change with the zoom. Refresh them before the next pointer event.
    this.getActiveObject()?.setCoords();
    this.renderAll();
    if (this.onZoomChange) {
      this.onZoomChange(this.virtualZoomRatio);
    }
  }

  /**
   * Center the current paper in the measured editing viewport at the current
   * zoom. Used when a document is established or replaced, not for ordinary
   * paper edits or viewport resizes that keep the employee's manual view.
   */
  public centerView() {
    const host = this.viewportHost();
    if (host) {
      this.layoutViewportCentered(host, this.virtualZoomRatio, false);
      return;
    }
    const stage = this.getElement().closest<HTMLElement>(".canvas-stage");
    const area = stage?.parentElement;
    if (!stage || !area) return;
    stage.style.removeProperty("padding");
    this.wrapperEl.style.removeProperty("translate");
    this.viewportOffsetX = 0;
    this.viewportOffsetY = 0;
    area.scrollLeft = (area.scrollWidth - area.clientWidth) / 2;
    area.scrollTop = (area.scrollHeight - area.clientHeight) / 2;
  }

  // A gutter calculated for a large window can put the entire paper outside
  // a smaller editing area. Keep the chosen scale when bringing it back.
  public ensureZoomVisible() {
    const host = this.viewportHost();
    if (host) {
      if (!this.workArea || !this.workAreaHost) {
        this.layoutViewportCentered(host, this.clampZoom(this.virtualZoomRatio), false);
        return;
      }
      const previousHost = this.workAreaHost;
      if (previousHost.width === host.width && previousHost.height === host.height &&
          previousHost.margin === host.margin) return;
      const zoom = this.virtualZoomRatio;
      const scroll = this.visualScroll(host.area);
      const paperLeft = this.workArea.left * zoom - scroll.x;
      const paperTop = this.workArea.top * zoom - scroll.y;
      this.layoutViewportAtPaper(
        host,
        zoom,
        paperLeft + (host.width - previousHost.width) / 2,
        paperTop + (host.height - previousHost.height) / 2,
        false,
      );
      return;
    }
    const element = this.getElement();
    const stage = element.closest<HTMLElement>(".canvas-stage");
    if (!stage?.style.padding || !stage.parentElement) return;
    const area = stage.parentElement.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const inset = this.editorPadding * this.virtualZoomRatio;
    if (rect.left + inset >= area.right || rect.right - inset <= area.left ||
        rect.top + inset >= area.bottom || rect.bottom - inset <= area.top) {
      this.centerView();
    }
  }

  private zoomAt(zoom: number, pointer?: { x: number; y: number }, dx = 0, dy = 0) {
    const host = this.viewportHost();
    if (host) {
      const previousZoom = this.virtualZoomRatio;
      if (!this.workArea || !this.workAreaHost) {
        this.layoutViewportCentered(host, previousZoom, false);
      }
      const ratio = this.clampZoom(zoom);
      const rect = host.area.getBoundingClientRect();
      const anchor = pointer
        ? { x: pointer.x - (rect.left || 0), y: pointer.y - (rect.top || 0) }
        : { x: host.width / 2, y: host.height / 2 };
      const margins = this.workArea ?? this.editorMargins();
      const scroll = this.visualScroll(host.area);
      const shift = this.hostShift(host);
      const paperLeft = margins.left * previousZoom - scroll.x + shift.x;
      const paperTop = margins.top * previousZoom - scroll.y + shift.y;
      const sceneX = (anchor.x - paperLeft) / previousZoom;
      const sceneY = (anchor.y - paperTop) / previousZoom;
      this.layoutViewportAtPaper(
        host,
        ratio,
        anchor.x + dx - sceneX * ratio,
        anchor.y + dy - sceneY * ratio,
        zoom !== previousZoom,
      );
      return;
    }
    const element = this.getElement();
    const stage = element.closest<HTMLElement>(".canvas-stage");
    const area = stage?.parentElement;
    const before = element.getBoundingClientRect();
    const previousZoom = this.virtualZoomRatio;
    const previousPadding = this.editorPadding;
    if (zoom !== this.virtualZoomRatio) this.virtualZoom(zoom);
    if (!stage || !area || !before.width || !before.height) return;

    const viewport = area.getBoundingClientRect();
    const after = element.getBoundingClientRect();
    const margin = parseFloat(getComputedStyle(stage).getPropertyValue("--stage-margin"));
    const inset = this.editorPadding * this.virtualZoomRatio;
    const zoomScale = this.virtualZoomRatio / previousZoom;
    // A low-zoom display margin shifts the label inside the canvas element;
    // keep the same label point under the pointer/centre while anchoring.
    const paddingShift = (previousPadding - this.editorPadding) * this.virtualZoomRatio;
    const axis = (anchor: number, origin: number, size: number, span: number, shift: number) => {
      // Keep the same point of the canvas under the anchor. When the pointer
      // is over empty workspace, leave some paper reachable at the edge.
      const target = anchor + shift - (anchor - origin) * zoomScale + paddingShift;
      const visible = Math.min(size / 2, inset + margin);
      const start = Math.max(visible - size, Math.min(target, span - visible));

      // The grid centers a canvas smaller than its viewport. Extend both
      // gutters just enough to scroll to this origin and back to center.
      const padding = Math.ceil(Math.max(margin, start, span - size - start));
      return { padding, scroll: padding - start };
    };
    const x = axis(pointer ? pointer.x - viewport.left : area.clientWidth / 2,
      before.left - viewport.left, after.width, area.clientWidth, dx);
    const y = axis(pointer ? pointer.y - viewport.top : area.clientHeight / 2,
      before.top - viewport.top, after.height, area.clientHeight, dy);
    stage.style.padding = `${y.padding}px ${x.padding}px`;
    area.scrollLeft = x.scroll;
    area.scrollTop = y.scroll;
    // Preserve the subpixel remainder across a sequence of wheel events.
    this.viewportOffsetX = area.scrollLeft - x.scroll;
    this.viewportOffsetY = area.scrollTop - y.scroll;
    this.wrapperEl.style.translate = `${this.viewportOffsetX}px ${this.viewportOffsetY}px`;
  }

  public zoomByWheel(deltaPixels: number, pointer: { x: number; y: number }) {
    // 100 CSS pixels change the zoom by 20 percentage points, independent of event count.
    this.zoomAt(this.virtualZoomRatio - deltaPixels * (0.2 / 100), pointer);
  }

  public virtualZoomIn(pointer?: { x: number; y: number }) {
    this.zoomAt(this.virtualZoomRatio * 1.05, pointer);
  }

  public virtualZoomOut(pointer?: { x: number; y: number }) {
    this.zoomAt(this.virtualZoomRatio * 0.95, pointer);
  }

  public getVirtualZoom(): number {
    return this.virtualZoomRatio;
  }

  public resetVirtualZoom() {
    const host = this.viewportHost();
    if (host) {
      this.layoutViewportCentered(host, this.clampZoom(1), true);
      return;
    }
    this.virtualZoom(1);
    this.centerView();
  }

  /** Center the actual paper, leaving the editor's scrollable gutters outside
   *  the fit calculation. Never enlarge a small original just to fill space. */
  openPreprintView() {
    const host = this.viewportHost();
    if (!host) return this.resetVirtualZoom();
    const fit = Math.min(1, host.width / this.labelWidth, host.height / this.labelHeight);
    const zoom = fit < 0.01 ? fit : Math.floor(fit * 100 + 1e-8) / 100;
    this.minimumVirtualZoom = Math.min(0.25, zoom);
    this.layoutViewportCentered(host, zoom, true);
  }

  setPaperArt(art?: PaperArt, visible = true) {
    this.paperArt = art;
    this.showPreprint = visible;
    this.requestRenderAll();
  }

  getPaperArt() { return this.paperArt; }

  setPreprintVisible(visible: boolean) {
    this.showPreprint = visible;
    this.requestRenderAll();
  }

  getPreprintPng(paper: Preprint) {
    if (!this.paperArt || this.paperArt.checksum !== paper.checksum) {
      throw new Error("The original preprinted paper is unavailable.");
    }
    return this.paperArt.png;
  }

  setLabelProps(value: LabelProps) {
    if (this.labelProps?.preprint && !value.preprint) this.minimumVirtualZoom = 0.25;
    this.labelProps = value;
    this.requestRenderAll();
  }

  /**
   * Editor-only margin around the label inside the canvas element, in label
   * pixels. Fabric renders and hit-tests selection handles only inside the
   * canvas element, so without a margin the handles of objects touching the
   * label edge are clipped and cannot be grabbed. The label keeps its (0,0)
   * origin: the margin is applied as a viewport translation, which fabric
   * compensates in all pointer math.
   */
  setEditorPadding(value: number) {
    this.editorPaddingBase = value;
    this.applyCanvasDimensions();
  }

  /** Label area in canvas element coordinates, for toDataURL cropping. */
  getLabelCrop(): { left: number; top: number; width: number; height: number } {
    const margins = this.editorMargins();
    return {
      left: margins.left,
      top: margins.top,
      width: this.labelWidth,
      height: this.labelHeight,
    };
  }

  /**
   * Resize the label to new pixel dimensions. Updates the logical (backstore)
   * size, then re-applies the current virtual zoom so CSS size and the retina
   * backing store stay in sync and the label background repaints.
   */
  setLabelSize(width: number, height: number) {
    const error = labelRasterError(width, height);
    if (error) throw new Error(error);
    const resized = this.labelWidth !== width || this.labelHeight !== height;
    const host = this.viewportHost();
    if (host && this.workArea) {
      const zoom = this.virtualZoomRatio;
      const scroll = this.visualScroll(host.area);
      const paperLeft = this.workArea.left * zoom - scroll.x;
      const paperTop = this.workArea.top * zoom - scroll.y;
      const swapped = this.labelWidth === height && this.labelHeight === width;
      const targetLeft = resized && swapped
        ? paperLeft + (this.labelWidth - width) * zoom / 2
        : paperLeft;
      const targetTop = resized && swapped
        ? paperTop + (this.labelHeight - height) * zoom / 2
        : paperTop;
      this.labelWidth = width;
      this.labelHeight = height;
      this.layoutViewportAtPaper(host, zoom, targetLeft, targetTop, true);
      return;
    }
    this.labelWidth = width;
    this.labelHeight = height;
    this.applyCanvasDimensions();
    if (resized) this.ensureZoomVisible();
  }

  private applyCanvasDimensions() {
    this.virtualZoom(this.virtualZoomRatio);
  }

  setCustomBackground(value: boolean) {
    this.customBackground = value;
  }

  /** Print scenes must fail instead of silently printing an unprepared image. */
  setImageToneStrict(value: boolean) {
    this.imageToneStrict = value;
  }

  /** Read object coverage without mixing paint with the label's white paper. */
  toPaintCanvasElement(crop: { left: number; top: number; width: number; height: number }) {
    const background = this.customBackground;
    try {
      this.customBackground = "transparent";
      return this.toCanvasElement(1, crop);
    } finally {
      this.customBackground = background;
    }
  }

  /**
   * Paint the live canvas plus detached objects that are about to be added
   * into a new canvas, using the same crop/viewport math as Fabric's
   * toCanvasElement. The live object list, selection and history stay
   * untouched; temporary render state is restored even if painting throws.
   * `activeObjectCount` matches the selection the final insert will create so
   * mirror-guide rendering stays identical to a later normal export.
   */
  toCanvasElementWithObjects(
    multiplier: number,
    crop: { left?: number; top?: number; width?: number; height?: number },
    extraObjects: readonly fabric.FabricObject[],
    activeObjectCount = extraObjects.length,
  ): HTMLCanvasElement {
    const left = crop.left ?? 0;
    const top = crop.top ?? 0;
    const scaledWidth = (crop.width || this.width) * multiplier;
    const scaledHeight = (crop.height || this.height) * multiplier;
    const zoom = this.getZoom();
    const vp = this.viewportTransform;
    const newVp: fabric.TMat2D = [
      zoom * multiplier,
      0,
      0,
      zoom * multiplier,
      (vp[4] - left) * multiplier,
      (vp[5] - top) * multiplier,
    ];
    const canvasEl = fabric.util.createCanvasElement();
    canvasEl.width = scaledWidth;
    canvasEl.height = scaledHeight;
    const original = {
      enableRetinaScaling: this.enableRetinaScaling,
      viewportTransform: this.viewportTransform,
      width: this.width,
      height: this.height,
      skipControlsDrawing: this.skipControlsDrawing,
      renderActiveObjectCount: this.renderActiveObjectCount,
    };
    const objects = extraObjects.length
      ? [...this.getObjects(), ...extraObjects]
      : this.getObjects();
    let painted = false;
    try {
      this.enableRetinaScaling = false;
      this.viewportTransform = newVp;
      this.width = scaledWidth;
      this.height = scaledHeight;
      this.skipControlsDrawing = true;
      this.renderActiveObjectCount = activeObjectCount;
      this.calcViewportBoundaries();
      const ctx = canvasEl.getContext("2d");
      if (!ctx) throw new Error("Could not create a thumbnail canvas.");
      this.thumbnailContext = ctx;
      this.renderCanvas(ctx, objects);
      painted = true;
    } finally {
      this.thumbnailContext = undefined;
      this.enableRetinaScaling = original.enableRetinaScaling;
      this.viewportTransform = original.viewportTransform;
      this.width = original.width;
      this.height = original.height;
      this.skipControlsDrawing = original.skipControlsDrawing;
      this.renderActiveObjectCount = original.renderActiveObjectCount;
      this.calcViewportBoundaries();
      if (!painted) {
        canvasEl.width = 0;
        canvasEl.height = 0;
      }
    }
    return canvasEl;
  }

  setHighlightMirror(value: boolean) {
    this.highlightMirror = value;
  }

  setGridEnabled(value: boolean) {
    this.gridEnabled = value;
    this.requestRenderAll();
  }

  isGridEnabled() {
    return this.gridEnabled;
  }

  setGridSnap(value: boolean) {
    this.gridSnap = value;
  }

  setSafeAreaVisible(value: boolean) {
    this.safeAreaVisible = value;
    this.requestRenderAll();
  }

  setSmartSnap(value: boolean) {
    this.smartSnap = value;
    if (!value) {
      this.smartGuideX = undefined;
      this.smartGuideY = undefined;
    }
    this.requestRenderAll();
  }

  /** Get label bounds without tail */
  getLabelBounds(): LabelBounds {
    let endX = this.labelWidth;
    let endY = this.labelHeight;
    let startX = 0;
    let startY = 0;
    // A missing tailPos in an old document means the original right edge. A
    // stored tail longer than the paper is clipped so the printable area can
    // never become negative or empty while such a document is being read.
    const tailLength = effectiveTailLength({
      ...this.labelProps,
      size: { width: this.labelWidth, height: this.labelHeight },
    });
    const tailPos = resolvedTailPosition(this.labelProps);

    if (tailPos === "right") {
      endX -= tailLength;
    } else if (tailPos === "bottom") {
      endY -= tailLength;
    } else if (tailPos === "left") {
      startX += tailLength;
    } else if (tailPos === "top") {
      startY += tailLength;
    }

    const width = endX - startX;
    const height = endY - startY;

    return { startX, startY, endX, endY, width, height };
  }

  // Single-object alignment uses the printable fold. Quick layout insets it
  // by the same ratio as the full label. Scene centres include ActiveSelection.
  getAlignmentFold(objects: fabric.FabricObject[]) {
    const { axis, points, segments } = this.getFoldInfo();
    if (axis === "none" || !objects.length) return null;
    const vertical = axis === "vertical";
    const indexOf = (object: fabric.FabricObject) => {
      const center = object.getCenterPoint();
      const value = vertical ? center.x : center.y;
      // A shared boundary belongs to the following segment, as in getCenterBoundsAt.
      const next = points.findIndex(point => value < point);
      return next < 0 ? points.length : next;
    };
    const index = indexOf(objects[0]);
    if (objects.some(object => indexOf(object) !== index)) return { mixed: true } as const;
    const { start, end } = segments[index];
    const label = this.getLabelBounds();
    const bounds = vertical
      ? { left: start, top: label.startY, width: end - start, height: label.height }
      : { left: label.startX, top: start, width: label.width, height: end - start };
    return { mixed: false, index, count: segments.length, bounds, safe: this.safeAreaBounds(bounds) } as const;
  }

  /** Per-axis safe area inset, capped at 1 mm on each side using design dpmm. */
  private safeAreaBounds(bounds: EditorBounds): EditorBounds {
    if (this.labelProps.preprint) return bounds;
    return insetBounds(bounds, SAFE_AREA_INSET_RATIO, SAFE_AREA_MAX_INSET_MM * this.labelProps.dpmm);
  }

  private alignmentGuide?: EditorBounds;
  setAlignmentGuide(bounds?: EditorBounds) {
    if (this.alignmentGuide === bounds) return;
    this.alignmentGuide = bounds;
    this.renderTop();
  }

  getSafeAreaBounds(): EditorBounds {
    const bounds = this.getLabelBounds();
    return this.safeAreaBounds({ left: bounds.startX, top: bounds.startY, width: bounds.width, height: bounds.height });
  }

  /**
   * Actual printable paper shape painted by `drawLabelPaper`, matching the
   * current label settings and (for rectangular papers) the same usable
   * region/fold segment used by centring helpers. Fit-to-paper tests the
   * transformed table border against this shape instead of its bounding box.
   */
  getPaperFitShape(object?: fabric.FabricObject): PaperFitShape {
    const width = this.labelWidth;
    const height = this.labelHeight;
    const shape = this.labelProps.shape ?? "rect";
    if (shape === "circle") {
      // Preserve the intersection with the output rectangle when the
      // original circle extends beyond its stock.
      return {
        kind: "circle",
        centerX: width / 2,
        centerY: height / 2,
        radius: circleRadius(width, height, this.labelProps.paperTurns),
        printable: { left: 0, top: 0, width, height },
      };
    }
    const region = object ? this.getObjectCenterBounds(object) : this.getLabelBounds();
    if (shape === "rounded_rect") {
      return {
        kind: "rounded_rect",
        left: region.startX,
        top: region.startY,
        width: region.width,
        height: region.height,
        radius: Math.min(paperRadius(this.labelProps), region.width / 2, region.height / 2),
      };
    }
    return {
      kind: "rect",
      left: region.startX,
      top: region.startY,
      width: region.width,
      height: region.height,
    };
  }

  /** Set the editor-only table headers/selection painted on the upper canvas. */
  setTableEditorOverlay(overlay: TableEditorOverlay | null) {
    const previous = this.tableOverlay;
    const unchanged = (!previous && !overlay) || Boolean(
      previous && overlay &&
      previous.table === overlay.table &&
      previous.kind === overlay.kind &&
      previous.rect.top === overlay.rect.top &&
      previous.rect.left === overlay.rect.left &&
      previous.rect.bottom === overlay.rect.bottom &&
      previous.rect.right === overlay.rect.right
    );
    if (unchanged) return;
    this.tableOverlay = overlay;
    // Only the upper canvas carries these guides; repaint synchronously so
    // pointer hit areas and rendered headers always agree.
    this.renderTop();
  }

  private columnHeaderLabel(index: number): string {
    let value = index;
    let label = "";
    do {
      label = String.fromCharCode(65 + (value % 26)) + label;
      value = Math.floor(value / 26) - 1;
    } while (value >= 0);
    return label;
  }

  private drawTableEditorOverlay(ctx: CanvasRenderingContext2D) {
    const overlay = this.tableOverlay;
    if (!overlay) return;
    const table = overlay.table;
    if (!this.getObjects().includes(table) || !table.visible || !table.selectable) return;
    if (!(table.width > 0) || !(table.height > 0)) return;
    const rect = overlay.rect;
    if (rect.bottom < rect.top || rect.right < rect.left) return;
    const matrix = table.calcTransformMatrix();
    const determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    const scale = Math.max(1e-6, Math.sqrt(Math.abs(determinant)));
    const screenScale = Math.max(1e-6, scale * this.virtualZoomRatio);
    const header = TABLE_OVERLAY_HEADER_PX / screenScale;
    const line = 1 / screenScale;
    const left = -table.width / 2;
    const top = -table.height / 2;
    const rowTops = [top];
    for (const height of table.rowHeights) rowTops.push(rowTops[rowTops.length - 1] + height);
    const columnLefts = [left];
    for (const width of table.columnWidths) {
      columnLefts.push(columnLefts[columnLefts.length - 1] + width);
    }
    const v = this.viewportTransform;
    ctx.save();
    try {
      ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
      ctx.transform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]);
      const clampRow = (value: number) => Math.min(Math.max(0, value), table.rowCount - 1);
      const clampColumn = (value: number) => Math.min(Math.max(0, value), table.columnCount - 1);
      const topRow = clampRow(rect.top);
      const bottomRow = clampRow(rect.bottom);
      const leftColumn = clampColumn(rect.left);
      const rightColumn = clampColumn(rect.right);
      const selectionLeft = columnLefts[leftColumn];
      const selectionTop = rowTops[topRow];
      const selectionWidth = columnLefts[rightColumn + 1] - selectionLeft;
      const selectionHeight = rowTops[bottomRow + 1] - selectionTop;

      // Cell/row/column selection tint plus an outline, kept on the upper
      // canvas only so neither exports nor prints receive editor guides.
      ctx.fillStyle = TABLE_GUIDES.focus + "24"; // ~14% opacity over the selected cells
      ctx.fillRect(selectionLeft, selectionTop, selectionWidth, selectionHeight);
      ctx.strokeStyle = TABLE_GUIDES.focus;
      ctx.lineWidth = 1.5 / screenScale;
      ctx.setLineDash([]);
      ctx.strokeRect(selectionLeft, selectionTop, selectionWidth, selectionHeight);

      // Position guides in the table plane but draw their labels upright
      // in the scene plane. Printed cell contents still follow the table.
      const headers: { text: string; at: fabric.Point; active: boolean }[] = [];
      const addHeader = (text: string, x: number, y: number, active: boolean) => {
        headers.push({ text, at: new fabric.Point(x, y).transform(matrix), active });
      };
      ctx.lineWidth = line;
      ctx.strokeStyle = TABLE_GUIDES.edge;
      // Column headers across the top.
      for (let column = 0; column < table.columnCount; column++) {
        const x = columnLefts[column];
        const width = table.columnWidths[column];
        const active = column >= leftColumn && column <= rightColumn;
        ctx.fillStyle = active ? TABLE_GUIDES.active : TABLE_GUIDES.value;
        ctx.fillRect(x, top - header, width, header);
        ctx.strokeRect(x, top - header, width, header);
        addHeader(this.columnHeaderLabel(column), x + width / 2, top - header / 2, active);
      }
      // Row headers down the left.
      for (let row = 0; row < table.rowCount; row++) {
        const y = rowTops[row];
        const height = table.rowHeights[row];
        const active = row >= topRow && row <= bottomRow;
        ctx.fillStyle = active ? TABLE_GUIDES.active : TABLE_GUIDES.value;
        ctx.fillRect(left - header, y, header, height);
        ctx.strokeRect(left - header, y, header, height);
        addHeader(String(row + 1), left - header / 2, y + height / 2, active);
      }
      // Whole-table corner handle.
      ctx.fillStyle = TABLE_GUIDES.active;
      ctx.fillRect(left - header, top - header, header, header);
      ctx.strokeRect(left - header, top - header, header, header);
      const centerX = left - header / 2;
      const centerY = top - header / 2;
      const radius = header * 0.28;
      ctx.strokeStyle = TABLE_GUIDES.selectedText;
      ctx.strokeRect(centerX - radius, centerY - radius, radius * 2, radius * 2);
      ctx.beginPath();
      ctx.moveTo(centerX, centerY - radius);
      ctx.lineTo(centerX, centerY + radius);
      ctx.moveTo(centerX - radius, centerY);
      ctx.lineTo(centerX + radius, centerY);
      ctx.stroke();

      ctx.transform(...fabric.util.invertTransform(matrix));
      ctx.font = `${10 / this.virtualZoomRatio}px "IBM Plex Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const { text, at, active } of headers) {
        ctx.fillStyle = active ? TABLE_GUIDES.selectedText : TABLE_GUIDES.text;
        ctx.fillText(text, at.x, at.y);
      }
    } finally {
      ctx.restore();
    }
  }

  isVisibleLock(object: fabric.FabricObject) {
    return object.canvas === this && !object.group && object.visible && isObjectLocked(object) && !this.isInactivePdfPageLayer(object);
  }

  visibleLockAt(point: fabric.Point) {
    return this.getObjects().reverse().find(object => this.isVisibleLock(object) &&
      (object.containsPoint(point) || (hasCablePair(this.labelProps, object) && object.containsPoint(this.opposite(point)))));
  }

  lockCoveringEditable(event: PointerEvent) {
    const stack = this.getObjects();
    if (!stack.some(isObjectLocked)) return;
    const viewport = this.getViewportPoint(event);
    const point = fabric.util.sendPointToPlane(viewport, undefined, this.viewportTransform);
    const active = this.getActiveObject();
    if (active?.findControl(viewport) || (active instanceof fabric.ActiveSelection && active.containsPoint(point))) return;
    // Respect stacking without making locks evented or selectable.
    const hit = this.visibleLockAt(point);
    if (!hit) return;
    const editable = this.searchPossibleTargets(stack, point).target;
    if (editable && stack.indexOf(editable) < stack.indexOf(hit)) return hit;
  }

  setLockedOverlay(objects: fabric.FabricObject[]) {
    if (this.lockedOverlay === objects) return;
    this.lockedOverlay = objects;
    this.renderTop();
  }

  private drawLockedOverlay(ctx: CanvasRenderingContext2D) {
    const scale = 1 / this.virtualZoomRatio;
    ctx.save();
    ctx.transform(...this.viewportTransform);
    for (const object of this.lockedOverlay) {
      if (!this.isVisibleLock(object)) continue;
      const corners = object.getCoords();
      ctx.beginPath();
      for (const p of corners) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      ctx.strokeStyle = "#8994a2";
      ctx.lineWidth = scale;
      ctx.stroke();

      ctx.save();
      ctx.translate(corners[2].x, corners[2].y);
      ctx.scale(scale, scale);
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = "#778393";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "white";
      ctx.stroke();
      ctx.scale(0.5, 0.5);
      ctx.translate(-12, -12);
      ctx.lineWidth = 2;
      ctx.lineCap = ctx.lineJoin = "round";
      for (const shape of controlIcons.lock) {
        if ("d" in shape) {
          if (typeof Path2D !== "undefined") ctx.stroke(new Path2D(shape.d));
        } else {
          ctx.beginPath();
          ctx.arc(+shape.cx, +shape.cy, +shape.r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /** Draw editor-only overlays on the upper canvas so exports stay clean. */
  override renderTop() {
    super.renderTop();
    if (this.editorDisplay && this.lockedOverlay?.length && !this.getActiveObject()) {
      this.drawLockedOverlay(this.contextTop);
    }
    // The open alignment menu owns a temporary fold guide, independent of
    // the persistent safety overlay. Closing the menu restores that preference.
    const showSafeArea = this.safeAreaVisible && !this.labelProps.preprint;
    const hasGuides = this.alignmentGuide || showSafeArea || this.smartGuideX !== undefined || this.smartGuideY !== undefined;
    if (!hasGuides && !this.tableOverlay) return;

    const ctx = this.contextTop;
    const label = this.getLabelBounds();
    const v = this.viewportTransform;
    if (hasGuides) {
      ctx.save();
      // Overlays are drawn in label coordinates; the editor padding lives in
      // the viewport transform.
      ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
      if (this.alignmentGuide || showSafeArea) {
        const safe = this.alignmentGuide ?? this.getSafeAreaBounds();
        ctx.strokeStyle = "rgba(211, 61, 46, 0.62)";
        ctx.lineWidth = 1 / this.virtualZoomRatio;
        ctx.setLineDash([4 / this.virtualZoomRatio, 3 / this.virtualZoomRatio]);
        ctx.strokeRect(safe.left, safe.top, safe.width, safe.height);
      }
      ctx.strokeStyle = "rgba(26, 111, 178, 0.9)";
      ctx.lineWidth = 1 / this.virtualZoomRatio;
      ctx.setLineDash([]);
      if (this.smartGuideX !== undefined) {
        ctx.beginPath();
        ctx.moveTo(this.smartGuideX, label.startY);
        ctx.lineTo(this.smartGuideX, label.endY);
        ctx.stroke();
      }
      if (this.smartGuideY !== undefined) {
        ctx.beginPath();
        ctx.moveTo(label.startX, this.smartGuideY);
        ctx.lineTo(label.endX, this.smartGuideY);
        ctx.stroke();
      }
      ctx.restore();
    }
    this.drawTableEditorOverlay(ctx);
  }

  override renderAll() {
    super.renderAll();
    // Fabric only refreshes the upper canvas when controls are dirty. Editor
    // guides live there as well, so make their repaint deterministic.
    this.renderTop();
  }

  /** Get fold line position for splitted labels */
  getFoldInfo(): FoldInfo {
    const bb = this.getLabelBounds();
    const points: number[] = [];
    const segments: FoldSegment[] = [];
    const splitParts = this.labelProps.splitParts ?? 2;

    // The original renderer folds whatever split the document stores, even
    // when a circle also has one. New documents cannot store that combination
    // because the panel removes the split when the employee chooses a circle;
    // an untouched older document keeps its saved fold and print output.
    if (splitParts < 2) {
      return { axis: "none", points, segments };
    }

    if (this.labelProps.split === "horizontal") {
      const segmentHeight = bb.height / splitParts;
      let lastY: number = bb.startY;

      for (let i = 1; i < splitParts; i++) {
        const y =
          bb.startY + segmentHeight * i - this.SEPARATOR_LINE_WIDTH / 2 + 1;
        points.push(y);
        segments.push({ start: lastY, end: y });
        lastY = y;
      }

      segments.push({ start: lastY, end: bb.endY });

      return { axis: "horizontal", points, segments };
    } else if (this.labelProps.split === "vertical") {
      const segmentWidth = bb.width / splitParts;
      let lastX: number = bb.startX;

      for (let i = 1; i < splitParts; i++) {
        const x =
          bb.startX + segmentWidth * i - this.SEPARATOR_LINE_WIDTH / 2 + 1;
        points.push(x);
        segments.push({ start: lastX, end: x });
        lastX = x;
      }

      segments.push({ start: lastX, end: bb.endX });

      return { axis: "vertical", points, segments };
    }

    return { axis: "none", points, segments };
  }

  override _renderBackground(ctx: CanvasRenderingContext2D) {
    if (this.customBackground === "transparent" || this.width === undefined || this.height === undefined) {
      return;
    }

    ctx.save();
    // Fabric calls _renderBackground before applying the viewport transform;
    // the label is drawn in label coordinates, so apply it here.
    const v = this.viewportTransform;
    ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
    ctx.fillStyle = "white";

    // Draw simple white background and exit
    if (!this.customBackground) {
      ctx.fillRect(0, 0, this.labelWidth, this.labelHeight);
      ctx.restore();
      return;
    }

    const live = this.editorDisplay && ctx === this.contextContainer && ctx.canvas === this.lowerCanvasEl;
    const paper = this.labelProps.preprint;
    const showArt = paper && this.paperArt?.checksum === paper.checksum &&
      ((live && this.showPreprint) || ctx === this.thumbnailContext);
    if (showArt && this.paperArt) {
      // The PNG already carries its own antialiased outline. A second white
      // fill underneath would create a visible rim around the stock.
      paintPreprint(ctx, paper, this.paperArt.image, this.labelWidth, this.labelHeight,
        this.labelProps.paperTurns, this.labelProps.dpmm);
      ctx.beginPath();
      ctx.roundRect(0, 0, this.labelWidth, this.labelHeight, paperRadius(this.labelProps));
    } else {
      this.drawLabelPaper(ctx);
    }
    // Keep the paper path current for the grid. No aids in exported images.
    if (this.gridEnabled && live) {
      this.drawPaperGrid(ctx);
    }
    // The PNG is already marked on preprinted cable stock. Only the live
    // editor may add a missing guide, never a thumbnail or output surface.
    if (this.labelProps.shape === "circle" ||
        (paper?.cable && (!live || (showArt && paper.cable.printedFold)))) {
      ctx.restore();
      return;
    }

    const bb = this.getLabelBounds();
    const fold = this.getFoldInfo();
    const roundRadius = paperRadius(this.labelProps);

    // Draw separator

    ctx.strokeStyle = this.GRAY;
    const guideScale = paper?.cable ? 1 / this.virtualZoomRatio : 1;
    ctx.lineWidth = paper?.cable ? guideScale : this.SEPARATOR_LINE_WIDTH;
    ctx.setLineDash([8 * guideScale, 8 * guideScale]);
    ctx.beginPath();

    if (fold.axis === "horizontal") {
      fold.points.forEach((x) => {
        ctx.moveTo(bb.startX + roundRadius, x);
        ctx.lineTo(bb.endX - roundRadius, x);
      });
    } else if (fold.axis === "vertical") {
      fold.points.forEach((y) => {
        ctx.moveTo(y, bb.startY + roundRadius);
        ctx.lineTo(y, bb.endY - roundRadius);
      });
    }

    ctx.stroke();

    ctx.restore();
  }

  private gridTile?: { zoom: number; pattern: CanvasPattern };

  private drawPaperGrid(ctx: CanvasRenderingContext2D) {
    // Repeat a small tile instead of visiting every intersection on large stock.
    // Translate by half a tile so the centres are multiples of GRID_SIZE in
    // document space, even for stock with a non-zero usable left/top edge.
    const scale = 4;
    const zoom = this.virtualZoomRatio;
    if (this.gridTile?.zoom !== zoom) {
      const tile = document.createElement("canvas");
      tile.width = tile.height = GRID_SIZE * scale;
      const brush = tile.getContext("2d");
      if (!brush) return;
      brush.fillStyle = "rgba(51, 96, 145, 0.42)";
      brush.beginPath();
      brush.arc(tile.width / 2, tile.height / 2, Math.min(1, 0.85 / zoom) * scale, 0, 2 * Math.PI);
      brush.fill();
      const pattern = ctx.createPattern(tile, "repeat");
      if (!pattern) return;
      this.gridTile = { zoom, pattern };
    }

    ctx.save();
    ctx.clip();
    // A rotated circular stock or a rounded stock with a tail can also be
    // bounded by the printable rectangle. Intersect both clips.
    const bb = this.getLabelBounds();
    ctx.beginPath();
    ctx.rect(bb.startX, bb.startY, bb.width, bb.height);
    ctx.clip();
    ctx.translate(-GRID_SIZE / 2, -GRID_SIZE / 2);
    ctx.scale(1 / scale, 1 / scale);
    ctx.fillStyle = this.gridTile.pattern;
    ctx.fillRect(0, 0, (this.labelWidth + GRID_SIZE) * scale, (this.labelHeight + GRID_SIZE) * scale);
    ctx.restore();
  }

  /** Paint only the paper stock in document coordinates, including its physical tail. */
  drawLabelPaper(ctx: PaperBrush) {
    ctx.fillStyle = "white";
    if (this.labelProps.shape === "circle") {
      ctx.beginPath();
      const radius = circleRadius(this.labelWidth, this.labelHeight, this.labelProps.paperTurns);
      ctx.arc(this.labelWidth / 2, this.labelHeight / 2, radius, 0, 2 * Math.PI);
      ctx.fill();
      return;
    }

    const roundRadius = paperRadius(this.labelProps);
    const bb = this.getLabelBounds();
    const fold = this.getFoldInfo();
    // Use the same effective tail as getLabelBounds, including the original
    // right edge for a document that never stored a direction.
    const tailLength = effectiveTailLength({
      ...this.labelProps,
      size: { width: this.labelWidth, height: this.labelHeight },
    });
    const tailPos = resolvedTailPosition(this.labelProps);

    // Draw tail
    ctx.fillStyle = this.GRAY;

    ctx.beginPath();
    if (tailLength > 0) {
      if (tailPos === "right") {
        ctx.rect(
          bb.endX - roundRadius,
          bb.endY / 2 - this.TAIL_WIDTH / 2,
          this.labelWidth - bb.endX + roundRadius,
          this.TAIL_WIDTH,
        );
      } else if (tailPos === "bottom") {
        ctx.rect(
          bb.endX / 2 - this.TAIL_WIDTH / 2,
          bb.endY - roundRadius,
          this.TAIL_WIDTH,
          this.labelHeight - bb.endY + roundRadius,
        );
      } else if (tailPos === "left") {
        ctx.rect(
          0,
          bb.endY / 2 - this.TAIL_WIDTH / 2,
          bb.startX + roundRadius,
          this.TAIL_WIDTH,
        );
      } else if (tailPos === "top") {
        ctx.rect(
          bb.endX / 2 - this.TAIL_WIDTH / 2,
          0,
          this.TAIL_WIDTH,
          bb.startY + roundRadius,
        );
      }
    }
    ctx.fill();

    // Draw label(s)
    ctx.fillStyle = "white";

    ctx.beginPath();

    const splitParts = this.labelProps.splitParts ?? 2;

    if (this.labelProps.preprint) {
      tracePreprintBody(ctx, this.labelProps, bb.width, bb.height, bb.startX, bb.startY);
    } else if (this.labelProps.shape === "rounded_rect") {
      if (this.labelProps.split === "horizontal") {
        const segmentHeight = bb.height / splitParts;
        ctx.roundRect(
          bb.startX,
          bb.startY,
          bb.width,
          segmentHeight,
          roundRadius,
        ); // First part
        fold.points.forEach((y) =>
          ctx.roundRect(bb.startX, y, bb.width, segmentHeight, roundRadius),
        ); // Other parts
      } else if (this.labelProps.split === "vertical") {
        const segmentWidth = bb.width / splitParts;
        ctx.roundRect(
          bb.startX,
          bb.startY,
          segmentWidth,
          bb.height,
          roundRadius,
        ); // First part
        fold.points.forEach((x) =>
          ctx.roundRect(x, bb.startY, segmentWidth, bb.height, roundRadius),
        ); // Other parts
      } else {
        ctx.roundRect(0, 0, this.labelWidth, this.labelHeight, roundRadius);
      }
    } else {
      ctx.rect(bb.startX, bb.startY, bb.width, bb.height);
    }

    ctx.fill();
  }

  setPdfActivePageId(pageId: string | null) {
    if (this.pdfActivePageId === pageId) return;
    this.pdfActivePageId = pageId;
    this.requestRenderAll();
  }

  private isInactivePdfPageLayer(object: object): boolean {
    if (this.pdfActivePageId == null) return false;
    const meta = readPdfPageMeta(object);
    return meta !== null && meta.pageId !== this.pdfActivePageId;
  }

  cableEditingCenter(object: object) {
    if (!this.editorDisplay || !hasCablePair(this.labelProps, object)) return;
    return new fabric.Point(this.labelWidth / 2, this.labelHeight / 2).transform(this.viewportTransform);
  }

  private opposite(point: fabric.Point) {
    return new fabric.Point(this.labelWidth - point.x, this.labelHeight - point.y);
  }

  override _checkTarget(obj: fabric.FabricObject, pointer: fabric.Point): boolean {
    if (this.isInactivePdfPageLayer(obj)) return false;
    return super._checkTarget(obj, pointer) ||
      (hasCablePair(this.labelProps, obj) && super._checkTarget(obj, this.opposite(pointer)));
  }

  private pairGesture?: fabric.FabricObject;

  /** Reflect the pressed point, then keep the same frame for the whole
   * gesture, including a drag across the fold. Fabric edits the original
   * object, so text selection, snapping and history all share one source. */
  override _cacheTransformEventData(event: fabric.TPointerEvent) {
    super._cacheTransformEventData(event);
    const point = this._scenePoint;
    const target = this._targetInfo?.target;
    if (!this.labelProps.preprint?.cable || !point) return;
    const down = event.type === "mousedown" || event.type === "pointerdown" || event.type === "touchstart";
    const onCopy = target && hasCablePair(this.labelProps, target) && !super._checkTarget(target, point) &&
      !(target === this.getActiveObject() && target.findControl(this._viewportPoint!, fabric.util.isTouchEvent(event))) &&
      super._checkTarget(target, this.opposite(point));
    if (down) this.pairGesture = onCopy ? target : undefined;
    const pairedDrag = this.pairGesture && (!this._currentTransform || this._currentTransform.target === this.pairGesture);
    if (pairedDrag || (event.type === "dblclick" && onCopy)) {
      // Only the source has resize handles. Leave the viewport point at the real pointer.
      this._scenePoint = this.opposite(point);
    }
  }

  override collectObjects(
    bbox: { left: number; top: number; width: number; height: number },
    options?: { includeIntersecting?: boolean },
  ) {
    let objects = super.collectObjects(bbox, options);
    if (this.labelProps.preprint?.cable) {
      const matches = new Set(objects);
      for (const object of super.collectObjects({
        ...bbox, left: this.labelWidth - bbox.left - bbox.width, top: this.labelHeight - bbox.top - bbox.height,
      }, options)) {
        if (hasCablePair(this.labelProps, object)) matches.add(object);
      }
      objects = this.getObjects().reverse().filter(object => matches.has(object));
    }
    if (this.pdfActivePageId == null) return objects;
    return objects.filter(object => !this.isInactivePdfPageLayer(object));
  }

  override _renderObjects(
    ctx: CanvasRenderingContext2D,
    objects: fabric.FabricObject[],
  ) {
    if (this.pdfActivePageId != null) {
      objects = objects.filter(object => !this.isInactivePdfPageLayer(object));
    }
    let transform: { a: number; b: number; c: number; d: number } | undefined;
    try {
      if (typeof ctx.getTransform === "function") transform = ctx.getTransform();
    } catch {
      // Test or non-2D contexts fall back to document scale.
    }
    const restoreTone = prepareImageToneForObjects(
      objects,
      outputScaleFromTransform(transform),
      { strict: this.imageToneStrict },
    );
    // Only the live editor's own lower canvas uses native clarity drawing.
    // Offscreen exports, thumbnails and print scenes (which render through
    // temporary or detached canvases) keep Fabric's ordinary cache path.
    const previous = this.paintingEditor;
    try {
      this.paintingEditor = this.editorDisplay && ctx === this.contextContainer && ctx.canvas === this.lowerCanvasEl;
      const restoreTextClarity = this.paintingEditor ? prepareEditorTextClarity(objects) : undefined;
      try {
        if (this.labelProps.preprint?.cable && (this.paintingEditor || ctx === this.thumbnailContext)) {
          for (const object of objects) {
            object.render(ctx);
            if (hasCablePair(this.labelProps, object)) renderCablePlacement(ctx, object, this.labelWidth, this.labelHeight);
          }
        } else {
          super._renderObjects(ctx, objects);
        }
      } finally {
        restoreTextClarity?.();
      }
    } finally {
      this.paintingEditor = previous;
      restoreTone();
    }

    const activeObjectCount = this.renderActiveObjectCount ?? this.getActiveObjects().length;
    if (this.labelProps.preprint?.cable && (this.labelProps.mirror ?? "none") === "none") return;
    if (!this.highlightMirror || activeObjectCount > 1) {
      return;
    }

    ctx.save();

    objects.forEach((obj) => {
      const infos = this.getMirroredObjectCoords(obj);
      infos.forEach((info) => {
        // Each guide must return to the caller's label plane. Fabric entered
        // _renderObjects after applying the editor margin, so restoring past
        // the outer save would draw later folds at unpadded coordinates.
        ctx.save();
        const bbox = obj.getBoundingRect();
        ctx.fillStyle = this.MIRROR_GHOST_COLOR;
        ctx.fillRect(
          info.pos.x - bbox.width / 2,
          info.pos.y - bbox.height / 2,
          bbox.width,
          bbox.height,
        );
        ctx.restore();
      });
    });
    ctx.restore();
  }

  override drawControls(ctx: CanvasRenderingContext2D) {
    super.drawControls(ctx);
    if (!this.editorDisplay || !this.labelProps.preprint?.cable) return;
    for (const object of this.getActiveObjects()) {
      if (!hasCablePair(this.labelProps, object) || !object.visible) continue;
      ctx.save();
      ctx.beginPath();
      for (const p of object.getCoords()) {
        const point = this.opposite(p).transform(this.viewportTransform);
        ctx.lineTo(point.x, point.y);
      }
      ctx.closePath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = TABLE_GUIDES.focus;
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Return new object positions (origin is center) if object needs mirroring
   **/
  getMirroredObjectCoords(obj: fabric.FabricObject): MirrorInfo[] {
    const fold = this.getFoldInfo();
    const result: MirrorInfo[] = [];
    if (hasCablePair(this.labelProps, obj)) {
      return [{ pos: this.opposite(obj.getCenterPoint()), flip: true }];
    }

    if (
      fold.axis === "none" ||
      !(this.labelProps.mirror === "flip" || this.labelProps.mirror === "copy")
    ) {
      return result;
    }

    const bounds = this.getLabelBounds();
    // ActiveSelection members also need their document center for output.
    const center = obj.getCenterPoint();
    const copyPositions = () => {
      // Keep the original forward repeats for old documents. When a quarter
      // turn reversed the segment axis relative to the page, repeat in the
      // mapped opposite direction so every copy stays in its old fold slot.
      const sign = this.labelProps.mirrorCopyReversed ? -1 : 1;
      const origin = fold.axis === "vertical" ? bounds.startX : bounds.startY;
      const coordinate = fold.axis === "vertical" ? center.x : center.y;
      for (const foldAt of fold.points) {
        const target = coordinate + sign * (foldAt - origin);
        const pos = fold.axis === "vertical"
          ? new fabric.Point(target, center.y)
          : new fabric.Point(center.x, target);
        result.push({ pos, flip: false });
      }
    };
    if (this.labelProps.mirror === "copy") {
      copyPositions();
    } else if (fold.points.length === 1) {
      const foldAt = fold.points[0];
      const pos = fold.axis === "vertical"
        ? new fabric.Point(foldAt + (foldAt - center.x), bounds.startY + bounds.endY - center.y)
        : new fabric.Point(bounds.startX + bounds.endX - center.x, foldAt + (foldAt - center.y));
      result.push({ pos, flip: true });
    }
    // Flip has no second placement when the label has more than one fold. The
    // original renderer left such a source unmirrored; an untouched older
    // document keeps that print output. A new edit or preset changes the
    // three-or-more-part choice to copy before it is stored.
    return result;
  }

  /** Clone mirrored objects and add them to canvas */
  async createMirroredObjects(outputDpmm?: number) {
    const objects = this.getObjects();
    let inserted = 0;
    for (const [index, obj] of objects.entries()) {
      const infos = this.getMirroredObjectCoords(obj);

      for (const info of infos) {
        const newObj = await obj.clone();
        let position = info.pos;
        if (obj.labelDeskCablePair && outputDpmm && outputDpmm !== this.labelProps.dpmm &&
            this.labelProps.preprint?.cable) {
          // At 300 dpi each body axis is rounded to an integral dot. Use
          // that exact center in the output frame rather than the scaled
          // 203 dpi center. Keep the original and its editable grid intact.
          const body = preprintSize(this.labelProps.preprint, this.labelProps.paperTurns, outputDpmm);
          const ratio = outputDpmm / this.labelProps.dpmm;
          position = new fabric.Point(body.width / ratio, body.height / ratio).subtract(obj.getCenterPoint());
        }
        newObj.setPositionByOrigin(position, "center", "center");
        if (info.flip) {
          newObj.centeredRotation = true;
          newObj.rotate((newObj.angle + 180) % 360);
        }
        newObj.setCoords();
        followContentClips(obj, newObj);
        if (hasCablePair(this.labelProps, obj)) {
          delete newObj.labelDeskCablePair;
          turnLinkedBarEdges(newObj);
          this.insertAt(index + 1 + inserted++, newObj);
        } else {
          this.add(newObj);
        }
      }
    }
  }

  /** Centers object horizontally in the canvas or label part */
  override centerObjectH(object: fabric.FabricObject): void {
    const pos = object.getPointByOrigin("center", "center");
    const region = this.getObjectCenterBounds(object);
    pos.setX(region.startX + region.width / 2);
    object.setPositionByOrigin(pos, "center", "center");
    // Keep the original split behaviour, which leaves coordinates to the
    // following vertical centre / explicit caller update.
    if ((this.labelProps.split ?? "none") === "none") object.setCoords();
  }

  /** Centers object vertically in the canvas or label part */
  override centerObjectV(object: fabric.FabricObject): void {
    const pos = object.getPointByOrigin("center", "center");
    const region = this.getObjectCenterBounds(object);
    pos.setY(region.startY + region.height / 2);
    object.setPositionByOrigin(pos, "center", "center");
    if ((this.labelProps.split ?? "none") === "none") object.setCoords();
  }

  /**
   * Printable rectangle that centering uses for this object: the label bounds
   * without its tail, narrowed to the fold segment containing the object's
   * current center. Sizing controls must use this same rectangle instead of
   * the full label so they cannot scale an object across a fold or tail.
   */
  getObjectCenterBounds(object: fabric.FabricObject): LabelBounds {
    const pos = object.getPointByOrigin("center", "center");
    return this.getCenterBoundsAt(pos.x, pos.y);
  }

  /**
   * Printable rectangle for a newly inserted object. New objects start near
   * the label origin, which can lie outside the printable area when a leading
   * tail shifts the first fold segment inward. Clamp the insertion point into
   * the label before resolving its segment so that case still targets the
   * first segment instead of falling back to the whole label.
   */
  getInsertionBounds(object: fabric.FabricObject): LabelBounds {
    const bounds = this.getLabelBounds();
    const pos = object.getPointByOrigin("center", "center");
    return this.getCenterBoundsAt(
      Math.min(Math.max(pos.x, bounds.startX), bounds.endX),
      Math.min(Math.max(pos.y, bounds.startY), bounds.endY),
    );
  }

  private getCenterBoundsAt(x: number, y: number): LabelBounds {
    const bounds = this.getLabelBounds();
    const fold = this.getFoldInfo();
    let { startX, startY, endX, endY } = bounds;

    if (fold.axis === "vertical") {
      fold.segments.forEach((seg) => {
        if (x >= seg.start && x <= seg.end) {
          startX = seg.start;
          endX = seg.end;
        }
      });
    } else if (fold.axis === "horizontal") {
      fold.segments.forEach((seg) => {
        if (y >= seg.start && y <= seg.end) {
          startY = seg.start;
          endY = seg.end;
        }
      });
    }

    return {
      startX,
      startY,
      endX,
      endY,
      width: endX - startX,
      height: endY - startY,
    };
  }

  /** Center an object in an already resolved printable rectangle. */
  centerObjectInBounds(object: fabric.FabricObject, bounds: LabelBounds): void {
    const pos = new fabric.Point(
      bounds.startX + bounds.width / 2,
      bounds.startY + bounds.height / 2,
    );
    object.setPositionByOrigin(pos, "center", "center");
    object.setCoords();
  }

  /** Centers object in the label (not the padded canvas element). */
  override centerObject(object: fabric.FabricObject): void {
    this.centerObjectH(object);
    this.centerObjectV(object);
    this.requestRenderAll();
  }
}
