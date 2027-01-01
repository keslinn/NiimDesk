import * as fabric from "fabric";
import { bidiLine, caretAt } from "./bidi-line";
import { hasExplicitColumn } from "$/utils/column_binding_format";
import { columnHistory, recordColumnHistory, sourceOffset } from "$/utils/column_binding_history";
import { findLargestFittingFontSize, MIN_FITTED_FONT_SIZE } from "$/utils/text_fit";

import type { Sequence } from "$/utils/sequence";
import type { CustomCanvas } from "./custom_canvas";

interface UniqueTextboxExtProps {
  labelDeskSequence?: Sequence;
  labelDeskReverse?: boolean;
  labelDeskMinUnderline?: boolean;
  labelDeskColumnHeight?: number;
  labelDeskHorizontalWidth?: number;
  labelDeskAutoWidth?: boolean;
  labelDeskAutoHeight?: boolean;
  labelDeskSavedColumnHeight?: number;
  labelDeskOtherShrink?: boolean;
  fontAutoSize: boolean;
}

const TEXTBOX_PROPS: Array<keyof UniqueTextboxExtProps> = ["fontAutoSize", "labelDeskSequence"];
const MIN_UNDERLINE_DOTS = 1.25;

/** Remove invisible padding at line ends without touching spaces between words. */
export const trimTrailingLineWhitespace = (text: string): string =>
  text.replace(/[ \t]+(?=\r?\n|$)/g, "");

const RTL_STRONG_CHAR_RE = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
const LETTER_RE = /\p{Letter}/u;

const detectTextDirection = (text: string): "ltr" | "rtl" | undefined => {
  for (const char of text) {
    if (RTL_STRONG_CHAR_RE.test(char)) {
      return "rtl";
    }
    if (LETTER_RE.test(char)) {
      return "ltr";
    }
  }
};

export const textboxExtDefaultValues: Partial<fabric.TClassProperties<TextboxExt>> = {
  fontAutoSize: false,
};

export interface TextboxExtProps extends fabric.TextboxProps, UniqueTextboxExtProps {}
export interface SerializedTextboxExtProps extends fabric.SerializedTextboxProps, UniqueTextboxExtProps {}

// Legacy "textbox" records use Fabric's plain text layout. Both textbox
// variants need the same touch lifecycle without changing their saved layout.
export class TouchTextbox<
  Props extends fabric.TOptions<fabric.TextboxProps> = Partial<fabric.TextboxProps>,
  SProps extends fabric.SerializedTextboxProps = fabric.SerializedTextboxProps,
  EventSpec extends fabric.ITextEvents = fabric.ITextEvents,
> extends fabric.Textbox<Props, SProps, EventSpec> {
  static override textLayoutProperties = [...fabric.Textbox.textLayoutProperties, "splitByGrapheme", "labelDeskColumnHeight", "labelDeskAutoWidth", "labelDeskAutoHeight"];
  static override cacheProperties = [...fabric.Textbox.cacheProperties, "splitByGrapheme", "labelDeskReverse", "labelDeskMinUnderline", "labelDeskColumnHeight", "labelDeskAutoWidth", "labelDeskAutoHeight"];
  declare labelDeskReverse?: boolean;
  declare labelDeskMinUnderline?: boolean;
  declare labelDeskColumnHeight?: number;
  declare labelDeskHorizontalWidth?: number;
  declare labelDeskAutoWidth?: boolean;
  declare labelDeskAutoHeight?: boolean;
  declare labelDeskSavedColumnHeight?: number;
  declare labelDeskOtherShrink?: boolean;

  // Fabric paints its caret and selection on a separate overlay. Project
  // that feedback too, so editing the opposite face works even at 500%
  // when the source itself may be outside the visible scroll area.
  override renderCursorOrSelection() {
    super.renderCursorOrSelection();
    if (!this.isEditing || !this.canvas?.contextTop) return;
    const center = (this.canvas as CustomCanvas).cableEditingCenter?.(this);
    if (!center) return;
    const ctx = this.canvas.contextTop;
    ctx.save();
    try {
      ctx.transform(-1, 0, 0, -1, 2 * center.x, 2 * center.y);
      super.renderCursorOrSelection();
    } finally { ctx.restore(); }
  }

  get verticalText() {
    return Number.isFinite(this.labelDeskColumnHeight) && this.labelDeskColumnHeight! > 0;
  }

  get autoHeight() {
    return this.verticalText && this.labelDeskAutoHeight === true;
  }

  // A positive column height still identifies vertical text in snapshots. Only
  // an explicit auto flag makes it follow the content, including in print clones.
  setVerticalText(enabled: boolean, availableHeight?: number) {
    if (enabled === this.verticalText) return;
    const sequence = "labelDeskSequence" in this && !!this.labelDeskSequence;
    let savedHeight = this.labelDeskSavedColumnHeight;
    if (enabled && sequence && availableHeight !== undefined) {
      // Standalone sequences retain the original fold-constrained layout.
      const count = this._unwrappedTextLines.reduce((n, line) => Math.max(n, line.length), 1);
      const length = count * this.fontSize + (count - 1) * this._getWidthOfCharSpacing();
      savedHeight = Math.max(this.fontSize, Math.min(availableHeight, length));
    }
    const patch: Record<string, unknown> = enabled ? {
      labelDeskHorizontalWidth: this.width,
      labelDeskColumnHeight: savedHeight ?? this.fontSize,
      labelDeskAutoHeight: savedHeight === undefined ? true : undefined,
      labelDeskSavedColumnHeight: undefined,
    } : {
      width: Number.isFinite(this.labelDeskHorizontalWidth) && this.labelDeskHorizontalWidth! > 0
        ? this.labelDeskHorizontalWidth : this.height,
      labelDeskSavedColumnHeight: this.autoHeight || sequence ? undefined : this.labelDeskColumnHeight,
      labelDeskColumnHeight: undefined, labelDeskAutoHeight: undefined, labelDeskHorizontalWidth: undefined,
    };
    // Shrink belongs to the inactive fixed frame, never to the new automatic axis.
    if ("fontAutoSize" in this && !sequence) {
      patch.labelDeskOtherShrink = this.fontAutoSize === true ? true : undefined;
      patch.fontAutoSize = (enabled ? savedHeight !== undefined : !this.labelDeskAutoWidth) && !!this.labelDeskOtherShrink;
    }
    this.set(patch as unknown as Partial<Props>);
    this.setControlsVisibility({ ml: !enabled, mr: !enabled });
  }

  setAutoHeight(enabled: boolean) {
    if (!this.verticalText || this.autoHeight === enabled || !this.editable) return false;
    this.set({
      labelDeskAutoHeight: enabled ? true : undefined,
      labelDeskColumnHeight: this.height,
      ...(enabled && "fontAutoSize" in this ? { fontAutoSize: false } : {}),
    });
    return true;
  }

  static override createControls() {
    const { controls } = super.createControls();
    for (const side of ["mt", "mb"]) {
      controls[side] = new fabric.Control({
        y: side === "mt" ? -0.5 : 0.5,
        actionName: "resizing",
        cursorStyleHandler: fabric.controlsUtils.scaleCursorStyleHandler,
        getVisibility(object, key) {
          return object instanceof TouchTextbox && object.verticalText && object.editable &&
            object.selectable && !object.lockScalingY && !object.group &&
            fabric.Control.prototype.getVisibility.call(this, object, key);
        },
        getActionHandler(_, object) {
          if (object instanceof TouchTextbox) return object.columnHeightDrag(side === "mt");
        },
      });
    }
    return { controls };
  }

  private columnHeightDrag(fromTop: boolean): fabric.TransformActionHandler {
    const { left, top, height, scaleY, labelDeskColumnHeight, labelDeskAutoHeight } = this;
    const opposite = fromTop ? "bottom" : "top";
    const anchor = this.getPositionByOrigin("center", opposite);
    const angle = fabric.util.degreesToRadians(this.angle);
    const axis = new fabric.Point(-Math.sin(angle), Math.cos(angle)).scalarDivide(scaleY);
    // Measure from the actual press within the hit area. Reflow can add columns
    // and move the centre, so neither the initial axis nor the anchor may drift.
    return fabric.controlsUtils.wrapWithFireEvent("resizing", (_, transform, x, y) => {
      const delta = (x - transform.ex) * axis.x + (y - transform.ey) * axis.y;
      if (Math.abs(delta) <= 1e-6) {
        if (!transform.actionPerformed) return false;
      } else {
        const requested = Math.max(1, height + (fromTop ? -delta : delta));
        if (requested === this.height) return false;
        this.set({ labelDeskAutoHeight: undefined, labelDeskColumnHeight: requested });
        // Fabric can clamp a short column to one glyph. Compare at the same
        // precision as auto layout so that clamping cannot turn it off.
        if (this.precisionCeil(this.height) !== this.precisionCeil(height)) {
          this.labelDeskColumnHeight = this.height;
          this.setPositionByOrigin(anchor, "center", opposite);
          return true;
        }
      }
      // Returning to the start, including a clamped no-op, preserves redo.
      this.set({ left, top, labelDeskColumnHeight, labelDeskAutoHeight });
      transform.actionPerformed = false;
      this.canvas?.requestRenderAll();
      return false;
    });
  }

  protected textAlignAnchorX(): fabric.TOriginX {
    const align = this.textAlign === "justify"
      ? (this.direction === "rtl" ? "right" : "left")
      : this.textAlign;
    return align.endsWith("right") ? "right" : align.endsWith("center") ? "center" : "left";
  }

  /** Keep the aligned edge and the authored vertical anchor while dimensions change. */
  protected autoWidthAnchor() {
    if (this.verticalText) return undefined;
    const originX = this.textAlignAnchorX();
    const legacyShrink = "fontAutoSize" in this &&
      (this as { fontAutoSize?: boolean }).fontAutoSize === true &&
      this.labelDeskAutoWidth !== true;
    const originY = legacyShrink ? "top" : (this.originY ?? "center");
    const position = this.getPositionByOrigin(originX, originY);
    return () => {
      this.setPositionByOrigin(position, originX, originY);
      this.setCoords();
      if (this.hiddenTextarea) this.updateTextareaPosition();
    };
  }

  captureInputAnchor() {
    if (!this.verticalText) return this.autoWidthAnchor();
    // Fabric's native input pins the top of a horizontal line using textAlign.
    // In a vertical column textAlign positions the glyphs inside the frame.
    // Its authored origin already represents the selected vertical fixed point.
    const { left, top } = this;
    return () => {
      this.set({ left, top });
      this.setCoords();
      if (this.hiddenTextarea) this.updateTextareaPosition();
    };
  }

  private precisionCeil(value: number): number {
    const precision = 10 ** fabric.config.NUM_FRACTION_DIGITS;
    return Math.ceil(value * precision - 1e-9) / precision;
  }

  /** Switch between auto-width and fixed-width editing without changing font size. */
  setAutoWidth(enabled: boolean): boolean {
    if (this.verticalText) return false;
    const next = enabled === true;
    if ((this.labelDeskAutoWidth === true) === next) return false;
    const restore = next ? undefined : this.autoWidthAnchor();
    const patch: Record<string, unknown> = {
      splitByGrapheme: true,
      labelDeskAutoWidth: next,
    };
    if (next && "fontAutoSize" in this) patch.fontAutoSize = false;
    this.set(patch as unknown as Partial<Props>);
    restore?.();
    return true;
  }

  /** A side-handle resize fixes the current frame and switches to grapheme wrapping. */
  beginWidthDrag(): (() => void) | undefined {
    if (this.verticalText) return undefined;
    if (this.labelDeskAutoWidth !== true && this.splitByGrapheme === true) return undefined;
    const previousAuto = this.labelDeskAutoWidth;
    const previousSplit = this.splitByGrapheme;
    const patch: Record<string, unknown> = { splitByGrapheme: true };
    if (this.labelDeskAutoWidth === true) patch.labelDeskAutoWidth = false;
    this.set(patch as unknown as Partial<Props>);
    return () => {
      const revert: Record<string, unknown> = { splitByGrapheme: previousSplit };
      revert.labelDeskAutoWidth = previousAuto;
      this.set(revert as unknown as Partial<Props>);
      if (previousAuto === undefined) delete (this as { labelDeskAutoWidth?: boolean }).labelDeskAutoWidth;
      this.setCoords();
    };
  }

  // Automatic dimensions use authored breaks only. Bypass Textbox wrapping so
  // spaces, letter spacing and kerning cannot split a line.
  override _splitTextIntoLines(text: string) {
    if (this.autoHeight || (this.labelDeskAutoWidth === true && !this.verticalText)) {
      return fabric.FabricText.prototype._splitTextIntoLines.call(this, text);
    }
    return super._splitTextIntoLines(text);
  }

  // In explicit fixed mode, keep an authored line whole when its real measured
  // width fits. Fabric's grapheme wrapper sums single glyphs and misses kerning.
  override _wrapLine(
    lineIndex: number,
    desiredWidth: number,
    graphemeData: Parameters<fabric.Textbox["_wrapLine"]>[2],
    reservedSpace = 0,
  ): string[][] {
    const fixedGrapheme = this.labelDeskAutoWidth === false && !this.verticalText && this.splitByGrapheme === true;
    const dynamicMinWidth = this.dynamicMinWidth;
    let wrapped: string[][];
    if (fixedGrapheme) {
      // Fabric measures every grapheme across all hard lines and lets the
      // widest one expand the wrapping width for the whole frame. Limit only
      // that shared measurement to the actual fixed frame so a wide glyph on
      // one line cannot keep other lines from wrapping. A single grapheme
      // wider than the frame still starts its own line unchanged.
      const limit = Math.max(0, desiredWidth - reservedSpace);
      const limited = graphemeData.largestWordWidth > limit
        ? { ...graphemeData, largestWordWidth: limit }
        : graphemeData;
      wrapped = super._wrapLine(lineIndex, desiredWidth, limited, reservedSpace);
    } else {
      wrapped = super._wrapLine(lineIndex, desiredWidth, graphemeData, reservedSpace);
    }
    // Fabric widens a Textbox to its widest single grapheme. Keep an explicit
    // fixed frame at its authored width and let overflowing ink reach the paper.
    if (fixedGrapheme) this.dynamicMinWidth = dynamicMinWidth;
    if (!fixedGrapheme || wrapped.length < 2) return wrapped;
    const line = graphemeData.wordsData[lineIndex]?.flatMap(({ word }) => word) ?? [];
    const width = this._measureWord(line, lineIndex) - this._getWidthOfCharSpacing();
    return line.length > 0 && width <= desiredWidth - reservedSpace ? [line] : wrapped;
  }

  /** Explicit fixed horizontal grapheme ink can extend past its authored frame. */
  private fixedGraphemeLineOverflow(): number {
    if (this.labelDeskAutoWidth !== false || this.verticalText || this.splitByGrapheme !== true ||
        !this._textLines?.length) return 0;
    const lineWidth = this._textLines.reduce((max, _, index) => Math.max(max, this.getLineWidth(index)), 0);
    return lineWidth - this.width;
  }

  // A tight fixed grapheme frame may be narrower than its single glyph. Keep
  // the authored frame while giving the cache room for the overflowing ink in
  // cache pixels at Fabric's actual draw zoom.
  override _getCacheCanvasDimensions() {
    const dims = super._getCacheCanvasDimensions();
    const overflow = this.fixedGraphemeLineOverflow();
    if (overflow > 0) dims.width += Math.ceil(overflow * dims.zoomX) * 2;
    return dims;
  }

  // A narrow fixed frame can sit fully offscreen while its overflowing glyph
  // ink still crosses painted paper. Fabric only tests the frame footprint and
  // skips drawing; let the canvas/paper clip the real ink instead.
  override isOnScreen(): boolean {
    if (!this.canvas) return false;
    return super.isOnScreen() || this.fixedGraphemeLineOverflow() > 0;
  }

  protected layoutAutoWidthDimensions(): void {
    const restore = this.width > 0 && this.height > 0 ? this.autoWidthAnchor() : undefined;
    this.splitByGrapheme = true;
    super.initDimensions();
    const measured = this.calcTextWidth();
    const width = Math.max(this.cursorWidth || 2, this.precisionCeil(measured));
    if (this.width !== width) {
      this.width = width;
      super.initDimensions();
    }
    restore?.();
  }

  // In Fabric's line model one wrapped line is one column. Keep the source
  // graphemes, style map and hard breaks intact. Only the inline axis changes.
  override initDimensions() {
    if (!this.initialized) return super.initDimensions();
    if (this.verticalText) {
      const { splitByGrapheme, width, height } = this;
      this.splitByGrapheme = true;
      this.width = this.labelDeskColumnHeight!;
      try {
        super.initDimensions();
        if (this.autoHeight) {
          // The vertical glyph advance is measured by _measureChar, including
          // styled runs. calcTextWidth excludes trailing character spacing.
          this.labelDeskColumnHeight = this.width = this.precisionCeil(this.calcTextWidth() || this.fontSize);
        }
        [this.width, this.height] = [this.height, this.width];
        // A narrower substituted row can reuse the same minimum-size Fabric
        // cache with the old fractional origin, changing monochrome edge pixels.
        if (width !== this.width || height !== this.height) this._removeCacheCanvas();
      } finally {
        this.splitByGrapheme = splitByGrapheme;
      }
      this.setControlsVisibility({ ml: false, mr: false });
      return;
    }
    if (this.labelDeskAutoWidth === true) {
      this.layoutAutoWidthDimensions();
      return;
    }
    super.initDimensions();
  }

  override _measureChar(...args: Parameters<fabric.Textbox["_measureChar"]>) {
    if (!this.verticalText) return super._measureChar(...args);
    const width = args[1].fontSize;
    return { width, kernedWidth: width };
  }

  override missingNewlineOffset(line: number, skipWrapping?: boolean): 0 | 1 {
    if (this.verticalText && !skipWrapping) return this.isEndOfWrapping(line) ? 1 : 0;
    return super.missingNewlineOffset(line, skipWrapping);
  }

  override _getLineLeftOffset(line: number) {
    if (!this.verticalText) return super._getLineLeftOffset(line);
    const space = Math.max(this.labelDeskColumnHeight!, this.dynamicMinWidth) - this.getLineWidth(line);
    if (this.textAlign.startsWith("justify") && !this.isEndOfWrapping(line)) return 0;
    return this.textAlign.endsWith("center") ? space / 2 : this.textAlign.endsWith("right") ? space : 0;
  }

  // Native backgrounds and decorations follow the column. Counter-rotate
  // each glyph below, leaving the object's angle and actual bounds alone.
  override _render(ctx: CanvasRenderingContext2D) {
    if (!this.verticalText) return super._render(ctx);
    const { width, height, direction } = this;
    ctx.save();
    try {
      ctx.rotate(Math.PI / 2);
      this.width = height;
      this.height = width;
      this.direction = "ltr";
      super._render(ctx);
    } finally {
      Object.assign(this, { width, height, direction });
      ctx.restore();
    }
  }

  override _renderTextDecoration(ctx: CanvasRenderingContext2D, type: "underline" | "overline" | "linethrough") {
    if (type !== "underline" || !this.underline || this.labelDeskMinUnderline !== true) {
      return super._renderTextDecoration(ctx, type);
    }
    // Fabric expresses thickness in thousandths of the current em. A thin
    // line split across two raster rows can disappear at the mono threshold.
    // Apply the floor after field fitting, only to lines enabled in the editor.
    const original = this.textDecorationThickness;
    const size = this.fontSize * this.getObjectScaling()[this.verticalText ? "x" : "y"];
    try {
      if (size > 0) this.textDecorationThickness = Math.max(original, MIN_UNDERLINE_DOTS * 1000 / size);
      super._renderTextDecoration(ctx, type);
    } finally {
      this.textDecorationThickness = original;
    }
  }

  // Keep the source palette (including legacy character paints) in the
  // document. Only the visible text pass uses the reversed palette.
  override drawObject(...args: Parameters<fabric.Textbox["drawObject"]>) {
    const [, forClipping] = args;
    if (this.labelDeskReverse !== true || forClipping) return super.drawObject(...args);
    const { fill, stroke, backgroundColor, textBackgroundColor, textDecorationColor, styles } = this;
    try {
      this.backgroundColor = "black";
      this.fill = "white";
      this.stroke = null;
      this.textBackgroundColor = "";
      this.textDecorationColor = "white";
      if (Object.keys(styles).length) {
        this.styles = {};
        for (const [line, chars] of Object.entries(styles)) {
          this.styles[line] = {};
          for (const [index, style] of Object.entries(chars)) {
            this.styles[line][index] = { ...style, fill: "white", stroke: null,
              textBackgroundColor: "", textDecorationColor: "white" };
          }
        }
      }
      super.drawObject(...args);
    } finally {
      Object.assign(this, { fill, stroke, backgroundColor, textBackgroundColor, textDecorationColor, styles });
    }
  }

  override getCursorRenderingData(...args: Parameters<fabric.Textbox["getCursorRenderingData"]>) {
    const cursor = super.getCursorRenderingData(...args);
    if (this.labelDeskReverse === true) cursor.color = "white";
    if (this.verticalText) {
      const index = args[0] ?? this.selectionStart;
      const bounds = args[1] ?? this._getCursorBoundaries(index);
      const { lineIndex } = this.get2DCursorLocation(index);
      cursor.left = bounds.left + bounds.leftOffset;
      cursor.width = this.getHeightOfLine(lineIndex) / this.lineHeight;
      cursor.height = this.cursorWidth / (this.getObjectScaling().y * this.canvas!.getZoom());
      cursor.top = bounds.top + bounds.topOffset - cursor.height / 2;
    }
    return cursor;
  }

  override onKeyDown(event: KeyboardEvent) {
    if (!this.verticalText || event.keyCode < 37 || event.keyCode > 40) return super.onKeyDown(event);
    if (event.isComposing) return;
    const { keysMap, keysMapRtl } = this;
    try {
      this.keysMap = this.keysMapRtl = { ...keysMap,
        37: "moveCursorDown", 38: "moveCursorLeft", 39: "moveCursorUp", 40: "moveCursorRight" };
      super.onKeyDown(event);
    } finally {
      this.keysMap = keysMap;
      this.keysMapRtl = keysMapRtl;
    }
  }

  // At a bidi boundary the previous grapheme can end far from where the
  // next one starts, even though both edges have the same textarea index.
  private trailingCaret?: number;
  private caretPointer?: fabric.TPointerEvent;

  override _fireSelectionChanged() {
    // Entering edit mode also fires this event with the clicked index intact.
    if (this.selectionStart !== this.trailingCaret || this.selectionEnd !== this.trailingCaret) {
      this.trailingCaret = undefined;
    }
    super._fireSelectionChanged();
  }

  override exitEditingImpl() {
    this.trailingCaret = undefined;
    super.exitEditingImpl();
  }

  syncTextDirection(): boolean {
    const direction = detectTextDirection(this.text);
    const changed = direction !== undefined && direction !== this.direction;

    if (changed) {
      this.set({ direction });
    }

    if (this.hiddenTextarea) {
      this.hiddenTextarea.dir = this.direction;
    }

    return changed;
  }

  override enterEditingImpl() {
    super.enterEditingImpl();
    if (this.hiddenTextarea) this.hiddenTextarea.dir = this.direction;
  }

  override updateFromTextArea() {
    const restore = this.captureInputAnchor();
    const oldStart = this.selectionStart;
    const wasTrailing = this.trailingCaret === oldStart;
    super.updateFromTextArea();
    this.syncTextDirection();
    restore?.();
    if (this.selectionStart === this.selectionEnd && (this.selectionStart > oldStart || wasTrailing)) {
      this.trailingCaret = this.selectionStart;
      // Fabric has already positioned the native input using the old edge.
      this.cursorOffsetCache = {};
      if (this.hiddenTextarea) this.updateTextareaPosition();
    } else {
      this.trailingCaret = undefined;
    }
  }

  private visualLeft(line: number, width: number) {
    return this._getLineLeftOffset(line) - (this.direction === "rtl" ? width : 0);
  }

  override _renderChars(method: "fillText" | "strokeText", ctx: CanvasRenderingContext2D,
    line: string[], left: number, top: number, lineIndex: number) {
    if (this.verticalText) {
      ctx.save();
      try {
        ctx.rotate(-Math.PI / 2);
        ctx.direction = "ltr";
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        const x = -top + this.getHeightOfLine(lineIndex) / this.lineHeight / 2;
        for (const [index, glyph] of line.entries()) {
          const cell = this.__charBounds[lineIndex][index];
          const y = left + cell.left + cell.height / 2;
          // Align the actual ink, including CJK fallback fonts whose baseline
          // can otherwise put the first glyph outside a reversed background.
          ctx.font = this._getFontDeclaration(this.getCompleteStyleDeclaration(lineIndex, index));
          const metrics = ctx.measureText(glyph);
          const baseline = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
          const punctuation = /^[，。、．]$/.test(glyph);
          const shift = punctuation ? cell.height / 4 : 0;
          const center = punctuation ? ((metrics.actualBoundingBoxLeft ?? 0) - (metrics.actualBoundingBoxRight ?? 0)) / 2 : 0;
          this._renderChar(method, ctx, lineIndex, index, glyph, x + shift + center, y - shift + baseline);
        }
      } finally {
        ctx.restore();
      }
      return;
    }
    const layout = bidiLine(this, lineIndex);
    if (!layout) return super._renderChars(method, ctx, line, left, top, lineIndex);
    const y = top - this.getHeightOfLine(lineIndex) / this.lineHeight * this._fontSizeFraction;
    ctx.save();
    ctx.letterSpacing = this._getWidthOfCharSpacing() + "px";
    if (this.isEmptyStyles(lineIndex)) {
      ctx.direction = this.direction;
      ctx.textAlign = this.direction === "rtl" ? "right" : "left";
      this._renderChar(method, ctx, lineIndex, 0, line.join(""), left, y);
    } else {
      const origin = left - (this.direction === "rtl" ? layout.width : 0);
      for (let first = 0; first < line.length;) {
        const cell = layout.cells[first];
        const rtl = cell.start > cell.end;
        const style = this.getCompleteStyleDeclaration(lineIndex, first);
        let end = first + 1;
        while (end < line.length && (layout.cells[end].start > layout.cells[end].end) === rtl &&
          Math.abs(layout.cells[end].start - layout.cells[end - 1].end) < 0.1 &&
          !fabric.util.hasStyleChanged(style, this.getCompleteStyleDeclaration(lineIndex, end))) end++;
        ctx.direction = rtl ? "rtl" : "ltr";
        ctx.textAlign = rtl ? "right" : "left";
        this._renderChar(method, ctx, lineIndex, first, line.slice(first, end).join(""), origin + cell.start, y);
        first = end;
      }
    }
    ctx.restore();
  }

  override get2DCursorLocation(index = this.selectionStart, skipWrapping?: boolean) {
    const location = super.get2DCursorLocation(index, skipWrapping);
    const { lineIndex, charIndex } = location;
    if (this.verticalText && !skipWrapping && charIndex === this._textLines[lineIndex].length &&
        !this.isEndOfWrapping(lineIndex)) return { lineIndex: lineIndex + 1, charIndex: 0 };
    return location;
  }

  override _getIndexOnLine(line: number, offset: number) {
    const index = super._getIndexOnLine(line, offset);
    // A soft break belongs to the next column. Lateral arrow keys must
    // land inside the requested column even when approaching from its foot.
    if (!this.verticalText || this.isEndOfWrapping(line)) return index;
    return Math.min(index, this._textLines[line].length - 2);
  }

  override __getCursorBoundariesOffsets(index: number) {
    if (this.verticalText) {
      const { lineIndex, charIndex } = this.get2DCursorLocation(index);
      let left = this.width / 2 - this._getLeftOffset() - this.getHeightOfLine(lineIndex) / this.lineHeight;
      for (let i = 0; i < lineIndex; i++) left -= this.getHeightOfLine(i);
      const top = this._getLineLeftOffset(lineIndex) + this.inlineOffset(lineIndex, charIndex);
      return { left, top };
    }
    const offsets = super.__getCursorBoundariesOffsets(index);
    const { lineIndex, charIndex } = this.get2DCursorLocation(index);
    const layout = bidiLine(this, lineIndex);
    if (layout) {
      const trailing = layout.cells[charIndex - 1]?.end;
      const leading = layout.cells[charIndex]?.start;
      const edge = this.trailingCaret === index ? trailing ?? leading : leading ?? trailing;
      offsets.left = this.visualLeft(lineIndex, layout.width) + edge;
    }
    return offsets;
  }

  // Fabric 7.4 places RTL carets from the measured right edge of the line.
  // Use the same boundaries for hits and highlighting, including the spacing
  // Fabric removes after the last character.
  private inlineOffset(line: number, index: number) {
    const measured = this.__charBounds[line][index].left;
    return Math.max(0, measured - (index === this._textLines[line].length ? this._getWidthOfCharSpacing() : 0));
  }

  override getSelectionStartFromPointer(e: fabric.TPointerEvent): number {
    const local = this.canvas!.getScenePoint(e).transform(fabric.util.invertTransform(this.calcTransformMatrix()));
    if (this.verticalText) {
      let column = 0, start = 0, right = this.width / 2;
      while (column + 1 < this._textLines.length && local.x < right - this.getHeightOfLine(column)) {
        right -= this.getHeightOfLine(column);
        start += this._textLines[column].length + this.missingNewlineOffset(column);
        column++;
      }
      return start + super._getIndexOnLine(column, local.y + this.height / 2) + 1;
    }
    let line = 0, start = 0, top = this._getTopOffset();
    while (line < this._textLines.length - 1 && local.y >= top + this.getHeightOfLine(line)) {
      top += this.getHeightOfLine(line);
      start += this._textLines[line].length + this.missingNewlineOffset(line);
      line++;
    }
    const layout = bidiLine(this, line);
    const placing = this.caretPointer === e;
    if (placing) this.trailingCaret = undefined;
    if (layout) {
      const x = local.x - this._getLeftOffset() - this.visualLeft(line, layout.width);
      const offset = caretAt(layout.cells, x);
      if (placing && offset > 0 && offset < layout.cells.length &&
        Math.abs(layout.cells[offset - 1].end - x) < Math.abs(layout.cells[offset].start - x)) {
        this.trailingCaret = start + offset;
      }
      return start + offset;
    }
    // The inverse matrix already removed the reflection. Fabric 7.4 would
    // reverse the index again for flipX, including the preceding lines.
    const rtl = this.direction === "rtl";
    if (!rtl && !this.flipX) return super.getSelectionStartFromPointer(e);
    const origin = this._getLeftOffset() + this._getLineLeftOffset(line);
    const inline = rtl ? origin - local.x : local.x - origin;
    let nearest = 0, distance = Infinity;
    for (let i = 0; i <= this._textLines[line].length; i++) {
      const delta = Math.abs(inline - this.inlineOffset(line, i));
      if (delta < distance) {
        distance = delta;
        nearest = i;
      }
    }
    return start + nearest;
  }

  override _renderSelection(
    ctx: CanvasRenderingContext2D,
    selection: { selectionStart: number; selectionEnd: number },
    boundaries: { left: number; top: number; leftOffset: number; topOffset: number },
  ) {
    if (this.verticalText) {
      const { selectionStart, selectionEnd } = selection;
      let start = 0, right = this.width / 2;
      for (let i = 0; i < this._textLines.length && start < selectionEnd; i++) {
        const length = this._textLines[i].length;
        if (start + length >= selectionStart) {
          const offset = this._getLineLeftOffset(i) - this.height / 2;
          const first = this.inlineOffset(i, Math.max(0, selectionStart - start));
          const last = this.inlineOffset(i, Math.min(length, selectionEnd - start));
          const width = this.getHeightOfLine(i) / this.lineHeight;
          ctx.fillStyle = this.inCompositionMode ? this.compositionColor || "black" : this.selectionColor;
          ctx.fillRect(right - width, offset + first, this.inCompositionMode ? 1 : width, last - first);
        }
        start += length + this.missingNewlineOffset(i);
        right -= this.getHeightOfLine(i);
      }
      return;
    }
    if (this.direction !== "rtl" && !this._textLines.some((_, i) => bidiLine(this, i))) {
      return super._renderSelection(ctx, selection, boundaries);
    }
    if (selection.selectionStart === selection.selectionEnd) return;
    const first = this.get2DCursorLocation(Math.min(selection.selectionStart, selection.selectionEnd));
    const last = this.get2DCursorLocation(Math.max(selection.selectionStart, selection.selectionEnd));
    let top = this._getTopOffset();
    for (let line = 0; line <= last.lineIndex; line++) {
      const height = this.getHeightOfLine(line);
      if (line >= first.lineIndex) {
        const anchor = this._getLeftOffset() + this._getLineLeftOffset(line);
        const begin = line === first.lineIndex ? first.charIndex : 0;
        const finish = line === last.lineIndex ? last.charIndex : this._textLines[line].length;
        const inkHeight = this.lineHeight < 1 || line === last.lineIndex ? height / this.lineHeight : height;
        const y = top + (this.inCompositionMode ? inkHeight : 0);
        const h = this.inCompositionMode ? 1 : inkHeight;
        ctx.fillStyle = this.inCompositionMode ? this.compositionColor || "black" : this.selectionColor;
        const layout = bidiLine(this, line);
        if (layout) {
          const left = this._getLeftOffset() + this.visualLeft(line, layout.width);
          for (const cell of layout.cells.slice(begin, finish)) {
            ctx.fillRect(left + Math.min(cell.start, cell.end), y, Math.abs(cell.end - cell.start), h);
          }
        } else {
          const start = this.inlineOffset(line, begin);
          const end = this.inlineOffset(line, finish);
          ctx.fillRect(anchor + (this.direction === "rtl" ? -end : start), y, end - start, h);
        }
      }
      top += height;
    }
  }

  override toObject<T extends Omit<Props & fabric.TClassProperties<this>, keyof SProps>, K extends keyof T = never>(
    propertiesToInclude: K[] = [],
  ): Pick<T, K> & SProps {
    const file = super.toObject<T, K>(propertiesToInclude);
    if (this.labelDeskAutoWidth !== undefined) Object.assign(file, { labelDeskAutoWidth: this.labelDeskAutoWidth });
    if (this.verticalText) Object.assign(file, {
      labelDeskColumnHeight: this.labelDeskColumnHeight, labelDeskHorizontalWidth: this.labelDeskHorizontalWidth,
    });
    if (this.autoHeight) Object.assign(file, { labelDeskAutoHeight: true });
    if (!this.verticalText && this.labelDeskSavedColumnHeight !== undefined) {
      Object.assign(file, { labelDeskSavedColumnHeight: this.labelDeskSavedColumnHeight });
    }
    if (this.labelDeskOtherShrink) Object.assign(file, { labelDeskOtherShrink: true });
    if (this.labelDeskReverse === true) Object.assign(file, { labelDeskReverse: true });
    if (this.underline && this.labelDeskMinUnderline === true) Object.assign(file, { labelDeskMinUnderline: true });
    // Fabric reads style ranges in graphemes excluding line breaks, but its
    // writer splits only on LF and would count each CR as another character.
    if (this.text.includes("\r\n") && Object.keys(this.styles).length) {
      file.styles = fabric.util.stylesToArray(this.styles, this.text.replaceAll("\r\n", "\n"));
    }
    return file;
  }

  get hasNativeTextDrag() {
    return Boolean(this.draggableTextDelegate.getDragStartSelection());
  }

  override updateSelectionOnMouseMove(event: fabric.TPointerEvent) {
    // Fabric forwards mouse hover to the registered text even during a touch drag.
    const mouseHover = event.type === "mousemove" && "buttons" in event && event.buttons === 0;
    if (mouseHover && this.canvas?.mainTouchId !== undefined) return;
    this.withCaretPointer(event, () => super.updateSelectionOnMouseMove(event));
  }

  cancelTouchSelection(event: fabric.TPointerEvent) {
    const drag = this.draggableTextDelegate;
    this.canvas?.textEditingManager.unregister(drag.target);
    if (drag.isActive()) drag.end(event);
    if (this.isEditing && this.selectionStart === this.selectionEnd) this.restartCursorIfNeeded();
  }

  override setCursorByClick(event: fabric.TPointerEvent) {
    // Fabric treats ending a prepared (but not started) drag as a click.
    if (event.type !== "touchcancel") this.withCaretPointer(event, () => super.setCursorByClick(event));
  }

  // Other Fabric hit tests (e.g. probing a drag target) only query an index.
  private withCaretPointer(event: fabric.TPointerEvent, select: () => void) {
    this.caretPointer = event;
    try {
      select();
    } finally {
      this.caretPointer = undefined;
    }
  }
}

export class TextboxExt<
    Props extends fabric.TOptions<TextboxExtProps> = Partial<TextboxExtProps>,
    SProps extends SerializedTextboxExtProps = SerializedTextboxExtProps,
    EventSpec extends fabric.ITextEvents = fabric.ITextEvents,
  >
  extends TouchTextbox<Props, SProps, EventSpec>
  implements UniqueTextboxExtProps
{
  static override textLayoutProperties = [...TouchTextbox.textLayoutProperties, "fontAutoSize", "labelDeskCsvBindings"];
  static override cacheProperties = [...TouchTextbox.cacheProperties, "fontAutoSize", "labelDeskCsvBindings"];

  declare labelDeskSequence?: Sequence;
  declare fontAutoSize: boolean;

  private widthBeforeEditing?: number;
  declare private wrappedFieldByGrapheme?: boolean;

  override initDimensions() {
    if (this.verticalText) return super.initDimensions();
    if (this.labelDeskAutoWidth === true) {
      this.layoutAutoWidthDimensions();
      return;
    }
    const canWrapField = this.fontAutoSize && !this.splitByGrapheme && this.fontSize <= MIN_FITTED_FONT_SIZE &&
      hasExplicitColumn(this.labelDeskCsvBindings);
    // Undoing a literal replacement can reinstate the field after Fabric has
    // already measured the literal. Use the frame captured on entering edit.
    if (canWrapField && this.widthBeforeEditing !== undefined) this.width = this.widthBeforeEditing;
    const targetWidth = this.width;
    const wasWrapped = this.wrappedFieldByGrapheme;
    this.wrappedFieldByGrapheme = false;
    super.initDimensions();
    if (wasWrapped && !canWrapField && this.width > targetWidth) {
      // The released frame is shared with serialized print clones. Round
      // outwards at Fabric's file precision so a reload still fits the word.
      const precision = 10 ** fabric.config.NUM_FRACTION_DIGITS;
      this.width = Math.ceil(this.width * precision) / precision;
      super.initDimensions();
    }
    // At the size floor a single unbroken field name can still exceed its
    // frame. Let Fabric wrap it without changing the saved word-wrap setting.
    if (canWrapField && targetWidth > 0 && this.width > targetWidth) {
      this.splitByGrapheme = true;
      try {
        this.width = targetWidth;
        super.initDimensions();
        this.wrappedFieldByGrapheme = true;
      } finally {
        this.splitByGrapheme = false;
      }
    }
  }

  override missingNewlineOffset(lineIndex: number, skipWrapping?: boolean): 0 | 1 {
    if (this.wrappedFieldByGrapheme && !skipWrapping) return this.isEndOfWrapping(lineIndex) ? 1 : 0;
    return super.missingNewlineOffset(lineIndex, skipWrapping);
  }

  constructor(text: string, options?: Props) {
    super(text, { ...textboxExtDefaultValues, ...options } as Props);

    if (this.autoHeight || (this.labelDeskAutoWidth === true && !this.verticalText)) this.fontAutoSize = false;
    if (this.labelDeskSequence !== undefined) this.editable = false;
    if (!options?.direction) this.syncTextDirection();
  }

  /** Set text and reduce fontSize until text fits to the given width */
  setAndShrinkText(text: string, maxWidth: number, maxLines?: number) {
    const linesLimit = maxLines ?? this.textLines.length;

    this.set({ text, width: maxWidth });
    this.syncTextDirection();
    this.shrinkText(maxWidth, linesLimit);
  }

  /** Use the pre-edit frame and allow each authored newline its own line. */
  shrinkText(maxWidth: number, maxLines = this.text.split("\n").length) {
    if (this.width > maxWidth) this.set({ width: maxWidth });
    const fits = () => {
      if (this.textLines.length > maxLines) return false;
      if (this.verticalText) return this.height <= this.labelDeskColumnHeight!;
      if (this.labelDeskAutoWidth === false && this.splitByGrapheme === true) {
        // A fixed grapheme frame keeps its authored width even when one glyph
        // is wider. Fit the active auto-shrink against the real line widths.
        return this.width <= maxWidth &&
          this.textLines.every((_, index) => this.getLineWidth(index) <= this.width);
      }
      return this.width <= maxWidth;
    };
    if (fits()) return;

    const base = this.fontSize;
    let largest = base;
    // Fabric copies the last character's style onto appended text. A fixed
    // run size would otherwise ignore every reduction of the box's font size.
    const runSizes = new Map<fabric.TextStyleDeclaration, number>();
    if (hasExplicitColumn(this.labelDeskCsvBindings)) {
      for (const line of Object.values(this.styles)) {
        for (const run of Object.values(line)) {
          if (run.fontSize !== undefined) {
            runSizes.set(run, run.fontSize);
            largest = Math.max(largest, run.fontSize);
          }
        }
      }
    }
    if (largest <= MIN_FITTED_FONT_SIZE) return;
    const ceiling = Math.ceil(largest);
    const apply = (step: number) => {
      const size = Math.max(MIN_FITTED_FONT_SIZE, largest - (ceiling - step));
      const scaled = (original: number) => Math.max(Math.min(original, MIN_FITTED_FONT_SIZE), original * (size / largest));
      for (const [run, original] of runSizes) run.fontSize = scaled(original);
      this.set({ fontSize: base === largest ? size : scaled(base), width: maxWidth });
      return fits();
    };
    const best = findLargestFittingFontSize(apply, MIN_FITTED_FONT_SIZE, ceiling - 1);
    apply(best);
  }

  /** Resize the font and text box to occupy the largest safe area inside the given bounds. */
  fitFontToBounds(maxWidth: number, maxHeight: number): number {
    const targetWidth = Math.max(maxWidth, this.minWidth);
    const targetHeight = Math.max(maxHeight, MIN_FITTED_FONT_SIZE);
    const contentWidth = Math.max(this.minWidth, targetWidth - this.strokeWidth);
    const maxFontSize = Math.max(
      MIN_FITTED_FONT_SIZE,
      Math.ceil(Math.max(targetWidth, targetHeight) * 2),
    );

    const frame = !this.verticalText ? { width: contentWidth }
      : this.autoHeight ? {} : { labelDeskColumnHeight: Math.max(1, targetHeight - this.strokeWidth) };
    const applySize = (fontSize: number) => {
      this.set({ fontSize, ...frame, scaleX: 1, scaleY: 1 });
      this.setCoords();
    };

    const best = findLargestFittingFontSize((fontSize) => {
      applySize(fontSize);
      if (this.autoHeight) {
        const rect = this.getBoundingRect();
        return rect.width <= maxWidth && rect.height <= maxHeight;
      }
      return this.getScaledWidth() <= targetWidth + 0.01 && this.getScaledHeight() <= targetHeight + 0.01;
    }, MIN_FITTED_FONT_SIZE, maxFontSize);

    applySize(best);
    return best;
  }

  override enterEditingImpl() {
    super.enterEditingImpl();
    this.widthBeforeEditing = this.width;
  }

  /**
   * Text boxes use their explicit width for wrapping, so trailing whitespace
   * otherwise looks like unexplained padding and affects fitting. Remove it
   * when editing ends, while preserving line breaks and spaces inside text.
   */
  private trimTrailingWhitespace(): void {
    const normalized = trimTrailingLineWhitespace(this.text);
    if (normalized !== this.text) {
      const ranges: Array<{ start: number; end: number }> = [];
      let lineEnd = this._text.length;
      for (let index = this._text.length - 1; index >= -1; index -= 1) {
        if (index !== -1 && this._text[index] !== "\n") continue;

        let contentEnd = lineEnd;
        if (contentEnd > index + 1 && this._text[contentEnd - 1] === "\r") contentEnd -= 1;
        let start = contentEnd;
        while (start > index + 1 && /^[ \t]$/.test(this._text[start - 1])) start -= 1;
        if (start < contentEnd) ranges.push({ start, end: contentEnd });
        lineEnd = index;
      }
      // Removing several line endings as one diff would discard fields between them.
      const hasBindings = this.labelDeskCsvBindings || this.labelDeskCsvFragments;
      if (hasBindings) recordColumnHistory(this, columnHistory(this));
      for (const { start, end } of ranges) {
        const authored = this.text;
        const preserveNewlines = authored.includes("\r\n");
        const nativeStart = hasBindings || preserveNewlines ? this._text.slice(0, start).join("").length : 0;
        const caret = preserveNewlines ? sourceOffset(authored, nativeStart) : nativeStart;
        this.removeChars(start, end);
        // Fabric rebuilds text from LF graphemes while removing the styles.
        if (preserveNewlines) this.set("text", authored.slice(0, caret) + authored.slice(caret + end - start));
        if (hasBindings) {
          // Spaces and tabs each occupy one UTF-16 unit; Fabric indexes graphemes.
          recordColumnHistory(this, columnHistory(this, { caret, selection: [caret, caret + end - start] }));
        }
      }
      if (this.hiddenTextarea) this.hiddenTextarea.value = normalized;
      this.selectionStart = Math.min(this.selectionStart, this._text.length);
      this.selectionEnd = Math.min(this.selectionEnd, this._text.length);
    }
  }

  override exitEditing(): this {
    this.trimTrailingWhitespace();
    return super.exitEditing();
  }

  override exitEditingImpl() {
    // Fabric also calls this lower-level method directly while disposing.
    this.trimTrailingWhitespace();
    super.exitEditingImpl();
    this.widthBeforeEditing = undefined;
  }

  override updateFromTextArea(): void {
    const restore = this.autoWidthAnchor();
    super.updateFromTextArea();

    if (this.widthBeforeEditing !== undefined && this.fontAutoSize &&
        (this.verticalText || !this.labelDeskAutoWidth)) {
      this.shrinkText(this.widthBeforeEditing);
    }
    restore?.();
  }

  override toObject<T extends Omit<Props & fabric.TClassProperties<this>, keyof SProps>, K extends keyof T = never>(
    propertiesToInclude: K[] = [],
  ): Pick<T, K> & SProps {
    return super.toObject<T, keyof T>([...propertiesToInclude, ...TEXTBOX_PROPS] as (keyof T)[]);
  }
}
