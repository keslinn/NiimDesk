<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { stockDimensions } from "$/utils/preprint";
  import { propsPanelText } from "$/locale/props_panel";
  import { dragDialog } from "$/utils/dialog_drag";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { mountHeaderMenu } from "$/utils/header_menu";
  import { tick, untrack } from "svelte";
  import dayjs from "dayjs";
  import type { SavedLabelsSortMode } from "$/types";
  import { appConfig, setSavedLabelsSortMode } from "$/utils/app_config_store";
  import {
    DEFAULT_SAVED_LABELS_SORT_MODE,
    sortSavedLabels,
  } from "$/utils/library_sort";
  import {
    archiveSubjectText,
    libraryBackupText,
    type ArchiveSubject,
    type LibraryBackupFailure,
    type LibraryBackupResult,
    type LibraryNotice,
    type LibraryText,
  } from "$/locale/library";
  import {
    fileExportMessage,
    webSaveFailedMessage,
    type ExportSubject,
  } from "$/locale/file_export";
  import {
    beginWebSaveFile,
    type DesktopExportOutcome,
    type NativeExportOutcome,
    type WebSaveTarget,
  } from "$/utils/file_export";
  import {
    libraryImportProblemFrom,
    libraryProblemDetail,
    libraryProblemFrom,
    type LibraryProblem,
    type LibraryWarning,
  } from "$/utils/library_problems";
  import { LocalStoragePersistence, sameArchive, type ArchiveTarget, type DeleteLabelResult, type LoadedLabelTemplate } from "$/utils/persistence";
  import { FileUtils } from "$/utils/file_utils";
  import { notifyWebSaveFailed } from "$/utils/download_notice";
  import {
    focusRoving,
    gridColumns,
    gridStepIndex,
    isArrowKey,
    isPlainNavKey,
  } from "$/utils/roving_nav";

  export type LibraryImportResult = { kind: "paper" } | { kind: "list"; count: number };

  interface Props {
    open: boolean;
    launcher?: HTMLButtonElement;
    batchAvailable: boolean;
    batchRowCount: number;
    currentTitle: string;
    currentTitleIsAutomatic: boolean;
    embeddableFontCount: number;
    hasDefault: boolean;
    hasOutsidePaper?: boolean;
    labels: LibraryText;
    linkedArchive?: ArchiveTarget;
    archiveWarning?: string;
    archiveRevision?: number;
    documentIdentity?: number;
    blocked?: boolean;
    onConfirmDelete: (template: LoadedLabelTemplate) => Promise<boolean>;
    onDeleting?: (target: ArchiveTarget) => (result?: DeleteLabelResult, failure?: LibraryProblem) => void;
    onReadDefault: () => Promise<string | null>;
    onSetDefault: (
      includeCsv: boolean,
      includeFonts: boolean,
      confirmedRaw?: string,
    ) => boolean | void | Promise<boolean | void>;
    onRemoveDefault: () => boolean | void | Promise<boolean | void>;
    onLoad: (template: LoadedLabelTemplate) => boolean | void | Promise<boolean | void>;
    onBackup: (
      template: LoadedLabelTemplate,
    ) => LibraryBackupResult | null | Promise<LibraryBackupResult | null>;
    onExport: (
      includeCsv: boolean,
      includeFonts: boolean,
    ) => void | DesktopExportOutcome | Promise<void | DesktopExportOutcome>;
    onExportPng: () => void | DesktopExportOutcome | Promise<void | DesktopExportOutcome>;
    onCopyLink: (
      includeCsv: boolean,
      includeFonts: boolean,
      isActive: () => boolean,
    ) => Promise<
      | { status: "copied" }
      | { status: "cancelled" }
      | { status: "superseded" }
      | { status: "failed"; problem: LibraryProblem }
    >;
    onImport: () => void | Promise<LibraryImportResult | void>;
  }

  let {
    open = $bindable(),
    launcher,
    batchAvailable,
    batchRowCount,
    currentTitle,
    currentTitleIsAutomatic,
    embeddableFontCount,
    hasDefault,
    hasOutsidePaper = false,
    labels,
    linkedArchive,
    archiveWarning,
    archiveRevision = 0,
    documentIdentity = 0,
    blocked = false,
    onConfirmDelete,
    onDeleting,
    onReadDefault,
    onSetDefault,
    onRemoveDefault,
    onLoad,
    onBackup,
    onExport,
    onExportPng,
    onCopyLink,
    onImport,
  }: Props = $props();

  type DialogError =
    | { kind: "backup"; failure: LibraryBackupFailure }
    | { kind: "problem"; problem: LibraryProblem; deleted?: boolean }
    | { kind: "native-export"; outcome: NativeExportOutcome; subject: ExportSubject }
    | { kind: "web-export"; detail: string; subject: ExportSubject };

  type NativeExportNotice = { outcome: NativeExportOutcome; subject: ExportSubject };
  type WebSaveFailureNotice = { detail: string; subject: ExportSubject };
  /** A completed browser download of the whole library. The count and skipped
   *  number are the actual stored records read for this export. */
  type ExportAllNotice = { count: number; skipped: number } | { empty: true; skipped: number };

  // Keep the saved thumbnail visible until its replacement is ready. Queue
  // only visible cards so opening a large library never loads every scene.
  let previewQueue = Promise.resolve();
  function sharpenCard(node: HTMLImageElement, template: LoadedLabelTemplate) {
    if (typeof IntersectionObserver === "undefined") return;
    let visible = false;
    let queued = false;
    const observer = new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting;
      if (!visible || queued) return;
      queued = true;
      previewQueue = previewQueue.then(async () => {
        if (!visible) { queued = false; return; }
        observer.disconnect();
        try {
          const { canvas, label, fonts, preprintPng } = template;
          const src = await FileUtils.libraryThumbnail($state.snapshot({ canvas, label, fonts, preprintPng }));
          if (src && visible) {
            node.src = src;
            node.hidden = false;
          }
        } catch {
          // A damaged resource must not prevent opening the saved label.
        }
      });
    });
    observer.observe(node);
    return { destroy() { visible = false; observer.disconnect(); } };
  }

  let cards = $state<LoadedLabelTemplate[]>([]);
  const cardKey = (tpl: LoadedLabelTemplate): string => tpl.id ?? `timestamp:${tpl.timestamp}`;
  let currentCardKey = $state<string | null>(null);
  let lastCardIndex = $state(0);
  const currentCardIndex = $derived(
    cards.findIndex(card => currentCardKey !== null && cardKey(card) === currentCardKey),
  );
  const ensureCurrentCard = (): number => {
    if (cards.length === 0) {
      currentCardKey = null;
      lastCardIndex = 0;
      return -1;
    }
    const found = currentCardKey === null
      ? -1
      : cards.findIndex(card => cardKey(card) === currentCardKey);
    if (found >= 0) {
      lastCardIndex = found;
      return found;
    }
    const index = Math.min(Math.max(0, lastCardIndex), cards.length - 1);
    currentCardKey = cardKey(cards[index]);
    lastCardIndex = index;
    return index;
  };
  const focusCard = (tpl: LoadedLabelTemplate) => {
    const key = cardKey(tpl);
    const index = cards.findIndex(card => cardKey(card) === key);
    if (index < 0) return;
    currentCardKey = key;
    lastCardIndex = index;
  };
  const cardFallbackColumns = (): number => {
    const width = typeof window !== "undefined" ? window.innerWidth : 1000;
    if (width <= 390) return 1;
    if (width <= 610) return 2;
    return 3;
  };
  let sortOverride = $state<SavedLabelsSortMode | null>(null);
  let sortStorageFailed = $state(false);
  const sortMode = $derived(
    sortOverride ?? $appConfig.savedLabelsSortMode ?? DEFAULT_SAVED_LABELS_SORT_MODE,
  );
  let error = $state<DialogError | null>(null);
  let exportNotice = $state<NativeExportNotice | null>(null);
  let nativePngError = $state<NativeExportNotice | null>(null);
  let webPngError = $state<WebSaveFailureNotice | null>(null);
  let jsonBusy = $state(false);
  let backupBusy = $state(false);
  let importResult = $state<LibraryImportResult>();
  let importAttempt = 0;
  let exportAllNotice = $state<ExportAllNotice | null>(null);
  let exportAllBusy = $state(false);
  let deleting = $state(false);
  // A result from an earlier opening must not replace feedback from this one.
  let reopenedDeleteError = $state.raw<
    | { phase: "delete"; subject: ArchiveSubject; problem: LibraryProblem }
    | { phase: "refresh"; subject?: ArchiveSubject; problem: LibraryProblem }
  >();
  let pendingDeleteRefresh: { subject: ArchiveSubject; generation: number; identity: number } | undefined;
  let previousRevision = untrack(() => archiveRevision);
  $effect(() => {
    if (archiveRevision === previousRevision) return;
    previousRevision = archiveRevision;
    // A pending top-bar save may have completed while the library was open.
    if (untrack(() => open)) void refresh(true);
  });
  let usedSpace = $state<number | null>(null);
  let usedSpaceLoaded = $state(false);

  const clearListNotices = () => {
    importResult = undefined;
    exportAllNotice = null;
  };

  const showError = (problem: LibraryProblem) => {
    error = { kind: "problem", problem };
    exportNotice = null;
    nativePngError = null;
    webPngError = null;
    clearListNotices();
  };
  const caughtProblem = (
    caught: unknown,
    fallback: (detail: string) => LibraryProblem,
  ): LibraryProblem => libraryProblemFrom(caught) ?? fallback(libraryProblemDetail(caught));

  const exportMessage = (notice: NativeExportNotice): string =>
    fileExportMessage(
      labels.lang === "zh-CN" ? "zh_cn" : "en",
      notice.outcome,
      notice.subject,
    );

  const webExportMessage = (notice: WebSaveFailureNotice): string =>
    webSaveFailedMessage(
      labels.lang === "zh-CN" ? "zh_cn" : "en",
      notice.subject,
      notice.detail,
    );

  const documentSubject = (kind: "label-json" | "label-png"): ExportSubject => ({
    kind,
    title: currentTitleIsAutomatic || currentTitle.trim() === "" ? undefined : currentTitle.trim(),
  });

  const backupSubject = (template: LoadedLabelTemplate): ExportSubject => ({
    kind: "library-backup",
    title: template.title?.trim() || undefined,
  });

  const reportLateWebSave = (
    outcome: DesktopExportOutcome | void,
    subject: ExportSubject,
  ) => {
    if (outcome?.status === "save-failed") {
      notifyWebSaveFailed(subject, outcome.detail);
    }
  };

  /**
   * Accepted browser downloads keep their previous UI (no new notice). A
   * native result only updates the window after the awaited write/share call;
   * cancellation and opening the sheet are notices, concrete failures are
   * alerts.
   */
  const reportExport = (
    outcome: DesktopExportOutcome | void,
    subject: ExportSubject,
    png = false,
  ): void => {
    if (
      !outcome ||
      outcome.status === "downloaded" ||
      outcome.status === "saved" ||
      outcome.status === "save-cancelled"
    ) return;
    if (outcome.status === "save-failed") {
      const failure: WebSaveFailureNotice = { detail: outcome.detail, subject };
      if (png) webPngError = failure;
      else error = { kind: "web-export", ...failure };
      return;
    }
    const notice: NativeExportNotice = { outcome, subject };
    if (outcome.status === "shared" || outcome.status === "cancelled") {
      exportNotice = notice;
      return;
    }
    if (png) nativePngError = notice;
    else error = { kind: "native-export", ...notice };
  };
  let defaultNotice = $state<LibraryNotice | "">("");
  let defaultBusy = $state(false);
  let migrationWarnings = $state<LibraryWarning[]>([]);
  let storageWarning = $state<LibraryWarning | null>(null);
  let refreshToken = 0;
  let includeCsv = $state(false);
  let includeFonts = $state(false);
  let dialogGeneration = 0;
  let pngError = $state<LibraryProblem | null>(null);
  let pngBusy = $state(false);
  let copyBusy = $state(false);
  let copyNotice = $state(false);
  let copyToken = 0;
  let bodyEl = $state<HTMLElement>();
  let errorEl = $state<HTMLElement>();
  type Menu = "export" | "more";
  type Action = "json" | "link" | "default";
  let menu = $state<Menu>();
  let exportTrigger = $state<HTMLButtonElement>();
  let choice = $state.raw<{ action: Action; identity: number; confirmedRaw?: string }>();
  const choiceTitle = $derived(choice?.action === "link" ? labels.copyLink
    : choice?.action === "default" ? labels.setDefault : labels.exportJson);
  let moreTrigger = $state<HTMLButtonElement>();
  const activeTrigger = $derived(menu === "export" ? exportTrigger : moreTrigger);
  let moreLast = $state(false);
  let moreMenu = $state<HTMLDivElement>();

  // A failure is inserted above the cards in the scroll region. Move only
  // that region so a failure raised while the cards are scrolled stays
  // discoverable; the editor and storage stay untouched.
  const revealError = async (focus = true) => {
    const generation = dialogGeneration;
    await tick();
    if (generation !== dialogGeneration || !bodyEl || !errorEl) return;
    const viewport = bodyEl.getBoundingClientRect();
    const alert = errorEl.getBoundingClientRect();
    if (alert.top < viewport.top || alert.bottom > viewport.bottom) {
      bodyEl.scrollTop = Math.max(0, bodyEl.scrollTop + alert.top - viewport.top);
    }
    // For actions in this opening the keyboard can read the whole reason.
    // A late result must leave the employee's current control focused.
    if (focus) bodyEl.focus({ preventScroll: true });
  };

  $effect(() => {
    if (!error && !pngError && !nativePngError && !webPngError) return;
    void revealError();
  });

  $effect(() => {
    if (reopenedDeleteError) void revealError(false);
  });

  $effect(() => {
    if (!open) return;
    if (!menu || !moreMenu || !activeTrigger) return;
    return mountHeaderMenu(moreMenu, activeTrigger, () => {
      menu = undefined;
    }, false, moreLast);
  });

  $effect(() => {
    if (open) {
      menu = undefined;
      choice = undefined;
      moreLast = false;
      copyBusy = false;
      copyNotice = false;
      defaultNotice = "";
      migrationWarnings = [];
      storageWarning = null;
      error = null;
      exportNotice = null;
      nativePngError = null;
      webPngError = null;
      exportAllNotice = null;
      exportAllBusy = false;
      jsonBusy = false;
      backupBusy = false;
      usedSpaceLoaded = false;
      currentCardKey = null;
      lastCardIndex = 0;
      void refresh();
    } else {
      dialogGeneration++;
      refreshToken++;
      reopenedDeleteError = undefined;
      menu = undefined;
      choice = undefined;
      moreLast = false;
      importResult = undefined;
      storageWarning = null;
      error = null;
      pngError = null;
      nativePngError = null;
      webPngError = null;
      exportNotice = null;
      exportAllNotice = null;
      exportAllBusy = false;
      jsonBusy = false;
      backupBusy = false;
      usedSpaceLoaded = false;
      pngBusy = false;
      copyToken++;
      copyBusy = false;
      currentCardKey = null;
      lastCardIndex = 0;
    }
  });

  const changeSort = (event: Event) => {
    const next = (event.currentTarget as HTMLSelectElement).value as SavedLabelsSortMode;
    try {
      setSavedLabelsSortMode(next);
      sortOverride = null;
      sortStorageFailed = false;
    } catch (error) {
      console.error("Saving the saved-label sort order failed:", error);
      // Keep the chosen view usable for this page while storage is blocked.
      sortOverride = next;
      sortStorageFailed = true;
    }
    cards = sortSavedLabels(cards, next);
    ensureCurrentCard();
  };

  // The usage figure is a convenience, not a precondition for the library.
  // A blocked or broken storage read must leave cards, saving, opening,
  // deleting, backup and export usable.
  const refreshUsage = async () => {
    const token = refreshToken;
    try {
      const usage = await LocalStoragePersistence.usedSpace();
      if (token === refreshToken) usedSpace = usage;
    } catch (e) {
      console.error("Reading the local storage usage failed:", e);
      if (token === refreshToken) usedSpace = null;
    } finally {
      if (token === refreshToken) usedSpaceLoaded = true;
    }
  };

  const refresh = async (preserveError = false) => {
    const token = ++refreshToken;
    const pending = pendingDeleteRefresh;
    const hadCardFocus = open && document.activeElement instanceof HTMLElement &&
      document.activeElement.closest(".dialog .grid > .card") !== null;
    if (!preserveError) error = null;
    try {
      const result = await LocalStoragePersistence.loadLabelsCoordinated();
      if (token !== refreshToken) return;
      if (reopenedDeleteError?.phase === "refresh") reopenedDeleteError = undefined;
      cards = sortSavedLabels(result.labels, sortMode);
      const restoredIndex = ensureCurrentCard();
      if (hadCardFocus && restoredIndex >= 0) {
        void tick().then(() => {
          if (token !== refreshToken || !open || blocked) return;
          if (document.activeElement !== document.body) return;
          const thumbs = document.querySelectorAll<HTMLButtonElement>(".dialog .grid > .card .thumb");
          const thumb = thumbs[Math.min(restoredIndex, thumbs.length - 1)];
          if (thumb && !thumb.disabled) focusRoving(thumb);
        });
      }
      migrationWarnings = result.migrationWarnings ?? [];
      storageWarning = result.storageWarning ?? null;
    } catch (e) {
      if (token !== refreshToken) return;
      const problem = caughtProblem(e, (detail) => ({ code: "library-read-failed", detail }));
      const deletion = pending?.identity === documentIdentity ? pending : undefined;
      if (pending && pending.generation !== dialogGeneration) {
        // The list is shared across drafts. Only the original document owns
        // the deletion message, but a failed read never proves an empty list.
        reopenedDeleteError = { phase: "refresh", subject: deletion?.subject, problem };
      } else if (preserveError && reopenedDeleteError?.phase === "refresh") {
        reopenedDeleteError = { ...reopenedDeleteError, problem };
      } else {
        showError(problem);
        if (deletion) error = { kind: "problem", problem, deleted: true };
      }
      migrationWarnings = [];
      storageWarning = null;
      cards = [];
      ensureCurrentCard();
    } finally {
      // A newer list request can supersede this one before the first read
      // after a committed deletion finishes. Only the winning read consumes it.
      if (token === refreshToken || (!open && pending === pendingDeleteRefresh)) pendingDeleteRefresh = undefined;
      if (token === refreshToken) await refreshUsage();
    }
  };

  const setDefault = async (confirmedRaw?: string) => {
    if (defaultBusy) return;
    defaultBusy = true;
    error = null;
    defaultNotice = "";
    try {
      const result = await onSetDefault(
        batchAvailable && includeCsv,
        embeddableFontCount > 0 && includeFonts,
        confirmedRaw,
      );
      if (result !== false) defaultNotice = "default-set";
    } catch (e) {
      showError(caughtProblem(e, (detail) => ({ code: "default-save-failed", detail })));
    } finally {
      defaultBusy = false;
      await refreshUsage();
    }
  };

  const removeDefault = async () => {
    if (defaultBusy) return;
    defaultBusy = true;
    error = null;
    defaultNotice = "";
    try {
      const result = await onRemoveDefault();
      if (result !== false) defaultNotice = "default-removed";
    } catch (e) {
      showError(caughtProblem(e, (detail) => ({ code: "default-remove-failed", detail })));
    } finally {
      defaultBusy = false;
      await refreshUsage();
    }
  };

  const remove = async (tpl: LoadedLabelTemplate, trigger: HTMLButtonElement) => {
    if (deleting || blocked) return;
    const generation = dialogGeneration;
    const active = () => open && generation === dialogGeneration;
    const index = cards.findIndex(card => sameArchive(card, tpl));
    // Keep the actual clicked version, even if a new list arrives under the prompt.
    const { id, storageRaw } = tpl;
    const subject = subjectOf(tpl);
    const identity = documentIdentity;
    deleting = true;
    let restore: HTMLElement | undefined = trigger;
    try {
      if (!await onConfirmDelete(tpl) || !active()) return;
      restore = undefined;
      reopenedDeleteError = undefined;
      const finish = onDeleting?.({ id, storageRaw });
      let result: DeleteLabelResult;
      try {
        result = await LocalStoragePersistence.deleteLabel(id, storageRaw);
      } catch (e) {
        const problem = caughtProblem(e, (detail) => ({ code: "delete-failed", detail }));
        finish?.(undefined, open ? undefined : problem);
        if (active()) showError(problem);
        else if (open && identity === documentIdentity) reopenedDeleteError = { phase: "delete", subject, problem };
        return;
      }
      // Protect the editor before any list read, even if the window closed.
      finish?.(result);
      if (!open) return;
      if (result === "deleted") pendingDeleteRefresh = { subject, generation, identity };
      await refresh(!active());
      if (!active() || error) return;
      if (result !== "deleted") {
        showError({ code: result === "missing" ? "delete-target-missing" : "delete-target-changed" });
        return;
      }
      await tick();
      if (active()) {
        const adjacent = bodyEl?.querySelectorAll<HTMLButtonElement>(".card .thumb");
        const nextIndex = adjacent && adjacent.length > 0 ? Math.min(index, adjacent.length - 1) : -1;
        if (nextIndex >= 0 && cards[nextIndex]) {
          currentCardKey = cardKey(cards[nextIndex]);
          lastCardIndex = nextIndex;
        }
        restore = adjacent?.[nextIndex] ?? moreTrigger;
      }
    } catch (e) {
      if (active()) showError(caughtProblem(e, (detail) => ({ code: "delete-failed", detail })));
    } finally {
      deleting = false;
      if (restore) {
        await tick();
        if (active() && !blocked) (restore.isConnected ? restore : moreTrigger)?.focus();
      }
    }
  };

  const load = async (tpl: LoadedLabelTemplate) => {
    error = null;
    try {
      const opened = await onLoad(tpl);
      if (opened !== false) open = false;
    } catch (caught) {
      const problem = caughtProblem(caught, (detail) => ({ code: "open-failed", detail }));
      if (problem.code === "open-target-changed") await refresh();
      showError(problem);
    }
  };

  const backup = async (tpl: LoadedLabelTemplate) => {
    if (backupBusy) return;
    const generation = dialogGeneration;
    const active = () => open && generation === dialogGeneration;
    const subject = backupSubject(tpl);
    const reportLateWriteFailure = (result: LibraryBackupResult | null) => {
      if (result?.status === "failed" && result.writeFailed) {
        notifyWebSaveFailed(subject, result.detail);
      }
    };
    backupBusy = true;
    error = null;
    exportNotice = null;
    clearListNotices();
    try {
      const result = await onBackup(tpl);
      if (!active()) {
        reportLateWriteFailure(result);
        return;
      }
      if (!result) return;
      if (result.status === "native") {
        reportExport(result.outcome, subject);
        return;
      }
      // A card may be stale after another tab changed or removed the record.
      // Refresh first so the next click uses the current card; the failure
      // detail is rendered in whichever language is live afterwards.
      await refresh();
      if (!active()) {
        reportLateWriteFailure(result);
        return;
      }
      error = { kind: "backup", failure: result };
    } catch (caught) {
      if (!active()) return;
      await refresh();
      if (active()) showError(caughtProblem(caught, (detail) => ({ code: "unknown", detail })));
    } finally {
      if (generation === dialogGeneration) backupBusy = false;
    }
  };

  // Use the card title and save time together so two same-named archived
  // labels still produce a distinct confirmation subject. Only the raw title
  // and time are kept: the localized fallback and the finished sentence are
  // produced with the labels live at display time. The actual target is
  // always the card's storage id and raw value, never this text.
  const subjectOf = (tpl: LoadedLabelTemplate): ArchiveSubject => ({
    title: tpl.title,
    timestamp: tpl.timestamp,
  });

  const runExport = async (
    action: () => void | DesktopExportOutcome | Promise<void | DesktopExportOutcome>,
    subject: ExportSubject,
  ) => {
    if (jsonBusy) return;
    const token = dialogGeneration;
    jsonBusy = true;
    error = null;
    exportNotice = null;
    nativePngError = null;
    webPngError = null;
    clearListNotices();
    try {
      const outcome = await action();
      if (open && token === dialogGeneration) reportExport(outcome, subject);
      else reportLateWebSave(outcome, subject);
    } catch (caught) {
      if (open && token === dialogGeneration) {
        showError(caughtProblem(caught, (detail) => ({ code: "export-json-failed", detail })));
      }
    } finally {
      if (token === dialogGeneration) jsonBusy = false;
    }
  };

  const exportPng = async () => {
    if (pngBusy) return;
    const generation = dialogGeneration;
    const subject = documentSubject("label-png");
    pngBusy = true;
    pngError = null;
    nativePngError = null;
    webPngError = null;
    error = null;
    exportNotice = null;
    clearListNotices();
    try {
      const outcome = await onExportPng();
      if (open && generation === dialogGeneration) {
        reportExport(outcome, subject, true);
      } else {
        reportLateWebSave(outcome, subject);
      }
    } catch (caught) {
      if (open && generation === dialogGeneration) {
        pngError = caughtProblem(caught, (detail) => ({ code: "export-png-failed", detail }));
      }
    } finally {
      if (generation === dialogGeneration) pngBusy = false;
    }
  };

  const exportAll = async () => {
    if (exportAllBusy) return;
    const generation = dialogGeneration;
    exportAllBusy = true;
    error = null;
    pngError = null;
    exportNotice = null;
    nativePngError = null;
    webPngError = null;
    clearListNotices();

    // Open the save target before the asynchronous storage read only when the
    // visible list has labels, so the picker stays in the employee's click
    // activation. An actually empty library must read storage first and must
    // never open a picker for an export with nothing to write. The filename
    // timestamp is shared with the later Blob commit.
    const timestamp = FileUtils.timestamp();
    const filename = `labels_${timestamp}.json`;
    let webTarget: WebSaveTarget | undefined;
    if (cards.length > 0) {
      webTarget = beginWebSaveFile(filename, "application/json", ".json");
      if (webTarget.kind === "picker") {
        const selection = await webTarget.selection;
        if (!open || generation !== dialogGeneration) {
          if (generation === dialogGeneration) exportAllBusy = false;
          return;
        }
        if (selection.kind === "cancelled") {
          exportAllBusy = false;
          return;
        }
      }
    }

    let library: Awaited<ReturnType<typeof LocalStoragePersistence.loadLabelsCoordinated>>;
    try {
      // Re-read the actual stored records for this export instead of reusing
      // the cards or the unsaved editor document.
      library = await LocalStoragePersistence.loadLabelsCoordinated();
    } catch (caught) {
      if (open && generation === dialogGeneration) {
        showError(caughtProblem(caught, (detail) => ({ code: "library-read-failed", detail })));
      }
      if (generation === dialogGeneration) exportAllBusy = false;
      return;
    }
    if (!open || generation !== dialogGeneration) {
      if (generation === dialogGeneration) exportAllBusy = false;
      return;
    }

    cards = sortSavedLabels(library.labels, sortMode);
    ensureCurrentCard();
    migrationWarnings = library.migrationWarnings ?? [];
    storageWarning = library.storageWarning ?? null;
    const skipped = library.unreadable ?? 0;
    if (library.labels.length === 0) {
      exportAllNotice = { empty: true, skipped };
      exportAllBusy = false;
      return;
    }
    const subject: ExportSubject = {
      kind: "all-labels",
      count: library.labels.length,
      skipped,
    };

    try {
      const outcome = await FileUtils.saveLabelsAsJson(
        library.labels,
        webTarget ? { webTarget, timestamp } : { timestamp },
      );
      if (!open || generation !== dialogGeneration) {
        reportLateWebSave(outcome, subject);
        return;
      }
      if (outcome.status === "downloaded" || outcome.status === "saved") {
        exportAllNotice = { count: library.labels.length, skipped };
      } else {
        reportExport(outcome, subject);
      }
    } catch (caught) {
      if (open && generation === dialogGeneration) {
        showError({ code: "export-json-failed", detail: libraryProblemDetail(caught) });
      }
    } finally {
      if (generation === dialogGeneration) exportAllBusy = false;
    }
  };

  const copyLink = async () => {
    if (copyBusy) return;
    copyBusy = true;
    error = null;
    copyNotice = false;
    const token = ++copyToken;
    const identity = documentIdentity;
    const isActive = () => open && identity === documentIdentity && token === copyToken;
    try {
      const result = await onCopyLink(
        batchAvailable && includeCsv,
        embeddableFontCount > 0 && includeFonts,
        isActive,
      );
      if (isActive() && result.status === "copied") {
        copyNotice = true;
      } else if (isActive() && result.status === "failed") {
        error = { kind: "problem", problem: result.problem };
      }
    } catch (caught) {
      if (isActive()) {
        showError(caughtProblem(caught, (detail) => ({ code: "copy-failed", detail })));
      }
    } finally {
      if (token === copyToken) copyBusy = false;
    }
  };

  const importLabel = async () => {
    const generation = dialogGeneration;
    const attempt = ++importAttempt;
    const isActive = () => open && generation === dialogGeneration && attempt === importAttempt;
    clearListNotices();
    error = null;
    try {
      const result = await onImport();
      if (isActive() && result) {
        await refresh();
        if (isActive()) importResult = result;
      }
    } catch (caught) {
      if (!isActive()) return;
      const problem = libraryImportProblemFrom(caught);
      if (problem.code === "import-list-write" && problem.rollbackFailed) await refresh();
      if (isActive()) showError(problem);
    }
  };

  const close = () => {
    menu = undefined;
    open = false;
  };

  function closeMenu() {
    activeTrigger?.focus({ preventScroll: true });
    menu = undefined;
  }

  function toggleMenu(kind: Menu) {
    moreLast = false;
    menu = menu === kind ? undefined : kind;
  }

  function triggerKeys(event: KeyboardEvent, kind: Menu) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    moreLast = event.key === "ArrowUp";
    menu = kind;
  }

  function moreMenuKeys(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      closeMenu();
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    if (buttons.length === 0) return;
    const active = document.activeElement;
    const index = buttons.indexOf(active as HTMLButtonElement);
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
    const offsets: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const next = ((index < 0 ? (offsets[event.key] > 0 ? -1 : 0) : index) + offsets[event.key] + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  function cardKeys(event: KeyboardEvent) {
    if (!open || blocked || choice || menu) return;
    if (!isPlainNavKey(event) || !isArrowKey(event.key)) return;
    const current = event.currentTarget as HTMLButtonElement;
    const currentCard = current.closest<HTMLElement>(".card");
    const group = currentCard?.parentElement;
    if (!currentCard || !group || !group.classList.contains("grid")) return;
    const cardElements = [...group.querySelectorAll<HTMLElement>(".card")];
    const index = cardElements.indexOf(currentCard);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const columns = gridColumns(cardElements, cardFallbackColumns());
    const next = gridStepIndex(index, event.key, columns, cardElements.length);
    if (next === null) return;
    const thumb = cardElements[next].querySelector<HTMLButtonElement>(".thumb");
    if (!thumb || thumb.disabled) return;
    if (cards[next]) {
      currentCardKey = cardKey(cards[next]);
      lastCardIndex = next;
    }
    focusRoving(thumb);
  }

  function runMoreAction(action: () => void) {
    closeMenu();
    action();
  }

  $effect(() => {
    if (choice && choice.identity !== documentIdentity) choice = undefined;
  });

  async function beginAction(action: Action) {
    closeMenu();
    if (action === "json" && jsonBusy) return;
    const identity = documentIdentity;
    const generation = dialogGeneration;
    const current = () => open && identity === documentIdentity && generation === dialogGeneration;
    const attachments = batchAvailable || embeddableFontCount > 0;
    let confirmedRaw: string | undefined;
    if (action === "default" && attachments) {
      defaultBusy = true;
      try {
        confirmedRaw = (await onReadDefault()) ?? undefined;
      } catch (caught) {
        if (current()) showError(caughtProblem(caught, detail => ({ code: "default-read-failed", detail })));
        return;
      } finally {
        defaultBusy = false;
      }
      if (!current() || choice || blocked || menu) return;
    }
    includeCsv = false;
    includeFonts = false;
    if (attachments || action === "link") choice = { action, identity, confirmedRaw };
    else submitAction(action);
  }

  function submitAction(action: Action) {
    if (blocked || (choice && choice.identity !== documentIdentity)) return;
    const confirmedRaw = choice?.confirmedRaw;
    choice = undefined;
    if (action === "link") void copyLink();
    else if (action === "default") void setDefault(confirmedRaw);
    else void runExport(
      () => onExport(batchAvailable && includeCsv, embeddableFontCount > 0 && includeFonts),
      documentSubject("label-json"),
    );
  }

  const onKeydown = (e: KeyboardEvent) => {
    if (!open || blocked || (e.key === "Escape" && e.repeat)) return;
    if (choice && e.key === "Escape") {
      e.preventDefault();
      choice = undefined;
      return;
    }
    if (menu && e.key === "Escape") {
      e.preventDefault();
      closeMenu();
      return;
    }
    if (e.key === "Escape") close();
  };
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <!-- One focus scope for the translated panel and its viewport-positioned menu. -->
  <div class="library-modal" inert={blocked || !!choice} role="dialog" aria-modal="true" aria-label={labels.title} lang={labels.lang}
    {@attach el => focusEditorDialog(el, launcher)}>
    <div class="backdrop" role="presentation" onclick={close}></div>
    <div class="dialog" data-i7-dialog="library">
      <div class="dlg-head" data-dialog-handle {@attach dragDialog}>
        <b>{labels.title}</b>
        <button class="x dialog-close" aria-label={labels.close} onclick={close}><ControlIcon name="close" size={16} /></button>
      </div>

      <div class="body" bind:this={bodyEl} tabindex="-1">
        <div class="io-row">
          <button class="btn io" title={labels.importHint} onclick={importLabel}>{labels.importLabel}</button>
          <button class="btn io export-trigger" bind:this={exportTrigger} type="button"
            aria-haspopup="menu" aria-expanded={menu === "export"}
            aria-controls={menu === "export" ? "library-export-menu" : undefined}
            onkeydown={event => triggerKeys(event, "export")} onclick={() => toggleMenu("export")}>
            {labels.exportCurrent}<ControlIcon name="down" size={14} />
          </button>
          <button class="btn io more-trigger" bind:this={moreTrigger} type="button"
            aria-haspopup="menu" aria-expanded={menu === "more"}
            aria-controls={menu === "more" ? "library-more-menu" : undefined}
            onkeydown={event => triggerKeys(event, "more")} onclick={() => toggleMenu("more")}>
            {labels.moreActions}<ControlIcon name="down" size={14} />
          </button>
        </div>
        {#if hasOutsidePaper}
          <div class="outside-paper-note" role="note">{labels.outsidePaperNotSaved}</div>
        {/if}

        {#if archiveWarning && !error}
          <div class="error archive-warning" role="alert">{archiveWarning}</div>
        {/if}
        {#if error || pngError || nativePngError || webPngError || reopenedDeleteError}
          <div class="alerts" bind:this={errorEl}>
            {#if reopenedDeleteError}
              <div class="error" role="alert">
                {reopenedDeleteError.phase === "refresh" && reopenedDeleteError.subject ? labels.deletedBeforeRefreshError + " " : ""}{labels.problem(reopenedDeleteError.problem)}
                {#if reopenedDeleteError.subject}
                  · <bdi>{archiveSubjectText(labels.untitled, reopenedDeleteError.subject)}</bdi>
                {/if}
              </div>
            {/if}
            {#if error}
              {#if error.kind === "backup"}
                <div class="error" role="alert">{libraryBackupText(labels, error.failure)}</div>
              {:else if error.kind === "native-export"}
                <div class="error" role="alert">{exportMessage(error)}</div>
              {:else if error.kind === "web-export"}
                <div class="error" role="alert">{webExportMessage(error)}</div>
              {:else}
                <div class="error" role="alert">{error.deleted ? labels.deletedBeforeRefreshError + " " : ""}{labels.problem(error.problem)}</div>
              {/if}
            {/if}
            {#if pngError}
              <div class="error" role="alert">{labels.problem(pngError)}</div>
            {/if}
            {#if nativePngError}
              <div class="error" role="alert">{exportMessage(nativePngError)}</div>
            {/if}
            {#if webPngError}
              <div class="error" role="alert">{webExportMessage(webPngError)}</div>
            {/if}
          </div>
        {/if}
        {#if exportNotice}
          <div class="notice" role="status">{exportMessage(exportNotice)}</div>
        {/if}
        {#if exportAllNotice}
          <div class="notice" role="status">
            {#if "empty" in exportAllNotice}
              {labels.exportAllEmpty(exportAllNotice.skipped)}
            {:else}
              {labels.exportAllDone(exportAllNotice.count, exportAllNotice.skipped)}
            {/if}
          </div>
        {/if}
        {#if importResult}
          <div class="notice" role="status">
            {importResult.kind === "paper" ? labels.paperImported : labels.listImported(importResult.count)}
          </div>
        {/if}
        {#if copyNotice}
          <div class="notice" role="status">{labels.notice("link-copied")}</div>
        {/if}
        {#if defaultNotice}
          <div class="notice" role="status">{labels.notice(defaultNotice)}</div>
        {/if}
        {#if storageWarning}
          <div class="storage-warning" role="status">
            {labels.warning(storageWarning)}
          </div>
        {/if}
        {#if migrationWarnings.length > 0}
          <div class="notice" role="status">
            {migrationWarnings.map((warning) => labels.warning(warning)).join(" ")}
          </div>
        {/if}

        <div class="sort-row">
          {#if usedSpaceLoaded}
            <div class="usage">
              {usedSpace === null ? labels.usedSpaceUnavailable : labels.usedSpace(usedSpace)}
            </div>
          {/if}
          {#if hasDefault}<span class="default-badge">{labels.defaultBadge}</span>{/if}
          <label for="library-sort">{labels.sortLabel}</label>
          <select
            id="library-sort"
            aria-label={labels.sortAria}
            value={sortMode}
            onchange={changeSort}
          >
            <option value="date_desc">{labels.sortDateDesc}</option>
            <option value="date_asc">{labels.sortDateAsc}</option>
            <option value="title_asc">{labels.sortTitleAsc}</option>
            <option value="title_desc">{labels.sortTitleDesc}</option>
          </select>
        </div>
        {#if sortStorageFailed}
          <div class="notice" role="status">{labels.sortSaveFailed}</div>
        {/if}

        <div class="grid">
          {#each cards as tpl, index (tpl.id ?? tpl.timestamp)}
            {@const cardTitle = tpl.title || labels.untitled}
            <div class="card" data-card-key={cardKey(tpl)}>
              <button
                class="thumb"
                tabindex={index === currentCardIndex ? 0 : -1}
                onfocus={() => focusCard(tpl)}
                onkeydown={cardKeys}
                onclick={() => { focusCard(tpl); load(tpl); }}
                title={labels.loadAria(cardTitle)}
                aria-label={labels.loadAria(cardTitle)}
              >
                {#if tpl.thumbnailBase64}
                  {#key tpl}
                    <img use:sharpenCard={tpl} src={tpl.thumbnailBase64} alt={cardTitle} onerror={e => e.currentTarget.setAttribute("hidden", "")} />
                  {/key}
                {/if}
                <span class="nothumb">{labels.noPreview}</span>
              </button>
              <div class="meta">
                <div class="info">
                  <div class="card-title">
                    <b title={cardTitle}>{cardTitle}</b>
                    {#if sameArchive(linkedArchive, tpl)}<span class="editing-badge">{labels.editing}</span>{/if}
                  </div>
                  <span>{tpl.timestamp ? dayjs.unix(tpl.timestamp).format("YYYY-MM-DD HH:mm") : ""}</span>
                  {#if tpl.label.preprint}
                    {@const stock = tpl.label.preprint}
                    {@const zh = labels.lang === "zh-CN"}
                    <span class="stock">{labels.preprint} · {stockDimensions(stock, tpl.label.paperTurns)}{#if stock.cable}
                      {" · "}{propsPanelText[zh ? "zh_cn" : "en"].paper.tailPositions[tpl.label.tailPos ?? "right"]}{zh ? "尾" : " tail"} {stock.cable.tailMm} mm
                    {/if}</span>
                  {/if}
                  {#if tpl.csv}<span class="batch">{labels.batchData}</span>{/if}
                  {#if tpl.fonts?.length}<span class="fonts">{labels.fontCount(tpl.fonts.length)}</span>{/if}
                </div>
              </div>
              <div class="card-actions">
                <button
                  class="backup"
                  tabindex={index === currentCardIndex ? 0 : -1}
                  onfocus={() => focusCard(tpl)}
                  onkeydown={cardKeys}
                  title={labels.backupDescription}
                  aria-label={labels.backupAria(cardTitle)}
                  onclick={() => { focusCard(tpl); backup(tpl); }}
                >{labels.backup}</button>
                <button
                  class="del"
                  tabindex={index === currentCardIndex ? 0 : -1}
                  onfocus={() => focusCard(tpl)}
                  onkeydown={cardKeys}
                  title={labels.deleteAria(cardTitle)}
                  aria-label={labels.deleteAria(cardTitle)}
                  onclick={event => { focusCard(tpl); remove(tpl, event.currentTarget); }}
                  disabled={deleting}
                ><ControlIcon name="delete" size={16} /></button>
              </div>
            </div>
          {:else}
            {#if reopenedDeleteError?.phase !== "refresh"}
              <div class="empty">{labels.empty}</div>
            {/if}
          {/each}
        </div>
      </div>
    </div>
    {#if menu}
      <div id={menu === "export" ? "library-export-menu" : "library-more-menu"} class="library-more-menu"
        role="menu" aria-label={menu === "export" ? labels.exportCurrent : labels.moreActions}
        tabindex="-1" bind:this={moreMenu} onkeydown={moreMenuKeys}>
        {#if menu === "export"}
          <button type="button" role="menuitem" tabindex="-1" class="btn" data-library-more="export-json"
            onclick={() => beginAction("json")}>{labels.exportJson}</button>
          <button type="button" role="menuitem" tabindex="-1" class="btn" data-library-more="export-png"
            disabled={pngBusy} aria-busy={pngBusy} onclick={() => runMoreAction(exportPng)}>{labels.exportPng}</button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" tabindex="-1" class="btn" data-library-more="copy-link"
            disabled={copyBusy} aria-busy={copyBusy}
            onclick={() => beginAction("link")}>{labels.copyLink}</button>
        {:else}
          <button type="button" role="menuitem" tabindex="-1" class="btn default-set" data-library-more="set-default"
            disabled={defaultBusy} aria-busy={defaultBusy}
            onclick={() => beginAction("default")}>{labels.setDefault}</button>
          {#if hasDefault}
            <button type="button" role="menuitem" tabindex="-1" class="btn default-remove" data-library-more="remove-default"
              disabled={defaultBusy} aria-busy={defaultBusy}
              onclick={() => runMoreAction(() => void removeDefault())}>{labels.removeDefault}</button>
          {/if}
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" tabindex="-1" class="btn" data-library-more="export-all"
            disabled={exportAllBusy} aria-busy={exportAllBusy}
            onclick={() => runMoreAction(() => void exportAll())}>{labels.exportAll}</button>
        {/if}
      </div>
    {/if}
  </div>
  {#if choice}
    {@const action = choice.action}
    <div class="choice-layer" role="presentation" onclick={event => {
      if (event.target === event.currentTarget) choice = undefined;
    }}>
      <div class="attachment-dialog" data-i7-dialog="attachments" role="dialog" aria-modal="true"
        aria-labelledby="attachment-title" lang={labels.lang}
        {@attach el => focusEditorDialog(el, action === "default" ? moreTrigger : exportTrigger)}>
        <div class="dlg-head">
          <b id="attachment-title">{choiceTitle}</b>
          <button class="dialog-close" aria-label={labels.cancel} onclick={() => choice = undefined}><ControlIcon name="close" size={16} /></button>
        </div>
        <div class="choice-body">
          <strong><bdi>{currentTitleIsAutomatic || !currentTitle.trim() ? labels.untitled : currentTitle}</bdi></strong>
          {#if batchAvailable}
            <label class="include"><input type="checkbox" bind:checked={includeCsv} />{labels.includeBatch(batchRowCount)}</label>
          {/if}
          {#if embeddableFontCount > 0}
            <label class="include"><input type="checkbox" bind:checked={includeFonts} />{labels.includeFonts(embeddableFontCount)}</label>
          {/if}
          {#if action === "link"}<div class="link-hint" role="note">{labels.linkHint}</div>{/if}
          {#if choice.confirmedRaw !== undefined}<div role="note">{labels.overwriteHint}</div>{/if}
          {#if hasOutsidePaper}<div role="note">{labels.outsidePaperNotSaved}</div>{/if}
        </div>
        <footer>
          <button class="btn" onclick={() => choice = undefined}>{labels.cancel}</button>
          <button class="btn primary" onclick={() => submitAction(action)}>
            {choice.confirmedRaw !== undefined ? labels.overwriteDefault : choiceTitle}
          </button>
        </footer>
      </div>
    </div>
  {/if}
{/if}

<style>
  .library-modal {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 50;
  }

  .backdrop {
    position: absolute;
    inset: 0;
    background: var(--i7-backdrop);
  }

  .dialog {
    position: relative;
    width: min(704px, calc(100vw - 32px));
    max-height: min(860px, calc(100dvh - 40px));
    display: flex;
    flex-direction: column;
    background: var(--raised);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .dlg-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 14px 18px;
    border-bottom: 1.5px solid var(--ink);
    background: var(--paper);
    flex: none;
  }

  .dlg-head b {
    font-size: 14px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 1px;
  }

  .choice-layer {
    position: fixed;
    inset: 0;
    z-index: 55;
    background: var(--i7-backdrop);
    display: grid;
    place-items: center;
  }
  .attachment-dialog {
    width: min(410px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    overflow: auto;
    overflow-wrap: anywhere;
    font-size: 13px;
    line-height: 1.5;
  }
  .choice-body { display: grid; gap: 12px; padding: 16px 18px; }
  .choice-body [role="note"] { margin: 0; color: var(--ink-2); }
  footer { display: flex; justify-content: flex-end; flex-wrap: wrap; }
  footer button { padding: 6px 14px; cursor: pointer; border: 1px solid; }

  .link-hint, .outside-paper-note {
    margin: 0 18px 12px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--i7-info-bg);
    color: var(--ink-2);
    font-size: 12px;
    line-height: 1.45;
  }

  .default-badge {
    color: var(--ink-2);
    font-family: var(--font-mono);
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .notice,
  .storage-warning {
    margin: 0 18px 12px;
    padding: 8px 10px;
    border: 1px solid var(--line-2);
    border-radius: 4px;
    background: var(--paper-2);
    color: var(--ink-2);
    font-size: 11.5px;
  }

  .storage-warning {
    border-color: var(--amber);
  }

  .io-row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 14px 18px 10px;
  }

  .include {
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--ink-2);
    font-size: 13px;
    cursor: pointer;
  }

  .btn.io {
    flex: 1 1 104px;
    overflow-wrap: anywhere;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    padding: 7px 6px;
    border-radius: 4px;
    cursor: pointer;
    border: 1.5px solid var(--line-2);
    background: var(--paper);
    color: var(--ink-2);
  }

  .btn.io:hover {
    border-color: var(--ink);
    color: var(--ink);
  }

  .btn.io[aria-haspopup] {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  .btn.io[aria-haspopup][aria-expanded="true"] {
    background: var(--i7-open-bg);
    color: var(--i7-selected-text);
    border-color: var(--i7-selected-border);
  }
  .btn.io[aria-haspopup] :global(svg) { flex: none; }

  .library-more-menu {
    position: fixed;
    z-index: 90;
    min-width: 226px;
    max-width: calc(100vw - 12px);
    max-height: calc(100dvh - 12px);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    padding: 4px;
    border: 1px solid var(--i7-menu-border);
    border-radius: var(--i7-radius-menu);
    background: var(--i7-dialog);
    box-shadow: var(--i7-shell-shadow);
    color: var(--i7-text);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .library-more-menu .btn {
    width: 100%;
    min-height: 32px;
    display: flex;
    align-items: center;
    text-align: left;
    padding: 7px 10px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    color: var(--i7-text);
    font: 500 13px var(--font-ui);
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .library-more-menu .btn:enabled:hover {
    background: var(--i7-hover);
    border-color: var(--i7-input-border);
  }
  .library-more-menu .btn.default-remove {
    color: var(--i7-danger);
  }
  .library-more-menu .btn.default-remove:enabled:hover {
    background: var(--i7-danger-bg);
    border-color: var(--i7-danger);
  }
  .library-more-menu .btn:disabled {
    cursor: default;
    color: var(--i7-text-disabled);
    background: var(--i7-radio-track);
    border-color: var(--i7-divider);
    opacity: 1;
  }
  .library-more-menu .btn:focus-visible {
    outline: 2px solid var(--i7-focus);
    outline-offset: -2px;
  }
  .library-more-menu .menu-sep {
    height: 1px;
    margin: 3px 5px;
    background: var(--i7-divider);
  }

  .error {
    margin: 0 18px 10px;
    padding: 8px 10px;
    background: var(--i7-danger-bg);
    color: var(--red);
    font-family: var(--font-mono);
    font-size: 11px;
    border-radius: 4px;
    flex: none;
  }

  /* Alerts, notices, the tool row and cards share one scroll region. A
     wrapped failure, message or tool row is then reachable by wheel and
     keyboard in a short window instead of shrinking this area, and there is
     no second scrollbar. */
  .body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .body:focus-visible {
    outline: 2px solid var(--blue);
    outline-offset: -2px;
  }

  .sort-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 0 18px 12px;
    border-bottom: 1px solid var(--line);
  }

  .sort-row label {
    margin-left: auto;
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-2);
  }

  .sort-row select {
    max-width: 100%;
    min-width: 0;
    height: 32px;
    padding: 0 8px;
    border: 1.5px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
    color: var(--ink);
    font: 12px var(--font-ui);
  }

  /* The desktop picker follows the trigger width. Keep room for the
     longest option and its checkmark, even when a short date is selected. */
  @media (width > 768px) {
    .sort-row select { min-width: 10.5em; }
    .sort-row select:lang(en) { min-width: 12.5em; }
  }

  .sort-row select:focus {
    outline: none;
    border-color: var(--ink);
    box-shadow: 0 0 0 2px var(--i7-focus-halo);
  }

  .grid {
    padding: 14px 18px 18px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  .card {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--line-2);
    border-radius: 10px;
    background: var(--i7-white);
    padding: 9px;
    min-width: 0;
  }

  .thumb {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 94px;
    background: var(--i7-thumb);
    border: 1px solid var(--line);
    border-radius: 8px;
    cursor: pointer;
    padding: 10px;
  }

  /* Retain the paper ratio, even on narrow cards. */
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .thumb img:not([hidden]) + .nothumb { display: none; }

  .thumb:hover:enabled { border-color: var(--i7-border-hover); }
  .thumb:focus-visible { outline: 2px solid var(--i7-focus); outline-offset: 1px; }
  .thumb:disabled { cursor: wait; }

  .nothumb {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--ink-3);
  }

  .meta {
    display: flex;
    align-items: center;
    padding: 9px 0;
    gap: 4px;
  }

  .info {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    flex: 1;
    min-width: 0;
  }

  .card-title {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .info b {
    display: block;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .info span {
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
    font-size: 11.5px;
    color: var(--ink-3);
  }

  .info span.batch {
    color: var(--amber);
    font-size: 11px;
    font-weight: 600;
  }

  .info span.stock { color: var(--i7-selected-text); font-weight: 600; font-size: 11px; }

  .info span.fonts {
    white-space: nowrap;
    color: var(--blue);
    font-size: 11px;
    font-weight: 600;
  }

  .del {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    width: 28px;
    height: 28px;
    flex: none;
    border: 0;
    background: none;
    color: var(--ink-3);
    font-size: 15px;
    cursor: pointer;
    padding: 0;
    line-height: 1;
  }

  .del:focus-visible {
    outline: 2px solid var(--i7-focus);
    border-radius: 6px;
    outline-offset: 1px;
  }

  .del:hover:enabled {
    color: var(--red-2);
  }

  .card-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: auto;
  }

  .card-actions .backup {
    flex: 1 1 58px;
    min-width: 0;
    padding: 5px 3px;
    min-height: 30px;
    overflow-wrap: anywhere;
    font-family: var(--font-ui);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid var(--line-2);
    border-radius: 3px;
    background: var(--raised);
    color: var(--ink-2);
  }

  .card-actions .backup:hover {
    border-color: var(--ink);
    color: var(--ink);
  }

  .usage {
    font-family: var(--font-ui);
    font-size: 12px;
    color: var(--ink-3);
  }

  .empty {
    grid-column: 1 / -1;
    font-size: 12.5px;
    color: var(--ink-3);
    text-align: center;
    padding: 28px 8px;
    border: 1px dashed var(--line-2);
    border-radius: 9px;
  }
  @media (max-width: 610px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); padding-inline: 12px; gap: 8px; }
    .io-row, .sort-row { padding-inline: 12px; gap: 6px; }
  }
  @media (max-width: 390px) {
    .grid { grid-template-columns: minmax(0, 1fr); }
  }
</style>
