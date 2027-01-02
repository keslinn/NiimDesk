<script lang="ts">
  import { stepButton } from "$/utils/hold_step";
  import { scrollPastNumber } from "$/utils/number_input";
  import NumberField from "./NumberField.svelte";
  import BatchRowPicker from "./BatchRowPicker.svelte";
  import { verticalPageMirror } from "$/utils/label_geometry";
  import { paintPreprint, preprintSize, tracePreprintBody, stockDimensions, type PaperArt } from "$/utils/preprint";
  import {
    cloneDraftOffset,
    resolveDraftOffset,
    sameEffectiveOffset,
    sameStoredOffset,
  } from "$/utils/draft_offset";
  import FeedDirection from "./FeedDirection.svelte";
  import { labelFlipText } from "$/locale/label_flip";
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { dragDialog } from "$/utils/dialog_drag";
  import { formatPrinterIdentity } from "$/utils/device_info";
  import { focusEditorDialog } from "$/utils/device_focus";
  import type { LabelTypeCode, LegacyPrintTaskName } from "$/printer-adapter/preferences";
  import { tick, untrack } from "svelte";
  import { verifiedPreflightRevision } from "$/stores";
  import PrintTimeDetails from "./PrintTimeDetails.svelte";
  import { reviewPrintTime, type PrintTimeReview } from "$/utils/print_dates";
  import { calendarSignature } from "$/utils/calendar_fields";
  import { capturePrintTime } from "$/utils/canvas_preprocess";
  import {
    printLabel,
    printBatch,
    cancelPrint,
    outputDevice,
    renderPrintCanvas,
    connectionState,
    connectionSessionRevision,
    printerInfo,
    printerMeta,
    rfidInfo,
    printState,
    printRefreshPending,
    printProgress,
    printSendProgress,
    printCurrentRow,
    printCurrentSourcePage,
    printStartRevision,
    printErrorRevision,
    printCancelNotice,
    printCancellation,
    printError,
    printFailure,
    DEFAULT_PRINT_OPTIONS,
  } from "$/printer";
  import type {
    BatchIssue,
    BatchParseResult,
    BatchPrintRow,
    FabricJson,
    LabelProps,
    PreviewPropsOffset,
  } from "$/types";
  import { resolvePrintPageColor, resolvePrintPostProcess, taskSupportsDoubleColor } from "$/utils/print_page_color";
  import {
    POST_PROCESS_GROUPS,
    applyTaskCapability,
    defaultPostProcessSelection,
    isPostProcessType,
    type PostProcessSelection,
  } from "$/utils/post_process_lock";
  import { printDialogText, type PrintDialogLabels } from "$/locale/print_dialog";
  import { clampDensity, isDensityInRange, resolveDensityRange } from "$/utils/density_range";
  import { normalizePrintSpeed, taskSupportsPrintSpeed, type PrintSpeed } from "$/utils/print_speed";
  import {
    LABEL_TYPES, automaticLabelType, resolvePrintLabelType,
  } from "$/utils/label_type";
  import {
    PRINT_TASK_NAMES, DEFAULT_PRINT_TASK_NAME, detectPrintTaskName, isPrintTaskName,
  } from "$/utils/print_task";
  import {
    isValidPrintQuantity, MAX_PRINT_QUANTITY, MIN_PRINT_QUANTITY, stepPrintQuantity,
  } from "$/utils/quantity_lock";
  import {
    defaultThresholdSelection, setThresholdValue, type ThresholdKey, type ThresholdSelection,
  } from "$/utils/threshold_lock";
  import {
    defaultStrengthSelection, formatStrength, setStrengthValue, strengthStep, type StrengthSelection,
  } from "$/utils/strength_lock";
  import {
    defaultScreentoneSelection, formatScreentoneValue, screentoneStep, setScreentoneValue,
    type ScreentoneKey, type ScreentoneSelection,
  } from "$/utils/screentone_lock";
  import {
    contrastStep, defaultContrastSelection, formatContrastValue, setContrastValue,
    type ContrastKey, type ContrastSelection,
  } from "$/utils/contrast_lock";
  import { headNotes, resolutionNotes, dpiText, outputPlan, targetPaper, type OutputChoice } from "$/utils/print_resolution";
  import {
    formatMillimetres,
    formatOffsetMillimetres,
    offsetPixelsForMillimetres,
    sameOffsetPixels,
  } from "$/utils/label_resolution";

  import {
    printPreviewHeadWarningState,
    type PreviewHeadWarning,
  } from "$/utils/printhead_warnings";
  import {
    pdfFailureLocationFromRow,
    printFailureFromError,
    printFailureLocation,
    withPrintFailurePdfLocation,
    withSerialPosition,
    unsentPreflight,
    type PrintOrigin,
    type PdfFailureLocation,
    type PrintFailure,
  } from "$/utils/print_failure";
  import {
    batchQuantityIssue,
    batchRowRangeIssue,
    buildBatchPrintPlan,
    canSelectBatchRows,
    printSequence,
    sequencePlan,
    codePrintFailure,
    parseBatchCsv,
    totalBatchLabels,
    validateBatchForCanvas,
    type BatchPrintPlan,
    type BatchPrintScope,
    type BatchQuantityIssue,
    type BatchRowRangeIssue,
  } from "$/utils/batch_data";

  import { sequenceText } from "$/locale/sequence";
  import {
    EMPTY_PDF_OUTPUT_INFO,
    PdfOutputError,
    attachPdfPageToCsvPlan,
    buildPdfPagePrintPlan,
    inspectPdfOutput,
    selectPdfPageCanvas,
    type PdfOutputInfo,
  } from "$/utils/pdf_output";
  import { paperScope } from "$/utils/paper_scope";

  interface Props {
    interfaceLocale?: import("$/locale/interface_language").InterfaceLocale;
    open: boolean;
    returnFocusTo?: HTMLButtonElement;
    paperIssue?: "missing" | "reading";
    /** One-shot request from the advanced "after_connect" automation. */
    autoPrint?: boolean;
    /** Print-start revision already on the printer when the shot was armed. */
    autoPrintStartRevision?: number;
    canvasRevision?: number;
    getCanvasJson: () => FabricJson;
    getPaperArt?: () => PaperArt | undefined;
    /** Preserve the editor's field numbers when paper filtering removes earlier dates. */
    getDateNumbers?: () => ReadonlyMap<string, number> | undefined;
    labelProps: LabelProps;
    dpmm: number;
    batchEnabled: boolean;
    csvText: string;
    missingFontFamilies: string[];
    activePdfPageId?: string | null;
    hasPendingColumns?: boolean;
    requiresCsv?: boolean;
    onReviewColumns?: () => void;
    /** Same-draft temporary preview/quick-print offset, never persisted. */
    sessionOffset?: PreviewPropsOffset;
    onSessionOffsetChange?: (offset: PreviewPropsOffset | undefined) => void;
    /** Normal document edit used by the save-with-label checkbox. */
    onLabelOffset?: (offset: PreviewPropsOffset | undefined) => boolean;
    /** Reactive document identity used to invalidate a replaced draft. */
    documentIdentity?: number;
    /** Live read of the same identity for queued/async boundary checks. */
    getDocumentIdentity?: () => number;
    labels?: PrintDialogLabels;
  }

  let { interfaceLocale = "en", open = $bindable(), returnFocusTo, paperIssue, autoPrint = false, autoPrintStartRevision = 0, canvasRevision = 0, getCanvasJson, getPaperArt, getDateNumbers, labelProps, dpmm, batchEnabled, csvText, missingFontFamilies, activePdfPageId = null, hasPendingColumns = false, requiresCsv = false, onReviewColumns, sessionOffset, onSessionOffsetChange, onLabelOffset, documentIdentity = 0, getDocumentIdentity, labels = printDialogText.en }: Props = $props();

  const sequenceLabels = $derived(sequenceText[interfaceLocale]);
  let refreshSequence = $state(0);
  const emptyCanvasJson: FabricJson = { version: "7", objects: [] };
  // The preview, validation and submitted canvas all use the same paper
  // scope as printing: temporary off-paper objects and PDF page images are
  // excluded before page inspection, planning and preview rendering.
  const scopedCanvasJson = (json: FabricJson): FabricJson => paperScope(json, labelProps);
  const currentCanvasJson = $derived.by(() => {
    void canvasRevision;
    return open ? scopedCanvasJson(getCanvasJson()) : emptyCanvasJson;
  });
  const pdfOutputInfo: PdfOutputInfo = $derived(open
    ? inspectPdfOutput(currentCanvasJson)
    : EMPTY_PDF_OUTPUT_INFO);
  const pagedPdfOutput = $derived(pdfOutputInfo.paged);
  const pdfOutputBlocked = $derived(
    pagedPdfOutput && (pdfOutputInfo.issues.length > 0 || pdfOutputInfo.pages.length === 0),
  );
  let pdfCsvMode = $state<"pages" | "csv" | null>(null);
  let lastPdfOutputKey = "";
  const pdfCsvConflict = $derived(
    pagedPdfOutput && !pdfOutputBlocked && batchEnabled && pdfCsvMode === null,
  );
  const pdfCsvSource = $derived(batchEnabled && (!pagedPdfOutput || pdfCsvMode === "csv"));
  // An inspection preview without a printable row (for example invalid CSV
  // rows while reviewing) still shows only the current PDF page background,
  // never every page layer overlaid on one label.
  const previewFallbackPdfPage = $derived.by(() => {
    if (!pagedPdfOutput || pdfOutputBlocked) return undefined;
    return pdfOutputInfo.pages.find(page => page.pageId === activePdfPageId) ?? pdfOutputInfo.pages[0];
  });
  const sequence = $derived.by(() => {
    void refreshSequence;
    return open ? printSequence(currentCanvasJson, pdfCsvSource) : undefined;
  });
  const sequenceError = $derived(sequence?.issue);
  const multiple = $derived(batchEnabled || !!sequence || pagedPdfOutput);
  const printMode = $derived<PrintOrigin["scope"]>(pagedPdfOutput
    ? (pdfCsvSource ? "pdf-csv" : "pages") : batchEnabled ? "csv" : sequence ? "serial" : "single");
  const pdfFirstIssuePage = $derived(
    pdfOutputInfo.issues.find(issue => issue.sourcePage !== undefined)?.sourcePage,
  );
  const needsColumnReview = $derived(hasPendingColumns || (requiresCsv && !pdfCsvSource));

  type OffsetInputError = {
    code: "invalid" | "empty" | "notFinite";
    axis: "x" | "y";
  };

  // The dialog remains mounted while closed. Only a successful document
  // replacement resets the working values. No saved_preview_props I/O.
  // Only a finished edit replaces the count for this draft. A valid prefix
  // (e.g. 10 while typing 100) can drive the preview, never the next opening.
  let lastCopies = $state<number>(DEFAULT_PRINT_OPTIONS.quantity);
  let copiesDraft = $state<number | null>(null);
  let copiesInput = $state<HTMLInputElement>();
  const invalidCopies = $derived(copiesDraft !== null && !isValidPrintQuantity(copiesDraft));
  const copies = $derived(isValidPrintQuantity(copiesDraft) ? copiesDraft : lastCopies);
  let postProcessState = $state<PostProcessSelection>(defaultPostProcessSelection());
  let thresholdState = $state<ThresholdSelection>(defaultThresholdSelection("threshold"));
  let thresholdRedState = $state<ThresholdSelection>(defaultThresholdSelection("thresholdRed"));
  const thresholdValue = $derived(thresholdState.value);
  const thresholdRed = $derived(thresholdRedState.value);
  let strengthState = $state<StrengthSelection>(defaultStrengthSelection());
  const strengthValue = $derived(strengthState.value);
  let serpentine = $state<boolean>(DEFAULT_PRINT_OPTIONS.serpentine);
  let dotSizeState = $state<ScreentoneSelection>(
    defaultScreentoneSelection("screentoneDotSize"),
  );
  let angleState = $state<ScreentoneSelection>(
    defaultScreentoneSelection("screentoneAngle"),
  );
  const screentoneDotSize = $derived(dotSizeState.value);
  const screentoneAngle = $derived(angleState.value);
  let contrastState = $state<ContrastSelection>(defaultContrastSelection("contrast"));
  let brightnessState = $state<ContrastSelection>(defaultContrastSelection("brightness"));
  const contrastValue = $derived(contrastState.value);
  const brightnessValue = $derived(brightnessState.value);
  let postProcessInvert = $state<boolean>(DEFAULT_PRINT_OPTIONS.postProcessInvert);
  let postProcessMirror = $state<boolean>(DEFAULT_PRINT_OPTIONS.postProcessMirror);
  let previewEl: HTMLCanvasElement | undefined = $state();
  let blankEl: HTMLCanvasElement | undefined = $state();
  let artworkEl: HTMLCanvasElement | undefined = $state();
  let showArtwork = $state(true);
  const artwork = $derived.by(() => {
    if (!open || !labelProps.preprint) return;
    void documentIdentity;
    void canvasRevision;
    const art = getPaperArt?.();
    return art?.checksum === labelProps.preprint.checksum ? art : undefined;
  });
  let parsed = $state<BatchParseResult>({ columns: [], rows: [], issues: [], errors: [], valid: false });
  let selectedSourceRow = $state(1);
  let printScope = $state<BatchPrintScope>("all");
  let picked = $state.raw<ReadonlySet<number>>(new Set());
  let selectionSource = "";
  const picking = $derived(batchEnabled && printScope === "picked");
  let rangeStart = $state(1);
  let rangeEnd = $state(1);
  let previewRequest = 0;
  let previewHeadWarning = $state<PreviewHeadWarning | null>(null);
  let previewFailure = $state<PrintFailure | undefined>(undefined);
  let previewRawError = $state("");
  // A paged range error already formats its own page and output position.
  // Avoid a second PDF prefix in the preview and its matching unsent check.
  const previewMessage = (failure: PrintFailure) => labels.failure(
    failure.outputPosition !== undefined && failure.reason?.code === "output-range" &&
    failure.sourcePage !== undefined && failure.sourcePage === failure.reason.sourcePage
      ? { ...failure, sourcePage: undefined } : failure,
  );
  const previewError = $derived.by(() => {
    if (previewFailure === undefined) return previewRawError;
    return previewMessage(previewFailure) || previewRawError;
  });
  // The raster facts stay untouched; only the sentence follows the current
  // interface language, so changing language never renders the preview again.
  const previewWarning = $derived(
    previewHeadWarning === null ? "" : labels.previewHeadWarning(previewHeadWarning),
  );
  type BatchSubmitFailure =
    | { code: "invalid"; issues: BatchIssue[] }
    | { code: "range"; issue: BatchRowRangeIssue }
    | { code: "quantity"; issue: BatchQuantityIssue }
    | { code: "changed" };
  let batchSubmitFailure = $state<BatchSubmitFailure | null>(null);
  let previewReady = $state(false);
  let previewPending = $state(false);
  let publishedBatch = $state.raw<BatchPrintPlan | null>(null);
  // Validation follows the current request, even if it never produces a printable page.
  let requestedCanvas = $state.raw<FabricJson>();
  // Submit the document used to draw the visible page, including for the other batch rows.
  let publishedCalendar = "";
  let publishedTime = $state.raw<PrintTimeReview>();
  let timeExpanded = $state(false);
  let refreshCalendar = $state(0);
  let publishedCanvas: FabricJson | undefined;
  let previewReadyKey = $state("");
  let previewCheckRevision = $state(-1);
  let previewRenderCount = $state(0);
  let tempOffset = $state<PreviewPropsOffset>({ x: 0, y: 0, offsetType: "inner" });
  let tempOffsetError = $state<OffsetInputError | null>(null);
  let tempOffsetXInput = $state<HTMLInputElement>();
  let tempOffsetYInput = $state<HTMLInputElement>();
  let saveOffsetWithLabel = $state(false);
  type OffsetCheckSession = {
    baseline: PreviewPropsOffset | undefined;
  };
  let offsetCheckSession: OffsetCheckSession | null = null;
  let labelOffsetMirror: PreviewPropsOffset | undefined;
  let sessionOffsetActive = false;
  let dialogDocumentIdentity = -1;
  // Increments for each preview opening so an async submission can verify that
  // the opening it belongs to is still the one on screen.
  let previewOpenRound = 0;

  let prepressOpen = $state(false);
  let compatibilityOpen = $state(false);
  let manualTask = $state<LegacyPrintTaskName>();
  let manualStock = $state<LabelTypeCode>();
  let manualDensity = $state<number>();
  let speed = $state<PrintSpeed>(1);
  const labelType = $derived(manualStock ?? automaticLabelType($rfidInfo, $outputDevice.stale));
  const footerPrinter = $derived(
    $connectionState === "connected"
      ? formatPrinterIdentity($printerMeta, $printerInfo, labels.connectedPrinter)
      : labels.printerFallback,
  );
  const densityRange = $derived(resolveDensityRange($printerMeta));
  const density = $derived(manualDensity !== undefined && isDensityInRange(manualDensity, densityRange)
    ? manualDensity : densityRange.default);

  const resetDeviceChoices = () => {
    manualTask = undefined;
    manualStock = undefined;
    manualDensity = undefined;
    speed = 1;
  };

  // Session revisions distinguish even two printers with identical names.
  $effect(() => {
    void $connectionSessionRevision;
    resetDeviceChoices();
  });

  const resetDraftChoices = () => {
    resetDeviceChoices();
    lastCopies = DEFAULT_PRINT_OPTIONS.quantity;
    postProcessState = defaultPostProcessSelection();
    thresholdState = defaultThresholdSelection("threshold");
    thresholdRedState = defaultThresholdSelection("thresholdRed");
    strengthState = defaultStrengthSelection();
    dotSizeState = defaultScreentoneSelection("screentoneDotSize");
    angleState = defaultScreentoneSelection("screentoneAngle");
    contrastState = defaultContrastSelection("contrast");
    brightnessState = defaultContrastSelection("brightness");
    serpentine = DEFAULT_PRINT_OPTIONS.serpentine;
    postProcessInvert = DEFAULT_PRINT_OPTIONS.postProcessInvert;
    postProcessMirror = DEFAULT_PRINT_OPTIONS.postProcessMirror;
  };

  const tempOffsetErrorText = $derived.by(() => {
    if (tempOffsetError === null) return "";
    if (tempOffsetError.code === "invalid") return labels.offsetInputInvalid(tempOffsetError.axis);
    if (tempOffsetError.code === "empty") return labels.offsetInputEmpty(tempOffsetError.axis);
    return labels.offsetInputNotFinite(tempOffsetError.axis);
  });
  const tempOffsetRestored = new WeakSet<HTMLInputElement>();
  const offsetInputElements: { x?: HTMLInputElement; y?: HTMLInputElement } = {};
  // All row previews and pages for this opening share one clock reading.
  let formatDate: ReturnType<typeof capturePrintTime>;
  let wasOpen = false;
  // The advanced automation arm is consumed by this opening only. An employee
  // close, a manual opening, a preview failure, a cancel or a lost connection
  // must never leave a later print armed.
  let autoPrintArmed = false;
  let autoPrintFired = false;

  const currentDocumentIdentity = () => getDocumentIdentity?.() ?? documentIdentity;
  const dialogDocumentMatches = () =>
    dialogDocumentIdentity >= 0 && currentDocumentIdentity() === dialogDocumentIdentity;
  const previewOpeningMatches = (round: number, documentIdentitySnapshot: number) =>
    open &&
    previewOpenRound === round &&
    dialogDocumentIdentity === documentIdentitySnapshot &&
    dialogDocumentMatches();
  const labelOffsetOrDefault = (): PreviewPropsOffset => resolveDraftOffset(labelProps.offset);
  const dropPendingDocumentOffset = () => {
    saveOffsetWithLabel = false;
    offsetCheckSession = null;
    tempOffsetError = null;
    sessionOffsetActive = false;
  };
  const publishSessionOffset = (offset: PreviewPropsOffset | undefined) => {
    if (!dialogDocumentMatches()) return;
    sessionOffsetActive = offset !== undefined;
    onSessionOffsetChange?.(offset === undefined ? undefined : { ...offset });
  };
  const writeLabelOffset = (offset: PreviewPropsOffset | undefined): boolean => {
    if (!dialogDocumentMatches()) return false;
    const changed = onLabelOffset?.(offset === undefined ? undefined : { ...offset }) ?? false;
    if (changed) labelOffsetMirror = cloneDraftOffset(offset);
    return changed;
  };
  /** Apply the final checked offset once, when the preview closes. */
  const commitCheckedOffset = () => {
    if (!saveOffsetWithLabel) return;
    if (!dialogDocumentMatches()) {
      dropPendingDocumentOffset();
      return;
    }
    const session = offsetCheckSession;
    saveOffsetWithLabel = false;
    offsetCheckSession = null;
    if (session) {
      const current = resolveDraftOffset(tempOffset);
      const target = sameEffectiveOffset(current, session.baseline)
        ? session.baseline
        : current;
      if (!sameStoredOffset(labelOffsetMirror, target)) writeLabelOffset(target);
    }
    if (sessionOffsetActive) publishSessionOffset(undefined);
  };
  const setSaveOffsetWithLabel = (checked: boolean) => {
    if (!dialogDocumentMatches()) return;
    if (checked === saveOffsetWithLabel) return;
    if (checked && tempOffsetError !== null) return;
    if (checked) {
      offsetCheckSession = { baseline: cloneDraftOffset(labelOffsetMirror) };
      saveOffsetWithLabel = true;
      if (sessionOffsetActive) publishSessionOffset(undefined);
      return;
    }
    const session = offsetCheckSession;
    saveOffsetWithLabel = false;
    offsetCheckSession = null;
    if (!session) return;
    const current = resolveDraftOffset(tempOffset);
    const nextSession = sameEffectiveOffset(current, session.baseline) ? undefined : current;
    if (nextSession !== undefined || sessionOffsetActive) publishSessionOffset(nextSession);
  };

  const printLabelProps = $derived<LabelProps>({
    ...labelProps,
    offset: { ...tempOffset },
  });

  let choice = $state<OutputChoice>();
  const headDetails = $derived(headNotes(interfaceLocale, $outputDevice));
  const head = $derived($outputDevice.head);
  const output = $derived(outputPlan(printLabelProps, $outputDevice, choice));
  // An oversized *rendered* bitmap would still exceed the head after trimming.
  const singlePaperIssue = $derived(multiple ? undefined : paperIssue);
  const outputBlocked = $derived(!!singlePaperIssue || output.blocked || previewHeadWarning !== null);
  const submissionBlocked = $derived(outputBlocked || $printRefreshPending);
  const zh = $derived(interfaceLocale === "zh_cn");

  const previewSnapshot = () => {
    const props: LabelProps = {
      ...printLabelProps,
      size: { ...printLabelProps.size },
      offset: { ...tempOffset },
    };
    const row = multiple ? previewRows[previewIndex] as BatchPrintRow | undefined : undefined;
    const sequenceIndex = sequence ? requestedBatch.rows[previewIndex]?.sequenceIndex : undefined;
    const variables = row?.values ?? {};
    const pdfPageId = row?.pdfPageId ?? previewFallbackPdfPage?.pageId;
    const pdfSourcePage = row?.pdfSourcePage ?? previewFallbackPdfPage?.sourcePage;
    const pdfFileName = row?.pdfPageFileName ?? previewFallbackPdfPage?.fileName;
    const pdfLocation: PdfFailureLocation | undefined = pdfSourcePage === undefined ? undefined : {
      sourcePage: pdfSourcePage,
      ...(row?.pdfPageMode === "pages" ? {
        outputPosition: previewIndex + 1,
        outputCount: previewRows.length,
      } : {}),
      ...(row?.pdfPageMode === "csv" && row.sourceRow !== undefined ? { row: row.sourceRow } : {}),
      ...(pdfFileName ? { sourceFile: pdfFileName } : {}),
    };
    const key = JSON.stringify({
      canvasRevision,
      output,
      props,
      postProcess: printPostProcess,
      postProcessInvert,
      postProcessMirror,
      threshold: thresholdValue,
      thresholdRed,
      strength: strengthValue,
      serpentine,
      screentoneDotSize,
      screentoneAngle,
      contrast: contrastValue,
      brightness: brightnessValue,
      pageColor: printPageColor,
      batchPlan: multiple && requestedBatch.key,
      sourceRow: row?.sourceRow,
      pdfPageId: pdfPageId ?? null,
      pdfSourcePage: pdfSourcePage ?? null,
      pdfLocation: pdfLocation ?? null,
      variables,
    });
    return {
      output,
      props,
      sourceRow: row?.sourceRow,
      standaloneSerial: !!sequence && !batchEnabled && pdfSourcePage === undefined,
      sequenceIndex,
      variables,
      formatDate,
      postProcess: printPostProcess,
      pageColor: printPageColor,
      pdfPageId,
      pdfSourcePage,
      pdfLocation,
      key,
    };
  };

  const previewStale = $derived.by(
    () => previewReadyKey !== previewSnapshot().key,
  );

  const initializeOpening = () => {
    const identity = currentDocumentIdentity();
    if (identity !== dialogDocumentIdentity) resetDraftChoices();
    dialogDocumentIdentity = identity;
    prepressOpen = false;
    timeExpanded = false;
    compatibilityOpen = false;
    copiesDraft = null;
    offsetInputElements.x = undefined;
    offsetInputElements.y = undefined;
    tempOffsetError = null;
    sessionOffsetActive = sessionOffset !== undefined;
    labelOffsetMirror = cloneDraftOffset(labelProps.offset);
    tempOffset = sessionOffset !== undefined ? { ...sessionOffset } : labelOffsetOrDefault();
    saveOffsetWithLabel = false;
    offsetCheckSession = null;
  };

  $effect(() => {
    if (!open) {
      if (wasOpen) {
        untrack(() => {
          if (dialogDocumentMatches()) {
            // Escape and parent-driven closure need not dispatch change/blur.
            if (isValidPrintQuantity(copiesDraft)) setCopies(copiesDraft);
            acceptPendingOffsetInputs();
          }
          commitCheckedOffset();
        });
      }
      choice = undefined;
      wasOpen = false;
      autoPrintArmed = false;
      autoPrintFired = false;
      publishedBatch = null;
      requestedCanvas = undefined;
      publishedCanvas = undefined;
      publishedTime = undefined;
      batchSubmitFailure = null;
      previewReady = false;
      previewPending = false;
      previewReadyKey = "";
      return;
    }
    if (wasOpen) return;
    wasOpen = true;
    previewOpenRound += 1;
    showArtwork = true;
    autoPrintArmed = autoPrint === true;
    autoPrintFired = false;
    formatDate = capturePrintTime();
    untrack(initializeOpening);
  });

  // A successful document replacement ends this preview and everything it
  // still holds. Cancelled or rolled-back replacements keep the same identity,
  // so the original temporary offset and checked state stay in place.
  $effect(() => {
    void documentIdentity;
    if (!open || dialogDocumentIdentity < 0) return;
    if (currentDocumentIdentity() === dialogDocumentIdentity) return;
    untrack(abandonDocumentPreview);
  });

  $effect(() => {
    if (!open) {
      lastPdfOutputKey = "";
      pdfCsvMode = null;
      return;
    }
    const key = pdfOutputInfo.key;
    if (key !== lastPdfOutputKey) {
      lastPdfOutputKey = key;
      pdfCsvMode = null;
    }
  });

  // Row numbers belong only to this opening and data source. Keep the
  // explicit scope empty on reopen instead of silently widening it to All.
  let lastSelectionSourceKey = "";
  $effect(() => {
    selectionSource = open && batchEnabled ? csvText : "";
    picked = new Set();
  });

  $effect(() => {
    if (!open) {
      lastSelectionSourceKey = "";
      return;
    }
    const source = csvText;
    const enabled = batchEnabled;
    const nextParsed = enabled
      ? validateBatchForCanvas(parseBatchCsv(source), currentCanvasJson)
      : { columns: [], rows: [], issues: [], errors: [], valid: true };
    parsed = nextParsed;

    const lastRow = Math.max(1, nextParsed.rows.length);
    const sequenceKey = sequence ? JSON.stringify(sequence) : "";
    const sourceKey = `${enabled}:${source}:${sequenceKey}`;
    if (sourceKey !== lastSelectionSourceKey) {
      lastSelectionSourceKey = sourceKey;
      selectedSourceRow = 1;
      rangeStart = 1;
      rangeEnd = lastRow;
    } else if (rangeEnd > lastRow) {
      rangeEnd = lastRow;
    }
  });

  // Detection is read live so a model or protocol version that arrives after
  // this dialog opened still selects the right task when nothing was chosen.
  const detectedPrintTaskName = $derived.by(() =>
    detectPrintTaskName($printerMeta, $printerInfo?.protocolVersion),
  );
  const targetTask = $derived(manualTask ?? detectedPrintTaskName ?? DEFAULT_PRINT_TASK_NAME);
  // NiimBlue shows the speed control only for the task whose SDK printStart
  // packet actually carries a speed byte.
  const speedApplies = $derived(taskSupportsPrintSpeed(targetTask));
  const doubleColorSupported = $derived(taskSupportsDoubleColor(targetTask));
  // The connected task decides whether red/black survives. NiimBlue disables
  // the option and switches a selected red/black mode back to the plain
  // threshold when the task changes; do the same before any preview render so
  // the preview cannot promise red that the actual task would print black.
  const postProcess = $derived(postProcessState.postProcess);
  const postProcessAutoFallback = $derived(postProcessState.autoFallback);
  const printPostProcess = $derived(resolvePrintPostProcess(targetTask, postProcess) ?? postProcess);
  $effect(() => {
    if (!open) return;
    const next = applyTaskCapability(postProcessState, targetTask);
    if (next !== postProcessState) postProcessState = next;
  });
  const doubleColorApplies = $derived(printPostProcess === "threshold_rb");
  // NiimBlue's fixed Bayer matrices carry their own comparison level.
  // NiimBlue hides the binary threshold for fixed Bayer and grayscale.
  const thresholdApplies = $derived(!["bayer2", "bayer4", "bayer8", "grayscale"].includes(printPostProcess));
  const diffusionAdjustable = $derived(
    printPostProcess === "atkinson"
      || printPostProcess === "floyd_steinberg"
      || printPostProcess === "jjn"
      || printPostProcess === "stucki",
  );
  const screentoneApplies = $derived(printPostProcess === "screentone");
  const grayscaleApplies = $derived(printPostProcess === "grayscale");
  // The preview's paper-edge checks and the print path must use the same SDK
  // page color. Keep the grayscale preview on unsupported tasks, which then
  // receive the original single-color encoding; red/black falls back above.
  const printPageColor = $derived(resolvePrintPageColor(targetTask, printPostProcess));
  const makePlan = (
    canvasJson: FabricJson,
    info: PdfOutputInfo,
    data: BatchParseResult,
    serial: ReturnType<typeof printSequence> | undefined,
    copyCount: number,
    csvMode: "pages" | "csv" | null,
  ): BatchPrintPlan => {
    const csvPlan = () => buildBatchPrintPlan(data, printScope,
      printScope === "range" ? rangeStart : 1,
      printScope === "range" ? rangeEnd : data.rows.length,
      copyCount, serial, picking ? picked : undefined);
    if (info.paged) {
      if (info.issues.length > 0 || info.pages.length === 0) {
        return { rows: [], issues: [], key: JSON.stringify({ pdfInvalid: info.key }) };
      }
      if (batchEnabled) {
        if (csvMode === "pages") return buildPdfPagePrintPlan(info, copyCount, serial);
        if (csvMode === "csv") {
          const page = info.pages.find(item => item.pageId === activePdfPageId) ?? info.pages[0];
          if (!page) return { rows: [], issues: [], key: JSON.stringify({ pdfInvalid: info.key }) };
          return attachPdfPageToCsvPlan(csvPlan(), page);
        }
        return {
          rows: [],
          issues: [],
          key: JSON.stringify({
            pdfCsvConflict: info.key,
            csv: data.issues,
            scope: printScope,
            rangeStart,
            rangeEnd,
            copies: copyCount,
            serial,
            selectedPdfPage: activePdfPageId,
            canvas: canvasJson,
          }),
        };
      }
      return buildPdfPagePrintPlan(info, copyCount, serial);
    }
    return serial && !batchEnabled ? sequencePlan(serial, copyCount) : csvPlan();
  };
  const requestedBatch = $derived(makePlan(
    currentCanvasJson,
    pdfOutputInfo,
    parsed,
    sequence,
    copies,
    pdfCsvMode,
  ));
  const batchValid = $derived(requestedBatch.issues.length === 0);

  // A ready batch preview must show a page the current plan will send.
  // Only All and Range without serials allow inspecting rows outside a printable plan.
  const previewRows = $derived(sequence || picking || requestedBatch.rows.length ? requestedBatch.rows : parsed.rows);
  const noPreviewRows = $derived((!!sequence || picking) && !previewRows.length);
  const previewIndex = $derived(Math.max(0, previewRows.findIndex(row => row.sourceRow === selectedSourceRow)));
  const previewPdfRow = $derived(previewRows[previewIndex] as BatchPrintRow | undefined);

  const quantityIssue = $derived(batchQuantityIssue(requestedBatch.rows, targetTask));

  $effect(() => {
    if (!open || !previewEl) return;
    void documentIdentity;
    if (!dialogDocumentMatches()) return;
    void refreshCalendar;
    void printPostProcess;
    void postProcessInvert;
    void postProcessMirror;
    void thresholdValue;
    void thresholdRed;
    void strengthValue;
    void serpentine;
    void screentoneDotSize;
    void screentoneAngle;
    void contrastValue;
    void brightnessValue;
    void printPageColor;
    // Keep the visible source row selected if the range widens again.
    const row = previewRows[previewIndex];
    if (row) selectedSourceRow = row.sourceRow;
    void parsed;
    void batchEnabled;
    void $printerInfo;
    void $printerMeta;
    void labelProps.printDirection;
    void labelProps.reverseFeed;
    void labelProps.paperTurns;
    void labelProps.size.width;
    void labelProps.size.height;
    void tempOffset.x;
    void tempOffset.y;
    void tempOffset.offsetType;
    untrack(() => { previewRenderCount += 1; });
    previewReady = false;
    previewPending = true;
    publishedTime = undefined;
    previewFailure = undefined;
    previewRawError = "";
    previewHeadWarning = null;
    if (sequenceError || noPreviewRows || pdfOutputBlocked || pdfCsvConflict) {
      previewRequest++;
      previewReadyKey = "";
      previewPending = false;
      previewEl.width = previewEl.height = 1;
      if (artworkEl) artworkEl.width = 1;
      if (blankEl) blankEl.width = 1;
      return;
    }
    void renderPreview(previewSnapshot(), requestedBatch);
  });

  const restoreTempOffsetInput = (axis: "x" | "y", input: HTMLInputElement) => {
    input.value = formatOffsetMillimetres(tempOffset[axis], labelProps.dpmm);
    input.setCustomValidity("");
    input.removeAttribute("aria-invalid");
    tempOffsetRestored.add(input);
  };

  const applyTempOffsetAxisInput = (
    axis: "x" | "y",
    input: HTMLInputElement,
  ): { accepted: boolean; changed: boolean } => {
    offsetInputElements[axis] = input;
    if (tempOffsetRestored.has(input)) {
      tempOffsetRestored.delete(input);
      if (input.value === formatOffsetMillimetres(tempOffset[axis], labelProps.dpmm)) {
        return { accepted: true, changed: false };
      }
    }
    if (input.validity.badInput) {
      tempOffsetError = { code: "invalid", axis };
      input.setAttribute("aria-invalid", "true");
      restoreTempOffsetInput(axis, input);
      return { accepted: false, changed: false };
    }
    const raw = input.value.trim();
    const value = raw === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(value)) {
      tempOffsetError = raw === ""
        ? { code: "empty", axis }
        : { code: "notFinite", axis };
      input.setAttribute("aria-invalid", "true");
      restoreTempOffsetInput(axis, input);
      return { accepted: false, changed: false };
    }
    // Input is millimetres at the label's design resolution; the stored and
    // printed offset stays in design pixels with signed fractional precision.
    const pixels = offsetPixelsForMillimetres(value, labelProps.dpmm);
    if (!Number.isFinite(pixels)) {
      tempOffsetError = { code: "notFinite", axis };
      input.setAttribute("aria-invalid", "true");
      restoreTempOffsetInput(axis, input);
      return { accepted: false, changed: false };
    }
    tempOffsetError = null;
    if (sameOffsetPixels(pixels, tempOffset[axis])) {
      // The field lost focus or reported the same value; do not invalidate a
      // preview that already matches these settings or rewrite old pixels.
      input.value = formatOffsetMillimetres(tempOffset[axis], labelProps.dpmm);
      tempOffsetRestored.add(input);
      return { accepted: true, changed: false };
    }
    tempOffset = { ...tempOffset, [axis]: pixels };
    input.value = formatOffsetMillimetres(pixels, labelProps.dpmm);
    tempOffsetRestored.add(input);
    return { accepted: true, changed: true };
  };

  // Accept the still-uncommitted legal input value once before closing,
  // committing or submitting. Invalid text keeps its error and never replaces
  // the last valid offset. Subsequent change/blur events for the same input
  // are ignored by the restored marker or by the closed dialog guard.
  const acceptPendingOffsetInputs = (): boolean => {
    if (!dialogDocumentMatches()) return false;
    let changed = false;
    const x = offsetInputElements.x ?? tempOffsetXInput;
    if (x && applyTempOffsetAxisInput("x", x).changed) changed = true;
    const y = offsetInputElements.y ?? tempOffsetYInput;
    if (y && applyTempOffsetAxisInput("y", y).changed) changed = true;
    if (changed && !saveOffsetWithLabel) publishSessionOffset(tempOffset);
    return changed;
  };

  const commitTempOffsetAxis = (axis: "x" | "y", input: HTMLInputElement) => {
    if (!open || !dialogDocumentMatches()) return;
    const result = applyTempOffsetAxisInput(axis, input);
    if (result.changed && !saveOffsetWithLabel) publishSessionOffset(tempOffset);
  };

  const onTempOffsetInput = (input: HTMLInputElement) => {
    if (!open || !dialogDocumentMatches()) return;
    if (input.id === "pd-offset-y") offsetInputElements.y = input;
    else offsetInputElements.x = input;
    tempOffsetRestored.delete(input);
  };

  const abandonDocumentPreview = () => {
    dropPendingDocumentOffset();
    previewRequest++;
    previewReady = false;
    previewPending = false;
    previewReadyKey = "";
    publishedBatch = null;
    publishedCanvas = undefined;
    open = false;
  };

  const stepDensity = (delta: number) => {
    manualDensity = clampDensity(density + delta, densityRange);
  };

  const setCopies = (next: number) => {
    if (!isValidPrintQuantity(next)) return;
    copiesDraft = null;
    lastCopies = next;
  };

  const stepCopies = (delta: number) => {
    const next = stepPrintQuantity(copies, delta);
    setCopies(next);
    // Pointerdown can blur and step back to the previous rendered count
    // in one turn. Svelte then sees no change, but the input still has the edit.
    if (copiesInput) copiesInput.value = String(next);
  };

  const commitCopies = (input: HTMLInputElement) => {
    copiesDraft = input.valueAsNumber;
    if (invalidCopies) return;
    setCopies(copies);
    input.value = String(copies);
  };

  const thresholdStateFor = (key: ThresholdKey): ThresholdSelection =>
    key === "threshold" ? thresholdState : thresholdRedState;

  const applyThresholdState = (key: ThresholdKey, next: ThresholdSelection) => {
    if (key === "threshold") thresholdState = next;
    else thresholdRedState = next;
  };

  const setThresholdFromInput = (key: ThresholdKey, raw: string) => {
    if (raw.trim() === "") return;
    const current = thresholdStateFor(key);
    const next = setThresholdValue(current, Number(raw));
    if (next !== current) applyThresholdState(key, next);
  };

  const setStrengthFromInput = (raw: string) => {
    if (raw.trim() === "") return;
    const next = setStrengthValue(strengthState, Number(raw));
    if (next !== strengthState) strengthState = next;
  };

  const screentoneStateFor = (key: ScreentoneKey): ScreentoneSelection =>
    key === "screentoneDotSize" ? dotSizeState : angleState;

  const applyScreentoneState = (key: ScreentoneKey, next: ScreentoneSelection) => {
    if (key === "screentoneDotSize") dotSizeState = next;
    else angleState = next;
  };

  const setScreentoneFromInput = (key: ScreentoneKey, raw: string) => {
    if (raw.trim() === "") return;
    const current = screentoneStateFor(key);
    const next = setScreentoneValue(current, key, Number(raw));
    if (next !== current) applyScreentoneState(key, next);
  };

  const contrastStateFor = (key: ContrastKey): ContrastSelection =>
    key === "contrast" ? contrastState : brightnessState;

  const applyContrastState = (key: ContrastKey, next: ContrastSelection) => {
    if (key === "contrast") contrastState = next;
    else brightnessState = next;
  };

  const setContrastFromInput = (key: ContrastKey, raw: string) => {
    if (raw.trim() === "") return;
    const current = contrastStateFor(key);
    const next = setContrastValue(current, key, Number(raw));
    if (next !== current) applyContrastState(key, next);
  };

  const mirrorLabel = $derived(verticalPageMirror(labelProps) ? labels.verticalMirror : labels.mirror);
  const prepressSummary = $derived([
    labels.modes[printPostProcess],
    thresholdApplies && (doubleColorApplies ? `${thresholdValue} / ${thresholdRed}` : String(thresholdValue)),
    postProcessInvert && labels.invert,
    postProcessMirror && mirrorLabel,
  ].filter(Boolean).join(" · "));
  const routeSource = $derived(manualTask ? labels.manualTask
    : detectedPrintTaskName ? labels.automaticTask : labels.defaultTask);

  // Keep the heading and newly opened controls together even when a short
  // window uses the shared scroll area instead of the right column.
  const toggleGroup = async (button: HTMLButtonElement, group: "prepress" | "compatibility") => {
    if (group === "prepress") prepressOpen = !prepressOpen;
    else compatibilityOpen = !compatibilityOpen;
    await tick();
    if (!button.isConnected || button.getAttribute("aria-expanded") !== "true") return;
    const opts = button.closest<HTMLElement>(".opts");
    const pane = opts && opts.scrollHeight > opts.clientHeight ? opts : button.closest<HTMLElement>(".dlg-body");
    const body = button.nextElementSibling;
    if (!pane || !body) return;
    const bounds = pane.getBoundingClientRect();
    const overflow = body.getBoundingClientRect().bottom - bounds.bottom;
    if (overflow > 0) pane.scrollTop += Math.max(0, Math.min(
      overflow + 6, button.getBoundingClientRect().top - bounds.top,
    ));
  };

  function drawPaper(
    canvas: HTMLCanvasElement,
    frame: HTMLCanvasElement | ImageData,
    snapshot: ReturnType<typeof previewSnapshot>,
  ) {
    const { window: crop, dpmm: density } = snapshot.output;
    // Successful pages contain only the head window. Rejected pages include
    // the margins so the employee can see which marks need to move.
    const printable = frame instanceof HTMLCanvasElement;
    const width = frame.width + (printable && crop?.horizontal ? crop.excess : 0);
    const height = frame.height + (printable && crop && !crop.horizontal ? crop.excess : 0);
    // Resize the shrinking dimension first to bound the interim bitmap.
    if (width > canvas.width) {
      canvas.height = height;
      canvas.width = width;
    } else {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d")!;
    if (printable) {
      context.drawImage(frame, crop?.x ?? 0, crop?.y ?? 0);
    } else {
      context.putImageData(frame, 0, 0);
    }
    // Both paper views stay behind the unchanged print raster. Original PNGs
    // already carry the stock outline and must not overlap a second white fill.
    if (artworkEl && blankEl && artwork && snapshot.props.preprint) {
      const stock = snapshot.props.preprint;
      const target = targetPaper(snapshot.props, density);
      const body = preprintSize(stock, target.paperTurns, density);
      const tail = stock.cable ? target.tailLength ?? 0 : 0;
      const offset = target.offset?.offsetType === "outer" ? target.offset : undefined;
      const x = (target.tailPos === "left" ? tail : 0) + Math.max(0, -Math.trunc(offset?.x ?? 0));
      const y = (target.tailPos === "top" ? tail : 0) + Math.max(0, -Math.trunc(offset?.y ?? 0));
      const scale = Math.min(2, 1024 / Math.max(width, height));
      for (const layer of [artworkEl, blankEl]) {
        layer.width = Math.max(1, Math.round(width * scale));
        layer.height = Math.max(1, Math.round(height * scale));
        const ctx = layer.getContext("2d")!;
        ctx.scale(layer.width / width, layer.height / height);
        ctx.fillStyle = "white";
        // Leave only the unfolded tail, external padding and head warnings
        // on a white backing. Never fill behind the artwork itself.
        if (width > body.width || height > body.height) {
          ctx.beginPath();
          ctx.rect(0, 0, width, height);
          ctx.rect(x, y, body.width, body.height);
          ctx.fill("evenodd");
        }
        if (crop?.excess) {
          ctx.beginPath();
          ctx.rect(0, 0, width, height);
          ctx.rect(crop.x, crop.y, crop.width, crop.height);
          ctx.fill("evenodd");
          ctx.beginPath();
          ctx.rect(crop.x, crop.y, crop.width, crop.height);
          ctx.clip();
        }
        ctx.translate(x, y);
        if (layer === artworkEl) {
          paintPreprint(ctx, stock, artwork.image, body.width, body.height, target.paperTurns, density);
        } else {
          ctx.beginPath();
          tracePreprintBody(ctx, target, body.width, body.height);
          ctx.fill();
        }
      }
    }
    if (!crop?.excess) return;
    context.fillStyle = printable ? "#e3a69a" : "rgba(220, 70, 50, 0.35)";
    if (crop.horizontal) {
      context.fillRect(0, 0, crop.x, height);
      context.fillRect(crop.x + crop.width, 0, crop.excess - crop.x, height);
    } else {
      context.fillRect(0, 0, width, crop.y);
      context.fillRect(0, crop.y + crop.height, width, crop.excess - crop.y);
    }
  }

  const renderPreview = async (
    snapshot: ReturnType<typeof previewSnapshot>,
    plan: BatchPrintPlan,
  ) => {
    if (!previewEl) return;
    const request = ++previewRequest;
    // A preview that began before a rejection cannot acknowledge that
    // rejection, even when a retry produces exactly the same message.
    const checkRevision = untrack(() => $printErrorRevision);
    const direction = snapshot.props.printDirection;
    let rejectedPaper: ImageData | undefined;
    try {
      const canvasJson = scopedCanvasJson(getCanvasJson());
      const calendar = calendarSignature(canvasJson.objects);
      requestedCanvas = canvasJson;
      const pageCanvasJson = snapshot.pdfPageId !== undefined
        ? selectPdfPageCanvas(canvasJson, snapshot.pdfPageId)
        : canvasJson;
      // Capture the field values before awaiting the raster. Never let a later
      // edit or an older request publish details for another preview.
      const timeReview = reviewPrintTime(pageCanvasJson, multiple ? plan.rows : undefined,
        snapshot.formatDate, getDateNumbers?.());
      const rendered = await renderPrintCanvas(pageCanvasJson, snapshot.props, {
        output: snapshot.output,
        postProcess: snapshot.postProcess,
        postProcessInvert,
        postProcessMirror,
        threshold: thresholdValue,
        thresholdRed,
        strength: strengthValue,
        serpentine,
        screentoneDotSize,
        screentoneAngle,
        contrast: contrastValue,
        brightness: brightnessValue,
        pageColor: snapshot.pageColor,
        variables: snapshot.variables,
        sequenceIndex: snapshot.sequenceIndex,
        sourcePage: snapshot.pdfSourcePage,
        ...(snapshot.pdfLocation === undefined ? {} : { pdfLocation: snapshot.pdfLocation }),
        formatDate: snapshot.formatDate,
      }, snapshot.sourceRow, paper => { rejectedPaper = paper; });
      if (request !== previewRequest || !previewEl || !open || !dialogDocumentMatches()) return;
      drawPaper(previewEl, rendered, snapshot);
      previewFailure = undefined;
      previewRawError = "";
      previewPending = false;
      previewReady = true;
      publishedTime = timeReview;
      publishedCalendar = calendar;
      publishedCanvas = canvasJson;
      previewReadyKey = snapshot.key;
      previewCheckRevision = checkRevision;
      publishedBatch = plan;
      // The rejected click belonged to the previous preview. This publication
      // replaces its feedback; current CSV, range and zero-row errors are live.
      batchSubmitFailure = null;
      // Use the successfully rendered canvas, never the requested size, so a
      // stale or superseded render cannot leave a warning from another label.
      previewHeadWarning = printPreviewHeadWarningState(rendered.width, rendered.height, direction, head?.pixels);
    } catch (error) {
      if (request !== previewRequest || !previewEl || !open || !dialogDocumentMatches()) return;
      const rawError = error instanceof Error ? error.message : String(error);
      const failure: PrintFailure | undefined = error instanceof PdfOutputError
        ? { reason: { code: "pdf-output", problem: error.problem } }
        : printFailureFromError(error) ?? (snapshot.pdfLocation === undefined ? undefined : {
          reason: {
            code: "pdf-output",
            problem: {
              code: "render",
              ...(snapshot.pdfSourcePage === undefined ? {} : { page: snapshot.pdfSourcePage }),
              detail: rawError,
            },
          },
        });
      previewFailure = failure === undefined
        ? undefined
        : withSerialPosition(withPrintFailurePdfLocation(failure, snapshot.pdfLocation), snapshot.standaloneSerial);
      previewRawError = error instanceof PdfOutputError
        ? ""
        : rawError;
      previewHeadWarning = null;
      previewPending = false;
      previewReady = false;
      previewReadyKey = "";
      // Only show the current request's rejected raster. Never publish it
      // as ready, or leave an earlier successful page visible on other errors.
      if (rejectedPaper) {
        drawPaper(previewEl, rejectedPaper, snapshot);
        return;
      }
      previewEl.width = 1;
      previewEl.height = 1;
      if (artworkEl) artworkEl.width = 1;
      if (blankEl) blankEl.width = 1;
      previewEl.getContext("2d")?.clearRect(0, 0, 1, 1);
    }
  };

  const rangeIssue = $derived(
    printScope === "range" ? batchRowRangeIssue(parsed, rangeStart, rangeEnd) : null,
  );
  const previewScopeStart = $derived(printScope === "range" ? rangeStart : 1);
  const previewScopeEnd = $derived(printScope === "range" ? rangeEnd : parsed.rows.length);
  // Counting the current selection does not require a successful raster.
  // Submission still requires a matching published batch and preview.
  const labelCount = () => multiple ? totalBatchLabels(requestedBatch.rows) : copies;
  const rangeInvalid = $derived(pdfCsvSource && rangeIssue !== null);
  const pdfPlanBlocked = $derived(pdfOutputBlocked || pdfCsvConflict);
  const batchBlocked = () => !!sequenceError || pdfPlanBlocked || (multiple && (
    !batchValid || rangeInvalid || quantityIssue !== undefined || labelCount() === 0
  ));
  const pdfPreviewPage = $derived.by(() => {
    const row = previewPdfRow;
    if (!row?.pdfPageId) return undefined;
    return pdfOutputInfo.pages.find(page => page.pageId === row.pdfPageId);
  });

  const close = () => {
    if ($printState !== "idle") return;
    if (!dialogDocumentMatches()) {
      abandonDocumentPreview();
      return;
    }
    acceptPendingOffsetInputs();
    commitCheckedOffset();
    previewRequest++;
    previewReady = false;
    previewPending = false;
    previewReadyKey = "";
    publishedBatch = null;
    open = false;
  };

  const onCancel = () => {
    if ($printState === "idle") {
      close();
    } else {
      cancelPrint();
    }
  };

  const reviewColumns = () => {
    if (!open || !dialogDocumentMatches()) return;
    acceptPendingOffsetInputs();
    commitCheckedOffset();
    onReviewColumns?.();
  };

  const onPrint = async () => {
    try {
      if (!open || !dialogDocumentMatches()) {
        if (open) abandonDocumentPreview();
        return;
      }
      acceptPendingOffsetInputs();
      if (submissionBlocked || sequenceError || invalidCopies || needsColumnReview || tempOffsetError || previewError || currentCodeError || pdfPlanBlocked) return;
      if (copiesDraft !== null) setCopies(copies);
      // Re-parse the current CSV and revalidate the current range and PDF
      // pages at the submission boundary. The preview and button can lag
      // behind an edit that happened before this click ran.
      const freshCanvas = scopedCanvasJson(getCanvasJson());
      const freshPdfInfo = inspectPdfOutput(freshCanvas);
      if (freshPdfInfo.paged && (
        freshPdfInfo.issues.length > 0 ||
        freshPdfInfo.pages.length === 0 ||
        (batchEnabled && pdfCsvMode === null)
      )) {
        previewReady = false;
        previewPending = true;
        batchSubmitFailure = { code: "changed" };
        return;
      }
      if (publishedCanvas && publishedCalendar !== calendarSignature(freshCanvas.objects)) {
        previewReady = false;
        previewPending = true;
        batchSubmitFailure = { code: "changed" };
        refreshCalendar++;
        return;
      }
      const freshCsvSource = batchEnabled && (!freshPdfInfo.paged || pdfCsvMode === "csv");
      const freshSequence = printSequence(freshCanvas, freshCsvSource);
      if (!!freshSequence !== !!sequence || freshSequence?.issue) {
        previewReady = false;
        batchSubmitFailure = { code: "changed" };
        refreshSequence++;
        return;
      }
      const freshParsed = freshCsvSource
        ? validateBatchForCanvas(parseBatchCsv(csvText), freshCanvas)
        : parsed;
      if (picking && csvText !== selectionSource) return;
      const freshRangeIssue = freshCsvSource && printScope === "range"
        ? batchRowRangeIssue(freshParsed, rangeStart, rangeEnd)
        : null;
      const freshPlan = makePlan(freshCanvas, freshPdfInfo, freshParsed, freshSequence, copies, pdfCsvMode);
      if (freshPlan.issues.length || freshRangeIssue !== null) {
        batchSubmitFailure = freshRangeIssue !== null
          ? { code: "range", issue: freshRangeIssue }
          : { code: "invalid", issues: freshPlan.issues };
        return;
      }
      const printRows = freshPlan.rows;
      const freshQuantityIssue = batchQuantityIssue(printRows, targetTask);
      if (freshQuantityIssue) {
        batchSubmitFailure = { code: "quantity", issue: freshQuantityIssue };
        return;
      }
      if (multiple && printRows.length === 0) return;
      if (multiple && freshPlan.key !== publishedBatch?.key) {
        // The CSV/range/quantities changed between the visible batch and this
        // already-queued click. Invalidate readiness and make the user confirm
        // the updated preview; never submit the new plan under the old click.
        previewReady = false;
        previewPending = true;
        batchSubmitFailure = { code: "changed" };
        if (freshSequence && JSON.stringify(freshSequence) !== JSON.stringify(sequence)) refreshSequence++;
        return;
      }
      batchSubmitFailure = null;

      const snapshot = previewSnapshot();
      if (!publishedCanvas || !previewReady || previewPending || previewReadyKey !== snapshot.key) {
        // A blur/commit can change the settings in the same click that reaches
        // this button; never send a page that does not match the ready image.
        previewReady = false;
        previewPending = true;
        return;
      }
      const densityForTask = isDensityInRange(density, densityRange) ? density : densityRange.default;
      const options = {
        origin: { entry: "dialog", documentIdentity: dialogDocumentIdentity, scope: printMode } satisfies PrintOrigin,
        output: snapshot.output,
        density: densityForTask,
        // The actual task decides whether the speed means anything. An
        // unsupported task always keeps the original value 1.
        speed: speedApplies ? speed : 1,
        // The label-type list is never filtered by the model; forward the
        // temporary value exactly (Invalid 0 is a legal selection).
        labelType: resolvePrintLabelType(labelType),
        // The effective task drives the SDK task, its capability-resolved
        // options, the encoded page color and task-specific finishing.
        printTaskName: targetTask,
        postProcess: snapshot.postProcess,
        postProcessInvert,
        postProcessMirror,
        threshold: thresholdValue,
        thresholdRed,
        strength: strengthValue,
        serpentine,
        screentoneDotSize,
        screentoneAngle,
        contrast: contrastValue,
        brightness: brightnessValue,
        formatDate: snapshot.formatDate,
      };
      // Snapshot the temporary offset so every batch page uses the same
      // values even if the dialog controls change while sending.
      const printProps = snapshot.props;
      // The send belongs to this exact preview opening and document. A result
      // that arrives after a replacement reopened another preview must not
      // commit, publish or close whatever that newer preview now holds.
      const submitRound = previewOpenRound;
      const submitDocumentIdentity = dialogDocumentIdentity;
      if (multiple) {
        await printBatch(publishedCanvas, printProps, printRows, options);
      } else {
        await printLabel(publishedCanvas, printProps, {
          ...options, quantity: copies, singleStock: manualStock === undefined ? "automatic" : "manual",
        });
      }
      if (!$printError && previewOpeningMatches(submitRound, submitDocumentIdentity)) {
        acceptPendingOffsetInputs();
        commitCheckedOffset();
        open = false;
      }
    } catch (error) {
      console.error("Print failed:", error);
    }
  };

  // NiimBlue's after-connect send goes through the same submission path as
  // this dialog's Print button, after the matching preview is ready. Batch
  // data and retained multiple copies require manual confirmation. A preview
  // failure, invalid offset or lost connection disarms the one shot.
  $effect(() => {
    void documentIdentity;
    if (!open || !autoPrintArmed || autoPrintFired) return;
    if (!dialogDocumentMatches()) {
      autoPrintArmed = false;
      return;
    }
    if (submissionBlocked || output.warn || multiple || invalidCopies || copies !== 1 || pdfPlanBlocked) {
      autoPrintArmed = false;
      return;
    }
    if ($connectionState !== "connected") {
      autoPrintArmed = false;
      return;
    }
    // Share the manual Print button's busy rule. A task that claimed the
    // printer outside this dialog (or ended while the preview was preparing)
    // consumes the one shot instead of waiting for idle and sending later.
    if ($printState !== "idle" || $printStartRevision !== autoPrintStartRevision) {
      autoPrintArmed = false;
      return;
    }
    if (needsColumnReview || tempOffsetError !== null || previewError !== "" || previewFailure !== undefined) {
      autoPrintArmed = false;
      return;
    }
    if (!previewReady || previewPending || previewStale) return;
    autoPrintFired = true;
    autoPrintArmed = false;
    void onPrint();
  });

  const stepPreview = (direction: -1 | 1) => {
    const row = previewRows[previewIndex + direction];
    if (row) selectedSourceRow = row.sourceRow;
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") close();
  };

  const mm = (px: number) => formatMillimetres(px, dpmm);
  const pageDimensions = $derived.by(() => {
    const stock = labelProps.preprint;
    if (!stock?.cable) return mm(labelProps.size.width) + " mm × " + mm(labelProps.size.height) + " mm";
    return (zh ? "展开 " : "Unfolded ") + stockDimensions(stock, labelProps.paperTurns, true);
  });

  // The printer layer keeps the raw result text for logs and legacy writes,
  // plus app-owned values so a live language change can re-render counts,
  // recovery advice and vendor detail without repeating the print.
  const check = $derived(unsentPreflight($printFailure));
  const plannedPage = $derived(check?.pdfPageId === undefined ? undefined
    : requestedBatch.rows.find(row => row.pdfPageId === check.pdfPageId));
  const samePlan = $derived(!check || (check.documentIdentity === documentIdentity && check.scope === printMode &&
    (check.pdfPageId === undefined || plannedPage !== undefined)));
  const issue = $derived($printFailure?.reason);
  const rowIssue = $derived(printFailureLocation($printFailure));
  const failedRow = $derived.by(() => {
    if (!multiple || !rowIssue || !samePlan) return;
    // In pages mode a sourceRow is a mutable output position. In CSV mode
    // it identifies the source record, even when every row shares a page.
    if (check?.scope === "pages" && plannedPage) return plannedPage;
    return requestedBatch.rows.find(item =>
      (check?.pdfPageId === undefined || item.pdfPageId === check.pdfPageId) &&
      (rowIssue.sourcePage === undefined || item.pdfSourcePage === rowIssue.sourcePage) &&
      (rowIssue.sourceFile === undefined || item.pdfPageFileName === rowIssue.sourceFile) &&
      (rowIssue.outputPosition === undefined || item.sourceRow === rowIssue.outputPosition) &&
      (rowIssue.row === undefined || item.sourceRow === rowIssue.row));
  });

  // An excluded record says nothing about the other records. Keep the
  // diagnostic available if that record is checked again (F39).
  const excluded = $derived(multiple && !!rowIssue && !failedRow);
  const recheckCode = $derived(!($printFailure?.detail || $printFailure?.copies ||
    $printFailure?.recovery || $printFailure?.next) && (
    (issue?.code === "barcode" && (!check || multiple)) ||
    (issue?.code === "qr" && multiple && (issue.row !== undefined || issue.sourcePage !== undefined))
  ));
  const currentCodeError = $derived.by(() => {
    if (!recheckCode || !failedRow || !requestedCanvas) return "";
    const current = codePrintFailure(requestedCanvas, [{
      ...failedRow,
      ...(failedRow.pdfSourcePage === undefined ? {} : { sourcePage: failedRow.pdfSourcePage }),
      sourceLocation: pdfFailureLocationFromRow(failedRow, requestedBatch.rows.length),
    }], formatDate);
    return current ? labels.failure(withSerialPosition(current, !!sequence && !batchEnabled)) : "";
  });

  $effect(() => {
    if (!open || !dialogDocumentMatches() || !check || !samePlan || recheckCode || excluded ||
        !previewReady || previewPending || previewStale || previewError || submissionBlocked ||
        batchBlocked() || batchSubmitFailure || invalidCopies || tempOffsetError || needsColumnReview ||
        previewCheckRevision !== $printErrorRevision) return;
    // A successful raster for another row cannot clear the rejected row.
    if (failedRow && failedRow !== requestedBatch.rows[previewIndex]) return;
    if (issue?.code === "output-range" && (issue.problem === "range" || issue.problem === "verify") &&
        ($connectionState !== "connected" || output.warn)) return;
    verifiedPreflightRevision.set(previewCheckRevision);
  });

  const unsentResult = $derived.by(() => {
    if (!check || !samePlan || excluded || recheckCode ||
        $verifiedPreflightRevision === $printErrorRevision) return "";
    if (issue?.code === "output-range" && issue.stock && issue.stock === singlePaperIssue) return "";
    // Rebase only the displayed location of this unsent check. The device
    // receipt and the original rejection retain their actual job positions.
    const failure = $printFailure;
    const message = check.scope === "pages" && plannedPage && failure
      ? previewMessage({
          ...failure,
          outputPosition: plannedPage.sourceRow,
          outputCount: requestedBatch.rows.length,
          reason: issue && "row" in issue ? { ...issue, row: plannedPage.sourceRow } : issue,
        })
      : labels.failure(failure);
    return message === previewError ? "" : message;
  });

  // Device and cancellation receipts are not proof of a current preview
  // failure. Keep their counts and recovery steps across edits and documents.
  const prior = $derived(check?.previous);
  const notice = $derived($printCancelNotice || prior?.notice || "");
  const cancellation = $derived($printCancelNotice ? $printCancellation : prior?.cancellation);
  const receiptError = $derived.by(() => {
    if (!check && recheckCode) return "";
    const failure = check ? prior?.failure : $printFailure;
    if (failure?.reason?.code === "cancelled" && notice) {
      return labels.failure({ ...failure, reason: undefined });
    }
    return labels.failure(failure) || (check ? "" : $printError);
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="backdrop" onclick={(event) => event.target === event.currentTarget && close()} role="presentation">
    <div
      class="dialog"
      {@attach el => focusEditorDialog(el, returnFocusTo)}
      data-i7-dialog="print" role="dialog"
      aria-modal="true"
      aria-label={labels.title}
      data-preview-ready={previewReady}
      data-preview-pending={previewPending}
      data-preview-stale={previewStale}
      data-preview-renders={previewRenderCount}
    >
      <div class="dlg-head" data-dialog-handle {@attach dragDialog}>
        <b>{labels.title}</b>
        <button class="x dialog-close" onclick={close} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </div>

      <div class="dlg-body">
        <div class="preview-pane">
          {#if previewError}
            <p class="hint warn preview-error" role="alert">{previewError}</p>
          {/if}
          {#if singlePaperIssue === "reading"}
            <p class="hint warn" role="status">{zh
              ? "正在识别标签纸，请稍后确认纸型再打印。"
              : "Reading label stock. Check the paper type before printing."}</p>
          {:else if singlePaperIssue === "missing"}
            <p class="hint warn" role="alert">{zh
              ? "打印机报告缺纸。请装入标签纸，待设备确认后再打印。"
              : "Printer out of paper. Load labels and wait for the printer to confirm before printing."}</p>
          {/if}
          <figure class="preview-strip">
            <FeedDirection label={labelProps} labels={labelFlipText[interfaceLocale]} />
            <div class="preview-sheet" class:preprinted={!!artwork}>
              {#if artwork}
                <canvas bind:this={artworkEl} class="preview-artwork" hidden={!showArtwork} aria-hidden="true"></canvas>
                <canvas bind:this={blankEl} class="preview-blank" hidden={showArtwork} aria-hidden="true"></canvas>
              {/if}
              <canvas bind:this={previewEl} class="label-prev"></canvas>
            </div>
            <figcaption class="preview-info" class:with-artwork={!!artwork}>
              <span class="preview-caption">{doubleColorApplies
                ? labels.doubleColorPreviewTitle(labels.modes[printPostProcess])
                : grayscaleApplies
                  ? labels.grayscalePreviewTitle
                  : labels.previewTitle(labels.modes[printPostProcess])}</span>
              {#if artwork}
                <label class="artwork-toggle">
                  <input type="checkbox" bind:checked={showArtwork} />
                  {zh ? "显示底图" : "Show artwork"}
                </label>
              {/if}
            </figcaption>
          </figure>
          <div class="resolution-panel">
            <p class="hint">{pageDimensions} · {dpiText(output.dpmm)}
              {#if output.usePrinter} · {zh ? "本次使用设备精度" : "Printer for this job"}
              {:else if !labelProps.printDpmm} · {zh ? "自动" : "Auto"}{/if}
              {#if !$outputDevice.connected || output.unknown} · {zh ? "仅供预览" : "Preview only"}{/if}
            </p>
            {#if publishedTime && previewReady && !previewPending && !previewStale && !previewError &&
                !batchBlocked() && !batchSubmitFailure && !currentCodeError && !needsColumnReview && !invalidCopies && !tempOffsetError}
              <PrintTimeDetails review={publishedTime} locale={interfaceLocale} bind:expanded={timeExpanded} />
            {/if}
            {#if postProcessInvert || postProcessMirror}
              <p class="hint warn" role="status">{labels.activeTransforms(
                [postProcessInvert && labels.invert, postProcessMirror && mirrorLabel].filter(Boolean).join(" · ")
              )}</p>
            {/if}
            {#if $printRefreshPending}
              <p class="hint" role="status">{labels.failure({ reason: { code: "device-refresh" } })}</p>
            {/if}
            {#each resolutionNotes(interfaceLocale, $outputDevice) as note}
              <p class="hint warn">{note}</p>
            {/each}
            {#if $outputDevice.connected && (headDetails.length || head?.source === "model")}
              <div class="head-notice">
                <p class="hint warn" role="status">
                  {#if !head || head.pixels < 8}
                    {zh ? "无法确认可打印范围，请刷新设备信息。" : "Printable area unknown. Refresh printer information."}
                  {:else if head.source === "model"}
                    {zh ? "未读到打印头宽度，暂按本地资料限制打印范围。请确认边缘内容完整。"
                      : "Using a local limit because the printhead width is unavailable. Check the label edges."}
                  {:else}
                    {zh ? "已按打印机报告的宽度生成预览，请确认边缘内容完整。"
                      : "The preview uses the width reported by the printer. Check the label edges."}
                  {/if}
                </p>
                {#if head}
                  <details>
                    <summary tabindex="0">{zh ? "打印头宽度详情" : "Printhead width details"}</summary>
                    {#each headDetails as note}
                      <p>{note}</p>
                    {/each}
                    {#if head.source === "model" && $outputDevice.referenceWidth}
                      <p>{zh ? "本地型号资料" : "Local model data"} · {$outputDevice.referenceWidth} px</p>
                    {/if}
                    <p>{zh ? "当前采用" : "Using"} · {head.pixels} px</p>
                    {#if head.pixels % 8 && output.window}
                      <p>{zh ? "按 8 点对齐后的上限" : "8-dot aligned limit"} · {output.window.limit} px</p>
                    {/if}
                  </details>
                {/if}
              </div>
            {/if}
            {#if output.mismatch && $outputDevice.dpmm}
              <p class="hint warn" role="alert">{zh
                ? `当前标签设置为 ${dpiText(output.dpmm)}，打印机为 ${dpiText($outputDevice.dpmm)}，打印尺寸可能不准确。`
                : `Label ${dpiText(output.dpmm)}, printer ${dpiText($outputDevice.dpmm)}. Printed dimensions may be incorrect.`}</p>
              <button class="btn" onclick={() => choice = { key: output.key, usePrinter: true }}>
                {zh ? "使用打印机分辨率（推荐）" : "Use printer resolution (recommended)"}
              </button>
            {:else if output.window?.excess && !outputBlocked && !previewError}
              <p class="hint">{output.alignLeft
                ? (zh ? "可打印范围已按设备居左，浅红色区域不打印。" : "The printer uses left alignment. Shaded margins will not print.")
                : zh
                ? "可打印范围已自动居中，浅红色区域不打印。"
                : "The printable area is centered. Shaded margins will not print."}</p>
            {/if}
            {#if outputBlocked || previewError}
              <button class="btn" onclick={close}>{zh ? "返回修改" : "Back to edit"}</button>
            {/if}
          </div>
          {#if !previewError && !sequenceError && !noPreviewRows && (!previewReady || previewPending || previewStale)}
            <p class="preview-updating" role="status">{labels.updatingPreview}</p>
          {/if}

          {#if previewWarning}
            <p class="head-warning" role="status">{previewWarning}</p>
          {/if}

          {#if pdfOutputBlocked}
            <div class="validation" role="alert" data-pdf-output-invalid>{labels.pdfInvalidState(pdfFirstIssuePage)}</div>
          {/if}
          {#if pagedPdfOutput && !pdfOutputBlocked && batchEnabled}
            <div class="field wide pdf-csv-mode" data-pdf-csv-mode-group>
              <span class="lbl">{labels.pdfCsvConflictTitle}</span>
              <div class="seg" role="group" aria-label={labels.pdfCsvConflictTitle}>
                <button
                  type="button"
                  data-pdf-csv-mode="pages"
                  class:on={pdfCsvMode === "pages"}
                  aria-pressed={pdfCsvMode === "pages"}
                  disabled={$printState !== "idle"}
                  onclick={() => (pdfCsvMode = "pages")}
                >{labels.pdfCsvUsePages}</button>
                <button
                  type="button"
                  data-pdf-csv-mode="csv"
                  class:on={pdfCsvMode === "csv"}
                  aria-pressed={pdfCsvMode === "csv"}
                  disabled={$printState !== "idle"}
                  onclick={() => (pdfCsvMode = "csv")}
                >{labels.pdfCsvUseCsv}</button>
              </div>
              {#if pdfCsvMode !== null}
                <p class="offset-note">{pdfCsvMode === "pages"
                  ? labels.pdfCsvUsePagesHint
                  : labels.pdfCsvUseCsvHint}</p>
              {/if}
              {#if pdfCsvConflict}
                <p class="validation" role="alert" data-pdf-csv-conflict>{labels.pdfCsvConflictHint}</p>
              {/if}
            </div>
          {/if}

          {#if sequenceError}
            <div class="validation" role="alert">{sequenceLabels.errors[sequenceError]}</div>
          {:else if multiple && !noPreviewRows && !pdfOutputBlocked && !pdfCsvConflict}
            <div class="row-nav">
              <button onclick={() => stepPreview(-1)} disabled={previewIndex <= 0 || $printState !== "idle"} aria-label={sequence && !batchEnabled ? sequenceLabels.previous : labels.rowPrevious}><ControlIcon name="left" /></button>
              <span>
                {#if previewPdfRow?.pdfSourcePage !== undefined}
                  {labels.pdfRowPosition(previewPdfRow.pdfSourcePage, previewIndex + 1, previewRows.length)}
                {:else if sequence && !batchEnabled}
                  {sequenceLabels.position(previewIndex + 1, previewRows.length)}
                {:else}
                  {labels.rowPosition(previewRows[previewIndex]?.sourceRow ?? 0, parsed.rows.length)}
                {/if}
              </span>
              {#if sequence && !batchEnabled && previewPdfRow?.pdfSourcePage !== undefined}
                <span class="pdf-sequence-position" data-sequence-position>{sequenceLabels.position(previewIndex + 1, previewRows.length)}</span>
              {/if}
              <button onclick={() => stepPreview(1)} disabled={previewIndex >= previewRows.length - 1 || $printState !== "idle"} aria-label={sequence && !batchEnabled ? sequenceLabels.next : labels.rowNext}><ControlIcon name="right" /></button>
            </div>
          {/if}

          {#if pagedPdfOutput && !pdfOutputBlocked && !pdfCsvConflict && requestedBatch.rows.length > 0}
            <p class="pdf-output-summary" role="status" data-pdf-output-summary>
              {#if invalidCopies}
                {labels.checkCopies}
              {:else if batchEnabled && pdfCsvMode === "csv"}
                {labels.pdfCsvModeSummary(previewPdfRow?.pdfSourcePage ?? 0, previewRows.length, labelCount())}
              {:else}
                {labels.pdfPagesSummary(pdfOutputInfo.pages.length, copies, labelCount())}
              {/if}
              {#if previewPdfRow?.pdfSourcePage !== undefined}
                · {labels.pdfSourcePage(previewPdfRow.pdfSourcePage)}
              {/if}
              {#if pdfPreviewPage && !pdfPreviewPage.visibleBase}
                <span class="pdf-hidden-warning" role="status">{labels.pdfHiddenBase(pdfPreviewPage.sourcePage)}</span>
              {/if}
            </p>
          {/if}

          {#if pdfCsvSource && batchValid && !rangeIssue && !sequenceError && !invalidCopies && Number.isSafeInteger(labelCount())}
            <div class="field wide batch-summary" role="status">
              {labels.picker.summary(picking ? picked.size : previewScopeEnd - previewScopeStart + 1, requestedBatch.rows.length, labelCount())}
            </div>
          {/if}
          {#if needsColumnReview}
            <div class="validation">
              <span>{hasPendingColumns ? labels.reviewAmbiguousText : labels.setupCsvText}</span>
              <button class="btn ghost" onclick={reviewColumns}>{hasPendingColumns ? labels.reviewAmbiguousAction : labels.setupCsvAction}</button>
            </div>
          {/if}
          {#if pdfCsvSource && !batchValid}
            <div class="validation" role="alert">
              {#each requestedBatch.issues as issue}<span>{labels.batchIssue(issue)}</span>{/each}
            </div>
          {:else if pdfCsvSource && rangeIssue}
            <div class="validation"><span role="alert">{labels.batchRangeIssue(rangeIssue)}</span></div>
          {:else if multiple && quantityIssue}
            <div class="validation"><span role="alert">{labels.batchQuantityIssue(quantityIssue)}</span></div>
          {:else if pdfCsvSource && !sequenceError && !invalidCopies && batchValid && requestedBatch.rows.length === 0}
            <div class="validation"><span>{picking ? (picked.size ? labels.picker.zero : labels.picker.empty) : labels.batchZeroRows(previewScopeStart, previewScopeEnd)}</span></div>
          {:else if multiple && batchSubmitFailure}
            <div class="validation">
              {#if batchSubmitFailure.code === "invalid"}
                <span role="alert">{labels.batchInvalid}</span>
                {#each batchSubmitFailure.issues as issue}<span>{labels.batchIssue(issue)}</span>{/each}
              {:else if batchSubmitFailure.code === "range"}
                <span role="alert">{labels.batchRangeIssue(batchSubmitFailure.issue)}</span>
              {:else if batchSubmitFailure.code === "quantity"}
                <span role="alert">{labels.batchQuantityIssue(batchSubmitFailure.issue)}</span>
              {:else}
                <span role="alert">{labels.batchChanged}</span>
              {/if}
            </div>
          {/if}

          {#if missingFontFamilies.length > 0}
            <div class="font-warning">
              {labels.missingFonts(missingFontFamilies)}
            </div>
          {/if}
        </div>

        <div class="opts">
          <div class="field">
            <span class="lbl">{labels.copies}</span>
            <div class="stepper" role="group" aria-label={labels.copies}>
              <button
                type="button"
                tabindex="-1"
                aria-label={labels.decreaseCopies}
                disabled={copies <= MIN_PRINT_QUANTITY}
                {...stepButton(() => stepCopies(-1))}
              ><ControlIcon name="minus" /></button>
              <input id="pd-copies" class="stepper-value" type="number" inputmode="numeric"
                min={MIN_PRINT_QUANTITY} max={MAX_PRINT_QUANTITY} step="1"
                aria-label={labels.copies} aria-invalid={invalidCopies}
                aria-describedby={invalidCopies ? "pd-invalid-copies" : undefined}
                {@attach scrollPastNumber}
                bind:this={copiesInput}
                value={lastCopies}
                oninput={(event) => {
                  // Editing during after-connect preview requires confirmation,
                  // even when the first digit is the auto-print quantity 1.
                  autoPrintArmed = false;
                  copiesDraft = event.currentTarget.valueAsNumber;
                }}
                onchange={(event) => commitCopies(event.currentTarget)}
                onblur={(event) => commitCopies(event.currentTarget)}
                onkeydown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitCopies(event.currentTarget);
                  }
                }} />
              <button
                type="button"
                tabindex="-1"
                aria-label={labels.increaseCopies}
                disabled={copies >= MAX_PRINT_QUANTITY}
                {...stepButton(() => stepCopies(1))}
              ><ControlIcon name="plus" /></button>
            </div>
            {#if invalidCopies}
              <div class="validation" id="pd-invalid-copies" role="alert">{labels.invalidCopies}</div>
            {/if}
          </div>

          <div class="field">
            <span class="lbl">{labels.density} <em>{labels.densityRange(densityRange.min, densityRange.max, densityRange.single)}</em></span>
            <div class="stepper density-stepper" role="group" aria-label={labels.density}>
              <button
                type="button"
                aria-label={labels.decreaseDensity}
                disabled={density <= densityRange.min}
                {...stepButton(() => stepDensity(-1), "density")}
              ><ControlIcon name="minus" /></button>
              <output
                id="pd-density"
                class="density-value"
                aria-label={labels.densityInputLabel(densityRange.min, densityRange.max)}
              >{density}</output>
              <button
                type="button"
                aria-label={labels.increaseDensity}
                disabled={density >= densityRange.max}
                {...stepButton(() => stepDensity(1), "density")}
              ><ControlIcon name="plus" /></button>
            </div>
          </div>

          <div class="field" class:wide={!speedApplies}>
            <label class="lbl" for="pd-label-type">{labels.labelType}</label>
            <select
              id="pd-label-type"
              class="mode-select"
              value={String(labelType)}
              aria-label={labels.labelType}
              onchange={(event) => manualStock = Number(event.currentTarget.value) as LabelTypeCode}
            >
              {#each LABEL_TYPES as type (type)}
                <option value={String(type)}>
                  {#if $printerMeta?.paperTypes.includes(type)}✔ {/if}{labels.labelTypes[type]}
                </option>
              {/each}
            </select>
          </div>

          {#if speedApplies}
            <div class="field">
              <label class="lbl" for="pd-speed">{labels.speed}</label>
              <select
                id="pd-speed"
                class="mode-select"
                value={String(speed)}
                aria-label={labels.speed}
                onchange={(event) => speed = normalizePrintSpeed(Number(event.currentTarget.value))}
              >
                <option value="0">{labels.speedLow}</option>
                <option value="1">{labels.speedNormal}</option>
              </select>
            </div>
          {/if}

          {#if sequence && pdfCsvSource && !sequenceError && batchValid && !rangeIssue && !invalidCopies}
            <p class="sequence-source">{sequenceLabels.csv(requestedBatch.rows.length)}</p>
          {/if}
          {#if pdfCsvSource}
            <div class="field wide">
              <span class="lbl">{labels.batchScope}</span>
              <div class="seg" role="group" aria-label={labels.batchScope}>
                <button disabled={$printState !== "idle"} aria-pressed={printScope === "all"} class:on={printScope === "all"} onclick={() => (printScope = "all")}>{labels.batchAllRows}</button>
                <button disabled={$printState !== "idle"} aria-pressed={picking} class:on={picking} onclick={() => (printScope = "picked")}>{labels.picker.title}</button>
                <button disabled={$printState !== "idle"} aria-pressed={printScope === "range"} class:on={printScope === "range"} onclick={() => (printScope = "range")}>{labels.batchRowRange}</button>
              </div>
            </div>

            {#if picking && canSelectBatchRows(parsed)}
              <div class="field wide row-picker">
                {#key csvText}
                  <BatchRowPicker data={parsed} labels={labels.picker} {picked} disabled={$printState !== "idle"}
                    currentRow={previewReady && !previewPending && !previewStale && !previewError
                      ? previewRows[previewIndex]?.sourceRow : undefined}
                    onPick={rows => { picked = rows; selectedSourceRow = 1; }} />
                {/key}
              </div>
            {:else if printScope === "range"}
              <div class="field wide range-fields">
                <div>
                  <label for="pd-rangeStart">{labels.batchFromRow}</label>
                  <NumberField locale={interfaceLocale}>
                    <input id="pd-rangeStart" type="number" min="1" max={parsed.rows.length} bind:value={rangeStart} />
                  </NumberField>
                </div>
                <div>
                  <label for="pd-rangeEnd">{labels.batchToRow}</label>
                  <NumberField locale={interfaceLocale}>
                    <input id="pd-rangeEnd" type="number" min={rangeStart} max={parsed.rows.length} bind:value={rangeEnd} />
                  </NumberField>
                </div>
              </div>
            {/if}
          {/if}

          <div class="field wide offset-group">
            <span class="offset-title">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="2" />
                <path d="M12 2v4m0 12v4M2 12h4m12 0h4" stroke-linecap="round" />
              </svg>
              {labels.offset}
            </span>
            <div class="range-fields offset-fields">
              <div><label for="pd-offset-x">{labels.offsetAxis("x")} · {labels.offsetUnit}</label>
                <NumberField locale={interfaceLocale} increment={0.5}>
                  <input
                    id="pd-offset-x"
                    aria-label={labels.offsetAxisLabel("x")}
                    type="number"
                    step="any"
                    value={formatOffsetMillimetres(tempOffset.x, labelProps.dpmm)}
                    bind:this={tempOffsetXInput}
                    onfocus={(e) => {
                      if (open && dialogDocumentMatches()) tempOffsetRestored.delete(e.currentTarget);
                    }}
                    oninput={(e) => onTempOffsetInput(e.currentTarget)}
                    onchange={(e) => commitTempOffsetAxis("x", e.currentTarget)}
                    onblur={(e) => commitTempOffsetAxis("x", e.currentTarget)}
                    onkeydown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitTempOffsetAxis("x", e.currentTarget);
                      }
                    }}
                  />
                </NumberField>
              </div>
              <div><label for="pd-offset-y">{labels.offsetAxis("y")} · {labels.offsetUnit}</label>
                <NumberField locale={interfaceLocale} increment={0.5}>
                  <input
                    id="pd-offset-y"
                    aria-label={labels.offsetAxisLabel("y")}
                    type="number"
                    step="any"
                    value={formatOffsetMillimetres(tempOffset.y, labelProps.dpmm)}
                    bind:this={tempOffsetYInput}
                    onfocus={(e) => {
                      if (open && dialogDocumentMatches()) tempOffsetRestored.delete(e.currentTarget);
                    }}
                    oninput={(e) => onTempOffsetInput(e.currentTarget)}
                    onchange={(e) => commitTempOffsetAxis("y", e.currentTarget)}
                    onblur={(e) => commitTempOffsetAxis("y", e.currentTarget)}
                    onkeydown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitTempOffsetAxis("y", e.currentTarget);
                      }
                    }}
                  />
                </NumberField>
              </div>
            </div>
            <label class="offset-save">
              <input
                type="checkbox"
                checked={saveOffsetWithLabel}
                onchange={(e) => {
                  if (!open || !dialogDocumentMatches()) {
                    e.currentTarget.checked = false;
                    return;
                  }
                  if (e.currentTarget.checked && tempOffsetError !== null) {
                    e.currentTarget.checked = false;
                    return;
                  }
                  setSaveOffsetWithLabel(e.currentTarget.checked);
                }}
              />
              <span>{labels.offsetSaveWithLabel}</span>
            </label>
            {#if tempOffsetErrorText}
              <div class="validation"><span role="alert">{tempOffsetErrorText}</span></div>
            {/if}
          </div>

          <div class="field wide groups">
            <button type="button" class="group-head" aria-controls="pd-prepress" aria-expanded={prepressOpen}
              onclick={event => toggleGroup(event.currentTarget, "prepress")}>
              <ControlIcon name="image" />
              {labels.dithering}
              <span class="summary" class:attention={postProcessInvert || postProcessMirror}>{prepressSummary}</span>
              <ControlIcon name={prepressOpen ? "up" : "down"} size={16} />
            </button>
            <div class="group-body" id="pd-prepress" hidden={!prepressOpen}>
              <div class="field wide">
                <label class="lbl" for="pd-post-process">{labels.processingMode}</label>
                <select
                  id="pd-post-process"
                  class="mode-select"
                  value={printPostProcess}
                  aria-label={labels.processingMode}
                  onchange={(event) => {
                    const value = event.currentTarget.value;
                    if (isPostProcessType(value)) postProcessState = { ...defaultPostProcessSelection(), postProcess: value };
                  }}
                >
                  {#each POST_PROCESS_GROUPS as group (group.id)}
                    <optgroup label={labels.modeGroups[group.id]}>
                      {#each group.modes as mode (mode)}
                        <option
                          value={mode}
                          disabled={mode === "threshold_rb" && !doubleColorSupported}
                        >{labels.modes[mode]}</option>
                      {/each}
                    </optgroup>
                  {/each}
                </select>
                <div class="dither-toggles">
                  <button
                    type="button"
                    class="btn ghost"
                    class:on={postProcessInvert}
                    aria-pressed={postProcessInvert}
                    aria-label={`${labels.invert}: ${postProcessInvert ? labels.on : labels.off}`}
                    onclick={() => (postProcessInvert = !postProcessInvert)}
                  >{labels.invert}: {postProcessInvert ? labels.on : labels.off}</button>
                  <button
                    type="button"
                    class="btn ghost"
                    class:on={postProcessMirror}
                    aria-pressed={postProcessMirror}
                    aria-label={`${mirrorLabel}: ${postProcessMirror ? labels.on : labels.off}`}
                    onclick={() => (postProcessMirror = !postProcessMirror)}
                  >{mirrorLabel}: {postProcessMirror ? labels.on : labels.off}</button>
                </div>
              </div>

              {#if thresholdApplies}
                <div class="field wide">
                  <label class="lbl" for="pd-threshold">{labels.threshold} <em>{thresholdValue}</em></label>
                  <input
                    id="pd-threshold"
                    type="range"
                    min="1"
                    max="255"
                    step={Number.isInteger(thresholdValue) ? 1 : "any"}
                    value={thresholdValue}
                    aria-label={labels.threshold}
                    aria-valuetext={String(thresholdValue)}
                    oninput={(event) => setThresholdFromInput("threshold", event.currentTarget.value)}
                  />
                </div>
              {/if}

              {#if doubleColorApplies}
                <div class="field wide">
                  <label class="lbl" for="pd-threshold-red">{labels.thresholdRed} <em>{thresholdRed}</em></label>
                  <input
                    id="pd-threshold-red"
                    type="range"
                    min="1"
                    max="255"
                    step={Number.isInteger(thresholdRed) ? 1 : "any"}
                    value={thresholdRed}
                    aria-label={labels.thresholdRed}
                    aria-valuetext={String(thresholdRed)}
                    oninput={(event) => setThresholdFromInput("thresholdRed", event.currentTarget.value)}
                  />
                </div>
              {/if}

              {#if diffusionAdjustable}
                <div class="field wide">
                  <label class="lbl" for="pd-strength">{labels.strength} <em>{formatStrength(strengthValue)}</em></label>
                  <input
                    id="pd-strength"
                    type="range"
                    min="0"
                    max="1.5"
                    step={strengthStep(strengthValue)}
                    value={strengthValue}
                    aria-label={labels.strength}
                    aria-valuetext={formatStrength(strengthValue)}
                    oninput={(event) => setStrengthFromInput(event.currentTarget.value)}
                  />
                  <div class="dither-toggles">
                    <button
                      type="button"
                      class="btn ghost"
                      class:on={serpentine}
                      aria-pressed={serpentine}
                      aria-label={`${labels.serpentine}: ${serpentine ? labels.on : labels.off}`}
                      onclick={() => serpentine = !serpentine}
                    >{labels.serpentine}: {serpentine ? labels.on : labels.off}</button>
                  </div>
                </div>
              {/if}

              {#if screentoneApplies}
                <div class="field wide">
                  <label class="lbl" for="pd-screentone-dot-size">{labels.dotSize} <em>{formatScreentoneValue(screentoneDotSize)}</em></label>
                  <input
                    id="pd-screentone-dot-size"
                    type="range"
                    min="1"
                    max="20"
                    step={screentoneStep(screentoneDotSize)}
                    value={screentoneDotSize}
                    aria-label={labels.dotSize}
                    aria-valuetext={formatScreentoneValue(screentoneDotSize)}
                    oninput={(event) => setScreentoneFromInput("screentoneDotSize", event.currentTarget.value)}
                  />
                </div>
                <div class="field wide">
                  <label class="lbl" for="pd-screentone-angle">{labels.angle} <em>{formatScreentoneValue(screentoneAngle)}°</em></label>
                  <input
                    id="pd-screentone-angle"
                    type="range"
                    min="0"
                    max="90"
                    step={screentoneStep(screentoneAngle)}
                    value={screentoneAngle}
                    aria-label={labels.angle}
                    aria-valuetext={`${formatScreentoneValue(screentoneAngle)}°`}
                    oninput={(event) => setScreentoneFromInput("screentoneAngle", event.currentTarget.value)}
                  />
                </div>
              {/if}

              {#if screentoneApplies || grayscaleApplies}
                <div class="field wide">
                  <label class="lbl" for="pd-contrast">{labels.contrast} <em>{formatContrastValue(contrastValue)}</em></label>
                  <input
                    id="pd-contrast"
                    type="range"
                    min="0"
                    max="127"
                    step={contrastStep(contrastValue)}
                    value={contrastValue}
                    aria-label={labels.contrast}
                    aria-valuetext={formatContrastValue(contrastValue)}
                    oninput={(event) => setContrastFromInput("contrast", event.currentTarget.value)}
                  />
                </div>
              {/if}

              {#if grayscaleApplies}
                <div class="field wide">
                  <label class="lbl" for="pd-brightness">{labels.brightness} <em>{formatContrastValue(brightnessValue)}</em></label>
                  <input
                    id="pd-brightness"
                    type="range"
                    min="0"
                    max="255"
                    step={contrastStep(brightnessValue)}
                    value={brightnessValue}
                    aria-label={labels.brightness}
                    aria-valuetext={formatContrastValue(brightnessValue)}
                    oninput={(event) => setContrastFromInput("brightness", event.currentTarget.value)}
                  />
                </div>
              {/if}
            </div>
            {#if postProcessAutoFallback}
              <p class="validation" role="status">{labels.colorFallback}</p>
            {/if}
            <button type="button" class="group-head" aria-controls="pd-compatibility" aria-expanded={compatibilityOpen}
              onclick={event => toggleGroup(event.currentTarget, "compatibility")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M6 8V3h12v5M6 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6zM17 11h1" />
              </svg>
              {labels.compatibility}
              <span class="summary" class:manual={manualTask !== undefined}>{routeSource} · {targetTask}</span>
              <ControlIcon name={compatibilityOpen ? "up" : "down"} size={16} />
            </button>
            <div class="group-body" id="pd-compatibility" hidden={!compatibilityOpen}>
              <div class="field wide">
                <label class="lbl" for="pd-print-task">{labels.taskType}</label>
                <select id="pd-print-task" class="mode-select" value={manualTask ?? "auto"}
                  aria-label={labels.taskType}
                  onchange={(event) => {
                    const value = event.currentTarget.value;
                    manualTask = isPrintTaskName(value) ? value : undefined;
                  }}>
                  <option value="auto">{labels.autoDetection(detectedPrintTaskName, DEFAULT_PRINT_TASK_NAME)}</option>
                  {#each PRINT_TASK_NAMES as name (name)}
                    <option value={name}>{name}</option>
                  {/each}
                </select>
                <p class="offset-note">{labels.compatibilityHelp}</p>
              </div>
            </div>
          </div>
        </div>

        {#if currentCodeError && currentCodeError !== previewError}
          <div class="error" role="alert">{currentCodeError}</div>
        {:else if unsentResult}
          <div class="error" role="alert"><span><strong>{labels.unsent}</strong> · {unsentResult}</span></div>
        {/if}
        {#if (notice || receiptError) && $printState === "idle"}
          <strong class="last-job">{labels.lastJob}</strong>
        {/if}
        {#if notice}<div role="status">{cancellation ? labels.cancellation(cancellation) : notice}</div>{/if}
        {#if receiptError}<div class="error">{receiptError}</div>{/if}
      </div>

      <div class="dlg-foot">
        <span class="eta">
          {#if $printState === "printing" && multiple}
            {labels.batchCurrentRow($printCurrentRow, $printProgress, $printCurrentSourcePage)}
          {:else}
            {footerPrinter} {$connectionState === "connected" ? "·" : "-"} {pageDimensions}
            {#if !invalidCopies}<b>· {labels.labelCount(labelCount())}</b>{/if}
          {/if}
        </span>
        <div class="foot-btns">
          <button class="btn ghost" onclick={onCancel}>{$printState === "idle" ? labels.cancel : labels.cancelBusy}</button>
          <button class="btn primary" onclick={onPrint} disabled={submissionBlocked || invalidCopies || needsColumnReview || $printState !== "idle" || $connectionState !== "connected" || batchBlocked() || batchSubmitFailure !== null || previewError !== "" || currentCodeError !== "" || tempOffsetError !== null || !previewReady || previewPending || previewStale}>
            {#if $printSendProgress !== null}
              {labels.sendingProgress($printSendProgress)}
            {:else if $printState === "sending"}
              {labels.sending}
            {:else if $printState === "printing"}
              {labels.printing($printProgress)}
            {:else if $connectionState !== "connected"}
              {labels.noPrinter}
            {:else if invalidCopies}
              {labels.checkCopies}
            {:else if sequenceError}
              {sequenceLabels.blocked}
            {:else if picking && noPreviewRows}
              {labels.printLabelCount(0)}
            {:else if previewError || currentCodeError}
              {zh ? "无法打印" : "Cannot print"}
            {:else if !previewReady || previewPending || previewStale}
              {labels.updatingPreview}
            {:else}
              {labels.printLabelCount(labelCount())}
            {/if}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .resolution-panel { overflow-wrap: anywhere; }
  .head-notice details { margin: 4px 0 8px; font-size: 12px; line-height: 1.5; }
  .head-notice summary { cursor: pointer; color: var(--i7-selected-text); }
  .head-notice details p { margin: 4px 0; }
  .resolution-panel button { white-space: normal; margin: 3px 0; max-width: 100%; }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--i7-backdrop);
  }

  .dialog {
    width: min(828px, calc(100vw - 32px));
    max-height: min(820px, calc(100dvh - 36px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    box-shadow: none;
  }

  .dlg-head,
  .dlg-foot {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    background: var(--paper);
  }

  .dlg-head { border-bottom: 1.5px solid var(--ink); }
  .dlg-foot { flex-wrap: wrap; gap: 10px; border-top: 1px solid var(--line); }

  .dlg-head b {
    font-size: 14px;
    text-transform: uppercase;
    letter-spacing: 1px;
  }

  /* The preview stays visible as the long, device-dependent settings scroll.
     Cancellation and send failures have their own full-width space above the footer. */
  .dlg-body {
    display: grid;
    grid-template-columns: minmax(0, 0.9fr) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
    overflow: auto;
  }
  .preview-pane, .opts {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    padding: 18px;
    scrollbar-width: thin;
    scroll-padding-block: 10px;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
  }
  .last-job {
    grid-column: 1 / -1;
    margin: 0 16px 4px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    color: var(--i7-text-2);
    font-size: 12px;
  }
  .dlg-body > :is(.error, [role="status"]) {
    grid-column: 1 / -1;
    margin: 0 16px 8px;
    padding: 8px 10px;
    max-height: 18dvh;
    overflow: auto;
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  .dlg-body > [role="status"] { background: var(--i7-info-bg); color: var(--i7-text-2); }
  .preview-pane .hint { margin: 8px 0; line-height: 1.5; font-size: 12px; }
  .preview-pane > .hint.warn { margin: 0 0 10px; }
  .resolution-panel .hint:first-child { font-weight: 600; font-size: 13px; }
  .preview-pane .warn, .head-warning { padding: 8px 10px; border-radius: var(--r-s); background: var(--i7-warning-bg); }
  .preview-pane [role="alert"] { background: var(--i7-danger-bg); padding: 8px 10px; }
  .preview-strip :global(.feed-direction span) { color: var(--i7-text-2); }
  .offset-group { border-top: 1px solid var(--line); padding-top: 14px; }
  .preview-pane .batch-summary { margin-top: 10px; }
  .opts .field { min-width: 0; }
  .opts .dither-toggles .btn {
    font-size: 12px;
    min-height: 29px;
    font-weight: 550;
    white-space: normal;
    overflow-wrap: anywhere;
    border-radius: var(--i7-radius-field);
  }
  .opts .dither-toggles { flex-wrap: wrap; }
  .preview-pane .row-nav { margin: 10px 0; flex-wrap: wrap; gap: 8px; }
  .preview-pane .row-nav span { font: 600 12px/1.4 var(--font-ui); min-width: 0; }
  .preview-pane .row-nav button { width: 32px; height: 30px; }
  .preview-pane .row-nav span:first-of-type { color: var(--i7-selected-text); }
  .dlg-foot { max-height: 32dvh; overflow: auto; }
  @media (max-width: 768px) {
    .dialog { width: min(480px, calc(100vw - 20px)); max-height: calc(100dvh - 20px); }
    .dlg-body { display: block; }
    .preview-pane, .opts { overflow: visible; padding: 12px; }
    .preview-pane { padding-bottom: 0; }
    .foot-btns button.btn { white-space: normal; padding-inline: 12px; }
  }

  .preview-updating {
    margin: 6px 0 0;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 12px;
  }

  .head-warning {
    margin: 0 0 12px;
    padding: 8px 10px;
    border: 1.5px solid color-mix(in srgb, var(--red-2) 45%, transparent);
    border-radius: 4px;
    background: color-mix(in srgb, var(--red-2) 8%, transparent);
    color: var(--red-2);
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 1.45;
  }

  .preview-strip {
    isolation: isolate;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: 0;
    gap: 12px;
    margin: 0 0 12px;
    padding: 18px 16px;
    background: var(--i7-preview-bg);
    border: 1px solid var(--i7-preview-edge);
    border-radius: 11px;
  }

  .pdf-csv-mode {
    margin-top: 2px;
  }
  .pdf-output-summary {
    margin: 0;
    padding: 7px 9px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
    color: var(--ink);
    font-size: 12px;
    line-height: 1.45;
  }
  .pdf-hidden-warning {
    display: block;
    color: var(--red);
  }
  .row-nav .pdf-sequence-position {
    padding: 0 4px;
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--ink-2);
  }
  .preview-info {
    align-self: stretch;
    text-align: center;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 1.4;
  }

  .preview-info.with-artwork {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    text-align: left;
    font-size: 11px;
  }
  .preview-caption { min-width: 0; }

  .preview-sheet {
    position: relative;
    max-width: 100%;
  }
  .preview-artwork, .preview-blank {
    position: absolute;
    inset: 1px;
    width: calc(100% - 2px);
    height: calc(100% - 2px);
    pointer-events: none;
  }
  .artwork-toggle {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    max-width: 55%;
    gap: 4px;
    min-height: 20px;
    cursor: pointer;
  }
  .artwork-toggle input {
    flex: none;
    width: 11px;
    height: 11px;
    margin: 0;
    --i7-accent: color-mix(in srgb, var(--ink-2) 76%, var(--i7-preview-bg));
    accent-color: var(--i7-accent);
  }
  .label-prev {
    display: block;
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: clamp(125px, 30dvh, 280px);
    background: #fff;
    border: 1px solid var(--line-2);
    border-radius: 0;
    image-rendering: auto;
  }
  .preprinted .label-prev {
    position: relative;
    background: transparent;
    border-color: transparent;
    /* White raster pixels reveal the paper or, outside it, the preview pane. */
    mix-blend-mode: multiply;
  }

  /* Keep the current warning, rejected image and previous receipt distinct
     when both need to be visible above a short desktop footer. */
  @media (min-width: 769px) and (max-height: 640px) {
    .dlg-body:has(.last-job) .preview-pane > .hint.warn ~ .preview-strip {
      padding-block: 8px;
      gap: 6px;
    }
    .dlg-body:has(.last-job) .preview-pane > .hint.warn ~ .preview-strip .label-prev {
      max-height: 26dvh;
    }
  }

  .sequence-source { grid-column: 1 / -1; margin: 4px 0; font-size: 12px; color: var(--ink-2); }
  .row-nav {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    margin: -7px 0 13px;
  }

  .row-nav span {
    min-width: 110px;
    text-align: center;
    color: var(--ink-2);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
  }

  /* Narrow screens: keep both side buttons fixed, let the page and sequence
     text share the remaining width and wrap instead of overflowing. */
  @media (max-width: 420px) {
    .row-nav {
      gap: 8px;
    }

    .row-nav span {
      flex: 1 1 0;
      min-width: 0;
      overflow-wrap: anywhere;
      line-height: 1.35;
    }
  }

  .row-nav button,
  .stepper button {
    display: grid;
    place-items: center;
    padding: 0;
  }

  .row-nav button {
    flex: none;
    width: 28px;
    height: 24px;
    color: var(--ink-2);
    background: var(--raised);
    border: 1px solid var(--line-2);
    border-radius: 3px;
    cursor: pointer;
  }

  .row-nav button:disabled { opacity: 0.35; cursor: default; }

  .opts {
    display: grid;
    align-content: start;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    background: var(--i7-white);
  }

  .field.wide { grid-column: 1 / -1; }
  .row-picker { min-width: 0; }
  .batch-summary {
    padding: 9px 10px;
    font: 600 13px/1.45 var(--font-ui);
    color: var(--i7-selected-text);
    background: var(--i7-info-bg);
    border-radius: var(--r-s);
  }

  .lbl {
    display: block;
    margin-bottom: 5px;
    color: var(--ink-2);
    font-size: 13px;
    line-height: 1.4;
    font-weight: 600;
  }

  .lbl em {
    float: right;
    color: var(--ink-3);
    font-family: var(--font-ui);
    font-style: normal;
  }

  .seg {
    display: flex;
    overflow: hidden;
  }

  .stepper {
    display: flex;
    overflow: hidden;
    background: var(--i7-value-bg);
    border: 1px solid var(--i7-input-border);
    border-radius: var(--i7-radius-field);
  }

  .stepper button {
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
    width: 30px;
    height: 30px;
    color: var(--i7-text-2);
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .stepper button:hover:enabled { background: var(--i7-hover); color: var(--i7-selected-text); }
  .stepper button:active:enabled { background: var(--i7-open-bg); }
  .stepper button:focus-visible, .stepper input:focus-visible {
    outline: 2px solid var(--i7-focus);
    outline-offset: -2px;
  }
  .stepper input[aria-invalid="true"] {
    color: var(--i7-danger);
    background: var(--i7-danger-bg);
    border-color: var(--i7-danger);
  }

  .stepper input,
  .stepper .density-value {
    flex: 1;
    min-width: 0;
    padding: 0;
    color: var(--i7-text);
    background: transparent;
    border: 0;
    border-left: 1px solid var(--i7-divider);
    border-right: 1px solid var(--i7-divider);
    font-family: var(--font-mono);
    font-size: 13px;
    text-align: center;
  }

  .stepper input { appearance: textfield; }

  .stepper .density-value {
    display: grid;
    place-items: center;
    user-select: none;
    cursor: default;
  }

  .stepper input::-webkit-inner-spin-button,
  .stepper input::-webkit-outer-spin-button {
    margin: 0;
    appearance: none;
  }

  .stepper button:disabled {
    cursor: default;
    background: var(--i7-radio-track);
    color: var(--i7-text-disabled);
  }

  .seg button {
    flex: 1;
    padding: 7px 4px;
    min-width: 0;
    min-height: 32px;
    color: var(--ink-2);
    background: var(--raised);
    border: 0;
    border-right: 1px solid var(--line);
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .seg button:last-child { border-right: 0; }
  .seg button.on { color: var(--paper); background: var(--ink); }

  .mode-select {
    width: 100%;
    padding: 7px 8px;
    color: var(--ink);
    background: var(--paper);
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    font-family: var(--font-ui);
    font-size: 12px;
  }

  .dither-toggles {
    display: flex;
    gap: 6px;
    justify-content: flex-start;
    margin-top: 10px;
  }

  .dither-toggles .btn {
    padding: 4px 9px;
    font-size: 12px;
  }

  .dither-toggles .btn.on {
    color: var(--paper);
    background: var(--ink);
    border-color: var(--ink);
  }

  input[type="range"] { width: 100%; accent-color: var(--ink); }

  .range-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  .offset-title, .group-head {
    display: flex;
    align-items: center;
    gap: 10px;
    font: 600 13.5px/1.4 var(--font-ui);
    color: var(--i7-text);
  }
  .offset-title { margin-bottom: 10px; }
  .group-head {
    width: 100%;
    min-height: 49px;
    padding: 10px 1px;
    background: transparent;
    border: 0;
    border-top: 1px solid var(--line);
    text-align: left;
    cursor: pointer;
  }
  .group-head :global(svg), .offset-title svg { flex: none; }
  .group-head:hover { background: var(--i7-hover); }
  .group-head:hover, .group-head[aria-expanded="true"] { color: var(--i7-selected-text); }
  .group-head:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: -2px; }
  .summary {
    min-width: 0;
    max-width: 56%;
    margin-left: auto;
    text-align: right;
    font: 500 12px/1.5 var(--font-ui);
    color: var(--i7-text-2);
  }
  .summary.manual { color: var(--i7-selected-text); }
  .summary.attention { color: var(--i7-warning); font-weight: 600; }
  .group-body:not([hidden]) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: 0 1px 14px;
    gap: 12px;
  }
  .group-body .field + .field { border-top: 1px solid var(--line); padding-top: 9px; }
  .group-body .lbl { font-size: 12px; }
  .group-body .lbl em { color: var(--i7-selected-text); }

  .offset-note {
    line-height: 1.45;
    margin: 6px 0 0;
    color: var(--ink-3);
    font-size: 12px;
  }

  .range-fields > div {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    color: var(--ink-2);
    font-size: 12px;
    font-weight: 600;
  }

  .range-fields input {
    width: 100%;
    padding: 5px 6px;
    color: var(--ink);
    background: var(--paper);
    border: 1px solid var(--line-2);
    border-radius: 3px;
    font-family: var(--font-ui);
  }

  .offset-fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  .offset-save {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    min-width: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-2);
    cursor: pointer;
  }

  .offset-save input {
    flex: none;
    margin: 0;
  }

  .offset-save span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .validation,
  .error {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 12px;
    padding: 8px 10px;
    color: var(--i7-danger);
    background: var(--i7-danger-bg);
    border-radius: var(--r-s);
    line-height: 1.45;
    overflow-wrap: anywhere;
    font-family: var(--font-ui);
    font-size: 12px;
  }

  .font-warning {
    margin-top: 12px;
    padding: 8px 10px;
    color: var(--amber);
    background: rgba(199, 125, 10, 0.08);
    border: 1px solid var(--amber);
    border-radius: 4px;
    font-family: var(--font-ui);
    font-size: 12px;
    line-height: 1.4;
  }

  .eta {
    flex: 1 1 10rem;
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--ink-3);
    font-family: var(--font-ui);
    font-size: 12px;
  }

  .foot-btns { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-left: auto; }
  .foot-btns button { white-space: nowrap; }

  .btn {
    padding: 9px 18px;
    border: 1.5px solid var(--ink);
    border-radius: 4px;
    box-shadow: var(--shadow);
    font-family: var(--font-ui);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .btn.primary {
    color: var(--i7-white);
    background: var(--i7-primary);
    border-color: var(--i7-accent);
    letter-spacing: normal;
  }

  .btn.ghost {
    color: var(--ink-2);
    background: transparent;
    border-color: transparent;
    box-shadow: none;
  }

  .foot-btns { min-width: 0; }
  .foot-btns button.btn { max-width: 100%; overflow-wrap: anywhere; white-space: normal; }
  .eta b {
    display: inline-block;
    max-width: 100%;
    color: var(--ink);
    font-weight: 700;
  }

  .btn:disabled { opacity: 0.5; pointer-events: none; }
</style>
