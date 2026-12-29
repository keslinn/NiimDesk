// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, tick } from "svelte";
import { createClassComponent } from "svelte/legacy";
import { fromStore, writable } from "svelte/store";
import { get } from "svelte/store";
import FontsDialog from "./FontsDialog.svelte";
import { fontsDialogText } from "$/locale/fonts_dialog";
import { fontLoadErrors, userFonts } from "$/stores";
import {
  USER_FONTS_KEY,
  fontFamilyKey,
} from "$/utils/user_font_store";
import type { UserFont } from "$/types";

type DialogProps = {
  labels: typeof fontsDialogText.en | typeof fontsDialogText.zh_cn;
  usedFonts?: UserFont[];
  missingFamilies?: string[];
  initiallyOpen?: boolean;
};

let mounted: ReturnType<typeof createClassComponent> | undefined;

const settle = async () => {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
};

const font = (family: string, gzippedDataB64 = "AAAA"): UserFont =>
  ({ family, mimeType: "font/woff2", gzippedDataB64 });

const save = (rows: UserFont[]) => localStorage.setItem(USER_FONTS_KEY, JSON.stringify(rows));

const mountDialog = ({ labels, usedFonts = [], missingFamilies = [], initiallyOpen = true }: DialogProps) => {
  const open = fromStore(writable(initiallyOpen));
  mounted = createClassComponent({
    component: FontsDialog,
    target: document.body,
    props: {
      get open() { return open.current; },
      set open(value) { open.current = value; },
      labels,
      usedFonts,
      missingFamilies,
    },
  });
  flushSync();
  return { open };
};

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const title = () => document.getElementById("fonts-dialog-title");
const installed = () => document.querySelector<HTMLElement>(".dlg-head span");
const familyInput = () => document.querySelector<HTMLInputElement>("#font-family-name")!;
const importButton = () => document.querySelector<HTMLButtonElement>(".import-row .btn")!;
const error = () => document.querySelector<HTMLElement>(".dialog .error");
const removeButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".font-row .remove")];

const rect = (top: number, bottom: number): DOMRect => ({
  x: 0, y: top, top, bottom, left: 0, right: 240, width: 240, height: bottom - top,
  toJSON: () => ({}),
} as DOMRect);

/** Pretend the dialog body is 200px tall and the failure starts 80px inside it,
 *  so its position follows the current scroll offset like a real layout. */
const mockScrollGeometry = (scrollTop: number) => {
  const scroller = document.querySelector<HTMLElement>(".body")!;
  scroller.scrollTop = scrollTop;
  const original = HTMLElement.prototype.getBoundingClientRect;
  const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("body")) return rect(100, 300);
    if (this.classList.contains("error")) {
      const top = 180 - scroller.scrollTop;
      return rect(top, top + 60);
    }
    return original.call(this);
  });
  return { scroller, spy };
};

async function rejectUnsupportedFile(name = "data.txt") {
  const input = document.querySelector<HTMLInputElement>(".file-input")!;
  const transfer = new DataTransfer();
  transfer.items.add(new File(["not a font"], name, { type: "text/plain" }));
  Object.defineProperty(input, "files", { configurable: true, value: transfer.files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  userFonts.refresh();
  fontLoadErrors.set([]);
  document.body.innerHTML = "";
});

afterEach(() => {
  mounted?.$destroy();
  mounted = undefined;
  localStorage.clear();
  userFonts.refresh();
  fontLoadErrors.set([]);
  document.body.innerHTML = "";
});

describe("FontsDialog", () => {
  it("renders the empty Chinese manager with localized controls, notes and close label", async () => {
    const labels = fontsDialogText.zh_cn;
    mountDialog({ labels });

    expect(dialog()).toBeTruthy();
    expect(dialog()!.getAttribute("aria-modal")).toBe("true");
    expect(dialog()!.getAttribute("aria-labelledby")).toBe("fonts-dialog-title");
    expect(dialog()!.getAttribute("lang")).toBe("zh-CN");
    expect(title()?.textContent).toBe(labels.title);
    expect(installed()?.textContent).toBe(labels.installed(0));
    expect(document.querySelector('label[for="font-family-name"]')?.textContent).toBe(labels.familyLabel);
    expect(familyInput().placeholder).toBe(labels.familyPlaceholder);
    expect(importButton().textContent?.trim()).toBe(labels.importFont);
    expect(importButton().disabled).toBe(false);
    expect(document.querySelector(".hint")?.textContent).toBe(labels.localOnlyHint);
    expect(document.querySelector(".empty")?.textContent).toBe(labels.empty);
    expect(document.querySelector(".dlg-foot span")?.textContent).toBe(labels.footer);
    expect(document.querySelector(".dlg-foot .done")?.textContent).toBe(labels.done);
    expect(document.querySelector(".dlg-head .x")?.getAttribute("aria-label")).toBe(labels.close);
    expect(document.querySelector(".font-row")).toBeNull();

    // The local manager closes without touching the editor (the parent owns
    // those states and the component only reports the close).
    document.querySelector<HTMLButtonElement>(".dlg-head .x")!.click();
    flushSync();
    expect(dialog()).toBeNull();
  });

  it("shows installed, in-use and missing states and re-renders them when the language changes", async () => {
    save([font("Brand Sans"), font("Legacy")]);
    userFonts.refresh();
    const stored = get(userFonts);
    const zh = fontsDialogText.zh_cn;
    const en = fontsDialogText.en;
    mountDialog({ labels: zh, usedFonts: [stored[0]], missingFamilies: ["Legacy"] });

    expect(installed()?.textContent).toBe(zh.installed(2));
    expect(document.querySelector(".warning b")?.textContent).toBe(zh.missingTitle);
    expect(document.querySelector(".warning span")?.textContent).toBe(zh.missingList(["Legacy"]));
    expect(document.querySelector(".warning small")?.textContent).toBe(zh.missingFallback);
    expect(document.querySelectorAll(".font-row")).toHaveLength(2);

    const [usedRow, missingRow] = [...document.querySelectorAll<HTMLElement>(".font-row")];
    expect(usedRow.querySelector(".details b")?.textContent).toBe("Brand Sans");
    expect(usedRow.querySelector(".details small")?.textContent).toBe(zh.used);
    expect(usedRow.querySelector(".remove")?.textContent?.trim()).toBe(zh.remove);
    expect(usedRow.querySelector(".remove")?.getAttribute("aria-label"))
      .toBe(zh.removeAria("Brand Sans", true));
    expect(usedRow.querySelector(".remove")?.getAttribute("title"))
      .toBe(zh.removeAria("Brand Sans", true));
    expect(missingRow.querySelector(".details small")).toBeNull();
    expect(missingRow.querySelector(".remove")?.getAttribute("aria-label"))
      .toBe(zh.removeAria("Legacy", false));

    mounted!.$set({ labels: en });
    flushSync();

    // The same dialog and stored list stay; only the employee-facing text changes.
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(title()?.textContent).toBe(en.title);
    expect(installed()?.textContent).toBe(en.installed(2));
    expect(document.querySelector(".warning b")?.textContent).toBe(en.missingTitle);
    expect(document.querySelector(".warning span")?.textContent).toBe(en.missingList(["Legacy"]));
    expect(document.querySelector(".warning small")?.textContent).toBe(en.missingFallback);
    expect(usedRow.querySelector(".details small")?.textContent).toBe(en.used);
    expect(usedRow.querySelector(".remove")?.getAttribute("aria-label"))
      .toBe(en.removeAria("Brand Sans", true));
    expect(missingRow.querySelector(".remove")?.getAttribute("aria-label"))
      .toBe(en.removeAria("Legacy", false));
  });

  it("keeps notes, diagnostics and the font list in one scrollable body with the footer outside", async () => {
    save([font("Brand Sans"), font("Legacy")]);
    userFonts.refresh();
    fontLoadErrors.set(["Legacy"]);
    mountDialog({ labels: fontsDialogText.en, missingFamilies: ["Brand Sans"] });

    const dlg = dialog()!;
    const body = [...dlg.children].find(child => child.classList.contains("body"));
    expect(body).toBeTruthy();
    // Fixed header, import controls and footer remain direct children, so a
    // short window cannot push "Done" or the import action into the scrolled
    // content.
    expect([...dlg.children].map(child =>
      ["dlg-head", "import-row", "body", "dlg-foot"].find(name => child.classList.contains(name)),
    )).toEqual(["dlg-head", "import-row", "body", "dlg-foot"]);
    expect(body!.querySelector(".hint")).not.toBeNull();
    expect(body!.querySelectorAll(".error")).toHaveLength(1);
    expect(body!.querySelector(".warning")).not.toBeNull();
    expect(body!.querySelectorAll(".font-row")).toHaveLength(2);
    expect(body!.querySelectorAll(".font-row .remove")).toHaveLength(2);
    expect(body!.querySelector(".done")).toBeNull();
  });

  it("brings a new import failure into the current viewport without changing focus or re-scrolling on language changes", async () => {
    const en = fontsDialogText.en;
    const zh = fontsDialogText.zh_cn;
    mountDialog({ labels: en });
    familyInput().value = "保留的字体名称";
    familyInput().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    familyInput().focus();
    const { scroller, spy } = mockScrollGeometry(160);
    try {
      await rejectUnsupportedFile();
      expect(scroller.scrollTop).toBe(80);
      expect(error()?.getAttribute("role")).toBe("alert");
      expect(document.activeElement).toBe(familyInput());
      expect(familyInput().value).toBe("保留的字体名称");

      // The employee can scroll back into the list; unrelated label churn must
      // not pull the viewport back to the failure.
      scroller.scrollTop = 42;
      mounted!.$set({ labels: zh });
      flushSync();
      expect(scroller.scrollTop).toBe(42);

      // Repeating the same failed operation counts as a new failure.
      scroller.scrollTop = 160;
      await rejectUnsupportedFile();
      expect(scroller.scrollTop).toBe(80);
      expect(error()?.textContent).toBe(zh.failure("import", { code: "unsupported-format" }));
      expect(familyInput().value).toBe("保留的字体名称");
    } finally {
      spy.mockRestore();
    }
  });

  it("re-renders an import error already on screen after a language switch and keeps staff input", async () => {
    const zh = fontsDialogText.zh_cn;
    const en = fontsDialogText.en;
    mountDialog({ labels: zh });

    familyInput().value = "保留的字体名称";
    familyInput().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    await rejectUnsupportedFile();
    const expectedZh = zh.failure("import", { code: "unsupported-format" });
    expect(error()?.textContent).toBe(expectedZh);
    expect(error()?.getAttribute("role")).toBe("alert");
    expect(familyInput().value).toBe("保留的字体名称");
    expect(importButton().textContent?.trim()).toBe(zh.importFont);
    expect(importButton().disabled).toBe(false);

    mounted!.$set({ labels: en });
    flushSync();

    expect(error()?.textContent).toBe(en.failure("import", { code: "unsupported-format" }));
    expect(error()?.textContent).not.toBe(expectedZh);
    expect(familyInput().value).toBe("保留的字体名称");
    expect(importButton().textContent?.trim()).toBe(en.importFont);
  });

  it("keeps the import button busy label live while a font file is being read", async () => {
    const zh = fontsDialogText.zh_cn;
    const en = fontsDialogText.en;
    const pending = new Promise<void>(() => {});
    const OriginalFontFace = globalThis.FontFace;
    Object.defineProperty(globalThis, "FontFace", {
      configurable: true,
      value: class {
        constructor(public family: string) {}
        async load() { await pending; return this; }
      },
    });
    try {
      mountDialog({ labels: zh });
      const input = document.querySelector<HTMLInputElement>(".file-input")!;
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array([0, 1, 2])], "Busy.woff2"));
      Object.defineProperty(input, "files", { configurable: true, value: transfer.files });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();

      expect(importButton().disabled).toBe(true);
      expect(importButton().getAttribute("aria-busy")).toBe("true");
      expect(importButton().textContent?.trim()).toBe(zh.importing);

      mounted!.$set({ labels: en });
      flushSync();
      expect(importButton().textContent?.trim()).toBe(en.importing);
      expect(importButton().disabled).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "FontFace", { configurable: true, value: OriginalFontFace });
    }
  });

  it("localizes the activation failure while keeping dynamic family names", async () => {
    const zh = fontsDialogText.zh_cn;
    const en = fontsDialogText.en;
    fontLoadErrors.set(["Brand Sans", "Legacy"]);
    mountDialog({ labels: zh });

    expect(error()?.textContent).toBe(zh.activationFailed(["Brand Sans", "Legacy"]));
    expect(error()?.textContent).toContain("Brand Sans");
    expect(error()?.textContent).toContain("Legacy");

    mounted!.$set({ labels: en });
    flushSync();
    expect(error()?.textContent).toBe(en.activationFailed(["Brand Sans", "Legacy"]));
  });

  it("keeps a font whose removal cannot be stored and shows the localized cause plus raw detail", async () => {
    save([font("Brand Sans")]);
    userFonts.refresh();
    const zh = fontsDialogText.zh_cn;
    const en = fontsDialogText.en;
    mountDialog({ labels: zh });

    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    const raw = localStorage.getItem(USER_FONTS_KEY);
    const failing = {
      getItem: (key: string) => key === USER_FONTS_KEY ? raw : null,
      setItem: () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    } as Storage;
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: failing });
    const { scroller, spy } = mockScrollGeometry(160);
    try {
      removeButtons()[0].focus();
      removeButtons()[0].click();
      await settle();

      expect(scroller.scrollTop).toBe(80);
      expect(document.activeElement).toBe(removeButtons()[0]);
      expect(error()?.textContent).toBe(zh.failure("remove", {
        code: "storage-write-failed",
        detail: "Quota exceeded",
      }));
      expect(error()?.textContent).toContain("Quota exceeded");
      expect(document.querySelectorAll(".font-row")).toHaveLength(1);
      expect(get(userFonts).map(entry => entry.family)).toEqual(["Brand Sans"]);

      mounted!.$set({ labels: en });
      flushSync();
      expect(error()?.textContent).toBe(en.failure("remove", {
        code: "storage-write-failed",
        detail: "Quota exceeded",
      }));
      expect(document.querySelectorAll(".font-row")).toHaveLength(1);
    } finally {
      Object.defineProperty(globalThis, "localStorage", descriptor);
      spy.mockRestore();
    }

    // The original store still holds the font and a normal removal succeeds.
    expect(get(userFonts).map(entry => fontFamilyKey(entry.family))).toEqual(["brand sans"]);
    removeButtons()[0].click();
    await settle();
    expect(error()).toBeNull();
    expect(document.querySelectorAll(".font-row")).toHaveLength(0);
    expect(get(userFonts)).toEqual([]);
  });

  it("does not render while closed", async () => {
    mountDialog({ labels: fontsDialogText.en, initiallyOpen: false });
    expect(dialog()).toBeNull();
  });
});
