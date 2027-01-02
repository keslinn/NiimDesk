<script lang="ts">
  import type { ToolKind } from "./ToolRail.svelte";
  import { stockDimensions } from "$/utils/preprint";
  import { calendarText } from "$/locale/calendar";
  import CalendarPicker from "./CalendarPicker.svelte";
  import { createCompanion, removeCompanion, companionLocked, guardCalendarEdit } from "$/utils/calendar_edit";
  import QrNotice from "./QrNotice.svelte";
  import { createEditorDates, editorQrIssue, type EditorCode } from "$/utils/editor_dates";
  import { affectedCalendarCount, calendarEntries, calendarCompanion, calendarBases, unlinkCalendar, localCalendarTime, readCalendarFields, dateFormats, dateUnits, type CalendarEntry, type CalendarField } from "$/utils/calendar_fields";
  import { sequenceText } from "$/locale/sequence";
  import { applySequence, objectSequence, sequenceIssue, sequenceValue, maxSequenceCount, type Sequence } from "$/utils/sequence";
  import NumberField from "./NumberField.svelte";
  import FontSizeField from "./FontSizeField.svelte";
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { onMount, tick } from "svelte";
  import * as fabric from "fabric";
  import { TextboxExt, TouchTextbox } from "$/fabric-object/textbox-ext";
  import { CustomCanvas } from "$/fabric-object/custom_canvas";
  import { barcodeEncodings, barcodeHeightIssue, encodeBarcode } from "$/utils/barcode";
  import { barcodeMessage, type barcodeText } from "$/locale/barcode";
  import Barcode from "$/fabric-object/barcode";
  import { textFieldLabels } from "$/locale/text_fields";
  import { appendCalendarField, removeCalendarField, rememberTextColumnBindings, extractVariableKeys, textFieldParts, setFieldExpansion, useTextDate, appendSequenceVariable, replayTextContentEdits, type TextContentStep } from "$/utils/canvas_preprocess";
  import { mountHeaderMenu } from "$/utils/header_menu";
  import { dateTimeInitialFormats, numericDateFormats, dateTimeMenuKeys, type DateTimeMenuKind } from "$/utils/date_time_options";
  import { resetInlineUnderline, newCodeExamples, textareaValue } from "$/utils/column_binding_history";
  import { hasPdfPageLayer } from "$/utils/pdf_output";
  import { isObjectLocked } from "$/utils/layer_utils";
  import { objectTypeKey } from "$/utils/object_type";
  import ArUcoMarker, { arUcoDictionaries, arUcoMarkerIds } from "$/fabric-object/aruco";
  import type { arUcoText } from "$/locale/aruco";
  import type { PropsPanelText } from "$/locale/props_panel";
  import type { LabelPresetsText } from "$/locale/label_presets";
  import type { InterfaceLocale } from "$/locale/interface_language";
  import { fileExportMessage, type ExportSubject } from "$/locale/file_export";
  import type { FileExportOutcome, NativeExportOutcome } from "$/utils/file_export";
  import type { qrText } from "$/locale/qrcode";
  import { qrModes, qrLevels, qrVersions } from "$/utils/qrcode";
  import QRCode from "$/fabric-object/qrcode";
  import PaperTable from "$/fabric-object/paper_table";
  import { paperTableText } from "$/locale/paper_table";
  import {
    MAX_TABLE_FONT_SIZE,
    paperFitShapeCenter,
    paperFitShapeScale,
    type PaperTableRect,
    type PaperTableSelectionKind,
  } from "$/utils/paper_table";
  import { tableEditorLabels, type TableAction } from "$/utils/table_editor";
  import type { BatchRow, LabelProps, LabelPreset } from "$/types";
  import { batchIssueText } from "$/locale/data_dialog";
  import { FONT_FAMILIES } from "$/defaults";
  import {
    editableDash, fitShape, isVectorShape, minDash, refreshDash, resizeShape, selectedPaint, setShapeDash, shapeColors,
  } from "$/utils/vector_shape";
  import { insetBounds } from "$/utils/editor_layout";
  import {
    applyCropInset,
    applyCropInsets,
    isDefaultImageTone,
    isImageToneDither,
    normalizeImageToneSettings,
    readCropInsets,
    readImageToneSettings,
    resetImageToneSettings,
    writeImageToneSettings,
    type CropInsets,
    type ImageToneSettings,
  } from "$/utils/image_edit";
  import { CanvasUtils } from "$/utils/canvas_utils";
  import TextContent from "./TextContent.svelte";
  import FontPicker from "./FontPicker.svelte";
  import type { LocalFontCatalog } from "$/utils/local_fonts.svelte";
  import type { fontPickerText } from "$/locale/font_picker";
  import { fabricFontFamilyCss, literalFontFamily } from "$/utils/font_family";
  import { isMissingFontCss } from "$/utils/font_utils";
  import { FileUtils } from "$/utils/file_utils";
  import { outputDevice } from "$/printer";
  import { resolutionNotes, dpiText, outputPlan, targetPaper } from "$/utils/print_resolution";
  import { MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
  import { labelHeadWarnings } from "$/utils/printhead_warnings";
  import { labelFlipText } from "$/locale/label_flip";
  import {
    feedEdge, rollSize, type FeedEdge,
    constrainLabelOptions,
    labelOptionInputChanged,
    maxLabelTailLength,
    type LabelOptionPatch,
  } from "$/utils/label_geometry";
  import {
    deleteNamedPreset,
    findNamedPresetTarget,
    loadStoredPresets,
    makeNamedPreset,
    overwriteNamedPreset,
    importNamedPresets,
    saveNamedPreset,
    validPresetEntries,
    type LabelPresetEntry,
    type NamedPresetMutationResult,
    type NamedPresetRecord,
    type NamedPresetTarget,
    type StoredPresetStatus,
  } from "$/utils/named_presets";
  import { collectExportablePresets, presetExportPayload } from "$/utils/preset_export";
  import { parsePresetImport } from "$/utils/preset_import";
  import type { PresetProblem } from "$/utils/preset_problems";
  import { problemFromError } from "$/utils/preset_problems";
    import {
    DPMM_203,
    DPMM_300,
    MAX_DPMM,
    MIN_DPMM,
    formatCompactMillimetres,
    formatMillimetres,
    isValidDpmm,
    maxMillimetresForDpmm,
    millimetresForPixels,
    minMillimetresForDpmm,
    pixelsForMillimetres,
  } from "$/utils/label_resolution";

  interface Props {
    barcodeLabels: typeof barcodeText.en;
    qrLabels: typeof qrText.en;
    arUcoLabels: typeof arUcoText.en;
    labels: PropsPanelText;
    presetLabels: LabelPresetsText;
    interfaceLocale: InterfaceLocale;
    fieldLabels?: typeof textFieldLabels.en;
    selection: fabric.FabricObject | null;
    /** live editor canvas; object count drives the blank-label hint */
    canvas?: CustomCanvas;
    documentId: number;
    inlineEditing: boolean;
    /** a canvas pointer gesture is still held; defer layout changes */
    gestureActive: boolean;
    /** bumped when an in-place ActiveSelection member change must be shown */
    selectionRevision: number;
    /** bumped by the parent on object:modified so displayed values refresh */
    rev: number;
    labelProps: LabelProps;
    localFonts: LocalFontCatalog;
    fontLabels: typeof fontPickerText.en;
    customFontFamilies: string[];
    applyFontSources: (targets: fabric.FabricObject[], raw: string, css: string, sources?: string[]) => boolean;
    availableFonts: ReadonlySet<string>;
    trackDocumentInput?: (input: HTMLInputElement | HTMLTextAreaElement) => () => void;
    onChanged: () => void;
    confirmDateRemoval: (count: number) => Promise<boolean>;
    onEditTableCell?: (table: PaperTable, row: number, column: number) => void;
    tableSelection?: { kind: PaperTableSelectionKind; top: number; left: number; bottom: number; right: number } | null;
    onTableSelectKind?: (kind: PaperTableSelectionKind) => void;
    onTableSelectRect?: (rect: PaperTableRect) => void;
    onTableAction?: (action: TableAction, opener?: HTMLElement) => void;
    onReplaceImage: (image: fabric.FabricImage) => void;
    /** apply a new label size (millimetres); only the edited axis is converted */
    onLabelSize: (
      axis: "width" | "height" | "both",
      widthMm: number,
      heightMm: number,
    ) => { width: number; height: number } | null;
    /** apply a stored named preset in one geometry + attributes step */
    onLabelSavedPreset: (
      preset: NamedPresetRecord,
    ) => { ok: true } | { ok: false; reason: string; problem: PresetProblem };
    /** change the document resolution (dpmm) while keeping pixels */
    onLabelDpmm: (dpmm?: number) => boolean;
    onLabelDirection: (edge: FeedEdge) => boolean;
    /** update non-dimension label properties (shape, split, tail, mirror) */
    onLabelProps: (patch: Partial<LabelProps>) => boolean;
    batchEnabled: boolean;
    columns: ReadonlySet<string>;
    duplicateHeaders: ReadonlySet<string>;
    exampleRow?: BatchRow;
    onInsertField: (opener: HTMLButtonElement) => void;
    onTextDialogChange?: (open: boolean) => void;
  }

  let {
    arUcoLabels,
    barcodeLabels,
    qrLabels,
    labels,
    presetLabels,
    interfaceLocale,
    fieldLabels = textFieldLabels.zh_cn,
    selection,
    canvas,
    documentId,
    inlineEditing,
    gestureActive,
    selectionRevision,
    rev,
    labelProps,
    localFonts,
    fontLabels,
    customFontFamilies,
    applyFontSources,
    availableFonts,
    trackDocumentInput,
    onChanged,
    confirmDateRemoval,
    onEditTableCell,
    tableSelection = null,
    onTableSelectKind,
    onTableSelectRect,
    onTableAction,
    onReplaceImage,
    onLabelSize,
    onLabelSavedPreset,
    onLabelDpmm,
    onLabelDirection,
    onLabelProps,
    batchEnabled,
    columns, duplicateHeaders, exampleRow, onInsertField,
    onTextDialogChange,
  }: Props = $props();

  const px2mm = (px: number) => millimetresForPixels(px, labelProps.dpmm);
  const mm2px = (mm: number) => mm * labelProps.dpmm;
  const tableLabels = $derived.by(() => {
    void rev;
    void selectionRevision;
    return tableEditorLabels(selection instanceof PaperTable ? selection : null, paperTableText[interfaceLocale]);
  });
  const rotation = $derived(labelFlipText[interfaceLocale]);
  const roll = $derived(rollSize(labelProps));
  const paperLabels = $derived(labels.paper);
  const cable = $derived(labelProps.preprint?.cable);
  const cableZh = $derived(interfaceLocale === "zh_cn");
  const wholeMirror = $derived((labelProps.mirror ?? "none") !== "none");
  const paired = $derived.by(() => {
    void rev;
    void selectionRevision;
    return selection?.labelDeskCablePair === true;
  });
  const anyPairs = $derived.by(() => {
    void rev;
    return !!cable && !!canvas?.getObjects().some(obj => obj.labelDeskCablePair);
  });

  function togglePair() {
    if (!cable || !selection || selection instanceof fabric.ActiveSelection || wholeMirror ||
        canvas?.getActiveObject() !== selection || hasPdfPageLayer(selection) || isObjectLocked(selection)) return;
    if (selection.labelDeskCablePair) delete selection.labelDeskCablePair;
    else selection.labelDeskCablePair = true;
    onChanged();
  }
  // The empty-label hint describes how to start from a truly blank label; it
  // must track the live object list through delete, undo/redo and replacement.
  const blankLabel = $derived.by(() => {
    void rev;
    void selectionRevision;
    return canvas !== undefined && canvas.getObjects().length === 0;
  });

  let panel: HTMLDivElement;
  let panelEnd: HTMLDivElement;
  let moreBelow = $state(false);
  let narrow = $state(typeof window !== "undefined" && window.innerWidth <= 768);
  function syncViewportWidth() {
    if (typeof window === "undefined") return;
    const next = window.innerWidth <= 768;
    if (next === narrow) return;
    const active = document.activeElement;
    const headerFocused = active instanceof HTMLElement && active.classList.contains("p-head");
    narrow = next;
    if (next && !mobileExpanded && panel && active instanceof HTMLElement &&
        panel.contains(active) && !active.closest(".p-head")) {
      mobileExpanded = true;
    }
    if (headerFocused && !next) {
      void tick().then(() => {
        if (!panel) return;
        const activeNow = document.activeElement;
        if (activeNow === null || activeNow === document.body || !panel.contains(activeNow)) {
          panel.focus({ preventScroll: true });
        }
      });
    }
  }
  onMount(() => {
    syncViewportWidth();
    window.addEventListener("resize", syncViewportWidth);
    // Observing the end also covers layout changes that don't resize the panel.
    if (typeof IntersectionObserver === "undefined") {
      return () => window.removeEventListener("resize", syncViewportWidth);
    }
    const observer = new IntersectionObserver(entries => {
      moreBelow = !entries[entries.length - 1].isIntersecting;
    }, { root: panel, rootMargin: "0px 0px 1px" });
    observer.observe(panelEnd);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncViewportWidth);
    };
  });

  // History replaces the Fabric instance. Keep the native text folds mounted
  // for the same layer only, so restoring it never fires a new color toggle.
  const textLayer = $derived(selection instanceof fabric.Textbox ? CanvasUtils.historyLayerKey(selection) : null);

  // Mobile bottom-sheet state: the panel auto-opens when an object is selected
  // and collapses to just the header on deselect. Desktop CSS ignores the
  // collapsed class, so the state is harmless there.
  let mobileExpanded = $state(false);
  // A canvas press changes the selection while the pointer is still held. The
  // sheet must not reflow the editor then: it would move the canvas and shift
  // the drag. Apply that automatic expansion after the gesture instead. A
  // manual toggle changes no selection, so it is not reopened on release.
  let appliedSelection: fabric.FabricObject | null | undefined;
  let pendingExpanded: boolean | null = null;
  // A summary or button can still own focus after the user scrolls away.
  // Only follow a control that was in view before history changed the layout.
  let visibleTextFocus: HTMLElement | null = null;
  $effect.pre(() => {
    visibleTextFocus = null;
    if (selection === appliedSelection || !panel || !textLayer) return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !isRenderedInPanel(active) || active.closest(".p-head")) return;
    const rect = active.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    if (rect.top >= bounds.top + panelHeaderInset() && rect.bottom <= bounds.bottom) visibleTextFocus = active;
  });
  $effect(() => {
    if (selection === appliedSelection) return;
    const previous = appliedSelection;
    appliedSelection = selection;
    if (panel) {
      const sameLayer = previous && selection &&
        CanvasUtils.historyLayerKey(previous) === CanvasUtils.historyLayerKey(selection);
      // Closed choices keep their existing keyboard visibility guarantee.
      const active = document.activeElement;
      const target = active === visibleTextFocus
        ? visibleTextFocus : active?.closest<HTMLElement>("select[data-document-history], .font-trigger");
      visibleTextFocus = null;
      if (sameLayer && target && isRenderedInPanel(target) && !target.closest("fieldset.calendar")) {
        scrollIntoPanelView(target, textLayer ? target : undefined);
      } else if (!sameLayer || !textLayer) {
        panel.scrollTop = 0;
      }
    }
    if (gestureActive) pendingExpanded = selection !== null;
    else mobileExpanded = selection !== null;
  });
  $effect(() => {
    if (gestureActive || pendingExpanded === null) return;
    mobileExpanded = pendingExpanded;
    pendingExpanded = null;
  });

  const insertionFields: Partial<Record<ToolKind, string>> = {
    barcode: "#pp-bt", qrcode: "#pp-qt",
    sequence: ".sequence-fields", line: "#pp-pen", image: ".image-actions",
    table: "[data-table-selection-summary]",
  };

  export async function focusInserted(object: fabric.FabricObject, kind: ToolKind) {
    if (kind === "date" || kind === "time" || kind === "datetime") {
      await tick();
      if (selection !== object || gestureActive) return;
      // A new date starts collapsed as a summary; do not open the full form.
      const section = document.querySelector<HTMLDetailsElement>(".props details.variables");
      if (section) section.open = false;
      const link = document.querySelector<HTMLElement>(".props .dynamic-list .date-link");
      focusDateSummary(link);
      return;
    }
    const selector = insertionFields[kind];
    if (!selector) return;
    await tick();
    if (selection !== object || gestureActive) return;
    const field = document.querySelector<HTMLElement>(".props " + selector);
    if (!field || field.closest("[inert]")) return;
    const section = field.closest("details");
    if (section) section.open = true;
    if (field instanceof HTMLTextAreaElement) {
      field.focus({ preventScroll: true });
      field.select();
    }
    field.scrollIntoView?.({ block: "center" });
  }

  type PendingPresetAction = {
    kind: "overwrite" | "delete";
    target: NamedPresetTarget;
    preset?: NamedPresetRecord;
  };

  let presetRawRecords = $state<unknown[]>([]);
  let presetLoadStatus = $state<StoredPresetStatus>("missing");
  // Keep these view preferences through selection and label changes in this
  // editor only. Neither fold is part of the stored label or undo history.
  let presetsOpen = $state(false);
  let layoutOpen = $state(false);
  let presetName = $state("");
  let presetSaving = $state(false);
  let presetImportBusy = $state(false);
  let presetActionBusy = $state(false);
  let pendingPresetAction = $state<PendingPresetAction | null>(null);
  let presetLoadProblems = $state<PresetProblem[]>([]);
  let labelSizeInvalid = $state(false);
  let splitPartsInvalid = $state(false);
  let tailLengthInvalid = $state(false);
  $effect(() => {
    // A replacement, preset or undo supersedes the previous size attempt.
    labelProps;
    labelSizeInvalid = false;
    splitPartsInvalid = false;
    tailLengthInvalid = false;
  });
  let presetActionProblem = $state<PresetProblem | null>(null);
  let presetExportProblem = $state<PresetProblem | null>(null);
  let presetImportProblem = $state<PresetProblem | null>(null);
  let presetFileExport = $state<{ outcome: NativeExportOutcome; subject: ExportSubject } | null>(null);
  let importPresetButton = $state<HTMLButtonElement>();
  const labelSizeError = $derived(
    labelSizeInvalid
      ? paperLabels.sizeError(MAX_LABEL_DIMENSION, MAX_IMAGE_PIXELS)
      : "",
  );
  let presetNameInput = $state<HTMLInputElement>();
  let savePresetButton = $state<HTMLButtonElement>();
  let reloadPresetsButton = $state<HTMLButtonElement>();
  let confirmPresetButton = $state<HTMLButtonElement>();

  const applyLoadedPresets = (loaded: ReturnType<typeof loadStoredPresets>) => {
    presetLoadStatus = loaded.status;
    presetLoadProblems = loaded.problems;
    // Keep the last safely-read list visible on a transient read failure; the
    // raw data and Save guard are what matter for protection.
    if (loaded.status === "ok" || loaded.status === "missing") {
      presetRawRecords = loaded.rawRecords;
    }
  };

  const savedEntries = $derived(validPresetEntries(presetRawRecords));
  const presetLoadErrorText = $derived(
    presetLoadProblems.map(problem => presetLabels.message(problem)).join(" "),
  );
  const presetActionErrorText = $derived(
    presetActionProblem === null ? "" : presetLabels.message(presetActionProblem),
  );
  const presetExportMessageText = $derived(
    presetExportProblem === null ? "" : presetLabels.message(presetExportProblem),
  );
  const presetFileExportNoticeText = $derived(
    presetFileExport === null ||
    (presetFileExport.outcome.status !== "shared" &&
      presetFileExport.outcome.status !== "cancelled")
      ? ""
      : fileExportMessage(
          interfaceLocale,
          presetFileExport.outcome,
          presetFileExport.subject,
        ),
  );
  const presetFileExportErrorText = $derived(
    presetFileExport === null ||
    presetFileExport.outcome.status === "shared" ||
    presetFileExport.outcome.status === "cancelled"
      ? ""
      : fileExportMessage(
          interfaceLocale,
          presetFileExport.outcome,
          presetFileExport.subject,
        ),
  );
  const presetImportMessageText = $derived(
    presetImportProblem === null ? "" : presetLabels.message(presetImportProblem),
  );

  const applyMutationResult = (result: NamedPresetMutationResult) => {
    if (result.status === "saved" || result.status === "deleted" || result.status === "conflict") {
      presetRawRecords = result.rawRecords;
      presetLoadStatus = "ok";
      presetLoadProblems = result.problems;
    }
  };

  const focusIsFree = (): boolean => {
    const active = document.activeElement;
    return (
      active === null ||
      active === document.body ||
      active === presetNameInput ||
      active === savePresetButton ||
      active === confirmPresetButton ||
      active === importPresetButton
    );
  };

  const findPresetActionButton = (title: string, kind: string): HTMLButtonElement | undefined =>
    [...document.querySelectorAll<HTMLButtonElement>("button[data-preset-action]")].find(
      (button) => button.dataset.presetAction === kind && button.dataset.presetTitle === title,
    );

  const focusAfterPresetAction = async (title: string, kind: "overwrite" | "delete") => {
    await tick();
    if (!focusIsFree()) return;
    const button =
      findPresetActionButton(title, kind) ??
      document.querySelector<HTMLButtonElement>(".saved-presets button[data-preset-action='overwrite']") ??
      presetNameInput;
    button?.focus();
  };

  const startPresetAction = (kind: "overwrite" | "delete", preset: LabelPreset) => {
    if (presetActionBusy || pendingPresetAction !== null) return;
    const title = preset.title ?? "";
    const found = findNamedPresetTarget(presetRawRecords, title);
    if (!found.ok) {
      presetActionProblem = found.problem;
      return;
    }
    presetActionProblem = null;
    pendingPresetAction = {
      kind,
      target: { title: found.target.title, raw: JSON.parse(JSON.stringify(found.target.raw)) },
      preset: kind === "overwrite" ? makeNamedPreset(title, labelProps) : undefined,
    };
    void tick().then(() => {
      // Do not steal focus if the user moved to another control while the
      // confirmation row was being rendered.
      if (focusIsFree()) confirmPresetButton?.focus();
    });
  };

  const cancelPresetAction = async () => {
    const action = pendingPresetAction;
    pendingPresetAction = null;
    if (!action) return;
    await tick();
    if (!focusIsFree()) return;
    findPresetActionButton(action.target.title, action.kind)?.focus();
  };

  const confirmPresetAction = async () => {
    const action = pendingPresetAction;
    if (!action || presetActionBusy) return;
    presetActionBusy = true;
    let result: NamedPresetMutationResult;
    try {
      result =
        action.kind === "overwrite" && action.preset
          ? await overwriteNamedPreset(action.target, action.preset)
          : await deleteNamedPreset(action.target);
    } finally {
      presetActionBusy = false;
    }
    if (result.status === "saved" || result.status === "deleted") {
      applyMutationResult(result);
      pendingPresetAction = null;
      presetActionProblem = null;
      await focusAfterPresetAction(action.target.title, action.kind);
    } else if (result.status === "conflict") {
      applyMutationResult(result);
      pendingPresetAction = null;
      presetActionProblem = result.problem;
      await tick();
      if (focusIsFree()) reloadPresetsButton?.focus();
    } else if (result.status === "invalid") {
      applyLoadedPresets(result.load);
      presetActionProblem = result.problem;
      // The confirmed label snapshot cannot be saved. Retry with a fresh snapshot after editing.
      await cancelPresetAction();
    } else {
      if (result.load) applyLoadedPresets(result.load);
      presetActionProblem = result.problem;
      await tick();
      if (focusIsFree()) confirmPresetButton?.focus();
      console.error("Preset update failed:", result.reason);
    }
  };

  const pendingTargetStillMatches = (
    rawRecords: unknown[],
    action: PendingPresetAction,
  ): boolean => {
    const found = findNamedPresetTarget(rawRecords, action.target.title);
    return found.ok && JSON.stringify(found.target.raw) === JSON.stringify(action.target.raw);
  };

  const reloadPresets = async () => {
    const loaded = loadStoredPresets();
    applyLoadedPresets(loaded);
    presetActionProblem = null;
    if (
      pendingPresetAction !== null &&
      (loaded.status === "ok" || loaded.status === "missing") &&
      !pendingTargetStillMatches(loaded.rawRecords, pendingPresetAction)
    ) {
      // The old confirmation no longer refers to a visible, unchanged target.
      // Clear it so Save/Apply/Overwrite/Delete are usable again; the user must
      // start a fresh confirmation from the updated list.
      pendingPresetAction = null;
      presetActionProblem = { code: "confirmation-cleared" };
      await tick();
      if (focusIsFree()) reloadPresetsButton?.focus();
    }
  };

  onMount(() => {
    applyLoadedPresets(loadStoredPresets());
  });

  const saveCurrentPreset = async () => {
    if (presetSaving || presetActionBusy || pendingPresetAction !== null) return;
    const name = presetName.trim();
    if (name === "") {
      presetActionProblem = { code: "empty-name" };
      await tick();
      presetNameInput?.focus();
      return;
    }
    // Snapshot the name and label at the moment the user requested the save.
    // The exclusive same-origin lock then re-reads, checks the name and appends.
    const preset = makeNamedPreset(name, labelProps);
    presetSaving = true;
    presetActionProblem = null;
    let failed = false;
    try {
      const result = await saveNamedPreset(preset);
      if (result.status === "saved") {
        presetRawRecords = result.rawRecords;
        presetLoadStatus = "ok";
        presetLoadProblems = result.problems;
        presetName = "";
      } else if (result.status === "conflict") {
        failed = true;
        presetRawRecords = result.rawRecords;
        presetLoadStatus = "ok";
        presetLoadProblems = result.problems;
        presetActionProblem = result.problem;
      } else {
        failed = true;
        if (result.load) applyLoadedPresets(result.load);
        presetActionProblem = result.problem;
        console.error("Preset save failed:", result.reason);
      }
    } finally {
      presetSaving = false;
      if (failed) {
        await tick();
        // Only restore retry focus if the user has not deliberately moved it
        // during the wait (for example to another preset control).
        if (focusIsFree()) presetNameInput?.focus();
      }
    }
  };

  const applySavedPreset = (entry: LabelPresetEntry) => {
    const payload = presetExportPayload(entry);
    if (!payload.ok) {
      presetActionProblem = {
        code: "cannot-apply",
        title: entry.preset.title?.trim() ?? "",
        problem: payload.problem,
      };
      return;
    }
    const applied = onLabelSavedPreset(payload.preset);
    presetActionProblem = applied.ok ? null : applied.problem;
  };

  const exportMessage = (message: PresetProblem) => {
    presetExportProblem = message;
    presetActionProblem = null;
  };

  const finishPresetExport = (
    outcome: FileExportOutcome | void,
    subject: ExportSubject,
    webMessage: PresetProblem,
  ) => {
    if (!outcome || outcome.status === "downloaded") {
      exportMessage(webMessage);
      return;
    }
    // The native route is still awaiting the cache write/share sheet here.
    // Never show the browser "exported" sentence for it.
    presetExportProblem = null;
    presetActionProblem = null;
    presetFileExport = { outcome, subject };
  };

  const exportSavedPreset = async (entry: LabelPresetEntry) => {
    presetImportProblem = null;
    presetFileExport = null;
    presetExportProblem = null;
    if (presetLoadStatus !== "ok" && presetLoadStatus !== "missing") {
      presetActionProblem = { code: "reload-before-export" };
      return;
    }
    const payload = presetExportPayload(entry);
    if (!payload.ok) {
      presetActionProblem = {
        code: "cannot-export",
        title: entry.preset.title?.trim() ?? "",
        problem: payload.problem,
      };
      return;
    }
    const title = entry.preset.title?.trim() || undefined;
    try {
      const outcome = await FileUtils.saveLabelPresetAsJson(payload.preset);
      finishPresetExport(
        outcome,
        { kind: "preset", title },
        { code: "export-single-done", title: title ?? "" },
      );
    } catch (error) {
      presetActionProblem = { code: "export-failed", detail: String(error) };
      presetExportProblem = null;
    }
  };

  const exportAllPresets = async () => {
    presetImportProblem = null;
    presetFileExport = null;
    presetExportProblem = null;
    if (presetLoadStatus !== "ok" && presetLoadStatus !== "missing") {
      presetActionProblem = { code: "reload-before-export" };
      return;
    }
    if (presetRawRecords.length === 0) {
      presetActionProblem = { code: "no-saved-to-export" };
      return;
    }
    const { presets, skipped } = collectExportablePresets(savedEntries);
    const invalidRecords = presetRawRecords.length - savedEntries.length;
    const totalSkipped = invalidRecords + skipped;
    if (presets.length === 0) {
      presetActionProblem = { code: "no-exportable", count: totalSkipped };
      return;
    }
    try {
      const outcome = await FileUtils.saveLabelPresetsAsJson(presets);
      finishPresetExport(
        outcome,
        { kind: "presets", count: presets.length, skipped: totalSkipped },
        { code: "export-all-done", count: presets.length, skipped: totalSkipped },
      );
    } catch (error) {
      presetActionProblem = { code: "export-failed", detail: String(error) };
      presetExportProblem = null;
    }
  };

  const importPresets = async () => {
    if (presetImportBusy || presetSaving || presetActionBusy || pendingPresetAction !== null) return;
    presetImportBusy = true;
    presetActionProblem = null;
    presetExportProblem = null;
    presetImportProblem = null;
    try {
      const files = await FileUtils.pickAndReadTextFile("json", false);
      if (files.length === 0) return; // cancelled: no write, reusable button
      const parsed = parsePresetImport(files[0]);
      if (!parsed.ok) {
        presetActionProblem = parsed.problem;
        return;
      }
      const result = await importNamedPresets(parsed.presets);
      if (result.status === "imported") {
        presetRawRecords = result.rawRecords;
        presetLoadStatus = "ok";
        presetLoadProblems = result.problems;
        presetImportProblem = {
          code: "import-done",
          count: result.importedCount,
          renamed: result.renamedCount,
        };
      } else {
        if (result.load) applyLoadedPresets(result.load);
        presetActionProblem = result.problem;
        console.error("Preset import failed:", result.reason);
      }
    } catch (error) {
      // Keep the original exception in the developer console while the
      // employee-facing alert uses the structured reason and current language.
      console.error("Preset import failed:", error);
      presetActionProblem = problemFromError(error, "import");
    } finally {
      presetImportBusy = false;
      await tick();
      if (focusIsFree()) importPresetButton?.focus();
    }
  };

  const presetTitle = (preset: LabelPreset): string =>
    preset.title?.trim() || presetLabels.untitled;
  const presetMeta = (preset: LabelPreset): string => presetLabels.meta(preset);

  // Live label geometry warnings. Head width uses the same device ->
  // capabilities -> model fallback as Device; the model also supplies the
  // recommended direction. Unknown device values simply skip those checks.
  const plannedOutput = $derived(outputPlan(labelProps, $outputDevice));
  const outputDpmm = $derived(plannedOutput.dpmm);
  const labelWarnings = $derived(
    labelHeadWarnings({
      direction: labelProps.printDirection,
      // Report alignment for the transmitted width, not the untrimmed paper.
      size: plannedOutput.window ?? targetPaper(labelProps, outputDpmm).size,
      head: $outputDevice.head,
      recommendedDirection: $outputDevice.connected && !$outputDevice.stale &&
        $outputDevice.direction.known && $outputDevice.direction.source === "model"
        ? $outputDevice.direction.value : undefined,
    }, {
      ...paperLabels.warnings,
      direction: axis => axis === labelProps.printDirection
        ? rotation.edge[feedEdge(labelProps)] : paperLabels.warnings.direction(axis),
    }),
  );

  // Millimetre inputs mirror resizedLabelPixels: at least a half pixel and
  // less than MAX + 0.5 px, because the submission rounds to whole pixels.
  const minSizeMm = $derived(minMillimetresForDpmm(labelProps.dpmm));
  const maxSizeMm = $derived(maxMillimetresForDpmm(labelProps.dpmm));

  const setLabelDim = (dim: "width" | "height", input: HTMLInputElement) => {
    const num = parseFloat(input.value);
    const currentPx = dim === "width" ? labelProps.size.width : labelProps.size.height;
    const result =
      Number.isFinite(num) && num > 0
        ? onLabelSize(dim, dim === "width" ? num : 0, dim === "height" ? num : 0)
        : null;
    // Always echo the accepted document size. A positive millimetre input can
    // round back to the same pixels (for example 30.01 mm at 8 dpmm).
    const nextPx = result === null ? currentPx : dim === "width" ? result.width : result.height;
    labelSizeInvalid = result === null;
    input.value = formatMillimetres(nextPx, labelProps.dpmm);
  };

  const setCustomDpmm = (input: HTMLInputElement) => {
    const value = parseFloat(input.value);
    labelSizeInvalid = !isValidDpmm(value) || !onLabelDpmm(value);
    if (labelSizeInvalid) input.value = String(outputDpmm);
  };

  const labelShape = $derived(labelProps.shape ?? "rect");
  const labelSplit = $derived(labelProps.split ?? "none");
  const labelSplitParts = $derived(labelProps.splitParts ?? 2);
  const labelTailLength = $derived(labelProps.tailLength ?? 0);
  const labelTailLimit = $derived(maxLabelTailLength(labelProps));
  const tailLengthMm = $derived(formatCompactMillimetres(labelTailLength, labelProps.dpmm));
  const layoutSummary = $derived.by(() => {
    if (labelSplit === "none") return interfaceLocale === "zh_cn" ? "未分割" : "No split";
    const parts = [paperLabels.splitOptions[labelSplit] + " × " + labelSplitParts];
    const mirror = labelProps.mirror ?? "none";
    if (mirror !== "none") parts.push(paperLabels.mirrorOptions[mirror]);
    if (labelTailLength > 0) parts.push(paperLabels.tailPositions[labelProps.tailPos ?? "right"] + " " + tailLengthMm + " mm");
    return parts.join(" · ");
  });
  const tailLimitMm = $derived(formatCompactMillimetres(labelTailLimit, labelProps.dpmm));

  /** Send one employee edit through the original editor's option limits. */
  const updateLabelOptions = (input: LabelOptionPatch): LabelOptionPatch => {
    // Re-selecting the value already shown is not an edit. Skipping it keeps
    // the old document's stored combination, dirty state, history and redo
    // intact instead of materializing defaults or normalizing untouched
    // fields in a document the employee did not change.
    if (!labelOptionInputChanged(labelProps, input)) return {};
    const normalized = constrainLabelOptions(labelProps, input);
    onLabelProps(normalized);
    return normalized;
  };

  const setLabelShape = (shape: NonNullable<LabelProps["shape"]>) => {
    updateLabelOptions({ shape });
  };

  const setLabelSplit = (input: HTMLSelectElement) => {
    const normalized = updateLabelOptions({ split: input.value as NonNullable<LabelProps["split"]> });
    input.value = normalized.split ?? labelSplit;
  };

  const setSplitParts = (input: HTMLInputElement) => {
    const value = Number(input.value.trim());
    if (!Number.isInteger(value) || value < 1) {
      splitPartsInvalid = true;
      input.setAttribute("aria-invalid", "true");
      input.value = String(labelSplitParts);
      return;
    }
    splitPartsInvalid = false;
    input.removeAttribute("aria-invalid");
    const normalized = updateLabelOptions({ splitParts: value });
    input.value = String(normalized.splitParts ?? labelSplitParts);
  };

  const setMirror = (input: HTMLSelectElement) => {
    const normalized = updateLabelOptions({ mirror: input.value as NonNullable<LabelProps["mirror"]> });
    // A native select keeps the option the employee clicked even when the
    // original editor normalizes it away (flip on three or more parts) or the
    // edit changes nothing. Echo the effective value so the control and the
    // stored document cannot disagree.
    input.value = normalized.mirror ?? labelProps.mirror ?? "none";
  };

  const setTailPosition = (position: NonNullable<LabelProps["tailPos"]>) => {
    // The length clamp below is a derived adjustment, not the employee's
    // input. Check the direct choice first: clicking the shown edge must not
    // rewrite a stored tail or normalize another legacy field.
    if (!labelOptionInputChanged(labelProps, { tailPos: position })) return;
    // Switching between the horizontal and vertical edge can shorten the
    // available axis; keep the tail inside it instead of storing a geometry
    // that would leave no printable paper.
    const limit = maxLabelTailLength({ ...labelProps, tailPos: position });
    updateLabelOptions({
      tailPos: position,
      ...(labelTailLength > limit ? { tailLength: limit } : {}),
    });
  };

  const validateTailDraft = (input: HTMLInputElement) => {
    // The compact limit is the stepper's endpoint, not a precision limit on
    // typing. Accept another spelling of that same last dot (e.g. 74.93
    // instead of 74.9), never a value that would occupy one more dot.
    const mm = input.valueAsNumber;
    input.max = mm > Number(tailLimitMm) && pixelsForMillimetres(mm, labelProps.dpmm) === labelTailLimit
      ? input.value
      : tailLimitMm;
  };

  const setTailLength = (input: HTMLInputElement) => {
    input.max = tailLimitMm;
    const raw = input.value.trim();
    const value = Number(raw);
    // An empty field is not Number("") === 0: restoring the accepted value
    // keeps an existing non-zero tail instead of silently removing it.
    // The input is millimetres, but the stored tail remains a whole number
    // of design pixels validated against the actual usable axis.
    const pixels = raw === "" || !Number.isFinite(value) || value < 0
      ? Number.NaN
      : pixelsForMillimetres(value, labelProps.dpmm);
    if (!Number.isFinite(pixels) || pixels < 0 || pixels > labelTailLimit) {
      tailLengthInvalid = true;
      input.setAttribute("aria-invalid", "true");
      input.value = tailLengthMm;
      return;
    }
    tailLengthInvalid = false;
    input.removeAttribute("aria-invalid");
    const normalized = updateLabelOptions({ tailLength: pixels });
    // A no-op returns no patch; keep the value the control already showed.
    input.value = formatCompactMillimetres(
      normalized.tailLength ?? labelTailLength,
      labelProps.dpmm,
    );
  };

  const SHAPES = [
    { value: "rect", icon: "paperRect" },
    { value: "rounded_rect", icon: "rect" },
    { value: "circle", icon: "circle" },
  ] as const;
  const TAIL_POSITIONS = ["right", "bottom", "left", "top"] as const;

  // Fabric adds and removes ActiveSelection members on the same instance, so
  // the panel keeps the live member count behind an explicit revision.
  const selectionSummary = $derived.by(() => {
    void selectionRevision;
    const current = selection;
    if (!current) return { title: labels.label, status: labels.noSelection };
    const kind = objectTypeKey(current);
    if (kind === "selection") {
      const count = (current as fabric.ActiveSelection).size();
      return { title: labels.objectCount(count), status: labels.selectedCount(count) };
    }
    return { title: labels.types[kind], status: labels.selected };
  });

  const textAlignments = $derived.by(() => {
    const { top, bottom } = labels.text.anchors;
    const names = textProps?.vertical
      ? { left: top, center: labels.text.alignOptions.center, right: bottom }
      : labels.text.alignOptions;
    return (["left", "center", "right"] as const).map(value =>
      ({ value, label: names[value], action: labels.text.alignAction(names[value]) }));
  });

  // One example instant for all dates. Preview and print still take their own snapshot.
  const editorDates = createEditorDates();
  const sample = $derived.by(() => {
    void rev;
    void selection;
    return editorDates(canvas, documentId, exampleRow?.values, duplicateHeaders);
  });
  const calendar = $derived(sample.calendar);
  const parts = $derived.by(() => {
    void rev;
    if (selection instanceof TextboxExt || selection instanceof Barcode || selection instanceof QRCode) {
      return textFieldParts(selection, { row: exampleRow?.values, formatDate: sample.formatDate, duplicateHeaders });
    }
    return [];
  });
  const selectDate = (offset: number) => {
    if (!(selection instanceof TextboxExt || selection instanceof Barcode || selection instanceof QRCode)) return;
    useTextDate(selection, offset);
    onChanged();
  };

  const toggleFieldExpansion = (part: ReturnType<typeof textFieldParts>[number]) => {
    if (!(selection instanceof TextboxExt || selection instanceof Barcode || selection instanceof QRCode)) return;
    if (part.fieldOffset === undefined || isObjectLocked(selection)) return;
    if (!setFieldExpansion(selection, part.fieldOffset, !part.expanded)) return;
    onChanged();
  };

  const calendarLabels = $derived(calendarText[interfaceLocale]);
  const selectedDates = $derived(calendar.entries.filter(entry => entry.owner === selection));

  const dateByToken = $derived(new Map(selectedDates.map(entry => [entry.token, entry])));
  function displayUnit(unit: CalendarField["unit"], amount: number) {
    if (!dateUnits.includes(unit)) return String(unit ?? "");
    return interfaceLocale === "en" && Math.abs(amount) === 1 ? unit : calendarLabels.units[unit];
  }
  function dateSource(entry: CalendarEntry) {
    const config = entry.config;
    if (!config) return calendarLabels.title(entry.number);
    const base = config.mode === "linked" && calendar.entries.find(item => item.config?.id === config.baseId);
    const source = config.mode === "linked"
      ? (base ? fieldLabels.linked(base.number) : `${calendarLabels.linked} · ${calendarLabels.missing}`)
      : config.mode === "fixed" ? fieldLabels.fixed : calendarLabels.automatic;
    const amount = Number(config.offset);
    const unit = displayUnit(config.unit, amount);
    const hasShift = config.offset !== "" && config.offset !== "0" && !(Number.isFinite(amount) && amount === 0);
    const shownOffset = Number.isFinite(amount) && amount > 0 ? `+${amount}` : config.offset;
    const shift = hasShift ? ` ${shownOffset} ${unit}`.trimEnd() : "";
    const prefix = config.prefix ? ` · ${calendarLabels.prefix} ${config.prefix}` : "";
    return `${calendarLabels.title(entry.number)} · ${source}${shift}${prefix}`;
  }
  function otherSummary(config: CalendarField) {
    const parts: string[] = [];
    if (config.prefix) parts.push(`${calendarLabels.prefix} ${config.prefix}`);
    if (config.mode !== "linked") {
      const amount = Number(config.offset);
      const hasOffset = config.offset !== "0" || config.unit !== "day";
      const shownOffset = Number.isFinite(amount) && amount > 0 ? `+${amount}` : config.offset;
      if (hasOffset) parts.push(`${calendarLabels.offset} ${shownOffset} ${displayUnit(config.unit, amount)}`.trim());
    }
    return parts.join(" · ");
  }
  function hasCustomOther(config: CalendarField) {
    if (config.prefix) return true;
    return config.mode !== "linked" && (config.offset !== "0" || config.unit !== "day");
  }
  function formatExample(entry: CalendarEntry, config: CalendarField, pattern: string) {
    return entry.date ? config.prefix + entry.date.format(pattern) : "";
  }
  function formatNote(pattern: string) {
    if (pattern === "DD/MM/YYYY") return ` (${calendarLabels.dayMonthOrder})`;
    if (pattern === "MM/DD/YYYY") return ` (${calendarLabels.monthDayOrder})`;
    return "";
  }

  let openDateToken = $state<string | null>(null);
  let openDateOwner: fabric.FabricObject | null | undefined;
  $effect(() => {
    if (selection === openDateOwner) return;
    openDateOwner = selection;
    openDateToken = null;
  });
  const openDate = $derived(selectedDates.find(entry => entry.token === openDateToken) ?? null);

  function isRenderedInPanel(element: HTMLElement) {
    if (!panel || !element.isConnected || !panel.contains(element)) return false;
    if (element.closest("[hidden]")) return false;
    const details = element.closest("details");
    if (details && !details.open && details.querySelector(":scope > summary") !== element) return false;
    const list = element.closest<HTMLElement>(".dynamic-list");
    if (list && !list.classList.contains("with-dates") && list.parentElement && [...list.parentElement.children]
      .some(child => child.matches("details.variables[open]"))) return false;
    return true;
  }

  function dateFallbackTarget() {
    const trigger = document.querySelector<HTMLButtonElement>(".props #pp-date-time");
    if (trigger && isRenderedInPanel(trigger)) return trigger;
    const details = document.querySelector<HTMLDetailsElement>(".props details.variables");
    if (!details || details.open) return trigger;
    const summary = details.querySelector<HTMLElement>(":scope > summary");
    return summary && isRenderedInPanel(summary) ? summary : trigger;
  }

  function revealTextColors(section: HTMLDetailsElement) {
    if (!section.open) return;
    const title = section.querySelector("summary");
    const paints = section.querySelector<HTMLElement>(".paints");
    if (title && paints) scrollIntoPanelView(title, paints);
  }

  function panelHeaderInset() {
    const head = panel.querySelector<HTMLElement>(":scope > .p-head");
    return head && getComputedStyle(head).position === "sticky"
      ? Math.max(0, head.getBoundingClientRect().bottom - panel.getBoundingClientRect().top) : 0;
  }

  function scrollIntoPanelView(target: HTMLElement, through?: HTMLElement) {
    if (!panel || !panel.contains(target)) return;
    const scrollToFit = (container: HTMLElement, topInset: number, bottomInset: number) => {
      const box = container.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      if (!(box.height > 0) || !(rect.height > 0)) return;
      const top = box.top + topInset;
      const bottom = box.bottom - bottomInset;
      if (bottom <= top) return;
      const end = through?.getBoundingClientRect().bottom ?? rect.bottom;
      if (end - rect.top >= bottom - top) {
        if (rect.top !== top) container.scrollTop += rect.top - top;
      } else if (rect.top < top) {
        container.scrollTop -= through ? Math.ceil(top - rect.top) : top - rect.top;
      } else if (end > bottom) {
        container.scrollTop += through ? Math.ceil(end - bottom) : end - bottom;
      }
    };
    // Keep nested scroll areas, such as the summary list, in view too.
    for (let node = target.parentElement; node && node !== panel; node = node.parentElement) {
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") scrollToFit(node, 0, 0);
    }
    const style = getComputedStyle(panel);
    const cssPx = (property: string) => {
      const value = Number.parseFloat(style.getPropertyValue(property));
      return Number.isFinite(value) ? value : 0;
    };
    const sticky = panelHeaderInset();
    if (through) {
      // Keep the requested span clear of the sticky header. Do not scroll
      // for padding or decorative space outside that span.
      scrollToFit(panel, sticky, 0);
      return;
    }
    const cssTop = cssPx("scroll-padding-top") || cssPx("scroll-padding-block-start");
    const cssBottom = cssPx("scroll-padding-bottom") || cssPx("scroll-padding-block-end");
    scrollToFit(panel, Math.max(cssTop, sticky + 8), cssBottom || 8);
  }

  function focusInPanel(target: HTMLElement | null) {
    if (!target) return;
    target.focus({ preventScroll: true });
    scrollIntoPanelView(target);
  }

  function focusDateSummary(target: HTMLElement | null | undefined) {
    // Let the panel's scroll padding protect its sticky heading. The stacked
    // layout may also need to reveal the panel itself below the canvas.
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  async function toggleDateDetail(entry: CalendarEntry) {
    if (selection !== entry.owner) return;
    const opening = openDateToken !== entry.token;
    openDateToken = opening ? entry.token : null;
    if (!opening) return;
    await tick();
    if (selection !== entry.owner || openDateToken !== entry.token) return;
    const detail = document.getElementById("pp-date-" + entry.number);
    const target = detail?.querySelector<HTMLElement>("select, input") ??
      detail?.querySelector<HTMLElement>("button:not([disabled])") ?? null;
    focusInPanel(target);
  }

  let dateMenu = $state<{ trigger: HTMLButtonElement; owner: fabric.FabricObject; last: boolean }>();
  const closeDateMenu = (restore = false) => {
    const trigger = dateMenu?.trigger;
    dateMenu = undefined;
    if (restore && trigger?.isConnected) trigger.focus({ preventScroll: true });
  };
  $effect(() => {
    if (!dateMenu) return;
    const menu = dateMenu.trigger.nextElementSibling as HTMLElement | null;
    if (!menu) return;
    return mountHeaderMenu(menu, dateMenu.trigger, () => closeDateMenu(), "panel", dateMenu.last);
  });
  $effect(() => {
    if (dateMenu && dateMenu.owner !== selection) dateMenu = undefined;
  });
  function dateMenuTriggerKeys(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    if (!selection || isObjectLocked(selection)) return;
    dateMenu = { trigger: event.currentTarget, owner: selection, last: event.key === "ArrowUp" };
  }
  function dateMenuListKeys(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeDateMenu(true);
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 };
    if (!Object.hasOwn(next, event.key)) return;
    event.preventDefault();
    buttons[(next[event.key as keyof typeof next] + buttons.length) % buttons.length].focus();
  }
  function toggleDateMenu(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (dateMenu) {
      closeDateMenu();
      return;
    }
    if (!selection || isObjectLocked(selection)) return;
    dateMenu = { trigger: event.currentTarget, owner: selection, last: false };
  }
  async function insertDateTime(kind: DateTimeMenuKind, owner: fabric.FabricObject) {
    if (selection !== owner || isObjectLocked(owner)) return;
    const formats = owner instanceof QRCode && owner.mode === "Numeric" ? numericDateFormats : dateTimeInitialFormats;
    const token = appendCalendarField(owner, "", formats[kind]);
    if (!token) return;
    openDateToken = null;
    const section = document.querySelector<HTMLDetailsElement>(".props details.variables");
    if (section) section.open = false;
    onChanged();
    await tick();
    if (selection !== owner) return;
    const summary = [...document.querySelectorAll<HTMLButtonElement>(".props .date-link")]
      .find(button => button.dataset.dateToken === token);
    focusDateSummary(summary);
  }
  function chooseDateMenu(kind: DateTimeMenuKind) {
    const owner = dateMenu?.owner;
    closeDateMenu(false);
    if (!owner || selection !== owner || isObjectLocked(owner)) return;
    void insertDateTime(kind, owner);
  }

  function revealVariable(id: string) {
    const target = document.getElementById(id);
    const section = target?.closest("details");
    if (!target || !section || !panel.contains(section)) return;
    section.open = true;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "center" });
  }

  async function insertSerial() {
    const owner = selection;
    if (!owner || !appendSequenceVariable(owner)) return;
    onChanged();
    await tick();
    if (owner === selection && owner instanceof TextboxExt) revealVariable("pp-sequence-start");
  }

  function collapseVariables(button: HTMLButtonElement) {
    const section = button.closest("details");
    if (!section) return;
    section.open = false;
    section.querySelector("summary")?.focus({ preventScroll: true });
    panel.scrollTop = 0;
  }

  async function appendLinkedDate(base: CalendarEntry) {
    const owner = selection;
    if (!owner || owner !== base.owner || isObjectLocked(owner) || !base.config || base.issue) return;
    const token = appendCalendarField(owner, base.config.id, base.config.format);
    if (!token) return;
    openDateToken = token;
    onChanged();
    await tick();
    if (selection !== owner) return;
    const detail = [...document.querySelectorAll<HTMLElement>(".props fieldset.calendar")]
      .find(fieldset => fieldset.dataset.calendar === token);
    const target = detail?.querySelector<HTMLElement>("select, input") ??
      detail?.querySelector<HTMLElement>("button:not([disabled])") ?? null;
    focusInPanel(target);
  }

  const companion = $derived(openDate && calendarCompanion(calendar.entries, openDate));
  let companionNotice = $state<"unavailable" | "tight">();
  const companionBox = $derived(companion?.owner instanceof TextboxExt ? companion.owner : undefined);
  const managedLocked = $derived.by(() => {
    void rev;
    return !!companionBox && companionLocked(companionBox);
  });

  async function selectCalendarEntry(entry: CalendarEntry) {
    const owner = entry.owner;
    if (!canvas || !(owner instanceof fabric.FabricObject) || owner.group || isObjectLocked(owner)) return;
    canvas.setActiveObject(owner);
    canvas.requestRenderAll();
    await tick();
    if (selection === owner) focusInPanel(document.getElementById("pp-date-summary-" + entry.number));
  }

  async function toggleCompanion(base: CalendarEntry, checkbox: HTMLInputElement) {
    // The checkmark reflects actual ownership, including while awaiting a
    // decision, when locked, and after a creation failure or an undo.
    const owner = selection;
    const child = companionBox;
    checkbox.checked = !!child;
    if (!canvas || !(owner instanceof TextboxExt) || owner !== base.owner || isObjectLocked(owner)) return;
    companionNotice = undefined;
    if (child) {
      if (companionLocked(child)) return;
      const count = affectedCalendarCount(calendar.entries, calendarEntries([child]));
      if (count && (!await confirmDateRemoval(count) || selection !== owner ||
          companionBox !== child || companionLocked(child))) return;
      removeCompanion(canvas, child);
      delete owner.labelDeskDateCompanion;
    } else {
      const result = createCompanion(canvas, labelProps, base, calendarLabels.expiryPresets[1]);
      if (!result) {
        companionNotice = "unavailable";
        return;
      }
      if (result.tight) companionNotice = "tight";
    }
    onChanged();
    await tick();
    if (checkbox.isConnected) {
      checkbox.checked = !!companionBox;
      scrollIntoPanelView(checkbox);
    }
  }

  function editCalendar(entry: CalendarEntry, patch: Partial<CalendarField>) {
    if (!selection || isObjectLocked(selection)) return;
    const owner = entry.owner === selection ? selection : entry === companion && !managedLocked ? companionBox : null;
    if (!owner) return;
    const fields = readCalendarFields(owner.labelDeskDates);
    const current = fields[entry.token];
    if (!current || current.id !== entry.config?.id ||
        Object.entries(patch).every(([key, value]) => current[key as keyof CalendarField] === value)) return;
    // Reassigning or unlinking releases the original checkbox permanently.
    // Merely pointing back later must not reclaim the edited text.
    if (current.mode === "linked" && patch.baseId !== undefined && patch.baseId !== current.baseId) {
      const parent = calendar.entries.find(base => base.config?.id === current.baseId);
      if (parent && calendarCompanion(calendar.entries, parent) === entry) delete parent.owner.labelDeskDateCompanion;
    }
    owner.labelDeskDates = { ...fields, [entry.token]: { ...current, ...patch } };
    onChanged();
  }

  const calendarParts = ["date", "time"] as const;
  let customPrefixFor = $state<string>();
  let helpVisible = $state(false);
  $effect(() => {
    void openDateToken;
    void selection;
    companionNotice = undefined;
    customPrefixFor = undefined;
    helpVisible = false;
  });

  async function changeDateSource(entry: CalendarEntry, patch: Partial<CalendarField>) {
    editCalendar(entry, patch);
    await tick();
    if (openDate?.config?.id === entry.config?.id) {
      focusInPanel(document.getElementById("pp-date-" + entry.number + (patch.mode === "linked" ? "-base" : "-mode")));
    }
  }

  async function deleteCalendar(entry: CalendarEntry) {
    const owner = selection;
    if (!owner || owner !== entry.owner || isObjectLocked(owner)) return;
    const count = affectedCalendarCount(calendar.entries, [entry]);
    if (count && (!await confirmDateRemoval(count) || owner !== selection)) return;
    if (!removeCalendarField(owner, entry)) return;
    if (openDateToken === entry.token) openDateToken = null;
    onChanged();
    await tick();
    if (selection !== owner) return;
    const remaining = [...document.querySelectorAll<HTMLButtonElement>(".props .date-link")]
      .filter(link => isRenderedInPanel(link));
    const next = remaining.find(link => link.dataset.issue) ?? remaining[0] ?? dateFallbackTarget();
    focusInPanel(next);
  }

  const activeSelection = () => selection instanceof fabric.ActiveSelection ? selection : null;
  const selectedTextObjects = () => {
    const active = activeSelection();
    if (!active) return [];
    const objects = active.getObjects();
    return objects.every((object) => object instanceof TextboxExt) ? objects as TextboxExt[] : [];
  };

  // Fabric mutates the selection in place. Refresh its displayed values while
  // keeping multi-select controls mounted when a field commits on focus loss.
  let exampleLayout = $state.raw<object>();
  const selectionGeometry = $derived.by(() => {
    void exampleLayout;
    void rev;
    void selectionRevision;
    if (!selection) return;
    return {
      left: px2mm(selection.left),
      top: px2mm(selection.top),
      angle: Math.round(selection.angle),
      width: px2mm(selection.getScaledWidth()),
      height: px2mm(selection.getScaledHeight()),
    };
  });
  const bulkTexts = $derived.by(() => {
    void rev;
    void selectionRevision;
    return selectedTextObjects();
  });

  const commonValue = <T,>(values: T[]): T | undefined =>
    values.length > 0 && values.every((value) => value === values[0]) ? values[0] : undefined;

  const textColors = shapeColors.filter(color => color !== "transparent");
  const familyChoices = $derived.by(() => {
    const choices = new Map<string, { name: string; value: string; label: string }>();
    for (const { value, label } of FONT_FAMILIES) {
      choices.set(value.toLocaleLowerCase(), { name: value, value, label: label === "Sans (default)" ? fontLabels.defaultSans : label });
    }
    for (const name of customFontFamilies) {
      const key = name.toLocaleLowerCase();
      if (!choices.has(key)) choices.set(key, { name, label: name, value: name });
    }
    for (const name of localFonts.names) {
      const value = literalFontFamily(name);
      const key = value.toLocaleLowerCase();
      // Keep the imported storage ID and label, but also match the local spelling.
      const existing = choices.get(key);
      if (existing) existing.name = name;
      else choices.set(key, { name, label: name, value });
    }
    return [...choices.values()];
  });
  const fontOptions = (selected?: string) => {
    if (!selected) return familyChoices;
    const index = familyChoices.findIndex(font => font.value === selected);
    const missing = isMissingFont(selected);
    if (index >= 0 && !missing) return familyChoices;
    const options = [...familyChoices];
    const option = familyChoices[index] ?? { name: selected, value: selected, label: selected };
    const current = { ...option, missing };
    if (index === -1) options.unshift(current);
    else options[index] = current;
    return options;
  };
  const isMissingFont = (family?: string) =>
    family !== undefined && isMissingFontCss(fabricFontFamilyCss(family), availableFonts);

  const applyFamily = async (id: string, family: string, change: (value: string) => void) => {
    if (!selection) return;
    const owner = selection;
    const targets = activeSelection() ? selectedTextObjects() : [selection];
    // Keep the storage ID chosen for each object in its Fabric history entry.
    const sources = customFontFamilies.includes(family) ? [family, family] : undefined;
    const css = fabricFontFamilyCss(family);
    if (!applyFontSources(targets, family, css, sources)) return;
    const field = document.getElementById(id);
    const hadFocus = field?.parentElement?.contains(document.activeElement);
    change(family);
    await tick();
    if (hadFocus && selection === owner && document.activeElement === document.body) {
      document.getElementById(id)?.focus();
    }
  };

  const setNum = (prop: "left" | "top" | "angle", value: string, mm: boolean) => {
    if (!selection) return;
    const num = parseFloat(value);
    if (isNaN(num)) return;
    selection.set(prop, mm ? mm2px(num) : num);
    selection.setCoords();
    onChanged();
  };

  const setObjProp = (prop: string, value: unknown) => {
    if (!selection) return;
    selection.set(prop as keyof fabric.FabricObject, value);
    selection.setCoords();
    // A newly picked family may be a lazily loaded web font, and new text may
    // need a unicode-range face (such as bundled Simplified Chinese) that the
    // previous content did not use.
    if (selection.canvas && (
      prop === "fontFamily" ||
      (prop === "text" && CanvasUtils.fontsPendingForCanvas(selection.canvas as fabric.Canvas))
    )) {
      void CanvasUtils.ensureCanvasFonts(selection.canvas as fabric.Canvas);
    }
    onChanged();
  };

  const toggleAutoSize = () => {
    if (!(selection instanceof TouchTextbox) || (selection instanceof TextboxExt && selection.labelDeskSequence)) return;
    const changed = selection.verticalText ? selection.setAutoHeight(!selection.autoHeight)
      : selection.setAutoWidth(selection.labelDeskAutoWidth !== true);
    if (!changed) return;
    selection.setCoords();
    onChanged();
  };

  // A textarea only reports change on blur, so its final value alone cannot
  // distinguish editing a digit inside a confirmed date from replacing the
  // whole token. Keep the real selections it saw and replay each step before
  // the normal commit, matching the inline textbox input path.
  type ContentEditSession = {
    object: fabric.FabricObject & { text: string };
    start: string;
    steps: TextContentStep[];
    selection?: readonly [number, number];
  };
  const contentEditSessions = new WeakMap<HTMLTextAreaElement, ContentEditSession>();

  const focusContentInput = (event: Event) => {
    const input = event.currentTarget as HTMLTextAreaElement;
    if (!(selection instanceof Barcode || selection instanceof QRCode)) {
      contentEditSessions.delete(input);
      return;
    }
    contentEditSessions.set(input, { object: selection, start: input.value, steps: [] });
  };

  const beginContentInput = (event: Event) => {
    const input = event.currentTarget as HTMLTextAreaElement;
    const session = contentEditSessions.get(input);
    if (!session) return;
    // The rail focuses a new code immediately. An insertion command can
    // update its value without a second focus event before typing begins.
    if (!session.steps.length && session.object === selection &&
        textareaValue(session.object.text) === input.value) session.start = input.value;
    session.selection = [input.selectionStart, input.selectionEnd];
  };

  const recordContentInput = (event: Event) => {
    const input = event.currentTarget as HTMLTextAreaElement;
    const session = contentEditSessions.get(input);
    if (!session) return;
    const inputType = event instanceof InputEvent ? event.inputType : undefined;
    // Replacing a selected variable with the same characters can change
    // its meaning. Keep the range even when several inputs have equal text.
    session.steps.push({
      text: input.value,
      edit: { selection: session.selection, caret: input.selectionEnd },
      inputType,
      after: [input.selectionStart, input.selectionEnd] as const,
    });
    session.selection = undefined;
  };

  const commitContentText = (input: HTMLTextAreaElement) => {
    const session = contentEditSessions.get(input);
    if (!session) return;
    contentEditSessions.delete(input);
    // Only replay when the field still edits the same object from the text it
    // showed on focus. Imported CRLF text is shown as LF by the textarea.
    const replay = session.object === selection && session.steps.length > 0 &&
      textareaValue(session.object.text) === session.start &&
      session.steps[session.steps.length - 1].text === input.value;
    // A native Undo can bring the field back to its focus value, and a retype
    // can produce that same value with another date decision; neither fires
    // change. Commit the replay's real state change, but never add an identical
    // document history entry for a field that ended where it started.
    const example = newCodeExamples.get(session.object);
    if (example && replay) {
      if (input.value === example.text) example.retyped = true;
      newCodeExamples.delete(session.object);
    }
    const guard = guardCalendarEdit(session.object);
    const replayed = replay && replayTextContentEdits(session.object, session.steps);
    // A native Undo can restore the object's stored source text (for example
    // imported CRLF while the textarea only shows LF). Keep that text instead
    // of writing the field's normalized view back over it.
    const restoredSource = replayed && session.object.text !== input.value &&
      textareaValue(session.object.text) === input.value;
    if (session.object === selection && (input.value !== session.start || replayed)) {
      const next = restoredSource ? session.object.text : input.value;
      if (guard) {
        if (session.object.text !== next) {
          session.object.set("text", next);
          rememberTextColumnBindings(session.object, columns, undefined, input.selectionEnd);
        }
        const change = guard();
        if (change) {
          input.value = textareaValue(session.object.text);
          void confirmDateRemoval(change.affected).then(accepted => {
            if (!accepted || !canvas?.getObjects().includes(session.object)) return;
            change.apply();
            onChanged();
          });
          return;
        }
      }
      setObjProp("text", next);
    }
  };

  // Refresh values after history/selection changes without remounting a focused select.
  const marker = $derived.by(() => {
    void rev;
    return selection instanceof ArUcoMarker
      ? { dictionary: selection.dictionary, markerId: selection.markerId }
      : null;
  });

  const barcodeState = $derived.by(() => {
    void rev;
    if (!(selection instanceof Barcode)) return null;
    const { text, encoding, printText, textPosition, fontSize, fontFamily, height, encodingError } = selection;
    const variable = selectedDates.length > 0 || !!objectSequence(selection) || typeof text === "string" && extractVariableKeys(text, undefined, selection.labelDeskCsvBindings, true, selection.labelDeskCsvFragments).length > 0;
    const example = sample.barcodes.get(selection);
    const issue = (example !== undefined ? encodeBarcode(example, encoding).issue :
      variable && encodingError !== "format" ? undefined : encodingError) ??
      barcodeHeightIssue(height, fontSize, printText);
    return { object: selection, text, encoding, printText, textPosition, fontSize, fontFamily, issue };
  });

  const qrState = $derived.by(() => {
    if (!(selection instanceof QRCode)) return null;
    const state = sample.codes.get(selection);
    if (!state) return null;
    return { ...state, issue: editorQrIssue(selection, state, interfaceLocale).issue };
  });

  let qrNotice = $state.raw<{ code: QRCode }>();
  const noticeText = $derived.by(() => {
    if (!qrNotice) return;
    const state = sample.codes.get(qrNotice.code);
    return state && editorQrIssue(qrNotice.code, state, interfaceLocale).notice;
  });
  let previousCodes = new Map<QRCode, EditorCode>();
  $effect.pre(() => {
    if (!canvas) return;
    const { qrDates, codes, barcodes } = sample;
    let changed = false;
    const groups = new Set<fabric.Group>();
    for (const [barcode, value] of barcodes) {
      const width = barcode.width;
      if (!barcode.setEditorExample(value)) continue;
      changed = true;
      if (barcode.group && width !== barcode.width) groups.add(barcode.group);
    }
    // Refit after every child has its new width. Fabric propagates the
    // layout to ancestors while keeping the children in document space.
    for (const group of groups) group.triggerLayout();
    // Layout moves each member in its parent plane. Non-interactive
    // groups leave those local corner caches untouched.
    const refreshed = new Set<fabric.Group>();
    for (let group of groups) {
      while (!refreshed.has(group)) {
        refreshed.add(group);
        group.forEachObject(child => child.setCoords());
        if (!group.group) break;
        group = group.group;
      }
    }
    if (changed) exampleLayout = {};
    const prior = canvas.editorQrDates;
    canvas.editorQrDates = qrDates;
    if (changed || prior.size !== qrDates.size || [...qrDates].some(([code, text]) => prior.get(code) !== text)) {
      canvas.requestRenderAll();
    }
    // Compare committed values on the same live object. Restoring a document
    // or an undo replaces the objects. Selection and translation are silent.
    if (inlineEditing) return;
    for (const [code, next] of codes) {
      const old = previousCodes.get(code);
      if (old && (old.text !== next.text || old.content !== next.content || old.mode !== next.mode ||
          old.hint !== next.hint || old.side !== next.side || old.footprint !== next.footprint ||
          old.ecl !== next.ecl || old.qrVersion !== next.qrVersion || old.failure?.issue !== next.failure?.issue) &&
          editorQrIssue(code, next, interfaceLocale).notice) {
        qrNotice = { code };
        break;
      }
    }
    previousCodes = codes;
  });

  $effect(() => {
    if (qrNotice && !noticeText) qrNotice = undefined;
  });

  $effect(() => canvas?.on("mouse:up", ({ e, target, isClick }) => {
    if (isClick && target instanceof QRCode && (!("button" in e) || e.button === 0)) qrNotice = { code: target };
  }));

  function setQrChoice(field: "mode" | "ecl" | "qrVersion", select: HTMLSelectElement) {
    if (!qrState) return;
    const choices = field === "mode" ? qrModes : field === "ecl" ? qrLevels : qrVersions;
    const choice = choices[select.selectedIndex];
    if (choice === undefined) select.value = String(qrState[field]);
    else if (String(choice) !== String(qrState[field])) setObjProp(field, choice);
  }

  const setMarkerChoice = (field: "dictionary" | "markerId", select: HTMLSelectElement) => {
    if (!marker) return;
    const options = field === "dictionary" ? arUcoDictionaries : arUcoMarkerIds;
    const choice = options[select.selectedIndex];
    if (choice === undefined) select.value = String(marker[field]);
    else if (String(choice) !== String(marker[field])) setObjProp(field, choice);
  };

  const setBulkTextProp = (prop: keyof TextboxExt, value: unknown) => {
    const objects = selectedTextObjects();
    if (objects.length === 0) return;
    objects.forEach((object) => {
      object.set(prop as keyof fabric.FabricObject, value);
      object.setCoords();
    });
    activeSelection()?.triggerLayout();
    // A newly picked family may be a lazily loaded web font.
    if (prop === "fontFamily" && objects[0].canvas) {
      void CanvasUtils.ensureCanvasFonts(objects[0].canvas as fabric.Canvas);
    }
    onChanged();
  };

  const liveActiveObject = (owner: fabric.FabricObject) =>
    owner.canvas ? owner.canvas.getActiveObject() : selection;
  const liveActiveSelection = (owner: fabric.FabricObject) => {
    const active = liveActiveObject(owner);
    return active === owner && active instanceof fabric.ActiveSelection ? active : null;
  };

  function bulkFontSizeSubmit(owner: fabric.FabricObject, objects: readonly TextboxExt[]) {
    const snapshotOwner = owner;
    const snapshotMembers = [...objects];
    return (size: number) => applyBulkFontSize(snapshotOwner, snapshotMembers, size);
  }

  function textFontSizeSubmit(owner: fabric.FabricObject) {
    const snapshotOwner = owner;
    return (size: number) => applyTextFontSize(snapshotOwner, size);
  }

  function tableFontSizeSubmit(owner: fabric.FabricObject) {
    const snapshotOwner = owner;
    return (size: number) => applyTableFontSize(snapshotOwner, size);
  }

  function barcodeFontSizeSubmit(owner: fabric.FabricObject) {
    const snapshotOwner = owner;
    return (size: number) => applyBarcodeFontSize(snapshotOwner, size);
  }

  function applyBulkFontSize(owner: fabric.FabricObject, objects: readonly TextboxExt[], size: number): boolean {
    if (selection !== owner || activeSelection() !== owner) return false;
    const liveOwner = liveActiveSelection(owner);
    if (!liveOwner) return false;
    if (!Number.isFinite(size) || size < 4) return false;
    const current = liveOwner.getObjects();
    if (current.length !== objects.length ||
        current.some((object, index) => object !== objects[index]) ||
        !current.every((object): object is TextboxExt => object instanceof TextboxExt)) return false;
    if (objects.every((object) => object.fontSize === size)) return false;
    setBulkTextProp("fontSize", size);
    return true;
  }

  function layoutVertical(box: TextboxExt, action: "sequence" | "fill") {
    // Resolve the fold before reflow moves a non-centred anchor.
    const region = box.canvas instanceof CustomCanvas
      ? box.canvas.getInsertionBounds(box)
      : { startX: 0, startY: 0, ...labelProps.size };
    const area = insetBounds({ left: region.startX, top: region.startY, width: region.width, height: region.height });
    if (action === "fill") {
      box.set("textAlign", "center");
      box.fitFontToBounds(area.width, area.height);
    } else {
      box.setVerticalText(true, Math.max(1, area.height / box.scaleY - box.strokeWidth));
    }

    box.setCoords();
    let rect = box.getBoundingRect();
    const scale = Math.min(area.width / rect.width, area.height / rect.height);
    if (scale < 1 - 1e-9) {
      box.set({ scaleX: box.scaleX * scale, scaleY: box.scaleY * scale });
      box.setCoords();
      rect = box.getBoundingRect();
    }
    const center = box.getCenterPoint();
    const constrain = (value: number, start: number, size: number, extent: number) =>
      Math.max(start + extent / 2, Math.min(value, start + size - extent / 2));
    center.x = action === "fill" ? area.left + area.width / 2
      : constrain(center.x, area.left, area.width, rect.width);
    center.y = action === "fill" ? area.top + area.height / 2
      : constrain(center.y, area.top, area.height, rect.height);
    box.setPositionByOrigin(center, "center", "center");
    box.setCoords();
  }

  function setVertical(vertical: boolean) {
    if (!(selection instanceof TouchTextbox) || selection.verticalText === vertical) return;
    if (vertical && selection instanceof TextboxExt && selection.labelDeskSequence) layoutVertical(selection, "sequence");
    else selection.setVerticalText(vertical);
    onChanged();
  }

  function setColumnHeight(input: HTMLInputElement) {
    if (!(selection instanceof TouchTextbox) || !selection.verticalText || selection.autoHeight) return;
    const length = mm2px(input.valueAsNumber) / selection.scaleY;
    if (input.validity.valid && Number.isFinite(length) && length > 0 &&
        input.valueAsNumber !== px2mm(selection.height * selection.scaleY)) {
      selection.set("labelDeskColumnHeight", length);
      onChanged();
    }
    input.value = String(px2mm(selection.height * selection.scaleY));
  }

  /** Grow or shrink selected text to fill 90% of the label, then center it. */
  const fillTextToLabel = () => {
    if (!(selection instanceof TextboxExt) || !selection.text.trim()) return;
    if (selection.verticalText) {
      const { left, top, scaleX, scaleY, fontSize, textAlign, labelDeskColumnHeight } = selection;
      layoutVertical(selection, "fill");
      if (selection.left === left && selection.top === top && selection.scaleX === scaleX &&
          selection.scaleY === scaleY && selection.fontSize === fontSize && selection.textAlign === textAlign &&
          selection.labelDeskColumnHeight === labelDeskColumnHeight) return;
      // Filling can reset scale. Keep the other direction's frame in paper units.
      if (selection.labelDeskHorizontalWidth && selection.scaleX !== scaleX) {
        selection.labelDeskHorizontalWidth *= scaleX / selection.scaleX;
      }
    } else {
      if (selection.labelDeskSavedColumnHeight) selection.labelDeskSavedColumnHeight *= selection.scaleY;
      selection.set("textAlign", "center");
      selection.fitFontToBounds(labelProps.size.width * 0.9, labelProps.size.height * 0.9);
      selection.canvas?.centerObject(selection);
      selection.setCoords();
    }
    onChanged();
  };

  const sequenceLabels = $derived(sequenceText[interfaceLocale]);
  const sequence = $derived.by(() => {
    void rev;
    return selection ? objectSequence(selection) : undefined;
  });
  const standalone = $derived(selection instanceof TextboxExt && !!selection.labelDeskSequence);
  const sequenceError = $derived(sequence && sequenceIssue(sequence, batchEnabled));
  const missingFields = $derived([...new Set(parts.flatMap(part =>
    part.column !== undefined && (!batchEnabled || !columns.has(part.column)) ? [part.column] : []))]);
  const ambiguousFields = $derived([...new Set(parts.flatMap(part =>
    part.duplicateColumn !== undefined ? [part.duplicateColumn] : []))]);
  const variableWarnings = $derived([
    ...(sequenceError ? [sequenceLabels.errors[sequenceError]] : []),
    ...selectedDates.flatMap(entry => entry.issue ? [calendarLabels[entry.issue](entry.number)] : []),
    ...ambiguousFields.map(name => batchIssueText({ code: "duplicate-header", name }, interfaceLocale)),
    ...missingFields.map(column => labels.text.missingColumn(column)),
  ]);

  function setSequence(field: keyof Sequence, value: string) {
    if (!sequence || !selection?.canvas || value === sequence[field]) return;
    applySequence(selection.canvas.getObjects(), { ...sequence, [field]: value });
    onChanged();
  }

  function setTextStyle(key: "underline" | "labelDeskReverse", enabled: boolean) {
    const objects = selection instanceof fabric.Textbox ? [selection] : selectedTextObjects();
    if (!objects.length) return;
    for (const object of objects) {
      // An explicit whole-box underline replaces any per-character exceptions.
      if (key === "underline") {
        resetInlineUnderline(object);
        object.set("labelDeskMinUnderline", enabled);
      }
      object.set(key, enabled);
    }
    onChanged();
  }

  const textProps = $derived.by(() => {
    void rev;
    if (!(selection instanceof fabric.Textbox)) return null;
    const { fontFamily, fontWeight, fontSize, fontStyle, originY, fill, backgroundColor,
      lineHeight, charSpacing, splitByGrapheme, textAlign } = selection;
    const fontAutoSize = selection instanceof TextboxExt && selection.fontAutoSize;
    const reverse = selection instanceof TouchTextbox && selection.labelDeskReverse === true;
    const vertical = selection instanceof TouchTextbox && selection.verticalText;
    const automatic = selection instanceof TouchTextbox &&
      (vertical ? selection.autoHeight : selection.labelDeskAutoWidth === true);
    return { text: selection.text, fontFamily, fontWeight, fontSize, fontStyle, originY, lineHeight, charSpacing,
      vertical, columnHeight: px2mm(selection.height * selection.scaleY),
      splitByGrapheme, textAlign, fontAutoSize, automatic, underline: selection.underline, reverse,
      fill: reverse ? "white" : selectedPaint(fill), backgroundColor: reverse ? "black" : selectedPaint(backgroundColor) };
  });

  const table = $derived.by(() => {
    void rev;
    void selectionRevision;
    if (!(selection instanceof PaperTable)) return null;
    const scaleX = Math.abs(selection.scaleX) || 1;
    const scaleY = Math.abs(selection.scaleY) || 1;
    return {
      object: selection,
      rowHeights: selection.rowHeights.map((height) => px2mm(height * scaleY)),
      columnWidths: selection.columnWidths.map((width) => px2mm(width * scaleX)),
      strokeWidth: selection.strokeWidth,
      fontFamily: selection.fontFamily,
      fontSize: selection.fontSize,
      fontWeight: selection.fontWeight,
      fontStyle: selection.fontStyle,
      underline: selection.underline,
      textAlign: selection.textAlign,
      fill: selectedPaint(selection.fill),
      locked: isObjectLocked(selection),
    };
  });

  let tableTargetRow = $state(1);
  let tableTargetColumn = $state(1);
  const tableTarget = $derived.by(() => {
    if (!table) return { row: 1, column: 1 };
    return {
      row: Math.min(Math.max(1, Math.floor(tableTargetRow) || 1), Math.max(1, table.rowHeights.length)),
      column: Math.min(
        Math.max(1, Math.floor(tableTargetColumn) || 1),
        Math.max(1, table.columnWidths.length),
      ),
    };
  });

  const tableSelectionState = $derived.by(() => {
    if (!table) return null;
    const rows = table.object.rowCount;
    const columns = table.object.columnCount;
    const clampCell = (value: number, maximum: number) =>
      Math.min(Math.max(0, Math.floor(value) || 0), Math.max(0, maximum - 1));
    const clampRect = (rect: PaperTableRect): PaperTableRect => ({
      top: clampCell(rect.top, rows),
      left: clampCell(rect.left, columns),
      bottom: clampCell(rect.bottom, rows),
      right: clampCell(rect.right, columns),
    });
    const rect = tableSelection
      ? clampRect(tableSelection)
      : { top: 0, left: 0, bottom: rows - 1, right: columns - 1 };
    // Normalize reversed ranges so the panel and operations agree.
    const normalized: PaperTableRect = {
      top: Math.min(rect.top, rect.bottom),
      bottom: Math.max(rect.top, rect.bottom),
      left: Math.min(rect.left, rect.right),
      right: Math.max(rect.left, rect.right),
    };
    const kind: PaperTableSelectionKind = tableSelection?.kind ?? "all";
    if (kind === "all") return { kind, rect: { top: 0, left: 0, bottom: rows - 1, right: columns - 1 } };
    if (kind === "rows") return { kind, rect: { ...normalized, left: 0, right: columns - 1 } };
    if (kind === "columns") return { kind, rect: { ...normalized, top: 0, bottom: rows - 1 } };
    return { kind, rect: normalized };
  });

  const tableSelectionSummary = $derived.by(() => {
    if (!table || !tableSelectionState) return "";
    const rows = table.object.rowCount;
    const columns = table.object.columnCount;
    const { kind, rect } = tableSelectionState;
    if (kind === "all") return tableLabels.selectionAllSummary(rows, columns);
    if (kind === "rows") {
      return tableLabels.selectionRowsSummary(rect.top + 1, rect.bottom + 1, columns);
    }
    if (kind === "columns") {
      return tableLabels.selectionColumnsSummary(rect.left + 1, rect.right + 1, rows);
    }
    return tableLabels.selectionCellsSummary(
      rect.top + 1, rect.left + 1, rect.bottom + 1, rect.right + 1,
    );
  });

  const tableSelectionKinds = ["all", "rows", "columns", "cells"] as const;

  function tableSelectionLabel(kind: PaperTableSelectionKind) {
    if (kind === "all") return tableLabels.selectAll;
    if (kind === "rows") return tableLabels.selectRows;
    if (kind === "columns") return tableLabels.selectColumns;
    return tableLabels.selectCells;
  }

  function changeTableRange(edge: "top" | "bottom" | "left" | "right", value: number) {
    if (!table || !tableSelectionState || isObjectLocked(table.object) || !onTableSelectRect) return;
    const rows = table.object.rowCount;
    const columns = table.object.columnCount;
    const clampCell = (input: number, maximum: number) =>
      Math.min(Math.max(0, Math.floor(input) || 0), Math.max(0, maximum - 1));
    const next = { ...tableSelectionState.rect };
    if (edge === "top") {
      next.top = clampCell(value, rows);
      if (next.top > next.bottom) next.bottom = next.top;
    } else if (edge === "bottom") {
      next.bottom = clampCell(value, rows);
      if (next.bottom < next.top) next.top = next.bottom;
    } else if (edge === "left") {
      next.left = clampCell(value, columns);
      if (next.left > next.right) next.right = next.left;
    } else {
      next.right = clampCell(value, columns);
      if (next.right < next.left) next.left = next.right;
    }
    onTableSelectRect(next);
  }

  function runTableAction(action: TableAction, event: MouseEvent) {
    if (!table || isObjectLocked(table.object) || !onTableAction) return;
    const opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
    onTableAction(action, opener);
  }

  function editTableCell(row: number, column: number) {
    if (!(selection instanceof PaperTable) || isObjectLocked(selection)) return;
    onEditTableCell?.(selection, row, column);
  }

  function setTableRowHeight(index: number, input: HTMLInputElement) {
    if (!(selection instanceof PaperTable) || isObjectLocked(selection)) return;
    const scaleY = Math.abs(selection.scaleY) || 1;
    const millimetres = input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(millimetres) || millimetres <= 0 ||
        !selection.setRowHeight(index, mm2px(millimetres) / scaleY)) {
      input.value = String(px2mm(selection.rowHeights[index] * scaleY));
      return;
    }
    onChanged();
  }

  function setTableColumnWidth(index: number, input: HTMLInputElement) {
    if (!(selection instanceof PaperTable) || isObjectLocked(selection)) return;
    const scaleX = Math.abs(selection.scaleX) || 1;
    const millimetres = input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(millimetres) || millimetres <= 0 ||
        !selection.setColumnWidth(index, mm2px(millimetres) / scaleX)) {
      input.value = String(px2mm(selection.columnWidths[index] * scaleX));
      return;
    }
    onChanged();
  }

  function setTableLineWidth(input: HTMLInputElement) {
    if (!(selection instanceof PaperTable) || isObjectLocked(selection)) return;
    const value = input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(value) || !selection.setLineWidth(value)) {
      input.value = String(selection.strokeWidth);
      return;
    }
    onChanged();
  }

  function applyTableFontSize(owner: fabric.FabricObject, size: number): boolean {
    if (selection !== owner || liveActiveObject(owner) !== owner ||
        !(owner instanceof PaperTable) || isObjectLocked(owner)) return false;
    if (!Number.isFinite(size) || size < 1 || size > MAX_TABLE_FONT_SIZE) return false;
    if (!owner.setFontSize(size)) return false;
    onChanged();
    return true;
  }

  function fitTableToPaper() {
    if (!(selection instanceof PaperTable) || isObjectLocked(selection)) return;
    const shape = selection.canvas instanceof CustomCanvas
      ? selection.canvas.getPaperFitShape(selection)
      : {
          kind: "rect" as const,
          left: 0,
          top: 0,
          width: labelProps.size.width,
          height: labelProps.size.height,
        };
    const center = paperFitShapeCenter(shape);
    const previous = {
      scaleX: selection.scaleX,
      scaleY: selection.scaleY,
      center: selection.getPointByOrigin("center", "center"),
    };
    selection.set({ scaleX: 1, scaleY: 1 });
    selection.setPositionByOrigin(new fabric.Point(center.x, center.y), "center", "center");
    selection.setCoords();
    // Fabric renders this table's frame stroked along the local rectangle, so
    // the outer border reaches half the line width beyond the table size.
    // Keep that transformed frame in the paper test at scale 1, then scale it
    // proportionally inside the actual paper shape (circle, rounded or rect).
    const stroke = Number.isFinite(selection.strokeWidth)
      ? Math.max(0, selection.strokeWidth)
      : 0;
    const halfWidth = selection.width / 2 + stroke / 2;
    const halfHeight = selection.height / 2 + stroke / 2;
    const matrix = selection.calcTransformMatrix();
    const corners = [
      { x: -halfWidth, y: -halfHeight },
      { x: halfWidth, y: -halfHeight },
      { x: halfWidth, y: halfHeight },
      { x: -halfWidth, y: halfHeight },
    ].map((local) => {
      const scene = fabric.util.transformPoint(new fabric.Point(local.x, local.y), matrix);
      return { x: scene.x - center.x, y: scene.y - center.y };
    });
    const scale = paperFitShapeScale(shape, corners);
    if (!(scale > 0) || !Number.isFinite(scale)) {
      selection.set({ scaleX: previous.scaleX, scaleY: previous.scaleY });
      selection.setPositionByOrigin(previous.center, "center", "center");
      selection.setCoords();
      return;
    }
    selection.set({ scaleX: scale, scaleY: scale });
    selection.setPositionByOrigin(new fabric.Point(center.x, center.y), "center", "center");
    selection.setCoords();
    onChanged();
  }

  // Fabric skips neutral entries, e.g. a saved Invert with invert: false.
  const activeImageFilter = (filter: fabric.FabricImage["filters"][number], type: "Invert" | "BlackWhite") =>
    filter.type === type && !filter.isNeutralState();

  // Image controls stay mounted while tone values change (so long-press,
  // focus and panel scroll survive). Read their displayed state from rev so
  // invert, flip, crop, replace and undo still refresh in place.
  const imageState = $derived.by(() => {
    void rev;
    void selectionRevision;
    if (!(selection instanceof fabric.FabricImage)) return null;
    return {
      original: selection._originalElement,
      cropped: selection.hasCrop(),
      crop: readCropInsets(selection),
      tone: readImageToneSettings(selection),
      pdfPage: hasPdfPageLayer(selection),
      flipX: selection.flipX,
      flipY: selection.flipY,
      invert: selection.filters.some(f => activeImageFilter(f, "Invert")),
      blackWhite: selection.filters.some(f => activeImageFilter(f, "BlackWhite")),
    };
  });

  // History recreates Fabric objects but keeps the layer ID. Replacement
  // keeps the layer but changes its original (unfiltered) source. Key on
  // both so the native details retain only this selection's open state.
  const imageLayer = $derived(selection instanceof fabric.FabricImage ? CanvasUtils.historyLayerKey(selection) : null);
  const imageElement = $derived(imageState?.original);
  const imageSource = $derived(imageElement && "src" in imageElement ? imageElement.src : imageElement);
  const imagePanelKey = $derived(imageLayer && { layer: imageLayer, source: imageSource });

  type ImageAction = "flipH" | "flipV" | "invert" | "blackWhite";
  let imageHint = $state<ImageAction | null>(null);
  $effect.pre(() => {
    void imagePanelKey;
    imageHint = null;
  });

  function dismissImageHint(event: KeyboardEvent) {
    if (imageHint && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      imageHint = null;
    }
  }

  function setAnchor(anchor: fabric.TOriginY) {
    if (!(selection instanceof fabric.Textbox)) return;
    const topLeft = selection.getPositionByOrigin("left", "top");
    selection.set("originY", anchor);
    selection.setPositionByOrigin(topLeft, "left", "top");
    selection.setCoords();
    onChanged();
  }

  function setTextNumber(key: "lineHeight" | "charSpacing", input: HTMLInputElement) {
    if (!textProps) return;
    if (input.validity.valid && Number.isFinite(input.valueAsNumber)) setObjProp(key, input.valueAsNumber);
    else input.value = String(textProps[key]);
  }

  function applyTextFontSize(owner: fabric.FabricObject, size: number): boolean {
    if (selection !== owner || liveActiveObject(owner) !== owner ||
        !(owner instanceof fabric.Textbox)) return false;
    if (!Number.isFinite(size) || size < 1 || size > 999) return false;
    if (owner.fontSize === size) return false;
    owner.set("fontSize", size);
    owner.setCoords();
    onChanged();
    return true;
  }

  function applyBarcodeFontSize(owner: fabric.FabricObject, size: number): boolean {
    if (selection !== owner || liveActiveObject(owner) !== owner ||
        !(owner instanceof Barcode)) return false;
    if (!Number.isFinite(size) || size < 1) return false;
    if (owner.fontSize === size) return false;
    setObjProp("fontSize", size);
    return true;
  }

  const fitModes = ["stretch", "contain", "cover"] as const;
  const dashFields = ["dashLength", "dashGap"] as const;
  const vector = $derived.by(() => {
    void rev;
    if (!isVectorShape(selection)) return null;
    const rect = selection instanceof fabric.Rect ? selection : null;
    const pattern = selection.strokeDashArray;
    // Preserve imported multi-part and fine patterns until the user picks a new style.
    const dash = editableDash(selection);
    return {
      object: selection, fillable: !!rect || selection instanceof fabric.Circle || selection instanceof fabric.Ellipse,
      dash, lineStyle: dash ? "dashed" : pattern?.length ? "custom" : "solid",
      radius: rect?.rx, maxRadius: rect ? Math.min(rect.width, rect.height) / 2 : 0,
      strokeWidth: selection.strokeWidth, fill: selectedPaint(selection.fill), stroke: selectedPaint(selection.stroke),
    };
  });
  let keepShapeRatio = $state(false);

  function changeDash(dash: number[] | null) {
    if (!vector) return;
    setShapeDash(vector.object, dash);
    onChanged();
  }

  function setDashPart(index: number, input: HTMLInputElement) {
    if (!vector?.dash) return;
    const value = input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(value)) {
      input.value = String(vector.dash[index]);
      return;
    }
    if (value === vector.dash[index]) return;
    const next = [...vector.dash];
    next[index] = value;
    changeDash(next);
  }

  function setVectorNumber(field: "radius" | "strokeWidth", input: HTMLInputElement) {
    if (!vector) return;
    const value = input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(value)) {
      input.value = String(field === "radius" ? vector.radius : vector.strokeWidth);
      return;
    }
    if (field === "radius" && vector.object instanceof fabric.Rect) vector.object.set({ rx: value, ry: value });
    else vector.object.set("strokeWidth", value);
    refreshDash(vector.object);
    vector.object.setCoords();
    onChanged();
  }

  function placeShape(action: "stretch" | "contain" | "cover") {
    if (!vector || !(vector.object.canvas instanceof CustomCanvas)) return;
    const object = vector.object;
    const canvas = vector.object.canvas;
    fitShape(canvas, object, action);
    refreshDash(object);
    object.setCoords();
    onChanged();
  }

  /** Objects whose scaled size can be typed directly (vector shapes, not text/image/codes). */
  const sizeEditable = (obj: fabric.FabricObject) =>
    !(
      obj instanceof fabric.Group || obj instanceof TextboxExt || obj instanceof fabric.FabricImage ||
      obj instanceof Barcode || obj instanceof QRCode
    );

  /** Set the scaled width/height (mm) of a vector shape via its scale factor.
   *  getScaledWidth/Height include the stroke, so back that out for an exact round-trip. */
  const setScaledDim = (dim: "w" | "h", input: HTMLInputElement) => {
    if (!selection) return;
    const target = mm2px(input.valueAsNumber);
    if (isVectorShape(selection)) {
      if (Number.isFinite(target) && target > 0) {
        resizeShape(selection, dim, target, keepShapeRatio);
        refreshDash(selection);
      }
      input.value = String(px2mm(dim === "w" ? selection.getScaledWidth() : selection.getScaledHeight()));
    } else if (!Number.isFinite(target) || target <= 0) {
      return;
    } else if (selection instanceof ArUcoMarker) {
      // Codes stay square when sizing either axis, as on file reopen.
      selection.scale(target / (selection.width + selection.strokeWidth));
      CanvasUtils.fixFabricObjectScale(selection);
    } else if (selection instanceof PaperTable) {
      // A paper table scales its own grid line width with the object, so the
      // rendered outer extent is (width + strokeWidth) × scale exactly.
      const extent = (dim === "w" ? selection.width : selection.height) + selection.strokeWidth;
      if (!(extent > 0)) return;
      if (dim === "w") selection.scaleX = Math.max(target / extent, 0.001);
      else selection.scaleY = Math.max(target / extent, 0.001);
    } else if (dim === "w") {
      const base = selection.width || 1;
      const strokePart = selection.getScaledWidth() - base * selection.scaleX;
      selection.scaleX = Math.max((target - strokePart) / base, 0.001);
    } else {
      const base = selection.height || 1;
      const strokePart = selection.getScaledHeight() - base * selection.scaleY;
      selection.scaleY = Math.max((target - strokePart) / base, 0.001);
    }
    selection.setCoords();
    onChanged();
  };

  /** Scale an image to fit inside the label (contain), then center it. */
  const fitImageToLabel = () => {
    if (!(selection instanceof fabric.FabricImage)) return;
    // Use the same printable rectangle that centering targets: the label
    // without its tail, narrowed to the fold segment currently holding the
    // image. Determine it before any transient scale change moves the centre.
    const fitBounds = selection.canvas instanceof CustomCanvas
      ? selection.canvas.getObjectCenterBounds(selection)
      : { startX: 0, startY: 0, width: labelProps.size.width, height: labelProps.size.height };
    // Remember the region's centre. Scaling changes the centre while it runs,
    // so resolving the segment again afterwards could pick a neighbouring one.
    const center = new fabric.Point(
      fitBounds.startX + fitBounds.width / 2,
      fitBounds.startY + fitBounds.height / 2,
    );
    // Measure at a single uniform scale so rotation, crop and skew determine
    // the displayed size. Using the unrotated local width/height made a
    // 90-degree image twice as tall as the paper.
    const displayScale = { scaleX: selection.scaleX, scaleY: selection.scaleY };
    selection.set({ scaleX: 1, scaleY: 1 });
    selection.setCoords();
    const natural = selection.getBoundingRect();
    selection.set(displayScale);
    selection.setCoords();
    if (!(natural.width > 0) || !(natural.height > 0)) return;
    const scale = Math.min(
      fitBounds.width / natural.width,
      fitBounds.height / natural.height,
    );
    if (!(scale > 0) || !Number.isFinite(scale)) return;
    selection.scale(scale);
    selection.setPositionByOrigin(center, "center", "center");
    selection.setCoords();
    onChanged();
  };

  const setImageCrop = (side: keyof CropInsets, value: string) => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    applyCropInset(selection, side, parsed);
    onChanged();
  };

  const resetImageCrop = () => {
    if (!(selection instanceof fabric.FabricImage)) return;
    applyCropInsets(selection, { left: 0, top: 0, right: 0, bottom: 0 });
    onChanged();
  };

  const toggleImageFilter = (type: "Invert" | "BlackWhite") => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const existing = selection.filters.findIndex(f => activeImageFilter(f, type));
    if (existing >= 0) selection.filters.splice(existing, 1);
    else selection.filters.push(type === "Invert" ? new fabric.filters.Invert() : new fabric.filters.BlackWhite());
    selection.applyFilters();
    selection.dirty = true;
    onChanged();
  };

  const restoreImageToneFocus = (id: string) => {
    void tick().then(() => {
      if (document.activeElement === document.body) {
        document.getElementById(id)?.focus({ preventScroll: true });
      }
    });
  };

  const updateImageTone = (next: ImageToneSettings, restoreId?: string) => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const current = readImageToneSettings(selection);
    const normalized = { ...next };
    if (normalized.threshold <= 0) normalized.dither = "none";
    else if (normalized.dither !== "none" && !isImageToneDither(normalized.dither)) normalized.dither = "none";
    const candidate = normalizeImageToneSettings(normalized);
    if (candidate.contrast === current.contrast && candidate.threshold === current.threshold &&
        candidate.dither === current.dither) return;
    writeImageToneSettings(selection, candidate);
    selection.dirty = true;
    onChanged();
    if (restoreId) restoreImageToneFocus(restoreId);
  };

  const setImageToneContrast = (input: HTMLInputElement) => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const hadFocus = document.activeElement === input;
    const current = readImageToneSettings(selection);
    const parsed = input.value.trim() === "" ? Number.NaN : Number(input.value);
    if (!Number.isFinite(parsed)) {
      input.value = String(current.contrast);
      return;
    }
    const contrast = Math.min(100, Math.max(-100, Math.round(parsed)));
    input.value = String(contrast);
    updateImageTone({ ...current, contrast }, hadFocus ? "pp-image-contrast" : undefined);
  };

  const setImageToneThreshold = (input: HTMLInputElement) => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const hadFocus = document.activeElement === input;
    const current = readImageToneSettings(selection);
    const parsed = input.value.trim() === "" ? Number.NaN : Number(input.value);
    if (!Number.isFinite(parsed)) {
      input.value = String(current.threshold);
      return;
    }
    const threshold = Math.min(255, Math.max(0, Math.round(parsed)));
    input.value = String(threshold);
    updateImageTone({
      ...current,
      threshold,
      dither: threshold <= 0 ? "none" : current.dither,
    }, hadFocus ? "pp-image-threshold" : undefined);
  };

  const setImageToneDither = (value: string, select: HTMLSelectElement) => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const hadFocus = document.activeElement === select;
    const current = readImageToneSettings(selection);
    if (!isImageToneDither(value)) {
      select.value = current.dither;
      return;
    }
    const threshold = value !== "none" && current.threshold === 0 ? 128 : current.threshold;
    updateImageTone({ ...current, threshold, dither: value }, hadFocus ? "pp-image-dither" : undefined);
  };

  const resetImageProcessing = () => {
    if (!(selection instanceof fabric.FabricImage)) return;
    const hadFocus = document.activeElement === document.getElementById("pp-image-tone-reset");
    // Commit both Fabric filters and local tone as one edit, preserving other filters in order.
    const remaining = selection.filters.filter(f =>
      !activeImageFilter(f, "Invert") && !activeImageFilter(f, "BlackWhite"));
    if (remaining.length !== selection.filters.length) {
      selection.filters = remaining;
      selection.applyFilters();
    } else if (isDefaultImageTone(readImageToneSettings(selection))) return;
    resetImageToneSettings(selection);
    selection.dirty = true;
    onChanged();
    if (hadFocus) restoreImageToneFocus("pp-image-tone-reset");
  };
</script>

{#snippet imageToggle(action: ImageAction, pressed: boolean, activate: () => void, disabled = false)}
  {@const hint = disabled ? labels.pdfMirrorDisabled : labels.image[`${action}Hint`]}
  {@const showing = imageHint === action && !disabled}
  <button class:on={pressed} aria-pressed={pressed} {disabled} aria-label={labels.image[action]}
    title={showing ? undefined : hint} aria-describedby={showing ? "pp-image-key-hint" : undefined}
    onfocus={event => { if (event.currentTarget.matches(":focus-visible")) imageHint = action; }}
    onblur={() => imageHint = null}
    onkeydown={dismissImageHint}
    onclick={activate}>{labels.image[action]}</button>
  {#if showing}
    <span class="image-key-hint" id="pp-image-key-hint" role="tooltip">{hint}</span>
  {/if}
{/snippet}

{#snippet textStyles(bulk: boolean, bold: boolean | undefined, italic: boolean | undefined,
  underline: boolean | undefined, reverse: boolean | undefined)}
  {@const prefix = bulk ? "pp-bulk-" : "pp-"}
  <div class="grid2 styles">
    {#each [
      { key: "fw", label: labels.text.bold, icon: "bold" as const, enabled: bold },
      { key: "italic", label: labels.text.italic, icon: "italic" as const, enabled: italic },
      { key: "underline", label: labels.text.underline, icon: "underline" as const, enabled: underline },
      { key: "reverse", label: labels.text.reverse, enabled: reverse },
    ] as style (style.key)}
      {@const state = style.enabled === undefined ? "mixed" : style.enabled ? "on" : "off"}
      <div class="field">
        <label class="sr-only" for={prefix + style.key}>{style.label}</label>
        <button id={prefix + style.key} class="v toggle" class:on={style.enabled} data-style={style.key}
          title={style.label} aria-label={labels.text.state(style.label, state)} aria-pressed={style.enabled ?? "mixed"}
          onclick={() => {
            if (style.key === "underline" || style.key === "reverse") {
              setTextStyle(style.key === "underline" ? "underline" : "labelDeskReverse", !style.enabled);
            } else {
              const key = style.key === "fw" ? "fontWeight" : "fontStyle";
              const value = style.enabled ? "normal" : style.key === "fw" ? "bold" : "italic";
              if (bulk) setBulkTextProp(key, value);
              else setObjProp(key, value);
            }
          }}>
          {#if style.icon}<ControlIcon name={style.icon} size={16} />{:else}{labels.text.reverse}{/if}
          {#if state === "mixed"}<span>{labels.text.mixed}</span>{/if}
        </button>
      </div>
    {/each}
  </div>
{/snippet}

{#snippet sequenceControls()}
  {#if sequence}
    <h3>{sequenceLabels.title}</h3>
    <div class="grid2 sequence-fields">
      {#each (["prefix", "suffix"] as const) as field}
        <div class="field">
          <label for={"pp-sequence-" + field}>{sequenceLabels[field]}</label>
          <input {@attach trackDocumentInput} id={"pp-sequence-" + field} class="v" type="text"
            value={sequence[field]} onchange={e => setSequence(field, e.currentTarget.value)} />
        </div>
      {/each}
      <div class="field sequence-start">
        <label for="pp-sequence-start">{sequenceLabels.start}</label>
        <input {@attach trackDocumentInput} id="pp-sequence-start" class="v" type="text" inputmode="numeric"
          value={sequence.start} onchange={e => setSequence("start", e.currentTarget.value)} />
      </div>
      {#each (batchEnabled ? ["step"] as const : ["step", "count"] as const) as field}
        <div class="field">
          <label for={"pp-sequence-" + field}>{sequenceLabels[field]}</label>
          <NumberField locale={interfaceLocale} exactPositiveInteger={field === "step"}>
            <input {@attach trackDocumentInput} id={"pp-sequence-" + field} class="v"
              type={field === "step" ? "text" : "number"} min={field === "count" ? 1 : undefined}
              role={field === "step" ? "spinbutton" : undefined} aria-valuemin={field === "step" ? 1 : undefined}
              max={field === "count" ? maxSequenceCount : undefined} value={sequence[field]}
              onchange={e => setSequence(field, e.currentTarget.value)} />
          </NumberField>
        </div>
      {/each}
    </div>
    <div class="sequence-summary">
      {sequenceLabels.shared}
      {#if batchEnabled}<div>{sequenceLabels.csvHint}</div>{/if}
      {#if sequenceError}
        <div class="font-warning" role="alert">{sequenceLabels.errors[sequenceError]}</div>
      {:else if !batchEnabled}
        <div>{sequenceLabels.examples(sequence.count)}</div>
        {#each Array(Math.min(3, Number(sequence.count))) as _, i}
          <div class="sequence-example">{sequenceValue(sequence, i)}</div>
        {/each}
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet insertSequenceButton()}
  <button type="button" class="fit-btn" disabled={!selection || isObjectLocked(selection)}
    onclick={insertSerial}>{fieldLabels.sharedSerial}</button>
{/snippet}

{#snippet insertActions()}
  <div class="insert-actions">
    {@render insertSequenceButton()}
    {@render dateTimeMenu()}
    <button class="fit-btn" type="button" id="pp-data-field" disabled={!selection || isObjectLocked(selection)}
      onclick={e => onInsertField(e.currentTarget)}>{fieldLabels.insertField}</button>
  </div>
{/snippet}

{#snippet codeFields()}
  {@render insertActions()}
  {@render contentParts()}
  {#if missingFields.length || ambiguousFields.length}
    <div class="variable-warning missing" role="status">
      {#each ambiguousFields as name}<div>{batchIssueText({ code: "duplicate-header", name }, interfaceLocale)}</div>{/each}
      {#each missingFields as name}<div>{labels.text.missingColumn(name)}</div>{/each}
    </div>
  {/if}
{/snippet}

{#snippet contentParts()}
  {#if parts.some(part => part.column !== undefined || part.sequence || part.date || part.dateOption !== undefined)}
    <div class="csv-parts" role="group" aria-label={fieldLabels.parts}>
      {#each parts as part, index}
        {#if part.column !== undefined}
          <span class="csv-field">
            <mark>{fieldLabels.field} · {part.column}</mark>
            {#if !(selection instanceof TextboxExt) && exampleRow && part.example !== undefined}
              <bdi>{fieldLabels.firstRow(exampleRow.sourceRow)} · {part.example || fieldLabels.empty}</bdi>
            {/if}
            {#if part.fieldOffset !== undefined}
              <button type="button" id={"pp-part-" + index} class="csv-expand" class:on={part.expanded}
                disabled={!selection || isObjectLocked(selection)}
                aria-pressed={part.expanded}
                aria-label="{fieldLabels.expandReferences} · {part.column} · {part.expanded ? fieldLabels.expandOn : fieldLabels.expandOff}"
                title={fieldLabels.expandHint}
                onclick={() => toggleFieldExpansion(part)}>
                {fieldLabels.expandReferences} · {part.expanded ? fieldLabels.expandOn : fieldLabels.expandOff}
              </button>
            {/if}
          </span>
        {:else if part.sequence}
          <mark>{sequenceLabels.title} · {part.text}</mark>
        {:else if part.date}
          <mark id={"pp-part-" + index} tabindex="-1">{fieldLabels.date} · {part.text}</mark>
        {:else}
          <span>{part.text}</span>
          {#if part.dateOption !== undefined}
            <button disabled={!selection || isObjectLocked(selection)} onclick={() => selectDate(part.dateOption!)}>{fieldLabels.useDate}</button>
          {/if}
        {/if}
      {/each}
    </div>
  {/if}
  {@render sequenceControls()}
{/snippet}

{#snippet dateTimeMenu()}
  <button id="pp-date-time" type="button" class="fit-btn date-time-trigger"
    disabled={!selection || isObjectLocked(selection)}
    aria-haspopup="menu" aria-expanded={!!dateMenu}
    aria-label={calendarLabels.menu} title={calendarLabels.menu}
    onkeydown={dateMenuTriggerKeys} onclick={toggleDateMenu}>
    <span>{calendarLabels.menu}</span><ControlIcon name="down" size={12} />
  </button>
  <div class="date-time-menu" hidden={!dateMenu} role={dateMenu ? "menu" : undefined}
    aria-label={calendarLabels.menu} tabindex="-1" onkeydown={dateMenuListKeys}>
    {#each dateTimeMenuKeys as key (key)}
      <button type="button" role="menuitem" tabindex="-1" data-date-option={key}
        onclick={() => chooseDateMenu(key)}>{calendarLabels.menuItems[key]}</button>
    {/each}
  </div>
{/snippet}

{#snippet dateSummaryButton(entry: CalendarEntry)}
  {@const open = openDateToken === entry.token}
  <button type="button" class="variable-link date-link" class:on={open} class:invalid={!!entry.issue}
    id={"pp-date-summary-" + entry.number} data-date-token={entry.token} data-issue={entry.issue}
    aria-expanded={open} aria-controls={"pp-date-" + entry.number}
    title={dateSource(entry) + " · " + (entry.value ?? (entry.issue ? calendarLabels[entry.issue](entry.number) : "—"))}
    onclick={() => toggleDateDetail(entry)}>
    <span>{dateSource(entry)}</span>
    <bdi>{entry.value ?? (entry.issue ? calendarLabels[entry.issue](entry.number) : "—")}</bdi>
    <ControlIcon name={open ? "down" : "right"} size={13} />
  </button>
{/snippet}

{#snippet dateSummaries()}
  {#if selectedDates.length}
    <div class="dynamic-list date-list" role="group" aria-label={fieldLabels.settings}>
      {#each selectedDates as entry (entry.token)}
        {@render dateSummaryButton(entry)}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet prefixChoice(entry: CalendarEntry, config: CalendarField, id: string)}
  {@const presets = config.mode === "linked" ? calendarLabels.expiryPresets : calendarLabels.presets}
  {@const custom = customPrefixFor === config.id || (!!config.prefix && !presets.includes(config.prefix))}
  <div class="field">
    <label for={id + "-preset"}>{calendarLabels.prefix}</label>
    <select data-document-history class="v" id={id + "-preset"} value={custom ? "custom" : config.prefix}
      onchange={async event => {
        const choice = event.currentTarget.value;
        if (choice === "custom") {
          customPrefixFor = config.id;
          await tick();
          focusInPanel(document.getElementById(id + "-prefix"));
        } else {
          customPrefixFor = undefined;
          editCalendar(entry, { prefix: choice });
        }
      }}>
      <option value="">{calendarLabels.noPrefix}</option>
      {#each presets as preset}<option value={preset}>{preset}</option>{/each}
      <option value="custom">{calendarLabels.custom}</option>
    </select>
  </div>
  {#if custom}
    <div class="field">
      <label for={id + "-prefix"}>{calendarLabels.customPrefix}</label>
      <input {@attach trackDocumentInput} class="v" id={id + "-prefix"} type="text" value={config.prefix}
        onchange={e => editCalendar(entry, { prefix: e.currentTarget.value })} />
    </div>
  {/if}
{/snippet}

{#snippet dateOffset(entry: CalendarEntry, config: CalendarField, id: string)}
  <div class="grid2">
    <div class="field">
      <label for={id + "-offset"}>{calendarLabels.offset}</label>
      <NumberField locale={interfaceLocale}>
        <input {@attach trackDocumentInput} class="v" id={id + "-offset"} type="number" step="1" value={config.offset}
          onchange={e => editCalendar(entry, { offset: e.currentTarget.value })} />
      </NumberField>
    </div>
    <div class="field">
      <label for={id + "-unit"}>{calendarLabels.unit}</label>
      <select data-document-history class="v" id={id + "-unit"} value={config.unit}
        onchange={e => editCalendar(entry, { unit: e.currentTarget.value as CalendarField["unit"] })}>
        {#each dateUnits as unit}
          <option value={unit}>{calendarLabels.units[unit]}</option>
        {/each}
      </select>
    </div>
  </div>
  <p class="qr-note">{calendarLabels.hint}</p>
{/snippet}

{#snippet baseChoice(entry: CalendarEntry, config: CalendarField, id: string)}
  {@const linked = config.mode === "linked"}
  {@const others = calendarBases(calendar.entries, entry)}
  {#if linked || others.length}
    {@const base = linked && others.find(item => item.config?.id === config.baseId)}
    <div class="field">
      <div class="base-label">
        <label for={id + "-base"}>{linked ? calendarLabels.base : calendarLabels.follow}</label>
        {#if base && base.owner !== entry.owner && base.owner instanceof fabric.FabricObject && !base.owner.group &&
            base.visible && !isObjectLocked(base.owner)}
          <button type="button" class="select-base" onclick={() => selectCalendarEntry(base)}>{calendarLabels.selectBase}</button>
        {/if}
      </div>
      <select data-document-history class="v" id={id + "-base"} value={linked ? config.baseId : ""}
        onchange={e => {
          const baseId = e.currentTarget.value;
          if (!baseId) return;
          if (linked) editCalendar(entry, { baseId });
          else void changeDateSource(entry, { mode: "linked", baseId, offset: "0", unit: "day" });
        }}>
        <option value="" disabled>{calendarLabels.choose}</option>
        {#if linked && config.baseId && !others.some(base => base.config?.id === config.baseId)}
          <option value={config.baseId} disabled>{calendarLabels.missing}</option>
        {/if}
        {#each others as base}
          <option value={base.config!.id}>{calendarLabels.title(base.number)} · {base.value}</option>
        {/each}
      </select>
    </div>
  {/if}
{/snippet}

{#snippet companionSettings(entry: CalendarEntry, id: string)}
  <div class="companion">
    <label class="companion-toggle">
      <input id={id + "-companion"} type="checkbox" checked={!!companionBox}
        disabled={managedLocked || (!companionBox && !!entry.issue)}
        onchange={e => toggleCompanion(entry, e.currentTarget)} />
      {calendarLabels.linked}
    </label>
    {#if companion && companion.config && companionBox}
      {@const child = companion}
      {@const childId = "pp-date-" + child.number}
      {@const box = companionBox}
      {#if managedLocked}
        <p class="qr-note">{calendarLabels.locked}</p>
      {:else}
        {@render prefixChoice(child, companion.config, childId)}
        {@render dateOffset(child, companion.config, childId)}
      {/if}
      {#if child.issue}
        <div class="font-warning" role="alert">{calendarLabels[child.issue](child.number)}</div>
      {:else}
        <div class="calendar-example">{calendarLabels.title(child.number)} · <output>{child.value}</output></div>
      {/if}
      {#if !managedLocked && !box.group}
        <button type="button" class="fit-btn" id={id + "-locate"} onclick={() => selectCalendarEntry(child)}>{calendarLabels.selectLinked}</button>
      {/if}
    {/if}
    {#if companionNotice}
      <div class="font-warning" role="status">{calendarLabels[companionNotice]}</div>
    {/if}
  </div>
{/snippet}

{#snippet calendarDetails()}
  {#if openDate}
    {@const entry = openDate}
    {@const config = entry.config}
    {@const id = "pp-date-" + entry.number}
    <fieldset class="calendar" id={id} data-calendar={entry.token} disabled={!selection || isObjectLocked(selection)}>
      <legend>{calendarLabels.title(entry.number)} · {entry.token}</legend>
      {#if config}
        {#if config.mode === "linked"}
          {@render baseChoice(entry, config, id)}
          {@render dateOffset(entry, config, id)}
        {:else}
          <div class="auto-date">
            <label>
              <input id={id + "-mode"} type="checkbox" role="switch" checked={config.mode === "current"}
                onchange={e => editCalendar(entry, e.currentTarget.checked
                  ? { mode: "current" } : { mode: "fixed", ...localCalendarTime() })} />
              {calendarLabels.automatic}
            </label>
            <button type="button" aria-label={calendarLabels.autoHint} class="date-help"
              onmouseenter={() => helpVisible = true} onmouseleave={() => helpVisible = false}
              onfocus={() => helpVisible = true} onblur={() => helpVisible = false}
              onkeydown={e => { if (e.key === "Escape") { helpVisible = false; e.stopPropagation(); } }}
              onclick={() => helpVisible = true}><span aria-hidden="true">?</span></button>
            {#if helpVisible}<span role="tooltip" class="date-hint">{calendarLabels.autoHint}</span>{/if}
          </div>
          {#if config.mode === "fixed"}
            <div class="fixed-date">
              {#each calendarParts as part}
                <CalendarPicker id={id + "-" + part} kind={part} locale={interfaceLocale} value={config[part]}
                  onApply={value => editCalendar(entry, { [part]: value })} onOpenChange={onTextDialogChange} />
              {/each}
            </div>
          {/if}
        {/if}
        <div class="field">
          <label for={id + "-format"}>{calendarLabels.format}</label>
          <select data-document-history class="v" id={id + "-format"} value={config.format}
            onchange={e => editCalendar(entry, { format: e.currentTarget.value })}>
            {#each dateFormats as pattern}
              {@const example = formatExample(entry, config, pattern)}
              <option value={pattern}>{example ? `${example} · ${pattern}${formatNote(pattern)}` : `${pattern}${formatNote(pattern)}`}</option>
            {/each}
          </select>
        </div>
        <details class="calendar-extra" open={hasCustomOther(config)}>
          <summary><span class="extra-label"><ControlIcon name="right" size={12} />{calendarLabels.other}</span><span>{otherSummary(config)}</span></summary>
          {@render prefixChoice(entry, config, id)}
          {#if config.mode !== "linked"}
            {@render dateOffset(entry, config, id)}
            {@render baseChoice(entry, config, id)}
          {/if}
        </details>
      {/if}
      {#if entry.issue}
        <div class="font-warning" role="alert">{calendarLabels[entry.issue](entry.number)}</div>
      {:else}
        <div class="calendar-example">{config?.mode === "current" ? calendarLabels.example : calendarLabels.result} · <output>{entry.value}</output></div>
      {/if}
      {#if config?.mode === "linked"}
        <button id={id + "-unlink"} class="fit-btn" type="button" onclick={() => changeDateSource(entry, unlinkCalendar(entry))}>
          {entry.issue ? calendarLabels.reset : calendarLabels.unlink}
        </button>
      {/if}
      {#if config && entry.owner instanceof TextboxExt && entry.owner.labelDeskDatePrimary === config.id}
        {@render companionSettings(entry, id)}
      {:else if config}
        <button id={id + "-append"} class="fit-btn" type="button" disabled={!!entry.issue}
          onclick={() => appendLinkedDate(entry)}>{calendarLabels.appendLinked}</button>
      {/if}
      <button id={id + "-remove"} class="fit-btn" type="button" onclick={() => deleteCalendar(entry)}>{calendarLabels.remove}</button>
    </fieldset>
  {/if}
{/snippet}

{#snippet variableLink(id: string, source: string, example: string)}
  <button type="button" class="variable-link" title={source + " · " + example}
    aria-controls={id} onclick={() => revealVariable(id)}>
    <span>{source}</span>
    <bdi>{example}</bdi>
    <ControlIcon name="right" size={13} />
  </button>
{/snippet}

{#snippet dynamicContent()}
  <details class="variables" data-section="variables">
    <summary><ControlIcon name="plus" size={15} />{labels.text.variables}<ControlIcon name="down" size={14} /></summary>
    {@render insertActions()}
    {@render contentParts()}
    {#if sequence || selectedDates.length || parts.some(part => part.column !== undefined || part.date)}
      <button type="button" class="fit-btn collapse-variables" onclick={e => collapseVariables(e.currentTarget)}>
        {fieldLabels.collapse}<ControlIcon name="up" size={14} />
      </button>
    {/if}
  </details>
  {#if variableWarnings.length}
    <div class="variable-warning" class:missing={missingFields.length > 0 || ambiguousFields.length > 0}
      class:date-issues={selectedDates.some(entry => !!entry.issue)} role="status">
      {#each variableWarnings as warning}<div>{warning}</div>{/each}
    </div>
  {/if}
  {#if parts.some(part => part.column !== undefined || part.sequence || part.date)}
    <div class="dynamic-list" class:with-dates={selectedDates.length > 0} role="group" aria-label={fieldLabels.settings}>
      {#each parts as part, index}
        {#if part.column !== undefined}
          {@const mode = part.expanded ? fieldLabels.expanded : fieldLabels.raw}
          {@const value = exampleRow && part.example !== undefined
            ? fieldLabels.firstRow(exampleRow.sourceRow) + " · " + (part.example || fieldLabels.empty) : "—"}
          {@render variableLink("pp-part-" + index, fieldLabels.field + " " + part.column + " · " + mode, value)}
        {:else if part.sequence && sequence}
          {@const step = sequenceLabels.step + " " + sequence.step}
          {@const count = batchEnabled ? "CSV" : sequenceLabels.count + " " + sequence.count}
          {@render variableLink("pp-sequence-start", [fieldLabels.sharedSerial, step, count].join(" · "), sequenceValue(sequence, 0))}
        {:else if part.date}
          {@const entry = dateByToken.get(part.text)}
          {#if entry}
            {@render dateSummaryButton(entry)}
          {:else}
            {@render variableLink("pp-part-" + index, calendarLabels.current, part.example ?? part.text)}
          {/if}
        {/if}
      {/each}
    </div>
  {/if}
  {@render calendarDetails()}
{/snippet}

{#snippet barcodeControls(code: NonNullable<typeof barcodeState>)}
  <div class="sec">
    <h3>{barcodeLabels.name}</h3>
    <div class="field" style="margin-bottom:8px">
      <label for="pp-bt">{barcodeLabels.content}</label>
      <textarea {@attach trackDocumentInput} id="pp-bt" class="v" rows="2" value={code.text}
        onfocus={focusContentInput} onbeforeinput={beginContentInput} oninput={recordContentInput}
        onchange={(e) => commitContentText(e.currentTarget)}
        onblur={(e) => commitContentText(e.currentTarget)}></textarea>
    </div>
    {@render codeFields()}
    {@render dateSummaries()}
    {@render calendarDetails()}
    <div class="grid2">
      <div class="field">
        <label for="pp-be">{barcodeLabels.encoding}</label>
        <select data-document-history id="pp-be" class="v" value={code.encoding} onchange={(e) => setObjProp("encoding", e.currentTarget.value)}>
          {#if !barcodeEncodings.includes(code.encoding)}<option value={code.encoding} disabled>{barcodeLabels.unknown}</option>{/if}
          {#each barcodeEncodings as format}
            <option value={format}>{format === "CODE128" ? barcodeLabels.auto : format}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="pp-bp">{barcodeLabels.caption}</label>
        <button id="pp-bp" class="v toggle" class:on={code.printText} aria-pressed={code.printText}
          onclick={() => setObjProp("printText", !code.printText)}>{code.printText ? barcodeLabels.on : barcodeLabels.off}</button>
      </div>
    </div>
    {#if code.printText}
      <div class="field" style="margin-top:8px">
        {@render fontPicker("pp-bfont", code.fontFamily, family => setObjProp("fontFamily", family))}
        {#if isMissingFont(code.fontFamily)}<div class="font-warning">{fontLabels.warning}</div>{/if}
      </div>
      <div class="field spaced-field">
        <label for="pp-bsize">{barcodeLabels.size}</label>
        <FontSizeField id="pp-bsize" valuePx={code.fontSize} dpmm={labelProps.dpmm} minPx={1}
          target={code.object}
          labels={labels.text} {trackDocumentInput}
          onSubmit={barcodeFontSizeSubmit(code.object)} />
      </div>
      <div class="field spaced-field">
        <label for="pp-bposition">{barcodeLabels.position}</label>
        <select data-document-history id="pp-bposition" class="v" value={code.textPosition}
          onchange={(e) => setObjProp("textPosition", e.currentTarget.value)}>
          <option value="top">{barcodeLabels.positions.top}</option>
          <option value="bottom">{barcodeLabels.positions.bottom}</option>
        </select>
      </div>
    {/if}
    {#if code.encoding === "CODE39"}<p class="qr-note">{barcodeLabels.uppercase}</p>{/if}
    {#if code.issue}<p class="hint warn" role="alert">{barcodeMessage(code.issue, code.encoding, barcodeLabels)}</p>{/if}
  </div>
{/snippet}

{#snippet qrControls(qr: NonNullable<typeof qrState>)}
      <div class="sec">
        <h3>{qrLabels.name}</h3>
        <div class="field">
          <label for="pp-qt">{qrLabels.content}</label>
          <textarea {@attach trackDocumentInput} id="pp-qt" class="v" rows="2" value={qr.text}
            onfocus={focusContentInput} onbeforeinput={beginContentInput} oninput={recordContentInput}
            onchange={(e) => commitContentText(e.currentTarget)}
            onblur={(e) => commitContentText(e.currentTarget)}></textarea>
        </div>
        {@render codeFields()}
        {@render dateSummaries()}
        {@render calendarDetails()}
        <div class="grid2 qr-options">
          <div class="field">
            <label for="pp-qr-mode">{qrLabels.mode}</label>
            <select data-document-history id="pp-qr-mode" class="v" value={qr.mode} onchange={(e) => setQrChoice("mode", e.currentTarget)}>
              {#each qrModes as mode}<option value={mode}>{qrLabels.modes[mode]}</option>{/each}
            </select>
          </div>
          <div class="field">
            <label for="pp-qr-level">{qrLabels.level}</label>
            <select data-document-history id="pp-qr-level" class="v" value={qr.ecl} onchange={(e) => setQrChoice("ecl", e.currentTarget)}>
              {#each qrLevels as level}<option value={level}>{level}</option>{/each}
            </select>
          </div>
          <div class="field qr-version">
            <label for="pp-qr-version">{qrLabels.version}</label>
            <select data-document-history id="pp-qr-version" class="v" value={String(qr.qrVersion)} onchange={(e) => setQrChoice("qrVersion", e.currentTarget)}>
              {#each qrVersions as version}<option value={String(version)}>{version || qrLabels.auto}</option>{/each}
            </select>
          </div>
        </div>
        {#if qr.mode === "Byte"}<p class="qr-note">{qrLabels.bytes}</p>{/if}
        {#if qr.issue}<p class="font-warning" role="status">{qr.issue}</p>{/if}
      </div>
{/snippet}

{#snippet fontPicker(id: string, current: string | undefined, change: (family: string) => void)}
  <label for={id}>{fontLabels.font}</label>
  <FontPicker owner={selection} {id} {current} catalog={localFonts} labels={fontLabels} options={fontOptions(current)}
    disabled={!selection || isObjectLocked(selection)}
    onApply={(family) => applyFamily(id, family, change)} />
{/snippet}

{#snippet presetFeedback()}
  {#if presetLoadErrorText}
    <p class="hint warn" role="alert">{presetLoadErrorText}</p>
  {/if}
  {#if presetActionErrorText}
    <p class="hint warn" role="alert">{presetActionErrorText}</p>
  {/if}
  {#if presetFileExportErrorText}
    <p class="hint warn" role="alert">{presetFileExportErrorText}</p>
  {/if}
  {#if presetExportMessageText}
    <p class="hint" role="status">{presetExportMessageText}</p>
  {/if}
  {#if presetFileExportNoticeText}
    <p class="hint" role="status">{presetFileExportNoticeText}</p>
  {/if}
  {#if presetImportMessageText}
    <p class="hint" role="status">{presetImportMessageText}</p>
  {/if}
{/snippet}

{#if qrNotice && noticeText}
  <QrNotice trigger={qrNotice} message={noticeText} onDismiss={() => qrNotice = undefined} />
{/if}
{#snippet propsHeadContent()}
    <b>{selectionSummary.title}</b>
    {#if !selection}
      <span class="roll"><ControlIcon name="paper" size={16} />
        {rotation.roll} {Number(formatMillimetres(roll.width, labelProps.dpmm))} × {Number(formatMillimetres(roll.height, labelProps.dpmm))} mm
      </span>
    {/if}
    <span class="p-meta">
      {selectionSummary.status}
      <span class="chev" aria-hidden="true"><ControlIcon name={mobileExpanded ? "down" : "up"} size={16} /></span>
    </span>
{/snippet}
<div class="props" bind:this={panel} class:collapsed={!mobileExpanded} class:more-below={moreBelow}
  tabindex="-1">
  {#if narrow}
    <button
      class="p-head"
      type="button"
      aria-expanded={mobileExpanded}
      onclick={() => (mobileExpanded = !mobileExpanded)}
    >
      {@render propsHeadContent()}
    </button>
  {:else}
    <div class="p-head">
      {@render propsHeadContent()}
    </div>
  {/if}
  <!-- A fixed sibling of the header. Flex order places it below every section
       without replacing the last content node when the selection changes. -->
  <div class="panel-end" bind:this={panelEnd} aria-hidden="true"></div>

  {#if selection}
    {#if cable && !(selection instanceof fabric.ActiveSelection) && !hasPdfPageLayer(selection)}
      <div class="sec cable-pair">
        <label>
          <input id="pp-cable-pair" type="checkbox" data-document-history checked={paired}
            disabled={wholeMirror || isObjectLocked(selection)} onchange={togglePair} aria-describedby="pp-pair-tip" />
          {cableZh ? "对称复制" : "Symmetric copy"}
        </label>
        <p class="hint" id="pp-pair-tip">{wholeMirror
          ? (cableZh ? "先将整张镜像设为「无」。" : "Set whole-sheet mirroring to None first.")
          : paired
            ? (cableZh ? "两面同步，拖动任一侧即可调整。" : "Drag either side to move both.")
            : (cableZh ? "在另一面生成倒置的联动副本。" : "Link a 180° copy on the other face.")}</p>
      </div>
    {/if}
    {#if marker}
      <div class="sec">
        <h3>{arUcoLabels.name}</h3>
        <div class="grid2">
          <div class="field">
            <label for="pp-aruco-dictionary">{arUcoLabels.dictionary}</label>
            <select data-document-history id="pp-aruco-dictionary" class="v" value={marker.dictionary}
              onchange={(e) => setMarkerChoice("dictionary", e.currentTarget)}>
              {#each arUcoDictionaries as dictionary}
                <option value={dictionary}>{dictionary.replace("x", "×")}</option>
              {/each}
            </select>
          </div>
          <div class="field">
            <label for="pp-aruco-id">{arUcoLabels.markerId}</label>
            <select data-document-history id="pp-aruco-id" class="v" value={String(marker.markerId)}
              onchange={(e) => setMarkerChoice("markerId", e.currentTarget)}>
              {#each arUcoMarkerIds as id}
                <option value={String(id)}>{id}</option>
              {/each}
            </select>
          </div>
        </div>
      </div>
    {:else if barcodeState}
      {@render barcodeControls(barcodeState)}
    {:else if qrState}
      {@render qrControls(qrState)}
    {/if}
    {#key imagePanelKey ?? textLayer ?? (selection instanceof fabric.ActiveSelection || vector || selection instanceof PaperTable
      ? selection : `${rev}-${selectionRevision}-${selection.constructor.name}`)}
      {#if vector}
        <div class="sec">
          <h3>{labels.vector.appearance}</h3>
          <label class="field"><span class="field-label">
            <input type="checkbox" bind:checked={keepShapeRatio} />
            {labels.vector.keepRatio}
          </span></label>
          <div class="grid2">
            {#if vector.radius !== undefined}
              <div class="field">
                <label for="pp-radius">{labels.vector.radius}</label>
                <NumberField locale={interfaceLocale}>
                  <input id="pp-radius" {@attach trackDocumentInput} class="v" type="number" min="0" max={vector.maxRadius} step="any"
                    value={vector.radius} onchange={(e) => setVectorNumber("radius", e.currentTarget)} />
                </NumberField>
              </div>
            {/if}
            <div class="field">
              <label for="pp-pen">{labels.vector.strokeWidth}</label>
              <NumberField locale={interfaceLocale}>
                <input id="pp-pen" {@attach trackDocumentInput} class="v" type="number" min="0" step="any"
                  value={vector.strokeWidth} onchange={(e) => setVectorNumber("strokeWidth", e.currentTarget)} />
              </NumberField>
            </div>
            {#each ["stroke", "fill"] as field}
              {#if field === "stroke" || vector.fillable}
                {@const paint = field === "stroke" ? vector.stroke : vector.fill}
                <div class="field">
                  <label for={"pp-" + field}>{field === "stroke" ? labels.vector.stroke : labels.vector.fill}</label>
                  <select data-document-history id={"pp-" + field} class="v" value={paint} onchange={(e) => setObjProp(field, e.currentTarget.value)}>
                    {#if !paint}<option value="" disabled>{labels.vector.customPaint}</option>{/if}
                    {#each shapeColors as color}<option value={color}>{labels.vector.colors[color]}</option>{/each}
                  </select>
                </div>
              {/if}
            {/each}
            <div class="field">
              <label for="pp-line-style">{labels.vector.lineStyle}</label>
              <select data-document-history id="pp-line-style" class="v" value={vector.lineStyle}
                onchange={(e) => changeDash(e.currentTarget.value === "dashed" ? [8, 4] : null)}>
                {#if vector.lineStyle === "custom"}<option value="custom" disabled>{labels.vector.customDash}</option>{/if}
                <option value="solid">{labels.vector.solid}</option>
                <option value="dashed">{labels.vector.dashed}</option>
              </select>
            </div>
          </div>
          {#if vector.dash}
            <div class="grid2 dash-fields">
              {#each dashFields as field, index}
                <div class="field">
                  <label for={"pp-" + field}>{labels.vector[field]}</label>
                  <NumberField locale={interfaceLocale}>
                    <input id={"pp-" + field} {@attach trackDocumentInput} class="v" type="number"
                      min={minDash} max={MAX_LABEL_DIMENSION} step="any" value={vector.dash[index]}
                      onchange={(e) => setDashPart(index, e.currentTarget)} />
                  </NumberField>
                </div>
              {/each}
            </div>
          {/if}
          <h3 class="subhead">{labels.vector.fit}</h3>
          <div class="arrange">
            {#each fitModes as mode}
              <button onclick={() => placeShape(mode)}>{labels.vector[mode]}</button>
            {/each}
          </div>
        </div>
      {/if}

      {#if selection instanceof fabric.ActiveSelection && bulkTexts.length > 0}
        {@const textObjects = bulkTexts}
        {@const bulkOwner = selection}
        {@const commonFont = commonValue(textObjects.map((object) => object.fontFamily))}
        {@const commonSize = commonValue(textObjects.map((object) => object.fontSize))}
        {@const commonWeight = commonValue(textObjects.map((object) => object.fontWeight))}
        {@const commonAlign = commonValue(textObjects.map((object) => object.textAlign))}
        {@const commonStyle = commonValue(textObjects.map(object => object.fontStyle))}
        <div class="sec">
          <h3>{labels.text.bulk}</h3>
          <div class="field" style="margin-bottom:8px">
            {@render fontPicker("pp-bulk-ff", commonFont, family => setBulkTextProp("fontFamily", family))}
            {#if textObjects.some((object) => isMissingFont(object.fontFamily))}
              <div class="font-warning">{fontLabels.bulkWarning}</div>
            {/if}
          </div>
          <div class="size-row" style="margin-bottom:8px">
            <div class="field">
              <label for="pp-bulk-fs">{labels.text.size}</label>
              <FontSizeField id="pp-bulk-fs" valuePx={commonSize} dpmm={labelProps.dpmm} minPx={4}
                target={bulkOwner} targetMembers={textObjects}
                labels={labels.text} {trackDocumentInput}
                onSubmit={bulkFontSizeSubmit(bulkOwner, textObjects)} />
            </div>
          </div>
          {@render textStyles(true, commonWeight === undefined ? undefined : commonWeight === "bold",
            commonStyle === undefined ? undefined : commonStyle === "italic",
            commonValue(textObjects.map(o => o.underline)), commonValue(textObjects.map(o => o.labelDeskReverse === true)))}
          <div class="seg" role="group" aria-label={labels.text.align}>
            {#each textAlignments as align (align.value)}
              <button class:on={commonAlign === align.value} aria-pressed={commonAlign === align.value}
                aria-label={align.action}
                onclick={() => setBulkTextProp("textAlign", align.value)}>{align.label}</button>
            {/each}
          </div>
        </div>
      {:else if selection instanceof fabric.Textbox && textProps}
        {@const textOwner = selection}
        {@const fillHint = textProps.vertical ? labels.text.fillVerticalHint : labels.text.fillTextHint}
        <div class="sec text-main">
          {#if standalone}
            {@render sequenceControls()}
          {:else}
            <!-- A textarea's native undo stack and editing session belong to its Fabric instance. -->
            {#key textOwner}
              <TextContent object={textOwner} value={textProps.text} locked={isObjectLocked(textOwner)}
                {trackDocumentInput} labels={labels.text} />
            {/key}
            {#if selection instanceof TextboxExt}
              {@render dynamicContent()}
            {/if}
          {/if}
        </div>
        <div class="sec typography">
          <div class="field" style="margin-bottom:8px">
            {@render fontPicker("pp-ff", textProps.fontFamily, family => setObjProp("fontFamily", family))}
            {#if isMissingFont(textProps.fontFamily)}
              <div class="font-warning">{fontLabels.warning}</div>
            {/if}
          </div>
          <div class="size-row" style="margin-bottom:8px">
            <div class="field">
              <label for="pp-fs">{labels.text.size}</label>
              <div class="size-actions">
                <!-- Size drafts and their submit callback belong to one object instance. -->
                {#key textOwner}
                  <FontSizeField id="pp-fs" valuePx={textProps.fontSize} dpmm={labelProps.dpmm} minPx={1} maxPx={999}
                    target={textOwner}
                    labels={labels.text} {trackDocumentInput}
                    onSubmit={textFontSizeSubmit(textOwner)} />
                {/key}
                {#if selection instanceof TextboxExt}
                  <button id="pp-fill-label" class="fit-btn fill-label-btn" onclick={fillTextToLabel}
                    title={fillHint} aria-label={fillHint}>
                    {labels.text.fillLabel}
                  </button>
                {/if}
              </div>
            </div>
          </div>
          {@render textStyles(false, textProps.fontWeight === "bold", textProps.fontStyle === "italic",
            textProps.underline, textProps.reverse)}
          <div class="seg" role="group" aria-label={labels.text.align}>
            {#each textAlignments as align (align.value)}
              <button class:on={textProps.textAlign === align.value}
                aria-pressed={textProps.textAlign === align.value}
                aria-label={align.action}
                onclick={() => setObjProp("textAlign", align.value)}>
                {align.label}
              </button>
            {/each}
          </div>
          {#if selection instanceof TouchTextbox}
            <div class="seg" role="group" aria-label={labels.text.direction}>
              <button id="pp-horizontal" aria-label={labels.text.horizontal} class:on={!textProps.vertical} aria-pressed={!textProps.vertical}
                onclick={() => setVertical(false)}>{labels.text.horizontal}</button>
              <button id="pp-vertical" aria-label={labels.text.vertical} class:on={textProps.vertical} aria-pressed={textProps.vertical}
                onclick={() => setVertical(true)}>{labels.text.vertical}</button>
            </div>
            {#if !standalone}
              {@const autoId = textProps.vertical ? "pp-auto-height" : "pp-auto-width"}
              {@const autoName = textProps.vertical ? labels.text.autoHeight : labels.text.autoWidth}
              <div class="field auto-width-field">
                <label for={autoId}>{autoName}</label>
                <button id={autoId} class="v toggle auto-width-toggle" class:on={textProps.automatic}
                  aria-pressed={textProps.automatic}
                  aria-label={labels.text.state(autoName, textProps.automatic ? "on" : "off")}
                  onclick={toggleAutoSize}>
                  {textProps.automatic ? labels.text.on : labels.text.off}
                </button>
              </div>
            {/if}
          {/if}
        </div>
        <details class="sec fold" data-section="layout">
          <summary>{labels.text.layout}</summary>
          <div class="grid2">
            <div class="field">
              <label for="pp-spacing">{labels.text.spacing}</label>
              <NumberField locale={interfaceLocale}>
                <input id="pp-spacing" {@attach trackDocumentInput} class="v" type="number" step="any" value={textProps.charSpacing}
                  onchange={(e) => setTextNumber("charSpacing", e.currentTarget)} />
              </NumberField>
            </div>
            <div class="field">
              <label for="pp-lineheight">{textProps.vertical ? labels.text.columnSpacing : labels.text.lineHeight}</label>
              <NumberField locale={interfaceLocale} increment={0.1}>
                <input id="pp-lineheight" {@attach trackDocumentInput} class="v" type="number" min="0.1" max="10" step="any" value={textProps.lineHeight}
                  onchange={(e) => setTextNumber("lineHeight", e.currentTarget)} />
              </NumberField>
            </div>
            <div class="field anchor-field">
              <label for="pp-anchor">{labels.text.anchor}</label>
              <select data-document-history id="pp-anchor" class="v" value={textProps.originY} onchange={(e) => setAnchor(e.currentTarget.value as fabric.TOriginY)}>
                {#each Object.entries(labels.text.anchorOptions) as [value, label]}<option {value}>{label}</option>{/each}
              </select>
            </div>
            {#if textProps.vertical && !textProps.automatic}
              <div class="field">
                <label for="pp-column-height">{labels.text.columnHeight}</label>
                <NumberField locale={interfaceLocale} increment={0.5}>
                  <input id="pp-column-height" {@attach trackDocumentInput} class="v" type="number" min="0.1" step="any"
                    value={textProps.columnHeight} onchange={(e) => setColumnHeight(e.currentTarget)} />
                </NumberField>
              </div>
            {/if}
          </div>
          {#if selection instanceof TextboxExt && !textProps.automatic}
            <div class="field auto-width-field">
              <label for="pp-af">{labels.text.autoFit}</label>
              <button id="pp-af" class="v toggle auto-width-toggle" class:on={textProps.fontAutoSize}
                aria-pressed={textProps.fontAutoSize}
                aria-label={labels.text.state(labels.text.autoFit,
                  textProps.fontAutoSize ? "on" : "off")}
                onclick={() => setObjProp("fontAutoSize", !textProps.fontAutoSize)}>
                {textProps.fontAutoSize ? labels.text.on : labels.text.off}
              </button>
            </div>
          {/if}
        </details>
        <details class="sec fold" data-section="colors" ontoggle={(e) => revealTextColors(e.currentTarget)}>
          <summary>{labels.text.colors}</summary>
          <div class="grid2 paints">
            {#each ["fill", "backgroundColor"] as const as key}
              <div class="field">
                <label for={"pp-text-" + key}>{key === "fill" ? labels.text.foreground : labels.text.background}</label>
                <select data-document-history id={"pp-text-" + key} class="v" value={textProps[key]} disabled={textProps.reverse}
                  onchange={(e) => setObjProp(key, e.currentTarget.value)}>
                  {#if key === "fill" && textProps.fill === "transparent"}
                    <option value="transparent" disabled hidden>{labels.vector.colors.transparent}</option>
                  {:else if !textProps[key]}<option value="" disabled>{labels.vector.customPaint}</option>{/if}
                  {#each (key === "fill" ? textColors : shapeColors) as color}<option value={color}>{labels.vector.colors[color]}</option>{/each}
                </select>
              </div>
            {/each}
          </div>
        </details>
      {:else if selection instanceof fabric.FabricImage && imageState}
        {@const crop = imageState.crop}
        {@const tone = imageState.tone}
        <div class="sec">
          <h3>{labels.types.image}</h3>
          <div class="image-actions">
            <button title={labels.image.replaceHint} aria-label={labels.image.replace}
              onclick={() => onReplaceImage(selection)}>{labels.image.replace}</button>
            <button title={labels.image.fitHint} aria-label={labels.image.fit}
              onclick={fitImageToLabel}>{labels.image.fit}</button>
          </div>
          <details class="section-fold image-fold" data-section="image-crop">
            <summary>
              <span id="pp-image-crop-title">{labels.image.cropFlip}</span>
              {#if imageState.cropped || imageState.flipX || imageState.flipY}
                <small>{labels.image.adjusted}</small>
              {/if}
              <ControlIcon name="down" size={14} />
            </summary>
            <div class="image-actions">
              {@render imageToggle("flipH", imageState.flipX, () => setObjProp("flipX", !imageState.flipX), imageState.pdfPage)}
              {@render imageToggle("flipV", imageState.flipY, () => setObjProp("flipY", !imageState.flipY), imageState.pdfPage)}
            </div>
            <h3 class="subhead" title={labels.image.cropHint}>{labels.image.crop}</h3>
            <div class="grid2 crop-grid">
              <div class="field">
                <label for="crop-l">{labels.image.cropSides.left}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="crop-l" class="v" type="number" min="0" max="45" aria-describedby="pp-crop-hint" value={crop.left} onchange={(e) => setImageCrop("left", e.currentTarget.value)} />
                </NumberField>
              </div>
              <div class="field">
                <label for="crop-r">{labels.image.cropSides.right}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="crop-r" class="v" type="number" min="0" max="45" aria-describedby="pp-crop-hint" value={crop.right} onchange={(e) => setImageCrop("right", e.currentTarget.value)} />
                </NumberField>
              </div>
              <div class="field">
                <label for="crop-t">{labels.image.cropSides.top}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="crop-t" class="v" type="number" min="0" max="45" aria-describedby="pp-crop-hint" value={crop.top} onchange={(e) => setImageCrop("top", e.currentTarget.value)} />
                </NumberField>
              </div>
              <div class="field">
                <label for="crop-b">{labels.image.cropSides.bottom}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="crop-b" class="v" type="number" min="0" max="45" aria-describedby="pp-crop-hint" value={crop.bottom} onchange={(e) => setImageCrop("bottom", e.currentTarget.value)} />
                </NumberField>
              </div>
            </div>
            <p class="sr-only" id="pp-crop-hint">{labels.image.cropHint}</p>
            <button class="fit-btn crop-reset" title={labels.image.resetCropHint}
              aria-label={labels.image.resetCrop} onclick={resetImageCrop}>{labels.image.resetCrop}</button>
          </details>
          <details class="section-fold image-fold" data-section="image-tone">
            <summary>
              <span id="pp-image-tone-title">{labels.image.tone}</span>
              {#if imageState.invert || imageState.blackWhite || !isDefaultImageTone(tone)}
                <small>{labels.image.adjusted}</small>
              {/if}
              <ControlIcon name="down" size={14} />
            </summary>
            <div class="image-actions">
              {@render imageToggle("invert", imageState.invert, () => toggleImageFilter("Invert"))}
              {@render imageToggle("blackWhite", imageState.blackWhite, () => toggleImageFilter("BlackWhite"))}
            </div>
            <div class="grid2 image-tone-grid" role="group" aria-labelledby="pp-image-tone-title" title={labels.image.toneHint}>
              <div class="field">
                <label for="pp-image-contrast">{labels.image.contrast}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="pp-image-contrast" class="v" type="number"
                    min="-100" max="100" step="1" aria-describedby="pp-image-tone-hint"
                    value={tone.contrast} onchange={(e) => setImageToneContrast(e.currentTarget)} />
                </NumberField>
              </div>
              <div class="field">
                <label for="pp-image-threshold">{labels.image.threshold}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="pp-image-threshold" class="v" type="number"
                    min="0" max="255" step="1" aria-describedby="pp-image-tone-hint"
                    value={tone.threshold} onchange={(e) => setImageToneThreshold(e.currentTarget)} />
                </NumberField>
              </div>
              <div class="field image-tone-dither">
                <label for="pp-image-dither">{labels.image.dither}</label>
                <select data-document-history id="pp-image-dither" class="v" value={tone.dither}
                  aria-describedby="pp-image-tone-hint"
                  onchange={(e) => setImageToneDither(e.currentTarget.value, e.currentTarget)}>
                  {#each ["none", "ordered", "diffusion"] as const as option}
                    <option value={option}>{labels.image.ditherOptions[option]}</option>
                  {/each}
                </select>
              </div>
            </div>
            <p class="sr-only" id="pp-image-tone-hint">{labels.image.toneHint}</p>
            <p class="hint">{labels.image.thresholdHint}</p>
            <button id="pp-image-tone-reset" class="fit-btn image-tone-reset"
              title={labels.image.resetToneHint} aria-label={labels.image.resetTone}
              onclick={resetImageProcessing}>{labels.image.resetTone}</button>
          </details>
        </div>
      {:else if table}
        <div class="sec table-props" data-paper-table-props>
          <h3>{tableLabels.panelTitle}</h3>
          <p class="hint">{tableLabels.panelEditHint}</p>
          <div class="table-cell-jump" role="group" aria-label={tableLabels.cellTarget}
            data-paper-table-cell-jump>
            <div class="grid2">
              <div class="field">
                <label for="pp-table-cell-row">{tableLabels.targetRow}</label>
                <select id="pp-table-cell-row" data-table-cell-row class="v"
                  value={tableTarget.row} disabled={table.locked}
                  onchange={(e) => (tableTargetRow = Number(e.currentTarget.value))}>
                  {#each table.rowHeights as _, index (index)}
                    <option value={index + 1}>{tableLabels.rowOption(index + 1)}</option>
                  {/each}
                </select>
              </div>
              <div class="field">
                <label for="pp-table-cell-column">{tableLabels.targetColumn}</label>
                <select id="pp-table-cell-column" data-table-cell-column class="v"
                  value={tableTarget.column} disabled={table.locked}
                  onchange={(e) => (tableTargetColumn = Number(e.currentTarget.value))}>
                  {#each table.columnWidths as _, index (index)}
                    <option value={index + 1}>{tableLabels.columnOption(index + 1)}</option>
                  {/each}
                </select>
              </div>
            </div>
            <button id="pp-table-edit-cell" type="button" class="fit-btn table-cell-edit"
              data-table-edit-cell disabled={table.locked}
              title={tableLabels.editCellAt(tableTarget.row, tableTarget.column)}
              aria-label={tableLabels.editCellAt(tableTarget.row, tableTarget.column)}
              onclick={() => editTableCell(tableTarget.row - 1, tableTarget.column - 1)}>
              {tableLabels.editCell}
            </button>
          </div>
          {#if tableSelectionState}
            <div class="table-arrange" data-paper-table-arrange>
              <h3 class="subhead">{tableLabels.selection}</h3>
              <p class="hint">{tableLabels.selectionHint}</p>
              <div class="seg table-selection-modes" role="group" aria-label={tableLabels.selectionKindLabel}>
                {#each tableSelectionKinds as kind (kind)}
                  <button
                    type="button"
                    class:on={tableSelectionState.kind === kind}
                    aria-pressed={tableSelectionState.kind === kind}
                    data-table-select-mode={kind}
                    disabled={table.locked}
                    onclick={() => onTableSelectKind?.(kind)}
                  >{tableSelectionLabel(kind)}</button>
                {/each}
              </div>
              {#if tableSelectionState.kind === "cells" || tableSelectionState.kind === "rows"}
                <div class="grid2 table-selection-range">
                  <div class="field">
                    <label for="pp-table-sel-row-start">{tableLabels.selectionStartRow}</label>
                    <select id="pp-table-sel-row-start" data-table-range="row-start" class="v"
                      value={tableSelectionState.rect.top + 1} disabled={table.locked}
                      onchange={(e) => changeTableRange("top", Number(e.currentTarget.value) - 1)}>
                      {#each Array(table.object.rowCount) as _, index (index)}
                        <option value={index + 1}>{tableLabels.rowOption(index + 1)}</option>
                      {/each}
                    </select>
                  </div>
                  <div class="field">
                    <label for="pp-table-sel-row-end">{tableLabels.selectionEndRow}</label>
                    <select id="pp-table-sel-row-end" data-table-range="row-end" class="v"
                      value={tableSelectionState.rect.bottom + 1} disabled={table.locked}
                      onchange={(e) => changeTableRange("bottom", Number(e.currentTarget.value) - 1)}>
                      {#each Array(table.object.rowCount) as _, index (index)}
                        <option value={index + 1}>{tableLabels.rowOption(index + 1)}</option>
                      {/each}
                    </select>
                  </div>
                </div>
              {/if}
              {#if tableSelectionState.kind === "cells" || tableSelectionState.kind === "columns"}
                <div class="grid2 table-selection-range">
                  <div class="field">
                    <label for="pp-table-sel-col-start">{tableLabels.selectionStartColumn}</label>
                    <select id="pp-table-sel-col-start" data-table-range="col-start" class="v"
                      value={tableSelectionState.rect.left + 1} disabled={table.locked}
                      onchange={(e) => changeTableRange("left", Number(e.currentTarget.value) - 1)}>
                      {#each Array(table.object.columnCount) as _, index (index)}
                        <option value={index + 1}>{tableLabels.columnOption(index + 1)}</option>
                      {/each}
                    </select>
                  </div>
                  <div class="field">
                    <label for="pp-table-sel-col-end">{tableLabels.selectionEndColumn}</label>
                    <select id="pp-table-sel-col-end" data-table-range="col-end" class="v"
                      value={tableSelectionState.rect.right + 1} disabled={table.locked}
                      onchange={(e) => changeTableRange("right", Number(e.currentTarget.value) - 1)}>
                      {#each Array(table.object.columnCount) as _, index (index)}
                        <option value={index + 1}>{tableLabels.columnOption(index + 1)}</option>
                      {/each}
                    </select>
                  </div>
                </div>
              {/if}
              <p class="selection-summary" data-table-selection-summary>{tableSelectionSummary}</p>
              <h3 class="subhead">{tableLabels.actions}</h3>
              <p class="hint">{tableLabels.actionsHint}</p>
              <div class="table-actions" role="group" aria-label={tableLabels.actions}>
                <button id="pp-table-insert-row-above" type="button" data-table-action="insert-row-above"
                  disabled={table.locked} onclick={(e) => runTableAction("insert-row-above", e)}>
                  {tableLabels.insertRowAbove}
                </button>
                <button id="pp-table-insert-row-below" type="button" data-table-action="insert-row-below"
                  disabled={table.locked} onclick={(e) => runTableAction("insert-row-below", e)}>
                  {tableLabels.insertRowBelow}
                </button>
                <button id="pp-table-insert-column-left" type="button" data-table-action="insert-column-left"
                  disabled={table.locked} onclick={(e) => runTableAction("insert-column-left", e)}>
                  {tableLabels.insertColumnLeft}
                </button>
                <button id="pp-table-insert-column-right" type="button" data-table-action="insert-column-right"
                  disabled={table.locked} onclick={(e) => runTableAction("insert-column-right", e)}>
                  {tableLabels.insertColumnRight}
                </button>
                <button id="pp-table-delete-rows" type="button" data-table-action="delete-rows"
                  disabled={table.locked} onclick={(e) => runTableAction("delete-rows", e)}>
                  {tableLabels.deleteRows}
                </button>
                <button id="pp-table-delete-columns" type="button" data-table-action="delete-columns"
                  disabled={table.locked} onclick={(e) => runTableAction("delete-columns", e)}>
                  {tableLabels.deleteColumns}
                </button>
                <button id="pp-table-merge-cells" type="button" data-table-action="merge-cells"
                  disabled={table.locked} onclick={(e) => runTableAction("merge-cells", e)}>
                  {tableLabels.mergeCells}
                </button>
                <button id="pp-table-split-cells" type="button" data-table-action="split-cells"
                  disabled={table.locked} onclick={(e) => runTableAction("split-cells", e)}>
                  {tableLabels.splitCells}
                </button>
              </div>
            </div>
          {/if}
          <details class="table-layout-fold section-fold" data-section="table-layout">
            <summary>
              <span>{tableLabels.layout}</span>
              <ControlIcon name="down" size={14} />
            </summary>
            <div class="grid2 table-dimensions">
              {#each table.rowHeights as height, index (index)}
                <div class="field">
                  <label for={"pp-table-row-" + (index + 1)}>{tableLabels.rowHeight(index + 1)}</label>
                  <NumberField locale={interfaceLocale}>
                    <input {@attach trackDocumentInput} id={"pp-table-row-" + (index + 1)} class="v"
                      type="number" min="0.1" step="any" value={height}
                      onchange={(e) => setTableRowHeight(index, e.currentTarget)} />
                  </NumberField>
                </div>
              {/each}
              {#each table.columnWidths as width, index (index)}
                <div class="field">
                  <label for={"pp-table-col-" + (index + 1)}>{tableLabels.columnWidth(index + 1)}</label>
                  <NumberField locale={interfaceLocale}>
                    <input {@attach trackDocumentInput} id={"pp-table-col-" + (index + 1)} class="v"
                      type="number" min="0.1" step="any" value={width}
                      onchange={(e) => setTableColumnWidth(index, e.currentTarget)} />
                  </NumberField>
                </div>
              {/each}
              <div class="field">
                <label for="pp-table-line">{tableLabels.lineWidth}</label>
                <NumberField locale={interfaceLocale} increment={0.5}>
                  <input {@attach trackDocumentInput} id="pp-table-line" class="v" type="number"
                    min="0.25" max="128" step="any" value={table.strokeWidth}
                    onchange={(e) => setTableLineWidth(e.currentTarget)} />
                </NumberField>
              </div>
            </div>
            <p class="hint">{tableLabels.lineWidthHint}</p>
          </details>
          <h3 class="subhead">{tableLabels.textStyle}</h3>
          <div class="field" style="margin-bottom:8px">
            {@render fontPicker("pp-table-ff", table.fontFamily, family => setObjProp("fontFamily", family))}
            {#if isMissingFont(table.fontFamily)}
              <div class="font-warning">{fontLabels.warning}</div>
            {/if}
          </div>
          <div class="grid2" style="margin-bottom:8px">
            <div class="field">
              <label for="pp-table-fs">{tableLabels.fontSize}</label>
              <FontSizeField id="pp-table-fs" valuePx={table.fontSize} dpmm={labelProps.dpmm}
                minPx={1} maxPx={MAX_TABLE_FONT_SIZE} disabled={table.locked}
                target={table.object}
                labels={labels.text} {trackDocumentInput}
                onSubmit={tableFontSizeSubmit(table.object)} />
            </div>
            <div class="field">
              <label for="pp-table-fw">{tableLabels.bold}</label>
              <button id="pp-table-fw" class="v toggle" class:on={table.fontWeight === "bold"}
                aria-pressed={table.fontWeight === "bold"}
                aria-label={tableLabels.state(tableLabels.bold, table.fontWeight === "bold")}
                onclick={() => setObjProp("fontWeight", table.fontWeight === "bold" ? "normal" : "bold")}>
                {table.fontWeight === "bold" ? tableLabels.on : tableLabels.off}
              </button>
            </div>
          </div>
          <div class="grid2" style="margin-bottom:8px">
            <div class="field">
              <label for="pp-table-italic">{tableLabels.italic}</label>
              <button id="pp-table-italic" class="v toggle" class:on={table.fontStyle === "italic"}
                aria-pressed={table.fontStyle === "italic"}
                aria-label={tableLabels.state(tableLabels.italic, table.fontStyle === "italic")}
                onclick={() => setObjProp("fontStyle", table.fontStyle === "italic" ? "normal" : "italic")}>
                {table.fontStyle === "italic" ? tableLabels.on : tableLabels.off}
              </button>
            </div>
            <div class="field">
              <label for="pp-table-underline">{tableLabels.underline}</label>
              <button id="pp-table-underline" class="v toggle" class:on={table.underline}
                aria-pressed={table.underline}
                aria-label={tableLabels.state(tableLabels.underline, table.underline)}
                onclick={() => setObjProp("underline", !table.underline)}>
                {table.underline ? tableLabels.on : tableLabels.off}
              </button>
            </div>
          </div>
          <div class="field" style="margin-bottom:8px">
            <label for="pp-table-fill">{tableLabels.textColor}</label>
            <select data-document-history id="pp-table-fill" class="v" value={table.fill}
              onchange={(e) => setObjProp("fill", e.currentTarget.value)}>
              {#if !table.fill}<option value="" disabled>{labels.vector.customPaint}</option>{/if}
              {#each shapeColors as color}<option value={color}>{labels.vector.colors[color]}</option>{/each}
            </select>
          </div>
          <div class="seg" role="group" aria-label={tableLabels.align}>
            {#each (["left", "center", "right"] as const) as value}
              <button class:on={table.textAlign === value} aria-pressed={table.textAlign === value}
                data-table-align={value}
                aria-label={tableLabels.alignAction(tableLabels.alignOptions[value])}
                onclick={() => setObjProp("textAlign", value)}>{tableLabels.alignOptions[value]}</button>
            {/each}
          </div>
          <button id="pp-table-fit" class="fit-btn table-fit" style="margin-top:8px"
            title={tableLabels.fitPaperHint} aria-label={tableLabels.fitPaperHint}
            onclick={fitTableToPaper}>{tableLabels.fitPaper}</button>
        </div>
      {/if}

      {#snippet positionFields()}
        <div class="sec">
          <h3>{labels.position}</h3>
          <div class="grid2">
            <div class="field">
              <label for="pp-x">{labels.x}</label>
              <NumberField locale={interfaceLocale}>
                <input {@attach trackDocumentInput} id="pp-x" class="v" type="number" step="0.5" value={selectionGeometry?.left}
                  onchange={(e) => setNum("left", e.currentTarget.value, true)} />
              </NumberField>
            </div>
            <div class="field">
              <label for="pp-y">{labels.y}</label>
              <NumberField locale={interfaceLocale}>
                <input {@attach trackDocumentInput} id="pp-y" class="v" type="number" step="0.5" value={selectionGeometry?.top}
                  onchange={(e) => setNum("top", e.currentTarget.value, true)} />
              </NumberField>
            </div>
            <div class="field">
              <label for="pp-a">{labels.angle}</label>
              <NumberField locale={interfaceLocale}>
                <input {@attach trackDocumentInput} id="pp-a" class="v" type="number" step="15" value={selectionGeometry?.angle}
                  onchange={(e) => setNum("angle", e.currentTarget.value, false)} />
              </NumberField>
            </div>
            <div class="field">
              <span class="field-label" id="pp-wh-label">{labels.widthHeight}</span>
              {#if sizeEditable(selection)}
                <div class="wh" role="group" aria-labelledby="pp-wh-label">
                  <NumberField locale={interfaceLocale}>
                    <input {@attach trackDocumentInput} id="pp-width" class="v" type="number" step="0.5" min="0.5"
                      value={selectionGeometry?.width} aria-label={labels.width}
                      onchange={(e) => setScaledDim("w", e.currentTarget)} />
                  </NumberField>
                  <span aria-hidden="true">×</span>
                  <NumberField locale={interfaceLocale}>
                    <input {@attach trackDocumentInput} id="pp-height" class="v" type="number" step="0.5" min="0.5"
                      value={selectionGeometry?.height} aria-label={labels.height}
                      onchange={(e) => setScaledDim("h", e.currentTarget)} />
                  </NumberField>
                </div>
              {:else}
                <div class="v ro">{selectionGeometry?.width} × {selectionGeometry?.height}</div>
              {/if}
            </div>
          </div>
        </div>
      {/snippet}
      {#if textProps || bulkTexts.length}
        <details class="sec fold" data-section="geometry">
          <summary>{labels.text.geometry}</summary>
          {@render positionFields()}
        </details>
      {:else}
        {@render positionFields()}
      {/if}
    {/key}
  {:else}
    {#if labelProps.preprint}
      {@const stock = labelProps.preprint}
      {@const turned = (labelProps.paperTurns ?? 0) % 2}
      <div class="sec stock-info">
        <h3>{cable ? (cableZh ? "线缆预印纸" : "Preprinted cable label")
          : (cableZh ? "预印纸" : "Preprinted paper")}</h3>
        <strong>{stock.name}</strong>
        {#if stock.material}<div>{interfaceLocale === "zh_cn" ? "物料编号" : "Material"} · {stock.material}</div>{/if}
        <div>{cable ? (cableZh ? "主体 " : "Body ") : ""}{stockDimensions(stock, labelProps.paperTurns)}{#if cable}{" · "}{paperLabels.tailPositions[labelProps.tailPos ?? "right"]}{cableZh ? "尾" : " tail"} {cable.tailMm} mm{/if}</div>
        {#if cable}
          <div>{cableZh ? "展开 " : "Unfolded "}{stockDimensions(stock, labelProps.paperTurns, true)}</div>
          <div>{turned ? (cableZh ? "左右对折 · 距左" : "Vertical fold · from left") : (cableZh ? "上下对折 · 距上" : "Horizontal fold · from top")} {cable.foldMm} mm</div>
        {/if}
        <div>
          {paperLabels.shapes[stock.shape]}
          {#if stock.cornerRadiusMm > 0} · R {Number(stock.cornerRadiusMm.toFixed(3))} mm{/if}
        </div>
        <p class="hint">{interfaceLocale === "zh_cn"
          ? "规格跟随模板。底图仅供定位，不打印。"
          : "Size and corners follow the template. The background is for alignment only and will not print."}</p>
      </div>
      {#if cable}
        <div class="sec cable-mode">
          <div class="field">
            <label for="pp-cable-mirror">{cableZh ? "整张镜像" : "Whole-sheet mirroring"}</label>
            <select data-document-history id="pp-cable-mirror" class="v" disabled={anyPairs}
              value={labelProps.mirror ?? "none"} onchange={e => setMirror(e.currentTarget)}>
              <option value="none">{paperLabels.mirrorOptions.none}</option>
              <option value="copy">{paperLabels.mirrorOptions.copy}</option>
              <option value="flip">{paperLabels.mirrorOptions.flip}</option>
            </select>
          </div>
          <p class="hint">{anyPairs
            ? (cableZh ? "已有对称副本。请先逐个取消对称复制。" : "Turn off the linked copies first.")
            : wholeMirror ? (cableZh ? "整张镜像作用于全部元素。" : "Applies to all layers.")
              : (cableZh ? "两面独立编辑。选中元素可开启对称复制。" : "Edit either face. Select a layer to link a copy.")}</p>
        </div>
      {/if}
    {:else}
    <!-- Preserve both native focus targets while a change event commits the new size. -->
    <div class="sec paper-size">
      <h3>{paperLabels.size}</h3>
      <div class="grid2">
        <div class="field">
          <label for="pp-lw">{paperLabels.width}</label>
          <NumberField locale={interfaceLocale}>
            <input {@attach trackDocumentInput}
              id="pp-lw"
              class="v"
              type="number"
              min={minSizeMm}
              max={maxSizeMm}
              step="any"
              value={formatMillimetres(labelProps.size.width, labelProps.dpmm)}
              onchange={(e) => setLabelDim("width", e.currentTarget)}
            />
          </NumberField>
        </div>
        <div class="field">
          <label for="pp-lh">{paperLabels.height}</label>
          <NumberField locale={interfaceLocale}>
            <input {@attach trackDocumentInput}
              id="pp-lh"
              class="v"
              type="number"
              min={minSizeMm}
              max={maxSizeMm}
              step="any"
              value={formatMillimetres(labelProps.size.height, labelProps.dpmm)}
              onchange={(e) => setLabelDim("height", e.currentTarget)}
            />
          </NumberField>
        </div>
      </div>
      {#if labelSizeError}<p class="hint warn" role="alert">{labelSizeError}</p>{/if}
    </div>

    {/if}

    <div class="sec paper-resolution">
      <h3>{paperLabels.resolution}</h3>
      <div class="seg" role="group" aria-label={paperLabels.resolution}>
        <button class:on={labelProps.printDpmm === undefined}
          aria-pressed={labelProps.printDpmm === undefined}
          onclick={() => labelSizeInvalid = !onLabelDpmm()}>{interfaceLocale === "zh_cn" ? "自动" : "Auto"}</button>
        {#each [DPMM_203, DPMM_300] as value}
          <button class:on={labelProps.printDpmm === value} aria-pressed={labelProps.printDpmm === value}
            onclick={() => labelSizeInvalid = !onLabelDpmm(value)}>{dpiText(value)}</button>
        {/each}
      </div>
      {#if labelProps.printDpmm && ![DPMM_203, DPMM_300].includes(labelProps.printDpmm)}
        <p class="hint">{interfaceLocale === "zh_cn" ? "自定义" : "Custom"} · {dpiText(labelProps.printDpmm)}</p>
      {/if}
      {#if $outputDevice.dpmm}
        <p class="hint">{interfaceLocale === "zh_cn" ? "当前设备" : "Current printer"} · {dpiText($outputDevice.dpmm)}</p>
      {/if}
      {#each resolutionNotes(interfaceLocale, $outputDevice) as note}
        <p class="hint warn">{note}</p>
      {/each}
      <details>
        <summary>{interfaceLocale === "zh_cn" ? "高级设置" : "Advanced"}<ControlIcon name="down" size={14} /></summary>
        <div class="field spaced-field">
          <label for="pp-dpmm">{paperLabels.customDpmm}</label>
          <NumberField locale={interfaceLocale}>
            <input {@attach trackDocumentInput}
              id="pp-dpmm"
              class="v"
              type="number"
              min={MIN_DPMM}
              max={MAX_DPMM}
              step="any"
              value={outputDpmm}
              onchange={(e) => setCustomDpmm(e.currentTarget)}
            />
          </NumberField>
        </div>
        <p class="hint">{paperLabels.resolutionHint}</p>
      </details>
    </div>

    <div class="sec paper-direction">
      <h3>{paperLabels.direction}</h3>
      <div class="seg" role="group" aria-label={paperLabels.printDirection}>
        {#each ["left", "top", "right", "bottom"] as edge}
          <button type="button" data-feed={edge} class:on={feedEdge(labelProps) === edge}
            aria-pressed={feedEdge(labelProps) === edge}
            onclick={() => onLabelDirection(edge as FeedEdge)}
          ><ControlIcon name="feed" size={14} />{rotation.edge[edge as FeedEdge]}</button>
        {/each}
      </div>

      {#if plannedOutput.window?.excess && !plannedOutput.blocked}
        <p class="hint" role="status">{interfaceLocale === "zh_cn"
          ? "可打印范围已自动居中。"
          : "The printable area is centered."}</p>
      {/if}
      {#if labelWarnings.length}
        <div class="warnings" role="status" aria-live="polite">
          {#each labelWarnings as warning}
            <p class="hint warn">{warning}</p>
          {/each}
        </div>
      {/if}


    </div>

    {#if !labelProps.preprint}
    <div class="sec paper-shape">
      <h3>{paperLabels.shape}</h3>
      <div class="seg" role="group" aria-label={paperLabels.shape}>
        {#each SHAPES as { value: val, icon } (val)}
          <button
            type="button"
            class:on={labelShape === val}
            aria-pressed={labelShape === val}
            onclick={() => setLabelShape(val)}
          >
            <ControlIcon name={icon} size={15} />
            {paperLabels.shapes[val]}
          </button>
        {/each}
      </div>
    </div>

    {#if labelShape !== "circle"}
      <div class="sec paper-fold">
        <details data-section="paper-layout" bind:open={layoutOpen}>
          <summary>
            <ControlIcon name="settings" size={16} />
            <h3>{paperLabels.layout}</h3>
            <span>{layoutSummary}</span>
            <ControlIcon name="down" size={14} />
          </summary>
          <div class="grid2" style="margin-bottom:8px">
            <div class="field">
              <label for="pp-split">{paperLabels.split}</label>
              <select data-document-history id="pp-split" class="v" value={labelSplit}
                onchange={(e) => setLabelSplit(e.currentTarget)}>
                <option value="none">{paperLabels.splitOptions.none}</option>
                <option value="vertical">{paperLabels.splitOptions.vertical}</option>
                <option value="horizontal">{paperLabels.splitOptions.horizontal}</option>
              </select>
            </div>
            {#if labelSplit !== "none"}
              <div class="field">
                <label for="pp-parts">{paperLabels.parts}</label>
                <NumberField locale={interfaceLocale}>
                  <input {@attach trackDocumentInput} id="pp-parts" class="v" type="number" min="1" step="1"
                    value={labelSplitParts}
                    aria-invalid={splitPartsInvalid ? "true" : undefined}
                    onchange={(e) => setSplitParts(e.currentTarget)} />
                </NumberField>
              </div>
            {/if}
          </div>
          {#if layoutOpen && splitPartsInvalid}
            <p class="hint warn" role="alert">{paperLabels.partsError}</p>
          {/if}
          {#if labelSplit !== "none"}
            <div class="field">
              <label for="pp-mirror">{paperLabels.mirror}</label>
              <select data-document-history id="pp-mirror" class="v" value={labelProps.mirror ?? "none"}
                onchange={(e) => setMirror(e.currentTarget)}>
                <option value="none">{paperLabels.mirrorOptions.none}</option>
                <option value="copy">{paperLabels.mirrorOptions.copy}</option>
                <option value="flip" disabled={labelSplitParts !== 2}>{paperLabels.mirrorOptions.flip}</option>
              </select>
            </div>
            <div class="field">
              <span class="field-label" id="pp-tail-position">{paperLabels.tailPosition}</span>
              <div class="seg" role="group" aria-labelledby="pp-tail-position">
                {#each TAIL_POSITIONS as position (position)}
                  <button
                    type="button"
                    class:on={(labelProps.tailPos ?? "right") === position}
                    aria-pressed={(labelProps.tailPos ?? "right") === position}
                    onclick={() => setTailPosition(position)}
                  >{paperLabels.tailPositions[position]}</button>
                {/each}
              </div>
            </div>
            <div class="field">
              <label for="pp-tail-length">{paperLabels.tailLength}</label>
              <NumberField locale={interfaceLocale} increment={0.5}>
                <input {@attach trackDocumentInput}
                  id="pp-tail-length"
                  class="v"
                  type="number"
                  min="0"
                  max={Number(tailLimitMm)}
                  step="any"
                  value={tailLengthMm}
                  aria-invalid={tailLengthInvalid ? "true" : undefined}
                  oninput={(e) => validateTailDraft(e.currentTarget)}
                  onchange={(e) => setTailLength(e.currentTarget)} />
              </NumberField>
            </div>
            {#if layoutOpen && tailLengthInvalid}
              <p class="hint warn" role="alert">{paperLabels.tailLengthError(tailLimitMm)}</p>
            {/if}
            <p class="hint">{paperLabels.tailHint}</p>
          {/if}
        </details>
        {#if !layoutOpen}
          {#if splitPartsInvalid}<p class="hint warn" role="alert">{paperLabels.partsError}</p>{/if}
          {#if tailLengthInvalid}<p class="hint warn" role="alert">{paperLabels.tailLengthError(tailLimitMm)}</p>{/if}
        {/if}
      </div>
    {/if}

    <div class="sec paper-fold">
      <details data-section="paper-presets" bind:open={presetsOpen}>
        <summary>
          <ControlIcon name="library" size={16} />
          <h3>{presetLabels.savedHeading}</h3>
          <span>{interfaceLocale === "zh_cn" ? savedEntries.length + " 项" : String(savedEntries.length)}</span>
          <ControlIcon name="down" size={14} />
        </summary>
        <div class="save-row">
          <input
            id="pp-preset-name"
            class="v preset-name"
            type="text"
            maxlength="60"
            aria-label={presetLabels.namePlaceholder}
            placeholder={presetLabels.namePlaceholder}
            bind:this={presetNameInput}
            bind:value={presetName}
            disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
            onkeydown={(e) => e.key === "Enter" && saveCurrentPreset()}
          />
          <button
            type="button"
            class="save-preset"
            bind:this={savePresetButton}
            disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
            onclick={saveCurrentPreset}
          >
            {presetSaving ? presetLabels.saving : presetLabels.saveCurrent}
          </button>
        </div>
        <div class="preset-list-actions">
          <button
            type="button"
            class="reload-presets"
            bind:this={reloadPresetsButton}
            disabled={presetActionBusy || presetImportBusy}
            onclick={reloadPresets}
          >{presetLabels.reload}</button>
          <button
            type="button"
            class="export-all"
            disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
            onclick={exportAllPresets}
          >{presetLabels.exportAll}</button>
          <button
            type="button"
            class="import-presets"
            bind:this={importPresetButton}
            disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
            onclick={importPresets}
          >{presetImportBusy ? presetLabels.importing : presetLabels.importPresets}</button>
        </div>
        {#if presetsOpen}{@render presetFeedback()}{/if}
        {#if savedEntries.length === 0}
          <p class="hint">{presetLabels.noSaved}</p>
        {:else}
          <ul class="saved-presets">
            {#each savedEntries as entry, index (`${entry.index}-${entry.preset.title ?? "old"}-${index}`)}
              {@const preset = entry.preset}
              <li>
                <div class="saved-meta">
                  <b title={presetTitle(preset)}>{presetTitle(preset)}</b>
                  <span>{presetMeta(preset)}</span>
                </div>
                {#if pendingPresetAction !== null && pendingPresetAction.target.title === (preset.title ?? "")}
                  <div class="preset-confirm" role="group" aria-label={presetLabels.confirmGroup(pendingPresetAction.kind, pendingPresetAction.target.title)}>
                    <p>
                      {#if pendingPresetAction.kind === "overwrite"}
                        {presetLabels.overwritePrompt(pendingPresetAction.target.title)}
                      {:else}
                        {presetLabels.deletePrompt(pendingPresetAction.target.title)}
                      {/if}
                    </p>
                    <div class="preset-confirm-actions">
                      <button
                        type="button"
                        class="confirm-preset"
                        bind:this={confirmPresetButton}
                        disabled={presetActionBusy || presetImportBusy}
                        onclick={confirmPresetAction}
                      >
                        {pendingPresetAction.kind === "overwrite" ? presetLabels.confirmOverwrite : presetLabels.confirmDelete}
                      </button>
                      <button
                        type="button"
                        class="cancel-preset"
                        disabled={presetActionBusy || presetImportBusy}
                        onclick={cancelPresetAction}
                      >{presetLabels.cancel}</button>
                    </div>
                  </div>
                {:else}
                  <div class="preset-actions">
                    <button
                      type="button"
                      class="apply-preset"
                      aria-label={presetLabels.applyAria(presetTitle(preset))}
                      disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
                      onclick={() => applySavedPreset(entry)}
                    >{presetLabels.apply}</button>
                    <button
                      type="button"
                      class="preset-action"
                      aria-label={presetLabels.exportAria(presetTitle(preset))}
                      disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
                      onclick={() => exportSavedPreset(entry)}
                    >{presetLabels.export}</button>
                    <button
                      type="button"
                      class="preset-action"
                      data-preset-action="overwrite"
                      data-preset-title={preset.title ?? ""}
                      aria-label={presetLabels.overwriteAria(presetTitle(preset))}
                      disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
                      onclick={() => startPresetAction("overwrite", preset)}
                    >{presetLabels.overwrite}</button>
                    <button
                      type="button"
                      class="preset-action"
                      data-preset-action="delete"
                      data-preset-title={preset.title ?? ""}
                      aria-label={presetLabels.deleteAria(presetTitle(preset))}
                      disabled={presetSaving || presetImportBusy || presetActionBusy || pendingPresetAction !== null}
                      onclick={() => startPresetAction("delete", preset)}
                    >{presetLabels.delete}</button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </details>
      {#if !presetsOpen}{@render presetFeedback()}{/if}
    </div>

    {/if}

    {#if blankLabel && !labelProps.preprint}
      <div class="sec hint empty-hint">{labels.emptyHint}</div>
    {/if}
  {/if}
</div>

<style>
  .stock-info { overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
  .stock-info strong { display: block; margin-bottom: 6px; font-size: 14px; }
  .stock-info div { margin-top: 4px; color: var(--i7-text-2); font-size: 13px; }
  .stock-info .hint { margin-top: 10px; }
  .cable-pair label {
    display: flex; align-items: center; gap: 8px; width: fit-content; min-height: 28px;
    font-size: 14px; font-weight: 600; color: var(--ink); cursor: pointer;
  }
  .cable-pair label:has(:disabled) { cursor: default; color: var(--ink-2); }
  .cable-pair input { margin: 0; width: 16px; height: 16px; accent-color: var(--i7-accent); }
  .cable-pair input:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: 2px; }
  .cable-pair .hint, .cable-mode .hint { margin: 5px 0 0; }
  .cable-mode .v { width: 100%; }
  .qr-note { font-size: 12px; margin: 6px 0 0; }
  .qr-options .qr-version { grid-column: 1 / -1; }
  textarea.v { resize: vertical; }
  .csv-parts { white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: 8px; }
  .csv-parts mark { color: var(--blue); background: var(--paper-2); border-bottom: 1px solid currentColor; }
  .csv-parts .csv-field { display: inline-flex; align-items: baseline; flex-wrap: wrap; gap: 3px 5px; margin: 0 6px 3px 0; }
  .csv-expand {
    font-family: var(--font-mono);
    font-size: 9.5px;
    line-height: 1.25;
    padding: 1px 5px;
    border: 1px solid var(--line-2);
    border-radius: 3px;
    background: var(--paper);
    color: var(--ink-2);
    cursor: pointer;
  }
  .csv-expand.on { background: var(--ink); color: var(--paper); border-color: var(--ink); }
  .csv-expand:disabled { cursor: not-allowed; opacity: 0.45; }
  .csv-expand:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }

  .props {
    --ink: var(--i7-text);
    --ink-2: var(--i7-text-2);
    --ink-3: var(--i7-text-disabled);
    --line: var(--i7-divider);
    --line-2: var(--i7-input-border);
    --paper: var(--i7-value-bg);
    --paper-2: var(--i7-hover);
    --raised: var(--i7-white);
    --blue: var(--i7-focus);
    --red-2: var(--i7-danger);
    width: 300px;
    flex: none;
    background: var(--i7-inspector-bg);
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    scroll-padding-block: 58px 8px;
    color: var(--ink);
  }
  .panel-end { order: 1; flex: none; height: 0; pointer-events: none; }
  .p-head {
    position: sticky;
    top: 0;
    z-index: 3;
    width: 100%;
    padding: 12px 16px;
    min-height: 50px;
    border: 0;
    background: var(--i7-dialog);
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex: none;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: default;
    overflow-wrap: anywhere;
  }
  .p-head b { font-size: 16px; font-weight: 650; }
  .p-meta, .roll {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font: 500 12px/1.4 var(--font-ui);
    color: var(--ink-2);
    text-align: right;
  }
  .roll :global(svg) { flex: none; }
  .chev { display: none; }
  @media (min-width: 769px) {
    .roll + .p-meta { display: none; }
  }
  .sec {
    flex: none;
    min-width: 0;
    border-bottom: 1px solid var(--line);
    padding: 12px 16px;
  }
  .sec h3 {
    font: 600 13px/1.4 var(--font-ui);
    color: var(--ink);
    margin: 0 0 8px;
    overflow-wrap: anywhere;
  }
  .paper-size, .paper-resolution, .paper-direction, .paper-shape, .paper-fold {
    border-bottom: none;
  }
  .paper-size, .paper-resolution, .paper-direction, .paper-shape { padding-block: 9px; }
  .paper-size { padding-top: 4px; }
  .paper-size h3 { color: var(--ink-2); margin-bottom: 6px; }
  .paper-size .v { min-height: 36px; font-size: 14px; }
  .paper-resolution { position: relative; }
  .paper-resolution h3 { padding-right: 90px; }
  .paper-resolution summary {
    display: flex;
    align-items: center;
    gap: 4px;
    position: absolute;
    right: 16px;
    top: 2px;
    min-height: 32px;
    font: 500 12px var(--font-ui);
    margin: 0;
  }
  .paper-direction .seg button, .paper-shape .seg button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }
  .paper-direction [data-feed="left"] :global(svg) { transform: rotate(90deg); }
  .paper-direction [data-feed="top"] :global(svg) { transform: rotate(180deg); }
  .paper-direction [data-feed="right"] :global(svg) { transform: rotate(270deg); }
  .paper-shape { padding-bottom: 14px; }
  .paper-shape + .paper-fold { border-top: 1px solid var(--line); padding-top: 5px; }
  .sec.paper-fold { padding-block: 0; }
  .paper-fold summary {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    min-height: 46px;
    padding: 6px 0;
    list-style: none;
  }
  .paper-fold summary h3 { margin: 0; flex: none; }
  .paper-fold summary:hover h3 { color: var(--i7-selected-text); }
  .paper-fold summary span {
    margin-left: auto;
    text-align: right;
    overflow-wrap: anywhere;
    font: 500 12px/1.4 var(--font-ui);
  }
  .paper-fold summary :global(svg) { flex: none; }
  .paper-fold summary::-webkit-details-marker, .paper-resolution summary::-webkit-details-marker { display: none; }
  :is(.paper-fold, .paper-resolution) details[open] > summary :global(svg:last-child) { transform: rotate(180deg); }
  .paper-fold details[open] { padding-bottom: 12px; }
  .paper-fold details > .field + .field { margin-top: 8px; }
  .paper-fold .hint, .preset-confirm p { overflow-wrap: anywhere; }
  .paper-fold > .hint { margin: 0 0 8px; }
  .sec.empty-hint { border: none; margin-top: 0; padding-block: 6px 10px; }
  .p-head:focus-visible {
    outline: 2px solid var(--i7-focus); outline-offset: -2px;
  }
  .props:focus-visible {
    outline: 2px solid var(--i7-focus); outline-offset: -2px;
  }
  .props :global(#pp-content) { font-size: 13px; }

  .calendar {
    margin: 10px 0 0;
    min-width: 0;
    padding: 8px;
    border: 1px solid var(--line-2);
    border-radius: 5px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
  }
  .calendar legend { padding: 0 4px; color: var(--ink-2); font-size: 12px; }
  .calendar .field, .calendar .v { min-width: 0; }
  :global(#app) .calendar select.v {
    white-space: normal;
    text-wrap: balance;
    overflow-wrap: anywhere;
    height: auto;
  }
  .calendar-example { font-size: 12px; color: var(--ink-2); overflow-wrap: anywhere; }
  .calendar-example output { font: 500 12px var(--font-mono); white-space: pre-wrap; }
  .base-label { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; }
  .field .base-label label { margin: 0; }
  .select-base {
    padding: 3px 4px;
    border: none;
    background: transparent;
    color: var(--i7-selected-text);
    min-height: 24px;
    font: 550 12px var(--font-ui);
    cursor: pointer;
  }
  .select-base:hover { text-decoration: underline; }
  .select-base:focus-visible { outline: 2px solid var(--i7-focus); }
  .companion {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
    border-top: 1px solid var(--line);
    padding-top: 6px;
  }
  .companion-toggle {
    min-height: 28px;
    display: flex;
    align-items: center;
    gap: 7px;
    cursor: pointer;
    font: 550 13px var(--font-ui);
  }
  .companion-toggle input { width: 16px; height: 16px; margin: 0; }
  .companion-toggle:has(:disabled) { color: var(--ink-3); cursor: default; }
  .fixed-date { display: grid; grid-template-columns: 1.1fr 1fr; gap: 6px; }
  .auto-date { position: relative; display: grid; grid-template-columns: auto 1fr; gap: 1px; align-items: center; }
  .auto-date label { display: flex; align-items: center; gap: 7px; min-height: 28px; cursor: pointer; font: 550 13px var(--font-ui); }
  .auto-date input {
    appearance: none;
    margin: 0;
    background: var(--ink-3);
    padding: 3px;
    width: 30px;
    height: 18px;
    border: 0;
    border-radius: 12px;
    cursor: pointer;
  }
  .auto-date input::before {
    content: "";
    display: block;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--raised);
  }
  .auto-date input:checked { background: var(--blue); }
  @media (forced-colors: active) { .auto-date input { appearance: auto; } .auto-date input::before { display: none; } }
  .auto-date input:checked::before { transform: translateX(12px); }
  .date-help {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    color: var(--ink-3);
    background: transparent;
    border-radius: 50%;
    cursor: help;
  }
  .date-help span {
    display: grid;
    place-items: center;
    width: 14px;
    height: 14px;
    border: 1px solid currentColor;
    border-radius: 50%;
    font: 600 10px/1 var(--font-ui);
  }
  .auto-date label:hover input { box-shadow: 0 0 0 2px var(--line-2); }
  .auto-date :focus-visible { outline: 2px solid var(--i7-focus); outline-offset: 2px; }
  .auto-date .date-help:focus-visible { outline-offset: -2px; }
  .date-hint {
    position: absolute;
    inset: calc(100% + 1px) 0 auto;
    z-index: 5;
    pointer-events: none;
    padding: 8px 10px;
    border: 1px solid var(--line-2);
    border-radius: 6px;
    color: var(--ink-2);
    background: var(--raised);
    box-shadow: var(--i7-shell-shadow);
    font: 400 12px/1.45 var(--font-ui);
  }
  /* Let the bubble extend past the scrollable inspector on short windows. */
  @supports (anchor-name: --date-help) {
    .date-help { anchor-name: --date-help; }
    .date-hint {
      --hint-width: min(264px, 100vw - 20px);
      position: fixed;
      position-anchor: --date-help;
      position-visibility: anchors-visible;
      top: calc(anchor(bottom) + 3px);
      right: auto;
      width: var(--hint-width);
      left: clamp(10px, anchor(center) - var(--hint-width) / 2, 100% - var(--hint-width) - 10px);
    }
    .date-hint::before {
      content: "";
      position: fixed;
      position-anchor: --date-help;
      top: calc(anchor(bottom) - 1px);
      left: calc(anchor(center) - 4px);
      width: 8px;
      height: 8px;
      background: var(--raised);
      border-top: 1px solid var(--line-2);
      border-left: 1px solid var(--line-2);
      transform: rotate(45deg);
    }
  }
  .calendar-extra summary .extra-label {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
    font-size: 12px;
    font-weight: 550;
  }
  .calendar-extra[open] .extra-label :global(svg) { transform: rotate(90deg); }
  .calendar-extra .qr-note + .field { margin-top: 8px; }
  .calendar-extra {
    margin-top: 3px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
  }
  .calendar-extra summary {
    min-height: 24px;
    cursor: pointer;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    list-style: none;
    font-size: 12px;
    color: var(--ink-2);
  }
  .calendar-extra summary:hover { color: var(--ink); }
  .calendar-extra summary::-webkit-details-marker { display: none; }
  .calendar-extra summary span {
    min-width: 0;
    font-size: 11px;
    font-weight: 500;
    text-align: right;
    overflow-wrap: anywhere;
  }
  .calendar-extra[open] summary { margin-bottom: 8px; }
  .calendar-extra .field + .field, .calendar-extra .field + .grid2 { margin-top: 8px; }
  .date-time-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }
  .sec > .date-time-trigger { width: 100%; margin-bottom: 8px; }
  .date-time-trigger[aria-expanded="true"] :global(svg) { transform: rotate(180deg); }
  .date-time-menu {
    position: fixed;
    z-index: 76;
    display: grid;
    gap: 2px;
    min-width: 136px;
    max-width: calc(100vw - 12px);
    padding: 5px;
    overflow: auto;
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--raised);
    box-shadow: var(--shadow-lg);
  }
  .date-time-menu[hidden] { display: none; }
  .date-time-menu button {
    width: 100%;
    min-height: 36px;
    padding: 6px 10px;
    border: 1.5px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--ink);
    font: 13px var(--font-ui);
    text-align: left;
    cursor: pointer;
  }
  .date-time-menu button:hover { background: var(--paper-2); border-color: var(--line-2); }
  .date-time-menu button:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  .date-link.on { background: var(--paper-2); border-color: var(--ink-2); }
  .date-link.invalid bdi { color: var(--red-2); }
  .date-list { margin-bottom: 8px; }
  .sequence-start { grid-column: 1 / -1; }
  .sequence-fields .field { min-width: 0; }
  .sequence-summary { margin: 8px 0 12px; font-size: 11px; color: var(--ink-2); overflow-wrap: anywhere; }
  .sequence-example { font: 500 12px var(--font-mono); white-space: pre-wrap; }
  .grid2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .grid2.styles {
    grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.65fr);
    gap: 6px;
    margin: 10px 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .styles .v.toggle {
    height: 100%;
    min-height: 33px;
    padding: 4px 1px;
    text-align: center;
    font: bold 16px Georgia, serif;
  }
  .styles button :global(svg) { margin-inline: auto; }
  /* Preserve the original text line above the mixed-state caption. */
  .styles button[aria-pressed="mixed"] :global(svg) {
    margin-block: max(0px, (1lh - 16px) / 2);
  }
  .styles .v[data-style="reverse"] { font: 600 12px var(--font-ui); }
  .styles button span { display: block; font: 10px var(--font-ui); }
  .size-row .field {
    display: grid;
    grid-template-columns: 63px minmax(0, 1fr);
    column-gap: 6px;
    align-items: center;
    --fs-value-font-size: 14px;
  }
  .typography .field label {
    font: 600 12px var(--font-ui);
    text-transform: none;
    color: var(--ink-2);
  }
  .size-row .field label {
    font: 600 13px var(--font-ui);
    text-transform: none;
    color: var(--ink-2);
  }
  .typography > .size-row > .field { display: block; }
  .size-actions {
    display: flex;
    align-items: stretch;
    gap: 6px;
    min-width: 0;
    flex-wrap: nowrap;
  }
  .size-actions > :global(.font-size-field) {
    min-width: 0;
    flex: 1 1 auto;
  }
  @media (pointer: fine) {
    .size-actions :global(.font-size-field .decrement),
    .size-actions :global(.font-size-field .increment) {
      width: 32px;
    }
  }
  .size-row .fill-label-btn {
    width: auto;
    flex: none;
    min-height: 32px;
    padding: 0 10px;
    white-space: nowrap;
  }
  .auto-width-field {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 8px 0 10px;
  }
  .field.auto-width-field > label { margin-bottom: 0; }
  #pp-af { margin-inline-end: 2px; }
  .auto-width-field button.auto-width-toggle {
    width: auto;
    min-width: 56px;
    flex: none;
    padding-inline: 12px;
    text-align: center;
  }
  .anchor-field { grid-column: 1 / -1; }
  .typography .seg { margin-bottom: 10px; }
  .typography .seg button { min-height: 32px; font-size: 12px; }
  .paints { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .paints .field { min-width: 0; }
  .variables { margin-top: 8px; }
  summary { cursor: pointer; font: 600 13px var(--font-ui); color: var(--ink-2); }
  summary:hover { color: var(--ink); }
  summary:focus-visible, .styles button:focus-visible, .seg button:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: -2px;
  }
  .variables summary {
    display: flex;
    gap: 5px;
    align-items: center;
    list-style: none;
    width: fit-content;
    font-size: 12px;
    padding: 6px 8px;
    border-radius: 4px;
    border: 1px solid var(--line-2);
    background: var(--paper);
  }
  .variables summary::-webkit-details-marker { display: none; }
  .variables[open] summary { margin-bottom: 8px; }
  .variables[open] summary :global(svg:last-child) { transform: rotate(180deg); }
  .variables[open] ~ .dynamic-list:not(.with-dates) { display: none; }
  .insert-actions {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    margin-bottom: 8px;
  }
  .insert-actions .fit-btn { padding: 6px 3px; overflow-wrap: anywhere; }
  .collapse-variables { display: flex; align-items: center; justify-content: center; gap: 5px; margin-top: 8px; }
  .dynamic-list {
    margin-top: 6px;
    display: grid;
    gap: 3px;
    max-height: 176px;
    overflow: auto;
  }
  .variable-link {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 13px;
    gap: 4px;
    align-items: center;
    text-align: left;
    min-height: 29px;
    padding: 4px 5px;
    font: 12px/1.3 var(--font-ui);
    color: var(--ink-2);
    background: var(--paper-2);
    border: 1px solid var(--line);
    border-radius: 4px;
    cursor: pointer;
    min-width: 0;
  }
  .variable-link:hover { border-color: var(--ink-2); }
  .variable-link:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  .variable-link span, .variable-link bdi { overflow-wrap: anywhere; }
  .variable-link span { color: var(--blue); font-weight: 600; }
  .variable-link bdi { max-width: 128px; white-space: pre-wrap; }

  .variable-warning {
    color: var(--red-2);
    font-size: 12px;
    margin-top: 6px;
    overflow-wrap: anywhere;
    max-height: 4em;
    overflow: auto;
  }
  .variables[open] + .variable-warning:not(.missing):not(.date-issues) { display: none; }
  .sec.fold { padding: 0 14px; }
  .fold summary { margin: 0; padding: 12px 0; }
  .fold[open] { padding-bottom: 12px; }
  .fold .sec { padding: 0; border: none; }
  .fold .grid2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fold .field { min-width: 0; }

  .dash-fields { margin-top: 8px; }

  .field label,
  .field-label {
    display: block;
    font: 550 12px/1.4 var(--font-ui);
    color: var(--ink-2);
    margin-bottom: 5px;
    overflow-wrap: anywhere;
  }
  .field { min-width: 0; }
  select.v, textarea.v, input.v[type="text"] {
    min-height: 32px;
    font: 500 13px/1.35 var(--font-ui);
  }
  .v {
    font-family: var(--font-mono);
    font-size: 12.5px;
    font-weight: 500;
    padding: 6px 8px;
    background: var(--paper);
    border: 1px solid var(--line-2);
    border-radius: 4px;
    color: var(--ink);
    width: 100%;
    box-sizing: border-box;
  }

  .v:focus {
    outline: none;
    border-color: var(--ink);
  }

  .font-warning {
    margin-top: 5px;
    color: var(--red-2);
    font-family: var(--font-mono);
    font: 500 12px/1.4 var(--font-ui);
    overflow-wrap: anywhere;
  }

  .v.ro {
    color: var(--ink-3);
  }

  .v.toggle {
    cursor: pointer;
    text-align: left;
  }

  .v.toggle.on {
    background: var(--ink);
    color: var(--paper);
    border-color: var(--ink);
  }

  .seg {
    display: flex;
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    overflow: hidden;
  }

  .seg button {
    flex: 1;
    border: 0;
    background: var(--raised);
    min-width: 0;
    min-height: 32px;
    padding: 5px 2px;
    overflow-wrap: anywhere;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
    border-right: 1px solid var(--line);
    font-family: var(--font-ui);
    text-transform: capitalize;
  }

  :is(.paper-resolution, .paper-direction, .paper-shape) .seg { padding: 2px; }
  .seg button:last-child {
    border-right: 0;
  }

  .seg button.on {
    background: var(--ink);
    color: var(--paper);
  }

  .seg button:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }

  .field:has(+ .field .wh),
  .field:has(.wh) { grid-column: 1 / -1; }

  .wh {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .wh input {
    min-width: 0;
    flex: 1;
  }

  .wh span {
    color: var(--ink-3);
    font-size: 11px;
  }

  .fit-btn {
    width: 100%;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    padding: 8px 0;
    border-radius: 4px;
    cursor: pointer;
    border: 1.5px solid var(--line-2);
    background: var(--raised);
    color: var(--ink-2);
  }

  .fit-btn:hover {
    border-color: var(--ink);
    color: var(--ink);
  }

  .fit-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .fit-btn:disabled:hover {
    border-color: var(--line-2);
    color: var(--ink-2);
  }

  .table-cell-jump {
    margin-top: 8px;
  }

  .table-cell-jump .grid2 {
    margin-bottom: 6px;
  }

  .table-arrange {
    margin-top: 8px;
  }

  .table-selection-modes {
    flex-wrap: wrap;
    overflow: visible;
  }

  .table-selection-modes button {
    flex: 1 1 calc(50% - 1px);
    padding: 6px 2px;
    overflow-wrap: anywhere;
  }

  .table-selection-range {
    margin-top: 6px;
  }

  .selection-summary {
    margin: 6px 0 0;
    color: var(--ink-2);
    font: 10.5px/1.4 var(--font-mono);
    overflow-wrap: anywhere;
  }

  .table-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .table-actions button {
    min-width: 0;
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    background: var(--raised);
    padding: 7px 4px;
    font-family: var(--font-ui);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .table-actions button:hover:not(:disabled) {
    border-color: var(--ink);
    color: var(--ink);
  }

  .table-actions button:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: 1px;
  }

  .table-actions button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    border-color: var(--line-2);
    color: var(--ink-3);
  }

  .arrange {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .spaced-field {
    margin-top: 6px;
  }

  .sec h3.subhead {
    margin-top: 12px;
  }

  .section-fold {
    margin-top: 12px;
  }
  .section-fold > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .section-fold > summary::-webkit-details-marker { display: none; }
  .section-fold > summary > span {
    font: 600 13px/1.4 var(--font-ui);
    color: var(--ink);
  }
  .section-fold > summary :global(svg) { flex: none; }
  .section-fold[open] > summary { margin-bottom: 8px; }
  .section-fold[open] > summary :global(svg) { transform: rotate(180deg); }

  .arrange button {
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    background: var(--raised);
    padding: 7px 0;
    font-family: var(--font-ui);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
  }

  .arrange button:hover {
    border-color: var(--ink);
    color: var(--ink);
  }

  .arrange button:disabled {
    opacity: 0.4;
    cursor: default;
    border-color: var(--line-2);
    color: var(--ink-3);
  }

  .image-fold {
    border-top: 1px solid var(--line);
    padding-top: 8px;
  }
  .image-fold > summary { min-height: 28px; }
  .image-fold small {
    margin-left: auto;
    color: var(--i7-selected-text);
    font: 500 11px/1.4 var(--font-ui);
  }

  .image-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .image-key-hint {
    grid-column: 1 / -1;
    order: 1;
    pointer-events: none;
    color: var(--ink-2);
    font: 400 12px/1.45 var(--font-ui);
  }
  /* Leave every action in place and put the keyboard help beside the
     inspector. Older engines and stacked panels keep it in normal flow. */
  @supports (anchor-name: --image-actions) {
    @media (min-width: 769px) {
      .image-actions:has(.image-key-hint) { anchor-name: --image-actions; }
      .image-key-hint {
        position: fixed;
        position-anchor: --image-actions;
        position-visibility: anchors-visible;
        right: calc(anchor(left) + 24px);
        bottom: anchor(bottom);
        text-wrap: balance;
        z-index: 5;
        width: max-content;
        max-width: 242px;
        padding: 8px 10px;
        border: 1px solid var(--line-2);
        border-radius: 6px;
        background: var(--raised);
        box-shadow: var(--i7-shell-shadow);
      }
    }
  }

  .image-actions button {
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    background: var(--raised);
    padding: 7px 4px;
    font-family: var(--font-ui);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
  }

  .image-actions button.on {
    color: var(--paper);
    background: var(--ink);
    border-color: var(--ink);
  }

  .crop-reset {
    margin-top: 8px;
  }

  .image-tone-grid {
    margin-top: 8px;
  }

  .image-tone-dither {
    grid-column: 1 / -1;
  }

  .image-tone-reset {
    margin-top: 8px;
  }

  summary { cursor: pointer; font-size: 12px; margin-top: 8px; }

  .hint {
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 1.4;
    color: var(--ink-3);
  }

  .save-row {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }

  .save-row .preset-name {
    min-width: 0;
    flex: 1;
  }

  .save-preset,
  .apply-preset,
  .preset-action,
  .reload-presets,
  .export-all,
  .import-presets {
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    background: var(--raised);
    padding: 6px 9px;
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
    white-space: nowrap;
  }

  .save-preset:hover,
  .apply-preset:hover,
  .preset-action:hover,
  .reload-presets:hover,
  .export-all:hover,
  .import-presets:hover {
    border-color: var(--ink);
    color: var(--ink);
  }

  .preset-list-actions {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    margin-top: 6px;
  }

  .reload-presets,
  .export-all,
  .import-presets {
    padding: 4px;
    white-space: normal;
    font-size: 10px;
    font-weight: 500;
  }

  .preset-actions {
    display: grid;
    grid-template-columns: repeat(4, minmax(0,1fr));
    gap: 4px;
  }

  .preset-actions button, .preset-list-actions button,
  .preset-confirm-actions button, .save-preset {
    min-width: 0;
    padding: 5px 3px;
    min-height: 30px;
    font-size: 12px;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .save-preset { padding-inline: 10px; }
  :global(html[lang^="en"]) .preset-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .preset-confirm {
    margin-top: 2px;
    padding: 6px;
    border: 1px solid var(--i7-danger);
    border-radius: 7px;
    background: var(--raised);
  }

  .preset-confirm p {
    margin: 0 0 6px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--ink-2);
  }

  .preset-confirm-actions {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
  }

  .confirm-preset,
  .cancel-preset {
    border: 1.5px solid var(--line-2);
    border-radius: 4px;
    background: var(--raised);
    padding: 5px 7px;
    font-family: var(--font-ui);
    font-size: 10px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
  }

  .confirm-preset {
    border-color: var(--ink);
    color: var(--ink);
  }

  .confirm-preset:hover,
  .cancel-preset:hover {
    border-color: var(--ink);
  }

  .saved-presets {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .saved-presets li {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 8px;
  }

  .saved-meta {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .saved-meta b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    color: var(--ink);
  }

  .saved-meta span {
    font: 12px var(--font-ui);
    line-height: 1.4;
    color: var(--ink-3);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .hint {
    font-size: 12px;
    color: var(--ink-3);
    line-height: 1.5;
  }

  /* Mobile: collapsible bottom sheet under the canvas. */
  @media (max-width: 768px) {
    .props {
      order: 3;
      width: 100%;
      max-height: 44vh;
      /* Keep a labelled row usable with room for the section title. */
      flex: 0 1 44vh;
      min-height: 108px;
      scroll-padding-block: 38px 6px;
      border-left: 0;
      border-top: 1.5px solid var(--ink);
    }

    /* A collapsed sheet keeps its header height instead of reserving the
       expanded share of the column. */
    .props.collapsed {
      flex: none;
      min-height: 0;
    }

    .props.collapsed .sec {
      display: none;
    }

    .p-head {
      position: static; padding: 8px 12px; min-height: 38px;
      cursor: pointer;
    }

    .roll { font-size: 11px; }
    .p-meta { font-size: 11px; }
    .chev {
      /* Keep the original monospace character slot while centring the larger SVG. */
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1ch;
      height: 1em;
    }
  }
</style>
