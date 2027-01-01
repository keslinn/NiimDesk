import { bufferToBase64 } from "../utils/binary_utils";
import { MAX_IMAGE_FILE_BYTES, labelRasterProblem } from "../utils/import_safety";
import { DEFAULT_DPMM } from "../utils/label_resolution";
import {
  PNG_PREFIX, PaperFileError, PaperFileSchema, decodePaperArt, inspectPng, matchesAspect, paperTitle, type PaperArt,
  bodyPixels, unfoldedSize, validCableSize, type CableStock, type TailSide,
} from "../utils/preprint";
import { measureOutline, radiusMm, type Outline } from "./outline";
import { checkCableImage, type CableCheck } from "./cable";
import { detectTail, estimateTailMm, type TailReading } from "./suggest";
import { previewSize, type PreviewPlan } from "./preview";

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
const button = (id: string) => element<HTMLButtonElement>(id);
const name = input("name"), material = input("material"), width = input("width"), height = input("height");
const radius = input("radius"), file = input("file"), outline = input("outline");
const stage = element("stage"), sheet = element("sheet"), cut = element("cut"), status = element("status");
const zoom = element<HTMLSelectElement>("zoom");
const kind = element<HTMLSelectElement>("kind");
const tail = input("tail"), printedFold = input("printedFold"), fold = element("fold");
const form = element<HTMLFormElement>("form");
const side = element<HTMLSelectElement>("tailSide"), artwork = element<HTMLSelectElement>("artwork");
const confirm = input("confirmShape"), zone = element("tailZone"), artBox = element("art");
const bodyView = button("bodyView"), pageView = button("pageView");
const restoreTail = button("restoreTail");
const mm = (value: number) => String(Number(value.toFixed(6)));
const dimensions = (w: number, h: number) => mm(w) + " × " + mm(h) + " mm";
const localized = Array.from(document.querySelectorAll<HTMLElement>("[data-en]"), node => ({
  node, zh: node.textContent, en: node.dataset.en!,
}));
let english = false;
const t = (zh: string, en: string) => english ? en : zh;
type Original = PaperArt & ReturnType<typeof inspectPng> & {
  source: string;
  measured: Outline;
  scan: ImageData;
  body: CableCheck;
  reading?: TailReading;
  spread?: { width: number; height: number; check: CableCheck };
};
let expanded = true;
let foldEdited = false;
let tailEdited = false;
let preferredKind = kind.value;
let preview: PreviewPlan | undefined;
let current: Original | undefined;
let manual: "rect" | "round" | undefined;
let sequence = 0;
let busy = false;
let failure: PaperFileError["reason"] | "one" | undefined;
let downloaded = false;

function problemText() {
  switch (failure) {
    case "one": return t("请一次选择一张 PNG。", "Choose one PNG at a time.");
    case "animated": return t("请使用静态 PNG。", "Use a still PNG instead of an animation.");
    case "limits": return t("请换用 10 MiB 以内、单边不超过 16,384 像素且不超过 5,000 万像素的原图。",
      "Use a PNG up to 10 MiB, 16,384 pixels per side and 50 megapixels.");
    case "invalid": return t("无法读取这张 PNG。请检查文件格式和完整性。", "Check the file is a valid, intact PNG.");
    default: return "";
  }
}

function measure(image: HTMLImageElement) {
  const target = document.createElement("canvas");
  target.width = image.naturalWidth;
  target.height = image.naturalHeight;
  try {
    const context = target.getContext("2d", { willReadFrequently: true });
    if (!context) throw new PaperFileError();
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, target.width, target.height);
    const measured = measureOutline(pixels);
    // Keep a bounded analysis raster for re-checking a full image as the
    // operator supplies the physical body dimensions. Never export this copy.
    let scan = pixels;
    const ratio = 1600 / Math.max(target.width, target.height);
    if (ratio < 1) {
      target.width = Math.max(1, Math.round(target.width * ratio));
      target.height = Math.max(1, Math.round(target.height * ratio));
      context.drawImage(image, 0, 0, target.width, target.height);
      scan = context.getImageData(0, 0, target.width, target.height);
    }
    return { measured, scan, body: checkCableImage(scan), reading: detectTail(scan) };
  } finally {
    target.width = target.height = 0;
  }
}

function resetTail() {
  const reading = kind.value === "cable" ? current?.reading : undefined;
  artwork.value = reading ? "unfolded" : "body";
  side.value = reading?.side ?? "";
  tail.value = "";
  tailEdited = false;
  confirm.checked = false;
  expanded = true;
}

async function load(files: FileList | null) {
  if (!files?.length) return;
  const id = ++sequence;
  busy = true;
  downloaded = false;
  failure = undefined;
  refresh();
  try {
    if (files.length !== 1) { failure = "one"; return; }
    const selected = files[0];
    if (!/\.png$/i.test(selected.name)) throw new PaperFileError();
    if (selected.size > MAX_IMAGE_FILE_BYTES) throw new PaperFileError("limits");
    const bytes = await selected.arrayBuffer();
    if (id !== sequence) return;
    const info = inspectPng(new Uint8Array(bytes));
    const art = await decodePaperArt(info, PNG_PREFIX + await bufferToBase64(bytes));
    if (id !== sequence) return;
    const measurements = measure(art.image);
    const source = selected.name.slice(0, 255);
    current = { ...info, ...art, source, ...measurements };
    art.image.alt = source;
    art.image.draggable = false;
    artBox.replaceChildren(art.image);
    name.value = selected.name.slice(0, -4).trim().slice(0, 120);
    material.value = width.value = height.value = radius.value = "";
    // A clear strip identifies a cable label. A dashed rectangle by itself
    // is not proof, but keep cable mode when changing between cable stocks.
    const nextBody = kind.value === "cable" && current.body.kind !== "blocked" && current.body.marked;
    kind.value = current.reading || nextBody ? "cable" : preferredKind;
    resetTail();
    foldEdited = false;
    printedFold.checked = false;
    manual = undefined;
    zoom.value = "fit";
    element("filename").textContent = source;
    element("filename").title = source;
    element("pixels").textContent = info.pixelWidth + " × " + info.pixelHeight + " px";
    form.scrollTop = 0;
    element("problem").parentElement!.scrollTop = 0;
    const firstField = current.reading ? width : kind.value === "cable" ? artwork : kind;
    firstField.focus({ preventScroll: true });
  } catch (err) {
    if (id === sequence) failure = err instanceof PaperFileError ? err.reason : "invalid";
  } finally {
    if (id === sequence) {
      busy = false;
      refresh();
      if (failure) { form.scrollTop = 0; element("problem").parentElement!.scrollTop = 0; }
      else center();
    }
  }
}

function center() {
  stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
  stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
}

function layout() {
  if (!current || !preview) return;
  const { cable, showPage } = preview;
  const size = previewSize(preview, zoom.value, stage.clientWidth, stage.clientHeight);
  const spread = element("spread");
  spread.style.width = size.width + "px";
  spread.style.height = size.height + "px";
  sheet.style.width = size.bodyWidth + "px";
  sheet.style.height = size.bodyHeight + "px";
  current.image.style.width = size.imageWidth + "px";
  current.image.style.height = size.imageHeight + "px";
  const included = cable?.artwork === "unfolded";
  artBox.style.overflow = showPage && included ? "visible" : "hidden";
  zone.hidden = !showPage || !cable;
  zone.classList.toggle("included", included);
  if (zone.hidden || !cable) return;
  const right = cable.tailSide === "right";
  zone.style.left = right ? size.bodyWidth + "px" : "0";
  zone.style.top = right ? "0" : size.bodyHeight + "px";
  const caption = element("tailCaption");
  caption.hidden = (right ? size.width - size.bodyWidth : size.width) < 126 ||
    (right ? size.height : size.height - size.bodyHeight) < 56;
  caption.textContent = (right ? t("右尾 ", "Right tail ") : t("下尾 ", "Bottom tail ")) + mm(cable.tailMm) +
    " mm\n" + t("留空范围示意", "Blank area");
}

function checkSpread(p: Original, w: number, h: number, cable: CableStock) {
  const { width, height } = bodyPixels(p.scan.width, p.scan.height, w, h, cable);
  if (p.reading?.bodyWidth === width && p.reading.bodyHeight === height) return p.reading.check;
  if (!p.spread || p.spread.width !== width || p.spread.height !== height) {
    const check: CableCheck = width === p.scan.width && height === p.scan.height
      ? { kind: "blocked", reason: "tail" } : checkCableImage(p.scan, width, height);
    p.spread = { width, height, check };
  }
  return p.spread.check;
}

function cableProblem(check: Extract<CableCheck, { kind: "blocked" }>) {
  switch (check.reason) {
    case "empty": return t("底图为空，请换一张 PNG。", "The image is empty. Choose another PNG.");
    case "vertical": return t("检测到竖向分隔。请使用上下对折的单张纸。", "Vertical divider detected. Choose one label with a horizontal fold.");
    case "multiple": return t("检测到多块或错位图形。请使用单张纸的底图。", "Multiple or offset areas detected. Use a single label.");
    case "tail": return t("请核对尾向和长度。整图须有一条与主体相连的纸尾，尾外透明，无附片。",
      "Check the side and length. Use one attached tail on transparency, without extra panels.");
    case "shape": return t("请核对 PNG 范围。仅支持单张矩形主体，不支持双联或异形。", "Check the PNG extent. Use a single rectangular body without extra panels.");
  }
}

function refresh() {
  const p = current;
  const problem = element("problem");
  problem.hidden = !failure;
  problem.textContent = problemText() + (failure && p ? t(" 已保留上张原图。", " The previous image is still selected.") : "");
  element("empty").hidden = !!p;
  element("plane").hidden = !p;
  element("replace").hidden = !p;
  element("controls").hidden = !p;
  stage.classList.toggle("ready", !!p);
  const result = element("result"), hint = element("sizeHelp");
  const w = width.valueAsNumber, h = height.valueAsNumber;
  const sized = w > 0 && h > 0;
  const isCable = kind.value === "cable";
  const full = isCable && artwork.value === "unfolded";
  const sideValue: TailSide | undefined = side.value === "right" || side.value === "bottom" ? side.value : undefined;
  const invalidSize = (width.value !== "" && !(w > 0)) || (height.value !== "" && !(h > 0)) ||
    (sized && !!labelRasterProblem(w * DEFAULT_DPMM, h * DEFAULT_DPMM));
  const reading = full && p?.reading && sideValue === p.reading.side ? p.reading : undefined;
  const estimate = reading && p && sized && !invalidSize
    ? estimateTailMm(reading, w, h, p.pixelWidth, p.pixelHeight) : undefined;
  // An explicitly cleared field is manual too. Re-rendering, typing in
  // another field or switching languages must never replace an edit.
  if (isCable && !tailEdited) tail.value = estimate === undefined ? "" : String(estimate);
  const tailMm = tail.valueAsNumber;
  restoreTail.hidden = !isCable || !p?.reading || (!!reading && !tailEdited);
  restoreTail.disabled = busy;
  const validTail = tailMm >= 1 / DEFAULT_DPMM && (!sized || !sideValue || validCableSize(w, h, sideValue, tailMm));
  const cable: CableStock | undefined = isCable && sideValue && sized && !invalidSize && validTail
    ? { tailMm, tailSide: sideValue, fold: "horizontal", foldMm: h / 2, printedFold: printedFold.checked,
        ...(full || sideValue === "bottom" ? { artwork: full ? "unfolded" : "body" } : {}) } : undefined;
  const page = cable && unfoldedSize(w, h, cable.tailSide, tailMm);
  const extent = full ? page : { width: w, height: h };
  const aspect = !!(p && sized && !invalidSize && extent &&
    !matchesAspect(p.pixelWidth, p.pixelHeight, extent.width, extent.height));
  const check = !isCable || !p ? undefined : !full ? p.body
    : cable && !aspect ? checkSpread(p, w, h, cable) : undefined;
  if (!foldEdited && isCable) {
    const marks = check ?? reading?.check;
    printedFold.checked = !!marks && marks.kind !== "blocked" && marks.marked;
    if (cable) cable.printedFold = printedFold.checked;
  }
  const ready = cable && !aspect && check && check.kind !== "blocked" ? cable : undefined;

  element("widthLabel").textContent = isCable ? t("主体宽（mm）", "Body width (mm)") : t("宽（mm）", "Width (mm)");
  element("heightLabel").textContent = isCable ? t("主体高（mm）", "Body height (mm)") : t("高（mm）", "Height (mm)");
  element("artworkField").hidden = element("cableFields").hidden = !isCable;
  artwork.disabled = side.disabled = tail.disabled = !isCable;
  element<HTMLOutputElement>("foldFromTop").value = h > 0 ? mm(h / 2) + " mm" : "—";
  fold.hidden = !isCable || printedFold.checked || !!(full && !ready) || check?.kind === "blocked";
  const summary = element("cableSummary");
  summary.classList.toggle("warn", tail.value !== "" && !validTail);
  const missingEstimate = !!reading && sized && !invalidSize && !tailEdited && estimate === undefined;
  const wrongSide = full && !!p?.reading && !!sideValue && !reading;
  const wrongLength = !!reading && tailEdited && check?.kind === "blocked";
  summary.textContent = tail.value !== "" && !validTail
    ? t("请检查尾长和展开尺寸。", "Check the tail length and overall size.")
    : reading && !sized && !tailEdited ? t("填写主体宽高后估算尾长。", "Enter the body size to estimate the tail.")
    : !sideValue ? t("请按纸张属性或实物选择尾向。", "Check the stock and select the tail direction.")
      : !tail.value ? t("请填写纸尾长度。", "Enter the tail length.")
        : page ? t("展开尺寸 ", "Unfolded size ") + dimensions(page.width, page.height) : "";
  hint.classList.toggle("warn", !!(invalidSize || aspect || missingEstimate || wrongSide || wrongLength));
  hint.classList.toggle("suggested", estimate !== undefined && !tailEdited);
  hint.textContent = invalidSize
    ? t("请检查纸张宽高，尺寸超出画布范围。", "Check the dimensions. They exceed the canvas limits.")
    : wrongSide ? t("尾向与原图轮廓不符，请核对或恢复纸尾建议。", "The tail direction differs from the PNG. Check it or restore the suggestion.")
    : wrongLength ? t("尾长与主体边界不符，请核对或恢复纸尾建议。", "The length conflicts with the body edge. Check it or restore the suggestion.")
    : aspect ? (full ? t("整图比例与展开尺寸不符，请核对主体、尾向及尾长。", "Full image does not match. Check body, side and tail length.")
      : isCable ? t("比例不符。若原图包含纸尾，请选「含单条纸尾」。", "Aspect mismatch. If the PNG includes a tail, choose With one tail.")
      : t("图片与纸张比例不符。请检查宽高方向、留白和拼图。", "Aspect ratio mismatch. Check orientation, margins and multiple sheets."))
    : missingEstimate ? t("无法按原图比例估算，请核对主体尺寸或手填尾长。", "Check the body size or enter the tail length manually.")
    : estimate !== undefined && !tailEdited ? t("已按原图估算纸尾，可按实物修改。", "Tail estimated from the PNG. Adjust it to match the stock.")
    : ready && !full ? t("主体图不含纸尾，斜线区示意预留范围。", "Hatching in the unfolded view shows the reserved tail area.")
    : isCable && p && !full && p.body.kind !== "blocked" ? t("未识别到纸尾，请按实物填写尾向和尾长。", "No tail detected. Enter its direction and length.")
    : isCable ? t("只填主体宽高，不含纸尾。", "Exclude the tail from the body dimensions.")
      : t("按实际纸张填写，包含边框和留白。", "Measure the physical sheet, including its border.");

  const shape = !isCable ? p?.measured : check?.kind === "detected" ? check.outline : undefined;
  const detected = shape?.kind === "rectangle" ? shape : undefined;
  const uncertain = check?.kind === "confirm";
  // A white matte can hide the corners of an opaque body-only PNG.
  // Avoid reporting the bounding box of that matte as the die cut.
  const chooseCorners = isCable && !full && detected?.opaque;
  const canSet = !!detected || uncertain;
  const radiusPx = uncertain ? check.radiusPx : detected?.radiusPx;
  const cornerChoice = chooseCorners ? undefined : radiusPx ? "round" : "rect";
  const mode = canSet ? manual ?? cornerChoice : undefined;
  button("auto").disabled = !manual;
  for (const key of ["rect", "round"] as const) {
    button(key).disabled = !canSet || busy;
    button(key).setAttribute("aria-pressed", String(mode === key));
  }
  const sample = p && (isCable ? bodyPixels(p.scan.width, p.scan.height, w, h, ready)
    : { width: p.pixelWidth, height: p.pixelHeight });
  const measured = detected && sized && sample ? radiusMm(detected, sample.width, sample.height, w, h) : 0;
  if (!manual) {
    const suggestion = uncertain && sized && sample
      ? Number((check.radiusPx * Math.sqrt(w * h / (sample.width * sample.height))).toFixed(2)) : measured;
    radius.value = suggestion ? String(suggestion) : "";
  }
  element("radiusField").hidden = mode !== "round";
  const r = mode === "round" ? radius.valueAsNumber : 0;
  const badRadius = mode === "round" && sized && (!(r > 0) || r >= Math.min(w, h) / 2);
  const needConfirm = isCable && !!p;
  element("confirmField").hidden = !needConfirm;
  confirm.disabled = !needConfirm || !mode || badRadius || !ready || busy;
  const confirmText = element("confirmText");
  if (ready && mode && !badRadius) {
    const tailText = (ready.tailSide === "right" ? t("右尾 ", "right tail ") : t("下尾 ", "bottom tail ")) + mm(ready.tailMm) + " mm";
    const corners = mode === "rect" ? t("直角", "square corners") : t("圆角 R", "R") + mm(r);
    const dashes = ready.printedFold ? t("原图虚线", "printed fold") : t("辅助虚线", "fold guide");
    confirmText.textContent = t("确认" + tailText + "、" + corners + " 和" + dashes,
      "Confirm " + tailText + ", " + corners + " and " + dashes);
  } else {
    confirmText.textContent = t("已核对主体尺寸、外角、折线和纸尾", "I checked the size, corners, fold and tail.");
  }
  cut.hidden = !outline.checked || !mode || (mode === "round" && (!sized || badRadius)) || !!(full && !ready);
  if (p && !cut.hidden) {
    const ratioX = mode === "round" ? r / w : 0;
    const ratioY = mode === "round" ? r / h : 0;
    cut.style.borderRadius = ratioX * 100 + "% / " + ratioY * 100 + "%";
  }

  result.classList.toggle("warn", !!(p && (!detected || badRadius || detected.margin || detected.opaque ||
    (check?.kind === "detected" && !check.marked))));
  if (busy) result.textContent = t("正在检查原图…", "Checking PNG…");
  else if (!p) result.textContent = t("选择原图后自动识别外沿。", "Choose a PNG to detect its outer edges.");
  else if (wrongSide || wrongLength || (full && aspect)) result.textContent = t("请先核对主体与纸尾，再检查外角。", "Check body and tail before reviewing the corners.");
  else if (check?.kind === "blocked") result.textContent = cableProblem(check);
  else if (reading && !sized && !tailEdited) result.textContent = t("填好主体宽高后可核对外角。", "Enter the body size to check the corners.");
  else if (full && !ready) result.textContent = t("填写主体和纸尾后核对整图。", "Enter the body and tail to check the full PNG.");
  else if (shape?.kind === "unknown") {
    result.textContent = p.body.kind !== "blocked" && p.body.marked
      ? t("底图有横向分隔。若是上下对折纸，请选择线缆纸。", "For a horizontally folded sheet, choose cable paper.")
      : {
        empty: t("图片完全透明，请更换原图。", "This image is fully transparent. Choose another PNG."),
        multiple: t("发现分离的图块，请换成单张纸的完整底图。", "Separated areas detected. Use one complete sheet."),
        uneven: t("四角或外沿不规则，请检查纸张类型和原图。", "Check the stock type and the PNG edges."),
        unsupported: t("暂不支持圆形、胶囊形或异形纸。", "Circular, capsule and irregular shapes are unsupported."),
      }[shape.reason];
  } else if (badRadius) result.textContent = t("半径须大于 0，且小于主体短边的一半。", "Enter a radius above 0 and below half the shorter side.");
  else if (manual) result.textContent = t("请对照蓝色轮廓核对外角。原图完整保留。", "Check the blue outline. The original PNG stays intact.");
  else if (chooseCorners) result.textContent = t("底图不透明，请按实物选择直角或圆角。", "Opaque PNG. Choose square or rounded corners to match the stock.");
  else if (uncertain) result.textContent = t("外角为估算结果，可按实物调整。", "Estimated corners. Adjust if needed.");
  else if (detected?.opaque) result.textContent = t("主体不透明。若实物有圆角，请选圆角并填入半径。", "Opaque body. For rounded stock, select Rounded and enter the radius.");
  else if (detected?.margin) result.textContent = t("原图有透明留边，请核对后再生成。", "Check transparent margins before saving.");
  else if (check?.kind === "detected" && !check.marked) result.textContent = t("未识别到横向虚线，请核对折线与底图。", "Check the fold. No horizontal dashes were detected.");
  else result.textContent = mode === "round"
    ? t("已识别圆角，请对照实物核对。", "Rounded outer edge detected. Check the stock.")
    : t("已识别直角，请对照实物核对。", "Square outer edge detected. Check the stock.");

  const showPage = !!ready && expanded;
  element("views").hidden = !p || !isCable;
  bodyView.disabled = pageView.disabled = !ready;
  bodyView.setAttribute("aria-pressed", String(!!ready && !expanded));
  pageView.setAttribute("aria-pressed", String(showPage));
  element("viewSize").textContent = !ready || !page ? t("当前显示原图", "Original PNG")
    : showPage ? dimensions(page.width, page.height) : dimensions(w, h);
  preview = p && { px: p.pixelWidth, py: p.pixelHeight, widthMm: w, heightMm: h, cable: ready, showPage };
  status.classList.remove("warn");
  status.textContent = downloaded ? t("已生成模板，请查看浏览器下载。", "Template ready. Check your downloads.") : "";
  button("save").disabled = true;
  layout();
  if (!p || busy || !mode || !sized || invalidSize || aspect || badRadius || (isCable && !ready) ||
      (needConfirm && !confirm.checked) || !name.value.trim()) return;
  const paper = {
    version: cable ? (cable.artwork ? 3 : 2) : 1,
    ...(cable ? { cable } : {}),
    name: name.value.trim(), material: material.value.trim() || undefined,
    widthMm: w, heightMm: h, shape: r ? "rounded_rect" : "rect", cornerRadiusMm: r,
    source: p.source, pixelWidth: p.pixelWidth, pixelHeight: p.pixelHeight, checksum: p.checksum,
    edge: uncertain || (manual && r !== measured) ? "manual" : "original",
  };
  const checkFile = PaperFileSchema.safeParse({ format: "niimdesk-paper", version: paper.version, paper, png: p.png });
  if (!checkFile.success) {
    status.textContent = t("请检查规格或更换原图。", "Check the dimensions or choose a different PNG.");
    status.classList.add("warn");
    return;
  }
  button("save").disabled = false;
  return checkFile.data;
}

file.onchange = () => { void load(file.files); file.value = ""; };
button("choose").onclick = button("replace").onclick = () => file.click();
document.ondragover = event => { event.preventDefault(); stage.classList.add("drag"); };
document.ondragleave = event => { if (!event.relatedTarget) stage.classList.remove("drag"); };
document.ondrop = event => {
  event.preventDefault();
  stage.classList.remove("drag");
  void load(event.dataTransfer?.files ?? null);
};
form.oninput = event => {
  if (event.target === radius) manual = "round";
  if (event.target === printedFold) foldEdited = true;
  if (event.target === tail) tailEdited = true;
  if (event.target !== name && event.target !== material && event.target !== confirm) confirm.checked = false;
  if (event.target === kind) {
    preferredKind = kind.value;
    manual = undefined;
    foldEdited = false;
    resetTail();
  }
  if (event.target === artwork) {
    const reading = artwork.value === "unfolded" ? current?.reading : undefined;
    side.value = reading?.side ?? "";
    tail.value = "";
    tailEdited = false;
    expanded = true;
  }
  downloaded = false;
  refresh();
  if (event.target === side || event.target === artwork || event.target === kind) center();
};
restoreTail.onclick = () => {
  resetTail();
  downloaded = false;
  refresh();
  center();
  side.focus({ preventScroll: true });
};
for (const key of ["rect", "round", "auto"] as const) {
  button(key).onclick = () => {
    confirm.checked = false;
    manual = key === "auto" ? undefined : key;
    downloaded = false;
    refresh();
    if (manual === "round") { radius.focus(); radius.select(); }
  };
}
for (const view of [bodyView, pageView]) {
  view.onclick = () => {
    expanded = view === pageView;
    refresh();
    center();
  };
}
outline.onchange = refresh;
zoom.onchange = () => { layout(); center(); };
new ResizeObserver(() => { layout(); if (zoom.value === "fit") center(); }).observe(stage);
button("language").onclick = () => {
  english = !english;
  document.documentElement.lang = t("zh-CN", "en");
  document.title = t("NiimDesk · 预印纸制作", "NiimDesk · Paper maker");
  for (const { node, zh, en } of localized) node.textContent = english ? en : zh;
  button("language").textContent = t("English", "中文");
  zoom.setAttribute("aria-label", t("缩放", "Zoom"));
  element("shape").setAttribute("aria-label", t("纸张外形", "Outside corners"));
  element("viewMode").setAttribute("aria-label", t("预览范围", "Preview extent"));
  if (current) element("filename").textContent = current.source;
  refresh();
};
form.onsubmit = event => {
  event.preventDefault();
  const data = refresh();
  if (!data) return;
  const download = document.createElement("a");
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  download.href = URL.createObjectURL(blob);
  download.download = paperTitle(data.paper)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 75) + ".paper.json";
  download.click();
  setTimeout(() => URL.revokeObjectURL(download.href), 60_000);
  downloaded = true;
  refresh();
};
refresh();
