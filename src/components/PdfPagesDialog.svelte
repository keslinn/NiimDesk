<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { tick, untrack } from "svelte";
  import { tabWrapTarget } from "$/utils/device_focus";
  import { FileUtils } from "$/utils/file_utils";
  import {
    MAX_PDF_PREVIEW_HEIGHT,
    MAX_PDF_PREVIEW_PIXELS,
    MAX_PDF_PREVIEW_WIDTH,
    MAX_PDF_SELECTED_PAGES,
    MAX_PDF_THUMBNAIL_HEIGHT,
    MAX_PDF_THUMBNAIL_PIXELS,
    MAX_PDF_THUMBNAIL_WIDTH,
  } from "$/utils/import_safety";
  import {
    PDF_FILE_TYPE,
    PdfRenderCancelledError,
    openPdfSession,
    pdfImportNoticeFromError,
    type PdfImportNotice,
    type PdfPageSession,
  } from "$/utils/pdf_import";
  import { formatPdfPageRange, parsePdfPageRange, type PdfRangeError } from "$/utils/pdf_page_selection";
  import type { PdfImportLabels } from "$/locale/pdf_import";

  interface Props {
    open: boolean;
    labels: PdfImportLabels;
    labelWidth: number;
    getDocumentEpoch: () => number;
    onClose: () => void;
    onInsert: (
      session: PdfPageSession,
      pages: number[],
      documentEpoch: number,
      signal: AbortSignal,
      mode?: "layers" | "pages",
    ) => Promise<void>;
  }

  let { open, labels, labelWidth, getDocumentEpoch, onClose, onInsert }: Props = $props();

  let dialog = $state<HTMLDivElement>();
  let chooseButton = $state<HTMLButtonElement>();
  let thumbList = $state<HTMLDivElement>();
  let previewHost = $state<HTMLDivElement>();
  let rangeInput = $state<HTMLInputElement>();

  let phase = $state<"empty" | "loading" | "ready">("empty");
  let file = $state<File | null>(null);
  let numPages = $state(0);
  let currentPage = $state(1);
  let selectedPages = $state<number[]>([]);
  let rangeText = $state("");
  let rangeError = $state<PdfRangeError | null>(null);
  let fileError = $state<PdfImportNotice | null>(null);
  let previewError = $state<PdfImportNotice | null>(null);
  let insertError = $state<PdfImportNotice | null>(null);
  let previewStatus = $state<"idle" | "loading" | "ready" | "error">("idle");
  let outputMode = $state<"layers" | "pages">("layers");
  let inserting = $state(false);
  let thumbErrorPages = $state<number[]>([]);
  let session = $state.raw<PdfPageSession | null>(null);

  const pageNumbers = $derived(Array.from({ length: numPages }, (_, index) => index + 1));
  const selectedSet = $derived(new Set(selectedPages));
  const canInsert = $derived(
    session !== null &&
    phase === "ready" &&
    !inserting &&
    selectedPages.length > 0 &&
    rangeError === null &&
    fileError === null,
  );

  let loadToken = 0;
  let viewToken = 0;
  let previewToken = 0;
  let insertToken = 0;
  let epochAtOpen = 0;
  let previewAbort: AbortController | undefined;
  let insertAbort: AbortController | undefined;
  let thumbObserver: IntersectionObserver | undefined;
  const thumbControllers = new Map<number, AbortController>();
  const visibleThumbs = new Set<number>();
  const renderedThumbs = new Set<number>();

  const noticeFrom = (error: unknown, fallbackName: string): PdfImportNotice | null =>
    pdfImportNoticeFromError(error, fallbackName);

  const errorText = (notice: PdfImportNotice | null): string =>
    notice ? labels[notice.code](notice.fileName, notice.page) : "";

  const rangeErrorText = (error: PdfRangeError): string => {
    switch (error.code) {
      case "format":
        return labels.rangeErrors.format;
      case "order":
        return labels.rangeErrors.order;
      case "range":
        return labels.rangeErrors.range(error.page, numPages);
      case "limit":
        return labels.rangeErrors.limit(error.maximum);
    }
  };

  const clearPreview = () => {
    if (!previewHost) return;
    for (const canvas of previewHost.querySelectorAll("canvas")) {
      canvas.width = 0;
      canvas.height = 0;
    }
    previewHost.replaceChildren();
  };

  const cancelPreview = () => {
    previewToken++;
    previewAbort?.abort();
    previewAbort = undefined;
  };

  const thumbCanvas = (page: number): HTMLCanvasElement | null =>
    thumbList?.querySelector<HTMLCanvasElement>(`canvas[data-pdf-thumb="${page}"]`) ?? null;

  const clearThumbCanvas = (page: number) => {
    const canvas = thumbCanvas(page);
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
  };

  const cancelThumbnail = (page: number, clear = true) => {
    const controller = thumbControllers.get(page);
    controller?.abort();
    thumbControllers.delete(page);
    if (clear) {
      renderedThumbs.delete(page);
      clearThumbCanvas(page);
    }
  };

  const cleanupThumbnails = () => {
    thumbObserver?.disconnect();
    thumbObserver = undefined;
    for (const controller of thumbControllers.values()) controller.abort();
    thumbControllers.clear();
    visibleThumbs.clear();
    renderedThumbs.clear();
    if (thumbList) {
      for (const canvas of thumbList.querySelectorAll<HTMLCanvasElement>("canvas[data-pdf-thumb]")) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  };

  const scheduleThumbnail = (
    page: number,
    sessionAtStart: PdfPageSession,
    token: number,
  ) => {
    if (
      !open ||
      session !== sessionAtStart ||
      viewToken !== token ||
      !visibleThumbs.has(page) ||
      renderedThumbs.has(page) ||
      thumbControllers.has(page)
    ) return;
    const controller = new AbortController();
    thumbControllers.set(page, controller);
    const { signal } = controller;
    void (async () => {
      try {
        const size = await sessionAtStart.getPageSize(page, { signal });
        if (signal.aborted || session !== sessionAtStart || viewToken !== token || !open) return;
        const pixelScale = Math.sqrt(MAX_PDF_THUMBNAIL_PIXELS / (size.width * size.height));
        const scale = Math.min(
          MAX_PDF_THUMBNAIL_WIDTH / size.width,
          MAX_PDF_THUMBNAIL_HEIGHT / size.height,
          pixelScale,
        );
        const width = Math.max(
          1,
          Math.min(MAX_PDF_THUMBNAIL_WIDTH, Math.floor(size.width * Math.max(0, scale))),
        );
        const canvas = thumbCanvas(page);
        if (!canvas) return;
        await sessionAtStart.renderPageToCanvas(page, canvas, width, { signal });
        if (
          signal.aborted ||
          session !== sessionAtStart ||
          viewToken !== token ||
          !open ||
          !visibleThumbs.has(page)
        ) {
          // A replaced file owns new placeholder canvases; only clear a canvas
          // that still belongs to this session/view.
          if (session === sessionAtStart && viewToken === token && open) {
            clearThumbCanvas(page);
          }
          return;
        }
        renderedThumbs.add(page);
        if (thumbErrorPages.includes(page)) {
          thumbErrorPages = thumbErrorPages.filter(item => item !== page);
        }
      } catch (error) {
        if (error instanceof PdfRenderCancelledError || signal.aborted) return;
        if (session !== sessionAtStart || viewToken !== token) return;
        if (noticeFrom(error, sessionAtStart.file.name) && !thumbErrorPages.includes(page)) {
          thumbErrorPages = [...thumbErrorPages, page];
        }
        clearThumbCanvas(page);
      } finally {
        if (thumbControllers.get(page) === controller) thumbControllers.delete(page);
      }
    })();
  };

  const setupThumbnails = () => {
    cleanupThumbnails();
    const currentSession = session;
    if (!thumbList || !currentSession) return;
    const token = viewToken;
    if (typeof IntersectionObserver !== "undefined") {
      thumbObserver = new IntersectionObserver(entries => {
        if (session !== currentSession || viewToken !== token) return;
        for (const entry of entries) {
          const element = entry.target as HTMLElement;
          const page = Number(element.dataset.pdfPage);
          if (!Number.isInteger(page) || page < 1 || page > numPages) continue;
          if (entry.isIntersecting) {
            visibleThumbs.add(page);
            scheduleThumbnail(page, currentSession, token);
          } else {
            visibleThumbs.delete(page);
            cancelThumbnail(page);
          }
        }
      }, { root: thumbList, rootMargin: "64px 0px", threshold: 0 });
      for (const item of thumbList.querySelectorAll<HTMLElement>("[data-pdf-page]")) {
        thumbObserver.observe(item);
      }
    }
    // The current page and neighbours are available even in environments
    // that do not deliver intersection callbacks; other pages stay lazy.
    const first = Math.max(1, currentPage - 2);
    const last = Math.min(numPages, currentPage + 2);
    for (let page = first; page <= last; page++) {
      visibleThumbs.add(page);
      scheduleThumbnail(page, currentSession, token);
    }
  };

  const renderPreview = async (page: number) => {
    const currentSession = session;
    if (!currentSession || phase !== "ready") return;
    const token = ++previewToken;
    previewAbort?.abort();
    const controller = new AbortController();
    previewAbort = controller;
    const view = viewToken;
    previewStatus = "loading";
    previewError = null;
    clearPreview();
    try {
      const size = await currentSession.getPageSize(page, { signal: controller.signal });
      if (token !== previewToken || view !== viewToken || session !== currentSession || !open) return;
      const maxWidth = Math.max(1, Math.min(Math.trunc(labelWidth) || 1, MAX_PDF_PREVIEW_WIDTH));
      const scale = Math.min(
        maxWidth / size.width,
        MAX_PDF_PREVIEW_HEIGHT / size.height,
        Math.sqrt(MAX_PDF_PREVIEW_PIXELS / (size.width * size.height)),
      );
      const width = Math.max(
        1,
        Math.min(MAX_PDF_PREVIEW_WIDTH, Math.floor(size.width * Math.max(0, scale))),
      );
      const canvas = await currentSession.renderPageCanvas(page, width, { signal: controller.signal });
      if (
        token !== previewToken ||
        view !== viewToken ||
        session !== currentSession ||
        !open ||
        currentPage !== page
      ) {
        canvas.width = 0;
        canvas.height = 0;
        return;
      }
      if (!previewHost) {
        canvas.width = 0;
        canvas.height = 0;
        return;
      }
      for (const old of previewHost.querySelectorAll("canvas")) {
        old.width = 0;
        old.height = 0;
      }
      canvas.classList.add("preview-canvas");
      canvas.setAttribute("aria-hidden", "true");
      previewHost.replaceChildren(canvas);
      previewStatus = "ready";
    } catch (error) {
      if (token !== previewToken || view !== viewToken || session !== currentSession) return;
      if (error instanceof PdfRenderCancelledError || controller.signal.aborted) return;
      previewError = noticeFrom(error, currentSession.file.name);
      previewStatus = "error";
      clearPreview();
    } finally {
      if (previewAbort === controller) previewAbort = undefined;
    }
  };

  const setCurrentPage = (page: number) => {
    if (inserting || !session || phase !== "ready" || page < 1 || page > numPages) return;
    currentPage = page;
    const item = thumbList?.querySelector<HTMLElement>(`[data-pdf-page="${page}"]`);
    if (item && typeof item.scrollIntoView === "function") {
      item.scrollIntoView({ block: "nearest" });
    }
    // Preview first, then request nearby thumbnails.
    void renderPreview(page);
    const currentSession = session;
    const token = viewToken;
    const first = Math.max(1, page - 2);
    const last = Math.min(numPages, page + 2);
    for (let index = first; index <= last; index++) {
      visibleThumbs.add(index);
      scheduleThumbnail(index, currentSession, token);
    }
    // The previous/next button that was activated can become disabled on the
    // first or last page. Keep keyboard focus inside the dialog instead of
    // letting it fall back to the document body.
    void tick().then(() => focusInsideDialog());
  };

  const selectPages = (pages: number[]) => {
    selectedPages = [...new Set(pages)].sort((left, right) => left - right);
    rangeText = formatPdfPageRange(selectedPages);
    rangeError = null;
  };

  const togglePage = (page: number, event: Event & { currentTarget: HTMLInputElement }) => {
    if (inserting || !session) return;
    const checked = event.currentTarget.checked;
    const next = new Set(selectedPages);
    if (checked) next.add(page);
    else next.delete(page);
    if (next.size > MAX_PDF_SELECTED_PAGES) {
      event.currentTarget.checked = !checked;
      rangeError = { code: "limit", maximum: MAX_PDF_SELECTED_PAGES };
      return;
    }
    selectPages([...next]);
  };

  const onRangeInput = (event: Event & { currentTarget: HTMLInputElement }) => {
    if (inserting || !session) return;
    const value = event.currentTarget.value;
    rangeText = value;
    const parsed = parsePdfPageRange(value, numPages);
    if (!parsed.ok) {
      rangeError = parsed.error;
      selectedPages = [];
      return;
    }
    rangeError = null;
    selectedPages = parsed.pages;
  };

  const selectCurrent = () => {
    if (inserting || !session || phase !== "ready") return;
    selectPages([currentPage]);
  };

  const selectAll = () => {
    if (inserting || !session || phase !== "ready") return;
    if (numPages > MAX_PDF_SELECTED_PAGES) {
      selectedPages = [];
      rangeText = formatPdfPageRange(pageNumbers);
      rangeError = { code: "limit", maximum: MAX_PDF_SELECTED_PAGES };
      return;
    }
    selectPages(pageNumbers);
  };

  const clearSelection = () => {
    if (inserting || !session) return;
    selectedPages = [];
    rangeText = "";
    rangeError = null;
  };

  const releaseDocument = () => {
    const old = session;
    session = null;
    if (old) void old.close();
    viewToken++;
    cancelPreview();
    previewStatus = "idle";
    previewError = null;
    clearPreview();
    cleanupThumbnails();
    phase = "empty";
    numPages = 0;
    currentPage = 1;
    selectedPages = [];
    rangeText = "";
    rangeError = null;
    insertError = null;
    thumbErrorPages = [];
    insertToken++;
    insertAbort?.abort();
    insertAbort = undefined;
    inserting = false;
  };

  const releaseAll = () => {
    loadToken++;
    releaseDocument();
    file = null;
    fileError = null;
  };

  const initializeOpen = () => {
    releaseAll();
    outputMode = "layers";
    epochAtOpen = getDocumentEpoch();
    phase = "empty";
    void tick().then(() => {
      if (open) chooseButton?.focus();
    });
  };

  $effect(() => {
    if (!open) return;
    untrack(() => initializeOpen());
    return () => {
      untrack(() => releaseAll());
    };
  });

  const chooseFile = async () => {
    if (inserting) return;
    let picked: File | null = null;
    try {
      const list = await FileUtils.pickFileAsync(`${PDF_FILE_TYPE},.pdf`, false);
      picked = list[0] ?? null;
    } catch (error) {
      if (!open || inserting) return;
      console.error("PDF file picker failed:", error);
      fileError = { code: "render", fileName: file?.name ?? "PDF" };
      return;
    }
    if (!picked || !open || inserting) return;
    const token = ++loadToken;
    await loadSelectedFile(picked, token);
  };

  const loadSelectedFile = async (selected: File, token: number) => {
    releaseDocument();
    const epoch = getDocumentEpoch();
    const view = viewToken;
    file = selected;
    fileError = null;
    phase = "loading";
    try {
      const next = await openPdfSession(selected);
      if (token !== loadToken || !open || getDocumentEpoch() !== epoch || view !== viewToken) {
        void next.close();
        return;
      }
      session = next;
      numPages = next.numPages;
      currentPage = 1;
      selectedPages = [1];
      rangeText = "1";
      rangeError = null;
      previewError = null;
      insertError = null;
      phase = "ready";
      await tick();
      if (
        token !== loadToken ||
        !open ||
        getDocumentEpoch() !== epoch ||
        view !== viewToken ||
        session !== next
      ) {
        if (session === next) session = null;
        void next.close();
        return;
      }
      void renderPreview(1);
      setupThumbnails();
    } catch (error) {
      if (token !== loadToken || !open || getDocumentEpoch() !== epoch || view !== viewToken) return;
      const notice = noticeFrom(error, selected.name);
      if (!notice) return;
      console.error("PDF page loading failed:", error);
      phase = "empty";
      session = null;
      numPages = 0;
      fileError = notice;
    }
  };

  const confirmInsert = async () => {
    if (!session || inserting || !canInsert) return;
    const parsed = parsePdfPageRange(rangeText, numPages);
    if (!parsed.ok) {
      rangeError = parsed.error;
      selectedPages = [];
      return;
    }
    if (parsed.pages.length === 0) {
      selectedPages = [];
      rangeError = null;
      return;
    }
    selectedPages = parsed.pages;
    rangeError = null;
    const epoch = getDocumentEpoch();
    if (epoch !== epochAtOpen) {
      onClose();
      return;
    }
    const sessionAtStart = session;
    const token = ++insertToken;
    const controller = new AbortController();
    insertAbort = controller;
    // Disabling the focused controls while inserting would otherwise move
    // focus to the body and bypass the dialog's Escape/Tab handling.
    if (dialog && dialog.contains(document.activeElement)) dialog.focus();
    inserting = true;
    insertError = null;
    try {
      if (outputMode === "pages") {
        await onInsert(sessionAtStart, [...parsed.pages], epoch, controller.signal, "pages");
      } else {
        await onInsert(sessionAtStart, [...parsed.pages], epoch, controller.signal);
      }
      if (token !== insertToken || !open) return;
      inserting = false;
      insertAbort = undefined;
      onClose();
    } catch (error) {
      if (token !== insertToken || !open) return;
      inserting = false;
      if (insertAbort === controller) insertAbort = undefined;
      if (error instanceof PdfRenderCancelledError || controller.signal.aborted) return;
      const notice = noticeFrom(error, sessionAtStart.file.name);
      if (notice) {
        insertError = notice;
        console.error("PDF page insertion failed:", error);
        await tick();
        focusInsideDialog(dialog?.querySelector<HTMLButtonElement>(".pdf-pages-insert:not([disabled])"));
      }
    }
  };

  const cancel = () => {
    insertToken++;
    insertAbort?.abort();
    insertAbort = undefined;
    inserting = false;
    loadToken++;
    onClose();
  };

  const focusables = (): HTMLElement[] => {
    if (!dialog) return [];
    return [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])")]
      .filter(element => element.tabIndex >= 0);
  };

  const isDisabledControl = (element: HTMLElement | null): boolean =>
    (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) && element.disabled;

  const focusInsideDialog = (preferred?: HTMLElement | null) => {
    if (!open || !dialog) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== dialog && dialog.contains(active) && !isDisabledControl(active)) {
      return;
    }
    const navButtons = [...dialog.querySelectorAll<HTMLButtonElement>(".preview-nav button")];
    const enabledNav = navButtons.find(button => !button.disabled);
    const insert = dialog.querySelector<HTMLButtonElement>(".pdf-pages-insert");
    const fallback = enabledNav ?? (insert && !insert.disabled ? insert : dialog);
    const target = preferred && dialog.contains(preferred) && !isDisabledControl(preferred)
      ? preferred
      : fallback;
    target?.focus();
  };

  const onDialogKeydown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      dialog?.focus();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const target = tabWrapTarget(items.length, active ? items.indexOf(active) : -1, event.shiftKey);
    if (target !== null) {
      event.preventDefault();
      items[target].focus();
    }
  };

  const onWindowKeydown = (event: KeyboardEvent) => {
    if (!open || event.defaultPrevented) return;
    if (dialog && event.target instanceof Node && dialog.contains(event.target)) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      const items = focusables();
      if (items.length === 0) dialog?.focus();
      else (event.shiftKey ? items[items.length - 1] : items[0]).focus();
    }
  };

  const onBackdropClick = (event: MouseEvent) => {
    if (event.target === event.currentTarget) cancel();
  };
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if open}
  <div class="backdrop pdf-pages-backdrop" role="presentation" onclick={onBackdropClick}>
    <div
      class="dialog pdf-pages-dialog"
      data-i7-dialog="pdf" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="pdf-pages-title"
      aria-describedby="pdf-pages-limits"
      lang={labels.lang}
      data-pdf-pages-dialog
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <header>
        <h2 id="pdf-pages-title">{labels.title}</h2>
        <button class="dialog-close pdf-pages-close" type="button" aria-label={labels.close} onclick={cancel}><ControlIcon name="close" size={18} /></button>
      </header>
      <div class="body">
        <div class="file-row">
          <span class="file-name" title={file?.name ?? ""}>{file?.name ?? labels.noFileTitle}</span>
          {#if phase === "ready"}
            <span class="page-count">{labels.pageCount(numPages)}</span>
          {/if}
          <button
            class="choose pdf-pages-choose"
            type="button"
            bind:this={chooseButton}
            disabled={inserting}
            onclick={chooseFile}
          >{file ? labels.changeFile : labels.chooseFile}</button>
        </div>
        <p id="pdf-pages-limits" class="limits">{labels.limitsHint}</p>

        {#if fileError}
          <p class="alert file-error" role="alert">{errorText(fileError)}</p>
        {/if}

        {#if phase === "empty" && !fileError}
          <div class="empty">
            <strong>{labels.noFileTitle}</strong>
          </div>
        {:else if phase === "loading"}
          <p class="status" role="status" aria-live="polite">{labels.loading}</p>
        {:else if phase === "ready"}
          <div class="pages-layout">
            <section class="thumbnails" aria-label={labels.thumbnails}>
              <div class="thumb-scroll" bind:this={thumbList}>
                {#each pageNumbers as page (page)}
                  <div
                    class="thumb-item"
                    class:current={page === currentPage}
                    class:selected={selectedSet.has(page)}
                    data-pdf-page={page}
                  >
                    <label class="thumb-check" title={labels.selectPageLabel(page)}>
                      <input
                        type="checkbox"
                        checked={selectedSet.has(page)}
                        aria-label={labels.selectPageLabel(page)}
                        disabled={inserting}
                        onchange={(event) => togglePage(page, event)}
                      />
                    </label>
                    <button
                      type="button"
                      class="thumb-button"
                      aria-label={labels.thumbnailLabel(page)}
                      aria-current={page === currentPage ? "page" : undefined}
                      disabled={inserting}
                      onclick={() => setCurrentPage(page)}
                    >
                      <span class="thumb-frame" aria-hidden="true">
                        <canvas class="thumb-canvas" data-pdf-thumb={page} width="0" height="0" aria-hidden="true"></canvas>
                      </span>
                      {#if thumbErrorPages.includes(page)}
                        <span class="thumb-error" aria-hidden="true">!</span>
                      {/if}
                      <span class="thumb-page">{labels.thumbnailPage(page)}</span>
                    </button>
                  </div>
                {/each}
              </div>
            </section>

            <section class="preview-panel" aria-label={labels.previewTitle}>
              <div class="preview-nav">
                <button
                  type="button"
                  class="nav-button"
                  aria-label={labels.previousPage}
                  disabled={inserting || currentPage <= 1}
                  onclick={() => setCurrentPage(currentPage - 1)}
                ><ControlIcon name="left" size={18} /></button>
                <span class="page-indicator" aria-live="polite">{labels.currentPage(currentPage, numPages)}</span>
                <button
                  type="button"
                  class="nav-button"
                  aria-label={labels.nextPage}
                  disabled={inserting || currentPage >= numPages}
                  onclick={() => setCurrentPage(currentPage + 1)}
                ><ControlIcon name="right" size={18} /></button>
              </div>
              <div
                class="preview-frame"
                data-pdf-preview-page={currentPage}
                data-pdf-preview-state={previewStatus}
              >
                <div
                  class="preview-canvas-host"
                  role="img"
                  aria-label={labels.previewLabel(currentPage)}
                  bind:this={previewHost}
                ></div>
                {#if previewStatus === "loading"}
                  <span class="preview-state" role="status" aria-live="polite">{labels.previewing(currentPage)}</span>
                {/if}
                {#if previewStatus === "error" && previewError}
                  <p class="alert preview-error" role="alert">{errorText(previewError)}</p>
                {/if}
              </div>
            </section>
          </div>

          <section class="selection-panel">
            <h3>{labels.selectionTitle}</h3>
            <p class="hint">{labels.selectionHint}</p>
            <fieldset class="output-mode" data-pdf-output-mode={outputMode}>
              <legend>{labels.outputModeTitle}</legend>
              <label class="output-option" class:checked={outputMode === "layers"}>
                <input
                  type="radio"
                  name="pdf-output-mode"
                  value="layers"
                  checked={outputMode === "layers"}
                  disabled={inserting}
                  onchange={() => (outputMode = "layers")}
                />
                <span>
                  <strong>{labels.outputModeLayers}</strong>
                  <small>{labels.outputModeLayersHint}</small>
                </span>
              </label>
              <label class="output-option" class:checked={outputMode === "pages"}>
                <input
                  type="radio"
                  name="pdf-output-mode"
                  value="pages"
                  checked={outputMode === "pages"}
                  disabled={inserting}
                  onchange={() => (outputMode = "pages")}
                />
                <span>
                  <strong>{labels.outputModePages}</strong>
                  <small>{labels.outputModePagesHint}</small>
                </span>
              </label>
            </fieldset>
            <div class="selection-actions">
              <button type="button" disabled={inserting} onclick={selectCurrent}>{labels.selectCurrent}</button>
              <button type="button" disabled={inserting} onclick={selectAll}>{labels.selectAll}</button>
              <button type="button" disabled={inserting} onclick={clearSelection}>{labels.clearSelection}</button>
            </div>
            <label class="range-label" for="pdf-page-range">{labels.rangeLabel}</label>
            <input
              id="pdf-page-range"
              class="range-input"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              bind:this={rangeInput}
              value={rangeText}
              placeholder={labels.rangePlaceholder}
              aria-describedby="pdf-range-hint pdf-range-feedback"
              aria-invalid={rangeError ? "true" : undefined}
              disabled={inserting}
              oninput={onRangeInput}
            />
            <p id="pdf-range-hint" class="hint">{labels.rangeHint}</p>
            {#if rangeError}
              <p id="pdf-range-feedback" class="range-error" role="alert">{rangeErrorText(rangeError)}</p>
            {:else if selectedPages.length === 0}
              <p id="pdf-range-feedback" class="range-error" role="status">{labels.selectionEmpty}</p>
            {:else}
              <p id="pdf-range-feedback" class="selection-summary" role="status" data-pdf-selection-summary>
                {labels.selectionSummary(formatPdfPageRange(selectedPages), selectedPages.length)}
              </p>
            {/if}
          </section>
        {/if}

        <p class="stage-note">{outputMode === "pages" ? labels.pagesStageNote : labels.stageNote}</p>
      </div>

      <footer class="actions">
        {#if insertError}
          <p id="pdf-insert-error" class="alert insert-error" role="alert">{errorText(insertError)}</p>
        {/if}
        <button class="cancel pdf-pages-cancel" type="button" onclick={cancel}>{labels.cancel}</button>
        <button
          class="insert pdf-pages-insert"
          type="button"
          aria-describedby={insertError ? "pdf-insert-error" : undefined}
          disabled={!canInsert}
          onclick={confirmInsert}
        >{inserting
          ? labels.inserting
          : outputMode === "pages"
            ? labels.insertPages(selectedPages.length)
            : labels.insert(selectedPages.length)}</button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 16px;
    background: var(--i7-backdrop);
  }
  .dialog {
    width: min(760px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-l);
    background: var(--raised);
    box-shadow: var(--shadow-lg);
    color: var(--ink);
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-bottom: 1.5px solid var(--ink);
    background: var(--paper);
    position: sticky;
    top: 0;
    z-index: 1;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    letter-spacing: .4px;
    overflow-wrap: anywhere;
  }
  .dialog-close {
    flex: none;
    width: 26px;
    height: 26px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 16px/1 var(--font-ui);
    cursor: pointer;
  }
  .dialog-close:hover, .dialog-close:focus-visible { background: var(--paper-2); }
  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 14px 16px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }
  .file-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .file-name {
    flex: 1 1 180px;
    min-width: 0;
    font: 12px var(--font-mono);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .page-count {
    flex: none;
    color: var(--ink-2);
    font: 11px var(--font-mono);
  }
  .choose {
    flex: none;
    padding: 6px 10px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 600 11.5px var(--font-ui);
    cursor: pointer;
  }
  .choose:hover, .choose:focus-visible { background: var(--paper-2); }
  .choose:disabled, button:disabled { opacity: .5; cursor: default; }
  .limits, .hint, .stage-note {
    margin: 0;
    color: var(--ink-3);
    font-size: 12px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .empty {
    border: 1px dashed var(--line-2);
    border-radius: var(--r-s);
    padding: 18px 14px;
    background: var(--paper);
    text-align: center;
  }
  .empty strong { display: block; font-size: 12.5px; }
  .status { margin: 4px 0; color: var(--ink-2); font-size: 12px; }
  .alert {
    margin: 0;
    padding: 8px 10px;
    border: 1.5px solid var(--red-2);
    border-radius: var(--r-s);
    background: var(--i7-danger-bg);
    color: var(--ink);
    font-size: 11.5px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .pages-layout {
    flex: none;
    display: grid;
    grid-template-columns: 156px minmax(0, 1fr);
    gap: 12px;
    min-height: 0;
  }
  .thumbnails {
    min-width: 0;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
    overflow: hidden;
  }
  .thumb-scroll {
    max-height: 292px;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .thumb-item {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    padding: 4px;
    border: 1.5px solid transparent;
    border-radius: var(--r-s);
    background: var(--raised);
  }
  .thumb-item.current {
    border-color: var(--i7-accent);
    box-shadow: inset 3px 0 var(--i7-accent);
  }
  .thumb-item.selected { background: var(--i7-open-bg); }
  .thumb-check {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 24px;
    cursor: pointer;
  }
  .thumb-check input { margin: 0; cursor: pointer; }
  .thumb-button {
    flex: 1;
    min-width: 0;
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 2px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--ink-2);
    font: 12px var(--font-ui);
    cursor: pointer;
  }
  .thumb-item:not(.selected, .current) .thumb-button:hover:enabled { background: var(--i7-hover); }
  .thumb-item.current .thumb-button { color: var(--i7-selected-text); font-weight: 600; }
  .thumb-frame {
    flex: none;
    width: 100%;
    height: 64px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border: 1px solid var(--line-2);
    border-radius: 2px;
    background: #fff;
  }
  .thumb-canvas {
    display: block;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    background: #fff;
  }
  .thumb-canvas[width="0"] { display: none; }
  .thumb-page { overflow-wrap: anywhere; }
  .thumb-error {
    position: absolute;
    top: 3px;
    right: 3px;
    display: inline-block;
    min-width: 16px;
    padding: 0 3px;
    background: var(--i7-danger-bg);
    border: 1px solid var(--red-2);
    border-radius: var(--r-s);
    color: var(--red-2);
    font-weight: 700;
  }
  .preview-panel { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .preview-nav {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .nav-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    width: 28px;
    height: 26px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 15px/1 var(--font-ui);
    cursor: pointer;
  }
  .nav-button:hover, .nav-button:focus-visible { background: var(--paper-2); }
  .page-indicator { min-width: 94px; text-align: center; font: 11.5px var(--font-mono); }
  .preview-frame {
    flex: 1;
    min-height: 150px;
    max-height: 300px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px;
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--i7-thumb);
    overflow: auto;
  }
  .preview-canvas-host { display: flex; align-items: center; justify-content: center; max-width: 100%; }
  :global(.preview-canvas) {
    display: block;
    max-width: 100%;
    max-height: 280px;
    width: auto;
    height: auto;
    background: #fff;
    border: 1px solid var(--line-2);
  }
  .preview-state { color: var(--ink-2); font-size: 11.5px; }
  .preview-error { max-width: 100%; }
  .selection-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--line-2);
  }
  .selection-panel h3 { margin: 0; font-size: 12px; }
  .output-mode {
    margin: 0 0 10px;
    padding: 0;
    border: 0;
    display: grid;
    gap: 6px;
  }
  .output-mode legend {
    padding: 0;
    margin-bottom: 5px;
    font: 11px var(--font-mono);
    color: var(--ink-2);
  }
  .output-option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 7px 9px;
    border: 1.5px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--raised);
    cursor: pointer;
  }
  .output-option.checked {
    border-color: var(--i7-selected-border);
    background: var(--i7-open-bg);
    color: var(--i7-selected-text);
  }
  .output-option input {
    flex: none;
    margin-top: 2px;
  }
  .output-option span {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .output-option strong { font-size: 12px; }
  .output-option small { font-size: 12px; line-height: 1.4; color: var(--ink-2); }
  .selection-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .selection-actions button {
    padding: 5px 8px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 12px var(--font-ui);
    cursor: pointer;
  }
  .selection-actions button:hover, .selection-actions button:focus-visible { background: var(--paper-2); }
  .range-label { font-size: 11.5px; font-weight: 600; }
  .range-input {
    width: 100%;
    min-height: 30px;
    padding: 5px 8px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--paper);
    color: var(--ink);
    font: 11.5px var(--font-mono);
  }
  .range-input[aria-invalid="true"] { border-color: var(--red-2); }
  .range-error { margin: 0; color: var(--red-2); font-size: 12px; line-height: 1.45; }
  .selection-summary { margin: 0; color: var(--ink-2); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
  .actions { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
  .insert-error {
    flex: 0 0 100%;
    min-width: 0;
    max-height: 40vh;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .actions button {
    padding: 7px 12px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    font: 600 12px var(--font-ui);
    cursor: pointer;
  }
  .insert:disabled { opacity: .5; cursor: default; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  @media (max-width: 768px) {
    .backdrop { padding: 8px; }
    .dialog { width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
    .body { padding: 12px; }
    .pages-layout { grid-template-columns: minmax(0, 1fr); }
    .thumb-scroll { max-height: 132px; flex-direction: row; overflow-x: auto; overflow-y: hidden; }
    .thumb-item { flex: none; width: 104px; flex-direction: column; align-items: stretch; }
    .thumb-check { width: 100%; justify-content: flex-start; height: 18px; }
    .thumb-button { width: 100%; }
    .thumb-frame { height: 52px; }
    .preview-frame { max-height: 240px; min-height: 120px; }
    :global(.preview-canvas) { max-height: 220px; }
    .actions { flex-wrap: wrap; }
  }
  @media (max-width: 360px) {
    .backdrop { padding: 4px; }
    .dialog { width: calc(100vw - 8px); max-height: calc(100vh - 8px); }
    .body { padding: 10px; }
  }
  .output-option:not(.checked):hover { background: var(--i7-option-hover); }
  .output-option:focus-within { outline: 2px solid var(--i7-focus); outline-offset: 1px; }
  .selection-actions button { min-height: 30px; }
  .thumb-scroll { scroll-padding: 5px; }
  .thumb-frame { background: var(--i7-thumb); }
  .file-name { overflow-wrap: anywhere; }
  .preview-error { color: var(--i7-danger); }
  .alert { background: var(--i7-danger-bg); }
</style>
