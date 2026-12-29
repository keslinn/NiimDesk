<script lang="ts">
  import { tick, untrack } from "svelte";
  import ControlIcon from "./ControlIcon.svelte";
  import type { LabelProps } from "$/types";
  import type { LabelFlipText } from "$/locale/label_flip";
  import { focusEditorDialog } from "$/utils/device_focus";
  import { loadStoredPresets, resolveStoredPreset, validPresetEntries, type NamedPresetRecord } from "$/utils/named_presets";
  import { collectExportablePresets } from "$/utils/preset_export";
  import { presetsForDpmm } from "$/utils/label_presets";
  import { formatMillimetres, pixelsForMillimetres, isValidDpmm } from "$/utils/label_resolution";
  import { labelRasterError, MAX_IMAGE_PIXELS, MAX_LABEL_DIMENSION } from "$/utils/import_safety";
  import { freshBlankLabelFromRoll, rollSize, feedEdge, withTailWithinAxis } from "$/utils/label_geometry";

  let { interfaceLocale = "zh_cn", initial, opener, labels, sizeError, onClose, onCreate }: {
    interfaceLocale?: string;
    initial: LabelProps;
    opener: HTMLButtonElement;
    labels: LabelFlipText;
    sizeError: (maxSide: number, maxPixels: number) => string;
    onClose: () => void;
    onCreate: (label: LabelProps) => void;
  } = $props();

  // Only the roll dimensions and design resolution prefill a new label. Old
  // layout, special shape, mirror/tail/split, artwork rules and offsets never
  // carry over; manual creation always starts with the top edge feeding first.
  const base = untrack(() => freshBlankLabelFromRoll(initial));
  const loaded = loadStoredPresets();
  const saved = collectExportablePresets(validPresetEntries(loaded.rawRecords));
  const choices: { title?: string; label: LabelProps }[] = [];
  for (const preset of [...presetsForDpmm(base.dpmm), ...saved.presets] as NamedPresetRecord[]) {
    const resolved = resolveStoredPreset(preset, preset.offset);
    if (!resolved.ok) continue;
    const { width, height, ...props } = resolved.preset;
    choices.push({ title: preset.title, label: { ...props, size: { width, height } } });
  }
  const mm = (paper: LabelProps, axis: "width" | "height") =>
    String(Number(formatMillimetres(rollSize(paper)[axis], paper.dpmm)));
  let selected = $state(-1);
  let paper = $state.raw(base);
  let width = $state(mm(base, "width"));
  let height = $state(mm(base, "height"));

  function select(index: number) {
    selected = index;
    paper = choices[index]?.label ?? base;
    width = mm(paper, "width");
    height = mm(paper, "height");
  }
  function custom() {
    if (selected >= 0) {
      // Leaving a selected preset by editing dimensions yields a fresh blank
      // label with the same design precision, never the preset's old layout.
      paper = freshBlankLabelFromRoll({ ...base, dpmm: paper.dpmm });
    }
    selected = -1;
  }
  function swap() {
    custom();
    [width, height] = [height, width];
  }
  const w = $derived(Number(width));
  const h = $derived(Number(height));
  const size = $derived(selected >= 0 ? paper.size : {
    width: pixelsForMillimetres(w, paper.dpmm),
    height: pixelsForMillimetres(h, paper.dpmm),
  });
  const error = $derived(![width, height].every(v => /^(?:\d+\.?\d*|\.\d+)$/.test(v.trim()) && Number(v) > 0)
    ? labels.invalid : !isValidDpmm(paper.dpmm) || labelRasterError(size.width, size.height)
      ? sizeError(MAX_LABEL_DIMENSION, MAX_IMAGE_PIXELS) : "");
  const scale = $derived(Math.min(134 / w, 108 / h));
  const a = $derived(w * scale);
  const b = $derived(h * scale);
  const x = $derived(110 - a / 2);
  const r = $derived(x + a);

  // Diagram geometry in SVG user units. The roll's left upper arc and the
  // right end face are both tangent to the backing paper's vertical edges at
  // the exit line, so the paper never crosses the end face or its core.
  const diagramWidth = 300;
  const diagramHeight = 230;
  const diagramSafeMargin = 10;
  const rollTop = 13;
  const rollBottom = 60;
  const rollCenterY = (rollTop + rollBottom) / 2;
  const rollRadiusY = (rollBottom - rollTop) / 2;
  const rollRadiusX = 9;
  const coreRadiusX = 4.4;
  const coreRadiusY = 12;
  const labelTop = 70;
  const labelBottom = $derived(labelTop + b);
  // Rotate the entire roll, liner and label together. Its previous bottom
  // edge becomes the top measurement edge; annotations remain upright.
  const measureTop = 52;
  const measureBottom = $derived(measureTop + b);
  const arrowLabel = $derived(feedEdge(paper) === "top" ? labels.feed : labels.measureAlong);
  const paperMarginX = 5;
  const paperMarginBottom = 8;
  const feedGap = 16;
  const paperLeft = $derived(x - paperMarginX);
  const paperRight = $derived(r + paperMarginX);
  const paperTop = rollCenterY;
  const paperBottom = $derived(labelBottom + paperMarginBottom);
  const paperWidth = $derived(paperRight - paperLeft);
  const paperHeight = $derived(paperBottom - paperTop);
  const leftCapCenterX = $derived(paperLeft + rollRadiusX);
  const rightEndCenterX = $derived(paperRight + rollRadiusX);
  const labelCenterX = $derived(x + a / 2);
  const feedArrowX = $derived(paperLeft - 2 * rollRadiusX - feedGap);

  let diagramFrame = $state<SVGGElement>();
  let diagramContent = $state<SVGGElement>();

  function measureDiagram(content: SVGGElement) {
    try {
      const box = content.getBBox();
      if (!Number.isFinite(box.x) || !Number.isFinite(box.y) ||
        !Number.isFinite(box.width) || !Number.isFinite(box.height) ||
        box.width <= 0 || box.height <= 0) return null;
      return box;
    } catch {
      return null;
    }
  }

  function fitDiagram(content: SVGGElement, frame: SVGGElement) {
    const box = measureDiagram(content);
    if (!box) {
      frame.removeAttribute("transform");
      return;
    }
    const scale = Math.min(
      1,
      (diagramWidth - diagramSafeMargin * 2) / box.width,
      (diagramHeight - diagramSafeMargin * 2) / box.height,
    );
    const offsetX = diagramWidth / 2 - (box.x + box.width / 2) * scale;
    const offsetY = diagramHeight / 2 - (box.y + box.height / 2) * scale;
    frame.setAttribute("transform", `translate(${offsetX} ${offsetY}) scale(${scale})`);
  }

  // Re-center after any geometry, validation or localized text change.
  $effect(() => {
    void w;
    void h;
    void labels.lang;
    void labels.width;
    void labels.height;
    void arrowLabel;
    if (error) return;
    const content = diagramContent;
    const frame = diagramFrame;
    if (!content || !frame) return;
    fitDiagram(content, frame);
  });

  // Web fonts may finish loading after the first measurement.
  $effect(() => {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts) return;
    let stopped = false;
    const remeasure = () => {
      if (stopped) return;
      void tick().then(() => {
        if (stopped) return;
        const content = diagramContent;
        const frame = diagramFrame;
        if (!content || !frame || content.isConnected === false) return;
        fitDiagram(content, frame);
      });
    };
    fonts.addEventListener?.("loadingdone", remeasure);
    const ready = fonts.ready;
    if (ready && typeof ready.then === "function") {
      void ready.then(remeasure).catch(() => {});
    }
    return () => {
      stopped = true;
      fonts.removeEventListener?.("loadingdone", remeasure);
    };
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (error) return;
    const draft = { ...paper, size };
    delete draft.printDpmm;
    // A manually measured new roll starts its own prepress coordinate system.
    if (selected < 0) delete draft.paperTurns;
    onCreate(withTailWithinAxis(draft));
  }
</script>

<div class="shade" role="presentation" onclick={e => { if (e.target === e.currentTarget) onClose(); }}>
  <div data-i7-dialog="new" role="dialog" aria-modal="true" aria-labelledby="new-label-title" lang={labels.lang}
    tabindex="-1" {@attach node => focusEditorDialog(node, opener)}
    onkeydown={e => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }}>
    <form onsubmit={submit}>
      <header>
        <h2 id="new-label-title">{labels.newTitle}</h2>
        <button type="button" aria-label={labels.close} onclick={onClose}><ControlIcon name="close" /></button>
      </header>
      <div class="layout">
        <div class="settings">
          <label>{labels.presets}
            <select value={selected} onchange={e => select(Number(e.currentTarget.value))}>
              <option value={-1}>{labels.custom}</option>
              {#each choices as item, i}
                <option value={i}>{item.title ? item.title + " · " : ""}{mm(item.label, "width")} mm × {mm(item.label, "height")} mm</option>
              {/each}
            </select>
          </label>
          {#if loaded.problems.length || saved.skipped}<p role="status">{labels.presetError}</p>{/if}
          <div class="fields">
            <label><span>{labels.width} · <span class="unit">mm</span></span>
              <input id="new-width" inputmode="decimal" bind:value={width} oninput={custom} />
            </label>
            <!-- After a mouse click, let the browser Tab to the adjacent field before the dialog trap can wrap. -->
            <button class="swap" type="button" tabindex="-1" title={labels.swap} aria-label={labels.swap}
              onkeydown={e => { if (e.key === "Tab") e.stopPropagation(); }}
              onclick={swap}><ControlIcon name="swap" /></button>
            <label><span>{labels.height} · <span class="unit">mm</span></span>
              <input id="new-height" inputmode="decimal" bind:value={height} oninput={custom} />
            </label>
          </div>
          {#if error}<p role="alert">{error}</p>{/if}
          <p class="direction">{labels.roll} · {interfaceLocale === "zh_cn" ? "自动" : "Auto"} · {labels.feed} {labels.edge[feedEdge(paper)]}</p>
          <p class="guide">{labels.guide}</p>
          <p class="hint">{labels.loose}</p>
        </div>
        <div class="measure">
          {#if !error}
            <svg viewBox="0 0 300 230" role="img" aria-label={labels.width + " " + w + " mm, " + labels.height + " " + h + " mm"}>
              <defs><linearGradient id="paper-roll" gradientUnits="userSpaceOnUse" x1="0" y1={rollTop} x2="0" y2={rollBottom}>
                <stop stop-color="#c6d1df"/><stop offset=".38" stop-color="#ffffff"/>
                <stop offset=".745" stop-color="#d6e0ed"/><stop offset="1" stop-color="#d6e0ed"/>
              </linearGradient></defs>
              <g bind:this={diagramFrame} data-diagram-frame>
                <g bind:this={diagramContent} data-diagram-content>
                  <g data-roll-assembly transform="rotate(180 {labelCenterX} {(labelBottom + measureTop) / 2})">
                    <path data-roll d="M{leftCapCenterX} {rollTop}H{rightEndCenterX}V{rollBottom}H{leftCapCenterX}A{rollRadiusX} {rollRadiusY} 0 0 1 {leftCapCenterX} {rollTop}Z" fill="url(#paper-roll)"/>
                    <rect data-backing-paper x={paperLeft} y={paperTop} width={paperWidth} height={paperHeight} fill="url(#paper-roll)"/>
                    <g fill="none" stroke="#536a85" stroke-width="1.4">
                      <path data-outline d="M{rightEndCenterX} {rollTop}H{leftCapCenterX}A{rollRadiusX} {rollRadiusY} 0 0 0 {paperLeft} {rollCenterY}V{paperBottom}H{paperRight}V{rollCenterY}"/>
                      <path data-roll-bottom d="M{paperRight} {rollBottom}H{rightEndCenterX}"/>
                      <ellipse data-end-face cx={rightEndCenterX} cy={rollCenterY} rx={rollRadiusX} ry={rollRadiusY} fill="#dce4ee"/>
                      <ellipse data-core cx={rightEndCenterX} cy={rollCenterY} rx={coreRadiusX} ry={coreRadiusY} fill="#74869b"/>
                      <rect data-label-paper {x} y={labelTop} width={a} height={b} rx={Math.min(4,a/4,b/4)} fill="white" stroke="#19293f"/>
                    </g>
                  </g>
                  <g stroke="#185ec8" fill="none" stroke-width="1.4">
                    <path data-dimensions d="M{x} {measureTop-19}H{r} M{x} {measureTop-24}v10 M{r} {measureTop-24}v10 M{r+18} {measureTop}V{measureBottom} M{r+13} {measureTop}h10 M{r+13} {measureBottom}h10"/>
                  </g>
                  <g font-size="14" font-weight="600" fill="#0f52ae">
                    <text data-width-text x={labelCenterX} y={measureTop-31} text-anchor="middle">{labels.width} {w} <tspan class="unit">mm</tspan></text>
                    <text data-height-text x={r+29} y={measureTop+5+b/2} font-size="13">{labels.height} {h} <tspan class="unit">mm</tspan></text>
                  </g>
                  <path data-feed-arrow stroke="#425672" fill="none" stroke-width="1.8" d="M{feedArrowX} 106v-54m-6 6 6 -6 6 6"/>
                  {#if labels.lang === "zh-CN"}
                    <text data-feed-label font-size="12" x={feedArrowX} y="116" style="writing-mode:vertical-rl" fill="#425672">{arrowLabel}</text>
                  {:else}
                    <text data-feed-label font-size="12" transform="translate({feedArrowX - 4} 116) rotate(90)" fill="#425672">{arrowLabel}</text>
                  {/if}
                </g>
              </g>
            </svg>
          {/if}
        </div>
      </div>
      <footer>
        <button type="button" onclick={onClose}>{labels.cancel}</button>
        <button type="submit" disabled={!!error} data-create-label>{labels.create}</button>
      </footer>
    </form>
  </div>
</div>

<style>
  .shade {
    position: fixed; inset: 0; z-index: 70; display: grid; place-items: center;
    background: var(--i7-backdrop); padding: 12px;
  }
  [role="dialog"] {
    width: min(660px, 100%); max-height: calc(100dvh - 24px); overflow: auto;
    border: 1px solid var(--line-2); border-radius: var(--r-l); background: var(--raised);
    font: 13px/1.55 var(--font-ui); color: var(--ink);
  }
  header, footer, .fields { display: flex; align-items: center; gap: 10px; }
  header { justify-content: space-between; background: var(--paper); padding: 10px 16px; border-bottom: 1px solid var(--line); }
  h2 { margin: 0; font-size: 15px; }
  footer { justify-content: flex-end; padding: 0 18px 16px; }
  .layout { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px; padding: 22px; }
  .settings { align-content: center; }
  .direction { font-size: 12px; color: var(--ink-2); }
  .fields .swap { display: grid; place-items: center; width: 34px; padding: 0; flex: none; }
  .unit { font-size: 12px; font-weight: 400; }
  .guide { white-space: pre-line; padding: 10px 12px; background: var(--i7-info-bg); border-radius: 8px; color: var(--ink-2); }
  .guide, .hint { line-height: 1.55; }
  .settings, label { display: grid; min-width: 0; gap: 10px; }
  label { flex: 1; gap: 4px; font-weight: 600; }
  .fields { align-items: flex-end; }
  .measure { display: grid; place-items: center; background: var(--i7-diagram); border-radius: 10px; border: 1px solid var(--line); min-width: 0; }
  svg { width: 100%; max-height: 240px; }
  p { margin: 0; }
  .hint { color: var(--ink-2); font-size: 12px; }
  [role="alert"] { color: var(--red); }
  button, input, select {
    padding: 6px 10px; min-height: 34px; background: var(--raised); border: 1px solid var(--line-2);
    border-radius: var(--r-s); font: inherit; color: inherit;
  }
  input, select { width: 100%; min-width: 0; box-sizing: border-box; }
  button { cursor: pointer; font-weight: 600; }
  header button { padding: 6px; border-color: transparent; background: transparent; }
  button:hover:enabled { background: var(--paper-2); }
  button[type="submit"] { min-width: 90px; }
  button:disabled { opacity: .45; cursor: default; }
  :focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
  @media (max-width: 590px) {
    .layout { grid-template-columns: minmax(0, 1fr); padding: 12px; gap: 10px; }
    svg { max-height: 174px; }
  }
</style>
