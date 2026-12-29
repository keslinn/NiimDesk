import * as fabric from "fabric";
import { controlIcons, type IconShape } from "$/icons/hugeicons";

/** R14 selection chrome: sizes are CSS screen pixels at every editor zoom. */
export const SELECTION_BLUE = "#2456a6";
export const SELECTION_WHITE = "#ffffff";
export const SELECTION_BORDER_WIDTH = 1;
export const SCALE_HANDLE_SIZE = 7;
export const SCALE_HANDLE_BORDER = 1;
export const ROTATION_HANDLE_DIAMETER = 10;
export const ROTATION_HANDLE_RADIUS = ROTATION_HANDLE_DIAMETER / 2;
export const ROTATION_CONNECTOR_LENGTH = 20;
export const ROTATION_HANDLE_OFFSET = ROTATION_CONNECTOR_LENGTH + ROTATION_HANDLE_RADIUS;
export const SCALE_MOUSE_HIT_SIZE = 18;
export const SCALE_TOUCH_HIT_SIZE = 28;
export const ROTATION_MOUSE_HIT_RADIUS = 10;
export const ROTATION_TOUCH_HIT_RADIUS = 15;
/** CSS margin around the label needed to display and hit an edge rotation handle. */
export const ROTATION_HANDLE_MARGIN = ROTATION_HANDLE_OFFSET + ROTATION_TOUCH_HIT_RADIUS;

/**
 * Rotating snaps only near the four quarter turns. Fabric's mature
 * rotationWithSnapping compares the threshold with `<`; its trigonometry
 * reports an exact 10-degree drag as 9.999999999999998, so keep the numeric
 * threshold just inside the strict 10-degree boundary.
 */
export const ROTATION_SNAP_ANGLE = 90;
export const ROTATION_SNAP_TOLERANCE = 10;
export const ROTATION_SNAP_THRESHOLD = ROTATION_SNAP_TOLERANCE - 1e-9;

type ZoomCanvas = fabric.Canvas & { getVirtualZoom?: () => number };

/** The rotation cursor reuses LabelDesk's local Hugeicons Rotate01Icon path. */
const cursorIcon = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${SELECTION_BLUE}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">`,
  ...(controlIcons.rotate as readonly IconShape[]).map((shape) => {
    if ("d" in shape) return `<path d="${shape.d}"/>`;
    if ("r" in shape) return `<circle cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}"/>`;
    return `<ellipse cx="${shape.cx}" cy="${shape.cy}" rx="${shape.rx}" ry="${shape.ry}"/>`;
  }),
  "</svg>",
].join("");

export const ROTATION_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(cursorIcon)}") 8 8, crosshair`;

const canvasZoom = (canvas?: fabric.Canvas | null): number => {
  const zoom = (canvas as ZoomCanvas | undefined)?.getVirtualZoom?.();
  return typeof zoom === "number" && Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
};

const hasFixedControls = (canvas?: fabric.Canvas | null): boolean =>
  typeof (canvas as ZoomCanvas | undefined)?.getVirtualZoom === "function";

type AngleObject = {
  getTotalAngle(): number;
  group?: unknown;
  flipX?: boolean;
};

const controlAngle = (object: AngleObject): number =>
  object.getTotalAngle() - (object.group && object.flipX ? 180 : 0);

const isRotationAction = (control: fabric.Control): boolean => control.actionName === "rotate";

const isRotationControl = (key: string, control: fabric.Control): boolean =>
  key === "mtr" || isRotationAction(control);

const SCALE_CURSORS = [
  "e-resize", "se-resize", "s-resize", "sw-resize",
  "w-resize", "nw-resize", "n-resize", "ne-resize",
] as const;
const CORNER_SCALE_INDEX: Record<string, number> = { tl: 5, tr: 7, br: 1, bl: 3 };

/**
 * Fabric derives corner cursors from the centre-to-handle vector, so the
 * object's aspect ratio shifts wide/tall corners away from their diagonal.
 * Use the corner itself and the object's actual rotation instead, rounding to
 * the nearest 45-degree direction. Non-resize results stay untouched.
 */
export const cornerScaleCursor = (
  cursor: string,
  key: string,
  object: AngleObject,
): string => {
  const base = CORNER_SCALE_INDEX[key];
  if (base === undefined || !(SCALE_CURSORS as readonly string[]).includes(cursor)) return cursor;
  const angle = (((controlAngle(object) % 360) + 360) % 360);
  const turns = Math.round(angle / 45);
  return SCALE_CURSORS[(base + turns) % SCALE_CURSORS.length];
};

const hitPolygon = (x: number, y: number, half: number, angleDegrees: number) => {
  const radians = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const corner = (dx: number, dy: number) => new fabric.Point(
    x + dx * cos - dy * sin,
    y + dx * sin + dy * cos,
  );
  return {
    tl: corner(-half, -half),
    tr: corner(half, -half),
    br: corner(half, half),
    bl: corner(-half, half),
  };
};

type HitBox = { tl: fabric.Point; tr: fabric.Point; br: fabric.Point; bl: fabric.Point };
type ControlCoord = fabric.Point & { corner: HitBox; touchCorner: HitBox };
type FindControlResult = { key: string; control: fabric.Control; coord: ControlCoord } | undefined;
type SelectionObject = AngleObject & {
  canvas?: fabric.Canvas;
  getCenterPoint(): fabric.Point;
  hasControls: boolean;
  __corner?: string;
  controls: Record<string, fabric.Control>;
  oCoords?: Record<string, ControlCoord>;
  borderScaleFactor: number;
  getCanvasRetinaScaling(): number;
  findControl(pointer: fabric.Point, forTouch?: boolean): FindControlResult;
  _calcCornerCoords?: (control: fabric.Control, position: fabric.Point) => {
    corner: HitBox;
    touchCorner: HitBox;
  };
  drawControls(ctx: CanvasRenderingContext2D, styleOverride?: Record<string, unknown>): void;
  drawControlsConnectingLines(ctx: CanvasRenderingContext2D, size: fabric.Point): void;
  drawBorders(ctx: CanvasRenderingContext2D, options: unknown, styleOverride?: Record<string, unknown>): void;
};

const PATCHED = Symbol.for("labeldesk.selectionControls");

/** Install the fixed-screen selection chrome on Fabric's control APIs. */
export const configureSelectionControls = (): void => {
  const controlPrototype = fabric.Control.prototype as typeof fabric.Control.prototype & {
    [PATCHED]?: boolean;
  };
  if (!controlPrototype[PATCHED]) {
    controlPrototype[PATCHED] = true;
    const originalPositionHandler = fabric.Control.prototype.positionHandler;
    fabric.Control.prototype.positionHandler = function (
      this: fabric.Control,
      dim: fabric.Point,
      finalMatrix: fabric.TMat2D,
      fabricObject: fabric.InteractiveFabricObject,
      currentControl: fabric.Control = this,
    ) {
      if (hasFixedControls(fabricObject.canvas) && isRotationAction(currentControl)) {
        const zoom = canvasZoom(fabricObject.canvas);
        return new fabric.Point(
          currentControl.x * dim.x,
          currentControl.y * dim.y - ROTATION_HANDLE_OFFSET / zoom,
        ).transform(finalMatrix);
      }
      return originalPositionHandler.call(this, dim, finalMatrix, fabricObject, currentControl);
    };
  }

  const prototype = fabric.InteractiveFabricObject.prototype as unknown as SelectionObject & {
    [PATCHED]?: boolean;
  };
  if (prototype[PATCHED]) return;
  prototype[PATCHED] = true;

  const originalFindControl = prototype.findControl;
  prototype.findControl = function (pointer: fabric.Point, forTouch = false) {
    if (!hasFixedControls(this.canvas)) return originalFindControl.call(this, pointer, forTouch);
    if (!this.hasControls || !this.canvas) return;
    this.__corner = undefined;
    if ((this.canvas.getActiveObject() as unknown) !== this) return;
    const zoom = canvasZoom(this.canvas);
    const angle = controlAngle(this);
    const radians = (-angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const localPoint = (dx: number, dy: number) => ({
      x: dx * cos - dy * sin,
      y: dx * sin + dy * cos,
    });
    const half = (forTouch ? SCALE_TOUCH_HIT_SIZE : SCALE_MOUSE_HIT_SIZE) / 2;
    let best: FindControlResult;
    let bestDistance = Number.POSITIVE_INFINITY;
    const visible: {
      key: string;
      control: fabric.Control;
      coord: ControlCoord;
      dx: number;
      dy: number;
      localX: number;
      localY: number;
    }[] = [];
    for (const [key, control] of Object.entries(this.controls)) {
      if (!control.getVisibility(this as unknown as fabric.InteractiveFabricObject, key)) continue;
      const coord = this.oCoords?.[key];
      if (!coord) continue;
      const dx = (pointer.x - coord.x) * zoom;
      const dy = (pointer.y - coord.y) * zoom;
      const local = localPoint(dx, dy);
      visible.push({ key, control, coord, dx, dy, localX: local.x, localY: local.y });
      let active = false;
      if (isRotationControl(key, control)) {
        const radius = forTouch ? ROTATION_TOUCH_HIT_RADIUS : ROTATION_MOUSE_HIT_RADIUS;
        active = Math.hypot(dx, dy) <= radius;
      } else {
        active = Math.abs(local.x) <= half && Math.abs(local.y) <= half;
      }
      if (!active) continue;
      // Overlapping hit areas belong to the handle whose visible centre is nearest.
      const distance = Math.hypot(dx, dy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { key, control, coord };
      }
    }
    if (!best) return;
    if (!isRotationControl(best.key, best.control)) {
      // Small objects can have expanded scale hit areas covering the centre.
      // Once they overlap the centre, keep visible handle footprints clickable
      // but reserve the remaining object interior for dragging from its centre.
      const center = this.getCenterPoint().transform(this.canvas.viewportTransform);
      let crowded = false;
      for (const candidate of visible) {
        if (isRotationControl(candidate.key, candidate.control)) continue;
        const relative = localPoint(
          (candidate.coord.x - center.x) * zoom,
          (candidate.coord.y - center.y) * zoom,
        );
        if (Math.abs(relative.x) <= half && Math.abs(relative.y) <= half) {
          crowded = true;
          break;
        }
      }
      if (crowded) {
        const visibleHalf = SCALE_HANDLE_SIZE / 2;
        const onVisibleHandle = (candidate: typeof visible[number]) => {
          if (isRotationControl(candidate.key, candidate.control)) {
            return Math.hypot(candidate.dx, candidate.dy) <= ROTATION_HANDLE_RADIUS;
          }
          return Math.abs(candidate.localX) <= visibleHalf && Math.abs(candidate.localY) <= visibleHalf;
        };
        const centerDistance = Math.hypot(
          (pointer.x - center.x) * zoom,
          (pointer.y - center.y) * zoom,
        );
        let nearestVisible: (typeof visible)[number] | undefined;
        let nearestVisibleDistance = Number.POSITIVE_INFINITY;
        let nearestVisibleCenter = Number.POSITIVE_INFINITY;
        for (const candidate of visible) {
          const distance = Math.hypot(candidate.dx, candidate.dy);
          if (distance < nearestVisibleCenter) nearestVisibleCenter = distance;
          if (!onVisibleHandle(candidate)) continue;
          if (distance < nearestVisibleDistance) {
            nearestVisibleDistance = distance;
            nearestVisible = candidate;
          }
        }
        const corners = ["tl", "tr", "br", "bl"].map(key => this.oCoords?.[key]);
        const inside = corners.every((corner): corner is ControlCoord => Boolean(corner)) &&
          fabric.Intersection.isPointInPolygon(pointer, corners);
        if (nearestVisible) {
          // When a visible handle overlaps the crowded centre, split their
          // shared area by distance to the two centres. The handle centre and
          // its far half keep scaling/rotating; the centre keeps dragging,
          // including a browser landing slightly off the exact centre.
          if (centerDistance <= nearestVisibleDistance) return;
        } else if (inside || centerDistance <= nearestVisibleCenter) {
          // Keep the existing interior protection, and also protect the centre
          // of degenerate shapes (e.g. lines) whose corners enclose no area.
          return;
        }
      }
    }
    this.__corner = best.key;
    return best;
  };

  const originalCalcCornerCoords = prototype._calcCornerCoords;
  if (originalCalcCornerCoords) {
    prototype._calcCornerCoords = function (control: fabric.Control, position: fabric.Point) {
      if (!hasFixedControls(this.canvas)) return originalCalcCornerCoords.call(this, control, position);
      const zoom = canvasZoom(this.canvas);
      const angle = controlAngle(this);
      if (isRotationAction(control)) {
        const radius = Math.max(ROTATION_MOUSE_HIT_RADIUS, ROTATION_TOUCH_HIT_RADIUS) / zoom;
        const box = hitPolygon(position.x, position.y, radius, angle);
        return { corner: box, touchCorner: box };
      }
      const mouse = hitPolygon(position.x, position.y, SCALE_MOUSE_HIT_SIZE / 2 / zoom, angle);
      const touch = hitPolygon(position.x, position.y, SCALE_TOUCH_HIT_SIZE / 2 / zoom, angle);
      return { corner: mouse, touchCorner: touch };
    };
  }

  const originalDrawControls = prototype.drawControls;
  prototype.drawControls = function (ctx: CanvasRenderingContext2D, styleOverride = {}) {
    if (!hasFixedControls(this.canvas)) return originalDrawControls.call(this, ctx, styleOverride);
    const zoom = canvasZoom(this.canvas);
    const dpr = this.getCanvasRetinaScaling() / zoom;
    const angle = controlAngle(this);
    const radians = (angle * Math.PI) / 180;
    const dirX = Math.sin(radians);
    const dirY = -Math.cos(radians);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.setLineDash([]);

    for (const [key, control] of Object.entries(this.controls)) {
      if (!control.withConnection ||
          !control.getVisibility(this as unknown as fabric.InteractiveFabricObject, key)) continue;
      if (!isRotationControl(key, control)) continue;
      const p = this.oCoords?.[key];
      if (!p) continue;
      const centerX = p.x * zoom;
      const centerY = p.y * zoom;
      const startX = centerX - dirX * ROTATION_HANDLE_OFFSET;
      const startY = centerY - dirY * ROTATION_HANDLE_OFFSET;
      const endX = centerX - dirX * ROTATION_HANDLE_RADIUS;
      const endY = centerY - dirY * ROTATION_HANDLE_RADIUS;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(endX, endY);
      ctx.lineWidth = SELECTION_BORDER_WIDTH;
      ctx.strokeStyle = SELECTION_BLUE;
      ctx.stroke();
    }

    for (const [key, control] of Object.entries(this.controls)) {
      if (!control.getVisibility(this as unknown as fabric.InteractiveFabricObject, key)) continue;
      const p = this.oCoords?.[key];
      if (!p) continue;
      const x = p.x * zoom;
      const y = p.y * zoom;
      ctx.save();
      ctx.translate(x, y);
      if (isRotationControl(key, control)) {
        ctx.beginPath();
        ctx.arc(0, 0, ROTATION_HANDLE_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = SELECTION_WHITE;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, 0, ROTATION_HANDLE_RADIUS - SELECTION_BORDER_WIDTH / 2, 0, Math.PI * 2);
        ctx.lineWidth = SELECTION_BORDER_WIDTH;
        ctx.strokeStyle = SELECTION_BLUE;
        ctx.stroke();
      } else {
        ctx.rotate(radians);
        const half = SCALE_HANDLE_SIZE / 2;
        ctx.fillStyle = SELECTION_WHITE;
        ctx.fillRect(-half, -half, SCALE_HANDLE_SIZE, SCALE_HANDLE_SIZE);
        ctx.lineWidth = SCALE_HANDLE_BORDER;
        ctx.strokeStyle = SELECTION_BLUE;
        ctx.strokeRect(
          -half + SCALE_HANDLE_BORDER / 2,
          -half + SCALE_HANDLE_BORDER / 2,
          SCALE_HANDLE_SIZE - SCALE_HANDLE_BORDER,
          SCALE_HANDLE_SIZE - SCALE_HANDLE_BORDER,
        );
      }
      ctx.restore();
    }
    ctx.restore();
  };

  const originalConnectingLines = prototype.drawControlsConnectingLines;
  prototype.drawControlsConnectingLines = function (ctx: CanvasRenderingContext2D, size: fabric.Point) {
    if (!hasFixedControls(this.canvas)) return originalConnectingLines.call(this, ctx, size);
    // The fixed-screen connector is painted with the handles in drawControls.
  };

  const originalDrawBorders = prototype.drawBorders;
  prototype.drawBorders = function (
    ctx: CanvasRenderingContext2D,
    options: unknown,
    styleOverride?: Record<string, unknown>,
  ) {
    const editing = (this as unknown as { isEditing?: boolean }).isEditing === true;
    if (!hasFixedControls(this.canvas) || editing) {
      return originalDrawBorders.call(this, ctx, options, styleOverride);
    }
    const zoom = canvasZoom(this.canvas);
    const lineWidth = SELECTION_BORDER_WIDTH / zoom;
    const previousFactor = this.borderScaleFactor;
    ctx.save();
    ctx.lineWidth = lineWidth;
    this.borderScaleFactor = lineWidth;
    try {
      originalDrawBorders.call(this, ctx, options, { ...styleOverride, borderColor: SELECTION_BLUE });
    } finally {
      this.borderScaleFactor = previousFactor;
      ctx.restore();
    }
  };
};
