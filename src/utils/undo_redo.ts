import * as fabric from "fabric";
import type { ExportedLabelTemplate, LabelProps } from "$/types";
import { visitFontDeclarations, type FontSourceList } from "$/utils/font_family";
import { CanvasUtils, fontChoiceAtEdit, fontObjectIdentity, type FontChoiceEdit } from "$/utils/canvas_utils";

export type UndoState = { undoDisabled: boolean; redoDisabled: boolean };

export class UndoRedo {
  private readonly UNDO_MAX: number = 20;

  private buf: ExportedLabelTemplate[] = [];
  private index: number = 0;
  private stepGroups = new WeakMap<ExportedLabelTemplate, symbol>();
  private selections = new WeakMap<ExportedLabelTemplate, { before: Set<symbol>; after: Set<symbol> }>();

  public paused: boolean = false;
  // An explicit pick (including an empty pick) takes precedence until the
  // next document edit. Undo/redo itself does not replace this choice.
  public selectionOverride?: Set<symbol>;

  // A staged restore advances the cursor in the same turn it installs its objects.
  public onLabelUpdate?: (data: ExportedLabelTemplate, selected?: Set<symbol>) => Promise<void | ((advanceCursor: () => void) => void | Promise<void>)>;
  public onStateUpdate?: (state: UndoState) => void;

  get currentCanvas() {
    return this.buf[this.index]?.canvas;
  }

  /** True while the buffer still holds only the untouched initial document. */
  get isAtInitialEntry() {
    return this.buf.length === 1 && this.index === 0;
  }

  /** Refresh the current snapshot without adding an entry. Used after a font
   * face becomes available for an initial document nobody has edited yet. */
  replaceCurrent(fabricCanvas: fabric.Canvas, labelProps: LabelProps) {
    if (this.paused || this.index < 0 || this.index >= this.buf.length) return false;
    this.buf[this.index] = {
      label: labelProps,
      canvas: CanvasUtils.serializeCanvas(fabricCanvas, "history", this.buf[this.index]?.canvas),
    };
    return true;
  }

  private updateState() {
    this.onStateUpdate?.({
      undoDisabled: this.index === 0,
      redoDisabled: this.index >= this.buf.length - 1,
    });
  }
  private async restore(index: number) {
    if (index < 0 || index >= this.buf.length) return;
    const undo = index < this.index;
    const selection = this.selections.get(this.buf[undo ? this.index : index]);
    const install = await this.onLabelUpdate?.(this.buf[index], undo ? selection?.before : selection?.after);
    const advanceCursor = () => {
      this.index = index;
      this.updateState();
    };
    if (install) await install(advanceCursor);
    else advanceCursor();
  }

  undo() {
    return this.restore(this.index - 1);
  }

  redo() {
    return this.restore(this.index + 1);
  }

  reset(initial?: ExportedLabelTemplate) {
    this.selectionOverride = undefined;
    this.buf = initial ? [initial] : [];
    this.index = 0;
    this.paused = false;
    this.updateState();
  }

  // Keep existing forward edits to position or other properties, stopping
  // at the next font choice. Older undo entries retain the original file.
  acceptSavedFontSources(canvas: fabric.Canvas, file: ExportedLabelTemplate["canvas"],
    makeEdit: (raw: string, sources: FontSourceList, previous: unknown, choice?: FontChoiceEdit) => FontChoiceEdit) {
    type Binding = { family: string; previous: unknown; sources: FontSourceList; choice?: FontChoiceEdit; edit: FontChoiceEdit };
    let bindings = new Map<object, Binding>();
    const apply = (target: object, binding: Binding) => {
      if (target instanceof fabric.BaseFabricObject) target.set("labelDeskFontSources", binding.sources);
      else Reflect.set(target, "labelDeskFontSources", binding.sources);
      fontChoiceAtEdit.set(target, new Map(fontChoiceAtEdit.get(target)).set(binding.family, binding.edit));
    };
    CanvasUtils.visitSavedFontSources(canvas, file, (target, family, sources) => {
      const owner = fontObjectIdentity(target);
      const previous: unknown = Reflect.get(target, "labelDeskFontSources");
      const choice = fontChoiceAtEdit.get(target)?.get(family);
      const binding = { family, previous, sources, choice, edit: makeEdit(family, sources, previous, choice) };
      if (owner) bindings.set(owner, binding);
      apply(target, binding);
    });
    for (let i = this.index; bindings.size && i < this.buf.length; i++) {
      const continuing = new Map<object, Binding>();
      visitFontDeclarations(this.buf[i].canvas.objects, (raw, _css, node) => {
        const owner = fontObjectIdentity(node);
        const binding = owner && bindings.get(owner);
        if (owner && binding && raw === binding.family &&
            JSON.stringify(node.labelDeskFontSources) === JSON.stringify(binding.previous) &&
            fontChoiceAtEdit.get(node)?.get(raw) === binding.choice) {
          apply(node, binding);
          continuing.set(owner, binding);
        }
      });
      bindings = continuing;
    }
  }

  push(fabricCanvas: fabric.Canvas, labelProps: LabelProps, beforeClear?: Set<symbol>, stepGroup?: symbol) {
    if (this.paused) {
      return;
    }

    // Drop any forward (redo) history when a new edit branches off an undone state.
    if (this.index < this.buf.length - 1) {
      this.buf = this.buf.slice(0, this.index + 1);
    }

    const entry = {
      label: labelProps,
      canvas: CanvasUtils.serializeCanvas(fabricCanvas, "history", this.buf[this.index]?.canvas),
    };
    const current = this.buf[this.index];
    if (stepGroup && this.stepGroups.get(current) === stepGroup) {
      // Keep the original selection metadata and the last value of the hold.
      Object.assign(current, entry);
      return;
    }
    if (stepGroup) this.stepGroups.set(entry, stepGroup);
    if (beforeClear) {
      this.selections.set(entry, { before: beforeClear, after: CanvasUtils.historySelectionIds(fabricCanvas.getActiveObjects()) });
    }
    this.buf.push(entry);
    this.selectionOverride = undefined;

    if (this.buf.length > this.UNDO_MAX) {
      this.buf.shift();
    }

    this.index = this.buf.length - 1;
    this.updateState();
  }
}
