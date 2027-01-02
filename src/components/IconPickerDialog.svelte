<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { dragDialog } from "$/utils/dialog_drag";
  import { categories, counts, drawings, matches, normalize, type Category } from "$/icons/catalog";
  import { onMount, tick } from "svelte";
  import type { iconPickerText } from "$/locale/icon_picker";
  import type { ImageImportLabels } from "$/locale/image_import";
  import { FileUtils } from "$/utils/file_utils";
  import {
    SvgInsertCapacityError,
    SvgVectorImportError,
    loadSvgVectorFile,
    type SvgVectorErrorCode,
  } from "$/utils/svg_import";
  import { UserIconStoreError, userIconLibraryEmpty, userIconLoadError, userIcons } from "$/utils/user_icon_store";
  import { appConfig, setIconListMode } from "$/utils/app_config_store";
  import type { AppConfig, UserIcon } from "$/types";
  import {
    focusRoving,
    gridColumns,
    gridStepIndex,
    isArrowKey,
    isPlainNavKey,
    layoutAxis,
    stepWrappedIndex,
  } from "$/utils/roving_nav";

  interface Props {
    open: boolean;
    labels: typeof iconPickerText.en;
    errorLabels: ImageImportLabels;
    onClose: () => void;
    onPick: (icon: UserIcon) => Promise<void>;
  }

  let { open, labels, errorLabels, onClose, onPick }: Props = $props();

  let category = $state<Category>("all");
  let drawingFailed = $state(false);
  let gallery = $state<HTMLDivElement>();
  const nameKey = $derived(labels.nameKey === "zh" ? "zh" : "en");
  const SVG_ACCEPT = "image/svg+xml,.svg";
  let search = $state("");
  let busyVector = $state<string>();
  let importing = $state(false);
  // Keep error codes rather than formatted text so a language switch
  // re-renders every visible message in the new interface language.
  let importFailures = $state<{ code: SvgVectorErrorCode; fileName: string }[]>([]);
  let importFailed = $state(false);
  let storeFailure = $state<"conflict" | "storage" | null>(null);
  let importedCount = $state(0);
  let insertFailure = $state<{ name: string; code: "damaged" | "too-complex" | "capacity" } | null>(null);
  let searchInput = $state<HTMLInputElement>();
  let importButton = $state<HTMLButtonElement>();
  let deleteMode = $state(false);
  let deletingIndex = $state<number>();
  let deletedName = $state("");
  let deleteFailure = $state<{
    name: string;
    code: "missing" | "conflict" | "storage" | "unknown";
  } | null>(null);
  let dialog = $state<HTMLElement>();
  let sourceFocusSurface: "modes" | "select" | null = null;
  let modeOverride = $state<AppConfig["iconListMode"] | null>(null);
  let modeStorageFailed = $state(false);
  let compactLayout = $state(typeof window !== "undefined" && window.innerWidth <= 720);
  let sourceFocus = $state<AppConfig["iconListMode"]>();
  let categoryFocus = $state<Category>();
  let builtinFocusId = $state<string>();
  let ownFocusKey = $state<string>();

  const modes = ["both", "pack", "user"] as const;
  const mode = $derived(modeOverride ?? $appConfig.iconListMode);
  const words = $derived(search.trim().split(/\s+/).map(normalize).filter(Boolean));
  const vectors = $derived(drawings.filter(icon => matches(icon, category, words)));
  const total = $derived(vectors.length);
  const restrictedColors = $derived(vectors.some(icon =>
    icon.categories.some(group => group === "safety" || group === "fire" || group === "chemical")
  ));
  const activeSource = $derived(
    sourceFocus !== undefined && modes.includes(sourceFocus) ? sourceFocus : mode,
  );
  const activeCategory = $derived(
    categoryFocus !== undefined && categories.includes(categoryFocus) ? categoryFocus : category,
  );
  const activeBuiltinId = $derived(
    vectors.some(icon => icon.id === builtinFocusId) ? builtinFocusId : vectors[0]?.id,
  );
  const ownButtonsDisabled = $derived(importing || busyVector !== undefined || deletingIndex !== undefined);
  const builtinButtonsDisabled = $derived(deleteMode || busyVector !== undefined || importing);

  const syncCompactLayout = () => {
    const nextCompact = typeof window !== "undefined" && window.innerWidth <= 720;
    const previousCompact = compactLayout;
    if (nextCompact === previousCompact) {
      compactLayout = nextCompact;
      return;
    }
    const active = document.activeElement;
    const activeInModes = active instanceof HTMLElement && Boolean(active.closest(".modes"));
    const activeIsSelect = active instanceof HTMLSelectElement && active.id === "icon-list-mode";
    const focusLost = !active || active === document.body || active === document.documentElement ||
      !active.isConnected;
    const transferFocus =
      open && dialog &&
      (nextCompact
        ? activeInModes || (focusLost && sourceFocusSurface === "modes")
        : activeIsSelect || (focusLost && sourceFocusSurface === "select"));
    compactLayout = nextCompact;
    if (!transferFocus) return;
    void tick().then(() => {
      if (!open || !dialog || compactLayout !== nextCompact) return;
      // The browser may drop focus to the body before the resize event arrives.
      const current = document.activeElement;
      const currentLost = !current || current === document.body || current === document.documentElement ||
        !current.isConnected;
      const currentInModes = current instanceof HTMLElement && Boolean(current.closest(".modes"));
      const currentIsSelect = current instanceof HTMLSelectElement && current.id === "icon-list-mode";
      if (!(currentLost || (nextCompact ? currentInModes : currentIsSelect))) return;
      if (nextCompact) {
        const select = dialog.querySelector<HTMLSelectElement>("#icon-list-mode");
        if (select && !select.disabled) select.focus({ preventScroll: true });
      } else {
        const buttons = [...dialog.querySelectorAll<HTMLButtonElement>(".modes button")];
        const target = buttons.find(button => button.tabIndex === 0) ?? buttons[0];
        if (target && !target.disabled) target.focus({ preventScroll: true });
      }
    });
  };
  onMount(() => {
    syncCompactLayout();
    window.addEventListener("resize", syncCompactLayout);
    return () => window.removeEventListener("resize", syncCompactLayout);
  });

  const trackSourceFocus = (event: FocusEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.closest(".modes button")) sourceFocusSurface = "modes";
    else if (target.id === "icon-list-mode") sourceFocusSurface = "select";
    else sourceFocusSurface = null;
  };

  const sourceKeys = (event: KeyboardEvent) => {
    if (!isPlainNavKey(event) || compactLayout) return;
    const current = event.currentTarget as HTMLButtonElement;
    const group = current.closest(".modes");
    if (!group) return;
    const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
    const index = buttons.indexOf(current);
    if (index < 0) return;
    const next = stepWrappedIndex(index, event.key, layoutAxis(buttons, "horizontal"), buttons.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    focusRoving(buttons[next]);
  };

  const categoryKeys = (event: KeyboardEvent) => {
    if (!isPlainNavKey(event)) return;
    const current = event.currentTarget as HTMLButtonElement;
    const group = current.closest("nav");
    if (!group) return;
    const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
    const index = buttons.indexOf(current);
    if (index < 0) return;
    const fallbackAxis = compactLayout ||
      (typeof window !== "undefined" && window.innerWidth <= 720) ? "horizontal" : "vertical";
    const next = stepWrappedIndex(index, event.key, layoutAxis(buttons, fallbackAxis), buttons.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    focusRoving(buttons[next]);
  };

  const iconGridFallbackColumns = () => {
    const width = typeof window !== "undefined" ? window.innerWidth : 1366;
    const compact = width <= 720;
    const dialogWidth = Math.min(1080, width - 32);
    const navigation = !compact && mode !== "user" ? 192 : 0;
    const horizontalPadding = compact ? 18 : 32;
    const available = Math.max(0, dialogWidth - navigation - horizontalPadding - 8);
    const minimum = compact ? 74 : 88;
    const gap = 8;
    return Math.max(1, Math.floor((available + gap) / (minimum + gap)));
  };

  const gridKeys = (event: KeyboardEvent) => {
    if (!isPlainNavKey(event) || !isArrowKey(event.key)) return;
    const current = event.currentTarget as HTMLButtonElement;
    const group = current.parentElement;
    if (!group) return;
    const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
    const index = buttons.indexOf(current);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (current.disabled) return;
    const columns = gridColumns(buttons, iconGridFallbackColumns());
    const next = gridStepIndex(index, event.key, columns, buttons.length);
    if (next !== null) focusRoving(buttons[next]);
  };

  $effect(() => {
    // Start at the first matching row after narrowing or clearing the results.
    void vectors;
    if (gallery) gallery.scrollTop = 0;
  });
  const libraryUnreadable = $derived(Boolean($userIconLoadError));
  const libraryEmpty = $derived($userIconLibraryEmpty && !libraryUnreadable);
  const compact = $derived(mode === "both" && category === "all" && libraryEmpty);
  const ownIcons = $derived.by(() => {
    // Key cards by the record itself, not by list position. If another tab
    // removes an earlier icon while one is pressed or focused, the same card
    // must keep the icon the employee chose instead of adopting its neighbour.
    // The occurrence suffix keeps legacy libraries with identical records
    // readable; unlike NiimBlue's name key it also separates same-named SVGs.
    const occurrences = new Map<string, number>();
    return $userIcons.map(icon => {
      const identity = JSON.stringify([icon.name, icon.data]);
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      return {
        ...icon,
        key: JSON.stringify([icon.name, icon.data, occurrence]),
        thumbnail: `data:image/svg+xml;base64,${FileUtils.base64str(icon.data)}`,
      };
    });
  });
  type OwnIconView = (typeof ownIcons)[number];
  const activeOwnKey = $derived(
    ownIcons.some(icon => icon.key === ownFocusKey) ? ownFocusKey : ownIcons[0]?.key,
  );

  $effect(() => {
    if (!open) {
      deleteMode = false;
      deletingIndex = undefined;
      sourceFocus = undefined;
      categoryFocus = undefined;
      builtinFocusId = undefined;
      ownFocusKey = undefined;
      sourceFocusSurface = null;
      return;
    }
    let cancelled = false;
    search = "";
    category = "all";
    sourceFocus = undefined;
    categoryFocus = undefined;
    builtinFocusId = undefined;
    ownFocusKey = undefined;
    sourceFocusSurface = null;
    drawingFailed = false;
    importFailures = [];
    importFailed = false;
    storeFailure = null;
    importedCount = 0;
    insertFailure = null;
    deleteMode = false;
    deletingIndex = undefined;
    deletedName = "";
    deleteFailure = null;
    userIcons.refresh();
    void tick().then(() => {
      if (!cancelled) searchInput?.focus();
    });
    return () => {
      cancelled = true;
    };
  });

  const addOwn = async () => {
    if (importing || libraryUnreadable) return;
    importing = true;
    importFailures = [];
    importFailed = false;
    storeFailure = null;
    importedCount = 0;
    insertFailure = null;
    try {
      const files = Array.from(await FileUtils.pickFileAsync(SVG_ACCEPT, true));
      if (files.length === 0) return;

      const accepted: { name: string; data: string }[] = [];
      const failures: { code: SvgVectorErrorCode; fileName: string }[] = [];
      for (const file of files) {
        try {
          const vector = await loadSvgVectorFile(file);
          accepted.push({ name: file.name, data: vector.source });
          vector.object.dispose();
        } catch (error) {
          console.error("An own icon file could not be read:", error);
          failures.push({
            code: error instanceof SvgVectorImportError ? error.code : "svg-decode",
            fileName: file.name,
          });
        }
      }
      // A mixed selection keeps every valid file usable and reports the rest.
      importFailures = failures;
      if (accepted.length === 0) return;

      try {
        const added = await userIcons.add(accepted);
        importedCount = added.length;
      } catch (error) {
        console.error("Saving own icons failed:", error);
        if (error instanceof UserIconStoreError && error.code === "conflict") {
          storeFailure = "conflict";
        } else if (error instanceof UserIconStoreError && error.code === "unreadable") {
          userIconLoadError.set(error);
        } else {
          storeFailure = "storage";
        }
      }
    } catch (error) {
      console.error("Choosing own icons failed:", error);
      importFailed = true;
    } finally {
      importing = false;
    }
  };

  const changeMode = (next: AppConfig["iconListMode"]) => {
    sourceFocus = next;
    drawingFailed = false;
    modeStorageFailed = false;
    deleteFailure = null;
    deletedName = "";
    insertFailure = null;
    if (mode !== next) deleteMode = false;
    if (next === "both") {
      category = "all";
      categoryFocus = "all";
    }
    try {
      setIconListMode(next);
      modeOverride = null;
    } catch (error) {
      console.error("Saving the icon source choice failed:", error);
      // Keep the chosen source usable for this page while storage is blocked.
      modeOverride = next;
      modeStorageFailed = true;
    }
  };

  const toggleDeleteMode = () => {
    if (importing || libraryUnreadable) return;
    // In the compact row the exit button disappears with delete mode.
    if (compact && deleteMode) importButton?.focus({ preventScroll: true });
    deleteMode = !deleteMode;
    deletedName = "";
    deleteFailure = null;
    insertFailure = null;
  };

  const removeOwn = async (icon: OwnIconView, index: number) => {
    if (importing || busyVector !== undefined || deletingIndex !== undefined) return;
    const operationDialog = dialog;
    deletingIndex = index;
    deletedName = "";
    deleteFailure = null;
    try {
      await userIcons.remove({ name: icon.name, data: icon.data });
      deletedName = icon.name;
    } catch (error) {
      console.error("Removing an own icon failed:", error);
      if (error instanceof UserIconStoreError) {
        if (error.code === "unreadable") {
          userIconLoadError.set(error);
        } else if (error.code === "missing" || error.code === "conflict") {
          deleteFailure = { name: icon.name, code: error.code };
          userIcons.refresh();
        } else {
          deleteFailure = { name: icon.name, code: "storage" };
        }
      } else {
        deleteFailure = { name: icon.name, code: "unknown" };
      }
    } finally {
      deletingIndex = undefined;
    }
    await tick();
    if (dialog !== operationDialog) return;
    restoreDeleteFocus();
  };

  const restoreDeleteFocus = () => {
    if (!open || !dialog?.isConnected) return;
    const active = document.activeElement;
    const focusLost = !active || active === document.body || active === document.documentElement ||
      !active.isConnected;
    if (!focusLost) return;
    const candidates = [
      ...(deleteMode ? [dialog.querySelector<HTMLButtonElement>(".delete-own")] : []),
      dialog.querySelector<HTMLButtonElement>(".add-own"),
      dialog.querySelector<HTMLButtonElement>(".delete-own"),
      dialog.querySelector<HTMLInputElement>("#icon-search"),
      dialog.querySelector<HTMLButtonElement>(".dialog-close"),
    ];
    const target = candidates.find((element): element is HTMLButtonElement | HTMLInputElement =>
      Boolean(
        element && element.isConnected && !element.disabled && element.tabIndex >= 0 &&
        !element.closest("[hidden], [inert]")
      )
    );
    if (target) focusRoving(target);
  };

  const pickVector = async (icon: UserIcon, builtIn = false) => {
    if (deleteMode || importing || busyVector !== undefined || deletingIndex !== undefined) return;
    busyVector = icon.name;
    drawingFailed = false;
    insertFailure = null;
    try {
      await onPick({ name: icon.name, data: icon.data });
      onClose();
    } catch (error) {
      console.error("Inserting an SVG icon failed:", error);
      if (builtIn && !(error instanceof SvgInsertCapacityError)) {
        drawingFailed = true;
        return;
      }
      insertFailure = {
        name: icon.name,
        code: error instanceof SvgInsertCapacityError
          ? "capacity"
          : error instanceof SvgVectorImportError && error.code === "svg-complex"
            ? "too-complex"
            : "damaged",
      };
    } finally {
      busyVector = undefined;
    }
  };

  const closeFromBackdrop = (event: MouseEvent) => {
    if (event.target === event.currentTarget) onClose();
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };
</script>

<svelte:window onkeydowncapture={onKeydown} />

{#if open}
  <div class="backdrop" role="presentation" onclick={closeFromBackdrop}>
    <div
      class="dialog"
      {@attach focusEditorDialog}
      bind:this={dialog}
      onfocusin={trackSourceFocus}
      data-i7-dialog="icons" role="dialog"
      aria-modal="true"
      aria-labelledby="icon-picker-title"
      tabindex="-1"
    >
      <header class="dlg-head" data-dialog-handle {@attach dragDialog}>
        <h2 id="icon-picker-title">{labels.title}</h2>
        <button class="x dialog-close" type="button" onclick={onClose} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </header>

      <div class="source-bar">
        <div class="modes" role="group" aria-label={labels.sourceLabel}>
          {#each modes as choice}
            <button type="button" aria-pressed={mode === choice}
              tabindex={compactLayout ? -1 : activeSource === choice ? 0 : -1}
              onfocus={() => {
                if (!compactLayout) {
                  sourceFocus = choice;
                  sourceFocusSurface = "modes";
                }
              }}
              onkeydown={sourceKeys}
              onclick={() => changeMode(choice)}>
              {choice === "both" ? labels.sourceBoth : choice === "pack" ? labels.library : labels.ownTitle}
            </button>
          {/each}
        </div>
        <div class="mode-row">
          <label for="icon-list-mode">{labels.sourceLabel}</label>
          <select
            id="icon-list-mode"
            value={mode}
            aria-label={labels.sourceLabel}
            tabindex={compactLayout ? undefined : -1}
            onfocus={() => { sourceFocusSurface = "select"; }}
            onchange={(event) => changeMode(event.currentTarget.value as AppConfig["iconListMode"])}
          >
            <option value="both">{labels.sourceBoth}</option>
            <option value="user">{labels.sourceUser}</option>
            <option value="pack">{labels.sourcePack}</option>
          </select>
        </div>
      </div>
      <div class="body" class:own-only={mode === "user"}>
        {#if mode !== "user"}
          <nav aria-label={labels.byUse}>
            {#each categories as key}
              <button type="button" aria-pressed={category === key} data-category={key}
                tabindex={activeCategory === key ? 0 : -1}
                onfocus={() => { categoryFocus = key; }}
                onkeydown={categoryKeys}
                onclick={() => { categoryFocus = key; category = key; drawingFailed = false; deleteMode = false; }}>
                <span>{labels.categories[key]}</span><small>{counts[key]}</small>
              </button>
            {/each}
          </nav>
        {/if}
        <div class="content">
          {#if modeStorageFailed}
            <p class="error" role="alert">{labels.modeStorageFailed}</p>
          {/if}

          <div class="search-row">
            <input
              id="icon-search"
              bind:this={searchInput}
              bind:value={search}
              type="search"
              autocomplete="off"
              spellcheck="false"
              placeholder={labels.searchPlaceholder}
              aria-label={labels.search}
              aria-describedby={mode === "user" ? "icon-search-note" : undefined}
              disabled={mode === "user"}
            />
            {#if mode !== "user"}
              <span class="count" role="status" aria-live="polite">{labels.count(total)}</span>
            {/if}
          </div>

          {#if drawingFailed}
            <p class="error" role="alert">{labels.drawingFailure}</p>
          {/if}
          {#if insertFailure}
            <p class="error" role="alert">
              {insertFailure.code === "too-complex"
                ? labels.ownInsertTooComplex(insertFailure.name)
                : insertFailure.code === "capacity"
                  ? labels.ownInsertNoCapacity(insertFailure.name)
                  : labels.ownInsertFailed(insertFailure.name)}
            </p>
          {/if}

          {#if mode !== "pack" && (mode === "user" || category === "all")}
            <section class="own" class:compact aria-labelledby="own-icons-title">
              <div class="own-head">
                <h3 id="own-icons-title">{labels.ownTitle}</h3>
                {#if compact}
                  <span class="own-empty">{labels.ownEmptyShort}</span>
                {:else}
                  <span class="own-count">{labels.ownCount(ownIcons.length)}</span>
                {/if}
              </div>

              <div class="own-actions">
                <button
                  class="add-own"
                  bind:this={importButton}
                  type="button"
                  disabled={importing || libraryUnreadable}
                  aria-label={labels.addOwnLabel}
                  onclick={() => void addOwn()}
                >
                  {importing ? labels.importing : labels.addOwn}
                </button>
                {#if !compact || deleteMode}
                  <button
                    class="delete-own"
                    class:active={deleteMode}
                    type="button"
                    aria-pressed={deleteMode}
                    aria-label={deleteMode ? labels.exitDeleteMode : labels.deleteMode}
                    disabled={importing || libraryUnreadable}
                    onclick={toggleDeleteMode}
                  >
                    {deleteMode ? labels.exitDeleteMode : labels.deleteMode}
                  </button>
                {/if}
                {#if !compact}<span class="own-hint">{labels.ownHint}</span>{/if}
              </div>

              {#if deleteMode}
                <p class="delete-note" role="status">{labels.deleteModeHint}</p>
              {/if}

              {#if libraryUnreadable}
                <p class="error" role="alert">{labels.ownReadFailed}</p>
              {/if}

              {#if importedCount > 0}
                <p class="status" role="status" aria-live="polite">{labels.imported(importedCount)}</p>
              {/if}

              {#if deletedName}
                <p class="status" role="status" aria-live="polite">{labels.ownDeleted(deletedName)}</p>
              {/if}

              {#if importFailed || importFailures.length > 0 || storeFailure}
                <p class="error" role="alert">
                  {importFailures.map(failure => errorLabels[failure.code](failure.fileName)).join(" ")}
                  {#if importFailed}{labels.ownImportFailed}{/if}
                  {#if storeFailure}
                    {storeFailure === "conflict" ? labels.ownConflict : labels.ownStorageFailed}
                  {/if}
                </p>
              {/if}

              {#if deleteFailure}
                <p class="error" role="alert">
                  {deleteFailure.code === "missing"
                    ? labels.ownDeleteMissing(deleteFailure.name)
                    : deleteFailure.code === "conflict"
                      ? labels.ownDeleteConflict(deleteFailure.name)
                      : deleteFailure.code === "storage"
                        ? labels.ownDeleteStorageFailed(deleteFailure.name)
                        : labels.ownDeleteFailed(deleteFailure.name)}
                </p>
              {/if}

              <div class="own-grid" aria-busy={importing || deletingIndex !== undefined}>
                {#each ownIcons as icon, index (icon.key)}
                  <button
                    class="own-btn"
                    class:busy={busyVector === icon.name}
                    class:delete-armed={deleteMode}
                    class:removing={deletingIndex === index}
                    type="button"
                    tabindex={ownButtonsDisabled ? undefined : activeOwnKey === icon.key ? 0 : -1}
                    title={icon.name}
                    aria-label={deleteMode
                      ? labels.deleteOwnLabel(icon.name)
                      : labels.ownResultLabel(icon.name)}
                    disabled={ownButtonsDisabled}
                    onfocus={() => { ownFocusKey = icon.key; }}
                    onkeydown={gridKeys}
                    onclick={() => {
                      if (deleteMode) void removeOwn(icon, index);
                      else void pickVector(icon);
                    }}
                  >
                    <span class="frame"><img src={icon.thumbnail} alt="" draggable="false" /></span>
                    <span class="own-name">{icon.name}</span>
                  </button>
                {/each}
              </div>

              {#if libraryEmpty && !compact}
                <p class="own-empty">{labels.ownEmpty}</p>
              {/if}
            </section>
          {/if}

          {#if mode === "user"}
            <p class="hint" id="icon-search-note">{labels.searchUnavailableUser}</p>
          {:else}
            {#if restrictedColors}
              <p class="hint notice">{labels.notice}</p>
            {/if}
            {#if deleteMode}
              <p class="hint delete-protected">{labels.builtinDeleteProtected}</p>
            {/if}

            <div class="icons" bind:this={gallery} aria-busy={busyVector !== undefined}>
              {#each vectors as icon (icon.id)}
                <button class="icon-btn" type="button" data-symbol={icon.id}
                  tabindex={builtinButtonsDisabled ? undefined : activeBuiltinId === icon.id ? 0 : -1}
                  title={[icon[nameKey], icon.code].filter(Boolean).join(" · ")}
                  aria-label={labels.resultLabel(icon[nameKey]) + (icon.code ? " · " + icon.code : "")}
                  disabled={builtinButtonsDisabled}
                  onfocus={() => { builtinFocusId = icon.id; }}
                  onkeydown={gridKeys}
                  onclick={() => void pickVector({ name: icon[nameKey], data: icon.data }, true)}>
                  <span class="frame">
                    <img src={"data:image/svg+xml;base64," + FileUtils.base64str(icon.data)} alt="" draggable="false" />
                  </span>
                  <span>{icon[nameKey]}</span>
                </button>
              {/each}
              {#if total === 0}
                <p class="empty">{labels.empty}</p>
              {/if}
            </div>
            <div class="foot">{labels.libraryHint}</div>
          {/if}
        </div>
      </div>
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
    background: var(--i7-backdrop);
  }

  .dialog {
    width: min(1080px, calc(100vw - 32px));
    height: min(760px, calc(100dvh - 40px));
    max-height: calc(100vh - 48px);
    display: flex;
    flex-direction: column;
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    background: var(--raised);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .dlg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 13px 16px;
    border-bottom: 1.5px solid var(--ink);
    background: var(--paper);
  }

  .dlg-head h2 {
    margin: 0;
    font-size: 14px;
    text-transform: uppercase;
    letter-spacing: .8px;
  }

  .mode-row {
    display: none;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .mode-row label {
    flex: none;
    color: var(--ink-2);
    font: 600 11px var(--font-ui);
  }

  .mode-row select {
    flex: 1 1 auto;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border: 1.5px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
    color: var(--ink);
    font: 12px var(--font-ui);
  }

  .mode-row select:focus {
    outline: none;
    border-color: var(--ink);
    box-shadow: 0 0 0 2px var(--i7-focus-halo);
  }

  .own-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }

  .own-head h3 {
    margin: 0;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: .7px;
  }

  .own-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 8px;
  }

  .add-own {
    flex: none;
    height: 28px;
    padding: 0 10px;
    border: 1.5px solid var(--ink);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink);
    font: 600 11px var(--font-ui);
    cursor: pointer;
  }

  .add-own:hover:not(:disabled) {
    background: var(--paper-2);
  }

  .add-own:disabled {
    opacity: .55;
    cursor: default;
  }

  .delete-own {
    flex: none;
    height: 28px;
    padding: 0 10px;
    border: 1.5px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--raised);
    color: var(--ink-2);
    font: 600 11px var(--font-ui);
    cursor: pointer;
  }

  .delete-own:hover:not(:disabled, .active) {
    border-color: var(--red-2);
    color: var(--red-2);
  }

  .delete-own.active {
    border-color: var(--red-2);
    background: var(--red-2);
    color: var(--paper);
  }

  .delete-own:disabled {
    opacity: .55;
    cursor: default;
  }

  .own-hint {
    color: var(--ink-3);
    font-size: 11px;
    line-height: 1.4;
  }

  .delete-note {
    margin: 8px 0 0;
    padding: 7px 9px;
    border-left: 3px solid var(--red-2);
    background: var(--paper);
    color: var(--ink-2);
    font-size: 11px;
    line-height: 1.45;
  }

  .delete-protected {
    color: var(--red-2);
  }

  .own-empty {
    margin: 6px 0 0;
    padding: 6px;
    border: 1px dashed var(--line-2);
    border-radius: var(--r-s);
    color: var(--ink-3);
    font-size: 11.5px;
    text-align: center;
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .search-row input {
    flex: 1 1 auto;
    min-width: 0;
    height: 30px;
    padding: 0 9px;
    border: 1.5px solid var(--line-2);
    border-radius: var(--r-s);
    background: var(--paper);
    color: var(--ink);
    font: 12px var(--font-ui);
  }

  .search-row input:focus {
    outline: none;
    border-color: var(--ink);
    box-shadow: 0 0 0 2px var(--i7-focus-halo);
  }

  .search-row input:disabled {
    background: var(--paper-2);
    color: var(--ink-3);
    cursor: default;
  }

  .count {
    flex: none;
    color: var(--ink-3);
    font: 11.5px var(--font-ui);
    text-transform: uppercase;
    letter-spacing: .5px;
  }

  .own-count {
    flex: none;
    color: var(--ink-3);
    font: 11.5px var(--font-ui);
    text-transform: uppercase;
    letter-spacing: .5px;
  }

  .hint,
  .status,
  .error,
  .empty {
    margin: 9px 0 0;
    font-size: 11.5px;
    line-height: 1.45;
  }

  .hint { color: var(--ink-3); }
  .status { color: var(--ink-2); }
  .error { color: var(--red-2); }
  .empty { color: var(--ink-3); text-align: center; padding: 18px 0 6px; }

  .source-bar, .modes { display: flex; align-items: center; gap: 6px; }
  .source-bar {
    padding: 7px 16px;
    border-bottom: 1px solid var(--line);
  }
  .source-bar button, nav button {
    background: transparent;
    color: var(--ink);
    font: 600 12px var(--font-ui);
    border: 1px solid transparent;
    border-radius: var(--r-s);
    padding: 7px 10px;
    cursor: pointer;
  }
  .source-bar button:hover, nav button:enabled:not([aria-pressed="true"]):hover { background: var(--paper-2); }
  button[aria-pressed="true"]:not(.delete-own) { background: var(--paper-2); border-color: var(--line-2); }
  nav button[aria-pressed="true"]:not(.delete-own) {
    color: var(--i7-selected-text);
    border-color: var(--i7-selected-border);
    background: var(--i7-open-bg);
  }
  .source-bar button:focus-visible, .delete-own:focus-visible,
  .icon-btn:focus-visible, .own-btn:focus-visible {
    outline: 2px solid var(--i7-focus); outline-offset: 1px;
  }
  .delete-own.active:hover { color: var(--i7-white); }
  .body { display: grid; grid-template-columns: 192px minmax(0, 1fr); min-height: 0; flex: 1; }
  .body.own-only { grid-template-columns: minmax(0, 1fr); }
  nav { overflow: auto; border-right: 1px solid var(--line); padding: 10px; background: var(--paper); }
  nav button {
    display: flex;
    width: 100%;
    min-height: 36px;
    align-items: center;
    justify-content: space-between;
    text-align: left;
    gap: 8px;
    margin-bottom: 3px;
  }
  nav small { font: 11px var(--font-mono); color: var(--ink-2); }
  .content { overflow: auto; display: flex; flex-direction: column; padding: 14px 16px; }
  .content > :is(.search-row, .own, p, .foot) { flex-shrink: 0; }
  .notice { color: var(--ink-2); }
  .own { margin: 12px 0 4px; }
  .own-head { margin-bottom: 6px; }
  .own-actions { flex-wrap: wrap; gap: 6px; }
  .own-hint { flex: 1 1 220px; }
  .own.compact { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; }
  .compact .own-head { align-items: center; margin: 0; }
  .compact .own-empty { margin: 0; padding: 0; border: 0; }
  .compact .own-actions { margin: 0; }
  .compact > p { flex-basis: 100%; margin: 0; }
  .icons, .own-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
    gap: 11px 8px;
    align-content: start;
    margin-top: 10px;
    padding: 4px;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .icons { flex: 1 0 160px; }
  .own-grid { max-height: 120px; }
  .own-only .own-grid { max-height: none; }
  .own-only .search-row { display: none; }
  .own-grid:empty { display: none; }
  .icon-btn, .own-btn {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    min-width: 0;
    padding: 0;
    gap: 5px;
    background: none;
    border: 0;
    color: var(--ink);
    font: 11.5px/1.3 var(--font-ui);
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .frame {
    display: grid;
    place-items: center;
    height: 72px;
    background: var(--raised);
    border: 1px solid var(--line-2);
    border-radius: var(--r-s);
    pointer-events: none;
  }
  .frame img { width: 54px; height: 54px; object-fit: contain; }
  button:hover:not(:disabled) .frame, button:focus-visible .frame {
    border-color: var(--ink);
    background: var(--paper-2);
  }
  button:active:not(:disabled) .frame { box-shadow: inset 0 0 0 1px var(--ink); }
  .delete-armed .frame, .delete-armed:hover:not(:disabled) .frame { border-color: var(--red-2); }
  .delete-armed { color: var(--red-2); }
  .icon-btn:disabled, .own-btn:disabled { opacity: .45; cursor: default; }
  .empty { grid-column: 1 / -1; }
  .foot { padding-top: 8px; border-top: 1px solid var(--line); color: var(--ink-2); font-size: 11px; }
  @media (max-width: 720px) {
    .dialog { width: calc(100vw - 14px); max-height: calc(100dvh - 16px); height: 100%; }
    .dlg-head, .source-bar { padding: 6px 10px; }
    .modes, .mode-row label { display: none; }
    .mode-row { display: flex; flex: 1; }
    .body { display: flex; flex-direction: column; }
    nav { display: flex; flex: none; padding: 5px 9px; border: 0; border-bottom: 1px solid var(--line); }
    nav button { width: auto; flex: none; margin: 0; min-height: 30px; padding: 5px 8px; }
    .content { flex: 1; padding: 9px; }
    .search-row { flex-wrap: wrap; gap: 4px; }
    .search-row input { flex-basis: 270px; }
    .icons, .own-grid { grid-template-columns: repeat(auto-fill, minmax(74px, 1fr)); }
    .own-hint { flex-basis: 100%; }
  }
</style>
