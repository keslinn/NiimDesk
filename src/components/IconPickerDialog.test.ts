// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { fromStore, writable } from "svelte/store";
import { categories, drawings } from "$/icons/catalog";
import IconPickerDialog from "./IconPickerDialog.svelte";
import { iconPickerText } from "$/locale/icon_picker";
import { imageImportText } from "$/locale/image_import";
import { FileUtils } from "$/utils/file_utils";
import { USER_ICONS_KEY, UserIconStoreError, refreshUserIcons, userIcons } from "$/utils/user_icon_store";
import { APP_CONFIG_KEY, setIconListMode } from "$/utils/app_config_store";
import { SvgInsertCapacityError } from "$/utils/svg_import";

let component: ReturnType<typeof mount>;

const settle = async () => {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
};

const svgSource = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`;
const svgFile = (name: string, source = svgSource): File =>
  ({ name, type: "image/svg+xml", size: source.length, text: async () => source } as unknown as File);

const replacementStorage = (storage: Storage): (() => void) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  return () => Object.defineProperty(globalThis, "localStorage", descriptor);
};

const failingStorage = (existing: string | null): Storage => {
  const values = new Map([[USER_ICONS_KEY, existing]]);
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  } as Storage;
};

const mountDialog = (
  labels: typeof iconPickerText.en,
  onPick = vi.fn(async () => {}),
  onClose = vi.fn(),
) => {
  const open = fromStore(writable(true));
  component = mount(IconPickerDialog, {
    target: document.body,
    props: {
      get open() { return open.current; },
      set open(value) { open.current = value; },
      labels,
      errorLabels: labels === iconPickerText.zh_cn ? imageImportText.zh_cn : imageImportText.en,
      onPick,
      onClose,
    },
  });
  flushSync();
  return { onPick, onClose, open };
};

beforeEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
  setIconListMode("both");
  refreshUserIcons();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
});

afterEach(() => {
  if (component) unmount(component);
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

describe("IconPickerDialog", () => {
  it.each([iconPickerText.zh_cn, iconPickerText.en])("compacts only the empty mixed view ($nameKey)", async labels => {
    mountDialog(labels);
    await settle();
    const own = () => document.querySelector(".own");
    expect(own()?.classList.contains("compact")).toBe(true);
    expect(own()?.querySelector(".own-empty")?.textContent).toBe(labels.ownEmptyShort);
    expect(own()?.querySelector(".add-own")?.getAttribute("aria-label")).toBe(labels.addOwnLabel);
    expect(own()?.querySelector(".delete-own, .own-hint, .own-count")).toBeNull();
    document.querySelector<HTMLButtonElement>("nav button:nth-child(2)")!.click();
    await settle();
    expect(own()).toBeNull();
    document.querySelector<HTMLButtonElement>(".modes button:last-child")!.click();
    await settle();
    expect(own()?.querySelector(".own-empty")?.textContent).toBe(labels.ownEmpty);
    expect(own()?.querySelector(".own-hint")?.textContent).toBe(labels.ownHint);
  });

  it("does not compact unreadable, unrecognized or search-filtered records", async () => {
    localStorage.setItem(USER_ICONS_KEY, "{broken");
    mountDialog(iconPickerText.en);
    await settle();
    expect(document.querySelector(".own [role=alert]")?.textContent).toContain(iconPickerText.en.ownReadFailed);
    expect(document.querySelector(".own-empty, .own.compact")).toBeNull();
    expect(document.querySelector<HTMLButtonElement>(".add-own")!.disabled).toBe(true);
    for (const raw of ['[{"future":true}]', JSON.stringify([{ name: "own", data: svgSource }])]) {
      localStorage.setItem(USER_ICONS_KEY, raw);
      refreshUserIcons();
      await settle();
      expect(document.querySelector(".own.compact, .own-empty")).toBeNull();
      expect(localStorage.getItem(USER_ICONS_KEY)).toBe(raw);
    }
    const input = document.querySelector<HTMLInputElement>("#icon-search")!;
    input.value = "no-match-vis";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(document.querySelector(".icons .empty")?.textContent).toBe(iconPickerText.en.empty);
    expect(document.querySelector(".own-btn")?.textContent).toContain("own");
    expect(document.querySelector(".own.compact")).toBeNull();
  });

  it("keeps the exit available after deleting the last icon and restores insertion on exit", async () => {
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "last", data: svgSource }]));
    mountDialog(iconPickerText.en);
    await settle();
    const toggle = () => document.querySelector<HTMLButtonElement>(".delete-own")!;
    toggle().click();
    await settle();
    document.querySelector<HTMLButtonElement>(".own-btn")!.click();
    await vi.waitFor(() => expect(document.querySelector(".own-btn")).toBeNull());
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector<HTMLButtonElement>(".icon-btn")!.disabled).toBe(true);
    toggle().click();
    await settle();
    expect(document.querySelector(".own.compact .add-own")).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelector(".add-own"));
    expect(document.querySelector<HTMLButtonElement>(".icon-btn")!.disabled).toBe(false);
  });

  it("searches the complete built-in catalog and inserts the chosen SVG", async () => {
    const { onPick, onClose } = mountDialog(iconPickerText.zh_cn);
    await settle();

    expect(document.querySelector("#icon-picker-title")?.textContent).toBe("插入图标");
    expect(document.querySelector("#icon-search")?.getAttribute("aria-label")).toBe("搜索内置图标");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");
    expect(document.querySelector(".search-row .count")?.textContent).toContain(String(drawings.length));
    expect(drawings).toHaveLength(190);
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain(iconPickerText.zh_cn.sources);
    expect(document.querySelector('[aria-label="关闭"]')).toBeTruthy();
    expect(document.querySelector(".icons")?.getAttribute("aria-busy")).toBe("false");
    expect(document.activeElement).toBe(document.querySelector("#icon-search"));

    const input = document.querySelector<HTMLInputElement>("#icon-search")!;
    input.value = "home";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    expect(document.querySelector(".search-row .count")?.textContent).toContain("1");
    const result = document.querySelector<HTMLButtonElement>('[aria-label="插入图标 主页"]')!;
    expect(result).toBeTruthy();
    const shown = Array.from(document.querySelectorAll<HTMLButtonElement>(".icon-btn"));
    expect(shown).toHaveLength(1);
    expect(shown.every(button => button.title === "主页")).toBe(true);
    result.click();
    await settle();

    expect(onPick).toHaveBeenCalledWith({ name: "主页", data: drawings.find(icon => icon.id === "home")!.data });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses English labels for the same catalog and the own-icon section", async () => {
    mountDialog(iconPickerText.en);
    await settle();

    expect(document.querySelector("#icon-picker-title")?.textContent).toBe("Insert icon");
    expect(document.querySelector("#icon-search")?.getAttribute("aria-label")).toBe("Search built-in icons");
    expect(document.querySelector('[aria-label="Close"]')).toBeTruthy();
    expect(document.querySelector("#own-icons-title")?.textContent).toBe("My icons");
    expect(document.querySelector(".add-own")?.textContent).toContain("Import own icons");
    expect(document.querySelector(".add-own")?.getAttribute("aria-label")).toBe("Import one or more SVG icon files");
    expect(document.querySelector(".own-empty")?.textContent).toContain("No own icons yet");

    const input = document.querySelector<HTMLInputElement>("#icon-search")!;
    input.value = "star";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    expect(document.querySelector('[aria-label="Insert icon Star"]')).toBeTruthy();
    expect(document.querySelector(".foot")?.textContent).toContain("SVG");
  });

  it("inserts SVG even if the browser cannot load fonts", async () => {
    const load = vi.fn(async () => { throw new Error("font missing"); });
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load, check: () => false },
    });
    const { onPick } = mountDialog(iconPickerText.zh_cn);
    await settle();

    expect(load).not.toHaveBeenCalled();
    expect(document.querySelector(".error")).toBeNull();
    const result = document.querySelector<HTMLButtonElement>('[aria-label="插入图标 主页"]')!;
    expect(result.disabled).toBe(false);
    result.click();
    await settle();
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the own-icon file picker is cancelled", async () => {
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([] as unknown as FileList);
    mountDialog(iconPickerText.zh_cn);
    await settle();

    document.querySelector<HTMLButtonElement>(".add-own")!.click();
    await settle();

    expect(FileUtils.pickFileAsync).toHaveBeenCalledWith("image/svg+xml,.svg", true);
    expect(localStorage.getItem(USER_ICONS_KEY)).toBeNull();
    expect(document.querySelector(".error")).toBeNull();
    expect(document.querySelector(".own-empty")).toBeTruthy();
  });

  it("imports the valid files of a mixed selection and reports the invalid ones", async () => {
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([
      svgFile("star.svg"),
      svgFile("broken.svg", "<svg><rect"),
    ] as unknown as FileList);
    mountDialog(iconPickerText.zh_cn);
    await settle();

    document.querySelector<HTMLButtonElement>(".add-own")!.click();
    await vi.waitFor(() => expect(localStorage.getItem(USER_ICONS_KEY)).toContain("star"));

    expect(document.querySelector(".status")?.textContent).toContain("已添加 1 个图标");
    expect(document.querySelector(".error")?.textContent).toContain("broken.svg");
    expect(document.querySelector(".error")?.textContent).toContain("不是有效的 SVG");
    const stored = JSON.parse(localStorage.getItem(USER_ICONS_KEY)!) as { name: string; data: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0].name).toBe("star");
    expect(stored[0].data).toContain("<svg");

    const own = document.querySelector<HTMLButtonElement>('[aria-label="插入自有图标 star"]')!;
    expect(own).toBeTruthy();
    expect(own.title).toBe("star");
    expect(own.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(own.querySelector(".own-name")?.textContent).toBe("star");
  });

  it("keeps the existing library and explains a storage failure", async () => {
    const existing = JSON.stringify([{ name: "legacy", data: svgSource }]);
    const storage = failingStorage(existing);
    const restore = replacementStorage(storage);
    try {
      vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([svgFile("star.svg")] as unknown as FileList);
      mountDialog(iconPickerText.zh_cn);
      await settle();

      document.querySelector<HTMLButtonElement>(".add-own")!.click();
      await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("存储空间不足"));

      expect(storage.getItem(USER_ICONS_KEY)).toBe(existing);
      expect(document.querySelector('[aria-label="插入自有图标 legacy"]')).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("inserts an own icon only when it is selected and reports a damaged stored record", async () => {
    const data = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "star", data }]));
    refreshUserIcons();
    const failing = vi.fn(async () => { throw new Error("damaged"); });
    mountDialog(iconPickerText.zh_cn, failing);
    await settle();

    expect(failing).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('[aria-label="插入自有图标 star"]')!.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("star"));

    expect(failing).toHaveBeenCalledWith({ name: "star", data });
    expect(document.querySelector(".error")?.textContent).toContain("未能插入");
  });

  it("refuses an icon that would exceed the saved-label object limit before storing it", async () => {
    const dense = `<svg xmlns="http://www.w3.org/2000/svg" width="82" height="54" viewBox="0 0 82 54">${
      Array.from({ length: 1000 }, (_, index) =>
        `<rect x="${1 + (index % 40) * 2}" y="${1 + Math.floor(index / 40) * 2}" width="1" height="1"/>`).join("")
    }</svg>`;
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([svgFile("dense.svg", dense)] as unknown as FileList);
    mountDialog(iconPickerText.zh_cn);
    await settle();

    document.querySelector<HTMLButtonElement>(".add-own")!.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("dense.svg"));

    expect(document.querySelector(".error")?.textContent).toContain("超过单个标签上限");
    expect(localStorage.getItem(USER_ICONS_KEY)).toBeNull();
    expect(document.querySelector(".own-empty")).toBeTruthy();
  });

  it("describes an over-limit insertion as a capacity problem rather than a damaged icon", async () => {
    const data = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "star", data }]));
    refreshUserIcons();
    const onPickOwn = vi.fn(async () => {
      throw new SvgInsertCapacityError("star", "A label can contain at most 1000 objects.");
    });
    mountDialog(iconPickerText.zh_cn, onPickOwn);
    await settle();

    document.querySelector<HTMLButtonElement>('[aria-label="插入自有图标 star"]')!.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("超过当前标签的对象数量上限"));

    expect(document.querySelector(".error")?.textContent).not.toContain("损坏");
  });

  it("closes after an own icon is inserted", async () => {
    const data = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "star", data }]));
    refreshUserIcons();
    const onPickOwn = vi.fn(async () => {});
    const { onClose } = mountDialog(iconPickerText.zh_cn, onPickOwn);
    await settle();

    document.querySelector<HTMLButtonElement>('[aria-label="插入自有图标 star"]')!.click();
    await settle();

    expect(onPickOwn).toHaveBeenCalledWith({ name: "star", data });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("filters the icon sources and searches only the built-in catalog", async () => {
    const data = svgSource;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "mine", data }]));
    refreshUserIcons();
    const { open } = mountDialog(iconPickerText.en);
    await settle();

    const select = document.querySelector<HTMLSelectElement>("#icon-list-mode")!;
    expect(select.value).toBe("both");
    expect(select.getAttribute("aria-label")).toBe("Icon source");
    expect(select.options[0].textContent).toBe("All icons");
    expect(document.querySelector(".own")).toBeTruthy();
    expect(document.querySelector(".icons")).toBeTruthy();

    const input = document.querySelector<HTMLInputElement>("#icon-search")!;
    expect(input.disabled).toBe(false);
    input.value = "star";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    // Search narrows built-ins only; own icons stay browsable.
    expect(document.querySelector('[aria-label="Insert own icon mine"]')).toBeTruthy();
    expect(document.querySelectorAll(".icon-btn")).toHaveLength(1);

    select.value = "pack";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(document.querySelector(".own")).toBeNull();
    expect(document.querySelector(".icons")).toBeTruthy();
    expect(select.value).toBe("pack");
    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!).iconListMode).toBe("pack");

    select.value = "user";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(document.querySelector(".own")).toBeTruthy();
    expect(document.querySelector(".icons")).toBeNull();
    expect(document.querySelector(".search-row .count")).toBeNull();
    expect(document.querySelector("#icon-search")?.hasAttribute("disabled")).toBe(true);
    expect(document.querySelector("#icon-search-note")?.textContent).toContain("Built-in icons are not searched");
    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!).iconListMode).toBe("user");

    // The source choice survives closing and reopening the picker.
    open.current = false;
    flushSync();
    open.current = true;
    flushSync();
    await settle();
    expect(document.querySelector<HTMLSelectElement>("#icon-list-mode")!.value).toBe("user");
  });

  it("keeps NiimBlue preferences stored under the shared config key", async () => {
    const shared = {
      fitMode: "ratio_min",
      iconListMode: "both",
      gridEnabled: true,
      savedLabelsSortMode: "title_desc",
    };
    localStorage.setItem(APP_CONFIG_KEY, JSON.stringify(shared));
    mountDialog(iconPickerText.en);
    await settle();

    const select = document.querySelector<HTMLSelectElement>("#icon-list-mode")!;
    select.value = "user";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(JSON.parse(localStorage.getItem(APP_CONFIG_KEY)!)).toEqual({
      ...shared,
      iconListMode: "user",
    });
  });

  it("removes only the selected own icon in delete mode and protects built-ins", async () => {
    const keep = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="8" height="8"/></svg>`;
    const remove = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3"/></svg>`;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([
      { name: "keep", data: keep },
      { name: "remove", data: remove },
    ]));
    refreshUserIcons();
    const { onPick, onClose } = mountDialog(iconPickerText.zh_cn);
    await settle();

    const toggle = document.querySelector<HTMLButtonElement>(".delete-own")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe("删除模式");
    toggle.click();
    await settle();

    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("退出删除模式");
    expect(document.querySelector(".delete-note")?.textContent).toContain("删除模式");
    const removeButton = document.querySelector<HTMLButtonElement>(
      '[aria-label="从本机删除自有图标 remove"]',
    )!;
    expect(removeButton).toBeTruthy();
    expect(removeButton.classList.contains("delete-armed")).toBe(true);
    const builtin = document.querySelector<HTMLButtonElement>('[aria-label="插入图标 主页"]')!;
    expect(builtin.disabled).toBe(true);

    removeButton.click();
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(1));
    await settle();

    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!).map((entry: { name: string }) => entry.name))
      .toEqual(["keep"]);
    expect(document.querySelector('[aria-label="从本机删除自有图标 keep"]')).toBeTruthy();
    expect(document.querySelector(".status")?.textContent).toContain("已从本机删除");
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("reopens in normal insertion mode after deleting", async () => {
    const data = svgSource;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "keep", data }]));
    refreshUserIcons();
    const onPickOwn = vi.fn(async () => {});
    const { open } = mountDialog(iconPickerText.en, onPickOwn);
    await settle();

    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();
    expect(document.querySelector(".delete-own")?.getAttribute("aria-pressed")).toBe("true");

    open.current = false;
    flushSync();
    open.current = true;
    flushSync();
    await settle();

    expect(document.querySelector(".delete-own")?.getAttribute("aria-pressed")).toBe("false");
    const own = document.querySelector<HTMLButtonElement>('[aria-label="Insert own icon keep"]')!;
    expect(own).toBeTruthy();
    own.click();
    await settle();

    expect(onPickOwn).toHaveBeenCalledWith({ name: "keep", data });
  });

  it("keeps the chosen source usable when the preference cannot be stored", async () => {
    const storage = failingStorage(null);
    const restore = replacementStorage(storage);
    try {
      const { open } = mountDialog(iconPickerText.zh_cn);
      await settle();

      const select = document.querySelector<HTMLSelectElement>("#icon-list-mode")!;
      select.value = "user";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();

      expect(select.value).toBe("user");
      expect(document.querySelector(".own")).toBeTruthy();
      expect(document.querySelector(".icons")).toBeNull();
      expect(document.querySelector(".error")?.textContent).toContain("未能记住图标来源筛选");

      // The fallback and its notice last for the page, not just one dialog view.
      open.current = false;
      flushSync();
      open.current = true;
      flushSync();
      await settle();
      expect(document.querySelector<HTMLSelectElement>("#icon-list-mode")!.value).toBe("user");
      expect(document.querySelector(".error")?.textContent).toContain("本页面重新加载前");
    } finally {
      restore();
    }
  });

  it("clears the source fallback notice after the choice is stored", async () => {
    const values = new Map<string, string>();
    let fail = true;
    const storage = {
      get length() { return values.size; },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (fail) throw new DOMException("Quota exceeded", "QuotaExceededError");
        values.set(key, value);
      },
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear(),
    } as Storage;
    const restore = replacementStorage(storage);
    try {
      mountDialog(iconPickerText.zh_cn);
      await settle();

      let select = document.querySelector<HTMLSelectElement>("#icon-list-mode")!;
      select.value = "user";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      expect(select.value).toBe("user");
      expect(document.querySelector(".error")?.textContent).toContain("未能记住图标来源筛选");

      fail = false;
      select.value = "pack";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();

      select = document.querySelector<HTMLSelectElement>("#icon-list-mode")!;
      expect(select.value).toBe("pack");
      expect(document.querySelector(".error")).toBeNull();
      expect(JSON.parse(storage.getItem(APP_CONFIG_KEY)!).iconListMode).toBe("pack");
    } finally {
      restore();
    }
  });

  it("keeps the library and explains a storage failure when deleting", async () => {
    const data = svgSource;
    const existing = JSON.stringify([{ name: "keep", data }]);
    const storage = failingStorage(existing);
    const restore = replacementStorage(storage);
    try {
      refreshUserIcons();
      mountDialog(iconPickerText.zh_cn);
      await settle();

      document.querySelector<HTMLButtonElement>(".delete-own")!.click();
      await settle();
      document.querySelector<HTMLButtonElement>('[aria-label="从本机删除自有图标 keep"]')!.click();
      await vi.waitFor(() =>
        expect(document.querySelector(".error")?.textContent).toContain("本机浏览器存储空间不足"));

      expect(storage.getItem(USER_ICONS_KEY)).toBe(existing);
      expect(document.querySelector('[aria-label="从本机删除自有图标 keep"]')).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("reports a deletion conflict without removing another entry", async () => {
    const data = svgSource;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "keep", data }]));
    refreshUserIcons();
    const remove = vi.spyOn(userIcons, "remove").mockRejectedValueOnce(
      new UserIconStoreError("conflict", "The stored icon library changed in another tab."),
    );
    mountDialog(iconPickerText.zh_cn);
    await settle();

    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[aria-label="从本机删除自有图标 keep"]')!.click();
    await vi.waitFor(() => expect(document.querySelector(".error")?.textContent).toContain("已在其他窗口更新"));

    expect(remove).toHaveBeenCalledWith({ name: "keep", data });
    expect(localStorage.getItem(USER_ICONS_KEY)).toContain('"keep"');
    expect(document.querySelector('[aria-label="从本机删除自有图标 keep"]')).toBeTruthy();
  });

  it("keeps the pressed icon as the delete target when another tab removes an earlier icon", async () => {
    const corner = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="4" height="10"/></svg>`;
    const twin = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="3" height="10"/><rect x="7" width="3" height="10"/></svg>`;
    const slash = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 10L8 0H10L2 10Z"/></svg>`;
    const records = [
      { name: "Corner", data: corner },
      { name: "Twin", data: twin },
      { name: "Slash", data: slash },
    ];
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify(records));
    refreshUserIcons();
    mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const pressed = document.querySelector<HTMLButtonElement>(
      '[aria-label="Delete own icon Twin from this computer"]',
    )!;
    pressed.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));

    // Another tab removes Corner; this page refreshes from the same-origin store.
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify(records.slice(1)));
    refreshUserIcons();
    await settle();

    // The release still activates the DOM button the employee pressed.
    pressed.click();
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(1));

    // Twin was the chosen target. Slash was never selected and must survive.
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!).map((entry: { name: string }) => entry.name))
      .toEqual(["Slash"]);
  });

  it("keeps keyboard focus on the chosen icon when another tab removes an earlier icon", async () => {
    const corner = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="4" height="10"/></svg>`;
    const twin = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="3" height="10"/><rect x="7" width="3" height="10"/></svg>`;
    const slash = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 10L8 0H10L2 10Z"/></svg>`;
    const records = [
      { name: "Corner", data: corner },
      { name: "Twin", data: twin },
      { name: "Slash", data: slash },
    ];
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify(records));
    refreshUserIcons();
    mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const focused = document.querySelector<HTMLButtonElement>(
      '[aria-label="Delete own icon Twin from this computer"]',
    )!;
    focused.focus();
    expect(document.activeElement).toBe(focused);

    localStorage.setItem(USER_ICONS_KEY, JSON.stringify(records.slice(1)));
    refreshUserIcons();
    await settle();

    // Enter/detail activation must still address Twin, not whatever recycled the slot.
    expect(document.activeElement).toBe(focused);
    (document.activeElement as HTMLButtonElement).click();
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(1));

    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!).map((entry: { name: string }) => entry.name))
      .toEqual(["Slash"]);
  });

  it("keeps same-named legacy icons and duplicate records distinct in delete mode", async () => {
    const first = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="4"/></svg>`;
    const second = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3"/></svg>`;
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([
      { name: "mark", data: first },
      { name: "mark", data: second },
      { name: "mark", data: first },
    ]));
    refreshUserIcons();
    mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".own-btn"));
    expect(buttons).toHaveLength(3);
    expect(buttons.map(button => button.title)).toEqual(["mark", "mark", "mark"]);

    buttons[1].click();
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(2));

    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toEqual([
      { name: "mark", data: first },
      { name: "mark", data: first },
    ]);
    expect(document.querySelectorAll(".own-btn")).toHaveLength(2);
  });

  it("keeps desktop sources, categories and the built-in grid behind one tab entry each", async () => {
    const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1366 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 802 });
    try {
      mountDialog(iconPickerText.en);
      await settle();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      const sourceButtons = [...dialog.querySelectorAll<HTMLButtonElement>(".modes button")];
      expect(sourceButtons).toHaveLength(3);
      expect(sourceButtons.map(button => button.tabIndex)).toEqual([0, -1, -1]);

      const categoryButtons = [...dialog.querySelectorAll<HTMLButtonElement>("nav button")];
      expect(categoryButtons).toHaveLength(categories.length);
      expect(categoryButtons[0].dataset.category).toBe("all");
      expect(categoryButtons.map(button => button.tabIndex)).toEqual(
        [0, ...Array(categories.length - 1).fill(-1)],
      );

      const symbols = [...dialog.querySelectorAll<HTMLButtonElement>(".icons .icon-btn")];
      expect(symbols).toHaveLength(drawings.length);
      expect(symbols.filter(button => button.tabIndex === 0)).toHaveLength(1);
      expect(dialog.querySelector(".own-btn")).toBeNull();
      expect(document.querySelector<HTMLSelectElement>("#icon-list-mode")?.tabIndex).toBe(-1);

      const tabbable = new Set(
        [...dialog.querySelectorAll<HTMLElement>(
          "button, input, select, textarea, a[href], [tabindex]",
        )].filter(element => !(element as HTMLButtonElement).disabled && element.tabIndex >= 0 &&
          !element.closest("[hidden]")),
      );
      expect(tabbable.size).toBe(6);
      expect([...tabbable].map(element =>
        element.getAttribute("id") ?? element.className
      ).join(" ")).toContain("icon-search");
      expect(document.activeElement).toBe(document.querySelector("#icon-search"));
    } finally {
      if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
      else Reflect.deleteProperty(window, "innerWidth");
      if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
      else Reflect.deleteProperty(window, "innerHeight");
    }
  });

  it("moves source and category focus by layout direction and switches only on confirmation", async () => {
    mountDialog(iconPickerText.en);
    await settle();
    const press = (key: string, target: Element = document.activeElement!) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };
    const sourceButtons = [...document.querySelectorAll<HTMLButtonElement>(".modes button")];
    sourceButtons[0].focus();
    expect(press("ArrowRight").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(sourceButtons[1]);
    await tick();
    expect(sourceButtons.map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(sourceButtons.map(button => button.tabIndex)).toEqual([-1, 0, -1]);
    expect(document.querySelector<HTMLSelectElement>("#icon-list-mode")!.value).toBe("both");
    expect(press("ArrowDown").defaultPrevented).toBe(false);
    sourceButtons[1].click();
    await settle();
    expect(sourceButtons.map(button => button.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    expect(document.querySelector(".own")).toBeNull();
    expect(document.querySelector<HTMLSelectElement>("#icon-list-mode")!.value).toBe("pack");

    const categoryButtons = [...document.querySelectorAll<HTMLButtonElement>("nav button")];
    categoryButtons[0].focus();
    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(categoryButtons[1]);
    await tick();
    expect(categoryButtons[0].getAttribute("aria-pressed")).toBe("true");
    expect(categoryButtons[1].getAttribute("aria-pressed")).toBe("false");
    expect(categoryButtons[1].tabIndex).toBe(0);
    expect(press("ArrowRight").defaultPrevented).toBe(false);
    categoryButtons[1].click();
    await settle();
    expect(categoryButtons[0].getAttribute("aria-pressed")).toBe("false");
    expect(categoryButtons[1].getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the native source select and horizontal category arrows in a narrow window", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 600 });
    try {
      mountDialog(iconPickerText.en);
      await settle();
      const select = document.querySelector<HTMLSelectElement>("#icon-list-mode")!;
      expect(select.tabIndex).toBe(0);
      expect([...document.querySelectorAll<HTMLButtonElement>(".modes button")].map(button => button.tabIndex))
        .toEqual([-1, -1, -1]);
      select.value = "user";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      expect(document.querySelector(".own")).toBeTruthy();
      select.value = "both";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();

      const categoryButtons = [...document.querySelectorAll<HTMLButtonElement>("nav button")];
      const press = (key: string, target: Element = document.activeElement!) => {
        const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event;
      };
      categoryButtons[0].focus();
      expect(press("ArrowRight").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(categoryButtons[1]);
      expect(press("ArrowDown").defaultPrevented).toBe(false);

      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
      window.dispatchEvent(new Event("resize"));
      await tick();
      expect(select.tabIndex).toBe(-1);
      expect([...document.querySelectorAll<HTMLButtonElement>(".modes button")].map(button => button.tabIndex)[0])
        .toBe(0);
    } finally {
      if (descriptor) Object.defineProperty(window, "innerWidth", descriptor);
      else Reflect.deleteProperty(window, "innerWidth");
      window.dispatchEvent(new Event("resize"));
      await tick();
    }
  });

  it("moves through the built-in grid by actual columns, updates on resize and never inserts with arrows", async () => {
    const { onPick, onClose } = mountDialog(iconPickerText.en);
    await settle();
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    let columns = 3;
    const box = (top: number, left: number): DOMRect => ({
      x: left, y: top, top, left, right: left + 88, bottom: top + 90, width: 88, height: 90,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this instanceof HTMLButtonElement && this.classList.contains("icon-btn")) {
        const list = [...document.querySelectorAll<HTMLButtonElement>(".icons .icon-btn")];
        const index = list.indexOf(this);
        return box(Math.floor(index / columns) * 100, (index % columns) * 100);
      }
      return originalRect.call(this);
    });
    const symbols = [...document.querySelectorAll<HTMLButtonElement>(".icons .icon-btn")];
    const press = (key: string) => symbols.find(button => button === document.activeElement)!
      .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    symbols[0].focus();
    press("ArrowRight");
    expect(document.activeElement).toBe(symbols[1]);
    await tick();
    expect(symbols[1].tabIndex).toBe(0);
    expect(symbols[0].tabIndex).toBe(-1);
    press("ArrowDown");
    expect(document.activeElement).toBe(symbols[4]);
    press("ArrowLeft");
    expect(document.activeElement).toBe(symbols[3]);
    press("ArrowUp");
    expect(document.activeElement).toBe(symbols[0]);
    expect(press("ArrowLeft")).toBe(false);
    expect(document.activeElement).toBe(symbols[0]);
    // The final short row stays reachable from the same column and holds focus at its edge.
    symbols[186].focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(symbols[189]);
    press("ArrowDown");
    expect(document.activeElement).toBe(symbols[189]);
    symbols[187].focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(symbols[187]);
    // Resizing to two columns changes the vertical step immediately.
    columns = 2;
    symbols[1].focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(symbols[3]);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  });

  it("keeps a valid built-in grid entry through search and loading without taking focus", async () => {
    const { onPick } = mountDialog(iconPickerText.en);
    await settle();
    const input = document.querySelector<HTMLInputElement>("#icon-search")!;
    const home = document.querySelector<HTMLButtonElement>('.icons .icon-btn[data-symbol="home"]')!;
    home.focus();
    await tick();
    expect(home.tabIndex).toBe(0);

    input.focus();
    input.value = "home";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const narrowed = [...document.querySelectorAll<HTMLButtonElement>(".icons .icon-btn")];
    expect(narrowed.length).toBeGreaterThan(0);
    expect(narrowed.filter(button => button.tabIndex === 0)).toHaveLength(1);
    expect(document.activeElement).toBe(input);
    expect(narrowed.find(button => button.dataset.symbol === "home")?.tabIndex).toBe(0);

    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const restored = [...document.querySelectorAll<HTMLButtonElement>(".icons .icon-btn")];
    expect(restored).toHaveLength(drawings.length);
    expect(restored.filter(button => button.tabIndex === 0)).toHaveLength(1);
    expect(restored.find(button => button.dataset.symbol === "home")?.tabIndex).toBe(0);
    expect(document.activeElement).toBe(input);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("gives a non-empty own-icon grid one entry and moves by its actual columns without inserting", async () => {
    const data = svgSource;
    const records = ["one", "two", "three", "four", "five"].map(name => ({
      name,
      data: data.replace("<rect", `<rect data-name="${name}"`),
    }));
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify(records));
    refreshUserIcons();
    const { onPick, onClose } = mountDialog(iconPickerText.en);
    await settle();
    const ownButtons = [...document.querySelectorAll<HTMLButtonElement>(".own-btn")];
    expect(ownButtons).toHaveLength(5);
    expect(ownButtons.filter(button => button.tabIndex === 0)).toHaveLength(1);
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this instanceof HTMLButtonElement && this.classList.contains("own-btn")) {
        const list = [...document.querySelectorAll<HTMLButtonElement>(".own-btn")];
        const index = list.indexOf(this);
        const columns = 2;
        const top = Math.floor(index / columns) * 100;
        const left = (index % columns) * 100;
        return {
          x: left, y: top, top, left, right: left + 88, bottom: top + 90, width: 88, height: 90,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalRect.call(this);
    });
    const press = (key: string) => ownButtons.find(button => button === document.activeElement)!
      .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    ownButtons[0].focus();
    press("ArrowRight");
    expect(document.activeElement).toBe(ownButtons[1]);
    press("ArrowDown");
    expect(document.activeElement).toBe(ownButtons[3]);
    press("ArrowDown");
    expect(document.activeElement).toBe(ownButtons[3]);
    press("ArrowLeft");
    expect(document.activeElement).toBe(ownButtons[2]);
    press("ArrowUp");
    expect(document.activeElement).toBe(ownButtons[0]);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps disabled built-in entries out of Tab wrapping in delete mode and after emptying the library", async () => {
    const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1366 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 802 });
    const rect = {
      x: 0, y: 0, top: 0, left: 0, right: 10, bottom: 10, width: 10, height: 10,
      toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList);
    try {
      const first = svgSource.replace("<rect", '<rect data-icon="first"');
      const second = svgSource.replace("<rect", '<rect data-icon="second"');
      localStorage.setItem(USER_ICONS_KEY, JSON.stringify([
        { name: "first", data: first },
        { name: "second", data: second },
      ]));
      refreshUserIcons();
      const { onPick } = mountDialog(iconPickerText.en);
      await settle();

      const ownButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".own-btn")];
      const builtins = () => [...document.querySelectorAll<HTMLButtonElement>(".icon-btn")];
      expect(ownButtons().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);
      expect(builtins().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);

      document.querySelector<HTMLButtonElement>(".delete-own")!.click();
      await settle();
      expect(ownButtons().every(button => !button.disabled)).toBe(true);
      expect(ownButtons().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);
      for (const button of builtins()) {
        expect(button.disabled).toBe(true);
        expect(button.hasAttribute("tabindex")).toBe(false);
      }

      const activeOwn = ownButtons().find(button => button.getAttribute("tabindex") === "0")!;
      activeOwn.focus();
      const forward = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      activeOwn.dispatchEvent(forward);
      await tick();
      expect(forward.defaultPrevented).toBe(true);
      const wrapped = document.activeElement as HTMLElement;
      expect(wrapped).not.toBe(document.body);
      expect(wrapped.closest('[role="dialog"]')).toBeTruthy();
      expect(wrapped.matches(".icon-btn, .icons")).toBe(false);
      expect((wrapped as HTMLButtonElement).disabled).toBe(false);

      const backward = new KeyboardEvent("keydown", {
        key: "Tab", shiftKey: true, bubbles: true, cancelable: true,
      });
      wrapped.dispatchEvent(backward);
      await tick();
      expect(backward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(activeOwn);
      expect(onPick).not.toHaveBeenCalled();

      activeOwn.click();
      await vi.waitFor(() => expect(document.querySelectorAll(".own-btn")).toHaveLength(1));
      await settle();
      const remaining = document.querySelector<HTMLButtonElement>(".own-btn")!;
      remaining.focus();
      remaining.click();
      await vi.waitFor(() => expect(document.querySelectorAll(".own-btn")).toHaveLength(0));
      await settle();
      expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toEqual([]);
      const exit = document.querySelector<HTMLButtonElement>(".delete-own")!;
      expect(document.activeElement).toBe(exit);

      // The browser may leave focus on the body before a reverse Tab press.
      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement).toBe(document.body);
      const reverseFromBody = new KeyboardEvent("keydown", {
        key: "Tab", shiftKey: true, bubbles: true, cancelable: true,
      });
      document.body.dispatchEvent(reverseFromBody);
      await tick();
      expect(reverseFromBody.defaultPrevented).toBe(true);
      const reverseTarget = document.activeElement as HTMLElement;
      expect(reverseTarget).not.toBe(document.body);
      expect(reverseTarget.closest('[role="dialog"]')).toBeTruthy();
      expect(reverseTarget.matches(".icon-btn, .icons")).toBe(false);
      expect((reverseTarget as HTMLButtonElement).disabled).toBe(false);
      expect(onPick).not.toHaveBeenCalled();
    } finally {
      if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
      else Reflect.deleteProperty(window, "innerWidth");
      if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
      else Reflect.deleteProperty(window, "innerHeight");
    }
  });

  it("removes roving tabindex entries while importing or inserting is busy and restores one each", async () => {
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "own", data: svgSource }]));
    refreshUserIcons();
    let finishPicker!: (files: FileList) => void;
    vi.spyOn(FileUtils, "pickFileAsync").mockImplementation(
      () => new Promise<FileList>(resolve => { finishPicker = resolve; }),
    );
    let finishPick!: () => void;
    const onPick = vi.fn(() => new Promise<void>(resolve => { finishPick = resolve; }));
    const { onClose } = mountDialog(iconPickerText.en, onPick);
    await settle();

    const iconButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".icon-btn")];
    const ownButtons = () => [...document.querySelectorAll<HTMLButtonElement>(".own-btn")];
    document.querySelector<HTMLButtonElement>(".add-own")!.click();
    await tick();
    expect(iconButtons().every(button => button.disabled && !button.hasAttribute("tabindex"))).toBe(true);
    expect(ownButtons().every(button => button.disabled && !button.hasAttribute("tabindex"))).toBe(true);
    finishPicker([] as unknown as FileList);
    await settle();
    expect(iconButtons().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);
    expect(ownButtons().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);

    const builtin = iconButtons().find(button => button.getAttribute("tabindex") === "0")!;
    builtin.focus();
    builtin.click();
    await tick();
    expect(iconButtons().every(button => button.disabled && !button.hasAttribute("tabindex"))).toBe(true);
    expect(ownButtons().every(button => button.disabled && !button.hasAttribute("tabindex"))).toBe(true);
    finishPick();
    await settle();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(iconButtons().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);
    expect(ownButtons().filter(button => button.getAttribute("tabindex") === "0")).toHaveLength(1);
  });

  it("moves focus to the safe exit control after deleting once, so pressing it again only exits", async () => {
    const records = ["one", "two", "three"].map(name => ({
      name,
      data: svgSource.replace("<rect", `<rect data-name="${name}"`),
    }));
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify(records));
    refreshUserIcons();
    const { onPick } = mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const second = document.querySelector<HTMLButtonElement>(
      '[aria-label="Delete own icon two from this computer"]',
    )!;
    second.focus();
    expect(document.activeElement).toBe(second);
    let scrolled: HTMLElement | undefined;
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
      scrolled = this;
    });
    second.click();
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(2));
    await settle();

    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!).map((entry: { name: string }) => entry.name))
      .toEqual(["one", "three"]);
    const exit = document.querySelector<HTMLButtonElement>(".delete-own")!;
    expect(document.activeElement).toBe(exit);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(scrolled).toBe(exit);
    expect(exit.getAttribute("aria-pressed")).toBe("true");
    expect(onPick).not.toHaveBeenCalled();

    // Pressing the focused safe control again leaves delete mode instead of deleting another icon.
    exit.click();
    await settle();
    expect(document.querySelector(".delete-own")?.getAttribute("aria-pressed")).toBe("false");
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(2);
  });

  it("restores focus to the exit control when the last own icon is deleted", async () => {
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([{ name: "only", data: svgSource }]));
    refreshUserIcons();
    mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const only = document.querySelector<HTMLButtonElement>(".own-btn")!;
    only.focus();
    only.click();
    await vi.waitFor(() => expect(document.querySelector(".own-btn")).toBeNull());
    await settle();
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toEqual([]);
    expect(document.activeElement).toBe(document.querySelector(".delete-own"));
    expect(document.activeElement).not.toBe(document.body);
  });

  it("does not steal focus moved during deletion or after the dialog closes", async () => {
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([
      { name: "first", data: svgSource },
      { name: "second", data: svgSource },
    ]));
    refreshUserIcons();
    const originalRemove = userIcons.remove.bind(userIcons);
    const pending: Array<() => void> = [];
    vi.spyOn(userIcons, "remove").mockImplementation(async icon => {
      await new Promise<void>(resolve => { pending.push(resolve); });
      return originalRemove(icon);
    });
    const { open } = mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const first = document.querySelector<HTMLButtonElement>(".own-btn")!;
    first.focus();
    first.click();
    await tick();
    expect(pending).toHaveLength(1);
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    expect([...document.querySelectorAll<HTMLButtonElement>(".own-btn")]
      .every(button => button.disabled && !button.hasAttribute("tabindex"))).toBe(true);
    const search = document.querySelector<HTMLInputElement>("#icon-search")!;
    search.focus();
    pending.shift()!();
    await settle();
    expect(document.activeElement).toBe(search);
    expect(scroll).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(1);

    const second = document.querySelector<HTMLButtonElement>(".own-btn")!;
    second.focus();
    second.click();
    await tick();
    expect(pending).toHaveLength(1);
    open.current = false;
    flushSync();
    pending.shift()!();
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(document.body);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("restores a recoverable focus after a failed deletion and falls back if the exit control disappears", async () => {
    localStorage.setItem(USER_ICONS_KEY, JSON.stringify([
      { name: "keep", data: svgSource },
    ]));
    refreshUserIcons();
    const originalRemove = userIcons.remove.bind(userIcons);
    let rejectRemove!: (error: Error) => void;
    const remove = vi.spyOn(userIcons, "remove").mockImplementationOnce(
      () => new Promise<void>((_, reject) => { rejectRemove = reject; }),
    );
    mountDialog(iconPickerText.en);
    await settle();
    document.querySelector<HTMLButtonElement>(".delete-own")!.click();
    await settle();

    const own = document.querySelector<HTMLButtonElement>(".own-btn")!;
    own.focus();
    own.click();
    own.blur();
    await tick();
    expect(document.activeElement).toBe(document.body);
    rejectRemove(new UserIconStoreError("storage", "The icon library could not be saved."));
    await vi.waitFor(() => expect(document.querySelector(".error")).toBeTruthy());
    await settle();
    expect(document.activeElement).toBe(document.querySelector(".delete-own"));
    expect(document.querySelectorAll(".own-btn")).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toHaveLength(1);

    // A second deletion where the exit control disappears (compact empty view) falls back to import.
    remove.mockRestore();
    const pending: Array<() => void> = [];
    vi.spyOn(userIcons, "remove").mockImplementation(async icon => {
      await new Promise<void>(resolve => { pending.push(resolve); });
      return originalRemove(icon);
    });
    const remaining = document.querySelector<HTMLButtonElement>(".own-btn")!;
    remaining.focus();
    remaining.click();
    await tick();
    expect(pending).toHaveLength(1);
    const exit = document.querySelector<HTMLButtonElement>(".delete-own")!;
    exit.focus();
    exit.click();
    await settle();
    expect(document.querySelector(".delete-own")?.getAttribute("aria-pressed")).toBe("false");
    pending.shift()!();
    await settle();
    expect(JSON.parse(localStorage.getItem(USER_ICONS_KEY)!)).toEqual([]);
    expect(document.querySelector(".delete-own")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".add-own"));
  });

  it("transfers source control focus across the narrow breakpoint without changing the selected source", async () => {
    const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1366 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 802 });
    try {
      const { onPick, onClose } = mountDialog(iconPickerText.en);
      await settle();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      const modes = () => [...dialog.querySelectorAll<HTMLButtonElement>(".modes button")];
      const select = () => dialog.querySelector<HTMLSelectElement>("#icon-list-mode")!;
      expect(modes().map(button => button.tabIndex)).toEqual([0, -1, -1]);
      expect(select().tabIndex).toBe(-1);

      modes()[0].focus();
      expect(document.activeElement).toBe(modes()[0]);
      // The browser can drop focus to the body before the resize event reports the breakpoint.
      modes()[0].blur();
      expect(document.activeElement).toBe(document.body);
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 714 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(document.activeElement).toBe(select());
      expect(select().value).toBe("both");
      expect(modes().map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
      expect(onPick).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      select().blur();
      expect(document.activeElement).toBe(document.body);
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 721 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(document.activeElement).toBe(modes()[0]);
      expect(select().value).toBe("both");
      expect(modes().map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);

      const search = dialog.querySelector<HTMLInputElement>("#icon-search")!;
      search.focus();
      expect(document.activeElement).toBe(search);
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 714 });
      window.dispatchEvent(new Event("resize"));
      await settle();
      expect(document.activeElement).toBe(search);
      expect(select().value).toBe("both");
      expect(modes().map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    } finally {
      if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
      else Reflect.deleteProperty(window, "innerWidth");
      if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
      else Reflect.deleteProperty(window, "innerHeight");
    }
  });
});
