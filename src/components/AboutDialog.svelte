<script lang="ts">
  import ControlIcon from "$/components/ControlIcon.svelte";
  import { dragDialog } from "$/utils/dialog_drag";
  import { tick } from "svelte";
  import { aboutInfo, previewEdition, projectNoticesUrl } from "$/about";
  import BrandLogo from "./BrandLogo.svelte";
  import { drawings } from "$/icons/catalog";
  import { iconPickerText } from "$/locale/icon_picker";
  import type { AboutLabels } from "$/locale/about";
  import { tabWrapTarget } from "$/utils/device_focus";

  interface Props {
    open: boolean;
    onClose: () => void;
    labels: AboutLabels;
    version?: string;
  }

  let { open, onClose, labels, version = "" }: Props = $props();

  const icons = $derived(labels.lang === "zh-CN" ? iconPickerText.zh_cn : iconPickerText.en);

  // Only an explicit NiimDesk release version replaces the preview status.
  // The version prop identifies the upstream LabelDesk package.
  const noticesUrl = projectNoticesUrl(import.meta.env.VITE_NIIMDECK_NOTICES_URL);
  // Accept a version tag, but never strip a prerelease suffix to imply a stable release.
  const productVersion = import.meta.env.VITE_NIIMDECK_VERSION?.trim().match(/^v?(\d+(?:\.\d+)*)$/i)?.[1];
  const internalVersion = import.meta.env.VITE_NIIMDESK_INTERNAL_VERSION;

  let dialog = $state<HTMLDivElement>();
  let creditsOpen = $state(false);
  let closeButton = $state<HTMLButtonElement>();

  // Opening moves focus into the dialog. Escape and Tab then act on the
  // dialog directly instead of depending on focus staying on the menu entry.
  $effect(() => {
    if (open) {
      void tick().then(() => {
        if (open) closeButton?.focus();
      });
    } else {
      creditsOpen = false;
    }
  });

  const onDialogKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || dialog === undefined) {
      // Keep editor shortcuts out of the modal.
      event.stopPropagation();
      return;
    }
    // Closed sections keep only their summary in the tab order.
    const focusables = [...dialog.querySelectorAll<HTMLElement>(
      "button:not([disabled]), summary, a[href]",
    )].filter(node => !node.closest("details:not([open]) > :not(summary)"));
    if (focusables.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const target = tabWrapTarget(
      focusables.length,
      focusables.indexOf(document.activeElement as HTMLElement),
      event.shiftKey,
    );
    if (target !== null) {
      event.preventDefault();
      focusables[target].focus();
    }
    event.stopPropagation();
  };
</script>

{#if open}
  <div class="backdrop" role="presentation" onclick={onClose}>
    <div
      class="dialog"
      data-i7-dialog="about" role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="about-title"
      aria-describedby="about-summary"
      lang={labels.lang}
      bind:this={dialog}
      onclick={(event) => event.stopPropagation()}
      onkeydown={onDialogKeydown}
    >
      <header data-dialog-handle {@attach dragDialog}>
        <h2 id="about-title">{labels.title}</h2>
        <button class="dialog-close" bind:this={closeButton} onclick={onClose} aria-label={labels.close}><ControlIcon name="close" size={18} /></button>
      </header>
      <div class="body">
        <div class="product">
          <strong><BrandLogo name={labels.productName} /></strong>
          <span class="edition">{productVersion || previewEdition(labels.editionValue, internalVersion)}</span>
        </div>
        <p id="about-summary">{labels.summary}</p>
        <p>{labels.storage}</p>
        <details class="technical">
          <summary>{labels.technical}</summary>
          <div class="section">
            <dl class="build">
              <dt>{labels.library}</dt>
              <dd>{aboutInfo.libraryName} {aboutInfo.libraryVersion || labels.unavailable}</dd>
              <dt>{labels.version}</dt>
              <dd>{version ? `${aboutInfo.editorName} ${version}` : labels.unavailable}</dd>
              <dt>{labels.upstream}</dt>
              <dd>
                <a href={aboutInfo.upstreamUrl} target="_blank" rel="noopener noreferrer">
                  {aboutInfo.upstreamName} {aboutInfo.upstreamShortCommit}
                </a>
              </dd>
              {#if aboutInfo.developer}
                <dt>{labels.developer}</dt>
                <dd>{aboutInfo.developer}</dd>
              {/if}
              {#if aboutInfo.maintainer}
                <dt>{labels.maintainer}</dt>
                <dd>{aboutInfo.maintainer}</dd>
              {/if}
            </dl>
            <p>{labels.integration}</p>
            <h3>{labels.privacyTitle}</h3>
            <p>{labels.privacy}</p>
            <p>{labels.sharing}</p>
          </div>
        </details>
        <details class="notices">
          <summary>{labels.acknowledgements}</summary>
          <div class="section">
            <p>{labels.acknowledgementsBody}</p>
            <p>{labels.attribution}</p>
            <div class="links">
              {#if noticesUrl}
                <a href={noticesUrl} target="_blank" rel="noopener noreferrer">{labels.projectNotices}</a>
              {/if}
              <a href={aboutInfo.editorLicense} target="_blank" rel="noopener noreferrer">{labels.editorLicense}</a>
              <a href={aboutInfo.upstreamLicense} target="_blank" rel="noopener noreferrer">{labels.upstreamLicense}</a>
            </div>
          </div>
        </details>
        <details class="credits" bind:open={creditsOpen}>
          <summary>{icons.sources}</summary>
          {#if creditsOpen}
            <div class="section">
              <p>{icons.adapted}</p>
              <p>{icons.notice}</p>
              <ul>
                {#each drawings as icon (icon.id)}
                  <li>
                    <a href={icon.url} target="_blank" rel="noopener noreferrer">
                      {icons.nameKey === "zh" ? icon.zh : icon.en} {icon.code}
                    </a>
                    <span>{icon.author === "Unknown" ? icons.unknownAuthor : icon.author} · {icon.license === "Public domain" ? icons.pd : icon.license}</span>
                    <span class="change">{icons.changes[icon.change as keyof typeof icons.changes]}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </details>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; background: var(--i7-backdrop); }
  .dialog { width: min(480px, calc(100vw - 32px)); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; border: 1.5px solid var(--ink); border-radius: 8px; background: var(--raised); box-shadow: var(--shadow-lg); }
  header { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 13px 16px; border-bottom: 1.5px solid var(--ink); background: var(--paper); }
  h2 { margin: 0; font-size: 14px; letter-spacing: .8px; }
  .body { min-height: 0; overflow-y: auto; padding: 18px; font-size: 12.5px; line-height: 1.55; }
  .product { display: flex; align-items: flex-end; gap: 9px; margin-bottom: 10px; }
  .product strong { flex: 0 0 min(160px, 50%); }
  .edition {
    font: 500 16px/1.2 var(--font-ui);
    color: #53667c;
    overflow-wrap: anywhere;
    text-box: trim-both cap alphabetic;
    /* Match the visible bottom of the wordmark inside its SVG viewBox. */
    margin-bottom: 1.5px;
  }
  p { margin: 0 0 10px; }
  details { border: 1px solid var(--line); border-radius: 4px; background: var(--paper); }
  details + details { margin-top: 8px; }
  summary { padding: 8px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
  summary:hover { color: var(--i7-selected-text); }
  .section { padding: 10px; border-top: 1px solid var(--line); background: var(--raised); font-size: 12px; }
  .section p:last-child { margin: 0; }
  .section h3 { margin: 12px 0 4px; font-size: inherit; font-weight: 650; }
  .build { display: grid; grid-template-columns: fit-content(46%) minmax(0, 1fr); gap: 5px 10px; margin: 0 0 10px; }
  .build dt { color: var(--ink-3); font: 550 12px var(--font-ui); }
  .build dd { margin: 0; overflow-wrap: anywhere; }
  .credits ul { margin: 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
  .credits li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 3px 8px; padding: 8px 0; border-top: 1px solid var(--line); }
  .credits .change { flex-basis: 100%; color: var(--ink-2); }
  .credits a, .build a { color: var(--i7-selected-text); font-weight: 600; text-decoration: underline; text-underline-offset: 2px; }
  .links { display: flex; flex-direction: column; gap: 6px; margin: 6px 0 0; }
  .links a { color: var(--i7-selected-text); font-weight: 600; text-decoration: underline; text-underline-offset: 2px; }

  @media (max-height: 500px) {
    .body { padding: 12px; }
    .product, p { margin-bottom: 6px; }
  }
</style>
