<script lang="ts">
  import { resolutionStatus, targetBody, targetPaper, outputPlan } from "$/utils/print_resolution";
  import { outputDevice } from "$/printer";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { stepButton } from "$/utils/hold_step";
  import { activeNumberStep } from "$/utils/number_input";
  import TransportMenu from "$/components/TransportMenu.svelte";
  import QuickPrintMenu from "$/components/QuickPrintMenu.svelte";
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { appendCalendarField, appendColumnField, canAppendField, initializeTemplateColumns, savedColumnDecisions, resolveColumnChoice, type PendingColumn, type ColumnChoice, rememberCanvasColumnBindings, rememberTextColumnBindings } from "$/utils/canvas_preprocess";
  import { dateTimeInitialFormats } from "$/utils/date_time_options";
  import { InlineColumnHistory, newCodeExamples, textareaValue } from "$/utils/column_binding_history";
  import { onMount, tick } from "svelte";
  import dayjs from "dayjs";
  import { on } from "svelte/events";
  import { get } from "svelte/store";
  import * as fabric from "fabric";
  import { z } from "zod";
  import { CustomCanvas } from "$/fabric-object/custom_canvas";
  import { attachPaperShadow } from "$/fabric-object/paper_shadow";
  import { affectedCalendarCount, calendarEntries, readCalendarFields, remapCalendarClone } from "$/utils/calendar_fields";
  import { guardCalendarEdit } from "$/utils/calendar_edit";
  import { applySequence, defaultSequence, sharedSequence } from "$/utils/sequence";
  import { TextboxExt, TouchTextbox } from "$/fabric-object/textbox-ext";
  import Barcode from "$/fabric-object/barcode";
  import ArUcoMarker from "$/fabric-object/aruco";
  import { barcodeText } from "$/locale/barcode";
  import { qrText } from "$/locale/qrcode";
  import { arUcoText } from "$/locale/aruco";
  import { toolRailText } from "$/locale/tool_rail";
  import { layersText } from "$/locale/layers";
  import { propsPanelText } from "$/locale/props_panel";
  import { labelPresetsText } from "$/locale/label_presets";
  import {
    libraryText,
    type ArchiveSubject,
    type LibraryBackupResult,
    type LibraryReplaceResult,
  } from "$/locale/library";
  import {
    startupDefaultSupersededNotice,
    startupNoticeFromDefaultError,
    startupNoticeFromDefaultRead,
    startupNoticeFromFontError,
    startupNoticeFromLinkError,
    startupNoticeText,
    startupNoticeTexts,
    type StartupNotice,
  } from "$/locale/startup_notice";
  import { replacePromptText, type ReplacePromptKind } from "$/locale/replace_prompt";
  import QRCode, { LabelGroup } from "$/fabric-object/qrcode";
  import PaperTable, { paperTableFontCss } from "$/fabric-object/paper_table";
  import { paperTableOperationReasonText, paperTableText } from "$/locale/paper_table";
  import {
    deletePaperTableColumns,
    deletePaperTableRows,
    insertPaperTableColumn,
    insertPaperTableRow,
    layoutPaperTableCellText,
    mergePaperTableCells,
    paperTableMergedMinFontSize,
    paperTableRectUnion,
    paperTableSelectionRect,
    paperTableSplitMinFontSize,
    splitPaperTableCells,
    type PaperTableCellTextMeasure,
    type PaperTableModel,
    type PaperTableOperationProblem,
    type PaperTableRect,
    type PaperTableSelectionKind,
    type PaperTableTextSource,
  } from "$/utils/paper_table";
  import {
    paperTableCellRegionRect,
    paperTableEditorDragIndex,
    paperTableEditorHit,
    tableActionInModel, tableEditorLabels,
    paperTableHeaderLocalSize,
    paperTableSelectionView,
    type TableAction,
    type TableMenuAction,
    type TableMenuKind,
  } from "$/utils/table_editor";
  import TableCellDialog from "$/components/TableCellDialog.svelte";
  import TableContextMenu from "$/components/TableContextMenu.svelte";
  import TableConfirmDialog from "$/components/TableConfirmDialog.svelte";
  import ToolRail, { type ToolKind } from "$/components/ToolRail.svelte";
  import IconPickerDialog from "$/components/IconPickerDialog.svelte";
  import PropsPanel from "$/components/PropsPanel.svelte";
  import { FileUtils } from "$/utils/file_utils";
  import { decodePaperArt, matchesPaper, PaperFileError, plainPaper, type PaperArt } from "$/utils/preprint";
  import { isPaperFile, readPortableLabel, stockThumbnail } from "$/utils/paper_file";
  import { EditorSelection } from "$/fabric-object/editor_selection";
  import { trackInlineBounds } from "$/utils/font_layout_history";
  import type { FontOffset } from "$/utils/font_layout_position";
  import { CanvasUtils, treeContains, fontChoiceAtEdit, fontObjectIdentity, type FontChoiceEdit } from "$/utils/canvas_utils";
  import {
    CSV_DEFAULT,
    DEFAULT_LABEL_PROPS,
    EDITOR_CANVAS_MARGIN,
    OBJECT_DEFAULTS,
    OBJECT_DEFAULTS_TEXT,
    OBJECT_DEFAULTS_VECTOR,
    OBJECT_SIZE_DEFAULTS,
  } from "$/defaults";
  import { LocalFontCatalog } from "$/utils/local_fonts.svelte";
  import { fontPickerText } from "$/locale/font_picker";
  import { iconPickerText } from "$/locale/icon_picker";
  import { textFieldLabels } from "$/locale/text_fields";
  import { clipboardText } from "$/locale/clipboard";
  import { CLIPBOARD_OBJECT_MIME, markerFromHtml, readCanvasClipboard, type CanvasPaste } from "$/utils/clipboard_paste";
  import { canvasMenuText } from "$/locale/canvas_menu";
  import { shortcutsDialogText } from "$/locale/shortcuts_dialog";
  import { fontsDialogText } from "$/locale/fonts_dialog";
  import { dataDialogText } from "$/locale/data_dialog";
  import { formatPrinterIdentity } from "$/utils/device_info";
  import { deviceInfoDialogText } from "$/locale/device_info";
  import { printerStatusText } from "$/locale/printer_status";
  import { editorDocumentState, editorStatusText } from "$/locale/editor_status";
  import { connectionFailureText, topbarText } from "$/locale/topbar";
  import {
    applyDocumentLanguage,
    htmlLangForLocale,
    interfaceLanguageText,
    interfaceLocaleOptions,
    isInterfaceLocale,
    languageNames,
    localizedLabels,
    readInterfaceLocale,
    saveInterfaceLocale,
    type InterfaceLocale,
  } from "$/locale/interface_language";
  import { printDialogText } from "$/locale/print_dialog";
  import PrintDialog from "$/components/PrintDialog.svelte";
  import SaveDialog from "$/components/SaveDialog.svelte";
  import LibraryDialog from "$/components/LibraryDialog.svelte";
  import DataDialog from "$/components/DataDialog.svelte";
  import FontsDialog from "$/components/FontsDialog.svelte";
  import CanvasContextMenu from "$/components/CanvasContextMenu.svelte";
  import ShortcutsDialog from "$/components/ShortcutsDialog.svelte";
  import AboutDialog from "$/components/AboutDialog.svelte";
  import BrandLogo from "$/components/BrandLogo.svelte";
  import BrowserWarnings from "$/components/BrowserWarnings.svelte";
  import { aboutText } from "$/locale/about";
  import { browserWarningText } from "$/locale/browser_warning";
  import { detectCanvasRead, isInsecureContext, type CanvasReadStatus } from "$/utils/browser_check";
  import DeviceInfoDialog from "$/components/DeviceInfoDialog.svelte";
  import { LocalStoragePersistence, sameArchive, type DeleteLabelResult, type ArchiveTarget, type SaveReceipt, type LoadedLabelTemplate } from "$/utils/persistence";
  import {
    HYBRID_MARKER_KEY,
    ensureHybridStorage,
    getHybridStorageState,
    subscribeHybridChanges,
    subscribeHybridStorageState,
  } from "$/utils/hybrid_storage";
  import type { LibraryWarning } from "$/utils/library_problems";
  import { UndoRedo } from "$/utils/undo_redo";
  import { ExportedLabelTemplateSchema, LabelPropsSchema } from "$/types";
  import type { AutomationProps, ExportedLabelTemplate, LabelProps, PreviewPropsOffset, UserIcon } from "$/types";
  import {
    connect,
    disconnect,
    connectionState,
    connectionSessionRevision,
    printerInfo,
    printerMeta,
    rfidInfo,
    heartbeat,
    singlePaperIssue,
    printLabel,
    printState,
    printStartRevision,
    DEFAULT_PRINT_OPTIONS,
    availableTransports,
    nativeHost,
    connectionType,
    detectTransports,
    connectionError,
    connectionFailure,
    firmwareUpdate,
    clearFirmwareUpdate,
    recoverConnection,
  } from "$/printer";
  import type { FabricJson } from "$/types";
  import { csvData, fontLoadErrors, loadedFontFamilies, userFonts } from "$/stores";
  import { automaticLabelType } from "$/utils/label_type";
  import { autoConnectOptions, loadAutomationConfig, nativeConnectOptions } from "$/utils/automation";
  import { cssFontDependencyKeys, fabricFontFamilyCss, fontFaceFamilyKeys, isFontSourceGroups, visitFontDeclarations } from "$/utils/font_family";
  import { BuiltinIconFontError, usesBuiltinIconFont } from "$/icons/material_icons";
  import { USER_FONTS_KEY, fontFamilyKey } from "$/utils/user_font_store";
  import { USER_ICONS_KEY, userIcons } from "$/utils/user_icon_store";
  import { canSelectBatchRows, missingBatchColumns, parseBatchCsv, printSequence } from "$/utils/batch_data";
  import {
    assertUserFontsLoadable,
    availableFontKeys,
    DocumentFontChoices,
    documentFontResolver,
    groupedFontFallbacksDiffer,
    recoverLegacyCanvasFonts,
    fontBindingProfile,
    type FontBindingProfile,
    fontDependenciesUsedByCanvas,
    fontsUsedByCanvas,
    failedEmbeddedFonts,
    fontLoadFailureDetail,
    missingFontFamilies as findMissingFontFamilies,
    syncUserFonts,
  } from "$/utils/font_utils";
  import { isObjectLocked, restoreObjectLock, setObjectLocked, type LayerObject } from "$/utils/layer_utils";
  import {
    alignActiveSelection, alignObjectToBounds, distributeActiveSelection, distributionAvailability, quickArrange, containsLockedObject,
    moveSelectionInStack, transformSelection,
    type StackMove, type SelectionTransform, type SelectionAlignment, type SelectionDistribution,
  } from "$/utils/selection_utils";
  import EditToolbar from "$/components/EditToolbar.svelte";
  import { mountHeaderMenu } from "$/utils/header_menu";
  import {
    ImportFileError,
    MAX_TEMPLATE_FILE_BYTES,
    fabricCanvasValidationError,
    labelRasterError,
  } from "$/utils/import_safety";
  import {
    LibraryProblemError,
    embeddedFontSchemaFailure,
    isStorageQuotaError,
    libraryImportProblemFrom,
    libraryProblemDetail,
    libraryProblemFrom,
    type LibraryProblem,
  } from "$/utils/library_problems";
  import { EmbeddedFontError, embeddedFontFailureFrom } from "$/utils/font_problems";
  import {
    SUPPORTED_IMAGE_TYPES,
    RasterImageImportError,
    dataTransferHasFiles,
    fitRasterImageToLabel,
    imageFilesFromDataTransfer,
    loadRasterImage,
  } from "$/utils/image_import";
  import {
    SVG_IMAGE_TYPE,
    SvgInsertCapacityError,
    SvgVectorImportError,
    alignVectorObjectToFrame,
    fitVectorObjectToLabel,
    isSvgFile,
    loadSvgVector,
    loadSvgVectorFile,
    type VectorFrame,
  } from "$/utils/svg_import";
  import { splitGroupPreservingClip, UngroupCapacityError } from "$/utils/group_clip";
  import { imageImportText, type ImageImportNotice } from "$/locale/image_import";
  import { zplImportText } from "$/locale/zpl_import";
  import { renderZplFirstPage, ZplImportError } from "$/utils/zpl_import";
  import { MAX_FABRIC_STRING_CHARS } from "$/utils/import_safety";
  import { pdfImportText } from "$/locale/pdf_import";
  import { pdfOutputText } from "$/locale/pdf_output";
  import {
    PDF_FILE_TYPE,
    PdfImportError,
    PdfRenderCancelledError,
    loadPdfFirstPageImage,
    type PdfImportNotice,
    type PdfPageSession,
    pdfImportNoticeFromError,
    planPdfPageBatch,
  } from "$/utils/pdf_import";
  import { layoutPdfPagesInLabel } from "$/utils/pdf_page_layout";
  import {
    EMPTY_PDF_OUTPUT_INFO,
    PDF_PAGE_PROPERTY,
    hasPdfPageLayer,
    inspectPdfObjects,
    inspectPdfOutput,
    newPdfPageToken,
    readPdfPageMeta,
    type PdfOutputInfo,
    type PdfPageMeta,
  } from "$/utils/pdf_output";
  import PdfPagesDialog from "$/components/PdfPagesDialog.svelte";
  import { ungroupText } from "$/locale/group_ungroup";
  import { pdfPageActionText, type PdfPageActionNotice } from "$/locale/pdf_page_actions";
  import {

    formatMillimetres,
    isValidDpmm,
    resizedLabelPixels,
  } from "$/utils/label_resolution";
  import { pixelsForPoints } from "$/utils/font_size_pt";
  import type { PaperSizePlan } from "$/utils/paper_size";
  import {
    feedSettings,
    freshBlankLabelFromRoll,
    rotateFlipLabelProps,
    withTailWithinAxis,
    type LabelFlipChoice,
    type FeedEdge,
  } from "$/utils/label_geometry";
  import {
    rotateDraftOffsetByTurns,
    rotateDraftOffsetClockwise,
  } from "$/utils/draft_offset";
  import FeedDirection from "$/components/FeedDirection.svelte";
  import RotationOptions from "$/components/RotationOptions.svelte";
  import NewLabelDialog from "$/components/NewLabelDialog.svelte";
  import { turnPaperContent } from "$/utils/label_content_rotation";
  import { paperRelation, paperScope } from "$/utils/paper_scope";
  import { labelFlipText } from "$/locale/label_flip";
  import LabelFlipDialog from "$/components/LabelFlipDialog.svelte";
  import {
    fingerprintDocument,
    newDocumentState,
    savedWithoutCsvState,
    type SavedCsvState,
  } from "$/utils/document_state";
  import {
    offsetsEqual,
    resolveStoredPreset,
    storedPresetMatchesLabel,
    type NamedPresetRecord,
    type StoredPresetResolution,
  } from "$/utils/named_presets";
  import type { PresetProblem } from "$/utils/preset_problems";

  let canvasEl: HTMLCanvasElement;
  let canvasAreaEl: HTMLElement;
  let canvas = $state<CustomCanvas | undefined>();
  let zoomPercent = $state(100);
  let fitActive = false;
  let preprintFit = false;
  let previousPlainZoom = 1;
  let preprintVisible = $state(true);
  let selection = $state<fabric.FabricObject | null>(null);
  // Never give a locked object to Fabric's selection or editing commands.
  let lockedFocus = $state.raw<fabric.FabricObject[]>([]);
  // Selecting an object opens the narrow-layout property sheet. That reflow
  // moves the canvas under a held pointer and shifts drag coordinates, so the
  // sheet waits until the canvas gesture ends before it changes the layout.
  let canvasGestureActive = $state(false);
  let cancelColumnDrag: (() => void) | undefined;
  // Fabric mutates an ActiveSelection in place when a shift-click adds or
  // removes a member. The instance identity is unchanged, so the property
  // panel needs this counter to refresh the header, geometry and controls.
  let selectionRevision = $state(0);
  let inlineEditing = $state(false);
  let rev = $state(0);
  let undoDisabled = $state(true);
  let redoDisabled = $state(true);
  let labelProps = $state<LabelProps>({
    printDirection: DEFAULT_LABEL_PROPS.printDirection,
    reverseFeed: DEFAULT_LABEL_PROPS.reverseFeed,
    dpmm: DEFAULT_LABEL_PROPS.dpmm,
    size: { ...DEFAULT_LABEL_PROPS.size },
  });
  let paperPreferenceNotice = $state<"paperReadFailed" | "paperWriteFailed" | null>(null);
  // A failed preference write must not undo the employee's edit. Keep the
  // current paper available for another blank label in this tab.
  let unsavedPaperPreference: LabelProps | null = null;
  // Same-draft temporary preview/quick-print offset. It is deliberately not
  // stored in the label, presets, JSON or localStorage; successful document
  // replacement/new/refresh clears it so the new label is read afresh.
  let sessionOffset = $state<PreviewPropsOffset | undefined>(undefined);

  const rememberPaper = () => {
    try {
      LocalStoragePersistence.saveLastLabelProps(plainPaper(labelProps));
      unsavedPaperPreference = null;
      paperPreferenceNotice = null;
    } catch (error) {
      console.warn("Could not remember label paper settings:", error);
      unsavedPaperPreference = plainPaper($state.snapshot(labelProps));
      paperPreferenceNotice = "paperWriteFailed";
    }
  };

  const paperForNewLabel = (fallback: LabelProps): LabelProps => {
    if (fallback.preprint) fallback = freshBlankLabelFromRoll(fallback);
    if (unsavedPaperPreference) return freshBlankLabelFromRoll(unsavedPaperPreference);
    try {
      const stored = LocalStoragePersistence.loadLastLabelProps();
      return stored ? freshBlankLabelFromRoll(stored) : fallback;
    } catch (error) {
      console.warn("Could not read label paper settings:", error);
      paperPreferenceNotice = "paperReadFailed";
      return fallback;
    }
  };

  const refreshStorageStateDisplay = () => {
    storageWarning = LocalStoragePersistence.storageWarning();
    storageUnavailableDetail = LocalStoragePersistence.storageUnavailableDetail();
  };

  let documentTitle = $state("Untitled");
  // The literal "Untitled" is also a valid saved title, so the chip may only
  // show the localized placeholder when no user title was stored.
  let documentTitleIsAutomatic = $state(true);
  let embeddedFontNames = $state.raw<string[]>([]);
  let dirty = $state(false);
  let replacementPrompt = $state<{
    kind: ReplacePromptKind;
    deletion?: LoadedLabelTemplate;
    dateCount?: number;
    subject?: ArchiveSubject;
    nextTitle?: string;
    resolve: (discard: boolean) => void;
  } | null>(null);
  let replacementBusy = $state(false);
  let activeReplacementSource = $state<"library" | "json" | "link" | null>(null);
  let activeReplacementToken = 0;
  let documentEpoch = 0;
  // Reactive mirror of documentEpoch so open dialogs can close at once when
  // the whole document is replaced, New or Clear runs.
  let documentEpochVersion = $state(0);
  // A validated thumbnail for the current unchanged document: either the
  // preview drawn by the most recent successful PDF capacity preflight, or
  // the thumbnail saved in the label that was successfully reopened. The
  // browser can encode the same label at a slightly different length on a
  // later render; a default JSON export that only exceeds the limit because
  // of that drift may reuse the thumbnail associated with its current history
  // snapshot while the snapshot, canvas, document identity, epoch and body
  // fingerprint still match. Only the thumbnail string and the lightweight
  // fingerprint are kept, never the huge JSON.
  type ExportThumbnailRecord = {
    bodyFingerprint: string;
    thumbnailBase64: string;
    documentIdentity: number;
    canvas: CustomCanvas;
  };
  // History owns the serialized snapshot of each state. Associate a validated
  // thumbnail with the exact snapshot it was measured for, so that same
  // surviving document state can reuse it after history moves or a failed
  // replacement without retaining extra history or letting edits, branches or
  // another document borrow it.
  const exportThumbnailsBySnapshot = new WeakMap<FabricJson, ExportThumbnailRecord>();
  const bumpDocumentEpoch = () => {
    documentEpoch++;
    documentEpochVersion++;
  };
  // Incremented only when the whole document is replaced (New or Open), never
  // by an Undo/Redo within the same document. A library write that waits on
  // storage must leave a different document alone, but a same-document Undo
  // still needs its completion to notice the archive now holds other bytes.
  let documentIdentity = 0;
  // Reactive mirror of documentIdentity so an open preview can invalidate its
  // old document at once, while same-document edits and undo/redo keep it.
  let documentIdentityVersion = $state(0);
  const bumpDocumentIdentity = () => {
    documentIdentity++;
    documentIdentityVersion++;
    lateDeleteFailure = undefined;
    lateSaveFailure = undefined;
  };
  // Incremented for every content change that recomputes dirty. A library
  // write awaits storage; this lets the completion accept only the state
  // captured before that wait.
  let documentRevision = 0;
  // Order explicit writes by submission. A newer success owns the baseline
  // even when the earlier write takes longer. Failed requests never own it.
  let saveSequence = 0;
  let savedBaselineVersion = 0;
  let renameRevision = 0;
  let saveSession = 0;
  // Storage completion order can differ from the order the forms were
  // submitted. A successful save only retires retries up to its own form.
  let acceptedForm = { session: 0, title: "" };
  const captureLibrarySave = () => ({
    session: saveSession,
    renameRevision,
    archiveIntent,
    identity: documentIdentity,
    revision: documentRevision,
    baselineVersion: savedBaselineVersion,
  });
  type LibrarySave = ReturnType<typeof captureLibrarySave>;
  const pendingLibraryWrites = new Set<LibrarySave & { targetId: string; sequence: number }>();

  // Undo can return to a clean archive while its confirmed overwrite is still
  // queued. Keep the ordinary dirty marker tied to actual storage, but guard
  // discarding this draft throughout that wait.
  const needsDiscardConfirmation = () => {
    if (dirty || archiveIssue === "unreadable" || (pendingDelete && sameArchive(linkedArchive, pendingDelete))) return true;
    for (const write of pendingLibraryWrites) {
      if (write.identity === documentIdentity && write.sequence > savedBaselineVersion &&
          write.revision !== documentRevision) return true;
    }
    return false;
  };
  let documentIntentToken = 0;
  let linkIntentToken = 0;
  let pendingLinkIntent: { intent: number; hash: string } | null = null;
  let coldStartupFallbackArmed = false;
  let coldStartupDefaultApplied = false;
  let coldStartupDefaultRun: Promise<boolean> | null = null;
  let coldStartupDefaultRunToken = 0;
  let coldStartupDefaultRunIntent = 0;
  let coldStartupDefaultRetryable = false;
  let coldStartupDefaultTerminal = false;
  let currentHashHasLink = false;
  let coldStartupBaseline: ReplacementBaseline | undefined;
  // NiimBlue reads its advanced automation record once at page start. It is
  // not an editor setting and gets no UI; malformed content is inert.
  const automation: AutomationProps | undefined = loadAutomationConfig();
  let automationImmediateHandled = false;
  let automationConnectSeen = false;
  let automationConnectWaiting = $state(false);
  // The print-start revision at the first successful connection. Automation
  // consumes its one shot if an employee print claims the printer after that
  // point, even when the manual task finishes before the document is ready.
  let automationPrintBaseline = $state(0);
  // The startup document decision, not merely the end of its async flow.
  // "none" is the normal starter document when neither a link nor a stored
  // default is configured; "link"/"default" name the document this page load
  // expects. `startupDocumentAdopted` records which one was actually adopted,
  // and `startupDocumentFailed` marks a rejected, superseded or replaced
  // expectation. The advanced automation one shot is consumed on failure, so
  // dismissing the notice or reconnecting later cannot print a document that
  // was never adopted. A manual print of the current document remains.
  let startupDocumentExpectation: "none" | "link" | "default" = "none";
  let startupDocumentAdopted = $state<"link" | "default" | null>(null);
  let startupDocumentFailed = $state(false);
  // True once the initial document flow (starter, optional link/default and
  // its fallback) has finished settling. Automation never prints a document
  // that is still being adopted or replaced.
  let startupDocumentSettled = $state(false);
  const editWaiters: Array<() => void> = [];

  class StaleLinkError extends Error {
    constructor() {
      super("The link intent changed before installation.");
      this.name = "StaleLinkError";
    }
  }
  let promptCancelButton = $state<HTMLButtonElement | undefined>();
  let busyDialogEl = $state<HTMLElement | undefined>();
  let promptReturnFocus: HTMLElement | null = null;
  type HistoryRequest = { pendingEdits: number; fingerprint: string };
  let historyRequest = $state.raw<HistoryRequest | null>(null);
  const historyRestoring = $derived(historyRequest !== null);
  const wakePendingEdits = () => {
    for (const resolve of editWaiters.splice(0)) resolve();
  };
  const cancelHistory = () => {
    historyRequest = null;
    wakePendingEdits();
  };
  const waitForEditorChange = () => new Promise<void>(resolve => editWaiters.push(resolve));

  // Keep an older restore staged until this edit either commits or abandons
  // its input. An edit started before the restore must wait for its outcome.
  const holdHistory = (request: HistoryRequest | null) => {
    if (request) request.pendingEdits++;
    return () => {
      if (!request) return;
      request.pendingEdits--;
      wakePendingEdits();
    };
  };
  // A document field owns its draft until its change handler has run, focus
  // leaves, or Svelte removes the field. Only a committed edit supersedes Undo.
  const documentInputs = new WeakSet<Element>();
  const trackDocumentInput = (input: HTMLInputElement | HTMLTextAreaElement) => {
    documentInputs.add(input);
    let held: HistoryRequest | null = null;
    let release: (() => void) | undefined;
    const finish = () => {
      release?.();
      release = undefined;
      held = null;
    };
    const start = () => {
      if (held === historyRequest) return;
      finish();
      held = historyRequest;
      if (held) release = holdHistory(held);
    };
    // Observe settlement above the field so Svelte runs its delegated change
    // handler first. A focusout also covers leaving without a change event.
    const afterField = (event: Event) => {
      if (event.target === input) finish();
    };
    const parent = input.parentElement!;
    const stopInput = on(input, "input", start);
    const stopChange = on(parent, "change", afterField);
    const stopFocusOut = on(parent, "focusout", afterField);
    return () => {
      documentInputs.delete(input);
      stopInput();
      stopChange();
      stopFocusOut();
      finish();
    };
  };
  const withEditIntent = async (edit: (olderHistory: HistoryRequest | null) => Promise<void>) => {
    const olderHistory = historyRequest;
    const release = holdHistory(olderHistory);
    try {
      await edit(olderHistory);
    } finally {
      release();
    }
  };
  let historyRestoreFailed = $state(false);
  let hasDefaultTemplate = $state(false);
  let startupPreparing = $state(false);
  let startupNotice = $state<StartupNotice | null>(null);
  let storageWarning = $state<LibraryWarning | null>(null);
  let storageUnavailableDetail = $state<string | null>(null);
  let imageNotice = $state<{ errors: ImageImportNotice[] } | null>(null);
  let zplNotice = $state<{ name: string; error: ZplImportError } | null>(null);
  let pdfNotice = $state<PdfImportNotice | null>(null);
  let ungroupNotice = $state("");
  let pdfPageActionNotice = $state<PdfPageActionNotice | null>(null);
  let pasteHint = $state(false);
  let startupDefaultToken = 0;
  let batchEnabled = $state(false);
  let shortcutsOpen = $state(false);
  let contextMenu = $state({ open: false, x: 0, y: 0 });
  type TableSelectionState = {
    table: PaperTable;
    kind: PaperTableSelectionKind;
    anchorRow: number;
    anchorColumn: number;
    focusRow: number;
    focusColumn: number;
  };
  type TableMenuState = {
    open: boolean;
    x: number;
    y: number;
    kind: TableMenuKind;
    table: PaperTable | null;
    cellRow: number;
    cellColumn: number;
  };
  type TableConfirmState =
    | {
        kind: "merge";
        table: PaperTable;
        model: PaperTableModel;
        texts: PaperTableTextSource[];
        epoch: number;
        returnFocus: HTMLElement | null;
      }
    | {
        kind: "delete-rows" | "delete-cols";
        table: PaperTable;
        model: PaperTableModel;
        lost: PaperTableTextSource[];
        epoch: number;
        returnFocus: HTMLElement | null;
      }
    | {
        kind: "error";
        problem: PaperTableOperationProblem;
        epoch: number;
        returnFocus: HTMLElement | null;
      };
  let tableSelection = $state.raw<TableSelectionState | null>(null);
  let tableMenu = $state<TableMenuState>({
    open: false, x: 0, y: 0, kind: "table", table: null, cellRow: 0, cellColumn: 0,
  });
  let tableConfirm = $state.raw<TableConfirmState | null>(null);
  type TableDragState = {
    pointerId: number;
    table: PaperTable;
    mode: "row-header" | "column-header" | "cells";
    startRect: PaperTableRect;
    moved: boolean;
  };
  type TableLongPressState = {
    timer: ReturnType<typeof setTimeout>;
    pointerId: number;
    x: number;
    y: number;
    pressedSelection: TableSelectionState;
  };
  let tableDrag: TableDragState | null = null;
  let tableLongPress: TableLongPressState | null = null;
  let shortcutsReturnFocus: HTMLElement | null = null;
  let shortcutsReturnToCanvas = false;
  // All three entries (tool rail, context-menu action and the "?" key) use the
  // same path: close the menu so the help cannot sit behind it, remember the
  // invoking control and let ShortcutsDialog move focus into the dialog.
  // Canvas entries have no control left to return to: the menu and its items
  // disappear while opening. Return to the editor surface instead so the
  // existing direction-key rule keeps nudging the selection rather than
  // letting a topbar control scroll the covered menu strip.
  const openShortcuts = (opener?: HTMLElement | null) => {
    const fromCanvasMenu = contextMenu.open;
    contextMenu.open = false;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    shortcutsReturnFocus = opener ?? active;
    shortcutsReturnToCanvas = !opener && (fromCanvasMenu || !active?.closest(".topbar"));
    shortcutsOpen = true;
  };
  // Return focus to the still-mounted topbar trigger without moving the page.
  const restoreAuxiliaryFocus = (target: HTMLElement) => {
    target.focus({ preventScroll: true });
  };
  const closeShortcuts = async () => {
    shortcutsOpen = false;
    const target = shortcutsReturnFocus;
    const returnToCanvas = shortcutsReturnToCanvas;
    shortcutsReturnFocus = null;
    shortcutsReturnToCanvas = false;
    await tick(); // The editor must no longer be inert before restoring focus.
    if (target && target !== document.body && target.isConnected) {
      restoreAuxiliaryFocus(target);
      return;
    }
    if (returnToCanvas && canvasAreaEl?.isConnected) {
      canvasAreaEl.focus({ preventScroll: true });
      return;
    }
    // A tool-rail entry stays the return target unless a re-render removed it;
    // the editor surface is the stable fallback.
    canvasAreaEl?.focus({ preventScroll: true });
  };
  let aboutOpen = $state(false);
  let aboutReturnFocus: HTMLElement | null = null;
  const openAbout = (opener?: HTMLElement | null) => {
    aboutReturnFocus = opener ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    aboutOpen = true;
  };
  const closeAbout = async () => {
    aboutOpen = false;
    const target = aboutReturnFocus;
    aboutReturnFocus = null;
    await tick();
    if (target?.isConnected) {
      restoreAuxiliaryFocus(target);
      return;
    }
    canvasAreaEl?.focus({ preventScroll: true });
  };
  let safeAreaVisible = $state(false);
  let smartSnap = $state(true);
  const csvTable = $derived(parseBatchCsv($csvData.data));
  // The panel can still describe unambiguous fields while printing is blocked.
  // Never use this display-only header set to accept or reconcile bindings.
  const duplicateHeaders = $derived(new Set(batchEnabled
    ? csvTable.issues.flatMap(issue => issue.code === "duplicate-header" ? [issue.name] : [])
    : []));
  const batchRowCount = $derived(csvTable.rows.length);
  // Pausing batch printing preserves the source and its real row count.
  const showRowCount = $derived(batchRowCount > 0 && !csvTable.issues.some(issue => issue.code === "field-count"));
  // Both data editors update the document immediately. Only an accepted source may
  // establish legacy bindings when the user commits an unrelated canvas edit.
  const noColumns: ReadonlySet<string> = new Set();
  const noCsvSource = { headers: noColumns, requiresCompleteLabel: false };
  let acceptedCsv = noCsvSource;
  const currentCsvSource = () => ({
    // A selectable subset still needs the same legacy field decisions.
    headers: canSelectBatchRows(csvTable) ? new Set(csvTable.columns) : noColumns,
    requiresCompleteLabel: $csvData.bindingMode === "completeLabel",
  });
  const reconcileBatchColumns = (live: fabric.Canvas, savedVersion?: 1 | 2 | "unversioned") => {
    initializeTemplateColumns(live, savedVersion, acceptedCsv.requiresCompleteLabel);
    const { headers, requiresCompleteLabel } = acceptedCsv;
    if (requiresCompleteLabel && headers.size) {
      // Clear deleted occurrences before checking which columns the edited label needs.
      rememberCanvasColumnBindings(live, noColumns, headers);
      if (missingBatchColumns(live.toJSON() as FabricJson, headers).length) return;
    }
    rememberCanvasColumnBindings(live, headers);
  };
  const rememberBatchColumns = () => {
    if (canvas && !undoRedo.paused) reconcileBatchColumns(canvas);
  };

  const acceptBatchCsv = () => {
    acceptedCsv = batchEnabled ? currentCsvSource() : noCsvSource;
    rememberBatchColumns();
    rev++;
    documentChanged();
  };
  // Serialize each document revision at most once, and derive the paper-scoped
  // snapshot only when a print/save/export path asks for it. Pointer moves and
  // drags do not advance rev, so they never trigger a full canvas serialization.
  let snapshotCache:
    | { rev: number; canvas: CustomCanvas; label: LabelProps; raw: FabricJson; scoped?: FabricJson }
    | undefined;
  const snapshotEntry = () => {
    if (!canvas) return undefined;
    if (
      !snapshotCache ||
      snapshotCache.rev !== rev ||
      snapshotCache.canvas !== canvas ||
      snapshotCache.label !== labelProps
    ) {
      snapshotCache = {
        rev,
        canvas,
        label: labelProps,
        raw: CanvasUtils.serializeCanvas(canvas),
      };
    }
    return snapshotCache;
  };
  const getCanvasJson = (): FabricJson => {
    const entry = snapshotEntry();
    return entry ? entry.raw : CanvasUtils.serializeCanvas(canvas!);
  };
  const getPrintCanvasJson = (): FabricJson => {
    const entry = snapshotEntry();
    if (!entry) return paperScope(CanvasUtils.serializeCanvas(canvas!), labelProps);
    entry.scoped ??= paperScope(entry.raw, labelProps);
    return entry.scoped;
  };
  const hasOutsidePaper = $derived.by(() => {
    void rev;
    if (!canvas) return false;
    return getPrintCanvasJson() !== getCanvasJson();
  });
  const localFonts = new LocalFontCatalog();
  const availableFonts = $derived(availableFontKeys($loadedFontFamilies, localFonts.confirmed));
  const missingFontFamilies = $derived.by(() => {
    void rev;
    return canvas ? findMissingFontFamilies(getCanvasJson(), availableFonts) : [];
  });
  const printMissingFontFamilies = $derived.by(() => {
    void rev;
    return canvas ? findMissingFontFamilies(getPrintCanvasJson(), availableFonts) : [];
  });
  const usedCustomFonts = $derived.by(() => {
    void rev;
    return canvas ? fontsUsedByCanvas(getCanvasJson(), $userFonts, embeddedFontNames) : [];
  });
  const templateUsedCustomFonts = $derived.by(() => {
    void rev;
    return canvas ? fontsUsedByCanvas(getPrintCanvasJson(), $userFonts, embeddedFontNames) : [];
  });

  // Breakpoint below which the editor switches to the stacked mobile layout.
  // Keep in sync with the @media rules in this file and the panel components.
  const isNarrowViewport = () => window.matchMedia("(max-width: 768px)").matches;

  const undoRedo = new UndoRedo();
  let selectionBeforeClear: Set<symbol> | undefined;
  const fontResolver = $derived(documentFontResolver($userFonts, embeddedFontNames));
  let fontChoices = new DocumentFontChoices();
  const fontsForDeclarations = (keys: Set<string>, embeddedNames: readonly string[] = []) => {
    const embedded = new Set(embeddedNames.map(fontFamilyKey));
    return $userFonts.filter(font =>
      embedded.has(fontFamilyKey(font.family)) || fontFaceFamilyKeys(font.family).some(key => keys.has(key))
    );
  };

  // Keep the declaration verbatim. Its ordered storage IDs use the same keys
  // as the resolver, even when the file and installed records differ in case.
  const fontSourceKey = (raw: unknown, sources: unknown) => {
    if (!Array.isArray(sources) || sources[0] !== raw) return "null";
    const ids = sources.slice(1).filter((id): id is string => typeof id === "string").map(fontFamilyKey);
    const groups = sources.at(-1);
    if (isFontSourceGroups(groups)) {
      return JSON.stringify([raw, ...ids, { byFamily: groups.byFamily.map(([key, ...names]) => [key, ...names.map(fontFamilyKey)]) }]);
    }
    return ids.length ? JSON.stringify([raw, ...ids]) : "null";
  };
  // Undo restores the edit identity, or the original object for an unedited
  // declaration. Keep each observed source with the choice that produced it.
  type FontOwners = (string | undefined)[];
  type FontObservation = { latest: FontOwners; known: Set<string>[]; releasedSource?: string };
  const fontObservations = new WeakMap<object, Map<string, FontObservation>>();
  const recordFontOwners = (identity: object, key: string, owners: FontOwners, releasedSource?: string) => {
    if (!owners.some(id => id !== undefined)) return;
    let entries = fontObservations.get(identity);
    if (!entries) {
      entries = new Map();
      fontObservations.set(identity, entries);
    }
    const known = entries.get(key)?.known ?? owners.map(() => new Set<string>());
    owners.forEach((id, i) => { if (id !== undefined) known[i].add(id); });
    entries.set(key, { latest: owners, known, releasedSource });
  };
  const activeFontOwners = (raw: string, css: string, sources: unknown = undefined, resolver = fontResolver) =>
    cssFontDependencyKeys(css).map((key, _, keys) => {
      const owner = resolver.resolve(raw, [key], sources, keys).owners[0];
      return owner && fontFamilyKey(owner.family);
    });
  const implicitObservation = (identity: object | undefined, raw: string) =>
    identity && fontObservations.get(identity)?.get(JSON.stringify(raw));
  const differentOwners = (before: FontOwners, after: FontOwners) =>
    before.some((id, i) => id !== undefined && after[i] !== undefined && id !== after[i]);
  const hasAlternativeOwner = (observed: FontObservation, selection: FontOwners) =>
    selection.some((id, i) => id !== undefined && observed.known[i]?.size &&
      (observed.known[i].size > 1 || !observed.known[i].has(id)));
  const sameFontChoice = (object: fabric.FabricObject, raw: string, css: string, before: unknown, after?: string[]) => {
    if (fontSourceKey(raw, before) === fontSourceKey(raw, after)) return true;
    if (!fontResolver.sameActiveSources(raw, css, before, after) ||
        fontChoices.identity(raw, css, before, fontResolver) !== fontChoices.identity(raw, css, after, fontResolver)) return false;
    if (!after) {
      // Reopening an implicit declaration uses the available fallback. A
      // missing explicit ID still belongs to the file, even with no fallback.
      const reopened = new DocumentFontChoices();
      const pinned = reopened.sourceIds(raw, css, before, fontResolver);
      const implicit = reopened.sourceIds(raw, css, undefined, fontResolver);
      const keys = cssFontDependencyKeys(css);
      // An absent literal family still names itself in the fallback list.
      return pinned.every((id, i) => id === implicit[i] || (implicit[i] === undefined && id === keys[i]));
    }
    // A prior release may already have used A even when only B is installed
    // at the time of this explicit pick. Keep that evidence object-local.
    const release = fontChoiceAtEdit.get(object)?.get(raw)?.release;
    const observed = implicitObservation(release ?? fontObjectIdentity(object), raw);
    if (!observed) return true;
    const selected = activeFontOwners(raw, css, after);
    return !hasAlternativeOwner(observed, selected);
  };
  const applyFontSources = (targets: fabric.FabricObject[], raw: string, css: string, requested?: string[]) => {
    const changed = targets.filter(object => object.get("fontFamily") !== raw ||
      !sameFontChoice(object, raw, css, object.get("labelDeskFontSources"), requested));
    if (!changed.length) return false;
    const profilesByCss = new Map<string, FontBindingProfile | undefined>();
    const profileFor = (declaration: string) => {
      if (!profilesByCss.has(declaration)) {
        const fonts = fontsForDeclarations(new Set(cssFontDependencyKeys(declaration)));
        profilesByCss.set(declaration, fonts.length > 1 ? fontBindingProfile(fonts) : undefined);
      }
      return profilesByCss.get(declaration);
    };
    const profile = profileFor(css);
    for (const object of changed) {
      const history = new Map(fontChoiceAtEdit.get(object));
      const owner = fontObjectIdentity(object);
      const previous = object.get("fontFamily");
      const previousSource = fontSourceKey(previous, object.get("labelDeskFontSources"));
      if (typeof previous === "string" && previous !== raw) {
        // Park the binding while another family is being tried. This profile
        // only matters if the employee returns with a different source.
        const previousEdit = history.get(previous);
        const onLeave = profileFor(fabricFontFamilyCss(previous));
        const previousChoice = previousEdit?.release ?? owner;
        const savedImplicit = implicitObservation(previousChoice, previous);
        if (onLeave || previousEdit || previousSource !== "null" || savedImplicit) {
          const ownersOnLeave = previousEdit?.release || savedImplicit ? activeFontOwners(previous, fabricFontFamilyCss(previous)) : undefined;
          history.set(previous, { ...previousEdit, sourceKey: previousSource, onLeave, ownersOnLeave });
        }
      }
      const prior = history.get(raw);
      const priorSource = previous === raw ? previousSource : prior?.sourceKey ?? "null";
      // Returning from a trial with the same competing fonts should retain
      // the implicit declaration when directly reapplying B would be a no-op.
      const resumeImplicit = previous !== raw && priorSource === "null" && prior?.onLeave &&
        JSON.stringify(prior.onLeave) === JSON.stringify(profile) &&
        sameFontChoice(object, raw, css, undefined, requested);
      const sources = resumeImplicit ? undefined : requested;
      const selected = fontSourceKey(raw, sources);
      const sameSource = selected === priorSource;
      const profiles = new Map(sameSource ? prior?.profiles : undefined);
      if (!sameSource && prior?.onLeave) profiles.set(JSON.stringify(prior.onLeave), prior.onLeave);
      if (profile && (!sameSource || (sources && !fontResolver.sameActiveSources(raw, css, undefined, sources)))) {
        profiles.set(JSON.stringify(profile), profile);
      }
      // Returning consumes the parked profile. History snapshots keep the
      // previous map, so Undo restores the evidence of that particular edit.
      if (profiles.size || sources || !sameSource || prior?.release) {
        const edit: FontChoiceEdit = { sourceKey: selected, profiles };
        if (sources) {
          if (sameSource) {
            edit.pin = prior?.pin;
            edit.restoredFrom = prior?.restoredFrom;
            edit.implicitAtPin = prior?.implicitAtPin;
          } else {
            edit.pin = {};
            const after = activeFontOwners(raw, css, sources);
            recordFontOwners(edit.pin, selected, after);
            const before = previous === raw ? activeFontOwners(raw, css) : prior?.ownersOnLeave;
            if (priorSource === "null") {
              const previousChoice = prior?.release ?? owner;
              const observed = implicitObservation(previousChoice, raw);
              if (observed && hasAlternativeOwner(observed, after)) edit.implicitAtPin = previousChoice;
              if (before && differentOwners(before, after) && prior?.release?.sourceKey === selected) {
                edit.restoredFrom = prior.release;
              }
            }
          }
        } else if (sameSource) {
          edit.release = prior?.release;
        } else {
          const saved = owner && cleanContent?.pinnedByObject.get(owner)?.get(raw);
          edit.release = { sourceKey: priorSource, pin: prior?.pin ?? priorSource,
            savedPin: saved?.key === priorSource ? saved.identity : undefined };
        }
        history.set(raw, edit);
      } else {
        history.delete(raw);
      }
      fontChoiceAtEdit.set(object, history);
      object.set("labelDeskFontSources", sources);
    }
    return true;
  };
  type FontDeclaration = { raw: string; css: string; sources: unknown; owner?: object; atEdit?: FontChoiceEdit };
  type SavedFontPin = { key: string; identity: object | string };
  function comparableProfiles(from: FontDeclaration, to: FontDeclaration, savedPin?: SavedFontPin) {
    const edit = from.atEdit;
    const release = edit?.release;
    if (release && release !== to.atEdit?.restoredFrom) {
      const pin = to.atEdit?.pin ?? fontSourceKey(to.raw, to.sources);
      const matches = (id: object | string) => release.pin === id || release.savedPin === id;
      if (!matches(pin) && !(savedPin && matches(savedPin.identity))) return [];
    }
    return edit?.profiles ?? [];
  }
  function observedFontBindingChanged(current: FontDeclaration, saved: FontDeclaration): boolean {
    const owner = current.owner;
    if (!owner || owner !== saved.owner || current.raw !== saved.raw) return false;
    const currentKey = fontSourceKey(current.raw, current.sources);
    const savedKey = fontSourceKey(saved.raw, saved.sources);
    const currentImplicit = currentKey === "null";
    if (currentImplicit === (savedKey === "null")) return false;

    // The implicit file may have used A when B was missing, and the explicit
    // choice B when A was missing. Replaying either registry loses that fact.
    const implicit = currentImplicit ? current : saved;
    const explicit = currentImplicit ? saved : current;
    const explicitKey = currentImplicit ? savedKey : currentKey;
    const selected = fontObservations.get(explicit.atEdit?.pin ?? owner)?.get(explicitKey);
    if (!selected) return false;
    // Undo can restore a release after more than one real save. Compare the
    // observed owners for each CSS family, including the evidence which made
    // the explicit pick an edit when the baseline had no source hint.
    for (const identity of [implicit.atEdit?.release ?? owner, explicit.atEdit?.implicitAtPin]) {
      const observed = implicitObservation(identity, implicit.raw);
      if (!observed || (observed.releasedSource && observed.releasedSource !== explicitKey)) continue;
      if (hasAlternativeOwner(observed, selected.latest)) return true;
    }
    return false;
  }
  let cleanContent: ReturnType<typeof savedContentState> | undefined;

  const documentFingerprint = (
    mode: "file" | "content" = "file", state?: SavedCsvState, savedCanvas?: FabricJson,
    declarations?: FontDeclaration[],
  ): string => {
    if (!canvas) return "";
    const snapshot = CanvasUtils.serializeCanvas(canvas, mode, savedCanvas, savedCanvas ? undoRedo.currentCanvas : undefined);
    if (declarations) {
      // Compare source identities separately on saved-content checks. History
      // and replacement guards still carry the exact original declarations.
      visitFontDeclarations(snapshot.objects, (raw, css, style) => {
        declarations.push({ raw, css, sources: style.labelDeskFontSources, owner: fontObjectIdentity(style), atEdit: fontChoiceAtEdit.get(style)?.get(raw) });
        delete style.labelDeskFontSources;
      });
    }
    // Explicit titles (including "Untitled") are content. The localized
    // automatic name is presentation only and must survive a locale change.
    const title = documentTitleIsAutomatic ? null : documentTitle;
    return JSON.stringify(title) + fingerprintDocument(snapshot, LabelPropsSchema.parse(labelProps), state ?? { batchEnabled, csv: $csvData });
  };

  const captureContent = (state?: SavedCsvState, savedCanvas?: FabricJson) => {
    const declarations: FontDeclaration[] = [];
    const fingerprint = documentFingerprint("content", state, savedCanvas, declarations);
    return { fingerprint, declarations };
  };

  // Clean baseline for a template save that excludes off-paper objects or
  // group children. Applying paperScope to the live content snapshot keeps
  // surviving nodes (and their font/history identities) while leaving the
  // excluded parts out of the saved baseline, so the draft correctly stays
  // dirty until those parts are actually saved or removed.
  const captureScopedContent = (state?: SavedCsvState, reference?: FabricJson) => {
    if (!canvas) return { fingerprint: "", declarations: [] as FontDeclaration[] };
    const declarations: FontDeclaration[] = [];
    const snapshot = CanvasUtils.serializeCanvas(
      canvas, "content", reference, reference ? undoRedo.currentCanvas : undefined,
    );
    const scoped = paperScope(snapshot, labelProps);
    visitFontDeclarations(scoped.objects, (raw, css, style) => {
      declarations.push({
        raw,
        css,
        sources: style.labelDeskFontSources,
        owner: fontObjectIdentity(style),
        atEdit: fontChoiceAtEdit.get(style)?.get(raw),
      });
      delete style.labelDeskFontSources;
    });
    const title = documentTitleIsAutomatic ? null : documentTitle;
    const fingerprint = JSON.stringify(title) +
      fingerprintDocument(scoped, LabelPropsSchema.parse(labelProps), state ?? { batchEnabled, csv: $csvData });
    return { fingerprint, declarations };
  };

  const savedContentState = (
    content: ReturnType<typeof captureContent>, savedFontNames: readonly string[] = [], savedCanvas?: FabricJson,
    previousPins?: ReadonlyMap<object, ReadonlyMap<string, SavedFontPin>>,
  ) => {
    const savedChoices = new DocumentFontChoices(savedFontNames);
    // The exporter can disambiguate individual objects on its file copy.
    const fileSources: unknown[] = [];
    if (savedCanvas) visitFontDeclarations(savedCanvas.objects, (_raw, _css, style, count) => {
      // The compact file can share one declaration across several characters.
      for (let i = 0; i < count; i++) fileSources.push(style.labelDeskFontSources);
    });
    // Keep the local order of all records that can supply these declarations.
    // A later Undo may restore an implicit source while both aliases are absent.
    const keys = new Set(content.declarations.flatMap(({ css }) => cssFontDependencyKeys(css)));
    const referenced = fontsForDeclarations(keys, savedFontNames);
    const savedFallback = content.declarations.map(({ raw, css, sources }, i) => {
      const fileSource = fileSources[i] ?? sources;
      const saved = savedChoices.identity(raw, css, fileSource, fontResolver);
      return saved !== fontChoices.identity(raw, css, sources, fontResolver) ||
        groupedFontFallbacksDiffer(raw, css, sources, fileSource);
    });
    const atSave = documentFontResolver(referenced, embeddedFontNames);
    const fileAtSave = documentFontResolver(referenced, savedFontNames);
    const pinnedByObject = new Map<object, ReadonlyMap<string, SavedFontPin>>();
    for (const [index, { owner, raw, css, sources, atEdit }] of content.declarations.entries()) {
      const fileSource = fileSources[index] ?? sources;
      const owners = activeFontOwners(raw, css, fileSource, fileAtSave);
      if (!owner) continue;
      const pins = new Map(previousPins?.get(owner));
      const key = fontSourceKey(raw, sources);
      if (key === "null") {
        // An opened file can supply the observed owners without encoding a pin.
        if (savedCanvas || (owners.length && owners.every(id =>
          id !== undefined && fileAtSave.embedded.has(fileAtSave.installed.get(id)!)))) {
          recordFontOwners(atEdit?.release ?? owner, JSON.stringify(raw), owners);
        }
      } else if (fontSourceKey(raw, fileSource) === key) {
        // A file can request B while embedding its temporary fallback A.
        // Use the same source identities as reopening the saved declaration.
        const ids = savedChoices.sourceIds(raw, css, fileSource, fileAtSave);
        if (fontSourceKey(raw, [raw, ...ids]) === key) recordFontOwners(atEdit?.pin ?? owner, key, ids);
      }
      // Saving Arial while trying it does not change the last binding saved
      // for B. Saving B implicitly does end that explicit binding's history.
      if (key === "null") pins.delete(raw);
      else if (pins.get(raw)?.key !== key) pins.set(raw, { key, identity: atEdit?.pin ?? key });
      if (pins.size) pinnedByObject.set(owner, pins);
    }
    return { ...content, pinnedByObject, savedFontNames, fileSources, savedChoices, savedFallback, referenced, atSave, fileAtSave };
  };

  // Keep a proven portable difference with the object's history. Removing
  // the fonts, or saving again with only one present, cannot make the two
  // source declarations identical in a receiver that still has both.
  const distinctFontPins = new WeakMap<object, Set<string>>();
  const contentChanged = (fonts = $userFonts, resolver = fontResolver) => {
    const current = captureContent();
    // A release made while its fonts are absent can first resolve on a later
    // font update. Keep the first distinct source with that history entry,
    // even if another change already makes the document dirty.
    for (const { raw, css, sources, owner, atEdit } of current.declarations) {
      const pin = fontSourceKey(raw, sources);
      if (owner && pin !== "null" && !distinctFontPins.get(owner)?.has(pin) && resolver.distinguishesSources(raw, css, sources)) {
        const pins = distinctFontPins.get(owner) ?? new Set<string>();
        pins.add(pin);
        distinctFontPins.set(owner, pins);
      }
      const release = atEdit?.release;
      if (!release || fontObservations.has(release)) continue;
      // Compare the same CSS family in each declaration. A missing member of
      // a fallback list alone says nothing about the remaining sources.
      const choices = new DocumentFontChoices();
      const active = choices.sourceIds(raw, css, undefined, resolver);
      const pinned = choices.sourceIds(raw, css, JSON.parse(release.sourceKey), resolver);
      if (active.some((id, i) => id !== undefined && id !== pinned[i])) {
        recordFontOwners(release, JSON.stringify(raw), active, release.sourceKey);
      }
    }
    const saved = cleanContent;
    if (!saved || current.fingerprint !== saved.fingerprint || current.declarations.length !== saved.declarations.length) return true;
    let savedResolver: typeof resolver | undefined;
    let restoredBindings: { live: typeof resolver; file: typeof resolver } | undefined;
    return current.declarations.some((declaration, i) => {
      const { raw, css, sources } = declaration;
      const baseline = saved.declarations[i];
      const original = baseline.sources;
      const sameDeclaration = sources === original || JSON.stringify(original) === JSON.stringify(sources);
      if (sameDeclaration && !saved.savedFallback[i]) return false;
      // Reopening a library label gives its own embedded records priority.
      savedResolver ??= saved.savedFontNames === embeddedFontNames ? resolver : documentFontResolver(fonts, saved.savedFontNames);
      const fileSource = saved.fileSources[i] ?? original;
      if (groupedFontFallbacksDiffer(raw, css, sources, fileSource)) return true;
      const expected = saved.savedChoices.identity(raw, css, fileSource, savedResolver);
      const historical = fontChoices.identity(raw, css, sources, resolver);
      // Embedding can pin the saved file even though the live declaration
      // stayed implicit. Returning to that very pin matches the actual file.
      const pin = fontSourceKey(raw, sources);
      if (sameDeclaration || (pin !== "null" && pin === fontSourceKey(raw, fileSource))) {
        // A save made while the original was missing can match its fallback.
        return expected !== historical && expected !== new DocumentFontChoices().identity(raw, css, sources, resolver);
      }
      if (declaration.owner && declaration.owner === baseline.owner && raw === baseline.raw) {
        const savedPin = fontSourceKey(raw, fileSource);
        if ((pin === "null") !== (savedPin === "null") &&
            distinctFontPins.get(declaration.owner)?.has(pin === "null" ? savedPin : pin)) return true;
      }
      if (expected !== historical || !saved.atSave.sameActiveSources(raw, css, sources, fileSource, saved.fileAtSave.resolve)) return true;
      if (observedFontBindingChanged(declaration, baseline)) return true;
      // Neither saving nor opening necessarily saw the aliases installed
      // during an edit. Undo can put that edit on either side of the comparison.
      const savedPin = declaration.owner && declaration.owner === baseline.owner
        ? saved.pinnedByObject.get(declaration.owner)?.get(raw) : undefined;
      const profiles = new Map([
        ...comparableProfiles(declaration, baseline, savedPin),
        ...comparableProfiles(baseline, declaration),
      ]);
      for (const files of profiles.values()) {
        const live = documentFontResolver(files, embeddedFontNames);
        const file = documentFontResolver(files, saved.savedFontNames);
        if (!live.sameActiveSources(raw, css, sources, fileSource, file.resolve)) return true;
        // Two partially pinned lists may agree here but select different files
        // when the same fonts are installed in a different order.
        if (pin !== "null" && fontSourceKey(raw, fileSource) !== "null" &&
            (live.distinguishesSources(raw, css, fileSource, sources) ||
             live.distinguishesSources(raw, css, sources, fileSource))) return true;
      }
      // Two different declarations can remember the same missing ID. Check
      // whether they actually select the same record when it is available again.
      if (!restoredBindings) {
        const missing = saved.referenced.filter(font => !resolver.installed.has(fontFamilyKey(font.family)));
        const available = fonts.concat(missing);
        restoredBindings = {
          live: missing.length ? documentFontResolver(available, embeddedFontNames) : resolver,
          file: missing.length ? documentFontResolver(available, saved.savedFontNames) : savedResolver,
        };
      }
      return !restoredBindings.live.sameActiveSources(raw, css, sources, fileSource, restoredBindings.file.resolve);
    });
  };

  const captureReplacementBaseline = () => ({
    archiveLoss,
    fingerprint: documentFingerprint("content"),
    localFontRevision: userFonts.localWriteRevision,
    fonts: $userFonts,
  });
  type ReplacementBaseline = ReturnType<typeof captureReplacementBaseline>;

  const replacementBaselineChanged = (baseline: ReplacementBaseline, target?: ExportedLabelTemplate) => {
    if (
      archiveLoss !== baseline.archiveLoss ||
      userFonts.localWriteRevision !== baseline.localFontRevision ||
      documentFingerprint("content") !== baseline.fingerprint
    ) return true;
    if (baseline.fonts === $userFonts) return false;

    // A shared library refresh only conflicts when it changes a font used by
    // the current label, referenced by the target, or about to be installed.
    const references = new Set([
      ...(canvas ? fontDependenciesUsedByCanvas(canvas.toJSON() as FabricJson) : []),
      ...(target ? fontDependenciesUsedByCanvas(target.canvas) : []),
      ...(target?.fonts ?? []).flatMap(font => fontFaceFamilyKeys(font.family)),
    ]);
    const families = new Set<string>();
    for (const font of [...baseline.fonts, ...$userFonts]) {
      const rawKey = fontFamilyKey(font.family);
      if (fontFaceFamilyKeys(font.family).some(key => references.has(key))) families.add(rawKey);
    }
    for (const family of families) {
      const before = baseline.fonts.find(font => fontFamilyKey(font.family) === family);
      const after = $userFonts.find(font => fontFamilyKey(font.family) === family);
      if (
        before?.family !== after?.family ||
        before?.mimeType !== after?.mimeType ||
        before?.gzippedDataB64 !== after?.gzippedDataB64
      ) return true;
    }
    return false;
  };

  const documentChanged = () => {
    if (!canvas) return;
    documentRevision++;
    if (!undoRedo.paused) cancelHistory();
    dirty = contentChanged();
    clearOutdatedSaveNotice();
    if (dirty && coldStartupFallbackArmed && !replacementBusy) {
      coldStartupFallbackArmed = false;
    }
  };

  const markDocumentClean = (
    savedCanvas?: FabricJson, savedCsvState?: SavedCsvState, savedFontNames?: string[],
    scopedReference?: FabricJson,
  ) => {
    if (!canvas) return;
    const content = scopedReference
      ? captureScopedContent(savedCsvState, scopedReference)
      : captureContent(savedCsvState, savedCanvas);
    cleanContent = savedContentState(content, savedFontNames, savedCanvas, cleanContent?.pinnedByObject);
    dirty = contentChanged();
  };

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    // A held key may have reached the saved position from a different
    // history entry. Check the actual content without ending the gesture.
    if (pendingNudge) dirty = contentChanged();
    if (!needsDiscardConfirmation()) return;
    event.preventDefault();
    event.returnValue = "";
  };

  /**
   * Resize the label from millimetres. Only the edited axis is converted, so a
   * rounded display value can never move the untouched axis. Because the
   * document keeps pixels, the opposite millimetre value is only a display
   * result of the current resolution. Undoable.
   */
  const applyLabelSize = (
    axis: "width" | "height" | "both",
    widthMm: number,
    heightMm: number,
  ): { width: number; height: number } | null => {
    if (!canvas || labelProps.preprint) return null;
    const next = resizedLabelPixels(labelProps.size, axis, widthMm, heightMm, labelProps.dpmm);
    if (next === null) return null;
    const { width, height } = next;
    if (width === labelProps.size.width && height === labelProps.size.height) return next;

    labelProps = withTailWithinAxis({ ...labelProps, size: { width, height } });
    canvas.setLabelProps(labelProps);
    canvas.setSafeAreaVisible(safeAreaVisible);
    canvas.setSmartSnap(smartSnap);
    canvas.setLabelSize(width, height);
    rev++;
    commitPaperEdit();
    return next;
  };

  /**
   * Apply a stored named preset: resolve px/mm geometry and all supported
   * label fields, then update geometry + fields in one undo step. Canvas
   * objects, layers, document name and CSV are untouched.
   */
  const applySavedPreset = (
    preset: NamedPresetRecord,
  ): { ok: true } | { ok: false; reason: string; problem: PresetProblem } => {
    if (!canvas) {
      return {
        ok: false,
        reason: "The canvas is not ready.",
        problem: { code: "canvas-not-ready" },
      };
    }
    if (labelProps.preprint) {
      return { ok: false, reason: "Preprinted paper has fixed dimensions.", problem: { code: "fixed-paper" } };
    }
    const resolved: StoredPresetResolution = resolveStoredPreset(preset, preset.offset);
    if (!resolved.ok) return resolved;
    const next = resolved.preset;
    if (storedPresetMatchesLabel(next, labelProps)) {
      sessionOffset = undefined;
      return { ok: true };
    }
    const nextLabel: LabelProps = {
      ...labelProps,
      size: { width: next.width, height: next.height },
      dpmm: next.dpmm,
      printDirection: next.printDirection,
      shape: next.shape,
      split: next.split,
      splitParts: next.splitParts,
      tailPos: next.tailPos,
      tailLength: next.tailLength,
      mirror: next.mirror,
    };
    if (next.offset === undefined) delete nextLabel.offset;
    else nextLabel.offset = { ...next.offset };
    if (next.paperTurns) nextLabel.paperTurns = next.paperTurns;
    else delete nextLabel.paperTurns;
    if (next.reverseFeed) nextLabel.reverseFeed = true;
    else delete nextLabel.reverseFeed;
    if (next.mirrorCopyReversed) nextLabel.mirrorCopyReversed = true;
    else delete nextLabel.mirrorCopyReversed;
    labelProps = nextLabel;
    canvas.setLabelProps(labelProps);
    canvas.setLabelSize(next.width, next.height);
    sessionOffset = undefined;
    rev++;
    commitPaperEdit();
    return { ok: true };
  };

  // Device paper dimensions are in roll axes. Keep the design grid and mode.
  const applyDevicePaperSize = (plan: PaperSizePlan): boolean => {
    if (!canvas || $printState !== "idle" || $connectionState !== "connected") return false;
    const top = labelProps.printDirection === "top";
    return applyLabelSize("both", top ? plan.paperWidthMm : plan.paperHeightMm,
      top ? plan.paperHeightMm : plan.paperWidthMm) !== null;
  };

  const applyLabelDpmm = (value?: number): boolean => {
    if (!canvas || (value !== undefined && !isValidDpmm(value))) return false;
    if (value === labelProps.printDpmm) return true;
    if (value !== undefined) {
      const { width, height } = targetPaper(labelProps, value).size;
      if (labelRasterError(width, height)) return false;
    }
    const next = { ...labelProps };
    if (value === undefined) delete next.printDpmm;
    else next.printDpmm = value;
    labelProps = next;
    canvas.setLabelProps(labelProps);
    rev++;
    commitPaperEdit();
    return true;
  };

  /** Update non-dimension label properties (shape, split, mirror, direction). */
  const updateLabelProps = (patch: Partial<LabelProps>): boolean => {
    if (!canvas) return false;
    const changed = Object.entries(patch).some(([key, value]) =>
      key === "offset"
        ? !offsetsEqual(labelProps.offset, value as LabelProps["offset"])
        : labelProps[key as keyof LabelProps] !== value,
    );
    if (!changed) return false;
    const next: LabelProps = { ...labelProps, ...patch };
    if (next.preprint?.cable && patch.mirror !== undefined) {
      // A clockwise quarter turn puts the original upper face on the
      // right, then the bottom. Only whole-face copies need this flag.
      if (patch.mirror === "copy" && (next.paperTurns === 1 || next.paperTurns === 2)) {
        next.mirrorCopyReversed = true;
      } else {
        delete next.mirrorCopyReversed;
      }
    }
    if (!matchesPaper(next)) return false;
    if (next.preprint?.cable && next.mirror && next.mirror !== "none" &&
        canvas.getObjects().some(object => object.labelDeskCablePair)) return false;
    if (Object.prototype.hasOwnProperty.call(patch, "offset") && patch.offset === undefined) {
      delete next.offset;
    }
    labelProps = next;
    canvas.setLabelProps(labelProps);
    canvas.renderAll();
    rev++;
    commitPaperEdit();
    return true;
  };

  const applyLabelOffset = (offset: PreviewPropsOffset | undefined): boolean =>
    updateLabelProps({ offset: offset === undefined ? undefined : { ...offset } });

  const applyLabelDirection = (edge: FeedEdge): boolean => updateLabelProps(feedSettings(edge));

  let rotateTogether = $state(false);
  // A document survives history moves. The async replacement epoch does not.
  let rotatedDocument = $state<number>();
  const rotationOverflow = $derived.by(() => {
    void rev;
    if (!canvas || rotatedDocument !== documentIdentity) return null;
    // Off-paper objects are a temporary staging area, not an error. Only
    // ordinary objects that cross the white paper edge get the clipping hint.
    let crossing = false;
    for (const object of canvas.getObjects()) {
      if (!object.visible) continue;
      if (paperRelation(object.getCoords(), labelProps) === "partial") crossing = true;
    }
    return crossing ? "outsidePaper" : null;
  });

  const fitOpeningPaper = (target: CustomCanvas) => {
    target.openPreprintView();
    preprintFit = true;
  };

  const resizeTurnedPaper = (target: CustomCanvas, paper: LabelProps) => {
    const refit = preprintFit && paper.preprint;
    target.setLabelSize(paper.size.width, paper.size.height);
    if (refit) fitOpeningPaper(target);
  };

  const chooseLabelFlip = (choice: LabelFlipChoice, remember = false): void => {
    if (!canvas || historyRestoring) return;
    const next = rotateFlipLabelProps(labelProps, "cw");
    if (canvas.getActiveObject() instanceof fabric.ActiveSelection) {
      canvas.discardActiveObject();
      selection = null;
    }
    turnPaperContent(canvas, labelProps, choice);
    labelProps = next;
    if (sessionOffset !== undefined) sessionOffset = rotateDraftOffsetClockwise(sessionOffset);
    canvas.setLabelProps(labelProps);
    resizeTurnedPaper(canvas, next);
    rotatedDocument = documentIdentity;
    rev++;
    commitPaperEdit();
    if (remember && choice === "rotate") rotateTogether = true;
    closeFlipDialog();
  };

  const refreshCanvas = () => {
    canvas?.renderAll();
    rev++;
  };

  let pendingNudge: {
    movement: Map<fabric.FabricObject, FontOffset>;
    savedMovement?: Map<fabric.FabricObject, FontOffset>;
    releaseHistory: () => void;
  } | undefined;

  const finishNudge = () => {
    pendingNudge?.releaseHistory();
    pendingNudge = undefined;
  };

  /** Snapshot the current canvas into undo history. No-op while paused (during restore). */
  const commit = () => {
    if (!canvas) return;
    rememberBatchColumns();
    undoRedo.push(canvas, labelProps, selectionBeforeClear, activeNumberStep);
    selectionBeforeClear = undefined;
    finishNudge();
    documentChanged();
  };

  const commitPaperEdit = () => {
    commit();
    rememberPaper();
  };

  /** Commit a started arrow-key series before opening a dialog or command. */
  const flushPendingNudge = () => {
    if (!pendingNudge) return;
    if (pendingNudge.movement.size) commit();
    else {
      // Returning to the starting position may leave a mid-move save behind.
      dirty = contentChanged();
      clearOutdatedSaveNotice();
      finishNudge();
    }
  };

  /** Prop-panel edits mutate objects programmatically (no fabric event), so commit explicitly. */
  const onPropChanged = () => {
    if (historyRequest && historyRequest.fingerprint === documentFingerprint()) return;
    refreshCanvas();
    commit();
  };

  // Fabric accepts programmatic selections even when selectable is false.
  const selectUnlockedLayers = (objects: fabric.FabricObject[]) => {
    if (!canvas) return;
    canvas.discardActiveObject();
    const unlocked = objects.filter(object => !isObjectLocked(object));
    if (unlocked.length === 0) {
      selection = null;
      return;
    }
    const active = unlocked.length === 1 ? unlocked[0] : new EditorSelection(unlocked, { canvas });
    canvas.setActiveObject(active);
    selection = active;
  };

  const restoreActiveObjects = (indices: number[]) => {
    if (!canvas) return;
    const stack = canvas.getObjects();
    selectUnlockedLayers(indices.map(index => stack[index]).filter(Boolean));
  };

  const runHistory = async (direction: "undo" | "redo") => {
    if (!canvas || historyRestoring || replacementBusy) return;
    flushPendingNudge();
    if (direction === "undo" ? undoDisabled : redoDisabled) return;
    cancelStartupDefault();
    const request = { pendingEdits: 0, fingerprint: documentFingerprint() };
    historyRequest = request;
    historyRestoreFailed = false;
    try {
      if (direction === "undo") await undoRedo.undo();
      else await undoRedo.redo();
    } catch (error) {
      if (historyRequest !== request) return;
      console.error(`History ${direction} failed:`, error);
      historyRestoreFailed = true;
    } finally {
      if (historyRequest === request) cancelHistory();
    }
  };

  const undo = () => void runHistory("undo");
  const redo = () => void runHistory("redo");

  const pickRasterFile = async (): Promise<File | null> => {
    const fileList = await FileUtils.pickFileAsync(SUPPORTED_IMAGE_TYPES.join(","), false);
    return fileList[0] ?? null;
  };

  /** The toolbar insert picker accepts the raster formats plus local SVG. */
  const pickInsertFile = async (): Promise<File | null> => {
    const fileList = await FileUtils.pickFileAsync(
      [...SUPPORTED_IMAGE_TYPES, SVG_IMAGE_TYPE, ".svg"].join(","),
      false,
    );
    return fileList[0] ?? null;
  };

  const pickPdfFile = async (): Promise<File | null> => {
    const fileList = await FileUtils.pickFileAsync(`${PDF_FILE_TYPE},.pdf`, false);
    return fileList[0] ?? null;
  };

  type ImageImportError = RasterImageImportError | SvgVectorImportError;
  type LoadedImage = { object: fabric.FabricObject; vectorFrame?: VectorFrame };

  const reportImageErrors = (errors: ImageImportError[]) => {
    if (errors.length === 0) return;
    imageNotice = { errors: errors.map(error => ({ code: error.code, fileName: error.fileName })) };
  };

  /** Decode local raster files independently so one bad selection never drops the others. */
  const loadRasterImages = async (files: File[], context: string): Promise<fabric.FabricImage[]> => {
    imageNotice = null;
    const images: fabric.FabricImage[] = [];
    const errors: ImageImportError[] = [];
    for (const file of files) {
      try {
        images.push(await loadRasterImage(file));
      } catch (error) {
        console.error(`${context}:`, error, error instanceof RasterImageImportError ? error.cause : undefined);
        if (error instanceof RasterImageImportError) errors.push(error);
      }
    }
    reportImageErrors(errors);
    return images;
  };

  /** Decode local raster and SVG files in their transfer order. */
  const loadImageFiles = async (files: File[], context: string): Promise<LoadedImage[]> => {
    imageNotice = null;
    const images: LoadedImage[] = [];
    const errors: ImageImportError[] = [];
    for (const file of files) {
      try {
        if (isSvgFile(file)) {
          const vector = await loadSvgVectorFile(file);
          images.push({ object: vector.object, vectorFrame: vector.frame });
        } else {
          images.push({ object: await loadRasterImage(file) });
        }
      } catch (error) {
        console.error(`${context}:`, error,
          error instanceof RasterImageImportError || error instanceof SvgVectorImportError ? error.cause : undefined);
        if (error instanceof RasterImageImportError || error instanceof SvgVectorImportError) errors.push(error);
      }
    }
    reportImageErrors(errors);
    return images;
  };

  /**
   * Pin PDF page rasters to their final document placement without requiring
   * them to be attached to the live canvas yet. A single page keeps its
   * natural 1:1 size at (0,0); multiple pages are proportionally tiled inside
   * the label with margins, gaps and source order.
   */
  const positionPdfRasterImages = (
    images: readonly fabric.FabricImage[],
    placement: "natural" | "pdf-grid",
  ) => {
    const pagePlacements = placement === "pdf-grid"
      ? layoutPdfPagesInLabel(
        images.map(raster => ({ width: raster.width ?? 0, height: raster.height ?? 0 })),
        labelProps.size.width,
        labelProps.size.height,
      )
      : [];
    images.forEach((raster, index) => {
      const pagePlacement = placement === "pdf-grid"
        ? pagePlacements[index]
        : { left: 0, top: 0, scaleX: 1, scaleY: 1 };
      raster.set({
        originX: "left",
        originY: "top",
        left: pagePlacement.left,
        top: pagePlacement.top,
        scaleX: pagePlacement.scaleX,
        scaleY: pagePlacement.scaleY,
      });
    });
  };

  /**
   * Apply one drop/paste/pick as a single undo step. The epoch check keeps a
   * decode that finishes after New, Clear or a document replacement from
   * touching the newer label.
   *
   * Ordinary raster files keep the existing contained, centered fit. A single
   * rendered PDF page and a multi-page selection use the placement rules in
   * `positionPdfRasterImages`.
   */
  const insertImages = async (
    images: LoadedImage[],
    olderHistory: HistoryRequest | null,
    commandEpoch: number,
    placement: "contained" | "natural" | "pdf-grid" = "contained",
    cancelled?: () => boolean,
    preflight?: () => void,
    onCommitted?: (snapshot: FabricJson | undefined) => void,
  ): Promise<boolean> => {
    if (images.length === 0) return false;
    return applyWhenDocumentIdle(olderHistory, () => {
      if (!canvas || documentEpoch !== commandEpoch || cancelled?.()) {
        images.forEach(image => image.object.dispose());
        return false;
      }
      // Runs after every stale/cancel check and before the first live canvas
      // change, selection loss or history commit. A rejection here leaves the
      // draft and both history branches untouched.
      preflight?.();
      canvas.discardActiveObject();
      if (placement === "natural" || placement === "pdf-grid") {
        positionPdfRasterImages(
          images.filter(image => !image.vectorFrame).map(image => image.object as fabric.FabricImage),
          placement,
        );
      }
      for (const image of images) {
        if (image.vectorFrame) {
          fitVectorObjectToLabel(image.object, image.vectorFrame, labelProps.size.width, labelProps.size.height);
          canvas.add(image.object);
          canvas.centerObject(image.object);
          alignVectorObjectToFrame(image.object, image.vectorFrame);
        } else {
          const raster = image.object as fabric.FabricImage;
          if (placement === "contained") {
            fitRasterImageToLabel(raster, labelProps.size.width, labelProps.size.height);
          }
          canvas.add(raster);
          if (placement === "contained") canvas.centerObject(raster);
        }
      }
      // Insert every file before assembling the multi-selection, so grouping or
      // moving the selection preserves the product geometry.
      // File order is preserved in the layer stack; the later file stays on top.
      selectUnlockedLayers(images.map(image => image.object));
      refreshCanvas();
      const previousSnapshot = undoRedo.currentCanvas;
      commit();
      const committedSnapshot = undoRedo.currentCanvas;
      // A paused history must never associate a preflight thumbnail with the
      // snapshot it did not create.
      onCommitted?.(committedSnapshot && committedSnapshot !== previousSnapshot
        ? committedSnapshot
        : undefined);
      return true;
    });
  };

  /**
   * Render and insert the pages selected in the multi-page PDF dialog as one
   * undo step. The batch is planned (page bounds, single-page limits and the
   * cumulative pixel budget) before any full-size canvas is allocated; a
   * failed or cancelled page disposes every partial image and never commits a
   * partial selection.
   */
  const pdfPageOutputError = (
    info: PdfOutputInfo,
    fileName: string,
  ): PdfImportError => {
    const first = info.issues.find(issue => issue.sourcePage !== undefined) ?? info.issues[0];
    return new PdfImportError(
      "page-output",
      fileName,
      `Cannot add paged PDF output while the current label has invalid PDF page layers.`,
      undefined,
      first?.sourcePage,
    );
  };

  /**
   * Add selected PDF pages as logical label pages. Every selected page is
   * embedded as its own image layer with source page metadata behind shared
   * objects. The full label including every new page is preflighted before
   * any history entry is committed; a failure detaches the temporary layers
   * and keeps the original draft, selection and history intact.
   */
  const insertPagedPdfPages = async (
    session: PdfPageSession,
    pages: number[],
    commandEpoch: number,
    signal: AbortSignal,
  ): Promise<void> => {
    if (!canvas || documentEpoch !== commandEpoch) {
      throw new PdfRenderCancelledError("The document changed before the PDF pages were inserted.");
    }
    const earlyInfo = inspectPdfObjects(canvas.getObjects(), { fingerprint: false });
    if (earlyInfo.issues.length > 0) throw pdfPageOutputError(earlyInfo, session.file.name);
    const plan = await planPdfPageBatch(session, pages, labelProps.size.width, { signal });
    if (signal.aborted || documentEpoch !== commandEpoch) {
      throw new PdfRenderCancelledError("The document changed before the PDF pages were inserted.");
    }
    await withEditIntent(async olderHistory => {
      const images: (fabric.FabricImage & { labelDeskPdfPage?: PdfPageMeta })[] = [];
      let handedOff = false;
      let disposed = false;
      const disposeImages = () => {
        if (disposed) return;
        disposed = true;
        images.forEach(image => image.dispose());
      };
      try {
        for (const entry of plan.pages) {
          if (signal.aborted || documentEpoch !== commandEpoch) {
            throw new PdfRenderCancelledError("The PDF page insertion was cancelled.");
          }
          const image = await session.loadPageImage(entry.page, entry.width, { signal }) as
            fabric.FabricImage & { labelDeskPdfPage?: PdfPageMeta };
          images.push(image);
        }
        if (signal.aborted || documentEpoch !== commandEpoch) {
          throw new PdfRenderCancelledError("The PDF page insertion was cancelled.");
        }
        await applyWhenDocumentIdle(olderHistory, () => {
          if (
            !canvas ||
            documentEpoch !== commandEpoch ||
            signal.aborted ||
            !pdfPagesOpen
          ) {
            throw new PdfRenderCancelledError("The PDF page insertion was cancelled.");
          }
          const currentInfo = inspectPdfObjects(canvas.getObjects(), { fingerprint: false });
          if (currentInfo.issues.length > 0) {
            throw pdfPageOutputError(currentInfo, session.file.name);
          }
          const importId = newPdfPageToken();
          const baseOrder = currentInfo.pages.reduce((max, page) => Math.max(max, page.order), 0);
          const metas: PdfPageMeta[] = plan.pages.map((entry, index) => {
            const order = baseOrder + index + 1;
            return {
              version: 1,
              pageId: `${importId}-${order}`,
              sourcePage: entry.page,
              sourcePageCount: session.numPages,
              order,
              fileName: session.file.name,
              importId,
            };
          });
          images.forEach((image, index) => {
            image.labelDeskPdfPage = metas[index];
          });
          positionPdfRasterImages(images, "natural");
          const previousStack = canvas.getObjects();
          const previousActiveIndices = canvas
            .getActiveObjects()
            .map(object => previousStack.indexOf(object))
            .filter(index => index >= 0);
          const previousFilter = pdfActivePage?.pageId ?? null;
          let insertAt = previousStack.findIndex(object => readPdfPageMeta(object) === null);
          if (insertAt < 0) insertAt = previousStack.length;
          canvas.discardActiveObject();
          canvas.insertAt(insertAt, ...images);
          const firstPageId = metas[0].pageId;
          canvas.setPdfActivePageId(firstPageId);
          let preflightThumbnail: { bodyFingerprint: string; thumbnailBase64: string } | undefined;
          try {
            const template = FileUtils.makeExportedLabel(
              canvas,
              labelProps,
              false,
              false,
              embeddedFontNames,
            );
            if (!documentTitleIsAutomatic) template.title = documentTitle;
            FileUtils.assertExportedLabelWithinFileLimit(template);
            if (template.thumbnailBase64 !== undefined) {
              preflightThumbnail = {
                bodyFingerprint: FileUtils.exportedLabelBodyFingerprint(template),
                thumbnailBase64: template.thumbnailBase64,
              };
            }
          } catch (error) {
            canvas.remove(...images);
            canvas.setPdfActivePageId(previousFilter);
            canvas.discardActiveObject();
            if (previousActiveIndices.length) restoreActiveObjects(previousActiveIndices);
            else selection = null;
            canvas.renderAll();
            disposeImages();
            if (error instanceof PdfRenderCancelledError) throw error;
            if (
              error instanceof ImportFileError &&
              error.problem.code === "too-large" &&
              error.problem.maximumBytes === MAX_TEMPLATE_FILE_BYTES
            ) {
              throw new PdfImportError(
                "label-limit",
                session.file.name,
                `Could not add the selected PDF pages to the label JSON: ${error.message}`,
                { cause: error },
              );
            }
            throw new PdfImportError(
              "render",
              session.file.name,
              `Could not prepare the label for the selected PDF pages: ` +
                `${error instanceof Error ? error.message : String(error)}`,
              { cause: error },
            );
          }
          pdfActivePageId = firstPageId;
          selectUnlockedLayers([images[0]]);
          refreshCanvas();
          const previousSnapshot = undoRedo.currentCanvas;
          commit();
          const committedSnapshot = undoRedo.currentCanvas;
          if (
            preflightThumbnail &&
            committedSnapshot &&
            canvas &&
            documentEpoch === commandEpoch &&
            !signal.aborted
          ) {
            exportThumbnailsBySnapshot.set(committedSnapshot, {
              ...preflightThumbnail,
              documentIdentity,
              canvas,
            });
          }
          handedOff = true;
          return true;
        });
      } finally {
        if (!handedOff) disposeImages();
      }
    });
  };

  const insertPdfPages = async (
    session: PdfPageSession,
    pages: number[],
    commandEpoch: number,
    signal: AbortSignal,
    mode: "layers" | "pages" = "layers",
  ): Promise<void> => {
    if (mode === "pages") {
      await insertPagedPdfPages(session, pages, commandEpoch, signal);
      return;
    }
    if (!canvas || documentEpoch !== commandEpoch) {
      throw new PdfRenderCancelledError("The document changed before the PDF pages were inserted.");
    }
    const plan = await planPdfPageBatch(session, pages, labelProps.size.width, { signal });
    if (signal.aborted || documentEpoch !== commandEpoch) {
      throw new PdfRenderCancelledError("The document changed before the PDF pages were inserted.");
    }
    await withEditIntent(async olderHistory => {
      const images: fabric.FabricImage[] = [];
      let handedOff = false;
      let preflightThumbnail: { bodyFingerprint: string; thumbnailBase64: string } | undefined;
      let committedSnapshot: FabricJson | undefined;
      try {
        for (const entry of plan.pages) {
          if (signal.aborted || documentEpoch !== commandEpoch) {
            throw new PdfRenderCancelledError("The PDF page insertion was cancelled.");
          }
          const image = await session.loadPageImage(entry.page, entry.width, { signal });
          images.push(image);
        }
        if (signal.aborted || documentEpoch !== commandEpoch) {
          throw new PdfRenderCancelledError("The PDF page insertion was cancelled.");
        }
        const placement = plan.pages.length > 1 ? "pdf-grid" : "natural";
        handedOff = true;
        const inserted = await insertImages(
          images.map(object => ({ object })),
          olderHistory,
          commandEpoch,
          placement,
          () => signal.aborted || documentEpoch !== commandEpoch || !pdfPagesOpen,
          () => {
            try {
              if (!canvas) {
                throw new PdfRenderCancelledError("The label changed before the PDF pages were inserted.");
              }
              positionPdfRasterImages(images, placement);
              // Measure the exact JSON export of the current draft plus every
              // pending PDF layer and its preview thumbnail, with the same
              // defaults as Export JSON (no CSV/fonts unless selected there)
              // and the same schema/UTF-8 byte check. The pending layers stay
              // detached from the live canvas, selection and history.
              const template = FileUtils.makeExportedLabel(
                canvas,
                labelProps,
                false,
                false,
                embeddedFontNames,
                images,
              );
              if (!documentTitleIsAutomatic) template.title = documentTitle;
              FileUtils.assertExportedLabelWithinFileLimit(template);
              if (template.thumbnailBase64 !== undefined) {
                preflightThumbnail = {
                  bodyFingerprint: FileUtils.exportedLabelBodyFingerprint(template),
                  thumbnailBase64: template.thumbnailBase64,
                };
              }
            } catch (error) {
              images.forEach(image => image.dispose());
              if (error instanceof PdfRenderCancelledError) throw error;
              if (
                error instanceof ImportFileError &&
                error.problem.code === "too-large" &&
                error.problem.maximumBytes === MAX_TEMPLATE_FILE_BYTES
              ) {
                throw new PdfImportError(
                  "label-limit",
                  session.file.name,
                  `Could not add the selected PDF pages to the label JSON: ` +
                    `${error.message}`,
                  { cause: error },
                );
              }
              throw new PdfImportError(
                "render",
                session.file.name,
                `Could not prepare the label for the selected PDF pages: ` +
                  `${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
              );
            }
          },
          snapshot => { committedSnapshot = snapshot; },
        );
        if (!inserted) {
          throw new PdfRenderCancelledError("The PDF page insertion was cancelled.");
        }
        if (
          preflightThumbnail &&
          committedSnapshot &&
          canvas &&
          documentEpoch === commandEpoch &&
          !signal.aborted
        ) {
          const record: ExportThumbnailRecord = {
            ...preflightThumbnail,
            documentIdentity,
            canvas,
          };
          exportThumbnailsBySnapshot.set(committedSnapshot, record);
        }
      } finally {
        if (!handedOff) images.forEach(image => image.dispose());
      }
    });
  };

  const insertImageFiles = (files: File[], context: string): Promise<void> => {
    if (files.length === 0) return Promise.resolve();
    return withEditIntent(async olderHistory => {
      const commandEpoch = documentEpoch;
      const images = await loadImageFiles(files, context);
      await insertImages(images, olderHistory, commandEpoch);
    }).catch(error => console.error(`${context} failed:`, error));
  };

  const addToCanvas = (obj: fabric.FabricObject, center = true) => {
    if (!canvas) return;
    canvas.add(obj);
    if (center) canvas.centerObject(obj);
    canvas.setActiveObject(obj);
    refreshCanvas();
    commit();
  };

  /** Built-in and user SVGs use the same validated, undoable vector insertion. */
  const insertIcon = async (icon: UserIcon): Promise<void> => {
    await withEditIntent(async olderHistory => {
      const commandEpoch = documentEpoch;
      const loaded = await loadSvgVector(icon.data, icon.name);
      let inserted = false;
      try {
        await applyWhenDocumentIdle(olderHistory, () => {
          if (!canvas || documentEpoch !== commandEpoch) return;
          // The icon was validated on its own while decoding. Check the same
          // serialized document that save/export will validate, including
          // existing layers and clips, immediately before the single commit.
          // A full label is a capacity problem, not a damaged icon, and this
          // check leaves the draft, selection and both history branches alone.
          const current = CanvasUtils.serializeCanvas(canvas);
          const capacityError = fabricCanvasValidationError([
            ...current.objects,
            loaded.object.toObject(),
          ]);
          if (capacityError) throw new SvgInsertCapacityError(icon.name, capacityError);

          canvas.discardActiveObject();
          // Resolve the leading printable fold segment, as a new built-in icon
          // does, regardless of the stored SVG's own coordinate origin.
          const label = canvas.getLabelBounds();
          loaded.object.setPositionByOrigin(
            new fabric.Point(label.startX, label.startY),
            "center",
            "center",
          );
          const region = canvas.getInsertionBounds(loaded.object);
          fitVectorObjectToLabel(loaded.object, loaded.frame, region.width, region.height);
          (loaded.object as LayerObject).name = iconLabels.layerName(icon.name);
          canvas.add(loaded.object);
          canvas.centerObjectInBounds(loaded.object, region);
          alignVectorObjectToFrame(loaded.object, loaded.frame);
          canvas.setActiveObject(loaded.object);
          refreshCanvas();
          commit();
          inserted = true;
        });
        if (!inserted) throw new Error("The label changed before the icon could be inserted.");
      } finally {
        if (!inserted) loaded.object.dispose();
      }
    });
  };

  const hasSequence = $derived.by(() => {
    void rev;
    if (!canvas) return false;
    return printSequence(getPrintCanvasJson(), false) !== undefined;
  });

  const pdfOutputInfo: PdfOutputInfo = $derived.by(() => {
    void rev;
    if (!canvas) return EMPTY_PDF_OUTPUT_INFO;
    // Output pages come from the paper-scoped snapshot: temporary PDF page
    // images moved completely outside the paper are not output pages, while
    // the live canvas keeps them for editing and drag-back.
    return inspectPdfObjects(getPrintCanvasJson().objects, { fingerprint: false });
  });

  const printPdfOutputInfo: PdfOutputInfo = $derived.by(() => {
    void rev;
    if (!canvas) return EMPTY_PDF_OUTPUT_INFO;
    return inspectPdfOutput(getPrintCanvasJson());
  });

  const canvasPdfSourcePages = $derived.by(() => {
    void rev;
    const sources = new Map<string, number>();
    if (!canvas) return sources;
    for (const object of canvas.getObjects()) {
      const meta = readPdfPageMeta(object);
      if (meta) sources.set(meta.pageId, meta.sourcePage);
    }
    return sources;
  });
  let pdfActivePageId = $state<string | null>(null);
  const pdfActivePage = $derived.by(() => {
    const pages = pdfOutputInfo.pages;
    if (pages.length === 0) return undefined;
    return pages.find(page => page.pageId === pdfActivePageId) ?? pages[0];
  });
  // The first output page remains the print fallback, but is not the page
  // being edited while a temporary background is outside the white label.
  const offPaperSource = $derived(
    pdfActivePageId && pdfActivePage && pdfActivePageId !== pdfActivePage.pageId
      ? canvasPdfSourcePages.get(pdfActivePageId)
      : undefined,
  );
  const pdfActivePageIndex = $derived.by(() => {
    const active = pdfActivePage;
    return active ? pdfOutputInfo.pages.findIndex(page => page.pageId === active.pageId) : -1;
  });
  const pdfOutputWarning = $derived.by(() => {
    const issues = pdfOutputInfo.issues;
    if (issues.length === 0) return "";
    const labels = pdfOutputText[statusLocale];
    if (issues.some(issue => issue.code === "nested-page-layer")) return labels.invalidNested;
    if (issues.some(issue => issue.code === "invalid-metadata")) return labels.invalidMetadata;
    if (issues.some(issue => issue.code === "page-conflict" || issue.code === "duplicate-order")) {
      return labels.invalidConflict;
    }
    return labels.invalidState;
  });
  $effect(() => {
    if (!canvas) return;
    const pages = pdfOutputInfo.pages;
    if (!pdfOutputInfo.paged || pages.length === 0) {
      // Ordinary output (including when every PDF page is temporarily outside
      // the paper): release page isolation so all layers stay editable.
      if (pdfActivePageId !== null) pdfActivePageId = null;
      canvas.setPdfActivePageId(null);
      return;
    }
    if (pdfActivePageId === null || !canvasPdfSourcePages.has(pdfActivePageId)) {
      const next = pages[0].pageId;
      if (pdfActivePageId !== next) pdfActivePageId = next;
      canvas.setPdfActivePageId(next);
      return;
    }
    // A temporary off-paper page can stay selected in the editor so it can be
    // dragged back; output selection still resolves to the remaining pages.
    canvas.setPdfActivePageId(pdfActivePageId);
  });
  const selectPdfPage = (pageId: string) => {
    if (!canvas) return;
    if (!pdfOutputInfo.pages.some(page => page.pageId === pageId)) return;
    if (pdfActivePageId === pageId) return;
    canvas.discardActiveObject();
    selection = null;
    pdfActivePageId = pageId;
    canvas.setPdfActivePageId(pageId);
    canvas.renderAll();
  };
  const recoverPdfPagesToLayers = () => {
    if (!canvas) return;
    let changed = false;
    const strip = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(record, PDF_PAGE_PROPERTY)) {
        delete record[PDF_PAGE_PROPERTY];
        changed = true;
      }
      const children = (value as { getObjects?: () => unknown[] }).getObjects?.();
      if (Array.isArray(children)) children.forEach(strip);
      if (record.clipPath) strip(record.clipPath);
    };
    canvas.getObjects().forEach(strip);
    if (!changed) return;
    pdfActivePageId = null;
    canvas.setPdfActivePageId(null);
    refreshCanvas();
    commit();
  };

  const createTextBox = (text: string, ordinary = false) => new TextboxExt(text, {
    ...OBJECT_DEFAULTS_TEXT,
    fontSize: 24,
    ...(ordinary ? { textAlign: "left", splitByGrapheme: true, labelDeskAutoWidth: true } : {}),
  });

  const createPaperTable = () => {
    const paperWidth = Math.max(1, labelProps.size.width * 0.8);
    const paperHeight = Math.max(1, labelProps.size.height * 0.8);
    const columnWidths = [paperWidth / 2, paperWidth / 2];
    const rowHeights = [paperHeight / 3, paperHeight / 3, paperHeight / 3];
    const cells = paperTableLabels.defaultCells.map(row => [...row]);
    const fontSize = Math.max(4, Math.min(512, Math.round((paperHeight / 3) * 0.42)));
    return new PaperTable({
      ...OBJECT_DEFAULTS,
      cells,
      columnWidths,
      rowHeights,
      strokeWidth: 2,
      fontFamily: OBJECT_DEFAULTS_TEXT.fontFamily,
      fontSize,
      fontWeight: "normal",
      fontStyle: "normal",
      underline: false,
      textAlign: "left",
      lineHeight: 1.2,
      fill: "#000000",
      stroke: "#000000",
    });
  };

  const restoreTableEditFocus = (edit: TableCellEdit) => {
    void tick().then(() => {
      const target = edit.returnFocus;
      if (target?.isConnected && !overlayOpen && !replacementBusy && !editorInert) {
        target.focus({ preventScroll: true });
      } else if (canvasAreaEl?.isConnected && !overlayOpen && !replacementBusy && !editorInert) {
        canvasAreaEl.focus({ preventScroll: true });
      }
    });
  };

  const openTableCellEditor = (table: PaperTable, requestedRow: number, requestedColumn: number) => {
    if (!canvas || tableCellEdit || replacementBusy || replacementPrompt) return;
    if (!table.visible || !table.selectable || isObjectLocked(table) || !canvas.getObjects().includes(table)) return;
    if (requestedRow < 0 || requestedRow >= table.rowCount ||
        requestedColumn < 0 || requestedColumn >= table.columnCount) return;
    // Clicking, keyboard targeting or the cell menu on any covered cell edits
    // its top-left merged anchor so hidden cells can never receive text.
    const resolved = table.resolveCell(requestedRow, requestedColumn);
    const row = resolved.row;
    const column = resolved.column;
    if (canvas.getActiveObject() !== table) {
      canvas.discardActiveObject();
      canvas.setActiveObject(table);
      selection = table;
      canvas.renderAll();
    }
    const active = document.activeElement;
    const returnFocus = active instanceof HTMLElement && active !== document.body &&
      active !== canvasAreaEl && active.isConnected ? active : canvasAreaEl ?? null;
    tableCellEdit = {
      table,
      row,
      column,
      value: table.cells[row][column],
      epoch: documentEpoch,
      returnFocus,
    };
  };

  const cancelTableCellEditor = () => {
    const edit = tableCellEdit;
    if (!edit) return;
    tableCellEdit = null;
    restoreTableEditFocus(edit);
  };

  const applyTableCellEditor = (text: string) => {
    const edit = tableCellEdit;
    if (!edit) return;
    if (edit.epoch === documentEpoch && canvas?.getObjects().includes(edit.table) &&
        !isObjectLocked(edit.table) &&
        !tableCellTextFits(edit.table, edit.row, edit.column, text)) {
      return;
    }
    tableCellEdit = null;
    if (edit.epoch !== documentEpoch || !canvas || !canvas.getObjects().includes(edit.table) ||
        isObjectLocked(edit.table)) {
      restoreTableEditFocus(edit);
      return;
    }
    if (edit.table.setCellText(edit.row, edit.column, text)) {
      refreshCanvas();
      commit();
    }
    restoreTableEditFocus(edit);
  };

  const selectedEditableTable = (): PaperTable | null => {
    if (!canvas) return null;
    const active = canvas.getActiveObject();
    if (!(active instanceof PaperTable) || !active.visible || !active.selectable ||
        isObjectLocked(active) || !canvas.getObjects().includes(active)) return null;
    return active;
  };

  const clampTableSelectionState = (state: TableSelectionState, table: PaperTable): TableSelectionState => {
    const clamp = (value: number, maximum: number) =>
      Math.min(Math.max(0, Math.floor(value) || 0), Math.max(0, maximum - 1));
    return {
      table,
      kind: state.kind,
      anchorRow: clamp(state.anchorRow, table.rowCount),
      anchorColumn: clamp(state.anchorColumn, table.columnCount),
      focusRow: clamp(state.focusRow, table.rowCount),
      focusColumn: clamp(state.focusColumn, table.columnCount),
    };
  };

  const tableSelectionFor = (table: PaperTable): TableSelectionState => {
    if (tableSelection?.table === table) return clampTableSelectionState(tableSelection, table);
    return { table, kind: "all", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
  };

  const restoreTableFocus = (target: HTMLElement | null) => {
    void tick().then(() => {
      if (target?.isConnected && !overlayOpen && !replacementBusy && !editorInert) {
        target.focus({ preventScroll: true });
      } else if (canvasAreaEl?.isConnected && !overlayOpen && !replacementBusy && !editorInert) {
        canvasAreaEl.focus({ preventScroll: true });
      }
    });
  };

  const applyTableModelFor = (table: PaperTable, model: PaperTableModel): boolean => {
    if (!canvas || !canvas.getObjects().includes(table) || isObjectLocked(table)) return false;
    if (!table.applyTableModel(model)) return false;
    tableSelection = clampTableSelectionState(tableSelectionFor(table), table);
    refreshCanvas();
    commit();
    return true;
  };

  const handleTableSelectKind = (kind: PaperTableSelectionKind) => {
    if (!canvas || replacementBusy || historyRestoring) return;
    const table = selectedEditableTable();
    if (!table) return;
    const current = tableSelectionFor(table);
    const view = paperTableSelectionView(
      table, current.kind, current.anchorRow, current.anchorColumn, current.focusRow, current.focusColumn,
    );
    const currentRect = view?.rect ?? {
      top: 0, left: 0, bottom: table.rowCount - 1, right: table.columnCount - 1,
    };
    let next: TableSelectionState;
    if (kind === "all") {
      next = { table, kind, anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
    } else if (kind === "rows") {
      const top = current.kind === "all" ? 0 : currentRect.top;
      const bottom = current.kind === "all" ? 0 : currentRect.bottom;
      next = {
        table, kind, anchorRow: top, anchorColumn: 0,
        focusRow: bottom, focusColumn: table.columnCount - 1,
      };
    } else if (kind === "columns") {
      const left = current.kind === "all" ? 0 : currentRect.left;
      const right = current.kind === "all" ? 0 : currentRect.right;
      next = {
        table, kind, anchorRow: 0, anchorColumn: left,
        focusRow: table.rowCount - 1, focusColumn: right,
      };
    } else {
      let top = 0;
      let bottom = 0;
      let left = 0;
      let right = 0;
      if (current.kind === "cells") {
        top = currentRect.top;
        bottom = currentRect.bottom;
        left = currentRect.left;
        right = currentRect.right;
      } else if (current.kind === "rows") {
        top = currentRect.top;
        bottom = currentRect.bottom;
        left = currentRect.left;
        right = currentRect.left;
      } else if (current.kind === "columns") {
        left = currentRect.left;
        right = currentRect.right;
      }
      next = {
        table, kind, anchorRow: top, anchorColumn: left,
        focusRow: bottom, focusColumn: right,
      };
    }
    tableSelection = clampTableSelectionState(next, table);
    canvas.renderAll();
  };

  const handleTableSelectRect = (rect: PaperTableRect) => {
    if (!canvas || replacementBusy || historyRestoring) return;
    const table = selectedEditableTable();
    if (!table) return;
    const current = tableSelectionFor(table);
    const clamp = (value: number, maximum: number) =>
      Math.min(Math.max(0, Math.floor(value) || 0), Math.max(0, maximum - 1));
    const top = clamp(Math.min(rect.top, rect.bottom), table.rowCount);
    const bottom = clamp(Math.max(rect.top, rect.bottom), table.rowCount);
    const left = clamp(Math.min(rect.left, rect.right), table.columnCount);
    const right = clamp(Math.max(rect.left, rect.right), table.columnCount);
    let next: TableSelectionState;
    if (current.kind === "rows") {
      next = {
        table, kind: "rows", anchorRow: top, anchorColumn: 0,
        focusRow: bottom, focusColumn: table.columnCount - 1,
      };
    } else if (current.kind === "columns") {
      next = {
        table, kind: "columns", anchorRow: 0, anchorColumn: left,
        focusRow: table.rowCount - 1, focusColumn: right,
      };
    } else if (current.kind === "cells") {
      next = {
        table, kind: "cells", anchorRow: top, anchorColumn: left,
        focusRow: bottom, focusColumn: right,
      };
    } else {
      next = current;
    }
    tableSelection = clampTableSelectionState(next, table);
    canvas.renderAll();
  };

  const tableTextMeasure = (table: PaperTable): PaperTableCellTextMeasure => {
    let context: CanvasRenderingContext2D | null | undefined;
    return (text, fontSize) => {
      const fallbackWidth = Array.from(text).length * fontSize * 0.6;
      if (context === undefined) {
        try {
          context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
        } catch {
          context = null;
        }
      }
      if (!context) {
        return { width: fallbackWidth, ascent: fontSize * 0.8, descent: fontSize * 0.2 };
      }
      context.font = paperTableFontCss(table, fontSize);
      const metrics = context.measureText(text);
      const width = Number.isFinite(metrics.width) ? metrics.width : fallbackWidth;
      const left = typeof metrics.actualBoundingBoxLeft === "number" &&
        Number.isFinite(metrics.actualBoundingBoxLeft) ? Math.abs(metrics.actualBoundingBoxLeft) : 0;
      const right = typeof metrics.actualBoundingBoxRight === "number" &&
        Number.isFinite(metrics.actualBoundingBoxRight) ? Math.abs(metrics.actualBoundingBoxRight) : 0;
      const ascent = typeof metrics.actualBoundingBoxAscent === "number" &&
        Number.isFinite(metrics.actualBoundingBoxAscent) ? Math.abs(metrics.actualBoundingBoxAscent) : undefined;
      const descent = typeof metrics.actualBoundingBoxDescent === "number" &&
        Number.isFinite(metrics.actualBoundingBoxDescent) ? Math.abs(metrics.actualBoundingBoxDescent) : undefined;
      return {
        width: Math.max(width, left + right),
        ...(ascent === undefined ? {} : { ascent }),
        ...(descent === undefined ? {} : { descent }),
      };
    };
  };

  /** Only merged cells and split-origin auto-fit cells shrink their text, so
   *  only those edits are checked against the readable floor. Plain unmerged
   *  cells keep their original fixed-size layout and accepted data. */
  function tableCellTextFits(table: PaperTable, row: number, column: number, text: string): boolean {
    if (!text || text === table.cells[row]?.[column]) return true;
    const merge = table.mergeAt(row, column);
    if (!merge && !table.isAutoFitCell(row, column)) return true;
    const bounds = merge ? table.cellRegionBounds(row, column) : table.cellBounds(row, column);
    if (!bounds) return true;
    const lineWidth = Math.max(0.01, Number.isFinite(table.strokeWidth) ? table.strokeWidth : 2);
    const lineHeightFactor = Number.isFinite(table.lineHeight) && table.lineHeight > 0
      ? table.lineHeight : 1.2;
    const layout = layoutPaperTableCellText({
      text,
      cellWidth: bounds.width,
      cellHeight: bounds.height,
      lineWidth,
      fontSize: table.fontSize,
      lineHeightFactor,
      measure: tableTextMeasure(table),
      minFontSize: merge
        ? paperTableMergedMinFontSize(table.fontSize)
        : paperTableSplitMinFontSize(table.fontSize),
    });
    return layout.fits;
  }

  const handleTableAction = (requested: TableAction, opener?: HTMLElement | null) => {
    if (!canvas || replacementBusy || historyRestoring || undoRedo.paused ||
        tableCellEdit || tableConfirm) return;
    const table = selectedEditableTable();
    if (!table) return;
    const action = tableActionInModel(table, requested);
    const current = tableSelectionFor(table);
    const view = paperTableSelectionView(
      table, current.kind, current.anchorRow, current.anchorColumn, current.focusRow, current.focusColumn,
    );
    if (!view) return;
    const rect = view.rect;
    const model = table.tableModel();
    const returnFocus = opener ?? null;
    const showError = (problem: PaperTableOperationProblem) => {
      tableConfirm = { kind: "error", problem, epoch: documentEpoch, returnFocus };
    };
    const commitPlan = (nextModel: PaperTableModel) => {
      if (!applyTableModelFor(table, nextModel)) showError({ code: "out-of-range" });
    };
    if (action === "insert-row-above") {
      const plan = insertPaperTableRow(model, rect.top, rect.top);
      if (plan.ok) commitPlan(plan.model);
      else showError(plan.problem);
    } else if (action === "insert-row-below") {
      const plan = insertPaperTableRow(model, rect.bottom + 1, rect.bottom);
      if (plan.ok) commitPlan(plan.model);
      else showError(plan.problem);
    } else if (action === "insert-column-left") {
      const plan = insertPaperTableColumn(model, rect.left, rect.left);
      if (plan.ok) commitPlan(plan.model);
      else showError(plan.problem);
    } else if (action === "insert-column-right") {
      const plan = insertPaperTableColumn(model, rect.right + 1, rect.right);
      if (plan.ok) commitPlan(plan.model);
      else showError(plan.problem);
    } else if (action === "delete-rows") {
      const plan = deletePaperTableRows(model, rect.top, rect.bottom, {
        fontSize: table.fontSize,
        lineHeight: table.lineHeight,
        strokeWidth: table.strokeWidth,
        measure: tableTextMeasure(table),
      });
      if (!plan.ok) showError(plan.problem);
      else if (plan.lost.length) {
        tableConfirm = {
          kind: "delete-rows", table, model: plan.model, lost: plan.lost,
          epoch: documentEpoch, returnFocus,
        };
      } else commitPlan(plan.model);
    } else if (action === "delete-columns") {
      const plan = deletePaperTableColumns(model, rect.left, rect.right, {
        fontSize: table.fontSize,
        lineHeight: table.lineHeight,
        strokeWidth: table.strokeWidth,
        measure: tableTextMeasure(table),
      });
      if (!plan.ok) showError(plan.problem);
      else if (plan.lost.length) {
        tableConfirm = {
          kind: "delete-cols", table, model: plan.model, lost: plan.lost,
          epoch: documentEpoch, returnFocus,
        };
      } else commitPlan(plan.model);
    } else if (action === "merge-cells") {
      const plan = mergePaperTableCells(model, rect, {
        fontSize: table.fontSize,
        lineHeight: table.lineHeight,
        strokeWidth: table.strokeWidth,
        measure: tableTextMeasure(table),
      });
      if (!plan.ok) showError(plan.problem);
      else if (plan.requiresConfirm) {
        tableConfirm = {
          kind: "merge", table, model: plan.model, texts: plan.texts,
          epoch: documentEpoch, returnFocus,
        };
      } else commitPlan(plan.model);
    } else if (action === "split-cells") {
      const plan = splitPaperTableCells(model, rect, {
        fontSize: table.fontSize,
        lineHeight: table.lineHeight,
        strokeWidth: table.strokeWidth,
        measure: tableTextMeasure(table),
      });
      if (plan.ok) commitPlan(plan.model);
      else showError(plan.problem);
    }
  };

  const applyTableConfirm = () => {
    const state = tableConfirm;
    if (!state) return;
    tableConfirm = null;
    if (
      state.kind === "error" ||
      state.epoch !== documentEpoch ||
      !canvas ||
      !canvas.getObjects().includes(state.table) ||
      isObjectLocked(state.table)
    ) {
      restoreTableFocus(state.returnFocus);
      return;
    }
    if (!state.table.applyTableModel(state.model)) {
      tableConfirm = {
        kind: "error",
        problem: { code: "out-of-range" },
        epoch: documentEpoch,
        returnFocus: state.returnFocus,
      };
      return;
    }
    tableSelection = clampTableSelectionState(tableSelectionFor(state.table), state.table);
    refreshCanvas();
    commit();
    restoreTableFocus(state.returnFocus);
  };

  const cancelTableConfirm = () => {
    const state = tableConfirm;
    if (!state) return;
    tableConfirm = null;
    restoreTableFocus(state.returnFocus);
  };

  const activateTableForEdit = (table: PaperTable) => {
    if (!canvas) return;
    if (canvas.getActiveObject() !== table) {
      canvas.discardActiveObject();
      canvas.setActiveObject(table);
      selection = table;
    }
  };

  const openTableMenuForHit = (
    table: PaperTable,
    hit: { kind: "corner" } | { kind: "row-header"; index: number } |
      { kind: "column-header"; index: number } | { kind: "cell"; row: number; column: number },
    x: number,
    y: number,
    pressedSelection?: TableSelectionState,
  ) => {
    if (!canvas || isObjectLocked(table) || !canvas.getObjects().includes(table) ||
        !table.visible || !table.selectable) return;
    const current = pressedSelection && pressedSelection.table === table
      ? clampTableSelectionState(pressedSelection, table)
      : tableSelectionFor(table);
    const view = paperTableSelectionView(
      table, current.kind, current.anchorRow, current.anchorColumn, current.focusRow, current.focusColumn,
    );
    let kind: TableMenuKind = "cell";
    let cellRow = 0;
    let cellColumn = 0;
    let next: TableSelectionState;
    if (hit.kind === "corner") {
      kind = "table";
      next = { table, kind: "all", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
    } else if (hit.kind === "row-header") {
      kind = "row";
      cellRow = hit.index;
      const inside = Boolean(view && current.kind === "rows" &&
        hit.index >= view.rect.top && hit.index <= view.rect.bottom);
      next = inside ? current : {
        table, kind: "rows", anchorRow: hit.index, anchorColumn: 0,
        focusRow: hit.index, focusColumn: table.columnCount - 1,
      };
    } else if (hit.kind === "column-header") {
      kind = "column";
      cellColumn = hit.index;
      const inside = Boolean(view && current.kind === "columns" &&
        hit.index >= view.rect.left && hit.index <= view.rect.right);
      next = inside ? current : {
        table, kind: "columns", anchorRow: 0, anchorColumn: hit.index,
        focusRow: table.rowCount - 1, focusColumn: hit.index,
      };
    } else {
      kind = "cell";
      const inside = Boolean(view && current.kind === "cells" &&
        hit.row >= view.rect.top && hit.row <= view.rect.bottom &&
        hit.column >= view.rect.left && hit.column <= view.rect.right);
      if (inside) next = current;
      else {
        const region = paperTableCellRegionRect(table, hit.row, hit.column);
        next = {
          table, kind: "cells", anchorRow: region.top, anchorColumn: region.left,
          focusRow: region.bottom, focusColumn: region.right,
        };
      }
      const resolved = table.resolveCell(hit.row, hit.column);
      cellRow = resolved.row;
      cellColumn = resolved.column;
    }
    tableSelection = clampTableSelectionState(next, table);
    tableMenu = { open: true, x, y, kind, table, cellRow, cellColumn };
    contextMenu.open = false;
    canvas.renderAll();
  };

  const closeTableMenu = () => {
    if (!tableMenu.open) return;
    tableMenu = { ...tableMenu, open: false };
  };

  const onTableMenuAction = (action: TableMenuAction) => {
    const table = tableMenu.table;
    if (!table || !canvas) return;
    if (action === "edit-cell") {
      openTableCellEditor(table, tableMenu.cellRow, tableMenu.cellColumn);
      return;
    }
    handleTableAction(action, null);
  };

  // A rail insertion starts editing without a Fabric pointer gesture. Finish
  // that session before an outside control needs the selection or its history.
  let insertedText: TextboxExt | undefined;
  const finishInsertedText = (event: Event) => {
    const box = insertedText;
    if (!box?.isEditing || !(event.target instanceof Element) ||
        event.target === box.hiddenTextarea || event.target.closest(".canvas-area")) return;
    box.exitEditing();
  };

  const addObject = async (kind: ToolKind) => {
    if (!canvas) return;
    let obj: fabric.FabricObject | undefined;

    if (kind === "icon") {
      iconPickerOpen = true;
      return;
    }
    if (kind === "pdf-pages") {
      openPdfPages();
      return;
    }

    if (kind === "text") {
      obj = createTextBox("Text", true);
    } else if (kind === "date" || kind === "time" || kind === "datetime") {
      obj = createTextBox("");
      const token = appendCalendarField(obj, "", dateTimeInitialFormats[kind]);
      if (token) obj.labelDeskDatePrimary = readCalendarFields(obj.labelDeskDates)[token].id;
    } else if (kind === "table") {
      obj = createPaperTable();
    } else if (kind === "sequence") {
      const shared = sharedSequence(canvas.getObjects()) ?? defaultSequence;
      obj = new TextboxExt("", { ...OBJECT_DEFAULTS_TEXT, labelDeskSequence: shared,
        fontSize: 24, fontAutoSize: true, width: Math.min(200, canvas.getSafeAreaBounds().width) });
      applySequence([obj], shared);
    } else if (kind === "barcode") {
      // Barcode computes its own width from the encoded content, but the bar
      // height must be given explicitly; without it the object is created
      // near-zero high and scaling handles produce absurd scale factors.
      obj = new Barcode({
        ...OBJECT_DEFAULTS,
        text: "123456789",
        encoding: "CODE128B",
        scaleFactor: 2,
        height: OBJECT_SIZE_DEFAULTS.height,
      });
    } else if (kind === "qrcode") {
      obj = new QRCode({ ...OBJECT_DEFAULTS, text: "https://example.com", size: 60 });
    } else if (kind === "aruco") {
      obj = new ArUcoMarker({ ...OBJECT_DEFAULTS });
    } else if (kind === "rect") {
      obj = new fabric.Rect({ ...OBJECT_DEFAULTS_VECTOR, width: 60, height: 40 });
    } else if (kind === "circle") {
      obj = new fabric.Circle({ ...OBJECT_DEFAULTS_VECTOR, radius: 24 });
    } else if (kind === "line") {
      obj = new fabric.Polyline(
        [
          { x: 0, y: 0 },
          { x: 80, y: 0 },
        ],
        { ...OBJECT_DEFAULTS_VECTOR },
      );
    } else if (kind === "image") {
      return withEditIntent(async olderHistory => {
        const commandEpoch = documentEpoch;
        try {
          const file = await pickInsertFile();
          if (!file) return;
          const images = await loadImageFiles([file], "Image load failed");
          if (await insertImages(images, olderHistory, commandEpoch) && images.length === 1) {
            void propsPanel.focusInserted(images[0].object, kind);
          }
        } catch (e) {
          console.error("Image load failed:", e);
        }
      });
    } else if (kind === "zpl") {
      return withEditIntent(async olderHistory => {
        const commandEpoch = documentEpoch;
        zplNotice = null;
        let file: File | undefined;
        try {
          [file] = await FileUtils.pickFileAsync(".zpl", false);
          if (!file || commandEpoch !== documentEpoch) return;
          const page = await renderZplFirstPage(file, labelProps);
          const png = page.toDataURL("image/png");
          if (!png.startsWith("data:image/png;base64,") || png.length > MAX_FABRIC_STRING_CHARS) {
            throw new ZplImportError("render");
          }
          const image = await fabric.FabricImage.fromURL(png);
          await insertImages([{ object: image }], olderHistory, commandEpoch, "natural");
        } catch (cause) {
          console.error("ZPL import failed:", cause);
          if (commandEpoch === documentEpoch) {
            zplNotice = { name: file?.name ?? "ZPL", error: cause instanceof ZplImportError ? cause : new ZplImportError("render", "", cause) };
          }
        }
      });
    } else if (kind === "pdf") {
      return withEditIntent(async olderHistory => {
        const commandEpoch = documentEpoch;
        pdfNotice = null;
        let file: File | null = null;
        try {
          file = await pickPdfFile();
          if (!file) return;
          const image = await loadPdfFirstPageImage(file, labelProps.size.width);
          await insertImages([{ object: image }], olderHistory, commandEpoch, "natural");
        } catch (e) {
          console.error("PDF import failed:", e);
          if (commandEpoch === documentEpoch) {
            const notice = pdfImportNoticeFromError(e, file?.name ?? "PDF");
            if (notice) pdfNotice = notice;
          }
        }
      });
    }

    if (!obj) return;
    if (obj instanceof Barcode || obj instanceof QRCode) newCodeExamples.set(obj, { text: obj.text });
    addToCanvas(obj);
    if (canvas.getActiveObject() !== obj) return;
    if (kind === "text" && obj instanceof TextboxExt) {
      insertedText = obj;
      obj.enterEditing();
      obj.cmdAll();
    } else {
      void propsPanel.focusInserted(obj, kind);
    }
  };

  const replaceImage = (target: fabric.FabricImage) => withEditIntent(async olderHistory => {
    const commandEpoch = documentEpoch;
    try {
      const file = await pickRasterFile();
      if (!file) return;
      const [replacement] = await loadRasterImages([file], "Image replacement failed");
      if (!replacement?.width || !replacement.height) return;
      await applyWhenDocumentIdle(olderHistory, () => {
        if (
          documentEpoch !== commandEpoch ||
          !canvas ||
          !canvas.getObjects().includes(target)
        ) {
          replacement.dispose();
          return;
        }
        const frameWidth = target.getScaledWidth();
        const frameHeight = target.getScaledHeight();
        const center = target.getCenterPoint();
        const scale = Math.min(frameWidth / replacement.width, frameHeight / replacement.height);
        target.setElement(replacement.getElement(), { width: replacement.width, height: replacement.height });
        target.set({ cropX: 0, cropY: 0, scaleX: scale, scaleY: scale });
        target.setPositionByOrigin(center, "center", "center");
        target.applyFilters();
        target.setCoords();
        refreshCanvas();
        commit();
      });
    } catch (error) {
      console.error("Image replacement failed:", error);
    }
  });

  const addPlaceholder = (column: string, append: boolean) => {
    if (!canvas || replacementBusy || undoRedo.paused) return;
    const selected = canvas.getActiveObject();
    if (selected instanceof TextboxExt && selected.isEditing) selected.exitEditing();
    if (append) {
      if (selected !== selection || !canAppendField(selected)) return;
      appendColumnField(selected, column);
    } else {
      const box = new TextboxExt("", { ...OBJECT_DEFAULTS_TEXT, fontSize: 24, textAlign: "left" });
      appendColumnField(box, column);
      canvas.add(box);
      canvas.centerObject(box);
      canvas.setActiveObject(box);
    }
    refreshCanvas();
    commit();
  };

  const confirmDateRemoval = async (count: number) => {
    if (!canvas || replacementPrompt || replacementBusy) return false;
    const epoch = documentEpoch;
    const accepted = await askDiscardReplacement("delete-dates", undefined, undefined, undefined, count);
    return accepted && documentEpoch === epoch && !replacementBusy;
  };

  const affectedByRemoval = (objects: fabric.FabricObject[]) => {
    const removed = calendarEntries(objects);
    return removed.length && canvas ? affectedCalendarCount(calendarEntries(canvas.getObjects()), removed) : 0;
  };

  const deleteSelection = async () => {
    if (!canvas || replacementPrompt) return;
    const active = canvas.getActiveObjects();
    const count = affectedByRemoval(active);
    if (count && (!await confirmDateRemoval(count) || !active.every(o => canvas?.getActiveObjects().includes(o)))) return;
    canvas.discardActiveObject();
    active.forEach((o) => canvas?.remove(o));
    refreshCanvas();
    commit();
  };

  const editableCount = $derived.by(() => {
    void selectionRevision;
    void rev;
    if (!selection) return 0;
    const objects = selection instanceof fabric.ActiveSelection ? selection.getObjects() : [selection];
    return objects.some(isObjectLocked) ? 0 : objects.length;
  });
  const canGroup = $derived(selection instanceof fabric.ActiveSelection && editableCount >= 2);
  const canUngroup = $derived(editableCount === 1 && selection instanceof fabric.Group &&
    !(selection instanceof fabric.ActiveSelection));

  // Called only by the open menu. Keep editor-only guides off the print canvas.
  function alignmentOptions() {
    void rev;
    void selectionRevision;
    return {
      fold: canvas?.getAlignmentFold(canvas.getActiveObjects()) ?? null,
      gaps: selection instanceof fabric.ActiveSelection && selection.size() >= 3
        ? distributionAvailability(selection) : null,
    };
  }

  function alignSelection(target: "objects" | "safe" | "fold", edge: SelectionAlignment) {
    const active = canvas?.getActiveObject();
    if (!canvas || !active || active !== selection || !editableCount || containsLockedObject(active)) return;
    const paper = targetBody(labelProps, labelProps.printDpmm ?? $outputDevice.dpmm ?? labelProps.dpmm);
    const output = { paper, ratio: paper.dpmm / labelProps.dpmm };
    if (target === "objects") {
      if (!(active instanceof fabric.ActiveSelection) || !alignActiveSelection(active, edge, output)) return;
    } else if (target === "fold") {
      const fold = canvas.getAlignmentFold([active]);
      if (!fold || fold.mixed || editableCount !== 1) return;
      if (!alignObjectToBounds(active, fold.bounds, edge, output)) return;
    } else if (!alignObjectToBounds(active, canvas.getSafeAreaBounds(), edge, output)) return;
    onPropChanged();
  }

  function distributeSelection(direction: SelectionDistribution) {
    const active = canvas?.getActiveObject();
    if (!(active instanceof fabric.ActiveSelection) || active !== selection || editableCount < 3) return;
    if (distributeActiveSelection(active, direction)) onPropChanged();
  }

  function arrangeQuickly(direction: SelectionDistribution) {
    const active = canvas?.getActiveObject();
    if (!canvas || !(active instanceof fabric.ActiveSelection) || active !== selection || editableCount < 2) return;
    const fold = canvas.getAlignmentFold(active.getObjects());
    if (fold?.mixed) return;
    const result = quickArrange(active, direction, fold?.safe ?? canvas.getSafeAreaBounds());
    if (result === "moved") onPropChanged();
    return result;
  }

  function arrangeSelection(position: StackMove) {
    const active = canvas?.getActiveObject();
    if (!canvas || !active || active !== selection || !editableCount) return;
    if (moveSelectionInStack(canvas, active, position)) onPropChanged();
  }

  const transformLimits = $derived.by(() => {
    void selectionRevision;
    void rev;
    return {
      pdfSelected: !!selection && hasPdfPageLayer(selection),
      lockedMember: !!selection && containsLockedObject(selection),
    };
  });

  let pendingMirror = $state.raw<{
    target: fabric.FabricObject;
    action: "horizontal" | "vertical";
    epoch: number;
  } | null>(null);

  function finishMirror(confirmed: boolean) {
    const pending = pendingMirror;
    pendingMirror = null;
    if (confirmed && pending && pending.epoch === documentEpochVersion &&
        pending.target === selection && selection === canvas?.getActiveObject() && editableCount &&
        transformSelection(pending.target, pending.action)) onPropChanged();
    void tick().then(() => document.querySelector<HTMLButtonElement>('[data-edit="mirror"]')?.focus());
  }

  function transformActive(action: SelectionTransform) {
    const active = canvas?.getActiveObject();
    if (!active || active !== selection || !editableCount) return;
    if (action === "horizontal" || action === "vertical") {
      if (hasPdfPageLayer(active)) return;
      if (treeContains(active, item => item instanceof Barcode || item instanceof QRCode || item instanceof ArUcoMarker)) {
        pendingMirror = { target: active, action, epoch: documentEpochVersion };
        return;
      }
    }
    if (transformSelection(active, action)) onPropChanged();
  }

  $effect(() => {
    void rev;
    void pdfActivePageId;
    const current = canvas;
    if (!current) return;
    // Hiding, unlocking in Layers, changing page or replacing the document
    // can invalidate a read-only selection without a Fabric selection event.
    if (lockedFocus.length && (selection || lockedFocus.some(o => !current.isVisibleLock(o)))) {
      lockedFocus = [];
    }
    current.setLockedOverlay(lockedFocus);
  });

  const unlockSelection = () => {
    if (!canvas || canvas.getActiveObject() || historyRestoring || replacementBusy) return;
    const objects = lockedFocus;
    lockedFocus = [];
    if (!objects.length || objects.some(o => !canvas?.isVisibleLock(o))) return;
    objects.forEach(object => setObjectLocked(object, false));
    selectUnlockedLayers(objects);
    refreshCanvas();
    commit();
  };

  const lockSelection = () => {
    if (!canvas) return;
    const objects = canvas.getActiveObjects();
    if (!objects.length) return;
    objects.forEach((object) => setObjectLocked(object, true));
    canvas.discardActiveObject();
    selection = null;
    lockedFocus = objects;
    refreshCanvas();
    commit();
  };

  // Fabric's SelectableCanvas.findTarget resolves the current selection and
  // its controls before the object stack. A DOM contextmenu does not run
  // Fabric's mouse handlers, so findTarget would hit-test the uncached
  // getScenePoint, which applies the inverse viewport before the retina/CSS
  // correction. Convert the viewport point in the same order as Fabric's
  // cached pointer data (and the left button), then apply the same public
  // target rules against that corrected point.
  const contextMenuTarget = (
    event: MouseEvent,
    viewportPoint: fabric.Point,
    scenePoint: fabric.Point,
  ) => {
    if (!canvas) return undefined;
    const active = canvas.getActiveObject();
    const stackTarget = canvas.searchPossibleTargets(canvas.getObjects(), scenePoint).target;
    if (!active) return stackTarget;
    // A press on a displayed control belongs to the selected object even
    // when it falls just outside the object's own hit polygon.
    if (active.findControl(viewportPoint, fabric.util.isTouchEvent(event))) return active;
    if (!canvas.searchPossibleTargets([active], scenePoint).target) return stackTarget;
    // A multi-selection keeps its members and grouping while the press is
    // inside its plane, including the empty space between two members.
    if (canvas.getActiveObjects().length > 1) return active;
    if (!canvas.preserveObjectStacking) return active;
    if (canvas.altSelectionKey && event[canvas.altSelectionKey]) return active;
    return stackTarget;
  };

  const openCanvasContextMenu = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest(".canvas-actions")) return;
    event.preventDefault();
    if (!canvas || replacementBusy || replacementPrompt || overlayOpen) return;
    // A DOM contextmenu does not run Fabric's mouse handlers. Convert the
    // viewport point in the same order as Fabric's cached pointer data (and
    // the left button), then reuse Fabric's public target search. The viewport
    // point already accounts for the display size; inverting the viewport
    // transform also removes the editor padding.
    const viewportPoint = canvas.getViewportPoint(event);
    const scenePoint = fabric.util.sendPointToPlane(viewportPoint, undefined, canvas.viewportTransform);
    const active = canvas.getActiveObject();
    const target = contextMenuTarget(event, viewportPoint, scenePoint);
    // Table-specific menus take precedence for the visible row/column
    // headers, the whole-table corner handle and the top-most table cell.
    // Locked tables keep the generic object menu and reject table actions.
    let tableHit: {
      table: PaperTable;
      hit: NonNullable<ReturnType<typeof paperTableEditorHit>>;
    } | null = null;
    if (active instanceof PaperTable && active.visible && active.selectable &&
        !isObjectLocked(active) && canvas.getObjects().includes(active)) {
      const hit = paperTableEditorHit(active, scenePoint.x, scenePoint.y, canvas.getVirtualZoom());
      if (hit && (hit.kind !== "cell" || target === active)) tableHit = { table: active, hit };
    }
    // Right-clicking a selected table must not collapse the multi-selection.
    if (!tableHit && target instanceof PaperTable && !(active instanceof fabric.ActiveSelection && active.contains(target)) &&
        target.visible && target.selectable &&
        !isObjectLocked(target) && canvas.getObjects().includes(target)) {
      const hit = paperTableEditorHit(target, scenePoint.x, scenePoint.y, canvas.getVirtualZoom());
      if (hit) tableHit = { table: target, hit };
    }
    if (tableHit) {
      const table = tableHit.table;
      if (canvas.getActiveObject() !== table) {
        canvas.discardActiveObject();
        canvas.setActiveObject(table);
        selection = table;
        canvas.renderAll();
      }
      openTableMenuForHit(table, tableHit.hit, event.clientX, event.clientY);
      return;
    }
    if (target && target.visible && !isObjectLocked(target) &&
        target !== active && !canvas.getActiveObjects().includes(target)) {
      canvas.discardActiveObject();
      canvas.setActiveObject(target);
      selection = target;
      canvas.renderAll();
    }
    closeTableMenu();
    contextMenu = { open: true, x: event.clientX, y: event.clientY };
  };

  const cableGroupNotice = () => {
    ungroupNotice = statusLocale === "zh_cn"
      ? "请先取消所选元素的对称复制，再组合或拆分。"
      : "Turn off symmetric copies on the selected layers before grouping or ungrouping.";
  };

  const groupSelection = () => {
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!(active instanceof fabric.ActiveSelection) || active.size() < 2) return;
    // A PDF page background belongs to the whole label rather than one group:
    // nesting it under a shared group hides its page metadata and makes the
    // label unprintable. Refuse before discarding the selection or touching
    // history; grouping ordinary shared objects stays available.
    if (hasPdfPageLayer(active)) {
      pdfPageActionNotice = "group";
      return;
    }

    const objects = [...active.getObjects()];
    if (objects.some(object => object.labelDeskCablePair)) return cableGroupNotice();
    const stack = canvas.getObjects();
    const insertAt = Math.min(...objects.map((object) => stack.indexOf(object)).filter((index) => index >= 0));
    canvas.discardActiveObject();
    canvas.remove(...objects);
    const group = new LabelGroup(objects);
    canvas.insertAt(Number.isFinite(insertAt) ? insertAt : canvas.size(), group);
    canvas.setActiveObject(group);
    selection = group;
    pdfPageActionNotice = null;
    refreshCanvas();
    commit();
  };

  const ungroupSelection = async () => {
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!(active instanceof fabric.Group) || active instanceof fabric.ActiveSelection) return;

    if (active.labelDeskCablePair) return cableGroupNotice();
    const insertAt = Math.max(0, canvas.getObjects().indexOf(active));
    const epoch = documentEpoch;
    ungroupNotice = "";
    let objects: fabric.FabricObject[];
    try {
      objects = await splitGroupPreservingClip(active, canvas.getObjects());
    } catch (error) {
      if (error instanceof UngroupCapacityError) {
        ungroupNotice = ungroupLabels.capacity(error.required, error.limit);
        return;
      }
      console.error("Ungroup failed:", error);
      return;
    }
    // A document replacement can win while a clip is being cloned. The
    // removed children belong to the old document and must not leak into it.
    if (!canvas || documentEpoch !== epoch || !canvas.getObjects().includes(active)) {
      objects.forEach(object => object.dispose());
      return;
    }
    canvas.discardActiveObject();
    canvas.remove(active);
    canvas.insertAt(insertAt, ...objects);
    selectUnlockedLayers(objects);
    refreshCanvas();
    commit();
  };

  const insertClone = (
    clone: fabric.FabricObject,
    offset: number,
    action: "duplicate" | "paste" = "paste",
    sameDocument = true,
  ): boolean => {
    if (!canvas) {
      clone.dispose();
      return false;
    }
    // Ordinary clipboard and duplicate actions never turn a page background
    // into a new output page or place it above the shared objects. The copy
    // is refused before touching the stack, selection or history.
    if (hasPdfPageLayer(clone)) {
      pdfPageActionNotice = action;
      clone.dispose();
      return false;
    }
    pdfPageActionNotice = null;
    // A clipboard layer cannot silently enable a cable layout in another
    // type of document, or combine a pair with whole-sheet mirroring.
    if (!labelProps.preprint?.cable || (labelProps.mirror ?? "none") !== "none") {
      for (const member of clone instanceof fabric.ActiveSelection ? clone.getObjects() : [clone]) {
        delete member.labelDeskCablePair;
      }
    }
    remapCalendarClone(clone, sameDocument);
    const shared = sharedSequence(canvas.getObjects());
    if (shared) applySequence([clone], shared);
    if (clone instanceof fabric.ActiveSelection) {
      const clones = clone.removeAll();
      clones.forEach((clone) => {
        const position = clone.getXY();
        clone.setXY(new fabric.Point(position.x + offset, position.y + offset));
        clone.setCoords();
      });
      canvas.discardActiveObject();
      canvas.add(...clones);
      const nextSelection = new EditorSelection(clones, { canvas });
      canvas.setActiveObject(nextSelection);
      selection = nextSelection;
      refreshCanvas();
      commit();
      if (CanvasUtils.fontsPendingForCanvas(canvas)) void CanvasUtils.ensureCanvasFonts(canvas);
      return true;
    }

    clone.set({ left: (clone.left ?? 0) + offset, top: (clone.top ?? 0) + offset });
    clone.setCoords();
    canvas.discardActiveObject();
    canvas.add(clone);
    canvas.setActiveObject(clone);
    selection = clone;
    refreshCanvas();
    commit();
    if (CanvasUtils.fontsPendingForCanvas(canvas)) void CanvasUtils.ensureCanvasFonts(canvas);
    return true;
  };

  const duplicateSelection = () => {
    if (!canvas) return Promise.resolve();
    const active = canvas.getActiveObject();
    if (!active) return Promise.resolve();
    if (hasPdfPageLayer(active)) {
      pdfPageActionNotice = "duplicate";
      return Promise.resolve();
    }
    return withEditIntent(async olderHistory => {
      // A duplicate has the same destination lifetime as a paste, including
      // an open that rolls back to this document, but no clipboard ordering.
      const destination = pasteQueue;
      try {
        const clone = await active.clone();
        await applyWhenDocumentIdle(olderHistory, () => {
          if (destination === pasteQueue) insertClone(clone, 10, "duplicate");
          else clone.dispose();
        });
      } catch (error) {
        console.error("Could not duplicate selection:", error);
      }
    });
  };

  type ClipboardEntry = {
    documentIdentity: number;
    source: Promise<fabric.FabricObject | null>;
    offset: number;
    marker: string;
  };
  let clipboard: ClipboardEntry | undefined;
  let clipboardAvailable = $state(false);
  let clipboardSerial = 0;
  // A native paste payload handled by the window listener during a menu
  // command. It proves the browser delivered this clipboard to the menu path.
  let handledPasteSerial = 0;
  // Invalidate a pending permission prompt when another clipboard action wins.
  let pasteRequest = 0;

  // A copy or cut writes this marker into the browser's synchronous clipboard
  // payload. The paste event can then tell whether the most recent copy was an
  // editor object or an external image/text, whether the employee used the
  // keyboard or the context menu.
  const clipboardMarker = () => `labeldesk-clipboard:${Date.now().toString(36)}-${++clipboardSerial}`;
  const clipboardMarkerHtml = (marker: string) =>
    `<!--${marker}--><span data-labeldesk-clipboard="${marker}"></span>`;
  const writeClipboardMarker = (data: DataTransfer | null, marker: string) => {
    if (!data) return;
    try {
      data.setData(CLIPBOARD_OBJECT_MIME, marker);
    } catch {
      // A platform may reserve custom MIME types; the HTML marker still works.
    }
    try {
      data.setData("text/html", clipboardMarkerHtml(marker));
    } catch {
      // Keep the internal object paste available even if the system clipboard
      // refuses the payload; paste then falls back to the external content.
    }
  };
  const readClipboardMarker = (data: DataTransfer | null): string => {
    if (!data) return "";
    try {
      const direct = data.getData(CLIPBOARD_OBJECT_MIME);
      if (direct) return direct;
      return markerFromHtml(data.getData("text/html") || "");
    } catch {
      return "";
    }
  };

  const createPasteQueue = () => ({ tail: Promise.resolve(), readyFor: null as HistoryRequest | null });
  let pasteQueue = createPasteQueue();

  // Detach outstanding clones on a successful document switch. An open that
  // rolls back keeps its queue and applies it once the original label is idle.
  const resetPasteQueue = () => { pasteQueue = createPasteQueue(); };

  const storeClipboard = (
    active: fabric.FabricObject,
    action: "copy" | "cut" = "copy",
  ): ClipboardEntry | null => {
    if (hasPdfPageLayer(active)) {
      pdfPageActionNotice = action;
      return null;
    }
    pdfPageActionNotice = null;
    pasteRequest++;
    clipboardAvailable = true;
    const source = active.clone().catch((error) => {
      if (clipboard?.source === source) clipboardAvailable = false;
      console.error("Could not copy selection:", error);
      return null;
    });
    clipboard = { source, offset: 0, marker: clipboardMarker(), documentIdentity };
    return clipboard;
  };

  const copySelection = () => {
    const active = canvas?.getActiveObject();
    if (!active) return;
    storeClipboard(active, "copy");
  };

  const cutSelection = (prepared?: ClipboardEntry, approvedCount = 0) => {
    if (!canvas) return Promise.resolve();
    const active = canvas.getActiveObject();
    if (!active) return Promise.resolve();
    if (hasPdfPageLayer(active)) {
      pdfPageActionNotice = "cut";
      return Promise.resolve();
    }
    return withEditIntent(async olderHistory => {
      const objects = active instanceof fabric.ActiveSelection ? [...active.getObjects()] : [active];
      const commandEpoch = documentEpoch;
      const copied = prepared ?? storeClipboard(active, "cut");
      if (!copied) return;
      const stored = await copied.source;
      if (!stored) return;
      await applyWhenDocumentIdle(olderHistory, () => {
        if (
          !canvas ||
          documentEpoch !== commandEpoch ||
          !objects.every((object) => canvas!.getObjects().includes(object))
        ) return;

        // A clone may have waited for another edit. Never cut past a
        // newly added reference without a fresh decision.
        if (affectedByRemoval(objects) > approvedCount) return;
        canvas.discardActiveObject();
        canvas.remove(...objects);
        selection = null;
        refreshCanvas();
        commit();
      });
    });
  };

  const pasteSelection = () => {
    const copied = clipboard;
    if (!copied) return;
    const queue = pasteQueue;
    const previous = queue.tail;
    const insertion = withEditIntent(async olderHistory => {
      const stored = await copied.source;
      if (!stored || queue !== pasteQueue) return;
      if (hasPdfPageLayer(stored)) {
        pdfPageActionNotice = "paste";
        return;
      }
      const clone = await stored.clone();
      // Decode before joining the insertion queue. A usable later paste can
      // release an earlier paste waiting on Undo without reversing FIFO order.
      if (olderHistory && historyRequest === olderHistory && queue === pasteQueue) {
        queue.readyFor = olderHistory;
        wakePendingEdits();
      }
      await previous;
      await applyWhenDocumentIdle(olderHistory, () => {
        if (queue !== pasteQueue) {
          clone.dispose();
          return;
        }
        if (insertClone(clone, copied.offset + 10, "paste", copied.documentIdentity === documentIdentity)) copied.offset += 10;
      }, queue);
    }).catch(error => console.error("Could not paste selection:", error));
    queue.tail = Promise.all([previous, insertion]).then(() => {});
    return queue.tail;
  };

  const selectAllObjects = () => {
    if (!canvas) return;
    selectUnlockedLayers(canvas.getObjects().filter(object => {
      if (!object.visible) return false;
      const meta = readPdfPageMeta(object);
      // Select the same background that can be hit on the editing canvas.
      return meta === null || meta.pageId === pdfActivePageId;
    }));
    refreshCanvas();
  };

  // Arrow-key nudge. Moves are coalesced into one undo step per key press (see onKeyup).
  let spaceHeld = false;
  let panState = $state<{ pointerId: number; x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const nudge = (dx: number, dy: number) => {
    if (!canvas) return;
    const active = canvas.getActiveObject();
    if (!active) return;
    pendingNudge ??= { movement: new Map(), releaseHistory: holdHistory(historyRequest) };
    const { movement, savedMovement } = pendingNudge;
    const wasMoving = movement.size > 0;
    CanvasUtils.nudge(active, dx, dy, movement);
    canvas.renderAll();
    rev++;
    // Protect movement on keydown. Repeating a key does not serialize the
    // whole document. Recheck at a return to the origin or a mid-gesture save.
    const atSave = savedMovement && movement.size === savedMovement.size &&
      [...movement].every(([member, delta]) => {
        const saved = savedMovement.get(member);
        return saved && saved.x === delta.x && saved.y === delta.y;
      });
    if (movement.size || wasMoving) {
      const recheck = !movement.size || !!atSave;
      dirty = recheck ? contentChanged() : true;
      clearOutdatedSaveNotice(recheck);
    }
  };
  let launcherEnterHeld = false;
  const onKeyup = (event: KeyboardEvent) => {
    if (event.key === "Enter") launcherEnterHeld = false;
    if (replacementBusy) {
      spaceHeld = false;
      finishNudge();
      return;
    }
    if (replacementPrompt) {
      spaceHeld = false;
      flushPendingNudge();
      return;
    }
    if (event.code === "Space") spaceHeld = false;
    if (event.key !== "Shift") flushPendingNudge();
  };

  function trackMenuFocus(menu: HTMLElement) {
    let previous: { menuWidth: number; buttonStart: number; buttonWidth: number } | undefined;
    let followFocus = true;

    function update(cause: "focus" | "layout" | "scroll" | "key") {
      // Pointer focus also starts a new reading position for this control.
      const button = menu.querySelector<HTMLElement>("button:focus");
      if (!button) return;
      const bounds = menu.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      // Scrolling changes the on-screen bounds, but not the button's place
      // in the strip. A reflow can change that place in a same-width menu.
      const start = rect.left - bounds.left + menu.scrollLeft;
      // The sum can vary by a fraction of a pixel during a real scroll on
      // scaled displays. Size notifications independently recheck the layout.
      const reading = cause === "scroll" && previous && previous.menuWidth === bounds.width &&
        Math.abs(previous.buttonStart - start) <= 0.5 && previous.buttonWidth === rect.width;
      previous = { menuWidth: bounds.width, buttonStart: start, buttonWidth: rect.width };
      if (cause !== "focus" && (reading || !followFocus)) {
        followFocus = rect.left >= bounds.left - 0.5 && rect.right <= bounds.right + 0.5;
        return;
      }
      followFocus = true;
      if (!button.matches(":focus-visible") || menu.scrollWidth <= menu.clientWidth) return;
      if (cause === "focus" && button === menu.querySelector<HTMLElement>("button:enabled") && rect.right + menu.scrollLeft <= bounds.right) {
        menu.scrollLeft = 0;
      } else if (rect.left < bounds.left) {
        menu.scrollLeft += Math.floor(rect.left - bounds.left);
      } else if (rect.right > bounds.right) {
        menu.scrollLeft += Math.ceil(rect.right - bounds.right);
      }
    }

    const onFocus = () => update("focus");
    // Switching back to the keyboard need not dispatch another focusin.
    const onKey = () => update("key");
    const onScroll = () => update("scroll");
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => update("layout"));
    observer?.observe(menu);
    // The breakpoint also changes button padding. Changes to a preceding item
    // can move the focused button.
    for (const item of menu.children) observer?.observe(item, { box: "border-box" });
    menu.addEventListener("focusin", onFocus);
    menu.addEventListener("keydown", onKey);
    menu.addEventListener("scroll", onScroll);
    return () => {
      observer?.disconnect();
      menu.removeEventListener("focusin", onFocus);
      menu.removeEventListener("keydown", onKey);
      menu.removeEventListener("scroll", onScroll);
    };
  }

  let moreButton = $state<HTMLButtonElement>();
  let moreMenuEl = $state<HTMLDivElement>();
  let moreOpen = $state(false);
  let moreFocusLast = false;
  const canClearCanvas = $derived.by(() => {
    // Fabric's entire stack is cleared, including objects outside the paper.
    void rev;
    return moreOpen && !replacementBusy && !historyRestoring && !!canvas?.size();
  });
  let languageMenuOpen = $state(false);
  let languageFocusToken = 0;

  function closeMore() {
    languageMenuOpen = false;
    moreOpen = false;
    moreButton?.focus();
  }

  function mountDocumentMenu(menu: HTMLElement) {
    if (!moreButton) return;
    return mountHeaderMenu(menu, moreButton, () => {
      languageMenuOpen = false;
      moreOpen = false;
    }, "document", moreFocusLast);
  }

  async function focusLanguageOption() {
    const token = ++languageFocusToken;
    await tick();
    if (token !== languageFocusToken || !moreOpen || !languageMenuOpen) return;
    const menu = moreMenuEl;
    const current = menu?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    (current ?? menu?.querySelector<HTMLElement>('[role="menuitemradio"]'))?.focus();
  }

  function toggleLanguageOptions() {
    if (languageMenuOpen) {
      languageMenuOpen = false;
      languageFocusToken++;
      moreMenuEl?.querySelector<HTMLButtonElement>('[data-more="language"]')?.focus({ preventScroll: true });
    } else {
      languageMenuOpen = true;
      void focusLanguageOption();
    }
  }

  function collapseLanguageOptions() {
    languageMenuOpen = false;
    languageFocusToken++;
    moreMenuEl?.querySelector<HTMLButtonElement>('[data-more="language"]')?.focus({ preventScroll: true });
  }

  function chooseLanguageFromMenu(option: InterfaceLocale) {
    changeInterfaceLocale(option);
    closeMore();
    // A translation can move More out of a horizontally scrolling strip.
    void tick().then(() => {
      if (moreButton && document.activeElement === moreButton) {
        moreButton.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });
  }

  function documentMenuKeys(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      if (languageMenuOpen) collapseLanguageOptions();
      else closeMore();
      return;
    }
    if (event.key === "Tab") {
      closeMore();
      return;
    }
    const active = document.activeElement;
    if (languageMenuOpen && event.key === "ArrowLeft") {
      event.preventDefault();
      collapseLanguageOptions();
      return;
    }
    if (event.key === "ArrowRight" && active instanceof HTMLElement && active.dataset.more === "language") {
      event.preventDefault();
      if (!languageMenuOpen) {
        languageMenuOpen = true;
        void focusLanguageOption();
      }
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    if (buttons.length === 0) return;
    const index = buttons.indexOf(active as HTMLButtonElement);
    const offsets: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
    if (event.key === "Home") {
      event.preventDefault();
      buttons[0].focus();
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      buttons[buttons.length - 1].focus();
      return;
    }
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const next = ((index < 0 ? (offsets[event.key] > 0 ? -1 : 0) : index) + offsets[event.key] + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  function mountPrinterMenu(menu: HTMLElement) {
    return mountHeaderMenu(menu, deviceButton, () => { printerPanel = null; }, "printer", focusDisconnect);
  }

  let propsPanel: PropsPanel;

  let nameButton: HTMLButtonElement;
  let renameDraft = $state<string | null>(null);
  let invalidName = $state(false);
  function focusRename(dialog: HTMLElement) {
    const release = focusEditorDialog(dialog, nameButton);
    const input = dialog.querySelector("input");
    input?.focus();
    input?.select();
    return release;
  }

  function beginRename() {
    flushPendingNudge();
    invalidName = false;
    renameDraft = documentTitleIsAutomatic ? "" : documentTitle;
  }

  function confirmRename() {
    if (renameDraft === null || replacementBusy || replacementPrompt || historyRestoring) return;
    const title = renameDraft.trim();
    if (!title || title.length > 200) {
      invalidName = true;
      return;
    }
    renameDraft = null;
    if (!documentTitleIsAutomatic && title === documentTitle) return;
    renameRevision++;
    documentTitle = title;
    documentTitleIsAutomatic = false;
    documentChanged();
  }

  $effect(() => {
    if (replacementPrompt || replacementBusy) renameDraft = null;
    if (editorInert || replacementPrompt || historyRestoring || !moreOpen) {
      moreOpen = false;
      languageMenuOpen = false;
    }
  });

  // tokens.css only opts into base-select when :open is available.
  // Keep system pickers and selection-only controls on their native path.
  const isClosedDocumentSelect = (target: Element | null) =>
    target instanceof HTMLSelectElement && target === document.activeElement &&
    target.hasAttribute("data-document-history") &&
    getComputedStyle(target).appearance === "base-select" && !target.matches(":open");

  const onKeydown = (e: KeyboardEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const inField = Boolean(target?.closest("input, textarea, select, [contenteditable='true'], .font-trigger, .font-tools"));
    // Buttons and links keep their native Enter/Space activation. Only the
    // canvas/background uses Space for panning.
    const inNativeControl = Boolean(target?.closest("button, summary, a[href], [role='button']"));
    const active = canvas?.getActiveObject();
    const editingText = active instanceof fabric.IText && active.isEditing;
    const modifier = e.ctrlKey || e.metaKey;
    const key = e.key.toLocaleLowerCase();

    if (replacementPrompt || textDialogOpen || e.isComposing || e.keyCode === 229) return;
    if (target?.closest(".edit-menu")) return;
    if (renameDraft !== null) {
      if (e.key === "Escape") renameDraft = null;
      if (e.key === "Enter" && target instanceof HTMLInputElement) {
        e.preventDefault();
        confirmRename();
      }
      return;
    }
    if (printerMenuOpen) {
      if (e.key === "Escape" || e.key === "Tab") {
        if (e.key === "Escape") e.preventDefault();
        printerPanel = null;
        deviceButton.focus();
      } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        if (!printerMenu) return;
        const first = printerMenu.querySelector<HTMLButtonElement>("button")!;
        const last = printerMenu.querySelector<HTMLButtonElement>("button:last-of-type")!;
        const goLast = e.key === "End" || (e.key !== "Home" && document.activeElement === first);
        (goLast ? last : first).focus();
      } else if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      return;
    }
    if (moreOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMore();
      } else if (e.key === "Tab") closeMore();
      else if (e.key.startsWith("Arrow")) e.preventDefault();
      return;
    }
    if (newPaper) {
      if (e.key === "Escape") newPaper = null;
      return;
    }
    if (e.key === "Escape" && flipDialogOpen) {
      closeFlipDialog();
      return;
    }
    if (flipDialogOpen) return;

    if (e.key === "Escape" && contextMenu.open) {
      contextMenu.open = false;
      return;
    }
    if (e.key === "Escape" && tableMenu.open) {
      closeTableMenu();
      return;
    }
    if (e.key === "Escape" && shortcutsOpen) {
      closeShortcuts();
      return;
    }
    if (diagnosticOpen) {
      if (e.key === "Escape") diagnosticOpen = false;
      return;
    }
    if (e.key === "Escape" && aboutOpen) {
      closeAbout();
      return;
    }
    if (e.key === "Escape" && deviceInfoOpen) {
      closeDeviceInfo();
      return;
    }

    // Keep warning controls and their scrollable explanations native.
    if (target?.closest(".browser-warning, .save-failure")) return;

    if (overlayOpen) return;

    if (!inField && !editingText) {
      if (e.code === "Space") {
        // Only the canvas/background pans with Space; buttons and links keep
        // their native activation. Non-Space shortcuts below still apply.
        if (!inNativeControl) {
          e.preventDefault();
          spaceHeld = true;
        }
        return;
      }
      if (key === "?") {
        e.preventDefault();
        openShortcuts();
        return;
      }
      if (modifier && key === "0") {
        e.preventDefault();
        zoomToFit();
        return;
      }
      if (modifier && key === "1") {
        e.preventDefault();
        canvas?.resetVirtualZoom();
        return;
      }
    }

    if (modifier && (key === "z" || key === "y")) {
      if (editingText) return;
      if (inField) {
        const historyKey = !e.altKey && e.ctrlKey !== e.metaKey && (key === "z" || (e.ctrlKey && !e.shiftKey));
        const closedFont = target === document.activeElement && target?.matches('.font-trigger[aria-expanded="false"]');
        if (e.defaultPrevented || !historyKey || !(closedFont || isClosedDocumentSelect(target))) return;
      }
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo();
      else undo();
      return;
    }
    if (modifier && key === "d") {
      if (inField || editingText || !active) return;
      e.preventDefault();
      void duplicateSelection();
      return;
    }
    // Copy, cut and paste stay with the browser's synchronous clipboard
    // events. The copy/cut handlers store the internal object and put a
    // marker in clipboardData; the paste handler compares that marker with
    // the clipboard so the most recent copy wins, whether it came from the
    // editor or from another application. The context menu publishes the
    // same marker through the same native events.
    if (modifier && key === "a") {
      if (inField || editingText || !canvas?.size()) return;
      e.preventDefault();
      selectAllObjects();
      return;
    }
    if (modifier && key === "g") {
      if (inField || editingText || !active) return;
      e.preventDefault();
      if (e.shiftKey) ungroupSelection();
      else groupSelection();
      return;
    }

    if (!inField && !editingText && e.key === "Escape") {
      if (cancelColumnDrag) {
        e.preventDefault();
        cancelColumnDrag();
        return;
      }
      const previous = canvas?.cancelMarquee();
      if (lockedFocus.length) {
        lockedFocus = [];
        e.preventDefault();
      }
      if (previous) {
        e.preventDefault();
        selectUnlockedLayers(previous);
        refreshCanvas();
        return;
      }
    }
    if (!inField && !editingText && active && e.key === "Escape") {
      if (active instanceof PaperTable && tableSelection?.table === active &&
          tableSelection.kind !== "all") {
        tableSelection = {
          table: active, kind: "all", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0,
        };
        canvas?.renderAll();
        return;
      }
      canvas?.discardActiveObject();
      selection = null;
      refreshCanvas();
      return;
    }

    if (!inField && !editingText && active && e.key.startsWith("Arrow")) {
      if (target?.closest("footer.status")) return;
      // Let the focused menu scroll without moving the selected artwork.
      const menu = target?.closest(".topbar-menu, .edit-strip");
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && menu && menu.scrollWidth > menu.clientWidth) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      if (e.key === "ArrowLeft") nudge(-step, 0);
      else if (e.key === "ArrowRight") nudge(step, 0);
      else if (e.key === "ArrowUp") nudge(0, -step);
      else if (e.key === "ArrowDown") nudge(0, step);
      return;
    }

    if (e.key !== "Delete" && e.key !== "Backspace") return;
    if (inField || editingText) return;
    if (active) {
      e.preventDefault();
      deleteSelection();
    }
  };

  function openPrinterMenu(last = false) {
    if ($connectionState !== "connected" || connectDisabled || editorInert) return;
    focusDisconnect = last;
    printerPanel = { session: $connectionSessionRevision, view: "menu" };
  }

  async function requestDisconnect() {
    if (!printerMenuOpen || connectDisabled || editorInert) return;
    closeDeviceInfo();
    try {
      await disconnect();
    } catch (e) {
      console.error("Printer disconnect failed:", e);
    }
  }

  const onConnectClick = async () => {
    if (connectDisabled) return;
    if ($connectionState === "connected") {
      if (printerMenuOpen) closeDeviceInfo();
      else openPrinterMenu();
      return;
    }
    try {
      if ($connectionState === "error") {
        // Only retry the failed shutdown; the next click connects again.
        await recoverConnection();
        return;
      }
      await connect(nativeConnectOptions(automation, get(connectionType)));
    } catch (e) {
      console.error("Printer connection failed:", e);
    }
  };

  const hasAnyTransport = $derived(
    $availableTransports.webBluetooth ||
      $availableTransports.webSerial ||
      $availableTransports.capacitorBle,
  );
  // Browser warnings wait for the real detection and are read once per load.
  let transportsDetected = $state(false);
  // The security context is fixed until a new page load. Distinguish a page
  // served over an untrusted address from a browser that really lacks both
  // interfaces, so the explanation and its action match the actual cause.
  // A native host has no HTTPS/Web Bluetooth relationship to explain here.
  const insecureContext = isInsecureContext();
  const insecureTransportContext = $derived(
    transportsDetected && !hasAnyTransport && insecureContext && !$nativeHost,
  );
  let canvasReadStatus = $state<CanvasReadStatus>("ok");
  // The switch exists only when the employee has a real choice; a host that
  // exposes one transport does not get a dead or single-option control.
  const availableTransportCount = $derived(
    Number($availableTransports.webBluetooth) +
      Number($availableTransports.webSerial) +
      Number($availableTransports.capacitorBle),
  );
  const showTransportSwitch = $derived(
    availableTransportCount > 1 && $connectionState === "disconnected",
  );
  let statusLocale = $state<InterfaceLocale>(readInterfaceLocale());
  const languageLabels = $derived(localizedLabels(interfaceLanguageText, statusLocale));
  const changeInterfaceLocale = (next: string) => {
    if (!isInterfaceLocale(next) || next === statusLocale) return;
    // The storage event only reaches other tabs, so apply the live editor
    // immediately and persist the same NiimBlue `locale` value for reopening.
    statusLocale = next;
    saveInterfaceLocale(next);
  };
  $effect(() => {
    applyDocumentLanguage(statusLocale);
  });
  const iconLabels = $derived(localizedLabels(iconPickerText, statusLocale));
  const toolRailLabels = $derived(localizedLabels(toolRailText, statusLocale));
  const layerLabels = $derived(localizedLabels(layersText, statusLocale));
  const pdfOutputLabels = $derived(localizedLabels(pdfOutputText, statusLocale));
  const propsPanelLabels = $derived(localizedLabels(propsPanelText, statusLocale));
  const presetLabels = $derived(localizedLabels(labelPresetsText, statusLocale));
  const libraryLabels = $derived(localizedLabels(libraryText, statusLocale));
  const storageDegradationText = $derived.by(() => {
    if (storageUnavailableDetail !== null) {
      return libraryLabels.problem({
        code: "hybrid-storage-unavailable",
        detail: storageUnavailableDetail,
      });
    }
    return storageWarning ? libraryLabels.warning(storageWarning) : null;
  });
  const startupLabels = $derived(localizedLabels(startupNoticeTexts, statusLocale));
  const replacePromptLabels = $derived(localizedLabels(replacePromptText, statusLocale));
  const labelFlipLabels = $derived(localizedLabels(labelFlipText, statusLocale));
  const paperTableLabels = $derived(localizedLabels(paperTableText, statusLocale));
  const tableSelectionProp = $derived.by(() => {
    void rev;
    void selectionRevision;
    const active = selection;
    if (!(active instanceof PaperTable)) return null;
    const state = tableSelectionFor(active);
    const view = paperTableSelectionView(
      active, state.kind, state.anchorRow, state.anchorColumn, state.focusRow, state.focusColumn,
    );
    return view ? { kind: view.kind, ...view.rect } : null;
  });
  const tableConfirmView = $derived.by(() => {
    const state = tableConfirm;
    if (!state) return null;
    const l = paperTableLabels;
    if (state.kind === "error") {
      return {
        kind: "error" as const,
        title: l.operationErrorTitle,
        message: paperTableOperationReasonText(state.problem, l.lang),
        detail: "",
        items: [] as { location: string; text: string }[],
        confirmLabel: "",
        cancelLabel: l.close,
        danger: false,
      };
    }
    const sources = state.kind === "merge" ? state.texts : state.lost;
    const items = sources.map(entry => ({
      location: l.cellLocation(entry.row + 1, entry.column + 1),
      text: entry.text,
    }));
    if (state.kind === "merge") {
      return {
        kind: "merge" as const,
        title: l.mergeConfirmTitle,
        message: l.mergeConfirmMessage(state.texts.length),
        detail: l.mergeConfirmDetail,
        items,
        confirmLabel: l.confirmMerge,
        cancelLabel: l.cancel,
        danger: false,
      };
    }
    return {
      kind: state.kind,
      title: state.kind === "delete-rows" ? l.deleteRowsConfirmTitle : l.deleteColumnsConfirmTitle,
      message: l.deleteConfirmMessage(state.lost.length),
      detail: l.deleteConfirmDetail,
      items,
      confirmLabel: l.confirmDelete,
      cancelLabel: l.cancel,
      danger: true,
    };
  });

  // Keep the active table selection clamped to the live structure and paint
  // only the upper-canvas editor overlay; serialized and printed output stay
  // completely free of selection, headers and guides.
  $effect(() => {
    void rev;
    const active = selection;
    if (active instanceof PaperTable) {
      const next = tableSelectionFor(active);
      if (
        !tableSelection ||
        tableSelection.table !== active ||
        tableSelection.kind !== next.kind ||
        tableSelection.anchorRow !== next.anchorRow ||
        tableSelection.anchorColumn !== next.anchorColumn ||
        tableSelection.focusRow !== next.focusRow ||
        tableSelection.focusColumn !== next.focusColumn
      ) {
        tableSelection = next;
      }
    } else if (tableSelection) {
      tableSelection = null;
    }
  });
  $effect(() => {
    const currentCanvas = canvas;
    void rev;
    void selectionRevision;
    if (!currentCanvas) return;
    const active = selection;
    if (
      !(active instanceof PaperTable) ||
      isObjectLocked(active) ||
      !tableSelection ||
      tableSelection.table !== active ||
      !currentCanvas.getObjects().includes(active)
    ) {
      currentCanvas.setTableEditorOverlay(null);
      return;
    }
    const view = paperTableSelectionView(
      active, tableSelection.kind, tableSelection.anchorRow, tableSelection.anchorColumn,
      tableSelection.focusRow, tableSelection.focusColumn,
    );
    if (!view) {
      currentCanvas.setTableEditorOverlay(null);
      return;
    }
    currentCanvas.setTableEditorOverlay({ table: active, rect: view.rect, kind: view.kind });
  });
  let iconPickerOpen = $state(false);
  const imageImportLabels = $derived(localizedLabels(imageImportText, statusLocale));
  const zplImportLabels = $derived(localizedLabels(zplImportText, statusLocale));
  const pdfImportLabels = $derived(localizedLabels(pdfImportText, statusLocale));
  const ungroupLabels = $derived(localizedLabels(ungroupText, statusLocale));
  const pdfPageActionLabels = $derived(localizedLabels(pdfPageActionText, statusLocale));
  const clipboardLabels = $derived(localizedLabels(clipboardText, statusLocale));
  const canvasMenuLabels = $derived(localizedLabels(canvasMenuText, statusLocale));
  const shortcutsLabels = $derived(localizedLabels(shortcutsDialogText, statusLocale));
  const statusText = $derived(localizedLabels(printerStatusText, statusLocale));
  const editorStatusLabels = $derived(localizedLabels(editorStatusText, statusLocale));
  const editorDocumentStateKey = $derived(editorDocumentState({
    historyRestoring,
    historyRestoreFailed,
    startupPreparing,
    hasDefaultTemplate,
    dirty,
  }));
  const topbarLabels = $derived(localizedLabels(topbarText, statusLocale));
  const displayTitle = $derived(documentTitleIsAutomatic ? topbarLabels.untitled : documentTitle);
  const connectedPrinterName = $derived(formatPrinterIdentity($printerMeta, $printerInfo, topbarLabels.connectedPrinter));
  const aboutLabels = $derived(localizedLabels(aboutText, statusLocale));
  const browserWarningLabels = $derived(localizedLabels(browserWarningText, statusLocale));
  const deviceInfoLabels = $derived(localizedLabels(deviceInfoDialogText, statusLocale));
  // A firmware upload ends with a disconnect, which closes the device dialog.
  // Keep its outcome visible outside that dialog until the employee dismisses
  // it or starts a new connection; while the dialog is open it already shows
  // the same app-owned status.
  const firmwareNotice = $derived.by((): { text: string; alert: boolean } | null => {
    const update = $firmwareUpdate;
    if (update === undefined || update.state === "running") return null;
    const labels = deviceInfoLabels;
    if (update.state === "succeeded") {
      // The upload is complete but the app may still be closing the link;
      // only claim the printer was disconnected after that settles.
      if (update.finalizing === true) return null;
      return {
        text: update.disconnectError === undefined
          ? labels.firmwareSucceeded
          : labels.firmwareSucceededDisconnectFailed,
        alert: false,
      };
    }
    if (update.state === "interrupted") {
      return {
        text: update.commit === "not-sent"
          ? labels.firmwareInterrupted
          : labels.firmwareInterruptedCommitUnconfirmed,
        alert: true,
      };
    }
    return {
      text: update.detail === undefined
        ? labels.firmwareFailed
        : `${labels.firmwareFailed}${labels.errorSeparator}${update.detail}`,
      alert: true,
    };
  });
  const aboutVersion = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "";
  const footerConnection = $derived(
    $connectionState === "disconnected" && $connectionError ? "failed" : $connectionState,
  );
  const connectDisabled = $derived(
    $connectionState === "connecting" || $connectionState === "disconnecting" ||
      ($connectionState === "connected" && $printState !== "idle") ||
      ($connectionState === "disconnected" && !hasAnyTransport),
  );
  // A browser tooltip can outlive the chooser. Expose failure text only on demand.
  const connectionDiagnostic = $derived(
    $connectionFailure ? connectionFailureText(topbarLabels, $connectionFailure)
      : $connectionError ? topbarLabels.connectionFailed($connectionError) : "",
  );
  const connectTitle = $derived(
    $connectionState === "connected" ? topbarLabels.printerMenu
      : $connectionState !== "disconnected" || hasAnyTransport || connectionDiagnostic ? ""
      : $nativeHost ? topbarLabels.nativeNoTransportTitle
      : insecureTransportContext ? topbarLabels.noTransportInsecureTitle
      : topbarLabels.noTransportTitle,
  );
  let diagnosticButton = $state<HTMLButtonElement>();
  let diagnosticOpen = $state(false);
  $effect(() => {
    if (!connectionDiagnostic || (footerConnection !== "failed" && footerConnection !== "error")) {
      diagnosticOpen = false;
    }
  });

  // Retain same-draft choices only in the normal dialog. When an ordinary
  // quick job needs confirmation, mount a fresh preview for that opening.
  const normalPreview = $state({ open: false });
  const quickConfirmation = $state({ open: false });
  const printDialogOpen = $derived(normalPreview.open || quickConfirmation.open);
  let printDialogAutoPrint = $state(false);
  // Print-start revision when this opening was armed. The automatic send is
  // consumed if an employee task has claimed the printer since then, even if
  // that task already finished while the startup document was still loading.
  let printDialogAutoPrintBaseline = $state(0);
  let newPaper = $state.raw<{ initial: LabelProps; opener: HTMLButtonElement } | null>(null);
  let flipDialogOpen = $state(false);
  let flipDialogOpener = $state<HTMLButtonElement>();
  const openFlipDialog = (opener?: HTMLButtonElement) => {
    if (!canvas) return;
    flushPendingNudge();
    if (!canvas.getObjects().length || rotateTogether) {
      chooseLabelFlip("rotate");
      return;
    }
    flipDialogOpener = opener;
    contextMenu.open = false;
    flipDialogOpen = true;
  };
  const closeFlipDialog = () => {
    if (!flipDialogOpen) return;
    flipDialogOpen = false;
    const opener = flipDialogOpener;
    flipDialogOpener = undefined;
    void tick().then(() => {
      const target = opener?.isConnected && !opener.disabled
        ? opener
        : document.querySelector<HTMLButtonElement>(".rotate-paper");
      if (target?.isConnected && !target.disabled) target.focus();
    });
  };
  let pdfPagesOpen = $state(false);
  let pdfPagesOpener = $state<HTMLButtonElement>();
  let pdfPagesOpenEpoch = 0;
  const openPdfPages = () => {
    if (!canvas || replacementPrompt || replacementBusy || historyRestoring || pdfPagesOpen || overlayOpen) return;
    flushPendingNudge();
    pdfPagesOpenEpoch = documentEpochVersion;
    pdfPagesOpener = document.querySelector<HTMLButtonElement>('[data-category="pdf"]') ?? undefined;
    pdfPagesOpen = true;
  };
  const closePdfPages = (returnFocus = true) => {
    if (!pdfPagesOpen) return;
    pdfPagesOpen = false;
    const opener = pdfPagesOpener;
    pdfPagesOpener = undefined;
    if (!returnFocus) return;
    void tick().then(() => {
      if (opener?.isConnected && !opener.disabled && !opener.closest("[inert]")) opener.focus();
    });
  };
  $effect(() => {
    if (pdfPagesOpen && documentEpochVersion !== pdfPagesOpenEpoch) {
      pdfPagesOpen = false;
      pdfPagesOpener = undefined;
    }
  });
  let linkedArchive = $state.raw<ArchiveTarget>();
  let pendingDelete: ArchiveTarget | undefined;
  let lateDeleteFailure = $state.raw<LibraryProblem>();
  let archiveRevision = $state(0);
  let archiveIssue = $state<"changed" | "missing" | "unreadable">();
  const archiveWarning = $derived(archiveIssue && libraryLabels.archiveIssue[archiveIssue]);
  // A confirmed delete and a save can commit in either order. Only an
  // actual loss invalidates earlier requests. A later copy can still win.
  let archiveIntent = 0;
  let archiveLoss = 0;
  let archiveCheck = 0;
  let checkAfterWrite = false;

  const linkArchive = (target?: ArchiveTarget) => {
    archiveCheck++;
    archiveIssue = undefined;
    linkedArchive = target;
  };

  const loseArchive = (target: ArchiveTarget, result: DeleteLabelResult, intent = ++archiveIntent) => {
    if (!sameArchive(linkedArchive, target)) return;
    linkArchive();
    archiveLoss = intent;
    // Retain font provenance, but no history entry can stand in for an
    // archive that no longer exists. A later explicit save sets a new baseline.
    if (cleanContent) cleanContent = { ...cleanContent, fingerprint: "diverged" };
    savedNotice = undefined;
    dirty = true;
    if (result !== "deleted") archiveIssue = result;
  };

  const verifyLinkedArchive = async () => {
    const target = linkedArchive;
    if (!target) return;
    const check = ++archiveCheck;
    // Do not mistake our own unacknowledged write for an external change.
    if ((pendingDelete && sameArchive(target, pendingDelete)) ||
        [...pendingLibraryWrites].some(write => write.targetId === target.id)) {
      checkAfterWrite = true;
      return;
    }
    checkAfterWrite = false;
    try {
      const result = await LocalStoragePersistence.labelRecordStatus(target.id, target.storageRaw);
      if (check !== archiveCheck || target !== linkedArchive) return;
      if (result !== "current") loseArchive(target, result);
      else archiveIssue = undefined;
    } catch {
      if (check === archiveCheck && target === linkedArchive) archiveIssue = "unreadable";
    }
  };

  const onArchiveChange = () => {
    if (libraryOpen) archiveRevision++;
    void verifyLinkedArchive();
  };

  const beginArchiveDelete = (target: ArchiveTarget) => {
    const identity = documentIdentity;
    const intent = ++archiveIntent;
    pendingDelete = target;
    lateDeleteFailure = undefined;
    if (sameArchive(linkedArchive, target)) archiveCheck++;
    return (result?: DeleteLabelResult, failure?: LibraryProblem) => {
      pendingDelete = undefined;
      if (result) loseArchive(target, result, intent);
      if (failure && identity === documentIdentity) lateDeleteFailure = failure;
      if (checkAfterWrite) void verifyLinkedArchive();
    };
  };
  let saveButton = $state<HTMLButtonElement>();
  let saveOpen = $state(false);
  type SaveFailure = {
    session: number; draftTitle: string; title: string; csv: boolean; fonts: boolean; problem: LibraryProblem;
  };
  // Dismissing a notification is independent of the per-document retry.
  // Keep only form values. A retry must serialize the live canvas and data.
  let lateSaveFailure = $state.raw<SaveFailure>();
  let saveRetry = $state.raw<SaveFailure>();
  // A locally installed face can still resolve identically after saving
  // without its file. Report portability separately from binding changes.
  let fontsOmitted = $state(false);
  let savedNotice = $state.raw<{ title: string; laterEdits: boolean }>();
  // The full submitted draft includes intentionally omitted resources.
  // Returning to it retires the later-edit message even when the stored
  // subset still requires a discard warning. Never rescan on key repeat.
  let submittedDraftFingerprint = "";
  const clearOutdatedSaveNotice = (recheck = true) => {
    if (!savedNotice) return;
    if (savedNotice.laterEdits !== dirty ||
        (recheck && savedNotice.laterEdits && documentFingerprint("content") === submittedDraftFingerprint)) {
      savedNotice = undefined;
    }
  };
  $effect(() => {
    if (!savedNotice) return;
    const timer = setTimeout(() => savedNotice = undefined, 3200);
    return () => clearTimeout(timer);
  });

  function openSave() {
    if (!canvas || editorInert || textDialogOpen || replacementPrompt ||
        historyRestoring || startupPreparing || canvasGestureActive) return;
    // Commit active field and Fabric edits on the keyboard route as on click.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const selected = canvas.getActiveObject();
    if (selected instanceof TextboxExt && selected.isEditing) selected.exitEditing();
    if (replacementPrompt) return;
    flushPendingNudge();
    savedNotice = undefined;
    saveSession++;
    saveOpen = true;
  }

  let libraryButton = $state<HTMLButtonElement>();
  let libraryOpen = $state(false);
  $effect(() => {
    // Recheck the one linked record on acquisition and library open, even
    // when a background tab missed the best-effort cross-window notification.
    void libraryOpen;
    void verifyLinkedArchive();
  });
  let dataDialogOpen = $state(false);
  let dataButton = $state<HTMLButtonElement>();
  let dataDialogOpener = $state<HTMLButtonElement>();

  let appendOnOpen = $state(false);
  const openDataDialog = (opener?: HTMLButtonElement, append = false) => {
    appendOnOpen = append;
    dataDialogOpener = opener;
    dataDialogOpen = true;
  };

  let fontsButton = $state<HTMLButtonElement>();
  let fontsDialogOpen = $state(false);
  let deviceButton: HTMLButtonElement;
  let printerMenu = $state<HTMLElement>();
  let focusDisconnect = false;
  let restorePrinterFocus = $state(false);
  // A disconnect and reconnect may finish in the same render cycle.
  let printerPanel = $state<{ session: number; view: "menu" | "settings" } | null>(null);
  const currentPrinterPanel = $derived(
    $connectionState === "connected" && printerPanel?.session === $connectionSessionRevision
      ? printerPanel.view : null,
  );
  const deviceInfoOpen = $derived(currentPrinterPanel === "settings");
  const printerMenuOpen = $derived(currentPrinterPanel === "menu");
  const transportName = $derived(
    $connectionType === "serial" ? topbarLabels.serial :
      $connectionType === "capacitor-ble" ? topbarLabels.nativeBluetooth : topbarLabels.bluetoothTitle,
  );
  let printButton = $state<HTMLButtonElement>();
  let printPreviewOpener = $state<HTMLButtonElement>();

  // Clicking the header need not end a Fabric edit. Finish it before
  // selecting output rows or filtering off-paper dependencies. Consent
  // applies only to the edit, never to a queued print or quick send.
  function finishCalendarForOutput() {
    if (replacementPrompt) return false;
    const selected = canvas?.getActiveObject();
    if (selected?.labelDeskDates) {
      const field = document.activeElement;
      if (field instanceof HTMLTextAreaElement && field.closest(".props")) field.blur();
      if (selected instanceof TextboxExt && selected.isEditing) selected.exitEditing();
    }
    return !replacementPrompt;
  }

  const openPrintPreview = (opener?: HTMLButtonElement, autoPrint = false, preview = normalPreview) => {
    if (printDialogOpen || !finishCalendarForOutput()) return;
    printPreviewOpener = opener;
    printDialogAutoPrint = autoPrint;
    printDialogAutoPrintBaseline = autoPrint ? automationPrintBaseline : 0;
    preview.open = true;
  };

  // A rejected expected document is final for automation even if a fallback
  // (or the untouched starter) remains. An active link decision is not final
  // yet: the trigger waits for it to succeed or be discarded.
  const startupDocumentRejected = (): boolean => {
    if (!startupDocumentSettled) return false;
    if (startupDocumentFailed) return true;
    if (startupDocumentAdopted !== null) return false;
    if (startupDocumentExpectation === "none") return false;
    return !hasActiveLinkIntent();
  };

  const startupDocumentAccepted = (): boolean => {
    if (startupDocumentFailed) return false;
    // A link adopted during startup becomes the expected document, so a
    // usable link is accepted even when the page first expected a default.
    if (startupDocumentExpectation === "none") return true;
    return startupDocumentAdopted === startupDocumentExpectation;
  };

  const markStartupDocumentFailed = () => {
    if (startupDocumentAdopted !== null) return;
    startupDocumentFailed = true;
  };

  const automationStartupReady = (): boolean =>
    startupDocumentSettled &&
    startupDocumentAccepted() &&
    !startupPreparing &&
    !replacementBusy &&
    replacementPrompt === null &&
    activeReplacementSource === null &&
    pendingLinkIntent === null;

  /** An automatic dialog must not interrupt another editor window. */
  let textDialogOpen = $state(false);
  type TableCellEdit = {
    table: PaperTable;
    row: number;
    column: number;
    value: string;
    epoch: number;
    returnFocus: HTMLElement | null;
  };
  let tableCellEdit = $state<TableCellEdit | null>(null);
  const overlayOpen = $derived(
    renameDraft !== null || saveOpen ||
    printDialogOpen ||
    libraryOpen ||
    dataDialogOpen ||
    fontsDialogOpen ||
    deviceInfoOpen ||
    shortcutsOpen ||
    aboutOpen || diagnosticOpen ||
    iconPickerOpen ||
    flipDialogOpen || newPaper !== null ||
    pendingMirror !== null ||
    pdfPagesOpen ||
    tableCellEdit !== null ||
    tableConfirm !== null
  );
  // The native text dialog lives inside .main and supplies its own modality.
  const editorInert = $derived(replacementBusy || overlayOpen || replacementPrompt?.kind === "delete-dates");
  const automationBlockingDialogOpen = (): boolean => overlayOpen || textDialogOpen;

  // One-shot per page load, mirroring NiimBlue's startup subscription:
  // "immediately" only opens the print preview; "after_connect" opens it after
  // the first successful connection and, for a single label, lets the dialog
  // send once. Batch rows keep their existing manual confirmation. A manually
  // opened preview, a replacement in progress, a cancel or a later reconnect
  // never produces a second document or send.
  $effect(() => {
    void $connectionState;
    void startupDocumentSettled;
    void startupDocumentAdopted;
    void startupDocumentFailed;
    void startupPreparing;
    void replacementBusy;
    void replacementPrompt;
    void activeReplacementSource;
    void printDialogOpen;
    void batchEnabled;

    if (automation === undefined) return;

    if (automation.startPrint === "immediately") {
      if (automationImmediateHandled) return;
      // A rejected expected document consumes the one shot: neither a notice
      // dismissal nor a later connection may open or send the starter instead.
      if (startupDocumentRejected()) {
        automationImmediateHandled = true;
        return;
      }
      if (!automationStartupReady()) return;
      automationImmediateHandled = true;
      if (automationBlockingDialogOpen()) return;
      openPrintPreview(undefined, false);
      return;
    }

    if (automation.startPrint !== "after_connect") return;

    if (!automationConnectWaiting) return;

    // A lost connection or an employee-opened window consumes the one
    // automatic send instead of leaving it armed for a later reconnect.
    if ($connectionState !== "connected") {
      automationConnectWaiting = false;
      return;
    }
    // An expected link/default that failed, was superseded or was replaced
    // consumes the automatic send. The employee can still open the preview
    // and confirm the current document manually.
    if (startupDocumentRejected()) {
      automationConnectWaiting = false;
      return;
    }
    if (automationBlockingDialogOpen()) {
      automationConnectWaiting = false;
      return;
    }
    // A prompt or replacement that starts after startup belongs to the
    // employee; do not print the label they are about to replace. During the
    // startup flow itself (default/link import) the trigger waits instead.
    if (!startupPreparing && (replacementPrompt !== null || activeReplacementSource !== null)) {
      automationConnectWaiting = false;
      return;
    }
    if (!automationStartupReady()) return;
    automationConnectWaiting = false;
    openPrintPreview(undefined, !batchEnabled && !hasSequence && !printPdfOutputInfo.paged);
  });

  function closeDeviceInfo() {
    printerPanel = null;
    restorePrinterFocus = true;
  }

  $effect(() => {
    if (printerPanel && !currentPrinterPanel) closeDeviceInfo();
    if (printerMenuOpen && (editorInert || replacementPrompt || connectDisabled)) printerPanel = null;
  });

  // Disabled buttons lose focus even if no menu was open when the link dropped.
  $effect.pre(() => {
    if (($connectionState === "disconnecting" || $connectionState === "connecting") &&
        document.activeElement === deviceButton) restorePrinterFocus = true;
  });

  // Wait out shutdown, but never take focus back from another control.
  $effect(() => {
    if (!restorePrinterFocus || $connectionState === "disconnecting" || $connectionState === "connecting") return;
    restorePrinterFocus = false;
    void tick().then(() => {
      if (document.activeElement !== document.body || !deviceButton?.isConnected) return;
      if (!deviceButton.disabled) deviceButton.focus();
      else printButton?.focus();
    });
  });

  /** Local image drops and pastes belong to the editor, not to open dialogs. */
  const imageInputAllowed = (): boolean =>
    Boolean(canvas) &&
    !replacementBusy &&
    !replacementPrompt &&
    !automationBlockingDialogOpen();

  const onCanvasDragOver = (event: DragEvent) => {
    if (!imageInputAllowed() || !dataTransferHasFiles(event.dataTransfer)) return;
    // Allowing the drop keeps the browser from opening the local file.
    event.preventDefault();
  };

  const onCanvasDrop = (event: DragEvent) => {
    if (!imageInputAllowed() || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    const files = imageFilesFromDataTransfer(event.dataTransfer);
    if (files.length > 0) void insertImageFiles(files, "Dropped image");
  };

  /** Native clipboard events in a text field or an editing text object stay native. */
  const clipboardStaysNative = (event: ClipboardEvent): boolean => {
    const target = event.target instanceof Element ? event.target : null;
    if (moreOpen || printerMenuOpen || target?.closest(".edit-menu, .quick-menu, .transport-switch, .rail [role=menu], input, textarea, select, [contenteditable='true'], .font-trigger, .font-tools, .browser-warning, .save-failure")) {
      return true;
    }
    const active = canvas?.getActiveObject();
    return active instanceof fabric.IText && active.isEditing;
  };

  const objectClipboardAllowed = (event: ClipboardEvent): boolean =>
    !event.defaultPrevented &&
    imageInputAllowed() &&
    !clipboardStaysNative(event) &&
    Boolean(canvas?.getActiveObject());

  const onWindowCopy = (event: ClipboardEvent) => {
    if (!objectClipboardAllowed(event)) return;
    const entry = storeClipboard(canvas!.getActiveObject()!, "copy");
    if (!entry) {
      event.preventDefault();
      return;
    }
    writeClipboardMarker(event.clipboardData, entry.marker);
    // Without cancelling the default action the browser replaces the payload
    // with the document selection, which leaves an older external image on the
    // system clipboard even though the editor object was just copied.
    event.preventDefault();
  };

  // Delay replacing either clipboard until the user confirms. The original
  // cut event cannot write after awaiting a modal, so publish the usual
  // marker from the confirmation gesture via the existing copy command.
  const requestLinkedCut = () => {
    const active = canvas?.getActiveObject();
    if (!active || !canvas || hasPdfPageLayer(active)) return false;
    const count = affectedByRemoval(canvas.getActiveObjects());
    if (!count) return false;
    void confirmDateRemoval(count).then(accepted => {
      if (!accepted || canvas?.getActiveObject() !== active) return;
      const copied = runNativeClipboardCommand("copy") ? clipboard : storeClipboard(active, "cut");
      if (copied) void cutSelection(copied, count);
    });
    return true;
  };

  const onWindowCut = (event: ClipboardEvent) => {
    if (!objectClipboardAllowed(event)) return;
    if (requestLinkedCut()) {
      event.preventDefault();
      return;
    }
    const entry = storeClipboard(canvas!.getActiveObject()!, "cut");
    if (!entry) {
      event.preventDefault();
      return;
    }
    writeClipboardMarker(event.clipboardData, entry.marker);
    // Cancel the native cut for the same reason as copy. Canvas objects are
    // removed by the existing history-aware cut command below.
    event.preventDefault();
    void cutSelection(entry);
  };

  // Context-menu Copy/Cut publish the same marker as Ctrl+C/Ctrl+X. A native
  // copy/cut command is the only synchronous way to write clipboardData; the
  // window handlers above then store the object and advance clipboardSerial.
  // If no native event reached them, keep the menu's original direct internal
  // clipboard flow.
  const runNativeClipboardCommand = (command: "copy" | "cut"): boolean => {
    if (typeof document.execCommand !== "function") return false;
    const serial = clipboardSerial;
    try {
      document.execCommand(command);
    } catch {
      // The direct fallback below keeps the menu usable without the command.
    }
    return clipboardSerial !== serial;
  };

  const copyFromContextMenu = () => {
    if (!runNativeClipboardCommand("copy")) copySelection();
  };

  const cutFromContextMenu = () => {
    if (!requestLinkedCut() && !runNativeClipboardCommand("cut")) void cutSelection();
  };

  // Some hosts already deliver a paste event synchronously. Do not ask for
  // clipboard permission or insert a second time if the event was handled.
  const runNativePasteCommand = (): boolean => {
    if (typeof document.execCommand !== "function") return false;
    const handled = handledPasteSerial;
    try {
      if (document.queryCommandSupported?.("paste") === false) return false;
      document.execCommand("paste");
    } catch {
      // Fall through to the safe feedback below.
    }
    return handledPasteSerial !== handled;
  };

  const pasteFromContextMenu = async () => {
    if (!imageInputAllowed() || inlineEditing || historyRestoring) return;
    if (runNativePasteCommand()) return;

    const request = ++pasteRequest;
    const epoch = documentEpoch;
    // Start the read in the original click, before yielding user activation.
    const payload = await readCanvasClipboard().catch(() => null);
    if (request !== pasteRequest || epoch !== documentEpoch ||
        !imageInputAllowed() || historyRestoring || inlineEditing || canvasGestureActive) return;
    if (!payload || !applyCanvasPaste(payload)) pasteHint = true;
  };

  const pasteInternalFromContextMenu = () => {
    if (!imageInputAllowed() || !clipboardAvailable) return;
    pasteRequest++;
    pasteHint = false;
    void pasteSelection();
  };

  // Menu and toolbar deliberately share the same native clipboard attempt,
  // explicit internal fallback, PDF checks and document-history operations.
  const objectCommands = {
    onCopy: copyFromContextMenu,
    onCut: cutFromContextMenu,
    onPaste: pasteFromContextMenu,
    onPasteInternal: pasteInternalFromContextMenu,
    onDuplicate: duplicateSelection,
    onDelete: deleteSelection,
    onGroup: groupSelection,
    onUngroup: ungroupSelection,
    onLock: lockSelection,
  };

  const applyCanvasPaste = ({ marker, files, text }: CanvasPaste): boolean => {
    // A cached clone is never evidence of the current clipboard on its own.
    if (marker && clipboardAvailable && clipboard?.marker === marker) {
      void pasteSelection();
    } else if (files.length) {
      void insertImageFiles(files, "Pasted image");
    } else if (text) {
      const box = createTextBox(text, true);
      // Pasted characters have the same literal meaning as newly typed text.
      rememberTextColumnBindings(box, noColumns, undefined, { typedRange: { start: 0, newEnd: text.length } });
      addToCanvas(box);
    } else {
      return false;
    }
    pasteHint = false;
    return true;
  };

  const onWindowPaste = (event: ClipboardEvent) => {
    pasteRequest++;
    if (event.defaultPrevented || !imageInputAllowed() || clipboardStaysNative(event)) return;
    const data = event.clipboardData;
    if (applyCanvasPaste({
      marker: readClipboardMarker(data),
      files: imageFilesFromDataTransfer(data),
      text: data?.getData("text/plain") ?? "",
    })) {
      handledPasteSerial++;
      event.preventDefault();
    }
  };

  const columnDecisions = $derived.by(() => {
    void rev;
    return canvas && dataDialogOpen ? savedColumnDecisions(canvas) : { pending: [], requiresCsv: false };
  });

  const inPrintPaper = (object: fabric.BaseFabricObject) =>
    paperRelation(object.getCoords(), labelProps) !== "outside";

  const printColumnDecisions = $derived.by(() => {
    void rev;
    return canvas && printDialogOpen
      ? savedColumnDecisions(canvas, inPrintPaper)
      : { pending: [], requiresCsv: false };
  });

  const chooseLegacyColumn = (choice: PendingColumn, selection: ColumnChoice) => {
    if (!canvas || replacementBusy || undoRedo.paused) return;
    if (!savedColumnDecisions(canvas).pending.some(current => current.object === choice.object && current.offset === choice.offset)) return;
    if (resolveColumnChoice(choice, selection)) {
      rev++;
      commit();
    }
  };

  const quickPrint = async (opener: HTMLButtonElement) => {
    if (!finishCalendarForOutput()) return "opened" as const;
    const decisions = canvas && savedColumnDecisions(canvas, inPrintPaper);
    if (decisions && (decisions.pending.length || (!batchEnabled && decisions.requiresCsv))) {
      openDataDialog(opener);
      return "opened" as const;
    }
    const effectiveOffset = sessionOffset !== undefined ? sessionOffset : labelProps.offset;
    const printProps: LabelProps = {
      ...labelProps,
      size: { ...labelProps.size },
      offset: effectiveOffset === undefined
        ? { x: 0, y: 0, offsetType: "inner" }
        : { ...effectiveOffset },
    };
    const output = outputPlan(printProps, $outputDevice);
    if (hasSequence || printPdfOutputInfo.paged) {
      openPrintPreview(opener);
      return "opened" as const;
    }
    if ($singlePaperIssue || output.blocked || output.warn || !output.window) {
      openPrintPreview(opener, false, quickConfirmation);
      return "opened" as const;
    }
    const labelType = automaticLabelType($rfidInfo, $outputDevice.stale);
    await printLabel(getPrintCanvasJson(), printProps, {
      ...DEFAULT_PRINT_OPTIONS, labelType, singleStock: "automatic", output,
      origin: { entry: "quick", documentIdentity, scope: "single" },
    });
  };

  const cloneLabelProps = (props: LabelProps): LabelProps => ({
    ...props,
    size: { ...props.size },
    ...(props.offset ? { offset: { ...props.offset } } : {}),
  });

  const makeLibraryTemplate = (
    title: string,
    includeCsv: boolean,
    includeFonts: boolean,
    fallbackTitle = "",
  ): ExportedLabelTemplate => {
    if (!canvas) {
      throw new LibraryProblemError("The editor is not ready.", { code: "editor-not-ready" });
    }
    // Snapshot the paper settings as well as the canvas. The result is held
    // across the awaited storage write, so it must not share a mutable label
    // object with a later edit.
    const tpl = FileUtils.makeExportedLabel(
      canvas,
      cloneLabelProps(labelProps),
      includeCsv,
      includeFonts,
      embeddedFontNames,
    );
    const nextTitle = title.trim() ||
      fallbackTitle.trim() ||
      (!documentTitleIsAutomatic ? documentTitle : "");
    if (nextTitle) tpl.title = nextTitle;
    if (tpl.csv) tpl.csv = { ...tpl.csv };
    return tpl;
  };

  type TemplateJsonNode = Record<string, unknown>;
  const templateNodeRest = (node: TemplateJsonNode): string => {
    const { objects: _objects, ...rest } = node;
    return JSON.stringify(rest);
  };
  /**
   * Paper-scoped templates can omit top-level objects or group children.
   * Build a copy of the template whose object tree is aligned index-for-index
   * with the live canvas (holes where objects were excluded). Font binding and
   * clean-baseline logic read these indices, so they must never see the
   * compact filtered array directly.
   */
  const alignTemplateToLive = (
    tpl: ExportedLabelTemplate,
  ): { reference: FabricJson; filtered: boolean } => {
    if (!canvas) return { reference: tpl.canvas, filtered: false };
    const live = getCanvasJson();
    const scoped = paperScope(live, labelProps);
    if (scoped === live) return { reference: tpl.canvas, filtered: false };
    const alignNodes = (
      liveNodes: readonly unknown[],
      scopedNodes: readonly unknown[],
      templateNodes: readonly unknown[],
    ): unknown[] => {
      const aligned: unknown[] = new Array(liveNodes.length);
      let index = 0;
      for (let i = 0; i < liveNodes.length && index < scopedNodes.length; i++) {
        const liveNode = liveNodes[i];
        const scopedNode = scopedNodes[index];
        if (!liveNode || typeof liveNode !== "object" || !scopedNode || typeof scopedNode !== "object") continue;
        const liveRecord = liveNode as TemplateJsonNode;
        const scopedRecord = scopedNode as TemplateJsonNode;
        const same = liveNode === scopedNode || (
          String(liveRecord.type ?? "").toLowerCase() === "group" &&
          String(scopedRecord.type ?? "").toLowerCase() === "group" &&
          templateNodeRest(liveRecord) === templateNodeRest(scopedRecord)
        );
        if (!same) continue;
        const savedNode = templateNodes[index];
        if (savedNode && typeof savedNode === "object") {
          const savedRecord = savedNode as TemplateJsonNode;
          if (Array.isArray(liveRecord.objects) && Array.isArray(scopedRecord.objects) &&
              Array.isArray(savedRecord.objects)) {
            aligned[i] = {
              ...savedRecord,
              objects: alignNodes(liveRecord.objects, scopedRecord.objects, savedRecord.objects),
            };
          } else {
            aligned[i] = savedRecord;
          }
        }
        index++;
      }
      return aligned;
    };
    return {
      reference: {
        ...tpl.canvas,
        objects: alignNodes(live.objects, scoped.objects, tpl.canvas.objects) as FabricJson["objects"],
      },
      filtered: true,
    };
  };

  // Capture both sides before storage can yield. The full draft tells us
  // what was edited during the wait. The saved comparison omits intentionally
  // excluded content, while retaining the editor's font and layout semantics.
  // No saved geometry, font bindings or history are applied until success.
  const prepareLibraryWrite = (tpl: ExportedLabelTemplate, includeFonts: boolean) => {
    const alignment = alignTemplateToLive(tpl);
    const snapshot = CanvasUtils.serializeCanvas(canvas!, "content");
    const source = fingerprintDocument(snapshot, LabelPropsSchema.parse(labelProps), { batchEnabled, csv: $csvData });
    const scoped = alignment.filtered ? paperScope(snapshot, tpl.label) : snapshot;
    const declarations: FontDeclaration[] = [];
    visitFontDeclarations(scoped.objects, (raw, css, style) => {
      declarations.push({ raw, css, sources: style.labelDeskFontSources, owner: fontObjectIdentity(style), atEdit: fontChoiceAtEdit.get(style)?.get(raw) });
      delete style.labelDeskFontSources;
    });
    const csv = tpl.csv ? { batchEnabled: true, csv: tpl.csv } : savedWithoutCsvState();
    const fingerprint = JSON.stringify(tpl.title || null) + fingerprintDocument(scoped, LabelPropsSchema.parse(tpl.label), csv);
    return {
      ...captureLibrarySave(), sequence: ++saveSequence, source, alignment, tpl, includeFonts,
      omittedFonts: !includeFonts && templateUsedCustomFonts.length > 0,
      saved: { fingerprint, declarations },
      gesture: pendingNudge, movement: pendingNudge && new Map(pendingNudge.movement),
    };
  };

  const acceptLibraryTemplate = (
    write: ReturnType<typeof prepareLibraryWrite>, receipt: SaveReceipt,
  ) => {
    // A local write can finish after Save was dismissed and Library reopened.
    if (libraryOpen) archiveRevision++;
    const { tpl, identity, session, sequence, includeFonts, alignment } = write;
    if (!canvas || documentIdentity !== identity || write.archiveIntent < archiveLoss ||
        sequence <= savedBaselineVersion) return;
    const sameContent = write.source === fingerprintDocument(
      CanvasUtils.serializeCanvas(canvas, "content"), LabelPropsSchema.parse(labelProps), { batchEnabled, csv: $csvData },
    );
    const renamed = renameRevision !== write.renameRevision &&
      (documentTitleIsAutomatic ? undefined : documentTitle) !== tpl.title;
    if (!renamed) {
      documentTitle = tpl.title || "Untitled";
      documentTitleIsAutomatic = !tpl.title;
    }
    const savedFontNames = tpl.fonts?.map(font => font.family);
    if (!sameContent || renamed) {
      // The canvas has moved on. Never let its live geometry or a different
      // history entry supply the committed baseline, even before keyup.
      cleanContent = savedContentState(write.saved, savedFontNames, tpl.canvas, cleanContent?.pinnedByObject);
      dirty = contentChanged();
    } else {
      // Saving with fonts may disambiguate a declaration on the file copy.
      // Keep the accepted binding just as reopening that file would, without
      // turning the save into a font edit or losing unrelated redo entries.
      if (includeFonts) {
        let profile: FontBindingProfile | undefined;
        undoRedo.acceptSavedFontSources(canvas, alignment.reference, (raw, sources, previous, choice) => {
          const edit: FontChoiceEdit = { sourceKey: fontSourceKey(raw, sources), pin: {} };
          if (previous) {
            profile ??= fontBindingProfile(fontsForDeclarations(new Set(tpl.fonts?.flatMap(f => fontFaceFamilyKeys(f.family)))));
            edit.profiles = new Map(choice?.profiles).set(JSON.stringify(profile), profile);
          }
          return edit;
        });
      }
      // Only the unchanged submitter can adopt the file's text measurements
      // and source bindings. This also preserves the redo branch.
      markDocumentClean(tpl.canvas, tpl.csv ? undefined : savedWithoutCsvState(), savedFontNames,
        alignment.filtered ? alignment.reference : undefined);
    }
    if (pendingNudge && pendingNudge === write.gesture) pendingNudge.savedMovement = write.movement;
    linkArchive(receipt.archive);
    savedNotice = undefined;
    // An older queued update can finish after a newer copy failed. It
    // establishes the archive baseline, but must not erase that newer form
    // or make the saved title look like a subsequent manual rename.
    acceptedForm = { session, title: documentTitleIsAutomatic ? "" : documentTitle };
    if (lateSaveFailure && lateSaveFailure.session <= session) lateSaveFailure = undefined;
    if (saveRetry) {
      saveRetry = saveRetry.session <= session
        ? undefined
        : { ...saveRetry, draftTitle: acceptedForm.title };
    }
    fontsOmitted = write.omittedFonts;
    savedBaselineVersion = sequence;
    submittedDraftFingerprint = JSON.stringify(tpl.title || null) + write.source;
    return { sequence, laterEdits: dirty && (!sameContent || renamed) };
  };

  const saveLabelToLibrary = async (title: string, includeCsv: boolean, includeFonts: boolean) => {
    if (!canvas) return;
    cancelStartupDefault();
    const tpl = makeLibraryTemplate(title, includeCsv, includeFonts);
    const write = prepareLibraryWrite(tpl, includeFonts);
    const receipt: SaveReceipt = {};
    const result = await LocalStoragePersistence.saveLabels([tpl], receipt);
    const zodCause = result.zodErrors[0];
    const otherCause = result.otherErrors[0];
    if (zodCause || otherCause) {
      const cause = zodCause ?? otherCause;
      console.error("Saving to the local library failed:", cause);
      const detail = zodCause ? z.prettifyError(zodCause) : libraryProblemDetail(otherCause);
      const problem: LibraryProblem = !zodCause && isStorageQuotaError(otherCause)
        ? { code: "save-quota-exceeded", detail }
        : { code: "save-failed", detail };
      throw new LibraryProblemError(
        `The label could not be saved to the local library: ${detail}`,
        problem,
        { cause },
      );
    }
    return acceptLibraryTemplate(write, receipt);
  };

  const replaceLibraryLabel = async (
    target: ArchiveTarget,
    subject: ArchiveSubject,
    title: string,
    includeCsv: boolean,
    includeFonts: boolean,
  ): Promise<LibraryReplaceResult> => {
    if (!canvas) {
      throw new LibraryProblemError("The editor is not ready.", { code: "editor-not-ready" });
    }
    const before = captureLibrarySave();
    const confirmed = await askDiscardReplacement("replace-saved", subject, title.trim() || undefined);
    if (!confirmed || documentIdentity !== before.identity || documentRevision !== before.revision ||
        savedBaselineVersion !== before.baselineVersion || before.archiveIntent < archiveLoss) return { status: "cancelled" };
    if (!canvas) {
      throw new LibraryProblemError("The editor is not ready.", { code: "editor-not-ready" });
    }
    cancelStartupDefault();
    const tpl = makeLibraryTemplate(title, includeCsv, includeFonts, target.title ?? "");
    const write = { ...prepareLibraryWrite(tpl, includeFonts), targetId: target.id };
    let result: Awaited<ReturnType<typeof LocalStoragePersistence.replaceLabel>>;
    const receipt: SaveReceipt = {};
    if (linkedArchive?.id === target.id) archiveCheck++;
    pendingLibraryWrites.add(write);
    try {
      result = await LocalStoragePersistence.replaceLabel(target.id, target.storageRaw, tpl, receipt);
    } catch (error) {
      if (error instanceof LibraryProblemError) throw error;
      const detail = libraryProblemDetail(error);
      console.error("Replacing a saved library label failed:", error);
      throw new LibraryProblemError(
        `The saved label could not be replaced: ${detail}`,
        { code: "replace-failed", detail },
        { cause: error },
      );
    } finally {
      pendingLibraryWrites.delete(write);
      if (checkAfterWrite) queueMicrotask(() => void verifyLinkedArchive());
    }
    if (result.status === "changed") {
      throw new LibraryProblemError(
        "The selected saved label changed or was removed; nothing was replaced.",
        { code: "replace-target-changed" },
      );
    }
    const accepted = acceptLibraryTemplate(write, receipt);
    if (!accepted) return { status: "superseded" };
    return { status: "replaced", subject, applied: true, ...accepted };
  };

  // A new archive, a copy and an update all own the same retry form.
  // An absent target always means a new record, even for a linked draft.
  const saveFromDialog = async (
    target: ArchiveTarget | undefined, title: string, csv: boolean, fonts: boolean,
  ): Promise<LibraryReplaceResult | void> => {
    const draftTitle = documentTitleIsAutomatic ? "" : documentTitle;
    const { session, identity, baselineVersion } = captureLibrarySave();
    try {
      const result = target
        ? await replaceLibraryLabel(target, { title: target.title, timestamp: target.timestamp }, title, csv, fonts)
        : await saveLabelToLibrary(title, csv, fonts);
      if (!result) return { status: "superseded" };
      if ("status" in result && result.status !== "replaced") return result;
      if (identity !== documentIdentity || result.sequence !== savedBaselineVersion || !linkedArchive) {
        return { status: "superseded" };
      }
      // A save form can be dismissed during the write. Its completion
      // belongs to that session only, never to a new form or document.
      // Closed first saves and copies with no further edits stay silent.
      if (session === saveSession && (saveOpen || target || result.laterEdits)) {
        savedNotice = { title: linkedArchive.title || title, laterEdits: !!result.laterEdits };
      }
      return "status" in result ? result : undefined;
    } catch (error) {
      const problem: LibraryProblem = libraryProblemFrom(error) ?? {
        code: target ? "replace-failed" : "save-failed", detail: libraryProblemDetail(error),
      };
      const failure = {
        session, title, csv, fonts, problem,
        draftTitle: baselineVersion === savedBaselineVersion ? draftTitle : acceptedForm.title,
      };
      if (identity === documentIdentity && (!saveRetry || saveRetry.session <= session)) {
        // An inline error supersedes the previous notice. Only a closed
        // window needs a separate banner to report a delayed failure.
        lateSaveFailure = !saveOpen || saveSession !== session ? failure : undefined;
        if (session > acceptedForm.session) saveRetry = failure;
      }
      throw new LibraryProblemError(libraryProblemDetail(error), problem, { cause: error });
    }
  };

  let stagingEmbeddedFonts = false;
  let fontViewSynced = Promise.resolve();

  // The second press of a double click can land on a different control
  // after the prompt opens or disappears. Native click counts reset on a
  // new target, so compare the same pointer location across the two layers.
  let deleteClick: { x: number; y: number; time: number; prompt: boolean } | undefined;
  const guardDeleteClick = (event: MouseEvent) => {
    if (!libraryOpen || !(event.target instanceof Element) ||
        (event.type === "click" && event.detail === 0)) return;
    const { clientX: x, clientY: y, timeStamp: time } = event;
    const prompt = !!replacementPrompt?.deletion;
    if (deleteClick && prompt !== deleteClick.prompt && time - deleteClick.time < 500 &&
        Math.abs(deleteClick.x - x) <= 4 && Math.abs(deleteClick.y - y) <= 4) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.type === "click" && (event.target.closest(".card .del") ||
        (prompt && (event.target.closest(".replace-dialog button") || event.target.matches(".replace-backdrop"))))) {
      deleteClick = { x, y, time, prompt };
    }
  };

  const resolveReplacementPrompt = (discard: boolean) => {
    const prompt = replacementPrompt;
    if (!prompt) return;
    const returnFocus = promptReturnFocus;
    promptReturnFocus = null;
    replacementPrompt = null;
    prompt.resolve(discard);
    queueMicrotask(() => {
      if (returnFocus?.isConnected) returnFocus.focus();
    });
  };

  const finishReplacementRequest = () => {
    activeReplacementSource = null;
    wakePendingEdits();
  };

  const cancelActiveReplacement = () => {
    activeReplacementToken++;
    finishReplacementRequest();
    if (replacementPrompt) resolveReplacementPrompt(false);
  };

  const setReplacementBusy = (busy: boolean) => {
    replacementBusy = busy;
    if (!busy) {
      wakePendingEdits();
      queueMicrotask(() => {
        void processPendingLinkIntent();
      });
    }
  };

  // An older edit that finishes decoding during a newer history/open must
  // wait for its outcome. Recheck ownership and mutate in the same turn.
  const applyWhenDocumentIdle = async <T>(
    olderHistory: HistoryRequest | null, apply: () => T, queue?: typeof pasteQueue,
  ): Promise<T> => {
    await Promise.resolve();
    while (replacementBusy || (historyRequest && historyRequest !== olderHistory && historyRequest !== queue?.readyFor)) {
      await waitForEditorChange();
    }
    return apply();
  };

  const cancelStartupDefault = (preserveColdFallback = false) => {
    if (!preserveColdFallback) coldStartupFallbackArmed = false;
    if (!startupPreparing && !startupNotice) return;
    // An employee action (new/open/import/save/history) that cancels an
    // expected link/default is an explicit replacement. A link replacement
    // keeps the fallback armed and decides the outcome itself.
    if (!preserveColdFallback && startupDocumentExpectation !== "none") {
      markStartupDocumentFailed();
    }
    startupDefaultToken++;
    startupPreparing = false;
    startupNotice = null;
  };

  const askDiscardReplacement = (
    kind: ReplacePromptKind,
    subject?: ArchiveSubject,
    nextTitle?: string,
    deletion?: LoadedLabelTemplate,
    dateCount?: number,
  ): Promise<boolean> =>
    new Promise((resolve) => {
      flushPendingNudge();
      const previousReturnFocus = promptReturnFocus;
      if (replacementPrompt) resolveReplacementPrompt(false);
      const active = document.activeElement;
      const insidePrompt =
        active instanceof Element && Boolean(active.closest(".replace-dialog"));
      promptReturnFocus =
        previousReturnFocus ??
        (!insidePrompt && active instanceof HTMLElement ? active : null);
      replacementPrompt = { kind, ...(subject ? { subject } : {}), nextTitle, deletion, dateCount, resolve };
    });

  const beginReplacementRequest = (source: "library" | "json" | "link"): number | null => {
    if (replacementBusy) return null;
    if (replacementPrompt) resolveReplacementPrompt(false);
    const token = ++activeReplacementToken;
    activeReplacementSource = source;
    return token;
  };

  type PreparedLabel = ExportedLabelTemplate & { art?: PaperArt };
  const validateTemplateResources = async (tpl: ExportedLabelTemplate): Promise<PaperArt | undefined> => {
    await FileUtils.validateCanvasState(tpl.canvas);
    await assertUserFontsLoadable(tpl.fonts ?? []);
    if (tpl.label.preprint && tpl.preprintPng) return decodePaperArt(tpl.label.preprint, tpl.preprintPng);
  };

  const prepareReplacement = async (input: ExportedLabelTemplate): Promise<PreparedLabel> => {
    const tpl = ExportedLabelTemplateSchema.parse(input);
    const art = await validateTemplateResources(tpl);
    tpl.canvas = recoverLegacyCanvasFonts(tpl.canvas, tpl.fonts ?? []);
    return art ? { ...tpl, art } : tpl;
  };

  const commitReplacement = async (
    tpl: PreparedLabel,
    isCurrent?: () => boolean,
    libraryCard?: LoadedLabelTemplate,
  ) => {
    if (!canvas) {
      throw new LibraryProblemError("The editor is not ready.", { code: "editor-not-ready" });
    }
    const lossAtStart = archiveLoss;
    const ensureCurrent = () => {
      if (archiveLoss !== lossAtStart) {
        throw new LibraryProblemError("The original archive changed while opening.", { code: "document-changed" });
      }
      if (isCurrent && !isCurrent()) throw new StaleLinkError();
    };
    ensureCurrent();
    const targetLabel = LabelPropsSchema.parse(tpl.label);
    const oldCanvas = CanvasUtils.serializeCanvas(canvas, "history");
    const oldLabel: LabelProps = { ...labelProps, size: { ...labelProps.size } };
    const oldArt = oldLabel.preprint ? canvas.getPaperArt() : undefined;
    const oldVisibility = preprintVisible;
    const oldZoom = oldLabel.preprint || targetLabel.preprint ? canvas.getVirtualZoom() : 1;
    const oldPreprintFit = preprintFit;
    const oldFit = fitActive;
    const oldTitle = documentTitle;
    const oldTitleIsAutomatic = documentTitleIsAutomatic;
    const oldBatchEnabled = batchEnabled;
    const oldCsv = { ...$csvData };
    const oldAcceptedCsv = acceptedCsv;
    const oldActiveIndices = canvas
      .getActiveObjects()
      .map((object) => canvas!.getObjects().indexOf(object))
      .filter((index) => index >= 0);
    const incoming = tpl.fonts ?? [];
    let canvasMutated = false;

    if (usesBuiltinIconFont(tpl.canvas)) throw new BuiltinIconFontError(iconLabels.fontUnavailable);

    undoRedo.paused = true;
    try {
      if (incoming.length) {
        stagingEmbeddedFonts = true;
        await syncUserFonts(await userFonts.previewEmbedded(incoming));
        ensureCurrent();
        const failed = failedEmbeddedFonts(tpl.canvas, incoming, get(fontLoadErrors));
        if (failed.length > 0) {
          const detail = failed
            .map(family => fontLoadFailureDetail(family))
            .filter((value): value is string => Boolean(value))
            .join("; ");
          throw new EmbeddedFontError(
            `Could not load embedded font: ${failed.join(", ")}`,
            detail
              ? { code: "load-failed", families: failed, detail }
              : { code: "load-failed", families: failed },
          );
        }
      }

      ensureCurrent();
      canvasMutated = true;
      canvas.discardActiveObject();
      selection = null;
      labelProps = { ...targetLabel, size: { ...targetLabel.size } };
      if (oldArt || tpl.art) {
        canvas.setPaperArt(tpl.art);
        preprintVisible = true;
      }
      canvas.setLabelProps(labelProps);
      canvas.setLabelSize(labelProps.size.width, labelProps.size.height);
      await FileUtils.loadCanvasState(canvas, tpl.canvas);
      ensureCurrent();
      CanvasUtils.restoreDocumentLayout(canvas, tpl.canvas, "file");

      if (tpl.csv) {
        $csvData = tpl.csv;
        batchEnabled = true;
      } else {
        batchEnabled = false;
        $csvData = { data: CSV_DEFAULT };
      }
      acceptedCsv = tpl.csv ? currentCsvSource() : noCsvSource;
      reconcileBatchColumns(canvas, tpl.csvTemplateVersion ?? "unversioned");
      documentTitle = tpl.title?.trim() || "Untitled";
      documentTitleIsAutomatic = !tpl.title?.trim();
      canvas.renderAll();
      // Measure an opened/default label with its packaged glyphs before the
      // history baseline records any width Fabric cached from a platform font.
      const pendingFonts = CanvasUtils.fontsPendingForCanvas(canvas);
      const fontRequest = CanvasUtils.ensureCanvasFonts(canvas);
      if (pendingFonts) await fontRequest;
      ensureCurrent();
      const snapshot = CanvasUtils.serializeCanvas(canvas, "history");
      const savedContent = captureContent();
      const validateOpen = async () => {
        ensureCurrent();
        if (libraryCard) await assertLibraryCardCurrent(libraryCard);
      };
      // A queued font install must validate the archive inside the font lock,
      // before it can replace a family used by the current draft.
      if (incoming.length) await userFonts.installEmbedded(incoming, validateOpen);
      else await validateOpen();
      ensureCurrent();
      bumpDocumentIdentity();
      rev++;
      cancelHistory();
      undoRedo.reset({ canvas: snapshot, label: labelProps });
      dirty = false;
      historyRestoreFailed = false;
      resetPasteQueue();
      pdfPageActionNotice = null;
      embeddedFontNames = incoming.map(font => font.family);
      fontChoices = new DocumentFontChoices();
      cleanContent = savedContentState(savedContent, embeddedFontNames);
      rememberPaper();
      if (tpl.thumbnailBase64 !== undefined) {
        const body: ExportedLabelTemplate = {
          csvTemplateVersion: 2,
          canvas: CanvasUtils.serializeCanvas(canvas),
          label: { ...labelProps, size: { ...labelProps.size } },
          ...(documentTitleIsAutomatic ? {} : { title: documentTitle }),
        };
        const record: ExportThumbnailRecord = {
          bodyFingerprint: FileUtils.exportedLabelBodyFingerprint(body),
          thumbnailBase64: tpl.thumbnailBase64,
          documentIdentity,
          canvas,
        };
        exportThumbnailsBySnapshot.set(snapshot, record);
      }
      saveRetry = undefined;
      fontsOmitted = false;
      linkArchive(libraryCard && {
        id: libraryCard.id, storageRaw: libraryCard.storageRaw, title: libraryCard.title, timestamp: libraryCard.timestamp,
      });
      saveOpen = false;
      savedNotice = undefined;
      sessionOffset = undefined;
      if (targetLabel.preprint) {
        if (!oldLabel.preprint) previousPlainZoom = oldZoom;
        fitOpeningPaper(canvas);
      } else {
        if (oldLabel.preprint) canvas.virtualZoom(previousPlainZoom);
        canvas.centerView();
      }
    } catch (error) {
      if (canvasMutated) {
        try {
          canvas.discardActiveObject();
          labelProps = oldLabel;
          if (oldArt || tpl.art) {
            canvas.setPaperArt(oldArt, oldVisibility);
            preprintVisible = oldVisibility;
          }
          canvas.setLabelProps(labelProps);
          canvas.setLabelSize(labelProps.size.width, labelProps.size.height);
          if (oldArt || tpl.art) {
            canvas.virtualZoom(oldZoom);
            preprintFit = oldPreprintFit;
            fitActive = oldFit;
          }
          await FileUtils.loadCanvasState(canvas, oldCanvas);
          CanvasUtils.restoreDocumentLayout(canvas, oldCanvas);
          restoreActiveObjects(oldActiveIndices);
          documentTitle = oldTitle;
          documentTitleIsAutomatic = oldTitleIsAutomatic;
          batchEnabled = oldBatchEnabled;
          $csvData = oldCsv;
          acceptedCsv = oldAcceptedCsv;
          canvas.requestRenderAll();
          rev++;
        } catch (restoreError) {
          // We cannot attach pending clones to a canvas that failed to restore.
          resetPasteQueue();
          pdfPageActionNotice = null;
          const currentSnapshot = undoRedo.currentCanvas;
          if (currentSnapshot) exportThumbnailsBySnapshot.delete(currentSnapshot);
          console.error("Could not restore the previous label after a failed open:", restoreError);
        }
      }
      undoRedo.paused = false;
      if (error instanceof StaleLinkError || error instanceof LibraryProblemError) throw error;
      const detail = libraryProblemDetail(error);
      // The staged FontFace load already carries its family and raw native
      // diagnostic. Keep that structured cause so the library window can
      // explain it; everything else stays an ordinary open failure.
      const embeddedFont = embeddedFontFailureFrom(error);
      throw new LibraryProblemError(
        `The label could not be opened: ${detail}`,
        embeddedFont
          ? { code: "embedded-font-failed", failure: embeddedFont }
          : { code: "open-failed", detail },
        { cause: error },
      );
    } finally {
      if (stagingEmbeddedFonts) {
        stagingEmbeddedFonts = false;
        await userFonts.refreshAsync();
        await fontViewSynced;
      }
    }
  };

  const assertLibraryCardCurrent = async (card: LoadedLabelTemplate) => {
    if (pendingDelete?.id === card.id) {
      throw new LibraryProblemError("This archive is being deleted.", { code: "delete-pending" });
    }
    for (const write of pendingLibraryWrites) {
      if (write.targetId === card.id) {
        throw new LibraryProblemError("This archive is being replaced.", { code: "open-target-pending" });
      }
    }
    if (!(await LocalStoragePersistence.labelRecordMatches(card.id, card.storageRaw))) {
      throw new LibraryProblemError("The selected archive version is no longer current.", { code: "open-target-changed" });
    }
  };

  const requestReplacement = async (
    input: ExportedLabelTemplate,
    source: "library" | "json" | "link",
    existingToken?: number,
    options?: { startupLink?: boolean; libraryCard?: LoadedLabelTemplate },
  ): Promise<boolean> => {
    if (!canvas) {
      throw new LibraryProblemError("The editor is not ready.", { code: "editor-not-ready" });
    }
    if (replacementBusy) return false;
    if (!options?.startupLink) cancelStartupDefault(source === "link");
    flushPendingNudge();
    const linkIntent = source === "link" ? linkIntentToken : 0;
    const linkHash = source === "link" ? location.hash : "";
    let token: number;
    if (existingToken === undefined) {
      const started = beginReplacementRequest(source);
      if (started === null) return false;
      token = started;
    } else {
      if (
        existingToken !== activeReplacementToken ||
        activeReplacementSource !== source
      ) {
        return false;
      }
      token = existingToken;
    }

    // Verify an embedded paper before asking anyone to discard work.
    let prepared: PreparedLabel | undefined;
    if (input.label.preprint) {
      try {
        prepared = await prepareReplacement(input);
      } catch (error) {
        if (token !== activeReplacementToken) return false;
        finishReplacementRequest();
        throw error;
      }
      if (token !== activeReplacementToken) return false;
    }
    if (source === "link" || needsDiscardConfirmation()) {
      const discard = await askDiscardReplacement(source === "link" ? "link" : "replace");
      if (token !== activeReplacementToken) return false;
      if (!discard) {
        if (token === activeReplacementToken) finishReplacementRequest();
        return false;
      }
    }

    const baseline = captureReplacementBaseline();
    try {
      prepared ??= await prepareReplacement(input);
      // The employee may have left the discard prompt open while the stored
      // version changed. Recheck the selected card before touching the draft.
      if (options?.libraryCard) await assertLibraryCardCurrent(options.libraryCard);
    } catch (error) {
      if (token !== activeReplacementToken) return false;
      finishReplacementRequest();
      throw error;
    }

    if (token !== activeReplacementToken) return false;
    if (replacementBaselineChanged(baseline, prepared)) {
      finishReplacementRequest();
      if (source === "link") throw new StaleLinkError();
      throw new LibraryProblemError(
        "The document changed while the label was being prepared; nothing was replaced. Try again when the document is settled.",
        { code: "document-changed" },
      );
    }

    bumpDocumentEpoch();
    const isCurrentLink = () =>
      source !== "link" ||
      (linkIntentToken === linkIntent &&
        location.hash === linkHash &&
        hasLinkHash() &&
        token === activeReplacementToken &&
        activeReplacementSource === "link");
    setReplacementBusy(true);
    try {
      await commitReplacement(prepared, isCurrentLink, options?.libraryCard);
      return true;
    } finally {
      setReplacementBusy(false);
      if (token === activeReplacementToken) finishReplacementRequest();
    }
  };

  const hasLinkHash = (): boolean => {
    const params = FileUtils.urlHashParamsToDict();
    return "load" in params || "uload" in params;
  };

  const hasActiveLinkIntent = (): boolean =>
    activeReplacementSource === "link" ||
    pendingLinkIntent !== null ||
    replacementPrompt?.kind === "link";

  const tryStartupLink = async (
    token: number,
    baseline: ReplacementBaseline,
  ): Promise<boolean> => {
    if (!hasLinkHash()) return false;
    const intent = ++linkIntentToken;
    const linkToken = beginReplacementRequest("link");
    if (linkToken === null) return false;
    const hashAtStart = location.hash;
    let tpl: ExportedLabelTemplate | null;
    try {
      tpl = await FileUtils.readLabelFromUrl();
    } catch (error) {
      if (linkToken !== activeReplacementToken) return false;
      finishReplacementRequest();
      if (token === startupDefaultToken) {
        startupNotice = startupNoticeFromLinkError(error);
        markStartupDocumentFailed();
      }
      return false;
    }
    if (
      linkToken !== activeReplacementToken ||
      linkIntentToken !== intent ||
      location.hash !== hashAtStart
    ) return false;
    if (tpl === null) {
      if (token === startupDefaultToken) markStartupDocumentFailed();
      finishReplacementRequest();
      return false;
    }
    if (!canvas || token !== startupDefaultToken) {
      finishReplacementRequest();
      return false;
    }
    if (replacementBaselineChanged(baseline, tpl)) {
      finishReplacementRequest();
      markStartupDocumentFailed();
      return false;
    }
    try {
      const opened = await requestReplacement(tpl, "link", linkToken, {
        startupLink: true,
      });
      if (opened) {
        coldStartupFallbackArmed = false;
        startupDocumentExpectation = "link";
        startupDocumentAdopted = "link";
        return true;
      }
      if (
        replacementBusy &&
        linkToken === activeReplacementToken &&
        linkIntentToken === intent &&
        location.hash === hashAtStart
      ) {
        pendingLinkIntent = { intent, hash: hashAtStart };
        return true;
      }
      // The link replacement was discarded or superseded. The stored default
      // may still be adopted as a fallback, but it must not be sent unattended.
      markStartupDocumentFailed();
      return false;
    } catch (error) {
      if (error instanceof StaleLinkError) {
        const pending = Boolean(
          pendingLinkIntent &&
            pendingLinkIntent.intent === linkIntentToken &&
            hasLinkHash(),
        );
        if (!pending) markStartupDocumentFailed();
        return pending;
      }
      if (
        token === startupDefaultToken &&
        linkIntentToken === intent &&
        location.hash === hashAtStart
      ) {
        startupNotice = startupNoticeFromLinkError(error);
        markStartupDocumentFailed();
      }
      return false;
    }
  };

  const startLinkFromHash = async (intent: number) => {
    if (intent !== linkIntentToken || !hasLinkHash() || replacementBusy) return;
    if (startupPreparing && !coldStartupDefaultApplied) {
      coldStartupFallbackArmed = true;
    }
    const hashAtStart = location.hash;
    const token = beginReplacementRequest("link");
    if (token === null) return;
    let tpl: ExportedLabelTemplate | null;
    try {
      tpl = await FileUtils.readLabelFromUrl();
    } catch (error) {
      if (
        token !== activeReplacementToken ||
        intent !== linkIntentToken ||
        location.hash !== hashAtStart
      ) return;
      finishReplacementRequest();
      startupNotice = startupNoticeFromLinkError(error);
      markStartupDocumentFailed();
      void maybeRunColdDefaultFallback();
      return;
    }
    if (
      token !== activeReplacementToken ||
      intent !== linkIntentToken ||
      location.hash !== hashAtStart
    ) return;
    if (tpl === null) {
      finishReplacementRequest();
      markStartupDocumentFailed();
      void maybeRunColdDefaultFallback();
      return;
    }
    if (replacementBusy) {
      pendingLinkIntent = { intent, hash: hashAtStart };
      return;
    }
    try {
      const opened = await requestReplacement(tpl, "link", token);
      if (opened) {
        coldStartupFallbackArmed = false;
        startupDocumentExpectation = "link";
        startupDocumentAdopted = "link";
        return;
      }
      if (
        replacementBusy &&
        token === activeReplacementToken &&
        intent === linkIntentToken &&
        location.hash === hashAtStart
      ) {
        pendingLinkIntent = { intent, hash: hashAtStart };
        return;
      }
      markStartupDocumentFailed();
      if (intent === linkIntentToken && location.hash === hashAtStart) {
        await maybeRunColdDefaultFallback();
      }
    } catch (error) {
      if (error instanceof StaleLinkError) return;
      if (
        token === activeReplacementToken &&
        intent === linkIntentToken &&
        location.hash === hashAtStart
      ) {
        finishReplacementRequest();
        startupNotice = startupNoticeFromLinkError(error);
        markStartupDocumentFailed();
      }
      await maybeRunColdDefaultFallback();
    }
  };

  const processPendingLinkIntent = async () => {
    if (replacementBusy || !pendingLinkIntent) return;
    const pending = pendingLinkIntent;
    pendingLinkIntent = null;
    if (pending.intent !== linkIntentToken || location.hash !== pending.hash) return;
    if (!hasLinkHash()) {
      if (activeReplacementSource === "link") cancelActiveReplacement();
      await maybeRunColdDefaultFallback();
      return;
    }
    await startLinkFromHash(pending.intent);
  };

  const handleHashChange = () => {
    const hasLink = hasLinkHash();
    const linkWasActive = hasActiveLinkIntent() || currentHashHasLink;
    currentHashHasLink = hasLink;
    if (!hasLink && !linkWasActive) return;
    const intent = ++linkIntentToken;
    const hash = location.hash;
    if (hasLink && startupPreparing && !coldStartupDefaultApplied) {
      coldStartupFallbackArmed = true;
    }
    if (replacementPrompt?.kind === "link") resolveReplacementPrompt(false);
    if (replacementBusy) {
      pendingLinkIntent = { intent, hash };
      return;
    }
    pendingLinkIntent = null;
    if (!hasLink) {
      if (activeReplacementSource === "link") cancelActiveReplacement();
      void maybeRunColdDefaultFallback();
      return;
    }
    void startLinkFromHash(intent);
  };

  const requestNewLabel = (event: MouseEvent) => {
    if (!canvas || historyRestoring || replacementBusy || newPaper) return;
    flushPendingNudge();
    newPaper = {
      initial: paperForNewLabel($state.snapshot(labelProps)),
      opener: event.currentTarget as HTMLButtonElement,
    };
  };

  const createNewLabel = async (paper: LabelProps) => {
    const opener = newPaper?.opener;
    newPaper = null;
    if (!canvas || replacementBusy || historyRestoring) return;
    documentIntentToken++;
    cancelStartupDefault();
    flushPendingNudge();
    cancelActiveReplacement();
    historyRestoreFailed = false;
    if (needsDiscardConfirmation()) {
      // Create disappears with the size dialog. Return to its top-bar launcher
      // when the following discard prompt closes, whichever action was chosen.
      promptReturnFocus = opener ?? null;
      const discard = await askDiscardReplacement("new");
      if (!discard || !canvas) return;
    }

    bumpDocumentEpoch();
    bumpDocumentIdentity();
    linkArchive();
    saveRetry = undefined;
    fontsOmitted = false;
    saveOpen = false;
    savedNotice = undefined;
    undoRedo.paused = true;
    try {
      canvas.discardActiveObject();
      selection = null;
      canvas.remove(...canvas.getObjects());
      const next = newDocumentState();
      if (labelProps.preprint) {
        canvas.setPaperArt();
        preprintVisible = true;
        canvas.virtualZoom(previousPlainZoom);
      }
      labelProps = plainPaper(paper);
      sessionOffset = undefined;
      rememberPaper();
      canvas.setLabelProps(labelProps);
      canvas.setLabelSize(labelProps.size.width, labelProps.size.height);
      documentTitle = next.title;
      documentTitleIsAutomatic = true;
      embeddedFontNames = [];
      fontChoices = new DocumentFontChoices();
      batchEnabled = next.batchEnabled;
      $csvData = next.csv;
      acceptedCsv = noCsvSource;
      canvas.renderAll();
      rev++;
    } finally {
      undoRedo.paused = false;
    }
    undoRedo.reset();
    undoRedo.push(canvas, labelProps);
    markDocumentClean();
    resetPasteQueue();
    pdfPageActionNotice = null;
    canvas.centerView();
  };

  const requestClearCanvas = async () => {
    if (!canvas || replacementBusy || historyRestoring) return;
    if (canvas.getObjects().length === 0) return;
    documentIntentToken++;
    cancelStartupDefault();
    flushPendingNudge();
    cancelActiveReplacement();
    historyRestoreFailed = false;
    const confirmed = await askDiscardReplacement("clear");
    if (!confirmed || !canvas || canvas.getObjects().length === 0) return;

    bumpDocumentEpoch();
    resetPasteQueue();
    pdfPageActionNotice = null;
    canvas.discardActiveObject();
    selection = null;
    canvas.remove(...canvas.getObjects());
    canvas.renderAll();
    rev++;
    commit();
  };

  const loadStartupDefault = async (
    token: number,
    baseline: ReplacementBaseline,
  ): Promise<boolean> => {
    const linkIntentAtStart = linkIntentToken;
    const result = await LocalStoragePersistence.loadDefaultTemplateDetailed();
    hasDefaultTemplate = result.status !== "missing";
    if (result.status === "missing") {
      coldStartupDefaultTerminal = true;
      return false;
    }
    if (result.status !== "ok") {
      startupNotice = startupNoticeFromDefaultRead(result);
      if (token === startupDefaultToken) markStartupDocumentFailed();
      coldStartupDefaultTerminal = true;
      return false;
    }

    try {
      const prepared = await prepareReplacement(result.template);
      if (token !== startupDefaultToken || !canvas) {
        coldStartupDefaultRetryable = true;
        return false;
      }
      if (
        linkIntentToken !== linkIntentAtStart ||
        pendingLinkIntent !== null ||
        activeReplacementSource === "link" ||
        replacementPrompt?.kind === "link"
      ) {
        coldStartupDefaultRetryable = true;
        return false;
      }
      if (replacementBaselineChanged(baseline, prepared)) {
        startupNotice = startupDefaultSupersededNotice;
        markStartupDocumentFailed();
        coldStartupDefaultTerminal = true;
        return false;
      }
      const isCurrent = () =>
        linkIntentToken === linkIntentAtStart &&
        pendingLinkIntent === null &&
        activeReplacementSource === null;
      setReplacementBusy(true);
      try {
        await commitReplacement(prepared, isCurrent);
        startupDocumentAdopted = "default";
        coldStartupDefaultTerminal = true;
        return true;
      } finally {
        setReplacementBusy(false);
      }
    } catch (error) {
      if (error instanceof StaleLinkError) {
        coldStartupDefaultRetryable = true;
        return false;
      }
      if (token === startupDefaultToken) {
        startupNotice = startupNoticeFromDefaultError(error);
        markStartupDocumentFailed();
        console.error("Loading the default template failed:", error);
      }
      coldStartupDefaultTerminal = true;
      return false;
    }
  };

  const runColdStartupDefaultOnce = async (
    token: number,
    baseline: ReplacementBaseline,
  ): Promise<boolean> => {
    if (coldStartupDefaultApplied) return true;
    if (coldStartupDefaultRun) {
      const oldRun = coldStartupDefaultRun;
      const oldToken = coldStartupDefaultRunToken;
      const oldIntent = coldStartupDefaultRunIntent;
      if (oldToken === token && oldIntent === linkIntentToken) return oldRun;
      await oldRun;
      if (coldStartupDefaultApplied) return true;
      if (!coldStartupDefaultRetryable) return false;
      if (coldStartupDefaultRun && coldStartupDefaultRun !== oldRun) {
        return runColdStartupDefaultOnce(token, baseline);
      }
    }
    if (coldStartupDefaultTerminal && !coldStartupDefaultRetryable) return false;
    coldStartupDefaultRetryable = false;
    coldStartupDefaultTerminal = false;
    coldStartupDefaultRunToken = token;
    coldStartupDefaultRunIntent = linkIntentToken;
    const runIntentToken = token;
    const runLinkIntent = linkIntentToken;
    const run = (async () => {
      const applied = await loadStartupDefault(token, baseline);
      if (applied) coldStartupDefaultApplied = true;
      // This run is only reusable while its own intent is still current.
      if (
        coldStartupDefaultRunToken !== runIntentToken ||
        coldStartupDefaultRunIntent !== runLinkIntent
      ) {
        coldStartupDefaultRetryable = true;
      }
      return applied;
    })();
    coldStartupDefaultRun = run;
    void run.finally(() => {
      if (coldStartupDefaultRun === run) coldStartupDefaultRun = null;
    });
    return run;
  };

  const maybeRunColdDefaultFallback = async () => {
    if (
      !coldStartupFallbackArmed ||
      coldStartupDefaultApplied ||
      startupPreparing ||
      replacementBusy ||
      replacementPrompt ||
      activeReplacementSource !== null ||
      pendingLinkIntent !== null ||
      !canvas
    ) {
      return;
    }
    if (!coldStartupBaseline || replacementBaselineChanged(coldStartupBaseline)) {
      coldStartupFallbackArmed = false;
      return;
    }

    coldStartupFallbackArmed = false;
    startupPreparing = true;
    const token = ++startupDefaultToken;
    try {
      await runColdStartupDefaultOnce(token, coldStartupBaseline);
    } finally {
      if (token === startupDefaultToken) startupPreparing = false;
    }
  };

  const readDefaultRaw = async (): Promise<string | null> => {
    const result = await LocalStoragePersistence.loadDefaultTemplateDetailed();
    if (result.status === "unreadable") {
      const detail = libraryProblemDetail(result.error);
      throw new LibraryProblemError(
        `The default template could not be read: ${detail}`,
        { code: "default-read-failed", detail },
      );
    }
    hasDefaultTemplate = result.status !== "missing";
    return result.status === "missing" ? null : result.raw;
  };

  const setDefaultTemplate = async (
    includeCsv: boolean,
    includeFonts: boolean,
    confirmedRaw?: string,
  ): Promise<boolean> => {
    if (!canvas) {
      throw new LibraryProblemError("The editor is not ready.", { code: "editor-not-ready" });
    }
    cancelStartupDefault();
    flushPendingNudge();
    let tpl: ExportedLabelTemplate;
    try {
      tpl = FileUtils.makeExportedLabel(canvas, labelProps, includeCsv, includeFonts, embeddedFontNames);
      if (!documentTitleIsAutomatic) tpl.title = documentTitle;
      tpl.thumbnailBase64 = undefined;
    } catch (error) {
      const detail = libraryProblemDetail(error);
      throw new LibraryProblemError(
        `The default template could not be prepared: ${detail}`,
        { code: "default-prepare-failed", detail },
        { cause: error },
      );
    }

    while (true) {
      const expectedRaw = await readDefaultRaw();
      // An attachment dialog may already have confirmed this exact version.
      if (expectedRaw !== null && expectedRaw !== confirmedRaw) {
        const replace = await askDiscardReplacement("set-default");
        if (!replace || !canvas) return false;
      }
      confirmedRaw = undefined;
      const result = await LocalStoragePersistence.setDefaultTemplateCoordinated(
        tpl,
        expectedRaw,
      );
      if (result.status === "written") {
        hasDefaultTemplate = true;
        startupNotice = null;
        return true;
      }
      if (result.status === "conflict") {
        // Another page changed the exact record while this page was waiting.
        // Loop: refresh state and make the user confirm the new target.
        continue;
      }
      if (result.status === "unreadable") {
        const detail = libraryProblemDetail(result.error);
        throw new LibraryProblemError(
          `The default template could not be read: ${detail}`,
          { code: "default-read-failed", detail },
        );
      }
      const detail = libraryProblemDetail(result.error);
      throw new LibraryProblemError(
        `The default template could not be saved: ${detail}`,
        isStorageQuotaError(result.error)
          ? { code: "default-save-quota-exceeded", detail }
          : { code: "default-save-failed", detail },
        { cause: result.error },
      );
    }
  };

  const removeDefaultTemplate = async (): Promise<boolean> => {
    cancelStartupDefault();
    while (true) {
      const expectedRaw = await readDefaultRaw();
      if (expectedRaw === null) {
        hasDefaultTemplate = false;
        startupNotice = null;
        return true;
      }
      const confirmed = await askDiscardReplacement("remove-default");
      if (!confirmed) return false;
      const result = await LocalStoragePersistence.removeDefaultTemplateCoordinated(
        expectedRaw,
      );
      if (result.status === "written") {
        hasDefaultTemplate = false;
        startupNotice = null;
        return true;
      }
      if (result.status === "conflict") continue;
      if (result.status === "unreadable") {
        const detail = libraryProblemDetail(result.error);
        throw new LibraryProblemError(
          `The default template could not be read: ${detail}`,
          { code: "default-read-failed", detail },
        );
      }
      const detail = libraryProblemDetail(result.error);
      throw new LibraryProblemError(
        `The default template could not be removed: ${detail}`,
        { code: "default-remove-failed", detail },
        { cause: result.error },
      );
    }
  };

  const handleLibraryLoad = async (tpl: LoadedLabelTemplate) => {
    try {
      await assertLibraryCardCurrent(tpl);
      return await requestReplacement(tpl, "library", undefined, { libraryCard: tpl });
    } catch (error) {
      if (error instanceof StaleLinkError) throw error;
      const problem = libraryProblemFrom(error) ?? {
        code: "open-failed" as const,
        detail: libraryProblemDetail(error),
      };
      throw new LibraryProblemError(libraryProblemDetail(error), problem, { cause: error });
    }
  };

  // Download the archive that the card was rendered from without loading it
  // into the editor. Reading storage never installs the embedded fonts, so a
  // full user_fonts store cannot block this backup. The failure keeps only the
  // raw diagnostic; the dialog renders the sentence in the live UI language.
  // Native hosts await the cache write and system share result before the
  // dialog reports anything.
  const backupLibraryLabel = async (
    tpl: LoadedLabelTemplate,
  ): Promise<LibraryBackupResult | null> => {
    const failed = (caught: unknown): LibraryBackupResult => {
      console.error("Backing up a saved library label failed:", caught);
      return {
        status: "failed",
        detail: libraryProblemDetail(caught),
      };
    };
    let archive: ExportedLabelTemplate | null;
    try {
      archive = await LocalStoragePersistence.loadLabelForBackup(tpl.id, tpl.storageRaw);
    } catch (caught) {
      return failed(caught);
    }
    if (archive === null) return { status: "changed" };
    try {
      const outcome = await FileUtils.saveLabelAsJson(archive);
      return outcome.status === "downloaded" ? null : { status: "native", outcome };
    } catch (caught) {
      return failed(caught);
    }
  };

  const exportLabelJson = async (includeCsv: boolean, includeFonts: boolean) => {
    if (!canvas) return;
    cancelStartupDefault();
    const exportEpoch = documentEpoch;
    const exportIdentity = documentIdentity;
    const exportSnapshot = undoRedo.currentCanvas;
    const exportCanvas = canvas;
    const tpl = FileUtils.makeExportedLabel(canvas, labelProps, includeCsv, includeFonts, embeddedFontNames);
    if (!documentTitleIsAutomatic) tpl.title = documentTitle;
    // A download or share request is not proof that the user saved the document.
    try {
      return await FileUtils.saveLabelAsJson(tpl);
    } catch (error) {
      // Only a normal default export that exceeds the fixed JSON limit may
      // fall back to the validated thumbnail of the current history snapshot.
      // CSV/font exports, other errors and changed or replaced documents keep
      // the original rejection.
      if (
        includeCsv ||
        includeFonts ||
        !(error instanceof ImportFileError) ||
        error.problem.code !== "too-large" ||
        error.problem.maximumBytes !== MAX_TEMPLATE_FILE_BYTES
      ) {
        throw error;
      }
      const cached = exportSnapshot ? exportThumbnailsBySnapshot.get(exportSnapshot) : undefined;
      if (
        !cached ||
        replacementBusy ||
        historyRestoring ||
        exportCanvas !== canvas ||
        cached.canvas !== canvas ||
        exportIdentity !== documentIdentity ||
        cached.documentIdentity !== documentIdentity ||
        exportEpoch !== documentEpoch ||
        undoRedo.currentCanvas !== exportSnapshot ||
        FileUtils.exportedLabelBodyFingerprint(tpl) !== cached.bodyFingerprint
      ) {
        throw error;
      }
      const validated: ExportedLabelTemplate = {
        ...tpl,
        thumbnailBase64: cached.thumbnailBase64,
      };
      FileUtils.assertExportedLabelWithinFileLimit(validated);
      return await FileUtils.saveLabelAsJson(validated);
    }
  };

  const exportLabelPng = () => {
    if (!canvas) return;
    cancelStartupDefault();
    return FileUtils.saveCanvasAsPng(canvas, documentTitle);
  };

  let copyLinkRequestToken = 0;

  type CopyLinkResult =
    | { status: "copied" }
    | { status: "cancelled" }
    | { status: "superseded" }
    | { status: "failed"; problem: LibraryProblem };

  const copyLabelLink = async (
    includeCsv: boolean,
    includeFonts: boolean,
    isActive: () => boolean,
  ): Promise<CopyLinkResult> => {
    if (!canvas) return { status: "failed", problem: { code: "editor-not-ready" } };
    if (startupPreparing || replacementBusy) {
      return { status: "failed", problem: { code: "wait-preparing" } };
    }
    const request = ++copyLinkRequestToken;
    cancelStartupDefault();
    flushPendingNudge();
    if (replacementBusy) {
      return { status: "failed", problem: { code: "wait-preparing" } };
    }
    const epoch = documentEpoch;
    const documentIntent = documentIntentToken;
    const linkIntent = linkIntentToken;
    const replacementToken = activeReplacementToken;
    const fingerprint = documentFingerprint();

    const ensureCurrent = (): boolean => {
      if (!isActive()) return false;
      if (
        request !== copyLinkRequestToken ||
        epoch !== documentEpoch ||
        documentIntent !== documentIntentToken ||
        linkIntent !== linkIntentToken ||
        replacementToken !== activeReplacementToken ||
        fingerprint !== documentFingerprint() ||
        replacementBusy ||
        startupPreparing
      ) {
        return false;
      }
      return true;
    };

    try {
      const tpl = FileUtils.makeExportedLabel(canvas, labelProps, includeCsv, includeFonts, embeddedFontNames);
      if (!documentTitleIsAutomatic) tpl.title = documentTitle;
      tpl.thumbnailBase64 = undefined;

      const url = await FileUtils.makeLabelUrl(tpl);
      if (!ensureCurrent()) return { status: "superseded" };
      if (url.length > 2000) {
        const confirmed = await askDiscardReplacement("copy-link");
        if (!ensureCurrent()) return { status: "superseded" };
        if (!confirmed) return { status: "cancelled" };
      }

      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard?.writeText) {
        if (!ensureCurrent()) return { status: "superseded" };
        return { status: "failed", problem: { code: "clipboard-unavailable" } };
      }
      try {
        await clipboard.writeText(url);
      } catch (error) {
        if (!ensureCurrent()) return { status: "superseded" };
        return {
          status: "failed",
          problem: { code: "copy-failed", detail: libraryProblemDetail(error) },
        };
      }
      if (!ensureCurrent()) return { status: "superseded" };
      return { status: "copied" };
    } catch (error) {
      if (!ensureCurrent()) return { status: "superseded" };
      return {
        status: "failed",
        problem: libraryProblemFrom(error) ?? {
          code: "copy-failed",
          detail: libraryProblemDetail(error),
        },
      };
    }
  };

  const parseImportedTemplate = (input: unknown): ExportedLabelTemplate => {
    try {
      return readPortableLabel(input);
    } catch (error) {
      const fontFailure = embeddedFontSchemaFailure(error, input);
      if (!fontFailure) throw error;
      const families = fontFailure.code === "load-failed"
        ? fontFailure.families
        : [fontFailure.family];
      throw new EmbeddedFontError(
        `Could not prepare embedded font ${families.join(", ")}: ${fontFailure.detail ?? ""}`,
        fontFailure,
        { cause: error },
      );
    }
  };

  const appendImportedList = async (items: unknown[], token: number, singlePaper = false) => {
    const labels: ExportedLabelTemplate[] = [];
    for (const [index, item] of items.entries()) {
      if (token !== activeReplacementToken) return;
      try {
        const tpl = parseImportedTemplate(item);
        const art = await validateTemplateResources(tpl);
        if (art && tpl.label.preprint && isPaperFile(item)) {
          tpl.thumbnailBase64 = stockThumbnail(tpl.label.preprint, art);
          tpl.timestamp = FileUtils.timestamp();
          FileUtils.assertExportedLabelWithinFileLimit(tpl);
        }
        labels.push(tpl);
      } catch (error) {
        if (singlePaper) throw error;
        throw new LibraryProblemError(`Invalid label list item ${index + 1}`, {
          code: "import-list-item", position: index + 1, reason: libraryImportProblemFrom(error),
        }, { cause: error });
      }
    }
    if (token !== activeReplacementToken) return;
    const { zodErrors, otherErrors } = await LocalStoragePersistence.saveLabels(labels);
    if (zodErrors.length) throw zodErrors[0];
    if (otherErrors.length) {
      throw new LibraryProblemError("Could not append the label list.", {
        code: "import-list-write", quota: isStorageQuotaError(otherErrors[0]),
        rollbackFailed: otherErrors.length > 1,
        detail: otherErrors.map(libraryProblemDetail).join("; "),
      }, { cause: otherErrors[0] });
    }
    return labels.length;
  };

  const importLabelJson = async (paperOnly = false) => {
    cancelStartupDefault();
    const token = beginReplacementRequest("json");
    if (token === null) return;
    try {
      const text = await FileUtils.pickAndReadSingleTextFile("json");
      if (token !== activeReplacementToken || text === null) return;
      const input: unknown = JSON.parse(text);
      // A finished sheet is added as a library card, leaving the current draft intact.
      if (isPaperFile(input)) return await appendImportedList([input], token, true);
      if (paperOnly) throw new PaperFileError("invalid");
      if (Array.isArray(input)) return await appendImportedList(input, token);
      const tpl = parseImportedTemplate(input);
      if (await requestReplacement(tpl, "json", token)) libraryOpen = false;
    } catch (error) {
      if (token === activeReplacementToken) throw error;
    } finally {
      if (token === activeReplacementToken) finishReplacementRequest();
    }
  };

  const onKeydownCapture = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat && !event.isComposing && event.keyCode !== 229) openSave();
      return;
    }
    // A held Enter must not type into a new text box or submit a newly
    // opened picker, print menu or preview.
    if (event.key === "Enter") {
      if (!event.repeat) launcherEnterHeld = event.target instanceof Element && !!event.target.closest(".rail, .print-actions, .save-button, .save-dialog, .card .del, .delete-dialog");
      else if (launcherEnterHeld) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }
    // Enter activates a button on keydown. The first command can transfer
    // focus or replace itself (Group → Ungroup) before the key is released.
    if (event.repeat && event.key === "Enter" && event.target instanceof Element &&
        event.target.closest('.edit-strip, .edit-menu, [data-mirror-confirm], .rotate-paper, [aria-labelledby="label-flip-title"]')) {
      event.preventDefault();
      return;
    }
    // In a desktop picker focus moves onto an option. Let the browser dismiss
    // the list before the enclosing dialog handles Escape or wraps Tab.
    if ((event.key === "Escape" || event.key === "Tab") && event.target instanceof HTMLOptionElement) {
      event.stopImmediatePropagation();
      return;
    }
    if (replacementBusy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (replacementPrompt) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        resolveReplacementPrompt(false);
        return;
      }
      if (event.key === "Tab") {
        const buttons = [
          ...document.querySelectorAll<HTMLButtonElement>(".replace-dialog button:not([disabled])"),
        ];
        if (buttons.length > 0) {
          event.preventDefault();
          event.stopImmediatePropagation();
          const current = document.activeElement;
          const index = buttons.indexOf(current as HTMLButtonElement);
          const step = event.shiftKey ? -1 : 1;
          const next =
            index < 0
              ? event.shiftKey
                ? buttons.length - 1
                : 0
              : (index + step + buttons.length) % buttons.length;
          buttons[next].focus();
        }
      }
      return;
    }
    if (event.key !== "Escape") return;
    if (activeReplacementSource !== null && !replacementBusy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelActiveReplacement();
    }
  };

  $effect(() => {
    if (
      !libraryOpen &&
      activeReplacementSource !== null &&
      activeReplacementSource !== "link" &&
      !replacementBusy
    ) {
      cancelActiveReplacement();
    }
  });

  $effect(() => {
    if (replacementPrompt) promptCancelButton?.focus();
  });

  $effect(() => {
    if (replacementBusy) busyDialogEl?.focus();
  });

  $effect(() => {
    if (replacementBusy) {
      tableCellEdit = null;
      tableConfirm = null;
      closeTableMenu();
      tableDrag = null;
      cancelTableLongPress();
      contextMenu.open = false;
      shortcutsOpen = false;
      shortcutsReturnFocus = null;
      shortcutsReturnToCanvas = false;
      aboutOpen = false;
      diagnosticOpen = false;
      iconPickerOpen = false;
      flipDialogOpen = false;
      newPaper = null;
      pendingMirror = null;
      if (pdfPagesOpen) {
        pdfPagesOpen = false;
        pdfPagesOpener = undefined;
      }
      if (deviceInfoOpen) closeDeviceInfo();
    }
  });

  onMount(() => {
    let disposed = false;
    detectTransports();
    transportsDetected = true;
    // Advanced automation may start the native connection page load. It never
    // changes the employee's resolved transport and is inert elsewhere.
    const automaticConnect = autoConnectOptions(automation, get(connectionType));
    if (automaticConnect !== null) {
      void connect(automaticConnect).catch(error => {
        console.error("Automatic printer connection failed:", error);
      });
    }
    // Subscribe like NiimBlue's editor does, so a connected state that is
    // immediately followed by a close still consumes the one-shot rather than
    // firing on a later reconnect. The trigger itself waits for the startup
    // document and an idle, unblocked dialog state.
    const unsubscribeAutomation = automation?.startPrint === "after_connect"
      ? connectionState.subscribe(state => {
          if (state !== "connected" || automationConnectSeen) return;
          automationConnectSeen = true;
          automationPrintBaseline = get(printStartRevision);
          automationConnectWaiting = true;
        })
      : () => undefined;
    canvasReadStatus = detectCanvasRead();
    canvas = new CustomCanvas(canvasEl, {
      width: labelProps.size.width,
      height: labelProps.size.height,
    });
    canvas.setLabelProps(labelProps);
    canvas.setEditorPadding(EDITOR_CANVAS_MARGIN);
    const detachPaperShadow = attachPaperShadow(canvas);
    canvas.on("object:added", (event) => {
      if (event.target) restoreObjectLock(event.target);
    });
    canvas.on("mouse:dblclick", (event) => {
      if (!canvas || tableCellEdit || replacementBusy || replacementPrompt || overlayOpen) return;
      const native = event.e as MouseEvent | TouchEvent | PointerEvent | undefined;
      if (native && "button" in native && native.button !== 0) return;
      const target = event.target;
      if (!(target instanceof PaperTable)) return;
      if (!target.visible || !target.selectable || isObjectLocked(target)) return;
      if (!canvas.getObjects().includes(target)) return;
      let point = event.scenePoint;
      if (!point && native) {
        try {
          point = canvas.getScenePoint(native as MouseEvent);
        } catch {
          return;
        }
      }
      if (!point) return;
      const cell = target.cellAtScenePoint(point.x, point.y);
      if (!cell) return;
      native?.preventDefault?.();
      openTableCellEditor(target, cell.row, cell.column);
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === "locale" || event.key === null) statusLocale = readInterfaceLocale();
      if (event.key === HYBRID_MARKER_KEY && event.newValue !== null) {
        // Another tab completed the IndexedDB switch while this tab was in the
        // legacy fallback. Re-open the authoritative store; never keep writing
        // the old copy in parallel.
        void ensureHybridStorage(true).then(async (state) => {
          if (disposed) return;
          refreshStorageStateDisplay();
          if (state.mode === "indexeddb") {
            onArchiveChange();
            await Promise.all([userFonts.refreshAsync(), userIcons.refreshAsync()]);
            if (!disposed) {
              hasDefaultTemplate = await Promise.resolve(
                LocalStoragePersistence.hasCustomDefaultTemplate(),
              );
            }
          }
        }).catch(() => undefined);
        return;
      }
      const storageMode = getHybridStorageState().mode;
      if (storageMode !== "indexeddb" && storageMode !== "unavailable") {
        if (event.key === null || event.key?.startsWith("saved_label")) onArchiveChange();
        if ((event.key === USER_FONTS_KEY || event.key === null) &&
          (!event.storageArea || event.storageArea === localStorage)) userFonts.refresh();
        if ((event.key === USER_ICONS_KEY || event.key === null) &&
          (!event.storageArea || event.storageArea === localStorage)) userIcons.refresh();
        if (event.key === "default_template" || event.key === null) {
          hasDefaultTemplate = event.newValue !== null;
        }
      }
    };
    window.addEventListener("pointerdown", guardDeleteClick, true);
    window.addEventListener("click", guardDeleteClick, true);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", verifyLinkedArchive);
    const unsubscribeHybrid = subscribeHybridChanges((section) => {
      if (section === "labels") onArchiveChange();
      else if (section === "default_template") {
        void Promise.resolve(LocalStoragePersistence.hasCustomDefaultTemplate()).then((present) => {
          if (!disposed) hasDefaultTemplate = present;
        }).catch(() => undefined);
      } else if (section === "user_fonts") {
        void userFonts.refreshAsync();
      } else if (section === "user_icons") {
        void userIcons.refreshAsync();
      }
    });
    const unsubscribeHybridState = subscribeHybridStorageState(() => {
      if (!disposed) refreshStorageStateDisplay();
    });
    window.addEventListener("hashchange", handleHashChange);
    const onTableMoveWindow = (event: PointerEvent) => onTablePointerMove(event);
    const onTableUpWindow = (event: PointerEvent) => finishTablePointer(event);
    window.addEventListener("pointermove", onTableMoveWindow);
    window.addEventListener("pointerup", onTableUpWindow);
    window.addEventListener("pointercancel", onTableUpWindow);
    // Fabric listens to mouse/touch events, including presses that arrive
    // without a pointerdown. Intercept table gestures here as well so the
    // same press never starts a whole-table transform underneath.
    const captureCanvasMouse = (event: MouseEvent) => {
      if (!prepareCanvasPress(event)) return;
      if (event.button !== 0) return;
      if (!tablePointerInterceptsAt(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const captureCanvasTouch = (event: TouchEvent) => {
      if (!prepareCanvasPress(event)) return;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!tablePointerInterceptsAt(touch.clientX, touch.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    canvasAreaEl?.addEventListener("mousedown", captureCanvasMouse, true);
    canvasAreaEl?.addEventListener("touchstart", captureCanvasTouch, { capture: true, passive: false });

    userFonts.refresh();
    const unsubscribeFonts = userFonts.subscribe((fonts) => {
      if (stagingEmbeddedFonts) return;
      if (!undoRedo.paused && cleanContent?.declarations.length) {
        documentRevision++;
        dirty = contentChanged(fonts, documentFontResolver(fonts, embeddedFontNames));
      }
      fontViewSynced = syncUserFonts(fonts).then(changedFamilies => {
        if (disposed || !canvas) return;
        CanvasUtils.refreshChangedFonts(canvas, changedFamilies);
        rev++;
      });
    });
    canvas.onZoomChange = (zoom) => {
      preprintFit = false;
      fitActive = false;
      zoomPercent = Math.round(zoom * 100);
    };

    const syncSelection = () => {
      const next = canvas?.getActiveObject() ?? null;
      // Adding or removing a member keeps the same ActiveSelection instance;
      // signal the property panel so counts and values follow the members.
      if (next === selection && next instanceof fabric.ActiveSelection) selectionRevision++;
      selection = next;
      if (canvas && !undoRedo.paused && !replacementBusy) {
        undoRedo.selectionOverride = CanvasUtils.historySelectionIds(canvas.getActiveObjects());
      }
    };
    // A gesture may end without changing anything. Keep its target live until
    // Fabric reports a modification or the gesture ends.
    let endTransform: (() => void) | undefined;
    let endTextEdit: (() => void) | undefined;
    const selectionMoves = new WeakMap<fabric.Transform, () => boolean>();
    canvas.on("mouse:down", ({ e, target, scenePoint }) => {
      canvasGestureActive = true;
      // Fabric has now saved the editable selection for marquee cancellation.
      if (!target && !spaceHeld && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (!("button" in e) || e.button === 0)) {
        const hit = canvas?.visibleLockAt(scenePoint);
        if (hit) lockedFocus = [hit];
      }
    });
    canvas.on("mouse:move", ({ e }) => {
      // A real marquee replaces the read-only click, even if it ends empty.
      if (lockedFocus.length && e.type === "mousemove" && canvas?.hasDraggedMarquee()) lockedFocus = [];
    });
    let pendingWidthDrag: { restore: () => void; transform: fabric.Transform } | undefined;
    canvas.on("before:transform", ({ e, transform }) => {
      cancelColumnDrag = undefined;
      if (transform?.target instanceof TouchTextbox && transform.target.verticalText &&
          (transform.corner === "mt" || transform.corner === "mb")) {
        // Let the same handler restore the exact press state, then ignore
        // further motion until Fabric releases this pointer and history hold.
        cancelColumnDrag = () => {
          transform.actionHandler?.(e, transform, transform.ex, transform.ey);
          transform.actionHandler = undefined;
          rev++;
        };
      }
      if (transform?.action === "drag") {
        selectionMoves.set(transform, CanvasUtils.trackSelectionTranslation(transform.target));
      }
      if (transform?.target instanceof TouchTextbox &&
          (transform.corner === "ml" || transform.corner === "mr")) {
        const target = transform.target;
        transform.originY = target.originY ?? "center";
        const action = transform.actionHandler;
        if (action) {
          // A side handle only starts a width edit when the pointer actually
          // moves along the object's local width axis. A press without such
          // movement (including vertical-only jitter) must not switch mode or
          // replace existing history.
          const inverse = fabric.util.invertTransform(target.calcTransformMatrix());
          const start = new fabric.Point(transform.ex, transform.ey).transform(inverse);
          let widthDragStarted = false;
          transform.actionHandler = (eventData, current, x, y) => {
            if (!widthDragStarted) {
              const moved = new fabric.Point(x, y).transform(inverse);
              if (Math.abs(moved.x - start.x) <= 1e-6) return false;
              widthDragStarted = true;
              const restore = target.beginWidthDrag();
              if (restore) pendingWidthDrag = { restore, transform: current };
            }
            return action(eventData, current, x, y);
          };
        }
      }
      endTransform?.();
      endTransform = holdHistory(historyRequest);
    });
    // Opening the properties sheet can resize the viewport during a drag.
    // Keep the pointer scale stable until the gesture ends.
    const updateZoomView = () => {
      if (preprintFit && labelProps.preprint && canvas) fitOpeningPaper(canvas);
      else if (fitActive) zoomToFit();
      else canvas?.ensureZoomVisible();
    };
    let resizeAfterTransform = false;
    const fitObserver = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => {
      if (endTransform) resizeAfterTransform = true;
      else updateZoomView();
    });
    fitObserver?.observe(canvasAreaEl);
    const finishTransform = () => {
      cancelColumnDrag = undefined;
      endTransform?.();
      endTransform = undefined;
      canvasGestureActive = false;
      const pending = pendingWidthDrag;
      pendingWidthDrag = undefined;
      if (pending && !pending.transform.actionPerformed) {
        pending.restore();
        rev++;
        canvas?.requestRenderAll();
      }
      if (resizeAfterTransform) updateZoomView();
      resizeAfterTransform = false;
    };
    canvas.on("mouse:up", finishTransform);
    const touchCanvas = canvas;
    const onTouchCancel = (event: TouchEvent) => {
      if (touchCanvas.mainTouchId !== undefined &&
          Array.from(event.changedTouches).some(t => t.identifier === touchCanvas.mainTouchId)) cancelColumnDrag?.();
      if (touchCanvas.finishOwnedTouch(event)) finishTransform();
    };
    document.addEventListener("touchcancel", onTouchCancel);
    const inlineProperties = (object: fabric.IText) => {
      const styles = CanvasUtils.textStyleRanges(object);
      return JSON.stringify([object.labelDeskCsvBindings, object.labelDeskCsvFragments, styles, object.fontSize, object.direction]);
    };
    const pendingDateEdits = new WeakSet<fabric.FabricObject>();
    let initialInline: {
      guard: ReturnType<typeof guardCalendarEdit>;
      object: fabric.IText; text: string; changed: () => boolean; history: InlineColumnHistory;
      selection?: readonly [number, number]; inputType?: string; restoreAnchor?: () => void;
    } | undefined;
    canvas.on("text:editing:entered", ({ target }) => {
      inlineEditing = true;
      const properties = inlineProperties(target);
      const boundsChanged = trackInlineBounds(target);
      initialInline = {
        guard: guardCalendarEdit(target),
        object: target, text: target.text, history: InlineColumnHistory.forInput(target, target.hiddenTextareaContainer),
        changed: () => boundsChanged() || properties !== inlineProperties(target),
      };
      const input = target.hiddenTextarea;
      input?.addEventListener("beforeinput", event => {
        if (initialInline?.object === target && /^(insert|delete)/.test(event.inputType)) {
          initialInline.selection = [input.selectionStart, input.selectionEnd];
        }
      });
      // IME or replacement input can report inserted text without a prior selection event.
      input?.addEventListener("input", event => {
        if (initialInline?.object !== target) return;
        initialInline.restoreAnchor = target instanceof TouchTextbox ? target.captureInputAnchor() : undefined;
        if (!(event instanceof InputEvent)) return;
        initialInline.inputType = event.inputType;
        if (!event.data || !event.inputType.startsWith("insert") || (initialInline.selection && initialInline.selection[0] !== initialInline.selection[1])) return;
        const caret = input.selectionEnd;
        const inserted = textareaValue(event.data);
        const start = caret - inserted.length;
        const end = textareaValue(target.text).length - (input.value.length - caret);
        if (start >= 0 && end > start && input.value.slice(start, caret) === inserted) {
          initialInline.selection = [start, end];
        }
      }, true);
      endTextEdit?.();
      endTextEdit = holdHistory(historyRequest);
    });
    canvas.on("text:editing:exited", ({ target }) => {
      if (insertedText === target) insertedText = undefined;
      inlineEditing = false;
      const change = initialInline?.object === target && initialInline.guard?.();
      if (change) {
        // Fabric fires object:modified immediately after this callback.
        // The original text is already back. Skip that provisional commit
        // so cancel also preserves redo and the previous clean state.
        pendingDateEdits.add(target);
        refreshCanvas();
        documentChanged();
        void confirmDateRemoval(change.affected).then(accepted => {
          pendingDateEdits.delete(target);
          if (!accepted || !canvas?.getObjects().includes(target)) return;
          change.apply();
          refreshCanvas();
          commit();
        });
      }
      // An identical replacement can change bindings or formatting without
      // triggering Fabric's object:modified event on exit.
      if (!change && initialInline?.object === target && initialInline.text === target.text &&
          initialInline.changed()) {
        rememberBatchColumns();
        if (initialInline.changed()) commit();
      }
      initialInline = undefined;
      endTextEdit?.();
      endTextEdit = undefined;
    });
    canvas.on("selection:created", syncSelection);
    canvas.on("selection:updated", syncSelection);
    canvas.on("before:selection:cleared", () => {
      if (!undoRedo.paused && !replacementBusy && canvas) {
        // Layer actions discard the selection and commit synchronously. A
        // standalone deselection must not become the start of a later edit.
        const before = CanvasUtils.historySelectionIds(canvas.getActiveObjects());
        selectionBeforeClear ??= before;
        queueMicrotask(() => { if (selectionBeforeClear === before) selectionBeforeClear = undefined; });
      }
    });
    canvas.on("selection:cleared", syncSelection);
    // Fires for transforms (move/scale/rotate) and inline text edits that changed content.
    canvas.on("object:modified", ({ transform, target }) => {
      if (!transform && pendingDateEdits.has(target)) return;
      rev++;
      const moved = transform && selectionMoves.get(transform);
      if (moved && !moved()) {
        dirty = contentChanged();
        return;
      }
      commit();
    });
    // Fabric updates the active text box on each input before object:modified
    // fires on exit. This keeps closing/refresh protected while editing.
    canvas.on("text:changed", ({ target }) => {
      const session = initialInline?.object === target ? initialInline : undefined;
      const input = target.hiddenTextarea;
      const after = input ? [input.selectionStart, input.selectionEnd] as const : undefined;
      if (!session?.history.restore(target, session.inputType, after)) {
        const edit = { caret: after?.[1], selection: session?.selection };
        const authored = session?.history.editFromTextarea(target, edit);
        rememberTextColumnBindings(target, noColumns, undefined, {
          ...edit, ...authored, typedRange: target instanceof TextboxExt ? authored?.typedRange : undefined,
        });
        session?.restoreAnchor?.();
        session?.history.append(target, session.selection, after);
      }
      if (session) {
        session.restoreAnchor = undefined;
        session.inputType = undefined;
        session.selection = undefined;
      }
      // Typed Chinese (or another newly covered script) must load its
      // packaged face before Fabric caches glyph widths from a platform font.
      if (canvas && CanvasUtils.fontsPendingForCanvas(canvas)) void CanvasUtils.ensureCanvasFonts(canvas);
      rev++;
      documentChanged();
    });

    undoRedo.onStateUpdate = (s) => {
      undoDisabled = s.undoDisabled;
      redoDisabled = s.redoDisabled;
    };
    undoRedo.onLabelUpdate = async (data, stepSelection) => {
      const request = historyRequest;
      const live = canvas;
      const isCurrent = () => request !== null && request === historyRequest && !disposed;
      if (!live || !request || !isCurrent()) return () => {};

      // Fabric's loadFromJSON clears its destination after asynchronous decode.
      // Stage that load so a later edit or open can keep using the live canvas.
      await FileUtils.validateCanvasState(data.canvas);
      if (!isCurrent()) return () => {};
      const staged = new fabric.StaticCanvas(undefined, { renderOnAddRemove: false });
      try {
        await FileUtils.loadCanvasState(staged, data.canvas);
      } catch (error) {
        void staged.dispose();
        throw error;
      }
      return async advanceCursor => {
        try {
          while (isCurrent() && (request.pendingEdits || replacementBusy || activeReplacementSource)) {
            await waitForEditorChange();
          }
          if (!isCurrent()) return;
          const previousObjects = live.getObjects();
          const previousLabel = labelProps;
          const previousSelection = live.getActiveObjects();
          const replaceObjects = (objects: fabric.FabricObject[], label: LabelProps, history?: FabricJson) => {
            live.discardActiveObject();
            live.remove(...live.getObjects());
            live.add(...objects);
            // Rollback reinstalls the live objects with their existing layout.
            if (history) CanvasUtils.restoreDocumentLayout(live, history);
            labelProps = label;
            live.setLabelProps(label);
            const crop = live.getLabelCrop();
            if (crop.width !== label.size.width || crop.height !== label.size.height) {
              resizeTurnedPaper(live, label);
            }
            selectUnlockedLayers(history
              ? CanvasUtils.selectionAfterHistory(previousSelection, previousObjects, objects, history, undoRedo.selectionOverride ?? stepSelection)
              : previousSelection);
            reconcileBatchColumns(live);
            live.renderAll();
            rev++;
            documentChanged();
          };
          const restored = staged.remove(...staged.getObjects());
          const previousSessionOffset = sessionOffset;
          undoRedo.paused = true;
          try {
            replaceObjects(restored, { ...data.label, size: { ...data.label.size } }, data.canvas);
            if (sessionOffset !== undefined) {
              const turnStep = ((labelProps.paperTurns ?? 0) - (previousLabel.paperTurns ?? 0) + 4) % 4;
              const rotatedPrevious = previousLabel.offset === undefined
                ? undefined
                : rotateDraftOffsetByTurns(previousLabel.offset, turnStep);
              // A paper turn rotates both offsets in the same direction. A
              // restored offset that did not follow that turn is a real
              // draft change, so its label value wins over the old temp.
              const offsetFollowsPaper =
                offsetsEqual(previousLabel.offset, labelProps.offset) ||
                offsetsEqual(rotatedPrevious, labelProps.offset);
              if (!offsetFollowsPaper) {
                sessionOffset = undefined;
              } else if (turnStep !== 0) {
                sessionOffset = rotateDraftOffsetByTurns(sessionOffset, turnStep);
              }
            }
            bumpDocumentEpoch();
            resetPasteQueue();
            pdfPageActionNotice = null;
            advanceCursor();
            if (JSON.stringify(previousLabel) !== JSON.stringify(labelProps)) rememberPaper();
          } catch (error) {
            replaceObjects(previousObjects, previousLabel);
            sessionOffset = previousSessionOffset;
            staged.add(...restored);
            throw error;
          } finally {
            undoRedo.paused = false;
          }
        } finally {
          void staged.dispose();
        }
      };
    };

    const addStarterLabel = () => {
      if (!canvas) return;
      // OBJECT_DEFAULTS_TEXT uses center origin, so left/top are the center point.
      const text = new TextboxExt("NiimDesk", {
        ...OBJECT_DEFAULTS_TEXT,
        left: labelProps.size.width / 2,
        top: labelProps.size.height / 2,
        fontSize: pixelsForPoints(12, labelProps.dpmm),
      });
      canvas.add(text);
    };

    const initializeDocument = async () => {
      if (!canvas) return;
      const token = ++startupDefaultToken;
      startupPreparing = true;
      startupNotice = null;
      currentHashHasLink = hasLinkHash();
      // Record what this page start expects before any asynchronous work. A
      // link wins over the stored default because it is attempted first; the
      // default is then only a fallback after a failed or discarded link.
      // Without IndexedDB the default presence is synchronous as before; in
      // hybrid mode it is resolved after storage initialization below.
      const earlyDefault = LocalStoragePersistence.hasCustomDefaultTemplate();
      const earlyDefaultKnown = typeof (earlyDefault as unknown) === "boolean";
      startupDocumentExpectation = currentHashHasLink
        ? "link"
        : earlyDefaultKnown && (earlyDefault as unknown as boolean)
          ? "default"
          : "none";
      startupDocumentAdopted = null;
      startupDocumentFailed = false;
      try {
        // Establish the editable starter baseline before the first asynchronous
        // font wait. Any edit or command from here on can invalidate the default
        // without being overwritten by a late initialization.
        undoRedo.paused = true;
        try {
          // Startup is always the normal initial document. Any legacy editor
          // session key is intentionally ignored and left byte-for-byte intact.
          labelProps = paperForNewLabel(newDocumentState().label);
          sessionOffset = undefined;
          canvas.setLabelProps(labelProps);
          canvas.setLabelSize(labelProps.size.width, labelProps.size.height);
          documentTitle = "Untitled";
          documentTitleIsAutomatic = true;
          batchEnabled = false;
          $csvData = { data: CSV_DEFAULT };
          addStarterLabel();
        } finally {
          undoRedo.paused = false;
        }

        // The starter document is the employee's baseline the moment the
        // editor accepts input. Record it before the first asynchronous font
        // wait so an edit made while a face is loading becomes a real change
        // on top of this entry, never a silently replaced baseline.
        rev++;
        undoRedo.push(canvas, labelProps);
        cleanContent = savedContentState(captureContent());
        dirty = false;
        const baseline = captureReplacementBaseline();
        coldStartupBaseline = baseline;
        coldStartupFallbackArmed = hasLinkHash();

        if (disposed || !canvas) return;
        // On phones a fixed 200% zoom usually overflows the viewport; fit instead.
        if (isNarrowViewport()) zoomToFit();
        else {
          canvas.virtualZoom(2);
          canvas.centerView();
        }
        canvas.setSafeAreaVisible(safeAreaVisible);
        canvas.setSmartSnap(smartSnap);
        canvas.renderAll();
        const pendingFonts = CanvasUtils.fontsPendingForCanvas(canvas);
        const fontRequest = CanvasUtils.ensureCanvasFonts(canvas);
        const storagePreparation = ensureHybridStorage();
        if (pendingFonts) await fontRequest;
        if (disposed || !canvas || token !== startupDefaultToken) return;

        await storagePreparation;
        if (disposed || !canvas || token !== startupDefaultToken) return;
        refreshStorageStateDisplay();
        await Promise.all([userFonts.refreshAsync(), userIcons.refreshAsync()]);
        if (disposed || !canvas || token !== startupDefaultToken) return;
        const hasDefault = await LocalStoragePersistence.hasCustomDefaultTemplate();
        if (disposed || !canvas || token !== startupDefaultToken) return;
        hasDefaultTemplate = hasDefault;
        if (!currentHashHasLink) {
          startupDocumentExpectation = hasDefault ? "default" : "none";
        }

        try {
          await syncUserFonts($userFonts);
        } catch (error) {
          if (token === startupDefaultToken) {
            startupNotice = startupNoticeFromFontError(error);
          }
          console.error("Preparing the initial user fonts failed:", error);
        }
        if (disposed || !canvas || token !== startupDefaultToken) return;
        // Only the untouched starter may adopt the final font measurements.
        // An edited document keeps the baseline recorded before the wait;
        // replacing it here would swallow the employee's own change.
        if (undoRedo.isAtInitialEntry && !contentChanged()) {
          undoRedo.replaceCurrent(canvas, labelProps);
          cleanContent = savedContentState(captureContent());
          dirty = false;
        }
        const linkHandled = await tryStartupLink(token, baseline);
        if (disposed || !canvas || token !== startupDefaultToken) return;
        if (!linkHandled && !hasActiveLinkIntent()) {
          await runColdStartupDefaultOnce(token, baseline);
        }
      } finally {
        const currentStartup = token === startupDefaultToken;
        if (currentStartup) startupPreparing = false;
        // The advanced automation trigger waits for the whole startup document
        // decision, including the cold default fallback, so it cannot preview
        // or print the starter and then have it replaced under the dialog.
        queueMicrotask(() => {
          if (disposed) return;
          if (!currentStartup) {
            startupDocumentSettled = true;
            return;
          }
          void maybeRunColdDefaultFallback()
            .catch(error => console.error("Startup default fallback failed:", error))
            .finally(() => {
              if (!disposed) startupDocumentSettled = true;
            });
        });
      }
    };

    const initialDefault = LocalStoragePersistence.hasCustomDefaultTemplate();
    if (typeof (initialDefault as unknown) === "boolean") {
      hasDefaultTemplate = initialDefault as unknown as boolean;
    }
    void initializeDocument();

    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__canvas = canvas;
    }

    return () => {
      disposed = true;
      fitObserver?.disconnect();
      cancelHistory();
      documentEpoch++;
      resetPasteQueue();
      startupDefaultToken++;
      startupPreparing = false;
      document.removeEventListener("touchcancel", onTouchCancel);
      window.removeEventListener("pointerdown", guardDeleteClick, true);
      window.removeEventListener("click", guardDeleteClick, true);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", verifyLinkedArchive);
      archiveCheck++;
      unsubscribeHybrid();
      unsubscribeHybridState();
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("pointermove", onTableMoveWindow);
      window.removeEventListener("pointerup", onTableUpWindow);
      window.removeEventListener("pointercancel", onTableUpWindow);
      canvasAreaEl?.removeEventListener("mousedown", captureCanvasMouse, true);
      canvasAreaEl?.removeEventListener("touchstart", captureCanvasTouch, true);
      cancelTableLongPress();
      tableDrag = null;
      unsubscribeFonts();
      unsubscribeAutomation();
      detachPaperShadow();
      canvas?.dispose();
    };
  });

  // Trackpad pinch arrives as a Ctrl-wheel event in desktop browsers.
  const zoomWheel = (event: WheelEvent) => {
    if (!event.ctrlKey || !canvas) return;
    const { deltaMode, deltaY } = event;
    if (!deltaY) return;
    event.preventDefault();
    const unit = deltaMode === WheelEvent.DOM_DELTA_LINE ? 32
      : deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvasAreaEl.clientHeight : 1;
    canvas.zoomByWheel(deltaY * unit, { x: event.clientX, y: event.clientY });
  };

  const stepZoom = (increase: boolean) => {
    if (!canvas) return false;
    const before = canvas.getVirtualZoom();
    if (increase) canvas.virtualZoomIn();
    else canvas.virtualZoomOut();
    return before !== canvas.getVirtualZoom();
  };
  const zoomToFit = () => {
    if (!canvas || !canvasAreaEl) return;
    // Fabric already reserves the rotation handles. On a short or split
    // desktop viewport, spend only surplus space on additional whitespace.
    const narrow = isNarrowViewport();
    const available = (extent: number) => {
      const margin = narrow ? 40 : Math.min(96, Math.max(0, extent - 240) / 3);
      return Math.max(1, extent - margin);
    };
    canvas.fitVirtualZoom(available(canvasAreaEl.clientWidth), available(canvasAreaEl.clientHeight));
    fitActive = true;
  };

  const scenePointFromClient = (clientX: number, clientY: number): fabric.Point | null => {
    if (!canvas || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    try {
      const viewportPoint = canvas.getViewportPoint({ clientX, clientY } as MouseEvent);
      return fabric.util.sendPointToPlane(viewportPoint, undefined, canvas.viewportTransform);
    } catch {
      return null;
    }
  };

  const cancelTableLongPress = () => {
    if (!tableLongPress) return;
    clearTimeout(tableLongPress.timer);
    tableLongPress = null;
  };

  const releaseTablePointerCapture = (pointerId: number) => {
    try {
      if (canvasAreaEl?.hasPointerCapture?.(pointerId)) {
        canvasAreaEl.releasePointerCapture(pointerId);
      }
    } catch { /* synthetic pointer */ }
  };

  const startTableLongPress = (
    event: PointerEvent,
    table: PaperTable,
    hit: NonNullable<ReturnType<typeof paperTableEditorHit>>,
    pressedSelection: TableSelectionState,
  ) => {
    cancelTableLongPress();
    const x = event.clientX;
    const y = event.clientY;
    const pointerId = event.pointerId;
    const timer = setTimeout(() => {
      tableLongPress = null;
      if (!canvas || replacementBusy || historyRestoring || tableCellEdit || tableConfirm || overlayOpen) return;
      if (!canvas.getObjects().includes(table) || isObjectLocked(table) ||
          !table.visible || !table.selectable) return;
      if (tableDrag?.pointerId === pointerId) {
        tableDrag = null;
        releaseTablePointerCapture(pointerId);
      }
      activateTableForEdit(table);
      // Menu selection is decided from the selection that existed before the
      // press; the interim single-cell/row preview must not narrow it.
      openTableMenuForHit(table, hit, x, y, pressedSelection);
    }, 550);
    tableLongPress = { timer, pointerId, x, y, pressedSelection };
  };

  const tablePointerInterceptsAt = (clientX: number, clientY: number): boolean => {
    if (!canvas || replacementBusy || historyRestoring || tableCellEdit || tableConfirm || overlayOpen) {
      return false;
    }
    const table = selectedEditableTable();
    if (!table) return false;
    const scene = scenePointFromClient(clientX, clientY);
    if (!scene) return false;
    const hit = paperTableEditorHit(table, scene.x, scene.y, canvas.getVirtualZoom());
    if (!hit) return false;
    if (hit.kind === "corner" || hit.kind === "row-header" || hit.kind === "column-header") return true;
    return tableSelectionFor(table).kind === "cells";
  };

  const tableSelectionFromRect = (
    table: PaperTable,
    kind: PaperTableSelectionKind,
    rect: PaperTableRect,
  ): TableSelectionState => ({
    table,
    kind,
    anchorRow: rect.top,
    anchorColumn: rect.left,
    focusRow: rect.bottom,
    focusColumn: rect.right,
  });

  const startTablePointer = (event: PointerEvent): boolean => {
    if (!canvas || replacementBusy || historyRestoring || tableCellEdit || tableConfirm || overlayOpen) {
      return false;
    }
    if (event.button !== 0 || spaceHeld) return false;
    const table = selectedEditableTable();
    if (!table) return false;
    const scene = scenePointFromClient(event.clientX, event.clientY);
    if (!scene) return false;
    const hit = paperTableEditorHit(table, scene.x, scene.y, canvas.getVirtualZoom());
    if (!hit) return false;
    const pressedSelection = tableSelectionFor(table);
    // Every table hit starts a long-press timer for its matching menu. The
    // current selection is retained until a click, drag or long press decides.
    startTableLongPress(event, table, hit, pressedSelection);
    if (hit.kind === "corner") {
      tableSelection = {
        table, kind: "all", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0,
      };
      tableDrag = null;
      canvas.renderAll();
      return true;
    }
    if (hit.kind === "row-header" || hit.kind === "column-header") {
      const rows = hit.kind === "row-header";
      const startRect: PaperTableRect = rows
        ? { top: hit.index, bottom: hit.index, left: 0, right: table.columnCount - 1 }
        : { top: 0, bottom: table.rowCount - 1, left: hit.index, right: hit.index };
      tableDrag = {
        pointerId: event.pointerId,
        table,
        mode: hit.kind,
        startRect,
        moved: false,
      };
      try { canvasAreaEl?.setPointerCapture?.(event.pointerId); } catch { /* synthetic pointer */ }
      return true;
    }
    if (hit.kind === "cell" && pressedSelection.kind === "cells") {
      const region = paperTableCellRegionRect(table, hit.row, hit.column);
      tableDrag = {
        pointerId: event.pointerId,
        table,
        mode: "cells",
        startRect: {
          top: region.top, bottom: region.bottom, left: region.left, right: region.right,
        },
        moved: false,
      };
      try { canvasAreaEl?.setPointerCapture?.(event.pointerId); } catch { /* synthetic pointer */ }
      return true;
    }
    return false;
  };

  const onTablePointerMove = (event: PointerEvent) => {
    if (tableLongPress && event.pointerId === tableLongPress.pointerId) {
      if (Math.hypot(event.clientX - tableLongPress.x, event.clientY - tableLongPress.y) > 6) {
        cancelTableLongPress();
      }
    }
    if (!tableDrag || event.pointerId !== tableDrag.pointerId || !canvas) return;
    if (!canvas.getObjects().includes(tableDrag.table) || isObjectLocked(tableDrag.table)) {
      tableDrag = null;
      return;
    }
    const scene = scenePointFromClient(event.clientX, event.clientY);
    if (!scene) return;
    const zoom = canvas.getVirtualZoom();
    const drag = tableDrag;
    if (drag.mode === "row-header" || drag.mode === "column-header") {
      const rows = drag.mode === "row-header";
      const index = paperTableEditorDragIndex(
        drag.table, scene.x, scene.y, zoom, drag.mode,
      );
      if (index === null) return;
      const focusRect: PaperTableRect = rows
        ? { top: index, bottom: index, left: 0, right: drag.table.columnCount - 1 }
        : { top: 0, bottom: drag.table.rowCount - 1, left: index, right: index };
      tableSelection = tableSelectionFromRect(
        drag.table,
        rows ? "rows" : "columns",
        paperTableRectUnion(drag.startRect, focusRect),
      );
    } else {
      const hit = paperTableEditorHit(drag.table, scene.x, scene.y, zoom);
      if (!hit || hit.kind !== "cell") return;
      const region = paperTableCellRegionRect(drag.table, hit.row, hit.column);
      const focusRect: PaperTableRect = {
        top: region.top, bottom: region.bottom, left: region.left, right: region.right,
      };
      tableSelection = tableSelectionFromRect(
        drag.table,
        "cells",
        paperTableRectUnion(drag.startRect, focusRect),
      );
    }
    drag.moved = true;
    canvas.renderAll();
  };

  const finishTablePointer = (event?: PointerEvent) => {
    if (tableLongPress && (!event || event.pointerId === tableLongPress.pointerId)) {
      cancelTableLongPress();
    }
    if (!tableDrag || (event && event.pointerId !== tableDrag.pointerId)) return;
    const drag = tableDrag;
    tableDrag = null;
    releaseTablePointerCapture(drag.pointerId);
    if (drag.moved || event?.type === "pointercancel") return;
    if (!canvas || !canvas.getObjects().includes(drag.table) || isObjectLocked(drag.table)) return;
    const kind: PaperTableSelectionKind = drag.mode === "row-header"
      ? "rows" : drag.mode === "column-header" ? "columns" : "cells";
    tableSelection = tableSelectionFromRect(drag.table, kind, drag.startRect);
    canvas.renderAll();
  };

  const onTableDoubleClick = (event: MouseEvent) => {
    if (!canvas || replacementBusy || historyRestoring || tableCellEdit || tableConfirm || overlayOpen) return;
    if (event.button !== 0) return;
    const table = selectedEditableTable();
    if (!table) return;
    const scene = scenePointFromClient(event.clientX, event.clientY);
    if (!scene) return;
    const hit = paperTableEditorHit(table, scene.x, scene.y, canvas.getVirtualZoom());
    if (!hit || hit.kind !== "cell") return;
    const cell = table.resolveCell(hit.row, hit.column);
    cancelTableLongPress();
    tableDrag = null;
    event.preventDefault();
    event.stopPropagation();
    openTableCellEditor(table, cell.row, cell.column);
  };

  // Fabric can change the selection on mousedown/touchstart, before the
  // browser normally commits a focused field. Finish it while its owner is
  // still selected, including presses intercepted by table or lock handling.
  const prepareCanvasPress = (event: Event) => {
    const field = document.activeElement;
    if (field instanceof HTMLElement && documentInputs.has(field)) field.blur();
    // Removing a linked date can require confirmation during that blur.
    if (!replacementPrompt) return true;
    event.preventDefault();
    event.stopPropagation();
    return false;
  };

  const startPan = (event: PointerEvent) => {
    if (!prepareCanvasPress(event)) return;
    if (event.button === 2) {
      // Keep the current selection until the context-menu handler decides
      // whether another object was clicked.
      event.stopPropagation();
      return;
    }
    if (event.button !== 1 && !(spaceHeld && event.button === 0)) {
      if (event.button === 0 && startTablePointer(event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.button === 0 && canvas) {
        if (lockedFocus.length) lockedFocus = [];
        if (event.target === canvas.upperCanvasEl && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
          // Intercept only when Fabric would drag an editable layer underneath.
          const hit = canvas.lockCoveringEditable(event);
          if (hit) {
            event.preventDefault();
            event.stopPropagation();
            canvas.discardActiveObject();
            lockedFocus = [hit];
            canvas.requestRenderAll();
          }
        }
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    contextMenu.open = false;
    closeTableMenu();
    const area = event.currentTarget as HTMLElement;
    area.setPointerCapture(event.pointerId);
    panState = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      scrollLeft: area.scrollLeft,
      scrollTop: area.scrollTop,
    };
    if (canvas) canvas.selection = false;
  };

  const movePan = (event: PointerEvent) => {
    if (!panState || event.pointerId !== panState.pointerId) return;
    const area = event.currentTarget as HTMLElement;
    area.scrollLeft = panState.scrollLeft - (event.clientX - panState.x);
    area.scrollTop = panState.scrollTop - (event.clientY - panState.y);
  };

  const endPan = (event: PointerEvent) => {
    if (!panState || event.pointerId !== panState.pointerId) return;
    panState = null;
    if (canvas) canvas.selection = true;
  };

  let gridSnap = $state(false);
  const toggleGridSnap = () => {
    gridSnap = !gridSnap;
    canvas?.setGridEnabled(gridSnap);
    canvas?.setGridSnap(gridSnap);
    refreshCanvas();
  };
  const toggleSafeArea = () => {
    safeAreaVisible = !safeAreaVisible;
    canvas?.setSafeAreaVisible(safeAreaVisible);
  };
  const toggleSmartSnap = () => {
    smartSnap = !smartSnap;
    canvas?.setSmartSnap(smartSnap);
  };
</script>

<svelte:window onpointerdowncapture={finishInsertedText} onclickcapture={finishInsertedText}
  onfocusincapture={finishInsertedText} onkeydowncapture={onKeydownCapture} onkeydown={onKeydown} onkeyup={onKeyup}
  oncopy={onWindowCopy} oncut={onWindowCut} onpaste={onWindowPaste}
  onblur={flushPendingNudge} onbeforeunload={onBeforeUnload} />

<div class="app">
  <header class="topbar" inert={editorInert}>
    <div class="logo"><BrandLogo name={aboutLabels.productName} /></div>
    <div class="topbar-menu" {@attach trackMenuFocus}>
      <button class="menu-btn" title={topbarLabels.newLabelTitle} disabled={historyRestoring || replacementBusy} onclick={requestNewLabel}><ControlIcon name="new" />{topbarLabels.newLabel}</button>
      <button bind:this={libraryButton} class="menu-btn" onclick={() => (libraryOpen = true)}><ControlIcon name="library" />{topbarLabels.library}</button>
      <button class="menu-btn save-button" bind:this={saveButton} onclick={openSave}
        disabled={historyRestoring || replacementBusy || startupPreparing || canvasGestureActive}
        aria-keyshortcuts="Control+s Meta+s" title={topbarLabels.save + " (Ctrl+S / ⌘S)"}>
        <ControlIcon name="save" />{topbarLabels.save}
      </button>
      <button bind:this={dataButton} class="menu-btn" class:active={batchEnabled} onclick={() => openDataDialog(dataButton)}>
        <ControlIcon name="database" />
        {showRowCount ? topbarLabels.dataCount(batchRowCount) : topbarLabels.data}
      </button>
      <button bind:this={fontsButton} class="menu-btn fonts-entry" class:warning={missingFontFamilies.length > 0}
        aria-label={missingFontFamilies.length ? topbarLabels.fontsManagerMissing(missingFontFamilies.length) : topbarLabels.fontsManager}
        title={missingFontFamilies.length ? topbarLabels.fontsManagerMissing(missingFontFamilies.length) : undefined}
        disabled={historyRestoring || replacementBusy} onclick={() => fontsDialogOpen = true}>
        <ControlIcon name="font" />{topbarLabels.fontsManager}
        {#if missingFontFamilies.length > 0}
          <span class="font-count" aria-hidden="true">{missingFontFamilies.length}</span>
        {/if}
      </button>
      <button bind:this={moreButton} class="menu-btn more" aria-haspopup="menu" aria-expanded={moreOpen}
        disabled={historyRestoring || replacementBusy}
        onkeydown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            moreFocusLast = e.key === "ArrowUp";
            moreOpen = true;
          }
        }}
        onclick={() => {
          if (moreOpen) closeMore();
          else {
            moreFocusLast = false;
            moreOpen = true;
          }
        }}>{topbarLabels.more}<ControlIcon name="down" size={14} />
      </button>
      {#if moreOpen}
        <div class="document-menu" role="menu" aria-label={topbarLabels.more} tabindex="-1"
          bind:this={moreMenuEl} onkeydown={documentMenuKeys} {@attach mountDocumentMenu}>
          <button type="button" role="menuitem" tabindex="-1" class="menu-btn danger" data-more="clear"
            disabled={!canClearCanvas}
            title={topbarLabels.clearCanvasTitle}
            onclick={() => { closeMore(); void requestClearCanvas(); }}>
            <ControlIcon name="delete" />
            <span>{topbarLabels.clearCanvas}</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" tabindex="-1" class="menu-btn" data-more="shortcuts"
            onclick={() => { closeMore(); openShortcuts(moreButton); }}>
            <ControlIcon name="shortcuts" />
            <span>{topbarLabels.shortcuts}</span>
          </button>
          <button type="button" role="menuitem" tabindex="-1" class="menu-btn language-entry"
            data-more="language" aria-haspopup="menu" aria-expanded={languageMenuOpen}
            aria-controls={languageMenuOpen ? "topbar-language-options" : undefined}
            onclick={toggleLanguageOptions}>
            <ControlIcon name="language" />
            <span>{languageLabels.label} · {languageNames[statusLocale]}</span>
            <ControlIcon name="down" size={12} />
          </button>
          {#if languageMenuOpen}
            <div id="topbar-language-options" class="language-options" role="group" aria-label={languageLabels.label}>
              {#each interfaceLocaleOptions as option (option)}
                <button type="button" role="menuitemradio" tabindex="-1"
                  aria-checked={option === statusLocale}
                  data-language-option={option}
                  onclick={() => chooseLanguageFromMenu(option)}>
                  <span class="language-name" lang={option === "zh_cn" ? "zh-CN" : "en"}>{languageNames[option]}</span>
                </button>
              {/each}
            </div>
          {/if}
          <button type="button" role="menuitem" tabindex="-1" class="menu-btn" data-more="about"
            onclick={() => { closeMore(); openAbout(moreButton); }}>
            <ControlIcon name="about" />
            <span>{aboutLabels.menuLabel}</span>
          </button>
        </div>
      {/if}
    </div>
    <div class="topbar-actions" class:has-device={$connectionState === "connected"}>
      <button
        class="chip"
        bind:this={deviceButton}
        aria-haspopup={$connectionState === "connected" ? "menu" : undefined}
        aria-expanded={$connectionState === "connected" ? printerMenuOpen : undefined}
        onkeydown={(e) => {
          if (e.repeat && e.key === "Enter") e.preventDefault();
          if ($connectionState === "connected" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            e.stopPropagation();
            openPrinterMenu(e.key === "ArrowUp");
          }
        }}
        class:connected={$connectionState === "connected"}
        class:connecting={$connectionState === "connecting" || $connectionState === "disconnecting"}
        disabled={connectDisabled}
        aria-describedby="connection-state"
        title={connectTitle}
        onclick={onConnectClick}
      >
        <span class="dot"></span>
        {#if $connectionState === "connected"}
          <span class="printer-name" title={connectedPrinterName}>{connectedPrinterName}</span>
          {#if $heartbeat?.batteryPercents != null}
            <span class="batt">{$heartbeat.batteryPercents}%</span>
          {/if}
          <ControlIcon name="down" size={16} />
        {:else if $connectionState === "connecting"}
          {topbarLabels.connecting}
        {:else if $connectionState === "disconnecting"}
          {topbarLabels.disconnecting}
        {:else if $connectionState === "error"}
          {topbarLabels.connectionErrorRetry}
        {:else if !hasAnyTransport}
          {topbarLabels.noSupportedPort}
        {:else if $connectionError}
          {topbarLabels.connectFailedRetry}
        {:else}
          {topbarLabels.connectVia(transportName)}
        {/if}
      </button>
      {#if showTransportSwitch}
        <TransportMenu labels={topbarLabels} inert={editorInert || connectDisabled} />
      {/if}
      {#if printerMenuOpen}
        <div class="printer-menu" role="menu" aria-label={topbarLabels.printerMenu}
          aria-describedby="printer-summary" bind:this={printerMenu} {@attach mountPrinterMenu}>
          <div id="printer-summary" role="presentation">
            <strong class="printer-name" title={connectedPrinterName}><span class="dot"></span>{connectedPrinterName}</strong>
            <small>
              {topbarLabels.connectedVia(transportName)}
              {#if $heartbeat?.batteryPercents != null}
                <span>{topbarLabels.batteryLevel($heartbeat.batteryPercents)}</span>
              {/if}
            </small>
          </div>
          <button role="menuitem" tabindex="-1" onclick={() => {
            if (printerPanel && printerMenuOpen && !connectDisabled && !editorInert) printerPanel.view = "settings";
          }}>{topbarLabels.printerSettings}</button>
          <button role="menuitem" tabindex="-1" onclick={requestDisconnect}>{topbarLabels.disconnectPrinter}</button>
        </div>
      {/if}
      <span hidden id="connection-state">{statusText[footerConnection]}</span>
      <div class="print-actions">
        <button class="btn-print" bind:this={printButton} onclick={() => openPrintPreview(printButton)}>{topbarLabels.print}</button>
        <QuickPrintMenu labels={propsPanelLabels.quickPrint} batchEnabled={batchEnabled || hasSequence}
          documentIdentity={documentIdentityVersion}
          inert={editorInert} onQuickPrint={quickPrint} onOpenPrintDialog={openPrintPreview} />
      </div>
    </div>
  </header>

  <div class="browser-warning-region" inert={editorInert}>
    <BrowserWarnings
      noTransport={transportsDetected && !hasAnyTransport}
      insecureContext={insecureTransportContext}
      nativeHost={$nativeHost}
      canvasRead={canvasReadStatus}
      labels={browserWarningLabels}
      lang={htmlLangForLocale(statusLocale)}
      storageWarning={storageDegradationText}
      storageWarningLang={htmlLangForLocale(statusLocale)}
      storageWarningDismissLabel={startupLabels.dismissLabel}
      storageWarningDismissText={startupLabels.dismiss}
    />
  </div>

  {#if firmwareNotice && !deviceInfoOpen}
    <div
      class="startup-notice firmware-notice"
      class:alert={firmwareNotice.alert}
      role={firmwareNotice.alert ? "alert" : "status"}
      aria-live={firmwareNotice.alert ? "assertive" : "polite"}
      inert={editorInert}
    >
      <span>{firmwareNotice.text}</span>
      <button
        class="startup-dismiss"
        aria-label={deviceInfoLabels.firmwareDismiss}
        onclick={clearFirmwareUpdate}
      >{startupLabels.dismiss}</button>
    </div>
  {/if}

  {#if lateDeleteFailure && !libraryOpen}
    <div class="startup-notice startup-notice-reason save-failure delete-failure" role="alert" inert={editorInert}>
      <span>{libraryLabels.problem(lateDeleteFailure)}</span>
      <button class="startup-dismiss" aria-label={startupLabels.dismissLabel}
        onclick={() => lateDeleteFailure = undefined}>{startupLabels.dismiss}</button>
    </div>
  {/if}
  {#if archiveWarning && !libraryOpen && !saveOpen}
    <div class="startup-notice startup-notice-reason save-failure archive-warning" role="alert" inert={editorInert}>
      <span>{archiveWarning}</span>
      <button class="startup-dismiss" aria-label={startupLabels.dismissLabel}
        onclick={() => archiveIssue = undefined}>{startupLabels.dismiss}</button>
    </div>
  {/if}
  {#if lateSaveFailure}
    <div class="startup-notice startup-notice-reason save-failure" role="alert" inert={editorInert}>
      <span>{topbarLabels.updateFailed} · <bdi>{lateSaveFailure.title}</bdi> ·
        {lateSaveFailure.problem.code === "replace-target-changed"
          ? topbarLabels.staleArchive : libraryLabels.problem(lateSaveFailure.problem)}</span>
      <button class="startup-dismiss" aria-label={startupLabels.dismissLabel}
        onclick={() => lateSaveFailure = undefined}>{startupLabels.dismiss}</button>
    </div>
  {/if}
  {#if startupNotice}
    <div class="startup-notice startup-notice-reason" role="alert" aria-live="assertive" aria-atomic="true" inert={editorInert}>
      <span>{startupNoticeText(statusLocale, startupNotice)}</span>
      <button
        class="startup-dismiss"
        aria-label={startupLabels.dismissLabel}
        onclick={() => (startupNotice = null)}
      >{startupLabels.dismiss}</button>
    </div>
  {/if}

  {#if paperPreferenceNotice}
    <div class="startup-notice" role="status" inert={editorInert}>
      <span>{startupLabels[paperPreferenceNotice]}</span>
      <button class="startup-dismiss" aria-label={startupLabels.dismissLabel}
        onclick={() => (paperPreferenceNotice = null)}>{startupLabels.dismiss}</button>
    </div>
  {/if}

  {#if imageNotice}
    <div class="startup-notice image-notice" role="alert" aria-live="assertive" inert={editorInert}>
      <span>{imageNotice.errors.map(error => imageImportLabels[error.code](error.fileName)).join(" ")}</span>
      <button
        class="startup-dismiss"
        aria-label={imageImportLabels.dismissLabel}
        onclick={() => (imageNotice = null)}
      >{imageImportLabels.dismiss}</button>
    </div>
  {/if}

  {#if zplNotice}
    <div class="startup-notice image-notice" role="alert" aria-live="assertive" inert={editorInert}>
      <span>{zplImportLabels.problem[zplNotice.error.code](zplNotice.name, zplNotice.error.command)}</span>
      <button class="startup-dismiss" aria-label={zplImportLabels.dismissLabel} onclick={() => (zplNotice = null)}>
        {zplImportLabels.dismiss}
      </button>
    </div>
  {/if}

  {#if pdfNotice}
    <div class="startup-notice image-notice" role="alert" aria-live="assertive" inert={editorInert}>
      <span>{pdfImportLabels[pdfNotice.code](pdfNotice.fileName, pdfNotice.page)}</span>
      <button
        class="startup-dismiss"
        aria-label={pdfImportLabels.dismissLabel}
        onclick={() => (pdfNotice = null)}
      >{pdfImportLabels.dismiss}</button>
    </div>
  {/if}

  {#if ungroupNotice}
    <div class="startup-notice image-notice" role="alert" aria-live="assertive" inert={editorInert}>
      <span>{ungroupNotice}</span>
      <button
        class="startup-dismiss"
        aria-label={ungroupLabels.dismissLabel}
        onclick={() => (ungroupNotice = "")}
      >{ungroupLabels.dismiss}</button>
    </div>
  {/if}

  {#if pdfPageActionNotice}
    <div class="startup-notice image-notice pdf-page-action-notice" role="alert" aria-live="assertive" inert={editorInert}>
      <span>{pdfPageActionLabels[pdfPageActionNotice]}</span>
      <button
        class="startup-dismiss"
        aria-label={pdfPageActionLabels.dismissLabel}
        onclick={() => (pdfPageActionNotice = null)}
      >{pdfPageActionLabels.dismiss}</button>
    </div>
  {/if}

  {#if pasteHint}
    <div class="startup-notice paste-notice" role="alert" aria-live="polite" inert={editorInert}>
      <span>{clipboardLabels.menuPasteHint}</span>
      <button
        class="startup-dismiss"
        aria-label={clipboardLabels.dismissLabel}
        onclick={() => (pasteHint = false)}
      >{clipboardLabels.dismiss}</button>
    </div>
  {/if}

  <div class="overlay-root" inert={replacementBusy}>
  {#each quickConfirmation.open ? [normalPreview, quickConfirmation] : [normalPreview] as preview (preview)}
  <PrintDialog
    interfaceLocale={statusLocale}
    bind:open={preview.open}
    paperIssue={$singlePaperIssue}
    returnFocusTo={printPreviewOpener}
    autoPrint={printDialogAutoPrint}
    autoPrintStartRevision={printDialogAutoPrintBaseline}
    canvasRevision={rev}
    getCanvasJson={getPrintCanvasJson}
    getPaperArt={() => canvas?.getPaperArt()}
    getDateNumbers={() => hasOutsidePaper
      ? new Map(calendarEntries(canvas?.getObjects() ?? []).flatMap(({ config, number }) =>
          config ? [[config.id, number] as const] : []))
      : undefined}
    {labelProps}
    dpmm={labelProps.dpmm}
    activePdfPageId={pdfActivePage?.pageId ?? null}
    {batchEnabled}
    hasPendingColumns={printColumnDecisions.pending.length > 0}
    requiresCsv={printColumnDecisions.requiresCsv}
    onReviewColumns={() => {
      // The action inside the preview disappears when switching dialogs.
      preview.open = false;
      openDataDialog(printPreviewOpener ?? printButton);
    }}
    csvText={$csvData.data}
    missingFontFamilies={printMissingFontFamilies}
    {sessionOffset}
    onSessionOffsetChange={(offset) => { sessionOffset = offset; }}
    onLabelOffset={applyLabelOffset}
    documentIdentity={documentIdentityVersion}
    getDocumentIdentity={() => documentIdentity}
    labels={localizedLabels(printDialogText, statusLocale)}
  />
  {/each}
  <DataDialog
    bind:open={dataDialogOpen}
    {appendOnOpen}
    returnFocusTo={dataDialogOpener}
    fallbackFocus={dataButton}
    bind:enabled={batchEnabled}
    revision={rev}
    {getCanvasJson}
    getDocumentEpoch={() => documentEpoch}
    pendingChoices={columnDecisions.pending}
    requiresCsv={columnDecisions.requiresCsv}
    onChooseColumn={chooseLegacyColumn}
    onAcceptCsv={acceptBatchCsv}
    canAppend={canAppendField(selection)}
    appendLabel={selection instanceof Barcode ? "appendBarcode" : selection instanceof QRCode ? "appendQr" : "append"}
    fieldLabels={localizedLabels(textFieldLabels, statusLocale)}
    labels={localizedLabels(dataDialogText, statusLocale)}
    onAddPlaceholder={addPlaceholder}
    onChanged={documentChanged}
  />
  <FontsDialog
    bind:open={fontsDialogOpen}
    launcher={fontsButton}
    usedFonts={usedCustomFonts}
    missingFamilies={missingFontFamilies}
    labels={localizedLabels(fontsDialogText, statusLocale)}
  />
  {#if saveOpen}
    <SaveDialog launcher={saveButton} target={linkedArchive} initialTitle={documentTitleIsAutomatic ? "" : documentTitle}
      batchAvailable={batchEnabled} fontCount={templateUsedCustomFonts.length} hasOutsidePaper={hasOutsidePaper}
      labels={topbarLabels} library={libraryLabels} blocked={!!replacementPrompt || replacementBusy}
      {archiveWarning} retry={saveRetry} onSubmit={saveFromDialog}
      onClose={() => { saveOpen = false; }} />
  {/if}
  {#if savedNotice}
    <div class="saved-notice" role="status">
      {#if savedNotice.laterEdits}{libraryLabels.savedWithChanges}
      {:else}{topbarLabels.savedToLibrary} · <bdi>{savedNotice.title}</bdi>{/if}{#if hasOutsidePaper} · {topbarLabels.outsidePaperNotSaved}{/if}
    </div>
  {/if}
  <LibraryDialog
    bind:open={libraryOpen}
    launcher={libraryButton}
    batchAvailable={batchEnabled} {batchRowCount}
    currentTitle={documentTitle}
    currentTitleIsAutomatic={documentTitleIsAutomatic}
    embeddableFontCount={templateUsedCustomFonts.length}
    hasDefault={hasDefaultTemplate}
    hasOutsidePaper={hasOutsidePaper}
    labels={libraryLabels}
    {linkedArchive} {archiveWarning} {archiveRevision}
    documentIdentity={documentIdentityVersion}
    blocked={!!replacementPrompt || replacementBusy}
    onConfirmDelete={tpl => askDiscardReplacement("delete-saved", undefined, undefined, tpl)}
    onDeleting={beginArchiveDelete}
    onReadDefault={readDefaultRaw}
    onSetDefault={setDefaultTemplate}
    onRemoveDefault={removeDefaultTemplate}
    onLoad={handleLibraryLoad}
    onBackup={backupLibraryLabel}
    onExport={exportLabelJson}
    onExportPng={exportLabelPng}
    onCopyLink={copyLabelLink}
    onImport={importLabelJson}
  />
  <IconPickerDialog
    open={iconPickerOpen}
    labels={iconLabels}
    errorLabels={imageImportLabels}
    onClose={async () => {
      iconPickerOpen = false;
      await tick();
      if (!editorInert) document.querySelector<HTMLButtonElement>('[data-tool="icon"]')?.focus();
    }}
    onPick={insertIcon}
  />
  <ShortcutsDialog open={shortcutsOpen} labels={shortcutsLabels} onClose={closeShortcuts} />
  <AboutDialog open={aboutOpen} labels={aboutLabels} version={aboutVersion} onClose={closeAbout} />
  <DeviceInfoDialog
    interfaceLocale={statusLocale}
    open={deviceInfoOpen}
    onClose={closeDeviceInfo}
    {labelProps}
    labels={deviceInfoLabels}
    onApplyPaperSize={applyDevicePaperSize}
  />
  <CanvasContextMenu
    open={contextMenu.open}
    x={contextMenu.x}
    y={contextMenu.y}
    hasSelection={editableCount > 0}
    canPasteInternal={clipboardAvailable}
    labels={canvasMenuLabels}
    pasteInternalLabel={clipboardLabels.menuPasteInternal}
    {canGroup}
    {canUngroup}
    onClose={() => (contextMenu.open = false)}
    {...objectCommands}
    onFront={() => arrangeSelection("front")}
    onBack={() => arrangeSelection("back")}
  />
  <TableContextMenu
    open={tableMenu.open}
    x={tableMenu.x}
    y={tableMenu.y}
    kind={tableMenu.kind}
    locked={Boolean(tableMenu.table && isObjectLocked(tableMenu.table))}
    labels={tableEditorLabels(tableMenu.table, paperTableLabels)}
    onClose={closeTableMenu}
    onAction={onTableMenuAction}
  />
  {#if pendingMirror}
    <TableConfirmDialog open kind="mirror" labels={paperTableLabels}
      title={pendingMirror.action === "horizontal" ? topbarLabels.horizontalMirror : topbarLabels.verticalMirror}
      message={propsPanelLabels.codeMirrorWarning} confirmLabel={propsPanelLabels.mirrorAnyway}
      cancelLabel={topbarLabels.cancel} onConfirm={() => finishMirror(true)} onCancel={() => finishMirror(false)} />
  {/if}
  {#if newPaper}
    <NewLabelDialog interfaceLocale={statusLocale} {...newPaper} labels={labelFlipLabels} sizeError={propsPanelLabels.paper.sizeError}
      onClose={() => newPaper = null} onCreate={createNewLabel} />
  {/if}
  <LabelFlipDialog
    open={flipDialogOpen}
    labels={labelFlipLabels}
    onChoose={chooseLabelFlip}
    onClose={closeFlipDialog}
  />
  <PdfPagesDialog
    open={pdfPagesOpen}
    labels={pdfImportLabels}
    labelWidth={labelProps.size.width}
    getDocumentEpoch={() => documentEpoch}
    onClose={() => closePdfPages()}
    onInsert={insertPdfPages}
  />
  {#if tableCellEdit}
    <TableCellDialog
      open={true}
      row={tableCellEdit.row}
      column={tableCellEdit.column}
      rowCount={tableCellEdit.table.rowCount}
      columnCount={tableCellEdit.table.columnCount}
      value={tableCellEdit.value}
      labels={paperTableLabels}
      validate={(text) => tableCellTextFits(
        tableCellEdit!.table, tableCellEdit!.row, tableCellEdit!.column, text,
      )}
      onApply={applyTableCellEditor}
      onCancel={cancelTableCellEditor}
    />
  {/if}
  {#if tableConfirmView}
    <TableConfirmDialog
      open={true}
      kind={tableConfirmView.kind}
      labels={paperTableLabels}
      title={tableConfirmView.title}
      message={tableConfirmView.message}
      detail={tableConfirmView.detail}
      items={tableConfirmView.items}
      confirmLabel={tableConfirmView.confirmLabel}
      cancelLabel={tableConfirmView.cancelLabel}
      danger={tableConfirmView.danger}
      onConfirm={applyTableConfirm}
      onCancel={cancelTableConfirm}
    />
  {/if}
  </div>

  <div class="main" inert={editorInert}>
    <ToolRail
      barcodeTitle={localizedLabels(barcodeText, statusLocale).name}
      qrTitle={localizedLabels(qrText, statusLocale).name}
      arUcoTitle={localizedLabels(arUcoText, statusLocale).name}
      iconTitle={iconLabels.tool}
      pdfTitle={pdfImportLabels.tool}
      pdfPagesTitle={pdfImportLabels.pagesTool}
      zplTitle={zplImportLabels.tool}
      textTitle={toolRailLabels.text}
      rectTitle={toolRailLabels.rect}
      circleTitle={toolRailLabels.circle}
      lineTitle={toolRailLabels.line}
      tableTitle={paperTableLabels.toolTitle}
      imageTitle={toolRailLabels.image}
      languageLocale={statusLocale}
      onAdd={addObject}
    />

    <div class="editor-panels">
      <div class="canvas-viewport">
        <div
          class="pdf-page-bar"
          class:active-pages={pdfOutputInfo.paged}
          data-pdf-page-bar
          aria-label={pdfOutputLabels.barLabel}
          aria-hidden={!pdfOutputInfo.paged}
        >
          {#if pdfOutputInfo.paged}
            <span class="pdf-bar-title">{pdfOutputLabels.barLabel}</span>
            {#if pdfOutputInfo.pages.length > 0}
              <button
                type="button"
                class="pdf-page-step"
                aria-label={pdfOutputLabels.previous}
                disabled={pdfActivePageIndex <= 0}
                onclick={() => {
                  const page = pdfOutputInfo.pages[pdfActivePageIndex - 1];
                  if (page) selectPdfPage(page.pageId);
                }}
              ><ControlIcon name="left" size={15} /></button>
              <div class="pdf-page-list" role="group" aria-label={pdfOutputLabels.barLabel}>
                {#each pdfOutputInfo.pages as page, index (page.pageId)}
                  <button
                    type="button"
                    class="pdf-page-chip"
                    class:active={page.pageId === pdfActivePageId}
                    data-pdf-page-button
                    data-pdf-page-id={page.pageId}
                    data-pdf-source-page={page.sourcePage}
                    aria-current={page.pageId === pdfActivePageId ? "page" : undefined}
                    aria-label={pdfOutputLabels.pageButton(index + 1, page.sourcePage, page.fileName)}
                    title={pdfOutputLabels.pageButton(index + 1, page.sourcePage, page.fileName)}
                    onclick={() => selectPdfPage(page.pageId)}
                  >
                    <span>{index + 1}</span><small>{pdfOutputLabels.pageShort(page.sourcePage)}</small>
                  </button>
                {/each}
              </div>
              <button
                type="button"
                class="pdf-page-step"
                aria-label={pdfOutputLabels.next}
                disabled={pdfActivePageIndex >= pdfOutputInfo.pages.length - 1}
                onclick={() => {
                  const page = pdfOutputInfo.pages[pdfActivePageIndex + 1];
                  if (page) selectPdfPage(page.pageId);
                }}
              ><ControlIcon name="right" size={15} /></button>
              {#if pdfActivePage}
                {#if offPaperSource !== undefined}
                  <span role="status">{pdfOutputLabels.editingOffPaper(offPaperSource)}</span>
                {/if}
                <span
                  class="pdf-page-current"
                  data-pdf-page-position={pdfActivePageIndex + 1}
                  data-pdf-source-page={pdfActivePage.sourcePage}
                >{offPaperSource !== undefined ? pdfOutputLabels.output : ""}{pdfOutputLabels.position(pdfActivePageIndex + 1, pdfOutputInfo.pages.length)} · {pdfOutputLabels.sourcePage(pdfActivePage.sourcePage)}</span>
                {#if pdfActivePage.fileName}
                  <span class="pdf-source-file" title={pdfOutputLabels.sourceFile(pdfActivePage.fileName)}>{pdfActivePage.fileName}</span>
                {/if}
                <span class="pdf-count-badge">{pdfOutputLabels.countBadge(pdfOutputInfo.pages.length)}</span>
                {#if !pdfActivePage.visibleBase}
                  <span class="pdf-page-warning" role="status">{pdfOutputLabels.hiddenBase(pdfActivePage.sourcePage)}</span>
                {/if}
              {/if}
            {/if}
            {#if pdfOutputInfo.issues.length > 0}
              <span class="pdf-page-warning" role="alert">{pdfOutputWarning}</span>
              <button
                type="button"
                class="pdf-recover"
                title={pdfOutputLabels.recoverHint}
                onclick={recoverPdfPagesToLayers}
              >{pdfOutputLabels.recover}</button>
            {/if}
          {/if}
        </div>
        <div class="feed-strip">
          <FeedDirection label={labelProps} labels={labelFlipLabels} />
          {#if rotationOverflow}<span role="alert">{labelFlipLabels[rotationOverflow]}</span>{/if}
        </div>
        <main
          class="canvas-area"
          class:panning={panState !== null}
          tabindex="-1"
          bind:this={canvasAreaEl}
          onwheel={zoomWheel}
          oncontextmenucapture={openCanvasContextMenu}
          ondblclick={onTableDoubleClick}
          onpointerdowncapture={startPan}
          onpointermove={movePan}
          onpointerup={endPan}
          onpointercancel={endPan}
          ondragover={onCanvasDragOver}
          ondrop={onCanvasDrop}
        >
          <div class="canvas-stage">
            <div class="canvas-holder">
              <canvas bind:this={canvasEl}></canvas>
            </div>
          </div>
        </main>
        <div class="canvas-actions">
          <div class="zoom-cluster">
            <button
              data-zoom="out"
              {...stepButton(() => stepZoom(false), "zoom")}
              aria-label={editorStatusLabels.zoomOut}
              title={editorStatusLabels.zoomOutTitle}
            ><ControlIcon name="minus" /></button>
            {#if labelProps.preprint}
              <select class="z stock-zoom" aria-label={statusLocale === "zh_cn" ? "纸张缩放" : "Paper zoom"}
                value={zoomPercent} onchange={event => canvas?.virtualZoom(Number(event.currentTarget.value) / 100)}>
                {#each [...new Set([zoomPercent, 100, 200, 300, 400, 500])].sort((a, b) => a - b) as percent (percent)}
                  <option value={percent}>{percent}%</option>
                {/each}
              </select>
            {:else}
              <span class="z">{zoomPercent}%</span>
            {/if}
            <button
              data-zoom="in"
              {...stepButton(() => stepZoom(true), "zoom")}
              aria-label={editorStatusLabels.zoomIn}
              title={editorStatusLabels.zoomInTitle}
            ><ControlIcon name="plus" /></button>
            <button
              data-zoom="fit"
              class="zoom-text"
              onclick={zoomToFit}
              aria-label={editorStatusLabels.zoomToFitTitle}
              title={editorStatusLabels.zoomToFitTitle}
            >{editorStatusLabels.zoomToFit}</button>
            <button
              data-zoom="actual"
              class="zoom-text"
              onclick={() => canvas?.resetVirtualZoom()}
              aria-label={editorStatusLabels.actualSizeTitle}
              title={editorStatusLabels.actualSizeTitle}
            >{editorStatusLabels.actualSize}</button>
          </div>
          <div class="rotation-cluster">
            <button class="rotate-paper" disabled={!canvas || historyRestoring || canvasGestureActive || inlineEditing}
              onclick={event => openFlipDialog(event.currentTarget)} title={topbarLabels.rotatePaper}>
              <ControlIcon name="paper" size={16} />{topbarLabels.rotatePaper}
            </button>
            <RotationOptions labels={labelFlipLabels} bind:always={rotateTogether} disabled={editorInert || historyRestoring} />
          </div>
        </div>
      </div>

      <PropsPanel bind:this={propsPanel} documentId={documentIdentityVersion} {inlineEditing}
        barcodeLabels={localizedLabels(barcodeText, statusLocale)}
        qrLabels={localizedLabels(qrText, statusLocale)}
        arUcoLabels={localizedLabels(arUcoText, statusLocale)}
        labels={propsPanelLabels}
        {localFonts}
        {presetLabels}
        interfaceLocale={statusLocale}
        fontLabels={localizedLabels(fontPickerText, statusLocale)}
        fieldLabels={localizedLabels(textFieldLabels, statusLocale)}
        {trackDocumentInput}
        {selection}
        {canvas}
        {selectionRevision}
        {rev}
        gestureActive={canvasGestureActive}
        {labelProps}
        {applyFontSources}
        customFontFamilies={$userFonts.map((font) => font.family)}
        {availableFonts}
        onTextDialogChange={(open) => textDialogOpen = open}
        onInsertField={opener => openDataDialog(opener, true)}
        exampleRow={batchEnabled ? csvTable.rows[0] : undefined}
        onChanged={onPropChanged}
        {confirmDateRemoval}
        onEditTableCell={openTableCellEditor}
        tableSelection={tableSelectionProp}
        onTableSelectKind={handleTableSelectKind}
        onTableSelectRect={handleTableSelectRect}
        onTableAction={handleTableAction}
        onReplaceImage={replaceImage}
        onLabelSize={applyLabelSize}
        onLabelSavedPreset={applySavedPreset}
        onLabelDpmm={applyLabelDpmm}
        onLabelDirection={applyLabelDirection}
        onLabelProps={updateLabelProps}
        {batchEnabled}
        columns={duplicateHeaders.size ? new Set(csvTable.columns) : currentCsvSource().headers}
        {duplicateHeaders}
      />
    </div>
  </div>

  <EditToolbar
    top={topbarLabels} labels={propsPanelLabels} menu={canvasMenuLabels}
    {undo} {redo} undoDisabled={undoDisabled || historyRestoring || replacementBusy}
    redoDisabled={redoDisabled || historyRestoring || replacementBusy}
    inert={editorInert || Boolean(replacementPrompt) || textDialogOpen}
    blocked={historyRestoring || inlineEditing || canvasGestureActive}
    layers={layerLabels} {...transformLimits} onStack={arrangeSelection} onTransform={transformActive}
    count={editableCount} {canGroup} {canUngroup}
    canPasteInternal={clipboardAvailable} pasteInternalLabel={clipboardLabels.menuPasteInternal}
    {...objectCommands} onUnlock={lockedFocus.length ? unlockSelection : undefined}
    onAlign={alignSelection} onDistribute={distributeSelection}
    {alignmentOptions} onQuick={arrangeQuickly} onGuide={bounds => canvas?.setAlignmentGuide(bounds)}
    {trackMenuFocus}
  />

  {#if diagnosticOpen}
    <div class="replace-backdrop" role="presentation" onclick={event => {
      if (event.target === event.currentTarget) diagnosticOpen = false;
    }}>
      <div class="replace-dialog connection-dialog" data-i7-dialog="connection" role="dialog"
        aria-modal="true" aria-labelledby="connection-heading" aria-describedby="connection-message"
        {@attach el => focusEditorDialog(el, diagnosticButton, deviceButton)}>
        <button class="replace-x dialog-close" aria-label={replacePromptLabels.close}
          onclick={() => (diagnosticOpen = false)}><ControlIcon name="close" size={18} /></button>
        <h3 id="connection-heading">{statusText[footerConnection]}</h3>
        <p id="connection-message">{connectionDiagnostic}</p>
      </div>
    </div>
  {/if}

  {#if renameDraft !== null}
    <div class="replace-backdrop" role="presentation" onclick={event => {
      if (event.target === event.currentTarget) renameDraft = null;
    }}>
      <div class="replace-dialog rename-dialog" data-i7-dialog="rename" role="dialog" aria-modal="true" aria-labelledby="rename-title"
        {@attach focusRename}>
        <button class="replace-x dialog-close" aria-label={replacePromptLabels.close} onclick={() => (renameDraft = null)}><ControlIcon name="close" size={18} /></button>
        <h3 id="rename-title">{topbarLabels.rename}</h3>
        <input aria-labelledby="rename-title" aria-invalid={invalidName} placeholder={topbarLabels.untitled}
          value={renameDraft} oninput={e => { renameDraft = e.currentTarget.value; invalidName = false; }} />
        {#if invalidName}<p role="alert">{topbarLabels.invalidName}</p>{/if}
        <div class="replace-actions">
          <button class="replace-secondary" onclick={() => (renameDraft = null)}>{topbarLabels.cancel}</button>
          <button class="replace-danger" onclick={confirmRename}>{topbarLabels.confirm}</button>
        </div>
      </div>
    </div>
  {/if}

  {#if replacementPrompt}
    {@const deletion = replacementPrompt.deletion}
    {@const editing = deletion && sameArchive(linkedArchive, deletion)}
    <div
      class="replace-backdrop"
      role="presentation"
      onclick={(event) => event.target === event.currentTarget && resolveReplacementPrompt(false)}
    >
      <div class="replace-dialog" class:delete-dialog={!!deletion} data-i7-dialog="replace" role="dialog" aria-modal="true" aria-labelledby="replace-title" lang={replacePromptLabels.lang}>
        <button
          class="replace-x dialog-close"
          aria-label={replacePromptLabels.close}
          onclick={() => resolveReplacementPrompt(false)}
        ><ControlIcon name="close" size={18} /></button>
        <h3 id="replace-title">{replacePromptLabels.title(replacementPrompt.kind, replacementPrompt.subject)}</h3>
        {#if deletion}
          {@const size = deletion.label.size}
          {@const dpmm = deletion.label.dpmm}
          <div class="delete-summary">
            <div class="delete-preview">
              {#if deletion.thumbnailBase64}
                <img src={deletion.thumbnailBase64} alt="" onerror={e => e.currentTarget.setAttribute("hidden", "")} />
              {/if}
              <span>{libraryLabels.noPreview}</span>
            </div>
            <div class="delete-details">
              <div><bdi>{deletion.title || libraryLabels.untitled}</bdi>
                {#if editing}<span class="editing-badge">{libraryLabels.editing}</span>{/if}
              </div>
              {#if size?.width && size.height && dpmm}
                <div>{Number(formatMillimetres(size.width, dpmm))} × {Number(formatMillimetres(size.height, dpmm))} {topbarLabels.millimetres}</div>
              {/if}
              {#if deletion.timestamp && dayjs.unix(deletion.timestamp).isValid()}
                <div>{dayjs.unix(deletion.timestamp).format("YYYY-MM-DD HH:mm:ss")}</div>
              {/if}
            </div>
          </div>
        {/if}
        <p>{replacePromptLabels.body(replacementPrompt.kind, replacementPrompt.subject, replacementPrompt.dateCount)}{#if editing}<br />{libraryLabels.keepCanvas}{/if}</p>
        {#if replacementPrompt.nextTitle}
          <p>{topbarLabels.newTitle} · <bdi>{replacementPrompt.nextTitle}</bdi></p>
        {/if}
        <div class="replace-actions">
          <button
            class="replace-secondary"
            bind:this={promptCancelButton}
            onclick={() => resolveReplacementPrompt(false)}
          >
            {replacePromptLabels.cancel(replacementPrompt.kind)}
          </button>
          <button class="replace-danger" onclick={() => resolveReplacementPrompt(true)}>
            {replacePromptLabels.confirm(replacementPrompt.kind)}
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if replacementBusy}
    <div class="replace-backdrop busy" role="presentation">
      <div
        class="replace-dialog busy-dialog" data-i7-dialog="busy"
        role="dialog"
        aria-modal="true"
        aria-label={startupPreparing ? replacePromptLabels.busyLoadingDefault : replacePromptLabels.busyOpening}
        lang={replacePromptLabels.lang}
        tabindex="-1"
        bind:this={busyDialogEl}
      >
        {startupPreparing ? replacePromptLabels.busyLoadingDefault : replacePromptLabels.busyOpening}
      </div>
    </div>
  {/if}

  <footer class="status" inert={editorInert}>
    <div class="assist">
      <button
        data-snap="grid"
        class="snap-toggle"
        class:on={gridSnap}
        onclick={toggleGridSnap}
        aria-pressed={gridSnap}
        aria-label={editorStatusLabels.gridSnapName}
        aria-describedby="grid-state"
        title={editorStatusLabels.gridSnapTitle}
      >
        {editorStatusLabels.gridCaption}
      </button>
      <button
        data-snap="smart"
        class="snap-toggle"
        class:on={smartSnap}
        onclick={toggleSmartSnap}
        aria-pressed={smartSnap}
        aria-label={editorStatusLabels.smartSnapName}
        aria-describedby="smart-state"
        title={editorStatusLabels.smartSnapTitle}
      >{editorStatusLabels.smartSnapName}</button>
      {#if labelProps.preprint}
        <button
          class="snap-toggle" data-preprint-toggle
          class:on={preprintVisible}
          aria-pressed={preprintVisible}
          title={statusLocale === "zh_cn" ? "显示或隐藏预印底图，底图不参与打印" : "Show or hide the non-printing background"}
          onclick={() => {
            preprintVisible = !preprintVisible;
            canvas?.setPreprintVisible(preprintVisible);
          }}
        >{statusLocale === "zh_cn" ? "底图" : "Artwork"}</button>
      {:else}
        <button
          data-snap="safe"
          class="snap-toggle"
          class:on={safeAreaVisible}
          onclick={toggleSafeArea}
          aria-pressed={safeAreaVisible}
          aria-label={editorStatusLabels.safeAreaName}
          aria-describedby="safe-state"
          title={editorStatusLabels.safeAreaTitle}
        >{editorStatusLabels.safeAreaName}</button>
      {/if}
      <span hidden id="grid-state">{editorStatusLabels.gridSnap(gridSnap)}</span>
      <span hidden id="smart-state">{editorStatusLabels.smartSnap(smartSnap)}</span>
      <span hidden id="safe-state">{editorStatusLabels.safeArea(safeAreaVisible)}</span>
    </div>
    <div class="document-status">
      <span
        class="doc-state"
        class:dirty-status={dirty &&
          !historyRestoring &&
          !historyRestoreFailed &&
          !startupPreparing}
        class:restoring={historyRestoring}
        class:history-error={historyRestoreFailed}
        class:loading={startupPreparing}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {editorDocumentStateKey === "clean" && fontsOmitted
          ? topbarLabels.fontsOmitted : editorStatusLabels.documentState[editorDocumentStateKey]}
      </span>
      {#if footerConnection === "failed" || footerConnection === "error"}
        <span class="connection-notice">
          <span class="connection-error" role="alert">{statusText[footerConnection]}</span>
          {#if connectionDiagnostic}
            <button class="connection-details" bind:this={diagnosticButton} aria-haspopup="dialog"
              onclick={() => (diagnosticOpen = true)}>{topbarLabels.connectionDetails}</button>
          {/if}
        </span>
      {/if}
      <div class="doc-chip" role="group" aria-label={statusText.document}>
        <button class="doc-name" bind:this={nameButton} disabled={historyRestoring || startupPreparing}
          title={displayTitle} aria-label={topbarLabels.rename + " · " + displayTitle} onclick={beginRename}>
          <span>{displayTitle}</span><ControlIcon name="edit" size={14} />
        </button>
        ·
        <span class="doc-size">
          {#if labelProps.preprint?.cable}{statusLocale === "zh_cn" ? "主体 " : "Body "}{/if}
          {Number(formatMillimetres(labelProps.size.width, labelProps.dpmm))} ×
          {Number(formatMillimetres(labelProps.size.height, labelProps.dpmm))} {topbarLabels.millimetres}
        </span>
        ·
        <span class="doc-dpi">{resolutionStatus(statusLocale, labelProps, $outputDevice)}</span>
      </div>
    </div>
  </footer>
</div>

<style>
  .app {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .overlay-root {
    display: contents;
  }

  .topbar {
    height: 52px;
    flex: none;
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 0 16px;
    background: var(--paper);
    border-bottom: 1.5px solid var(--ink);
  }

  .topbar-menu {
    display: flex;
    flex: 1;
    min-width: 0;
    align-self: stretch;
    align-items: center;
    gap: inherit;
    overflow-x: auto;
  }

  .topbar-menu > * {
    flex: none;
  }

  .topbar > .logo {
    width: 132px;
  }

  .browser-warning-region {
    flex: none;
  }

  .startup-notice {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: none;
    padding: 7px 16px;
    border-bottom: 1px solid var(--line-2);
    background: var(--paper-2);
    color: var(--ink-2);
    font-size: 11.5px;
    line-height: 1.4;
  }

  .startup-notice span {
    flex: 1;
  }

  /* Startup reasons can contain long unbroken paths such as
     canvas.objects[0].objects[0]... Let that text wrap inside the bar so the
     dismiss control stays reachable; the other startup notices keep the
     shared base rules unchanged. */
  .startup-notice-reason {
    align-items: flex-start;
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
  }

  .startup-notice-reason > span {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .save-failure > span {
    max-height: min(96px, 15dvh);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .startup-notice-reason > .startup-dismiss {
    flex: none;
    align-self: flex-start;
  }

  .image-notice,
  .firmware-notice.alert {
    border-left: 3px solid var(--red);
  }

  .pdf-page-action-notice > span {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .firmware-notice > span {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .startup-dismiss {
    border: 1px solid var(--line-2);
    background: var(--paper);
    color: var(--ink-2);
    border-radius: 3px;
    padding: 3px 8px;
    font-family: var(--font-mono);
    font-size: 10px;
    cursor: pointer;
  }

  .menu-btn {
    border: 0;
    background: transparent;
    font-family: var(--font-ui);
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink-2);
    padding: 6px 10px;
    border-radius: 4px;
    cursor: pointer;
  }

  .topbar-menu > .menu-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    padding-block: 5px;
    font-size: 14px;
    line-height: 16px;
    padding-inline: 8px;
  }

  .menu-btn:hover {
    background: var(--paper-2);
    color: var(--ink);
  }

  .menu-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .menu-btn.active {
    color: var(--amber);
    background: rgba(199, 125, 10, 0.09);
    font-weight: 600;
  }

  .menu-btn.warning {
    color: var(--red-2);
    background: rgba(190, 58, 45, 0.08);
    font-weight: 600;
  }

  .document-menu, .printer-menu {
    position: fixed;
    z-index: 40;
    min-width: 148px;
    padding: 4px;
    border: 1px solid var(--ink);
    background: var(--raised);
    border-radius: var(--r-m);
    box-shadow: var(--shadow);
  }

  .document-menu {
    min-width: 226px;
    max-width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }

  .document-menu .menu-btn {
    text-align: left;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 9px;
    color: var(--ink);
    padding: 9px 12px;
    border-radius: 7px;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .document-menu .menu-btn > :global(svg) { flex: none; }
  .document-menu .menu-btn > span { flex: 1 1 auto; min-width: 0; }
  .document-menu .menu-btn.language-entry { justify-content: flex-start; }
  .document-menu .menu-btn.language-entry[aria-expanded="true"] {
    background: var(--i7-open-bg);
    color: var(--i7-selected-text);
  }
  .document-menu .menu-btn:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  .document-menu .menu-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--line);
  }
  .document-menu .language-options {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px 6px 4px 33px;
  }
  .document-menu .language-options button {
    width: 100%;
    min-height: 30px;
    display: flex;
    align-items: center;
    padding: 5px 9px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--ink-2);
    font: 500 13px var(--font-ui);
    text-align: left;
    cursor: pointer;
  }
  .document-menu .language-options button:enabled:hover {
    background: var(--paper-2);
    color: var(--ink);
  }
  .document-menu .language-options button[aria-checked="true"] {
    background: var(--i7-open-bg);
    color: var(--i7-selected-text);
    border-color: var(--line-2);
    font-weight: 600;
  }
  .document-menu .language-options button:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: -2px;
  }
  .document-menu .language-name { white-space: nowrap; }
  .font-count {
    display: inline-grid;
    place-items: center;
    min-width: 17px;
    height: 17px;
    padding: 0 4px;
    border-radius: 9px;
    background: var(--red-2);
    color: var(--i7-white);
    font: 700 10px/1 var(--font-ui);
  }

  .rename-dialog input {
    width: 100%;
    font: inherit;
    padding: 8px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    margin-bottom: 12px;
  }

  .rename-dialog p, .connection-error { color: var(--red-2); }

  .topbar-actions {
    /* Leave the menu scrollable even when a printer reports a long name. */
    max-width: 60%;
    display: flex;
    align-items: center;
    gap: 16px;
  }

  .chip {
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border: 1.5px solid var(--line-2);
    border-radius: 20px;
    background: var(--raised);
    font-size: 12px;
    font-weight: 600;
    font-family: var(--font-ui);
    color: var(--ink);
    cursor: pointer;
  }

  .chip .dot, .printer-menu .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ink-3);
  }

  .chip.connecting .dot {
    background: var(--blue);
    animation: pulse 1s infinite;
  }

  .printer-menu {
    width: 262px;
    max-width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    overflow-y: auto;
    font-size: 13px;
    color: var(--ink);
  }

  #printer-summary {
    padding: 10px 12px;
    border-bottom: 1px solid var(--line);
    margin-bottom: 4px;
  }

  #printer-summary strong {
    display: block;
    padding-left: 17px;
    text-indent: -17px;
    white-space: normal;
    overflow-wrap: anywhere;
    overflow: visible;
    text-overflow: clip;
  }
  #printer-summary .dot { display: inline-block; margin-right: 9px; }
  #printer-summary small { display: block; margin: 6px 0 0 17px; color: var(--ink-3); }
  #printer-summary small span { margin-left: 10px; }

  .printer-menu button {
    display: block;
    width: 100%;
    text-align: left;
    padding: 11px 12px;
    border: none;
    border-radius: var(--r-s);
    background: transparent;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }

  .printer-menu button:is(:hover, :focus-visible) { background: var(--paper-2); }
  .printer-menu button:focus-visible { outline: 1px solid var(--blue); }
  .chip.connected :global(svg) { flex: none; }

  /* Bound the name itself so its intrinsic width cannot push the other
     header controls into extra rows or leave a gap after Print. */
  .chip .printer-name { max-width: 210px; }
  .topbar-actions.has-device { justify-content: flex-end; }

  .chip.connected {
    max-width: 100%;
    border-radius: var(--r-m);
    border-color: var(--green);
  }

  .chip.connected .dot, .printer-menu .dot {
    background: var(--green);
    box-shadow: 0 0 0 3px rgba(46, 125, 79, 0.18);
  }

  .printer-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip .batt {
    flex: none;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--ink-3);
    border-left: 1px solid var(--line);
    padding-left: 8px;
  }

  .chip:disabled {
    opacity: 0.55;
    cursor: default;
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }


  .print-actions {
    display: flex;
    flex: none;
    border-radius: var(--r-s);
    box-shadow: var(--shadow);
  }

  .btn-print {
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    padding: 9px 14px;
    border-radius: var(--r-s) 0 0 var(--r-s);
    cursor: pointer;
    border: 1.5px solid var(--red-2);
    background: var(--red);
    color: #fff8f0;
    border-right: 0;
  }

  .btn-print:disabled {
    opacity: 0.45;
    pointer-events: none;
  }

  .main {
    flex: 1;
    display: flex;
    min-height: 0;
  }

  .editor-panels { display: contents; }

  .canvas-viewport {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    background-color: var(--i7-workspace-fallback);
    background-image: var(--i7-workspace-bg);
  }

  .pdf-page-bar {
    grid-column: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding: 6px 10px;
    border-bottom: 1.5px solid var(--ink);
    background: var(--paper);
    color: var(--ink);
    font-size: 11px;
  }
  .pdf-page-bar:not(.active-pages) {
    display: block;
    height: 0;
    padding: 0;
    border: 0;
    overflow: hidden;
    visibility: hidden;
  }
  .pdf-bar-title {
    font: 10px var(--font-mono);
    letter-spacing: .4px;
    color: var(--ink-2);
    text-transform: uppercase;
  }
  .pdf-page-step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    flex: none;
    width: 26px;
    height: 26px;
    border: 1px solid var(--line-2);
    border-radius: 3px;
    background: var(--raised);
    color: var(--ink);
    cursor: pointer;
    font-size: 15px;
    line-height: 1;
  }
  .pdf-page-step:disabled { opacity: .35; cursor: default; }
  .pdf-page-list {
    display: flex;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    overflow-x: auto;
    padding-bottom: 1px;
  }
  .pdf-page-chip {
    flex: none;
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    padding: 4px 7px;
    border: 1.5px solid var(--line-2);
    border-radius: 3px;
    background: var(--raised);
    color: var(--ink-2);
    font-family: var(--font-mono);
    cursor: pointer;
  }
  .pdf-page-chip span { font-size: 11px; font-weight: 600; }
  .pdf-page-chip small { font-size: 9px; }
  .pdf-page-chip.active {
    border-color: var(--blue);
    background: var(--paper-2);
    color: var(--ink);
    box-shadow: inset 0 -2px var(--blue);
  }
  .pdf-page-chip:focus-visible, .pdf-page-step:focus-visible, .pdf-recover:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: 1px;
  }
  .pdf-page-current {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--ink);
  }
  .pdf-source-file {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--ink-3);
  }
  .pdf-count-badge {
    padding: 2px 6px;
    border: 1px solid var(--line-2);
    border-radius: 3px;
    background: var(--raised);
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--ink-2);
  }
  .pdf-page-warning {
    flex-basis: 100%;
    color: var(--red);
    font-size: 11px;
    line-height: 1.4;
  }
  .pdf-recover {
    flex: none;
    padding: 4px 8px;
    border: 1.5px solid var(--ink);
    border-radius: 3px;
    background: var(--raised);
    color: var(--ink);
    font: 11px var(--font-ui);
    cursor: pointer;
  }

  .canvas-area {
    overflow-anchor: none;
    position: relative;
    overflow: auto;
    scrollbar-width: none;
  }
  .canvas-area::-webkit-scrollbar { display: none; }

  /* The help closes back to this programmatic focus target; the selection and
     its handles already show the artwork that direction keys will move. */
  .canvas-area:focus { outline: none; }

  .canvas-stage {
    width: max-content;
    height: max-content;
    min-width: 100%;
    min-height: 100%;
    box-sizing: border-box;
    --stage-margin: 48px;
    padding: var(--stage-margin);
    display: grid;
    place-items: center;
  }

  .feed-strip { text-align: center; }
  .feed-strip span {
    display: block;
    padding: 0 6px 3px;
    color: var(--red);
    font-size: 12px;
    line-height: 1.3;
  }

  .canvas-area.panning,
  .canvas-area.panning :global(canvas) {
    cursor: grabbing !important;
  }

  .canvas-actions {
    justify-self: start;
    margin: 0 16px 16px;
    /* Layers and the paper panel can leave less than one row of controls. */
    max-width: calc(100% - 32px);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
  }

  .rotate-paper {
    display: flex;
    background: transparent;
    border: none;
    align-items: center;
    gap: 4px;
    min-height: 35px;
    padding: 3px 8px;
    font: 600 12px var(--font-ui);
    color: var(--i7-text);
    cursor: pointer;
    border-radius: calc(var(--i7-radius-shell) - 1px) 0 0 calc(var(--i7-radius-shell) - 1px);
  }

  .rotate-paper:hover:enabled {
    background: var(--i7-hover);
    color: var(--i7-text);
  }
  .rotate-paper:disabled { color: var(--i7-text-disabled); cursor: default; }

  .zoom-cluster, .rotation-cluster {
    display: flex;
    background: var(--i7-shell-solid);
    border: 1px solid var(--i7-shell-border);
    border-radius: var(--i7-radius-shell);
    box-shadow: var(--i7-shell-shadow);
  }
  .zoom-cluster { flex-wrap: wrap; overflow: hidden; }
  .rotation-cluster { overflow: visible; }
  @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .zoom-cluster, .rotation-cluster {
      background: var(--i7-shell-bg);
      -webkit-backdrop-filter: var(--i7-glass);
      backdrop-filter: var(--i7-glass);
    }
  }
  .rotate-paper:focus-visible, .zoom-cluster button:focus-visible {
    outline: 2px solid var(--i7-focus);
    outline-offset: -2px;
  }

  .zoom-cluster button {
    flex: none;
    border: 0;
    background: transparent;
    width: 34px;
    height: 32px;
    cursor: pointer;
    color: var(--i7-text-2);
    font-size: 15px;
    border-right: 1px solid var(--i7-divider);
  }

  .zoom-cluster button:last-child {
    border-right: 0;
  }

  .zoom-cluster button:not(.zoom-text) {
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
    display: grid;
    place-items: center;
    padding: 0;
  }

  .zoom-cluster button.zoom-text {
    width: auto;
    min-width: 43px;
    padding: 0 6px;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 500;
  }

  .zoom-cluster button:hover:enabled {
    background: var(--i7-hover);
    color: var(--i7-text);
  }
  .zoom-cluster button:disabled {
    color: var(--i7-text-disabled);
    cursor: default;
  }

  .zoom-cluster select.stock-zoom {
    width: 70px;
    height: 30px;
    padding: 0 2px;
    background-color: transparent;
    border: none;
    cursor: pointer;
    text-align: center;
  }
  .zoom-cluster select.stock-zoom:hover { background-color: var(--i7-hover); }
  .zoom-cluster select.stock-zoom:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  .zoom-cluster .z {
    font-family: var(--font-mono);
    font-size: 12.5px;
    font-weight: 600;
    width: 52px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--i7-text);
    font-variant-numeric: tabular-nums;
    font-feature-settings: "tnum" 1;
    white-space: nowrap;
  }

  .status {
    height: 26px;
    overflow-x: auto;
    scrollbar-width: none;
    flex: none;
    display: flex;
    align-items: center;
    gap: 18px;
    padding: 0 14px;
    background: var(--paper);
    border-top: 1px solid var(--line-2);
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--ink-3);
  }

  .assist, .document-status { display: contents; }

  .connection-notice {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0 6px;
    max-width: 100%;
    white-space: normal;
  }
  .connection-details {
    padding: 3px 2px;
    color: var(--i7-selected-text);
    background: transparent;
    font: inherit;
    border: 0;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .connection-details:focus-visible { outline: 2px solid var(--i7-focus); }
  .connection-dialog #connection-message {
    margin: 0;
    font: 400 13px/1.6 var(--font-ui);
    white-space: pre-wrap;
    user-select: text;
  }

  .status::-webkit-scrollbar {
    display: none;
  }

  .status > * {
    flex: none;
    white-space: nowrap;
  }

  .status .doc-chip {
    display: flex;
    align-items: center;
    margin-left: auto;
    min-width: min(100%, 260px);
    max-width: 100%;
    flex: 0 1 auto;
    justify-content: flex-end;
    color: var(--ink-2);
    font-size: 11.5px;
  }

  .doc-chip button {
    display: flex;
    align-items: center;
    flex: none;
    position: relative;
    padding: 0 15px;
    height: 24px;
    font: inherit;
    color: inherit;
    border: 0;
    border-radius: var(--r-s);
    background: none;
    cursor: pointer;
  }

  .doc-chip .doc-name { flex: 0 1 auto; min-width: 8ch; }
  .doc-name span { overflow: hidden; text-overflow: ellipsis; }
  .doc-size { margin-inline: 5px; }
  .doc-dpi { margin-inline-start: 5px; }
  .doc-chip button:disabled { cursor: default; opacity: .6; }
  .doc-chip button :global(svg) { position: absolute; right: 0; visibility: hidden; }
  .doc-chip button:is(:hover, :focus-visible) { background: var(--paper-2); color: var(--ink); }
  .doc-chip button:is(:hover, :focus-visible) :global(svg) { visibility: visible; }
  .doc-chip button:focus-visible { outline: 1px solid var(--blue); outline-offset: -1px; }

  .replace-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: var(--i7-backdrop);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .replace-dialog {
    position: relative;
    width: min(430px, 100%);
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    box-shadow: var(--shadow-lg);
    padding: 20px;
  }

  .delete-dialog { width: min(420px, 100%); }
  .delete-summary {
    display: flex;
    gap: 12px;
    align-items: center;
    margin: 16px 0;
    font: 12px/1.5 var(--font-ui);
    color: var(--i7-text-2);
    overflow-wrap: anywhere;
  }
  .delete-preview {
    display: grid;
    place-items: center;
    flex: 0 0 min(100px, 32%);
    height: 64px;
    padding: 5px;
    border-radius: 7px;
    background: var(--i7-thumb);
    text-align: center;
  }
  .delete-preview img { width: 100%; height: 54px; object-fit: contain; }
  .delete-preview img:not([hidden]) + span { display: none; }
  .delete-details { min-width: 0; font-variant-numeric: tabular-nums; }
  .delete-details > div:first-child { font-weight: 600; font-size: 14px; color: var(--i7-text); }
  .delete-details .editing-badge { margin-inline-start: 5px; vertical-align: 1px; }

  .replace-x {
    position: absolute;
    top: 8px;
    right: 8px;
  }

  .replace-x + h3 {
    padding-inline-end: 1.5rem;
  }

  .replace-dialog h3 {
    margin: 0 0 10px;
    font-size: 16px;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  .saved-notice {
    position: fixed;
    z-index: 30;
    bottom: 44px;
    left: 50%;
    transform: translateX(-50%);
    max-width: 90vw;
    background: var(--ink);
    color: var(--paper);
    border-radius: 5px;
    padding: 8px 14px;
    font-size: 12px;
    pointer-events: none;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }

  .replace-dialog p {
    overflow-wrap: anywhere;
    margin: 0 0 18px;
    font-size: 12px;
    line-height: 1.55;
    color: var(--ink-2);
  }

  .replace-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .replace-secondary,
  .replace-danger {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 8px 12px;
    border-radius: 4px;
    cursor: pointer;
    border: 1.5px solid var(--ink);
  }

  .replace-secondary {
    background: var(--paper);
    color: var(--ink);
  }

  .replace-danger {
    background: var(--ink);
    color: var(--paper);
  }

  .busy-dialog {
    width: auto;
    min-width: 190px;
    text-align: center;
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.6px;
    color: var(--ink-2);
  }

  .doc-state.dirty-status {
    color: var(--ink-2);
    font-weight: 600;
  }

  .doc-state.restoring {
    color: var(--amber);
    font-weight: 600;
  }

  .doc-state.history-error {
    color: var(--red-2);
    font-weight: 600;
  }

  .doc-state.loading {
    color: var(--amber);
    font-weight: 600;
  }

  .snap-toggle {
    border: 0;
    background: transparent;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--ink-3);
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 3px;
    letter-spacing: 0.3px;
  }

  .snap-toggle:hover {
    background: var(--paper-2);
    color: var(--ink-2);
  }

  .snap-toggle.on {
    color: var(--green);
    font-weight: 600;
  }

  /* ----- Mobile layout (stacked panels) ----- */
  @media (max-width: 768px) {
    .topbar {
      flex-wrap: wrap;
      height: auto;
      min-height: 52px;
      gap: 0 8px;
      padding: 2px 10px;
    }

    /* Reserve space for Library and Data. When the two groups no longer fit,
       the device controls move below the menu and stay visible as it scrolls. */
    .topbar-menu {
      flex: 1 1 320px;
      align-self: auto;
      gap: 4px;
      padding-block: 4px;
    }

    .topbar > .logo {
      width: clamp(104px, 100% - 202px, 132px);
    }

    .menu-btn {
      padding: 6px 8px;
    }

    .topbar-menu > .menu-btn {
      padding-inline: 5px;
    }

    .doc-chip button { height: 30px; padding-inline: 8px 14px; }
    .doc-chip .doc-name { padding-left: 0; min-width: 5ch; }
    .status .doc-chip { font-size: 11px; }

    .btn-print {
      padding: 8px 9px;
      letter-spacing: 0.5px;
    }

    .topbar-actions {
      max-width: 100%;
      margin-left: auto;
      gap: 8px;
      padding-block: 4px;
      /* With three transports the action row is wider than a phone. Let the
         controls wrap as a group instead of squeezing the connection chip. */
      flex-wrap: wrap;
      justify-content: flex-end;
    }

    .topbar-actions.has-device {
      min-width: 0;
      flex-wrap: nowrap;
    }

    .topbar-actions.has-device .btn-print { flex: none; }

    /* The chip stays a single readable line. Long printer names still
       ellipsize inside .printer-name and keep their full-name tooltip. */
    .chip {
      overflow-wrap: normal;
      white-space: nowrap;
    }

    .main {
      flex-direction: column;
      /* Keep a usable scroll area above the 52px insertion rail. */
      min-height: 160px;
    }

    .editor-panels {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow-y: auto;
    }

    .canvas-viewport {
      order: 1;
      /* Reserve a real editing surface. The layers strip and properties sheet
         shrink and scroll inside the height that is left, instead of taking
         the whole column and pushing the canvas (and its zoom controls) away. */
      flex: 1 0 clamp(140px, 30vh, 240px);
      min-height: clamp(140px, 30vh, 240px);
    }

    .canvas-stage {
      --stage-margin: 16px;
    }

    .canvas-actions {
      margin: 0 10px 10px;
      max-width: calc(100% - 20px);
    }

    /* Keep a canvas row even with two PDF pages and layers on a small phone. */
    @media (max-width: 380px) {
      .canvas-actions { column-gap: 6px; }
      .rotate-paper {
        flex-wrap: nowrap;
        width: 74px;
        padding: 2px 4px;
        font-size: 11px;
        line-height: 1.2;
      }
    }

    /* Keep every status control and the document information readable instead
       of hiding them past a horizontal scroll area on a phone-sized window. */
    .status {
      height: auto;
      min-height: 26px;
      flex-wrap: wrap;
      gap: 4px 12px;
      padding: 4px 10px;
    }
  }
</style>
